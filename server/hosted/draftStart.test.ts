/**
 * The league's failed-start record (settings.draftStart.error) after the start is fixed (DRAFT-8, Nov 1 2026): a
 * draft that starts (launchDraft: Start Now, the clock worker) drops the record. A seat taken afterwards does not: the
 * failed start time has passed, so a retry then would start the draft at a time nobody expected; Change Time does it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { draftStartOf, recordDraftStartError, withDraftDate, withoutDraftDate } from "./draftStart";
import { launchDraft } from "./draftLaunch";
import { takeSeat } from "./openSeats";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 1, 10, 12, 0, 0);
let uniq = 9400;

async function seed(kind: string, seats: (string | null)[]) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Start League", kind, commissionerUserId: "c", teamCount: seats.length, seasonYear: 2027, inviteCode: `dst-${uniq++}`, state: "predraft", settings: {} }).returning();
  const franchises = await d.insert(hostedFranchises).values(seats.map((userId, i) => ({ leagueId: league.id, name: `T${i + 1}`, userId, claimToken: `dst-${uniq}-${i}`, draftPosition: i + 1 }))).returning();
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds: 2, pickClockSeconds: 3600, draftOrder: franchises.map((f: any) => f.id), poolFilter: { kind: "unrostered", leagueId: league.id }, scheduledAt: new Date(NOW - 60_000) }).returning();
  const errorOf = async () => draftStartOf((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings).error;
  return { d, league, franchises, draft, errorOf };
}

test("DRAFT-8: a draft that starts clears the failed-start record", async () => {
  const { d, league, draft, errorOf } = await seed("dynasty", ["c", "u2"]);
  await recordDraftStartError(d, league.id, { draftId: draft.id, scheduledAt: draft.scheduledAt, code: "error", message: "boom" }, NOW);
  assert.equal((await errorOf())?.message, "boom");
  await launchDraft(d, draft.id, "c", NOW);
  const [row] = await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.equal(row.status, "active");
  assert.equal(await errorOf(), undefined, "the record is gone once the draft is under way");
});

test("a seat taken after a too-few-teams failure leaves the record for the commissioner's Change Time", async () => {
  const { d, league, draft, franchises, errorOf } = await seed("playoff_draft", ["c", null, null]);
  await recordDraftStartError(d, league.id, { draftId: draft.id, scheduledAt: draft.scheduledAt, code: "too_few_teams", message: "The draft needs at least two claimed teams to start (1 claimed so far)." }, NOW);
  assert.equal(await takeSeat(d, { franchiseId: franchises[1].id, userId: "u2" }), true);
  assert.equal((await errorOf())?.code, "too_few_teams", "no retry at a start time that has passed");
});

// DS12: cancelling a draft set for the day Fantrax gave deleted that day from
// the league's calendar. A cancelled draft puts back the date it replaced.
test("withDraftDate / withoutDraftDate: a cancelled draft puts back the Draft key date it replaced", () => {
  const imported = { calendar: { draftDate: "2027-03-13", openingDay: "2027-03-24" } };
  const set = withDraftDate(imported, "2027-03-13");
  assert.deepEqual(set.calendar, imported.calendar);
  assert.deepEqual(set.draftStart.draftDate, { set: "2027-03-13", replaced: "2027-03-13" });
  assert.deepEqual(withoutDraftDate(set, "2027-03-13", "2026-12-05").calendar, imported.calendar, "the imported day stays");

  const moved = withDraftDate(withDraftDate(imported, "2027-03-06"), "2027-03-07");
  assert.deepEqual(moved.draftStart.draftDate, { set: "2027-03-07", replaced: "2027-03-13" }, "a draft moved again remembers the first date");
  const back = withoutDraftDate(moved, "2027-03-07", "2026-12-05");
  assert.equal(back.calendar.draftDate, "2027-03-13");
  assert.equal(back.draftStart.draftDate, undefined);

  assert.equal(withoutDraftDate(moved, "2027-03-07", "2027-03-20").calendar.draftDate, undefined, "a replaced date already past does not come back");
  const none = withDraftDate({}, "2027-03-06");
  assert.equal(withoutDraftDate(none, "2027-03-06", "2026-12-05").calendar.draftDate, undefined, "nothing was there before");
  const changed = { ...moved, calendar: { ...moved.calendar, draftDate: "2027-03-20" } };
  assert.equal(withoutDraftDate(changed, "2027-03-07", "2026-12-05"), changed, "a date changed since is left alone");
});
