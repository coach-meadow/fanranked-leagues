import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues, hostedFranchises } from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { checkDynastyMove, activeRosterCount } from "./dynastyMoves";

const SLOTS = { C: 1, OF: 1, BN: 1, IR: 1, MiLB: 1 }; // three active spots
let uniq = 800;

async function seed(db: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Moves League", commissionerUserId: "commish", teamCount: 2, kind: "dynasty",
    seasonYear: 2027, inviteCode: `mv-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: SLOTS } },
  }).returning();
  const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Movers", userId: "u1", claimToken: `mv-ct-${uniq}`, draftPosition: 1 }).returning();
  const rows = [["p1", "C"], ["p2", "OF"], ["p3", "BN"], ["p4", "IR"]];
  for (const [playerId, slot] of rows) await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: f.id, playerId, slot, acquiredVia: "draft" });
  return { league, franchise: f };
}
const names = async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, `Player ${id}`]));
const nobody = async () => new Set<string>();

test("a full roster refuses an add unless a player goes out with it", async () => {
  const { db } = await createTestDb();
  const { league, franchise } = await seed(db);
  assert.equal(await activeRosterCount(db, league.id, franchise.id), 3);
  const full = await checkDynastyMove(db, league, franchise.id, { add: "p9" }, { names, locked: nobody });
  assert.match(String(full.problem), /roster is full \(3 of 3\)/);
  const swap = await checkDynastyMove(db, league, franchise.id, { add: "p9", drop: "p3" }, { names, locked: nobody });
  assert.equal(swap.problem, null);
  // Dropping a parked player opens no active spot.
  const parked = await checkDynastyMove(db, league, franchise.id, { add: "p9", drop: "p4" }, { names, locked: nobody });
  assert.match(String(parked.problem), /roster is full/);
});

test("a player whose game has started can neither be dropped nor added", async () => {
  const { db } = await createTestDb();
  const { league, franchise } = await seed(db);
  const locked = async (ids: string[]) => new Set(ids.filter((id) => id === "p3" || id === "p9"));
  const dropLocked = await checkDynastyMove(db, league, franchise.id, { drop: "p3" }, { names, locked });
  assert.equal(dropLocked.problem, "Player p3's game has started. Drop him effective tomorrow, or wait for tomorrow.");
  assert.equal(dropLocked.code, "locked");
  const addLocked = await checkDynastyMove(db, league, franchise.id, { add: "p9", drop: "p1" }, { names, locked });
  assert.equal(addLocked.problem, "Player p9's game has started. Adds reopen tomorrow.");
  const fine = await checkDynastyMove(db, league, franchise.id, { add: "p8", drop: "p1" }, { names, locked });
  assert.equal(fine.problem, null);
});

test("the same player and a player not on the roster are refused in words", async () => {
  const { db } = await createTestDb();
  const { league, franchise } = await seed(db);
  const same = await checkDynastyMove(db, league, franchise.id, { add: "p1", drop: "p1" }, { names, locked: nobody });
  assert.equal(same.problem, "That is the same player");
  const missing = await checkDynastyMove(db, league, franchise.id, { drop: "zz" }, { names, locked: nobody });
  assert.equal(missing.problem, "That player is not on your roster");
});

test("an IL replacement spot raises the ceiling by one while a player sits on the IL (hardening plan 3.3)", async () => {
  const { db } = await createTestDb();
  const { league, franchise } = await seed(db);
  const roomy = { ...league, settings: { ...league.settings, rules: { roster: { il: { replacementSpots: 1 } } } } };
  const ok = await checkDynastyMove(db, roomy, franchise.id, { add: "p9" }, { names, locked: nobody });
  assert.equal(ok.problem, null);
  assert.equal(ok.max, 4);
  // Two spots allowed, but only one player is parked, so still one extra.
  const two = { ...league, settings: { ...league.settings, rules: { roster: { il: { replacementSpots: 2 } } } } };
  assert.equal((await checkDynastyMove(db, two, franchise.id, { add: "p9" }, { names, locked: nobody })).max, 4);
});

test("rookie roster rule (Sep 26 2026): an add past the max or a drop under the min is refused", async () => {
  const { db } = await createTestDb();
  const { league, franchise } = await seed(db);
  const ruled = { ...league, settings: { ...league.settings, rules: { roster: { rookies: { min: 1, max: 2 } } } } };
  const rookies = new Set(["p1", "p3", "p9"]); // two on the roster now, one more in the pool
  // Swapping a rookie in for a rookie keeps the count at two.
  assert.equal((await checkDynastyMove(db, ruled, franchise.id, { add: "p9", drop: "p3" }, { names, locked: nobody, rookies })).problem, null);
  // Swapping a rookie in for a veteran would make three.
  assert.match(String((await checkDynastyMove(db, ruled, franchise.id, { add: "p9", drop: "p2" }, { names, locked: nobody, rookies })).problem), /3 rookies; the league allows 2/);
  // Dropping a rookie would leave one against a minimum of two.
  const min2 = { ...league, settings: { ...league.settings, rules: { roster: { rookies: { min: 2, max: 0 } } } } };
  assert.match(String((await checkDynastyMove(db, min2, franchise.id, { drop: "p1" }, { names, locked: nobody, rookies })).problem), /1 rookie; the league requires at least 2/);
  // A team under the minimum (min 3, it holds 2) can still add a rookie, even though 3 is reached only then,
  // and a team under it can make a move that leaves its count alone; min 4 with an add to 3 still moves toward it.
  const min4 = { ...league, settings: { ...league.settings, rules: { roster: { rookies: { min: 4, max: 0 } } } } };
  assert.equal((await checkDynastyMove(db, min4, franchise.id, { add: "p9", drop: "p2" }, { names, locked: nobody, rookies })).problem, null);
  assert.equal((await checkDynastyMove(db, min4, franchise.id, { drop: "p2" }, { names, locked: nobody, rookies })).problem, null);
  // A team over the maximum (max 1, it holds 2) can drop a rookie.
  const max1 = { ...league, settings: { ...league.settings, rules: { roster: { rookies: { min: 0, max: 1 } } } } };
  assert.equal((await checkDynastyMove(db, max1, franchise.id, { drop: "p3" }, { names, locked: nobody, rookies })).problem, null);
  // Rule off: nothing changes.
  assert.equal((await checkDynastyMove(db, league, franchise.id, { add: "p9", drop: "p2" }, { names, locked: nobody, rookies })).problem, null);
});

test("dynasty add and drop show in season, in the offseason and in predraft; other formats keep their own rule", async () => {
  const { dynastyMovesOpen } = await import("./dynastyShell");
  assert.equal(dynastyMovesOpen({ kind: "dynasty", state: "in_season" }), true);
  assert.equal(dynastyMovesOpen({ kind: "dynasty", state: "offseason" }), true);
  assert.equal(dynastyMovesOpen({ kind: null, state: "predraft", settings: { history: { lastRollover: { season: 2026 } } } }), true);
  // A new league waiting on its startup draft has nobody rostered yet: no add and drop before the draft.
  assert.equal(dynastyMovesOpen({ kind: "dynasty", state: "predraft", settings: {} }), false);
  assert.equal(dynastyMovesOpen({ kind: "dynasty", state: "predraft" }), false);
  assert.equal(dynastyMovesOpen({ kind: "dynasty", state: "drafting" }), false);
  assert.equal(dynastyMovesOpen({ kind: "dynasty", state: "setup" }), false);
  assert.equal(dynastyMovesOpen({ kind: "playoff_draft", state: "offseason" }), null);
});
