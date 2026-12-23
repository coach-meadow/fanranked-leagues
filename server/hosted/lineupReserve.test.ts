import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedLineups } from "../../shared/models/hostedRosters";
import { setLineup } from "./rosterEngine";
import { DraftEngineError } from "./core/errors";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2026, 8, 3, 12, 0, 0);
const code = async (p: Promise<any>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

test("weekly lineups take the roster config's reserve keys (IR, MiLB) and the IL alias", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const [league] = await d.insert(hostedLeagues).values({
    name: "Reserve keys", kind: "dynasty", commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: "rk-1", state: "in_season",
    settings: { roster: { slots: { C: 1, OF: 2, BN: 2, IR: 1, MiLB: 1 } } },
  }).returning();
  const [f] = await d.insert(hostedFranchises).values({ leagueId: league.id, name: "A", userId: "u1", claimToken: "rk-a", draftPosition: 1 }).returning();
  const roster = [["c1", "bench"], ["of1", "bench"], ["of2", "bench"], ["hurt", "il"], ["kid", "minors"], ["bn1", "bench"]] as const;
  await d.insert(hostedRosters).values(roster.map(([pid, slot]) => ({ leagueId: league.id, franchiseId: f.id, playerId: pid, slot, acquiredVia: "commissioner" })));
  const positions = (pid: string) => (pid.startsWith("c") ? ["C"] : pid.startsWith("of") ? ["OF"] : ["OF"]);
  const input = { positionsOf: positions, lockAtMs: null as number | null };

  // The keys the roster config uses.
  assert.equal(await code(setLineup(d, league.id, f.id, "W1-2026", { C: ["c1"], OF: ["of1", "of2"], BN: ["bn1"], IR: ["hurt"], MiLB: ["kid"] }, input, NOW)), null);
  // The older IL alias still works and maps to the IR count.
  assert.equal(await code(setLineup(d, league.id, f.id, "W2-2026", { C: ["c1"], OF: ["of1", "of2"], IL: ["hurt"], MiLB: ["kid"] }, input, NOW)), null);
  // Reserve capacity is the IR count, not the MiLB count.
  assert.equal(await code(setLineup(d, league.id, f.id, "W3-2026", { C: ["c1"], IR: ["hurt", "kid"] }, input, NOW)), "slot_overflow");
  // A key the config does not know is still rejected.
  assert.equal(await code(setLineup(d, league.id, f.id, "W4-2026", { DL: ["hurt"] }, input, NOW)), "bad_slot");
  const saved = await d.select().from(hostedLineups).where(eq(hostedLineups.franchiseId, f.id));
  assert.equal(saved.length, 2);
});
