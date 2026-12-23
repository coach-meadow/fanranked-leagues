/**
 * Side games inside a league (dynasty build plan 7.8). Weekly pick-em: in
 * head-to-head leagues everyone calls each matchup; elsewhere everyone names
 * the week's top team, settled from the week's standings. Prospect bracket:
 * the commissioner seeds the league's rostered prospects by rank, members
 * fill a bracket before round one closes, each round is decided by a league
 * vote (ties to the better seed), entries score 1/2/4/8 per round. Entries
 * and votes live in hosted_side_games (migration 0071, gated on the probe);
 * the bracket itself sits in settings.sideGames.bracket.
 */
import { and, asc, eq, inArray, like } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { matchupScope, matchupColumns } from "./seasonEngine";
import { fmtIsoDay } from "@shared/hosted/etTime";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedSideGames, SIDE_GAMES_TABLE } from "../../shared/models/hostedSideGames";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { players } from "../../shared/models/players";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { seasonStandings } from "./seasonEngine";
import { etDate } from "./scoring/statSync";
import { defaultRanks, type RankLookup } from "./tradeValues";
import { postSystemMessage } from "./fun/onboarding";
import { dynastyTradeRank } from "@shared/rankValue";
import { PICKEM_GAME, BRACKET_GAME, BRACKET_VOTE_GAME, BRACKET_SIZES, mondayOf, addDays, validatePickemPicks, scorePickem, buildBracket, pairingsFor, tallyRound, advanceBracket, validateBracketEntry, scoreBracketEntry, roundsFor, bracketRoundName, type Bracket, type BracketEntry, type PickemPicks, type BracketSize, type PickemResult, type Seed } from "@shared/hosted/sideGames";
import { actsAsCommissioner } from "./viewAs";
import { leagueById } from "./rows";

export const sideGamesOn = (db: HostedDb) => tableExists(db, SIDE_GAMES_TABLE);
const isH2h = (league: any) => { const f = league.settings?.scoring?.format ?? league.settings?.game?.format ?? ""; return f === "h2h_categories" || f === "h2h_points"; };

async function upsert(db: HostedDb, leagueId: string, game: string, key: string, userId: string, payload: any) {
  await db.insert(hostedSideGames).values({ leagueId, game, key, userId, payload }).onConflictDoUpdate({ target: [hostedSideGames.leagueId, hostedSideGames.game, hostedSideGames.key, hostedSideGames.userId], set: { payload, updatedAt: new Date(clockNow()) } });
}
type SideGameRow = typeof hostedSideGames.$inferSelect;
async function rows(db: HostedDb, leagueId: string, game: string, key?: string) {
  return db.select().from(hostedSideGames).where(key ? and(eq(hostedSideGames.leagueId, leagueId), eq(hostedSideGames.game, game), eq(hostedSideGames.key, key)) : and(eq(hostedSideGames.leagueId, leagueId), eq(hostedSideGames.game, game)));
}
async function people(db: HostedDb, leagueId: string) {
  const fr = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)).orderBy(asc(hostedFranchises.draftPosition));
  const byUser = new Map<string, { id: string; name: string }>();
  for (const f of fr) if (f.userId) byUser.set(String(f.userId), { id: f.id, name: f.name });
  return { franchises: fr as { id: string; name: string; userId: string | null }[], byUser };
}

// ── Weekly pick-em ─────────────────────────────────────────────────────────

async function weekResultTop(db: HostedDb, league: any, monday: string): Promise<string | null> {
  const res: any = await seasonStandings(db, league.id, monday, addDays(monday, 6));
  const st: any = res?.standings;
  const rows: any[] = Array.isArray(st) ? st : Array.isArray(st?.totals) ? st.totals : Array.isArray(st?.rows) ? st.rows : [];
  if (!rows.length) return null;
  const ranked = rows.some((r) => r.rank != null) ? [...rows].sort((a, b) => Number(a.rank) - Number(b.rank)) : rows.some((r) => r.points != null) ? [...rows].sort((a, b) => Number(b.points) - Number(a.points)) : rows;
  return ranked[0]?.franchiseId ?? null;
}

/**
 * The games a week's pick-em offers. A team plays one game a week in most leagues, so every game is offered. When a
 * team plays several (opponentsPerPeriod above 1) the week would be 100+ picks; offer a set where each team is in one
 * game, taken in a stable order (team ids), so a week has about teams/2 picks.
 */
export function pickemGames<T extends { id: string; franchiseA: string; franchiseB: string | null }>(list: T[]): T[] {
  const seen = new Set<string>();
  let repeats = false;
  for (const m of list) {
    for (const t of [m.franchiseA, m.franchiseB]) if (t) { if (seen.has(t)) repeats = true; seen.add(t); }
    if (repeats) break;
  }
  if (!repeats) return list;
  const used = new Set<string>();
  const out: T[] = [];
  const ordered = [...list].sort((x, y) => x.franchiseA.localeCompare(y.franchiseA) || String(x.franchiseB).localeCompare(String(y.franchiseB)) || x.id.localeCompare(y.id));
  for (const m of ordered) {
    if (!m.franchiseB || used.has(m.franchiseA) || used.has(m.franchiseB)) continue;
    used.add(m.franchiseA); used.add(m.franchiseB); out.push(m);
  }
  return out;
}

export async function pickemView(db: HostedDb, league: any, userId: string | null, today = etDate(clockNow())) {
  if (!(await sideGamesOn(db))) return { on: false as const };
  const { franchises, byUser } = await people(db, league.id);
  const name = (id: string) => franchises.find((f) => f.id === id)?.name ?? "team";
  const mode: "h2h" | "top" = isH2h(league) ? "h2h" : "top";
  const entries = await rows(db, league.id, PICKEM_GAME);
  let open: any = null;
  const settled: { key: string; label: string; result: PickemResult }[] = [];
  if (mode === "h2h") {
    const ms = await db.select(await matchupColumns(db)).from(hostedMatchups).where(await matchupScope(db, league)).orderBy(asc(hostedMatchups.week));
    const weeks = new Map<number, any[]>();
    for (const m of ms) { if (m.playoffRound != null && m.playoffRound !== undefined) continue; weeks.set(m.week, [...(weeks.get(m.week) ?? []), m]); }
    for (const [week, all] of Array.from(weeks.entries()).sort((a, b) => a[0] - b[0])) {
      const list = pickemGames(all);
      const starts = String(list[0].startsOn).slice(0, 10);
      const key = `w${week}`;
      if (starts > today) { if (!open) open = { key, label: `Week ${week}`, locksOn: starts, matchups: list.map((m) => ({ id: m.id, a: { id: m.franchiseA, name: name(m.franchiseA) }, b: { id: m.franchiseB, name: name(m.franchiseB) } })) }; continue; }
      if (list.every((m) => m.status === "final" && m.result)) {
        const winners: Record<string, "a" | "b" | "tie"> = {};
        for (const m of list) winners[m.id] = m.result.winner === "a" ? "a" : m.result.winner === "b" ? "b" : "tie";
        settled.push({ key, label: `Week ${week}`, result: { winners } });
      }
    }
  } else {
    const next = mondayOf(addDays(today, 7));
    open = { key: next, label: `Week of ${next}`, locksOn: next, teams: franchises.map((f) => ({ id: f.id, name: f.name })) };
    const keys = Array.from(new Set<string>(entries.map((e) => String(e.key)))).filter((k: string) => addDays(k, 6) < today).sort();
    for (const k of keys) { const top = await weekResultTop(db, league, k); if (top) settled.push({ key: k, label: `Week of ${k}`, result: { top } }); }
  }
  const mine = userId && open ? entries.find((e) => e.userId === userId && e.key === open.key)?.payload ?? null : null;
  const totals = new Map<string, { points: number; of: number; weeks: number }>();
  for (const s of settled) for (const e of entries.filter((x) => x.key === s.key)) {
    const sc = scorePickem(e.payload as PickemPicks, s.result);
    const t = totals.get(e.userId) ?? { points: 0, of: 0, weeks: 0 };
    t.points += sc.points; t.of += sc.of; t.weeks += 1; totals.set(e.userId, t);
  }
  const standings = Array.from(totals.entries()).map(([uid, t]) => ({ userId: uid, team: byUser.get(uid)?.name ?? "manager", ...t })).sort((a, b) => b.points - a.points || a.team.localeCompare(b.team));
  const last = settled[settled.length - 1] ?? null;
  const lastResult = last ? { ...last, result: last.result.winners ? { winners: Object.fromEntries(Object.entries(last.result.winners).map(([id, w]) => [id, w])) } : { top: last.result.top, topName: last.result.top ? name(last.result.top) : null } } : null;
  const entered = open ? entries.filter((e) => e.key === open.key).length : 0;
  await noticePickemOpen(db, league.id, open, entered, franchises.length).catch(() => {});
  return { on: true as const, mode, open, mine, entered, standings, settledWeeks: settled.length, last: lastResult };
}

/**
 * Usability plan piece 5: the first time a pick-em week is open, one line
 * lands in league chat so the game is found from the stream. One line per
 * week; the guard is the line itself.
 */
async function noticePickemOpen(db: HostedDb, leagueId: string, open: any, entered: number, teams: number) {
  if (!open) return;
  const prefix = `Pick-em is open for ${open.label}.`;
  const seen = await db.select({ id: hostedLeagueChat.id }).from(hostedLeagueChat)
    .where(and(eq(hostedLeagueChat.leagueId, leagueId), like(hostedLeagueChat.body, `${prefix}%`))).limit(1);
  if (seen.length) return;
  await postSystemMessage(db, leagueId, `${prefix} ${entered} of ${teams} have picked. Picks lock ${fmtIsoDay(open.locksOn)}.`);
}

export async function submitPickem(db: HostedDb, league: any, userId: string, key: string, picks: any, today = etDate(clockNow())) {
  const v: any = await pickemView(db, league, userId, today);
  if (!v.on) throw err("bad_state", "side games need the database update");
  if (!v.open || v.open.key !== key) throw err("locked", "that week is not open for picks");
  const problem = validatePickemPicks(picks, v.mode, (v.open.matchups ?? []).map((m: any) => m.id), (v.open.teams ?? []).map((t: any) => t.id));
  if (problem) throw err("bad_picks", problem);
  const payload = v.mode === "h2h" ? { winners: picks.winners } : { top: picks.top };
  await upsert(db, league.id, PICKEM_GAME, key, userId, payload);
  return { ok: true, key, picks: payload };
}

// ── Prospect bracket ───────────────────────────────────────────────────────

export function bracketOf(settings: any): Bracket | null {
  const b = settings?.sideGames?.bracket;
  return b && typeof b === "object" && Array.isArray(b.seeds) ? (b as Bracket) : null;
}
async function saveBracket(db: HostedDb, leagueId: string, bracket: Bracket | null) {
  const league = (await leagueById(db, leagueId))!;
  const side = { ...((league.settings as { sideGames?: Record<string, unknown> } | null)?.sideGames ?? {}) };
  if (bracket) side.bracket = bracket; else delete side.bracket;
  await db.update(hostedLeagues).set({ settings: { ...(league.settings ?? {}), sideGames: side }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
}

/** Rostered prospects by rank; falls back to the youngest-ranked rostered players when the roster has few prospects. */
export async function prospectCandidates(db: HostedDb, league: any, ranks?: RankLookup): Promise<Seed[]> {
  const r = ranks ?? (await defaultRanks().catch(() => ({ staff: new Map<string, number>(), dynasty: new Map<string, number>() })));
  const rowsAll = await db.select({ playerId: hostedRosters.playerId, name: players.name, team: players.team, isProspect: players.isProspect }).from(hostedRosters).leftJoin(players, eq(players.id, hostedRosters.playerId)).where(eq(hostedRosters.leagueId, league.id));
  const seen = new Set<string>();
  const seeds: Seed[] = [];
  for (const x of rowsAll) { if (seen.has(x.playerId)) continue; seen.add(x.playerId); seeds.push({ id: x.playerId, name: x.name ?? x.playerId, team: x.team ?? null, rank: dynastyTradeRank(r.staff.get(x.playerId) ?? null, r.dynasty.get(x.playerId) ?? null), ...( { prospect: !!x.isProspect } as any) }); }
  const byRank = (a: Seed, b: Seed) => (a.rank ?? 9e9) - (b.rank ?? 9e9) || a.name.localeCompare(b.name);
  const prospects = seeds.filter((s: any) => s.prospect).sort(byRank);
  const rest = seeds.filter((s: any) => !s.prospect).sort(byRank);
  return [...prospects, ...rest].map(({ id, name, team, rank }) => ({ id, name, team, rank }));
}

export async function startBracket(db: HostedDb, league: any, actorUserId: string, size: number, opts: { ranks?: RankLookup; playerIds?: string[]; nowMs?: number } = {}) {
  if (!(await sideGamesOn(db))) throw err("bad_state", "side games need the database update");
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "commissioner only");
  if (!(BRACKET_SIZES as readonly number[]).includes(size)) throw err("bad_size", "a bracket has 8 or 16 prospects");
  const cur = bracketOf(league.settings);
  if (cur && !cur.champion) throw err("bad_state", "a bracket is already running; close it first");
  const all = await prospectCandidates(db, league, opts.ranks);
  const seeds = opts.playerIds?.length ? opts.playerIds.map((id) => all.find((s) => s.id === id)).filter(Boolean) as Seed[] : all.slice(0, size);
  if (seeds.length < size) throw err("bad_state", `this league needs ${size} rostered prospects for a bracket; it has ${seeds.length}`);
  const bracket = buildBracket(seeds.slice(0, size), size as BracketSize, new Date(opts.nowMs ?? clockNow()).toISOString());
  await db.delete(hostedSideGames).where(and(eq(hostedSideGames.leagueId, league.id), inArray(hostedSideGames.game, [BRACKET_GAME, BRACKET_VOTE_GAME])));
  await saveBracket(db, league.id, bracket);
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "bracket_started", payload: { size, seeds: bracket.seeds.map((s) => s.name) } });
  await postSystemMessage(db, league.id, `A ${size}-prospect bracket is open. Fill yours in on the Chat tab before the first round closes; the league votes each round.`);
  return bracket;
}

export async function submitBracketEntry(db: HostedDb, league: any, userId: string, entry: any) {
  const b = bracketOf(league.settings);
  if (!b) throw err("bad_state", "no bracket is running");
  if (b.round !== 1 || b.results.r1) throw err("locked", "entries closed when the first round closed");
  const problem = validateBracketEntry(entry, b);
  if (problem) throw err("bad_entry", problem);
  const picks: Record<string, string[]> = {};
  for (let r = 1; r <= roundsFor(b.size); r++) picks[`r${r}`] = entry.picks[`r${r}`];
  await upsert(db, league.id, BRACKET_GAME, "entry", userId, { picks });
  return { ok: true };
}

export async function voteBracket(db: HostedDb, league: any, userId: string, pair: number, playerId: string) {
  const b = bracketOf(league.settings);
  if (!b || b.champion) throw err("bad_state", "no bracket round is open");
  const pairs = pairingsFor(b, b.round);
  if (!pairs[pair] || !pairs[pair].includes(playerId)) throw err("bad_vote", "vote for one of the two prospects in that matchup");
  await upsert(db, league.id, BRACKET_VOTE_GAME, `r${b.round}:${pair}`, userId, { playerId });
  return { ok: true };
}

export async function closeBracketRound(db: HostedDb, league: any, actorUserId: string, nowMs = clockNow()) {
  const b = bracketOf(league.settings);
  if (!b || b.champion) throw err("bad_state", "no bracket round is open");
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "commissioner only");
  const votes = await db.select().from(hostedSideGames).where(and(eq(hostedSideGames.leagueId, league.id), eq(hostedSideGames.game, BRACKET_VOTE_GAME), like(hostedSideGames.key, `r${b.round}:%`)));
  const tally = votes.map((v) => ({ pair: Number(String(v.key).split(":")[1]), playerId: String((v.payload as { playerId?: string } | null)?.playerId ?? "") }));
  const winners = tallyRound(b, b.round, tally);
  const next = advanceBracket(b, winners, new Date(nowMs).toISOString());
  await saveBracket(db, league.id, next);
  const nameOf = (id: string) => b.seeds.find((s) => s.id === id)?.name ?? id;
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "bracket_round_closed", payload: { round: b.round, winners: winners.map(nameOf) } });
  const roundName = bracketRoundName(b.size, b.round);
  await postSystemMessage(db, league.id, next.champion ? `Prospect bracket: ${nameOf(next.champion)} wins it all.` : `Prospect bracket, ${roundName} closed: ${winners.map(nameOf).join(", ")} move on. Vote on the next round on the Chat tab.`);
  return next;
}

export async function clearBracket(db: HostedDb, league: any, actorUserId: string) {
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "commissioner only");
  await db.delete(hostedSideGames).where(and(eq(hostedSideGames.leagueId, league.id), inArray(hostedSideGames.game, [BRACKET_GAME, BRACKET_VOTE_GAME])));
  await saveBracket(db, league.id, null);
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "bracket_cleared", payload: {} });
  return { ok: true };
}

export async function bracketView(db: HostedDb, league: any, userId: string | null) {
  if (!(await sideGamesOn(db))) return { on: false as const };
  const b = bracketOf(league.settings);
  const { byUser } = await people(db, league.id);
  // COMM-1: whether this viewer may start, close or clear the bracket (the league owner, or an admin viewing as them).
  const canRun = actsAsCommissioner(league, userId);
  if (!b) { const c = await prospectCandidates(db, league); return { on: true as const, canRun, bracket: null, candidates: c.length, top: c.slice(0, 16) }; }
  const entries = await rows(db, league.id, BRACKET_GAME, "entry");
  const votes = (b.champion ? [] : await db.select().from(hostedSideGames).where(and(eq(hostedSideGames.leagueId, league.id), eq(hostedSideGames.game, BRACKET_VOTE_GAME), like(hostedSideGames.key, `r${b.round}:%`)))) as (SideGameRow & { payload: { playerId?: string } | null })[];
  const pairs = pairingsFor(b, b.round).map(([x, y], i) => ({ pair: i, a: x, b: y, votesA: votes.filter((v) => String(v.key) === `r${b.round}:${i}` && v.payload?.playerId === x).length, votesB: votes.filter((v) => String(v.key) === `r${b.round}:${i}` && v.payload?.playerId === y).length, mine: userId ? votes.find((v) => String(v.key) === `r${b.round}:${i}` && v.userId === userId)?.payload?.playerId ?? null : null }));
  const standings = entries.map((e) => ({ userId: e.userId, team: byUser.get(e.userId)?.name ?? "manager", ...scoreBracketEntry(e.payload as BracketEntry, b) })).sort((a, b2) => b2.points - a.points || a.team.localeCompare(b2.team));
  const mine = (userId ? entries.find((e) => e.userId === userId)?.payload ?? null : null) as BracketEntry | null;
  return { on: true as const, canRun, bracket: b, entriesOpen: b.round === 1 && !b.results.r1, entries: entries.length, mine, pairs, standings, roundName: b.champion ? "Final" : bracketRoundName(b.size, b.round) };
}
