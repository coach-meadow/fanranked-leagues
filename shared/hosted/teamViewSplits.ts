/**
 * The desktop Team tab's Splits view: each
 * player's season line against lefties, against righties, at home and on the road, as MLB splits them
 * (server/lib/hitterSplits.ts getSplitLines reads them). Hitters show PA and H/AB, pitchers the batters they faced
 * and their innings, then the league's own categories, each worked out from the split line the way the Stats view works out a line
 * (derivedStat), with the rates MLB states on it.
 *
 * MLB does not split runs or steals by pitcher hand, nor a pitcher's runs, wins, saves or holds by batter hand, and no
 * split carries quality starts: a category that reads a number the line leaves out is null (a dash), never a false 0.
 * Pure.
 */
import type { ViewCells } from "./teamViewCells";
import { categoryInputs, derivedStat, type ScoringContext, type StatLine } from "./scoringFormats";
import { STAT_CATALOG, STATCAST_KEYS } from "./statCatalog";
import { numOrNull } from "./jsonRead";

export type SplitOpt = "vl" | "vr" | "h" | "a";
export const SPLIT_OPTS: readonly SplitOpt[] = ["vl", "vr", "h", "a"];
export const SPLIT_LABEL: Record<SplitOpt, string> = { vl: "Against Lefties", vr: "Against Righties", h: "Home", a: "Away" };

export const parseSplitOpt = (v: unknown): SplitOpt => ((SPLIT_OPTS as readonly unknown[]).includes(v) ? (v as SplitOpt) : "vl");
/** A split by the other side's hand (vs L, vs R), where MLB carries no runs or steals. */
export const isHandSplit = (opt: SplitOpt) => opt === "vl" || opt === "vr";

/**
 * The statsapi fields behind the ledger's keys, by side (the box score ingest records the same fields game by game,
 * server/hosted/scoring/ingest.ts, which also works out a game's quality start: no split line states one).
 */
const HIT_FIELDS: Record<string, string> = {
  AB: "atBats", H: "hits", "2B": "doubles", "3B": "triples", HR: "homeRuns", R: "runs", RBI: "rbi", BB: "baseOnBalls", HBP: "hitByPitch",
  SB: "stolenBases", CS_B: "caughtStealing", K_B: "strikeOuts", SF: "sacFlies", PA: "plateAppearances", IBB: "intentionalWalks",
  GIDP: "groundIntoDoublePlay", SAC: "sacBunts", LOB: "leftOnBase", GO_B: "groundOuts", AO_B: "airOuts",
};
const PITCH_FIELDS: Record<string, string> = {
  OUTS: "outs", ER: "earnedRuns", K_P: "strikeOuts", BB_P: "baseOnBalls", H_P: "hits", W: "wins", L: "losses", SV: "saves", HLD: "holds",
  BS: "blownSaves", QS: "qualityStarts", G_P: "gamesPitched", GS: "gamesStarted", GF: "gamesFinished", CG: "completeGames", SHO: "shutouts",
  SVO: "saveOpportunities", R_P: "runs", HR_P: "homeRuns", IBB_P: "intentionalWalks", HBP_P: "hitBatsmen", WP: "wildPitches", BK: "balks",
  TBF: "battersFaced", PC: "numberOfPitches",
  // Dec 9 2026: at-bats against, so a league's BAA (OAVG = H_P / AB_P) reads off the split as it does off the season
  // line; it was always blank here. The 2027 box score's pitching stats ride along where the split states them.
  AB_P: "atBats", "2B_P": "doubles", "3B_P": "triples", GO_P: "groundOuts", AO_P: "airOuts", SB_P: "stolenBases", CS_P: "caughtStealing",
  IR: "inheritedRunners", IRS: "inheritedRunnersScored", STR: "strikes",
};
/** Runs and steals by pitcher hand are nothing MLB can split, whatever the line holds. */
const HAND_UNKNOWN_HIT = ["R", "SB", "CS_B"];
/** The rates MLB states on a split line, by side, kept over the derived one (its own sac flies and the like). */
const STATED_RATES: { H: Record<string, string>; P: Record<string, string> } = { H: { AVG: "avg", OBP: "obp", SLG: "slg", OPS: "ops" }, P: { ERA: "era", WHIP: "whip" } };

/** A split line in the ledger's keys, and the keys it leaves out (unknown, never 0). */
export function splitLedgerLine(stat: SplitStat, pitcher: boolean, opt: SplitOpt): { line: StatLine; unknown: string[] } {
  const line: StatLine = {};
  const unknown: string[] = [];
  for (const [key, field] of Object.entries(pitcher ? PITCH_FIELDS : HIT_FIELDS)) {
    const v = numOrNull(stat[field]);
    if (v == null || (!pitcher && isHandSplit(opt) && HAND_UNKNOWN_HIT.includes(key))) unknown.push(key);
    else line[key] = v;
  }
  return { line, unknown };
}

/**
 * One category from a split line: null when it reads a key the line leaves out (that would count as 0), else the rate
 * MLB states or the derived value. A key no split field carries (fielding, Statcast) is left out too.
 */
export function splitCategory(cat: string, line: StatLine, unknown: readonly string[], stated: number | null, ctx: ScoringContext | null): number | null {
  const missing = new Set([...unknown, ...unsplit(line)]);
  if (categoryInputs(cat, ctx).some((k) => missing.has(k))) return null;
  return stated ?? derivedStat(cat, line, ctx);
}
/** The box score stats a split line has no value for: those of its side its fields do not carry, and the other side's. */
const unsplit = (line: StatLine) => BOX_STATS.filter((k) => !(k in line));
const BOX_STATS: readonly string[] = [...STAT_CATALOG.filter((s) => s.source === "feed").map((s) => s.key), ...STATCAST_KEYS];

/** One MLB statSplits line as statsapi states it (counts as numbers, rates as ".276" strings). */
export type SplitStat = Record<string, unknown>;

/** statsapi's ".276" or "1.012"; "-.--" and blanks are no value. */
const rate = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v.trim()) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * One row's Splits cells for a split: the side's lead columns, then each of the league's categories for that side
 * (`cats`), or null when MLB has no line for him there.
 */
export function splitCells(stat: SplitStat | null | undefined, pitcher: boolean, opt: SplitOpt, cats: readonly string[], ctx: ScoringContext | null = null): ViewCells | null {
  if (!stat) return null;
  const lead: ViewCells = {};
  if (pitcher) {
    const tbf = numOrNull(stat.battersFaced);
    if (!tbf) return null;
    const outs = numOrNull(stat.outs);
    Object.assign(lead, { TBF: tbf, IP: outs == null ? null : outs / 3 });
  } else {
    const pa = numOrNull(stat.plateAppearances);
    if (!pa) return null;
    const h = numOrNull(stat.hits), ab = numOrNull(stat.atBats);
    Object.assign(lead, { PA: pa, HAB: h != null && ab != null ? `${h}/${ab}` : null });
  }
  const { line, unknown } = splitLedgerLine(stat, pitcher, opt);
  const stated = STATED_RATES[pitcher ? "P" : "H"];
  const out: ViewCells = { ...lead };
  for (const c of cats) if (!(c in out)) out[c] = splitCategory(c, line, unknown, stated[c] ? rate(stat[stated[c]]) : null, ctx);
  return out;
}

/**
 * The split columns worth drawing: a column no player on the side has a value for steps out. With no line for anybody, all of them stay.
 */
export function heldSplitColumns<T extends { key: string }>(columns: readonly T[], cells: readonly (ViewCells | null | undefined)[]): T[] {
  const held = columns.filter((c) => cells.some((v) => v?.[c.key] != null));
  return held.length ? held : [...columns];
}
