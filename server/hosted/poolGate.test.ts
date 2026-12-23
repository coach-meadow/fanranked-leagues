/**
 * Player pool gate and sweep:
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { addPlayer } from "./rosterEngine";
import { sweepLeague, type PoolSink } from "./legality";
import { checkPool } from "./poolGate";
import { DraftEngineError } from "./core/errors";

let uniq = 4100;

async function seed(db: any, client: any, pool: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Pool League", commissionerUserId: "commish", teamCount: 2, seasonYear: 2027, inviteCode: `pool-${uniq++}`, state: "in_season",
    settings: { roster: { slots: { C: 1, OF: 3, SP: 2, BN: 5 } }, ...(pool ? { pool } : {}) },
  }).returning();
  const [f1] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: "Yankees Fan", userId: "u1", claimToken: `t-${uniq++}`, draftPosition: 1 }).returning();
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('judge', 'Aaron Judge', 'NYY', ARRAY['OF']), ('ohtani', 'Shohei Ohtani', 'LAD', ARRAY['DH']), ('freeagent', 'Nobody Yet', 'FA', ARRAY['SS']) ON CONFLICT (id) DO NOTHING`);
  return { league, f1 };
}

test("checkPool: inside, outside and a free agent", async () => {
  const { db, client } = await createTestDb();
  const { league } = await seed(db, client, { mode: "al" });
  assert.equal((await checkPool(db, league.settings, "judge")).ok, true);
  const out = await checkPool(db, league.settings, "ohtani");
  assert.equal(out.ok, false);
  assert.equal(out.message, "Shohei Ohtani plays for LAD, outside this league's AL only pool.");
  assert.equal((await checkPool(db, league.settings, "freeagent")).ok, false);
  assert.equal((await checkPool(db, { pool: { mode: "all" } }, "ohtani")).ok, true);
});

test("addPlayer refuses an NL player in an AL league, takes him in an all-MLB league, and lets a commissioner override through with an audit row", async () => {
  const { db, client } = await createTestDb();
  const { league, f1 } = await seed(db, client, { mode: "al" });
  await assert.rejects(addPlayer(db as any, league.id, f1.id, "ohtani", { season: 2026, via: "free_agent" }), (e: any) => e instanceof DraftEngineError && e.code === "outside_pool" && /outside this league's AL only pool/.test(e.message));
  await addPlayer(db as any, league.id, f1.id, "judge", { season: 2026, via: "free_agent" });
  // A commissioner without the override is refused like anyone else.
  await assert.rejects(addPlayer(db as any, league.id, f1.id, "ohtani", { season: 2026, via: "free_agent", byCommissioner: true }), (e: any) => e.code === "outside_pool");
  await addPlayer(db as any, league.id, f1.id, "ohtani", { season: 2026, via: "free_agent", byCommissioner: true, poolOverride: true, actorUserId: "commish" });
  const audit = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "pool_override")));
  assert.equal(audit.length, 1);
  assert.equal((audit[0].payload as any).playerId, "ohtani");
  const rows = await db.select().from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
  assert.deepEqual(rows.map((r) => r.playerId).sort(), ["judge", "ohtani"]);

  const open = await seed(db, client, null);
  await addPlayer(db as any, open.league.id, open.f1.id, "ohtani", { season: 2026, via: "free_agent" });
});

test("sweepLeague: a rostered player outside the pool by the cross-league rule", async () => {
  const { db, client } = await createTestDb();
  const nowMs = Date.parse("2026-06-10T16:00:00Z");
  const roster = async (leagueId: string, franchiseId: string) => {
    await db.insert(hostedRosters).values([{ leagueId, franchiseId, playerId: "judge", slot: "bench", acquiredVia: "commissioner" }, { leagueId, franchiseId, playerId: "ohtani", slot: "bench", acquiredVia: "commissioner" }]);
  };
  // keep: legal, but the first sighting is reported once through the sink.
  const keep = await seed(db, client, { mode: "al", crossLeague: "keep" });
  await roster(keep.league.id, keep.f1.id);
  const sinkKeep: PoolSink = { poolExits: null, newExits: [] };
  const issuesKeep = await sweepLeague(db as any, keep.league, nowMs, sinkKeep);
  assert.equal(issuesKeep.filter((i) => i.code.startsWith("outside_pool")).length, 0);
  assert.deepEqual(sinkKeep.newExits.map((x) => x.playerId), ["ohtani"]);
  assert.deepEqual(sinkKeep.poolExits, { ohtani: "2026-06-10" });

  // immediate: a block on day one.
  const imm = await seed(db, client, { mode: "al", crossLeague: "immediate" });
  await roster(imm.league.id, imm.f1.id);
  const issuesImm = await sweepLeague(db as any, imm.league, nowMs);
  const block = issuesImm.find((i) => i.code === "outside_pool:ohtani");
  assert.ok(block);
  assert.equal(block!.severity, "block");
  assert.equal(block!.text, "Shohei Ohtani plays for LAD, outside the American League; drop him");

  // grace: a warning with days left while the window runs, a block after it, keyed off settings.poolExits.
  const grace = await seed(db, client, { mode: "al", crossLeague: "grace", graceDays: 14 });
  await roster(grace.league.id, grace.f1.id);
  const sinkG: PoolSink = { poolExits: null, newExits: [] };
  const warn = (await sweepLeague(db as any, grace.league, nowMs, sinkG)).find((i) => i.code === "outside_pool:ohtani");
  assert.equal(warn?.severity, "warn");
  assert.equal(warn?.text, "Shohei Ohtani moved to LAD, outside the American League; 14 days to drop him");
  const later = { ...grace.league, settings: { ...(grace.league.settings as any), poolExits: sinkG.poolExits } };
  const still = (await sweepLeague(db as any, later, nowMs + 10 * 86_400_000)).find((i) => i.code === "outside_pool:ohtani");
  assert.equal(still?.severity, "warn");
  assert.match(still?.text ?? "", /4 days to drop him/);
  const expired = (await sweepLeague(db as any, later, nowMs + 14 * 86_400_000)).find((i) => i.code === "outside_pool:ohtani");
  assert.equal(expired?.severity, "block");

  // all of MLB: nothing, and a stale poolExits map is cleared through the sink.
  const open = await seed(db, client, null);
  await roster(open.league.id, open.f1.id);
  const sinkOpen: PoolSink = { poolExits: null, newExits: [] };
  const none = await sweepLeague(db as any, { ...open.league, settings: { ...(open.league.settings as any), poolExits: { ohtani: "2026-01-01" } } }, nowMs, sinkOpen);
  assert.equal(none.filter((i) => i.code.startsWith("outside_pool")).length, 0);
  assert.deepEqual(sinkOpen.poolExits, {});
});
