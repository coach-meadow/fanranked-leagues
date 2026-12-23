import { SPORTS } from "../constants/sports";
import { pickEquivalentRank, type PickSlot } from "../constants/pickValues";
import { rankValue } from "../rankValue";
import { teamName } from "./bots";
import {
  currentOverall, humanOveralls, ownerOf, ownedOveralls, replayOwners, teamPicks, tradesOf, userControls,
} from "./engine";
import { roundOf, slotInRound, teamOnClock } from "./order";
import { BASEBALL_DEDICATED, countRoster, rosterEligibility } from "./roster";
import { outsideMock } from "./outsideMock";
import { draftSport } from "./types";
import type { DraftState, LeagueStyle, TradeOffer, TradeRecord } from "./types";

/**
 * Mock Draft v2 item 5: pick trades with the CPU. Pure and RNG-free, so a
 * saved draft's `config.trades` replays to the same ownership and the same
 * verdicts.
 *
 * Value ("the chart"): every pick is priced as an equivalent board rank and
 * run through the site-wide rank -> value curve (shared/rankValue.ts, the
 * same one the trade calculator and league hub use). Rookie drafts price a
 * pick off the sport's rookie pick curve (`SportDef.pickCurve`: round + slot
 * third -> equivalent dynasty rank at 12 teams, league-size shifted; rounds
 * past the table's last row extend by its last-round step). Redraft and
 * startup drafts pick real players off one board, so pick N is priced at
 * board rank N (the rookie table's "round 1 = dynasty rank 34" would be
 * wrong for a full-player draft). Both feed the same curve, so values compare
 * within a draft; pick 1.01 of a 12-team full-player draft is worth ~38.5,
 * pick 3.01 ~20.4, pick 10.01 ~7.4.
 *
 * Acceptance (spec 5): a bot accepts when the chart value it RECEIVES is at
 * least the value it HANDS OVER times its ask ratio: 1.05 for a standard bot,
 * 1.15 for a sharks room or a low-temperament bot (< 0.85), 0.98 for a casual
 * room or a high-temperament bot (> 1.25). Need nudge: a bot with an unfilled
 * dedicated starting slot values any pick (either side) in the round where
 * that position's last league-wide starter prices on the board at +8%. Bots
 * decline anything that leaves them with no pick in the next two rounds
 * (the next 2 x teams overalls), and any offer touching a made pick, a
 * keeper slot, or a pick a side does not own. The human must be one party.
 * Within 12% of the bar the bot counters by asking for the human's next
 * later controlled pick, but only when that pick gets the offer over the bar.
 */

// ---------------------------------------------------------------------------
// Value

/** Slot third within a round: early / mid / late by draft-board column. */
function slotThird(overall: number, teams: number): PickSlot {
  const slot = slotInRound(overall, teams);
  if (slot <= Math.ceil(teams / 3)) return "early";
  if (slot <= Math.ceil((2 * teams) / 3)) return "mid";
  return "late";
}

/** Equivalent board rank of an overall pick (see the module note). */
export function pickEquivRank(state: Pick<DraftState, "config">, overall: number): number {
  const { teams, mode } = state.config;
  if (mode !== "rookie") return overall;
  const sport = draftSport(state.config);
  const curve = SPORTS[sport].pickCurve;
  const round = roundOf(overall, teams);
  const slot = slotThird(overall, teams);
  const lastRow = Math.max(...Object.keys(curve.equivRank).map(Number));
  if (round <= lastRow) return pickEquivalentRank({ year: 0, round, slot }, teams, curve);
  const last = pickEquivalentRank({ year: 0, round: lastRow, slot }, teams, curve);
  const prev = pickEquivalentRank({ year: 0, round: lastRow - 1, slot }, teams, curve);
  return last + (round - lastRow) * Math.max(1, last - prev);
}

/** Chart value of one pick. */
export function pickValue(state: Pick<DraftState, "config">, overall: number): number {
  return rankValue(pickEquivRank(state, overall));
}

/** Chart value of a set of picks (sum). */
export function valueOfPicks(state: Pick<DraftState, "config">, overalls: number[]): number {
  let total = 0;
  for (const overall of overalls) total += pickValue(state, overall);
  return total;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "2.05" style label for an overall pick. */
export function overallLabel(overall: number, teams: number): string {
  return `${roundOf(overall, teams)}.${String(slotInRound(overall, teams)).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Bot ask ratio + need nudge

export const ASK_RATIO = { standard: 1.05, sharks: 1.15, casual: 0.98 } as const;
export const LOW_TEMPERAMENT = 0.85;
export const HIGH_TEMPERAMENT = 1.25;
export const NEED_NUDGE = 1.08;
export const COUNTER_WINDOW = 1.12;

/** How much more a bot wants back than it gives: room style first, then the
 *  bot's own temperament (a tight bot in a standard room asks like a shark;
 *  a loose one deals like a casual). */
export function askRatio(state: Pick<DraftState, "config" | "profiles">, teamIndex: number): number {
  const style: LeagueStyle = state.config.style ?? "standard";
  const temperament = state.profiles?.[teamIndex]?.temperament ?? 1;
  if (style === "sharks" || temperament < LOW_TEMPERAMENT) return ASK_RATIO.sharks;
  if (style === "casual" || temperament > HIGH_TEMPERAMENT) return ASK_RATIO.casual;
  return ASK_RATIO.standard;
}

function boardRank(p: { adp: number | null; consensusRank: number | null; marketRank: number | null }): number | null {
  return p.adp ?? p.consensusRank ?? p.marketRank ?? null;
}

/**
 * The round where a position's LAST league-wide dedicated starter prices on
 * the board: the (teams x dedicated seats)-th best player at that position
 * by board rank, mapped to a round. Null when the pool is too thin.
 */
export function lastStarterRound(state: Pick<DraftState, "config" | "pool">, position: string): number | null {
  const { teams, rounds, slots } = state.config;
  const seats = slots[position] ?? 0;
  if (seats <= 0) return null;
  const ranks: number[] = [];
  for (const p of state.pool) {
    if (p.position !== position && !(p.positions ?? []).includes(position)) continue;
    const r = boardRank(p);
    if (r != null) ranks.push(r);
  }
  if (ranks.length < teams * seats) return null;
  ranks.sort((a, b) => a - b);
  const rank = ranks[teams * seats - 1];
  return Math.min(rounds, roundOf(Math.max(1, Math.round(rank)), teams));
}

/** Positions where `teamIndex` still has an unfilled dedicated starting seat
 *  (football: QB/RB/WR/TE/K/DST seats; baseball: the dedicated position
 *  keys). Empty in rookie drafts (no roster shape). */
export function needPositions(state: DraftState, teamIndex: number): Set<string> {
  const out = new Set<string>();
  if (state.config.mode === "rookie") return out;
  const roster = teamPicks(state, teamIndex);
  if (state.config.sport === "baseball") {
    // Dedicated seats only (C, 1B, ..., OF, SP, RP): a seat is unfilled when
    // fewer roster players are eligible there than the seat count. Composite
    // seats (MI/CI/UTIL/P) are not a positional need.
    const elig = rosterEligibility(roster);
    for (const pos of BASEBALL_DEDICATED) {
      const seats = state.config.slots[pos] ?? 0;
      if (seats <= 0) continue;
      const have = elig.filter((ps) => ps.includes(pos)).length;
      if (have < seats) out.add(pos);
    }
    return out;
  }
  const ded = outsideMock().unfilledDedicated(countRoster(roster).byPosition, state.config.slots);
  for (const [pos, n] of Object.entries(ded)) if (n > 0) out.add(pos);
  return out;
}

/** Rounds a bot values at +8% right now (one per unfilled dedicated need). */
function nudgedRounds(state: DraftState, teamIndex: number): Set<number> {
  const rounds = new Set<number>();
  for (const pos of needPositions(state, teamIndex)) {
    const r = lastStarterRound(state, pos);
    if (r != null) rounds.add(r);
  }
  return rounds;
}

/** A bot's own price for a set of picks: chart value with the need nudge. */
export function botValueOfPicks(state: DraftState, teamIndex: number, overalls: number[]): number {
  const nudged = nudgedRounds(state, teamIndex);
  let total = 0;
  for (const overall of overalls) {
    const v = pickValue(state, overall);
    total += nudged.has(roundOf(overall, state.config.teams)) ? v * NEED_NUDGE : v;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Ownership queries the modal needs

/** Picks a party can put in a trade: owned, not yet made, not a keeper slot.
 *  The human's team lists the picks the human controls; a CPU team lists the
 *  picks it makes (in rookie `userPicks` drafts the human's slot team is
 *  never a CPU party, see proposeTrade). */
export function tradeablePicks(state: DraftState, teamIndex: number): number[] {
  const now = currentOverall(state);
  const isHuman = state.config.userTeams.includes(teamIndex);
  const owned = isHuman ? humanOveralls(state) : ownedOveralls(state, teamIndex);
  return owned.filter((overall) => overall >= now && !state.keepers?.[overall]);
}

/** Free-tier cap helper: the engine only counts, the UI enforces. */
export function tradeCapReached(state: Pick<DraftState, "config"> & Partial<Pick<DraftState, "trades">>, cap: number): boolean {
  return tradesOf(state).length >= cap;
}

// ---------------------------------------------------------------------------
// Propose / apply

export interface TradeVerdict {
  accepted: boolean;
  /** Plain one-liner for the modal ("Deal. Ridge Runners gets 41.2 and gives 38.0 on the chart."). */
  reason: string;
  /** When close: the same offer with one more human pick added to `give`. */
  counter?: TradeOffer;
  /** Chart value of the human's side / the CPU's side of `offer`. */
  valueGive: number;
  valueGet: number;
}

const uniqInts = (xs: number[]) => xs.every((x, i) => Number.isInteger(x) && xs.indexOf(x) === i);

/**
 * Structural check both proposeTrade and applyTrade run: parties, ranges,
 * ownership, made picks, keeper slots. Returns null when fine, else the
 * reason. Does not price anything.
 */
export function validateOffer(state: DraftState, offer: TradeOffer): string | null {
  const { teams, rounds, userTeams } = state.config;
  const total = teams * rounds;
  const { from, to, give, get } = offer;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= teams || to >= teams) {
    return "Pick two teams in this draft.";
  }
  if (from === to) return "A trade needs two different teams.";
  const fromHuman = userTeams.includes(from);
  const toHuman = userTeams.includes(to);
  if (!fromHuman && !toHuman) return "You have to be on one side of the trade.";
  if (fromHuman && toHuman) return "That is you on both sides.";
  if (!Array.isArray(give) || !Array.isArray(get) || !uniqInts(give) || !uniqInts(get)) {
    return "Picks must be whole overall numbers with no repeats.";
  }
  if (give.length === 0 || get.length === 0) return "Both sides need at least one pick.";
  if (give.length > 12 || get.length > 12) return "That is too many picks for one trade.";
  const now = currentOverall(state);
  const overlap = give.find((o) => get.includes(o));
  if (overlap != null) return `Pick ${overallLabel(overlap, teams)} is on both sides.`;
  for (const [side, owner] of [[give, from], [get, to]] as Array<[number[], number]>) {
    for (const overall of side) {
      if (overall < 1 || overall > total) return `Pick ${overall} is not in this draft.`;
      if (overall < now) return `Pick ${overallLabel(overall, teams)} is already made.`;
      if (state.keepers?.[overall]) return `Pick ${overallLabel(overall, teams)} is a keeper slot.`;
      const ownerIsHuman = userTeams.includes(owner);
      const ok = ownerIsHuman ? userControls(state, overall) : ownerOf(state, overall) === owner && !userControls(state, overall);
      if (!ok) return `${ownerIsHuman ? "You do" : "They do"} not own pick ${overallLabel(overall, teams)}.`;
    }
  }
  return null;
}

/** Owners after `offer` is applied, without touching state. */
function ownersAfter(state: DraftState, offer: TradeOffer): Record<number, number> {
  const owners: Record<number, number> = { ...(state.pickOwners ?? {}) };
  // Materialize what the config implies first (old states, rookie userPicks)
  // so the explicit-entry rule in userControls keeps working after a trade.
  if (!state.pickOwners) {
    Object.assign(owners, replayOwners({ ...state.config, trades: tradesOf(state) }));
  }
  for (const overall of offer.give) owners[overall] = offer.to;
  for (const overall of offer.get) owners[overall] = offer.from;
  return owners;
}

/** Would `teamIndex` still hold a pick in the next two rounds (the next
 *  2 x teams overalls, clipped to the draft) after the trade? */
function keepsNearPicks(state: DraftState, teamIndex: number, owners: Record<number, number>): boolean {
  const { teams, rounds, order } = state.config;
  const now = currentOverall(state);
  const end = Math.min(teams * rounds, now + 2 * teams - 1);
  for (let overall = now; overall <= end; overall++) {
    if (state.keepers?.[overall]) continue;
    const owner = owners[overall] ?? teamOnClock(overall, teams, order);
    if (owner === teamIndex) return true;
  }
  return false;
}

/**
 * Ask the CPU side of `offer` whether it takes the deal. Deterministic; the
 * human is `from` in every offer the modal builds (the bot's counter keeps
 * that shape and adds one human pick to `give`).
 */
export function proposeTrade(state: DraftState, offer: TradeOffer): TradeVerdict {
  const valueGive = valueOfPicks(state, offer.give);
  const valueGet = valueOfPicks(state, offer.get);
  const invalid = validateOffer(state, offer);
  if (invalid) return { accepted: false, reason: invalid, valueGive, valueGet };

  const humanIsFrom = state.config.userTeams.includes(offer.from);
  const bot = humanIsFrom ? offer.to : offer.from;
  const botReceives = humanIsFrom ? offer.give : offer.get;
  const botHands = humanIsFrom ? offer.get : offer.give;
  const name = teamName(state, bot);
  const teams = state.config.teams;

  if (!keepsNearPicks(state, bot, ownersAfter(state, offer))) {
    return { accepted: false, reason: `${name} declines. They want to keep a pick in the next two rounds.`, valueGive, valueGet };
  }

  const ratio = askRatio(state, bot);
  const inValue = botValueOfPicks(state, bot, botReceives);
  const outValue = botValueOfPicks(state, bot, botHands);
  const bar = outValue * ratio;
  if (inValue >= bar) {
    return {
      accepted: true,
      reason: `Deal. ${name} gets ${round1(inValue)} and gives ${round1(outValue)} on the chart.`,
      valueGive,
      valueGet,
    };
  }

  // Close enough to counter: ask for the human's next later controlled pick,
  // and only offer the counter if that pick actually clears the bar.
  if (inValue * COUNTER_WINDOW >= bar && humanIsFrom) {
    const latest = Math.max(...offer.give);
    const extra = tradeablePicks(state, offer.from).find((o) => o > latest && !offer.give.includes(o) && !offer.get.includes(o));
    if (extra != null) {
      const counter: TradeOffer = { ...offer, give: [...offer.give, extra].sort((a, b) => a - b) };
      if (validateOffer(state, counter) == null) {
        const counterIn = botValueOfPicks(state, bot, counter.give);
        if (counterIn >= bar && keepsNearPicks(state, bot, ownersAfter(state, counter))) {
          return {
            accepted: false,
            reason: `Close. ${name} would do it if you add pick ${overallLabel(extra, teams)}.`,
            counter,
            valueGive,
            valueGet,
          };
        }
      }
    }
  }
  return {
    accepted: false,
    reason: `${name} declines. They want at least ${round1(bar)} back on the chart for those picks; you offered ${round1(inValue)}.`,
    valueGive,
    valueGet,
  };
}

/**
 * Apply an offer (accepted, or the bot's own counter): swap owners and append
 * the record to `state.trades` and `state.config.trades` (one array). Throws
 * on a structurally invalid offer; does not re-run the acceptance rule.
 */
export function applyTrade(state: DraftState, offer: TradeOffer): DraftState {
  const invalid = validateOffer(state, offer);
  if (invalid) throw new Error(invalid);
  const record: TradeRecord = {
    overallAt: currentOverall(state),
    from: offer.from,
    to: offer.to,
    give: [...offer.give].sort((a, b) => a - b),
    get: [...offer.get].sort((a, b) => a - b),
    valueGive: round1(valueOfPicks(state, offer.give)),
    valueGet: round1(valueOfPicks(state, offer.get)),
  };
  const trades = [...tradesOf(state), record];
  return {
    ...state,
    pickOwners: ownersAfter(state, offer),
    trades,
    config: { ...state.config, trades },
  };
}

// ---------------------------------------------------------------------------
// Recap

export interface TradeGrade extends TradeRecord {
  /** Chart value the human took in minus what the human sent out. */
  delta: number;
  /** "Gave 1.05 and 3.05 for 2.02 with Ridge Runners". */
  label: string;
}

export interface TradesGrade {
  trades: TradeGrade[];
  /** Sum of the per-trade deltas (human's view). */
  total: number;
  /** Plain summary line, or null when the draft had no trades. */
  summary: string | null;
}

const listPicks = (overalls: number[], teams: number) => overalls.map((o) => overallLabel(o, teams)).join(" and ");

/** Per-trade chart delta from the human's side plus a one-line summary. */
export function gradeTrades(state: Pick<DraftState, "config" | "profiles"> & Partial<Pick<DraftState, "trades">>): TradesGrade {
  const teams = state.config.teams;
  const trades: TradeGrade[] = tradesOf(state).map((t) => {
    const humanIsFrom = state.config.userTeams.includes(t.from);
    const sent = humanIsFrom ? t.give : t.get;
    const got = humanIsFrom ? t.get : t.give;
    const delta = round1(humanIsFrom ? t.valueGet - t.valueGive : t.valueGive - t.valueGet);
    const other = teamName(state, humanIsFrom ? t.to : t.from);
    return { ...t, delta, label: `Gave ${listPicks(sent, teams)} for ${listPicks(got, teams)} with ${other}` };
  });
  const total = round1(trades.reduce((sum, t) => sum + t.delta, 0));
  let summary: string | null = null;
  if (trades.length) {
    const noun = trades.length === 1 ? "the trade" : "your trades";
    if (total >= 0.05) summary = `You won ${noun} by ${total} pts on the chart.`;
    else if (total <= -0.05) summary = `You gave up ${Math.abs(total)} pts on the chart across ${noun}.`;
    else summary = `You came out even on the chart across ${noun}.`;
  }
  return { trades, total, summary };
}

// ---------------------------------------------------------------------------
// Save-route validation

export const TRADES_MAX = 64;
export const TRADE_SIDE_MAX = 12;

/**
 * Shape check for a client-supplied `config.trades` (the save route). Bounded
 * list of well-formed records within the draft's pick range. Returns the
 * cleaned list or an error string; an absent/empty list is fine (`[]`).
 */
export function validateTradesShape(raw: unknown, teams: number, rounds: number): { trades: TradeRecord[] } | { error: string } {
  if (raw == null) return { trades: [] };
  if (!Array.isArray(raw)) return { error: "config.trades must be an array" };
  if (raw.length > TRADES_MAX) return { error: `config.trades holds at most ${TRADES_MAX} trades` };
  const total = teams * rounds;
  const inRange = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= total;
  const isTeam = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < teams;
  const side = (xs: unknown) => Array.isArray(xs) && xs.length >= 1 && xs.length <= TRADE_SIDE_MAX && xs.every(inRange) && uniqInts(xs as number[]);
  const trades: TradeRecord[] = [];
  for (const t of raw as Array<Record<string, unknown>>) {
    if (!t || typeof t !== "object") return { error: "config.trades entries must be objects" };
    const { overallAt, from, to, give, get, valueGive, valueGet } = t;
    if (!inRange(overallAt) || !isTeam(from) || !isTeam(to) || from === to || !side(give) || !side(get)) {
      return { error: "config.trades entry is malformed" };
    }
    if (typeof valueGive !== "number" || !Number.isFinite(valueGive) || typeof valueGet !== "number" || !Number.isFinite(valueGet)) {
      return { error: "config.trades entry is missing chart values" };
    }
    trades.push({
      overallAt: overallAt as number,
      from: from as number,
      to: to as number,
      give: [...(give as number[])].sort((a, b) => a - b),
      get: [...(get as number[])].sort((a, b) => a - b),
      valueGive: round1(valueGive),
      valueGet: round1(valueGet),
    });
  }
  return { trades };
}

/**
 * Shape check for a client-supplied `config.startOwners` (the save route): overall picks within the draft, each owned
 * by a team in it. Returns the cleaned map (null when nothing is left) or an error string.
 */
export function validateStartOwners(raw: unknown, teams: number, rounds: number): { owners: Record<number, number> | null } | { error: string } {
  if (raw == null) return { owners: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "config.startOwners must be an object" };
  const total = teams * rounds;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > total) return { error: "config.startOwners holds more picks than the draft" };
  const owners: Record<number, number> = {};
  for (const [k, v] of entries) {
    const overall = Number(k);
    if (!Number.isInteger(overall) || overall < 1 || overall > total || !Number.isInteger(v) || (v as number) < 0 || (v as number) >= teams) {
      return { error: "config.startOwners entry is malformed" };
    }
    owners[overall] = v as number;
  }
  return { owners: Object.keys(owners).length ? owners : null };
}
