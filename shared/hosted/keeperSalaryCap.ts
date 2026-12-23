/**
 * The keeper engine's Team Salary Cap.
 * Hosted leagues no longer sign contracts: what a keeper costs and how that cost rises is his value, and an
 * optional team cap counts every rostered player's salary for the season. Pure: no I/O.
 *
 * settings.keepers carries it:
 *   costType       "none" | "pick" | "salary", the three cards on the Keepers step. Leagues saved before it
 *                  existed read it from their other keeper fields (keeperCostTypeOf).
 *   salaryCap      the optional team cap (salary mode only): the amount, what happens over it, the drop
 *                  penalty (a share of a kept player's salary this season, cleared when another team picks
 *                  him up), how much a Minors keeper counts, and the advanced pieces (floor, per-team
 *                  change, cap space in trades, unused room that carries over, IL relief).
 *   salarySource   where a salary comes from in a cap league: the auction price, a snake draft's Salary by
 *                  Draft Round table, and a pickup's FAAB bid (times a ratio, at least $1) or a flat salary.
 *   contracts      contract mode: off by default. With it on, a salary
 *                  league on the team cap signs players to 1 to `maxYears` year deals, and the deal, not a keeper
 *                  count, decides who stays (shared/hosted/contractMode.ts owns the contract facts). A salary starts at
 *                  the price paid and can rise at each rollover.
 *
 * The cap engine (shared/hosted/contracts.ts buildCapSheet, capEnforcement.ts, salaryCost.ts and the server
 * engines that call them) reads its section through capSectionOf, which builds the shape it always read from
 * these keeper settings. A league saved with the old settings.cap and no keepers.salaryCap reads that section
 * mapped onto these settings (resolveSalaryCap): its contract rules are gone.
 */
import { normalizeCapConfig, type CapConfig } from "../salaryCap/types";
import type { EnforcementSettings } from "./capEnforcement";
import type { DraftKind } from "./setup";
import { BEFORE_SEASON_STATES } from "./draftHub";
import { fieldAt, isObj, spreadOf } from "./jsonRead";

export type KeeperCostType = "none" | "pick" | "salary";
export const KEEPER_COST_TYPES: KeeperCostType[] = ["none", "pick", "salary"];

export type OverCapRule = "blocked" | "luxury_tax" | "shown";
export const OVER_CAP_RULES: OverCapRule[] = ["blocked", "luxury_tax", "shown"];
export const OVER_CAP_LABELS: Record<OverCapRule, string> = { blocked: "Blocked", luxury_tax: "Luxury tax", shown: "Shown only" };

export interface SalaryCapSettings {
  enabled: boolean;
  /** The cap per team, every season. */
  amount: number;
  overCap: OverCapRule;
  /** Luxury tax: percent of the overage, booked against next season. */
  luxuryTaxPct: number;
  /** Dropping a kept player: this percent of his salary counts this season (0 = free). Cleared when another team picks him up. */
  dropPct: number;
  /** A keeper in a Minors spot counts this percent of his salary. */
  minorsPct: number;
  /** Advanced: the least a team carries (0 = no floor). In season a team under it may not shed salary. */
  floor: number;
  /** Advanced: a standing change to one team's cap, by franchise id (negative for a penalty). */
  perTeam: Record<string, number>;
  /** Advanced: teams may trade cap space. */
  tradeSpace: boolean;
  /** Advanced: unused room carries into next season, up to `max` (null = all of it). */
  carryover: { enabled: boolean; max: number | null };
  /** Advanced: a player on the IL counts this percent less (100 = he does not count). */
  ilReliefPct: number;
  /**
   * The Active Roster Cap, or null when off: the most salary a team's active players may carry, checked
   * beside the team cap. Active is every player not in a reserve spot (IL, 60-Day IL, Minors, NA, Taxi), the players the
   * roster's active count holds, and each counts his full salary (IL relief and the Minors share are the team cap's only).
   * Left out where the league never set one, so a saved cap without it is written back as it was.
   */
  activeCap?: number | null;
}

export type PickupSalaryKind = "faab" | "flat";
export interface SalarySource {
  /** Snake drafts: the salary each round signs for. A round missing here uses defaultRoundSalary. */
  roundTable: Record<number, number>;
  pickup: PickupSalaryKind;
  /** faab: a winning bid signs for bid x ratio, at least $1. */
  faabRatio: number;
  /** flat: what every pickup signs for. */
  pickupSalary: number;
  /**
   * Salary Stays All Season (Fantrax's rule, Dec 5 2026): a pickup who was on a team earlier this season takes the
   * salary he had then, not the pickup salary. Off by default (seasonSalaryStays).
   */
  keepSeasonSalary: boolean;
}

// ── Contract mode ─────────────────────────────────────────

/**
 * Rookie deals (step 2, D7; rules v2, Nov 17 2026): every pick signs for $1 in his first season up, for 3 seasons. The cap
 * book reads a salary by round, so the scale is one entry and every later round takes it (contracts.rookieSalary).
 */
export const ROOKIE_DEAL_SALARY = 1;
export const ROOKIE_DEAL_YEARS = 3;
/** The Franchise Tag's price (step 2, D6): the top 5 salaries at his position, averaged, or 120% of his salary. */
export const TAG_TOP_N = 5;
export const TAG_RAISE_PCT = 20;

/** The lowest salary a contract league signs: what a free agent who cleared waivers is added at (rules v2, rule 9). */
export const CONTRACT_MIN_SALARY = 1;

/** What cutting a player under contract costs, as a percent of his salary for each season left (D4). */
export type CutPenaltyPct = 25 | 50 | 75 | 100;
export const CUT_PENALTY_PCTS: CutPenaltyPct[] = [25, 50, 75, 100];
/** The longest deal a league may set, and the default. */
export const CONTRACT_YEARS_MAX = 5;
export const CONTRACT_YEARS_DEFAULT = 3;
/**
 * Assigning years (rules v2, Nov 17 2026): a team has until the season's start or this many days after the auction is
 * complete, whichever comes first. The commissioner sets the days, 1 to 30.
 */
export const ASSIGN_YEARS_DAYS_DEFAULT = 7;
export const ASSIGN_YEARS_DAYS_MAX = 30;
/** The most deals of one length the commissioner may give each team (Contract Slots per Team). */
export const SLOT_COUNT_MAX = 15;
/** Deals of each length from 2 years up that a team may hold, where the commissioner set a count; a length left out is worked out from the league's size. */
export type SlotCounts = Record<number, number>;

// ── Step 2b switches: built in, each off by default, editable after creation ─────────

/**
 * Arbitration (Ottoneu style): in its own window after the Decision Window, teams raise the salaries of OTHER teams'
 * players. `allocation`: each team spreads a budget, at least `minPerTeam` and at most `maxPerTeam` on each other team;
 * `bid`: a bid is a new salary and spends only its raise; `commissioner`: the commissioner sets each raise.
 * shared/hosted/arbitration.ts owns the rules.
 */
export const ARBITRATION_MODES = ["off", "allocation", "bid", "commissioner"] as const;
export type ArbitrationMode = (typeof ARBITRATION_MODES)[number];
export interface ArbitrationSettings {
  mode: ArbitrationMode;
  /** Dollars each team spreads (allocation) or may raise in all (bid). */
  budgetPerTeam: number;
  /** Allocation: the least a team must put on each other team's players. */
  minPerTeam: number;
  /** Allocation: the most a team may put on one other team's players (0 = no limit). */
  maxPerTeam: number;
  /** The most one team may put on one player (0 = no limit). */
  maxPerPlayer: number;
  /** The largest raise, as a percent of his salary (0 = no limit). */
  raiseCapPct: number;
  /** The largest raise in dollars (0 = no limit). */
  raiseCapAmount: number;
  /**
   * Every-player-kept model only:
   * false keeps arbitration off players locked into contracts and off Franchise Tags, so only floating players and
   * rookie deals can be raised. Absent or true (the default) leaves every player open, as before, and is never written,
   * so a league that never touched it saves exactly what it did. The classic model reads past it.
   */
  lockedEligible?: boolean;
}
export const DEFAULT_ARBITRATION: ArbitrationSettings = { mode: "off", budgetPerTeam: 25, minPerTeam: 1, maxPerTeam: 3, maxPerPlayer: 0, raiseCapPct: 0, raiseCapAmount: 0 };

/**
 * Restricted free agency: a deal that runs out can be tendered; its team may match the auction's winning bid or take a pick.
 * Removed in rules v2: resolveContracts answers it off for every league whatever was saved. The shape
 * stays for leagues that saved it, old league log rows and the app API.
 */
export interface RfaSettings {
  enabled: boolean;
  /** The round of the pick a team takes when it does not match (one tender level). */
  compRound: number;
  /** How many deals each team may tender a season. */
  perTeam: number;
}
export const RFA_COMP_ROUND_MAX = 10;
export const RFA_PER_TEAM_MAX = 5;
export const DEFAULT_RFA: RfaSettings = { enabled: false, compRound: 2, perTeam: 1 };

/** Retained salary in trades: the sending team keeps up to `maxPct` of his salary for up to `seasons` (0 = the rest of his deal). */
export interface RetainedSettings {
  enabled: boolean;
  maxPct: number;
  seasons: number;
}
export const DEFAULT_RETAINED: RetainedSettings = { enabled: false, maxPct: 50, seasons: 0 };

// ── How a salary changes over a contract ─────────────────────────────────

/**
 * The contract types a league offers. `choice`: each team picks static or floating for a player when it gives him his
 * years; `floating`: every salary moves with what the player earns; `static`: every salary is set at signing and follows
 * a fixed yearly raise. A league saved before Dec 1 2026 never said, and reads as floating (the rules v2 escalator).
 */
export const CONTRACT_SALARY_TYPES = ["choice", "floating", "static"] as const;
export type ContractSalaryTypes = (typeof CONTRACT_SALARY_TYPES)[number];
/** How a floating salary moves at the rollover: `gap` by a share of what he out-earned it by; `value` to a percent of what he earned, when that is higher. */
export const FLOAT_RULES = ["gap", "value"] as const;
export type FloatRule = (typeof FLOAT_RULES)[number];
/** A floating salary when the player earns less than it: `holds` keeps it, `drops` lowers it by the same rule, never below the lowest salary. */
export const FLOAT_DOWNS = ["holds", "drops"] as const;
export type FloatDown = (typeof FLOAT_DOWNS)[number];
/** Whether teams give each player his years after the auction, or every contract runs the same length. */
export const YEARS_BY = ["team", "same"] as const;
export type YearsBy = (typeof YEARS_BY)[number];

/** The share a floating rule starts on when it is picked: half of the gap (the rules v2 escalator), or 80% of his value. */
export const FLOAT_SHARE_DEFAULT: Record<FloatRule, number> = { gap: 50, value: 80 };
export const STATIC_RAISE_DEFAULT = 10;
export const STATIC_RAISE_MAX = 50;
export const RAISE_LIMIT_MAX = 200;
export const ROOKIE_SALARY_MAX = 10;
/** A rookie deal rises by all of what he out-earned it by unless the commissioner says less. */
export const ROOKIE_SHARE_DEFAULT = 100;
/** A new contract league starts on Team's Choice. */
export const CONTRACT_SALARY_TYPES_STANDARD: ContractSalaryTypes = "choice";

/**
 * settings.keepers.contracts, the commissioner's contract knobs. `tags` is the Franchise Tag (step 2, on unless turned
 * off), `rookieDeals` the rookie deals, and `showValues` Frank's value beside each contract.
 */
export interface ContractSettings {
  enabled: boolean;
  /** The longest deal a team can sign at the auction, 1 to 5 years. */
  maxYears: number;
  /** Days after the auction is complete a team has to assign years (the season's start ends it sooner), 1 to 30. */
  assignYearsDays: number;
  /** The commissioner's count for a deal length (2 years to `maxYears`), 0 to 15; a length not listed is worked out (contractMode.contractSlotCounts). */
  slotCounts: SlotCounts;
  cutPenaltyPct: CutPenaltyPct;
  tags: boolean;
  rookieDeals: boolean;
  showValues: boolean;
  /** Step 2b (D13), each off by default: arbitration, cap loans and retained salary. */
  arbitration: ArbitrationSettings;
  /** Always off since rules v2. */
  rfa: RfaSettings;
  /** Cap space traded in season is a loan for this season only; it ends with the season. */
  capLoans: boolean;
  retained: RetainedSettings;
  /** Who picks a deal's years: each team after the auction (within its slots), or every contract the same length (`sameYears`). */
  yearsBy: YearsBy;
  /** The length of every contract when `yearsBy` is "same", 1 to 5. */
  sameYears: number;
  /** The contract types the league offers (Team's Choice, Floating or Static). */
  salaryTypes: ContractSalaryTypes;
  /** A static salary's raise each season, percent of last season's, rounded up to a whole dollar; 0 keeps it flat. */
  staticRaisePct: number;
  floatRule: FloatRule;
  /** The floating rule's share, 1 to 100 percent. */
  floatSharePct: number;
  floatDown: FloatDown;
  /** The most a floating salary may rise in one season, percent of his salary; null is no limit. */
  raiseLimitPct: number | null;
  /** Rookie deals: the salary every rookie draft pick signs for, the deal's length, and its floating share. */
  rookieSalary: number;
  rookieYears: number;
  rookieSharePct: number;
}

export const NO_CONTRACTS: ContractSettings = {
  enabled: false, maxYears: CONTRACT_YEARS_DEFAULT, assignYearsDays: ASSIGN_YEARS_DAYS_DEFAULT, slotCounts: {}, cutPenaltyPct: 50, tags: false, rookieDeals: false, showValues: true,
  arbitration: { ...DEFAULT_ARBITRATION }, rfa: { ...DEFAULT_RFA }, capLoans: false, retained: { ...DEFAULT_RETAINED },
  yearsBy: "team", sameYears: CONTRACT_YEARS_DEFAULT, salaryTypes: "floating", staticRaisePct: STATIC_RAISE_DEFAULT, floatRule: "gap", floatSharePct: FLOAT_SHARE_DEFAULT.gap, floatDown: "holds", raiseLimitPct: null,
  rookieSalary: ROOKIE_DEAL_SALARY, rookieYears: ROOKIE_DEAL_YEARS, rookieSharePct: ROOKIE_SHARE_DEFAULT,
};

const oneOf = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : d);

const intIn = (v: unknown, d: number, min: number, max: number): number => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : d; };

/** settings.keepers.contracts.arbitration with defaults (off when absent). */
export function resolveArbitrationSettings(a: unknown): ArbitrationSettings {
  if (!isObj(a)) return { ...DEFAULT_ARBITRATION };
  const d = DEFAULT_ARBITRATION;
  return {
    mode: (ARBITRATION_MODES as readonly unknown[]).includes(a.mode) ? (a.mode as typeof d.mode) : d.mode,
    budgetPerTeam: intIn(a.budgetPerTeam, d.budgetPerTeam, 1, 1000),
    minPerTeam: intIn(a.minPerTeam, d.minPerTeam, 0, 1000),
    maxPerTeam: intIn(a.maxPerTeam, d.maxPerTeam, 0, 1000),
    maxPerPlayer: intIn(a.maxPerPlayer, d.maxPerPlayer, 0, 1000),
    raiseCapPct: intIn(a.raiseCapPct, 0, 0, 1000),
    raiseCapAmount: intIn(a.raiseCapAmount, 0, 0, SALARY_CAP_MAX),
    ...(a.lockedEligible === false ? { lockedEligible: false } : {}),
  };
}

/** The commissioner's slot counts as saved: whole numbers 0 to 15 for lengths 2 to `maxYears`; anything else is left out (worked out). */
export function resolveSlotCounts(v: unknown, maxYears: number): SlotCounts {
  const out: SlotCounts = {};
  if (!isObj(v)) return out;
  for (let y = 2; y <= maxYears; y++) {
    const n = v[String(y)];
    if (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= SLOT_COUNT_MAX) out[y] = n;
  }
  return out;
}

/**
 * The knobs the every-player-kept model fixes (contractModelOf): a floating salary rises by a share of what he out-earned
 * it by, never drops and has no limit; each team picks which players to lock and for how long; both kinds are offered
 * (a lock is static, everyone else floats). Whatever the league saved for them is read past. Arbitration is the league's
 * own choice, off unless the commissioner turns it on.
 */
const KEPT_PINS: Pick<ContractSettings, "floatRule" | "floatDown" | "raiseLimitPct" | "yearsBy" | "salaryTypes"> = {
  floatRule: "gap", floatDown: "holds", raiseLimitPct: null, yearsBy: "team", salaryTypes: "choice",
};

/** settings.keepers.contracts with defaults filled (off when absent). */
export function resolveContracts(settings: unknown): ContractSettings {
  const c = fieldAt(settings, "keepers", "contracts");
  if (!isObj(c)) return { ...NO_CONTRACTS, slotCounts: {} };
  const years = Number(c.maxYears);
  const pct = Number(c.cutPenaltyPct) as CutPenaltyPct;
  const maxYears = Number.isInteger(years) && years >= 1 && years <= CONTRACT_YEARS_MAX ? years : CONTRACT_YEARS_DEFAULT;
  return {
    enabled: c.enabled === true,
    maxYears,
    assignYearsDays: intIn(c.assignYearsDays, ASSIGN_YEARS_DAYS_DEFAULT, 1, ASSIGN_YEARS_DAYS_MAX),
    slotCounts: resolveSlotCounts(c.slotCounts, maxYears),
    cutPenaltyPct: CUT_PENALTY_PCTS.includes(pct) ? pct : 50,
    // The Franchise Tag is on by default in a contract league (the Contract League Blueprint, D6).
    tags: c.tags !== false,
    // Rookie deals are how a contract league signs its drafted prospects, not a choice: a saved "off"
    // reads as on.
    rookieDeals: c.enabled === true,
    showValues: c.showValues !== false,
    // Step 2b (D13): every one off unless the commissioner turns it on.
    arbitration: resolveArbitrationSettings(c.arbitration),
    // Rules v2: no restricted free agency. A league that saved the switch on reads as off; its round and
    // count still read back, for the shapes that carry them.
    rfa: isObj(c.rfa) ? { enabled: false, compRound: intIn(c.rfa.compRound, DEFAULT_RFA.compRound, 1, RFA_COMP_ROUND_MAX), perTeam: intIn(c.rfa.perTeam, DEFAULT_RFA.perTeam, 1, RFA_PER_TEAM_MAX) } : { ...DEFAULT_RFA },
    capLoans: c.capLoans === true,
    retained: isObj(c.retained) ? { enabled: c.retained.enabled === true, maxPct: intIn(c.retained.maxPct, DEFAULT_RETAINED.maxPct, 1, 100), seasons: intIn(c.retained.seasons, DEFAULT_RETAINED.seasons, 0, CONTRACT_YEARS_MAX) } : { ...DEFAULT_RETAINED },
    // How salaries change. Each reads as the rules v2 escalator when the league never said: floating, half
    // of the gap, holds, no limit; rookie deals $1 for 3 years at all of the gap; teams pick the years.
    ...salaryRulesOf(c),
    // The share is the gap rule's, so a share left at the value rule's default reads as the gap rule's default.
    ...(c.model === "kept" ? { ...KEPT_PINS, floatSharePct: intIn(c.floatSharePct, FLOAT_SHARE_DEFAULT.gap, 1, 100) } : {}),
  };
}

/** The salary-change and rookie-deal knobs of settings.keepers.contracts, with the rules v2 defaults. */
function salaryRulesOf(c: Record<string, unknown>): Pick<ContractSettings, "yearsBy" | "sameYears" | "salaryTypes" | "staticRaisePct" | "floatRule" | "floatSharePct" | "floatDown" | "raiseLimitPct" | "rookieSalary" | "rookieYears" | "rookieSharePct"> {
  const floatRule = oneOf(FLOAT_RULES, c.floatRule, "gap");
  const limit = Number(c.raiseLimitPct);
  return {
    yearsBy: oneOf(YEARS_BY, c.yearsBy, "team"),
    sameYears: intIn(c.sameYears, CONTRACT_YEARS_DEFAULT, 1, CONTRACT_YEARS_MAX),
    salaryTypes: oneOf(CONTRACT_SALARY_TYPES, c.salaryTypes, "floating"),
    staticRaisePct: intIn(c.staticRaisePct, STATIC_RAISE_DEFAULT, 0, STATIC_RAISE_MAX),
    floatRule,
    floatSharePct: intIn(c.floatSharePct, FLOAT_SHARE_DEFAULT[floatRule], 1, 100),
    floatDown: oneOf(FLOAT_DOWNS, c.floatDown, "holds"),
    raiseLimitPct: c.raiseLimitPct != null && Number.isFinite(limit) && limit >= 1 ? Math.min(RAISE_LIMIT_MAX, Math.round(limit)) : null,
    rookieSalary: intIn(c.rookieSalary, ROOKIE_DEAL_SALARY, 1, ROOKIE_SALARY_MAX),
    rookieYears: intIn(c.rookieYears, ROOKIE_DEAL_YEARS, 1, CONTRACT_YEARS_MAX),
    rookieSharePct: intIn(c.rookieSharePct, ROOKIE_SHARE_DEFAULT, 1, 100),
  };
}

/** Arbitration runs in this league: contract mode with a mode other than off. */
export const arbitrationOn = (settings: unknown): boolean => contractModeOn(settings) && resolveContracts(settings).arbitration.mode !== "off";
/** Restricted free agency runs in this league: never, since rules v2 (resolveContracts answers the switch off). Its engine and the app's shapes still ask. */
export const rfaOn = (settings: unknown): boolean => contractModeOn(settings) && resolveContracts(settings).rfa.enabled;
/** Cap space traded in season is a one-season loan in this league (contract mode with the switch on). */
export const capLoansOn = (settings: unknown): boolean => contractModeOn(settings) && resolveContracts(settings).capLoans;
/** Retained salary in trades is allowed in this league (contract mode with the switch on). */
export const retainedOn = (settings: unknown): boolean => contractModeOn(settings) && resolveContracts(settings).retained.enabled;

// ── The Free-Agent Auction's format ────────────────────────────────────
/**
 * settings.keepers.contracts.faAuction: how a contract league runs its yearly Free-Agent Auction. A new contract league
 * starts on Live; a league that never said reads as Blind
 * Daily, the default it was created under, so no running league changes format. The startup auction is always live. The rules are shared/hosted/blindAuction.ts. It can change
 * after the league is created, so it rides with the other contract knobs through keepContractMode.
 */
export const FA_AUCTION_MODES = ["blind", "live"] as const;
export type FaAuctionMode = (typeof FA_AUCTION_MODES)[number];
export const FA_AUCTION_DEFAULT: FaAuctionMode = "blind";
/** The format a new contract league is created with (written into its settings by keepersWithContractMode). */
export const FA_AUCTION_NEW_LEAGUE: FaAuctionMode = "live";
export const faAuctionModeOf = (settings: unknown): FaAuctionMode => (fieldAt(settings, "keepers", "contracts", "faAuction") === "live" ? "live" : FA_AUCTION_DEFAULT);
export const validateFaAuctionMode = (v: unknown): string | null => (v == null || (FA_AUCTION_MODES as readonly unknown[]).includes(v) ? null : "Free-Agent Auction must be Blind Daily or Live.");

// ── The contract model ───────────────────────────────────────────────────────────
/**
 * settings.keepers.contracts.model: which set of contract rules the league plays under.
 * Every player is kept from season to season until his team cuts him; he floats (his salary rises by a share of what he
 * out-earned it by and never drops, and he is free to cut) unless his team locks him into a 2 to 5 year contract from
 * its slots (a set salary with a set raise; cutting him costs dead money). "classic" is the rules before it, where every
 * player signs a contract of set years. A league that never said reads as classic, so no running league changes rules.
 * Chosen when the league is created and never changed after, like Contract Mode itself (keepContractMode).
 */
export const CONTRACT_MODELS = ["classic", "kept"] as const;
export type ContractModel = (typeof CONTRACT_MODELS)[number];
/**
 * What a new contract league starts on: the every-player-kept model, contracts of
 * up to 5 years, and slots for 1 five-year, 2 four-year, 3 three-year and 4 two-year contracts per team.
 */
export const KEPT_NEW_LEAGUE = { model: "kept" as const, maxYears: 5, slotCounts: { 5: 1, 4: 2, 3: 3, 2: 4 } as SlotCounts };
export const contractModelOf = (settings: unknown): ContractModel => (fieldAt(settings, "keepers", "contracts", "model") === "kept" ? "kept" : "classic");
/** A contract league on the every-player-kept rules (contractModelOf). */
export const keptModel = (settings: unknown): boolean => contractModeOn(settings) && contractModelOf(settings) === "kept";
export const validateContractModel = (v: unknown): string | null => (v == null || (CONTRACT_MODELS as readonly unknown[]).includes(v) ? null : "contracts.model must be classic or kept");

/**
 * Contract mode is on: the commissioner turned it on in a league whose keepers cost a salary. The one gate every
 * contract rule reads; a league without it runs the keeper engine exactly as before.
 */
export function contractModeOn(settings: unknown): boolean {
  return resolveContracts(settings).enabled && keeperCostTypeOf(settings) === "salary";
}

/**
 * Where a waiver bid's money comes from: "faab", a season
 * budget of its own, or "cap_room", the same dollars the team's salaries use, so one pool pays for the players it holds
 * and the free agents it bids on. Stored as settings.faab.from; absent is "faab", so a league saved before keeps its budget.
 */
export type WaiverBidSource = "faab" | "cap_room";
export const WAIVER_BID_SOURCES: readonly WaiverBidSource[] = ["cap_room", "faab"];
export const WAIVER_BID_SOURCE_LABELS: Record<WaiverBidSource, string> = { cap_room: "Cap Room", faab: "Separate FAAB" };
/** A new league that may choose starts on cap room. */
export const NEW_LEAGUE_BID_SOURCE: WaiverBidSource = "cap_room";

/**
 * The league may choose where its bids come from: its keepers cost a salary under a Team Salary Cap, and it is not a
 * contract league (a contract league always bids from cap room, the Nov 17 2026 rules).
 */
export function waiverBidSourceOffered(settings: unknown): boolean {
  return !contractModeOn(settings) && keeperCostTypeOf(settings) === "salary" && salaryCapOn(settings);
}

/** The league's waiver bids come out of cap room: every contract league, and a salary-cap league that chose it. */
export function waiverBidsFromCapRoom(settings: unknown): boolean {
  return contractModeOn(settings) || (waiverBidSourceOffered(settings) && fieldAt(settings, "faab", "from") === "cap_room");
}

/** The refusals where bids come from cap room: there is no separate waiver budget to adjust or to trade. */
export const NO_WAIVER_BUDGET = {
  adjust: "This league has no waiver budget to adjust. A waiver bid comes out of the team's cap room.",
  trade: "This league has no waiver budget to trade. A waiver bid comes out of the team's cap room.",
} as const;

/** settings.faab.from as a request sends it, or null when it is fine. */
export const validateWaiverBidSource = (v: unknown): string | null => (v == null || (WAIVER_BID_SOURCES as readonly unknown[]).includes(v) ? null : "Waiver Bids From must be Cap Room or Separate FAAB.");

/**
 * Waiver Bids From changes only before the season starts: before the draft or in the offseason (the league states
 * Copies of Each Player may change in), since teams plan their money around it. Null when it may change.
 */
export const WAIVER_BID_SOURCE_LOCK = "Waiver Bids From can change only before the season starts or in the offseason.";
/** A cap or keeper change that would move the league's bids between cap room and FAAB mid-season. */
export const WAIVER_BID_SOURCE_FLIP_LOCK = "This league's waiver bids come out of cap room, so the Team Salary Cap and the keeper cost can change only before the season starts or in the offseason.";
export const waiverBidSourceLock = (state: string | null | undefined): string | null => (BEFORE_SEASON_STATES.has(String(state)) ? null : WAIVER_BID_SOURCE_LOCK);
/**
 * A save that moves the league's bids between cap room and FAAB while the season is under way, or null (Claude Review
 * on #4214): the stored choice changing, or a cap or keeper cost change that flips the gate (turning the cap off would
 * hand every team a fresh FAAB budget mid-season). `prev` and `next` are whole settings.
 */
export function waiverBidSourceSaveProblem(state: string | null | undefined, prev: unknown, next: unknown): string | null {
  if (BEFORE_SEASON_STATES.has(String(state))) return null;
  if ((fieldAt(prev, "faab", "from") === "cap_room") !== (fieldAt(next, "faab", "from") === "cap_room")) return WAIVER_BID_SOURCE_LOCK;
  return waiverBidsFromCapRoom(prev) !== waiverBidsFromCapRoom(next) ? WAIVER_BID_SOURCE_FLIP_LOCK : null;
}

/**
 * Contract Mode is chosen when a league is created, as the setup wizard's Contract league type, and never changes after: League Settings shows it read-only, the app's settings catalog locks it, and every settings save keeps the
 * league's stored value (keepContractMode). A league with players already on its rosters never becomes a contract league,
 * so no roster turns into one-year deals; an imported league is never one (withoutContractMode).
 */
export const CONTRACT_MODE_LOCK_TEXT = {
  on: "This league was created as a contract league. Contract Mode stays on for the life of the league.",
  off: "Contract Mode is chosen when a league is created. This league was created without it, so it stays off.",
} as const;

/** The read-only line for a league's Contract Mode. */
export const contractModeLockText = (settings: unknown): string => (resolveContracts(settings).enabled ? CONTRACT_MODE_LOCK_TEXT.on : CONTRACT_MODE_LOCK_TEXT.off);

/**
 * settings.keepers with Contract Mode turned on (moved here from the Keepers editor's switch, Nov 18 2026, so the
 * setup wizard's Contract league type starts on exactly what the switch wrote). Contract Mode needs the team salary
 * cap and no keeper count (contractModeProblem), so both are set with it: the cap on, sized to the auction `budget`
 * when the league has none saved, and the count, the minimum and the prospect spots at 0. Rookie Deals come on with it
 * and are not a choice. So does the Franchise Tag
 *: resolveContracts reads a contract league that never said as tagged
 * (the Contract League Blueprint, D6), and before this the switch wrote the tag off only because it copied what a league
 * with no contracts reads as. A league that already holds a tag choice keeps it. Every other contract knob is written as
 * resolveContracts reads the league before the switch, so nothing changes under it.
 */
export function keepersWithContractMode(k: unknown, budget: number) {
  const cur = isObj(k) ? k : {};
  const cs = resolveContracts({ keepers: cur });
  const sc = resolveSalaryCap({ keepers: cur });
  const on = {
    contracts: { ...cs, ...spreadOf(cur.contracts), enabled: true, rookieDeals: true, tags: fieldAt(cur.contracts, "tags") ?? true, salaryTypes: fieldAt(cur.contracts, "salaryTypes") ?? CONTRACT_SALARY_TYPES_STANDARD, faAuction: fieldAt(cur.contracts, "faAuction") ?? FA_AUCTION_NEW_LEAGUE },
    count: 0, min: 0, prospectSpots: 0,
    salaryCap: { ...sc, ...spreadOf(cur.salaryCap), enabled: true, ...(!cur.salaryCap ? { amount: budget } : {}) },
  };
  // The league's other keeper settings ride along untyped; the keys the switch writes are the typed ones.
  return { ...cur, ...on } as Record<string, unknown> & typeof on;
}

/**
 * A settings save never turns Contract Mode on or off: `next`'s keepers.contracts.enabled is put back to
 * the one the league holds in `prev` (stored, or missing = off), whatever the save sent. The other contract knobs (longest
 * deal, cut penalty, values) stay the commissioner's to change. Only touches `next.contracts` when the save sends it or
 * the league holds it.
 */
export function keepContractMode<T extends object | null | undefined>(prev: unknown, next: T): T {
  if (!next || typeof next !== "object") return next;
  const held = fieldAt(prev, "contracts");
  const stored = isObj(held) ? held.enabled : undefined;
  const nextContracts = (next as Record<string, unknown>).contracts;
  const sent = isObj(nextContracts) ? nextContracts : null;
  if (!sent && stored !== true) return next;
  const contracts: Record<string, unknown> = { ...spreadOf(sent ?? held) };
  // Back to exactly what the league holds: on, off, or (never set) left out, which reads as off.
  if (stored === true || stored === false) contracts.enabled = stored;
  else delete contracts.enabled;
  // The contract model is the league's for life too: back to the one it holds (kept, or left out = classic).
  if (isObj(held) && held.model === "kept") contracts.model = "kept";
  else delete contracts.model;
  if (!Object.keys(contracts).length && !isObj(held)) { const { contracts: _dropped, ...rest } = next as Record<string, unknown>; return rest as T; }
  return { ...next, contracts } as T;
}

/** A league built from another site's league (an import) is never a contract league: its keepers section without Contract Mode. */
export function withoutContractMode<T extends object>(settings: T): T {
  const k = fieldAt(settings, "keepers");
  if (!isObj(k) || !isObj(k.contracts) || k.contracts.enabled !== true) return settings;
  return { ...settings, keepers: { ...k, contracts: { ...k.contracts, enabled: false } } } as T;
}

export function validateContracts(v: unknown): string | null {
  if (v == null) return null;
  if (!isObj(v)) return "contracts must be an object";
  for (const k of ["enabled", "tags", "rookieDeals", "showValues"] as const) if (v[k] != null && typeof v[k] !== "boolean") return `contracts.${k} must be true or false`;
  if (v.maxYears != null && !(Number.isInteger(v.maxYears) && (v.maxYears as number) >= 1 && (v.maxYears as number) <= CONTRACT_YEARS_MAX)) return `Longest Contract must be 1 to ${CONTRACT_YEARS_MAX} years.`;
  if (v.cutPenaltyPct != null && !(CUT_PENALTY_PCTS as readonly unknown[]).includes(v.cutPenaltyPct)) return "Cut Penalty must be 25, 50, 75 or 100 percent.";
  if (v.assignYearsDays != null && !wholeIn(v.assignYearsDays, 1, ASSIGN_YEARS_DAYS_MAX)) return `Days to Assign Years must be 1 to ${ASSIGN_YEARS_DAYS_MAX}.`;
  if (v.slotCounts != null) {
    if (!isObj(v.slotCounts)) return "contracts.slotCounts must map deal lengths to counts";
    for (const [k, n] of Object.entries(v.slotCounts)) {
      if (!wholeIn(Number(k), 2, CONTRACT_YEARS_MAX)) return `Contract Slots per Team are set for 2-year to ${CONTRACT_YEARS_MAX}-year deals.`;
      // Blank (null) is the worked-out count.
      if (n != null && !wholeIn(n, 0, SLOT_COUNT_MAX)) return `Contract Slots per Team must be 0 to ${SLOT_COUNT_MAX} for each deal length, or blank.`;
    }
  }
  if (v.capLoans != null && typeof v.capLoans !== "boolean") return "contracts.capLoans must be true or false";
  const salary = validateSalaryRules(v); if (salary) return salary;
  const faAuction = validateFaAuctionMode(v.faAuction); if (faAuction) return faAuction;
  const model = validateContractModel(v.model); if (model) return model;
  return validateArbitrationSettings(v.arbitration) ?? validateRfaSettings(v.rfa) ?? validateRetainedSettings(v.retained);
}

const wholeIn = (v: unknown, min: number, max: number): boolean => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** The salary-change and rookie-deal knobs, each optional. */
function validateSalaryRules(v: Record<string, unknown>): string | null {
  const pick = (k: string, list: readonly string[], msg: string) => (v[k] != null && !(list as readonly unknown[]).includes(v[k]) ? msg : null);
  return pick("yearsBy", YEARS_BY, "Who Picks the Years must be each team or the same length for every contract.")
    ?? (v.sameYears != null && !wholeIn(v.sameYears, 1, CONTRACT_YEARS_MAX) ? `Every Contract Runs must be 1 to ${CONTRACT_YEARS_MAX} years.` : null)
    ?? pick("salaryTypes", CONTRACT_SALARY_TYPES, "Contract Types must be Team's Choice, Floating or Static.")
    ?? (v.staticRaisePct != null && !wholeIn(v.staticRaisePct, 0, STATIC_RAISE_MAX) ? `Static Salary raise must be 0 to ${STATIC_RAISE_MAX}%.` : null)
    ?? pick("floatRule", FLOAT_RULES, "Floating Salary must move by a share of what he out-earns or a percent of what he earned.")
    ?? (v.floatSharePct != null && !wholeIn(v.floatSharePct, 1, 100) ? "The floating share must be 1 to 100%." : null)
    ?? pick("floatDown", FLOAT_DOWNS, "When He Earns Less must be Salary Holds or Salary Drops.")
    ?? (v.raiseLimitPct != null && !wholeIn(v.raiseLimitPct, 1, RAISE_LIMIT_MAX) ? `Largest Raise in a Season must be 1 to ${RAISE_LIMIT_MAX}%, or no limit.` : null)
    ?? (v.rookieSalary != null && !wholeIn(v.rookieSalary, 1, ROOKIE_SALARY_MAX) ? `Rookie Salary must be $1 to $${ROOKIE_SALARY_MAX}.` : null)
    ?? (v.rookieYears != null && !wholeIn(v.rookieYears, 1, CONTRACT_YEARS_MAX) ? `Rookie Deal Length must be 1 to ${CONTRACT_YEARS_MAX} years.` : null)
    ?? (v.rookieSharePct != null && !wholeIn(v.rookieSharePct, 1, 100) ? "Rookie Raises must be 1 to 100%." : null);
}

export function validateArbitrationSettings(v: unknown): string | null {
  if (v == null) return null;
  if (!isObj(v)) return "contracts.arbitration must be an object";
  if (v.mode != null && !(ARBITRATION_MODES as readonly unknown[]).includes(v.mode)) return "Arbitration must be off, allocation, bids or set by the commissioner.";
  if (v.budgetPerTeam != null && !wholeIn(v.budgetPerTeam, 1, 1000)) return "Arbitration Budget must be $1 to $1,000.";
  for (const [k, label] of [["minPerTeam", "Least per Team"], ["maxPerTeam", "Most per Team"], ["maxPerPlayer", "Most per Player"], ["raiseCapPct", "Raise Limit"]] as const) {
    if (v[k] != null && !wholeIn(v[k], 0, 1000)) return `${label} must be a whole number from 0 to 1,000.`;
  }
  if (v.raiseCapAmount != null && !wholeIn(v.raiseCapAmount, 0, SALARY_CAP_MAX)) return "Raise Limit must be $0 or more.";
  if (v.lockedEligible != null && typeof v.lockedEligible !== "boolean") return "contracts.arbitration.lockedEligible must be true or false";
  const min = Number(v.minPerTeam ?? DEFAULT_ARBITRATION.minPerTeam), max = Number(v.maxPerTeam ?? DEFAULT_ARBITRATION.maxPerTeam);
  if (max > 0 && min > max) return "Least per Team cannot be more than Most per Team.";
  if (min > Number(v.budgetPerTeam ?? DEFAULT_ARBITRATION.budgetPerTeam)) return "Least per Team cannot be more than the budget.";
  return null;
}

export function validateRfaSettings(v: unknown): string | null {
  if (v == null) return null;
  if (!isObj(v)) return "contracts.rfa must be an object";
  if (v.enabled != null && typeof v.enabled !== "boolean") return "contracts.rfa.enabled must be true or false";
  if (v.compRound != null && !wholeIn(v.compRound, 1, RFA_COMP_ROUND_MAX)) return `Compensation Pick must be round 1 to ${RFA_COMP_ROUND_MAX}.`;
  if (v.perTeam != null && !wholeIn(v.perTeam, 1, RFA_PER_TEAM_MAX)) return `Tenders per Team must be 1 to ${RFA_PER_TEAM_MAX}.`;
  return null;
}

export function validateRetainedSettings(v: unknown): string | null {
  if (v == null) return null;
  if (!isObj(v)) return "contracts.retained must be an object";
  if (v.enabled != null && typeof v.enabled !== "boolean") return "contracts.retained.enabled must be true or false";
  if (v.maxPct != null && !wholeIn(v.maxPct, 1, 100)) return "Most Salary Kept must be 1 to 100 percent.";
  if (v.seasons != null && !wholeIn(v.seasons, 0, CONTRACT_YEARS_MAX)) return `Seasons Kept must be 0 (the rest of his deal) to ${CONTRACT_YEARS_MAX}.`;
  return null;
}

const SAL_MAX = 100_000;
export const SALARY_CAP_MAX = 100_000;

export const NO_SALARY_CAP: SalaryCapSettings = { enabled: false, amount: 260, overCap: "blocked", luxuryTaxPct: 100, dropPct: 50, minorsPct: 0, floor: 0, perTeam: {}, tradeSpace: true, carryover: { enabled: false, max: null }, ilReliefPct: 0 };
export const DEFAULT_SALARY_SOURCE: SalarySource = { roundTable: {}, pickup: "faab", faabRatio: 1, pickupSalary: 1, keepSeasonSalary: false };

/** The cap a new salary-keeper league starts with (on, sized to the auction budget). */
export function salaryCapDefaults(budget: number): SalaryCapSettings {
  const amount = Number.isFinite(Number(budget)) && Number(budget) > 0 ? Math.round(Number(budget)) : 260;
  return { ...NO_SALARY_CAP, perTeam: {}, carryover: { enabled: false, max: null }, enabled: true, amount };
}

const num = (v: unknown, d: number, min: number, max: number) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : d; };

/** What keeping a player costs. An explicit keepers.costType wins; older leagues read it from their other keeper fields. */
export function keeperCostTypeOf(settings: unknown): KeeperCostType {
  const k = spreadOf(fieldAt(settings, "keepers"));
  if ((KEEPER_COST_TYPES as readonly unknown[]).includes(k.costType)) return k.costType as KeeperCostType;
  const model = fieldAt(k.cost, "model");
  if (model === "draft_round" || model === "flat_rounds" || model === "forfeit_pick") return "pick";
  const esc = k.escalator;
  const raises = Number(k.raisePct) > 0 || Number(k.raiseFlat) > 0 || (Array.isArray(k.inflation) && k.inflation.length > 0) || (isObj(esc) && ((Array.isArray(esc.tiers) && esc.tiers.length > 0) || esc.market != null));
  if (k.priceBasis === "last_price" || raises || fieldAt(k.salaryCap, "enabled") === true || fieldAt(settings, "cap", "enabled") === true) return "salary";
  return "none";
}

/** The old settings.cap section as keeper-engine cap settings (old saved JSON still reads). */
function fromLegacyCap(cap: unknown): SalaryCapSettings {
  if (!isObj(cap)) return { ...NO_SALARY_CAP };
  const c = normalizeCapConfig({ ...cap, capAmount: cap.capAmount ?? cap.total ?? 260 });
  const mode = fieldAt(cap.enforcement, "mode");
  return {
    enabled: cap.enabled === true,
    amount: c.capAmount,
    overCap: mode === "soft" ? "luxury_tax" : mode === "none" ? "shown" : "blocked",
    luxuryTaxPct: num(fieldAt(cap.enforcement, "luxuryTaxPct"), 100, 0, 1000),
    dropPct: c.deadCap.enabled ? num(c.deadCap.currentYearPct, 0, 0, 100) : 0,
    minorsPct: c.taxi.countsAgainstCap ? num(100 - c.taxi.discountPct, 100, 0, 100) : 0,
    floor: num(c.capFloor, 0, 0, SAL_MAX),
    perTeam: numberMap(cap.perTeam),
    tradeSpace: true,
    carryover: { enabled: c.rollover.enabled, max: c.rollover.maxAmount },
    ilReliefPct: c.irRelief.type === "full" ? 100 : c.irRelief.type === "percent" ? num(c.irRelief.value, 0, 0, 100) : 0,
  };
}

function numberMap(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(v)) return out;
  for (const [k, n] of Object.entries(v)) if (k && typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return out;
}

/** settings.keepers.salaryCap with defaults filled; without it, the old settings.cap mapped; else off. */
export function resolveSalaryCap(settings: unknown): SalaryCapSettings {
  const sc = fieldAt(settings, "keepers", "salaryCap");
  if (!isObj(sc)) return fieldAt(settings, "cap", "enabled") === true ? fromLegacyCap(fieldAt(settings, "cap")) : { ...NO_SALARY_CAP, perTeam: {}, carryover: { enabled: false, max: null } };
  const d = NO_SALARY_CAP;
  const carryMax = fieldAt(sc.carryover, "max");
  return {
    enabled: sc.enabled === true,
    amount: num(sc.amount, d.amount, 1, SALARY_CAP_MAX),
    overCap: (OVER_CAP_RULES as readonly unknown[]).includes(sc.overCap) ? (sc.overCap as OverCapRule) : d.overCap,
    luxuryTaxPct: num(sc.luxuryTaxPct, d.luxuryTaxPct, 0, 1000),
    dropPct: num(sc.dropPct, d.dropPct, 0, 100),
    minorsPct: num(sc.minorsPct, d.minorsPct, 0, 100),
    floor: num(sc.floor, 0, 0, SALARY_CAP_MAX),
    perTeam: numberMap(sc.perTeam),
    tradeSpace: sc.tradeSpace !== false,
    carryover: { enabled: fieldAt(sc.carryover, "enabled") === true, max: carryMax == null || carryMax === "" ? null : num(carryMax, 0, 0, SALARY_CAP_MAX) },
    ilReliefPct: num(sc.ilReliefPct, 0, 0, 100),
    ...(activeCapOf(sc.activeCap) != null ? { activeCap: activeCapOf(sc.activeCap) } : {}),
  };
}

/** A saved Active Roster Cap: a whole amount from $1, or null (blank or 0 turns it off). */
function activeCapOf(v: unknown): number | null {
  const n = Number(v);
  return v == null || v === "" || !Number.isFinite(n) || n < 1 ? null : Math.min(SALARY_CAP_MAX, Math.round(n));
}

/** The league's Active Roster Cap in dollars, or null: off, or no team salary cap for it to sit beside. */
export function activeRosterCapOf(settings: unknown): number | null {
  const sc = resolveSalaryCap(settings);
  return sc.enabled ? sc.activeCap ?? null : null;
}

/** The cap is on: the league keeps players for a salary and saved the cap on (or an old settings.cap league). */
export function salaryCapOn(settings: unknown): boolean {
  return resolveSalaryCap(settings).enabled;
}

/** settings.keepers.salarySource with defaults; without it, the old settings.cap salary fields. */
export function resolveSalarySource(settings: unknown): SalarySource {
  const src = fieldAt(settings, "keepers", "salarySource");
  const legacy = fieldAt(settings, "keepers", "salaryCap") == null ? fieldAt(settings, "cap") : null;
  const table: Record<number, number> = {};
  const srcTable = fieldAt(src, "roundTable"), legacyTable = fieldAt(legacy, "roundTable");
  const rawTable = isObj(srcTable) ? srcTable : isObj(legacyTable) ? legacyTable : {};
  for (const [k, v] of Object.entries(rawTable)) { const r = Number(k), s = Number(v); if (Number.isInteger(r) && r >= 1 && r <= 60 && Number.isFinite(s) && s >= 0) table[r] = s; }
  if (isObj(src)) {
    return { roundTable: table, pickup: src.pickup === "flat" ? "flat" : "faab", faabRatio: num(src.faabRatio, 1, 0.01, 100), pickupSalary: num(src.pickupSalary, 1, 0, SAL_MAX), keepSeasonSalary: src.keepSeasonSalary === true };
  }
  if (isObj(legacy)) {
    const ratio = Number(legacy.faabRatio);
    const faab = legacy.salarySource === "faab" || (Number.isFinite(ratio) && ratio > 0);
    return { roundTable: table, pickup: faab ? "faab" : "flat", faabRatio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1, pickupSalary: num(legacy.undraftedSalary ?? legacy.draftSalary, 1, 0, SAL_MAX), keepSeasonSalary: false };
  }
  return { ...DEFAULT_SALARY_SOURCE, roundTable: table };
}

/**
 * The salary a snake round signs for when the league has not priced it: a curve that fits a $260 cap (round 1 $45,
 * round 2 $38 ... rounds 6 to 10 $12, rounds 11 to 23 $2, later rounds $1), scaled to the league's cap. A 23-round
 * draft spends $251 and a 31-round one $259, so a full snake draft never finishes over a blocked cap. Whole dollars, at least $1.
 */
const ROUND_CURVE = [45, 38, 32, 27, 23];
export function defaultRoundSalary(round: number, budget = 260): number {
  const base = round >= 1 && round <= 5 ? ROUND_CURVE[round - 1] : round <= 10 ? 12 : round <= 23 ? 2 : 1;
  return Math.max(1, Math.round(base * Math.max(1, Number(budget) || 260) / 260));
}

/** A snake round's salary: the league's table, else the default curve for its cap. */
export function roundSalaryFor(settings: unknown, round: number): number {
  const t = resolveSalarySource(settings).roundTable;
  return t[round] != null ? t[round] : defaultRoundSalary(round, resolveSalaryCap(settings).amount);
}

/** A pickup's salary in a cap league: the bid times the ratio (at least $1), or the flat pickup salary. */
export function pickupSalaryFor(settings: unknown, bid: number | null | undefined): number {
  const src = resolveSalarySource(settings);
  // Bids from cap room: the winning bid is his salary, dollar for dollar, as in a contract league.
  const capBids = waiverBidsFromCapRoom(settings);
  if (!capBids && src.pickup === "flat") return src.pickupSalary;
  const b = bid != null && Number.isFinite(Number(bid)) ? Number(bid) : 0;
  return Math.max(1, Math.round(b * (capBids ? 1 : src.faabRatio)));
}

/** How much of a salary counts against the cap: a Minors keeper counts minorsPct of it. Whole dollars. */
export function keptSalaryCounts(salary: number, minors: boolean, sc: Pick<SalaryCapSettings, "minorsPct">): number {
  const s = Math.max(0, Number(salary) || 0);
  return minors ? Math.round(s * sc.minorsPct / 100) : s;
}

export function validateSalaryCap(v: unknown): string | null {
  if (v == null) return null;
  if (!isObj(v)) return "salaryCap must be an object";
  if (v.enabled != null && typeof v.enabled !== "boolean") return "salaryCap.enabled must be true or false";
  if (v.amount != null && !(typeof v.amount === "number" && Number.isFinite(v.amount) && v.amount >= 1 && v.amount <= SALARY_CAP_MAX)) return `Team Salary Cap must be from $1 to $${SALARY_CAP_MAX.toLocaleString("en-US")}.`;
  if (v.overCap != null && !(OVER_CAP_RULES as readonly unknown[]).includes(v.overCap)) return "salaryCap.overCap must be blocked, luxury_tax or shown";
  if (v.luxuryTaxPct != null && !(typeof v.luxuryTaxPct === "number" && v.luxuryTaxPct >= 0 && v.luxuryTaxPct <= 1000)) return "Luxury Tax must be 0 to 1000 percent";
  for (const [k, label] of [["dropPct", "Dropping a Kept Player"], ["minorsPct", "Minors Salary Counts"], ["ilReliefPct", "IL Relief"]] as const) {
    if (v[k] != null && !(typeof v[k] === "number" && Number.isFinite(v[k]) && v[k] >= 0 && v[k] <= 100)) return `${label} must be 0 to 100 percent`;
  }
  if (v.floor != null && !(typeof v.floor === "number" && Number.isFinite(v.floor) && v.floor >= 0 && v.floor <= SALARY_CAP_MAX)) return "Cap Floor must be $0 or more.";
  if (v.floor != null && v.amount != null && v.floor > v.amount) return "Cap Floor cannot be above the Team Salary Cap.";
  if (v.activeCap != null && v.activeCap !== 0 && !(typeof v.activeCap === "number" && Number.isFinite(v.activeCap) && v.activeCap >= 1 && v.activeCap <= SALARY_CAP_MAX)) return `Active Roster Cap must be blank or from $1 to $${SALARY_CAP_MAX.toLocaleString("en-US")}.`;
  if (v.perTeam != null) {
    if (!isObj(v.perTeam)) return "salaryCap.perTeam must map teams to amounts";
    for (const [k, n] of Object.entries(v.perTeam)) if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > SALARY_CAP_MAX) return `the cap change for ${k} must be an amount`;
  }
  if (v.tradeSpace != null && typeof v.tradeSpace !== "boolean") return "salaryCap.tradeSpace must be true or false";
  if (v.carryover != null) {
    if (!isObj(v.carryover)) return "salaryCap.carryover must be an object";
    if (v.carryover.enabled != null && typeof v.carryover.enabled !== "boolean") return "salaryCap.carryover.enabled must be true or false";
    if (v.carryover.max != null && !(typeof v.carryover.max === "number" && v.carryover.max >= 0 && v.carryover.max <= SALARY_CAP_MAX)) return "Most That Carries Over must be 0 or more";
  }
  return null;
}

export function validateSalarySource(v: unknown): string | null {
  if (v == null) return null;
  if (!isObj(v)) return "salarySource must be an object";
  if (v.roundTable != null) {
    if (!isObj(v.roundTable)) return "salarySource.roundTable must map rounds to salaries";
    for (const [k, s] of Object.entries(v.roundTable)) {
      if (!Number.isInteger(Number(k)) || Number(k) < 1 || Number(k) > 60) return `round ${k} must be 1 to 60`;
      if (typeof s !== "number" || !Number.isFinite(s) || s < 0 || s > SAL_MAX) return `the salary for round ${k} must be 0 or more`;
    }
  }
  if (v.pickup != null && v.pickup !== "faab" && v.pickup !== "flat") return "Pickup Salary must be the FAAB bid or a set salary";
  if (v.faabRatio != null && !(typeof v.faabRatio === "number" && v.faabRatio > 0 && v.faabRatio <= 100)) return "FAAB-to-Salary Ratio must be above 0 and at most 100";
  if (v.pickupSalary != null && !(typeof v.pickupSalary === "number" && v.pickupSalary >= 0 && v.pickupSalary <= SAL_MAX)) return "Pickup Salary must be 0 or more";
  if (v.keepSeasonSalary != null && typeof v.keepSeasonSalary !== "boolean") return "Salary Stays All Season must be on or off";
  return null;
}

/**
 * Salary Stays All Season is on: a player keeps his salary for the whole season, so one
 * dropped and picked up again signs for the salary he had, his auction price, keeper salary or earlier pickup salary. A
 * player nobody held this season takes the pickup salary, and a new season starts fresh. A salary keeper league outside
 * contract mode (a contract league's pickups follow the contract rules).
 */
export function seasonSalaryStays(settings: unknown): boolean {
  return keeperCostTypeOf(settings) === "salary" && !contractModeOn(settings) && resolveSalarySource(settings).keepSeasonSalary;
}

/**
 * The set Pickup Salary a league without a team cap starts a pickup's salary at, or null. Without a cap the pickup's price
 * is his waiver bid or the minimum keeper price (keeperCost.lastPriceFor), and A Set Salary applies only while Salary Stays
 * All Season is on, so a league saved before it prices pickups as it always did.
 */
export function noCapPickupSalary(settings: unknown): number | null {
  if (salaryCapOn(settings) || !seasonSalaryStays(settings)) return null;
  const src = resolveSalarySource(settings);
  return src.pickup === "flat" ? src.pickupSalary : null;
}

/** The rule's sentence for the league's rules (keeperCost.keeperRuleSentences). */
export const SEASON_SALARY_SENTENCE = "A player keeps his salary all season: one dropped and picked up again signs for the salary he had this season. A player nobody held this season signs for the pickup salary, and a new season starts fresh.";

/**
 * The cap rules on the merged keeper section (checked after a patch merges, and at league creation): a cap
 * needs keepers that cost a salary. Null when fine.
 */
export function salaryCapProblem(settings: unknown): string | null {
  const sc = fieldAt(settings, "keepers", "salaryCap");
  if (isObj(sc) && sc.enabled === true && keeperCostTypeOf(settings) !== "salary") return "A team salary cap needs keepers that cost a salary.";
  const active = activeRosterCapOf(settings);
  if (active != null && active > resolveSalaryCap(settings).amount) return ACTIVE_CAP_ABOVE_TOTAL;
  return contractModeProblem(settings);
}

/** The Active Roster Cap is a part of the team cap, so it never sits above it. */
export const ACTIVE_CAP_ABOVE_TOTAL = "The Active Roster Cap cannot be above the Team Salary Cap.";

/**
 * Contract mode's own rules on the merged keeper section, or null: it needs keepers that cost a salary,
 * the team salary cap (every contract is a salary row on the cap), and no keeper count (the contracts decide who stays).
 * salaryCapProblem reads it, so the setup wizard and every settings write check it.
 */
export function contractModeProblem(settings: unknown): string | null {
  if (!resolveContracts(settings).enabled) return null;
  if (keeperCostTypeOf(settings) !== "salary") return "Contract Mode needs keepers that cost a salary.";
  if (!resolveSalaryCap(settings).enabled) return "Contract Mode needs the team salary cap. Turn on Team Salary Cap.";
  if (Number(fieldAt(settings, "keepers", "count") ?? 0) > 0) return "In Contract Mode the contracts decide who stays, so Keepers per Team stays blank.";
  return null;
}

/** The one statement of which startup draft a contract league runs; each place that says it adds its own next step. */
export const CONTRACT_AUCTION_ONLY = "Contract leagues use an auction draft for now.";

/**
 * The one rule for which keeper costs work with which startup draft, or null when they do: pick costs
 * give up a snake draft's rounds, and kept salaries with no team cap come off an auction budget, which a snake draft
 * does not have. `draft` is null when no draft is made yet (rosters entered by hand, or a draft decided later), and
 * then nothing is checked. The setup wizard's Problems, the create route and the League Settings Keeper Preview read it.
 */
export function keeperDraftProblem(settings: unknown, draft: DraftKind | null): string | null {
  const clash = keeperDraftClash(settings, draft);
  return clash ? KEEPER_DRAFT_LINES[clash] : null;
}
type KeeperDraftClash = "pick_auction" | "salary_snake" | "contract_snake";
function keeperDraftClash(settings: unknown, draft: DraftKind | null): KeeperDraftClash | null {
  if (draft == null) return null;
  const cost = keeperCostTypeOf(settings);
  if (cost === "pick" && draft === "auction") return "pick_auction";
  if (cost === "salary" && draft === "snake" && !salaryCapOn(settings)) return "salary_snake";
  // Contract leagues start with an auction: the winner picks each deal's years after it.
  if (draft === "snake" && contractModeOn(settings)) return "contract_snake";
  return null;
}
const KEEPER_DRAFT_LINES: Record<KeeperDraftClash, string> = {
  pick_auction: "Pick costs need a snake draft. Switch to a snake draft or pick another cost.",
  salary_snake: "A snake draft has no auction budget for kept salaries to come off. Turn on the team salary cap, switch to an auction draft or pick another cost.",
  contract_snake: `${CONTRACT_AUCTION_ONLY} Switch to an auction draft or turn off Contract Mode.`,
};
/** The same rule as Schedule Draft says it: the draft's format is picked on that form, the keeper cost in Settings. Both ways out are named. */
const KEEPER_SCHEDULE_LINES: Record<KeeperDraftClash, string> = {
  pick_auction: "This league's keepers cost draft picks, and an auction has no picks to give up. Schedule a snake draft, or change the keeper cost in Settings › Offseason › Keepers first.",
  salary_snake: "This league's keepers cost a salary, and a snake draft has no auction budget for it to come off. Schedule an auction, or turn on Team Salary Cap or change the keeper cost in Settings › Offseason › Keepers first.",
  contract_snake: `${CONTRACT_AUCTION_ONLY} Schedule an auction draft.`,
};

/** What keeperDraftProblem reads, as one value: the keeper cost, the team cap, Contract Mode and the draft's format. */
function keeperDraftInputs(settings: unknown, draft: DraftKind | null): string {
  return JSON.stringify([keeperCostTypeOf(settings), salaryCapOn(settings), contractModeOn(settings), draft ?? null]);
}
/** Whether a change touches anything keeperDraftProblem reads. */
export function keeperDraftChanged(before: { settings: unknown; draft: DraftKind | null }, after: { settings: unknown; draft: DraftKind | null }): boolean {
  return keeperDraftInputs(before.settings, before.draft) !== keeperDraftInputs(after.settings, after.draft);
}
/**A settings change that leaves a keeper cost the draft cannot charge is refused with the
 * wizard's sentence (keeperDraftProblem), or null. Only a change to what that rule reads (the keeper cost, the team cap
 * or the draft's format) is refused: a league already saved that way keeps saving
 * every other setting. A null draft (none decided yet) refuses nothing; Schedule Draft is the gate then.
 */
export function keeperDraftChangeProblem(before: { settings: unknown; draft: DraftKind | null }, after: { settings: unknown; draft: DraftKind | null }): string | null {
  return keeperDraftChanged(before, after) ? keeperDraftProblem(after.settings, after.draft) : null;
}
/**
 * keeperDraftProblem in the words Schedule Draft uses: a new startup draft in a
 * format the league's keeper cost cannot be charged in, whatever format its last draft had. No exemption for a league
 * saved that way before the check: that draft is the one that cannot charge the cost, and the sentence names both ways out.
 */
export function keeperDraftScheduleProblem(settings: unknown, draft: DraftKind): string | null {
  const clash = keeperDraftClash(settings, draft);
  return clash ? KEEPER_SCHEDULE_LINES[clash] : null;
}

/** What the Keeper Preview says when the cost as edited does not fit the league's last, finished draft: a note, not a refusal. */
const KEEPER_NEXT_DRAFT_LINES: Record<KeeperDraftClash, string> = {
  pick_auction: "Your last draft was an auction. Pick costs need a snake draft, so schedule the next draft as a snake draft.",
  salary_snake: "Your last draft was a snake draft. Kept salaries with no team cap come off an auction budget, so schedule the next draft as an auction, or turn on Team Salary Cap.",
  contract_snake: `Your last draft was a snake draft. ${CONTRACT_AUCTION_ONLY} Schedule the next draft as an auction.`,
};
/**Once the league's newest startup draft has finished, the next draft's format is not decided, so a keeper
 * cost is never refused on save. This is what the next draft has to be when the cost does not fit the last one's format
 * (`last`), or null when it fits.
 */
export function keeperNextDraftNote(settings: unknown, last: DraftKind | null): string | null {
  const clash = keeperDraftClash(settings, last);
  return clash ? KEEPER_NEXT_DRAFT_LINES[clash] : null;
}

/** The seasons whose luxury tax is booked against the next season's books: season -> true. */
export type LuxuryTaxBooked = Record<string, boolean>;

/**
 * settings.cap.luxuryTaxBooked as saved, or nothing for a league that never booked a season. Only the engine writes it
 * (bookLuxuryTax in server/hosted/contracts.ts; a settings write drops the key from a patch), so its shape is taken as
 * written, not checked. The cap section, the luxury tax booking, the legality sweep and the rollover read it here.
 */
export function luxuryTaxBookedOf(settings: unknown): LuxuryTaxBooked | null | undefined {
  return fieldAt(settings, "cap", "luxuryTaxBooked") as LuxuryTaxBooked | null | undefined;
}

/** The cap section of a league with no Team Salary Cap: off, with the engine's own bookkeeping if any was saved. */
export interface CapSectionOff {
  enabled: false;
  /** settings.cap.luxuryTaxBooked as saved (luxuryTaxBookedOf), passed through unread. */
  luxuryTaxBooked?: LuxuryTaxBooked;
}

/**
 * The cap section of a league on the Team Salary Cap: the cap engine's rules in the CapConfig shape
 * (shared/salaryCap/types.ts), plus what the hosted engine reads beside them.
 */
export interface CapSectionOn extends Pick<CapConfig, "capAmount" | "capUnit" | "decimals" | "capFloor" | "capGrowth" | "rollover" | "salarySource" | "annualRaise" | "contracts" | "rookies" | "deadCap" | "tags" | "taxi" | "irRelief"> {
  enabled: true;
  keeperEngine: true;
  enforcement: EnforcementSettings;
  /** A standing change to one team's cap, by franchise id. */
  perTeam: Record<string, number>;
  /** The salary each draft round signs for, rounds 1 to 60. */
  roundTable: Record<number, number>;
  /** Only where a pickup's salary comes from its bid: the bid times this. */
  faabRatio?: number;
  /** What a pickup with no bid signs for. */
  undraftedSalary: number;
  draftSalary: number;
  dropKeptOnly: boolean;
  tradeSpace: boolean;
  contractCuts?: true;
  keptCuts?: true;
  activeCap?: number;
  /** settings.cap.luxuryTaxBooked as saved (luxuryTaxBookedOf), passed through unread. */
  luxuryTaxBooked?: LuxuryTaxBooked;
}

export type CapSection = CapSectionOn | CapSectionOff;

/**
 * The cap section the cap engine reads (buildCapSheet, enforcement, salary costs), built from the keeper
 * settings: contracts only in contract mode (each season on the books carries today's salary; the one raise is the
 * rollover's, contractMode.escalatedSalary), no annual contract raise, no rookie deals or tags outside contract mode; dead money is this season only (contract mode: the cut penalty for each season left, contracts.deadMoneySchedule);
 * a Minors spot counts minorsPct; IL relief by percent. The engine's own bookkeeping (luxuryTaxBooked) rides along.
 */
export function capSectionOf(settings: unknown): CapSection {
  // Every hosted league reads the keeper engine's cap; an old settings.cap is mapped by resolveSalaryCap.
  const sc = resolveSalaryCap(settings);
  const src = resolveSalarySource(settings);
  const booked = luxuryTaxBookedOf(settings);
  if (!sc.enabled) return { enabled: false, ...(booked ? { luxuryTaxBooked: booked } : {}) };
  // Contract mode: the books carry a contract's salary as it stands (no annual raise and no keeper raise
  // here; the rollover raises a salary a player out-earned, rules v2), and a cut costs the league's cut penalty.
  // Everything else is the keeper cap's.
  const cm = contractModeOn(settings);
  const contracts = resolveContracts(settings);
  const dropPct = cm ? contracts.cutPenaltyPct : sc.dropPct;
  const roundTable: Record<number, number> = {};
  for (let r = 1; r <= 60; r++) roundTable[r] = src.roundTable[r] != null ? src.roundTable[r] : defaultRoundSalary(r, sc.amount);
  // Contract mode (rules v2, rule 9): a waiver claim's winning bid is his salary, dollar for dollar, and a free agent who
  // cleared waivers signs for the lowest salary, whatever Pickup Salary the league saved.
  // Bids from cap room: the same, a winning bid is his salary dollar for dollar.
  const capBids = waiverBidsFromCapRoom(settings);
  const pickupByBid = capBids || src.pickup === "faab";
  return {
    enabled: true, keeperEngine: true,
    capAmount: sc.amount, capUnit: "$", decimals: 0, capFloor: sc.floor, capGrowth: { type: "none", value: 0 },
    rollover: { enabled: sc.carryover.enabled, maxAmount: sc.carryover.max },
    salarySource: pickupByBid ? "faab" : "draft",
    annualRaise: { type: "none", value: 0 },
    contracts: { enabled: cm, evergreen: false, minYears: 1, maxYears: cm ? contracts.maxYears : 1, extensions: { enabled: false, maxPerSeason: 0, costType: "percent", value: 0, maxAddedYears: 0 }, ...(cm && contractModelOf(settings) === "kept" ? { keptFloating: true } : {}) },
    // Rookie deals (contract mode, step 2): the league's rookie salary for every rookie draft pick (default $1), its rookie
    // deal length (default 3 seasons), $0 against the cap in the Minors.
    rookies: cm && contracts.rookieDeals ? { enabled: true, years: contracts.rookieYears, scale: [{ round: 1, salary: contracts.rookieSalary }] } : { enabled: false, years: 0, scale: [] },
    // Contract mode: only a rookie deal gets the Minors break (contracts.minorsRookieDeal:
    // $0 and a free cut); anyone else in a Minors spot counts his full salary and cuts at the full penalty.
    deadCap: { enabled: dropPct > 0, currentYearPct: dropPct, futureYearsPct: 0, taxiCutPct: cm ? dropPct : Math.round(dropPct * sc.minorsPct / 100) },
    // The Franchise Tag (contract mode, step 2, D6): one a season, priced at the greater of the top-5 salary average at his
    // position or 120% of his salary (salaryCap/contractSalary.ts tagSalary).
    tags: { franchise: cm && contracts.tags ? { enabled: true, topNAvg: TAG_TOP_N, minRaisePct: TAG_RAISE_PCT } : { enabled: false, topNAvg: 5, minRaisePct: 0 }, transition: { enabled: false, topNAvg: 10, minRaisePct: 0 }, maxPerSeason: cm && contracts.tags ? 1 : 0 },
    taxi: cm ? { countsAgainstCap: true, discountPct: 0 } : { countsAgainstCap: sc.minorsPct > 0, discountPct: 100 - sc.minorsPct },
    irRelief: sc.ilReliefPct >= 100 ? { type: "full", value: 100 } : sc.ilReliefPct > 0 ? { type: "percent", value: sc.ilReliefPct } : { type: "none", value: 0 },
    // Step 2b (D13): retained salary in trades (up to the league's percent, for its seasons or the rest of the deal) and
    // cap loans, each only in contract mode with its switch on.
    enforcement: {
      mode: sc.overCap === "luxury_tax" ? "soft" : sc.overCap === "shown" ? "none" : "hard", luxuryTaxPct: sc.luxuryTaxPct, floorEnforced: sc.floor > 0,
      maxRetainedPct: cm && contracts.retained.enabled ? contracts.retained.maxPct : 0, maxRetainedSeasons: cm && contracts.retained.enabled ? contracts.retained.seasons || CONTRACT_YEARS_MAX : 0,
      cutPenaltyClears: true, capLoans: cm && contracts.capLoans,
    },
    perTeam: sc.perTeam, roundTable,
    ...(pickupByBid ? { faabRatio: capBids ? 1 : src.faabRatio, undraftedSalary: cm ? CONTRACT_MIN_SALARY : 1 } : { undraftedSalary: src.pickupSalary }),
    draftSalary: 1,
    // Contract mode: every contracted player's cut costs the penalty for each season left, kept or not.
    // Cap loans (step 2b) are cap space traded for this season, so the switch lets cap space trade even where Cap Space in
    // Trades is off.
    dropKeptOnly: !cm, tradeSpace: sc.tradeSpace || (cm && contracts.capLoans),
    ...(cm ? { contractCuts: true } : {}),
    // The every-player-kept model: a floating player cuts free at any time.
    ...(cm && contractModelOf(settings) === "kept" ? { keptCuts: true } : {}),
    // The Active Roster Cap, only where the league sets one, so every other league's section reads as before.
    ...(sc.activeCap != null ? { activeCap: sc.activeCap } : {}),
    ...(booked ? { luxuryTaxBooked: booked } : {}),
  };
}

/** The kept salaries a set of keepers puts against the cap (Minors keepers at minorsPct), in whole dollars. */
export function keptSalaryTotal(rows: { price: number; minors: boolean }[], sc: Pick<SalaryCapSettings, "minorsPct">): number {
  return Math.round(rows.reduce((n, r) => n + keptSalaryCounts(r.price, r.minors, sc), 0) * 100) / 100;
}

/** The line a team over the cap with its keepers reads (the Keeper Preview and the declare step). `name` is "cap" or "auction budget". */
export const overCapMessage = (over: number, name = "cap") => `Over the ${name} by $${Math.round(over * 100) / 100}. Keep fewer or cheaper players.`;

/**
 * A hosted league's old settings.cap section turning a cap on: refused. The team salary cap is a keeper
 * rule now (keepers.salaryCap, the Keepers step and League Settings > Keepers). Turning it off is still accepted.
 */
export const CAP_UNDER_KEEPERS = "The team salary cap is set under Settings > Offseason > Keepers: under Cost to Keep pick A Cost paid with A Salary, then turn on Team Salary Cap.";
export function legacyCapProblem(cap: unknown): string | null {
  return isObj(cap) && cap.enabled === true ? CAP_UNDER_KEEPERS : null;
}

/** The team cap in a few words for one-line summaries (the marketplace pitch, the assistant's context), or null when off. */
export function salaryCapLine(settings: unknown): string | null {
  const sc = resolveSalaryCap(settings);
  if (!sc.enabled) return null;
  return `$${sc.amount} team salary cap${sc.activeCap != null ? ` and a $${sc.activeCap} active roster cap` : ""}, over the cap ${sc.overCap === "luxury_tax" ? `taxed ${sc.luxuryTaxPct}%` : sc.overCap === "shown" ? "shown only" : "blocked"}`;
}

/**
 * A player's salary line on his card and roster row:
 * "Salary $52 · Kept 1 Season", or "Salary $52" before he has been kept.
 */
export function salaryLine(salary: number, kept: number): string {
  const s = Math.round(Number(salary) * 100) / 100;
  return `Salary $${s}${keptSeasonsPart(kept)}`;
}

/** " · Kept 2 Seasons" after a cost on a player's line, or "" before he has been kept (salaryLine and keeperCost.playerCostView). */
export function keptSeasonsPart(kept: number): string {
  const k = Math.max(0, Math.floor(Number(kept) || 0));
  return k > 0 ? ` · Kept ${k} Season${k === 1 ? "" : "s"}` : "";
}
