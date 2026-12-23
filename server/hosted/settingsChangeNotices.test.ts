// test-isolation: own-process (the hosted engine tests share module state such as the schema probe)
/**
 * League Settings Changes: a commissioner's settings saves become one email per league per burst,
 * 30 minutes after the last save, to every member but the people who saved; the Team Permissions email reaches the
 * team's managers at once. Real saves through updateLeagueSettings and setTeamPermissions, the job's run, and the
 * outbox's own delivery rules.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedTeamManagers } from "../../shared/models/hostedTeamManagers";
import { updateLeagueSettings } from "./leagueSettings";
import { setLeagueVisibility } from "./leagueVisibility";
import { setTeamPermissions } from "./leagueGuards";
import { runSettingsChangeNotices, settingsNoticeUrl } from "./settingsChangeNotices";
import { deliveryFor, setPrefs } from "./fun/notifyPrefs";
import { EMAIL_ONLY_TYPES, renderNotificationEmail } from "./notifySender";
import { renderPush } from "./pushChannel";
import { runWithClock } from "../lib/clock";
import { SETTINGS_CHANGED } from "@shared/hosted/settingsChangeNotice";
import { emailRowsFor, alertRowsFor, defaultPrefsFor } from "@shared/hosted/notifyDefaults";

const MIN = 60_000;
const T0 = Date.UTC(2027, 6, 15, 16, 0, 0);
let uniq = 9100;

async function seed(db: any, o: { state?: string; visibility?: string; settings?: any } = {}) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Notice League", commissionerUserId: "commish", teamCount: 3, seasonYear: 2027, inviteCode: `scn-${uniq++}`,
    state: o.state ?? "in_season", visibility: o.visibility ?? "private", kind: "dynasty", leagueType: "dynasty",
    settings: { faab: { budget: 100 }, trades: { review: "commissioner" }, commissioners: { co: ["co"] }, ...(o.settings ?? {}) },
  }).returning();
  const fs: any[] = [];
  for (const [i, u] of ["commish", "co", "u3"].entries()) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: u, claimToken: `scn-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  return { league, franchises: fs };
}

/** A save at `atMs`: */
async function save(db: any, leagueId: string, patch: any, actor: string, atMs: number) {
  const ids = async () => (await db.select({ id: hostedLeagueAudit.id }).from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, leagueId))).map((r: any) => r.id);
  const before = new Set(await ids());
  await runWithClock(atMs, () => updateLeagueSettings(db, leagueId, patch, actor));
  for (const id of (await ids()).filter((x: string) => !before.has(x))) await db.update(hostedLeagueAudit).set({ createdAt: new Date(atMs) }).where(eq(hostedLeagueAudit.id, id));
}
const notices = (db: any, leagueId: string, type = SETTINGS_CHANGED) =>
  db.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, type)));

test("saves batch into one email per member after 30 quiet minutes; the people who saved get none, and a rerun sends nothing", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb({ coManagers: true });
  const { league, franchises } = await seed(db);
  // u3's team has a co-manager, who hears it too.
  await db.insert(hostedTeamManagers).values({ leagueId: league.id, franchiseId: franchises[2].id, userId: "u3-co" });
  await save(db, league.id, { faab: { budget: 150 } }, "commish", T0);
  await save(db, league.id, { trades: { review: "commissioner", expiryHours: 24 } }, "commish", T0 + 10 * MIN);
  await save(db, league.id, { faab: { budget: 200 } }, "commish", T0 + 20 * MIN);

  // Still inside the quiet window after the last save: nothing yet.
  assert.equal((await runSettingsChangeNotices(db, T0 + 49 * MIN)).queued, 0);
  assert.equal((await notices(db, league.id)).length, 0);

  const r = await runSettingsChangeNotices(db, T0 + 50 * MIN);
  assert.equal(r.bursts, 1);
  const rows = await notices(db, league.id);
  assert.deepEqual(rows.map((n: any) => n.userId).sort(), ["co", "u3", "u3-co"], "every member and co-manager but the commissioner who saved");
  const p = rows.find((n: any) => n.userId === "u3").payload;
  assert.equal(p.leagueName, "Notice League");
  assert.equal(p.byName, "The commissioner (T1)");
  assert.equal(p.count, 2);
  assert.deepEqual(p.groups, [{ label: "Free Agents", lines: ["FAAB Budget: $100 to $200"] }, { label: "Trades", lines: ["Offer Expiry (Hours): 72 to 24"] }], "by step, in the League Settings order; the budget's first and last answers");
  assert.equal(p.url, settingsNoticeUrl(league.id, false));
  assert.match(rows.find((n: any) => n.userId === "co").payload.url, /tab=settings&settings=league$/, "a co-commissioner's button opens League Settings");
  assert.match(p.url, /tab=rules$/, "a member's opens the Rules tab");

  // Another run, or another server after a restart, finds the burst queued.
  assert.equal((await runSettingsChangeNotices(db, T0 + 55 * MIN)).queued, 0);
  assert.equal((await runSettingsChangeNotices(db, T0 + 6 * 60 * MIN)).queued, 0);
  assert.equal((await notices(db, league.id)).length, 3);

  // A later save starts a new burst with its own email.
  await save(db, league.id, { faab: { budget: 250 } }, "co", T0 + 3 * 60 * MIN);
  await runSettingsChangeNotices(db, T0 + 3 * 60 * MIN + 31 * MIN);
  const second = (await notices(db, league.id)).filter((n: any) => n.payload.groups[0]?.lines[0] === "FAAB Budget: $200 to $250");
  assert.deepEqual(second.map((n: any) => n.userId).sort(), ["commish", "u3", "u3-co"], "the co-commissioner saved this one, so the commissioner hears it");
  assert.equal(second[0].payload.byName, "A co-commissioner (T2)");
});

test("a change made and changed back is left out, and a burst that nets nothing sends nothing", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league } = await seed(db);
  await save(db, league.id, { faab: { budget: 150 } }, "commish", T0);
  await save(db, league.id, { trades: { review: "commissioner", expiryHours: 24 } }, "commish", T0 + 5 * MIN);
  await save(db, league.id, { faab: { budget: 100 } }, "commish", T0 + 10 * MIN);
  await runSettingsChangeNotices(db, T0 + 45 * MIN);
  const rows = await notices(db, league.id);
  assert.ok(rows.length > 0);
  assert.deepEqual(rows[0].payload.groups, [{ label: "Trades", lines: ["Offer Expiry (Hours): 72 to 24"] }]);

  const { league: l2 } = await seed(db);
  await save(db, l2.id, { faab: { budget: 150 } }, "commish", T0);
  await save(db, l2.id, { faab: { budget: 100 } }, "commish", T0 + 5 * MIN);
  await runSettingsChangeNotices(db, T0 + 45 * MIN);
  assert.equal((await notices(db, l2.id)).length, 0);
});

test("no email for a league in setup, a sample league, a public room, a sandbox, a test league, or a job's own write", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const cases = [
    await seed(db, { state: "setup" }),
    await seed(db, { visibility: "sample" }),
    await seed(db, { settings: { room: { template: "bb40-slow" } } }),
    await seed(db, { settings: { sandbox: { of: "x", name: "Real", createdAt: "2027-07-01" } } }),
    await seed(db, { settings: { testDraft: { mode: "bots" } } }),
  ];
  for (const { league } of cases) await save(db, league.id, { faab: { budget: 150 } }, "commish", T0);
  const { league: auto } = await seed(db);
  await save(db, auto.id, { faab: { budget: 150 } }, "system", T0);
  const audit = await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, auto.id));
  assert.equal((audit[0].payload as any).changes, undefined, "a job's own write records no changes");
  await runSettingsChangeNotices(db, T0 + 45 * MIN);
  for (const { league } of [...cases, { league: auto }]) assert.equal((await notices(db, league.id)).length, 0, `${league.state} ${league.visibility} ${JSON.stringify(league.settings).slice(0, 60)}`);
});

test("a visibility change is listed beside the settings", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league } = await seed(db);
  await runWithClock(T0, () => setLeagueVisibility(db, league, "public", "commish"));
  await db.update(hostedLeagueAudit).set({ createdAt: new Date(T0) }).where(eq(hostedLeagueAudit.leagueId, league.id));
  await runSettingsChangeNotices(db, T0 + 31 * MIN);
  const [n] = await notices(db, league.id);
  assert.deepEqual(n.payload.groups, [{ label: "Basics", lines: ["League Visibility: Private to Public"] }]);
});

test("each member can turn it off: the email switch stops the email, the top switch stops the inbox note too; on by default", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league } = await seed(db);
  const row = { type: SETTINGS_CHANGED, userId: "u3", leagueId: league.id };
  assert.deepEqual(await deliveryFor(db, row), { deliver: true, email: true }, "on by default, in a league whose emails start off");
  assert.equal(defaultPrefsFor("dynasty").email.settingsChanges, true);
  assert.ok(emailRowsFor("dynasty").some((r) => r.key === "settingsChanges" && r.label === "League Settings Changes"));
  assert.ok(alertRowsFor("one_and_done").some((r) => r.key === "settingsChanges"), "every kind of league lists it");
  await setPrefs(db, league, "u3", { email: { settingsChanges: false } as any });
  let fresh = (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.deepEqual(await deliveryFor(db, row), { deliver: true, email: false });
  await setPrefs(db, fresh, "u3", { settingsChanges: false } as any);
  fresh = (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  assert.deepEqual(await deliveryFor(db, row), { deliver: false, email: false });
  // League Emails Off stops it as it stops every league email.
  await db.update(hostedLeagues).set({ settings: { ...(fresh.settings as any), notifyPrefs: {}, membership: { emailOff: true } } }).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(await deliveryFor(db, row), { deliver: true, email: false });
  assert.ok(EMAIL_ONLY_TYPES.has(SETTINGS_CHANGED), "never a push");
});

test("the email: the league notice's frame, a list per step, View League Settings and the unsubscribe footer", () => {
  const payload = {
    burst: "b", leagueName: "Owen <FBB>", byName: "The commissioner (Aces)", count: 2, labels: ["Offer Expiry (Hours)", "FAAB Budget"], url: "/leagues/fun/l1?tab=rules",
    groups: [{ label: "Free Agents", lines: ["FAAB Budget: $100 to $200"] }, { label: "Trades", lines: ["Offer Expiry (Hours): 72 to <24>"] }],
  };
  const e = renderNotificationEmail({ id: "n", userId: "u", leagueId: "l1", draftId: null, type: SETTINGS_CHANGED, payload }, { unsubscribeUrl: "https://league.example.com/u/x" });
  assert.equal(e.subject, "League settings changed: Owen <FBB>");
  assert.match(e.html, /<span style="color:#4a9b4e;">Fan<\/span><span style="color:#1e3a5f;">Ranked<\/span> <span style="color:#6b7683;font-weight:normal;">Leagues<\/span>/);
  assert.match(e.html, /The commissioner \(Aces\) changed 2 settings in Owen &lt;FBB>\. Here is what is different now\./);
  assert.match(e.html, /<p style="margin:0 0 6px;font-weight:bold;">Free Agents<\/p>\s*<ul[^>]*><li[^>]*>FAAB Budget: \$100 to \$200<\/li><\/ul>/);
  assert.match(e.html, /Offer Expiry \(Hours\): 72 to &lt;24>/, "typed text is escaped");
  assert.match(e.html, /href="https:\/\/league\.example\.com\/leagues\/fun\/l1\?tab=rules"[^>]*>View League Settings<\/a>/);
  assert.match(e.html, /href="https:\/\/league\.example\.com\/u\/x"/);
  assert.equal(e.text, "The commissioner (Aces) changed 2 settings in Owen <FBB>. Here is what is different now.\n\nFree Agents\n- FAAB Budget: $100 to $200\n\nTrades\n- Offer Expiry (Hours): 72 to <24>\n\nView League Settings: https://league.example.com/leagues/fun/l1?tab=rules\n\nUnsubscribe from League Notifications: https://league.example.com/u/x");
  assert.ok(!e.html.includes("—") && !e.text.includes("—"));
  assert.equal(renderPush({ id: "n", userId: "u", leagueId: "l1", draftId: null, type: SETTINGS_CHANGED, payload }).title, "League settings changed");
});

test("Team Permissions: the team's manager hears it at once, by the switches a team lock rides, with who changed it", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db);
  const team = franchises[2];
  await setTeamPermissions(db, league, franchises, "commish", team.id, { off: ["trades", "drops"] });
  const rows = await notices(db, league.id, "team_permissions_changed");
  assert.deepEqual(rows.map((n: any) => n.userId), ["u3"], "the team's manager only");
  assert.equal(rows[0].payload.byName, "The commissioner (T1)");
  assert.equal(rows[0].payload.forFranchiseId, team.id, "tagged with the team, so its co-managers get their copy");
  const e = renderNotificationEmail(rows[0], {});
  assert.equal(e.subject, "Team permissions changed for T3: Notice League");
  assert.match(e.text, /^The commissioner \(T1\) turned off trades and drops for T3\. Trades: Off\. Adds and Claims: On\. Drops: Off\./);
  assert.match(e.text, /Open My Team: https:\/\/league\.example\.com\/leagues\/fun\/[^?]+\?tab=team/);
  // A repeat changes nothing and sends nothing; turning them back on sends again.
  await setTeamPermissions(db, league, franchises, "commish", team.id, { off: ["drops", "trades"] });
  assert.equal((await notices(db, league.id, "team_permissions_changed")).length, 1);
  await setTeamPermissions(db, league, franchises, "co", team.id, { off: [] });
  const back = (await notices(db, league.id, "team_permissions_changed")).find((n: any) => n.payload.off.length === 0);
  assert.equal(back.payload.byName, "A co-commissioner (T2)");
  // Its email follows the team lock's switch (Lineup and Roster Alerts), and its inbox note Roster Notices.
  const row = { type: "team_permissions_changed", userId: "u3", leagueId: league.id };
  const lockRow = { ...row, type: "team_locked" };
  assert.deepEqual(await deliveryFor(db, row), await deliveryFor(db, lockRow));
  await setPrefs(db, league, "u3", { email: { lineup: true } as any });
  assert.deepEqual(await deliveryFor(db, row), { deliver: true, email: true });
  assert.deepEqual(await deliveryFor(db, row), await deliveryFor(db, lockRow));
});
