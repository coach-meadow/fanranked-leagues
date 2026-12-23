import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { notifyWeekPreview, weekPreviewOpponents } from "./notifyEvents";
import { renderNotificationEmail } from "./notifySender";

test("weekPreviewOpponents names three and counts the rest", () => {
  assert.equal(weekPreviewOpponents(["A"]), "A");
  assert.equal(weekPreviewOpponents(["A", "B", "C"]), "A, B and C");
  assert.equal(weekPreviewOpponents(["A", "B", "C", "D", "E", "F", "G"]), "A, B, C and 4 more");
});

test("week preview: a team with several opponents hears one notice naming them, once", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const [l] = await d.insert(hostedLeagues).values({ name: "Many", commissionerUserId: "c", teamCount: 5, seasonYear: 2027, inviteCode: "wp-many", state: "in_season", kind: "dynasty", settings: {} }).returning();
  const fs = await d.insert(hostedFranchises).values(["F1", "F2", "F3", "F4", "F5"].map((n, i) => ({ leagueId: l.id, name: n, userId: `u${i + 1}`, claimToken: `wp-${n}`, draftPosition: i + 1 }))).returning();
  const [F1, ...rest] = fs;
  const pairs = rest.flatMap((o: any) => [{ franchiseId: F1.id, opponentFranchiseId: o.id, myRecord: "0-0-0", opponentRecord: "0-0-0" }, { franchiseId: o.id, opponentFranchiseId: F1.id, myRecord: "0-0-0", opponentRecord: "0-0-0" }]);
  await notifyWeekPreview(d, l.id, 1, pairs);
  const rows = await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, l.id), eq(hostedNotifications.type, "week_preview")));
  assert.equal(rows.length, 5, "one notice per manager");
  const mine = rows.find((r: any) => r.userId === "u1");
  assert.equal(mine.payload.opponent, "F2, F3, F4 and 1 more");
  assert.equal(mine.payload.games, 4);
  assert.match(renderNotificationEmail(mine).subject, /^Week 1: you play F2, F3, F4 and 1 more/);
  await notifyWeekPreview(d, l.id, 1, pairs);
  assert.equal((await d.select().from(hostedNotifications).where(and(eq(hostedNotifications.leagueId, l.id), eq(hostedNotifications.type, "week_preview")))).length, 5);
});
