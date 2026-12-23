/**
 * Pins the rendered SQL + bound-parameter order of the mlb_lineups multi-row
 * upsert builder (cleanup X2: sql.raw string-building → parameterized sql
 * templates). Renders through PgDialect only; nothing hits a database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import { lineupsUpsertSql, type LineupRow } from "./LineupsIngestor";

const dialect = new PgDialect();
const norm = (s: string) => s.replace(/\s+/g, " ").trim();

test("lineupsUpsertSql renders one values tuple per row, 7 params each, in column order", () => {
  const rows: LineupRow[] = [
    { gamePk: 824239, gameDate: "2026-08-15", teamId: 116, oppTeamId: 147, mlbamId: 682985, slot: 1, oppSpHand: "R" },
    { gamePk: 824239, gameDate: "2026-08-15", teamId: 147, oppTeamId: 116, mlbamId: 592450, slot: 3, oppSpHand: "L" },
  ];
  const { sql, params } = dialect.sqlToQuery(lineupsUpsertSql(rows));
  assert.equal(norm(sql), norm(`
    insert into mlb_lineups (game_pk, game_date, team_id, opp_team_id, mlbam_id, slot, opp_sp_hand)
    values ($1, $2, $3, $4, $5, $6, $7), ($8, $9, $10, $11, $12, $13, $14)
    on conflict (game_pk, team_id, mlbam_id) do update
      set slot = excluded.slot, opp_sp_hand = coalesce(excluded.opp_sp_hand, mlb_lineups.opp_sp_hand),
          updated_at = now()`));
  assert.deepEqual(params, [
    824239, "2026-08-15", 116, 147, 682985, 1, "R",
    824239, "2026-08-15", 147, 116, 592450, 3, "L",
  ]);
});

test("lineupsUpsertSql binds NULL for a missing opponent / opposing-starter hand (old 'null' literal semantics)", () => {
  const { sql, params } = dialect.sqlToQuery(lineupsUpsertSql([
    { gamePk: 1, gameDate: "2026-04-01", teamId: 108, oppTeamId: null, mlbamId: 2, slot: 9, oppSpHand: null },
  ]));
  assert.ok(sql.includes("values ($1, $2, $3, $4, $5, $6, $7)"));
  assert.deepEqual(params, [1, "2026-04-01", 108, null, 2, 9, null]);
  // no literal `null` / quoted value is spliced into the SQL text
  assert.ok(!/values \([^)]*null/i.test(sql));
});
