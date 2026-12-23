/**
 * Player notes: private notes per member, league notes every member reads, the
 * commissioner's toggle for who writes league notes, and the redaction that keeps private notes
 * out of every settings payload.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { resetSchemaProbe } from "./schemaProbe";
import { notesView, notesIndex, setPrivateNote, writeLeagueNote, setLeagueNotesBy } from "./fun/playerNotes";
import { redactSettings, withoutNotes } from "./leagueApi";

const NOW = Date.UTC(2027, 5, 15, 16);

async function seed() {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const [league] = await (db as any).insert(hostedLeagues).values({ name: "Notes", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: `pn-${Math.random().toString(36).slice(2, 8)}`, state: "in_season", settings: { api: { hash: "x" } } }).returning();
  const read = async () => (await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  return { db: db as any, league, read };
}

test("private notes: only their writer reads them, and they never ride along in settings", async () => {
  const { db, league, read } = await seed();
  await setPrivateNote(db, league.id, "u1", "p1", "  Sell at the deadline  ", NOW);
  await setPrivateNote(db, league.id, "u2", "p1", "Buy low", NOW);
  const row = await read();
  assert.equal(notesView(row.settings, "u1", false, "p1").mine?.text, "Sell at the deadline");
  assert.equal(notesView(row.settings, "u2", false, "p1").mine?.text, "Buy low");
  assert.equal(notesView(row.settings, "u3", false, "p1").mine, null);
  assert.deepEqual(Object.keys(notesIndex(row.settings, "u1").mine), ["p1"]);
  const red = redactSettings(row.settings);
  assert.equal(red.playerNotes, undefined, "members never receive anyone's private notes in settings");
  assert.equal(red.api, undefined);
  assert.equal(withoutNotes(row.settings).playerNotes, undefined);
  assert.ok(withoutNotes(row.settings).api, "withoutNotes only strips the notes");
  await setPrivateNote(db, league.id, "u1", "p1", "", NOW);
  assert.equal(notesView((await read()).settings, "u1", false, "p1").mine, null, "empty text clears");
  await assert.rejects(setPrivateNote(db, league.id, "u1", "p1", "x".repeat(1001), NOW), (e: any) => e.code === "invalid");
});

test("league notes: commissioner only by default, any member once the toggle is on; edit and delete rights", async () => {
  const { db, league, read } = await seed();
  const member = { userId: "u1", name: "Team One", isCommissioner: false };
  const commish = { userId: "c", name: "Commissioner", isCommissioner: true };
  await assert.rejects(writeLeagueNote(db, await read(), member, "p1", { text: "Hot take" }, NOW), (e: any) => e.code === "bad_franchise");
  const n1 = await writeLeagueNote(db, await read(), commish, "p1", { text: "Suspended 80 games" }, NOW);
  await setLeagueNotesBy(db, league.id, "members", NOW);
  const n2 = await writeLeagueNote(db, await read(), member, "p1", { text: "Hot take" }, NOW + 1000);
  let view = notesView((await read()).settings, "u1", false, "p1");
  assert.deepEqual(view.league.map((n) => [n.author, n.text, n.canEdit, n.canDelete]), [["Team One", "Hot take", true, true], ["Commissioner", "Suspended 80 games", false, false]], "newest first");
  assert.equal(view.canWrite, true);
  assert.equal((view.league[0] as any).userId, undefined, "author ids stay on the server");
  await assert.rejects(writeLeagueNote(db, await read(), member, "p1", { noteId: n1!.id, text: "" }, NOW), (e: any) => e.code === "bad_franchise", "a member cannot delete the commissioner's note");
  await writeLeagueNote(db, await read(), member, "p1", { noteId: n2!.id, text: "Cooler take" }, NOW + 2000);
  await writeLeagueNote(db, await read(), commish, "p1", { noteId: n2!.id, text: "" }, NOW + 3000);
  view = notesView((await read()).settings, "u1", false, "p1");
  assert.deepEqual(view.league.map((n) => n.text), ["Suspended 80 games"], "the commissioner deletes any note");
  assert.equal(redactSettings((await read()).settings).leagueNotes, undefined, "league notes come through the notes routes");
  await assert.rejects(setLeagueNotesBy(db, league.id, "everyone", NOW), (e: any) => e.code === "invalid");
});
