/**
 * Keeper deadline cuts (WP7 7.4): the job registers through the shared registry, and the sweep cuts a
 * league once its keeper deadline has passed (released players gone, keepers_locked to each manager),
 * leaves a league alone before the deadline or after its cut already ran, and skips fun leagues.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray } from "drizzle-orm";
import { stopAllJobs } from "./registry";
import { createTestDb } from "../hosted/testDb";
import { runKeeperDeadlineCuts, keeperReminderDue } from "../hosted/keeperCuts";
import { renderNotificationEmail } from "../hosted/notifySender";
import { renderPush } from "../hosted/pushChannel";
import { resetSchemaProbe } from "../hosted/schemaProbe";
import { hostedLeagues, hostedFranchises, hostedNotifications, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";

afterEach(() => { stopAllJobs(); });

const BEFORE = Date.UTC(2027, 1, 10, 12, 0, 0); // Feb 10 2027
const DEADLINE_DAY = Date.UTC(2027, 2, 1, 12, 0, 0); // Mar 1 2027: declarations stay open through the day
const AFTER = Date.UTC(2027, 2, 2, 12, 0, 0); // Mar 2 2027
let uniq = 9100;

async function seed(db: any, settings: any, extra: Partial<{ kind: string; state: string; visibility: string }> = {}) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Cut League", leagueType: "keeper", kind: extra.kind ?? "dynasty", visibility: extra.visibility ?? "private", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `kc-${uniq++}`, state: extra.state ?? "offseason", settings }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `Team ${i + 1}`, userId: `u${i + 1}`, claimToken: `kc-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [A, B] = ids;
  await db.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: A, playerId: "a-keep", slot: "bench", keeper: true },
    { leagueId: league.id, franchiseId: A, playerId: "a-go", slot: "bench" },
    { leagueId: league.id, franchiseId: B, playerId: "b-keep", slot: "bench", keeper: true },
    { leagueId: league.id, franchiseId: B, playerId: "b-go-1", slot: "bench" },
    { leagueId: league.id, franchiseId: B, playerId: "b-go-2", slot: "bench" },
  ]);
  return { league, ids };
}
const KEEPERS = { keepers: { count: 1 }, calendar: { keeperDeadline: "2027-03-01" } };

test("deadline passed: the cut runs once, released players leave, every manager hears keepers_locked", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league } = await seed(d, KEEPERS);
  const rosters = () => d.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  const notes = async () => (await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "keepers_locked"))));

  // Before the deadline, and on the deadline day itself: nothing moves.
  assert.deepEqual(await runKeeperDeadlineCuts(d, BEFORE), { leagues: 1, cut: 0, released: 0, notified: 0, failed: 0, held: 0 });
  assert.deepEqual(await runKeeperDeadlineCuts(d, DEADLINE_DAY), { leagues: 1, cut: 0, released: 0, notified: 0, failed: 0, held: 0 });
  assert.equal((await rosters()).length, 5);
  assert.equal((await notes()).length, 0);
  // NOTIF-14: inside three days of the deadline each manager got one keeper reminder (none on Feb 10).
  const reminders = await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "keeper_reminder")));
  assert.deepEqual(reminders.map((r: any) => [r.userId, r.payload.declared, r.payload.count]).sort(), [["u1", 1, 1], ["u2", 1, 1]]);

  // The day after: the cut, and the notices.
  assert.deepEqual(await runKeeperDeadlineCuts(d, AFTER), { leagues: 1, cut: 1, released: 3, notified: 2, failed: 0, held: 0 });
  assert.deepEqual((await rosters()).map((r: any) => [r.playerId, r.keeper]).sort(), [["a-keep", false], ["b-keep", false]], "kept players stay with the flag reset");
  const rows = await notes();
  const byUser = Object.fromEntries(rows.map((n: any) => [n.userId, n.payload]));
  assert.deepEqual(Object.keys(byUser).sort(), ["u1", "u2"]);
  assert.deepEqual([byUser.u1.released, byUser.u1.kept, byUser.u1.keptNames, byUser.u1.season], [1, 1, ["a-keep"], "2027"]);
  assert.deepEqual([byUser.u2.released, byUser.u2.kept, byUser.u2.keptNames], [2, 1, ["b-keep"]]);
  assert.equal(byUser.u2.teamName, "Team 2");
  assert.equal(byUser.u1.text, "a-keep.");
  const audit = (await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id))).find((a: any) => a.action === "keepers_cut");
  assert.deepEqual([audit.actorUserId, audit.payload.reason], ["system", "keeper deadline"]);
  const [lg] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal((lg.settings as any).keepers.cutSeason, 2027);

  // Already cut this season: the league is not even a candidate, and nobody hears it twice.
  assert.deepEqual(await runKeeperDeadlineCuts(d, AFTER + 86_400_000), { leagues: 0, cut: 0, released: 0, notified: 0, failed: 0, held: 0 });
  assert.equal((await notes()).length, 2);
});

// ── Keeper and Dynasty Values, Phase 4 (surface 12): the reminder's firing rule, the release deadline included ──

test("the reminder is due from three days out through the deadline day, only where the cut applies this season", () => {
  const st = { applies: true, deadline: "2027-03-01" };
  assert.deepEqual(["2027-02-25", "2027-02-26", "2027-02-28", "2027-03-01", "2027-03-02"].map((d) => keeperReminderDue(st, d)), [false, true, true, true, false]);
  assert.equal(keeperReminderDue({ applies: false, deadline: "2027-03-01" }, "2027-02-27"), false, "no keeper count and no open release window");
});

test("a dynasty release deadline: each manager gets the reminder in release words three days out, once a season; the startup season gets none", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const RELEASE = { keepers: { count: 0, costType: "salary", raisePct: 10, salaryCap: { enabled: true, amount: 260, overCap: "shown" }, releaseSeason: 2027 }, calendar: { keeperDeadline: "2027-03-01" } };
  const { league } = await seed(d, RELEASE);
  await d.update(hostedLeagues).set({ leagueType: "dynasty" }).where(eq(hostedLeagues.id, league.id));
  const startup = await seed(d, { ...RELEASE, keepers: { ...RELEASE.keepers, releaseSeason: undefined } });
  await d.update(hostedLeagues).set({ leagueType: "dynasty" }).where(eq(hostedLeagues.id, startup.league.id));
  const reminders = (leagueId: string) => d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "keeper_reminder")));
  await runKeeperDeadlineCuts(d, Date.UTC(2027, 1, 25, 12)); // Feb 25: four days out
  assert.equal((await reminders(league.id)).length, 0);
  await runKeeperDeadlineCuts(d, Date.UTC(2027, 1, 26, 12)); // Feb 26: three days out
  const rows = await reminders(league.id);
  assert.deepEqual(rows.map((r: any) => [r.userId, r.payload.mode, r.payload.deadline, r.payload.season]).sort(), [["u1", "releases", "Mon, Mar 1, 11:59 PM ET", "2027"], ["u2", "releases", "Mon, Mar 1, 11:59 PM ET", "2027"]]);
  await runKeeperDeadlineCuts(d, Date.UTC(2027, 1, 27, 12));
  await runKeeperDeadlineCuts(d, Date.UTC(2027, 2, 1, 12));
  assert.equal((await reminders(league.id)).length, 2, "once a season per team");
  assert.equal((await reminders(startup.league.id)).length, 0, "the startup season has no release deadline");
  const mail = renderNotificationEmail(rows[0] as any);
  assert.equal(mail.subject, "Release deadline Mon, Mar 1, 11:59 PM ET: Cut League");
  assert.match(mail.text, /^Every player stays at his new salary unless you release him by Mon, Mar 1, 11:59 PM ET\.\n\nRelease players on My Team\./);
  assert.equal(renderPush(rows[0] as any).title, "Release deadline");
});
