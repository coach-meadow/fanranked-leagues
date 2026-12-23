/**
 * The order of a draft that is starting (DS9, DS12, Nov 22 2026), on the pglite test database:
 *  - DS9: Set Order, Shuffle and Reverse Standings lock the draft row before they check it is still scheduled, and
 *    write the order only to a draft that is still scheduled, so a start that commits first keeps its order.
 *  - DS12: from the first step before the start (prepareDraftStart marks the draft) to the start itself, every order
 *    tool, the lottery, Draft Settings and a seat swap refuse it; protected picks and swap rights have already settled
 *    on the order it starts with. A start that fails lifts the mark, and a stale mark no longer holds.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb, logStatements } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { clearDraftStarting, lotteryDraftOrder, markDraftStarting, randomizeDraftOrder, setDraftOrder, standingsDraftOrder, updateDraftSetup } from "./draftOrder";
import { prepareDraftStart } from "./draftLaunch";
import { swapDraftSeats } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { resetSchemaProbe } from "./schemaProbe";
import { DRAFT_STARTING_HOLD_MS, DRAFT_STARTING_MESSAGE, draftOptionsOf, draftStarting } from "../../shared/hosted/draftMath";

const NOW = Date.UTC(2027, 1, 1, 12, 0, 0);
let uniq = 8800;

async function seed() {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Starting League", kind: "dynasty", leagueType: "dynasty", commissionerUserId: "c", teamCount: 4, seasonYear: 2027, inviteCode: `st-${uniq++}`, state: "predraft", settings: { scoring: { format: "roto_5x5" } } }).returning();
  const franchises = await d.insert(hostedFranchises).values(Array.from({ length: 4 }, (_, i) => ({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `st-${uniq}-${i}`, draftPosition: i + 1 }))).returning();
  const ids = franchises.map((f: any) => f.id) as string[];
  const [draft] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "rookie", mode: "slow", rounds: 3, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "universe" } }).returning();
  return { d, client, hdb: db as unknown as HostedDb, league, ids, draft };
}
const reload = async (d: any, id: string) => (await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, id)))[0];
const refusal = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.message : String(e); } };

test("DS9: Set Order, Shuffle and Reverse Standings lock the draft row before reading it, and write only to a scheduled draft", async () => {
  const { client, hdb, ids, draft } = await seed();
  const tools: [string, () => Promise<unknown>][] = [
    ["Set Order", () => setDraftOrder(hdb, draft.id, [...ids].reverse(), "c", NOW)],
    ["Shuffle", () => randomizeDraftOrder(hdb, draft.id, "c", NOW)],
    ["Reverse Standings", () => standingsDraftOrder(hdb, draft.id, "c", NOW)],
  ];
  for (const [name, run] of tools) {
    const log = logStatements(client);
    await run();
    const onDraft = log.filter((q) => /from "hosted_drafts"/.test(q) || /^update "hosted_drafts"/.test(q));
    // The full row (the one whose status is checked) is read only after the row is locked.
    const lock = onDraft.findIndex((q) => /^select/.test(q) && /for update$/.test(q));
    const rowRead = onDraft.findIndex((q) => /^select/.test(q) && /"status"/.test(q));
    assert.ok(lock >= 0 && rowRead >= 0, name);
    assert.ok(lock < rowRead, `${name}: the draft row is locked before it is read: ${JSON.stringify(onDraft)}`);
    const write = onDraft.find((q) => /^update "hosted_drafts" set "draft_order"/.test(q));
    assert.ok(write, `${name}: the order is written`);
    assert.match(write!, /"hosted_drafts"\."status" = \$\d+/, `${name}: the write needs the draft still scheduled`);
  }
});

test("DS12: a draft marked as starting refuses every order tool, the lottery, Draft Settings and a seat swap until the mark lifts", async () => {
  const { d, hdb, ids, draft } = await seed();
  assert.equal(await markDraftStarting(hdb, draft.id, NOW), true);
  const marked = await reload(d, draft.id);
  assert.equal(draftOptionsOf(marked).startingAt, NOW);
  assert.equal(draftStarting(marked, NOW + 1000), true);
  const soon = NOW + 5_000;
  for (const [name, p] of [
    ["Set Order", setDraftOrder(hdb, draft.id, [...ids].reverse(), "c", soon)],
    ["Shuffle", randomizeDraftOrder(hdb, draft.id, "c", soon)],
    ["Reverse Standings", standingsDraftOrder(hdb, draft.id, "c", soon)],
    ["Lottery", lotteryDraftOrder(hdb, draft.id, { teams: 3, style: "nba", drawn: 2 }, "c", soon, 7)],
    ["Draft Settings", updateDraftSetup(hdb, draft.id, { rounds: 4 }, "c", soon)],
    ["Swap Seats", swapDraftSeats(hdb, draft.id, ids[0], ids[1], "c", soon)],
  ] as [string, Promise<unknown>][]) assert.equal(await refusal(p), DRAFT_STARTING_MESSAGE, name);
  assert.deepEqual((await reload(d, draft.id)).draftOrder, ids, "the order the start settled on stands");
  assert.equal((await reload(d, draft.id)).rounds, 3);

  // A failed start lifts the mark; the commissioner can change the order again.
  await clearDraftStarting(hdb, draft.id);
  assert.equal(draftOptionsOf(await reload(d, draft.id)).startingAt, undefined);
  await setDraftOrder(hdb, draft.id, [...ids].reverse(), "c", soon);
  assert.deepEqual((await reload(d, draft.id)).draftOrder, [...ids].reverse());
});

test("DS12: the steps before a start mark the draft first; a mark from a start that never finished stops holding", async () => {
  const { d, hdb, ids, draft } = await seed();
  await prepareDraftStart(hdb, draft.id, "c", NOW);
  const row = await reload(d, draft.id);
  assert.equal(row.status, "scheduled", "prepared, not yet started");
  assert.equal(draftOptionsOf(row).startingAt, NOW);
  assert.equal(await refusal(randomizeDraftOrder(hdb, draft.id, "c", NOW + 60_000)), DRAFT_STARTING_MESSAGE);
  // Ten minutes on (a crash mid-start), or on another clock, the mark no longer holds.
  assert.equal(draftStarting(row, NOW + DRAFT_STARTING_HOLD_MS), false);
  await setDraftOrder(hdb, draft.id, [...ids].reverse(), "c", NOW + DRAFT_STARTING_HOLD_MS);
  assert.deepEqual((await reload(d, draft.id)).draftOrder, [...ids].reverse());
  // A started draft is not "starting": its order is locked by its status.
  assert.equal(draftStarting({ ...row, status: "active" }, NOW), false);
  // Marking a draft that is not scheduled does nothing.
  await d.update(hostedDrafts).set({ status: "active" }).where(eq(hostedDrafts.id, draft.id));
  assert.equal(await markDraftStarting(hdb, draft.id, NOW), false);
});
