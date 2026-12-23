/** WP4 4.7: cancelling a scheduled draft restores the league's prior state and refuses once anything is on the board. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections, hostedDraftQueues, hostedDraftChat, hostedDraftEvents, hostedNotifications, hostedLeagueAudit } from "../../../shared/models/hostedLeagues";
import { hostedLeagueChat } from "../../../shared/models/hostedLeagueChat";
import { cancelScheduledDraft } from "./draftSchedule";
import { recordDraftPriorState, draftStartOf, priorStateFor } from "../draftStart";
import { DraftEngineError } from "../core/errors";
import { resetSchemaProbe } from "../schemaProbe";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 2, 1, 16, 0, 0);
let uniq = 7500;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

async function seed(db: any, state = "setup", kind = "dynasty") {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({ name: `Cancel ${uniq}`, commissionerUserId: "host", teamCount: 2, seasonYear: 2027, inviteCode: `cxl-${uniq++}`, kind, state, settings: {} }).returning();
  const ids: string[] = [];
  for (const [i, u] of ["host", "bob"].entries()) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: u, claimToken: `cxl-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}

/** What POST /drafts does around the insert: remember the prior state, move to predraft, write the row. */
async function schedule(db: any, league: any, ids: string[], opts: { type?: string; status?: string; movesState?: boolean } = {}) {
  if (opts.movesState !== false) {
    await recordDraftPriorState(db, league.id, league.state, NOW);
    await db.update(hostedLeagues).set({ state: "predraft" }).where(eq(hostedLeagues.id, league.id));
  }
  const [draft] = await db.insert(hostedDrafts).values({ leagueId: league.id, type: opts.type ?? "startup", status: opts.status ?? "scheduled", mode: "slow", rounds: 3, pickClockSeconds: 3600, draftOrder: ids, poolFilter: { kind: "universe" }, scheduledAt: new Date(NOW + 86_400_000), timezone: "America/New_York" }).returning();
  await db.insert(hostedDraftQueues).values({ draftId: draft.id, franchiseId: ids[0], queue: ["p1"], watchlist: [] });
  await db.insert(hostedDraftChat).values({ draftId: draft.id, userId: "system", body: "Draft scheduled." });
  await db.insert(hostedDraftEvents).values({ draftId: draft.id, seq: 1, type: "order_set", payload: {} });
  await db.insert(hostedNotifications).values([
    { userId: "bob", leagueId: league.id, draftId: draft.id, type: "draft_scheduled", payload: {}, scheduledAt: new Date(NOW) },
    { userId: "bob", leagueId: league.id, draftId: draft.id, type: "draft_reminder", payload: {}, status: "sent", scheduledAt: new Date(NOW) },
  ]);
  return draft;
}
const fresh = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];

test("priorStateFor: the recorded state wins, else predraft falls back to setup, anything else stays", () => {
  assert.equal(priorStateFor({ draftStart: { priorState: "offseason" } }, "predraft"), "offseason");
  assert.equal(priorStateFor({}, "predraft"), "setup");
  assert.equal(priorStateFor({}, "in_season"), "in_season");
  assert.equal(priorStateFor(null, null), "setup");
});

test("cancel: the draft and its queues, chat, events and pending notices go; the league returns to setup; chat and audit hear it", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, "setup");
  const draft = await schedule(d, league, ids);
  let l = await fresh(d, league.id);
  assert.equal(l.state, "predraft");
  assert.equal(draftStartOf(l.settings).priorState, "setup");

  const r = await cancelScheduledDraft(db, l, draft.id, "host", NOW + 1000);
  assert.deepEqual(r, { cancelled: true, draftId: draft.id, state: "setup" });
  assert.equal((await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, draft.id))).length, 0, "draft row gone");
  assert.equal((await d.select().from(hostedDraftQueues).where(eq(hostedDraftQueues.draftId, draft.id))).length, 0);
  assert.equal((await d.select().from(hostedDraftChat).where(eq(hostedDraftChat.draftId, draft.id))).length, 0);
  assert.equal((await d.select().from(hostedDraftEvents).where(eq(hostedDraftEvents.draftId, draft.id))).length, 0);
  const notes = await d.select().from(hostedNotifications).where(eq(hostedNotifications.draftId, draft.id));
  assert.deepEqual(notes.map((n: any) => `${n.type}:${n.status}`).sort(), ["draft_reminder:sent", "draft_scheduled:superseded"], "pending notices superseded, sent ones kept");
  l = await fresh(d, league.id);
  assert.equal(l.state, "setup", "back to the state before scheduling");
  assert.equal(draftStartOf(l.settings).priorState, undefined, "the prior state is forgotten");
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  const row = audit.find((a: any) => a.action === "draft_cancelled");
  assert.ok(row, "audited");
  assert.deepEqual({ draftId: row.payload.draftId, from: row.payload.from, to: row.payload.to, type: row.payload.type }, { draftId: draft.id, from: "predraft", to: "setup", type: "startup" });
  const chat = await d.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.ok(chat.some((c: any) => /cancelled the scheduled draft .* Rosters are unchanged\. The league is back in setup\./.test(c.body)), chat.map((c: any) => c.body).join(" | "));
  // Gone means gone: a second cancel is not found.
  assert.equal(await code(cancelScheduledDraft(db, l, draft.id, "host", NOW + 2000)), "not_found");
});

test("cancel takes the draft's day off the league's Key Dates, and leaves a date the commissioner changed since (X01)", async () => {
  const { db } = await createTestDb();
  // The draft starts NOW + 1 day: Mar 2 2027, 11 AM Eastern.
  const a = await seed(db, "setup");
  await db.update(hostedLeagues).set({ settings: { calendar: { draftDate: "2027-03-02", tradeDeadline: "2027-07-31" } } }).where(eq(hostedLeagues.id, a.league.id));
  const draftA = await schedule(db, await fresh(db, a.league.id), a.ids);
  await cancelScheduledDraft(db, await fresh(db, a.league.id), draftA.id, "host", NOW + 1000);
  const la = await fresh(db, a.league.id);
  assert.equal(la.settings.calendar.draftDate, undefined, "the cancelled draft's day is gone");
  assert.equal(la.settings.calendar.tradeDeadline, "2027-07-31", "the other dates stay");

  // A Draft date set to another day since (in League Calendar) is the commissioner's, so it stays.
  const b = await seed(db, "setup");
  await db.update(hostedLeagues).set({ settings: { calendar: { draftDate: "2027-03-09" } } }).where(eq(hostedLeagues.id, b.league.id));
  const draftB = await schedule(db, await fresh(db, b.league.id), b.ids);
  await cancelScheduledDraft(db, await fresh(db, b.league.id), draftB.id, "host", NOW + 1000);
  assert.equal((await fresh(db, b.league.id)).settings.calendar.draftDate, "2027-03-09");
});

test("cancel refuses once a pick exists or the draft started; a draft from another league is not found; an in-season supplemental draft leaves the state alone", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const a = await seed(d, "setup");
  const withPick = await schedule(d, a.league, a.ids);
  await d.insert(hostedDraftSelections).values({ draftId: withPick.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: a.ids[0], playerId: "p1", madeBy: "commissioner" });
  let l = await fresh(d, a.league.id);
  assert.equal(await code(cancelScheduledDraft(db, l, withPick.id, "host", NOW)), "bad_state");
  assert.equal((await d.select().from(hostedDrafts).where(eq(hostedDrafts.id, withPick.id))).length, 1, "nothing deleted");
  assert.equal((await fresh(d, a.league.id)).state, "predraft", "state untouched");

  const b = await seed(d, "setup");
  const active = await schedule(d, b.league, b.ids, { status: "active" });
  assert.equal(await code(cancelScheduledDraft(db, await fresh(d, b.league.id), active.id, "host", NOW)), "bad_state");
  // Another league's draft id is not this league's to cancel.
  assert.equal(await code(cancelScheduledDraft(db, await fresh(d, b.league.id), withPick.id, "host", NOW)), "not_found");

  // A supplemental draft scheduled in season never moved the league to predraft; cancelling it leaves in_season.
  const c = await seed(d, "in_season");
  const supp = await schedule(d, c.league, c.ids, { type: "supplemental", movesState: false });
  l = await fresh(d, c.league.id);
  const r = await cancelScheduledDraft(db, l, supp.id, "host", NOW);
  assert.deepEqual(r, { cancelled: true, draftId: supp.id, state: null });
  assert.equal((await fresh(d, c.league.id)).state, "in_season");

  // No recorded prior state (a draft scheduled before WP4): predraft falls back to setup.
  const e = await seed(d, "predraft");
  const old = await schedule(d, e.league, e.ids, { movesState: false });
  await cancelScheduledDraft(db, await fresh(d, e.league.id), old.id, "host", NOW);
  assert.equal((await fresh(d, e.league.id)).state, "setup");
});
