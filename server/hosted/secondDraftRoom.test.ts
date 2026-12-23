/**
 * PD5: draft setup warns the commissioner when a rookie or MiLB draft has more rounds than a team has
 * open roster spots, naming each team and by how many, and saying what happens to the extra picks. It is a warning,
 * never a refusal: the draft saves as asked. Teams with room, other drafts and leagues with no roster spots set hear nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { secondDraftRoomMessage, secondDraftRoomShorts, secondDraftRoomWarning } from "./secondDraftRoom";
import { updateDraftSetup } from "./draftOrder";
import { createDraftForLeague } from "./draftSetup";
import { resetSchemaProbe } from "./schemaProbe";

const NOW = Date.UTC(2027, 0, 15, 12, 0, 0);
let uniq = 6100;

test("PD5: the warning names every short team, by how many, and what happens", () => {
  assert.equal(secondDraftRoomMessage("rookie", 3, []), null);
  assert.equal(secondDraftRoomMessage("rookie", 3, [{ team: "Big Sticks", open: 1, short: 2 }]),
    "This 3-round rookie draft has more rounds than a team has open roster spots: Big Sticks has 1 open spot (2 short). Its extra picks go to the bench, and that team must make room before it can add a player.");
  assert.equal(secondDraftRoomMessage("reserve", 4, [{ team: "A", open: 0, short: 4 }, { team: "B", open: 2, short: 2 }, { team: "C", open: 3, short: 1 }]),
    "This 4-round MiLB draft has more rounds than some teams have open roster spots: A has no open spots (4 short), B has 2 open spots (2 short) and C has 3 open spots (1 short). Their extra picks go to the bench, and each of those teams must make room before it can add a player.");
});

/** A dynasty league with three active spots and one minors spot; T1 holds a full roster, T2 one player. */
async function seed(slots: Record<string, number> = { OF: 2, BN: 1, MiLB: 1 }) {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({ name: "Room", commissionerUserId: "c", teamCount: 2, kind: "dynasty", seasonYear: 2027, inviteCode: `room-${uniq++}`, state: "predraft", settings: { roster: { slots } } }).returning();
  const fr: any[] = [];
  for (let i = 0; i < 2; i++) fr.push((await d.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `room-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning())[0]);
  await d.insert(hostedRosters).values([
    { leagueId: league.id, franchiseId: fr[0].id, playerId: "a1", slot: "OF" }, { leagueId: league.id, franchiseId: fr[0].id, playerId: "a2", slot: "OF" },
    { leagueId: league.id, franchiseId: fr[0].id, playerId: "a3", slot: "bench" }, { leagueId: league.id, franchiseId: fr[0].id, playerId: "a4", slot: "minors" },
    { leagueId: league.id, franchiseId: fr[1].id, playerId: "b1", slot: "OF" },
  ]);
  return { d, league, fr };
}

test("PD5: open spots count the players each team holds, active and minors alike", async () => {
  const { d, league, fr } = await seed();
  const ids = fr.map((f) => f.id);
  assert.deepEqual(await secondDraftRoomShorts(d, league, 2, ids, NOW), [{ franchiseId: fr[0].id, team: "T1", open: 0, short: 2 }], "T2 has 2 active spots and the minors spot open");
  assert.deepEqual((await secondDraftRoomShorts(d, league, 4, ids, NOW)).map((s) => [s.team, s.open, s.short]), [["T1", 0, 4], ["T2", 3, 1]]);
  assert.deepEqual(await secondDraftRoomShorts(d, league, 3, ids, NOW).then((s) => s.map((x) => x.team)), ["T1"]);
  const none = await seed({});
  assert.deepEqual(await secondDraftRoomShorts(none.d, none.league, 9, none.fr.map((f) => f.id), NOW), [], "no roster spots set: no limit to go over");
});

test("PD5: a rookie draft's rounds change answers with the warning and still saves; a startup draft hears nothing", async () => {
  const { d, league, fr } = await seed();
  const order = fr.map((f) => f.id);
  const [rookie] = await d.insert(hostedDrafts).values({ leagueId: league.id, type: "rookie", mode: "slow", rounds: 1, pickClockSeconds: 3600, draftOrder: order, poolFilter: { kind: "fypd" } }).returning();
  const out = await updateDraftSetup(d, rookie.id, { rounds: 2 }, "c", NOW);
  assert.equal(out.draft.rounds, 2, "the save goes through: a warning, never a refusal");
  assert.equal(out.roomWarning, "This 2-round rookie draft has more rounds than a team has open roster spots: T1 has no open spots (2 short). Its extra picks go to the bench, and that team must make room before it can add a player.");
  const same = await updateDraftSetup(d, rookie.id, { rounds: 2 }, "c", NOW);
  assert.equal(same.roomWarning, null, "nothing changed, nothing said");
  assert.equal(await secondDraftRoomWarning(d, { leagueId: league.id, type: "startup", rounds: 9, draftOrder: order }, NOW), null);
  assert.equal(await secondDraftRoomWarning(d, { leagueId: league.id, type: "supplemental", rounds: 9, draftOrder: order }, NOW), null);
  assert.match(String(await secondDraftRoomWarning(d, { leagueId: league.id, type: "reserve", rounds: 4, draftOrder: order }, NOW)), /^This 4-round MiLB draft .*T1 has no open spots \(4 short\) and T2 has 3 open spots \(1 short\)\./);
});

test("PD5: creating a rookie draft answers with the warning and saves the draft as asked", async () => {
  const { d, league, fr } = await seed();
  const ctx = { league: { ...league, state: "predraft" }, franchises: fr, actorUserId: "c" };
  const made = await createDraftForLeague(d, ctx as any, { type: "rookie", rounds: 2, mode: "slow", pickClockSeconds: 3600 });
  assert.equal(made.draft.rounds, 2);
  assert.match(String(made.roomWarning), /^This 2-round rookie draft has more rounds than a team has open roster spots: T1 has no open spots \(2 short\)\./);
  const fine = await createDraftForLeague(d, ctx as any, { type: "supplemental", rounds: 1, mode: "slow", pickClockSeconds: 3600 });
  assert.equal(fine.roomWarning, null, "a supplemental draft is not warned");
});
