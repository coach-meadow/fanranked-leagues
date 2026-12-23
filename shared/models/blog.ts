import { pgTable, varchar, timestamp, text, serial, integer, index, type AnyPgColumn } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./auth";

export const articleStatuses = pgTable("article_statuses", {
  slug: varchar("slug", { length: 500 }).primaryKey(),
  status: varchar("status", { length: 20 }).notNull(), // "published" | "draft"
  ogStyle: varchar("og_style", { length: 20 }), // "headline" | "rankings" | "movers" | "custom"
  ogImageData: text("og_image_data"), // base64-encoded PNG for custom OG images
  /** Focal point of the custom image, percent of its width/height (0-100).
   *  NULL = centre. Every crop (social card, thumbnails) keeps this point in
   *  view. Migration 0082; reads probe for the columns until it is applied. */
  ogFocalX: integer("og_focal_x"),
  ogFocalY: integer("og_focal_y"),
  content: text("content"), // full markdown with frontmatter — persists edits across deployments
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const articleViews = pgTable("article_views", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 500 }).notNull(),
  viewedAt: timestamp("viewed_at").defaultNow().notNull(),
  referrer: varchar("referrer", { length: 2000 }),
  userAgent: varchar("user_agent", { length: 2000 }),
}, (table) => [
  index("article_views_slug_idx").on(table.slug),
  index("article_views_viewed_at_idx").on(table.viewedAt), // 0096
]);

/** Comment threads on blog articles (migration 0033). One level of nesting:
 *  parentId always points at a TOP-LEVEL comment — the API re-parents replies
 *  to replies. Soft delete via deletedAt keeps thread structure intact. */
export const articleComments = pgTable("article_comments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  slug: varchar("slug", { length: 500 }).notNull(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: varchar("parent_id").references((): AnyPgColumn => articleComments.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  deletedAt: timestamp("deleted_at"),
}, (table) => [
  index("idx_article_comments_slug").on(table.slug, table.createdAt),
  index("idx_article_comments_user").on(table.userId, table.createdAt),
]);

export type ArticleComment = typeof articleComments.$inferSelect;
