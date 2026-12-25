/**
 * Trade history, stage 3: what a trade earned each side.
 *
 * Two numbers per side, per season, from the trade to today:
 *  - Total Value Since the Trade: every dollar the players a side received
 *    earned after the trade, wherever they played. A pick counts the player
 *    taken with it, from the draft on.
 *  - Value to the Team: only the dollars earned while on the team that traded
 *    for them. When that team flipped a player (or a pick), it is credited
 *    with what came back, followed the same way; a drop ends the credit. A
 *    return shared by several outgoing assets is split by what each was worth
 *    at the flip: its dollars over the
 *    365 days before, whoever held it, with a $1 floor so a prospect or a pick
 *    still carries a share.
 *
 * A season's dollars are prorated by days on the roster inside that season's
 * window (Opening Day to the last game; the current season to today).
 *
 * Exact and estimated: where a season has a Team Log (each
 * day's real lineups), Value to the Team counts only what a player did on the
 * days he was started (bench, injured and minors days count $0, and a bad
 * stretch counts only when he was in the lineup). A season without one keeps
 * the day proration, floored at $0 a season. Total Value Since the Trade is
 * unchanged: every day, negatives and all. Each trade says whether its Value
 * to the Team is exact, and if not, why.
 * Pure: the server hands in trades, stints, prices and draft results.
 */
import { heldShare, daysInclusive, type SeasonWindow } from "./tradeHistoryPricing";
import type { Stint } from "./tradeHistoryStints";
import { andList } from "../words";
import { tenths } from "./money";

// ── Inputs ──────────────────────────────────────────────────────────────────

export interface WalkPlayerMove { ref: string; from: string; to: string }
export interface WalkPickMove {
  /** The pick's identity across trades: "<draft year>|<round>|<original owner>" (imported) or a pick row id (native). */
  pick: string;
  round: number;
  year: number | null;
  /** The team the pick originally belonged to, as named. */
  originalName: string | null;
  from: string;
  to: string;
}
export interface WalkOtherMove { kind: string; amount: number | null; from: string; to: string; /** The season Fantrax names on traded cap space or claim budget. */ year?: number | null }
export interface WalkTrade {
  id: string;
  source: "import" | "native";
  season: number;
  at: string;
  players: WalkPlayerMove[];
  picks: WalkPickMove[];
  other: WalkOtherMove[];
  /** Owner id to the team's name when it made the trade. */
  names: Record<string, string>;
}
/**
 * How sure a pick's player is: certain (the draft shows it), guess (read from the draft order
 * or another year), missing (no player found), pending (its draft is still to come), confirmed (the commissioner
 * said so, or the pick went unused).
 */
export type PickStatus = "certain" | "guess" | "missing" | "pending" | "confirmed";
/** Who a pick became: the player taken with it, by whom and when. */
export interface PickResult { ref: string | null; name: string | null; owner: string | null; at: string | null; inferred: boolean; note: string | null; status?: PickStatus }

export interface WalkInput {
  trades: WalkTrade[];
  stints: Map<string, Stint[]>;
  /** Season to its window as of today (a season in progress runs to today). Seasons before Opening Day are absent. */
  windows: Map<number, SeasonWindow>;
  /** Dollars a ref earned in a season, or null when he has no priced line that season. */
  dollars: (ref: string, season: number) => number | null;
  picks: Map<string, PickResult>;
  playerName: (ref: string) => string;
  today: string;
  /**
   * Value to the Team from the Team Log: what `ref` earned for `owner` on his active days within [from, to)
   * of a season (to null = the season's end), or null when that season has no Team Log.
   */
  teamValue?: (ref: string, owner: string, season: number, from: string, to: string | null) => TeamPart | null;
}
export interface TeamPart { amount: number; line: Record<string, number>; days: number; side: "H" | "P" }

// ── Outputs ─────────────────────────────────────────────────────────────────

export type Mode = "total" | "team";
/** The two modes in the order every toggle shows them, and the one a view opens on: Value to the Team, the League
 *  History list's own default.
 */
export const VALUE_MODES: readonly Mode[] = ["team", "total"];
export const DEFAULT_VALUE_MODE: Mode = "team";
/** A mode read from the address bar: a known one, else the default. */
export function valueModeOf(raw: string | null | undefined): Mode {
  return VALUE_MODES.includes(raw as Mode) ? (raw as Mode) : DEFAULT_VALUE_MODE;
}
/** The two modes' names.
 *  "team" is the old Value to the Team, "total" the old Total Value Since the Trade. Moved here from the client's
 *  tradeReportNav so the app's trade report prints the same words.
 */
export const VALUE_MODE_LABEL: Record<Mode, string> = { team: "While on Their Roster", total: "Wherever They Played" };
/** What each mode counts, in one sentence, under the switch on the list and the report. */
export const VALUE_MODE_HINT: Record<Mode, string> = {
  team: "Only what each player earned while on the team that traded for him, plus what came back if that team traded him on. A drop ends it.",
  total: "Everything each player earned after the trade, wherever he played.",
};
export interface Segment { from: string; to: string; amount: number }
export interface ValueRow {
  id: string;
  kind: "player" | "pick" | "return";
  label: string;
  /** The asset this row belongs to (a return row names the player or pick it came back for). */
  asset: string;
  ref: string | null;
  bySeason: Record<number, number>;
  total: number;
  segments: Segment[];
  /** Seasons he played in the window without a priced line (no MLB line, or under the sample). */
  unpriced?: number[];
  /** Value to the Team, seasons from the Team Log: the line he put up on his active days. */
  lines?: Record<number, { line: Record<string, number>; days: number; side: "H" | "P" }>;
  inferred?: boolean;
  note?: string | null;
  /** Value to the Team, a pick this side traded away before its draft: the day it went ("Jun 1, 2025"). The row is
   *  then all what came back for the pick, and the pick's own draft (still to come, or not found) has no say in it. */
  flippedOn?: string;
}
export interface TreeNode { at: string; text: string; amount: number | null; children: TreeNode[]; kind: "arrive" | "flip" | "return" | "drop" | "draft" | "held" | "note" }

/** Whether the trade report shows an asset's tree: its team traded it on (a player flipped, a pick flipped before its
 *  draft), or the player a pick became was flipped in turn (his flip sits one level down, under the draft). Moved here
 *  from the client's TradeReport, unchanged, so the app shows the same trees.
 */
export function tradeTreeShown(node: { kind: string; children: readonly { kind: string; children: readonly { kind: string }[] }[] }): boolean {
  const hasFlip = (n: { children: readonly { kind: string }[] }) => n.children.some((c) => c.kind === "flip");
  return hasFlip(node) || (node.kind === "draft" && node.children.some(hasFlip));
}
export interface SideValue { owner: string; total: number; bySeason: Record<number, number>; rows: ValueRow[] }

/** A side from its rows: each season's dollars and the total, added up from the (already rounded) rows. */
function sideOf(owner: string, rows: ValueRow[]): SideValue {
  const bySeason: Record<number, number> = {};
  for (const r of rows) for (const [s, v] of Object.entries(r.bySeason)) bySeason[Number(s)] = tenths((bySeason[Number(s)] ?? 0) + v);
  return { owner, rows, bySeason, total: tenths(rows.reduce((n, r) => n + r.total, 0)) };
}

/** A side with its draft picks left out (Leave Out Draft Picks on the trade report): its players' rows only, and
 *  what came back for them. */
export function sideWithoutPicks(s: SideValue): SideValue {
  return sideOf(s.owner, s.rows.filter((r) => !r.asset.startsWith("k:")));
}
export interface TradeValue {
  id: string;
  total: SideValue[];
  team: SideValue[];
  /** Per side (by receiving owner), the Value to the Team tree for each asset received. */
  trees: Record<string, { asset: string; label: string; node: TreeNode }[]>;
  /** Days of regular season since the trade. */
  seasonDays: number;
  early: { weeks: number; text: string } | null;
  /** Later trades that moved any player in this report, for the chart markers. */
  markers: { at: string; label: string; tradeId: string }[];
  /** Value to the Team: exact when every season it counts has a Team Log and every pick is known. */
  accuracy: { kind: "exact" | "estimated"; reasons: string[] };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
const pct = (x: number) => `${Math.max(1, Math.round(x * 100))}%`;
const day = (iso: string) => iso.slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${day(iso)}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const shortName = (full: string) => { const w = full.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/i, "").replace(/\s*\((Pitcher|Batter)\)$/i, "").trim().split(/\s+/); return w.length > 1 ? w.slice(1).join(" ") : full; };
export const MIN_SEASON_DAYS_TO_JUDGE = 42;
/** A flipped asset's weight in its return: its dollars over this many days before the flip, never under the floor. */
export const FLIP_LOOKBACK_DAYS = 365;
export const FLIP_FLOOR_DOLLARS = 1;
export const FULL_SEASON_DAYS = 186;

export function fmtDate(iso: string): string {
  const d = new Date(`${day(iso)}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** A date or timestamp in ms; a bare "2024-07-20" reads at noon UTC, so it never slips a day. The trade report's
 *  charts and dates all read time through this. */
export const isoMs = (iso: string) => Date.parse(iso.length <= 10 ? `${iso}T12:00:00Z` : iso);

/** A segment's span in ms: from noon on its first day through the end of its last. */
const spansOf = (segments: readonly Segment[]) => segments.map((s) => ({ a: isoMs(s.from), b: isoMs(s.to) + DAY, v: s.amount })).filter((s) => s.b > s.a);
const accrued = (spans: ReturnType<typeof spansOf>, t: number) => spans.reduce((n, s) => n + s.v * Math.min(1, Math.max(0, (t - s.a) / (s.b - s.a))), 0);

/** The trade report's running total: dollars earned through `t` (ms), each segment accruing evenly from its first day
 *  to its last. */
export function earnedThrough(segments: readonly Segment[], t: number): number {
  return accrued(spansOf(segments), t);
}

/** The running total from t0 to t1 as [ms, dollars] corners (each segment's start and end, and both ends): straight
 *  lines between them draw it exactly. */
export function runningTotal(segments: readonly Segment[], t0: number, t1: number): [number, number][] {
  const spans = spansOf(segments);
  const ts = Array.from(new Set([t0, t1, ...spans.flatMap((s) => [s.a, s.b])].filter((t) => t >= t0 && t <= t1))).sort((x, y) => x - y);
  return ts.map((t) => [t, accrued(spans, t)]);
}

/**
 * Season-by-season dollars a ref earned while held over [from, to) (to null = through today), with chart
 * segments. With `owner` (Value to the Team): a season with a Team Log counts his active days for that owner;
 * one without is prorated by days and floored at $0, and is listed in `est`.
 */
export function holdValue(input: Pick<WalkInput, "windows" | "dollars" | "teamValue">, ref: string, from: string, to: string | null, owner?: string | null): { bySeason: Record<number, number>; total: number; segments: Segment[]; unpriced: number[]; est: number[]; lines: NonNullable<ValueRow["lines"]> } {
  const bySeason: Record<number, number> = {};
  const segments: Segment[] = [];
  const unpriced: number[] = [];
  const est: number[] = [];
  const lines: NonNullable<ValueRow["lines"]> = {};
  let total = 0;
  const f = day(from), t = to ? day(to) : null;
  for (const [season, w] of input.windows) {
    if (t && t <= w.start) continue;
    if (f > w.end) continue;
    const share = heldShare(w, f, t);
    if (share <= 0) continue;
    const a = f > w.start ? f : w.start;
    const lastHeld = t ? addDays(t, -1) : w.end;
    const b = lastHeld < w.end ? lastHeld : w.end;
    const exact = owner && input.teamValue ? input.teamValue(ref, owner, season, f, t) : null;
    let amount: number;
    if (exact) {
      amount = exact.amount;
      if (exact.days > 0) lines[season] = { line: exact.line, days: exact.days, side: exact.side };
    } else {
      const d = input.dollars(ref, season);
      if (d == null) { unpriced.push(season); continue; }
      amount = owner ? Math.max(0, d) * share : d * share;
      if (owner) est.push(season);
    }
    bySeason[season] = (bySeason[season] ?? 0) + amount;
    total += amount;
    segments.push({ from: a, to: b, amount });
  }
  return { bySeason, total, segments, unpriced, est, lines };
}

/** What he did on the days he was started: "14 HR, 38 R in 61 active days", for the Trade Report. */
export function activeLineText(l: { line: Record<string, number>; days: number; side: "H" | "P" }): string {
  const n = (k: string) => Math.round(l.line[k] ?? 0);
  const days = `${l.days} active day${l.days === 1 ? "" : "s"}`;
  if (l.side === "H") return `${[`${n("hr")} HR`, `${n("runs")} R`, `${n("rbi")} RBI`, n("sb") ? `${n("sb")} SB` : null].filter(Boolean).join(", ")} in ${days}`;
  const outs = l.line.outs ?? 0, ip = Math.floor(Math.round(outs) / 3) + (Math.round(outs) % 3) / 10;
  const era = outs ? ((27 * (l.line.er ?? 0)) / outs).toFixed(2) : null;
  return `${ip.toFixed(1)} IP, ${n("so")} K${era ? `, ${era} ERA` : ""}${n("saves") ? `, ${n("saves")} SV` : ""} in ${days}`;
}

/** Regular-season days between `from` and today across every window. */
export function seasonDaysSince(windows: Map<number, SeasonWindow>, from: string): number {
  let n = 0;
  const f = day(from);
  for (const w of windows.values()) {
    if (f > w.end) continue;
    n += daysInclusive(f > w.start ? f : w.start, w.end);
  }
  return n;
}

/** The hold of `owner` on `ref` that the move at `at` began: the stint that starts within a day and a half of it, else the one covering it. */
export function holdAt(stints: Stint[] | undefined, owner: string, at: string): Stint | null {
  if (!stints?.length) return null;
  const t = Date.parse(at);
  let best: Stint | null = null, bestGap = Infinity;
  for (const s of stints) {
    if (s.owner !== owner) continue;
    const from = Date.parse(s.from), to = s.to ? Date.parse(s.to) : Infinity;
    if (to <= t - DAY) continue;
    const gap = Math.abs(from - t);
    if (from <= t + 1.5 * DAY && gap < bestGap) { best = s; bestGap = gap; }
  }
  return best;
}

// ── The walk ────────────────────────────────────────────────────────────────

interface Credit { bySeason: Record<number, number>; total: number; segments: Segment[]; unpriced: number[]; node: TreeNode; inferred: boolean; /** Cut short somewhere below (depth or weight), so not memoized. */ cut?: boolean; /** Why this credit is an estimate: "season:<year>", "guess", "missing", "gap". */ reasons: Set<string> }

const addInto = (a: Credit, b: { bySeason: Record<number, number>; total: number; segments: Segment[]; unpriced?: number[]; reasons?: Set<string> }, k = 1) => {
  for (const [s, v] of Object.entries(b.bySeason)) a.bySeason[Number(s)] = (a.bySeason[Number(s)] ?? 0) + v * k;
  a.total += b.total * k;
  for (const seg of b.segments) a.segments.push({ ...seg, amount: seg.amount * k });
  for (const u of b.unpriced ?? []) if (!a.unpriced.includes(u)) a.unpriced.push(u);
  for (const r of b.reasons ?? []) a.reasons.add(r);
};
const newCredit = (at: string): Credit => ({ bySeason: {}, total: 0, segments: [], unpriced: [], node: { at, text: "", amount: null, children: [], kind: "arrive" }, inferred: false, reasons: new Set() });

/** The reasons behind an estimate, in words for the report. */
export function accuracyReasons(reasons: Set<string>): string[] {
  const out: string[] = [];
  const seasons = Array.from(reasons).filter((r) => r.startsWith("season:")).map((r) => Number(r.slice(7))).sort((a, b) => a - b);
  if (reasons.has("guess")) out.push("A traded pick's player is a best guess from the draft");
  if (reasons.has("missing")) out.push("A traded pick's player is not confirmed");
  if (seasons.length) out.push(`No Team Log for ${seasons.join(", ")}, so those seasons count days on the roster, not days started`);
  if (reasons.has("gap")) out.push("A holding gap: the imported moves do not show every change of team");
  return out;
}

export function makeWalker(input: WalkInput) {
  const trades = input.trades.slice().sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const byId = new Map(trades.map((t) => [t.id, t]));
  // Later trades that move a ref, or a pick, oldest first.
  const refTrades = new Map<string, WalkTrade[]>();
  const pickTrades = new Map<string, WalkTrade[]>();
  for (const t of trades) {
    for (const m of t.players) { const l = refTrades.get(m.ref) ?? []; if (!l.includes(t)) l.push(t); refTrades.set(m.ref, l); }
    for (const m of t.picks) { const l = pickTrades.get(m.pick) ?? []; if (!l.includes(t)) l.push(t); pickTrades.set(m.pick, l); }
  }
  const nameOf = (t: WalkTrade, owner: string) => t.names[owner] ?? owner;
  // "Pick" in Title Case, as the League History cards name it.
  const pickLabel = (p: WalkPickMove) => `${p.year ? `${p.year} ` : ""}Round ${p.round} Pick${p.originalName ? ` (${p.originalName})` : ""}`;

  /** The assets `owner` sent away in trade `t`: player refs and pick ids. */
  const outgoing = (t: WalkTrade, owner: string) => [...t.players.filter((m) => m.from === owner).map((m) => `p:${m.ref}`), ...t.picks.filter((m) => m.from === owner).map((m) => `k:${m.pick}`)];

  const memo = new Map<string, Credit>();

  /** What an outgoing asset was worth at a flip: a player's dollars over the year before (whoever held him); a pick, the floor. */
  const worthAt = (a: string, at: string) => {
    if (!a.startsWith("p:")) return FLIP_FLOOR_DOLLARS;
    const from = addDays(at, -FLIP_LOOKBACK_DAYS);
    return Math.max(FLIP_FLOOR_DOLLARS, holdValue(input, a.slice(2), from, day(at)).total);
  };
  /** `asset`'s share of a flip's return among everything `owner` sent in it: by worth, even when all sit at the floor. */
  const flipShare = (out: string[], asset: string, at: string) => {
    if (out.length <= 1) return 1;
    const w = out.map((a) => worthAt(a, at));
    const sum = w.reduce((n, x) => n + x, 0);
    const mine = w[out.indexOf(asset)] ?? 0;
    return sum > 0 && mine > 0 ? mine / sum : 1 / out.length;
  };

  /**
   * Value to the Team: what `owner` got out of `asset` from `at` on. `weight` is the share of the original
   * asset this branch carries; a branch worth under 1% of it, or 14 flips deep, is not followed further.
   * Complete results are memoized unscaled.
   */
  function credit(owner: string, asset: string, at: string, depth: number, weight = 1): Credit {
    const key = `${owner}|${asset}|${at}`;
    const hit = memo.get(key);
    if (hit) return hit;
    const c: Credit = newCredit(at);
    if (depth > 14 || weight < 0.01) { c.node.text = "The chain goes on; its share is too small to follow."; c.node.kind = "note"; c.cut = true; return c; }
    const done = (): Credit => { if (!c.cut) memo.set(key, c); return c; };

    const flipOf = (list: WalkTrade[] | undefined, isOut: (t: WalkTrade) => boolean, until: number) =>
      (list ?? []).find((t) => t.at > at && Date.parse(t.at) <= until && isOut(t)) ?? null;
    const followReturn = (flip: WalkTrade, label: string) => {
      const out = outgoing(flip, owner);
      const share = flipShare(out, asset, flip.at);
      const got: { asset: string; label: string }[] = [
        ...flip.players.filter((m) => m.to === owner).map((m) => ({ asset: `p:${m.ref}`, label: input.playerName(m.ref) })),
        ...flip.picks.filter((m) => m.to === owner).map((m) => ({ asset: `k:${m.pick}`, label: pickLabel(m) })),
      ];
      const partners = Array.from(new Set(flip.players.concat(flip.picks as any).filter((m: any) => m.from === owner).map((m: any) => m.to))).filter((x) => x !== owner);
      const others = out.filter((a) => a !== asset).map((a) => (a.startsWith("p:") ? shortName(input.playerName(a.slice(2))) : "a pick"));
      const flipNode: TreeNode = { at: flip.at, kind: "flip", amount: null, children: [],
        text: `Flipped ${label} to ${andList(partners.map((p) => nameOf(flip, p))) || "another team"}${others.length ? `, with ${andList(others)}` : ""}` };
      c.node.children.push(flipNode);
      if (!got.length) { flipNode.children.push({ at: flip.at, kind: "return", amount: 0, children: [], text: "Nothing came back but FAAB or cap space" }); return; }
      const ret: TreeNode = { at: flip.at, kind: "return", amount: 0, children: [], text: `Came back: ${got.map((g) => g.label).join(", ")}${share < 1 ? ` (${pct(share)} of it, ${label}'s share by what each asset sent had earned in the year before)` : ""}` };
      for (const g of got) {
        const sub = credit(owner, g.asset, flip.at, depth + 1, weight * share);
        addInto(c, sub, share);
        if (sub.inferred) c.inferred = true;
        if (sub.cut) c.cut = true;
        ret.amount = (ret.amount ?? 0) + sub.total * share;
        // Every asset that came back gets its own line, so the return adds up on screen; a line that already opens
        // with the asset's name keeps it once.
        ret.children.push(sub.node.text.startsWith(g.label) ? sub.node : { ...sub.node, text: `${g.label}: ${sub.node.text}` });
      }
      ret.amount = tenths(ret.amount ?? 0);
      flipNode.children.push(ret);
    };

    if (asset.startsWith("p:")) {
      const ref = asset.slice(2);
      const name = input.playerName(ref);
      const s = holdAt(input.stints.get(ref), owner, at);
      const stintEnd = s?.to ? Date.parse(s.to) : Infinity;
      const flip = flipOf(refTrades.get(ref), (t) => t.players.some((m) => m.ref === ref && m.from === owner), stintEnd + 2 * DAY);
      const end = flip ? flip.at : s ? s.to : null;
      const held = holdValue(input, ref, at, end, owner);
      addInto(c, held);
      for (const y of held.est) c.reasons.add(`season:${y}`);
      // The tree shows `at` beside the line, so the text gives only the end.
      c.node = { at, kind: "held", amount: tenths(held.total), children: [], text: end ? `${name} on the roster until ${fmtDate(end)}` : `${name}, still on the roster` };
      if (!s) { c.node.text += " (no recorded hold; counted until he next moved)"; c.inferred = true; }
      // A gap only matters where the Team Log does not show the real rosters.
      if ((!s || s.gap) && held.est.length) c.reasons.add("gap");
      if (flip) followReturn(flip, shortName(name));
      else if (s?.to) c.node.children.push({ at: s.to, kind: "drop", amount: null, children: [], text: s.out === "offseason" ? "Not kept after the season" : s.out === "trade" ? "Traded away" : "Dropped" });
      return done();
    }
    // A pick: flipped before its draft, or used.
    const pick = asset.slice(2);
    const res = input.picks.get(pick) ?? null;
    const draftMs = res?.at ? Date.parse(res.at) : Infinity;
    const flip = flipOf(pickTrades.get(pick), (t) => t.picks.some((m) => m.pick === pick && m.from === owner), draftMs);
    c.node = { at, kind: "arrive", amount: null, children: [], text: "Pick" };
    if (flip) { c.node.text = "Pick held"; followReturn(flip, "the pick"); return done(); }
    if (!res || !res.ref) {
      c.node = { at, kind: "note", amount: 0, children: [], text: res?.note ?? "The pick's player is not known yet" };
      if (res?.status !== "pending" && res?.status !== "confirmed") c.reasons.add("missing");
      return done();
    }
    if (res.status === "guess") c.reasons.add("guess");
    if (res.owner && res.owner !== owner) { c.node = { at, kind: "note", amount: 0, children: [], text: `The draft shows another team using this pick` }; c.inferred = true; return done(); }
    const sub = credit(owner, `p:${res.ref}`, res.at!, depth + 1, weight);
    addInto(c, sub);
    c.inferred = c.inferred || res.inferred || sub.inferred;
    c.cut = !!sub.cut;
    c.node = { at: res.at!, kind: "draft", amount: tenths(sub.total), children: [sub.node], text: `Drafted ${res.name ?? "a player"}${res.inferred ? " (inferred from the draft order)" : ""}` };
    return done();
  }

  /** Total Value Since the Trade for one asset. */
  function totalValue(asset: string, at: string): Credit {
    const c: Credit = newCredit(at);
    if (asset.startsWith("p:")) { addInto(c, holdValue(input, asset.slice(2), at, null)); return c; }
    const res = input.picks.get(asset.slice(2));
    if (res?.ref && res.at) { addInto(c, holdValue(input, res.ref, res.at, null)); c.inferred = res.inferred; }
    return c;
  }

  function value(tradeId: string): TradeValue | null {
    const t = byId.get(tradeId);
    if (!t) return null;
    const owners = Array.from(new Set([...t.players.map((m) => m.to), ...t.picks.map((m) => m.to), ...t.players.map((m) => m.from), ...t.picks.map((m) => m.from)]));
    const reasons = new Set<string>();
    const side = (mode: Mode): SideValue[] => owners.map((owner) => {
      const rows: ValueRow[] = [];
      const assets = [
        ...t.players.filter((m) => m.to === owner).map((m) => ({ asset: `p:${m.ref}`, ref: m.ref as string | null, label: input.playerName(m.ref), kind: "player" as const })),
        ...t.picks.filter((m) => m.to === owner).map((m) => ({ asset: `k:${m.pick}`, ref: null, label: pickLabel(m), kind: "pick" as const })),
      ];
      for (const a of assets) {
        if (mode === "total") {
          const v = totalValue(a.asset, t.at);
          const res = a.kind === "pick" ? input.picks.get(a.asset.slice(2)) : null;
          rows.push({ id: a.asset, kind: a.kind, asset: a.asset, ref: a.ref ?? res?.ref ?? null, label: a.kind === "pick" && res?.name ? `${res.name} (${a.label})` : a.label,
            bySeason: v.bySeason, total: v.total, segments: v.segments, unpriced: v.unpriced.length ? v.unpriced : undefined, inferred: v.inferred || undefined, note: a.kind === "pick" && !res?.ref ? res?.note ?? "Not drafted yet" : null });
          continue;
        }
        // Value to the Team: the asset's own hold as one row, what came back for it as another. A drafted pick splits
        // the same way: the player it became, then what came back when he was traded on.
        const c = credit(owner, a.asset, t.at, 0);
        for (const r of c.reasons) reasons.add(r);
        const drafted = a.kind === "pick" && c.node.kind === "draft" ? input.picks.get(a.asset.slice(2)) ?? null : null;
        if (a.kind === "pick" && !drafted?.ref) {
          // Flipped before its draft, still to come, or not found: one row, all of it what the pick brought.
          const flippedOn = firstFlip(c.node);
          rows.push({ id: a.asset, kind: "pick", asset: a.asset, ref: null, label: a.label, bySeason: Object.fromEntries(Object.entries(c.bySeason).filter(([, v]) => Math.abs(v) > 1e-9)), total: c.total, segments: c.segments,
            inferred: c.inferred || undefined, note: c.node.kind === "note" ? c.node.text : null, ...(flippedOn ? { flippedOn } : {}) });
          continue;
        }
        const ownRef = a.kind === "player" ? a.ref! : drafted!.ref!;
        const own = holdOnly(owner, `p:${ownRef}`, a.kind === "player" ? t.at : drafted!.at!);
        const ownBy = own.bySeason;
        const ownTotal = own.total;
        rows.push({ id: a.asset, kind: a.kind, asset: a.asset, ref: ownRef, label: a.kind === "player" ? a.label : `${a.label}: ${c.node.text.replace(/^Drafted /, "")}`,
          bySeason: ownBy, total: ownTotal, segments: own.segments, unpriced: own.unpriced.length ? own.unpriced : undefined, inferred: c.inferred || undefined, lines: Object.keys(own.lines).length ? own.lines : undefined });
        // A drafted pick was one row before it split, so its two rows add up to that row's rounded figures: what
        // rounding leaves over rides on the return row. (A player's two rows round on their own, as they always have.)
        const rest = (whole: number, part: number) => (drafted ? tenths(whole) - tenths(part) : whole - part);
        const retBy: Record<number, number> = {};
        for (const [s, v] of Object.entries(c.bySeason)) { const x = rest(v, ownBy[Number(s)] ?? 0); if (Math.abs(x) > 1e-9) retBy[Number(s)] = x; }
        const retTotal = rest(c.total, ownTotal);
        // credit() adds the player's own hold first, so everything after it came back for him.
        const retSegs = c.segments.slice(own.segments.length);
        if (Math.abs(retTotal) > 1e-9 || retSegs.length) {
          // A drafted pick's flip sits one level down, under the player it became.
          const flipText = firstFlip(drafted ? c.node.children[0] ?? c.node : c.node);
          const who = shortName(a.kind === "player" ? a.label : drafted!.name ?? "the pick");
          rows.push({ id: `${a.asset}#ret`, kind: "return", asset: a.asset, ref: null, label: `Return for ${who}${flipText ? ` (${flipText})` : ""}`,
            bySeason: retBy, total: retTotal, segments: retSegs, inferred: c.inferred || undefined, note: null });
        }
      }
      for (const r of rows) {
        r.total = tenths(r.total);
        for (const k of Object.keys(r.bySeason)) r.bySeason[Number(k)] = tenths(r.bySeason[Number(k)]);
        // The chart's segments add up to the row's rounded total, so the running total ends where the legend says:
        // what rounding leaves over rides on the last segment (copies, since a memoized credit shares its segments).
        r.segments = r.segments.map((g) => ({ ...g, amount: Math.round(g.amount * 100) / 100 }));
        const last = r.segments[r.segments.length - 1];
        if (last) last.amount = Math.round((last.amount + r.total - r.segments.reduce((n, g) => n + g.amount, 0)) * 100) / 100;
      }
      return sideOf(owner, rows);
    }).filter((s) => s.rows.length || owners.length <= 2);

    const trees: TradeValue["trees"] = {};
    for (const owner of owners) {
      const list: { asset: string; label: string; node: TreeNode }[] = [];
      for (const m of t.players.filter((x) => x.to === owner)) list.push({ asset: `p:${m.ref}`, label: input.playerName(m.ref), node: credit(owner, `p:${m.ref}`, t.at, 0).node });
      for (const m of t.picks.filter((x) => x.to === owner)) list.push({ asset: `k:${m.pick}`, label: pickLabel(m), node: credit(owner, `k:${m.pick}`, t.at, 0).node });
      trees[owner] = list;
    }
    const seasonDays = seasonDaysSince(input.windows, t.at);
    const weeks = Math.max(0, Math.floor((Date.parse(`${input.today}T12:00:00Z`) - Date.parse(t.at)) / (7 * DAY)));
    const gameWeeks = Math.floor(seasonDays / 7);
    const early = seasonDays < MIN_SEASON_DAYS_TO_JUDGE
      // Counted in weeks of games, the same clock as the cut-off, so an offseason in between never reads as weeks in.
      ? { weeks, text: seasonDays === 0 ? "No games since the trade yet, too early to call" : `${gameWeeks === 0 ? "A few days" : gameWeeks === 1 ? "1 week" : `${gameWeeks} weeks`} of games in, too early to call` }
      : null;
    // Markers: later trades that moved a player this trade moved, or a player that came back for one.
    const refs = new Set<string>(t.players.map((m) => m.ref));
    for (const k of t.picks) { const r = input.picks.get(k.pick); if (r?.ref) refs.add(r.ref); }
    const markers: TradeValue["markers"] = [];
    for (const ref of refs) for (const lt of refTrades.get(ref) ?? []) {
      if (lt.at <= t.at || lt.id === t.id || markers.some((x) => x.tradeId === lt.id)) continue;
      markers.push({ at: lt.at, tradeId: lt.id, label: `${shortName(input.playerName(ref))} traded` });
    }
    markers.sort((a, b) => a.at.localeCompare(b.at));
    const total = side("total"), team = side("team");
    const words = accuracyReasons(reasons);
    return { id: t.id, total, team, trees, seasonDays, early, markers: markers.slice(0, 8), accuracy: { kind: words.length ? "estimated" : "exact", reasons: words } };
  }

  /** Only the part of Value to the Team the player earned on the roster himself (no returns). */
  function holdOnly(owner: string, asset: string, at: string) {
    const ref = asset.slice(2);
    const s = holdAt(input.stints.get(ref), owner, at);
    const stintEnd = s?.to ? Date.parse(s.to) : Infinity;
    const flip = (refTrades.get(ref) ?? []).find((t) => t.at > at && Date.parse(t.at) <= stintEnd + 2 * DAY && t.players.some((m) => m.ref === ref && m.from === owner)) ?? null;
    return holdValue(input, ref, at, flip ? flip.at : s ? s.to : null, owner);
  }

  return { value, trades, byId };
}

function firstFlip(n: TreeNode): string | null {
  const f = n.children.find((c) => c.kind === "flip");
  return f ? fmtDate(f.at) : null;
}

// ── League History ──────────────────────────────────────────────────────────

export interface TradeLine { owner: string; received: number; sent: number; net: number }
/** Each side's net in a mode: what it received minus what it sent (the others' receipts from it). */
export function tradeNets(v: TradeValue, t: WalkTrade, mode: Mode | "own"): TradeLine[] {
  const sides = mode === "total" ? v.total : v.team;
  // "own": Value to the Team without what came back when an asset was traded on (a return row, or a pick traded away
  // before its draft), so each dollar counts once, in the trade that brought it in.
  const kept = (s: SideValue) => (mode === "own" ? s.rows.filter((r) => r.kind !== "return" && !r.flippedOn) : s.rows);
  const byAsset = new Map<string, number>();
  for (const s of sides) for (const r of kept(s)) byAsset.set(r.asset, (byAsset.get(r.asset) ?? 0) + r.total);
  return sides.map((s) => {
    const sentAssets = [...t.players.filter((m) => m.from === s.owner).map((m) => `p:${m.ref}`), ...t.picks.filter((m) => m.from === s.owner).map((m) => `k:${m.pick}`)];
    const sent = tenths(sentAssets.reduce((n, a) => n + (byAsset.get(a) ?? 0), 0));
    const received = mode === "own" ? tenths(kept(s).reduce((n, r) => n + r.total, 0)) : s.total;
    return { owner: s.owner, received, sent, net: tenths(received - sent) };
  });
}

/** A side's net, judged: won past a nickel, lost past a nickel the other way, else even (a rounding wash). */
export function tradeVerdict(net: number): "won" | "lost" | "even" {
  return net > 0.05 ? "won" : net < -0.05 ? "lost" : "even";
}

/** One asset a side received, as the League History summary sends it: its dollars in both modes. */
export interface HistoryTradeAsset { kind: "player" | "pick"; from?: string; team: number; total: number; back?: number }
/** One trade as the League History summary sends it (server tradeSummary): each side's assets and both modes' nets. */
export interface HistoryTradeRow { at: string; season: number; early: string | null; pending?: number; sides: { owner: string; assets?: HistoryTradeAsset[] }[]; team: TradeLine[]; total: TradeLine[]; own?: TradeLine[] }
/** The League History tab's controls: the mode, the season ("all" or a year as text), Leave Out Draft Picks, and the
 *  team (a franchise id; unset or null for every team). */
export interface TradeHistoryFilters { mode: Mode; season: string; noPicks: boolean; team?: string | null }
/** A trade on the Most Notable Trades list: each side's lines in the mode, the winner and its edge. */
export interface NotableTrade<T> { t: T; lines: TradeLine[]; win: TradeLine | null; edge: number }

/** Each side's received, sent and net in `mode`. With draft picks left out, from the players alone: what a side's
 *  players earned less what the players it sent earned (the list and the report it opens, Oct 14 2026). */
export function tradeLines(t: Pick<HistoryTradeRow, "sides" | "team" | "total">, mode: Mode, noPicks: boolean): TradeLine[] {
  if (!noPicks) return mode === "team" ? t.team : t.total;
  return playerLines(t, (a) => (mode === "team" ? a.team : a.total));
}

/** A trade's lines for the Lifetime Trade Balance, While on Their Roster: each asset's own time on the roster only, so
 *  what came back when it was traded on counts once, in the trade that brought it in, not again in the trade it came
 *  back for. A summary built before `own` existed falls back to the card's lines.
 */
export function balanceLines(t: Pick<HistoryTradeRow, "sides" | "team" | "total" | "own">, noPicks: boolean): TradeLine[] {
  if (!noPicks) return t.own ?? t.team;
  return playerLines(t, (a) => a.team - (a.back ?? 0));
}

/** Leave Out Draft Picks: each side's lines from the players in the deal alone, at `value` each. */
function playerLines(t: Pick<HistoryTradeRow, "sides">, value: (a: HistoryTradeAsset) => number): TradeLine[] {
  const players = t.sides.flatMap((s) => (s.assets ?? []).filter((a) => a.kind === "player").map((a) => ({ to: s.owner, from: a.from, v: value(a) })));
  return t.sides.map((s) => {
    const received = tenths(players.filter((x) => x.to === s.owner).reduce((n, x) => n + x.v, 0));
    const sent = tenths(players.filter((x) => x.from === s.owner).reduce((n, x) => n + x.v, 0));
    return { owner: s.owner, received, sent, net: tenths(received - sent) };
  });
}

/** The side with the best net and that net: the list's card and the trade report judge a trade the same way. */
export function tradeWinner(lines: TradeLine[]): { win: TradeLine | null; edge: number } {
  const win = lines.reduce<TradeLine | null>((a, l) => (!a || l.net > a.net ? l : a), null);
  return { win, edge: win ? win.net : 0 };
}
/** Where a trade stands for its report's head: the side ahead and by how much, or why nobody is called ahead yet. */
export interface TradeStanding {
  kind: "early" | "even" | "ahead";
  /** The side with the better net, and that net; null when the nets are even. */
  owner: string | null; up: number;
  /** What to read beside it: "3 weeks of games in", or a pick still to be drafted. */
  note: string | null;
}
/** `early`: why the trade is too early to call ("3 weeks of games in, too early to call"). `pending`: a pick in it is
 *  still to be drafted, and picks count. */
export function tradeStanding(lines: TradeLine[], early: string | null, pending: boolean): TradeStanding {
  const { win, edge } = tradeWinner(lines);
  const ahead = !!win && tradeVerdict(edge) === "won";
  const at = { owner: ahead ? win!.owner : null, up: ahead ? edge : 0 };
  if (early) return { kind: "early", ...at, note: early.replace(/, too early to call$/i, "") };
  return { kind: ahead ? "ahead" : "even", ...at, note: pending ? "A pick in it is still to be drafted" : null };
}
/** A team's Lifetime Trade Balance row: trades made, nets summed in both modes, and trades won and lost. */
export interface TradeBalance { owner: string; trades: number; team: number; total: number; won: number; lost: number }
/** A balance's net in the mode, to the tenth. */
export const balanceNet = (b: Pick<TradeBalance, "team" | "total">, mode: Mode): number => Math.round((mode === "team" ? b.team : b.total) * 10) / 10;
/** `all` is every trade in view with its lines in the mode, newest first (Every Trade, Oct 14 2026). With a team
 *  filter, `trades`, `notable`, `early` and `all` hold that team's trades; `balances` keep every team's. */
export interface TradeHistoryView<T> { trades: T[]; notable: NotableTrade<T>[]; balances: TradeBalance[]; early: T[]; all: NotableTrade<T>[] }

/**
 * The League History tab's numbers under its controls (moved from LeagueHistoryTab, Oct 14 2026, unchanged): the
 * trades in view, the notable ones ranked by the winner's edge, each team's lifetime balance, the trades too early
 * to call, newest first, and every trade in view newest first. Leave Out Draft Picks hides trades of picks alone and nets each side from
 * the players in the deal; a trade with a pick still to be drafted is judged once that draft runs, unless picks are
 * left out. Balances sort by the mode's sum (While on Their Roster sums balanceLines, so each dollar counts once); nets round to the tenth as tradeNets does.
 * A team filter (League History PR 9c) narrows the lists to the trades that team was in; the balances keep every
 * team's trades in view, so the Lifetime Trade Balance reads the same numbers with or without it.
 */
export function tradeHistoryView<T extends HistoryTradeRow>(rows: readonly T[], f: TradeHistoryFilters): TradeHistoryView<T> {
  const { mode, season, noPicks, team } = f;
  const hasPlayer = (t: T) => t.sides.some((s) => (s.assets ?? []).some((a) => a.kind === "player"));
  const inView = rows.filter((t) => (season === "all" || String(t.season) === season) && (!noPicks || hasPlayer(t)));
  const trades = team ? inView.filter((t) => t.sides.some((s) => s.owner === team)) : inView;
  const linesOf = (t: T, m: Mode): TradeLine[] => tradeLines(t, m, noPicks);
  // Each trade's lines in this mode, with the side ahead and by how much.
  const judge = (t: T): NotableTrade<T> => {
    const lines = linesOf(t, mode);
    return { t, lines, ...tradeWinner(lines) };
  };
  // One entry per trade, ranked by the winner's edge in this mode.
  const notable = trades.filter((t) => !t.early).map(judge).filter((x) => tradeVerdict(x.edge) === "won").sort((a, b) => b.edge - a.edge);
  const bal = new Map<string, TradeBalance>();
  for (const t of inView) {
    const tl = linesOf(t, "team"), tt = linesOf(t, "total"), own = balanceLines(t, noPicks);
    for (const l of tl) {
      const x = bal.get(l.owner) ?? { owner: l.owner, trades: 0, team: 0, total: 0, won: 0, lost: 0 };
      x.trades++; x.team += own.find((z) => z.owner === l.owner)?.net ?? 0; x.total += tt.find((z) => z.owner === l.owner)?.net ?? 0;
      const net = mode === "team" ? l.net : tt.find((z) => z.owner === l.owner)?.net ?? 0;
      const verdict = tradeVerdict(net);
      if (t.early || (t.pending && !noPicks)) { /* too early, or judged once its picks are drafted */ } else if (verdict === "won") x.won++; else if (verdict === "lost") x.lost++;
      bal.set(l.owner, x);
    }
  }
  const balances = Array.from(bal.values()).sort((a, b) => (mode === "team" ? b.team - a.team : b.total - a.total));
  const early = trades.filter((t) => t.early).sort((a, b) => b.at.localeCompare(a.at));
  const all = trades.map(judge).sort((a, b) => b.t.at.localeCompare(a.t.at));
  return { trades, notable, balances, early, all };
}

/** A team's Trade Balance as the Franchise Card says it: "12 trades: 5 won, 4 lost." (counts only, no dollars). */
export function tradeBalanceText(b: Pick<TradeBalance, "trades" | "won" | "lost">): string {
  return `${b.trades} trade${b.trades === 1 ? "" : "s"}: ${b.won} won, ${b.lost} lost.`;
}
