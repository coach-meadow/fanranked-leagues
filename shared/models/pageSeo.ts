import { pgTable, varchar, timestamp } from "drizzle-orm/pg-core";

/**
 * Title and meta description overrides for key pages, edited in
 * /admin/pages. One row per path (normalised: leading slash, no trailing
 * slash except "/"). A null column falls back to the code's default.
 * Migration 0061.
 */
export const pageSeoOverrides = pgTable("page_seo_overrides", {
  path: varchar("path", { length: 200 }).primaryKey(),
  title: varchar("title", { length: 200 }),
  description: varchar("description", { length: 400 }),
  updatedBy: varchar("updated_by", { length: 255 }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type PageSeoOverride = typeof pageSeoOverrides.$inferSelect;
