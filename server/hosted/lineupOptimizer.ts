/**
 * Optimize Lineup (phase 4, Nov 16 2026), the I/O around shared/hosted/lineupOptimizer.ts: the suggestion for one
 * team's lineup period (a day in a daily league; the week, or the lineup period, in one that locks once per window),
 * and applying it. The website's GET/POST .../fun/roster/optimize and the app's GET/POST /leagues/:id/lineup/optimize
 * both call these.
 *
 * What it reads: the roster as the lineup move seats it (fun/slotMove.ts seatingRoster), the one lineup lock
 * (weeklyRoster.lockedIdsFor), the week lock, Frank's projected lines for the period (lineupProjections.ts: his latest
 * rest-of-season run cut by club games and announced probable starts), the starts and innings already counted in the
 * cap's window (seasonEngine.teamCountedLines), and the league's scoring. The pick itself is the pure owner's.
 *
 * Applying never writes a seat itself: each move goes through the website's lineup move (rosterSlotMove), benchings
 * first, so every lock, eligibility, reserve and minors rule is the move's own. A suggestion read against a lineup that
 * has since changed is refused (409 lineup_changed) rather than applied over it.
 */
import { and, eq, inArray, or } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { etDate, shiftIsoDay } from "../../shared/hosted/etTime";
import { assignSlots, hasSlots, isPitcherOnlyPos, isReserveSlot, isScoringSlot, isSeatKey, scoringStartersChanged, type CustomSlot, type SeatBudget } from "../../shared/hosted/rosterSlots";
import { seatBudgetsFor } from "./capMoves";
import { matchupRules, outsOf, resolveRules, seatedLine } from "../../shared/hosted/rules";
import { categoryValue, DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, isH2HLeague, isPointsFormat, pointsScore, scoringContext, statShort, sumStatLines, type StatLine } from "../../shared/hosted/scoringFormats";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { categoryScorer, optimizeLineup, optimizeMethodLine, optimizeNoMovesLine, optimizeShortfallLines, OPTIMIZE_REASON_LINES, type LineupMove, type OptimizerPlayer } from "../../shared/hosted/lineupOptimizer";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedDrafts, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { auctionOn } from "./auctionEngine";
import type { HostedDb } from "./core/db";
import { membershipOf, type Membership } from "./membership";
import { bestBallOn, daysBetween } from "./dayLineups";
import { customSlotsFor, gameFor, isDynasty } from "./fun/dynastyShell";
import { gamesBetween, isVoidStatus } from "./fun/daySchedule";
import { teamIdFor } from "./fun/mlbTeams";
import { nameMap } from "./fun/teamDay";
import { rosterSlotMove, seatingRoster } from "./fun/slotMove";
import { outsideContest } from "./outsideContest";
import { optimizerProjections, seasonLongProjections } from "./lineupProjections";
import { matchupScope, teamCountedLines } from "./seasonEngine";
import { partnerOf, twoWayRule } from "./twoWay";
import { lockedIdsFor, lineupWriteFor, wholeLineupWeek, weekLock, type WeekLock } from "./weeklyRoster";
import { leagueById, teamRowsOf } from "./rows";

export type { LineupMove };

/** One roster player in the suggestion: where he sits, where the suggestion puts him, and what Frank projects. */
export interface SuggestionPlayer {
  playerId: string;
  name: string;
  positions: string[];
  pitcher: boolean;
  seat: string;
  suggested: string;
  locked: boolean;
  /** He has a game (a starting pitcher: an expected start) in the period and is not on the injured list. */
  plays: boolean;
  /** Points leagues: his projected points for the period, to the tenth. Null in a category league or without a line. */
  points: number | null;
  /** The value the pick ranks by: projected points, or the category score (see the pure owner). */
  score: number;
  /** Category leagues: his projected line in the league's categories, league order. Null in points or without a line. */
  stats: Record<string, number | null> | null;
  /** Projected starts in the period (starting pitchers), else null. */
  starts: number | null;
}

export interface LineupSuggestion {
  /** False when there is nothing to optimize; `reason` says why and `note` says it in words. */
  applies: boolean;
  reason: string | null;
  note: string | null;
  franchiseId: string;
  /** The day the moves save to: today, a day ahead (a planned lineup), or a weekly league's next week. */
  date: string;
  /** The days the projections cover. */
  from: string;
  to: string;
  weekly: boolean;
  kind: "points" | "categories";
  cats: string[];
  /** Each category's short name, in `cats` order (statShort, the league's own names for its custom categories). */
  catLabels: string[];
  moves: LineupMove[];
  players: SuggestionPlayer[];
  /** The starters' projected total before and after the moves (points, or the category score). */
  before: number;
  after: number;
  /** Pitchers kept on the bench by the starts or innings cap. */
  capped: string[];
  /** Minimum Starters per Spot still short after the moves, one line each. */
  shortfalls: string[];
  /** How the pick is made, ready to print. */
  method: string;
  /** What the period has left under the starts and innings caps; null for no cap. */
  caps: { startsLeft: number | null; inningsLeft: number | null };
}

/** A refusal with the status, words and code the routes answer with. `applied`: the moves already made before it. */
export class OptimizeRefusal extends Error {
  constructor(public status: number, message: string, public code: string, public applied: LineupMove[] = []) { super(message); }
}

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The seat each player shows: a parked player keeps his reserve spot, everyone else the seat the slot engine gives him. */
function shownSeats(stored: { id: string; parked?: string | null }[], slots: any, custom: CustomSlot[], budget: SeatBudget | null = null): Record<string, string> {
  const seat = assignSlots(stored as any, slots, custom, budget).slotOf as Record<string, string>;
  const out: Record<string, string> = {};
  for (const p of stored) out[p.id] = p.parked && isReserveSlot(p.parked) ? String(p.parked) : seat[p.id] ?? "BN";
  return out;
}

/**
 * The day the moves save to and the days they cover. A daily league: the day asked. A league that locks once per
 * window: the current window from today while it is open; once it has locked, the next window, from its first day (the
 * move saves as that day's planned lineup), assumed as long as this one.
 */
function periodOf(asked: string, today: string, wl: WeekLock): { date: string; from: string; to: string } {
  if (!wl.weekly) return { date: asked, from: asked, to: asked };
  const len = wl.startsOn && wl.endsOn ? daysBetween(wl.startsOn, wl.endsOn).length : 7;
  if (wl.startsOn && wl.endsOn && asked <= wl.endsOn) {
    if (!wl.locked) return { date: asked, from: asked > wl.startsOn ? asked : wl.startsOn, to: wl.endsOn };
    const next = wl.nextStartsOn ?? shiftIsoDay(wl.endsOn, 1);
    return { date: next, from: next, to: shiftIsoDay(next, len - 1) };
  }
  // Between windows (or before the first): the moves set the lineup the next window opens with.
  const start = wl.nextStartsOn && wl.nextStartsOn > asked ? wl.nextStartsOn : asked;
  return { date: asked, from: start, to: shiftIsoDay(start, len - 1) };
}

/**
 * What the period has left under the league's starts and innings caps: the cap less what the team has already counted
 * in the cap's window (the matchup in head-to-head, the season otherwise) on the days before `date` (and before today).
 */
export async function capRoom(db: HostedDb, league: any, franchiseId: string, date: string, today: string): Promise<{ startsLeft: number | null; inningsLeft: number | null }> {
  let rules = resolveRules(league.settings?.rules);
  if (!(rules.startsMax > 0) && !(rules.ipMax > 0)) return { startsLeft: null, inningsLeft: null };
  let from: string | null;
  if (isH2HLeague(league.settings)) {
    const rows: { startsOn: string; endsOn: string }[] = await (db as any).select({ startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn }).from(hostedMatchups)
      .where(and(await matchupScope(db, league), or(eq(hostedMatchups.franchiseA, franchiseId), eq(hostedMatchups.franchiseB, franchiseId))));
    const m = rows.find((r) => String(r.startsOn) <= date && date <= String(r.endsOn));
    from = m ? String(m.startsOn) : null;
    // The caps as the scorer counts this matchup: a matchup longer or shorter than the league's
    // usual one gets them in proportion to its days (matchupRules, as weekTotalsFor reads them). Read unscaled, a cap of
    // 10 starts benched a team's starters after 10 in an 11-day opening week where 16 count.
    if (m) rules = matchupRules(rules, league.settings, String(m.startsOn), String(m.endsOn));
  } else {
    from = resolveCalendar(league.settings?.calendar, Number(league.seasonYear)).openingDay;
  }
  const last = shiftIsoDay(date < today ? date : today, -1);
  const days = from && from <= last ? daysBetween(from, last) : [];
  let starts = 0, outs = 0;
  if (days.length) {
    const { lines } = await teamCountedLines(db, league, franchiseId, days, today);
    for (const l of Array.from(lines.values())) { starts += Number(l.GS ?? 0); outs += outsOf(l); }
  }
  return {
    startsLeft: rules.startsMax > 0 ? Math.max(0, rules.startsMax - starts) : null,
    inningsLeft: rules.ipMax > 0 ? Math.max(0, rules.ipMax - outs / 3) : null,
  };
}

const NO_CAPS = { startsLeft: null, inningsLeft: null };

/**
 * Two-way players under the "one" rule (twoWay.ts): each roster id's partner record, who either record is (the roster's
 * names, then the partners'), and every id a projection read needs.
 */
async function twoWayPartners(db: HostedDb, league: any, ids: string[], names: Map<string, any>) {
  const tw = twoWayRule(league.settings);
  const partners = new Map<string, string>();
  for (const id of ids) { const p = partnerOf(id, tw); if (p) partners.set(id, p); }
  const partnerNames = partners.size ? await nameMap(db as any, Array.from(partners.values())) : new Map<string, any>();
  const who = (id: string) => names.get(id) ?? partnerNames.get(id);
  return { partners, who, everyone: [...ids, ...Array.from(partners.values())] };
}

/** Each player's projected line, a two-way player under the "one" rule taking both records' lines. */
function linesWithPartners(lines: Map<string, StatLine>, partners: Map<string, string>) {
  return (id: string): StatLine | null => {
    const own = lines.get(id), twin = partners.has(id) ? lines.get(partners.get(id)!) : undefined;
    return own || twin ? sumStatLines([own ?? {}, twin ?? {}]) : null;
  };
}

type StoredSeat = Awaited<ReturnType<typeof seatingRoster>>["stored"][number];

/**
 * The roster as the pure optimizer reads it: each player's seat, lock, whether he plays and his value under the league's
 * scoring. The category weights read the whole active roster for the period: a player who does not play adds nothing,
 * so he counts as an empty line, which keeps a category's spread from collapsing on a night when few players play.
 */
function optimizerPlayers(
  league: any, kind: "points" | "categories", cats: string[], stored: StoredSeat[], seatNow: Record<string, string>,
  read: { lineOf: (id: string) => StatLine | null; playsOf: (id: string) => boolean; locked: (id: string) => boolean; partners: Map<string, string> },
): OptimizerPlayer[] {
  const sctx = scoringContext(league.settings);
  const weights: Record<string, number> = league.settings?.scoring?.weights ?? DEFAULT_POINTS_WEIGHTS;
  const pool = stored.filter((p) => !isReserveSlot(seatNow[p.id])).map((p) => (read.playsOf(p.id) ? read.lineOf(p.id) : null) ?? {});
  const scorer = kind === "points" ? (l: StatLine) => pointsScore(l, weights, sctx) : categoryScorer(pool, cats, sctx);
  return stored.map((p) => {
    const line = read.lineOf(p.id);
    const plays = read.playsOf(p.id);
    const value = plays && line ? scorer(line) : 0;
    const innings = line ? Number(line.OUTS ?? 0) / 3 + Number(line.IP ?? 0) : 0;
    return {
      id: p.id, positions: p.positions, onIl: p.onIl, onIl60: (p as any).onIl60, prospect: p.prospect, inMinors: (p as any).inMinors, notActive: (p as any).notActive, taxiOk: (p as any).taxiOk,
      seat: seatNow[p.id] ?? "BN", locked: read.locked(p.id), plays, value,
      ...(read.partners.has(p.id) ? { pitchValue: plays && line ? scorer(seatedLine(line, true)) : 0 } : {}),
      starts: line ? Number(line.GS ?? 0) : 0, innings,
    };
  });
}

/** The same roster with each player's draft worth as his value, for a site with no projections. */
function playersByWorth(stored: StoredSeat[], seatNow: Record<string, string>, worth: Map<string, number>, read: { locked: (id: string) => boolean; partners: Map<string, string> }): OptimizerPlayer[] {
  return stored.map((p) => {
    const value = worth.get(p.id) ?? 0;
    return {
      id: p.id, positions: p.positions, onIl: p.onIl, onIl60: (p as any).onIl60, prospect: p.prospect, inMinors: (p as any).inMinors, notActive: (p as any).notActive, taxiOk: (p as any).taxiOk,
      seat: seatNow[p.id] ?? "BN", locked: read.locked(p.id), plays: !p.onIl, value, ...(read.partners.has(p.id) ? { pitchValue: value } : {}),
    };
  });
}

/**
 * What the league paid for each player at its completed startup drafts, as a value to seat by: the newest draft he was
 * taken in, the highest bid first and then the earliest pick. A rookie, MiLB or supplemental pick says nothing about
 * who should start, so those drafts are left out and their players rank behind everyone here.
 */
async function draftWorth(db: HostedDb, leagueId: string): Promise<Map<string, number>> {
  const d = db as any;
  const drafts: { id: string; completedAt: Date | null }[] = await d.select({ id: hostedDrafts.id, completedAt: hostedDrafts.completedAt }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.type, "startup"), eq(hostedDrafts.status, "complete")));
  const out = new Map<string, number>();
  if (!drafts.length) return out;
  const newest = [...drafts].sort((a, b) => Number(b.completedAt ?? 0) - Number(a.completedAt ?? 0)).map((x) => x.id);
  const auctions = await auctionOn(d);
  const table = auctions ? hostedDraftSelectionsV2 : hostedDraftSelections;
  const picks: { draftId: string; playerId: string; pickNo: number; bid?: string | null }[] = await d
    .select({ draftId: table.draftId, playerId: table.playerId, pickNo: table.pickNo, ...(auctions ? { bid: hostedDraftSelectionsV2.bid } : {}) })
    .from(table).where(inArray(table.draftId, newest));
  for (const id of newest) {
    const board = picks.filter((p) => p.draftId === id).sort((a, b) => Number(b.bid ?? 0) - Number(a.bid ?? 0) || a.pickNo - b.pickNo);
    board.forEach((p, i) => { if (!out.has(p.playerId)) out.set(p.playerId, board.length - i); });
  }
  return out;
}

/** The scoring kind Optimize Lineup ranks by in this league, and its categories (none in a points league). */
function scoringKindOf(league: any): { kind: "points" | "categories"; cats: string[] } {
  const kind: "points" | "categories" = isPointsFormat(String(league.settings?.scoring?.format ?? "roto_5x5")) ? "points" : "categories";
  return { kind, cats: kind === "categories" ? league.settings?.scoring?.categories ?? DEFAULT_ROTO_CATS : [] };
}

/** The best lineup Frank projects for a team's period, and the moves to it. Never writes. */
export async function lineupSuggestion(db: HostedDb, league: any, franchiseId: string, opts: { date?: unknown; nowMs?: number } = {}): Promise<LineupSuggestion> {
  const nowMs = opts.nowMs ?? clockNow();
  const today = etDate(nowMs);
  const asked = isDay(opts.date) ? opts.date : today;
  const { kind, cats } = scoringKindOf(league);
  const catLabels = cats.map((c) => statShort(c, scoringContext(league.settings)));
  const empty = (reason: string, extra: Partial<LineupSuggestion> = {}): LineupSuggestion => ({
    applies: false, reason, note: OPTIMIZE_REASON_LINES[reason] ?? null, franchiseId, date: asked, from: asked, to: asked, weekly: false, kind, cats, catLabels,
    moves: [], players: [], before: 0, after: 0, capped: [], shortfalls: [], method: optimizeMethodLine(kind), caps: NO_CAPS, ...extra,
  });
  if (!isDynasty(league)) return empty("no_lineup");
  const slots = gameFor(league).rosterSlots;
  const custom: CustomSlot[] = customSlotsFor(league);
  if (!hasSlots(slots)) return empty("no_slots");
  if (bestBallOn(league)) return empty("best_ball");
  if (asked < today) return empty("past_day");

  const wl = await weekLock(db, league, nowMs);
  // The window counts as locked only when the whole lineup is: a league that locks player by player keeps setting the
  // current week's lineup, each locked player held where he sits.
  const lineupWl = wholeLineupWeek(league, wl);
  const period = periodOf(asked, today, lineupWl);
  const ahead = lineupWriteFor(league, wl, period.date, nowMs).ahead;
  const { ids, names, stored } = await seatingRoster(db as any, league, franchiseId, ahead ? period.date : null);
  // The Active Roster Cap the lineup holds where the Bench counts as reserve; null elsewhere.
  const budget = (await seatBudgetsFor(db, league, nowMs))?.(franchiseId) ?? null;
  const seatNow = shownSeats(stored, slots, custom, budget);
  const { partners, who, everyone } = await twoWayPartners(db, league, ids, names);
  const [locked, proj, games, caps] = await Promise.all([
    lockedIdsFor(db, league, ids, { date: period.date, nowMs, wl }),
    optimizerProjections(db, { today, window: { from: period.from, to: period.to }, players: everyone.map((id) => ({ id, team: who(id)?.team ?? null, mlbamId: who(id)?.mlbamId ?? null })) }),
    gamesBetween(db, period.from, period.to).catch(() => []),
    capRoom(db, league, franchiseId, period.date, today),
  ]);
  const base = { franchiseId, date: period.date, from: period.from, to: period.to, weekly: lineupWl.weekly };
  if (!proj.available) return empty("no_projections", base);

  const clubs = new Set<number>();
  for (const g of games as any[]) if (!isVoidStatus(String(g.status ?? ""))) { clubs.add(Number(g.homeTeamId)); clubs.add(Number(g.awayTeamId)); }
  const lineOf = linesWithPartners(proj.lines, partners);
  const flagsOf = new Map(stored.map((p) => [p.id, p]));
  const playsOf = (id: string) => {
    if (flagsOf.get(id)?.onIl) return false;
    if (lineOf(id)) return true;
    // Projected, but no line in the window: no game, or a starter with no start. Not projected at all: his club's games.
    if (proj.projectedIds.has(id) || (partners.has(id) && proj.projectedIds.has(partners.get(id)!))) return false;
    const tid = teamIdFor(who(id)?.team ?? null);
    return tid != null && clubs.has(Number(tid));
  };
  const sctx = scoringContext(league.settings);
  const weights: Record<string, number> = league.settings?.scoring?.weights ?? DEFAULT_POINTS_WEIGHTS;
  const players = optimizerPlayers(league, kind, cats, stored, seatNow, { lineOf, playsOf, locked: (id) => locked.has(id), partners });
  const rules = resolveRules(league.settings?.rules);
  const best = optimizeLineup({ players, slots, custom, minActive: rules.roster.minActive, caps, budget });
  const view: SuggestionPlayer[] = players.map((p) => {
    const line = lineOf(p.id);
    return {
      playerId: p.id, name: names.get(p.id)?.name ?? p.id, positions: [...p.positions], pitcher: isPitcherOnlyPos(p.positions),
      seat: p.seat, suggested: best.seat[p.id] ?? p.seat, locked: p.locked, plays: p.plays,
      points: kind === "points" && line ? r1(pointsScore(line, weights, sctx)) : null,
      score: kind === "points" ? r1(p.value) : p.value,
      stats: kind === "categories" && line ? Object.fromEntries(cats.map((c) => { const v = categoryValue(c, line, sctx); return [c, v == null || !Number.isFinite(v) ? null : r3(v)]; })) : null,
      starts: line && Number(line.GS ?? 0) > 0 ? r1(Number(line.GS)) : null,
    };
  });
  return {
    ...base, applies: true, reason: null, note: best.moves.length ? null : optimizeNoMovesLine(lineupWl.weekly), kind, cats, catLabels,
    moves: best.moves, players: view, before: best.before, after: best.after, capped: best.capped,
    shortfalls: optimizeShortfallLines(best.shortfalls), method: optimizeMethodLine(kind), caps,
  };
}

export interface AppliedLineup { franchiseId: string; date: string; applied: LineupMove[]; repeat: boolean }

/**
 * Make a suggestion's moves through the website's lineup move, benchings first, then the starting spots. `moves` are the
 * suggestion's own; any whose player no longer sits where it read him (and is not already where it puts him) refuses
 * the whole set before anything moves. A set already in place answers `repeat: true`. `onlyTeam` (the app) refuses a
 * player on another roster, as the app's single move does. One Grand Prize lineup move is noted when who scores changed.
 */
export async function applyLineupMoves(db: HostedDb, m: Membership, franchiseId: string, input: { date?: unknown; moves: readonly LineupMove[] }, ctx: { actor: string | null; onlyTeam?: string; nowMs?: number }): Promise<AppliedLineup> {
  const league = m.league as any;
  const nowMs = ctx.nowMs ?? clockNow();
  const today = etDate(nowMs);
  const date = isDay(input.date) ? input.date : today;
  if (date < today) throw new OptimizeRefusal(400, OPTIMIZE_REASON_LINES.past_day, "past_day");
  if (!isDynasty(league) || bestBallOn(league)) throw new OptimizeRefusal(400, OPTIMIZE_REASON_LINES[isDynasty(league) ? "best_ball" : "no_lineup"], "no_lineup");
  const slots = gameFor(league).rosterSlots;
  const custom: CustomSlot[] = customSlotsFor(league);
  if (!hasSlots(slots)) throw new OptimizeRefusal(400, OPTIMIZE_REASON_LINES.no_slots, "no_slots");
  const seen = new Set<string>();
  for (const mv of input.moves) {
    if (seen.has(mv.playerId)) throw new OptimizeRefusal(400, "Each player can move once.", "bad_moves");
    seen.add(mv.playerId);
    if (!(mv.to === "BN" || (isSeatKey(mv.to, custom) && isScoringSlot(mv.to, custom)))) throw new OptimizeRefusal(400, "A move goes to a starting spot or the bench.", "bad_moves");
  }
  // The roster the lineup move will read: that day's plan for a day ahead, the live lineup where the move writes now.
  const ahead = lineupWriteFor(league, await weekLock(db, league, nowMs), date, nowMs).ahead;
  const { stored } = await seatingRoster(db as any, league, franchiseId, ahead ? date : null);
  const before = shownSeats(stored, slots, custom, (await seatBudgetsFor(db, league, nowMs))?.(franchiseId) ?? null);
  // As the lineup move answers a player on another roster.
  if (input.moves.some((mv) => !(mv.playerId in before))) throw new OptimizeRefusal(403, "That player is not on your roster.", "not_your_player");
  const pending = input.moves.filter((mv) => before[mv.playerId] !== mv.to);
  if (pending.length === 0) return { franchiseId, date, applied: [], repeat: true };
  if (pending.some((mv) => before[mv.playerId] !== mv.from)) {
    throw new OptimizeRefusal(409, "Your lineup changed since this suggestion. Look at the new one before you apply it.", "lineup_changed");
  }
  const applied: LineupMove[] = [];
  const move = async (mv: LineupMove, slot: string) => {
    let out;
    try {
      out = await rosterSlotMove(db as any, m, { playerId: mv.playerId, slot, displace: null, date, franchiseId }, { actor: null, onlyTeam: ctx.onlyTeam });
    } catch (err: any) {
      if (err?.status === 409) throw new OptimizeRefusal(409, String(err.message), "bad_move", applied);
      throw err;
    }
    if (out.status !== 200) throw new OptimizeRefusal(out.status, String(out.body?.error ?? "That move is not allowed."), out.code ?? "refused", applied);
  };
  // Out of the starting spots first, so every spot a player moves into is open when he gets there.
  for (const mv of pending) if (isScoringSlot(before[mv.playerId], custom)) { await move(mv, "BN"); if (mv.to === "BN") applied.push(mv); }
  for (const mv of pending) if (mv.to !== "BN") { await move(mv, mv.to); applied.push(mv); }
  const after = { ...before, ...Object.fromEntries(applied.map((mv) => [mv.playerId, mv.to])) };
  // Grand Prize (spec 2.3): one lineup move for the press, when it changed who scores, as Start Active Players counts one.
  if (scoringStartersChanged(before, after, custom)) outsideContest().noteMove({ leagueId: league.id, franchiseId, actorUserId: ctx.actor, kind: "lineup", atMs: nowMs });
  return { franchiseId, date, applied, repeat: false };
}

export interface DraftLineups { teams: number; moved: number; reason: string | null; refused: { franchiseId: string; code: string }[] }

/**
 * Seat lineups when a draft ends: every team's best lineup from the players
 * it drafted and kept, so a team nobody manages fields its best lineup on Opening Day. It is Optimize Lineup: the pure
 * pick (optimizeLineup) over Frank's whole-season lines (seasonLongProjections), each move made through the lineup move
 * in the commissioner's hand (applyLineupMoves), so every lock and eligibility rule is the move's own.
 *
 * Only automatic seats move. A player a manager placed (a stored seat, the bench included), a locked player and a
 * reserve spot all stay where they are, and it runs once, when the draft fills rosters, so a manager's own change made
 * after it is never touched. Without Frank's lines (a league site has none) the players rank by where they were
 * drafted (draftWorth), so an early pick starts over a late one. A team whose moves are refused (a whole week locked) is left as it was and named in `refused`.
 */
export async function seatLineupsAfterDraft(db: HostedDb, leagueId: string, opts: { nowMs?: number } = {}): Promise<DraftLineups> {
  const nowMs = opts.nowMs ?? clockNow();
  const today = etDate(nowMs);
  const out: DraftLineups = { teams: 0, moved: 0, reason: null, refused: [] };
  // Read here, not through the membership cache: this runs inside the draft's own transaction at the last pick.
  const league: any = await leagueById(db, leagueId);
  if (!league) return { ...out, reason: "no_league" };
  const franchises = await teamRowsOf(db, leagueId);
  const slots = gameFor(league).rosterSlots;
  const custom: CustomSlot[] = customSlotsFor(league);
  if (!isDynasty(league)) return { ...out, reason: "no_lineup" };
  if (!hasSlots(slots)) return { ...out, reason: "no_slots" };
  if (bestBallOn(league)) return { ...out, reason: "best_ball" };
  const { kind, cats } = scoringKindOf(league);
  const minActive = resolveRules(league.settings?.rules).roster.minActive;
  const [budgets, wl] = await Promise.all([seatBudgetsFor(db, league, nowMs), weekLock(db, league, nowMs)]);
  const teams: { id: string; stored: StoredSeat[]; ids: string[]; tw: Awaited<ReturnType<typeof twoWayPartners>> }[] = [];
  for (const f of franchises) {
    const { ids, names, stored } = await seatingRoster(db as any, league, f.id, null);
    if (ids.length) teams.push({ id: f.id, stored, ids, tw: await twoWayPartners(db, league, ids, names) });
  }
  if (!teams.length) return out;
  const players = teams.flatMap((t) => t.tw.everyone.map((id) => ({ id, team: t.tw.who(id)?.team ?? null, mlbamId: t.tw.who(id)?.mlbamId ?? null })));
  const proj = await seasonLongProjections(db, { today, season: Number(league.seasonYear), players });
  const worth = proj.available ? null : await draftWorth(db, leagueId);
  if (worth && !worth.size) return { ...out, reason: "no_projections" };
  // The commissioner's hand, for every team: the lineup move's checks for a lineup set on another team's behalf.
  const m: Membership = { ...membershipOf({ league, franchises }, null), isCommissioner: true, isMember: true };
  for (const t of teams) {
    const budget = budgets?.(t.id) ?? null;
    const seatNow = shownSeats(t.stored, slots, custom, budget);
    const locked = await lockedIdsFor(db, league, t.ids, { date: today, nowMs, wl });
    const lineOf = linesWithPartners(proj.lines, t.tw.partners);
    const flags = new Map(t.stored.map((p) => [p.id, p]));
    const placed = (id: string) => isSeatKey(flags.get(id)?.parked, custom);
    const playsOf = (id: string) => !flags.get(id)?.onIl && !!lineOf(id);
    const read = { lineOf, playsOf, locked: (id: string) => locked.has(id) || placed(id), partners: t.tw.partners };
    const list = worth ? playersByWorth(t.stored, seatNow, worth, read) : optimizerPlayers(league, kind, cats, t.stored, seatNow, read);
    const best = optimizeLineup({ players: list, slots, custom, minActive, budget });
    out.teams++;
    if (!best.moves.length) continue;
    try {
      const done = await applyLineupMoves(db, m, t.id, { date: today, moves: best.moves }, { actor: null, nowMs });
      out.moved += done.applied.length;
    } catch (e) {
      if (!(e instanceof OptimizeRefusal)) throw e;
      out.refused.push({ franchiseId: t.id, code: e.code });
    }
  }
  return out;
}
