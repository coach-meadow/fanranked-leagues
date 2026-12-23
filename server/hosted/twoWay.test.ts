import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { TWO_WAY_PLAYERS } from "../lib/twoWayPlayers";
import { twoWayRule, TWO_WAY_HELD, canonicalPlayerId, partnerOf, hiddenTwoWayIds, expandForScoring, mergeTwoWayPositions } from "./twoWay";
import { createTestDb } from "./testDb";
import { updateLeagueSettings } from "./leagueSettings";
import { TWO_WAY_STATE_LOCK } from "@shared/hosted/rules";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { addPlayer } from "./rosterEngine";
import { eligiblePositionsFor } from "./eligibility";
import { DraftEngineError } from "./core/errors";
import { resetSchemaProbe } from "./schemaProbe";

const O = TWO_WAY_PLAYERS[0];
let uniq = 10020;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

test("two-way rule: one record merges, two records keep both", () => {
  assert.equal(twoWayRule({}), "one"); assert.equal(twoWayRule({ rules: { roster: { twoWay: "two" } } }), "two");
  assert.equal(canonicalPlayerId(O.pitcherId, "one"), O.hitterId); assert.equal(canonicalPlayerId(O.pitcherId, "two"), O.pitcherId); assert.equal(canonicalPlayerId("p9", "one"), "p9");
  assert.equal(partnerOf(O.hitterId, "one"), O.pitcherId); assert.equal(partnerOf(O.pitcherId, "one"), null); assert.equal(partnerOf(O.hitterId, "two"), null);
  assert.ok(hiddenTwoWayIds("one").has(O.pitcherId)); assert.equal(hiddenTwoWayIds("two").size, 0);
  assert.deepEqual(expandForScoring(["p1", O.hitterId], "one"), ["p1", O.hitterId, O.pitcherId]);
  assert.deepEqual(expandForScoring(["p1", O.hitterId, O.pitcherId], "one"), ["p1", O.hitterId, O.pitcherId]);
  assert.deepEqual(expandForScoring(["p1", O.hitterId], "two"), ["p1", O.hitterId]);
  const merged = mergeTwoWayPositions(new Map([[O.hitterId, ["DH"]], [O.pitcherId, ["SP", "P"]], ["p1", ["OF"]]]), [O.hitterId, "p1"], "one");
  assert.deepEqual(merged.get(O.hitterId), ["DH", "SP", "P"]); assert.equal(merged.has(O.pitcherId), false); assert.deepEqual(merged.get("p1"), ["OF"]);
});

test("two-way rule in the engines: adds canonicalize, eligibility merges, and rule two keeps records apart", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  await client.exec(`CREATE TABLE IF NOT EXISTS players (id VARCHAR PRIMARY KEY, name VARCHAR, team VARCHAR, positions TEXT[], mlbam_id VARCHAR, is_prospect BOOLEAN DEFAULT false)`);
  await client.exec(`INSERT INTO players (id, name, team, positions, mlbam_id) VALUES ('${O.hitterId}', '${O.hitterName}', 'LAD', ARRAY['DH'], '${O.mlbamId}'), ('${O.pitcherId}', '${O.pitcherName}', 'LAD', ARRAY['SP'], '${O.mlbamId}'), ('p1', 'Someone', 'SEA', ARRAY['OF'], '1')`);
  const [league] = await d.insert(hostedLeagues).values({ name: "Two-way League", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `tw-${uniq++}`, state: "in_season", settings: { rules: { eligibility: { gamesThisSeason: 0, gamesLastSeason: 0 } } } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `tw-a-${uniq}`, draftPosition: 1 }, { leagueId: league.id, name: "Beta", userId: "u2", claimToken: `tw-b-${uniq}`, draftPosition: 2 }]).returning();
  await addPlayer(d, league.id, A.id, O.pitcherId, { season: 2027, via: "free_agent" } as any);
  const rows = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.deepEqual(rows.map((r: any) => r.playerId), [O.hitterId]);
  assert.equal(await code(addPlayer(d, league.id, B.id, O.hitterId, { season: 2027, via: "free_agent" } as any)), "player_owned");
  assert.equal(await code(addPlayer(d, league.id, B.id, O.pitcherId, { season: 2027, via: "free_agent" } as any)), "player_owned");
  const pos = await eligiblePositionsFor(d, league, [O.hitterId, "p1"]);
  assert.deepEqual(pos.get(O.hitterId), ["DH", "SP"]); assert.deepEqual(pos.get("p1"), ["OF"]); assert.equal(pos.has(O.pitcherId), false);

  const [two] = await d.insert(hostedLeagues).values({ name: "Two Records", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `tw-${uniq++}`, state: "in_season", settings: { rules: { roster: { twoWay: "two" }, eligibility: { gamesThisSeason: 0, gamesLastSeason: 0 } } } }).returning();
  const [C] = await d.insert(hostedFranchises).values([{ leagueId: two.id, name: "Gamma", userId: "u3", claimToken: `tw-c-${uniq}`, draftPosition: 1 }]).returning();
  await addPlayer(d, two.id, C.id, O.pitcherId, { season: 2027, via: "free_agent" } as any);
  await addPlayer(d, two.id, C.id, O.hitterId, { season: 2027, via: "free_agent" } as any);
  const rows2 = await d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, two.id));
  assert.deepEqual(rows2.map((r: any) => r.playerId).sort(), [O.hitterId, O.pitcherId].sort());
  const pos2 = await eligiblePositionsFor(d, two, [O.hitterId, O.pitcherId]);
  assert.deepEqual(pos2.get(O.hitterId), ["DH"]); assert.deepEqual(pos2.get(O.pitcherId), ["SP"]);
});

test("Two-Way Players changes in League Settings before the draft, never after it or while a team holds a two-way player", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const rule = async (id: string) => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0].settings.rules.roster.twoWay;
  const refusal = (p: Promise<unknown>) => p.then(() => null, (e: any) => e.message);
  const [pre] = await d.insert(hostedLeagues).values({ name: "Pre", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `tw-${uniq++}`, state: "predraft", settings: { rules: { roster: { twoWay: "two" } } } }).returning();
  await updateLeagueSettings(d, pre.id, { rules: { roster: { twoWay: "one" } } } as any, "c");
  assert.equal(await rule(pre.id), "one");
  // A team holding him stops the change.
  const [A] = await d.insert(hostedFranchises).values([{ leagueId: pre.id, name: "Alpha", userId: "u1", claimToken: `tw-p-${uniq}`, draftPosition: 1 }]).returning();
  await d.insert(hostedRosters).values({ leagueId: pre.id, franchiseId: A.id, playerId: O.hitterId, slot: "BN" });
  assert.equal(await refusal(updateLeagueSettings(d, pre.id, { rules: { roster: { twoWay: "two" } } } as any, "c")), TWO_WAY_HELD);
  assert.equal(await rule(pre.id), "one");
  // After the draft the rule is locked; a save that echoes it still goes through.
  const [live] = await d.insert(hostedLeagues).values({ name: "Live", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `tw-${uniq++}`, state: "in_season", settings: { rules: { roster: { twoWay: "two" } } } }).returning();
  assert.equal(await refusal(updateLeagueSettings(d, live.id, { rules: { roster: { twoWay: "one" } } } as any, "c")), TWO_WAY_STATE_LOCK);
  await updateLeagueSettings(d, live.id, { rules: { roster: { twoWay: "two", mlbTeamMax: 4 } } } as any, "c");
  assert.equal(await rule(live.id), "two");
});
