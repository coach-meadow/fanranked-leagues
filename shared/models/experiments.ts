import { sql } from "drizzle-orm";
import { pgTable, varchar, timestamp, index } from "drizzle-orm/pg-core";

/**
 * Copy-experiment event log — the in-house funnel for A/B testing CTA copy.
 * One row per exposure / click / dismiss / purchase, tagged with the
 * experiment, the copy variant, and the surface (placement + page) it
 * happened on, so conversion can be sliced by copy × placement × page
 * without touching the GA4 API. Purchases are written server-side by the
 * Stripe webhook (metadata carries experiment/copy through checkout), so
 * revenue rows are immune to ad blockers.
 */
export const experimentEvents = pgTable("experiment_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  experiment: varchar("experiment", { length: 40 }).notNull(),
  variantKey: varchar("variant_key", { length: 40 }).notNull(),
  event: varchar("event", { length: 20 }).notNull(), // exposure | click | dismiss | purchase
  placement: varchar("placement", { length: 80 }).notNull().default("unknown"),
  page: varchar("page", { length: 120 }),
  deviceId: varchar("device_id", { length: 40 }),
  userId: varchar("user_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_experiment_events_exp_variant").on(t.experiment, t.variantKey),
  index("idx_experiment_events_created").on(t.createdAt),
  index("idx_experiment_events_event").on(t.event),
]);

export type DbExperimentEvent = typeof experimentEvents.$inferSelect;
