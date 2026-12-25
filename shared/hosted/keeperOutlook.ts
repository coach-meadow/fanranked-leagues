/**
 * Keeper and Dynasty Values in the league view. Four numbers per player, side by side for the next
 * four seasons:
 *   - This Season $: what he earned this season in the league's own scoring (Player Values over his real stats),
 *   - Keeper Cost: what keeping him costs each season, from the keeper engine's own projection
 *     (keeperCost.projectKeeperPrices, the Keeper Preview's and the keeper cut's math): his salary after each season's
 *     raise, or the round he takes priced at Round Value, or nothing in a league that keeps players for free,
 *   - Proj $: Frank's seven-year projection (year one is next season), with the 25th to 75th percentile range
 *     from year two on,
 *   - Keeper Surplus: value minus cost.
 * Round Value is what a pick is worth: the average year-one Frank dollars of the players a round takes, for the
 * league's team count.
 *
 * Phase 2 (keeper decisions) prices from the same outlook: the Keepers desk's rows, tiles, Cost vs Value Map and
 * Suggested Keepers, Team Rosters' kept figures, the keeper and release sheet's surplus before the deadline,
 * and a free agent's Pickup Surplus at the salary a bid signs him for.
 *
 * Phases 3 and 4 (the Keeper Market, trades, the draft room, Dynasty Power, the deadline reminder) are in
 * keeperBoards.ts, which prices from this outlook too.
 *
 * Pure: server/hosted/keeperOutlook.ts reads the keeper facts, salaries, finishes and Frank's seasons and hands them in.
 * This module is the one owner of the outlook's math and its words (tiles, heads, notes); React lays them out.
 */
import { type KeeperRaiseRules, projectKeeperPrices, keeperCostFor, costLabel, raisePartsLine, playerCostKind, hasKeeperRaise, hasEscalator, keeperSetProblem, assignKeeperSlots, heldPicksOf, keeperSeatRounds, raiseSteps, type KeeperSettings, type KeeperFacts, type KeeperCost, type KeeperCostSettings, type KeeperRaiseParts, type PlayerFinish, type ProjectedSeason, type RaiseStep } from "./keeperCost";
import { rolloverRosterRule, MINORS_FREE_OVER_NOTE } from "./keeperRules";
import { isSeasonKind } from "./funRules";
import { keptSalaryCounts, overCapMessage } from "./keeperSalaryCap";
import { pickupSalary, type PickupRule } from "./salaryCost";
import { fmtMoney, fmtSurplus, fmtValue, tenths, cents } from "./money";
import { ordinal } from "./ordinal";
import { shortNameOf } from "../baseball/sevenYearSeasons";
import { frankDollarsWords, type FrankBasis } from "./leagueFrank";
import { capFirst, andList, plural } from "../words";
import { finite } from "./jsonRead";

/** The known figures added up, to the cent; null when none is known. */
const sumOf = (xs: (number | null | undefined)[]) => { const ok = xs.filter(finite); return ok.length ? cents(ok.reduce((a, x) => a + x, 0)) : null; };

/** What a league's keepers cost: a salary, a draft pick, or nothing (values only). */
export type OutlookKind = "salary" | "pick" | "values";

/** Seasons the outlook covers, starting with next season. */
export const OUTLOOK_SEASONS = 4;

/**
 * Whether a league shows keeper values, and how its keepers are priced; null for a league that keeps nobody (a
 * redraft league, the fun kinds). A league whose players carry a cost (keeperCost.playerCostKind) shows it; any other
 * league that keeps players into next season (a keeper count, or a dynasty league keeping everyone) shows values only.
 */
export function keeperOutlookKind(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }): OutlookKind | null {
  if (!isSeasonKind(league.kind) || rolloverRosterRule(league) === "release_all") return null;
  return playerCostKind(league) ?? "values";
}

/** The seasons on show: the four after the season Player Values describe. */
export const outlookSeasons = (baseSeason: number): number[] => Array.from({ length: OUTLOOK_SEASONS }, (_, i) => baseSeason + 1 + i);

export { fmtSurplus, fmtValue };

/** This Season $ in whole dollars, the way the board prints a finished line ("$54", "-$6"). */
const fmtEarned = (n: number | null | undefined, unit = "$") => (finite(n) ? fmtMoney(Math.round(n), unit) : "-");
export const toneOf = (n: number | null | undefined): "pos" | "neg" | null => (finite(n) ? (tenths(n) < 0 ? "neg" : "pos") : null);

// ── Round Value ──────────────────────────────────────────────────────────────

/**
 * What each round of a draft is worth: every player's year-one Frank dollars sorted high to low, round r the mean of
 * slots (r-1)*teams+1 through r*teams. A round past the end of the set is worth $0. Rounded to the tenth, as the dollars are.
 */
export function roundValues(dollars: readonly number[], teamCount: number, rounds: number): number[] {
  const teams = Math.max(1, Math.floor(Number(teamCount) || 0));
  const sorted = dollars.filter((d) => Number.isFinite(d)).slice().sort((a, b) => b - a);
  return Array.from({ length: Math.max(0, Math.floor(Number(rounds) || 0)) }, (_, r) => {
    const slice = sorted.slice(r * teams, (r + 1) * teams);
    // A pick can always take a player at replacement, so a player priced under it counts as $0 here.
    return slice.length ? tenths(slice.reduce((s, d) => s + Math.max(0, d), 0) / slice.length) : 0;
  });
}

/** A pick's dollars at Round Value; a first-round pick plus the team's next pick is rounds one and two together. */
export function roundValueOf(table: readonly number[] | null | undefined, round: number, plusNext = false): number | null {
  if (!table || !table.length) return null;
  const at = (r: number) => table[Math.max(0, Math.min(table.length - 1, r - 1))];
  return tenths(at(round) + (plusNext ? at(2) : 0));
}

// ── One player ───────────────────────────────────────────────────────────────

// What Frank's dollars are priced in, and the words for it: the pricing rule's own (./leagueFrank), named here as before.
export { frankDollarsWords, type FrankBasis };

/** One of Frank's seasons for a player (server/projections/sevenYearStore.ts). */
export interface FrankSeason { season: number; dollars: number; p25: number | null; p75: number | null }

export interface OutlookContext {
  kind: OutlookKind;
  rules: KeeperSettings;
  /** The season Player Values describe (keeperLedger.finishSeasonOf); the outlook starts with the season after it. */
  baseSeason: number;
  /** The keeper cut for next season has run, so next season's salary or round is already set (the ledger froze it). */
  priceSet: boolean;
  /** Rounds in the coming draft (keeperLedger.draftRoundsFor). */
  rounds: number;
  teams: number;
  /** Round Value by round (pick leagues), from roundValues. */
  roundValues: readonly number[] | null;
  /** Frank's first season in the live set: his year one, which carries no range. */
  frankFrom: number | null;
  unit?: string;
  /** What Frank's dollars are priced in (FrankBasis); unset reads as standard. */
  valueBasis?: FrankBasis;
}

export interface OutlookPlayerInput {
  playerId: string;
  /** The keeper ledger's facts (keeperLedger.playerCostsFor). */
  facts: KeeperFacts;
  /** His salary now (salary leagues): this season's, or next season's once the cut has set it. Null without one. */
  salary: number | null;
  /** Where he finished this season in the league's scoring; the raises repeat it, as the Keeper Preview does. */
  finish: PlayerFinish | null;
  frank: readonly FrankSeason[];
}

/** One season's cost. `amount` is the dollars it stands for: the salary, or the round's Round Value. */
export interface OutlookCost {
  kind: "salary" | "round" | "slot" | "out" | "none";
  amount: number | null;
  /** The cell: "$8", "Rd 15", "Rd 1 + next", "Slot", "Out", "Free", "-". */
  label: string;
  /** A pick's Round Value as it prints ("$5.4"). */
  amountLabel: string | null;
  round?: number;
  /** Why he cannot be kept that season. */
  reason?: string;
  /** A round cost that also takes the team's next pick (the floor rule "a first-round pick and the next pick"). */
  plusNext?: boolean;
}

export interface OutlookSeason {
  season: number;
  cost: OutlookCost;
  value: number | null;
  /** Frank's 25th and 75th percentile, from his second season on. */
  low: number | null;
  high: number | null;
  surplus: number | null;
  valueLabel: string;
  rangeLabel: string;
  surplusLabel: string;
  tone: "pos" | "neg" | null;
}

export interface PlayerOutlook {
  playerId: string;
  thisSeason: { season: number; dollars: number | null; rank: number | null };
  /** What he costs this season: his salary, or the round he went in. Null in a league with no cost. */
  now: { amount: number | null; label: string } | null;
  seasons: OutlookSeason[];
  /** How next season's price is reached ("$6 +$1 yearly +$2 finish #1"); null when nothing is added or it is already set. */
  raiseLine: string | null;
  /** The last season, counting from next season, he is worth at least his cost; null when he is not next season or has no cost. */
  worthItThrough: number | null;
  /** Frank's seasons added up (the seven-year total a values-only league shows). */
  frankTotal: number | null;
  frankSeasons: number;
}

/** What keeping him costs each season (projectKeeperPrices), starting next season. */
function projectCosts(ctx: OutlookContext, p: OutlookPlayerInput): ProjectedSeason[] {
  const seasons = outlookSeasons(ctx.baseSeason);
  const f = p.facts;
  const opts = { rounds: ctx.rounds };
  const base = { via: f.via, round: f.round, kept: f.kept, keptTotal: f.keptTotal, minors: f.minors };
  if (ctx.kind === "salary") {
    if (!finite(p.salary)) return seasons.map((season) => ({ season, out: false }));
    if (!ctx.priceSet) return projectKeeperPrices(ctx.rules, { ...base, salary: p.salary, finish: p.finish }, seasons, opts);
    // The cut set next season's salary; the raises run from it.
    return [{ season: seasons[0], out: false, price: p.salary }, ...projectKeeperPrices(ctx.rules, { ...base, salary: p.salary, finish: p.finish }, seasons.slice(1), opts)];
  }
  if (ctx.kind === "pick") {
    if (!ctx.priceSet) return projectKeeperPrices(ctx.rules, { ...base, salary: null }, seasons, opts);
    // The cut froze his round for next season's draft (or the draft has seated him already: a keeper at what the cut
    // charged, his seasons kept already counting this one; a drafted player at the round he went in).
    const set = f.lockedRound == null && f.round != null
      ? (f.kept > 0 ? keeperCostFor({ ...f, kept: f.kept - 1, keptTotal: Math.max(0, f.keptTotal - 1) }, ctx.rules, opts) : { kind: "round" as const, round: f.round, plusNext: false })
      : keeperCostFor(f, ctx.rules, opts);
    if (set.kind === "not_keepable") return seasons.map((season) => ({ season, out: true, reason: set.reason }));
    // Later seasons escalate in a straight line from his basis round (the round he was drafted in), not from this year's.
    return [{ season: seasons[0], out: false, cost: set }, ...projectKeeperPrices(ctx.rules, { ...base, salary: null }, seasons.slice(1), opts)];
  }
  return seasons.map((season) => ({ season, out: false }));
}

function costOf(ctx: OutlookContext, s: ProjectedSeason): OutlookCost {
  const unit = ctx.unit ?? "$";
  if (s.out) return { kind: "out", amount: null, label: "Out", amountLabel: null, reason: s.reason ?? "back to the draft" };
  if (ctx.kind === "salary") return finite(s.price) ? { kind: "salary", amount: s.price, label: fmtMoney(s.price, unit), amountLabel: null } : { kind: "none", amount: null, label: "-", amountLabel: null };
  if (ctx.kind === "pick") {
    const c = s.cost;
    if (c?.kind === "round") {
      const amount = roundValueOf(ctx.roundValues, c.round, c.plusNext);
      return { kind: "round", amount, label: costLabel(c), amountLabel: amount != null ? fmtValue(amount, unit) : null, round: c.round, ...(c.plusNext ? { plusNext: true } : {}) };
    }
    if (c?.kind === "slot") return { kind: "slot", amount: null, label: "Slot", amountLabel: null };
    return { kind: "none", amount: null, label: "-", amountLabel: null };
  }
  return { kind: "none", amount: null, label: "Free", amountLabel: null };
}

/** Frank's year one: the set's first season, or the player's first row when the set's is not known. */
const yearOneOf = (ctx: OutlookContext, frank: readonly FrankSeason[]) => ctx.frankFrom ?? (frank.length ? Math.min(...frank.map((x) => x.season)) : null);

/** Every player's outlook: next four seasons of cost, value, range and surplus. */
export function keeperOutlook(ctx: OutlookContext, players: readonly OutlookPlayerInput[]): PlayerOutlook[] {
  const unit = ctx.unit ?? "$";
  return players.map((p) => {
    const proj = projectCosts(ctx, p);
    const yearOne = yearOneOf(ctx, p.frank);
    const seasons: OutlookSeason[] = proj.map((s) => {
      const cost = costOf(ctx, s);
      const fr = p.frank.find((x) => x.season === s.season) ?? null;
      const value = fr && finite(fr.dollars) ? cents(fr.dollars) : null;
      const ranged = !!fr && yearOne != null && s.season > yearOne && finite(fr.p25) && finite(fr.p75);
      const low = ranged ? cents(Math.min(fr!.p25!, fr!.p75!)) : null;
      const high = ranged ? cents(Math.max(fr!.p25!, fr!.p75!)) : null;
      const surplus = value != null && cost.amount != null ? cents(value - cost.amount) : null;
      return {
        season: s.season, cost, value, low, high, surplus,
        valueLabel: fmtValue(value, unit), rangeLabel: low != null && high != null ? `${fmtValue(low, unit)} to ${fmtValue(high, unit)}` : "-",
        surplusLabel: fmtSurplus(surplus, unit), tone: toneOf(surplus),
      };
    });
    let worthItThrough: number | null = null;
    for (const s of seasons) { if (s.surplus == null || s.surplus < 0) break; worthItThrough = s.season; }
    const f = p.facts;
    const now = ctx.kind === "salary" ? { amount: finite(p.salary) ? p.salary : null, label: finite(p.salary) ? fmtMoney(p.salary, unit) : "-" }
      : ctx.kind === "pick" ? { amount: null, label: f.round != null ? `Rd ${f.round}` : f.via === "pickup" ? "Pickup" : "-" }
      : null;
    const first = proj[0];
    const raiseLine = ctx.kind === "salary" && !ctx.priceSet && first && !first.out ? raisePartsLine(first.parts, p.finish, ctx.rules.escalator.rankBy) : null;
    const frankTotal = p.frank.length ? cents(p.frank.reduce((n, x) => n + (finite(x.dollars) ? x.dollars : 0), 0)) : null;
    return {
      playerId: p.playerId,
      thisSeason: { season: ctx.baseSeason, dollars: finite(p.finish?.earned) ? p.finish!.earned : null, rank: p.finish?.rank ?? null },
      now, seasons, raiseLine, worthItThrough, frankTotal, frankSeasons: p.frank.length,
    };
  });
}

// The player card's Keeper Outlook ────────────────────────────────

export interface OutlookTile { key: "earned" | "cost" | "value" | "surplus" | "total"; label: string; value: string; sub: string; tone: "pos" | "neg" | null }

const YEAR_WORDS = ["one", "two", "three", "four", "five", "six", "seven"];

/** The four tiles over the chart (the approved board): this season earned, next season's cost, value and surplus. */
export function outlookTiles(ctx: OutlookContext, o: PlayerOutlook, yearOne: number | null = ctx.frankFrom): OutlookTile[] {
  const unit = ctx.unit ?? "$";
  const b = ctx.baseSeason;
  const next = o.seasons[0];
  const n = next.season;
  const earned: OutlookTile = {
    key: "earned", label: `${b} Earned`, value: fmtEarned(o.thisSeason.dollars, unit), tone: null,
    sub: o.thisSeason.rank != null ? `#${o.thisSeason.rank} in your scoring` : `No ${b} line in your scoring yet`,
  };
  const c = next.cost;
  const costSub = c.kind === "salary" ? (ctx.priceSet ? `Set at the ${n} keeper deadline` : o.raiseLine ?? "His salary, no raise")
    : c.kind === "round" ? (c.amountLabel ? `Round Value ${c.amountLabel} in a ${ctx.teams}-team draft` : "Round Value not available")
    : c.kind === "slot" ? "His round depends on the team's other keepers"
    : c.kind === "out" ? capFirst(c.reason ?? "back to the draft")
    : ctx.kind === "values" ? "Keeping a player costs nothing here" : "No salary on the books";
  const cost: OutlookTile = { key: "cost", label: `${n} Keeper Cost`, value: c.kind === "out" ? "Not Keepable" : c.label, sub: costSub, tone: null };
  const yearsOut = yearOne != null ? n - yearOne : null;
  const value: OutlookTile = {
    key: "value", label: `${n} Proj $`, value: next.valueLabel, tone: null,
    sub: next.value == null ? "Frank has no projection for him" : yearsOut != null && yearsOut >= 0 && yearsOut < 7 ? `Frank, year ${YEAR_WORDS[yearsOut]} of seven` : "Frank's projection",
  };
  if (ctx.kind === "values") {
    const from = yearOne;
    return [earned, cost, value, {
      key: "total", label: "Seven-Year Total", value: fmtValue(o.frankTotal, unit), tone: null,
      sub: o.frankTotal == null ? "Frank has no projection for him" : from != null && o.frankSeasons > 0 ? `Frank, ${from} to ${from + o.frankSeasons - 1}` : "Frank's seasons added up",
    }];
  }
  const s = next.surplus;
  const surplusSub = s != null ? (s >= 0 ? `Worth ${fmtValue(s, unit)} more than he costs` : `Costs ${fmtValue(-s, unit)} more than he is worth`)
    : c.kind === "out" ? "He goes back to the draft" : c.kind === "slot" ? "Priced once his round is set" : next.value == null ? "No projection to compare" : "No cost to compare";
  return [earned, cost, value, { key: "surplus", label: `${n} Keeper Surplus`, value: next.surplusLabel, sub: surplusSub, tone: next.tone }];
}

/** One chart point: value with its band (year one's band is the point itself), and the cost's dollars. */
export interface OutlookChartPoint { season: number; value: number | null; band: [number, number] | null; cost: number | null }

/** The Cost vs Value chart's points and the sentence a screen reader hears. */
export function outlookChart(ctx: OutlookContext, o: PlayerOutlook): { points: OutlookChartPoint[]; summary: string } {
  const unit = ctx.unit ?? "$";
  const points = o.seasons.map((s) => ({
    season: s.season, value: s.value, cost: s.cost.amount,
    band: s.low != null && s.high != null ? [s.low, s.high] as [number, number] : s.value != null ? [s.value, s.value] as [number, number] : null,
  }));
  const moved = (label: string, list: { season: number; v: number }[], fmt: (n: number) => string, plural: boolean) => {
    if (!list.length) return null;
    const a = list[0], z = list[list.length - 1];
    if (list.length === 1 || cents(a.v) === cents(z.v)) return `${label} ${plural ? "stay" : "stays"} at ${fmt(a.v)}`;
    const up = z.v > a.v;
    return `${label} ${up ? (plural ? "rise" : "rises") : (plural ? "fall" : "falls")} from ${fmt(a.v)} in ${a.season} to ${fmt(z.v)} in ${z.season}`;
  };
  const costs = o.seasons.filter((s) => s.cost.amount != null).map((s) => ({ season: s.season, v: s.cost.amount! }));
  const values = o.seasons.filter((s) => s.value != null).map((s) => ({ season: s.season, v: s.value! }));
  const costPart = moved("Keeper cost", costs, (v) => (ctx.kind === "salary" ? fmtMoney(v, unit) : fmtValue(v, unit)), false);
  const valuePart = moved("Projected dollars", values, (v) => fmtValue(v, unit), true);
  const last = o.seasons[o.seasons.length - 1]?.season;
  const worth = ctx.kind === "values" || !costs.length || !values.length ? null
    : o.worthItThrough === last ? `he stays worth more than his cost through ${last}`
    : o.worthItThrough == null ? `he costs more than he is worth in ${o.seasons[0].season}`
    : `he is worth his cost through ${o.worthItThrough}, then costs more`;
  const parts = [costPart && valuePart ? `${costPart} while ${valuePart}` : costPart ?? valuePart, worth].filter(Boolean);
  return { points, summary: parts.length ? `${parts.join("; ")}.` : "No cost or value to chart yet." };
}

/**
 * The line under the chart or the table: what the costs assume and where the values come from. `team` words it for a
 * whole roster (each player); `finish` names the one player's rank; `range` adds what the Likely Range is.
 */
export function outlookHint(ctx: OutlookContext, opts: { finish?: PlayerFinish | null; range?: boolean; team?: boolean } = {}): string {
  const b = ctx.baseSeason;
  const rank = opts.team ? null : opts.finish?.rank;
  const cost = ctx.kind === "salary"
    ? (hasEscalator(ctx.rules) ? `Raises assume ${opts.team ? "each player" : "he"} repeats his ${b} finish${rank != null ? ` (#${rank})` : ""}, as the Keeper Preview does.`
      : hasKeeperRaise(ctx.rules) ? "Each season adds the league's keeper raise." : "This league keeps salaries without a raise.")
    : ctx.kind === "pick"
      ? `A round is priced at Round Value: the average Proj $ of the ${ctx.teams} players it takes on Frank's board.${ctx.rules.cost.model === "draft_round" && ctx.rules.cost.escalation > 0 ? ` Each season he is kept, his round moves ${ctx.rules.cost.escalation} earlier.` : ""}`
      : "This league keeps players at no cost, so the outlook shows value only.";
  return opts.range ? `${cost} The range is Frank's 25th to 75th percentile.` : cost;
}

// My Team's Keeper Value view and its rail cards ─────────────────

/** What the team rows carry beside the outlook: who he is and how he joined. */
export interface OutlookIdentity { playerId: string; name: string; mlb: string | null; pos: string; slot: string | null; minors: boolean; how: string | null }

export interface KeeperValueRow {
  playerId: string; name: string; mlb: string | null; pos: string; slot: string | null; minors: boolean; how: string | null;
  now: string | null; earned: string; cost: string | null; costSub: string | null; value: string; surplus: string | null; total7: string | null;
  tone: "pos" | "neg" | null;
}
export interface KeeperValueHeads { now: string | null; earned: string; cost: string | null; value: string; surplus: string | null; total7: string | null }
export interface CommittedBar { season: number; amount: number; label: string; cap: number | null; capLabel: string | null; over: number | null }
export interface CommittedChart {
  /** "If you keep all 8, with each season's raise". */
  caption: string;
  bars: CommittedBar[];
  /** "Keeping everyone runs $9 over the cap in 2029 and $62 over in 2030. Keeping your three best (...) commits $42 in 2027." */
  line: string;
  summary: string;
}
export interface TeamOutlook {
  heads: KeeperValueHeads;
  rows: KeeperValueRow[];
  total: Omit<KeeperValueRow, "playerId" | "name" | "mlb" | "pos" | "slot" | "minors" | "how" | "costSub"> & { label: string };
  note: string;
  committed: CommittedChart | null;
  bestKeeps: { playerId: string; name: string; surplus: string }[];
}

const COUNT_WORDS = ["", "one", "two", "three"];

/**
 * A team's Keeper Value view. Rows sort by next season's surplus (then value). `keepCount` is the league's keeper
 * count, null when the league keeps everyone. `caps` is the team's cap ceiling per outlook season (a salary cap
 * league; contracts.capTotalFor), null without a cap; `minorsPct` is the share of a Minors salary the cap counts.
 */
export function teamOutlook(ctx: OutlookContext, list: readonly { o: PlayerOutlook; who: OutlookIdentity }[], opts: { keepCount: number | null; caps: readonly (number | null)[] | null; minorsPct?: number }): TeamOutlook {
  const unit = ctx.unit ?? "$";
  const b = ctx.baseSeason;
  const n = b + 1;
  const priced = ctx.kind !== "values";
  const sorted = [...list].sort((x, y) => bestKeepCompare({ ...x.o.seasons[0], name: x.who.name }, { ...y.o.seasons[0], name: y.who.name }));
  const heads: KeeperValueHeads = {
    now: ctx.kind === "salary" ? `${ctx.priceSet ? n : b} Salary` : ctx.kind === "pick" ? `${b} Round` : null,
    earned: `${b} Earned`, cost: priced ? `${n} Keeper Cost` : null, value: `${n} Proj $`, surplus: priced ? "Keeper Surplus" : null, total7: priced ? null : "Seven-Year Total",
  };
  const rows: KeeperValueRow[] = sorted.map(({ o, who }) => {
    const s = nextSeasonValue(ctx, o);
    return {
      ...who, now: o.now?.label ?? null, earned: fmtEarned(o.thisSeason.dollars, unit),
      cost: s.costLabel, costSub: s.costSub, value: s.valueLabel, surplus: s.surplusLabel, total7: priced ? null : fmtValue(o.frankTotal, unit), tone: s.tone,
    };
  });
  const nexts = sorted.map(({ o }) => o.seasons[0]);
  const costTotal = sumOf(nexts.map((s) => s.cost.amount));
  const surplusTotal = sumOf(nexts.map((s) => s.surplus));
  const total = {
    label: opts.keepCount == null ? `Team, All ${rows.length} Kept` : `Team, All ${rows.length}`,
    now: ctx.kind === "salary" ? (sumOf(sorted.map(({ o }) => o.now?.amount)) != null ? fmtMoney(sumOf(sorted.map(({ o }) => o.now?.amount))!, unit) : "-") : ctx.kind === "pick" ? "" : null,
    earned: fmtEarned(sumOf(sorted.map(({ o }) => o.thisSeason.dollars)), unit),
    cost: priced ? (costTotal == null ? "-" : ctx.kind === "salary" ? fmtMoney(costTotal, unit) : fmtValue(costTotal, unit)) : null,
    value: fmtValue(sumOf(nexts.map((s) => s.value)), unit),
    surplus: priced ? fmtSurplus(surplusTotal, unit) : null,
    total7: priced ? null : fmtValue(sumOf(sorted.map(({ o }) => o.frankTotal)), unit),
    tone: priced ? toneOf(surplusTotal) : null,
  };
  const dollars = frankDollarsWords(ctx.valueBasis);
  const note = ctx.kind === "salary" ? `The last three columns are ${n} if he is kept. ${n} Proj $ is Frank's projection ${dollars}; Keeper Cost is the keeper engine's price after the raise.`
    : ctx.kind === "pick" ? `The last three columns are ${n} if he is kept. ${n} Proj $ is Frank's projection ${dollars}; Keeper Cost is the round keeping him takes, priced at Round Value.`
    : `${n} Proj $ is Frank's projection ${dollars}; the seven-year total adds up all of Frank's seasons.`;
  const bestKeeps = priced ? sorted.filter(({ o }) => (o.seasons[0].surplus ?? 0) > 0).slice(0, 3).map(({ o, who }) => ({ playerId: who.playerId, name: who.name, surplus: o.seasons[0].surplusLabel })) : [];
  let committed: CommittedChart | null = null;
  if (ctx.kind === "salary" && opts.caps) {
    // Keeping everyone in a league that keeps everyone; the best by surplus, up to the keeper count, in one that counts.
    const kept = opts.keepCount == null ? sorted : sorted.slice(0, Math.max(0, opts.keepCount));
    const counts = (amount: number | null, minors: boolean) => (finite(amount) ? keptSalaryCounts(amount, minors, { minorsPct: opts.minorsPct ?? 100 }) : 0);
    const seasons = outlookSeasons(b);
    const bars: CommittedBar[] = seasons.map((season, i) => {
      const amount = cents(kept.reduce((a, { o, who }) => a + counts(o.seasons[i]?.cost.amount ?? null, who.minors), 0));
      const cap = opts.caps![i] ?? null;
      return { season, amount, label: fmtMoney(amount, unit), cap, capLabel: cap != null ? fmtMoney(cap, unit) : null, over: cap != null && amount > cap ? cents(amount - cap) : null };
    });
    const who = opts.keepCount == null ? "everyone" : `your ${opts.keepCount} best`;
    const overs = bars.filter((x) => x.over != null);
    const overLine = overs.length
      ? `Keeping ${who} runs ${andList(overs.map((x, i) => `${fmtMoney(x.over!, unit)} over${i === 0 ? " the cap" : ""} in ${x.season}`))}.`
      : `Keeping ${who} stays under the cap through ${seasons[seasons.length - 1]}.`;
    const best = sorted.filter(({ o }) => (o.seasons[0].surplus ?? 0) > 0).slice(0, 3);
    const bestCost = cents(best.reduce((a, { o, who: w }) => a + counts(o.seasons[0].cost.amount, w.minors), 0));
    const bestLine = best.length ? ` Keeping your ${best.length === 1 ? "best keep" : `${COUNT_WORDS[best.length]} best`} (${best.map(({ who: w }) => shortNameOf(w.name)).join(", ")}) commits ${fmtMoney(bestCost, unit)} in ${n}.` : "";
    committed = {
      caption: opts.keepCount == null ? `If you keep all ${kept.length}, with each season's raise` : `If you keep your ${kept.length} best by surplus, with each season's raise`,
      bars, line: `${overLine}${bestLine}`,
      summary: `${bars.map((x) => `${x.label} in ${x.season}`).join(", ")}${bars[0]?.capLabel ? `; the cap is ${bars[0].capLabel}` : ""}.`,
    };
  }
  return { heads, rows, total, note, committed, bestKeeps };
}

// ── Phase 2: next season in one row ──────────────────────────────────────────

/**
 * One player's next season as a row prints it (Phase 2: the Keepers desk, Team Rosters, the keeper and release sheet):
 * the cost in dollars and words, Frank's value and the surplus. A values-only league has no cost or surplus.
 */
export interface NextSeasonValue {
  season: number;
  /** The dollars the cost stands for: his salary after the raise, or the round's Round Value; null without one. */
  cost: number | null;
  /** The cell: "$8", "Rd 15", "Not Keepable", "Slot"; null in a values-only league. */
  costLabel: string | null;
  /** A pick's Round Value as it prints ("$5.4"). */
  costSub: string | null;
  value: number | null;
  valueLabel: string;
  surplus: number | null;
  /** "+$34.5"; null in a values-only league. */
  surplusLabel: string | null;
  tone: "pos" | "neg" | null;
}

export function nextSeasonValue(ctx: Pick<OutlookContext, "kind">, o: PlayerOutlook): NextSeasonValue {
  return seasonValueAt(ctx, o, 0);
}

/** The same row for any season of his outlook (index 0 is next season): the Front Office prices a set of keepers season by season with it. */
export function seasonValueAt(ctx: Pick<OutlookContext, "kind">, o: PlayerOutlook, i: number): NextSeasonValue {
  const s = o.seasons[i];
  const priced = ctx.kind !== "values";
  return {
    season: s.season, cost: priced ? s.cost.amount : null,
    costLabel: priced ? (s.cost.kind === "out" ? "Not Keepable" : s.cost.label) : null, costSub: s.cost.amountLabel,
    value: s.value, valueLabel: s.valueLabel,
    surplus: priced ? s.surplus : null, surplusLabel: priced ? s.surplusLabel : null, tone: priced ? s.tone : null,
  };
}

/** The Best Keeps order: next season's surplus high to low, then Proj $, then the name. */
export function bestKeepCompare(a: { surplus: number | null; value: number | null; name: string }, b: { surplus: number | null; value: number | null; name: string }): number {
  return (b.surplus ?? -Infinity) - (a.surplus ?? -Infinity) || (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.name.localeCompare(b.name);
}

/** A list in the Best Keeps order (the desk's default order where keepers carry a cost). */
export function bestKeepsOrder<T extends { name: string; next?: NextSeasonValue | null }>(list: readonly T[]): T[] {
  const key = (p: T) => ({ surplus: p.next?.surplus ?? null, value: p.next?.value ?? null, name: p.name });
  return [...list].sort((a, b) => bestKeepCompare(key(a), key(b)));
}

/** The columns the Keepers desk sorts by. */
export type DeskSortKey = "keep" | "player" | "salary" | "cost" | "value" | "surplus" | "rank";
export interface DeskSort { key: DeskSortKey; dir: "asc" | "desc" }

/** A header's first click puts the best end on top: dollars high to low, ranks and names low to high, kept players first. */
const DESK_SORT_START: Record<DeskSortKey, DeskSort["dir"]> = { keep: "desc", player: "asc", salary: "desc", cost: "desc", value: "desc", surplus: "desc", rank: "asc" };

/** The sort after a click on `key`: the same column flips, a new one starts at its best end. */
export function nextDeskSort(sort: DeskSort, key: DeskSortKey): DeskSort {
  return sort.key === key ? { key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key, dir: DESK_SORT_START[key] };
}

/** A desk list by one column. A player with no number sits last either way; ties keep the Best Keeps order. */
export function sortDesk<T extends { name: string; next?: NextSeasonValue | null }>(list: readonly T[], sort: DeskSort, read: (p: T) => number | string | null | undefined): T[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  return bestKeepsOrder(list).map((p, i) => ({ p, i, v: read(p) ?? null })).sort((a, b) => {
    if (a.v == null || b.v == null) return a.v == null && b.v == null ? a.i - b.i : a.v == null ? 1 : -1;
    const by = typeof a.v === "string" ? a.v.localeCompare(String(b.v)) : a.v - Number(b.v);
    return sign * by || a.i - b.i;
  }).map((x) => x.p);
}

// The Keepers desk ────────────────────────────────────────────────

/** The keeper rules a set is checked against (keeperCost.keeperSetProblem) and the pick cost the draft seats it with. */
export type DeskKeeperRules = Pick<KeeperSettings, "count" | "minorsFree" | "prospectSpots" | "caps" | "min" | "cost">;

/** What the desk prices a set with, for the whole league (GET /dynasty keepers.desk). */
export interface KeeperDeskRules {
  kind: OutlookKind;
  /** Next season, the one the set is kept for. */
  season: number;
  unit: string;
  rules: DeskKeeperRules;
  /** Rounds in the coming draft. */
  rounds: number;
  /** Round Value by round (pick leagues): a seat that moves prices at the round he really takes. */
  roundValues: number[] | null;
  /** The cap limits the kept salaries (Over the Cap Blocked or Luxury Tax); Shown Only sets no limit. */
  capLimits: boolean;
  /** The share of a Minors keeper's salary the cap counts. */
  minorsPct: number;
  /** What a salary's raise comes from, for the desk's breakdown (keeperCost.raiseSteps). */
  raise: KeeperRaiseRules;
}

export function keeperDeskRules(ctx: OutlookContext, opts: { capLimits: boolean; minorsPct: number }): KeeperDeskRules {
  const r = ctx.rules;
  return {
    kind: ctx.kind, season: ctx.baseSeason + 1, unit: ctx.unit ?? "$",
    rules: { count: r.count, minorsFree: r.minorsFree, prospectSpots: r.prospectSpots, caps: r.caps, min: r.min, cost: r.cost },
    rounds: ctx.rounds, roundValues: ctx.roundValues ? [...ctx.roundValues] : null, capLimits: opts.capLimits, minorsPct: opts.minorsPct,
    raise: { raisePct: r.raisePct, inflation: r.inflation, raiseFlat: r.raiseFlat, raiseFlatMode: r.raiseFlatMode, raiseRounding: r.raiseRounding, escalator: r.escalator },
  };
}

/** One desk row as the pure desk reads it (the board's player rows carry these fields). */
export interface DeskPlayer {
  playerId: string; name: string; slot: string | null; minors: boolean; prospect: boolean; positions: string[]; cost?: KeeperCost; next?: NextSeasonValue | null;
  /** His MLB club and age; absent where the read has none. */
  club?: string | null; age?: number | null;
}
/** One team: its players, the picks it holds per round this season, and its cap next season (salary leagues with a cap). */
export interface DeskTeam { players: readonly DeskPlayer[]; heldRounds?: Record<string, number> | null; capNext?: number | null }

type SetProblem = "rules" | "cap" | "seats";
export interface SetSummary {
  counted: number;
  problem: string | null;
  problemKind: SetProblem | null;
  /** Salary leagues: next season's kept salaries and the cap room left after what the cap counts of them. */
  salary: number | null;
  capRoom: number | null;
  /** Pick leagues: the rounds the set fills, seated the way the draft seats them; `slots` says who sits in which, `movedIds` who left his cost round. */
  seats: { rounds: number[]; moved: number; slots?: { playerId: string; round: number }[]; movedIds?: string[] } | null;
  /** What the set costs in dollars: the kept salaries, or each seat's Round Value (Phase 3, the Keeper Market). */
  cost: number | null;
  value: number | null;
  surplus: number | null;
}

const NO_COST: KeeperCost = { kind: "none" };

/** A set of keepers priced and checked: the rules (keeperSetProblem), the cap, the seats; its value and surplus. */
export function summarize(r: KeeperDeskRules, team: DeskTeam, picked: readonly DeskPlayer[]): SetSummary {
  let problem = keeperSetProblem(picked.map((p) => ({ playerId: p.playerId, slot: p.slot, minors: p.minors, prospect: p.prospect, positions: p.positions, cost: p.cost ?? NO_COST })), r.rules);
  let problemKind: SetProblem | null = problem ? "rules" : null;
  const counted = picked.filter((p) => !(r.rules.minorsFree && p.minors)).length;
  const value = sumOf(picked.map((p) => p.next?.value));
  let salary: number | null = null, capRoom: number | null = null, seats: SetSummary["seats"] = null, surplus: number | null = null, cost: number | null = null;
  if (r.kind === "salary") {
    salary = sumOf(picked.map((p) => p.next?.cost)) ?? 0;
    cost = salary;
    const used = cents(picked.reduce((a, p) => a + (finite(p.next?.cost) ? keptSalaryCounts(p.next!.cost!, p.minors, { minorsPct: r.minorsPct }) : 0), 0));
    capRoom = finite(team.capNext) ? cents(team.capNext - used) : null;
    if (!problem && r.capLimits && capRoom != null && capRoom < 0) { problem = overCapMessage(-capRoom); problemKind = "cap"; }
    surplus = sumOf(picked.map((p) => p.next?.surplus));
  } else if (r.kind === "pick") {
    const seated = picked.filter((p) => p.cost && p.cost.kind !== "not_keepable" && p.cost.kind !== "none");
    const res = assignKeeperSlots(seated.map((p) => ({ playerId: p.playerId, cost: p.cost! })), r.rounds, { cost: r.rules.cost }, heldPicksOf(team.heldRounds));
    seats = { rounds: res.slots.map((x) => x.round), moved: res.moved.length, slots: res.slots, movedIds: res.moved };
    if (!problem && res.dropped.length) { problem = `No round is left to seat ${res.dropped.length === 1 ? "one of these keepers" : `${res.dropped.length} of these keepers`}.`; problemKind = "seats"; }
    // Each keeper costs the round he is really seated in (a traded pick moves him up), at Round Value.
    const seatValue = (x: { playerId: string; round: number }) => { const p = seated.find((q) => q.playerId === x.playerId)!; return roundValueOf(r.roundValues, x.round, p.cost!.kind === "round" && p.cost!.plusNext); };
    surplus = r.roundValues
      ? sumOf(res.slots.map((x) => {
        const p = seated.find((q) => q.playerId === x.playerId)!;
        const rv = seatValue(x);
        return finite(p.next?.value) && rv != null ? p.next!.value! - rv : null;
      }))
      : sumOf(picked.map((p) => p.next?.surplus));
    cost = r.roundValues ? sumOf(res.slots.map(seatValue)) : sumOf(picked.map((p) => p.next?.cost));
  }
  return { counted, problem, problemKind, salary, capRoom, seats, cost, value, surplus };
}

/** A set of keepers priced and checked as the desk does it (the Front Office's keeper books call this for every team and season). */
export type KeeperSetSummary = SetSummary;
export const keeperSetSummary = (r: KeeperDeskRules, team: DeskTeam, picked: readonly DeskPlayer[]): KeeperSetSummary => summarize(r, team, picked);

/** "1 keeper moves past a traded or shared round". */
export const seatMovedLine = (n: number) => `${n === 1 ? "1 keeper moves" : `${n} keepers move`} past a traded or shared round`;

export interface DeskTile { key: "kept" | "salary" | "rounds" | "room" | "value" | "surplus"; label: string; value: string; sub: string | null; tone: "pos" | "neg" | null }

/**
 * The desk's tiles over the selection: Kept N of the count, next season's Kept Salary (or the Rounds Used,
 * seated like the draft), Cap Room where a cap exists (else the Kept Value), and the Kept Surplus. A values-only league
 * shows Kept and the Kept Value.
 */
export function keeperDeskTiles(r: KeeperDeskRules, team: DeskTeam, sel: ReadonlySet<string>): DeskTile[] {
  const picked = team.players.filter((p) => sel.has(p.playerId));
  const s = summarize(r, team, picked);
  const u = r.unit;
  const n = r.season;
  const kept: DeskTile = { key: "kept", label: "Kept", value: `${s.counted} of ${r.rules.count}`, sub: null, tone: s.counted > r.rules.count ? "neg" : null };
  const value: DeskTile = { key: "value", label: `${n} Kept Value`, value: fmtValue(s.value ?? 0, u), sub: null, tone: null };
  if (r.kind === "values") return [kept, value];
  const second: DeskTile = r.kind === "salary"
    ? { key: "salary", label: `${n} Kept Salary`, value: fmtMoney(s.salary ?? 0, u), sub: null, tone: null }
    : { key: "rounds", label: `${n} Rounds Used`, value: s.seats?.rounds.length ? s.seats.rounds.join(", ") : "None", sub: s.seats?.moved ? seatMovedLine(s.seats.moved) : null, tone: null };
  const third: DeskTile = r.kind === "salary" && s.capRoom != null
    ? { key: "room", label: `${n} Cap Room`, value: fmtMoney(s.capRoom, u), sub: s.capRoom < 0 ? "Over the cap" : null, tone: s.capRoom < 0 ? "neg" : null }
    : value;
  return [kept, second, third, { key: "surplus", label: "Kept Surplus", value: fmtSurplus(s.surplus ?? 0, u), sub: null, tone: toneOf(s.surplus ?? 0) }];
}

export interface KeptHeadItem { label: string; value: string; tone: "pos" | "neg" | null }

/** The dollars in a printed header figure ("$205.7", "-$54.3"), for a bar's length; 0 without one. */
export const headAmount = (h: Pick<KeptHeadItem, "value"> | null | undefined): number => Number((h?.value ?? "").replace(/[^0-9.-]/g, "")) || 0;

/**
 * A Team Rosters header (the plan's surface 4): what the team keeps is worth next season, its kept salary (or the
 * rounds it uses), its kept surplus and, where a cap exists, the cap room. `keptIds` is the team's declared keepers, or
 * the whole roster in a league that keeps everyone. A league with no keeper count (a contract league) keeps no one by
 * choice, so its words drop "Kept": Value, Salary, Surplus.
 */
export function keptHead(r: KeeperDeskRules, team: DeskTeam, keptIds: ReadonlySet<string>): KeptHeadItem[] {
  const s = summarize(r, team, team.players.filter((p) => keptIds.has(p.playerId)));
  const u = r.unit;
  const kept = r.rules.count > 0 ? "Kept " : "";
  const out: KeptHeadItem[] = [{ label: `${r.season} ${kept}Value`, value: fmtValue(s.value ?? 0, u), tone: null }];
  if (r.kind === "values") return out;
  out.push(r.kind === "salary" ? { label: `${kept}Salary`, value: fmtMoney(s.salary ?? 0, u), tone: null } : { label: "Rounds Used", value: s.seats?.rounds.length ? s.seats.rounds.join(", ") : "None", tone: null });
  out.push({ label: `${kept}Surplus`, value: fmtSurplus(s.surplus ?? 0, u), tone: toneOf(s.surplus ?? 0) });
  if (r.kind === "salary" && s.capRoom != null) out.push({ label: "Cap Room", value: fmtMoney(s.capRoom, u), tone: s.capRoom < 0 ? "neg" : null });
  return out;
}

const NUM_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const ORDINAL_WORDS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
export const numWord = (n: number) => NUM_WORDS[n] ?? String(n);
const ordinalWord = (n: number) => ORDINAL_WORDS[n] ?? ordinal(n);
const FIT_WORDS: Record<SetProblem, string> = { rules: "the keeper rules", cap: "under the cap", seats: "the rounds the team holds" };

export interface KeeperSuggestion { ids: string[]; line: string }

/**
 * Suggested Keepers: the set with the most next-season
 * surplus that fits the keeper count, the prospect spots, the position caps and seasons limits (keeperSetProblem), the
 * cap room where the cap limits keepers, and the seats in a pick league (a traded pick moves a keeper up and he costs
 * that round). Only players worth more than they cost. A values-only league keeps the most Proj $ within the
 * count. A greedy fill best first, then swaps while one raises the total: a strong set, not a proof of the best one.
 * `line` says why, under the button.
 */
export function suggestKeepers(r: KeeperDeskRules, team: DeskTeam): KeeperSuggestion {
  if (!team.players.some((p) => finite(p.next?.value))) return { ids: [], line: `Frank has no ${r.season} projection for anyone on this roster yet, so Suggested Keepers has nothing to go on.` };
  const priced = r.kind !== "values";
  // A slot cost (First Picks, Named Picks) has no surplus of its own until the set seats him; his value stands in.
  const score = (p: DeskPlayer) => (priced && finite(p.next?.surplus) ? p.next!.surplus! : p.next?.value ?? -Infinity);
  const worth = (p: DeskPlayer) => {
    if (p.cost?.kind === "not_keepable" || !finite(p.next?.value)) return false;
    if (!priced) return p.next!.value! > 0;
    return finite(p.next!.surplus) ? p.next!.surplus! > 0 : r.kind === "pick" && p.cost?.kind === "slot" && p.next!.value! > 0;
  };
  const pool = team.players.filter(worth).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
  const total = (s: SetSummary) => (priced ? s.surplus ?? 0 : s.value ?? 0);
  const fits = (set: readonly DeskPlayer[]) => { const s = summarize(r, team, set); return s.problem ? null : total(s); };
  const fill = (order: readonly DeskPlayer[]) => {
    let set: DeskPlayer[] = [];
    let best = 0;
    for (const p of order) { const v = fits([...set, p]); if (v != null && v > best + 1e-9) { set = [...set, p]; best = v; } }
    // Swap one kept for one left out while that raises the total (a cap or a seat can make two cheap keeps beat one dear one).
    for (let pass = 0, moved = true; moved && pass < 4; pass++) {
      moved = false;
      for (const c of order) {
        if (set.includes(c)) continue;
        const add = fits([...set, c]);
        if (add != null && add > best + 1e-9) { set = [...set, c]; best = add; moved = true; continue; }
        for (let i = 0; i < set.length; i++) {
          const trial = [...set.slice(0, i), c, ...set.slice(i + 1)];
          const v = fits(trial);
          if (v != null && v > best + 1e-9) { set = trial; best = v; moved = true; break; }
        }
      }
    }
    return { set, best };
  };
  // Best surplus first, and (where a cap limits keepers) best surplus per cap dollar first; the better fill wins.
  const runs = [fill(pool)];
  if (r.kind === "salary" && r.capLimits && finite(team.capNext)) {
    const perDollar = (p: DeskPlayer) => score(p) / Math.max(1, p.next?.cost ?? 0);
    runs.push(fill([...pool].sort((a, b) => perDollar(b) - perDollar(a) || score(b) - score(a) || a.name.localeCompare(b.name))));
  }
  const { set } = runs.reduce((a, b) => (b.best > a.best + 1e-9 ? b : a));
  const ids = team.players.filter((p) => set.includes(p)).map((p) => p.playerId);
  return { ids, line: suggestionLine(r, team, set, pool) };
}

/**
 * A late team's keepers at the cut (the late rule "keep the top players", Nov 16 2026), picked the way the desk picks
 * them: `suggested` is Suggested Keepers' set (next season's value against his cost, never a player under water), and
 * `order` is that set, then everyone else Frank prices in the Best Keeps order, for a minimum that needs more keepers
 * than are worth their price. Null when Frank prices no one on the roster, so the cut falls back to this season's value.
 */
export function lateKeepOrder(r: KeeperDeskRules, team: DeskTeam): { suggested: string[]; order: string[] } | null {
  if (!team.players.some((p) => finite(p.next?.value))) return null;
  const suggested = suggestKeepers(r, team).ids;
  const rest = bestKeepsOrder(team.players.filter((p) => !suggested.includes(p.playerId) && finite(p.next?.value)));
  return { suggested, order: [...suggested, ...rest.map((p) => p.playerId)] };
}

function suggestionLine(r: KeeperDeskRules, team: DeskTeam, set: readonly DeskPlayer[], pool: readonly DeskPlayer[]): string {
  const counted = set.filter((p) => !(r.rules.minorsFree && p.minors)).length;
  const open = Math.max(0, r.rules.count - counted);
  const n = set.length;
  if (r.kind === "values") {
    if (!n) return `No one on the roster has a ${r.season} Proj $ yet, so Suggested Keepers left every spot open.`;
    return `Suggested Keepers picked the ${numWord(n)} with the most ${r.season} Proj $.${open ? ` ${capFirst(`${numWord(open)} ${open === 1 ? "spot stays" : "spots stay"}`)} open: no one else has a ${r.season} Proj $.` : ""}`;
  }
  const left = pool.filter((p) => !set.includes(p));
  const parts: string[] = [];
  if (!n) parts.push(`No one on the roster is worth more than he costs in ${r.season}, so Suggested Keepers left every spot open.`);
  else if (!left.length) parts.push(`Suggested Keepers picked the ${n === 1 ? "one player worth more than he costs" : `${numWord(n)} worth more than they cost`}.`);
  else parts.push(`Suggested Keepers picked the ${n === 1 ? "one keep" : numWord(n)} with the most surplus that ${n === 1 ? "fits" : "fit"}.`);
  if (left.length) {
    const why = summarize(r, team, [...set, left[0]]).problemKind;
    // He fits, yet adds nothing: the draft would seat him in an earlier round than his cost (a traded or shared pick).
    if (why) parts.push(`${left[0].name} is worth more than he costs but does not fit ${FIT_WORDS[why]}.`);
    else if (r.kind === "pick") parts.push(`${left[0].name} is worth more than his round, but the draft would seat him earlier, past a traded or shared pick, where he costs more than he is worth.`);
  } else if (n && open) {
    parts.push(open === 1 ? `Your ${ordinalWord(counted + 1)} spot is open: no one left is worth his price.` : `Your last ${numWord(open)} spots are open: no one left is worth his price.`);
  }
  // The most valuable player left out for his price.
  const dear = team.players.filter((p) => !set.includes(p) && finite(p.next?.surplus) && p.next!.surplus! < 0 && finite(p.next?.value)).sort((a, b) => b.next!.value! - a.next!.value!)[0];
  if (dear?.next) parts.push(`${dear.name} is projected for ${dear.next.valueLabel} at a ${dear.next.costLabel}${r.kind === "salary" ? " salary" : ` cost${dear.next.costSub ? ` (${dear.next.costSub})` : ""}`}.`);
  return parts.join(" ");
}

/** One mark on the Cost vs Value Map. */
export interface DeskMapPoint {
  playerId: string; name: string;
  /** Next season's keeper cost in dollars (x) and Proj $ (y). */
  x: number; y: number;
  kept: boolean;
  /** The few marks that carry a label on the map ("Crow-Armstrong +$34.5"); null for the rest. */
  label: string | null;
  costLabel: string; valueLabel: string; surplusLabel: string; tone: "pos" | "neg" | null;
}
export interface DeskMap {
  points: DeskMapPoint[];
  /** Both axes start at $0 (lower when a value is negative) and end at a round number past the largest mark. */
  xMax: number; yMin: number; yMax: number;
  /** The break-even line, value = cost, from $0 to where it leaves the plot. */
  breakEven: [[number, number], [number, number]];
  xLabel: string; yLabel: string;
  /** What a screen reader hears: who sits above the line and who below. */
  summary: string;
}

export const niceMax = (n: number) => { const step = n <= 20 ? 5 : n <= 60 ? 10 : n <= 150 ? 25 : 50; return Math.max(step, Math.ceil(n / step) * step); };

/**
 * The Cost vs Value Map: every player with a cost and a value, x his next-season keeper cost (salary, or the
 * round's Round Value), y his Proj $, kept or not by the selection. Labels go on the three best surpluses kept
 * and the worst one, so the map stays readable. Null in a values-only league or with no marks.
 */
export function keeperDeskMap(r: KeeperDeskRules, team: DeskTeam, sel: ReadonlySet<string>): DeskMap | null {
  if (r.kind === "values") return null;
  const marks = bestKeepsOrder(team.players.filter((p) => finite(p.next?.cost) && finite(p.next?.value) && finite(p.next?.surplus)));
  if (!marks.length) return null;
  const labelled = new Set([...marks.filter((p) => sel.has(p.playerId)).slice(0, 3), ...marks.slice(-1)].map((p) => p.playerId));
  const points: DeskMapPoint[] = marks.map((p) => {
    const nx = p.next!;
    return {
      playerId: p.playerId, name: p.name, x: nx.cost!, y: nx.value!, kept: sel.has(p.playerId),
      label: labelled.has(p.playerId) ? `${shortNameOf(p.name)} ${nx.surplusLabel}` : null,
      costLabel: nx.costSub ? `${nx.costLabel} (${nx.costSub})` : nx.costLabel ?? "-", valueLabel: nx.valueLabel, surplusLabel: nx.surplusLabel ?? "-", tone: nx.tone,
    };
  });
  const xMax = niceMax(Math.max(...points.map((p) => p.x)));
  const yMax = niceMax(Math.max(...points.map((p) => p.y)));
  const low = Math.min(0, ...points.map((p) => p.y));
  const yMin = low < 0 ? -niceMax(-low) : 0;
  const edge = Math.min(xMax, yMax);
  const names = (list: DeskMapPoint[]) => andList(list.map((p) => shortNameOf(p.name)));
  const above = points.filter((p) => p.y >= p.x);
  const below = points.filter((p) => p.y < p.x);
  const summary = [
    `Each player by ${r.season} keeper cost and ${r.season} Proj $.`,
    above.length ? `Above the line he is worth more than he costs: ${names(above)}.` : "No one sits above the line.",
    below.length ? `${names(below)} ${below.length === 1 ? "sits" : "sit"} below it.` : "",
  ].filter(Boolean).join(" ");
  return { points, xMax, yMin, yMax, breakEven: [[0, 0], [edge, edge]], xLabel: `${r.season} Keeper Cost`, yLabel: `${r.season} Proj $`, summary };
}

/** The line under the Cost vs Value Map that says how to read it (the website adds where to look for every value). */
export const KEEPER_MAP_NOTE = "Above the line he is worth more than he costs; below it he costs more than he is worth.";

// ── The desk's selection: counts, seats and a salary's steps (the website's desk and the app's desk read these) ──

/** The keeper rule figures a selection is counted against (GET /dynasty `keepers`). */
export interface DeskCountRules { count: number; minorsFree: boolean; prospectSpots: number; veteranLimit: number }
/** A selection against the rule: the players counted (a Minors keeper is free where the league says so), the split, and whether it breaks the count. */
export interface DeskCount { counted: number; veterans: number; prospects: number; veteransOver: boolean; over: boolean }

export function keeperDeskCount(k: DeskCountRules, players: readonly { playerId: string; minors: boolean; prospect: boolean }[], sel: ReadonlySet<string>): DeskCount {
  const countedList = players.filter((p) => sel.has(p.playerId) && !(k.minorsFree && p.minors));
  const counted = countedList.length;
  const veterans = countedList.filter((p) => !p.prospect).length;
  const prospects = counted - veterans;
  const veteransOver = k.prospectSpots > 0 && veterans > k.veteranLimit;
  return { counted, veterans, prospects, veteransOver, over: (k.count > 0 && counted > k.count) || veteransOver };
}

/**
 * What breaks the count, as the desk prints it: "1 veterans over; swap in a prospect or rookie", "2 over the limit"; null
 * when the set fits. Where the league keeps Minors players free (`minorsFree`) the count line says what makes a player
 * free.
 */
export function keeperDeskOverLine(k: Pick<DeskCountRules, "count" | "veteranLimit"> & { minorsFree?: boolean }, c: DeskCount): string | null {
  if (c.veteransOver) return `${c.veterans - k.veteranLimit} veterans over; swap in a prospect or rookie`;
  if (!c.over) return null;
  return `${c.counted - k.count} over the limit${k.minorsFree ? `. ${MINORS_FREE_OVER_NOTE}` : ""}`;
}

/**
 * The rounds the selected keepers fill, seated the way the draft seats them. Null before the board sends the rules.
 */
export function deskSeats(k: { rounds?: number; seatCost?: KeeperCostSettings }, team: { players: readonly { playerId: string; cost?: KeeperCost }[]; heldRounds?: Record<string, number> | null }, sel: ReadonlySet<string>): { rounds: number[]; moved: number } | null {
  if (!k.seatCost || !k.rounds) return null;
  const costs = team.players.filter((p) => sel.has(p.playerId) && p.cost?.kind === "round").map((p) => p.cost!);
  return keeperSeatRounds(costs, k.rounds, { cost: k.seatCost }, heldPicksOf(team.heldRounds));
}

/** A salary league's breakdown for one player (keeperCost.raiseSteps: last season's salary to next season's), null without a salary. */
export function deskRaiseSteps(p: { raise?: { parts: KeeperRaiseParts; finish: PlayerFinish | null } | null; basis?: { kept: number } }, r: KeeperDeskRules | null | undefined): RaiseStep[] | null {
  return r?.kind === "salary" && p.raise ? raiseSteps(p.raise.parts, p.raise.finish, r.raise, p.basis?.kept ?? 0, r.season) : null;
}

/** The desk's line in a contract league: contracts decide who stays, so there are no keepers to pick (the website shows the Cap Sheet there). */
export const DESK_CONTRACTS_LINE = "Contracts decide who stays in this league, not keepers. Each team's deals, contract slots and dead money are on its Cap Sheet.";
/** The desk's line where the league keeps no count of players (a league that keeps everyone, or keepers not set up). */
export const DESK_NO_KEEPERS_LINE = "This league does not keep players yet. The commissioner sets Keepers per Team under Settings > Offseason > Keepers.";
/** The desk's line for a member who runs no team here. */
export const DESK_NO_TEAM_LINE = "You have no team in this league.";

/** The salary breakdown's line for a player with no salary to work out. */
export const noSalaryStepsLine = (season: number) => `He has no ${season} salary to work out.`;

// ── Surface 10: the keeper and release sheet before the deadline ─────────────

export const UNDER_WATER = "Under Water";

/**
 * A player's line in the keeper or release sheet (the Team tab): what keeping him costs next season after the raise and
 * his surplus at it ("$55 · -$21.6"). In a dynasty release (`release`) a player worth less than his new salary is
 * under water, so the sheet can mark him for release. A values-only league shows his Proj $.
 */
export function keeperSheetValue(ctx: OutlookContext, o: PlayerOutlook, opts: { release: boolean }): { sub: string | null; underWater: boolean } {
  const n = nextSeasonValue(ctx, o);
  if (ctx.kind === "values") return { sub: n.value != null ? `${n.valueLabel} next season` : null, underWater: false };
  const sub = n.costLabel ? (n.surplus != null ? `${n.costLabel} · ${n.surplusLabel}` : n.costLabel) : null;
  return { sub, underWater: opts.release && n.surplus != null && n.surplus < 0 };
}

/** The sheet's note on what the surplus is; null in a values-only league. */
export function keeperSheetNote(ctx: OutlookContext): string | null {
  const n = ctx.baseSeason + 1;
  return ctx.kind === "salary" ? `Beside each player: his ${n} salary after the raise, then his surplus at it (Frank's ${n} Proj $ minus that salary).`
    : ctx.kind === "pick" ? `Beside each player: the round keeping him costs, then his surplus (Frank's ${n} Proj $ minus the round's Round Value).`
    : null;
}

/** "2 players are under water: worth less than their new salary." */
export const underWaterLine = (n: number) => `${n === 1 ? "1 player is" : `${n} players are`} under water: worth less than ${n === 1 ? "his" : "their"} new salary.`;

// ── Surface 7: a free agent's surplus at the salary a bid signs him for ──────

export const PICKUP_SURPLUS_HEAD = "Pickup Surplus";
/** What the Pickup Surplus column is, for its header's tip. */
export const PICKUP_SURPLUS_TIP = "Frank's Proj $ minus the salary his pickup signs for: a FAAB claim at the minimum bid, an add at once at the league's pickup salary.";

/** A free agent's Proj $ against what a pickup signs him for (salaryCost.pickupSalary). */
export interface PickupValue {
  /** Frank's next season for him, carried to the claim confirm so it can price the bid entered. */
  next: { season: number; value: number };
  salary: number;
  /** The column cell ("+$15.5") and its second line ("at $1"); `line` is the phone's one line. */
  cell: string;
  sub: string;
  line: string;
  tone: "pos" | "neg" | null;
}

/**
 * Proj $ minus the salary `bid` signs him for (salaryCost.pickupSalary; the Players list prices the league's
 * minimum bid, the bid the claim confirm starts at). Null when Frank has no next season for him.
 */
export function pickupValue(rule: PickupRule, next: { season: number; value: number | null }, bid: number | null | undefined): PickupValue | null {
  if (!finite(next.value)) return null;
  const salary = pickupSalary(rule, bid).salary;
  const surplus = cents(next.value - salary);
  const cell = fmtSurplus(surplus, rule.unit);
  const sub = `at ${fmtMoney(salary, rule.unit)}`;
  return { next: { season: next.season, value: cents(next.value) }, salary, cell, sub, line: `${PICKUP_SURPLUS_HEAD} ${cell} ${sub}`, tone: toneOf(surplus) };
}

/** The claim confirm's line at the bid entered: "Frank projects $16.5 for him in 2027: +$12.5 over the $4 he signs for." */
export function pickupSurplusLine(rule: PickupRule, next: { season: number; value: number } | null | undefined, bid: number | null | undefined): string | null {
  if (!next || !finite(next.value)) return null;
  const salary = pickupSalary(rule, bid).salary;
  const surplus = cents(next.value - salary);
  return `Frank projects ${fmtValue(next.value, rule.unit)} for him in ${next.season}: ${fmtSurplus(surplus, rule.unit)} ${surplus < 0 ? "under" : "over"} the ${fmtMoney(salary, rule.unit)} he signs for.`;
}

// ── The API (GET /api/hosted/leagues/:id/keeper-outlook) ─────────────────────

interface PayloadBase { available: true; kind: OutlookKind; baseSeason: number; seasons: number[]; teams: number }
/** ?player=: one rostered player's Keeper Outlook. */
export interface PlayerOutlookPayload extends PayloadBase {
  player: { playerId: string; name: string; franchiseId: string; franchiseName: string; tiles: OutlookTile[]; seasons: OutlookSeason[]; chart: OutlookChartPoint[]; summary: string; hint: string };
}
/** ?team=: one team's Keeper Value view and rail cards. */
export interface TeamOutlookPayload extends PayloadBase {
  team: TeamOutlook & { franchiseId: string; name: string; capLine: string | null };
}
export type KeeperOutlookPayload = PlayerOutlookPayload | TeamOutlookPayload | { available: false };

// ── A contract's values (contract league step 1 item 7, D10, Nov 16 2026) ──────────────────────────────────────────────

/** Frank's dollars for each listed season (null where he has none): the value a contract shows beside each salary. */
export function frankBySeason(frank: readonly FrankSeason[], seasons: readonly number[]): (number | null)[] {
  return seasons.map((s) => { const f = frank.find((x) => x.season === s); return f && finite(f.dollars) ? cents(f.dollars) : null; });
}

/** The column beside a contract's salary. */
export const CONTRACT_VALUE_HEAD = "Frank $";
/** Under a contract card or the books where Frank's values show and the league's own pricing cannot be read: standard 12-team dollars. */
export const CONTRACT_VALUE_NOTE = "Frank $ is Frank's projected value for each season, in standard 12-team dollars, not this league's own.";
/** Under a contract card, the books or the Front Office: Frank $ priced in this league's settings, or standard 12-team dollars only where those cannot be read. */
export const contractValueNote = (basis: FrankBasis | undefined): string =>
  basis === "league" ? `Frank $ is Frank's projected value for each season, ${frankDollarsWords("league")}.` : CONTRACT_VALUE_NOTE;
/** The per-manager switch's words. */
export const CONTRACT_VALUE_TOGGLE = "Show Frank's Values";
