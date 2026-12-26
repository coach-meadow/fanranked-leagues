/** The Discord who-won vote (actions.ts saveWhoWonVote): two votes at the same moment both count. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../hosted/testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { saveWhoWonVote } from "./actions";

test("two who-won votes at the same moment: neither is lost, and the trade's thread is kept", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Won", kind: "dynasty", mode: "season", commissionerUserId: "u1", teamCount: 3, seasonYear: 2026, inviteCode: "won-1", state: "in_season", settings: {} }).returning();
  const [A, B, C] = await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "A", userId: "u1", claimToken: "won-a", draftPosition: 1 },
    { leagueId: league.id, name: "B", userId: "u2", claimToken: "won-b", draftPosition: 2 },
    { leagueId: league.id, name: "C", userId: "u3", claimToken: "won-c", draftPosition: 3 },
  ]).returning();
  const thread = [{ by: A.id, at: "2026-09-01T00:00:00.000Z", kind: "note", text: "Deal" }];
  const [t] = await d.insert(hostedTrades).values({ leagueId: league.id, proposerFranchiseId: A.id, status: "executed", payload: { assets: [{ kind: "player", playerId: "p1", from: A.id, to: B.id }], thread } }).returning();
  const now = Date.parse("2026-09-02T12:00:00Z");
  await Promise.all([saveWhoWonVote(d, t.id, B.id, A.id, now), saveWhoWonVote(d, t.id, C.id, "even", now)]);
  const [row] = await d.select().from(hostedTrades).where(eq(hostedTrades.id, t.id));
  assert.deepEqual(row.payload.won.votes, { [B.id]: A.id, [C.id]: "even" });
  assert.deepEqual(row.payload.thread, thread);
  await client.close?.();
});
