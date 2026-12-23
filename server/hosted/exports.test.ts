import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDraftPicks, hostedDrafts, hostedDraftSelections, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { exportDataset } from "./exports";
import { createApiToken, revokeApiToken, verifyApiToken, apiTokenLive, apiView, redactSettings, tokenFromRequest } from "./leagueApi";
import { toCsv, EXPORT_DATASETS } from "@shared/hosted/csv";
import { resetSchemaProbe } from "./schemaProbe";

let uniq = 9997;

test("exports: every dataset names teams and players and rounds trip to CSV", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR)`);
  await client.exec(`INSERT INTO players (id, name, team, positions, mlbam_id) VALUES ('p1', 'Juan Soto', 'NYM', ARRAY['OF'], '665742'), ('p2', 'Bobby Witt Jr.', 'KC', ARRAY['SS'], '677951')`);
  const [league] = await d.insert(hostedLeagues).values({ name: "Export League", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `exp-${uniq++}`, state: "in_season", settings: { scoring: { format: "h2h_points" } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `exp-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `exp-b-${uniq}`, draftPosition: 2 }]).returning();
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "p1", slot: "active", keeper: true, acquiredVia: "draft" }, { leagueId: league.id, franchiseId: B.id, playerId: "p2", slot: "active", keeper: false, acquiredVia: "waiver" }]);
  await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: A.id, playerId: "p1", salary: 30, years: 3, startSeason: 2027 });
  await d.insert(hostedTransactions).values({ leagueId: league.id, kind: "add_drop", status: "executed", franchiseId: B.id, actorUserId: "u2", payload: { summary: "Beta added Bobby Witt Jr.", adds: ["p2"] }, executedAt: new Date("2027-05-01T00:00:00Z") });
  await d.insert(hostedDraftPicks).values({ leagueId: league.id, season: 2028, round: 1, originalFranchiseId: A.id, currentFranchiseId: B.id, provenance: "trade" });
  await d.insert(hostedMatchups).values({ leagueId: league.id, week: 1, franchiseA: A.id, franchiseB: B.id, startsOn: "2027-04-05", endsOn: "2027-04-11", status: "final", result: { kind: "h2h_points", a: 12, b: 4, winner: "a" } });
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds: 1, pickClockSeconds: 3600, status: "complete", draftOrder: [A.id, B.id] }).returning();
  await d.insert(hostedDraftSelections).values([{ draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: A.id, playerId: "p1", madeBy: "manager" }, { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: B.id, playerId: "p2", madeBy: "auto" }]);
  const lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];

  const rosters = await exportDataset(d, lg, "rosters");
  assert.deepEqual(rosters.columns.slice(0, 4), ["team", "player", "positions", "mlb_team"]);
  assert.equal(rosters.records.length, 2);
  const soto = rosters.records.find((r) => r.player === "Juan Soto")!;
  assert.equal(soto.team, "Alpha"); assert.equal(soto.keeper, true); assert.equal(Number(soto.salary), 30); assert.equal(soto.mlbam_id, "665742");
  const csv = toCsv(rosters.columns, rosters.rows);
  assert.match(csv, /^team,player,positions,mlb_team,slot,keeper/); assert.match(csv, /Alpha,Juan Soto,OF,NYM,active,true/); assert.match(csv, /Beta,Bobby Witt Jr\.,SS,KC/);

  const salaries = await exportDataset(d, lg, "salaries");
  assert.equal(salaries.records.length, 1); assert.equal(salaries.records[0].player, "Juan Soto"); assert.equal(salaries.records[0].season, 2027); assert.equal(salaries.records[0].kept_seasons, 0);
  const tx = await exportDataset(d, lg, "transactions");
  assert.equal(tx.records.length, 1); assert.equal(tx.records[0].team, "Beta"); assert.equal(tx.records[0].summary, "Beta added Bobby Witt Jr."); assert.match(tx.records[0].detail, /p2/);
  const picks = await exportDataset(d, lg, "picks");
  assert.deepEqual(picks.records.map((p) => [p.season, p.round, p.original_team, p.current_team, p.provenance, p.used]), [[2028, 1, "Alpha", "Beta", "trade", false]]);
  const sched = await exportDataset(d, lg, "schedule");
  assert.equal(sched.records.length, 1); assert.equal(sched.records[0].team_a, "Alpha"); assert.equal(sched.records[0].starts_on, "2027-04-05");
  assert.ok(sched.columns.includes("result.winner"));
  const standings = await exportDataset(d, lg, "standings");
  assert.deepEqual(standings.columns.slice(0, 2), ["rank", "team"]);
  assert.equal(standings.records.length, 2); assert.equal(standings.records[0].team, "Alpha");
  const dr = await exportDataset(d, lg, "draft");
  assert.equal(dr.records.length, 2); assert.equal(dr.records[0].player, "Juan Soto"); assert.equal(dr.records[1].team, "Beta"); assert.equal(dr.records[1].made_by, "auto"); assert.ok(dr.columns.includes("draft_id"));
  const history = await exportDataset(d, lg, "history");
  assert.equal(history.records.length, 0);
  for (const ds of EXPORT_DATASETS) assert.ok(Array.isArray((await exportDataset(d, lg, ds)).rows));
  await assert.rejects(exportDataset(d, lg, "users"), /unknown dataset/);
});

test("league api token: made once, verified by hash, rotated and revoked with audit", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Token League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `tok-${uniq++}`, state: "in_season", settings: { discord: { webhookUrl: "https://discord.com/api/webhooks/1/abc" }, keepers: { count: 3 } } }).returning();
  assert.equal(apiView(league.settings).on, false);
  const made = await createApiToken(d, league.id, "c");
  assert.match(made.token, /^frl_[0-9a-f]{48}$/); assert.equal(made.prefix, made.token.slice(0, 12));
  let lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.equal(lg.settings.api.hash.length, 64); assert.equal(lg.settings.api.token, undefined);
  assert.equal(verifyApiToken(lg.settings, made.token), true);
  assert.equal(verifyApiToken(lg.settings, `frl_${"0".repeat(48)}`), false);
  assert.equal(verifyApiToken(lg.settings, null), false);
  assert.deepEqual(apiView(lg.settings), { on: true, prefix: made.prefix, createdAt: made.createdAt });
  const red = redactSettings(lg.settings);
  assert.equal(red.api, undefined); assert.equal(red.discord, undefined); assert.equal(red.keepers.count, 3);
  assert.equal(tokenFromRequest({ headers: { authorization: `Bearer ${made.token}` }, query: {} }), made.token);
  assert.equal(tokenFromRequest({ headers: {}, query: { token: "frl_q" } }), "frl_q");
  assert.equal(tokenFromRequest({ headers: {}, query: {} }), null);
  const again = await createApiToken(d, league.id, "c");
  lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.equal(verifyApiToken(lg.settings, made.token), false); assert.equal(verifyApiToken(lg.settings, again.token), true);
  await revokeApiToken(d, league.id, "c");
  lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.equal(apiView(lg.settings).on, false); assert.equal(verifyApiToken(lg.settings, again.token), false); assert.equal(lg.settings.keepers.count, 3);
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.deepEqual(audit.map((a: any) => a.action), ["api_token_created", "api_token_created", "api_token_revoked"]);
  assert.equal(audit[1].payload.rotated, true);
});

test("hidden keeper picks: other teams' keeper flags stay private in the rosters export until the deadline", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR)`);
  const settings = { keepers: { count: 3, visibility: "hidden" }, calendar: { keeperDeadline: "2099-03-01" } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Hidden Keepers", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2099, inviteCode: `exp-${uniq++}`, state: "offseason", settings }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `exp-ha-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `exp-hb-${uniq}`, draftPosition: 2 }]).returning();
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "h1", slot: "active", keeper: true, acquiredVia: "draft" }, { leagueId: league.id, franchiseId: B.id, playerId: "h2", slot: "active", keeper: true, acquiredVia: "draft" }]);
  const keeperOf = (out: any, fid: string) => out.records.find((r: any) => r.player_id === (fid === A.id ? "h1" : "h2")).keeper;
  const member = await exportDataset(d, league, "rosters", { viewerFranchiseId: A.id });
  assert.equal(keeperOf(member, A.id), true, "a manager sees their own keepers");
  assert.equal(keeperOf(member, B.id), false, "another team's keeper picks stay hidden");
  const apiRead = await exportDataset(d, league, "rosters");
  assert.equal(keeperOf(apiRead, A.id), false);
  const commish = await exportDataset(d, league, "rosters", { commissioner: true });
  assert.equal(keeperOf(commish, B.id), true, "the commissioner sees every team's picks");
  const pub = await exportDataset(d, { ...league, settings: { ...settings, keepers: { count: 3, visibility: "public" } } }, "rosters");
  assert.equal(keeperOf(pub, B.id), true, "public visibility shows them");
});

test("league api token: it stands only while the commissioner or co-commissioner who made it runs the league", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Token Maker League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `tok-${uniq++}`, state: "in_season", settings: { commissioners: { co: ["co"] } } }).returning();
  assert.equal(apiTokenLive(league), false, "no token");
  await createApiToken(d, league.id, "co");
  let lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.equal(lg.settings.api.createdBy, "co");
  assert.equal(apiTokenLive(lg), true);
  // The co-commissioner loses the role, by any path: the token they made stops working.
  assert.equal(apiTokenLive({ ...lg, settings: { ...lg.settings, commissioners: { co: [] } } }), false);
  // The commissioner's own token outlives a co-commissioner's removal, and dies with a transfer away from them.
  await createApiToken(d, league.id, "c");
  lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.equal(apiTokenLive({ ...lg, settings: { ...lg.settings, commissioners: { co: [] } } }), true);
  assert.equal(apiTokenLive({ ...lg, commissionerUserId: "someone-else" }), false);
  // An admin standing in the commissioner's seat makes it for that commissioner.
  await createApiToken(d, league.id, "admin", "c");
  lg = (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.equal(apiTokenLive(lg), true);
  // A token saved before its maker was kept has no maker to check.
  assert.equal(apiTokenLive({ commissionerUserId: "c", settings: { api: { hash: "x" } } }), true);
});
