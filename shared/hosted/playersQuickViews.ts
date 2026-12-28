/**
 * The phone Players tab's Quick Views: the
 * tabs and the filters each one presets, the categories the team needs (the green heads), the Stats range choices,
 * and the Streamers list's position filter and sort. Pure, so the hosted phone screen only draws what these say.
 */

export type QuickTab = "best" | "streams" | "probables" | "prospects" | "watch" | "all";
/** The board's own Show and Pool (usePlayersBoard's scope and pool) a tab sets. */
export type QuickScope = "fa" | "all" | "watch" | "probables";
export type QuickPool = "mlb" | "minors" | "il" | "all";
export type QuickRangeKey = "season" | "l30" | "l14" | "l7" | "proj";

const TAB_LABEL: Record<QuickTab, string> = { best: "Best", streams: "Streamers", probables: "Probables", prospects: "Prospects", watch: "Watching", all: "Everyone" };

/**
 * The tabs in order. In season: Best, Streamers (Probables on Pitchers), Prospects, Watching. Offseason, when no game
 * is played: Best, Prospects, Watching, Everyone. A tab the league's board does not offer is left out.
 */
export function quickTabs(slot: "H" | "P", offseason: boolean, has: { streams: boolean; probables: boolean; prospects: boolean }): { key: QuickTab; label: string }[] {
  const keys: QuickTab[] = offseason ? ["best", "prospects", "watch", "all"] : ["best", slot === "P" ? "probables" : "streams", "prospects", "watch"];
  return keys.filter((k) => (k === "streams" ? has.streams : k === "probables" ? has.probables : k === "prospects" ? has.prospects : true)).map((key) => ({ key, label: TAB_LABEL[key] }));
}

/** The board's Show and Pool under a tab. Streamers keeps the Available board under it: its rows are the Streamers read's. */
export function quickTabFilters(tab: QuickTab): { scope: QuickScope; pool: QuickPool } {
  switch (tab) {
    case "probables": return { scope: "probables", pool: "mlb" };
    case "prospects": return { scope: "fa", pool: "minors" };
    case "watch": return { scope: "watch", pool: "mlb" };
    case "all": return { scope: "all", pool: "mlb" };
    default: return { scope: "fa", pool: "mlb" };
  }
}

/** Switching Hitters and Pitchers: Streamers and Probables trade places; every other tab stays. */
export const quickTabOnSlot = (tab: QuickTab, slot: "H" | "P"): QuickTab => (tab === "streams" && slot === "P" ? "probables" : tab === "probables" && slot === "H" ? "streams" : tab);

/** The tab a Pool picked in Players Settings leaves lit: Prospects for the minors, Best for the rest. */
export const quickTabForPool = (pool: QuickPool): QuickTab => (pool === "minors" ? "prospects" : "best");

/**
 * The categories this team needs most right now, which get a green head in place: the Streamers read's "pushing"
 * categories that this side's line shows. None in the offseason.
 */
export function neededCats(push: readonly string[] | null | undefined, cats: readonly string[], offseason: boolean): string[] {
  if (offseason || !push?.length) return [];
  return push.filter((c) => cats.includes(c));
}

export interface QuickRange { key: QuickRangeKey; label: string; disabled: boolean; note: string | null }

/**
 * Players Settings' Stats choices. Projected waits until the board lists it ("proj"), as desktop shows Coming Soon;
 * the last 30, 14 and 7 days have no games in the offseason, or when the board does not list them.
 */
export function quickRangeChoices(capabilities: readonly string[] | null | undefined, offseason: boolean, statsSeason: number): QuickRange[] {
  const caps = new Set(capabilities ?? []);
  const short = (key: "l30" | "l14" | "l7", days: number): QuickRange => {
    const off = offseason || !caps.has(`range:${key}`);
    return { key, label: `Last ${days} Days`, disabled: off, note: off ? "No Games" : null };
  };
  return [
    { key: "season", label: `Season ${statsSeason}`, disabled: false, note: null },
    short("l30", 30), short("l14", 14), short("l7", 7),
    { key: "proj", label: "Projected", disabled: !caps.has("proj"), note: caps.has("proj") ? null : "Coming Soon" },
  ];
}

/** A Streamers read row, as far as the list's filter and sort read it. */
export interface StreamListRow {
  positions: string[]; rank: number | null; dollars: number | null;
  rate?: number | null; net?: number | null; rateRank?: number | null; netRank?: number | null; points?: number | null;
  ytd?: Record<string, number | null> | null;
}

/** The number a Streamers row sorts on under a board sort key (the board's keys: rank, dollars, points, the reads, a stat). */
function streamSortValue(r: StreamListRow, key: string): number | null {
  switch (key) {
    case "rank": return r.rank;
    case "dollars": return r.dollars;
    case "rateRank": return r.rateRank ?? null;
    case "netRank": return r.netRank ?? null;
    case "rate": return r.rate ?? null;
    case "net": return r.net ?? null;
    case "points": return r.points ?? null;
    default: { const v = r.ytd?.[key]; return typeof v === "number" && Number.isFinite(v) ? v : null; }
  }
}

/**
 * The Streamers list as shown: the read's rows at the position picked, in the read's order, or by the head the reader
 * sorted on (blanks last either way, ties in the read's order).
 */
export function streamRowsShown<T extends StreamListRow>(rows: readonly T[], pos: string, sort: { key: string; dir: 1 | -1 } | null): T[] {
  const at = pos ? rows.filter((r) => r.positions.includes(pos)) : [...rows];
  if (!sort) return at;
  const keyed = at.map((r, i) => ({ r, i, v: streamSortValue(r, sort.key) }));
  keyed.sort((a, b) => {
    if (a.v == null && b.v == null) return a.i - b.i;
    if (a.v == null) return 1;
    if (b.v == null) return -1;
    return (a.v - b.v) * sort.dir || a.i - b.i;
  });
  return keyed.map((k) => k.r);
}

/**
 * The count line's words: how many players the list holds, by what it lists. A search counts its matches; Streamers,
 * Watching and Everyone name themselves; every other list counts what is available.
 */
export function quickCountWords(tab: QuickTab, total: number, q: string): string {
  const n = total.toLocaleString("en-US");
  if (q) return `${n} ${total === 1 ? "Player Matches" : "Players Match"} "${q}"`;
  if (tab === "streams") return `${n} Streamers`;
  if (tab === "watch") return `Watching ${n}`;
  if (tab === "all") return `${n} ${total === 1 ? "Player" : "Players"}`;
  return `${n} Available`;
}

const READ_LABEL: Record<"gross" | "rate" | "net", { label: string; head: string }> = { gross: { label: "Gross", head: "$" }, rate: { label: "Rate", head: "$ Rate" }, net: { label: "Net", head: "$ Net" } };

/**
 * The value column's head over the rows: Pts in a points league, the season the dollars were earned in once it is
 * over ("2026 $"), else $ for Gross or the read's name (Rate, Net).
 */
export function quickValueHead(o: { points: boolean; offseason: boolean; statsSeason: number; read: "gross" | "rate" | "net"; noDollars?: boolean }): string {
  if (o.points) return "Pts";
  if (o.noDollars) return "Overall";
  if (o.offseason) return `${o.statsSeason} $`;
  return o.read === "gross" ? "$" : READ_LABEL[o.read].label;
}

/**
 * The (i) beside the count: what the value and # mean, the read in view when it is not Gross, and Pickup Surplus where
 * the rows show it. `readNote` is the read's own words (VALUE_VIEW_COPY), `pickupTip` the surplus's (PICKUP_SURPLUS_TIP).
 */
export function quickValueInfo(o: { points: boolean; statsSeason: number; read: "gross" | "rate" | "net"; readNote?: string | null; pickupTip?: string | null; noDollars?: boolean }): { title: string; text: string } {
  if (o.noDollars) return { title: o.points ? "Pts and #" : "# and Overall", text: `# ranks his ${o.statsSeason} stats under this league's scoring among hitters or pitchers${o.points ? "" : ", and Overall ranks everyone together"}, so gaps are rostered players.` };
  if (o.points) return { title: "Pts and #", text: "Fantasy points under this league's scoring. # ranks his dollar value across all of MLB, so gaps are rostered players." };
  const parts = [
    `$ is what his ${o.statsSeason} line is worth under this league's scoring, and # ranks that across all of MLB, so gaps are rostered players. A player with no # has no price yet (under 30 PA or 10 IP); he sits after the priced players.`,
    o.read !== "gross" && o.readNote ? `${READ_LABEL[o.read].label}: ${o.readNote}` : null,
    o.pickupTip ? `Pickup Surplus (green or red): ${o.pickupTip}` : null,
  ];
  return { title: `${READ_LABEL[o.read].head} and #`, text: parts.filter(Boolean).join(" ") };
}

/** The (i) beside the category count: the green heads and why, or what the line holds when no head is green. */
export function quickHeadsInfo(needLabels: readonly string[]): { title: string; text: string } {
  if (needLabels.length) return { title: "Green Heads", text: `Green heads are the categories your team needs most right now (${needLabels.join(", ")}), from the Streamers read; they keep their place in the site's category order. Swipe the stat line sideways for every category; the rank and the value stay put.` };
  return { title: "All Stats", text: "His H/AB or IP, then every category this league scores, in the site's category order. Swipe the stat line sideways; the rank and the value stay put." };
}
