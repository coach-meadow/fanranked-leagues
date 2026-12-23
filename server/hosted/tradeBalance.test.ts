import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { balanceTrade } from "./tradeBalance";
import { resetSchemaProbe } from "./schemaProbe";
import type { HostedDb } from "./core/db";

let uniq = 7700;

test("balanceTrade offers FAAB only where the league trades FAAB (tradeOffer.ts: waivers run on FAAB bids)", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  /** The candidates' kinds for a one-for-one where Alpha comes out ahead by about two dollars of value, and Alpha has nothing else to add. */
  const kinds = async (waivers: Record<string, unknown>) => {
    const [league] = await db.insert(hostedLeagues).values({ name: "Balance FAAB", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, leagueType: "dynasty", inviteCode: `bal-${uniq++}`, state: "in_season", settings: { waivers } }).returning();
    const [A] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Alpha", userId: "u1", claimToken: `bal-a-${uniq++}`, draftPosition: 1 }).returning();
    const [B] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Beta", userId: "u2", claimToken: `bal-b-${uniq++}`, draftPosition: 2 }).returning();
    await db.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A.id, playerId: "of1", slot: "bench" }, { leagueId: league.id, franchiseId: B.id, playerId: "ss1", slot: "bench" }]);
    const ranks = { staff: new Map([["of1", 30], ["ss1", 25]]), dynasty: new Map<string, number>() };
    const r = await balanceTrade(db as unknown as HostedDb, league, [{ kind: "player", from: A.id, to: B.id, playerId: "of1" }, { kind: "player", from: B.id, to: A.id, playerId: "ss1" }] as any, { ranks, now: new Date("2027-05-01T12:00:00Z") });
    assert.equal(r.from, A.id, "Alpha is the team ahead");
    assert.equal(r.assets.length, r.candidates.length);
    return r.candidates.map((c) => c.kind);
  };
  assert.deepEqual(await kinds({ mode: "faab" }), ["faab"], "a FAAB league balances with Alpha's FAAB");
  assert.deepEqual(await kinds({ mode: "rolling" }), [], "a rolling-waiver league trades no FAAB, so balance never suggests it");
  assert.deepEqual(await kinds({ mode: "reverse_standings" }), []);
});
