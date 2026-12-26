/**
 * Illegal-roster enforcement (Fantrax Premium parity, Sep 26 2026). The
 * nightly legality sweep finds a team's problems; this module says what the
 * league does about each kind of problem. Stored in settings.legality next to
 * the sweep's own output (at, issues, notifiedOn), so no migration:
 *
 *   settings.legality.enforcement   { [issueKind]: mode }   default "notify"; the reserve spot kinds default "block_moves"
 *   settings.legality.allowIllegal  boolean                 default false
 *   settings.legality.penaltyPoints number                  default 5
 *   settings.legality.marks         { [isoDay]: { [franchiseId]: { zero?: true; penalty?: number } } }
 *
 * Modes:
 *   notify         the email and chat line the sweep has always sent
 *   block_moves    no adds, claims or trades until legal (a trade that sheds players still passes for roster_over)
 *   zero_lineup    the team's lineup scores zero for each day it is illegal at the sweep
 *   points_penalty a fixed number of points off each day it is illegal (points formats); a note in category formats
 *   lock_team      the commissioner team lock, set and lifted by the sweep
 *
 * allowIllegal false keeps every hard gate (roster full, rookie min/max on a
 * move or a trade). True lets those moves through and leaves the rest to the
 * chosen enforcement.
 */
import { fieldAt, spreadOf } from "./jsonRead";
import { shiftIsoDay } from "./etTime";

export const LEGALITY_ISSUE_KINDS = [
  "roster_over", "il_healthy", "minors_graduated", "rookies_min", "rookies_max", "min_active",
  "cap_over", "cap_floor", "moves_week", "outside_pool", "na_ineligible", "taxi_ineligible", "mlb_team_over",
] as const;
export type LegalityIssueKind = (typeof LEGALITY_ISSUE_KINDS)[number];

export const LEGALITY_ISSUE_LABELS: Record<LegalityIssueKind, string> = {
  roster_over: "Over the Roster Limit",
  il_healthy: "Healthy Player in an IL Spot",
  minors_graduated: "Graduated Player in a Minors Spot",
  rookies_min: "Under the Rookie Minimum",
  rookies_max: "Over the Rookie Maximum",
  min_active: "Short of Minimum Starters per Spot",
  cap_over: "Over the Team Salary Cap",
  cap_floor: "Under the Cap Floor",
  moves_week: "Over the Weekly Add Limit",
  outside_pool: "Player Outside the Pool",
  na_ineligible: "Ineligible Player in an NA Spot",
  taxi_ineligible: "Ineligible Player in a Taxi Spot",
  mlb_team_over: "Over the Max From One MLB Team",
};

export const ENFORCEMENT_MODES = ["notify", "block_moves", "zero_lineup", "points_penalty", "lock_team"] as const;
export type EnforcementMode = (typeof ENFORCEMENT_MODES)[number];

/**
 * Max Players From One MLB Team: a real MLB trade can put a team over with no move of its own, so this
 * problem never touches scoring. Zero the Lineup and Points Penalty are not offered for it, and a saved one reads as Notify.
 */
const NO_SCORING_PENALTY: readonly EnforcementMode[] = ["notify", "block_moves", "lock_team"];
/** The modes a commissioner may choose for a kind of problem. */
export const modesFor = (k: LegalityIssueKind): readonly EnforcementMode[] => (k === "mlb_team_over" ? NO_SCORING_PENALTY : ENFORCEMENT_MODES);

export const ENFORCEMENT_LABELS: Record<EnforcementMode, string> = {
  notify: "Notify Only",
  block_moves: "Block Moves",
  zero_lineup: "Zero the Lineup",
  points_penalty: "Points Penalty",
  lock_team: "Lock the Team",
};

export const ENFORCEMENT_HELP: Record<EnforcementMode, string> = {
  notify: "The manager gets a notice and the league chat gets a line.",
  block_moves: "No adds, claims or trades until the roster is legal. Drops still work, except for a player left in a reserve spot he no longer fits: then only dropping him, or dropping to make room for him, works.",
  zero_lineup: "The lineup scores zero for every day the roster is illegal at the morning check.",
  points_penalty: "Points come off the week for every day the roster is illegal. Category leagues see a note.",
  lock_team: "The team is locked like a commissioner lock until the roster is legal. Drops and bench moves still work.",
};

/** The lock's `by` when the sweep set it, so the sweep knows it may lift it. */
export const LEGALITY_LOCK_BY = "legality";

/**
 * The manager writes a sweep-set team lock still allows: drops, parking and slot moves fix an illegal roster, and the
 * lineup tools (Start Active Players, Optimize Lineup, clearing the days ahead) are slot moves too, as the lock's own
 * words promise ("bench moves still work"); a roster move passes only when it adds nobody (an add can only make an
 * over-limit roster worse).
 */
export function sweepLockAllows(path: string, body: unknown): boolean {
  if (/\/(roster\/(park|drop)|fun\/roster\/(slot|start-active|optimize|copy-forward))\/?$/.test(path)) return true;
  return /\/fun\/roster\/move\/?$/.test(path) && !fieldAt(body, "add");
}

export const DEFAULT_PENALTY_POINTS = 5;

/**
 * Reserve spot rule: a player left in an IL, MiLB, NA or TAXI spot he no longer fits blocks
 * moves by default once his grace runs out. Every other kind notifies unless the commissioner picks otherwise.
 * A league that saved a mode for these kinds keeps it.
 */
export const DEFAULT_ENFORCEMENT: Partial<Record<LegalityIssueKind, EnforcementMode>> = {
  il_healthy: "block_moves", minors_graduated: "block_moves", na_ineligible: "block_moves", taxi_ineligible: "block_moves",
};
export const defaultModeFor = (k: LegalityIssueKind): EnforcementMode => DEFAULT_ENFORCEMENT[k] ?? "notify";
/** Marks older than this many days are pruned by the sweep. */
export const MARK_KEEP_DAYS = 200;

export interface LegalityEnforcement {
  modes: Record<LegalityIssueKind, EnforcementMode>;
  allowIllegal: boolean;
  penaltyPoints: number;
}

export interface DayMark { zero?: boolean; penalty?: number }
export type LegalityMarks = Record<string, Record<string, DayMark>>;

const isMode = (m: unknown): m is EnforcementMode => typeof m === "string" && (ENFORCEMENT_MODES as readonly string[]).includes(m);
const isKind = (k: unknown): k is LegalityIssueKind => typeof k === "string" && (LEGALITY_ISSUE_KINDS as readonly string[]).includes(k);

/** The issue kind of an issue code: "il_healthy:123" is "il_healthy". */
export function issueKindOf(code: string): string {
  return String(code ?? "").split(":")[0];
}

export function resolveLegalityEnforcement(settings: unknown): LegalityEnforcement {
  const raw = fieldAt(settings, "legality") ?? {};
  const enforcement = fieldAt(raw, "enforcement");
  const given = (enforcement && typeof enforcement === "object" ? enforcement : {}) as Record<string, unknown>;
  const modeOf = (k: LegalityIssueKind): EnforcementMode => { const m = given[k]; return isMode(m) && modesFor(k).includes(m) ? m : defaultModeFor(k); };
  const modes = Object.fromEntries(LEGALITY_ISSUE_KINDS.map((k) => [k, modeOf(k)])) as Record<LegalityIssueKind, EnforcementMode>;
  const pp = Number(fieldAt(raw, "penaltyPoints"));
  return { modes, allowIllegal: fieldAt(raw, "allowIllegal") === true, penaltyPoints: Number.isFinite(pp) && pp > 0 ? Math.min(1000, pp) : DEFAULT_PENALTY_POINTS };
}

/** The mode for an issue code; unknown kinds notify. */
export function enforcementFor(settings: unknown, code: string): EnforcementMode {
  const kind = issueKindOf(code);
  return isKind(kind) ? resolveLegalityEnforcement(settings).modes[kind] : "notify";
}

/** Validate and normalize a commissioner patch; returns an error line or the clean value. */
export function normalizeEnforcementPatch(patch: unknown): { error: string } | { value: { enforcement: Partial<Record<LegalityIssueKind, EnforcementMode>>; allowIllegal?: boolean; penaltyPoints?: number } } {
  const enforcement: Partial<Record<LegalityIssueKind, EnforcementMode>> = {};
  const given = fieldAt(patch, "enforcement") ?? {};
  if (given && typeof given !== "object") return { error: "enforcement must be an object" };
  for (const [k, m] of Object.entries(spreadOf(given))) {
    if (!isKind(k)) return { error: `unknown issue kind ${k}` };
    if (!isMode(m)) return { error: `unknown enforcement mode ${String(m)}` };
    if (!modesFor(k).includes(m)) return { error: `${ENFORCEMENT_LABELS[m]} is not offered for ${LEGALITY_ISSUE_LABELS[k]}` };
    enforcement[k] = m;
  }
  const out: { enforcement: typeof enforcement; allowIllegal?: boolean; penaltyPoints?: number } = { enforcement };
  const allowIllegal = fieldAt(patch, "allowIllegal"), penaltyPoints = fieldAt(patch, "penaltyPoints");
  if (allowIllegal !== undefined) out.allowIllegal = allowIllegal === true;
  if (penaltyPoints !== undefined) {
    const n = Number(penaltyPoints);
    if (!Number.isFinite(n) || n <= 0 || n > 1000) return { error: "penalty points must be between 1 and 1000" };
    out.penaltyPoints = Math.round(n * 10) / 10;
  }
  return { value: out };
}

/** Enforcement modes that stop a team's moves at move time. */
export const MOVE_STOPPING_MODES: ReadonlySet<EnforcementMode> = new Set<EnforcementMode>(["block_moves", "lock_team"]);

/** The issue kinds that block moves for a team, from a list of its issues. */
export function blockingKinds(settings: unknown, issues: { code: string }[]): string[] {
  const out = new Set<string>();
  for (const i of issues) if (enforcementFor(settings, i.code) === "block_moves") out.add(issueKindOf(i.code));
  return Array.from(out);
}

/**
 * Does a move fix every blocking kind? Only the roster count is known at the
 * gate: a move that sheds players (netChange < 0) fixes "roster_over".
 */
export function moveFixes(kinds: string[], netChange: number): boolean {
  if (!kinds.length) return true;
  return kinds.every((k) => k === "roster_over" && netChange < 0);
}

/** settings.legality.marks as saved (the sweep writes it through markDay); none is an empty map. */
const marksOf = (settings: unknown): LegalityMarks => (fieldAt(settings, "legality", "marks") ?? {}) as LegalityMarks;

/** The day's marks for a franchise, or an empty mark. */
export function dayMarkFor(settings: unknown, franchiseId: string, isoDay: string): DayMark {
  return (fieldAt(settings, "legality", "marks", isoDay, franchiseId) ?? {}) as DayMark;
}

/** Days in [from, to] the franchise's lineup scores zero. */
export function zeroDays(settings: unknown, franchiseId: string, from: string, to: string): string[] {
  const marks = marksOf(settings);
  return Object.keys(marks).filter((d) => d >= from && d <= to && marks[d]?.[franchiseId]?.zero).sort();
}

/** Total penalty points for a franchise over [from, to]. */
export function penaltyTotal(settings: unknown, franchiseId: string, from: string, to: string): { points: number; days: number } {
  const marks = marksOf(settings);
  let points = 0, days = 0;
  for (const [d, byTeam] of Object.entries(marks)) {
    if (d < from || d > to) continue;
    const p = Number(byTeam?.[franchiseId]?.penalty ?? 0);
    if (p > 0) { points += p; days++; }
  }
  return { points: Math.round(points * 10) / 10, days };
}

/**
 * The marks the sweep writes for one day: every team whose issues map to
 * zero_lineup or points_penalty gets a mark. Older marks past MARK_KEEP_DAYS
 * are pruned; a day already marked is replaced (the latest sweep wins).
 */
export function markDay(prev: LegalityMarks | undefined, settings: unknown, today: string, issues: { franchiseId: string; code: string }[]): LegalityMarks {
  const enf = resolveLegalityEnforcement(settings);
  const cutoff = shiftIsoDay(today, -MARK_KEEP_DAYS);
  const out: LegalityMarks = {};
  for (const [d, v] of Object.entries(prev ?? {})) if (d >= cutoff && d !== today) out[d] = v;
  const day: Record<string, DayMark> = {};
  for (const i of issues) {
    const mode = enforcementFor(settings, i.code);
    if (mode === "zero_lineup") day[i.franchiseId] = { ...(day[i.franchiseId] ?? {}), zero: true };
    if (mode === "points_penalty") day[i.franchiseId] = { ...(day[i.franchiseId] ?? {}), penalty: enf.penaltyPoints };
  }
  if (Object.keys(day).length) out[today] = day;
  return out;
}

/** Split [from, to] into contiguous ranges that skip the given days. */
export function rangesSkipping(from: string, to: string, skip: string[]): { from: string; to: string }[] {
  const s = new Set(skip);
  const out: { from: string; to: string }[] = [];
  let start: string | null = null, prev: string | null = null;
  for (let d = from; d <= to; d = shiftIsoDay(d, 1)) {
    if (s.has(d)) { if (start) out.push({ from: start, to: prev! }); start = null; }
    else { if (!start) start = d; prev = d; }
  }
  if (start) out.push({ from: start, to: prev! });
  return out;
}

/** One line per non-notify kind, for the Rules tab. */
export function enforcementLines(settings: unknown): { kind: LegalityIssueKind; label: string; mode: EnforcementMode; modeLabel: string }[] {
  const enf = resolveLegalityEnforcement(settings);
  return LEGALITY_ISSUE_KINDS.map((k) => ({ kind: k, label: LEGALITY_ISSUE_LABELS[k], mode: enf.modes[k], modeLabel: ENFORCEMENT_LABELS[enf.modes[k]] }));
}

/** Each problem as a phrase inside a sentence ("a healthy player in an IL spot"), for enforcementSentence. */
const ISSUE_PHRASES: Record<LegalityIssueKind, string> = {
  roster_over: "a roster over the limit",
  il_healthy: "a healthy player in an IL spot",
  minors_graduated: "a graduated player in a Minors spot",
  rookies_min: "a roster under the rookie minimum",
  rookies_max: "a roster over the rookie maximum",
  min_active: "a lineup short of its minimum starters",
  cap_over: "a payroll over the salary cap",
  cap_floor: "a payroll under the cap floor",
  moves_week: "too many adds in a week",
  outside_pool: "a player outside the pool",
  na_ineligible: "an ineligible player in an NA spot",
  taxi_ineligible: "an ineligible player in a Taxi spot",
  mlb_team_over: "too many players from one MLB team",
};

/**
 * What the league does about illegal rosters, as plain sentences (the Rules tab on phones, spec H4): one sentence per
 * mode, its problems listed in it. "A healthy player in an IL spot, a graduated player in a Minors spot, or an
 * ineligible player in an NA or Taxi spot blocks moves." Notify-only problems are left out; null when every one is.
 */
export function enforcementSentence(settings: unknown): string | null {
  const enf = resolveLegalityEnforcement(settings);
  const verb = (m: EnforcementMode): string => (m === "block_moves" ? "blocks moves" : m === "zero_lineup" ? "zeroes the lineup" : m === "points_penalty" ? `costs ${enf.penaltyPoints} points a day` : "locks the team");
  const out: string[] = [];
  for (const mode of ENFORCEMENT_MODES) {
    if (mode === "notify") continue;
    const kinds = LEGALITY_ISSUE_KINDS.filter((k) => enf.modes[k] === mode);
    if (!kinds.length) continue;
    const both = kinds.includes("na_ineligible") && kinds.includes("taxi_ineligible");
    const phrases = kinds.filter((k) => !(both && k === "taxi_ineligible")).map((k) => (both && k === "na_ineligible" ? "an ineligible player in an NA or Taxi spot" : ISSUE_PHRASES[k]));
    const list = phrases.length > 2 ? `${phrases.slice(0, -1).join(", ")}, or ${phrases[phrases.length - 1]}` : phrases.join(" or ");
    out.push(`${list.charAt(0).toUpperCase()}${list.slice(1)} ${verb(mode)}.`);
  }
  return out.length ? out.join(" ") : null;
}
