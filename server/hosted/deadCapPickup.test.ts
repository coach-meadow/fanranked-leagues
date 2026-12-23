/**
 * The keeper engine's drop penalty clears on pickup (Ottoneu rule; on in every keeper-engine cap, Oct 8 2026): a
 * kept player dropped this season leaves his share on the cutting team's books until another team picks him up,
 * and an undone pickup puts it back. Traded cap space carries with the receiver in a carryover.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedCapLedger, hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { addPlayer, dropPlayer, tradeCapSpace } from "./rosterEngine";
import { listTransactions, reverseRosterMove } from "./transactions";
import { rolloverSeason } from "./rollover";
import { loadContracts, loadLedger } from "./contracts";
import { hostedCapConfig, buildCapSheet } from "@shared/hosted/contracts";
import { resolveEnforcement, validateEnforcement } from "@shared/hosted/capEnforcement";
import { resetSchemaProbe } from "./schemaProbe";

const SEASON = 2027;
const NOW = Date.UTC(2027, 10, 5, 12, 0, 0);
let uniq = 9300;

const KEPT = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { via: "keeper", round: null, season: 2026, kept: 1, keptTotal: 1, lockedRound: null, at: "2026-03-01T00:00:00Z", source: "lock" }]));

async function seed(db: any, cap: any = {}, keptIds: string[] = []) {
  resetSchemaProbe();
  const [league] = await db.insert(hostedLeagues).values({
    name: "Clear League", commissionerUserId: "c", teamCount: 2, seasonYear: SEASON, inviteCode: `clr-${uniq++}`, state: "in_season",
    settings: { keepers: { count: 3, costType: "salary", salaryCap: { enabled: true, amount: 200, dropPct: 50, ...cap } }, keeperLedger: KEPT(keptIds), roster: { slots: { BN: 5 } } },
  }).returning();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `T${i + 1}`, userId: `u${i + 1}`, claimToken: `clr-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    ids.push(f.id);
  }
  return { league, ids };
}
/** A kept player on a team with his salary row (acquired before his ledger entry, so the entry counts). */
async function keeper(d: any, leagueId: string, franchiseId: string, playerId: string, salary: number) {
  await d.insert(hostedRosters).values({ leagueId, franchiseId, playerId, slot: "bench", acquiredVia: "keeper", acquiredAt: new Date("2026-03-01") });
  await d.insert(hostedContracts).values({ leagueId, franchiseId, playerId, salary: String(salary), years: 1, startSeason: SEASON });
}

const sheetOf = async (db: any, leagueId: string, franchiseId: string, season = SEASON) => {
  const [lg] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return buildCapSheet(franchiseId, await loadContracts(db, leagueId), await loadLedger(db, leagueId), hostedCapConfig(lg.settings, season)!, season);
};

test("settings: the keeper engine clears cut penalties and has no cap loans; the old switches still validate as booleans", () => {
  assert.equal(resolveEnforcement({}).cutPenaltyClears, false, "no cap, nothing to clear");
  const k = { keepers: { costType: "salary", salaryCap: { enabled: true, amount: 200 } } };
  assert.equal(resolveEnforcement(k).cutPenaltyClears, true);
  assert.equal(resolveEnforcement(k).capLoans, false);
  assert.equal(validateEnforcement({ cutPenaltyClears: "yes" }), "cap.enforcement.cutPenaltyClears must be boolean");
  assert.equal(validateEnforcement({ capLoans: 1 }), "cap.enforcement.capLoans must be boolean");
  assert.equal(validateEnforcement({ cutPenaltyClears: true, capLoans: false }), null);
});

test("cut penalty clears when another team picks the player up, and comes back when that add is reversed", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, {}, ["vet"]);
  const [A, B] = ids;
  await keeper(d, league.id, A, "vet", 20);
  const drop = await dropPlayer(d, league.id, A, "vet", SEASON);
  assert.equal(drop.deadCap, 10);
  assert.equal((await sheetOf(d, league.id, A)).deadCap, 10);

  await addPlayer(d, league.id, B, "vet", { salary: 5, season: SEASON });
  const a = await sheetOf(d, league.id, A);
  assert.equal(a.deadCap, 0, "this season's penalty is off A's books");
  const cleared = await d.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.entryType, "dead_cleared")));
  assert.equal(cleared.length, 1);
  assert.equal((cleared[0].ref as any).clearedBy, B);

  // The commissioner undoes B's add: the penalty lands back on A.
  const txs = await listTransactions(d, league.id, {} as any);
  const add = (txs as any[]).find((t) => t.kind === "add" && (t.payload as any).franchiseId === B);
  assert.ok(add, "the add was recorded");
  const rev = await reverseRosterMove(d, add.id, "c", NOW);
  assert.ok(rev.notes.includes("cut penalty back on the cutting team"));
  assert.equal((await sheetOf(d, league.id, A)).deadCap, 10);
});

test("an undone drop puts the contract back with the salary terms it locked at signing", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, {}, ["locked"]);
  await keeper(d, league.id, ids[0], "locked", 20);
  const terms = { type: "terms", kind: "static", raisePct: 15 };
  await d.update(hostedContractsV2).set({ escalator: terms }).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "locked")));
  await dropPlayer(d, league.id, ids[0], "locked", SEASON);
  const drop = ((await listTransactions(d, league.id, {} as any)) as any[]).find((t) => t.kind === "drop");
  assert.deepEqual((drop.payload as any).contract.escalator, terms, "the drop remembers the terms");
  await reverseRosterMove(d, drop.id, "c", NOW);
  const [back] = await d.select().from(hostedContractsV2).where(and(eq(hostedContractsV2.leagueId, league.id), eq(hostedContractsV2.playerId, "locked")));
  assert.deepEqual(back.escalator, terms, "a static deal stays static, not the rules v2 escalator");
});

test("the penalty stays when the cutting team re-adds its own player, and a player who was never kept costs nothing to drop", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, {}, ["p2"]);
  await keeper(d, league.id, ids[0], "p2", 20);
  await dropPlayer(d, league.id, ids[0], "p2", SEASON);
  await addPlayer(d, league.id, ids[0], "p2", { salary: 5, season: SEASON });
  assert.equal((await sheetOf(d, league.id, ids[0])).deadCap, 10, "re-adding your own cut does not clear it");
  await addPlayer(d, league.id, ids[1], "fresh", { salary: 30, season: SEASON });
  assert.deepEqual((await dropPlayer(d, league.id, ids[1], "fresh", SEASON)).deadMoney, {});
});

test("carryover: traded cap space for this season carries with the receiver (no cap loans)", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const { league, ids } = await seed(d, { carryover: { enabled: true, max: null } });
  const [A, B] = ids;
  await d.insert(hostedRosters).values([{ leagueId: league.id, franchiseId: A, playerId: "a", slot: "bench" }, { leagueId: league.id, franchiseId: B, playerId: "b", slot: "bench" }]);
  await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: A, playerId: "a", salary: "150", years: 1, startSeason: SEASON });
  await d.insert(hostedContracts).values({ leagueId: league.id, franchiseId: B, playerId: "b", salary: "150", years: 1, startSeason: SEASON });
  await tradeCapSpace(d, league.id, A, B, 20, SEASON);
  await rolloverSeason(d, league.id, "c", {}, NOW);
  const rows = await d.select().from(hostedCapLedger).where(and(eq(hostedCapLedger.leagueId, league.id), eq(hostedCapLedger.entryType, "adjustment")));
  const carry = Object.fromEntries(rows.map((x: any) => [x.franchiseId, Number(x.amount)]));
  assert.deepEqual([carry[A], carry[B]], [30, 70], "the traded $20 carries with the receiver");
});
