/** Who bid on an awarded player (waiverContests.ts): nothing leaves before the run, and afterwards what the ledger shows. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { loadMembership } from "./membership";
import { resetSchemaProbe } from "./schemaProbe";
import { waiverContests } from "./waiverContests";

const IN = new Date("2026-04-15T02:00:00Z"), RUN = new Date("2026-04-15T07:00:00Z");
let uniq = 41200;

async function league(waivers: Record<string, unknown>) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [lg] = await d.insert(hostedLeagues).values({ name: "Bids", kind: "dynasty", leagueType: "dynasty", commissionerUserId: "c", teamCount: 3, seasonYear: 2026, inviteCode: `wc-${uniq++}`, state: "in_season", settings: { scoring: { format: "h2h_points" }, roster: { slots: { OF: 3, BN: 2 } }, waivers } }).returning();
  const teams = await d.insert(hostedFranchises).values(["c", "u2", "u3"].map((userId, i) => ({ leagueId: lg.id, name: `Team ${i + 1}`, userId, claimToken: `wc-${i}-${uniq}`, draftPosition: i + 1 }))).returning();
  const claim = (team: number, bid: number, o: Record<string, unknown>) => d.insert(hostedTransactions).values({ leagueId: lg.id, kind: "waiver", franchiseId: teams[team].id, payload: { franchiseId: teams[team].id, playerId: "p1", bid }, createdAt: IN, updatedAt: RUN, ...o });
  const read = async (userId: string) => (await waiverContests(d, (await loadMembership(d, lg.id, userId))!)).map((c) => c.bidders.map((b) => [teams.findIndex((t: any) => t.id === b.franchiseId) + 1, b.status, b.bid]));
  return { claim, read };
}

test("blind until the run: pending bids reach nobody, not even the commissioner's card, whatever the league lets others see", async () => {
  const { claim, read } = await league({ mode: "faab", pendingVisibleTo: "all", showHighBids: true });
  await claim(1, 24, { status: "proposed" });
  await claim(2, 23, { status: "proposed" });
  for (const user of ["c", "u2", "u3"]) assert.deepEqual(await read(user), []);
});

test("after the run every member reads the teams and their bids, but never a cancelled one", async () => {
  const { claim, read } = await league({ mode: "faab" });
  await claim(1, 24, { status: "executed", executedAt: RUN, ref: { claimId: "c1" } });
  await claim(2, 23, { status: "rejected", review: { reason: "outbid" }, ref: { claimId: "c2" } });
  await claim(0, 50, { status: "rejected", review: { reason: "cancelled" }, ref: { claimId: "c3" } });
  for (const user of ["c", "u2", "u3"]) assert.deepEqual(await read(user), [[[2, "won", 24], [3, "lost", 23]]], user);
});

test("a league that does not bid sends the teams and no amounts", async () => {
  const { claim, read } = await league({ mode: "rolling" });
  await claim(1, 0, { status: "executed", executedAt: RUN });
  await claim(2, 0, { status: "rejected", review: { reason: "outbid" } });
  assert.deepEqual(await read("u3"), [[[2, "won", null], [3, "lost", null]]]);
});
