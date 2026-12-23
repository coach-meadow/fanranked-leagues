import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import {
  hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftSelections,
} from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts, hostedCapLedger } from "../../shared/models/hostedRosters";
import {
  populateRostersFromDraft, capSummary, tradeCapSpace, addPlayer, dropPlayer,
  setLineup, setKeepers,
} from "./rosterEngine";
import { DraftEngineError } from "./core/errors";
import { and, eq } from "drizzle-orm";

const NOW = Date.UTC(2027, 2, 1, 12, 0, 0);
const SEASON = 2027;
let uniq = 100;

async function seed(db: any, settings: any = {}, teams = 2) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Roster League", commissionerUserId: "c", teamCount: teams,
    seasonYear: SEASON, inviteCode: `ros-${uniq++}`, state: "in_season", settings,
  }).returning();
  const franchises: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await db.insert(hostedFranchises).values({
      leagueId: league.id, name: `R${i + 1}`, userId: `u${i + 1}`,
      claimToken: `ros-ct-${uniq}-${i}`, draftPosition: i + 1,
    }).returning();
    franchises.push(f);
  }
  return { league, franchises };
}

// A keeper-engine team cap: $100, rounds 1 and 2 sign for $5, half a kept player's salary to drop him.
const CAP_SETTINGS = {
  roster: { slots: { C: 1, "1B": 1, OF: 3, UTIL: 1, SP: 2, P: 1, BN: 3, IL: 1, MiLB: 2 } },
  keepers: { count: 2, costType: "salary", salaryCap: { enabled: true, amount: 100, dropPct: 50 }, salarySource: { roundTable: { 1: 5, 2: 5 } } },
  keeperLedger: { "vet-1": { via: "keeper", round: null, season: 2026, kept: 1, keptTotal: 1, lockedRound: null, at: "2026-03-01T00:00:00Z", source: "lock" } },
};

test("populateRostersFromDraft: completed draft seeds rosters (+contracts in cap leagues), idempotent", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, CAP_SETTINGS);
  const [draft] = await db.insert(hostedDrafts).values({
    leagueId: league.id, rounds: 2, pickClockSeconds: 3600, status: "complete",
    draftOrder: franchises.map((f: any) => f.id), completedAt: new Date(NOW),
  }).returning();
  await db.insert(hostedDraftSelections).values([
    { draftId: draft.id, pickNo: 1, round: 1, slotInRound: 1, franchiseId: franchises[0].id, playerId: "pl-1" },
    { draftId: draft.id, pickNo: 2, round: 1, slotInRound: 2, franchiseId: franchises[1].id, playerId: "pl-2" },
    { draftId: draft.id, pickNo: 3, round: 2, slotInRound: 1, franchiseId: franchises[1].id, playerId: "pl-3" },
    { draftId: draft.id, pickNo: 4, round: 2, slotInRound: 2, franchiseId: franchises[0].id, playerId: "pl-4" },
  ]);
  const r1 = await populateRostersFromDraft(db, draft.id);
  assert.deepEqual(r1, { added: 4, total: 4 });
  const again = await populateRostersFromDraft(db, draft.id);
  assert.deepEqual(again, { added: 0, total: 4 });

  const contracts = await db.select().from(hostedContracts);
  assert.equal(contracts.length, 4);
  assert.equal(Number(contracts[0].salary), 5);

  const summary = await capSummary(db, league.id, franchises[0].id, SEASON);
  assert.equal(summary.salaries, 10); // two players at the round table's $5
  assert.equal(summary.room, 90);
});

test("addPlayer: enforces one-owner-per-league and cap room", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, CAP_SETTINGS);
  await addPlayer(db, league.id, franchises[0].id, "star-1", { salary: 60, season: SEASON });
  await assert.rejects(
    addPlayer(db, league.id, franchises[1].id, "star-1", { salary: 1, season: SEASON }),
    (e: DraftEngineError) => e.code === "player_owned",
  );
  // 60 spent of 100; a 50-salary add must fail.
  await assert.rejects(
    addPlayer(db, league.id, franchises[0].id, "star-2", { salary: 50, season: SEASON }),
    (e: DraftEngineError) => e.code === "insufficient_cap",
  );
  await addPlayer(db, league.id, franchises[0].id, "star-3", { salary: 40, season: SEASON });
});

test("dropPlayer: a kept player costs half his salary this season; a player never kept drops free", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, CAP_SETTINGS);
  await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "vet-1", slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2026-03-01") });
  await db.insert(hostedContracts).values({ leagueId: league.id, franchiseId: franchises[0].id, playerId: "vet-1", salary: "20", years: 1, startSeason: SEASON });
  const drop = await dropPlayer(db, league.id, franchises[0].id, "vet-1", SEASON);
  assert.equal(drop.deadCap, 10);
  const summary = await capSummary(db, league.id, franchises[0].id, SEASON);
  assert.equal(summary.salaries, 0);
  assert.equal(summary.deadCap, 10);
  assert.equal(summary.room, 90);
  await addPlayer(db, league.id, franchises[0].id, "new-1", { salary: 20, season: SEASON });
  assert.deepEqual((await dropPlayer(db, league.id, franchises[0].id, "new-1", SEASON)).deadMoney, {});

  await assert.rejects(
    dropPlayer(db, league.id, franchises[0].id, "vet-1", SEASON),
    (e: DraftEngineError) => e.code === "not_rostered",
  );
});

test("setKeepers: a player named more than once is kept once and counts once (security audit, Dec 2026)", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, CAP_SETTINGS);
  for (const pid of ["d-1", "d-2", "d-3"]) await addPlayer(db, league.id, franchises[0].id, pid, { salary: 1, season: SEASON });
  // The league keeps two: the same two named thousands of times is still two.
  const repeated = Array.from({ length: 5000 }, (_, i) => (i % 2 ? "d-1" : "d-2"));
  await setKeepers(db, league.id, franchises[0].id, repeated, NOW + 1000, NOW);
  const rows = await db.select().from(hostedRosters).where(and(eq(hostedRosters.franchiseId, franchises[0].id), eq(hostedRosters.keeper, true)));
  assert.deepEqual(rows.map((r: any) => r.playerId).sort(), ["d-1", "d-2"]);
  // An empty list clears every keeper.
  await setKeepers(db, league.id, franchises[0].id, [], NOW + 1000, NOW);
  assert.equal((await db.select().from(hostedRosters).where(and(eq(hostedRosters.franchiseId, franchises[0].id), eq(hostedRosters.keeper, true)))).length, 0);
});

test("tradeCapSpace (D3): moves room between franchises and refuses overdrafts", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, CAP_SETTINGS);
  await tradeCapSpace(db, league.id, franchises[0].id, franchises[1].id, 30, SEASON, { tradeId: "t1" });
  const giver = await capSummary(db, league.id, franchises[0].id, SEASON);
  const receiver = await capSummary(db, league.id, franchises[1].id, SEASON);
  assert.equal(giver.room, 70);
  assert.equal(receiver.room, 130);
  await assert.rejects(
    tradeCapSpace(db, league.id, franchises[0].id, franchises[1].id, 80, SEASON),
    (e: DraftEngineError) => e.code === "insufficient_cap",
  );
});

test("cap paths are unreachable in non-cap leagues", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, { roster: { slots: { BN: 5 } } });
  await addPlayer(db, league.id, franchises[0].id, "anyone", { season: SEASON });
  const contracts = await db.select().from(hostedContracts);
  assert.equal(contracts.length, 0);
  await assert.rejects(
    capSummary(db, league.id, franchises[0].id, SEASON),
    (e: DraftEngineError) => e.code === "cap_disabled",
  );
  const drop = await dropPlayer(db, league.id, franchises[0].id, "anyone", SEASON);
  assert.equal(drop.deadCap, 0);
});

test("setLineup: slot counts, eligibility, double-slotting, and lock enforcement", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, CAP_SETTINGS);
  for (const pid of ["c-1", "of-1", "of-2", "sp-1", "two-way"]) {
    await addPlayer(db, league.id, franchises[0].id, pid, { salary: 1, season: SEASON });
  }
  const positions: Record<string, string[]> = {
    "c-1": ["C"], "of-1": ["OF"], "of-2": ["OF"], "sp-1": ["SP"], "two-way": ["SP", "OF"],
  };
  const input = { positionsOf: (id: string) => positions[id] ?? [], lockAtMs: NOW + 3600_000 };

  await setLineup(db, league.id, franchises[0].id, "2027-04-01", {
    C: ["c-1"], OF: ["of-1", "of-2"], SP: ["sp-1"], P: ["two-way"],
  }, input, NOW);

  await assert.rejects(
    setLineup(db, league.id, franchises[0].id, "2027-04-01", { C: ["of-1"] }, input, NOW),
    (e: DraftEngineError) => e.code === "ineligible_position",
  );
  await assert.rejects(
    setLineup(db, league.id, franchises[0].id, "2027-04-01", { OF: ["of-1", "of-2", "two-way", "c-1"] }, input, NOW),
    (e: DraftEngineError) => e.code === "slot_overflow",
  );
  await assert.rejects(
    setLineup(db, league.id, franchises[0].id, "2027-04-01", { OF: ["of-1"], UTIL: ["of-1"] }, input, NOW),
    (e: DraftEngineError) => e.code === "player_double_slotted",
  );
  await assert.rejects(
    setLineup(db, league.id, franchises[0].id, "2027-04-01", { C: ["c-1"] }, input, NOW + 2 * 3600_000),
    (e: DraftEngineError) => e.code === "lineup_locked",
  );
});

test("setKeepers: max count, roster membership, deadline; re-set replaces", async () => {
  const { db } = await createTestDb();
  const { league, franchises } = await seed(db, CAP_SETTINGS);
  for (const pid of ["k-1", "k-2", "k-3"]) {
    await addPlayer(db, league.id, franchises[0].id, pid, { salary: 1, season: SEASON });
  }
  await setKeepers(db, league.id, franchises[0].id, ["k-1", "k-2"], NOW + 1000, NOW);
  let rows = await db.select().from(hostedRosters).where(and(
    eq(hostedRosters.franchiseId, franchises[0].id), eq(hostedRosters.keeper, true),
  ));
  assert.deepEqual(rows.map((r: any) => r.playerId).sort(), ["k-1", "k-2"]);

  await setKeepers(db, league.id, franchises[0].id, ["k-3"], NOW + 1000, NOW);
  rows = await db.select().from(hostedRosters).where(and(
    eq(hostedRosters.franchiseId, franchises[0].id), eq(hostedRosters.keeper, true),
  ));
  assert.deepEqual(rows.map((r: any) => r.playerId), ["k-3"]);

  await assert.rejects(
    setKeepers(db, league.id, franchises[0].id, ["k-1", "k-2", "k-3"], NOW + 1000, NOW),
    (e: DraftEngineError) => e.code === "too_many_keepers",
  );
  await assert.rejects(
    setKeepers(db, league.id, franchises[0].id, ["k-1"], NOW - 1000, NOW),
    (e: DraftEngineError) => e.code === "keeper_deadline",
  );
  await assert.rejects(
    setKeepers(db, league.id, franchises[0].id, ["ghost"], NOW + 1000, NOW),
    (e: DraftEngineError) => e.code === "not_rostered",
  );
});
