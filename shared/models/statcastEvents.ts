import { bigint, bigserial, date, index, integer, pgTable, real, smallint, timestamp, unique, varchar } from "drizzle-orm/pg-core";

/**
 * Raw per-event Statcast rows — created by migrations/0022_statcast_events.sql
 * (PREPARED, NOT YET APPLIED). Not exported from shared/schema.ts until the
 * migration runs — see the commented export line there (same pattern 0021 used).
 *
 * W4 ingest scope starts with batted-ball events (MLB + AAA, 2023+); pitch-level
 * rows share the shape with `launch*` null and pitch columns populated.
 */
export const statcastEvents = pgTable(
  "statcast_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    gamePk: bigint("game_pk", { mode: "number" }).notNull(),
    gameDate: date("game_date").notNull(),
    season: integer("season").notNull(),
    level: varchar("level", { length: 8 }).notNull().default("MLB"),
    atBatIndex: integer("at_bat_index").notNull(),
    pitchNumber: integer("pitch_number").notNull().default(0),
    batterMlbamId: integer("batter_mlbam_id").notNull(),
    pitcherMlbamId: integer("pitcher_mlbam_id").notNull(),
    stand: varchar("stand", { length: 1 }),
    pThrows: varchar("p_throws", { length: 1 }),
    venueId: integer("venue_id"),
    eventType: varchar("event_type", { length: 40 }),
    bbType: varchar("bb_type", { length: 20 }),
    launchSpeed: real("launch_speed"),
    launchAngle: real("launch_angle"),
    launchSpeedAngle: smallint("launch_speed_angle"),
    hitDistance: real("hit_distance"),
    estWobaSpeedangle: real("est_woba_speedangle"),
    pitchType: varchar("pitch_type", { length: 8 }),
    releaseSpeed: real("release_speed"),
    releaseSpinRate: real("release_spin_rate"),
    pfxX: real("pfx_x"),
    pfxZ: real("pfx_z"),
    plateX: real("plate_x"),
    plateZ: real("plate_z"),
    batSpeed: real("bat_speed"),
    swingLength: real("swing_length"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("statcast_events_natural_key").on(t.gamePk, t.atBatIndex, t.pitchNumber, t.batterMlbamId),
    index("idx_statcast_events_batter_season").on(t.batterMlbamId, t.season),
    index("idx_statcast_events_pitcher_season").on(t.pitcherMlbamId, t.season),
    index("idx_statcast_events_game").on(t.gamePk),
    index("idx_statcast_events_season_level").on(t.season, t.level),
  ],
);
