/**
 * The hosted phone Team screen's formatting (spec block `team`, tools/s1.mjs trow): how a roster row's right side, its
 * marks and its stat columns are written. Formatting only: the game, the lineup and the lock come from team-day as
 * today's phone table reads them (fun/rosterRow.ts gameRun, lineupText, chipState; fun/teamFirst.ts openLabel).
 */
import { gameRun, lineupText, type ScoreTone } from "../../../fun/rosterRow";
import { openLabel } from "../../../fun/teamFirst";
import { seasonValueRead } from "@shared/baseball/seasonValueRead";
import { usd } from "../../primitives/money";
import type { ValueView } from "@shared/baseball/valueViews";

/** Labels whose column holds a rate (".268", "3.00"): the spec gives them the wider share of the row. */
const RATE = new Set(["AVG", "OBP", "SLG", "OPS", "ERA", "WHIP", "K/9", "BB/9", "K/BB", "H/9", "HR/9", "FPCT", "WPCT", "OBA", "BABIP", "ISO", "K%", "BB%"]);
const isRate = (l: string) => RATE.has(l.toUpperCase()) || l.includes("%");

/**
 * The stat line's columns under the column heads, as the spec draws them: the lead column (H/AB, IP or Pts) widest,
 * counting stats narrow, rates wider ("1.25fr repeat(6,.78fr) repeat(3,1fr)" for the hitters' ten, "1.1fr
 * repeat(6,.8fr) repeat(3,1.05fr)" for the pitchers').
 */
export function statCols(labels: readonly string[], pitcher: boolean): string {
  const lead = pitcher ? "1.1fr" : "1.25fr";
  const count = pitcher ? ".8fr" : ".78fr";
  const rate = pitcher ? "1.05fr" : "1fr";
  return labels.map((l, i) => (i === 0 ? lead : isRate(l) ? rate : count)).join(" ");
}
/** The rank's head in Offseason Mode's stat line. */
export const RANK_HEAD = "#";

/**
 * Offseason Mode's stat line: the rank
 * is the first cell, a counting stat's share of the line (at least 28px), then statCols' own shares, each with a floor
 * so a full season's figure never spills into its neighbor at 360 wide (H/AB "174/591" is 51px in Inter 12px): H/AB
 * 52px, IP and Pts 36px, a rate 30px, a count 22px. The columns stay in the order they come (orderCats).
 */
export function offseasonStatCols(labels: readonly string[], pitcher: boolean): string {
  const shares = statCols(labels, pitcher).split(" ");
  const floor = (l: string) => (l === "H/AB" ? 52 : l === "IP" || l === "Pts" ? 36 : isRate(l) ? 30 : 22);
  return ["minmax(28px,.78fr)", ...labels.map((l, i) => `minmax(${floor(l)}px,${shares[i]})`)].join(" ");
}

/**
 * Offseason Mode's two figures on a row: the rank as the stat line's first cell ("12", or "-") and the
 * $ beside the name in whole dollars (the kit's usd: "$21", "-$2", "$1,250"). The season they read is the one the bar names, so the row repeats no year. The
 * read (Gross, Rate or Net) applies to an earned season; a projected one carries Gross only (as seasonValueParts).
 */
export function offseasonFigures(p: any, which: { kind: "earned" | "projected"; season: number | null } | null, view: ValueView): { rank: string; dollars: string } {
  const v = seasonValueRead(p?.seasonValue, which?.kind === "earned" ? view : "gross");
  return { rank: v.rank != null ? String(v.rank) : "-", dollars: usd(v.dollars) };
}

/**
 * What the Team tab draws over the roster: the totals strip and the line of dates under the control bar. Neither in the
 * whole offseason, whatever the date, so a
 * league dated in December reads as one in February. `offseason` is the league's Offseason Mode (seasonMode); in
 * season both show as today's day view decides.
 */
export function teamTopLines(o: { offseason: boolean; totalsShow: boolean; coverDates: string | null }): { totals: boolean; dates: string | null } {
  return o.offseason ? { totals: false, dates: null } : { totals: o.totalsShow, dates: o.coverDates };
}

/** The lineup mark before the game (today's LineupMark): the batting spot, P for the announced starter, an X when he
 *  sits out of a posted lineup, nothing otherwise (and nothing in a reserve spot or without a game). */
export function lineupMark(p: any, reserve: boolean): { text: string; out: boolean } | null {
  if (reserve || !p?.lineup || !p?.game) return null;
  const l = p.lineup;
  if (!p.pitcher && l.batting != null) return { text: String(l.batting), out: false };
  if (p.pitcher) return l.probable === true ? { text: "P", out: false } : null;
  return lineupText(p) === "Not starting" ? { text: "✕", out: true } : null;
}

/** A hitter in a lineup spot left out of the posted lineup: the row tints red (spec `.pr.nl`). */
export const notInLineup = (p: any, reserve: boolean): boolean => !!p && !reserve && !p.pitcher && lineupText(p) === "Not starting";

/** The game at the right of the name line, as a scoreboard: "@ WSH", then the time, or "F" / the inning and the score
 *  toned for his team. Null with no game (the row reads "No Game"); null too while he is on the IL, as today. */
export interface GameText { head: string; when: string | null; inning: string | null; score: string | null; tone: ScoreTone | null }
export function gameText(p: any, time: (iso: string) => string): GameText | null | "none" {
  if (p?.onIl && !p.injuryTag) return null;
  const r = gameRun(p?.game, time);
  if (!r) return "none";
  return { head: `${r.at} ${r.opp}`, when: r.when, inning: r.inning, score: r.score, tone: r.tone };
}

const cap = (w: string) => (w === "a" ? w : w[0].toUpperCase() + w.slice(1));
/** An open spot's line in Title Case: "3 Open IL Spots", "1 Open MiLB Spot" (today's openLabel, capitalized as the spec writes it). */
export const openLine = (slot: string, n: number): string => openLabel(slot, n).split(" ").map((w) => (/^[a-z]/.test(w) ? cap(w) : w)).join(" ");

/** The Total line's label: "Total, Starters · 10 Played". */
export function totalLabel(o: { slots: boolean; showPlayed: boolean; played: number | null | undefined }): string {
  const parts = [o.slots ? "Starters" : "", o.showPlayed ? `${o.played ?? 0} Played` : ""].filter(Boolean);
  return parts.length ? `Total, ${parts.join(" · ")}` : "Total";
}
