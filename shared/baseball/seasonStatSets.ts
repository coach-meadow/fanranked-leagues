/**
 * The three sets a season's MLB stats are read in, one list per side: Standard, Advanced and Statcast, each column's
 * stat key (the season stats tables' field), its label and how it prints. One home for them: the player page's stats
 * table (client/src/components/player/StatsCard.tsx) and a synced league's Team Stats tab (leagueLook/team/
 * seasonStatsTable.ts) both read these lists, so a column added here shows on both.
 *
 * Rate units as GET /api/players/:id/stats sends them: K % / BB % / K-BB % / LOB % and the FanGraphs batted-ball rates
 * (GB % / LD % / FB % / HR/FB) arrive as fractions ("pct" prints them times 100); Savant's Barrel % / Hard-Hit % /
 * Sweet Spot % / Chase % / Whiff % / CSW % arrive as percents ("tenth").
 */
export type SeasonStatSet = "std" | "adv" | "sc";

/** How a value prints: a whole number, a rate without its leading zero (.312), to the hundredth (3.41), to the tenth,
 *  or a stored fraction as a percent to the tenth (0.243 prints 24.3). */
export type SeasonStatFormat = "int" | "rate" | "hundredth" | "tenth" | "pct";

export interface SeasonStatColumn { key: string; label: string; format: SeasonStatFormat }

export const SEASON_SET_LABEL: Record<SeasonStatSet, string> = { std: "Standard", adv: "Advanced", sc: "Statcast" };
export const SEASON_SETS: readonly SeasonStatSet[] = ["std", "adv", "sc"];

const c = (key: string, label: string, format: SeasonStatFormat): SeasonStatColumn => ({ key, label, format });

export const SEASON_STAT_COLUMNS: Record<"hitters" | "pitchers", Record<SeasonStatSet, readonly SeasonStatColumn[]>> = {
  hitters: {
    std: [c("pa", "PA", "int"), c("hits", "H", "int"), c("doubles", "2B", "int"), c("hr", "HR", "int"), c("runs", "R", "int"), c("rbi", "RBI", "int"), c("sb", "SB", "int"),
      c("bb", "BB", "int"), c("so", "SO", "int"), c("avg", "AVG", "rate"), c("obp", "OBP", "rate"), c("slg", "SLG", "rate"), c("ops", "OPS", "rate")],
    adv: [c("woba", "wOBA", "rate"), c("wrcPlus", "wRC+", "int"), c("iso", "ISO", "rate"), c("babip", "BABIP", "rate"), c("kPct", "K %", "pct"), c("bbPct", "BB %", "pct"),
      c("chaseRate", "Chase %", "tenth"), c("whiffPct", "Whiff %", "tenth"), c("groundBallPct", "GB %", "pct"), c("lineDrivePct", "LD %", "pct"), c("flyBallPct", "FB %", "pct"),
      c("hrFbRate", "HR/FB", "pct"), c("warFangraphs", "fWAR", "tenth")],
    sc: [c("xwoba", "xwOBA", "rate"), c("xba", "xBA", "rate"), c("xslg", "xSLG", "rate"), c("exitVelocity", "Avg EV", "tenth"), c("batSpeed", "Bat Speed", "tenth"),
      c("barrelPct", "Barrel %", "tenth"), c("hardHitPct", "Hard-Hit %", "tenth"), c("sweetSpotPct", "Sweet Spot %", "tenth"), c("launchAngle", "Launch Angle", "tenth"),
      c("sprintSpeed", "Sprint Speed", "tenth")],
  },
  pitchers: {
    std: [c("ip", "IP", "tenth"), c("wins", "W", "int"), c("losses", "L", "int"), c("saves", "SV", "int"), c("holds", "HLD", "int"), c("era", "ERA", "hundredth"),
      c("whip", "WHIP", "hundredth"), c("so", "K", "int"), c("bb", "BB", "int"), c("k9", "K/9", "tenth"), c("bb9", "BB/9", "tenth"), c("hr9", "HR/9", "tenth")],
    adv: [c("fip", "FIP", "hundredth"), c("xfip", "xFIP", "hundredth"), c("siera", "SIERA", "hundredth"), c("kPct", "K %", "pct"), c("bbPct", "BB %", "pct"), c("kBbPct", "K-BB %", "pct"),
      c("cswPct", "CSW %", "tenth"), c("whiffPct", "Whiff %", "tenth"), c("chaseRate", "Chase %", "tenth"), c("babip", "BABIP", "rate"), c("lobPct", "LOB %", "pct"),
      c("warFangraphs", "fWAR", "tenth")],
    sc: [c("xera", "xERA", "hundredth"), c("xba", "xBA", "rate"), c("xwoba", "xwOBA", "rate"), c("avgFastballVelocity", "FB Velo", "tenth"), c("maxFastballVelocity", "Max Velo", "tenth"),
      c("avgSpinRate", "Spin Rate", "int"),
      // FanGraphs' own short forms; the full words made every column too wide to fit.
      c("stuffPlus", "Stuff+", "int"), c("locationPlus", "Loc+", "int"), c("pitchingPlus", "Pitch+", "int"), c("groundBallPct", "GB %", "pct"),
      c("flyBallPct", "FB %", "pct"), c("hrFbRate", "HR/FB", "pct")],
  },
};

/**
 * The Minors set (each minor-league season, its level beside the year): the player page's Minors tab and the app's
 * stats view read this list. MiLB K % and BB % arrive as fractions ("pct"); the Statcast trio (EV, Brl%, HH%) is
 * AAA-only and blank at the lower levels.
 */
export const MINOR_STAT_COLUMNS: Record<"hitters" | "pitchers", readonly SeasonStatColumn[]> = {
  hitters: [c("pa", "PA", "int"), c("hr", "HR", "int"), c("sb", "SB", "int"), c("avg", "AVG", "rate"), c("obp", "OBP", "rate"), c("slg", "SLG", "rate"), c("ops", "OPS", "rate"),
    c("bbPct", "BB%", "pct"), c("kPct", "K%", "pct"), c("exitVelocity", "EV", "tenth"), c("barrelPct", "Brl%", "tenth"), c("hardHitPct", "HH%", "tenth")],
  pitchers: [c("ip", "IP", "tenth"), c("era", "ERA", "hundredth"), c("whip", "WHIP", "hundredth"), c("so", "K", "int"), c("bb", "BB", "int"), c("k9", "K/9", "tenth"),
    c("kPct", "K%", "pct"), c("bbPct", "BB%", "pct")],
};

/** The sample column that leads a set that does not carry it: plate appearances for hitters, innings for pitchers. */
export const SEASON_LEAD: Record<"hitters" | "pitchers", SeasonStatColumn> = { hitters: c("pa", "PA", "int"), pitchers: c("ip", "IP", "tenth") };

export function fmtSeasonStat(v: number | null | undefined, format: SeasonStatFormat): string {
  if (v == null || !Number.isFinite(Number(v))) return "-";
  const n = Number(v);
  if (format === "int") return String(Math.round(n));
  if (format === "rate") return n.toFixed(3).replace(/^0/, "");
  if (format === "hundredth") return n.toFixed(2);
  if (format === "pct") return (n * 100).toFixed(1);
  return n.toFixed(1);
}

/**
 * His age in `season` from the newest stats row that states one: a season's age is his age on June 30 of it, so it
 * moves one a year (the player card's projection row under his seasons). Null with no row stating an age.
 */
export function seasonAge(rows: readonly { season?: unknown; age?: unknown }[], season: number): number | null {
  let best: { season: number; age: number } | null = null;
  for (const r of rows) {
    const s = Number(r.season), a = Number(r.age);
    if (r.age == null || !Number.isFinite(s) || !Number.isFinite(a)) continue;
    if (!best || s > best.season) best = { season: s, age: a };
  }
  return best ? best.age + (season - best.season) : null;
}
