/**
 * League news feed and IL alerts (dynasty build plan 5.3).
 *   news    MLB's public transactions feed (IL, trades, signings, options,
 *           recalls) filtered to the league's rostered players, plus the
 *           live IL status of anyone on the injured list right now
 *   alerts  a rostered player in an active slot lands on the IL: the manager
 *           is told (email + league chat) and, when the league's IL rules say
 *           autoPark, the player moves to an open IL slot on his own (a 60-day
 *           IL spot first when he is on the 60-day IL and the league has one)
 */
import { teamTag } from "./actingFranchise";
import { and, eq, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { inSeasonLive } from "./leagueScope";



import { patchLeagueSettings, claimLeagueSettingsKey } from "./leagueSettings";
import { rosterStatusFor } from "./rosterStatus";
import { decimalAge } from "../../shared/baseball/playerAge";
import { isReserveSlot, isIlSlot, isIl60Slot, isMinorsSlot, reserveRosterOf } from "../../shared/hosted/rosterSlots";
import { overrideHeldText, slotOverridesOf, staleOverrides } from "../../shared/hosted/slotOverrides";
import { clearSlotOverrides } from "./slotOverrides";
import { ilAutoParkTarget, lapseKey, reserveFamily, reserveGraceDays } from "../../shared/hosted/reserveSpots";
import { hostedLeagueAudit, hostedLeagues, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { getRawAvailability, type PlayerStatus } from "./availability";
import { etDate } from "./scoring/statSync";
import { shiftIsoDay, daysBetween } from "../../shared/hosted/etTime";
import { dropFromPlans } from "./dayLineups";
import { isWeekly, weekLock, weekHoldsReserve, type WeekLock } from "./weeklyRoster";
import { postSystemMessage } from "./fun/onboarding";
import { postInjuryCard, discordInBackground } from "./discord";
import { prefsOf, wantsNotification } from "./fun/notifyPrefs";
import { resolveRules, ilQualifies, ilQualifiesForSlot } from "@shared/hosted/rules";
import { parseTransactions, ilWords, type NewsItem } from "@shared/hosted/newsFeed";
import { rosterLimitOf, activationRoom } from "./legality";
import { resolvePool, teamInLeaguePool } from "@shared/hosted/playerPool";
import { fetchWithTimeout } from "../lib/http";
import { teamManagersOf, teamNamesOf } from "./rows";

const API = "https://statsapi.mlb.com/api/v1";
const CACHE_MS = 10 * 60_000;
let txCache: { key: string; at: number; items: NewsItem[] } | null = null;

/** MLB transactions between two dates, cached ten minutes. */
export async function fetchTransactions(fromDate: string, toDate: string, fetcher?: (url: string) => Promise<any>): Promise<NewsItem[]> {
  const key = `${fromDate}:${toDate}`;
  if (txCache && txCache.key === key && Date.now() - txCache.at < CACHE_MS) return txCache.items;
  const get = fetcher ?? ((url: string) => fetchWithTimeout(url, { timeoutMs: 20_000 }).then((r) => { if (!r.ok) throw new Error(`transactions HTTP ${r.status}`); return r.json(); }));
  const blob = await get(`${API}/transactions?sportId=1&startDate=${fromDate}&endDate=${toDate}`);
  const items = parseTransactions(blob);
  txCache = { key, at: Date.now(), items };
  return items;
}

export interface RosterRef { playerId: string; franchiseId: string; slot: string | null; name: string; mlbamId: number | null; /** The player's MLB club, positions and age to the tenth, for the news rows (phone Dec 3, team page Dec 11 2026). */ club?: string | null; positions?: string[] | null; age?: number | null }

async function leagueRoster(db: HostedDb, leagueId: string, franchiseId?: string | null): Promise<RosterRef[]> {
  const rows = await db.select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot }).from(hostedRosters)
    .where(franchiseId ? and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)) : eq(hostedRosters.leagueId, leagueId));
  if (rows.length === 0) return [];
  const facts = new Map<string, any>();
  if (await tableExists(db, "players")) {
    const ids = rows.map((r) => r.playerId);
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = await db.select({ id: players.id, name: players.name, mlbamId: players.mlbamId }).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
      for (const f of chunk) facts.set(f.id, f);
    }
  }
  // Hosted phones: club, positions and age for the news rows. Their own read, so a players table without
  // those columns keeps the names above.
  const more = new Map<string, { club: string | null; positions: string[] | null; age: number | null }>();
  if (facts.size) {
    try {
      const ids = Array.from(facts.keys());
      const nowMs = clockNow();
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = await db.select({ id: players.id, team: players.team, positions: players.positions, age: players.age, birthDate: players.birthDate }).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
        // Age to the tenth, as every age on the site prints.
        for (const f of chunk) more.set(f.id, { club: f.team || null, positions: f.positions ?? null, age: decimalAge(f.birthDate ?? null, f.age ?? null, nowMs) });
      }
    } catch { /* names only */ }
  }
  return rows.map((r) => ({ playerId: r.playerId, franchiseId: r.franchiseId, slot: r.slot, name: facts.get(r.playerId)?.name ?? r.playerId, mlbamId: facts.get(r.playerId)?.mlbamId != null ? Number(facts.get(r.playerId).mlbamId) : null, ...(more.get(r.playerId) ?? {}) }));
}

export interface LeagueNewsItem extends NewsItem { playerId: string | null; franchiseId: string | null; franchise: string | null; /** The rostered player's MLB club, positions and age, when the roster read has them. */ club?: string | null; positions?: string[] | null; age?: number | null; /** Player pool: the move took a rostered player outside the league's pool. */ poolExit?: boolean }

/** The league's news: moves on its players over the last `days`, and who sits on the IL right now. */
export async function leagueNews(db: HostedDb, league: { id: string; settings?: any }, opts: { franchiseId?: string | null; days?: number; nowMs?: number; fetcher?: (url: string) => Promise<any>; statuses?: Map<number, PlayerStatus> } = {}): Promise<{ items: LeagueNewsItem[]; from: string; to: string; updatedAt: string }> {
  const nowMs = opts.nowMs ?? clockNow();
  const roster = await leagueRoster(db, league.id, opts.franchiseId ?? null);
  const franchises = await teamNamesOf(db, league.id);
  const fname = new Map<string, string>(franchises.map((f) => [String(f.id), String(f.name)] as [string, string]));
  return rosterNews(roster, fname, { ...opts, nowMs, pool: resolvePool(league.settings) });
}

/**
 * The news on a roster's players: moves over the last `days`, and who sits on the IL right now. `roster` names each
 * player's team (`franchiseId`) and `fname` that team's name. A hosted league's roster above; the synced league look
 * passes a synced league's rosters keyed by the host's team ids.
 */
export async function rosterNews(roster: RosterRef[], fname: ReadonlyMap<string, string>, opts: { pool: ReturnType<typeof resolvePool>; days?: number; nowMs?: number; fetcher?: (url: string) => Promise<any>; statuses?: Map<number, PlayerStatus> }): Promise<{ items: LeagueNewsItem[]; from: string; to: string; updatedAt: string }> {
  const nowMs = opts.nowMs ?? clockNow();
  const pool = opts.pool;
  const to = etDate(nowMs);
  const from = etDate(nowMs, -(opts.days ?? 7));
  const byMlbam = new Map<number, RosterRef>();
  for (const r of roster) if (r.mlbamId != null) byMlbam.set(r.mlbamId, r);
  const items: LeagueNewsItem[] = [];
  if (byMlbam.size > 0) {
    let tx: NewsItem[] = [];
    try { tx = await fetchTransactions(from, to, opts.fetcher); } catch { tx = []; }
    for (const t of tx) {
      const r = t.mlbamId != null ? byMlbam.get(t.mlbamId) : undefined;
      if (!r) continue;
      const poolExit = pool.mode !== "all" && (t.kind === "trade" || t.kind === "signed" || t.kind === "claimed") && !!t.team && !teamInLeaguePool(t.team, pool);
      items.push({ ...t, playerId: r.playerId, franchiseId: r.franchiseId, franchise: fname.get(r.franchiseId) ?? null, ...playerFacts(r), ...(poolExit ? { poolExit: true } : {}) });
    }
    let statuses = opts.statuses;
    if (!statuses) { try { statuses = (await getRawAvailability(to, to)).statusByMlbam; } catch { statuses = undefined; } }
    if (statuses) {
      for (const [mlbam, r] of byMlbam) {
        const s = statuses.get(mlbam);
        if (!s?.il) continue;
        if (items.some((i) => i.playerId === r.playerId && i.kind === "il")) continue;
        items.push({ id: `il:${r.playerId}`, date: to, kind: "injury", mlbamId: mlbam, playerName: r.name, team: null, text: `${r.name} is on the ${ilWords(s.code, s.description)}`, playerId: r.playerId, franchiseId: r.franchiseId, franchise: fname.get(r.franchiseId) ?? null, ...playerFacts(r) });
      }
    }
  }
  items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { items, from, to, updatedAt: new Date(nowMs).toISOString() };
}

/** The roster player's club, positions and age, only where the roster read has them (the synced look's rosters do not). */
function playerFacts(r: RosterRef): Pick<LeagueNewsItem, "club" | "positions" | "age"> {
  return { ...(r.club !== undefined ? { club: r.club } : {}), ...(r.positions !== undefined ? { positions: r.positions } : {}), ...(r.age !== undefined ? { age: r.age } : {}) };
}

const ACTIVE_SLOT = (slot: string | null) => !slot || !isReserveSlot(slot);

export interface IlSweepResult { alerted: number; parked: number; cleared: number }

/**
 * Alert managers whose active players just landed on the IL. Dedupes on
 * settings.ilAlerts[playerId] = status code; clears when the player is back.
 * With rules.roster.il.autoPark the player moves to an open IL slot: the 60-day IL spot when he fits it and
 * one is open (ilAutoParkTarget), so the regular spot stays free.
 */
/**
 * Hardening plan 1.3: the writes the roster read used to do.
 *
 * P0: an activation that would put the roster over its limit no longer runs. The
 * player stays parked, the legality sweep keeps the il_healthy / minors_graduated issue open with
 * a make-room text, and the manager hears once (chat line, notification) that he has to make room
 * and choose the move. settings.activationHeld[playerId] = the day the notice went out; it clears
 * when the player moves, leaves, or room opens (then he moves as before).
 */
export async function activateByRule(db: HostedDb, league: { id: string; name?: string; kind?: string | null; settings: any; seasonYear?: number; mode?: string | null }, roster: { playerId: string; slot: string | null; franchiseId: string; name?: string }[], nowMs = clockNow()): Promise<{ moved: number; held: number }> {
  const out = { moved: 0, held: 0 };
  const parked = roster.filter((r) => isReserveSlot(r.slot));
  const was: Record<string, string> = { ...(league.settings?.activationHeld ?? {}) };
  const held: Record<string, string> = {};
  const finish = async () => {
    // An override covers a player only while he sits in its spot: one who left it takes it with him.
    const stale = staleOverrides(slotOverridesOf(league.settings), roster);
    if (stale.length) await clearSlotOverrides(db, league, stale, nowMs).catch((e) => console.warn("[hosted-news] slot overrides:", e));
    if (JSON.stringify(was) !== JSON.stringify(held)) await patchLeagueSettings(db, league.id, (s) => ({ ...s, activationHeld: held }), nowMs).catch((e) => console.warn("[hosted-news] activation hold:", e));
    return out;
  };
  if (parked.length === 0) return finish();
  const today = etDate(nowMs);
  // The IL clock is rosterStatusFor's (shared rules ilActivationClock): paused in Offseason Mode, and a date left from
  // the offseason restarts on the season's first day, so nobody is benched on day one.
  const st = await rosterStatusFor(db, league, parked.map((r) => ({ playerId: r.playerId, slot: r.slot })), { today, write: true });
  const rules = resolveRules(league.settings?.rules);
  const limit = rosterLimitOf(league, nowMs);
  // Minors grace: a graduated player keeps his minors spot for the grace days, counted from the
  // day the nightly sweep first saw him graduate (settings.legality.lapses), as the legality issue counts them.
  const lapseDates: Record<string, string> = league.settings?.legality?.lapses ?? {};
  const minorsGraceOver = (franchiseId: string, playerId: string) => daysBetween(lapseDates[lapseKey(franchiseId, playerId, "minors_graduated")] ?? today, today) >= reserveGraceDays(rules, "minors_graduated");
  let franchises: Map<string, any> | null = null;
  const weekHolds = weekHoldsFor(db, league, nowMs);
  for (const r of parked) {
    const s = st.get(r.playerId); if (!s) continue;
    const graduate = isMinorsSlot(r.slot) && !s.minorsOk && (s.overrideEnded || (rules.roster.minors.autoGraduate && minorsGraceOver(r.franchiseId, r.playerId)));
    const due = isIlSlot(r.slot) && s.activationDue;
    if (!graduate && !due) continue;
    // A locked week holds the reserve spots, as it holds the manager's own move; he comes up when it reopens.
    if (await weekHolds(r.playerId)) { if (was[r.playerId]) held[r.playerId] = was[r.playerId]; continue; }
    const mine = roster.filter((x) => x.franchiseId === r.franchiseId);
    if (!activationRoom(rules, limit, mine, r.playerId, reserveRosterOf(league.settings))) {
      out.held++;
      held[r.playerId] = was[r.playerId] ?? today;
      if (was[r.playerId]) continue; // the manager already heard
      // Only the sweep that records the hold tells the manager: two sweeps at once (two servers during a deploy) both
      // read no hold from their own copy of the settings, and the second one's claim finds it set.
      if (!(await claimLeagueSettingsKey(db, league.id, "activationHeld", r.playerId, today, { onlyIfAbsent: true, nowMs }))) continue;
      if (!franchises) franchises = new Map<string, any>((await teamManagersOf(db, league.id)).map((f) => [f.id, f]));
      const f = franchises.get(r.franchiseId);
      const name = r.name ?? r.playerId;
      const line = s.overrideEnded ? overrideHeldText(name, f?.name ?? "the team") : graduate
        ? `${name} has graduated from the minors, but ${f?.name ?? "the team"}'s roster is full. Drop or move a player to make room, then move him up.`
        : `${name} is ${isIl60Slot(r.slot) ? "off the 60-day IL" : "healthy"} and his ${rules.roster.il.graceDays}-day IL grace period is over, but ${f?.name ?? "the team"}'s roster is full. Drop or move a player to make room, then activate him.`;
      await postSystemMessage(db, league.id, line).catch(() => {});
      if (f?.userId) {
        await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: league.id, draftId: null, type: "legality_issue", payload: { leagueName: league.name ?? null, teamName: f.name, issues: [line], playerId: r.playerId, url: `/leagues/fun/${league.id}` }, scheduledAt: new Date(nowMs) }).catch(() => {});
      }
      await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "roster_activation_held", payload: { franchiseId: r.franchiseId, playerId: r.playerId, from: r.slot, why: s.overrideEnded ? "override_ended" : graduate ? "graduated" : "grace_over", reason: "roster_full" } });
      continue;
    }
    const from = r.slot;
    await db.update(hostedRosters).set({ slot: "bench" }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, r.franchiseId), eq(hostedRosters.playerId, r.playerId)));
    r.slot = "bench"; // the next activation on this team counts him as active
    // A plan saved earlier for a day ahead leaves him where this move put him.
    await dropFromPlans(db, r.franchiseId, [r.playerId], shiftIsoDay(today, 1)).catch(() => 0);
    await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "roster_activated_by_rule", payload: { franchiseId: r.franchiseId, playerId: r.playerId, from, why: s.overrideEnded ? "override_ended" : graduate ? "graduated" : "grace_over" } });
    out.moved++;
  }
  return finish();
}

/** weeklyRoster.weekHoldsReserve with the week read once per sweep. */
function weekHoldsFor(db: HostedDb, league: any, nowMs: number): (playerId: string) => Promise<boolean> {
  let wl: Promise<WeekLock> | null = null;
  return async (playerId) => {
    if (!isWeekly(league)) return false;
    wl ??= weekLock(db, league, nowMs);
    return weekHoldsReserve(db, league, playerId, nowMs, await wl);
  };
}

/** An ilAlerts value for a stint the league heard about while a locked week held the IL spots; the auto-park waits. */
const PARK_LATER = "|park-later";

export async function sweepIlAlerts(db: HostedDb, league: { id: string; name?: string; kind?: string | null; settings: any; state?: string }, nowMs = clockNow(), statuses?: Map<number, PlayerStatus>): Promise<IlSweepResult> {
  const out: IlSweepResult = { alerted: 0, parked: 0, cleared: 0 };
  const roster = await leagueRoster(db, league.id);
  if (roster.length === 0) return out;
  const st = statuses ?? (await getRawAvailability(etDate(nowMs), etDate(nowMs)).then((a) => a.statusByMlbam).catch(() => null));
  if (!st) return out;
  const rules = resolveRules(league.settings?.rules);
  const seen: Record<string, string> = { ...(league.settings?.ilAlerts ?? {}) };
  const next: Record<string, string> = {};
  const franchises = await teamManagersOf(db, league.id);
  const fr = new Map<string, any>(franchises.map((f) => [f.id, f]));
  const ilSlot = league.kind === "playoff_draft" ? "IR" : "il";
  const il60Slot = league.kind === "playoff_draft" ? "IR60" : "il60";
  const ilSpots = Number(league.settings?.roster?.slots?.IL ?? league.settings?.roster?.slots?.IR ?? league.settings?.roster?.slots?.il ?? 0);
  const il60Spots = Number(league.settings?.roster?.slots?.IL60 ?? league.settings?.roster?.slots?.IR60 ?? league.settings?.roster?.slots?.il60 ?? 0);
  const autoPark = rules.roster.il.autoPark && (ilSpots > 0 || il60Spots > 0);
  const weekHolds = weekHoldsFor(db, league, nowMs);
  const parkNow = async (r: (typeof roster)[number], s: PlayerStatus): Promise<"il60" | "il" | null> => {
    const usedIn = (fam: readonly string[]) => roster.filter((x) => x.franchiseId === r.franchiseId && fam.includes(String(x.slot ?? ""))).length;
    // Who Fits an IL Spot: a stint the league's rule leaves out never takes the regular spot.
    const parkedIn = ilAutoParkTarget(ilQualifiesForSlot(s, rules, il60Slot), { il: ilQualifies(s, rules) ? ilSpots - usedIn(reserveFamily(ilSlot)) : 0, il60: il60Spots - usedIn(reserveFamily(il60Slot)) });
    if (!parkedIn) return null;
    const to = parkedIn === "il60" ? il60Slot : ilSlot;
    await db.update(hostedRosters).set({ slot: to }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, r.franchiseId), eq(hostedRosters.playerId, r.playerId)));
    r.slot = to; out.parked++;
    // A plan saved earlier for a day ahead leaves him on the IL.
    await dropFromPlans(db, r.franchiseId, [r.playerId], shiftIsoDay(etDate(nowMs), 1)).catch(() => 0);
    return parkedIn;
  };
  for (const r of roster) {
    const s = r.mlbamId != null ? st.get(r.mlbamId) : undefined;
    if (!s?.il) continue;
    // A rehab assignment (RA) is the tail of a stint the league already heard about, never a new one.
    if (s.code === "RA") { if (seen[r.playerId]) next[r.playerId] = seen[r.playerId]; continue; }
    next[r.playerId] = s.code;
    if (!ACTIVE_SLOT(r.slot)) continue;
    if (seen[r.playerId] === s.code) continue;
    // A locked week holds the IL spots, as it holds the manager's own park, so the auto-park waits for the
    // week to reopen. The league hears about the stint now; the stint is recorded with PARK_LATER until he is parked.
    const holds = autoPark && (await weekHolds(r.playerId));
    if (seen[r.playerId] === s.code + PARK_LATER) {
      if (holds) { next[r.playerId] = seen[r.playerId]; continue; }
      if (!(await claimLeagueSettingsKey(db, league.id, "ilAlerts", r.playerId, s.code, { nowMs }))) continue;
      const parkedIn = autoPark ? await parkNow(r, s) : null;
      if (parkedIn) {
        const f = fr.get(r.franchiseId);
        await postSystemMessage(db, league.id, `${r.name} moved to ${f?.name ?? "the team"}'s ${parkedIn === "il60" ? "60-day IL" : "IL"} spot now that lineups have reopened.`, { discord: false }).catch(() => {});
        await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "il_auto_park", payload: { playerId: r.playerId, franchiseId: r.franchiseId, code: s.code, to: r.slot } });
      }
      continue;
    }
    if (holds) next[r.playerId] = s.code + PARK_LATER;
    // Only the sweep that records this stint parks him and tells the league: two sweeps at once (two servers during a
    // deploy) both read the stint as new from their own copy of the settings, and the second one's claim finds it set.
    if (!(await claimLeagueSettingsKey(db, league.id, "ilAlerts", r.playerId, next[r.playerId], { nowMs }))) continue;
    const f = fr.get(r.franchiseId);
    const words = ilWords(s.code, s.description);
    let parked = false;
    let parkedIn: "il60" | "il" | null = null;
    if (autoPark && !holds) {
      parkedIn = await parkNow(r, s);
      parked = parkedIn != null;
    }
    const line = parked ? `${r.name} went on the ${words} and moved to ${f?.name ?? "the team"}'s ${parkedIn === "il60" ? "60-day IL" : "IL"} spot.` : `${r.name} (${f?.name ?? "a team"}) went on the ${words}.`;
    await postSystemMessage(db, league.id, line, { discord: false }).catch(() => {});
    discordInBackground(postInjuryCard(db, league.id, { name: r.name, team: f?.name ?? null, words, parked, playerId: r.playerId }));
    if (f?.userId && wantsNotification("il_alert", prefsOf(league.settings, f.userId))) {
      await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: league.id, type: "il_alert", payload: { ...(await teamTag(db, league.id, f)), playerId: r.playerId, name: r.name, code: s.code, words, parked, leagueName: league.name ?? null, url: `/leagues/fun/${league.id}` }, scheduledAt: new Date(nowMs) });
    }
    await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "il_alert", payload: { playerId: r.playerId, franchiseId: r.franchiseId, code: s.code, parked } });
    out.alerted++;
  }
  out.cleared = Object.keys(seen).filter((k) => !next[k]).length;
  if (JSON.stringify(seen) !== JSON.stringify(next)) {
    await patchLeagueSettings(db, league.id, (s) => ({ ...s, ilAlerts: next }), nowMs);
  }
  return out;
}

/** Every in-season league, on the worker's cadence. */
export async function sweepIlAlertsAll(db: HostedDb, nowMs = clockNow()): Promise<IlSweepResult & { leagues: number }> {
  const leagues = await db.select().from(hostedLeagues).where(inSeasonLive());
  const out = { alerted: 0, parked: 0, cleared: 0, leagues: leagues.length };
  if (leagues.length === 0) return out;
  let statuses: Map<number, PlayerStatus> | null = null;
  try { statuses = (await getRawAvailability(etDate(nowMs), etDate(nowMs))).statusByMlbam; } catch { return out; }
  for (const league of leagues) {
    try { const r = await sweepIlAlerts(db, league, nowMs, statuses); out.alerted += r.alerted; out.parked += r.parked; out.cleared += r.cleared; }
    catch (e) { console.warn(`[hosted-news] IL sweep ${league.id}:`, e); }
    // Hardening plan 1.3: cleared-date stamps and rule activations happen here, never on a read.
    try { await activateByRule(db, league, await leagueRoster(db, league.id), nowMs); }
    catch (e) { console.warn(`[hosted-news] activation ${league.id}:`, e); }
  }
  return out;
}
