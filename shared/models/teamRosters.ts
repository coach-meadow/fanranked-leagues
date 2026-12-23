import { bigserial, date, index, integer, pgTable, timestamp, unique, varchar } from "drizzle-orm/pg-core";

/**
 * Historical team roster-by-date snapshots — created by
 * migrations/0023_team_rosters.sql (PREPARED, NOT YET APPLIED). Not exported
 * from shared/schema.ts until the migration runs — see the commented export
 * line there (same pattern 0021/0022 used).
 *
 * Built to close the gap SS-3 (calibration-baseline.md) diagnosed: the
 * depth-chart auto-blend backtest grouped historical trailing-season PT
 * under a player's CURRENT team/position because `players.team`/
 * `players.positions` are current-only. One row per (team, roster_date,
 * player, roster_type) snapshot from MLB Stats API's active-roster-by-date
 * endpoint — see server/scripts/projections/backfillTeamRosters.ts.
 */
export const teamRosters = pgTable(
  "team_rosters",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    teamId: integer("team_id").notNull(),
    rosterDate: date("roster_date").notNull(),
    season: integer("season").notNull(),
    mlbamId: integer("mlbam_id").notNull(),
    position: varchar("position", { length: 8 }),
    status: varchar("status", { length: 20 }),
    rosterType: varchar("roster_type", { length: 10 }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("team_rosters_natural_key").on(t.teamId, t.rosterDate, t.mlbamId, t.rosterType),
    index("idx_team_rosters_player_season").on(t.mlbamId, t.season),
    index("idx_team_rosters_season_date").on(t.season, t.rosterDate),
  ],
);
