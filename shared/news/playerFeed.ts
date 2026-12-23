/**
 * The player card's News tab: one feed of everything FanRanked holds on a player, newest first, grouped by month. Pure: the read in
 * server/news/playerFeed.ts fetches each source and hands the plain rows here, where ./playerFeedItems.ts owns what each
 * becomes, its tag, its words and what is pinned on top; this file owns the feed's shape, its filters, the month groups,
 * the Show Older page and every empty line. The card (client/src/pages/hosted/fun/cardTabs/NewsTab.tsx) draws what feedView returns.
 *
 * The sources, each its own owner's read:
 *  - player news and game lines: the player page's Latest Updates (server/news/playerUpdates.ts updatesForPlayer),
 *    whose injuries come folded with their moves (server/news/injuryTimeline.ts); an open injury is pinned;
 *  - FanRanked articles that name him (server/blog/articlePlayers.ts);
 *  - ranking moves: each board's line this year (GET /api/players/:id/board-history, boardHistoryOf), read here for the
 *    days a board moved him enough to matter (playerFeedItems.ts rankMoveItems), each naming the board and linking to its own page
 *    (shared/rankings/sourceCredit.ts: a board's rank never shows without its name and a link);
 *  - the FanRanked staff board's notes on him, as each version went live (server/lib/staffNotes.ts), under the
 *    board's own author.
 */
import type { PlayerUpdateStep } from "../models/playerNews";

export type PlayerFeedKind = "rank" | "article" | "game" | "move" | "staff";
export type PlayerFeedFilter = "all" | PlayerFeedKind;

export interface PlayerFeedItem {
  /** Unique in the feed: `rank:<source>:<day>`, `article:<slug>`, `staff:<version>`, or the update's own id. */
  id: string;
  kind: PlayerFeedKind;
  /** The tag's words: "Rankings", "Article", "Game Line", "Injury", "Transaction", "Staff Note". */
  tag: string;
  /** YYYY-MM-DD: the feed's order and its month. */
  date: string;
  /** "Dec 3". */
  dateText: string;
  title: string;
  /** The line under the title; null for none. */
  sub: string | null;
  /** Where the item reads in full: the title links here, or `linkText` does when it is set. */
  url: string | null;
  /** The words of a link after the line under the title ("Read the full take"); null: the title is the link. */
  linkText: string | null;
  /** The link leaves FanRanked (a board's own page, MLB's): a new tab, with the source's rel. */
  external: boolean;
  /** An injury's moves, newest first; empty for anything else. */
  steps: PlayerUpdateStep[];
  /** Current (an open injury, a move this week): drawn above the months while it lasts. */
  pinned: boolean;
  /** Who the item credits: "MLB" for his news and game lines, a board's own name, "FanRanked" for an article, the staff board's author. */
  source: string | null;
  /** When the item came in, ISO: a news row's first sighting; null where only the day is known (an injury, a board move, an article, a note). */
  at: string | null;
}

/** One version of a staff note as the Notes tab draws it. */
export interface StaffNoteVersion {
  id: string;
  /** YYYY-MM-DD it went live. */
  date: string;
  /** "Sep 24, 2026". */
  dateText: string;
  /** The board's rank for him at that publish; null when the publish kept none. */
  rank: number | null;
  /** "ranked #1"; null when the publish kept no rank. */
  rankText: string | null;
  /** The note's opening, whole sentences, markdown taken out. */
  excerpt: string;
}

/** The Notes tab's FanRanked Staff Notes: the board's author, where the note reads in full, every version newest first. */
export interface StaffNotesBlock {
  /** The name the board gives its notes (its author, else its name): never one the card makes up. */
  author: string;
  url: string;
  notes: StaffNoteVersion[];
}

/** GET /api/players/:id/news-feed. */
export interface PlayerFeed {
  /** Newest first. */
  items: PlayerFeedItem[];
  staffNotes: StaffNotesBlock | null;
}

export const FEED_FILTERS: readonly { key: PlayerFeedFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "rank", label: "Rankings" },
  { key: "article", label: "Articles" },
  { key: "game", label: "Game Lines" },
  { key: "move", label: "Injuries and Moves" },
  { key: "staff", label: "Staff Notes" },
];

/** What an empty feed says, for every filter. */
export const FEED_EMPTY: Record<PlayerFeedFilter, string> = {
  all: "Nothing on him yet. Ranking moves, game lines, injuries and moves, and staff notes show here as they come.",
  rank: "No board has moved him this year.",
  article: "No article mentions him yet.",
  game: "No game lines for him on file.",
  move: "No injuries or moves for him on file.",
  staff: "No staff note on him yet.",
};

/** Items a page: the feed opens with this many and Show Older adds this many more. */
export const FEED_PAGE = 15;

export const noon = (day: string) => new Date(`${day}T12:00:00Z`);
/** "December 2026". */
export const feedMonth = (day: string) => noon(day).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** "June". */
export const monthName = (day: string) => noon(day).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

/** The chips with their counts: "All (13)", "Rankings (5)". */
export function feedChips(items: readonly PlayerFeedItem[]): { key: PlayerFeedFilter; label: string; count: number }[] {
  return FEED_FILTERS.map((f) => {
    const count = f.key === "all" ? items.length : items.filter((x) => x.kind === f.key).length;
    return { key: f.key, label: `${f.label} (${count})`, count };
  });
}

export interface FeedMonth { key: string; label: string; items: PlayerFeedItem[] }
export interface FeedView {
  /** Current items, above the months. */
  pinned: PlayerFeedItem[];
  months: FeedMonth[];
  /** The Show Older button's words, "Show Older (June: Updated Dynasty Top 355)"; null when nothing is left. */
  older: string | null;
  /** The line for a filter with nothing in it; null when it has items. */
  empty: string | null;
}

/** What the tab draws for one filter with `shown` items opened: the pinned ones on top, then month by month. */
export function feedView(items: readonly PlayerFeedItem[], filter: PlayerFeedFilter, shown: number = FEED_PAGE): FeedView {
  const picked = filter === "all" ? items : items.filter((x) => x.kind === filter);
  const pinned = picked.filter((x) => x.pinned);
  const rest = picked.filter((x) => !x.pinned);
  const open = rest.slice(0, Math.max(0, shown));
  const months: FeedMonth[] = [];
  for (const x of open) {
    const key = x.date.slice(0, 7);
    const last = months[months.length - 1];
    if (last?.key === key) last.items.push(x);
    else months.push({ key, label: feedMonth(x.date), items: [x] });
  }
  const next = rest[open.length];
  return {
    pinned,
    months,
    older: next ? `Show Older (${monthName(next.date)}: ${next.title})` : null,
    empty: picked.length ? null : FEED_EMPTY[filter],
  };
}
