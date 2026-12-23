/**The lineup move lets a player into a minors spot only when the league's minors rule does (Age
 * Limit, Games Max, Days on Roster), as the park route and the day's scoring seat already read it. Being optioned (the
 * purple M) is not enough. On the pglite test database, with MLB's 40-man feed stood in for by a fetch mock.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { resetSchemaProbe } from "../schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { resetAvailabilityCache } from "../availability";
import { runWithClock } from "../../lib/clock";
import { loadMembership } from "../membership";
import { rosterSlotMove, reserveMovesFor } from "./slotMove";

const NOW = Date.parse("2026-06-10T12:00:00-04:00");

/** Both players are optioned to the minors on the feed (code RM). */
function feed(codes: Record<number, string>) {
  resetAvailabilityCache();
  mock.method(globalThis, "fetch", async (url: any) => {
    const u = String(url);
    const body = u.includes("/teams?") ? { teams: [{ id: 1 }] }
      : u.includes("/roster") ? { roster: Object.entries(codes).map(([id, code]) => ({ person: { id: Number(id) }, status: { code, description: code } })) }
      : { dates: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
}

test("LU7: an optioned veteran past the Minors Age Limit cannot take a minors spot through the lineup move; a young optioned player can", () => runWithClock(NOW, async () => {
  feed({ 9101: "RM", 9102: "RM" });
  try {
    resetSchemaProbe();
    const { db, client } = await createTestDb();
    const d: any = db;
    await client.exec(`INSERT INTO players (id, name, team, positions, age, mlbam_id) VALUES ('vet','Old Vet','NYY','{OF}',31,9101), ('kid','Young Kid','NYY','{OF}',22,9102), ('bat','Bat','NYY','{OF}',28,NULL)`);
    const settings = { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { OF: 1, BN: 3, MiLB: 2 } }, rules: { roster: { minors: { ageMax: 26 } } } };
    const [league] = await d.insert(hostedLeagues).values({ name: "Minors Ages", kind: "dynasty", commissionerUserId: "c", teamCount: 1, seasonYear: 2026, inviteCode: "lu7-1", state: "in_season", settings }).returning();
    const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "Farm", userId: "u1", claimToken: "lu7-ct", draftPosition: 1 }).returning();
    await d.insert(hostedRosters).values([
      { leagueId: league.id, franchiseId: f.id, playerId: "bat", slot: "OF", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: f.id, playerId: "vet", slot: "bench", acquiredVia: "draft" },
      { leagueId: league.id, franchiseId: f.id, playerId: "kid", slot: "bench", acquiredVia: "draft" },
    ]);
    const m = await loadMembership(d, league.id, "u1");
    const slotOf = async (id: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, id))))[0].slot;
    // The app's park buttons read reserveMovesFor: the vet is offered no minors spot, the kid is.
    const moves = await reserveMovesFor(d, league, f.id, [
      { playerId: "vet", name: "Old Vet", positions: ["OF"], prospect: false, inMinors: true, minorsOk: false },
      { playerId: "kid", name: "Young Kid", positions: ["OF"], prospect: false, inMinors: true, minorsOk: true },
    ]);
    assert.deepEqual([moves.get("vet")!.park, moves.get("kid")!.park], [[], ["MiLB"]]);
    const vet = await rosterSlotMove(d, m, { playerId: "vet", slot: "MiLB" }, { actor: "u1" }).catch((e: any) => ({ status: e.status, body: { error: e.message } }));
    assert.equal(vet.status, 409, JSON.stringify(vet.body));
    assert.equal(await slotOf("vet"), "bench");
    const kid = await rosterSlotMove(d, m, { playerId: "kid", slot: "MiLB" }, { actor: "u1" });
    assert.equal(kid.status, 200, JSON.stringify(kid.body));
    assert.equal(await slotOf("kid"), "minors");
    await client.close?.();
  } finally {
    mock.restoreAll(); resetAvailabilityCache();
  }
}));
