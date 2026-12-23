/**
 * The cap engine (dynasty build plan 1.5; keeper engine, Oct 8 2026). Pure module the hosted roster engine, the
 * cap sheet route and the client share.
 *
 * A hosted league's cap section is built from its keeper settings (keeperSalaryCap.capSectionOf: keepers.salaryCap,
 * or an old settings.cap mapped onto it), in the CapConfig shape the synced-league wizard also uses
 * (shared/salaryCap/types.ts). Each rostered player carries one salary row for the season; with contracts off a
 * row stays active while he is rostered, and the keeper cut is the one raise. Dead money is a schedule
 * (season -> amount) written to the cap ledger one row per season, so the cap sheet for any season just reads it.
 */
import { normalizeCapConfig, type CapConfig } from "../salaryCap/types";
import { countsAsReserve, isDefaultReserveRoster, reserveRosterOf, isTaxiSlot, type ReserveRoster } from "./rosterSlots";
import { capSectionOf, salaryLine } from "./keeperSalaryCap";
import { fmtMoney, cents } from "./money";
import { fieldAt } from "./jsonRead";

export interface HostedCapSettings {
  enabled: true;
  config: CapConfig;
  /** Salary a drafted player signs for when no rookie scale applies. */
  draftSalary: number;
  /** Legacy dead-money rule: fraction of remaining salary by years left. */
  cutPenaltyTiers: number[] | null;
  /** The season capAmount is the cap for (the league's current season); cap growth compounds from here. Null = flat. */
  capSeason: number | null;
  /** Per-season cap table (settings.cap.bySeason): a season listed here uses that ceiling, and growth compounds from it. */
  bySeason?: Record<string, number>;
  /** Per-team cap change (settings.cap.perTeam): added to that team's ceiling every season, negative for a penalty. */
  perTeam?: Record<string, number>;
  /** Keeper engine cap (keepers.salaryCap, Oct 8 2026): only dropping a KEPT player books dead money. */
  dropKeptOnly?: boolean;
  /** Keeper engine cap: false when the league does not trade cap space. */
  tradeSpace?: boolean;
  /**
   * Contract mode: a cut costs the cut penalty of his salary for EACH season left on his contract, this
   * season included, booked to each of those seasons; a 1-year in-season pickup cuts free. Off in every other league.
   */
  contractCuts?: boolean;
  /**
   * The every-player-kept contract model: a floating player (a 1-year row that renews at each rollover)
   * cuts free at any time; only a locked contract or a tag costs the cut penalty. Off in every other league.
   */
  keptCuts?: boolean;
  /**
   * The Active Roster Cap: the most salary the players not in a reserve spot may carry, beside the team
   * cap. Only set where the league turns it on (keeperSalaryCap.activeRosterCapOf).
   */
  activeCap?: number;
  /**
   * The league's Reserve Roster, only where it is not the default, so every
   * other league's settings read as before: which spots the Active Roster Cap leaves out.
   */
  reserveRoster?: ReserveRoster;
}

/** Keep the numeric entries of a { key: amount } map. */
function numberMap(v: unknown, keyOk: (k: string) => boolean): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v)) if (keyOk(k) && typeof n === "number" && Number.isFinite(n)) out[k] = n;
  return out;
}

export function hostedCapConfig(settings: unknown, seasonYear?: number | null): HostedCapSettings | null {
  // The keeper engine's Team Salary Cap (keepers.salaryCap) builds this section; older leagues read settings.cap.
  const cap = capSectionOf(settings);
  if (!cap?.enabled) return null;
  // The section never carries total, cutPenaltyTiers or bySeason (capSectionOf builds none of them), so these three
  // reads come back empty: the cap is capAmount, there are no legacy tiers and the season table is {}.
  const config = normalizeCapConfig({ ...cap, capAmount: cap.capAmount ?? fieldAt(cap, "total") ?? 260 });
  const tiers = fieldAt(cap, "cutPenaltyTiers");
  const legacyTiers = Array.isArray(tiers) && cap.deadCap == null ? tiers.map(Number) : null;
  return {
    enabled: true, config, draftSalary: Number(cap.draftSalary ?? 1), cutPenaltyTiers: legacyTiers, capSeason: seasonYear != null && Number.isFinite(Number(seasonYear)) ? Number(seasonYear) : null,
    bySeason: numberMap(fieldAt(cap, "bySeason"), (k) => /^\d{4}$/.test(k)), perTeam: numberMap(cap.perTeam, (k) => k.length > 0),
    dropKeptOnly: cap.dropKeptOnly === true, tradeSpace: cap.tradeSpace !== false,
    ...(cap.contractCuts === true ? { contractCuts: true } : {}),
    ...(cap.keptCuts === true ? { keptCuts: true } : {}),
    ...(Number(cap.activeCap) >= 1 ? { activeCap: Number(cap.activeCap) } : {}),
    ...(!isDefaultReserveRoster(reserveRosterOf(settings)) ? { reserveRoster: reserveRosterOf(settings) } : {}),
  };
}

/** Validate settings.cap.bySeason and settings.cap.perTeam. Returns a message or null. */
export function validateCapTables(v: unknown): string | null {
  const bySeason = fieldAt(v, "bySeason");
  if (bySeason != null) {
    if (typeof bySeason !== "object" || Array.isArray(bySeason)) return "cap.bySeason must map seasons to cap amounts";
    for (const [k, n] of Object.entries(bySeason)) {
      if (!/^\d{4}$/.test(k)) return `cap.bySeason key ${k} must be a season`;
      if (typeof n !== "number" || !(n > 0) || n > 100_000) return `cap.bySeason ${k} must be a positive amount`;
    }
  }
  const perTeam = fieldAt(v, "perTeam");
  if (perTeam != null) {
    if (typeof perTeam !== "object" || Array.isArray(perTeam)) return "cap.perTeam must map teams to amounts";
    for (const [k, n] of Object.entries(perTeam)) if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > 100_000) return `cap.perTeam for ${k} must be an amount`;
  }
  return null;
}

/** Round to the league's salary precision. */
function roundCap(config: CapConfig, n: number): number { return config.decimals === 2 ? Math.round(n * 100) / 100 : Math.round(n); }

/**
 * The cap ceiling in `season`: capAmount is the cap for capSeason and the wizard's cap growth
 * rule raises it once per later season, rounded each step the way rollover writes it. Without a base season,
 * or looking back, the cap reads flat. A season in the cap table (bySeason) uses its own amount, and later
 * seasons grow from the latest table entry. With a team, that team's standing change (perTeam) is added.
 */
export function capTotalFor(cap: HostedCapSettings, season: number, franchiseId?: string | null): number {
  const team = franchiseId ? Number(cap.perTeam?.[franchiseId] ?? 0) : 0;
  return roundCap(cap.config, leagueCapFor(cap, season) + team);
}

function leagueCapFor(cap: HostedCapSettings, season: number): number {
  const { capAmount, capGrowth } = cap.config;
  const table = cap.bySeason ?? {};
  if (table[String(season)] != null) return table[String(season)];
  // The anchor: the latest table season before this one, or the base season.
  let anchorSeason = cap.capSeason;
  let anchorAmount = capAmount;
  for (const [k, amount] of Object.entries(table)) {
    const s = Number(k);
    if (s < season && (anchorSeason == null || s > anchorSeason)) { anchorSeason = s; anchorAmount = amount; }
  }
  const elapsed = anchorSeason == null ? 0 : season - anchorSeason;
  if (elapsed <= 0 || capGrowth.type === "none" || !Number.isFinite(capGrowth.value) || capGrowth.value === 0) return anchorAmount;
  let total = anchorAmount;
  for (let i = 0; i < elapsed; i++) total = roundCap(cap.config, capGrowth.type === "percent" ? total * (1 + capGrowth.value / 100) : total + capGrowth.value);
  return total;
}

// ── Contract terms ──────────────────────────────────────────────────────────

export type Escalator =
  | { type: "league" }
  | { type: "none" }
  | { type: "percent"; value: number }
  | { type: "fixed"; value: number }
  /** Salary per contract year, index 0 = signing season. */
  | { type: "table"; salaries: number[] }
  /**
   * Contract mode's salary terms, locked at signing (contractMode.SalaryTerms, Dec 1 2026). The rollover writes each
   * season's salary on the row, so the books carry the salary as it stands.
   */
  | { type: "terms"; kind: "static" | "floating" | "rookie"; [k: string]: unknown };

export interface ContractOption {
  type: "team" | "player" | "mutual";
  /** The season the option covers (must be inside the contract's years). */
  season: number;
  /** Buyout charged as dead money if the option is declined, % of that season's salary. */
  buyoutPct: number;
  /** null = not yet decided. */
  exercised?: boolean | null;
}

export interface RetainedSalary {
  /** The former team that keeps paying. */
  franchiseId: string;
  /** Share of the salary they carry, 0-100. */
  pct: number;
  /** Last season the retention applies. */
  throughSeason: number;
  /** The trade that set it (step 2b), so reversing that trade takes it off. */
  tradeId?: string;
}

/** `pickup`: a contract league's in-season pickup (a 1-year deal that cuts free); `unset`: an auction win waiting for its years. */
export type ContractType = "standard" | "rookie" | "taxi" | "franchise" | "transition" | "pickup" | "unset";

export interface ContractTerms {
  playerId: string;
  franchiseId: string;
  salary: number;
  /** 0 = evergreen. */
  years: number;
  startSeason: number;
  /** Legacy per-contract raise; used when `escalator` is unset. */
  escalatorPct?: number | null;
  escalator?: Escalator | null;
  options?: ContractOption[] | null;
  retained?: RetainedSalary[] | null;
  contractType?: ContractType | null;
  acquisitionRound?: number | null;
  /** Roster slot ("minors", "il", "bench", ...) for taxi and IR rules. */
  slot?: string | null;
}

// ── Salary math ─────────────────────────────────────────────────────────────

export function isEvergreen(c: Pick<ContractTerms, "years">): boolean { return Number(c.years) === 0; }

export function remainingYearsOf(c: Pick<ContractTerms, "years" | "startSeason">, season: number): number {
  if (isEvergreen(c)) return 999;
  return Math.max(0, Number(c.years) - (season - Number(c.startSeason)));
}

export function activeIn(c: Pick<ContractTerms, "years" | "startSeason" | "contractType">, season: number, config?: Pick<CapConfig, "contracts">): boolean {
  // Without contracts (the keeper engine) the row is the player's salary while he is rostered: its years never run out,
  // so a kept player stays on next season's sheet (before, his one-year row dropped him off it).
  if (config && !config.contracts.enabled) return Number(c.startSeason) <= season;
  // The every-player-kept model: a floating player is kept the same way, at today's salary (floatingRow is defined below).
  if (config?.contracts.keptFloating && floatingRow({ contractType: c.contractType ?? null, years: Number(c.years) })) return Number(c.startSeason) <= season;
  return Number(c.startSeason) <= season && remainingYearsOf(c, season) > 0;
}

/** Salary in `season`: the contract's own escalator, else the legacy per-contract %, else the league raise. */
export function contractSalaryFor(c: ContractTerms, season: number, config: CapConfig): number {
  const elapsed = Math.max(0, season - Number(c.startSeason));
  const base = Number(c.salary);
  const e = c.escalator;
  if (e && e.type === "table") return cents(Number(e.salaries[Math.min(elapsed, e.salaries.length - 1)] ?? base));
  if (e && (e.type === "none" || e.type === "terms")) return cents(base);
  if (e && e.type === "percent") return cents(base * Math.pow(1 + e.value / 100, elapsed));
  if (e && e.type === "fixed") return cents(base + e.value * elapsed);
  const legacy = Number(c.escalatorPct ?? 0);
  if (legacy > 0) return cents(base * Math.pow(1 + legacy / 100, elapsed));
  // The league's annual contract raise applies only with contracts on; without them the keeper raise at the cut is the
  // one raise (it used to apply here too, so a kept salary rose twice).
  if (!config.contracts.enabled) return cents(base);
  const raise = config.annualRaise;
  if (raise.type === "percent") return cents(base * Math.pow(1 + raise.value / 100, elapsed));
  if (raise.type === "fixed") return cents(base + raise.value * elapsed);
  return cents(base);
}

/** What the holding team counts this season, after taxi rules and retained shares. */
/** A taxi contract, or any contract parked in the minors or a TAXI slot (#2229): the league's taxi discount and taxi cut rate apply. */
export const onTaxi = (c: Pick<ContractTerms, "contractType" | "slot">): boolean => c.contractType === "taxi" || c.slot === "minors" || isTaxiSlot(c.slot);

/**
 * A contract league's rookie deal parked in a Minors spot (rookie deals on, step 2, D7): it counts $0 against the cap and
 * cuts free until he comes up. Off in every other league (capSectionOf turns rookies on only in contract mode).
 */
export const minorsRookieDeal = (c: Pick<ContractTerms, "contractType" | "slot">, config: Pick<CapConfig, "rookies">): boolean =>
  config.rookies.enabled && c.contractType === "rookie" && onTaxi(c);

export function capHitFor(c: ContractTerms, season: number, config: CapConfig): number {
  let hit = contractSalaryFor(c, season, config);
  if (onTaxi(c)) {
    if (!config.taxi.countsAgainstCap || minorsRookieDeal(c, config)) return 0;
    hit = hit * (1 - config.taxi.discountPct / 100);
  }
  const retainedPct = retainedPctIn(c, season);
  return cents(hit * (1 - Math.min(100, retainedPct) / 100));
}

/** Shares of this contract paid by former teams this season. */
export function retainedShares(c: ContractTerms, season: number, config: CapConfig): { franchiseId: string; amount: number }[] {
  const salary = contractSalaryFor(c, season, config);
  return (c.retained ?? []).filter((r) => Number(r.throughSeason) >= season).map((r) => ({ franchiseId: r.franchiseId, amount: cents(salary * Number(r.pct) / 100) }));
}

/** IR relief credit for a contract on the IL (either IL spot) this season. */
export function irCreditFor(c: ContractTerms, season: number, config: CapConfig): number {
  if ((c.slot !== "il" && c.slot !== "il60") || config.irRelief.type === "none") return 0;
  const hit = capHitFor(c, season, config);
  return cents(config.irRelief.type === "full" ? hit : hit * config.irRelief.value / 100);
}

/**
 * Dead money owed when a contract is cut in `season`, as a schedule of
 * season -> amount. Legacy leagues (cut penalty tiers) charge one lump this
 * season: the tier for years left times the remaining salary. Wizard leagues
 * charge currentYearPct now and futureYearsPct of each remaining season next
 * season; taxi cuts charge the taxi rate this season only.
 */
export function deadMoneySchedule(c: ContractTerms, season: number, cap: HostedCapSettings): Record<string, number> {
  if (cap.contractCuts) return contractCutSchedule(c, season, cap);
  const out: Record<string, number> = {};
  const config = cap.config;
  if (cap.cutPenaltyTiers) {
    const elapsed = Math.max(0, season - Number(c.startSeason));
    const remaining = Math.max(1, (isEvergreen(c) ? 1 : Number(c.years)) - elapsed);
    const tier = cap.cutPenaltyTiers[Math.min(remaining - 1, cap.cutPenaltyTiers.length - 1)] ?? 0.1;
    let total = 0;
    for (let y = 0; y < remaining; y++) total += contractSalaryFor(c, season + y, config);
    const amount = cents(total * tier);
    if (amount > 0) out[String(season)] = amount;
    return out;
  }
  if (!config.deadCap.enabled) return out;
  const current = contractSalaryFor(c, season, config);
  if (onTaxi(c)) {
    const charge = cents(current * config.deadCap.taxiCutPct / 100);
    if (charge > 0) out[String(season)] = charge;
    return out;
  }
  const now = cents(current * config.deadCap.currentYearPct / 100);
  if (now > 0) out[String(season)] = now;
  const futureYears = isEvergreen(c) ? 1 : remainingYearsOf(c, season) - 1;
  let future = 0;
  for (let i = 1; i <= futureYears; i++) future += contractSalaryFor(c, season + i, config) * config.deadCap.futureYearsPct / 100;
  // Declined options never owe their season; the buyout covers it instead.
  for (const o of c.options ?? []) if (o.exercised === false && Number(o.season) > season) {
    future -= contractSalaryFor(c, Number(o.season), config) * config.deadCap.futureYearsPct / 100;
    future += contractSalaryFor(c, Number(o.season), config) * Number(o.buyoutPct ?? 0) / 100;
  }
  const next = cents(Math.max(0, future));
  if (next > 0) out[String(season + 1)] = next;
  return out;
}

/** A contract league's 1-year in-season pickup (contract_type pickup): cutting him costs nothing (D4). */
export const cutsFree = (c: Pick<ContractTerms, "contractType" | "years">): boolean => c.contractType === "pickup" && Number(c.years) <= 1;

/** The tag contract types: a 1-year deal whose salary the tag rule set, never a floating player. */
export const TAG_CONTRACT_TYPES: ReadonlySet<string> = new Set(["franchise", "transition"]);

/**
 * The every-player-kept model's floating player: a 1-year row that is not a tag. It renews at every
 * rollover, so its years never run out; a locked contract is 2 years or more.
 */
export const floatingRow = (c: { contractType?: string | null; years: number }): boolean => Number(c.years) <= 1 && !TAG_CONTRACT_TYPES.has(String(c.contractType));

/** Cutting him costs nothing under these cap rules: a 1-year in-season pickup, or a floating player in the every-player-kept model. */
export const cutsFreeUnder = (c: Pick<ContractTerms, "contractType" | "years">, cap: Pick<HostedCapSettings, "keptCuts">): boolean => cutsFree(c) || (cap.keptCuts === true && floatingRow(c));

/**
 * Contract mode's cut: the cut penalty (deadCap.currentYearPct, the league's 25/50/75/100%) of his
 * salary for each season his contract still covers, this season included, each charged to its own season. Only a rookie
 * deal in a Minors spot cuts free;
 * anyone else there pays the full penalty. A 1-year in-season pickup cuts free. The cap ledger gets one dead_cap row per season (releasePlayer), and a claim by another team this season clears
 * them all (deadCapPickup.ts).
 */
function contractCutSchedule(c: ContractTerms, season: number, cap: HostedCapSettings): Record<string, number> {
  const out: Record<string, number> = {};
  const config = cap.config;
  if (cutsFreeUnder(c, cap) || minorsRookieDeal(c, config) || !config.deadCap.enabled) return out;
  const pct = onTaxi(c) ? config.deadCap.taxiCutPct : config.deadCap.currentYearPct;
  if (!(pct > 0)) return out;
  const last = Number(c.startSeason) + Math.max(1, Number(c.years) || 1) - 1;
  for (let s = season; s <= last; s++) {
    if (!activeIn(c, s, config)) continue;
    // The cutting team's penalty is on the share it carries: a former team's retained share stays that team's (CO11).
    const amount = cents(contractSalaryFor(c, s, config) * (1 - Math.min(100, retainedPctIn(c, s)) / 100) * pct / 100);
    if (amount > 0) out[String(s)] = amount;
  }
  return out;
}

/** The share of his salary former teams still pay in `season` (retained salary, step 2b), percent. */
function retainedPctIn(c: Pick<ContractTerms, "retained">, season: number): number {
  return (c.retained ?? []).filter((r) => Number(r.throughSeason) >= season).reduce((s, r) => s + Number(r.pct), 0);
}

/**
 * Retained salary on a cut: "That share stays on its books". Each former team that
 * kept paying part of his salary keeps paying it as dead money, season by season through its retained seasons and never
 * past his deal, whatever the cutting team owes for its own share. Empty for a contract with no retained share.
 */
export function retainedCutShares(c: ContractTerms, season: number, config: CapConfig): { franchiseId: string; season: number; amount: number }[] {
  const out: { franchiseId: string; season: number; amount: number }[] = [];
  const last = Number(c.startSeason) + Math.max(1, Number(c.years) || 1) - 1;
  for (const r of c.retained ?? []) {
    for (let s = season; s <= Math.min(last, Number(r.throughSeason)); s++) {
      if (!activeIn(c, s, config)) continue;
      const amount = cents(contractSalaryFor(c, s, config) * Number(r.pct) / 100);
      if (amount > 0) out.push({ franchiseId: r.franchiseId, season: s, amount });
    }
  }
  return out;
}

/**
 * Rookie-scale salary for a draft slot, sliding by pick inside the round when the scale sets an end salary.
 * A round past the last one listed takes the last round's price, unless `listedOnly` (the draft signing path,
 * C1 fix): there only a round the scale lists signs a rookie deal.
 */
export function rookieSalary(config: CapConfig, round: number, slotInRound: number, teamCount: number, opts: { listedOnly?: boolean } = {}): number | null {
  if (!config.rookies.enabled) return null;
  const scale = [...config.rookies.scale].sort((a, b) => a.round - b.round);
  const entry = scale.find((s) => s.round === round) ?? (!opts.listedOnly && scale.length && round > scale[scale.length - 1].round ? scale[scale.length - 1] : null);
  if (!entry) return null;
  if (entry.endSalary == null || teamCount <= 1) return cents(entry.salary);
  const t = Math.max(0, Math.min(1, (slotInRound - 1) / (teamCount - 1)));
  return cents(entry.salary + (entry.endSalary - entry.salary) * t);
}

/** Contract length under the league's rules. Evergreen leagues sign 0-year (never-ending) deals. */
export function clampYears(config: CapConfig, years: number | null | undefined): number {
  if (!config.contracts.enabled) return 1;
  if (config.contracts.evergreen) return 0;
  const y = Number(years ?? config.contracts.minYears) || 1;
  return Math.max(config.contracts.minYears, Math.min(config.contracts.maxYears, y));
}

// ── Cap sheet ───────────────────────────────────────────────────────────────

/** `playerId`: the player a row is for, where the ledger names him (a cut's dead money); the sheet never reads it. */
export interface LedgerEntry { franchiseId: string; season: number; entryType: string; amount: number; playerId?: string | null }

export interface CapSheetLine {
  playerId: string;
  salary: number;
  hit: number;
  years: number;
  remaining: number;
  startSeason: number;
  contractType: ContractType;
  escalator: Escalator | null;
  options: ContractOption[];
  retained: RetainedSalary[];
  slot: string | null;
  irCredit: number;
}

export interface CapSheet {
  franchiseId: string;
  season: number;
  capTotal: number;
  capUnit: string;
  salaries: number;
  retainedOut: number;
  irCredit: number;
  deadCap: number;
  tradedIn: number;
  tradedOut: number;
  adjustments: number;
  /** Luxury tax booked against this season (soft cap). */
  luxuryTax: number;
  used: number;
  room: number;
  floor: number;
  floorShortfall: number;
  contracts: CapSheetLine[];
  /** Season -> committed salary plus scheduled dead money. */
  committed: Record<string, number>;
  /** The Active Roster Cap's books, only in a league that sets one (left out everywhere else). */
  active?: ActiveCapBooks;
}

/**
 * A team against the Active Roster Cap: `used` is the salary its active players carry, every player not
 * in a reserve spot (IL, 60-Day IL, Minors, NA, Taxi; the same players the roster's active count holds), each at the full
 * salary his team pays (no IL relief and no Minors share, which are the team cap's). Dead money, salary kept on players
 * traded away, cap space traded and a team's own cap change count against the team cap only.
 */
export interface ActiveCapBooks { used: number; cap: number; room: number }

/**
 * A player in this stored slot or seat counts against the Active Roster Cap: he is on the active roster, not in a spot
 * the league counts as reserve (rosterSlots.countsAsReserve, the one rule; `reserve` the league's Reserve Roster, today's
 * rule when left out).
 */
export const countsOnActiveRoster = (slot: string | null | undefined, reserve?: ReserveRoster): boolean => !countsAsReserve(slot, reserve);

/** A player's salary against the Active Roster Cap: his full salary, less any share kept by a team that traded him. */
export function activeSalaryFor(c: ContractTerms, season: number, config: CapConfig): number {
  return contractSalaryFor(c, season, config) * (1 - Math.min(100, retainedPctIn(c, season)) / 100);
}

/**
 * The room a team's kept salaries must fit under at the keeper declaration: the cap sheet for
 * the season with the team's own contracts left out, since the keepers' prices replace them. So unused room carried
 * over, cap traded in or out and other adjustments count, and dead money, luxury tax and salary retained on players it
 * traded away take their share.
 */
export function keeperCapRoom(franchiseId: string, contracts: ContractTerms[], ledger: LedgerEntry[], cap: HostedCapSettings, season: number): number {
  return buildCapSheet(franchiseId, contracts.filter((c) => c.franchiseId !== franchiseId), ledger, cap, season).room;
}

export function buildCapSheet(
  franchiseId: string,
  contracts: ContractTerms[],
  ledger: LedgerEntry[],
  cap: HostedCapSettings,
  season: number,
  horizon = 3,
): CapSheet {
  const config = cap.config;
  const mine = contracts.filter((c) => c.franchiseId === franchiseId);
  const lines: CapSheetLine[] = [];
  let salaries = 0, irCredit = 0, activeUsed = 0;
  for (const c of mine) {
    if (!activeIn(c, season, config)) continue;
    const hit = capHitFor(c, season, config);
    const ir = irCreditFor(c, season, config);
    salaries += hit; irCredit += ir;
    if (cap.activeCap != null && countsOnActiveRoster(c.slot, cap.reserveRoster)) activeUsed += activeSalaryFor(c, season, config);
    lines.push({
      playerId: c.playerId, salary: contractSalaryFor(c, season, config), hit, years: Number(c.years), remaining: isEvergreen(c) ? 0 : remainingYearsOf(c, season),
      startSeason: Number(c.startSeason), contractType: (c.contractType ?? "standard") as ContractType, escalator: c.escalator ?? null,
      options: c.options ?? [], retained: c.retained ?? [], slot: c.slot ?? null, irCredit: ir,
    });
  }
  let retainedOut = 0;
  for (const c of contracts) {
    if (c.franchiseId === franchiseId || !activeIn(c, season, config)) continue;
    for (const s of retainedShares(c, season, config)) if (s.franchiseId === franchiseId) retainedOut += s.amount;
  }
  const led = (type: string, s = season) => ledger.filter((l) => l.franchiseId === franchiseId && Number(l.season) === s && l.entryType === type).reduce((a, l) => a + Number(l.amount), 0);
  const deadCap = cents(led("dead_cap"));
  const tradedIn = cents(led("cap_trade_in"));
  const tradedOut = cents(led("cap_trade_out"));
  const adjustments = cents(led("adjustment"));
  const luxuryTax = cents(led("luxury_tax"));
  salaries = cents(salaries); retainedOut = cents(retainedOut); irCredit = cents(irCredit);
  const used = cents(salaries + retainedOut + deadCap + luxuryTax - irCredit);
  const capTotal = capTotalFor(cap, season, franchiseId);
  const room = cents(capTotal + tradedIn - tradedOut + adjustments - used);
  const committed: Record<string, number> = {};
  for (let i = 1; i <= horizon; i++) {
    const s = season + i;
    let total = led("dead_cap", s) + led("luxury_tax", s);
    for (const c of mine) if (activeIn(c, s, config)) total += capHitFor(c, s, config);
    for (const c of contracts) if (c.franchiseId !== franchiseId && activeIn(c, s, config)) for (const r of retainedShares(c, s, config)) if (r.franchiseId === franchiseId) total += r.amount;
    committed[String(s)] = cents(total);
  }
  return {
    franchiseId, season, capTotal, capUnit: config.capUnit, salaries, retainedOut, irCredit, deadCap, tradedIn, tradedOut, adjustments, luxuryTax,
    used, room, floor: config.capFloor, floorShortfall: cents(Math.max(0, config.capFloor - used)),
    contracts: lines.sort((a, b) => b.hit - a.hit), committed,
    ...(cap.activeCap != null ? { active: { used: cents(activeUsed), cap: cap.activeCap, room: cents(cap.activeCap - activeUsed) } } : {}),
  };
}

/**
 * A team's cap in one line, the cap sheet's own words: "Used $205 of $260 · $55 Room",
 * or "Used $270 of $260 · $10 Over". The "of" is what the team may carry: its cap plus traded cap and adjustments.
 * With an Active Roster Cap both caps show: "Active $331 / $350 · Total $488 / $500".
 */
export function capRoomLine(s: Pick<CapSheet, "used" | "room" | "capUnit" | "active">): string {
  const m = (n: number) => fmtMoney(n, s.capUnit);
  if (s.active) return `Active ${m(s.active.used)} / ${m(s.active.cap)} · Total ${m(s.used)} / ${m(cents(s.used + s.room))}`;
  return `Used ${m(s.used)} of ${m(cents(s.used + s.room))} · ${s.room < 0 ? `${m(cents(-s.room))} Over` : `${m(s.room)} Room`}`;
}

/**
 * A team's caps as numbers, for the app beside capRoomLine: the team cap's used and what the team may carry
 * (its cap plus traded cap and adjustments), and the Active Roster Cap's used and cap where the league has one.
 */
export interface CapTotals { total: { used: number; cap: number }; active: { used: number; cap: number } | null }
export function capTotalsOf(s: Pick<CapSheet, "used" | "room" | "active">): CapTotals {
  return { total: { used: s.used, cap: cents(s.used + s.room) }, active: s.active ? { used: s.active.used, cap: s.active.cap } : null };
}

// ── The Cap Sheet page (League > Cap Sheet), moved from client CapSheet.tsx on Nov 14 2026 so the app prints the same ──

/** The Cap Sheet's team order: the most room first. */
export function byCapRoom<T extends { room: number }>(sheets: readonly T[]): T[] {
  return [...sheets].sort((a, b) => b.room - a.room);
}

/** The league cap: the one most teams carry. A team with its own cap change shows its number beside its name. */
export function leagueCapOf(sheets: readonly { capTotal: number }[]): number {
  const n = new Map<number, number>();
  for (const x of sheets) n.set(x.capTotal, (n.get(x.capTotal) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/** Cap traded in less cap traded out. */
export const capTradedNet = (s: Pick<CapSheet, "tradedIn" | "tradedOut">): number => s.tradedIn - s.tradedOut;

/** Player Values dollars less his salary, to the tenth; null without a value. */
export function capSurplus(value: number | null | undefined, salary: number): number | null {
  return value != null ? Math.round((value - salary) * 10) / 10 : null;
}

/** A surplus as the Cap Sheet prints it beside the value: "+4.5", "-2". */
export const capSurplusLabel = (surplus: number): string => `${surplus >= 0 ? "+" : ""}${surplus}`;

/** A player's line under his name: "Salary $52 · Kept 1 Season", then ", counts $26" where his cap hit differs. */
export function capPlayerLine(c: Pick<CapSheetLine, "salary" | "hit">, kept: number, unit: string): string {
  return `${salaryLine(c.salary, kept)}${c.hit !== c.salary ? `, counts ${fmtMoney(c.hit, unit)}` : ""}`;
}

/** The line under the Cap Sheet: the cap, the floor where there is one, and how Used and Room are worked out. */
export function capSheetNote(unit: string, cap: number, floor: number | null | undefined): string {
  return `Cap ${fmtMoney(cap, unit)}${floor != null && floor > 0 ? `, floor ${fmtMoney(floor, unit)}` : ""}. Used = salaries + dead money - IL relief. Room = cap + traded in - traded out - used.`;
}

/**
 * Above a Cap Sheet stepped ahead of the salaries on the books: the season is projected. `left` counts the
 * players past the seasons limit, who are off the sheet because they cannot be kept.
 */
export function capSheetProjectedNote(season: number, left: number): string {
  return `Projected ${season} salaries: each player kept until then, with the keeper raise the Keeper Preview shows. Nothing is final until the keeper deadline.${left ? ` ${left === 1 ? "1 player is" : `${left} players are`} past the seasons limit and left off.` : ""}`;
}

/** Beside a player whose salary on a stepped-ahead sheet is projected. */
export const CAP_PROJECTED_LABEL = "Projected";

/** A team with no salaries for the season. */
export const capSheetEmptyLine = (season: number): string => `No salaries on the books for ${season}.`;
/** The flags under a team's name and a player's. */
export const capUnderFloorLine = (shortfall: number, unit: string): string => `under floor by ${fmtMoney(shortfall, unit)}`;
export const CAP_OVER_AFTER_DRAFT = "over the cap after the draft";
export const CAP_DRAFTED_PAST = "drafted past the cap";
/** Beside a team whose cap differs from the league's: "cap $280". */
export const teamCapLine = (capTotal: number, unit: string): string => `cap ${fmtMoney(capTotal, unit)}`;
/** Under a team's room in a soft cap league: "tax $12". */
export const luxuryTaxLine = (tax: number, unit: string): string => `tax ${fmtMoney(tax, unit)}`;
