import { fmtInt, fmtIp, fmtPct, fmtProjStat, fmtProjWhole, fmtPts, fmtStat, ordinal } from "./numbers";
import { STAT_CATALOG, STAT_BY_KEY } from "@shared/hosted/statCatalog";
import { isPitcherStat, statShort, type ScoringContext } from "@shared/hosted/scoringFormats";
import { HIT_ORDER, PIT_ORDER, orderCats, orderAllCats } from "@shared/hosted/categoryOrder";
/**
 * Pure text for a roster row (usability plan piece 3): the one-line box
 * score a phone row shows ("1-3, HR, 2 RBI" or "6.0 IP, 2 ER, 7 K, W"),
 * the game line, and the posted-lineup status. Shared by the desktop table
 * and the phone rows so the words match on both.
 */

export type Box = Partial<Record<"AB" | "H" | "HR" | "RBI" | "R" | "SB" | "BB" | "IP" | "ER" | "K_P" | "W" | "L" | "SV" | "HLD" | "QS", number | null>>;

const n = (v: number | null | undefined) => Number(v ?? 0);

/** Today's line for a hitter: hits for at bats, then up to three things that happened. */
export function hitterLine(b: Box): string {
  const extras: string[] = [];
  if (n(b.HR) > 0) extras.push(n(b.HR) === 1 ? "HR" : `${n(b.HR)} HR`);
  if (n(b.RBI) > 0) extras.push(`${n(b.RBI)} RBI`);
  if (n(b.R) > 0) extras.push(`${n(b.R)} R`);
  if (n(b.SB) > 0) extras.push(`${n(b.SB)} SB`);
  if (n(b.BB) > 0) extras.push(`${n(b.BB)} BB`);
  return [`${n(b.H)}-${n(b.AB)}`, ...extras.slice(0, 3)].join(", ");
}

/** Today's line for a pitcher: innings, runs, strikeouts, then the decision. */
export function pitcherLine(b: Box): string {
  // The server sends innings as outs over three; show them the baseball way (0.2, not 0.7).
  const parts = [`${fmtIp(b.IP)} IP`, `${n(b.ER)} ER`, `${n(b.K_P)} K`];
  if (n(b.W) > 0) parts.push("W");
  else if (n(b.L) > 0) parts.push("L");
  if (n(b.SV) > 0) parts.push("SV");
  else if (n(b.HLD) > 0) parts.push("HLD");
  if (n(b.QS) > 0) parts.push("QS");
  return parts.join(", ");
}

/** A whole week's line: every stat with its count, where a day's line above names a decision once and stops at three. */
export function wholeWeekLine(b: Box, pitcher: boolean): string {
  const counts = (keys: [keyof Box, string][]) => keys.filter(([k]) => n(b[k]) > 0).map(([k, word]) => (n(b[k]) === 1 ? (pitcher || k === "HR" ? word : `1 ${word}`) : `${n(b[k])} ${word}`));
  if (!pitcher) return [`${n(b.H)}-${n(b.AB)}`, ...counts([["HR", "HR"], ["RBI", "RBI"], ["R", "R"], ["SB", "SB"], ["BB", "BB"]])].join(", ");
  return [`${fmtIp(b.IP)} IP`, `${n(b.ER)} ER`, `${n(b.K_P)} K`, ...counts([["W", "W"], ["L", "L"], ["SV", "SV"], ["HLD", "HLD"], ["QS", "QS"]])].join(", ");
}

/**
 * The first stat cell on a roster row: hits for at bats, or
 * innings, the way Yahoo leads its line; a dash pair until the player has
 * played. The phone stat line and the desktop day table both use it; a
 * projected line prints as leadCell prints it (whole hits and at-bats,
 * innings to the tenth) on both.
 */
export function leadStat(p: { played?: boolean; box?: Box | null } | null | undefined, pitcher: boolean, projected = false): string {
  return rowLeadCell(pitcher ? "IP" : "HAB", p, projected);
}

/** The lead cell of a team's totals line: hits for at bats, or innings; a dash pair when there is no line at all
 *  (a projected period Frank has no run for). */
export function leadTotal(t: { readonly [k: string]: unknown } | null | undefined, pitcher: boolean, projected = false): string {
  // Every real totals side carries H and AB (zeros before anyone plays); an empty one is no line at all.
  if (!t || (t.H == null && t.AB == null && t.IP == null)) return pitcher ? "-" : "-/-";
  return leadCell(pitcher ? "IP" : "HAB", t as LeadValues, projected);
}

/**
 * The columns ahead of the league's categories (Team Page Views, Oct 29 2026): hits for at-bats, plate appearances,
 * starts, innings. Stats lead with H/AB or IP; Projections add PA for hitters and Starts for pitchers.
 */
export type LeadKey = "HAB" | "PA" | "GS" | "IP";
export const LEAD_LABEL: Record<LeadKey, string> = { HAB: "H/AB", PA: "PA", GS: "Starts", IP: "IP" };
/** A row's box score (plus its projected PA or starts), or a totals side: H, AB, PA, GS and IP are read. */
type LeadValues = Record<string, number | null | undefined>;

/**
 * One lead cell, for a row (null until he has a line: "-/-" or "-") or a totals side. An actual line counts whole
 * and innings in thirds; a projected one rounds hits, at-bats and plate appearances to whole numbers and prints starts and innings to the tenth. A count the
 * line does not carry (a reliever's starts) is "-". `whole`: a full projected season's starts and innings whole too.
 */
export function leadCell(key: LeadKey, v: LeadValues | null, projected = false, whole = false): string {
  if (!v) return key === "HAB" ? "-/-" : "-";
  // A season's 1,000 or more at-bats or plate appearances print with the comma ("1,312/5,021").
  if (key === "HAB") return projected ? `${fmtInt(n(v.H))}/${fmtInt(n(v.AB))}` : `${fmtStat("H", n(v.H))}/${fmtStat("AB", n(v.AB))}`;
  if (projected && whole) return key !== "IP" && v[key] == null ? "-" : fmtProjWhole(key, n(v[key]));
  if (key === "IP") return projected ? fmtProjStat("IP", n(v.IP)) : fmtIp(v.IP);
  if (key === "PA" && projected) return v.PA == null ? "-" : fmtInt(n(v.PA));
  return projected ? fmtProjStat(key, v[key]) : v[key] == null ? "-" : fmtStat(key, n(v[key]));
}

/** A roster row's lead cell: his box score, plus the projected PA or starts team-day sends on a projected row (`lead`). */
export function rowLeadCell(key: LeadKey, p: { played?: boolean; box?: Box | null; lead?: Partial<Record<"PA" | "GS", number | null>> | null } | null | undefined, projected = false, whole = false): string {
  return leadCell(key, p?.played ? { ...(p.box ?? {}), ...(p.lead ?? {}) } : null, projected, whole);
}

/** Rate categories need room for ".310" and "3.45"; counting stats do not. */
const RATE = new Set([...STAT_CATALOG.filter((s) => s.format === "rate3" || s.format === "rate2" || s.format === "pct").map((s) => s.key), "K/9"]);
export const isRateCat = (c: string) => RATE.has(c.toUpperCase());
export function colWeight(c: string, lead = false): number {
  if (lead) return 1.35;
  return isRateCat(c) ? 1.3 : 0.85;
}

/**
 * The phone band's column template: the day totals strip, the
 * roster rows and the free agent rows share it, so their stat columns line
 * up top to bottom. The lead cell (H/AB or IP) gets 1.4, a ratio stat 1.25,
 * a counting stat 1. `lead` says the first key is the lead cell (true for
 * the first chunk of a wrapped band). Keys are category keys, or "PTS".
 */
export function bandTemplate(keys: string[], lead: boolean, dense = false): string {
  const w = (k: string, i: number) => (dense ? (lead && i === 0 ? 1.9 : isRateCat(k) ? 1.2 : 0.85) : lead && i === 0 ? 1.4 : isRateCat(k) ? 1.25 : 1);
  return keys.map((k, i) => `minmax(0, ${w(k, i)}fr)`).join(" ");
}

/**
 * The phone stat line, set like a box score: one row, each column exactly as wide as
 * its widest value or label in the group (every row plus the totals), and the width left over shared out as equal
 * gaps of at least BOX_GAP (the grid's `justify-content: space-between`). H/AB or IP sits flush left, every category
 * right-aligned so decimals stack. When the columns and gaps pass the row's width the line scrolls sideways.
 * `measure` gives a text's width in pixels in the font it is drawn in (labels 10px bold, values 11.5px bold).
 */
export const BOX_GAP = 6;
export interface BoxColumn { label: string; values: string[] }
export function boxWidths(cols: BoxColumn[], measure: { label: (t: string) => number; value: (t: string) => number }): number[] {
  return cols.map((c) => Math.ceil(Math.max(measure.label(c.label), ...c.values.map((v) => measure.value(v)))) + 1);
}
export const boxTemplate = (widths: number[]): string => widths.map((w) => `${w}px`).join(" ");
/** The narrowest the line can be: every column plus the minimum gaps. */
export const boxMinWidth = (widths: number[]): number => widths.reduce((a, w) => a + w, 0) + BOX_GAP * Math.max(0, widths.length - 1);

/**
 * Points lead a points league's stat line, in bold navy: the team page's tables, its
 * totals strip, the phone rows and the Team Log all put Pts first and dress it with this.
 */
export const PTS_EMPHASIS = "font-bold text-secondary dark:text-foreground";

/** A roster row's stat line on the phone: the day's points first in a points league, then H/AB or IP and each
 *  category. A projected line prints as the desktop table prints it (leadCell, fmtProjStat). */
export function boxRowCells(p: { played?: boolean; pitcher?: boolean; box?: Box | null; stats?: Record<string, number | null> | null; points?: number | null } | null, cats: string[], pitcher: boolean, points: boolean, projected = false): string[] {
  return [...(points ? [p?.played ? fmtPts(p.points ?? 0) : "-"] : []), leadStat(p, pitcher, projected), ...cats.map((c) => rowStat(c, p, projected ? fmtProjStat : fmtStat))];
}

/** A group's totals line in the same columns, points first in a points league. */
export function boxTotalCells(t: Record<string, any> | null | undefined, cats: string[], pitcher: boolean, points: boolean, projected = false): string[] {
  return [...(points ? [fmtPts(t?.points ?? 0)] : []), leadTotal(t, pitcher, projected), ...cats.map((c) => (projected ? fmtProjStat : fmtStat)(c, t?.[c]))];
}

/**
 * Dense past eight columns: a season line like
 * "133/519" needs more room than a day line, so a band of season totals with
 * nine or ten cells drops to 11px type, gives the lead cell a bigger share
 * and keeps a 2px gap between cells. The Team tab's day lines are short and
 * stay on the regular template. Past ten cells the band wraps as before.
 */
export const DENSE_AT = 8;
export const isDenseBand = (cells: number, wrap: boolean) => !wrap && cells > DENSE_AT;

/**
 * A stat cell for a roster row. A rate stat is "–" until the player has an
 * at bat (or an out recorded); after that a 0-for-3 day reads .000, not a
 * dash. Counting stats are 0 once the player has played.
 */
export function rowStat(c: string, p: { played?: boolean; pitcher?: boolean; box?: Box | null; stats?: Record<string, number | null> | null } | null, fmt: (c: string, v: number | null | undefined) => string): string {
  if (!p || !p.played) return "-";
  const v = p.stats?.[c];
  if (isRateCat(c)) {
    const hasBase = p.pitcher ? Number(p.box?.IP ?? 0) > 0 : Number(p.box?.AB ?? 0) > 0;
    if (v == null) return hasBase ? fmt(c, 0) : "-";
    return fmt(c, v);
  }
  return fmt(c, v ?? 0);
}

export function boxLine(p: { played?: boolean; pitcher?: boolean; box?: Box | null }): string {
  if (!p.played || !p.box) return "";
  return p.pitcher ? pitcherLine(p.box) : hitterLine(p.box);
}

/**
 * The categories matchup's Day line: hits for at-bats (or innings), then the league's categories on
 * that side as the server stated them ("1-4, 2 R, 1 HR, .250 AVG"). A counting category he has none of is left out;
 * a rate category shows once he has an at-bat (or an out). Empty until he has played.
 */
export function catDayLine(p: { played?: boolean; pitcher?: boolean; box?: Box | null; stats?: Record<string, number | null> | null }, cats: readonly string[], fmt: (c: string, v: number | null | undefined) => string, sctx?: ScoringContext | null): string {
  if (!p.played) return "";
  const b = p.box ?? {};
  const parts = [p.pitcher ? `${fmtIp(b.IP)} IP` : `${n(b.H)}-${n(b.AB)}`];
  // The lead already says a hitter's hits and at-bats and a pitcher's innings, so those categories never repeat ("2-4, 2 H").
  const inLead = (c: string) => (p.pitcher ? c === "IP" : c === "H" || c === "AB");
  for (const c of cats) {
    if (inLead(c) || (!isRateCat(c) && !n(p.stats?.[c]))) continue;
    const v = rowStat(c, p, fmt);
    if (v !== "-") parts.push(`${v} ${statShort(c, sctx)}`);
  }
  return parts.join(", ");
}

/** "@ SD · 6:40 PM", "v BOS · LIVE", "v BOS · Final", or "No game". */
export function gameLine(g: any, time: (iso: string) => string): string {
  if (!g) return "No game";
  const when = g.status === "Scheduled" || g.status === "Pre-Game" ? time(g.start) : g.live ? "LIVE" : g.status;
  return `${g.home ? "v" : "@"} ${g.opp} · ${when}${g.round ? ` · ${g.round}` : ""}`;
}

/**
 * The game cell's state: a game not started, in progress, or
 * over each gets its own look, so the column reads at a glance.
 *   upcoming  "4:05 PM" (or "Warmup"), plain
 *   live      "Bot 5th" in green, then the score, the player's team first
 *   final     "Final" and the score, dimmed
 *   off       the feed's word for it ("Postponed", "Delayed Start"), dimmed
 *   none      "No game"
 */
export type GameState = "none" | "upcoming" | "live" | "final" | "off";
export interface GameParts { state: GameState; when: string; score: string | null; also: string | null }

/** The score with the player's team first: "5-3" for a home team up 5-3, or null until the feed has one. */
export function scoreText(g: any): string | null {
  return sideScore(g)?.text ?? null;
}

function partsOf(g: any, time: (iso: string) => string): { state: GameState; when: string; score: string | null } {
  const status = String(g.status ?? "");
  if (status === "Scheduled" || status === "Pre-Game") return { state: "upcoming", when: time(g.start), score: null };
  if (/^Warmup/i.test(status)) return { state: "upcoming", when: "Warmup", score: null };
  if (g.final || /^(Final|Game Over|Completed Early)/i.test(status)) return { state: "final", when: "Final", score: scoreText(g) };
  if (g.live) return { state: "live", when: g.score?.inning ?? "LIVE", score: scoreText(g) };
  return { state: "off", when: status || "No game", score: null };
}

export function gameParts(g: any, time: (iso: string) => string): GameParts {
  if (!g) return { state: "none", when: "No game", score: null, also: null };
  const main = partsOf(g, time);
  const when = `${g.number ? `G${g.number} ` : ""}${main.when}`;
  // A doubleheader (hardening plan 0.9) keeps its other game on a smaller line: "G2 4:15 PM", "G1 Final 5-3".
  let also: string | null = null;
  if (g.also) {
    const o = partsOf(g.also, time);
    also = `G${g.also.number ?? 2} ${o.when}${o.score ? ` ${o.score}` : ""}`;
  }
  return { state: main.state, when: g.round ? `${when} · ${g.round}` : when, score: main.score, also };
}

/**
 * The phone game run, one line beside the name, read like a scoreboard:
 * "vs PIT 4:05 PM" before first pitch, "@ PIT T5 0-1" while it is on, "vs PIT F 7-8" once it is over. The score is
 * the player's team's first, toned up (ahead), down (behind) or flat (tied). A game that is off reads the feed's
 * word ("Postponed").
 */
export type ScoreTone = "up" | "down" | "flat";
export interface GameRun { at: "vs" | "@"; opp: string; state: GameState; when: string | null; inning: string | null; score: string | null; tone: ScoreTone | null }

/** The half-inning the way the run prints it: "T5", "B9", "Mid 5", "End 5"; null until the feed has it. */
export function shortInning(s: { half?: string | null; inningNo?: number | null } | null | undefined): string | null {
  const no = s?.inningNo;
  if (!no) return null;
  if (s?.half === "top") return `T${no}`;
  if (s?.half === "bottom") return `B${no}`;
  if (s?.half === "middle") return `Mid ${no}`;
  if (s?.half === "end") return `End ${no}`;
  return null;
}

/** The score from the player's side ("0-1" while his team trails 1-0) and its tone; null until the feed has one. */
export function sideScore(g: any): { text: string; tone: ScoreTone } | null {
  const s = g?.score;
  if (!s || typeof s.home !== "number" || typeof s.away !== "number") return null;
  const mine = g.home ? s.home : s.away;
  const theirs = g.home ? s.away : s.home;
  return { text: `${mine}-${theirs}`, tone: mine > theirs ? "up" : mine < theirs ? "down" : "flat" };
}

export function gameRun(g: any, time: (iso: string) => string): GameRun | null {
  if (!g) return null;
  const { state, when } = partsOf(g, time);
  const base = { at: (g.home ? "vs" : "@") as "vs" | "@", opp: String(g.opp ?? ""), state };
  if (state === "upcoming" || state === "off") return { ...base, when, inning: null, score: null, tone: null };
  const sc = sideScore(g);
  const inning = state === "final" ? "F" : shortInning(g.score) ?? (sc ? null : "Live");
  return { ...base, when: null, inning, score: sc?.text ?? null, tone: sc?.tone ?? null };
}

/**
 * The phone slot chip: "go", dark green, while the player can still move (his game has not
 * started, or he has no game that day); "set", white, once it has. The server's lock decides (a past day and a
 * locked week read locked too), never the client's clock.
 */
export const chipState = (p: { locked?: boolean } | null | undefined): "go" | "set" => (p?.locked ? "set" : "go");

/**
 * A matchup Day view row's line before (or without) a stat: "No game" with no game that day,
 * "Not started" until it starts, "In progress" while it is on and he has no line yet, the feed's word for a game
 * that is off ("Postponed"), and "Did not play" / "Did not pitch" only once his game is over. The row's game is the
 * live one, else the next to start, else the last (team-day's pick), so a doubleheader reads final only when both are.
 */
export function noLineText(g: any, pitcher: boolean, time: (iso: string) => string): string {
  if (!g) return "No game";
  const s = gameParts(g, time).state;
  if (s === "upcoming") return "Not started";
  if (s === "live") return "In progress";
  if (s === "off") return String(g.status ?? "") || "No game";
  return pitcher ? "Did not pitch" : "Did not play";
}

/**
 * The matchup screen's game cell: "@NYY 2-1 F/10", "TOR 7-6 Final",
 * "@SD 2-3 Bot 5th", "@SD 7:05 PM" or "No game". The player's team's score first, extra innings as F/10.
 */
export function shortGameText(g: any, time: (iso: string) => string): string {
  if (!g) return "No game";
  const p = gameParts(g, time);
  const at = `${g.home ? "" : "@"}${g.opp}`;
  const extra = /(\d+)(st|nd|rd|th)/i.exec(String(g.score?.inning ?? ""));
  const when = p.state === "final" && extra && Number(extra[1]) > 9 ? `F/${extra[1]}` : p.when;
  return [at, p.score, when].filter(Boolean).join(" ");
}

/**
 * Lineup status: the same posted-lineup and probable-starter
 * feeds One and Done uses. Hitters: "Batting 3rd" once the lineup posts, or
 * "Not starting" if it posted without them. Pitchers: "Probable starter" for
 * the announced arm, "Not starting" for a starter who is not it.
 */
export function lineupText(p: any): string {
  const l = p.lineup;
  if (!l) return "";
  if (p.pitcher) {
    if (l.probable === true) return "Probable starter";
    const sp = (p.positions ?? []).map((x: string) => x.toUpperCase()).includes("SP");
    if (l.probable === false && sp) return "Not starting";
    return l.probable == null && sp ? "Probable TBD" : "";
  }
  if (l.batting != null) return `Batting ${ordinal(l.batting)}`;
  return l.posted ? "Not starting" : "Lineup pending";
}

/** Category keys as the shell prints them: K_P is K, K9 is K/9 (hardening plan 0.9); every other key from the stat catalog,
 *  and a league's Build a Stat category by its own label when the scoring context is passed. */
export const catLabel = (c: string, sctx?: ScoringContext | null): string => statShort(c, sctx);
/** The Title Case long name a picker shows ("Total Bases"). */
export const catName = (c: string): string => STAT_BY_KEY.get(c)?.name ?? c;

export { HIT_ORDER, PIT_ORDER, orderCats, orderAllCats };
/** Is this category on the pitching side? A league's Build a Stat category says so itself, so pass the
 *  league's scoring context (`useLeagueScoring()`); without it a custom key reads as hitting. */
export const isPitchCat = (c: string, sctx?: ScoringContext | null) => isPitcherStat(String(c), sctx);
/** A winning percentage the baseball way: .625, never 62.5. */
export const pctText = fmtPct;
