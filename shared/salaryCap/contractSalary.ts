/** What one contract pays in a season, and what a tag costs, from a league's own cap settings. Pure. */
import type { CapConfig, CapContract } from "./types";

export function roundCap(value: number, config: CapConfig): number {
  const f = config.decimals === 2 ? 100 : 1;
  return Math.round(value * f) / f;
}

/** years === 0 marks an evergreen deal — no length, never expires. */
export function isEvergreen(c: Pick<CapContract, "years">): boolean {
  return c.years === 0;
}

/** Contract years left as of `season` (the season being played counts).
 *  Evergreen deals report a large sentinel so they never read as expired —
 *  display tenure via contractYearOf instead of this. */
export function remainingYears(c: Pick<CapContract, "years" | "startSeason">, season: number): number {
  if (isEvergreen(c)) return 999;
  return Math.max(0, c.years - (season - c.startSeason));
}

export function isActiveInSeason(c: CapContract, season: number): boolean {
  return c.status === "active" && remainingYears(c, season) > 0 && c.startSeason <= season;
}

/** The contract's salary in `season`, after the league's annual raises. */
export function salaryForSeason(
  c: Pick<CapContract, "salary" | "startSeason">,
  season: number,
  config: CapConfig,
): number {
  const elapsed = Math.max(0, season - c.startSeason);
  const raise = config.annualRaise;
  let s = c.salary;
  if (raise.type === "percent") s = c.salary * Math.pow(1 + raise.value / 100, elapsed);
  else if (raise.type === "fixed") s = c.salary + raise.value * elapsed;
  return roundCap(s, config);
}

/**
 * Tag salary for a position: average of the league's top-N cap hits at the
 * position this season, or the player's own salary plus the minimum raise,
 * whichever is higher.
 */
export function tagSalary(
  position: string,
  playerCurrentSalary: number,
  contracts: CapContract[],
  season: number,
  config: CapConfig,
  kind: "franchise" | "transition",
): number {
  const rule = config.tags[kind];
  const atPos = contracts
    .filter((c) => isActiveInSeason(c, season) && (c.position ?? "").toUpperCase() === position.toUpperCase())
    .map((c) => salaryForSeason(c, season, config))
    .sort((a, b) => b - a)
    .slice(0, Math.max(1, rule.topNAvg));
  const topAvg = atPos.length > 0 ? atPos.reduce((a, b) => a + b, 0) / atPos.length : 0;
  const raised = playerCurrentSalary * (1 + rule.minRaisePct / 100);
  return roundCap(Math.max(topAvg, raised), config);
}
