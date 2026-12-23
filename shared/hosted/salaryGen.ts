/**
 * Generate Salaries (P1 cap parity, Sep 2026). The commissioner of a cap league with rostered players and no
 * salaries (a fresh import, a keeper league turning on the cap) prices every player in one step:
 *   values   the league's Player Values dollars, times the scale
 *   rank     a rank curve: the league's whole cap (cap x teams) spread over the rostered players by staff or
 *            consensus rank, steepest at the top, times the scale
 * Each salary is at least the minimum and rounds to $1 or $0.50. Players with no value or no rank sign at the
 * minimum. Pure module: the server previews and applies, the client shows the options.
 */

import { fmtMoney } from "./money";

export type SalaryGenSource = "values" | "rank";
export type SalaryGenRankSource = "staff" | "consensus";

export interface SalaryGenOptions {
  source: SalaryGenSource;
  /** Which board the rank curve reads. */
  rankSource: SalaryGenRankSource;
  /** Multiplier on the value or curve dollars. */
  scale: number;
  minSalary: number;
  /** Round each salary to whole units or halves. */
  roundTo: 1 | 0.5;
  /** Off: only rostered players without a contract. On: everyone, replacing current salaries. */
  includeContracted: boolean;
}

export const DEFAULT_SALARY_GEN: SalaryGenOptions = { source: "values", rankSource: "staff", scale: 1, minSalary: 1, roundTo: 1, includeContracted: false };

export function resolveSalaryGenOptions(v: any): SalaryGenOptions {
  const o = v ?? {};
  return {
    source: o.source === "rank" ? "rank" : "values",
    rankSource: o.rankSource === "consensus" ? "consensus" : "staff",
    scale: Number.isFinite(Number(o.scale)) && Number(o.scale) > 0 ? Number(o.scale) : DEFAULT_SALARY_GEN.scale,
    minSalary: Number.isFinite(Number(o.minSalary)) && Number(o.minSalary) >= 0 ? Number(o.minSalary) : DEFAULT_SALARY_GEN.minSalary,
    roundTo: Number(o.roundTo) === 0.5 ? 0.5 : 1,
    includeContracted: o.includeContracted === true,
  };
}

/** The minimum and the rounding, which both tools take. */
function salaryFloorProblem(v: any): string | null {
  if (v.minSalary != null && !(Number(v.minSalary) >= 0 && Number(v.minSalary) <= 1000)) return "minimum salary must be 0-1000";
  if (v.roundTo != null && Number(v.roundTo) !== 1 && Number(v.roundTo) !== 0.5) return "round to 1 or 0.5";
  return null;
}

export function validateSalaryGenOptions(v: any): string | null {
  if (v == null || typeof v !== "object") return "options must be an object";
  if (v.source != null && v.source !== "values" && v.source !== "rank") return "source must be values or rank";
  if (v.rankSource != null && v.rankSource !== "staff" && v.rankSource !== "consensus") return "rankSource must be staff or consensus";
  if (v.scale != null && !(Number(v.scale) > 0 && Number(v.scale) <= 10)) return "scale must be more than 0 and at most 10";
  return salaryFloorProblem(v);
}

export function roundSalary(n: number, roundTo: 1 | 0.5): number {
  return roundTo === 0.5 ? Math.round(n * 2) / 2 : Math.round(n);
}

/**
 * Curve dollars for ranked players: weight (N - rank + 1)^2 / N^2 with N the deepest rank in play (at least the
 * roster count), normalized so the weights spread `budget` across the players given. Unranked players get 0.
 */
export function rankCurveDollars(ranks: Map<string, number | null | undefined>, budget: number): Map<string, number> {
  const out = new Map<string, number>();
  const ranked = Array.from(ranks.entries()).filter(([, r]) => r != null && Number.isFinite(Number(r)) && Number(r) > 0) as [string, number][];
  if (!ranked.length || !(budget > 0)) return out;
  const n = Math.max(ranks.size, ...ranked.map(([, r]) => Number(r)));
  const weight = (r: number) => Math.pow((n - r + 1) / n, 2);
  const total = ranked.reduce((s, [, r]) => s + weight(r), 0);
  for (const [id, r] of ranked) out.set(id, total > 0 ? budget * weight(r) / total : 0);
  return out;
}

export interface SalaryGenPlayer {
  playerId: string;
  franchiseId: string;
  hasContract: boolean;
  currentSalary: number | null;
  /** Player Values dollars (values source). */
  dollars?: number | null;
  /** Board rank (rank source). */
  rank?: number | null;
}

export interface SalaryGenRow { playerId: string; franchiseId: string; current: number | null; salary: number; basis: number | null; fallback: boolean }

/** Price every player in scope. `budget` is the league's whole cap (cap x teams) for the rank curve. */
export function generateSalaries(players: SalaryGenPlayer[], opts: SalaryGenOptions, budget: number): SalaryGenRow[] {
  const scoped = players.filter((p) => opts.includeContracted || !p.hasContract);
  const curve = opts.source === "rank" ? rankCurveDollars(new Map(scoped.map((p) => [p.playerId, p.rank ?? null])), budget) : new Map<string, number>();
  return scoped.map((p) => {
    const basis = opts.source === "values" ? (p.dollars != null && Number.isFinite(Number(p.dollars)) ? Number(p.dollars) : null) : (curve.get(p.playerId) ?? null);
    const raw = basis == null ? opts.minSalary : Math.max(opts.minSalary, basis * opts.scale);
    return { playerId: p.playerId, franchiseId: p.franchiseId, current: p.currentSalary, salary: Math.max(roundSalary(opts.minSalary, opts.roundTo), roundSalary(raw, opts.roundTo)), basis: basis == null ? null : Math.round(basis * 100) / 100, fallback: basis == null };
  });
}

// ── Salary Converter (Fantrax parity, Nov 2026) ─────────────────────────────

/**
 * Raise or cut every salary on the books at once, by a dollar amount or a percent, for the whole league or one team.
 * Each salary is at least the minimum and rounds to $1 or $0.50, the rules Generate Salaries prices by. Only a player
 * who already has a salary moves. Each player carries one salary, so this converts salaries and no contract terms.
 */
export type SalaryConvertMode = "dollars" | "percent";

export interface SalaryConvertOptions {
  mode: SalaryConvertMode;
  /** Added to each salary (dollars) or the percent it moves by. A cut is negative. */
  amount: number;
  /** One team, or null for every team. */
  franchiseId: string | null;
  minSalary: number;
  roundTo: 1 | 0.5;
}

/** The furthest one conversion moves a salary. A cut of 100% would only be a way to write the minimum. */
export const SALARY_CONVERT_MAX_DOLLARS = 1000;
export const SALARY_CONVERT_MAX_PERCENT = 1000;
export const SALARY_CONVERT_MAX_CUT_PERCENT = 99;

export function resolveSalaryConvertOptions(v: any): SalaryConvertOptions {
  const o = v ?? {};
  return {
    mode: o.mode === "percent" ? "percent" : "dollars",
    amount: Number(o.amount),
    franchiseId: o.franchiseId ? String(o.franchiseId) : null,
    minSalary: Number.isFinite(Number(o.minSalary)) && o.minSalary != null && Number(o.minSalary) >= 0 ? Number(o.minSalary) : DEFAULT_SALARY_GEN.minSalary,
    roundTo: Number(o.roundTo) === 0.5 ? 0.5 : 1,
  };
}

export function validateSalaryConvertOptions(v: any): string | null {
  if (v == null || typeof v !== "object") return "options must be an object";
  if (v.mode != null && v.mode !== "dollars" && v.mode !== "percent") return "change salaries by dollars or percent";
  const n = Number(v.amount);
  if (v.amount == null || v.amount === "" || !Number.isFinite(n) || n === 0) return "enter an amount that is not zero";
  if (v.mode === "percent") { if (n < -SALARY_CONVERT_MAX_CUT_PERCENT || n > SALARY_CONVERT_MAX_PERCENT) return `percent must be -${SALARY_CONVERT_MAX_CUT_PERCENT} to ${SALARY_CONVERT_MAX_PERCENT}`; }
  else if (Math.abs(n) > SALARY_CONVERT_MAX_DOLLARS) return `amount must be at most ${SALARY_CONVERT_MAX_DOLLARS} either way`;
  return salaryFloorProblem(v);
}

export interface SalaryConvertPlayer { playerId: string; franchiseId: string; currentSalary: number }
export interface SalaryConvertRow { playerId: string; franchiseId: string; current: number; salary: number; /** The minimum set this salary, not the change. */ atMinimum: boolean }

/** One salary after the change. To the cent first, so 15 x 1.1 rounds as 16.5 and not as float noise. */
export function convertedSalary(current: number, o: Pick<SalaryConvertOptions, "mode" | "amount" | "minSalary" | "roundTo">): { salary: number; atMinimum: boolean } {
  const raw = o.mode === "percent" ? current * (1 + o.amount / 100) : current + o.amount;
  const floor = roundSalary(o.minSalary, o.roundTo);
  const rounded = roundSalary(Math.round(raw * 100) / 100, o.roundTo);
  return { salary: Math.max(floor, rounded), atMinimum: rounded < floor };
}

/** The players whose salary moves (one team's, or everyone's), and how many in scope stay where they are. */
export function convertSalaries(players: readonly SalaryConvertPlayer[], o: SalaryConvertOptions): { rows: SalaryConvertRow[]; unchanged: number } {
  const scoped = players.filter((p) => !o.franchiseId || p.franchiseId === o.franchiseId);
  const rows = scoped.map((p) => ({ playerId: p.playerId, franchiseId: p.franchiseId, current: p.currentSalary, ...convertedSalary(p.currentSalary, o) })).filter((r) => r.salary !== r.current);
  return { rows, unchanged: scoped.length - rows.length };
}

/** "raised every salary by 10%", "cut salaries for The Bombers by $2": */
export function salaryConvertPhrase(o: Pick<SalaryConvertOptions, "mode" | "amount">, teamName: string | null, unit: string): string {
  const size = o.mode === "percent" ? `${Math.abs(o.amount)}%` : fmtMoney(Math.abs(o.amount), unit);
  return `${o.amount > 0 ? "raised" : "cut"} ${teamName ? `salaries for ${teamName}` : "every salary"} by ${size}`;
}
