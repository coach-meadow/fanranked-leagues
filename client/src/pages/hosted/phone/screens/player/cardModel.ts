/**
 * The hosted phone player card's wording and layout choices (spec block `player`): the header's one line, which tabs it
 * shows, the seven columns of Stats by Range, a week-ahead row. Formatting only: every figure comes from the profile read
 * (GET L/fun/player/:id/profile) through today's helpers (fun/PlayerProfile.tsx profileFacts, columns, cell).
 */
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";

/** Today's later tabs, kept after the spec's so the card loses nothing: Splits, Rankings, Value, Moves, Notes (the tab
 *  map, Dec 11 2026: Rankings is new, Value took Value Trend's place, Schedule's Next 7 Days is on the Overview). */
export const LATER_TABS = ["splits", "rankings", "value", "moves", "notes"] as const;
export type LaterTab = (typeof LATER_TABS)[number];
export type CardTab = "overview" | "stats" | "log" | "news" | "contract" | "keeper" | LaterTab;

/** Overview, Stats, Game Log, News; then Contract in a contract league and Keeper Outlook where he has a keeper outlook
 *  (the spec: the More menu's items become a tab only when the league has them); then today's later tabs, from today's
 *  own list for this read (`today`: PlayerProfile profileTabs), in its order. */
export function cardTabs(d: { contract?: unknown; keeperOutlook?: unknown } | null | undefined, today: readonly { key: string; label: string }[] = []): { key: CardTab; label: string }[] {
  // Today's rule (PlayerProfile tabsFor): the read sends a keeper outlook in a league that keeps players.
  const keeper = !!d?.keeperOutlook;
  return [
    { key: "overview", label: "Overview" }, { key: "stats", label: "Stats" }, ...(HAS_PLAYER_PAGES ? [{ key: "log" as const, label: "Game Log" }, { key: "news" as const, label: "News" }] : []),
    ...(d?.contract ? [{ key: "contract" as const, label: "Contract" }] : []),
    ...(keeper ? [{ key: "keeper" as const, label: "Keeper" }] : []),
    ...today.filter((t): t is { key: LaterTab; label: string } => (LATER_TABS as readonly string[]).includes(t.key)),
  ];
}

/** His age in whole years, as the player rows write it ("Age 27" for 27.8). */
export const ageText = (age: number | null | undefined): string | null => (age == null || !Number.isFinite(Number(age)) ? null : `Age ${Math.floor(Number(age))}`);

/** The header's one line in the player-row order: "1B · Age 27 · Active · Northside Nine (You)". */
export function cardHeadLine(o: { positions: readonly string[]; age: number | null | undefined; status: string; owner: string | null }): string {
  const owner = o.owner ? o.owner.replace(/ \(you\)/g, " (You)") : null;
  return [o.positions.join(", "), ageText(o.age), o.status, owner].filter(Boolean).join(" · ");
}

/** Stats by Range on the Overview: the lead column and four more, then Value (the rest is on the Stats view). */
export const RANGE_COLS: Record<"H" | "P", string[]> = { H: ["HAB", "HR", "RBI", "AVG", "OBP"], P: ["IP", "W", "K_P", "ERA", "WHIP"] };

/** The Overview's ranges: the spans with a value, without the per-game row (it is on the Stats view). */
export function cardRanges<T extends { key: string; value?: number | null }>(ranges: readonly T[]): T[] {
  return ranges.filter((r) => r.key !== "pergame" && r.value != null);
}

/** One week-ahead row: "Fri, Jul 10", "@ WSH", "vs Palmquist" (the probable starter's last name), "3:45 PM". */
export function nextGameRow(g: { date: string; home?: boolean; opp?: string | null; start?: string | null; status?: string | null; probable?: string | null }, day: (d: string) => string, time: (iso: string) => string) {
  const last = g.probable ? g.probable.trim().split(/\s+/).slice(-1)[0] : null;
  return { day: day(g.date), at: `${g.home ? "v" : "@"} ${g.opp ?? ""}`.trim(), vs: last ? `vs ${last}` : "", when: g.start ? time(g.start) : g.status ?? "" };
}
