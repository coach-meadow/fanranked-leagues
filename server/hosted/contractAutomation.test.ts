/**
 * WP7 7.3: a scheduled rollover that fails tells the commissioner and co-commissioners once per day
 * (rollover_failed) and stays due, so the next nightly run tries again. The happy path (notices, then the
 * rollover on its date) is covered in rollover.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { runContractAutomation } from "./contractAutomation";
import { resetSchemaProbe } from "./schemaProbe";
import { eq } from "drizzle-orm";

const ROLL_DAY = Date.UTC(2027, 10, 10, 12, 0, 0); // Nov 10 2027, noon UTC: Nov 10 in Eastern
const DAY = 86_400_000;

test("a failing scheduled rollover enqueues rollover_failed to every commissioner once per day and keeps retrying", async () => {
  const { db, client } = await createTestDb();
  const d: any = db;
  resetSchemaProbe();
  const [league] = await d.insert(hostedLeagues).values({
    name: "Auto League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "ca-1", state: "in_season",
    settings: { rollover: { auto: true }, calendar: { rollover: "2027-11-10", openingDay: "2027-03-26", seasonEnd: "2027-09-28" }, commissioners: { co: ["co1"] } },
  }).returning();
  for (let i = 0; i < 2; i++) await d.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `ca-ct-${i}`, draftPosition: i + 1 });
  // The season archive table is missing, so every rollover refuses before changing anything.
  await client.exec("DROP TABLE hosted_season_archive");
  resetSchemaProbe();
  const notes = async () => (await d.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id))).filter((n: any) => n.type === "rollover_failed");

  const first = await runContractAutomation(d, ROLL_DAY);
  assert.deepEqual([first.rolled, first.failed], [0, 1]);
  let rows = await notes();
  assert.deepEqual(rows.map((n: any) => n.userId).sort(), ["c", "co1"], "the commissioner and the co-commissioner, not the managers");
  assert.equal(rows[0].payload.date, "2027-11-10");
  assert.equal(rows[0].payload.season, "2027");
  assert.match(rows[0].payload.message, /season archive is not available/);
  assert.equal(rows[0].payload.leagueName, "Auto League");
  assert.match(rows[0].payload.url, /^\/leagues\/fun\//);

  // The same day again (a manual re-run of the job): still due, still failing, no second notice.
  const again = await runContractAutomation(d, ROLL_DAY + 3_600_000);
  assert.equal(again.failed, 1);
  assert.equal((await notes()).length, 2, "deduped by league and date");

  // Next night: it retries and the commissioners hear it once more, under the new date.
  const next = await runContractAutomation(d, ROLL_DAY + DAY);
  assert.equal(next.failed, 1);
  rows = await notes();
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.filter((n: any) => n.payload.date === "2027-11-11").map((n: any) => n.userId).sort(), ["c", "co1"]);

  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual([lg.seasonYear, lg.state], [2027, "in_season"], "nothing changed while the rollover kept failing");
});
