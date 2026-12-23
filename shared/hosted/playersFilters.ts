/**
 * The Players board's filter rules that the website and the app share (moved here Nov 15 2026 from the client's
 * playersFilters.ts and the server's playersQuery.ts, which each kept a copy): how a stat condition is written and read,
 * a stat off a player's line, the Per Game and Per 600 PA modes, the choices More Filters offers, and the words a filter
 * reads as once it is set (the website's pills, the app's echo). Pure, so both sides test without a DOM or a database.
 */
import { STAT_CATALOG } from "./statCatalog";
import { statShort, type ScoringContext } from "./scoringFormats";

export type StatMode = "totals" | "perGame" | "per600";
export type Op = "gte" | "lte";
export interface StatCond { stat: string; op: Op; value: number }

/** The Columns menu's stat modes, in order. Per 600 PA needs plate appearances on the line, so pitchers never get it. */
export const STAT_MODES: { key: StatMode; label: string }[] = [{ key: "totals", label: "Totals" }, { key: "perGame", label: "Per Game" }, { key: "per600", label: "Per 600 PA" }];

/** More Filters' choices: the age caps, the games-in-seven-days floors, and the probable pitchers' "2+ starts". */
export const AGE_CHOICES = [25, 30] as const;
export const GAMES_CHOICES = [3, 4] as const;
export const STARTS_CHOICE = 2;
/** The most stat conditions one board read applies. */
export const MAX_CONDS = 8;

// ── Stat conditions ─────────────────────────────────────────────────────────

/** `cond=HR:gte:15`, repeatable. Anything malformed is dropped. */
export function parseCond(s: string): StatCond | null {
  const m = /^([A-Za-z0-9_+/]{1,12}):(gte|lte):(-?\d+(?:\.\d+)?)$/.exec(String(s).trim());
  return m ? { stat: m[1].toUpperCase(), op: m[2] as Op, value: Number(m[3]) } : null;
}
export const condParam = (c: StatCond) => `${c.stat}:${c.op}:${c.value}`;

/** The stats a condition can name: the slot's columns, and for pitchers innings and saves plus holds first. */
export const conditionStats = (slot: "H" | "P", statKeys: readonly string[]): string[] => Array.from(new Set([...(slot === "P" ? ["IP", "SVHLD"] : []), ...statKeys]));

// ── Row readers ─────────────────────────────────────────────────────────────

// A rate never divides by games or scales to 600 PA: these, and every rate or percentage the stat catalog lists (BAA,
// K%, ISO; Dec 9 2026: K% read as a per-game count).
const RATE = new Set(["AVG", "OBP", "SLG", "OPS", "ERA", "WHIP", "K9", "BB9", "HR9", "KBB", "K/9", "BABIP", "FIP",
  ...STAT_CATALOG.filter((s) => s.format === "rate3" || s.format === "rate2" || s.format === "pct").map((s) => s.key)]);
export const isRateStat = (k: string) => RATE.has(String(k).toUpperCase());

/** A stat off the player's line; SV+HLD is summed here. */
export function statOf(p: any, key: string): number | null {
  const y = p?.ytd ?? {};
  if (key === "SVHLD") {
    if (y.SVHD != null) return Number(y.SVHD);
    if (y.SV == null && y.HLD == null) return null;
    return Number(y.SV ?? 0) + Number(y.HLD ?? 0);
  }
  const v = y[key];
  return typeof v === "number" && Number.isFinite(v) ? v : v != null && Number.isFinite(Number(v)) ? Number(v) : null;
}

/** A category in the chosen mode: totals as sent, per game over G, per 600 PA over PA. Rate stats never divide. */
export function modeValue(p: any, key: string, raw: number | null, mode: StatMode): number | null {
  if (raw == null || mode === "totals" || isRateStat(key) || key === "IP" && mode === "per600") return raw;
  if (mode === "perGame") {
    const g = Number(p?.ytd?.G ?? 0);
    return g > 0 ? raw / g : null;
  }
  const pa = Number(p?.ytd?.PA ?? 0);
  return pa > 0 ? (raw * 600) / pa : null;
}
/** Per 600 PA works only when the line carries plate appearances. */
export const per600Available = (players: any[]) => players.some((p) => p?.ytd?.PA != null);
/** Whether a board's page can show Per 600 PA: hitters only, and only when a line on it carries plate appearances. */
export const per600Shown = (slot: "H" | "P", players: any[]) => slot === "H" && per600Available(players);
/** The mode the stat columns show: the reader's choice, with Per 600 PA read as totals where it cannot be shown. */
export const shownMode = (mode: StatMode, per600: boolean): StatMode => (mode === "per600" && !per600 ? "totals" : mode);
export const statModeLabel = (mode: StatMode) => STAT_MODES.find((m) => m.key === mode)?.label ?? "Totals";

// ── Words ───────────────────────────────────────────────────────────────────

export const STAT_LABEL: Record<string, string> = { SVHLD: "SV+HLD", K_P: "K", K_B: "K", K9: "K/9", PTS: "Pts" };
/**
 * A stat's short name as a head, chip or choice prints it: these few, else the league's own category's label (pass the
 * league's scoring context) or the stat catalog's short name (K% for KPCT, BAA for OAVG, BB/9 for BB9), never the key
 *.
 */
export const statLabel = (k: string, sctx?: ScoringContext | null) => STAT_LABEL[k] ?? statShort(k, sctx);
const opText = (op: Op) => (op === "gte" ? "at least" : "at most");

export const HIDE_IL_LABEL = "Hide IL";
export const HIDE_DTD_LABEL = "Hide Day-to-Day";
export const PLAYING_TODAY_LABEL = "Playing Today";
export const ageLabel = (max: number) => `${max} and under`;
/** `win` is the seven-day window's label ("Sat 7/11 to Fri 7/17"), or "next 7 days" when the board sends none. */
export const gamesLabel = (min: number, win: string) => `${min}+ games ${win}`;
export const startsLabel = (min: number, win: string) => `${min}+ starts ${win}`;
export const WINDOW_FALLBACK = "next 7 days";

export function rosteredLabel(min: number | null, max: number | null): string | null {
  const lo = min != null && min > 0 ? min : null, hi = max != null && max < 100 ? max : null;
  if (lo == null && hi == null) return null;
  if (lo == null) return `Rostered ${hi}% or less`;
  if (hi == null) return `Rostered ${lo}% or more`;
  return `Rostered ${lo}% to ${hi}%`;
}
export const condLabel = (c: StatCond, sctx?: ScoringContext | null) => `${statLabel(c.stat, sctx)} ${opText(c.op)} ${c.value}`;

/** The More Filters choices, as the website's filter state and the app's query both hold them. */
export interface MoreFilters {
  hideIl: boolean;
  hideDtd: boolean;
  ageMax: number | null;
  rosMin: number | null;
  rosMax: number | null;
  /** Games in the next seven days, 0 for any. */
  gamesMin: number;
  /** Probable starts in the next seven days, 0 for any. */
  startsMin: number;
  playingToday: boolean;
  conds: StatCond[];
}

/**
 * One chip per More Filters choice that is set, in the order the website's pills show them: the words each reads as.
 * Ids: hideIl, hideDtd, age, ros, games, starts, today, then cond0, cond1, ... by the condition's place. `sctx` names a
 * league's own categories in a condition's words.
 */
export function moreFilterChips(f: MoreFilters, win: string, sctx?: ScoringContext | null): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  if (f.hideIl) out.push({ id: "hideIl", label: HIDE_IL_LABEL });
  if (f.hideDtd) out.push({ id: "hideDtd", label: HIDE_DTD_LABEL });
  if (f.ageMax != null) out.push({ id: "age", label: ageLabel(f.ageMax) });
  const ros = rosteredLabel(f.rosMin, f.rosMax);
  if (ros) out.push({ id: "ros", label: ros });
  if (f.gamesMin > 0) out.push({ id: "games", label: gamesLabel(f.gamesMin, win) });
  if (f.startsMin > 0) out.push({ id: "starts", label: startsLabel(f.startsMin, win) });
  if (f.playingToday) out.push({ id: "today", label: PLAYING_TODAY_LABEL });
  f.conds.forEach((c, i) => out.push({ id: `cond${i}`, label: condLabel(c, sctx) }));
  return out;
}

// ── Dates ───────────────────────────────────────────────────────────────────

const md = (iso: string) => { const [, m, dd] = iso.split("-"); return `${Number(m)}/${Number(dd)}`; };
const wk = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
/** "Sat 7/11 to Fri 7/17" for the seven-day window. */
export const windowLabel = (w: { from?: string | null; to?: string | null } | null | undefined): string | null =>
  w?.from && w?.to ? `${wk(w.from)} ${md(w.from)} to ${wk(w.to)} ${md(w.to)}` : null;
export const dayHead = (iso: string) => `${wk(iso)} ${md(iso)}`;
