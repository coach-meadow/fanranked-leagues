/**
 * Contributor link keys and their labels. Plain data with no Drizzle import, so
 * client pages (the blog byline, author pages) can use the labels without
 * pulling drizzle-orm into their chunk. The table
 * model in shared/models/contributors.ts re-exports these for server code.
 */

/** Link keys the editor offers, in display order. */
export const CONTRIBUTOR_LINK_KEYS = ["x", "bluesky", "website", "youtube", "email"] as const;
export type ContributorLinkKey = (typeof CONTRIBUTOR_LINK_KEYS)[number];
export const CONTRIBUTOR_LINK_LABELS: Record<ContributorLinkKey, string> = {
  x: "X",
  bluesky: "Bluesky",
  website: "Website",
  youtube: "YouTube",
  email: "Email",
};
