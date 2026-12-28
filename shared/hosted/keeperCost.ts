/**
 * Keeper customization.
 * Everything a keeper league can dial, resolved from settings.keepers with
 * defaults, plus the pure math behind it:
 *   - what keeping a player costs under the league's rule (a draft round, a
 *     salary raise, nothing, or "not keepable"),
 *   - which draft slots a team's keepers fill (collisions, the first-round
 *     floor, fixed and named rounds),
 *   - the raise a kept salary takes (a percent, a table by seasons kept, and a
 *     flat dollar raise on top) and, for auction leagues without contracts,
 *     the price a kept player enters the auction at (last price plus raise),
 *   - the production escalator: extra raise by where the
 *     player finished last season in this league's scoring (tiers by rank,
 *     league-wide or at his position), an optional market correction toward
 *     his $ Earned, and a limit on the yearly raise; the tiers and the limit
 *     are each in dollars or a percent of last year's salary,
 *   - the late-declaration default at the cut,
 *   - the rules sentences the invite page, the Rules tab and the Dynasty tab print.
 * Pure: no I/O. The server reads per-player facts from the keeper ledger
 * (server/hosted/keeperLedger.ts) and hands them in here.
 */
import { keeperRules, keeperProblem, rolloverRosterRule, type KeeperRules } from "./keeperRules";
import { isSeasonKind } from "./funRules";
import { isMinorsSlot, isPitcherOnlyPos } from "./rosterSlots";
import { ordinal } from "./ordinal";
import { keeperCostTypeOf, salaryCapOn, salaryCapDefaults, validateSalaryCap, validateSalarySource, validateContracts, contractModeOn, salaryLine, keptSeasonsPart, seasonSalaryStays, noCapPickupSalary, SEASON_SALARY_SENTENCE, KEEPER_COST_TYPES, type KeeperCostType } from "./keeperSalaryCap";
import { fmtMoney, cents } from "./money";
import { fmtIsoDay, etDate } from "./etTime";
import { contractRuleSentences, contractSalaryLine, contractYearsText } from "./contractMode";
import { fieldAt, isObj, spreadOf } from "./jsonRead";
import { andList, plural } from "../words";

export type PickCostModel = "none" | "draft_round" | "flat_rounds" | "forfeit_pick";
export type FloorRule = "not_keepable" | "round_one" | "round_one_plus_next";
export type Collision = "earlier" | "later";
/**
 * draft_round: what a drafted player costs the first time he is kept. "drafted":
 * the round he went in, and the move earlier starts with his second keep (the standard, and every league saved before
 * this). "earlier": the move earlier starts with his first keep, so a 14th-round pick costs a 13th the first time. A
 * pickup has no draft round, so his first keep costs the pickup round either way.
 */
export type FirstKeepRule = "drafted" | "earlier";
export type Visibility = "public" | "hidden";
export type LatePolicy = "keep_none" | "keep_top" | "keep_last";
/** Where a kept player's price comes from: his contract salary (default), or the last price he was bought at in this league. */
export type PriceBasis = "contract" | "last_price";
/** How the flat dollar raise combines with the percent: added after it, or a floor on the raise. */
export type FlatRaiseMode = "add" | "at_least";

/**
 * How a percent raise rounds: to cents (leagues saved before the keeper engine merge), or to whole dollars and at least
 * $1 like the finish tiers and the yearly limit. New salary-keeper leagues save "dollars".
 */
export type RaiseRounding = "cents" | "dollars";
export const RAISE_ROUNDINGS: RaiseRounding[] = ["cents", "dollars"];

export const PRICE_BASES: PriceBasis[] = ["contract", "last_price"];
export const FLAT_RAISE_MODES: FlatRaiseMode[] = ["add", "at_least"];
export const FLAT_RAISE_MODE_LABELS: Record<FlatRaiseMode, string> = { add: "Added after the percent", at_least: "The smallest raise allowed" };

export const PICK_COST_MODELS: PickCostModel[] = ["none", "draft_round", "flat_rounds", "forfeit_pick"];
export const FLOOR_RULES: FloorRule[] = ["not_keepable", "round_one", "round_one_plus_next"];
export const FIRST_KEEP_RULES: FirstKeepRule[] = ["drafted", "earlier"];
/** The First Time He Is Kept options, as the Keepers step's select says them. */
export const FIRST_KEEP_LABELS: Record<FirstKeepRule, string> = { drafted: "His Draft Round", earlier: "Earlier Than His Draft Round" };
export const LATE_POLICIES: LatePolicy[] = ["keep_none", "keep_top", "keep_last"];

/** The Keeper Cost (pick cost model) options, as the select and its Review fragment say them. */
export const COST_MODEL_LABELS: Record<PickCostModel, string> = { none: "None", draft_round: "Round drafted", flat_rounds: "First picks", forfeit_pick: "Named picks" };
export const FLOOR_LABELS: Record<FloorRule, string> = { not_keepable: "Cannot be kept", round_one: "Costs a first-round pick", round_one_plus_next: "Costs a first-round pick and the next pick" };
export const LATE_LABELS: Record<LatePolicy, string> = { keep_none: "Keep nobody", keep_top: "Keep the best players by value", keep_last: "Keep last season's keepers" };
/** The same rules said of a team, to end a sentence: "A team with nothing saved keeps its best players by value." */
export const LATE_TEAM_WORDS: Record<LatePolicy, string> = { keep_none: "keeps nobody", keep_top: "keeps its best players by value", keep_last: "keeps last season's keepers" };

export interface KeeperCostSettings {
  model: PickCostModel;
  /** draft_round: rounds earlier for each season already kept. */
  escalation: number;
  /** draft_round: whether a drafted player's first keep already moves `escalation` rounds earlier (FirstKeepRule). */
  firstKeep: FirstKeepRule;
  floor: FloorRule;
  /** draft_round: what a waiver or free-agent pickup costs. */
  undrafted: { kind: "last_round" | "fixed"; round: number | null };
  collision: Collision;
  /** forfeit_pick: the round each keeper costs, in declaration order. */
  rounds: number[];
}

/** Production escalator: player finish only, never team finish. */
export type FinishRankBy = "league" | "position";
export const FINISH_RANK_BYS: FinishRankBy[] = ["league", "position"];
export const FINISH_RANK_BY_LABELS: Record<FinishRankBy, string> = { league: "Across the whole league", position: "At his position" };
export interface FinishTier { top: number; add: number }
/**
 * What a finish tier's `add` and the yearly limit are measured in: dollars, or a percent of the
 * player's salary before this keep. Saved leagues without one read as dollars, so nothing they priced changes.
 */
export type RaiseUnit = "dollars" | "percent";
export const RAISE_UNITS: RaiseUnit[] = ["dollars", "percent"];
export interface EscalatorSettings {
  /** Extra raise by finish, best tier first: a player in the top `top` adds `add` (dollars, or a percent with tierUnit "percent"). Empty = off. */
  tiers: FinishTier[];
  rankBy: FinishRankBy;
  /** Market correction: a kept salary moves at least this percent of the way to last season's $ Earned. Null = off. */
  market: number | null;
  /** The most one kept salary may rise in a year; only escalator dollars are taken back, never the base raise. Null = no limit. */
  maxRaise: number | null;
  /** What tier `add` is measured in. */
  tierUnit: RaiseUnit;
  /** What `maxRaise` is measured in. */
  maxRaiseUnit: RaiseUnit;
}
export const NO_ESCALATOR: EscalatorSettings = { tiers: [], rankBy: "league", market: null, maxRaise: null, tierUnit: "dollars", maxRaiseUnit: "dollars" };
/** The largest percent a finish tier or the yearly limit may be. */
const MAX_RAISE_PCT = 500;
const unitMax = (unit: RaiseUnit) => (unit === "percent" ? MAX_RAISE_PCT : 10_000);
const unitOf = (u: unknown): RaiseUnit => (u === "percent" ? "percent" : "dollars");

export interface KeeperSettings extends KeeperRules {
  /** What keeping a player costs: nothing, a draft pick, or a salary (keepers.costType, read from older fields when absent). */
  costType: KeeperCostType;
  /** How the percent raise rounds. */
  raiseRounding: RaiseRounding;
  min: number;
  caps: { pitchers: number | null; hitters: number | null; minors: number | null };
  cost: KeeperCostSettings;
  raisePct: number;
  /** Raise by seasons kept ([10, 20, 35] = first keep +10%, second +20%, third and later +35%). Overrides raisePct. */
  inflation: number[] | null;
  /**
   * Flat dollar raise (0-100). With raiseFlatMode "add" it is added after the
   * percent raise ($10 at 10% plus $5 = $16); with "at_least" it is the smallest
   * raise allowed ($10 at 10% with a $5 minimum = $15; $80 at 10% = $88).
   */
  raiseFlat: number;
  raiseFlatMode: FlatRaiseMode;
  /** Auction keeper price: "contract" (the contract salary) or "last_price" (last winning bid, pickup bid, or priceMinimum). */
  priceBasis: PriceBasis;
  /** last_price: what a player nobody ever paid for starts at (a free-agent add, an import). */
  priceMinimum: number;
  years: { maxConsecutive: number | null; maxTotal: number | null };
  visibility: Visibility;
  late: LatePolicy;
  escalator: EscalatorSettings;
  /**
   * Minors Keepers Skip Raises and Season Limits: a
   * keeper in a Minors spot when he is kept takes no raise, is never stopped by the seasons limits, and his keep does not
   * add to his seasons kept, so his clock starts once he is kept from the active roster (minorsExempt). Off by default.
   */
  minorsExempt: boolean;
}

/** `list.includes(v)` for a value read from JSON: true narrows `v` to the list's member type. */
const has = <T>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
/** `Number.isInteger(v)` that narrows. */
const isInt = (v: unknown): v is number => Number.isInteger(v);

const intOr =(v: unknown, dflt: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : dflt;
};
const intOrNull = (v: unknown, min: number, max: number): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/**
 * What Keepers Shown is for a keeper league that never chose: each team's keepers stay private until the deadline, and members see only who has declared.
 */
export const DEFAULT_KEEPER_VISIBILITY: Visibility = "hidden";

export function resolveKeeperSettings(settings: unknown): KeeperSettings {
  const k = spreadOf(fieldAt(settings, "keepers"));
  const base = keeperRules(settings);
  const c = spreadOf(k.cost);
  // An explicit cost type other than a pick turns the pick cost off, whatever model is still saved.
  const model: PickCostModel = has(PICK_COST_MODELS, c.model) && !(k.costType === "none" || k.costType === "salary") ? c.model : "none";
  const undraftedKind: "last_round" | "fixed" = fieldAt(c.undrafted, "kind") === "fixed" ? "fixed" : "last_round";
  const inflation = Array.isArray(k.inflation) && k.inflation.length ? k.inflation.map((x: unknown) => Math.max(0, Math.min(500, Number(x) || 0))) : null;
  const rounds = Array.isArray(c.rounds) ? c.rounds.map((r: unknown) => Number(r)).filter((r: number) => Number.isInteger(r) && r >= 1 && r <= 60) : [];
  const costType = keeperCostTypeOf(settings);
  const savedBasis: PriceBasis = k.priceBasis === "last_price" ? "last_price" : "contract";
  // Contract mode: a salary changes only by its own rules (the rollover's escalator), so no keeper raise, finish raise or seasons limit
  // prices anything (raises come back with extensions in step 2). The saved raise settings stay as they were.
  const flat = contractModeOn(settings);
  return {
    ...base,
    costType,
    raiseRounding: k.raiseRounding === "dollars" ? "dollars" : "cents",
    min: Math.min(base.count, intOr(k.min, 0, 0, 60)),
    caps: { pitchers: intOrNull(fieldAt(k.caps, "pitchers"), 0, 60), hitters: intOrNull(fieldAt(k.caps, "hitters"), 0, 60), minors: intOrNull(fieldAt(k.caps, "minors"), 0, 60) },
    cost: {
      model,
      escalation: intOr(c.escalation, 1, 0, 10),
      firstKeep: c.firstKeep === "earlier" ? "earlier" : "drafted",
      floor: has(FLOOR_RULES, c.floor) ? c.floor : "not_keepable",
      undrafted: { kind: undraftedKind, round: undraftedKind === "fixed" ? intOrNull(fieldAt(c.undrafted, "round"), 1, 60) : null },
      collision: c.collision === "later" ? "later" : "earlier",
      rounds,
    },
    raisePct: flat ? 0 : Math.max(0, Math.min(100, Number(k.raisePct ?? 0) || 0)),
    inflation: flat ? null : inflation,
    raiseFlat: flat ? 0 : Math.max(0, Math.min(100, Number(k.raiseFlat ?? 0) || 0)),
    raiseFlatMode: k.raiseFlatMode === "at_least" ? "at_least" : "add",
    // A league on the keeper engine (keepers.costType "salary") prices keepers from the stored season salary when its
    // team cap is on (every rostered player carries one), else from the last price paid. Older leagues keep their saved basis.
    priceBasis: k.costType === "salary" ? (salaryCapOn(settings) ? "contract" : "last_price") : savedBasis,
    priceMinimum: k.priceMinimum == null || k.priceMinimum === "" || !Number.isFinite(Number(k.priceMinimum)) ? 1 : Math.max(0, Math.min(1000, Number(k.priceMinimum))),
    years: flat ? { maxConsecutive: null, maxTotal: null } : { maxConsecutive: intOrNull(fieldAt(k.years, "maxConsecutive"), 1, 30), maxTotal: intOrNull(fieldAt(k.years, "maxTotal"), 1, 30) },
    // Keepers Shown: hidden until the deadline unless the commissioner
    // chose Public. A league that saved either keeps it.
    visibility: k.visibility === "public" ? "public" : DEFAULT_KEEPER_VISIBILITY,
    // A league made on FanRanked keeps nobody for a team that misses the deadline unless its commissioner picks another
    // rule; a league brought over from another host has keep_top saved at its import (withImportedKeeperDefaults).
    late: has(LATE_POLICIES, k.late) ? k.late : "keep_none",
    escalator: flat ? { ...NO_ESCALATOR, tiers: [] } : resolveEscalator(k.escalator),
    minorsExempt: k.minorsExempt === true,
  };
}

/**
 * The rule a league brought over from another host (Fantrax, Yahoo, ESPN, CBS or any other import) starts on for a team
 * that misses the keeper deadline: it keeps its best players by
 * value, since on the old host the commissioner set keepers by hand and a missed deadline never emptied a roster.
 */
export const IMPORTED_LATE_POLICY: LatePolicy = "keep_top";

/**
 * A new imported league's settings with the late rule saved (IMPORTED_LATE_POLICY), so the settings screens, the Rules
 * tab, the keeper notices and the cut all read the same stored rule. Called once, as the import writes the league; a
 * rule already in the settings is kept, and a redraft league (no keepers to declare) is returned as it is.
 */
export function withImportedKeeperDefaults<T extends object>(settings: T, leagueType: string | null | undefined): T & { keepers?: Record<string, unknown> } {
  if (leagueType !== "keeper" && leagueType !== "dynasty") return settings;
  const k = fieldAt(settings, "keepers");
  if (k && typeof k === "object" && has(LATE_POLICIES, fieldAt(k, "late"))) return settings;
  return { ...settings, keepers: { ...(isObj(k) ? k : {}), late: IMPORTED_LATE_POLICY } };
}

/** The most finish tiers a league may have (the Keepers step stops adding at it). */
export const MAX_TIERS = 10;

/** settings.keepers.escalator with bad pieces dropped; tiers sorted best first. */
export function resolveEscalator(saved: unknown): EscalatorSettings {
  if (!saved || typeof saved !== "object") return { ...NO_ESCALATOR, tiers: [] };
  const e = saved as Record<string, unknown>;
  const tierUnit = unitOf(e.tierUnit);
  const maxRaiseUnit = unitOf(e.maxRaiseUnit);
  const tiers: FinishTier[] = Array.isArray(e.tiers)
    ? e.tiers.map((t: unknown) => ({ top: Number(fieldAt(t, "top")), add: Number(fieldAt(t, "add")) }))
      .filter((t: FinishTier) => Number.isInteger(t.top) && t.top >= 1 && t.top <= 1000 && Number.isFinite(t.add) && t.add > 0 && t.add <= unitMax(tierUnit))
      .sort((a: FinishTier, b: FinishTier) => a.top - b.top).slice(0, MAX_TIERS)
    : [];
  const market = e.market == null || e.market === "" ? null : Number(e.market);
  const maxRaise = e.maxRaise == null || e.maxRaise === "" ? null : Number(e.maxRaise);
  return {
    tiers,
    rankBy: e.rankBy === "position" ? "position" : "league",
    market: market != null && Number.isFinite(market) && market > 0 && market <= 100 ? market : null,
    maxRaise: maxRaise != null && Number.isFinite(maxRaise) && maxRaise > 0 && maxRaise <= unitMax(maxRaiseUnit) ? maxRaise : null,
    tierUnit,
    maxRaiseUnit,
  };
}

/**
 * A percent of last year's salary as a raise, in whole dollars: rounded to the nearest dollar,
 * and at least $1 whenever the percent raise is above $0 at all (5% of $4 is $1, not $0). A $0 salary takes $0.
 */
export function percentOfSalary(salary: number, pct: number): number {
  const raw = Math.max(0, Number(salary) || 0) * Math.max(0, Number(pct) || 0) / 100;
  return raw > 0 ? Math.max(1, Math.round(raw)) : 0;
}

/** A tier's `add` or the yearly limit in dollars for a player whose salary before this keep is `salary`. */
export const raiseInDollars = (amount: number, unit: RaiseUnit, salary: number) => (unit === "percent" ? percentOfSalary(salary, amount) : amount);

/** Starting values when the commissioner flips a unit, so $10 never silently becomes 10% (best tier first; the last repeats). */
const TIER_LADDER: Record<RaiseUnit, number[]> = { dollars: [10, 6, 3, 2, 1], percent: [25, 15, 10, 5] };

/** The next tier the editor adds below the last one: 25 places deeper, half the raise, at least 1. */
export function nextFinishTier(tiers: FinishTier[], unit: RaiseUnit): FinishTier {
  const last = tiers[tiers.length - 1];
  return last ? { top: Math.min(1000, last.top + 25), add: Math.max(1, Math.round(last.add / 2)) } : { top: 10, add: unit === "percent" ? TIER_LADDER.percent[0] : 5 };
}

/** The most a tier raise or the yearly limit may be in a unit, for the editors' inputs. */
export const raiseUnitMax = unitMax;

/**
 * The keeper settings a league gets when the commissioner picks "A Salary": the
 * auction price is the salary, a 10% yearly raise, finish tiers (top 10 +25%, top 25 +15%, top 60 +10%) and a 50%
 * yearly limit, all percents of last year's salary rounded to whole dollars and at least $1. The market correction
 * starts off. Without a team cap a kept player is priced from the last price paid.
 */
export function salaryKeeperDefaults(_budget?: number): { priceBasis: PriceBasis; priceMinimum: number; raiseFlat: number; raiseFlatMode: FlatRaiseMode; raisePct: number; raiseRounding: RaiseRounding; escalator: EscalatorSettings } {
  return {
    priceBasis: "last_price", priceMinimum: 1, raiseFlat: 0, raiseFlatMode: "add", raisePct: 10, raiseRounding: "dollars",
    escalator: { tiers: [{ top: 10, add: 25 }, { top: 25, add: 15 }, { top: 60, add: 10 }], rankBy: "league", market: null, maxRaise: 50, tierUnit: "percent", maxRaiseUnit: "percent" },
  };
}

/**
 * settings.keepers after a cost card is picked on the Keepers step (Nothing, A Draft Pick, A Salary). A salary turns on
 * salaryKeeperDefaults and the Team Salary Cap (on for a new salary league, sized to the auction budget); a saved cap
 * keeps its numbers. A pick turns on the round he went in, one round earlier each season, pickups at round 15. Nothing
 * and a pick turn the cap off and clear the raises. Fields the card does not own (count, years, caps) stay. Picking the
 * card that is already picked leaves the settings as they are, so a re-tap loses no raise, tier or limit.
 */
export function keepersWithCostType(k: unknown, type: KeeperCostType, budget: number): any {
  const cur = spreadOf(k);
  if (keeperCostTypeOf({ keepers: cur }) === type) return cur;
  const cost = spreadOf(cur.cost);
  const capOff = cur.salaryCap ? { salaryCap: { ...spreadOf(cur.salaryCap), enabled: false } } : {};
  if (type === "salary") {
    const d = salaryKeeperDefaults(budget);
    const cap = cur.salaryCap ? { ...spreadOf(cur.salaryCap), enabled: true } : salaryCapDefaults(budget);
    return { ...cur, ...d, costType: "salary", cost: { ...cost, model: "none" }, salaryCap: cap };
  }
  // Contract mode needs a salary (keeperSalaryCap.contractModeProblem): another cost turns it off.
  const contractsOff = fieldAt(cur.contracts, "enabled") ? { contracts: { ...spreadOf(cur.contracts), enabled: false } } : {};
  const plain = { ...cur, raisePct: 0, raiseFlat: 0, inflation: null, escalator: undefined, priceBasis: "contract", ...capOff, ...contractsOff };
  if (type === "pick") {
    const model = cost.model === "draft_round" || cost.model === "flat_rounds" || cost.model === "forfeit_pick" ? cost.model : "draft_round";
    return { ...plain, costType: "pick", cost: { ...cost, model, escalation: cost.escalation ?? 1, undrafted: fieldAt(cost.undrafted, "kind") === "fixed" ? cost.undrafted : { kind: "fixed", round: 15 } } };
  }
  return { ...plain, costType: "none", cost: { ...cost, model: "none" } };
}

/**
 * Keeper rules by league type: Keeper and Dynasty leagues share the Keepers step and its rules,
 * with two exceptions for a dynasty league. After its startup it drafts only rookies, so a keeper cannot cost a draft
 * pick; and a dynasty league that keeps every player (no keeper count) has no yearly auction budget for kept salaries
 * to come off, so its salaries live on the team salary cap (Over the Cap: Shown Only gives a salary book with no
 * limit). A dynasty league with a keeper count prices its keepers like a keeper league. Null when fine. The create
 * route, the settings write and the setup wizard read it.
 */
export function keeperLeagueTypeProblem(leagueType: string | null | undefined, settings: unknown): string | null {
  if (leagueType !== "dynasty") return null;
  const cost = keeperCostTypeOf(settings);
  if (cost === "pick") return "A dynasty league drafts only rookies, so a keeper cannot cost a draft pick. Pick No Cost or A Salary.";
  if (cost === "salary" && keeperRules(settings).count === 0 && !salaryCapOn(settings)) return "A dynasty league that keeps every player keeps its salaries on the team salary cap. Turn on Team Salary Cap (Over the Cap: Shown Only sets no limit).";
  return null;
}

/** The yearly cut a league runs at its keeper deadline. */
export type KeeperCutKind = "keepers" | "releases";
/**
 * Which cut a league runs at its keeper deadline, or null for none:
 *  - keepers:  the league keeps a set number (rolloverRosterRule keeper_cut, any league type, e.g. a dynasty league
 *              that keeps 25): managers declare who stays and the rest leave.
 *  - releases: a dynasty league that keeps every player at a salary: every player stays unless his team releases him
 *              by the deadline, and the kept salaries take their yearly raise there.
 */
export function keeperCutKind(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }): KeeperCutKind | null {
  // Contract mode: the contracts decide who stays and salaries stay flat, so no cut runs and nothing is raised.
  if (contractModeOn(league.settings)) return null;
  if (rolloverRosterRule(league) === "keeper_cut") return "keepers";
  return league.leagueType === "dynasty" && isSeasonKind(league.kind) && keeperCostTypeOf(league.settings) === "salary" ? "releases" : null;
}

/**
 * The players a team's roster marks with a keeper's K: in a league that keeps a set number, the ones
 * kept on the team's own /keepers read (in season the declared keepers, in the offseason the ones marked to keep). A
 * release marks nobody: every player starts kept there.
 */
export function keeperMarkIds(state: { mode?: string | null; players?: readonly { playerId: string; keeper?: boolean }[] } | null | undefined): Set<string> {
  if (state?.mode !== "keep") return new Set();
  return new Set((state.players ?? []).filter((p) => p.keeper).map((p) => String(p.playerId)));
}

/** What a team's player lists show for each player. */
export type PlayerCostKind = "salary" | "pick";
/**
 * Which cost a team's player lists show, or null when keeping a player costs nothing here: his salary in a league that
 * keeps players for one (a keeper count, a dynasty league's release deadline, or a team salary cap), or his keeper pick
 * in a pick league that keeps a set number. The one gate the roster, trade, players and keeper views read.
 */
export function playerCostKind(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }): PlayerCostKind | null {
  const type = keeperCostTypeOf(league.settings);
  const cut = keeperCutKind(league);
  if (type === "salary") return cut != null || salaryCapOn(league.settings) ? "salary" : null;
  if (type === "pick") return cut === "keepers" ? "pick" : null;
  return null;
}

/** The column head over a player list's cost. */
export const PLAYER_COST_HEAD: Record<PlayerCostKind, string> = { salary: "Salary", pick: "Keeper Cost" };

/** A player's cost as the player lists print it (keeperLedger.playerCostsFor builds one per rostered player). */
export interface PlayerCostView {
  kind: PlayerCostKind;
  /** The column cell: this season's salary ("$52") or what keeping him costs ("Rd 14"). */
  cell: string;
  /** The cell with its name, for a details line: "Salary $52", "Keeper Cost Rd 14". */
  label: string;
  /** The row's second line: "Salary $52 · Kept 1 Season", "Keeper Cost Rd 14". */
  line: string;
  /** What keeping him at the coming deadline costs: his salary after the keeper raise ("$55"), or the round ("Rd 14"). */
  keep: string;
  /** A contract league: the years left on his deal beside the salary ("3 Years Left", "Final Year"); else absent. */
  years?: string | null;
}

/**
 * One player's cost in the words the player lists use, or null when there is nothing to show (no salary on the books,
 * a pick cost decided only at the cut). `price` is the keeper price (salary plus the raise); without one, keeping him
 * costs his salary.
 */
export function playerCostView(kind: PlayerCostKind, p: { salary: number | null; price: number | null; kept: number; cost: KeeperCost; /** A contract league: the years left on his deal this season. */ yearsLeft?: number | null }, unit = "$"): PlayerCostView | null {
  if (kind === "salary") {
    if (p.salary == null) return null;
    const cell = fmtMoney(p.salary, unit);
    // A contract league's player carries his deal, not seasons kept: "Salary $52 · 3 Years Left".
    if (p.yearsLeft != null) return { kind, cell, label: `${PLAYER_COST_HEAD.salary} ${cell}`, line: contractSalaryLine(p.salary, p.yearsLeft, unit), keep: cell, years: contractYearsText(p.yearsLeft) };
    return { kind, cell, label: `${PLAYER_COST_HEAD.salary} ${cell}`, line: salaryLine(p.salary, p.kept), keep: fmtMoney(p.price ?? p.salary, unit) };
  }
  if (p.cost.kind === "none" || p.cost.kind === "slot") return null;
  const label = costLabel(p.cost);
  return { kind, cell: label, label: `${PLAYER_COST_HEAD.pick} ${label}`, line: `${PLAYER_COST_HEAD.pick} ${label}${keptSeasonsPart(p.kept)}`, keep: label };
}

/** True when the league raises kept salaries by finish at all (tiers or the market correction). */
export const hasEscalator = (rules: Pick<KeeperSettings, "escalator">) => rules.escalator.tiers.length > 0 || rules.escalator.market != null;

/** The settings validator for the new fields (the old four are checked in leagueSettings.ts). Null when fine. */
export function validateKeeperExtras(v: Record<string, unknown>): string | null {
  if (v.costType != null && !has(KEEPER_COST_TYPES, v.costType)) return "Cost to Keep must be no cost, a draft pick or a salary";
  if (v.usePicks != null && typeof v.usePicks !== "boolean") return "Keepers Use Draft Picks must be Yes or No.";
  if (v.raiseRounding != null && !has(RAISE_ROUNDINGS, v.raiseRounding)) return "raiseRounding must be cents or dollars";
  const capProblem = validateSalaryCap(v.salaryCap); if (capProblem) return capProblem;
  const contractsProblem = validateContracts(v.contracts); if (contractsProblem) return contractsProblem;
  const srcProblem = validateSalarySource(v.salarySource); if (srcProblem) return srcProblem;
  if (v.min != null && (!isInt(v.min) || v.min < 0 || v.min > 60)) return "Minimum Keepers must be a whole number from 0 to 60.";
  if (v.min != null && v.count != null && (v.min as number) > (v.count as number)) return "Minimum Keepers cannot be more than Keepers per Team.";
  if (v.caps != null) {
    if (typeof v.caps !== "object") return "caps must be an object";
    const caps = v.caps as Record<string, unknown>;
    for (const [key, label] of [["pitchers", "Most Pitchers Kept"], ["hitters", "Most Hitters Kept"], ["minors", "Most Minors Players Kept"]] as const) {
      const x = caps[key];
      if (x != null && (!isInt(x) || x < 0 || x > 60)) return `${label} must be a whole number from 0 to 60.`;
    }
  }
  if (v.cost != null) {
    if (typeof v.cost !== "object") return "cost must be an object";
    const c = v.cost as Record<string, unknown>;
    if (c.model != null && !has(PICK_COST_MODELS, c.model)) return "Keeper Cost must be round drafted, first picks or named picks";
    if (c.escalation != null && (!isInt(c.escalation) || c.escalation < 0 || c.escalation > 10)) return "cost.escalation must be 0-10 rounds";
    if (c.firstKeep != null && !has(FIRST_KEEP_RULES, c.firstKeep)) return "First Time He Is Kept must be his draft round or earlier than his draft round";
    if (c.floor != null && !has(FLOOR_RULES, c.floor)) return "cost.floor must be not_keepable, round_one or round_one_plus_next";
    if (c.collision != null && c.collision !== "earlier" && c.collision !== "later") return "cost.collision must be earlier or later";
    if (c.undrafted != null) {
      if (typeof c.undrafted !== "object") return "cost.undrafted must be an object";
      const u = c.undrafted as Record<string, unknown>;
      if (u.kind != null && u.kind !== "last_round" && u.kind !== "fixed") return "cost.undrafted.kind must be last_round or fixed";
      if (u.kind === "fixed" && !(isInt(u.round) && u.round >= 1 && u.round <= 60)) return "cost.undrafted.round must be 1-60";
    }
    if (c.rounds != null) {
      if (!Array.isArray(c.rounds) || c.rounds.length > 60) return "cost.rounds must be a list of rounds";
      if (c.rounds.some((r: unknown) => !isInt(r) || r < 1 || r > 60)) return "each cost round must be 1-60";
    }
    if (c.model === "forfeit_pick" && (!Array.isArray(c.rounds) || c.rounds.length === 0)) return "named picks need at least one round";
  }
  if (v.inflation != null) {
    if (!Array.isArray(v.inflation) || v.inflation.length > 30) return "inflation must be a list of percents by seasons kept";
    if (v.inflation.some((x: unknown) => typeof x !== "number" || !Number.isFinite(x) || x < 0 || x > 500)) return "each inflation percent must be 0-500";
  }
  if (v.raiseFlat != null && !(typeof v.raiseFlat === "number" && Number.isFinite(v.raiseFlat) && v.raiseFlat >= 0 && v.raiseFlat <= 100)) return "flat keeper raise must be 0-100 dollars";
  if (v.raiseFlatMode != null && !has(FLAT_RAISE_MODES, v.raiseFlatMode)) return "raiseFlatMode must be add or at_least";
  if (v.priceBasis != null && !has(PRICE_BASES, v.priceBasis)) return "priceBasis must be contract or last_price";
  if (v.priceMinimum != null && !(typeof v.priceMinimum === "number" && Number.isFinite(v.priceMinimum) && v.priceMinimum >= 0 && v.priceMinimum <= 1000)) return "minimum keeper price must be 0-1000 dollars";
  if (v.years != null) {
    if (typeof v.years !== "object") return "years must be an object";
    const years = v.years as Record<string, unknown>;
    for (const [key, label] of [["maxConsecutive", "Most Seasons in a Row"], ["maxTotal", "Most Seasons in All"]] as const) {
      const x = years[key];
      if (x != null && (!isInt(x) || x < 1 || x > 30)) return `${label} must be a whole number from 1 to 30.`;
    }
  }
  if (v.visibility != null && v.visibility !== "public" && v.visibility !== "hidden") return "Keepers Shown must be public or hidden";
  if (v.late != null && !has(LATE_POLICIES, v.late)) return "late must be keep_none, keep_top or keep_last";
  if (v.escalator != null) {
    const e = v.escalator;
    if (!isObj(e)) return "escalator must be an object";
    if (e.tierUnit != null && !has(RAISE_UNITS, e.tierUnit)) return "escalator.tierUnit must be dollars or percent";
    if (e.maxRaiseUnit != null && !has(RAISE_UNITS, e.maxRaiseUnit)) return "escalator.maxRaiseUnit must be dollars or percent";
    const tierUnit = unitOf(e.tierUnit);
    const maxRaiseUnit = unitOf(e.maxRaiseUnit);
    if (e.tiers != null) {
      if (!Array.isArray(e.tiers) || e.tiers.length > MAX_TIERS) return `escalator.tiers must be a list of at most ${MAX_TIERS} tiers`;
      const tiers = e.tiers as unknown[];
      for (const tier of tiers) {
        if (!tier || typeof tier !== "object") return "each escalator tier needs top and add";
        const t = tier as Record<string, unknown>;
        if (!(isInt(t.top) && t.top >= 1 && t.top <= 1000)) return "each escalator tier's top must be 1-1000";
        // A tier at 0 adds nothing (the Keepers step shows each tier with its raise; resolveEscalator drops it).
        if (!(typeof t.add === "number" && Number.isFinite(t.add) && t.add >= 0 && t.add <= unitMax(tierUnit))) return tierUnit === "percent" ? `each escalator tier's raise must be 0 to ${MAX_RAISE_PCT} percent` : "each escalator tier's raise must be 0 to 10000 dollars";
      }
      if (new Set(tiers.map((t) => fieldAt(t, "top"))).size !== tiers.length) return "two escalator tiers have the same top";
    }
    if (e.rankBy != null && !has(FINISH_RANK_BYS, e.rankBy)) return "escalator.rankBy must be league or position";
    if (e.market != null && !(typeof e.market === "number" && Number.isFinite(e.market) && e.market > 0 && e.market <= 100)) return "escalator.market must be 1-100 percent, or empty for off";
    if (e.maxRaise != null && !(typeof e.maxRaise === "number" && Number.isFinite(e.maxRaise) && e.maxRaise > 0 && e.maxRaise <= unitMax(maxRaiseUnit))) return maxRaiseUnit === "percent" ? `escalator.maxRaise must be above 0 and at most ${MAX_RAISE_PCT} percent, or empty for no limit` : "escalator.maxRaise must be above 0, or empty for no limit";
  }
  return null;
}

// ── Per-player facts ─────────────────────────────────────────────────────────

/** One keeper-ledger entry (settings.keeperLedger[playerId]). */
export interface LedgerEntry {
  via: "draft" | "keeper" | "waiver" | "fa" | "import" | "commissioner";
  round: number | null;
  season: number;
  kept: number;
  keptTotal: number;
  lockedRound: number | null;
  at: string;
  /** Who wrote it; "pickup": a waiver, free-agent or commissioner add of a dropped player (keeperLedger.recordPickupLedger). */
  source: "draft" | "lock" | "import" | "commissioner" | "pickup";
  /** Auction keeper price (priceBasis last_price): the last price paid for him, a winning bid or a keeper price. */
  price?: number | null;
  /** The keeper price frozen at the cut for the coming auction (last price plus raise); rolls into price at rollover. */
  lockedPrice?: number | null;
}

/**
 * After the keeper cut every rostered player is a keeper (the draft seats them), except one added from free agency
 * since the cut: a waiver claim, free-agent add or commissioner add after `cutAt` is a new
 * roster player, not a keeper, so he is not seated or charged. A player traded since the cut was held at it and stays a
 * keeper. True without a cut time.
 */
export function heldAtCut(row: { acquiredVia?: string | null; acquiredAt?: string | Date | null }, cutAt: string | null | undefined): boolean {
  const cut = Date.parse(String(cutAt ?? ""));
  if (!Number.isFinite(cut) || !row.acquiredAt) return true;
  if (!["waiver", "free_agent", "commissioner"].includes(String(row.acquiredVia ?? ""))) return true;
  return new Date(row.acquiredAt).getTime() <= cut + 60_000;
}

/** What the cost math needs to know about one player. */
export interface KeeperFacts {
  via: "draft" | "keeper" | "pickup" | "unknown";
  /** Round at the league's last draft (a keeper slot's round when he was kept). */
  round: number | null;
  kept: number;
  keptTotal: number;
  lockedRound: number | null;
  /** True while his roster row sits in a Minors spot (factsFor reads the slot); absent otherwise. minorsExempt reads it. */
  minors?: boolean;
}

/** The rule sentence for keepers.minorsExempt (keeperRuleSentences). */
export const MINORS_EXEMPT_SENTENCE = "A player kept from a Minors spot takes no raise and no seasons limit; his seasons kept start counting once he is kept from the active roster.";

/**
 * True when this keep is a Minors keeper the league exempts (keepers.minorsExempt): he sits in a Minors spot as his facts
 * were read, so no raise, no seasons limit, and the keep does not count toward his seasons kept. The one test every
 * price, cost check and the lock read.
 */
export const minorsExempt = (facts: Pick<KeeperFacts, "minors">, rules: Partial<Pick<KeeperSettings, "minorsExempt">>): boolean => rules.minorsExempt === true && facts.minors === true;

/** His seasons kept once this keep is counted: one more of each, or as they were for an exempt Minors keeper (minorsExempt). */
export function keptAfterKeep(facts: Pick<KeeperFacts, "kept" | "keptTotal" | "minors">, rules: Pick<KeeperSettings, "minorsExempt">): { kept: number; keptTotal: number } {
  const add = minorsExempt(facts, rules) ? 0 : 1;
  return { kept: facts.kept + add, keptTotal: facts.keptTotal + add };
}

const PICKUP_VIA = new Set(["waiver", "free_agent"]);

/**
 * Facts for a player from his ledger entry and his roster row. An entry counts
 * only while the player has been rostered continuously since it was written: a
 * waiver or free-agent add after the entry means he left and came back, so he
 * is a pickup. Trades, reversals and commissioner moves keep the entry (the cost
 * follows the player). `fallbackRound` is the round from the league's last
 * completed draft when the ledger has nothing (leagues that drafted before the
 * ledger existed).
 */
/** True while the ledger entry still describes this stint on the roster (no waiver or free-agent re-add since it was written). */
export function entryCurrent(entry: LedgerEntry | null | undefined, roster: { acquiredVia?: string | null; acquiredAt?: string | Date | null } | null | undefined): boolean {
  if (!entry) return false;
  const via = String(roster?.acquiredVia ?? "");
  const acquiredMs = roster?.acquiredAt ? new Date(roster.acquiredAt).getTime() : NaN;
  return !(PICKUP_VIA.has(via) && Number.isFinite(acquiredMs) && acquiredMs > Date.parse(entry.at) + 60_000);
}

export function factsFor(entry: LedgerEntry | null | undefined, roster: { acquiredVia?: string | null; acquiredAt?: string | Date | null; slot?: string | null } | null | undefined, fallbackRound: number | null = null): KeeperFacts {
  // A roster row in a Minors spot says so (keepers.minorsExempt reads it); the key is left off otherwise.
  const minors = isMinorsSlot(roster?.slot) ? { minors: true } : {};
  return { ...ledgerFacts(entry, roster, fallbackRound), ...minors };
}

function ledgerFacts(entry: LedgerEntry | null | undefined, roster: { acquiredVia?: string | null; acquiredAt?: string | Date | null } | null | undefined, fallbackRound: number | null): KeeperFacts {
  const via = String(roster?.acquiredVia ?? "");
  if (entry) {
    if (entryCurrent(entry, roster)) {
      return { via: entry.via === "keeper" ? "keeper" : entry.via === "waiver" || entry.via === "fa" ? "pickup" : "draft", round: entry.round ?? null, kept: Math.max(0, Number(entry.kept) || 0), keptTotal: Math.max(0, Number(entry.keptTotal) || 0), lockedRound: entry.lockedRound ?? null };
    }
  }
  if (PICKUP_VIA.has(via)) return { via: "pickup", round: null, kept: 0, keptTotal: 0, lockedRound: null };
  if (fallbackRound != null) return { via: "draft", round: fallbackRound, kept: 0, keptTotal: 0, lockedRound: null };
  return { via: "unknown", round: null, kept: 0, keptTotal: 0, lockedRound: null };
}

// ── Cost ─────────────────────────────────────────────────────────────────────

export type KeeperCost =
  | { kind: "none" }
  | { kind: "round"; round: number; plusNext: boolean }
  /** flat_rounds and forfeit_pick: the round depends on the team's other keepers; assignKeeperSlots decides. */
  | { kind: "slot" }
  | { kind: "not_keepable"; reason: string };

export interface CostContext {
  /** Rounds in the coming draft (settings.draft.rounds or the scheduled draft's rounds); 23 when unknown. */
  rounds: number | null;
  /** Price the player as if kept one more time (next year's cost). */
  keptAgain?: boolean;
}

export const DEFAULT_ROUNDS = 23;

/**
 * Why the player cannot be kept again once he has been kept `extra` more seasons (the seasons limits), or null. An exempt
 * Minors keeper (minorsExempt) is never stopped.
 */
export function yearsProblem(facts: Pick<KeeperFacts, "kept" | "keptTotal" | "minors">, rules: Pick<KeeperSettings, "years"> & Partial<Pick<KeeperSettings, "minorsExempt">>, extra: number): string | null {
  if (minorsExempt(facts, rules)) return null;
  const kept = facts.kept + extra;
  const total = facts.keptTotal + extra;
  if (rules.years.maxConsecutive != null && kept >= rules.years.maxConsecutive) return `kept ${rules.years.maxConsecutive} season${rules.years.maxConsecutive === 1 ? "" : "s"} in a row already`;
  if (rules.years.maxTotal != null && total >= rules.years.maxTotal) return `kept ${rules.years.maxTotal} season${rules.years.maxTotal === 1 ? "" : "s"} in all already`;
  return null;
}

/** What keeping this player costs under the league's rule. */
export function keeperCostFor(facts: KeeperFacts, rules: KeeperSettings, ctx: CostContext = { rounds: null }): KeeperCost {
  // A round frozen at the cut means the cut already counted this season's keep (lockLedger adds it): this draft's
  // price is the frozen round, which the cut checked against the seasons limits, and next year's is one keep past the
  // counters as they stand. Before the cut, next year's is one keep past this one.
  const frozen = facts.lockedRound != null && !ctx.keptAgain;
  const counted = facts.lockedRound != null ? 1 : 0;
  // An exempt Minors keeper's keeps add nothing to his seasons kept (keptAfterKeep), so neither this keep nor the next moves his round.
  const extra = minorsExempt(facts, rules) ? 0 : ctx.keptAgain ? 1 - counted : -counted;
  if (!frozen) {
    const yp = yearsProblem(facts, rules, extra);
    if (yp) return { kind: "not_keepable", reason: yp };
  }
  const c = rules.cost;
  if (c.model === "none") return { kind: "none" };
  if (c.model === "flat_rounds" || c.model === "forfeit_pick") return { kind: "slot" };
  // draft_round
  const rounds = ctx.rounds && ctx.rounds > 0 ? ctx.rounds : DEFAULT_ROUNDS;
  const base = facts.round != null ? facts.round : c.undrafted.kind === "fixed" && c.undrafted.round != null ? c.undrafted.round : rounds;
  // First Time He Is Kept, "earlier": a drafted player's first keep already moves, so every keep of his is one step
  // further on. A pickup (no draft round) costs the pickup round the first time either way.
  const head = c.firstKeep === "earlier" && facts.round != null ? 1 : 0;
  const raw = Math.min(rounds, base) - c.escalation * (Math.max(0, facts.kept + extra) + head);
  // The round frozen at the cut wins for this draft; the floor's extra pick still applies when the raw cost at the cut passed round 1.
  if (frozen) return { kind: "round", round: Math.max(1, facts.lockedRound!), plusNext: facts.lockedRound! <= 1 && raw < 1 && c.floor === "round_one_plus_next" };
  if (raw >= 1) return { kind: "round", round: raw, plusNext: false };
  if (c.floor === "not_keepable") return { kind: "not_keepable", reason: "his cost would pass the first round" };
  return { kind: "round", round: 1, plusNext: c.floor === "round_one_plus_next" };
}

/** "Rd 14", "Rd 1 + next", "Not keepable", "" for none, "Slot" for the fixed models. */
export function costLabel(cost: KeeperCost): string {
  switch (cost.kind) {
    case "none": return "";
    case "slot": return "Slot";
    case "not_keepable": return "Not keepable";
    case "round": return cost.plusNext ? "Rd 1 + next" : `Rd ${cost.round}`;
  }
}

/** The percent a kept salary rises this time it is kept (facts.kept = seasons kept before this one). */
export function keeperRaisePct(facts: Pick<KeeperFacts, "kept">, rules: Pick<KeeperSettings, "inflation" | "raisePct">): number {
  if (rules.inflation && rules.inflation.length) {
    const i = Math.min(rules.inflation.length - 1, Math.max(0, facts.kept));
    return rules.inflation[i];
  }
  return rules.raisePct;
}

/**
 * True once a team has declared: it keeps one player, or the league's minimum. Every "teams declared" count and team status reads this.
 */
export const keepersDeclared = (kept: number, rules: { count: number; min?: number | null }, saved = false) => {
  const min = Number(rules.min) || 0;
  // KE10: a list saved on purpose that meets the minimum is a finished list, an empty one included.
  return rules.count > 0 && (kept >= Math.max(1, min) || (saved && kept >= min));
};

/** Where a team's keeper list stands; null in a league with no keeper count (it keeps everyone). */
export type KeeperStatus = "declared" | "in_progress" | "not_started";
export const KEEPER_STATUS_LABEL: Record<KeeperStatus, string> = { declared: "Declared", in_progress: "In Progress", not_started: "Not Started" };
export function keeperStatusOf(kept: number, rules: { count: number; min?: number | null }, saved = false): KeeperStatus | null {
  if (rules.count <= 0) return null;
  return keepersDeclared(kept, rules, saved) ? "declared" : kept === 0 ? "not_started" : "in_progress";
}

// ── A saved keeper list, and the teams a lock would empty (KE1, KE10; Dec 4 2026) ─────────────────────────────────────

/**
 * Whether a team's keeper list was saved for `season` (settings.keepers.savedTeams, written by every Save Keepers:
 * rosterEngine.setKeepers). The keeper flags alone cannot tell a team that chose to keep nobody from a team nobody
 * looked at, so the declared status and the hold before an automatic lock both read this mark.
 */
export const keepersSaved = (settings: unknown, franchiseId: string, season: number): boolean =>
  Number(fieldAt(settings, "keepers", "savedTeams", franchiseId)) === Number(season);

/** One team as the keeper lock sees it before it runs. */
export interface KeeperLockTeam {
  franchiseId: string;
  name: string;
  /** A member holds the team (an open team has nobody to save its keepers). */
  hasManager: boolean;
  /** Players on its roster now, and how many are marked as keepers. */
  players: number;
  kept: number;
  /** Its list was saved this season (keepersSaved), by its manager or a commissioner. */
  saved: boolean;
  /** Players on it who were kept last season (only the late rule "keep last season's keepers" reads it). */
  keptLastSeason?: number;
}

/**
 * The teams a keeper lock would leave with no player although nobody ever saved a keeper list for them: they hold
 * players, none is marked, no list was saved, and the league's late rule and minimum fill nothing in (keep nobody; or
 * last season's keepers where the team has none). The automatic locks (the night after the deadline, the draft's start)
 * wait while there is one, and the commissioners are told who (KE1). A commissioner's own Lock Keepers still locks. Pure.
 */
export function teamsLockingEmpty<T extends KeeperLockTeam>(teams: readonly T[], rules: Pick<KeeperSettings, "count" | "min" | "late">): T[] {
  if (rules.count <= 0 || rules.min > 0 || rules.late === "keep_top") return [];
  return teams.filter((t) => t.players > 0 && t.kept === 0 && !t.saved && !(rules.late === "keep_last" && (t.keptLastSeason ?? 0) > 0));
}

/** "Mudcats, Rays (no manager) and Owls": the teams by name, an open team marked. */
export function lockTeamNames(teams: readonly Pick<KeeperLockTeam, "name" | "hasManager">[]): string {
  return andList(teams.map((t) => (t.hasManager ? t.name : `${t.name} (no manager)`)));
}

/**
 * What a trade did to one team's keeper list, for its trade notice (KEV1, Dec 4 2026): a traded player arrives with no
 * keeper mark (the declaration was the giving team's), and a team that gave up a saved keeper is one short, while both
 * still read Declared. Null when the trade touched neither. `deadline` is the league's (ISO), null once it is unknown.
 */
export function tradeKeeperNote(x: { arrived: readonly string[]; lostKept: readonly string[]; kept: number; count: number; deadline: string | null }): string | null {
  if (!x.arrived.length && !x.lostKept.length) return null;
  const parts: string[] = [];
  if (x.arrived.length) parts.push(`${andList(x.arrived)} ${x.arrived.length === 1 ? "arrives" : "arrive"} without a keeper mark.`);
  if (x.lostKept.length) parts.push(`${andList(x.lostKept)} ${x.lostKept.length === 1 ? "was one of your saved keepers" : "were among your saved keepers"}.`);
  parts.push(`You have ${x.kept} of ${x.count} keepers saved.${x.deadline ? ` Keeper deadline ${keeperDeadlineText(x.deadline)}.` : ""}`);
  return parts.join(" ");
}

/** "3 teams have not saved keepers: A, B and C." */
export function unsavedKeepersLine(teams: readonly Pick<KeeperLockTeam, "name" | "hasManager">[]): string {
  const n = teams.length;
  return `${n === 1 ? "1 team has" : `${n} teams have`} not saved keepers: ${lockTeamNames(teams)}.`;
}

/** What a commissioner does about teams with no saved keepers, wherever the hold is explained. */
export const UNSAVED_KEEPERS_FIX = "Open each team in the Front Office, Team View and press Save Keepers, or press Lock Keepers in Settings, Offseason to lock keepers as they stand.";

/** Why the draft will not start while a team that holds players has no saved keepers (KE1): starting would release its whole roster for good. */
export function draftHeldForKeepersMessage(teams: readonly Pick<KeeperLockTeam, "name" | "hasManager">[]): string {
  const n = teams.length;
  return `The draft cannot start yet. ${unsavedKeepersLine(teams)} Starting now would release every player on ${n === 1 ? "that team" : "those teams"}, and that cannot be undone. ${UNSAVED_KEEPERS_FIX} Then start the draft.`;
}

/** What the commissioners' "keepers not saved" notice carries (notifyEvents.notifyKeepersUnsaved). */
export interface KeepersUnsavedNotice {
  /** "before": the deadline is days away. "held": it passed and the nightly lock waited. */
  phase?: string | null;
  teams?: { name?: string | null; hasManager?: boolean | null }[] | null;
  /** The deadline as it prints ("Mon, Mar 1, 11:59 PM ET"). */
  deadline?: string | null;
  leagueName?: string | null;
}

/**
 * The commissioners' notice about teams with no saved keepers (KE1), for the email, the inbox and push: before the
 * deadline, who is missing and what to do; after it, that the lock waited rather than empty those teams. Plain text;
 * the sender escapes it.
 */
export function keepersUnsavedCopy(p: KeepersUnsavedNotice): { subject: string; title: string; body: string; lead: string } {
  const teams = (Array.isArray(p.teams) ? p.teams : []).map((t) => ({ name: String(t?.name ?? "A team"), hasManager: t?.hasManager !== false }));
  const n = teams.length;
  const league = p.leagueName || "your league";
  const line = n ? unsavedKeepersLine(teams) : "Some teams have not saved keepers.";
  const those = n === 1 ? "that team" : "those teams";
  if (p.phase === "held") {
    return {
      subject: `Keepers did not lock: ${league}`,
      title: "Keepers did not lock",
      body: `${league}: ${line} Nothing was released. Save keepers for ${n === 1 ? "it" : "them"} or lock keepers by hand.`,
      lead: `The keeper deadline passed, but keepers did not lock. ${line} Locking would release every player on ${those}, so nothing changed and no player was released. ${UNSAVED_KEEPERS_FIX} The draft cannot start until keepers are locked. This check runs again tonight.`,
    };
  }
  return {
    subject: `Keepers not saved for ${n === 1 ? "1 team" : `${n || "some"} teams`}: ${league}`,
    title: "Keepers not saved",
    body: `${league}: ${line} Deadline ${p.deadline || "soon"}.`,
    lead: `${line} The keeper deadline is ${p.deadline || "close"}. Locking keepers would release every player on ${those}, so the lock will wait until each has a saved list. ${UNSAVED_KEEPERS_FIX}`,
  };
}

/** The line in front of the commissioner's Lock Keepers confirm when the lock would empty a team (KE1); null when it would not. */
export function lockEmptiesLine(teams: readonly Pick<KeeperLockTeam, "name" | "hasManager">[]): string | null {
  const n = teams.length;
  if (!n) return null;
  return `${unsavedKeepersLine(teams)} Locking now releases every player on ${n === 1 ? "that team" : "those teams"}.`;
}

/** True when the league raises kept salaries at all (percent, table or flat). */
export const hasKeeperRaise = (rules: Pick<KeeperSettings, "inflation" | "raisePct" | "raiseFlat">) => rules.raisePct > 0 || rules.raiseFlat > 0 || !!(rules.inflation && rules.inflation.length);

/** A keeper price as it prints: "$9", "$9.50". */
const raiseMoney = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/**
 * The salary after this keep's raise: the percent (raisePct or the inflation
 * table by seasons kept) first, then the flat dollar raise. raiseFlatMode "add"
 * adds the flat amount after the percent; "at_least" makes it the smallest raise
 * allowed. Rounded to cents.
 */
export function keeperRaise(salary: number, facts: Pick<KeeperFacts, "kept" | "minors">, rules: KeeperSettings): number {
  const base = Math.max(0, Number(salary) || 0);
  // An exempt Minors keeper (minorsExempt) keeps his price as it is.
  if (minorsExempt(facts, rules)) return cents(base);
  const pctRaise = rules.raiseRounding === "dollars" ? percentOfSalary(base, keeperRaisePct(facts, rules)) : base * keeperRaisePct(facts, rules) / 100;
  const raise = rules.raiseFlatMode === "at_least" ? Math.max(pctRaise, rules.raiseFlat) : pctRaise + rules.raiseFlat;
  return cents(base + raise);
}

/** Where a player finished last season in the league's scoring: rank league-wide, rank at his position, and $ Earned. */
export interface PlayerFinish { rank: number | null; posRank: number | null; earned: number | null }

/**
 * The tier raise in dollars for a finish: the first (best) tier his rank falls inside, else 0. A percent tier is
 * that percent of `salary` (his salary before this keep), in whole dollars (percentOfSalary).
 */
export function finishTierRaise(finish: PlayerFinish | null | undefined, esc: EscalatorSettings, salary = 0): number {
  const rank = esc.rankBy === "position" ? finish?.posRank : finish?.rank;
  if (rank == null || !(rank >= 1)) return 0;
  const add = esc.tiers.find((t) => rank <= t.top)?.add ?? 0;
  return add > 0 ? raiseInDollars(add, esc.tierUnit, salary) : 0;
}

/** One keep's price in parts: the base raise, the finish tier, the market correction, and what the yearly limit took back. */
export interface KeeperRaiseParts {
  from: number; raise: number; tier: number; market: number; limited: number; price: number;
  /** An exempt Minors keeper (minorsExempt): nothing was added, and raiseSteps says why. Absent otherwise. */
  minors?: true;
}

/**
 * The salary after this keep, with the production escalator:
 *   1. the base raise (keeperRaise: percent or table, plus or at least the flat dollars),
 *   2. plus the tier raise for where he finished last season,
 *   3. then the market correction: at least `market`% of the way from the old
 *      salary to his $ Earned, in whole dollars, when that is higher,
 *   4. then the yearly limit takes back escalator dollars over `maxRaise`; it
 *      never cuts the base raise.
 * A percent tier or limit is a percent of `salary` (the price before this keep), in whole dollars, at least $1.
 * No finish (a rookie, a player with no stats) means no escalator. Rounded to cents.
 */
export function keeperRaiseParts(salary: number, facts: Pick<KeeperFacts, "kept" | "minors">, rules: KeeperSettings, finish?: PlayerFinish | null): KeeperRaiseParts {
  const from = Math.max(0, Number(salary) || 0);
  // An exempt Minors keeper takes no raise of any kind: no yearly raise, no finish tier, no market correction.
  if (minorsExempt(facts, rules)) return { from, raise: 0, tier: 0, market: 0, limited: 0, price: cents(from), minors: true };
  const based = keeperRaise(from, facts, rules);
  const raise = cents(based - from);
  const esc = rules.escalator;
  const tier = finishTierRaise(finish, esc, from);
  let market = 0;
  if (esc.market != null && finish?.earned != null && Number.isFinite(finish.earned) && finish.earned > from) {
    const target = Math.round(from + (finish.earned - from) * esc.market / 100);
    market = Math.max(0, cents(target - (based + tier)));
  }
  const total = raise + tier + market;
  const maxRaise = esc.maxRaise == null ? null : raiseInDollars(esc.maxRaise, esc.maxRaiseUnit, from);
  const limited = maxRaise != null && total > maxRaise ? cents(Math.min(tier + market, total - Math.max(maxRaise, raise))) : 0;
  return { from, raise, tier, market, limited, price: cents(from + total - limited) };
}

/**
 * How a keeper price was reached, as short deltas for the keeper board (data, not narrative):
 * "$38 +$3 yearly +$10 finish #2". Null when nothing was added.
 */
export function raisePartsLine(parts: KeeperRaiseParts | null | undefined, finish?: PlayerFinish | null, rankBy: FinishRankBy = "league"): string | null {
  if (!parts || parts.price === parts.from) return null;
  const $ = raiseMoney;
  const rank = rankBy === "position" ? finish?.posRank : finish?.rank;
  const bits = [$(parts.from)];
  if (parts.raise > 0) bits.push(`+${$(parts.raise)} yearly`);
  if (parts.tier > 0) bits.push(`+${$(parts.tier)} finish${rank != null ? ` #${rank}${rankBy === "position" ? " at his position" : ""}` : ""}`);
  if (parts.market > 0) bits.push(`+${$(parts.market)} market`);
  if (parts.limited > 0) bits.push(`-${$(parts.limited)} limit`);
  return bits.join(" ");
}

/** The keeper rules a raise comes from, for saying how a price was reached. */
export type KeeperRaiseRules = Pick<KeeperSettings, "raisePct" | "inflation" | "raiseFlat" | "raiseFlatMode" | "raiseRounding" | "escalator">;

/** One row of how a keeper salary was reached. `quiet` rows added nothing: the full table says why, the hover skips them. */
export interface RaiseStep {
  key: "start" | "raise" | "tier" | "market" | "limit" | "end";
  label: string;
  /** The rule in words; null on the first and last rows. */
  how: string | null;
  /** "+$1", "-$1", "$0"; null on the first and last rows. */
  change: string | null;
  /** The salary after this row. */
  salary: string;
  quiet: boolean;
}

/**
 * How a keeper salary is reached, row by row, for the Keepers desk: last season's salary, each rule the
 * league runs in the order keeperRaiseParts applies them, then the salary it lands on. A rule the league does not run has
 * no row; one that added nothing to this player keeps its row, quiet, with the reason.
 */
export function raiseSteps(parts: KeeperRaiseParts, finish: PlayerFinish | null | undefined, rules: KeeperRaiseRules, kept: number, season: number): RaiseStep[] {
  const { from } = parts;
  const $ = raiseMoney;
  const last = season - 1;
  const pctOf = (pct: number, whole: boolean) => `${pct}% of ${$(from)}${whole ? " in whole dollars, at least $1" : ""}`;
  let salary = from;
  const step = (key: RaiseStep["key"], label: string, how: string, delta: number): RaiseStep => {
    salary = cents(salary + delta);
    return { key, label, how, change: delta > 0 ? `+${$(delta)}` : delta < 0 ? `-${$(-delta)}` : "$0", salary: $(salary), quiet: delta === 0 };
  };
  const out: RaiseStep[] = [{ key: "start", label: `${last} Salary`, how: null, change: null, salary: $(from), quiet: false }];
  if (parts.minors) {
    out.push({ key: "raise", label: "Minors Keeper", how: "Kept from a Minors spot, so no raise", change: "$0", salary: $(from), quiet: true });
    out.push({ key: "end", label: `${season} Salary`, how: null, change: null, salary: $(parts.price), quiet: false });
    return out;
  }
  if (hasKeeperRaise(rules)) {
    const pct = keeperRaisePct({ kept }, rules);
    const flat = rules.raiseFlat;
    const whole = rules.raiseRounding === "dollars" && !(flat > 0);
    const how = pct > 0 && flat > 0
      ? `${pctOf(pct, whole)}${rules.raiseFlatMode === "at_least" ? ", at least " : " plus "}${$(flat)}`
      : pct > 0 ? pctOf(pct, whole) : `${$(flat)} a season`;
    out.push(step("raise", "Yearly Raise", how, parts.raise));
  }
  const esc = rules.escalator;
  if (esc.tiers.length) {
    const where = esc.rankBy === "position" ? " at his position" : "";
    const rank = esc.rankBy === "position" ? finish?.posRank : finish?.rank;
    const tier = rank != null && rank >= 1 ? esc.tiers.find((t) => rank <= t.top) : undefined;
    const add = tier ? (esc.tierUnit === "percent" ? pctOf(tier.add, true) : $(tier.add)) : "";
    const how = rank == null ? `No ${last} finish, so no finish raise`
      : tier ? `Top ${tier.top}${where} adds ${add}`
      : `Outside the top ${Math.max(...esc.tiers.map((t) => t.top))}${where}, so no finish raise`;
    out.push(step("tier", rank == null ? "Finish" : `Finished #${rank}`, how, parts.tier));
  }
  if (esc.market != null) {
    const earned = finish?.earned;
    const how = earned == null ? `No ${last} $ Earned, so no correction`
      : parts.market > 0 ? `At least ${esc.market}% of the way from ${$(from)} to his ${$(earned)} Earned`
      : `His ${$(earned)} Earned is already covered`;
    out.push(step("market", "Market Correction", how, parts.market));
  }
  if (esc.maxRaise != null) {
    const max = raiseInDollars(esc.maxRaise, esc.maxRaiseUnit, from);
    const limit = esc.maxRaiseUnit === "percent" ? `${$(max)} (${esc.maxRaise}% of ${$(from)})` : $(max);
    out.push(step("limit", "Yearly Limit", parts.limited > 0 ? `Raises stop at ${limit}` : `Under the ${limit} limit`, -parts.limited));
  }
  out.push({ key: "end", label: `${season} Salary`, how: null, change: null, salary: $(parts.price), quiet: false });
  return out;
}

// ── Projection ───────────────────────────────────────────────────────────────

/** What the projection needs about one player: this season's price (salary mode) and the cost facts. */
export interface ProjectionPlayer extends Pick<KeeperFacts, "via" | "round" | "kept" | "keptTotal" | "minors"> {
  /** His salary this season (salary mode); ignored for the other cost types. */
  salary: number | null;
  /** Where he finished last season; the projection repeats it every season. */
  finish?: PlayerFinish | null;
}

export interface ProjectedSeason {
  season: number;
  /** He cannot be kept this season (the seasons limit, or a pick cost past round 1): back to the draft. */
  out: boolean;
  reason?: string;
  /** Salary mode: his price kept this season, and how it was reached. */
  price?: number;
  parts?: KeeperRaiseParts;
  /** Pick mode: the round keeping him costs this season. */
  cost?: KeeperCost;
}

/**
 * What keeping one player costs in each of `seasons`, kept every season in a row from now. One raise per keep (keeperRaiseParts: the yearly raise, the finish tier for `finish`, the market
 * correction, the yearly limit); a pick cost from keeperCostFor; the seasons limits send him back to the draft, and
 * every later season stays out. The keeper cut prices with the same function, so the preview is the real price.
 * A Minors keeper the league exempts (minorsExempt) is priced as he sits now in every season: no raise, no limit.
 */
export function projectKeeperPrices(rules: KeeperSettings, player: ProjectionPlayer, seasons: number[], ctx: CostContext = { rounds: null }): ProjectedSeason[] {
  const out: ProjectedSeason[] = [];
  let prev = Math.max(0, Number(player.salary) || 0);
  let gone: string | null = null;
  const minors = player.minors ? { minors: true } : {};
  seasons.forEach((season, i) => {
    // Each earlier keep in the run adds a season (keptAfterKeep); an exempt Minors keeper's add none.
    const n = minorsExempt(player, rules) ? 0 : i;
    const facts: KeeperFacts = { via: player.via, round: player.round, kept: player.kept + n, keptTotal: player.keptTotal + n, lockedRound: null, ...minors };
    gone = gone ?? yearsProblem(facts, rules, 0);
    if (gone) { out.push({ season, out: true, reason: gone }); return; }
    if (rules.costType === "pick") {
      const cost = keeperCostFor(facts, rules, ctx);
      if (cost.kind === "not_keepable") { gone = cost.reason; out.push({ season, out: true, reason: gone }); return; }
      out.push({ season, out: false, cost });
      return;
    }
    if (rules.costType === "salary") {
      const parts = keeperRaiseParts(prev, facts, rules, player.finish);
      prev = parts.price;
      out.push({ season, out: false, price: parts.price, parts });
      return;
    }
    out.push({ season, out: false });
  });
  return out;
}

export type LastPriceSource = "ledger" | "auction" | "pickup" | "minimum";

/**
 * The last price paid for a player under priceBasis "last_price": the ledger's
 * price (his last winning bid or keeper price, while he has stayed on a roster),
 * else his most recent winning auction bid in this league, else the bid on the
 * waiver claim that added him, else the league's minimum. A pickup ignores old
 * auction bids (he left and came back), and never costs less than the minimum.
 */
export function lastPriceFor(input: { ledgerPrice: number | null | undefined; auctionBid: number | null | undefined; pickupBid: number | null | undefined; pickup: boolean }, rules: Pick<KeeperSettings, "priceMinimum">): { price: number; source: LastPriceSource } {
  const ok = (n: number | null | undefined): n is number => n != null && Number.isFinite(Number(n));
  const floor = rules.priceMinimum;
  if (ok(input.ledgerPrice)) return { price: cents(Math.max(floor, Number(input.ledgerPrice))), source: "ledger" };
  if (!input.pickup && ok(input.auctionBid)) return { price: cents(Math.max(floor, Number(input.auctionBid))), source: "auction" };
  if (input.pickup && ok(input.pickupBid)) return { price: cents(Math.max(floor, Number(input.pickupBid))), source: "pickup" };
  return { price: cents(floor), source: "minimum" };
}

/**
 * Salary Stays All Season (keeperSalaryCap.seasonSalaryStays): the salary a player's newest ledger entry says he had
 * this season, or null when he had none. A keeper price frozen at this season's cut is his salary (it rolls away at the
 * rollover, so a frozen price is always this season's); otherwise the entry's price when the entry is this season's: the
 * winning bid or keeper price the draft wrote, a pickup's salary, or the contract salary a cap league's drop left there
 * (keeperLedger.recordReleaseSalary). An older entry is a past season, which starts fresh.
 */
export function seasonSalaryOf(entry: LedgerEntry | null | undefined, season: number): number | null {
  if (!entry) return null;
  const ok = (n: unknown) => n != null && n !== "" && Number.isFinite(Number(n));
  if (ok(entry.lockedPrice)) return Number(entry.lockedPrice);
  return Number(entry.season) === Number(season) && ok(entry.price) ? Number(entry.price) : null;
}

/**
 * The price a pickup's ledger entry starts at under Salary Stays All Season, so a later team that picks him up this season
 * takes the same salary: the salary a cap league signed him for (`signed`, already his carried salary when he had one),
 * else the salary he carried this season, else the set Pickup Salary of a league without a cap, else the last-price rule
 * for a pickup (his bid, at least the minimum keeper price).
 */
export function pickupLedgerPrice(x: { signed: number | null; carried: number | null; flat: number | null; bid: number | null }, rules: Pick<KeeperSettings, "priceMinimum">): number {
  if (x.signed != null) return x.signed;
  if (x.carried != null) return x.carried;
  if (x.flat != null) return x.flat;
  return lastPriceFor({ ledgerPrice: null, auctionBid: null, pickupBid: x.bid, pickup: true }, rules).price;
}

// ── Draft slots ──────────────────────────────────────────────────────────────

export interface SlotAssignment { playerId: string; round: number }
export interface SlotResult { slots: SlotAssignment[]; /** Players whose round moved to fit. */ moved: string[]; /** Players with no free round at all (should not happen with a sane draft). */ dropped: string[] }

/**
 * How many picks a team holds in each round. A round missing from the map holds the
 * team's one pick; 0 means the team traded it away; 2 or more means it acquired another team's pick there. With no
 * map every round holds one, as before.
 */
export type HeldPicks = ReadonlyMap<number, number>;
const capacityOf = (held: HeldPicks | undefined, round: number) => (held ? held.get(round) ?? 1 : 1);

/** Round `r` still has a pick for a keeper: fewer keepers in it than picks the team holds there. */
const hasRoom = (used: Map<number, number>, held: HeldPicks | undefined, r: number) => (used.get(r) ?? 0) < capacityOf(held, r);

function takeFree(used: Map<number, number>, held: HeldPicks | undefined, want: number, rounds: number, collision: Collision): number | null {
  let r = Math.max(1, Math.min(rounds, want));
  if (hasRoom(used, held, r)) return r;
  const step = collision === "earlier" ? -1 : 1;
  let x = r + step;
  while (x >= 1 && x <= rounds) { if (hasRoom(used, held, x)) return x; x += step; }
  // Nothing that way: try the other way.
  x = r - step;
  while (x >= 1 && x <= rounds) { if (hasRoom(used, held, x)) return x; x -= step; }
  return null;
}

/**
 * Which rounds one team's keepers fill, in draft order. `keepers` is the team's
 * keepers in declaration order with their costs. Known rounds go first, lowest
 * round first, so a collision bumps the later declaration; "round 1 plus next"
 * takes round 1 and the next free round after it. Fixed models use the team's
 * first K rounds or the named rounds in order. Deterministic.
 *
 * `held`: the picks the team holds in each round. A keeper whose round the team traded away moves
 * like a collision, by the league's Two Keepers in One Round rule (the next earlier round it still holds a pick in, by
 * standard); a round where the team acquired a second pick can seat two keepers.
 */
export function assignKeeperSlots(keepers: { playerId: string; cost: KeeperCost }[], rounds: number, rules: Pick<KeeperSettings, "cost">, held?: HeldPicks): SlotResult {
  const out: SlotResult = { slots: [], moved: [], dropped: [] };
  const used = new Map<number, number>();
  const R = Math.max(1, rounds);
  const take = (r: number) => used.set(r, (used.get(r) ?? 0) + 1);
  const place = (playerId: string, want: number) => {
    const r = takeFree(used, held, want, R, rules.cost.collision);
    if (r == null) { out.dropped.push(playerId); return; }
    if (r !== want) out.moved.push(playerId);
    take(r);
    out.slots.push({ playerId, round: r });
  };
  const model = rules.cost.model;
  if (model === "none") return out;
  if (model === "flat_rounds") { keepers.forEach((k, i) => place(k.playerId, i + 1)); }
  else if (model === "forfeit_pick") {
    const named = rules.cost.rounds;
    keepers.forEach((k, i) => place(k.playerId, named[i] ?? (named.length ? named[named.length - 1] + (i - named.length + 1) : i + 1)));
  } else {
    const known = keepers.filter((k) => k.cost.kind === "round") as { playerId: string; cost: { kind: "round"; round: number; plusNext: boolean } }[];
    known.sort((a, b) => a.cost.round - b.cost.round);
    for (const k of known) place(k.playerId, k.cost.round);
    // Keepers with no round (kind "none" or "slot" under draft_round should not happen; be lenient): last rounds.
    for (const k of keepers) if (k.cost.kind !== "round" && k.cost.kind !== "not_keepable") place(k.playerId, R);
    // "Round 1 plus next": once every keeper sits, each such keeper also consumes the team's next free round (no player in it).
    for (const k of known) if (k.cost.plusNext) { let r = 2; while (r <= R && !hasRoom(used, held, r)) r++; if (r <= R) take(r); }
  }
  out.slots.sort((a, b) => a.round - b.round);
  return out;
}

/**
 * Keepers that cost nothing take a snake draft's last picks: a keeper league on No Cost gives
 * each team one pick fewer for each player it keeps, so it ends the draft with keepers plus picks equal to the rounds,
 * as an auction counts keepers against its spots. True for a league that keeps players at No Cost.
 */
export const keepersFillLastPicks = (settings: unknown): boolean => keeperRules(settings).count > 0 && keeperCostTypeOf(settings) === "none" && keepersUseDraftPicks(settings);
/**
 * Keepers Use Draft Picks: asked of a No Cost league only, Yes unless the
 * commissioner sets No (settings.keepers.usePicks === false). Unset, every league keeps the rule above, as before. At No
 * the keepers are not part of the draft: they stay on their rosters, take no pick and fill no pick at the end.
 */
export const keepersUseDraftPicks = (settings: unknown): boolean => fieldAt(settings, "keepers", "usePicks") !== false;
/** Is Keepers Use Draft Picks asked of this league? Only where keepers cost nothing: a pick cost spends a pick by definition, a salary none. */
export const keepersUseDraftPicksAsked = (settings: unknown): boolean => keeperRules(settings).count > 0 && keeperCostTypeOf(settings) === "none";
/** The rules page's sentence for keepersFillLastPicks. */
export const NO_COST_SNAKE_SENTENCE = "In a snake draft each keeper takes one of his team's picks, starting from its last, so the team makes one fewer pick for each player it keeps.";
/** The rules page's sentence when a No Cost league's keepers use no draft picks. */
export const NO_COST_NO_PICKS_SENTENCE = "Keepers use no draft picks: they stay on their rosters, and every pick in the draft is a new player.";

/**
 * Which rounds one team's No Cost keepers fill (keepersFillLastPicks): the first keeper takes the last round the team
 * holds a pick in, the next the one before it, and so on. `held` as for assignKeeperSlots: a round the team traded away
 * is passed over and a round where it holds two picks seats two keepers. A keeper with no pick left is `dropped`, as
 * assignKeeperSlots drops one.
 */
export function assignLastPickSlots(keepers: { playerId: string }[], rounds: number, held?: HeldPicks): SlotResult {
  const out: SlotResult = { slots: [], moved: [], dropped: [] };
  const used = new Map<number, number>();
  let r = Math.max(1, rounds);
  for (const k of keepers) {
    while (r >= 1 && !hasRoom(used, held, r)) r--;
    if (r < 1) { out.dropped.push(k.playerId); continue; }
    used.set(r, (used.get(r) ?? 0) + 1);
    out.slots.push({ playerId: k.playerId, round: r });
  }
  out.slots.sort((a, b) => a.round - b.round);
  return out;
}

/** Keepers take snake draft picks in this league: a pick cost seats each in the round he costs, No Cost in the team's last picks. */
export const keepersTakePicks = (settings: unknown): boolean => keeperRules(settings).count > 0 && (keeperCostTypeOf(settings) === "pick" || keepersFillLastPicks(settings));

/**
 * The most players one team can keep into a startup draft now: Keepers per Team, or fewer when no team holds that many
 * players (a new league's first draft keeps nobody). `largestRoster` is the most players any team holds.
 */
export const mostKeptPerTeam = (settings: unknown, largestRoster: number): number => Math.max(0, Math.min(keeperRules(settings).count, Math.floor(Number(largestRoster) || 0)));

/**
 * The rounds guard (PD7): a startup snake draft whose keepers take picks needs a round for every player a team can keep
 * (`kept`, mostKeptPerTeam), or that team has more keepers than picks. Null when fine, for an auction, or when keepers
 * take no picks. Schedule Draft and Draft Settings read it.
 */
export function keeperRoundsProblem(settings: unknown, rounds: number, format: "snake" | "auction" | null, kept: number): string | null {
  if (format === "auction" || !keepersTakePicks(settings)) return null;
  const n = Math.min(keeperRules(settings).count, Math.max(0, Math.floor(Number(kept) || 0)));
  if (!(n > 0 && Number(rounds) < n)) return null;
  return `Keepers take draft picks in this league, so a team keeping ${n} player${n === 1 ? "" : "s"} needs at least ${n} round${n === 1 ? "" : "s"}. Set Rounds to ${n} or more, or lower Keepers per Team.`;
}

/**
 * Whether the rounds guard applies to a startup draft in `league` at all: a full-season league's snake draft where keepers
 * take picks. The server reads the rosters only then (draftEngine.keeperRoundsProblemFor).
 */
export const keeperRoundsApply = (league: { kind?: string | null; settings?: unknown }, format: "snake" | "auction" | null): boolean =>
  format !== "auction" && isSeasonKind(league.kind) && keepersTakePicks(league.settings);

/**
 * The rounds guard for a startup draft in `league`, from the most players any team holds now (`largestRoster`). The
 * server asks it when a draft is scheduled or its rounds are cut (draftEngine.keeperRoundsProblemFor); the Schedule the
 * Draft form asks it before Schedule is pressed, from the same count the league read sends. Null when fine.
 */
export function startupKeeperRoundsProblem(league: { kind?: string | null; settings?: unknown }, rounds: number, format: "snake" | "auction" | null, largestRoster: number): string | null {
  if (!keeperRoundsApply(league, format)) return null;
  return keeperRoundsProblem(league.settings, rounds, format, mostKeptPerTeam(league.settings, largestRoster));
}

/**
 * The rounds a set of keepers fills, seated the way the draft seats them. The keeper desk shows it while a manager picks; `moved` counts keepers that left their cost
 * round.
 */
export function keeperSeatRounds(costs: KeeperCost[], rounds: number, rules: Pick<KeeperSettings, "cost">, held?: HeldPicks): { rounds: number[]; moved: number } {
  const res = assignKeeperSlots(costs.map((cost, i) => ({ playerId: String(i), cost })), rounds, rules, held);
  return { rounds: res.slots.map((x) => x.round), moved: res.moved.length };
}

/**
 * The picks one team holds in each round of a season's draft, from that season's unused pick rows (round -> count,
 * every round from 1 to `rounds`); null when the season has no pick rows, so the team holds one pick a round. Counted
 * the way the draft engine seats keepers (draftEngine.picksHeldByRound): every round starts with the team's own pick,
 * less that pick when a row shows it traded away, plus every pick of another team's it holds. A round with no rows
 * (picks made for fewer rounds than the draft has) is the team's own pick, never "no pick". The Keepers desk and Team
 * Rosters (dynastyBoard), the Keeper Market and the picks board seat keepers with it.
 */
export function heldRoundsFromPicks(seasonPicks: readonly { round: number | string; currentFranchiseId: string; originalFranchiseId: string }[], franchiseId: string, rounds: number): Record<string, number> | null {
  if (!seasonPicks.length) return null;
  const out: Record<string, number> = {};
  for (let r = 1; r <= rounds; r++) out[String(r)] = 1;
  for (const p of seasonPicks) {
    const r = Number(p.round);
    if (!(r >= 1 && r <= rounds)) continue;
    const own = p.originalFranchiseId === franchiseId;
    const holds = p.currentFranchiseId === franchiseId;
    if (own && !holds) out[String(r)] -= 1;
    else if (!own && holds) out[String(r)] += 1;
  }
  return out;
}

/** The picks a team holds per round, from the season's pick rows (round -> count), in the shape assignKeeperSlots reads. */
export function heldPicksOf(byRound: Record<string, number> | null | undefined): HeldPicks | undefined {
  if (!byRound) return undefined;
  return new Map(Object.entries(byRound).map(([r, n]) => [Number(r), Number(n)] as [number, number]));
}

/** The rounds consumed by "round 1 plus next", so the board can show the empty slot. `held` as for assignKeeperSlots. */
export function extraRoundsConsumed(keepers: { cost: KeeperCost }[], slots: SlotAssignment[], rounds: number, held?: HeldPicks): number[] {
  const plus = keepers.filter((k) => k.cost.kind === "round" && k.cost.plusNext).length;
  if (!plus) return [];
  const used = new Map<number, number>();
  for (const s of slots) used.set(s.round, (used.get(s.round) ?? 0) + 1);
  const out: number[] = [];
  let r = 2;
  while (out.length < plus && r <= rounds) { if (hasRoom(used, held, r)) { out.push(r); used.set(r, (used.get(r) ?? 0) + 1); } else r++; }
  return out;
}

// ── The whole set ────────────────────────────────────────────────────────────

export interface KeepCandidate { playerId: string; slot?: string | null; minors?: boolean; prospect?: boolean; positions?: string[]; cost: KeeperCost }

/** A pitcher with no hitter position (rosterSlots.isPitcherOnlyPos), false for missing positions. */
export const isPitcherOnly = (positions: readonly string[] | null | undefined) => Array.isArray(positions) && isPitcherOnlyPos(positions);

/** Why a set of keepers breaks the league's rules (count, prospects, caps, cost), or null. `atLock` adds the minimum. */
export function keeperSetProblem(kept: KeepCandidate[], rules: Pick<KeeperSettings, "count" | "minorsFree" | "prospectSpots" | "caps" | "min">, opts: { atLock?: boolean } = {}): string | null {
  for (const p of kept) if (p.cost.kind === "not_keepable") return `A player in the set cannot be kept (${p.cost.reason}).`;
  const base = keeperProblem(kept, rules);
  if (base) return base;
  const counted = kept.filter((p) => !(rules.minorsFree && (p.minors ?? isMinorsSlot(p.slot))));
  const pit = counted.filter((p) => isPitcherOnly(p.positions)).length;
  const hit = counted.length - pit;
  if (rules.caps.pitchers != null && pit > rules.caps.pitchers) return `The league allows ${rules.caps.pitchers} pitcher keeper${rules.caps.pitchers === 1 ? "" : "s"}; you picked ${pit}.`;
  if (rules.caps.hitters != null && hit > rules.caps.hitters) return `The league allows ${rules.caps.hitters} hitter keeper${rules.caps.hitters === 1 ? "" : "s"}; you picked ${hit}.`;
  const mi = kept.filter((p) => p.minors ?? isMinorsSlot(p.slot)).length;
  if (rules.caps.minors != null && mi > rules.caps.minors) return `The league allows ${rules.caps.minors} keeper${rules.caps.minors === 1 ? "" : "s"} from the Minors; you picked ${mi}.`;
  if (opts.atLock && rules.min > 0 && counted.length < rules.min) return `The league requires at least ${rules.min} keeper${rules.min === 1 ? "" : "s"}; ${counted.length} declared.`;
  return null;
}

// ── Late declaration ─────────────────────────────────────────────────────────

export interface LateCandidate extends KeepCandidate { value: number | null; keptLastSeason: boolean }

/**
 * The keepers a team gets at the cut when it declared too few: `keep_top`
 * takes players best-first until the target is reached, skipping any that
 * would break a rule; `keep_last` takes last season's keepers still on the
 * roster; `keep_none` adds nothing. `already` are the flagged players, always
 * kept; the result is the full set.
 *
 * Best-first is `opts.order` where the caller has one (the cut passes Suggested Keepers' set and then the desk's Best
 * Keeps order, keeperOutlook.lateKeepOrder: next season's value against his cost); with `opts.only` no one outside it is
 * added. The rest, or everyone without an order, go by this season's value.
 */
export function lateKeepers(policy: LatePolicy, already: LateCandidate[], roster: LateCandidate[], rules: KeeperSettings, target: number, opts: { order?: readonly string[] | null; only?: boolean } = {}): string[] {
  const set = [...already];
  const have = () => set.filter((p) => !(rules.minorsFree && (p.minors ?? isMinorsSlot(p.slot)))).length;
  if (policy === "keep_none" || have() >= target) return set.map((p) => p.playerId);
  const pool = policy === "keep_last" ? roster.filter((p) => p.keptLastSeason) : roster;
  const open = pool.filter((p) => !set.some((s) => s.playerId === p.playerId) && p.cost.kind !== "not_keepable");
  const byValue = (list: LateCandidate[]) => [...list].sort((a, b) => (b.value ?? -1e9) - (a.value ?? -1e9));
  const order = policy === "keep_top" && opts.order ? opts.order : null;
  const named = order ? order.flatMap((id) => open.filter((p) => p.playerId === id)) : [];
  const ordered = order ? [...named, ...(opts.only ? [] : byValue(open.filter((p) => !order.includes(p.playerId))))] : byValue(open);
  for (const p of ordered) {
    if (have() >= target) break;
    if (!keeperSetProblem([...set, p], rules)) set.push(p);
  }
  return set.map((p) => p.playerId);
}

// ── Sentences ────────────────────────────────────────────────────────────────

export { ordinal };

/**
 * The keeper rule as plain sentences: cost, pickups, floor, money, years, prospects, minors. A contract league reads its
 * contract rules instead (contractMode.contractRuleSentences; `teamCount` sizes its contract slots, 12 when unknown).
 */
export function keeperRuleSentences(settings: unknown, teamCount = 12): string[] {
  if (contractModeOn(settings)) return contractRuleSentences(settings, teamCount);
  const r = resolveKeeperSettings(settings);
  const out: string[] = [];
  const c = r.cost;
  if (c.model === "draft_round") {
    const step = plural(c.escalation, "round");
    out.push(c.escalation > 0 && c.firstKeep === "earlier"
      ? `A kept player costs ${step} earlier than the round he was drafted in, and ${step} earlier again each season he is kept after that.`
      : `A kept player costs the round he was drafted in${c.escalation > 0 ? `, ${step} earlier each season he is kept` : ""}.`);
    out.push(c.undrafted.kind === "fixed" && c.undrafted.round != null ? `Waiver and free-agent pickups cost a ${ordinal(c.undrafted.round)}-round pick.` : "Waiver and free-agent pickups cost a last-round pick.");
    out.push(c.floor === "not_keepable" ? "A player whose cost would pass the first round cannot be kept." : c.floor === "round_one" ? "A player whose cost would pass the first round costs a first-round pick." : "A player whose cost would pass the first round costs a first-round pick and the team's next pick.");
  } else if (c.model === "flat_rounds") {
    out.push("Keepers cost the team's first picks, one round per keeper.");
  } else if (c.model === "forfeit_pick" && c.rounds.length) {
    out.push(`Each keeper forfeits a pick: the ${c.rounds.map(ordinal).join(", then the ")}.`);
  }
  const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
  const flat = r.raiseFlat > 0 ? money(r.raiseFlat) : null;
  const pct = r.raisePct > 0 ? `${r.raisePct}%` : null;
  const lastPrice = r.priceBasis === "last_price";
  if (r.inflation && r.inflation.length) {
    const inf = r.inflation;
    if (inf.length === 1) out.push(`Kept salaries rise ${inf[0]}% each year.`);
    else out.push(`Kept salaries rise ${inf.slice(0, -1).map((p, i) => `${p}% the ${["first", "second", "third", "fourth", "fifth", "sixth"][i] ?? ordinal(i + 1)} year kept`).join(", ")} and ${inf[inf.length - 1]}% after that.`);
    if (lastPrice) out.push(`Kept players cost last year's price plus that raise${flat ? (r.raiseFlatMode === "at_least" ? `, at least ${flat} more` : ` and ${flat}`) : ""}.`);
    else if (flat) out.push(r.raiseFlatMode === "at_least" ? `Every raise is at least ${flat}.` : `Kept salaries also rise ${flat} each year.`);
  } else if (lastPrice) {
    if (r.raiseFlatMode === "at_least" && flat && pct) out.push(`Kept players cost last year's price plus ${pct}, at least ${flat} more.`);
    else if (flat || pct) out.push(`Kept players cost last year's price plus ${[flat, pct].filter(Boolean).join(" and ")}.`);
    else out.push("Kept players cost last year's price.");
  } else if (pct || flat) {
    if (r.raiseFlatMode === "at_least" && flat && pct) out.push(`Kept players cost ${pct} more each year, at least ${flat} more.`);
    else out.push(`Kept players cost ${[flat, pct].filter(Boolean).join(" and ")} more each year.`);
  } else if (c.model === "none") {
    out.push("Kept players carry over at no cost.");
    // PD7: No Cost keepers take a snake draft's last picks (keepersFillLastPicks).
    if (keepersFillLastPicks(settings)) out.push(NO_COST_SNAKE_SENTENCE);
    else if (keepersUseDraftPicksAsked(settings)) out.push(NO_COST_NO_PICKS_SENTENCE);
  }
  const flatPickup = noCapPickupSalary(settings);
  if (lastPrice) out.push(flatPickup != null ? `Last year's price is the winning auction bid, or ${money(Math.max(r.priceMinimum, flatPickup))} for a pickup; players nobody paid for start at ${money(r.priceMinimum)}.` : `Last year's price is the winning auction bid, or the waiver bid for a pickup; players nobody paid for start at ${money(r.priceMinimum)}.`);
  if (seasonSalaryStays(settings)) out.push(SEASON_SALARY_SENTENCE);
  if (r.raiseRounding === "dollars" && hasKeeperRaise(r)) out.push("A raise is rounded to whole dollars and is at least $1.");
  out.push(...escalatorSentences(r.escalator, money));
  if (r.years.maxConsecutive != null) out.push(`Nobody is kept more than ${plural(r.years.maxConsecutive, "season")} in a row.`);
  if (r.years.maxTotal != null) out.push(`Nobody is kept more than ${plural(r.years.maxTotal, "season")} in all.`);
  if (r.prospectSpots) out.push(`${plural(r.prospectSpots, "keeper spot")} ${r.prospectSpots === 1 ? "is" : "are"} for prospects or rookies, so at most ${plural(Math.max(0, r.count - r.prospectSpots), "veteran")}.`);
  if (r.minorsFree) out.push("Players in a Minors spot are free to keep.");
  if (r.minorsExempt) out.push(MINORS_EXEMPT_SENTENCE);
  if (r.caps.pitchers != null) out.push(`At most ${plural(r.caps.pitchers, "pitcher")}.`);
  if (r.caps.hitters != null) out.push(`At most ${plural(r.caps.hitters, "hitter")}.`);
  if (r.caps.minors != null) out.push(`At most ${plural(r.caps.minors, "keeper")} from the Minors.`);
  return out;
}

/** The production escalator in plain sentences; empty when it is off. */
export function escalatorSentences(e: EscalatorSettings, money: (n: number) => string = (n) => `$${n}`): string[] {
  const out: string[] = [];
  const where = e.rankBy === "position" ? " at his position" : "";
  const tierPct = e.tierUnit === "percent";
  const add = (n: number) => (tierPct ? `${n}%` : money(n));
  if (e.tiers.length === 1) out.push(tierPct ? `A keeper who finished in the top ${e.tiers[0].top}${where} last season adds ${e.tiers[0].add}% of last season's salary.` : `A keeper who finished in the top ${e.tiers[0].top}${where} last season costs ${money(e.tiers[0].add)} more.`);
  else if (e.tiers.length > 1) out.push(`Keepers cost more after a big season${where}: ${e.tiers.map((t) => `top ${t.top} add ${add(t.add)}`).join(", ")}${tierPct ? " of last season's salary" : ""}.`);
  if (e.market != null) out.push(`A keeper's salary moves at least ${e.market}% of the way to what he earned last season.`);
  if (e.maxRaise != null && (e.tiers.length || e.market != null)) out.push(`No kept salary rises more than ${e.maxRaiseUnit === "percent" ? `${e.maxRaise}% of last season's salary` : money(e.maxRaise)} in one season, unless the yearly raise alone is more.`);
  const pctLimit = e.maxRaise != null && (e.tiers.length || e.market != null) && e.maxRaiseUnit === "percent";
  if ((e.tiers.length && tierPct) || pctLimit) out.push("A percent of salary is rounded to whole dollars and is at least $1.");
  return out;
}

/** The position a finish ranks him at: his first listed position, else hitter or pitcher (rankFinishes' posRank group). */
export const finishPosOf = (positions: readonly string[] | null | undefined, kind: "H" | "P"): string => String(positions?.[0] ?? (kind === "P" ? "P" : "H")).toUpperCase();

/**
 * Ranks for the escalator from one season of $ Earned (pure): `rank` across every
 * valued player, `posRank` among players sharing his first listed position
 * (no positions falls back to hitter or pitcher). Ties keep the input order.
 */
export function rankFinishes(values: { playerId: string; earned: number; kind: "H" | "P" }[], positions: Map<string, string[]> = new Map()): Map<string, PlayerFinish> {
  const out = new Map<string, PlayerFinish>();
  const sorted = values.filter((v) => Number.isFinite(v.earned)).map((v, i) => ({ ...v, i })).sort((a, b) => b.earned - a.earned || a.i - b.i);
  const seen = new Map<string, number>();
  sorted.forEach((v, idx) => {
    const pos = finishPosOf(positions.get(v.playerId), v.kind);
    const n = (seen.get(pos) ?? 0) + 1;
    seen.set(pos, n);
    out.set(v.playerId, { rank: idx + 1, posRank: n, earned: cents(v.earned) });
  });
  return out;
}

/** "5 per team, every season" or "3 to 5 per team, every season". */
export function keeperCountLine(settings: unknown): string {
  const r = resolveKeeperSettings(settings);
  if (r.count <= 0) return "Not set yet";
  return r.min > 0 && r.min < r.count ? `${r.min} to ${r.count} per team, every season` : `${r.count} per team, every season`;
}

// ── The keeper declaration sheet (Team tab, Keepers / Release Players), moved from client KeepersPanel.tsx on Nov 14
// 2026 so the iPhone app prints the same words. `mode` is keepersState's: "keep" declares up to a count, "release" (a
// dynasty salary league) keeps everyone unless unchecked.

export type KeeperSheetMode = "keep" | "release";

/** Beside a player added since the rollover: he keeps the salary he signed for, and only a drop releases him. */
export const KEEPER_SIGNED_NOTE = "Added this offseason. Drop him to release him.";
/** The button that unchecks every player worth less than his new salary, in a release. */
export const MARK_UNDER_WATER = "Mark Under Water for Release";

/** The keeper cut's state as the commissioner's tool reads it (server keeperCuts.keeperCutState). */
export interface KeeperCutWordsInput {
  kind: KeeperCutKind | null; deadline: string; cutSeason: number | null; cutAt: string | null; rostered: number; kept: number;
  /** The teams this lock would leave with no player though nobody saved keepers for them (teamsLockingEmpty); the confirm names them. */
  unsaved?: readonly Pick<KeeperLockTeam, "name" | "hasManager">[] | null;
}

/** The keeper deadline closes at the end of its day on the league clock (rollover.keepersState reads etEndOfDayMs). */
export const KEEPER_DEADLINE_TIME = "11:59 PM ET";
/** "Mon, Mar 1, 11:59 PM ET": the keeper deadline wherever a manager acts on it (KE8, Dec 4 2026). */
export const keeperDeadlineText = (iso: string, withYear = false): string => `${fmtIsoDay(iso, withYear)}, ${KEEPER_DEADLINE_TIME}`;
/** The day a cut ran, on the league clock: "Tue, Mar 2". The stored text when it does not parse. */
const cutDayText = (cutAt: string): string => {
  const ms = Date.parse(cutAt);
  return Number.isFinite(ms) ? fmtIsoDay(etDate(ms)) : String(cutAt).slice(0, 10);
};

/**
 * The commissioner's keeper cut tool in words (League Settings > Offseason, and the apps): its heading, the line under
 * it, the confirm before the lock and its button. Moved from the website's KeeperCutTool so the apps
 * print the same.
 */
export function keeperCutWords(st: KeeperCutWordsInput, season: number): { title: string; line: string; confirmLine: string; button: string } {
  const releases = st.kind === "releases";
  const done = st.cutSeason === season;
  const going = st.rostered - st.kept;
  const lockedLine = `Locked for ${st.cutSeason}${st.cutAt ? ` on ${cutDayText(st.cutAt)}` : ""}.`;
  const empties = lockEmptiesLine(st.unsaved ?? []);
  return releases
    ? {
      title: "Lock Salaries and Release Players",
      line: done ? `${lockedLine} Releases reopen for next season after the rollover.` : `Release deadline ${keeperDeadlineText(st.deadline)}. ${going} of ${st.rostered} rostered players are marked for release; every other player stays at his new salary. Lock them here at the deadline.`,
      confirmLine: `${going} players become free agents and every kept salary takes its raise. Sure?`,
      button: "Lock Salaries",
    }
    : {
      title: "Lock Keepers and Release the Rest",
      line: done ? `${lockedLine} Declarations reopen for next season after the rollover.` : `Deadline ${keeperDeadlineText(st.deadline)}. ${st.kept} of ${st.rostered} rostered players are flagged as keepers. They lock on their own the night after the deadline, or when the startup draft starts if that comes first; lock them here to do it sooner.`,
      confirmLine: `${empties ? `${empties} ` : ""}${going} players become free agents. Sure?`,
      button: "Lock Keepers",
    };
}

/**
 * The My Team keeper line once this season's keepers are locked (KE6, Dec 4 2026): the cut resets every flag, so the
 * line used to read "0 of 3 declared. Deadline has passed" for a team that kept three. `lockedKept` is the team's
 * roster until a draft or the season adds to it (rollover.keepersState); null after that, and the line goes away.
 * Null while keepers are not locked.
 */
export function keepersLockedWords(st: { locked?: boolean; lockedSeason?: number | null; lockedKept?: number | null }): { sentence: string; figure: string; meta: string } | null {
  if (!st.locked || st.lockedKept == null) return null;
  return { sentence: `Locked for ${st.lockedSeason ?? "the season"}: ${st.lockedKept} kept.`, figure: `${st.lockedKept} Kept`, meta: `Locked for ${st.lockedSeason ?? "the Season"}` };
}

/** The toast after the lock: "Keepers locked: 12 kept, 30 released", or that this season's cut already ran. */
export function keeperCutLockedLine(kind: KeeperCutKind | null, r: { already: boolean; kept: number; released: number }): string {
  const what = kind === "releases" ? "Salaries" : "Keepers";
  return r.already ? `${what} were already locked this season` : `${what} locked: ${r.kept} kept, ${r.released} released`;
}

/** Why keepers cannot be locked or declared in a league that drafted before its deadline (draftedBeforeKeepers). */
export const KEEPER_CUT_DRAFTED = "The season is open, so every rostered player stays. Keepers open for next season after the rollover.";

/** The confirm before Undo Keeper Cut. */
export const KEEPER_CUT_UNDO_CONFIRM = "Rosters, keeper flags, salaries and keeper costs go back to how they were before the cut. Sure?";

/** The sheet's title: "Release Players" or "Keep up to 3". */
export function keeperSheetTitle(mode: KeeperSheetMode, count: number): string {
  return mode === "release" ? "Release Players" : `Keep up to ${count}`;
}

/** The line above a release's list; null for a keeper count. */
export function keeperSheetIntro(mode: KeeperSheetMode, deadline: string): string | null {
  return mode === "release" ? `Every player stays at his new salary unless you release him by ${fmtIsoDay(deadline)}.` : null;
}

/** The line under the list: what happens to the rest and until when it can change. */
export function keeperSheetFooter(mode: KeeperSheetMode, deadline: string): string {
  return mode === "release"
    ? `Unchecked players become free agents at the deadline. You can change this until ${keeperDeadlineText(deadline)}.`
    : `Everyone else becomes a free agent when keepers lock. You can change this until ${keeperDeadlineText(deadline)}, or until the startup draft starts if that comes first.`;
}

/** The count over the list: "2 staying, 1 released" or "2 of 3". */
export function keeperSheetCount(mode: KeeperSheetMode, selected: number, players: number, count: number): string {
  return mode === "release" ? `${selected} staying, ${players - selected} released` : `${selected} of ${count}`;
}

/** The refusal when a keeper count is full. */
export const keeperLimitMessage = (count: number): string => `You can keep ${count}`;

/**
 * Whether the keeper sheet may tick one more player: a release keeps any number, and a player who keeps free
 * (a Minors player where the league says so, GET /keepers `free`) never uses a spot; anyone else needs one of `count`
 * left after the ticked players who are not free. The server's count (keeperRules.keeperCountOf) is the same.
 */
export function keeperSheetCanAdd(mode: KeeperSheetMode, players: readonly { playerId: string; free?: boolean }[], selected: ReadonlySet<string>, add: string, count: number): boolean {
  if (mode === "release") return true;
  if (players.some((p) => p.playerId === add && p.free === true)) return true;
  return keeperSheetCounted(players, selected) < count;
}

/** The ticked players who use a keeper spot: every one but those who keep free (GET /keepers `free`). */
export function keeperSheetCounted(players: readonly { playerId: string; free?: boolean }[], selected: ReadonlySet<string>): number {
  const free = new Set(players.filter((p) => p.free === true).map((p) => p.playerId));
  return Array.from(selected).filter((id) => !free.has(id)).length;
}

/** A saved keeper set against the league's count: the spots used, and the spots still open. A free keeper uses none. */
export function keeperSpots(players: readonly { playerId: string; free?: boolean; keeper?: boolean }[], count: number): { used: number; open: number } {
  const used = keeperSheetCounted(players, new Set(players.filter((p) => p.keeper === true).map((p) => p.playerId)));
  return { used, open: Math.max(0, count - used) };
}
