/**
 * Lineup intelligence sweeps (dynasty build plan 6.6):
 *   lock alerts   two hours before the day's first pitch, every manager with
 *                 a fixable lineup problem gets one notice for the day
 *   promotions    a parked prospect who shows up on an MLB active roster
 *                 gets one notice per call-up
 *   daily recap   each morning, what your team did yesterday and where it sits
 * IL auto-swap itself lives in newsFeed.sweepIlAlerts (plan 5.3).
 */
import { positionOverrideOf } from "@shared/hosted/commishOverrides";
import { teamTag } from "./actingFranchise";
import { and, eq, inArray, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { inSeasonLive } from "./leagueScope";


import { scoresByDay, countedStartersByDay, bestBallOn } from "./dayLineups";
import { etHour } from "@shared/hosted/etTime";
import { hostedLeagues, hostedNotifications } from "../../shared/models/hostedLeagues";
import { players } from "../../shared/models/players";
import type { HostedDb } from "./core/db";
import { tableExists } from "./schemaProbe";
import { etDate } from "./scoring/statSync";
import { gamesOn, gamesBetween, isFinalStatus, type ScheduleGame, earliestLockMs } from "./fun/daySchedule";
import { getRawAvailability, type PlayerStatus } from "./availability";
import { teamIdFor } from "./fun/mlbTeams";
import { prefsOf, wantsNotification } from "./fun/notifyPrefs";
import { playerTotals } from "./scoring/ledger";
import { floorRead } from "@shared/hosted/scoringExtras";
import { rankedFranchiseIds } from "./draftOrder";
import { lineupIssues, probablesWindow, type LineupPlayer, type LineupIssue } from "@shared/hosted/lineupIntel";
import { pointsScore, DEFAULT_POINTS_WEIGHTS, derivedStat, DEFAULT_ROTO_CATS, isPointsFormat, scoringContext, statShort } from "@shared/hosted/scoringFormats";
import { STANDARD_SLOTS, isMinorsSlot, isReserveSlot, normalizeCustomSlots } from "@shared/hosted/rosterSlots";
import { resolveRules } from "@shared/hosted/rules";
import { rosteredSlotsOf, teamManagersOf, teamSlotsOf } from "./rows";
import { eligiblePositionsFor } from "./eligibility";
import { ordinal } from "@shared/hosted/ordinal";

export interface IntelDeps { statuses?: Map<number, PlayerStatus>; games?: ScheduleGame[]; facts?: Map<string, { name: string; team: string; positions: string[]; mlbamId: number | null }> }

const LINEUP_KINDS = new Set(["dynasty", "playoff_draft", "long_ball"]);
const isLineupLeague = (l: { kind?: string | null }) => !l.kind || LINEUP_KINDS.has(l.kind);
/** The scoring a recap reads off a league's settings (jsonb): the league's own, else its game's. */
type ScoringRead = { format?: string; weights?: Record<string, number>; categories?: string[] };
type RecapLeague = typeof hostedLeagues.$inferSelect & { settings: { scoring?: ScoringRead; game?: ScoringRead } | null };

async function factsFor(db: HostedDb, ids: string[], deps: IntelDeps) {
  if (deps.facts) return deps.facts;
  const out = new Map<string, { name: string; team: string; positions: string[]; mlbamId: number | null }>();
  if (ids.length && (await tableExists(db, "players"))) {
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions, mlbamId: players.mlbamId }).from(players).where(inArray(players.id, ids.slice(i, i + 500)));
      for (const p of chunk) out.set(p.id, { name: p.name, team: p.team, positions: (p.positions ?? []) as string[], mlbamId: p.mlbamId != null ? Number(p.mlbamId) : null });
    }
  }
  return out;
}

/**
 * A team's players with today's facts, ready for the checker. Their positions are the league's own (eligiblePositionsFor),
 * as the team page seats them: the sitewide list left a starter who earned his spot here out of it, and an LF, CF or RF spot open whoever held it.
 */
export async function lineupPlayers(db: HostedDb, league: any, franchiseId: string, date: string, deps: IntelDeps = {}): Promise<LineupPlayer[]> {
  const rows = await teamSlotsOf(db, league.id, franchiseId);
  if (rows.length === 0) return [];
  const facts = await factsFor(db, rows.map((r) => r.playerId), deps);
  const eligible = deps.facts ? null : await eligiblePositionsFor(db, league, [...facts.keys()]);
  const games = deps.games ?? (await gamesOn(db, date).catch(() => [] as ScheduleGame[]));
  const playing = new Set<number>();
  for (const g of games) if (!isFinalStatus(g.status)) { playing.add(g.homeTeamId); playing.add(g.awayTeamId); }
  const statuses = deps.statuses ?? (await getRawAvailability(date, date).then((a) => a.statusByMlbam).catch(() => new Map<number, PlayerStatus>()));
  return rows.map((r) => {
    const f = facts.get(r.playerId);
    const tid = f?.team ? teamIdFor(f.team) : null;
    const st = f?.mlbamId != null ? statuses.get(f.mlbamId) : undefined;
    const parked = isMinorsSlot(r.slot);
    return { playerId: r.playerId, name: f?.name ?? r.playerId, positions: positionOverrideOf(league.settings, r.playerId) ?? eligible?.get(r.playerId) ?? f?.positions ?? [], slot: r.slot, onIl: !!st?.il, hasGame: tid != null && playing.has(tid), promoted: parked && !!st && !st.il };
  });
}

/** A league's lineup problems for one team's players: the roster shape, starter floors and custom slots from its settings. */
export function leagueLineupIssues(league: any, ps: LineupPlayer[]): LineupIssue[] {
  const slots = league.settings?.roster?.slots && Object.keys(league.settings.roster.slots).length ? league.settings.roster.slots : league.settings?.game?.rosterSlots ?? STANDARD_SLOTS;
  return lineupIssues(ps, slots, resolveRules(league.settings?.rules).roster.minActive, normalizeCustomSlots(league.settings?.roster?.customSlots));
}

/** Not in the lineup: the bench, or parked on the IL, in the minors or another reserve slot. */
export const isBenchSlot = (sl: string | null) => !sl || /^(bn|bench)$/i.test(sl) || isReserveSlot(sl);
const isIlSlot = (sl: string | null) => /^(il|il60|ir|ir60)$/i.test(String(sl ?? ""));

export interface LineupCheck { date: string; issues: LineupIssue[]; starters: number; playing: number; il: { used: number; slots: number }; lockMs: number | null }

/**
 * Today's lineup at a glance (the My Team rail's Lineup Check, Oct 14 2026): the problems to fix before lock, how
 * many seated starters have a game, and IL spots used. Starters are the players seated in a lineup slot.
 */
export async function lineupCheck(db: HostedDb, league: any, franchiseId: string, date: string, deps: IntelDeps = {}): Promise<LineupCheck> {
  const ps = await lineupPlayers(db, league, franchiseId, date, deps);
  const starters = ps.filter((p) => !isBenchSlot(p.slot));
  const ilSlots = Object.entries(league.settings?.roster?.slots ?? {}).filter(([k]) => isIlSlot(k)).reduce((n, [, v]) => n + (Number(v) || 0), 0);
  return {
    date,
    issues: ps.length ? leagueLineupIssues(league, ps) : [],
    starters: starters.length,
    playing: starters.filter((p) => p.hasGame && !p.onIl).length,
    il: { used: ps.filter((p) => isIlSlot(p.slot)).length, slots: ilSlots },
    lockMs: await earliestLockMs(db, date).catch(() => null),
  };
}

export interface ProbableStart { playerId: string; name: string; team: string | null; dates: { date: string; opponent: string | null; home: boolean }[] }

/**
 * A team's listed probable starts from `from` through `to` (the rail's Probable Starts, Oct 14 2026), off the
 * schedule feed's probable pitchers. Active players only (not IL or minors); two-start pitchers come first.
 */
export async function teamProbableStarts(db: HostedDb, league: any, franchiseId: string, from: string, to: string): Promise<ProbableStart[]> {
  const rows = await teamSlotsOf(db, league.id, franchiseId);
  const active = rows.filter((r) => !isReserveSlot(r.slot));
  if (active.length === 0) return [];
  const facts = await factsFor(db, active.map((r) => r.playerId), {});
  const byMlbam = new Map<number, string>();
  for (const r of active) { const m = facts.get(r.playerId)?.mlbamId; if (m != null) byMlbam.set(m, r.playerId); }
  const games = await gamesBetween(db, from, to).catch(() => [] as ScheduleGame[]);
  const out = new Map<string, ProbableStart>();
  for (const g of [...games].sort((a, b) => String(a.gameDate).localeCompare(String(b.gameDate)))) {
    for (const side of ["home", "away"] as const) {
      const mlbam = side === "home" ? g.homeProbableMlbam : g.awayProbableMlbam;
      const pid = mlbam != null ? byMlbam.get(Number(mlbam)) : undefined;
      if (!pid) continue;
      const f = facts.get(pid);
      const row = out.get(pid) ?? { playerId: pid, name: f?.name ?? pid, team: f?.team ?? null, dates: [] };
      if (!row.dates.some((d) => d.date === g.gameDate)) row.dates.push({ date: g.gameDate, opponent: side === "home" ? g.awayAbbrev : g.homeAbbrev, home: side === "home" });
      out.set(pid, row);
    }
  }
  return Array.from(out.values()).sort((a, b) => b.dates.length - a.dates.length || a.dates[0].date.localeCompare(b.dates[0].date));
}

/**
 * The rail's Probable Starts for a team (GET /api/hosted/leagues/:id/fun/probables, and the app's
 * GET /leagues/:id/team/:franchiseId/probables): its listed starts from today through `askedTo` (probablesWindow), and
 * how many in all.
 */
export async function probableStartsRead(db: HostedDb, league: any, franchiseId: string, askedTo: unknown, nowMs: number): Promise<{ from: string; to: string; total: number; starts: ProbableStart[] }> {
  const { from, to } = probablesWindow(nowMs, askedTo);
  const starts = await teamProbableStarts(db, league, franchiseId, from, to);
  return { from, to, total: starts.reduce((n, st) => n + st.dates.length, 0), starts };
}

export interface LockSweep { alerted: number; promotions: number; leagues: number }

/** Lock alerts and promotion notices for every in-season lineup league. */
export async function sweepLineupAlerts(db: HostedDb, nowMs = clockNow(), deps: IntelDeps = {}, leadMs = 2 * 3_600_000): Promise<LockSweep> {
  const date = etDate(nowMs);
  const out: LockSweep = { alerted: 0, promotions: 0, leagues: 0 };
  const leagues = (await db.select().from(hostedLeagues).where(inSeasonLive())).filter(isLineupLeague);
  if (leagues.length === 0) return out;
  const lock = deps.games ? (deps.games.map((g) => g.startUtc ? new Date(g.startUtc).getTime() : null).filter((t): t is number => t != null).sort((a, b) => a - b)[0] ?? null) : await earliestLockMs(db, date);
  const inWindow = lock != null && nowMs >= lock - leadMs && nowMs < lock;
  let statuses = deps.statuses;
  if (!statuses) { try { statuses = (await getRawAvailability(date, date)).statusByMlbam; } catch { statuses = new Map(); } }
  const games = deps.games ?? (await gamesOn(db, date).catch(() => [] as ScheduleGame[]));
  for (const league of leagues) {
    // A Playoff Draft league has a lineup to fix only when starters score and it has a roster shape; otherwise the
    // standard slots would flag an "open C spot" on every team every day.
    if (league.kind === "playoff_draft" && !scoresByDay(league)) continue;
    out.leagues++;
    const franchises = await teamManagersOf(db, league.id);
    const sent = await db.select({ userId: hostedNotifications.userId, type: hostedNotifications.type, payload: hostedNotifications.payload }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, league.id), inArray(hostedNotifications.type, ["lock_alert", "promotion_alert"]), sql`${hostedNotifications.payload}->>'date' = ${date}`));
    // One lock alert a day per team (a manager with two teams hears about each); an older alert with no team covers all of theirs.
    const lockDone = new Set(sent.filter((s) => s.type === "lock_alert").map((s) => `${s.userId}:${(s.payload as { forFranchiseId?: string } | null)?.forFranchiseId ?? "*"}`));
    const promoDone = new Set(sent.filter((s) => s.type === "promotion_alert").map((s) => `${s.userId}:${(s.payload as { playerId?: string } | null)?.playerId}`));
    for (const f of franchises) {
      if (!f.userId) continue;
      const prefs = prefsOf(league.settings, f.userId);
      if (!wantsNotification("lock_alert", prefs)) continue;
      const ps = await lineupPlayers(db, league, f.id, date, { ...deps, statuses, games });
      if (ps.length === 0) continue;
      const issues = leagueLineupIssues(league, ps);
      const promos = issues.filter((i) => i.kind === "promoted");
      for (const pr of promos) {
        if (promoDone.has(`${f.userId}:${pr.playerId}`)) continue;
        await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: league.id, type: "promotion_alert", payload: { ...(await teamTag(db, league.id, f)), date, playerId: pr.playerId, name: pr.name, line: pr.line, leagueName: league.name, url: `/leagues/fun/${league.id}` }, scheduledAt: new Date(nowMs) });
        out.promotions++;
      }
      const fixable = issues.filter((i) => i.kind !== "promoted");
      // Best ball (P0, Sep 26 2026): the engine seats the lineup, so there is nothing to fix before the lock.
      if (inWindow && fixable.length && !lockDone.has(`${f.userId}:*`) && !lockDone.has(`${f.userId}:${f.id}`) && !bestBallOn(league)) {
        await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: league.id, type: "lock_alert", payload: { ...(await teamTag(db, league.id, f)), date, lockAt: new Date(lock as number).toISOString(), issues: fixable.slice(0, 5).map((i: LineupIssue) => i.line), count: fixable.length, leagueName: league.name, url: `/leagues/fun/${league.id}` }, scheduledAt: new Date(nowMs) });
        out.alerted++;
      }
    }
  }
  return out;
}

export interface RecapSweep { sent: number; leagues: number }

/** Yesterday in one email: what your active roster did, your top player, where you sit. Once a day after 10am ET. */
export async function sendDailyRecaps(db: HostedDb, nowMs = clockNow(), deps: IntelDeps = {}): Promise<RecapSweep> {
  const out: RecapSweep = { sent: 0, leagues: 0 };
  if (etHour(nowMs) < 10) return out;
  const yesterday = etDate(nowMs, -1);
  const leagues = (await db.select().from(hostedLeagues).where(inSeasonLive())).filter(isLineupLeague) as RecapLeague[];
  for (const league of leagues) {
    out.leagues++;
    const franchises = await teamManagersOf(db, league.id);
    const wanted = franchises.filter((f) => f.userId && wantsNotification("daily_recap", prefsOf(league.settings, f.userId)));
    if (wanted.length === 0) continue;
    const sent = await db.select({ userId: hostedNotifications.userId, payload: hostedNotifications.payload }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "daily_recap"), sql`${hostedNotifications.payload}->>'date' = ${yesterday}`));
    // One recap a day per team (TM-05, as the lock alert's TM-01): a manager with two teams hears about each, and a run cut
    // off between them still sends the second. An older recap with no team covers all of theirs.
    const done = new Set(sent.map((s) => `${s.userId}:${(s.payload as { forFranchiseId?: string } | null)?.forFranchiseId ?? "*"}`));
    const todo = wanted.filter((f) => !done.has(`${f.userId}:*`) && !done.has(`${f.userId}:${f.id}`));
    if (todo.length === 0) continue;
    const rosters = await rosteredSlotsOf(db, league.id);
    const facts = await factsFor(db, Array.from(new Set<string>(rosters.map((r) => String(r.playerId)))), deps);
    const { ranked } = await rankedFranchiseIds(db, league.id).catch(() => ({ ranked: [] as string[], source: "draft_position" as const }));
    const format = league.settings?.scoring?.format ?? league.settings?.game?.format ?? "roto_5x5";
    const points = isPointsFormat(format);
    const weights = league.settings?.scoring?.weights ?? league.settings?.game?.weights ?? DEFAULT_POINTS_WEIGHTS;
    const cats: string[] = league.settings?.scoring?.categories ?? league.settings?.game?.categories ?? DEFAULT_ROTO_CATS;
    for (const f of todo) {
      // Hardening plan 1.3: the email sums the players who counted yesterday (the seated starters, or best ball's pick),
      // the same rows the day was scored from.
      const active = rosters.filter((r) => r.franchiseId === f.id && !isReserveSlot(r.slot)).map((r) => r.playerId);
      const seated = scoresByDay(league) ? (await countedStartersByDay(db, league, f.id, [yesterday]).catch(() => new Map<string, string[]>())).get(yesterday) ?? [] : [];
      const ids = seated.length ? seated : active;
      const totals = ids.length ? await playerTotals(db, ids, yesterday, yesterday, floorRead(league.settings)) : new Map();
      const lines = Array.from(totals.entries()) as [string, Record<string, number>][];
      const team: Record<string, number> = {};
      for (const [, l] of lines) for (const [k, v] of Object.entries(l)) team[k] = (team[k] ?? 0) + v;
      const sctx = scoringContext(league.settings);
      const top = lines.map(([pid, l]) => ({ pid, pts: pointsScore(l, weights, sctx), l })).sort((a, b) => b.pts - a.pts)[0];
      const summary = points ? `${Math.round(pointsScore(team, weights, sctx) * 10) / 10} points` : cats.slice(0, 5).map((c) => { const v = derivedStat(c, team, sctx); return `${statShort(c, sctx)} ${v == null ? "-" : Number.isInteger(v) ? v : v.toFixed(3)}`; }).join(", ");
      const place = ranked.indexOf(f.id) + 1;
      const line = `${f.name} yesterday: ${lines.length ? summary : "no games"}${top && top.pts > 0 ? `. ${facts.get(top.pid)?.name ?? top.pid} led the way` : ""}${place ? `. You sit ${ordinal(place)} of ${ranked.length}` : ""}.`;
      await db.insert(hostedNotifications).values({ userId: f.userId as string, leagueId: league.id, type: "daily_recap", payload: { ...(await teamTag(db, league.id, f)), date: yesterday, line, summary, top: top ? { playerId: top.pid, name: facts.get(top.pid)?.name ?? top.pid, points: top.pts } : null, place: place || null, leagueName: league.name, url: `/leagues/fun/${league.id}` }, scheduledAt: new Date(nowMs) });
      out.sent++;
    }
  }
  return out;
}

