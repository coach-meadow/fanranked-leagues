/**
 * The Waivers list while adds and claims are closed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { loadMembership } from "./membership";
import { waiversRead } from "./waiversRead";
import { resetSchemaProbe } from "./schemaProbe";
import { ADDS_CLOSED_MESSAGE } from "../../shared/hosted/seasonMode";

let uniq = 31400;

test("adds closed in Offseason Mode: the Waivers list says why and names no run; with adds open the run is back", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  // The league as imported: a keeper league in setup for 2027, FAAB with claim runs Monday and Thursday at 3:00 AM ET.
  const settings = { scoring: { format: "h2h_points" }, roster: { slots: { OF: 3, BN: 2 } }, waivers: { mode: "faab", minBid: 0, runDays: [1, 4], freeAgents: "claim", addEffective: "same_day", postDropDays: 2 } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Keeper League", kind: "dynasty", leagueType: "keeper", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `wr-${uniq++}`, state: "setup", settings }).returning();
  await d.insert(hostedFranchises).values([
    { leagueId: league.id, name: "Devil Rays", userId: "c", claimToken: `wr-a-${uniq}`, draftPosition: 1 },
    { leagueId: league.id, name: "High Lifes", userId: "u2", claimToken: `wr-b-${uniq}`, draftPosition: 2 },
  ]);
  const december = Date.parse("2026-12-05T05:45:00Z");
  const read = async (userId: string, nowMs: number) => waiversRead(d, (await loadMembership(d, league.id, userId))!, nowMs);

  for (const userId of ["u2", "c"]) {
    const off = await read(userId, december);
    assert.equal(off.addsClosed, ADDS_CLOSED_MESSAGE, "the sentence the claim would be refused with, for a manager and the commissioner alike");
    assert.ok(off.waivers, "the list still carries the league's waiver settings");
    assert.equal(off.waivers!.nextRunAt, null, "no run is promised while claims are closed");
    assert.equal(off.waivers!.freeAgents.runsAt, null);
    assert.ok(off.faabRemaining != null && off.faabRemaining > 0, "the budget still reads");
  }

  // The commissioner opens offseason adds: the list reads as it does in season.
  await d.update(hostedLeagues).set({ settings: { ...settings, season: { offseasonAdds: true } } }).where(eq(hostedLeagues.id, league.id));
  const open = await read("u2", december);
  assert.equal(open.addsClosed, null);
  assert.equal(open.waivers!.nextRunAt, "2026-12-07T08:00:00.000Z", "Monday 3:00 AM ET");
});
