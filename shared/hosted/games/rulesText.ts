/**
 * What the rules pages of the side games share: the settings as the text reads them, the stat and round labels, the
 * point tables, and the shape of one game's rules. Each game's own words are in its file beside this one. Pure.
 */
import { statShort } from "../scoringFormats";
import { titleCase } from "../titleCase";
import { DEFAULT_ROUND_MULTIPLIERS } from "../roundMultipliers";

/**
 * A fun league's game settings as the rules text reads them (hosted_leagues.settings.game, jsonb with no schema): every
 * field optional, each typed as the kind's defaults (DEFAULT_GAME, server/hosted/fun/kinds.ts) store it.
 */
export interface GameRead {
  weights?: Record<string, number>;
  hitterWeights?: Record<string, number>;
  pitcherWeights?: Record<string, number>;
  multipliers?: Record<string, number>;
  longestBombBonus?: number;
  hrFloorFt?: number;
  fallbackDistanceFt?: number;
  usesPerPlayer?: number;
  pickAheadDays?: number;
  minGames?: number;
  mulligans?: number;
  autoPickDays?: number | null;
  alternates?: boolean;
  h2h?: { enabled?: boolean };
  format?: string;
  rounds?: number;
  categories?: string[];
  moves?: string;
  trades?: string;
  setupTier?: unknown;
  maxPerTeam?: number;
  swapsAfterDS?: number;
  bracket?: { enabled?: boolean; points?: Record<string, number> };
  teamIds?: string[];
  boxes?: unknown[];
}
export const gameRead = (game: unknown) => game as GameRead | null | undefined;

export const HITTER_LABEL: Record<string, string> = { "1B": "single", "2B": "double", "3B": "triple", HR: "home run", R: "run", RBI: "RBI", BB: "walk", HBP: "hit by pitch", SB: "stolen base", K_B: "strikeout", CS_B: "caught stealing" };
export const PITCHER_LABEL: Record<string, string> = { IP: "inning pitched", OUTS: "out recorded", K_P: "strikeout", W: "win", L: "loss", QS: "quality start", SV: "save", HLD: "hold", ER: "earned run", BB_P: "walk allowed", H_P: "hit allowed", BS: "blown save" };

/** Category keys the way the shell prints them, so the rules page never shows K_P or SVHD raw. */
export const CAT_LABEL: Record<string, string> = { K_P: "K", K9: "K/9", SVHD: "SV+HLD", CS_B: "CS" };
// Any other key by the stat catalog's short name (K% for KPCT, BAA for OAVG), never the key.
export const catList = (cats: string[] | undefined) => (cats ?? []).map((c) => CAT_LABEL[c] ?? statShort(c)).join(", ");

export const fmtW = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, ""));

// Biggest value first, so a save +5 is not buried behind a loss -2.
export const weightsLine = (w: Record<string, number> | undefined, labels: Record<string, string>) =>
  Object.entries(w ?? {}).filter(([, v]) => v !== 0).sort(([, a], [, b]) => b - a).map(([k, v]) => `${labels[k] ?? k} ${v > 0 ? "+" : ""}${fmtW(v)}`).join(", ");
/** Only the weights one side of the ball owns: a Playoff Draft keeps hitters and pitchers in one map. */
export const sideOf = (w: Record<string, number> | undefined, labels: Record<string, string>) =>
  Object.fromEntries(Object.entries(w ?? {}).filter(([k]) => k in labels));
/** The league's multipliers over the defaults; a round it never set (or stored as null) reads the default. */
export const withDefaultMultipliers = (m: Record<string, number> | undefined): Record<string, number> => ({
  ...DEFAULT_ROUND_MULTIPLIERS, ...Object.fromEntries(Object.entries(m ?? {}).filter(([, v]) => v != null)),
});
export const multLine = (m: Record<string, number> | undefined) => {
  const x = withDefaultMultipliers(m);
  return `Wild Card ${fmtW(x.WC)}x, Division Series ${fmtW(x.DS)}x, League Championship ${fmtW(x.LCS)}x, World Series ${fmtW(x.WS)}x`;
};

/**
 * Scoring as tables: each side of the ball, biggest value first,
 * and the round multipliers as steps. The scoring strings stay for the crawler copy and the formats with no
 * point values (roto).
 */
export interface PointRow { label: string; points: number }
export interface PointTable { hitting: PointRow[]; pitching: PointRow[] }
export interface MultiplierStep { label: string; x: number }

export const pointRows = (w: Record<string, number> | undefined, labels: Record<string, string>): PointRow[] =>
  Object.entries(w ?? {}).filter(([k, v]) => v !== 0 && labels[k]).map(([k, v]) => ({ label: titleCase(labels[k]), points: v }))
    .sort((a, b) => b.points - a.points || a.label.localeCompare(b.label));
/** One weights map (hitters and pitchers together) as the two point tables, biggest value first. */
export const pointTableOf = (w: Record<string, number> | undefined): PointTable => ({
  hitting: pointRows(sideOf(w, HITTER_LABEL), HITTER_LABEL), pitching: pointRows(sideOf(w, PITCHER_LABEL), PITCHER_LABEL),
});
export const multSteps = (m: Record<string, number> | undefined): MultiplierStep[] => {
  const x = withDefaultMultipliers(m);
  return [["Wild Card", x.WC], ["Division Series", x.DS], ["League Championship", x.LCS], ["World Series", x.WS]].map(([label, v]) => ({ label: String(label), x: Number(v) }));
};

export interface RulesDoc {
  name: string;
  tagline: string;         // one line for cards
  summary: string;         // two or three sentences
  howItWorks: string[];    // numbered steps
  scoring: string[];       // bullets, built from settings
  /** Point values as two tables; null for roto and Long Ball. */
  pointTable?: PointTable | null;
  /** Round multipliers as steps; null outside October and in roto. */
  multipliers?: MultiplierStep[] | null;
  /** Scoring lines the tables do not cover, shown under them. */
  scoringNotes?: string[];
  fineprint: string[];     // ties, locks, edge cases
  tips: string[];          // how to play it well
}
