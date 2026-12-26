/**
 * Minor-league scoring (dynasty build plan 5.1). A league can count the
 * MiLB season line of players parked in its minors slot, at the levels it
 * allows, scaled by a weight. Pure: settings and the stat mapping from the
 * minor_league_stats rows (statsJson keys from MinorLeagueIngestor) to the
 * league's stat keys (R, HR, RBI, SB, AB, H, OUTS, ER, K_P and so on).
 */
import type { StatLine } from "./scoringFormats";

export const MILB_LEVELS = ["AAA", "AA", "A+", "A"] as const;
export type MilbLevel = typeof MILB_LEVELS[number];

export interface MilbScoring {
  enabled: boolean;
  /** Levels that count. */
  levels: string[];
  /** Multiplier on every counting stat (rates follow from the scaled counts); games and starts stay whole (GAME_COUNTS). */
  weight: number;
}

export const DEFAULT_MILB_SCORING: MilbScoring = { enabled: false, levels: ["AAA", "AA"], weight: 1 };
/** MiLB Stat Weight: the lowest League Settings offers and the most any write may store. */
export const MILB_WEIGHT_MIN = 0.1;
export const MILB_WEIGHT_MAX = 2;

export function resolveMilbScoring(settings: any): MilbScoring {
  const m = settings?.scoring?.milb ?? {};
  const levels = Array.isArray(m.levels) ? m.levels.filter((l: any) => (MILB_LEVELS as readonly string[]).includes(l)) : DEFAULT_MILB_SCORING.levels;
  return {
    enabled: m.enabled === true,
    levels: levels.length ? levels : DEFAULT_MILB_SCORING.levels,
    weight: Number.isFinite(Number(m.weight)) && Number(m.weight) > 0 ? Number(m.weight) : 1,
  };
}

export function validateMilbScoring(v: any): string | null {
  if (v == null) return null;
  if (typeof v !== "object") return "scoring.milb must be an object";
  if (v.enabled != null && typeof v.enabled !== "boolean") return "scoring.milb.enabled must be boolean";
  if (v.levels != null && (!Array.isArray(v.levels) || v.levels.some((l: any) => !(MILB_LEVELS as readonly string[]).includes(l)))) return "scoring.milb.levels must be AAA, AA, A+ or A";
  if (v.weight != null && !(typeof v.weight === "number" && v.weight > 0 && v.weight <= MILB_WEIGHT_MAX)) return "scoring.milb.weight must be above 0 and at most 2";
  return null;
}

/**
 * Outs in a minor_league_stats line (ING-3). MinorLeagueIngestor stores `outs`; rows written before it did carry
 * only `ip`, which is decimal innings rounded to a tenth (19 outs = 6.3, not the 6.1 of box-score notation), so
 * those read back as Math.round(ip * 3). The tenth's rounding is at most 0.15 of an out, so this is exact.
 */
export function milbOuts(s: { outs?: unknown; ip?: unknown } | null | undefined): number {
  const outs = Number(s?.outs);
  if (s?.outs != null && Number.isFinite(outs)) return Math.max(0, Math.round(outs));
  const ip = Number(s?.ip ?? 0);
  return Number.isFinite(ip) && ip > 0 ? Math.round(ip * 3) : 0;
}

/** Games, appearances and starts: how many games were played, which the games and starts caps count, so never weighted (NF-2). */
const GAME_COUNTS = new Set(["G", "G_P", "GS"]);

export interface MilbRow { playerType: string; level: string; statsJson: any }

/** One player's MiLB rows this season, at the allowed levels, as a league stat line. */
export function milbToStatLine(rows: MilbRow[], cfg: MilbScoring): StatLine {
  const out: StatLine = {};
  const add = (k: string, v: any) => { const n = Number(v ?? 0); if (Number.isFinite(n) && n !== 0) out[k] = (out[k] ?? 0) + n * (GAME_COUNTS.has(k) ? 1 : cfg.weight); };
  for (const r of rows) {
    if (!cfg.levels.includes(r.level)) continue;
    const s = r.statsJson ?? {};
    if (r.playerType === "pitcher" || r.playerType === "pitching") {
      add("W", s.w); add("L", s.l); add("SV", s.sv); add("HLD", s.hld); add("K_P", s.so); add("BB_P", s.bb); add("H_P", s.h); add("ER", s.er); add("HR_P", s.hr); add("G_P", s.g); add("GS", s.gs);
      add("OUTS", milbOuts(s));
    } else {
      add("G", s.g); add("PA", s.pa); add("AB", s.ab); add("H", s.h); add("2B", s.doubles); add("3B", s.triples); add("HR", s.hr);
      add("R", s.r); add("RBI", s.rbi); add("SB", s.sb); add("CS_B", s.cs); add("BB", s.bb); add("K_B", s.so); add("HBP", s.hbp);
    }
  }
  for (const k of Object.keys(out)) out[k] = Math.round(out[k] * 1000) / 1000;
  return out;
}

/** Under the MLB rookie limits by career line alone: under 130 at-bats and 50 innings. An unknown line counts as under. */
export function underRookieLimits(x: { careerAb: number | null; careerIp: number | null }): boolean {
  const underAb = x.careerAb == null || x.careerAb < 130;
  const underIp = x.careerIp == null || x.careerIp < 50;
  return underAb && underIp;
}

/** MLB rookie limits: under 130 at-bats and 50 innings, with minor-league play this season (or a prospect flag). */
export function rookieStatus(x: { careerAb: number | null; careerIp: number | null; milbThisSeason: boolean; prospect: boolean }): boolean {
  return underRookieLimits(x) && (x.milbThisSeason || x.prospect);
}
