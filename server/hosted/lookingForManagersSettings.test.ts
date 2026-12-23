import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { validateSettingsSections, updateLeagueSettings } from "./leagueSettings";
import { BLURB_MAX } from "../../shared/hosted/marketplace";

const problem = (patch: any) => { try { validateSettingsSections(patch); return null; } catch (e: any) { return String(e?.message ?? e); } };

test("looking for managers: one opt-in (marketplace.listed) with a 140-character, profanity-screened pitch", () => {
  assert.equal(BLURB_MAX, 140);
  assert.equal(problem({ marketplace: { listed: true, blurb: "Keep five, weekly lineups, FAAB waivers." } }), null);
  assert.match(String(problem({ marketplace: { listed: "yes" } })), /boolean/);
  assert.equal(problem({ marketplace: { blurb: "x".repeat(140) } }), null);
  assert.match(String(problem({ marketplace: { blurb: "x".repeat(141) } })), /140 characters/);
  assert.match(String(problem({ marketplace: { blurb: "No bullsh1t, just baseball" } })), /not allowed/);
  assert.match(String(problem({ marketplace: { contact: "dm the f u c k e r" } })), /not allowed/);
  // A clean word that holds a short bad one stays clean (whole-word match).
  assert.equal(problem({ marketplace: { blurb: "Bass fishing league, cumulative points." } }), null);
});

test("looking for managers: saving the listing on a fun league keeps the rest of its settings", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const [l] = await d.insert(hostedLeagues).values({ name: "Pool", kind: "one_and_done", mode: "postseason", commissionerUserId: "c", teamCount: 1, seasonYear: 2026, inviteCode: "lfm-1", settings: { membership: { openJoin: true, maxMembers: 300 } } }).returning();
  await updateLeagueSettings(d, l.id, { marketplace: { listed: true, blurb: "Pick one player a day." } } as any, "c");
  const [after] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, l.id));
  assert.deepEqual(after.settings.membership, { openJoin: true, maxMembers: 300 });
  assert.deepEqual(after.settings.marketplace, { listed: true, blurb: "Pick one player a day." });
});
