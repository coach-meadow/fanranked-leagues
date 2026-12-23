import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { seasonStandings } from "./seasonEngine";
import { milbLinesFor } from "./milbScoring";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 8100;

async function seed(db: any, client: any, settings: any) {
  resetSchemaProbe();
  await client.exec(`CREATE TABLE IF NOT EXISTS minor_league_stats (
    id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(), player_id VARCHAR NOT NULL, season INTEGER NOT NULL, level VARCHAR(10) NOT NULL, team VARCHAR(100), age INTEGER,
    player_type VARCHAR(10) NOT NULL, stats_json JSONB NOT NULL, pa INTEGER, ip REAL, k_pct REAL, bb_pct REAL, exit_velocity REAL, barrel_pct REAL, avg_fastball_velocity REAL,
    source VARCHAR(20) NOT NULL DEFAULT 'mlb_api', created_at TIMESTAMP DEFAULT now())`);
  const [league] = await db.insert(hostedLeagues).values({ name: "MiLB League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `milb-${uniq++}`, state: "in_season", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `M${i + 1}`, userId: `u${i + 1}`, claimToken: `milb-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: ids[0], playerId: "kid", slot: "minors" },
    { leagueId: league.id, franchiseId: ids[0], playerId: "vet", slot: "bench" },
    { leagueId: league.id, franchiseId: ids[1], playerId: "arm", slot: "minors" },
  ]);
  await client.exec(`INSERT INTO minor_league_stats (player_id, season, level, player_type, stats_json) VALUES
    ('kid', 2027, 'AAA', 'hitter', '{"ab": 200, "h": 60, "hr": 12, "r": 30, "rbi": 40, "sb": 5}'),
    ('kid', 2027, 'A', 'hitter', '{"ab": 100, "h": 40, "hr": 9, "r": 20, "rbi": 20, "sb": 9}'),
    ('kid', 2026, 'AAA', 'hitter', '{"ab": 300, "h": 90, "hr": 20}'),
    ('arm', 2027, 'AA', 'pitcher', '{"ip": 30.7, "outs": 92, "w": 3, "sv": 0, "so": 40, "bb": 10, "h": 20, "er": 9}')`);
  return { league, ids };
}

test("minors-slot players score their MiLB line at the allowed levels when the league turns it on", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, client, { scoring: { format: "points", weights: { HR: 3, R: 1, RBI: 1, SB: 2, K_P: 1, W: 5, ER: -2 }, milb: { enabled: true, levels: ["AAA", "AA"], weight: 1 } } });
  const lines = await milbLinesFor(d, ["kid", "arm", "nobody"], 2027, { enabled: true, levels: ["AAA", "AA"], weight: 1 });
  assert.equal(lines.get("kid")!.HR, 12, "only the AAA line this season");
  assert.equal(lines.get("arm")!.OUTS, 92);
  assert.equal(lines.has("nobody"), false);
  const s: any = await seasonStandings(d, league.id, "2027-01-01", "2027-12-31");
  assert.equal(s.kind, "points");
  const byId = new Map(s.standings.map((r: any) => [r.franchiseId, r.points]));
  // kid: 12 HR x3 + 30 R + 40 RBI + 5 SB x2 = 116. arm: 40 K + 3 W x5 - 9 ER x2 = 37.
  assert.equal(byId.get(ids[0]), 116);
  assert.equal(byId.get(ids[1]), 37);
});

test("with minor-league scoring off, the minors slot scores nothing", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, client, { scoring: { format: "points", weights: { HR: 3, R: 1, RBI: 1, SB: 2, K_P: 1, W: 5, ER: -2 } } });
  const s: any = await seasonStandings(d, league.id, "2027-01-01", "2027-12-31");
  const byId = new Map(s.standings.map((r: any) => [r.franchiseId, r.points]));
  assert.equal(byId.get(ids[0]), 0);
  assert.equal(byId.get(ids[1]), 0);
  const half = await milbLinesFor(d, ["kid"], 2027, { enabled: true, levels: ["AAA", "A"], weight: 0.5 });
  assert.equal(half.get("kid")!.HR, 10.5, "both levels at half weight");
});

test("SC4: only a whole-season read adds the minor-league line, and it uses up the caps ahead of the MLB days", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const { appendStatEvents } = await import("./scoring/ledger");
  const { league, ids } = await seed(d, client, { scoring: { format: "points", weights: { HR: 3, R: 1, RBI: 1, SB: 2, K_P: 1, W: 5, ER: -2 }, milb: { enabled: true, levels: ["AAA", "AA"], weight: 1 } }, rules: { ipMax: 40 } });
  await client.exec(`INSERT INTO players (id, name, positions) VALUES ('ace', 'Ace', ARRAY['SP']) ON CONFLICT DO NOTHING`);
  await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: ids[1], playerId: "ace", slot: "bench" });
  await appendStatEvents(d, [
    { sourceEventKey: "sc4:ace:OUTS", gameDate: "2027-05-01", gamePk: 940001, playerId: "ace", stat: "OUTS", value: 30 },
    { sourceEventKey: "sc4:ace:K_P", gameDate: "2027-05-01", gamePk: 940001, playerId: "ace", stat: "K_P", value: 10 },
  ]);
  const month: any = await seasonStandings(d, league.id, "2027-05-01", "2027-05-31");
  const m = new Map(month.standings.map((r: any) => [r.franchiseId, r.points]));
  assert.equal(m.get(ids[0]), 0, "a month's read never takes a season of minor-league stats");
  assert.equal(m.get(ids[1]), 10, "the month counts the MLB start alone");
  const season: any = await seasonStandings(d, league.id, "2027-01-01", "2027-12-31");
  const s = new Map(season.standings.map((r: any) => [r.franchiseId, r.points]));
  assert.equal(s.get(ids[0]), 116);
  // 40 innings max: the 92 minor-league outs count first, so the 30-out MLB start would cross 120 and does not count.
  assert.equal(s.get(ids[1]), 37);
});
