/**
 * The three reads of what a season's stats were worth, in auction dollars on the league's budget.
 * One home for their names, order, labels and the words that explain them, so the boards, the player page, the
 * tools and the app say the same thing. The math is server/projections/engine/earned.ts (`seasonValueViews`).
 *
 *  - gross:   the stats he actually put up, priced as they are. Nothing is added for the games he missed, so a
 *             great 42 games rank where 42 games belong.
 *  - rate:    his line stretched to a full season. How good he was while he played, whatever he missed.
 *  - net:     his own stats plus a replacement-level player for the playing time he missed, the way a manager
 *             fills the roster spot.
 *
 * This file imports nothing: the 2026 Rankings page's copy reads it from the entry bundle (shared/seo/
 * seasonRankingsPage.ts), which has a budget.
 */

export const VALUE_VIEWS = ["gross", "rate", "net"] as const;
export type ValueView = (typeof VALUE_VIEWS)[number];

/** The read a board ranks by when nothing is asked: what he actually did. */
export const DEFAULT_VALUE_VIEW: ValueView = "gross";

/** The board URLs' query key: ?value=rate. The default is left out. */
export const VALUE_VIEW_QUERY = "value";

export interface ValueViewCopy {
  /** The switch's label. */
  label: string;
  /** The dollar column's head. */
  head: string;
  /** One line under the switch and in a tooltip. */
  note: string;
}

export const VALUE_VIEW_COPY: Record<ValueView, ValueViewCopy> = {
  gross: { label: "Gross", head: "$ Gross", note: "The stats he actually put up. Nothing is added for games he missed." },
  rate: { label: "Rate", head: "$ Rate", note: "His line stretched to a full season. How good he was while he played." },
  net: { label: "Net", head: "$ Net", note: "His own stats plus a replacement-level player for the time he missed." },
};

/** Where a board row's stats carry each read's dollars, beside the one the board ranks by. */
export const VALUE_VIEW_STAT: Record<ValueView, string> = { gross: "DGR", rate: "D162", net: "DN" };

/** Where a player's row in the season's value answer carries each read's dollars (the public Player Values `actuals`
 *  rows): the boards price off it (server/projections/lab/playerValuesBoard.ts) and the draft room's Value column
 *  reads it (shared/mockDraft/statsTable.ts seasonDollarBook). */
export const VALUE_VIEW_DOLLAR_FIELD = { gross: "dollarsGross", rate: "dollars162", net: "dollarsEarned" } as const satisfies Record<ValueView, string>;

/** The read a query asks for. Anything unreadable is the default. */
export function valueViewFromQuery(q: Record<string, unknown>): ValueView {
  const asked = q[VALUE_VIEW_QUERY];
  return typeof asked === "string" && (VALUE_VIEWS as readonly string[]).includes(asked) ? (asked as ValueView) : DEFAULT_VALUE_VIEW;
}

/** The query a board URL carries for a read: empty for the default. */
export function valueViewQuery(view: ValueView): string {
  return view === DEFAULT_VALUE_VIEW ? "" : `${VALUE_VIEW_QUERY}=${view}`;
}

/** The questions every page that offers the three reads answers, in the same words. */
export function valueViewQuestions(): { q: string; a: string }[] {
  return [
    { q: "What Is $ Gross?", a: "What the stats a player actually put up were worth. Nothing is added for the games he missed, so 42 great games rank where 42 games belong. It only goes below $0 for bad play, never for missed time." },
    { q: "What Is $ Rate?", a: "A player's production stretched to a full 162-game season: hitters to 162 games with a 20-game minimum, pitchers to their role's innings. It answers how good a player was while he played, not how much he played." },
    { q: "What Is $ Net?", a: "A player's own stats plus a replacement-level player for the playing time he missed, the way a manager fills the roster spot. A hot 20-game callup earns real dollars here instead of $0." },
  ];
}
