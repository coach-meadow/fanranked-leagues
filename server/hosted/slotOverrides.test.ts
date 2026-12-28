/** The commissioner override end to end: the write, the status it gives, the sweep at its end, and the moves that clear it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedFranchises, hostedLeagueAudit, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { activateByRule } from "./newsFeed";
import { activityFeed } from "./fun/commish";
import { rosterStatusFor } from "./rosterStatus";
import { resetSchemaProbe } from "./schemaProbe";
import { setSlotOverride } from "./slotOverrides";
import { auditLogText } from "@shared/hosted/auditText";

const at = (day: string) => Date.parse(`${day}T17:00:00Z`);
const NOW = at("2027-01-10");
let uniq = 1;

async function seed(slots: Record<string, number> = { OF: 2, BN: 2, IL: 1, MiLB: 1 }) {
  resetSchemaProbe();
  const { db, client } = await createTestDb();
  const d: any = db;
  // Vets on the bench: no prospect flag, not hurt, and nobody has an MLB id, so no lookup leaves the test.
  const settings = { roster: { slots }, rules: { roster: { minors: { rule: "prospect", autoGraduate: false }, il: { forceActivation: false } } } };
  const [league] = await d.insert(hostedLeagues).values({ name: "Overrides", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: `so-${uniq++}`, state: "in_season", settings }).returning();
  const f: string[] = [];
  for (const n of ["Hens", "Aces"]) f.push((await d.insert(hostedFranchises).values({ leagueId: league.id, name: n, userId: `u-${n}`, claimToken: `so-${uniq++}` }).returning())[0].id);
  await client.exec("INSERT INTO players (id, name, team, positions, is_prospect) VALUES ('vet','Old Vet','NYY','{OF}',false), ('two','Second Vet','BOS','{OF}',false), ('kid','Real Kid','SEA','{OF}',true)");
  for (const p of ["vet", "two", "kid"]) await d.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f[0], playerId: p, slot: "bench" });
  const lg = async () => (await d.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id)))[0];
  const slotOf = async (p: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, p))))[0].slot;
  const roster = () => d.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot, franchiseId: hostedRosters.franchiseId, name: players.name }).from(hostedRosters).innerJoin(players, eq(players.id, hostedRosters.playerId)).where(eq(hostedRosters.leagueId, league.id));
  const status = async (p: string, today: string) => (await rosterStatusFor(d, await lg(), [{ playerId: p, slot: await slotOf(p) }], { today, write: false })).get(p)!;
  return { d, league, f, lg, slotOf, roster, status };
}
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return (e as { code?: string }).code; } };

test("a refused player goes to the Minors until Opening Day, reads as fitting, and comes back that day", async () => {
  const s = await seed();
  assert.equal((await s.status("vet", "2027-01-10")).minorsOk, false);
  await setSlotOverride(s.d, await s.lg(), "c", { franchiseId: s.f[0], playerId: "vet", slot: "minors", ends: "opening_day" }, NOW);
  assert.equal(await s.slotOf("vet"), "minors");
  const live = await s.status("vet", "2027-03-23");
  assert.equal(live.minorsOk, true);
  assert.equal(live.slotOverride?.until, "2027-03-24");
  await activateByRule(s.d, await s.lg(), await s.roster(), at("2027-03-23"));
  assert.equal(await s.slotOf("vet"), "minors", "the sweep leaves him while it lasts");
  assert.ok((await s.lg()).settings.slotOverrides.vet, "and keeps the override");
  assert.equal((await s.status("vet", "2027-03-24")).overrideEnded, true);
  assert.deepEqual(await activateByRule(s.d, await s.lg(), await s.roster(), at("2027-03-24")), { moved: 1, held: 0 });
  assert.equal(await s.slotOf("vet"), "bench");
  assert.deepEqual((await s.lg()).settings.slotOverrides, {});
});

test("an IL override with no end holds a healthy player through the sweep", async () => {
  const s = await seed();
  await setSlotOverride(s.d, await s.lg(), "c", { franchiseId: s.f[0], playerId: "vet", slot: "il", ends: "me" }, NOW);
  await activateByRule(s.d, await s.lg(), await s.roster(), at("2028-06-01"));
  assert.equal(await s.slotOf("vet"), "il");
  const st = await s.status("vet", "2028-06-01");
  assert.deepEqual([st.ilOk, st.onIl, st.activationDue], [true, false, false], "he fits the spot without reading as hurt");
});

test("an ended override with the roster full waits, and says so once", async () => {
  const s = await seed({ OF: 1, BN: 1, IL: 1, MiLB: 1 });
  await setSlotOverride(s.d, await s.lg(), "c", { franchiseId: s.f[0], playerId: "vet", slot: "il", ends: "date", until: "2027-04-10" }, NOW);
  assert.deepEqual(await activateByRule(s.d, await s.lg(), await s.roster(), at("2027-04-10")), { moved: 0, held: 1 });
  await activateByRule(s.d, await s.lg(), await s.roster(), at("2027-04-11"));
  assert.equal(await s.slotOf("vet"), "il");
  const lines = (await activityFeed(s.d, s.league.id)).map((i) => i.text);
  assert.equal(lines.filter((l) => l === "Old Vet's commissioner override has ended, but Hens's roster is full. Drop or move a player to make room, then move him up.").length, 1);
});

test("refused: a full spot, a player who fits by the rules, another team's player, a past date; and what the league reads", async () => {
  const s = await seed();
  const set = async (b: any) => code(setSlotOverride(s.d, await s.lg(), "c", { franchiseId: s.f[0], slot: "minors", ends: "me", ...b }, NOW));
  assert.equal(await set({ playerId: "kid" }), "invalid");
  assert.equal(await set({ playerId: "vet", franchiseId: s.f[1] }), "not_found");
  assert.equal(await set({ playerId: "vet", ends: "date", until: "2027-01-01" }), "invalid");
  assert.equal(await set({ playerId: "vet", slot: "BN" }), "bad_request");
  assert.equal(await set({ playerId: "vet" }), "ok");
  assert.equal(await set({ playerId: "two" }), "full");
  assert.equal(await s.slotOf("two"), "bench");
  const said = "The commissioner put Old Vet (Hens) in a Minors spot until the commissioner removes it";
  assert.equal((await activityFeed(s.d, s.league.id)).filter((i) => i.text === `${said}.`).length, 1);
  const [row] = await s.d.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.action, "slot_override_set"));
  assert.equal(auditLogText(row.action, row.payload), said);
});
