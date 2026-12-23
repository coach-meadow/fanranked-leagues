import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { getConstitution, saveConstitution, constitutionVersion, ackConstitution } from "./constitution";
import { resetSchemaProbe } from "./schemaProbe";
import { DraftEngineError } from "./core/errors";
import { eq } from "drizzle-orm";

let uniq = 9990;
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

test("constitution: save versions with a summary and diff, read marks reset per version, history and version views", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Const League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `cst-${uniq++}`, state: "in_season", settings: {} }).returning();
  const empty = await getConstitution(d, league.id, "u1");
  assert.equal(empty.current, null); assert.equal(empty.acked, false);
  assert.equal(await code(ackConstitution(d, league.id, "u1")), "bad_state");
  assert.equal(await code(saveConstitution(d, league.id, { userId: "c", name: "Commissioner" }, { body: "   " })), "bad_constitution");
  const v1 = await saveConstitution(d, league.id, { userId: "c", name: "Commissioner" }, { body: "Article 1\nRosters are 26.", summary: "First draft" }, Date.UTC(2027, 0, 1));
  assert.equal(v1.version, 1); assert.equal(v1.added, null);
  assert.equal(await code(saveConstitution(d, league.id, { userId: "c", name: "Commissioner" }, { body: "Article 1\nRosters are 26." })), "unchanged");
  await ackConstitution(d, league.id, "u1");
  let g = await getConstitution(d, league.id, "u1");
  assert.equal(g.acked, true); assert.equal(g.acks, 1); assert.equal(g.current!.summary, "First draft");
  const v2 = await saveConstitution(d, league.id, { userId: "c", name: "Commissioner" }, { body: "Article 1\nRosters are 28.\nArticle 2\nDues are 50.", summary: "Bigger rosters, dues" }, Date.UTC(2027, 1, 1));
  assert.equal(v2.version, 2); assert.equal(v2.added, 3); assert.equal(v2.removed, 1);
  g = await getConstitution(d, league.id, "u1");
  assert.equal(g.acked, false, "a new version needs a fresh read"); assert.equal(g.history.length, 1); assert.equal(g.history[0].version, 1); assert.equal(g.history[0].chars, "Article 1\nRosters are 26.".length);
  const old = await constitutionVersion(d, league.id, 1);
  assert.equal(old.body, "Article 1\nRosters are 26."); assert.equal(old.diff, null); assert.equal(old.diffToCurrent!.added, 3);
  const cur = await constitutionVersion(d, league.id, 2);
  assert.equal(cur.diff!.removed, 1); assert.equal(cur.diffToCurrent, null);
  assert.equal(await code(constitutionVersion(d, league.id, 9)), "not_found");
  const audit = await d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, league.id));
  assert.equal(audit.filter((a: any) => a.action === "constitution_saved").length, 2);
});

test("constitution from settings: publish builds the articles, signatures are on, a settings change shows as stale", async () => {
  resetSchemaProbe();
  const { publishFromSettings, signConstitution, setConstitutionSigning } = await import("./constitution");
  const { db } = await createTestDb();
  const d: any = db;
  const settings = { scoring: { format: "h2h_categories", h2hMode: "each_category", categories: ["R", "HR", "W", "ERA"] }, faab: { budget: 100 }, playoffs: { teams: 4 } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Settings League", kind: "dynasty", leagueType: "dynasty", commissionerUserId: "c", teamCount: 4, seasonYear: 2027, inviteCode: `cst-${uniq++}`, state: "in_season", settings }).returning();
  const franchises = [{ id: "f1", name: "A", userId: "c" }, { id: "f2", name: "B", userId: "u1" }, { id: "f3", name: "C", userId: "u2" }, { id: "f4", name: "D", userId: null }];
  const read = (s: any) => ({ input: { league: { ...league, settings: s }, franchises, isCommissioner: true, today: "2027-07-10" }, managers: 3 });
  const actor = { userId: "c", name: "Commissioner" };
  assert.equal(await code(publishFromSettings(d, league.id, actor, { source: { added: [{ id: "add-x", title: "", body: "b" }] } }, read(settings))), "bad_constitution");
  const v1 = await publishFromSettings(d, league.id, actor, { source: { removed: ["dates"], added: [{ id: "add-trophy", title: "The Trophy", body: "Last place buys it." }] } }, read(settings), Date.UTC(2027, 0, 1));
  assert.equal(v1.version, 1);
  let g: any = await getConstitution(d, league.id, "u1", null, 3);
  assert.equal(g.fromSettings, true); assert.equal(g.requireSign, true, "the first version from settings asks every manager to sign");
  assert.equal(g.articles.at(-1).title, "The Trophy"); assert.ok(!g.articles.some((a: any) => a.id === "dates"));
  assert.match(g.current.body, /^THE GAME\n\nArticle 1\. The League\nSettings League is a dynasty league of 4 teams/);
  assert.equal(g.commish, null, "a manager's read carries no commissioner tools");
  assert.equal(g.current.source, undefined);
  assert.equal(await code(publishFromSettings(d, league.id, actor, { source: { removed: ["dates"], added: [{ id: "add-trophy", title: "The Trophy", body: "Last place buys it." }] } }, read(settings))), "unchanged");
  // Signing: names required, counts as reading it, one per manager.
  assert.equal(await code(signConstitution(d, league.id, "u1", { first: "Alex", last: " " })), "bad_signature");
  const s1 = await signConstitution(d, league.id, "u1", { first: " Alex ", last: "Rivera" }, Date.UTC(2027, 0, 2));
  assert.equal(s1.signed, 1);
  g = await getConstitution(d, league.id, "u1", null, 3);
  assert.deepEqual([g.signed, g.acked, g.mySignature.first, g.mySignature.last], [1, true, "Alex", "Rivera"]);
  // The commissioner's read: nothing stale yet, then the FAAB budget changes.
  g = await getConstitution(d, league.id, "c", read(settings));
  assert.deepEqual(g.commish.stale, []);
  assert.equal(g.commish.source.added[0].id, "add-trophy");
  g = await getConstitution(d, league.id, "c", read({ ...settings, faab: { budget: 200 } }));
  assert.deepEqual(g.commish.stale.map((x: any) => [x.id, x.kind]), [["waivers", "changed"]]);
  // Publishing the new words: version 2 clears the signatures.
  const v2 = await publishFromSettings(d, league.id, actor, { source: g.commish.source, summary: "FAAB to $200" }, read({ ...settings, faab: { budget: 200 } }), Date.UTC(2027, 1, 1));
  assert.equal(v2.version, 2);
  g = await getConstitution(d, league.id, "u1", null, 3);
  assert.deepEqual([g.signed, g.mySignature, g.requireSign], [0, null, true]);
  const old = await constitutionVersion(d, league.id, 1);
  assert.equal((old as any).source, undefined); assert.ok(Array.isArray((old as any).articles));
  // The commissioner turns signatures off.
  assert.equal(await code(setConstitutionSigning(d, league.id, actor, { requireSign: "no" })), "bad_constitution");
  assert.deepEqual(await setConstitutionSigning(d, league.id, actor, { requireSign: false }), { requireSign: false });
  g = await getConstitution(d, league.id, "u1", null, 3);
  assert.equal(g.requireSign, false);
});

test("a hand-written constitution keeps read marks, and its save drops the articles", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Hand League", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `cst-${uniq++}`, state: "in_season", settings: {} }).returning();
  await saveConstitution(d, league.id, { userId: "c", name: "Commissioner" }, { body: "Our rules." });
  const g: any = await getConstitution(d, league.id, "u1");
  assert.deepEqual([g.requireSign, g.fromSettings, g.articles], [false, false, null]);
});

test("constitution writes: managers signing at once all keep their signatures, other settings stay, unknown articles are not stored", async () => {
  resetSchemaProbe();
  const { publishFromSettings, signConstitution } = await import("./constitution");
  const { db } = await createTestDb();
  const d: any = db;
  const settings = { scoring: { format: "h2h_categories", h2hMode: "each_category", categories: ["R", "HR", "W", "ERA"] }, faab: { budget: 100 } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Busy League", kind: "dynasty", leagueType: "dynasty", commissionerUserId: "c", teamCount: 3, seasonYear: 2027, inviteCode: `cst-${uniq++}`, state: "in_season", settings }).returning();
  const franchises = [{ id: "f1", name: "A", userId: "c" }, { id: "f2", name: "B", userId: "u1" }, { id: "f3", name: "C", userId: "u2" }];
  const read = { input: { league: { ...league, settings }, franchises, isCommissioner: true, today: "2027-07-10" }, managers: 3 };
  await publishFromSettings(d, league.id, { userId: "c", name: "Commissioner" }, { source: { edits: { "no-such-article": "Words that never print." }, removed: ["no-such-article"] } }, read as any);
  // A League Settings save after the publish: no constitution write may put the old settings back.
  await d.update(hostedLeagues).set({ settings: { ...((await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings), faab: { budget: 250 } } }).where(eq(hostedLeagues.id, league.id));
  await Promise.all([
    signConstitution(d, league.id, "u1", { first: "Ana", last: "Diaz" }),
    signConstitution(d, league.id, "u2", { first: "Ben", last: "Ito" }),
    signConstitution(d, league.id, "c", { first: "Cy", last: "Ford" }),
  ]);
  const g: any = await getConstitution(d, league.id, "u1", null, 3);
  assert.equal(g.signed, 3, "every signature is kept");
  const [row] = await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(row.settings.faab.budget, 250, "the settings save stays");
  assert.deepEqual(row.settings.constitution.current.source.edits, {});
  assert.deepEqual(row.settings.constitution.current.source.removed, []);
});

test("constitution history: earlier versions move into their own table, a league's old settings history moves on its next write, none is dropped", async () => {
  resetSchemaProbe();
  const { hostedConstitutionVersions } = await import("../../shared/models/hostedLeagues");
  const { db } = await createTestDb();
  const d: any = db;
  const v = (n: number, body: string) => ({ version: n, body, summary: `v${n}`, at: `2027-0${n}-01T00:00:00.000Z`, by: "c", byName: "Jo" });
  // A league written before the table: three earlier versions still sit in its settings.
  const settings = { constitution: { current: v(4, "Rosters are 30."), history: [v(3, "Rosters are 28."), v(2, "Rosters are 27."), v(1, "Rosters are 26.")], acks: {} } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Old History", commissionerUserId: "c", teamCount: 2, seasonYear: 2027, inviteCode: `cst-${uniq++}`, state: "in_season", settings }).returning();
  const stored = async () => (await d.select().from(hostedConstitutionVersions).where(eq(hostedConstitutionVersions.leagueId, league.id))).map((r: any) => r.version).sort();
  const settingsHistory = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0].settings.constitution.history;

  let g = await getConstitution(d, league.id, "u1");
  assert.deepEqual(g.history.map((h) => h.version), [3, 2, 1], "read straight from the settings before anything moves");
  assert.deepEqual(await stored(), [], "a read writes nothing");

  await ackConstitution(d, league.id, "u1");
  assert.deepEqual(await stored(), [1, 2, 3], "the first write moves the settings history into the table");
  assert.deepEqual(await settingsHistory(), []);
  g = await getConstitution(d, league.id, "u1");
  assert.deepEqual(g.history.map((h) => [h.version, h.summary, h.byName, h.at]), [[3, "v3", "Jo", "2027-03-01T00:00:00.000Z"], [2, "v2", "Jo", "2027-02-01T00:00:00.000Z"], [1, "v1", "Jo", "2027-01-01T00:00:00.000Z"]]);
  const two = await constitutionVersion(d, league.id, 2);
  assert.deepEqual([two.body, two.diff?.added, two.diffToCurrent?.added], ["Rosters are 27.", 1, 1], "a version in the table opens with its diffs");

  for (let i = 0; i < 30; i++) await saveConstitution(d, league.id, { userId: "c", name: "Jo" }, { body: `Rosters are ${31 + i}.` }, Date.UTC(2027, 5, 1 + i));
  assert.equal((await stored()).length, 33, "no cap: every earlier version is kept");
  assert.deepEqual(await settingsHistory(), [], "the settings hold the current version only");
  g = await getConstitution(d, league.id, "u1");
  assert.deepEqual([g.current!.version, g.history.length, g.history[0].version, g.history.at(-1)!.version], [34, 33, 33, 1]);
});
