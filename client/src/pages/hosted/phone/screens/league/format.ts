/**
 * Slice H3 (League, Standings, Matchups, Tables): the words and classes the hosted phone screens print, as pure
 * functions so they test without a DOM. No league rules live here: records, ranks, winners, games back and the
 * matchup order come from the reads and the shared helpers; these only word and class them the spec's way.
 */
import { fmtPct, ordinal, fmtMove, fmtMoney } from "../../../fun/numbers";
import type { MoveAsset, MoveModel } from "../../../fun/MoveCard";

/** Join the present parts with " · " (the spec's separator). */
export const dots = (...parts: (string | null | undefined | false)[]): string => parts.filter((p): p is string => !!p).join(" · ");

/** Title Case for a read's own lower-case words ("2027 · 10 teams" -> "2027 · 10 Teams"). Words after the first stay
 *  lower when they are short joining words. */
export function titleWords(s: string | null | undefined): string {
  const small = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to", "vs"]);
  return String(s ?? "").split(" ").map((w, i) => (i > 0 && small.has(w) ? w : w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

/** The line under a team's name (spec: "You", "Open Team", or the manager). Null when nothing is known. */
export function managerWord(f: { id: string; open?: boolean | null; manager?: string | null } | null | undefined, myFranchiseId: string | null): string | null {
  if (!f) return null;
  if (myFranchiseId && f.id === myFranchiseId) return "You";
  if (f.open) return "Open Team";
  const m = String(f.manager ?? "").trim();
  return m || null;
}

/** "1 Move", "0 Moves". */
export const movesText = (n: number): string => `${n} ${n === 1 ? "Move" : "Moves"}`;

/** The standings line under the record: ".641 · Leads" or ".544 · 38.5 GB". */
export function pctGbText(pct: number | null | undefined, gb: string): string {
  return `${fmtPct(pct)} · ${gb === "-" || gb === "" ? "Leads" : `${gb} GB`}`;
}

/** The Last 5 squares (.l5 i): the last `slots` weeks oldest first, "" for a week still to play. */
export function lastFive(seq: readonly string[], slots = 5): ("w" | "l" | "t" | "")[] {
  const last = seq.slice(-slots).map((s) => (s === "W" ? "w" : s === "L" ? "l" : "t") as "w" | "l" | "t");
  return [...last, ...Array.from({ length: Math.max(0, slots - last.length) }, () => "" as const)];
}

/** A matchup card's category box class (today's colors): "l" navy the left team won, "r" green the right team won,
 *  "t" gray tied or not decided. `leftSide` is the side ("a" or "b") drawn on the left. */
export function boxClass(winner: string | null | undefined, leftSide: "a" | "b"): "l" | "r" | "t" {
  if (winner === leftSide) return "l";
  if (winner === "a" || winner === "b") return "r";
  return "t";
}

/** The League home hero's category box (spec redesign): "w" green you won it, "l" red they did, "" tied or open. */
export function homeBoxClass(winner: string | null | undefined, mySide: "a" | "b"): "w" | "l" | "" {
  if (winner === mySide) return "w";
  if (winner === "a" || winner === "b") return "l";
  return "";
}

/** The four totals under a team on the Categories view (spec: "947 R · 251 HR · 212 SB · .260 AVG"): the classic
 *  headline categories first, filled from the band's own order. */
export function headlineCats(cats: readonly string[], pitching: boolean): string[] {
  const prefer = pitching ? ["W", "K_P", "K", "ERA", "WHIP", "SV"] : ["R", "HR", "SB", "AVG", "RBI"];
  const picked = prefer.filter((c) => cats.includes(c));
  for (const c of cats) if (picked.length < 4 && !picked.includes(c)) picked.push(c);
  return picked.slice(0, 4);
}

/** A width for a bar to scale against the largest value, as a CSS percent ("82.4%"). */
export const barWidth = (v: number, max: number): string => `${max > 0 ? Math.max(0, Math.min(100, (v / max) * 100)).toFixed(1) : "0"}%`;

/** Power Rankings' line under a team: "Standings 6th ▲5 · Last 3: 2-1". */
export function powerLine(t: { place?: number | null; move?: number | null; form?: string | null }): string {
  const place = t.place != null ? `Standings ${ordinal(t.place)}${t.move ? ` ${fmtMove(t.move)}` : ""}` : null;
  const last3 = t.form ? `Last 3: ${String(t.form).replace(/ last 3$/, "")}` : null;
  return dots(place, last3);
}

/** A weekday from an ISO day ("Sun"). */

/** "Wed, Jul 8" from an ISO time or day. */
export const shortDate = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const d = new Date(String(iso).length <= 10 ? `${iso}T12:00:00Z` : String(iso));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" });
};

/** One Recent Moves row in plain words (spec: "<b>Rally Boys</b> won Carson Williams for $11 / Dropped Jose Altuve ·
 *  Wed, Jul 8", tagged Claim), over today's ledger card (TransactionLedger toMove: who, which players, the commissioner's
 *  notes, the status). `teams` are bolded by the caller; `tag` is today's chip word (TransactionLedger verbOf). */
const noteText = (n: unknown): string | null => (typeof n === "string" && n ? n : null);
export interface MoveWords { teams: string[]; verb: string; sub: string; tag: string; trade: boolean }
export function moveWords(m: MoveModel, t: { status?: string; payload?: { bid?: number | string | null } | null }, tag: string): MoveWords {
  const when = shortDate(m.at);
  const status = m.status?.text ?? null;
  const names = (list: MoveAsset[]) => list.map((x) => x.name).join(" and ");
  if (m.kind === "trade") {
    const sides = m.sides ?? [];
    const [x, y] = sides;
    // What the first-named team gave up (the second side's gets), then what it got, so "A and B traded P for Q" reads
    // as A sending P.
    const swap = x && y ? [names(y.assets), names(x.assets)].filter(Boolean) : [];
    return { teams: sides.slice(0, 2).map((sd) => sd.teamName), verb: "traded", sub: dots(swap.length === 2 ? `${swap[0]} for ${swap[1]}` : swap[0] ?? null, status, when), tag, trade: true };
  }
  const teams = [m.teamName ?? "A team"];
  const add = m.added[0];
  const drop = m.dropped[0];
  const dropped = drop ? `Dropped ${drop.name}` : null;
  if (m.kind === "claim") {
    const bid = t.status === "executed" && t.payload?.bid ? ` for ${fmtMoney(Number(t.payload.bid))}` : "";
    return { teams, verb: `${t.status === "executed" ? "won" : "claimed"} ${add?.name ?? "a player"}${bid}`, sub: dots(dropped, status, when), tag, trade: false };
  }
  // A commissioner's move keeps today's note ("Placed by the commissioner", "Moved to Mud Hens by the commissioner").
  if (m.kind === "commish") return { teams, verb: add ? `got ${add.name}` : drop ? `lost ${drop.name}` : "had a commissioner move", sub: dots(noteText((add ?? drop)?.note), status, when), tag, trade: false };
  if (add) return { teams, verb: `added ${add.name}`, sub: dots(dropped, status, when), tag, trade: false };
  if (drop) return { teams, verb: `dropped ${drop.name}`, sub: dots(status, when), tag, trade: false };
  return { teams, verb: "made a move", sub: dots(status, when), tag, trade: false };
}

/** "Mon, Jul 6 to Sun, Jul 12." from a week's dates. */
export function weekDatesLine(startsOn: string | null | undefined, endsOn: string | null | undefined, dayFmt: (d: string) => string): string {
  if (!startsOn || !endsOn) return "";
  return `${dayFmt(String(startsOn).slice(0, 10))} to ${dayFmt(String(endsOn).slice(0, 10))}`;
}


/** The closed season button's words on the League tab (spec: "2026 Season"), whichever season it shows. The open list
 *  keeps today's picker labels (shared/hosted/seasonView.ts currentSeasonLabel). */
export const seasonButtonLabel = (season: number): string => `${season} Season`;

/** The standings footnote (spec: "Ties break by head to head, then points for, then division."): each tiebreaker key
 *  in plain words, never the raw "h2h". */
const TIE_WORDS: Record<string, string> = { h2h: "head to head", points_for: "points for", category_wins: "category wins", draft_position: "reverse draft position", division: "division" };
export const tieBreakLine = (keys: readonly string[]): string => `Ties break by ${keys.map((k) => TIE_WORDS[k] ?? k.replace(/_/g, " ")).join(", then ")}.`;
