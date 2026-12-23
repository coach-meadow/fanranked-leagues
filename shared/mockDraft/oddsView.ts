import { TWO_WAY_NAME_MARKERS } from "../baseball/twoWayPlayers";
import { interveningCpuPicks, nextUserOveralls } from "./odds";
import { boardRankOnly, pickLabel, tierBlend } from "./tiers";
import { takenLate } from "./outsideMock";
import type { DraftState, PoolPlayer } from "./types";

/**
 * Presentation helpers for the survival odds in the room (Mock Draft v2
 * item 2b). The numbers come from `shared/mockDraft/odds.ts`
 * (`survivalTable`); this module turns them into bands, the queue headline
 * and the "safe to wait / at risk" outlook. Pure; tested in oddsView.test.ts.
 */

/** Color bands (spec §2): 70%+ green, 40 to 69 amber, under 40 red. */
export const ODDS_BANDS = { high: 0.7, mid: 0.4 } as const;
/** "Likely there" / "likely gone" split for the queue headline and outlook. */
export const LIKELY_THERE = 0.5;
/** Players per position the outlook looks at ("4 of your top 6"). */
export const OUTLOOK_TOP_N = 6;

export type OddsBand = "high" | "mid" | "low";

/** The two picks the room asks about: P(next) and P(next+1). A pick that
 *  adds no CPU pick over the previous target (the snake turn: your next
 *  pick follows this one, or the pick after follows "next") is trivially
 *  100% and is skipped, so each target has strictly more CPU picks before
 *  it than the one before. Empty when the draft is over for you. */
export function oddsTargets(state: DraftState): number[] {
  const out: number[] = [];
  let lastCpu = 0;
  for (const overall of nextUserOveralls(state, 4)) {
    const cpu = interveningCpuPicks(state, overall).length;
    if (cpu <= lastCpu) continue;
    out.push(overall);
    lastCpu = cpu;
    if (out.length === 2) break;
  }
  return out;
}

export function oddsBand(p: number): OddsBand {
  if (p >= ODDS_BANDS.high) return "high";
  if (p >= ODDS_BANDS.mid) return "mid";
  return "low";
}

/** Shown odds never claim a sure thing: a pick is never 100% there or 0% gone. */
export const ODDS_PCT_MIN = 1;
export const ODDS_PCT_MAX = 99;

/** Whole-number percent for display, 1 to 99: anything that rounds to 100 reads 99, to 0 reads 1. The one
 *  formatter every odds chip, tooltip, header line and board target reads; sorting and the sim keep the raw
 *  probability. */
export function oddsPct(p: number): number {
  const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
  return Math.min(ODDS_PCT_MAX, Math.max(ODDS_PCT_MIN, pct));
}

/** "3 of your 6 queued players likely gone before 3.10". Null with an empty
 *  queue. `odds` maps id -> P(next); ids missing from it are skipped. */
export function queueHeadline(state: DraftState, queueIds: readonly string[], odds: ReadonlyMap<string, number>, targetOverall: number): string | null {
  const scored = queueIds.filter((id) => odds.has(id));
  if (scored.length === 0) return null;
  const gone = scored.filter((id) => (odds.get(id) ?? 0) < LIKELY_THERE).length;
  const n = scored.length;
  return `${gone} of your ${n} queued player${n === 1 ? "" : "s"} likely gone before ${pickLabel(state, targetOverall)}`;
}

/** Top `n` available players per primary position, in the room's board
 *  order (tierBlend: ADP + consensus, a dynasty board's rank alone; signal-less players last). */
export function topByPosition(state: DraftState, n = OUTLOOK_TOP_N): Map<string, PoolPlayer[]> {
  const availableSet = new Set(state.available);
  const boardOnly = boardRankOnly(state.pool);
  const sorted = state.pool
    .filter((p) => availableSet.has(p.id) && p.position !== "PICK" && !takenLate(p.position))
    .map((p) => ({ p, blend: tierBlend(p, boardOnly) }))
    .sort((a, b) => {
      if (a.blend == null && b.blend == null) return a.p.id < b.p.id ? -1 : 1;
      if (a.blend == null) return 1;
      if (b.blend == null) return -1;
      return a.blend - b.blend || (a.p.id < b.p.id ? -1 : 1);
    });
  const out = new Map<string, PoolPlayer[]>();
  for (const { p } of sorted) {
    const list = out.get(p.position) ?? [];
    if (list.length >= n) continue;
    list.push(p);
    out.set(p.position, list);
  }
  return out;
}

export interface Outlook {
  /** Positions you can wait on: at least `safeMin` of the top n likely there. */
  safe: Array<{ position: string; likelyThere: number; of: number }>;
  /** Positions about to dry up: at most one of the top n likely there; the
   *  board's best at the position and his odds. */
  atRisk: Array<{ position: string; player: PoolPlayer; p: number }>;
}

/** Safe = 4+ of the top 6 likely there (scaled for smaller lists); at risk =
 *  1 or fewer. Positions in between are not mentioned. */
export function positionOutlook(top: ReadonlyMap<string, PoolPlayer[]>, odds: ReadonlyMap<string, number>): Outlook {
  const safe: Outlook["safe"] = [];
  const atRisk: Outlook["atRisk"] = [];
  for (const [position, players] of top) {
    const scored = players.filter((p) => odds.has(p.id));
    if (scored.length === 0) continue;
    const likelyThere = scored.filter((p) => (odds.get(p.id) ?? 0) >= LIKELY_THERE).length;
    const safeMin = Math.max(2, Math.ceil(scored.length * 4 / OUTLOOK_TOP_N));
    if (likelyThere >= safeMin) safe.push({ position, likelyThere, of: scored.length });
    else if (likelyThere <= 1) atRisk.push({ position, player: scored[0], p: odds.get(scored[0].id) ?? 0 });
  }
  return { safe, atRisk };
}

/** Words after the surname that a short label drops: generational suffixes, and a two-way record's side marker. */
const NAME_SUFFIXES = new Set(["Jr.", "Sr.", "II", "III", "IV", "Jr", "Sr"]);

/** Words before the surname that belong to it: "Elly De La Cruz" is "De La Cruz", not "Cruz". */
const NAME_PARTICLES = new Set(["De", "La", "Las", "Los", "Del", "Della", "Di", "Da", "Dos", "Das", "Van", "Von", "Der", "Den", "Le", "St."]);

/** Last name for the outlook line ("Kittle 18%") and the room's short buttons ("Draft Witt"). A two-way record's
 *  marker reads like a suffix: "Shohei Ohtani DH" is "Ohtani", not "DH". A particle keeps its surname ("Draft De La
 *  Cruz"); the first word is always the given name. */
export function lastName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return name;
  const trailer = (w: string) => NAME_SUFFIXES.has(w) || TWO_WAY_NAME_MARKERS.has(w);
  while (parts.length >= 3 && trailer(parts[parts.length - 1])) parts.pop();
  let from = parts.length - 1;
  while (from > 1 && NAME_PARTICLES.has(parts[from - 1])) from--;
  return parts.slice(from).join(" ");
}

/** "WR (4 of your top 6 likely there), RB (5 of your top 6 likely there)" */
export function safeText(o: Outlook): string {
  return o.safe.map((s) => `${s.position} (${s.likelyThere} of your top ${s.of} likely there)`).join(", ");
}

/** "TE (Kittle 18%), QB (Allen 22%)" */
export function atRiskText(o: Outlook): string {
  return o.atRisk.map((r) => `${r.position} (${lastName(r.player.name)} ${oddsPct(r.p)}%)`).join(", ");
}

/** Sort rows by P(next) (unknown odds trail); stable on ties. */
export function sortByOdds<T extends { id: string }>(rows: readonly T[], odds: ReadonlyMap<string, number>, dir: "asc" | "desc"): T[] {
  return rows
    .map((row, i) => ({ row, i, p: odds.get(row.id) }))
    .sort((a, b) => {
      if (a.p == null && b.p == null) return a.i - b.i;
      if (a.p == null) return 1;
      if (b.p == null) return -1;
      const d = dir === "asc" ? a.p - b.p : b.p - a.p;
      return d || a.i - b.i;
    })
    .map((x) => x.row);
}
