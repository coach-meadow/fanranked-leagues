import { text, timestamp, varchar, pgTable } from "drizzle-orm/pg-core";

/**
 * Admin edits to the content/draft-2026 markdown package. The files ship in
 * the repo and Railway's filesystem is wiped on every deploy, so the admin
 * "2026 Draft" editor persists edits here instead of writing to disk. Keyed
 * by the file's relative path under content/draft-2026 (e.g.
 * "players/031-coleman-borthwick.md"); readers (draftRoom.routes.ts profile +
 * deep-dives, admin file viewer) use the override when present and fall back
 * to the committed file. Deleting a row reverts to the committed version.
 * A later re-sync of the package into the repo can fold these back in and
 * clear the table.
 */
export const draftContentOverrides = pgTable("draft_content_overrides", {
  path: varchar("path", { length: 255 }).primaryKey(),
  content: text("content").notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type DbDraftContentOverride = typeof draftContentOverrides.$inferSelect;
