import { sql } from "drizzle-orm";
import { pgTable, varchar, text, jsonb, boolean, integer, timestamp } from "drizzle-orm/pg-core";
import { users } from "./auth";

/**
 * Contributors: the people behind the staff rankings and articles. Backs
 * /contributors and /contributors/<slug> (author pages) and the byline on
 * player and compare pages. Migration 0060.
 *
 * `links` is a small map of label -> URL (x, bluesky, website, youtube,
 * email). The photo lives in blurb_images; `photoUrl` is /api/images/<id>.
 */
export const contributors = pgTable("contributors", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  slug: varchar("slug", { length: 40 }).notNull().unique(),
  name: varchar("name", { length: 80 }).notNull(),
  role: varchar("role", { length: 120 }),
  bioMd: text("bio_md").notNull().default(""),
  photoUrl: varchar("photo_url", { length: 255 }),
  links: jsonb("links").$type<Record<string, string>>().notNull().default({}),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  /** The sign-in account this person comments from. A comment by this user
   *  on their own article carries the Author badge. Migration 0062; reads
   *  fall back to null until it is applied. */
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type Contributor = typeof contributors.$inferSelect;
export type InsertContributor = typeof contributors.$inferInsert;

// The link keys and labels live in shared/constants/contributors.ts (no Drizzle
// import, so client chunks can use them); re-exported for @shared/schema users.
export { CONTRIBUTOR_LINK_KEYS, CONTRIBUTOR_LINK_LABELS, type ContributorLinkKey } from "../constants/contributors";
