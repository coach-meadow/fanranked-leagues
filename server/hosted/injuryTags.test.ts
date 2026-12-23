/**
 * Custom injury types and tags: validation, read-time expiry, IL eligibility in
 * rosterStatusFor, and the commissioner writes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { rosterStatusFor } from "./rosterStatus";
import { setInjuryTypes, setInjuryTag, injuryTagsView } from "./fun/injuryTags";
import { resetSchemaProbe } from "./schemaProbe";
import {
  DEFAULT_INJURY_TYPES, activeInjuryTag, injuryTypesOf, normalizeInjuryTypes, validateInjuryTypes, validateInjuryTag, pruneInjuryTags, injuryAbbr, injuryKeyFor,
} from "../../shared/hosted/injuryTags";

const TODAY = "2027-06-15";
const NOW = Date.parse(`${TODAY}T16:00:00Z`);

test("injury types: defaults until saved, validation, keys and badge text", () => {
  assert.deepEqual(injuryTypesOf({}), DEFAULT_INJURY_TYPES);
  assert.deepEqual(injuryTypesOf({ injuryTypes: [] }), [], "a saved empty list means none");
  assert.equal(injuryKeyFor("Opt-Out"), "opt_out");
  assert.equal(injuryAbbr({ label: "Restricted List" }), "REST");
  assert.equal(injuryAbbr({ label: "Suspended", abbr: "susp" }), "SUSP");
  assert.equal(validateInjuryTypes([{ label: "Suspended" }, { label: "suspended" }]), "Injury type suspended is listed twice");
  assert.match(validateInjuryTypes([{ label: "" }]) ?? "", /needs a label/);
  assert.match(validateInjuryTypes([{ label: "X", abbr: "TOOLONG" }]) ?? "", /4 characters/);
  assert.equal(validateInjuryTypes([{ label: "Paternity", ilEligible: true }]), null);
  assert.deepEqual(normalizeInjuryTypes([{ label: " Paternity ", ilEligible: true }, { label: "Bad", ilEligible: "yes" }]), [{ key: "paternity", label: "Paternity", ilEligible: true }, { key: "bad", label: "Bad", ilEligible: false }]);
});

test("injury tags: the until date is inclusive, removed types drop, bad requests refused", () => {
  const settings = { injuryTags: { a: { key: "suspended", until: TODAY }, b: { key: "suspended", until: "2027-06-14" }, c: { key: "gone" }, d: { key: "paternity" } } };
  assert.equal(activeInjuryTag(settings, "a", TODAY)?.label, "Suspended", "still in force on its last day");
  assert.equal(activeInjuryTag(settings, "b", TODAY), null, "expired the day after");
  assert.equal(activeInjuryTag(settings, "c", TODAY), null, "a type the league removed");
  assert.equal(activeInjuryTag(settings, "d", TODAY)?.ilEligible, true);
  assert.deepEqual(Object.keys(pruneInjuryTags(settings.injuryTags, DEFAULT_INJURY_TYPES, TODAY)).sort(), ["a", "d"]);
  assert.match(validateInjuryTag({ key: "nope" }, DEFAULT_INJURY_TYPES, TODAY) ?? "", /not one of the league's/);
  assert.match(validateInjuryTag({ key: "suspended", until: "2027-06-01" }, DEFAULT_INJURY_TYPES, TODAY) ?? "", /already past/);
  assert.equal(validateInjuryTag({ key: null }, DEFAULT_INJURY_TYPES, TODAY), null, "clearing is always fine");
});

test("rosterStatusFor: an IL-eligible tag fits the IL spot past the qualifying rule; a plain tag only badges", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const settings = {
    roster: { slots: { OF: 2, BN: 2, IL: 2 } }, rules: { roster: { il: { qualifies: "il60" } } },
    injuryTags: { dad: { key: "paternity", until: "2027-06-17", note: "Back Thursday" }, bad: { key: "suspended" }, old: { key: "paternity", until: "2027-06-01" } },
  };
  const [league] = await (db as any).insert(hostedLeagues).values({ name: "Tags", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "it-1", state: "in_season", settings }).returning();
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect) VALUES ('dad','New Dad','NYY','{OF}',false), ('bad','Bad Actor','BOS','{OF}',false), ('old','Old Tag','SEA','{OF}',false)");
  const st = await rosterStatusFor(db as any, league, [{ playerId: "dad", slot: "bench" }, { playerId: "bad", slot: "bench" }, { playerId: "old", slot: "bench" }], { today: TODAY, write: false });
  assert.equal(st.get("dad")?.ilOk, true, "paternity is IL eligible even under a 60-day-only rule");
  assert.equal(st.get("dad")?.onIl, true);
  assert.deepEqual(st.get("dad")?.injuryTag, { key: "paternity", label: "Paternity", abbr: "PAT", ilEligible: true, until: "2027-06-17", note: "Back Thursday" });
  assert.equal(st.get("bad")?.ilOk, false, "a suspension does not open an IL spot");
  assert.equal(st.get("bad")?.injuryTag?.label, "Suspended");
  assert.equal(st.get("old")?.injuryTag, null, "an expired tag reads as gone");
  assert.equal(st.get("old")?.ilOk, false);
});

test("commissioner writes: set types, tag, clear; removing a type removes its tags", async () => {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const [league] = await (db as any).insert(hostedLeagues).values({ name: "Tags", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: "it-2", state: "in_season", settings: {} }).returning();
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect) VALUES ('p1','Player One','NYY','{OF}',false)");
  await setInjuryTag(db as any, league, "c", "p1", { key: "suspended", until: "2027-06-20", note: "80 games" }, NOW);
  let [row] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(row.settings.injuryTags.p1.key, "suspended");
  const view = await injuryTagsView(db as any, row, NOW);
  assert.deepEqual(view.tags.map((t) => [t.playerId, t.name, t.label]), [["p1", "Player One", "Suspended"]]);
  await assert.rejects(setInjuryTag(db as any, row, "c", "p1", { key: "suspended", until: "2027-01-01" }, NOW), (e: any) => e.code === "invalid");
  await setInjuryTypes(db as any, league.id, "c", [{ label: "Paternity", ilEligible: true }], NOW);
  [row] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(row.settings.injuryTypes, [{ key: "paternity", label: "Paternity", ilEligible: true }]);
  assert.deepEqual(row.settings.injuryTags, {}, "the suspension went with its type");
  await setInjuryTag(db as any, row, "c", "p1", { key: "paternity" }, NOW);
  [row] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(row.settings.injuryTags.p1.key, "paternity");
  await setInjuryTag(db as any, row, "c", "p1", { key: null }, NOW);
  [row] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(row.settings.injuryTags.p1, undefined);
  await assert.rejects(setInjuryTypes(db as any, league.id, "c", "nope", NOW), (e: any) => e.code === "invalid");
});
