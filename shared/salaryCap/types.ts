/**
 * Salary Cap module — league-configurable cap + contract rules.
 *
 * The config is the setup wizard's output, stored as one jsonb blob on
 * league_cap_settings. It covers the formats real cap leagues actually run
 * (per DLF / Footballguys / League Tycoon convention surveys, Jul 2026):
 * flat auction caps, FAAB-seeded salaries, multi-year contracts with annual
 * raises and paid extensions, rookie wage scales, dead cap on cuts (current
 * year % + future years % charged next season), franchise/transition tags
 * priced off top-N positional salaries, cap rollover, taxi discounts and IR
 * relief. Everything is optional so a "spreadsheet with a cap number" league
 * can start with just a cap amount and grow into the rest.
 *
 * All math lives in calc.ts as pure functions of (contracts, adjustments,
 * config, season) — salaries are stored at signing value and raises are
 * DERIVED per season, so advancing a season never rewrites contract rows.
 */

export type RaiseRule = { type: "none" | "percent" | "fixed"; value: number };

/** How keeping a player is paid for. "none" = free keeps; "draftRound" = the
 *  keeper occupies a draft round; "salary" = his contract salary counts, under
 *  the cap rules the rest of the config already defines. */
export type KeeperCostType = "none" | "draftRound" | "salary";

/**
 * Keeper rules — the layer that turns the cap module into keeper-league
 * support. Keeper state
 * itself lives on contract rows (isKeeper / firstKeptSeason /
 * acquisitionRound), so it survives roster re-syncs and season advances the
 * same way contracts do.
 */
export interface KeeperRules {
  enabled: boolean;
  /** Keepers allowed per team; null = unlimited (dynasty-lite). */
  maxKeepers: number | null;
  /** Max consecutive seasons a player can be kept; null = no limit. */
  maxYearsKept: number | null;
  costType: KeeperCostType;
  /** draftRound: rounds the cost moves up per season kept. 1 = "round drafted
   *  minus one each year" (the common scheme); 0 = flat at the drafted round. */
  roundEscalationPerYear: number;
  /** draftRound: the keeper round charged for undrafted/FA pickups. */
  undraftedRound: number;
  /** salary: separate ceiling on total keeper salaries (null = just the cap). */
  keeperSubCap: number | null;
  /** Taxi/minors contracts don't count toward maxKeepers. */
  prospectSlotsExempt: boolean;
  /** Keeper lock date (ISO yyyy-mm-dd) — shown in the panel, not enforced. */
  deadline: string | null;
  /** Manual lock override (see shared/salaryCap/lock.ts for the full state
   *  machine). null = automatic, locked once `now` is past the deadline day
   *  in America/Los_Angeles; true/false = commissioner override, which
   *  always wins over the deadline. */
  locked?: boolean | null;
}

export interface CapConfig {
  version: 1;
  /** Cap ceiling per season, in cap units (e.g. 200). */
  capAmount: number;
  /** Display prefix — "$" for dollar caps, "" for point-style budgets. */
  capUnit: string;
  /** Salary precision: whole units or cents. */
  decimals: 0 | 2;
  /** Minimum a team must carry in salary (0 = no floor). */
  capFloor: number;
  /** How the cap ceiling grows each season on advance. */
  capGrowth: RaiseRule;
  /** Unused cap that carries into next season (maxAmount null = all of it). */
  rollover: { enabled: boolean; maxAmount: number | null };
  /** Where salaries originate — labels the wizard/import copy only.
   *  "draft" = slot-value chart leagues: a snake draft where each round/slot
   *  carries a fixed salary.
   */
  salarySource: "auction" | "faab" | "draft" | "manual";
  /** Raise applied to every contract salary per elapsed season. */
  annualRaise: RaiseRule;
  contracts: {
    /** Off = every salary is year-to-year (pure cap league). */
    enabled: boolean;
    /** Evergreen = no contract lengths at all: players are kept forever with
     *  annual raises, and the book tracks tenure ("Yr 4") from the signing
     *  season. Contracts store years = 0 in this style. */
    evergreen: boolean;
    /**
     * The every-player-kept model: a floating player's 1-year row carries into every later season until he
     * is cut, so the books count him at today's salary. Left out elsewhere.
     */
    keptFloating?: boolean;
    minYears: number;
    maxYears: number;
    extensions: {
      enabled: boolean;
      maxPerSeason: number;
      /** Cost added to salary per added year. */
      costType: "percent" | "fixed";
      value: number;
      maxAddedYears: number;
    };
  };
  rookies: {
    /** Rookie wage scale: drafted rookies sign at a fixed price by round.
     *  endSalary (optional) makes the round slide linearly by pick — e.g.
     *  R1 $25 → $10 prices 1.01 at 25 down to the round's last pick at 10. */
    enabled: boolean;
    /** Rookie contract length in seasons; 0 = no limit (the deal never expires,
     *  the same evergreen convention CapContract.years uses). */
    years: number;
    scale: { round: number; salary: number; endSalary?: number }[];
  };
  deadCap: {
    /** Off = cuts are free (salary just comes off the books). */
    enabled: boolean;
    /** % of the current season's salary charged THIS season on a cut. */
    currentYearPct: number;
    /** % of each remaining future season's salary, charged as one lump NEXT season. */
    futureYearsPct: number;
    /** Reduced charge for taxi-squad cuts (% of current salary, no future charge). */
    taxiCutPct: number;
  };
  tags: {
    franchise: {
      enabled: boolean;
      /** Tag salary = average of the top N salaries at the position... */
      topNAvg: number;
      /** ...or the player's salary + this raise, whichever is higher. */
      minRaisePct: number;
    };
    transition: { enabled: boolean; topNAvg: number; minRaisePct: number };
    maxPerSeason: number;
  };
  taxi: {
    /** Whether taxi contracts count against the cap at all. */
    countsAgainstCap: boolean;
    /** If they count, the % discount applied to their salary. */
    discountPct: number;
  };
  /** IR relief is advisory: the dashboard suggests an adjustment credit. */
  irRelief: { type: "none" | "full" | "percent"; value: number };
  keepers: KeeperRules;
  notes?: string;
}

export const DEFAULT_CAP_CONFIG: CapConfig = {
  version: 1,
  capAmount: 200,
  capUnit: "$",
  decimals: 0,
  capFloor: 0,
  capGrowth: { type: "none", value: 0 },
  rollover: { enabled: false, maxAmount: 25 },
  salarySource: "auction",
  annualRaise: { type: "percent", value: 10 },
  contracts: {
    enabled: true,
    evergreen: false,
    minYears: 1,
    maxYears: 4,
    extensions: { enabled: true, maxPerSeason: 1, costType: "percent", value: 10, maxAddedYears: 3 },
  },
  rookies: {
    enabled: true,
    years: 3,
    scale: [
      { round: 1, salary: 12 },
      { round: 2, salary: 6 },
      { round: 3, salary: 3 },
      { round: 4, salary: 2 },
      { round: 5, salary: 1 },
    ],
  },
  deadCap: { enabled: true, currentYearPct: 50, futureYearsPct: 25, taxiCutPct: 25 },
  tags: {
    franchise: { enabled: true, topNAvg: 5, minRaisePct: 20 },
    transition: { enabled: false, topNAvg: 10, minRaisePct: 10 },
    maxPerSeason: 1,
  },
  taxi: { countsAgainstCap: false, discountPct: 0 },
  irRelief: { type: "none", value: 0 },
  keepers: {
    enabled: false,
    maxKeepers: 5,
    maxYearsKept: null,
    costType: "none",
    roundEscalationPerYear: 1,
    undraftedRound: 20,
    keeperSubCap: null,
    prospectSlotsExempt: true,
    deadline: null,
    locked: null,
  },
};

export type ContractType = "standard" | "rookie" | "franchise" | "transition" | "taxi";
export type ContractStatus = "active" | "cut" | "expired";

/** A contract as calc.ts consumes it (camelCase mirror of the DB row). */
export interface CapContract {
  id: string;
  teamId: string;
  playerId: string | null;
  playerName: string;
  position: string | null;
  /** Salary in the SIGNING season — later seasons derive raises from it. */
  salary: number;
  /** Contract length in seasons; 0 = evergreen (never expires). */
  years: number;
  startSeason: number;
  contractType: ContractType;
  status: ContractStatus;
  /** Season -> charge, written when the contract is cut. */
  deadCap: Record<string, number> | null;
  /** Keeper state (keeper leagues only — see KeeperRules). */
  isKeeper?: boolean;
  /** First season the player was kept — kept-years tenure derives from it,
   *  so season advances never rewrite keeper rows. */
  firstKeptSeason?: number | null;
  /** Draft round the player was originally acquired in (draftRound cost
   *  leagues); null = undrafted/FA pickup. */
  acquisitionRound?: number | null;
}

/** Deep-merge a stored config over the defaults so configs written by older
 *  wizard versions keep working as fields are added. */
export function normalizeCapConfig(raw: unknown): CapConfig {
  const r = (raw ?? {}) as Partial<CapConfig> & Record<string, any>;
  const d = DEFAULT_CAP_CONFIG;
  return {
    version: 1,
    capAmount: num(r.capAmount, d.capAmount),
    capUnit: typeof r.capUnit === "string" ? r.capUnit : d.capUnit,
    decimals: r.decimals === 2 ? 2 : 0,
    capFloor: num(r.capFloor, d.capFloor),
    capGrowth: rule(r.capGrowth, d.capGrowth),
    rollover: {
      enabled: bool(r.rollover?.enabled, d.rollover.enabled),
      maxAmount: r.rollover?.maxAmount === null ? null : num(r.rollover?.maxAmount, d.rollover.maxAmount as number),
    },
    salarySource: r.salarySource === "faab" || r.salarySource === "manual" || r.salarySource === "draft" ? r.salarySource : "auction",
    annualRaise: rule(r.annualRaise, d.annualRaise),
    contracts: {
      enabled: bool(r.contracts?.enabled, d.contracts.enabled),
      evergreen: bool(r.contracts?.evergreen, d.contracts.evergreen),
      ...(r.contracts?.keptFloating === true ? { keptFloating: true } : {}),
      minYears: num(r.contracts?.minYears, d.contracts.minYears),
      maxYears: num(r.contracts?.maxYears, d.contracts.maxYears),
      extensions: {
        enabled: bool(r.contracts?.extensions?.enabled, d.contracts.extensions.enabled),
        maxPerSeason: num(r.contracts?.extensions?.maxPerSeason, d.contracts.extensions.maxPerSeason),
        costType: r.contracts?.extensions?.costType === "fixed" ? "fixed" : "percent",
        value: num(r.contracts?.extensions?.value, d.contracts.extensions.value),
        maxAddedYears: num(r.contracts?.extensions?.maxAddedYears, d.contracts.extensions.maxAddedYears),
      },
    },
    rookies: {
      enabled: bool(r.rookies?.enabled, d.rookies.enabled),
      years: Math.max(0, num(r.rookies?.years, d.rookies.years)),
      scale: Array.isArray(r.rookies?.scale) && r.rookies.scale.length > 0
        ? r.rookies.scale
            .filter((s: any) => s && Number.isFinite(Number(s.round)) && Number.isFinite(Number(s.salary)))
            .map((s: any) => ({
              round: Number(s.round),
              salary: Number(s.salary),
              ...(Number.isFinite(Number(s.endSalary)) && s.endSalary !== null && s.endSalary !== "" ? { endSalary: Number(s.endSalary) } : {}),
            }))
        : d.rookies.scale,
    },
    deadCap: {
      enabled: bool(r.deadCap?.enabled, d.deadCap.enabled),
      currentYearPct: num(r.deadCap?.currentYearPct, d.deadCap.currentYearPct),
      futureYearsPct: num(r.deadCap?.futureYearsPct, d.deadCap.futureYearsPct),
      taxiCutPct: num(r.deadCap?.taxiCutPct, d.deadCap.taxiCutPct),
    },
    tags: {
      franchise: {
        enabled: bool(r.tags?.franchise?.enabled, d.tags.franchise.enabled),
        topNAvg: num(r.tags?.franchise?.topNAvg, d.tags.franchise.topNAvg),
        minRaisePct: num(r.tags?.franchise?.minRaisePct, d.tags.franchise.minRaisePct),
      },
      transition: {
        enabled: bool(r.tags?.transition?.enabled, d.tags.transition.enabled),
        topNAvg: num(r.tags?.transition?.topNAvg, d.tags.transition.topNAvg),
        minRaisePct: num(r.tags?.transition?.minRaisePct, d.tags.transition.minRaisePct),
      },
      maxPerSeason: num(r.tags?.maxPerSeason, d.tags.maxPerSeason),
    },
    taxi: {
      countsAgainstCap: bool(r.taxi?.countsAgainstCap, d.taxi.countsAgainstCap),
      discountPct: num(r.taxi?.discountPct, d.taxi.discountPct),
    },
    irRelief: {
      type: r.irRelief?.type === "full" || r.irRelief?.type === "percent" ? r.irRelief.type : "none",
      value: num(r.irRelief?.value, d.irRelief.value),
    },
    keepers: {
      enabled: bool(r.keepers?.enabled, d.keepers.enabled),
      maxKeepers: r.keepers?.maxKeepers === null ? null : num(r.keepers?.maxKeepers, d.keepers.maxKeepers as number),
      maxYearsKept: num(r.keepers?.maxYearsKept, 0) > 0 ? num(r.keepers?.maxYearsKept, 0) : null,
      costType: r.keepers?.costType === "draftRound" || r.keepers?.costType === "salary" ? r.keepers.costType : "none",
      roundEscalationPerYear: Math.max(0, num(r.keepers?.roundEscalationPerYear, d.keepers.roundEscalationPerYear)),
      undraftedRound: Math.max(1, num(r.keepers?.undraftedRound, d.keepers.undraftedRound)),
      keeperSubCap: num(r.keepers?.keeperSubCap, 0) > 0 ? num(r.keepers?.keeperSubCap, 0) : null,
      prospectSlotsExempt: bool(r.keepers?.prospectSlotsExempt, d.keepers.prospectSlotsExempt),
      deadline: typeof r.keepers?.deadline === "string" && r.keepers.deadline ? r.keepers.deadline : null,
      locked: typeof r.keepers?.locked === "boolean" ? r.keepers.locked : null,
    },
    notes: typeof r.notes === "string" ? r.notes : undefined,
  };
}

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}
function rule(v: any, fallback: RaiseRule): RaiseRule {
  if (!v || (v.type !== "none" && v.type !== "percent" && v.type !== "fixed")) return fallback;
  return { type: v.type, value: num(v.value, fallback.value) };
}
