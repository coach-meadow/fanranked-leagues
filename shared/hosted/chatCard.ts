/**
 * The League tab's chat card in a league with channels, pure: what people said in the main channel, and the feeds' new lines folded into one quiet row.
 *
 * It reads the channel list the channels' owner (chatChannels.ts) answers and never decides a channel rule itself. It
 * sits beside the owner rather than in it because the owner is imported by most of the server: a change there runs
 * the whole test suite in CI, while this card has one reader.
 */
import type { ChatChannelView } from "./chatChannels";
import { SYSTEM_USER } from "./chatSafety";
import { titleCase } from "./titleCase";

/** A channel's name as a label: "league-updates" reads "League Updates". */
export const channelLabel = (slug: string): string => titleCase(slug.replace(/-+/g, " ").trim());

/** How many talk lines the card shows. */
export const CARD_TALK_LINES = 3;

/** The newest lines people wrote in the main channel, oldest first. FanRanked's lines are left out; they belong to the feeds. */
export function cardTalkLines<T extends { userId: string }>(mainLines: readonly T[], n = CARD_TALK_LINES): T[] {
  return mainLines.filter((m) => m.userId !== SYSTEM_USER).slice(-n);
}

/** The card's one quiet row for the feeds. */
export interface FeedFold {
  /** "21 League Updates" */
  title: string;
  /** "League Updates 10 · Rules 6 · Injuries 5": each feed with new lines, the busiest first. */
  line: string;
  /** The feed the row opens: the one with the most new lines. */
  openSlug: string;
}

/** The feeds' new lines in all (the list's unread counts); null when no feed channel the member sees has one. */
export function feedFold(channels: readonly Pick<ChatChannelView, "slug" | "kind" | "unread">[]): FeedFold | null {
  const feeds = channels.map((c, i) => ({ c, i })).filter(({ c }) => c.kind === "feed" && c.unread > 0)
    .sort((a, b) => b.c.unread - a.c.unread || a.i - b.i).map(({ c }) => c);
  if (!feeds.length) return null;
  const total = feeds.reduce((n, c) => n + c.unread, 0);
  return {
    title: `${total} League ${total === 1 ? "Update" : "Updates"}`,
    line: feeds.map((c) => `${channelLabel(c.slug)} ${c.unread}`).join(" · "),
    openSlug: feeds[0].slug,
  };
}
