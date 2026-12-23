import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { startDraft, applyPick, expireCurrentPick, ownerForPick, pickOwnersFor } from "./draftEngine";
import { generatePicks, ensureStartupPicks, listPicks, writeSlotNumbers } from "./picks";
import { finishDraft } from "./offlineDraft";
import { resetSchemaProbe } from "./schemaProbe";
import { and, eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);

test("a traded pick is made by its new owner and the room knows the original slot (hardening plan 3.2)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Pick League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "picks-1", state: "in_season", settings: {} }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `pk-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  await generatePicks(db, league.id, [2027], 2, "c");
  // T1 sends its first-round pick to T2.
  await db.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] })
    .where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, 2027), eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "rookie", mode: "slow", rounds: 2, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: ["r1", "r2", "r3", "r4"] } }).returning();
  await startDraft(db, draft.id, NOW);

  const owner = await ownerForPick(db, draft, 1);
  assert.equal(owner.franchiseId, ids[1]);
  assert.equal(owner.originalFranchiseId, ids[0]);
  assert.deepEqual(await pickOwnersFor(db, draft), { 1: { franchiseId: ids[1], originalFranchiseId: ids[0] } });

  await assert.rejects(applyPick(db, { draftId: draft.id, pickNo: 1, franchiseId: ids[0], playerId: "r1", madeBy: "user" }, NOW + 1), (e: any) => e.code === "not_your_pick");
  const out: any = await applyPick(db, { draftId: draft.id, pickNo: 1, franchiseId: ids[1], playerId: "r1", madeBy: "user" }, NOW + 1);
  assert.equal(out.selection.franchiseId, ids[1]);
  const [pick] = await db.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  assert.equal(pick.usedByDraftId, draft.id);
  // Pick 2 is T2's own slot and stays with T2; pick 3 (round 2, snake) is T2's, pick 4 is T1's.
  assert.equal((await ownerForPick(db, draft, 2)).franchiseId, ids[1]);
  assert.equal((await ownerForPick(db, draft, 3)).franchiseId, ids[1]);
  assert.equal((await ownerForPick(db, draft, 4)).franchiseId, ids[0]);
});

test("a startup draft gets pick rows when scheduled, a traded startup pick moves the clock, and the rows are spent as the draft runs (Sep 26 2026)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Startup League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "picks-2", state: "predraft", settings: {} }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `st-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "startup", mode: "slow", rounds: 3, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: ["p1", "p2", "p3", "p4", "p5", "p6"] } }).returning();

  // Scheduling creates one row per round and team for the league's season, with slot numbers from the order; twice is a no-op.
  assert.deepEqual(await ensureStartupPicks(db, draft as any, 2027, "c"), { created: 6, total: 6 });
  assert.equal((await ensureStartupPicks(db, draft as any, 2027, "c")).created, 0);
  const rows = await listPicks(db, league.id);
  assert.equal(rows.length, 6);
  assert.ok(rows.every((r) => r.season === 2027 && !r.used && r.currentFranchiseId === r.originalFranchiseId));
  assert.equal(rows.find((r) => r.round === 1 && r.originalFranchiseId === ids[0])?.label, "2027 1.01");
  assert.equal(rows.find((r) => r.round === 2 && r.originalFranchiseId === ids[0])?.label, "2027 2.02");

  // T1 trades its first-rounder to T2: T2 is on the clock at pick 1 and the room knows the slot came from T1.
  await db.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] })
    .where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, 2027), eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0])));
  const start: any = await startDraft(db, draft.id, NOW);
  assert.equal(start.onClock, ids[1]);
  assert.deepEqual(await pickOwnersFor(db, draft), { 1: { franchiseId: ids[1], originalFranchiseId: ids[0] } });
  await assert.rejects(applyPick(db, { draftId: draft.id, pickNo: 1, franchiseId: ids[0], playerId: "p1", madeBy: "user" }, NOW + 1), (e: any) => e.code === "not_your_pick");
  await applyPick(db, { draftId: draft.id, pickNo: 1, franchiseId: ids[1], playerId: "p1", madeBy: "user" }, NOW + 1);
  const used = (round: number, original: string) => db.select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.round, round), eq(hostedDraftPicks.originalFranchiseId, original))).then((r) => r[0].usedByDraftId);
  assert.equal(await used(1, ids[0]), draft.id);
  assert.equal(await used(1, ids[1]), null);

  // An expired clock (autopick) spends the row too.
  await expireCurrentPick(db, draft.id, ["p2", "p3", "p4", "p5", "p6"], NOW + 3600 * 1000 + 2);
  assert.equal(await used(1, ids[1]), draft.id);

  // A draft finished early spends the picks nobody made, so none of them can be traded afterwards.
  await finishDraft(db, draft.id, "c", NOW + 3600 * 1000 + 3);
  assert.ok((await listPicks(db, league.id)).every((r) => r.used));
  // Finished drafts never get rows made for them.
  const [done] = await db.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  assert.deepEqual(await ensureStartupPicks(db, done as any, 2027, "c"), { created: 0, total: 0 });
});

test("a supplemental draft seats each slot's own team and leaves the season's rookie pick rows alone (DR6)", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: "Supp League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: "picks-supp", state: "in_season", settings: {} }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `sp-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  await generatePicks(db, league.id, [2027], 2, "c");
  // T1 traded its 2027 first-round rookie pick to T2.
  const r1 = and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, 2027), eq(hostedDraftPicks.round, 1), eq(hostedDraftPicks.originalFranchiseId, ids[0]));
  await db.update(hostedDraftPicks).set({ currentFranchiseId: ids[1] }).where(r1);
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: "supplemental", mode: "slow", rounds: 1, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "custom", playerIds: ["s1", "s2"] } }).returning();
  await startDraft(db, draft.id, NOW);
  const owner = await ownerForPick(db, draft, 1);
  assert.deepEqual([owner.franchiseId, owner.pickId], [ids[0], null], "T1 makes its own supplemental pick");
  assert.deepEqual(await pickOwnersFor(db, draft), {});
  await applyPick(db, { draftId: draft.id, pickNo: 1, franchiseId: ids[0], playerId: "s1", madeBy: "user" }, NOW + 1);
  const [row] = await db.select().from(hostedDraftPicks).where(r1);
  assert.deepEqual([row.currentFranchiseId, row.usedByDraftId], [ids[1], null], "the traded rookie pick is still T2's and still live");
  // Its order never writes the season's slot numbers either (the rookie draft's order does).
  assert.equal(await writeSlotNumbers(db, { ...draft, draftOrder: [ids[1], ids[0]] } as any, 2027), 0);
  assert.equal((await listPicks(db, league.id)).find((p) => p.round === 1 && p.originalFranchiseId === ids[0])?.slotNo ?? null, null);
});
