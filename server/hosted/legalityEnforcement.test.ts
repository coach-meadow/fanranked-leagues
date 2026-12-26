import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { eq } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { addPlayer } from "./rosterEngine";
import { generateSchedule, scoreWeek } from "./seasonEngine";
import { appendStatEvents } from "./scoring/ledger";
import { assertLegalForMove, runLegalitySweep, sweepLeague } from "./legality";
import {
  resolveLegalityEnforcement, enforcementFor, markDay, zeroDays, penaltyTotal, rangesSkipping,
  blockingKinds, moveFixes, normalizeEnforcementPatch, LEGALITY_LOCK_BY, sweepLockAllows,
} from "@shared/hosted/legalityEnforcement";

test("enforcement defaults to notify, the reserve spot problems to block moves, and allowIllegal off", () => {
  const e = resolveLegalityEnforcement({});
  assert.equal(e.allowIllegal, false);
  const reserve = new Set(["il_healthy", "minors_graduated", "na_ineligible", "taxi_ineligible"]);
  for (const [k, m] of Object.entries(e.modes)) assert.equal(m, reserve.has(k) ? "block_moves" : "notify", k);
  assert.equal(enforcementFor({}, "roster_over"), "notify");
  assert.equal(enforcementFor({ legality: { enforcement: { il_healthy: "zero_lineup" } } }, "il_healthy:123"), "zero_lineup");
  assert.equal(enforcementFor({ legality: { enforcement: { roster_over: "bogus" } } }, "roster_over"), "notify");
});

test("patch validation refuses unknown kinds, modes and penalties", () => {
  assert.ok("error" in normalizeEnforcementPatch({ enforcement: { nope: "notify" } }));
  assert.ok("error" in normalizeEnforcementPatch({ enforcement: { roster_over: "explode" } }));
  assert.ok("error" in normalizeEnforcementPatch({ penaltyPoints: 0 }));
  const ok = normalizeEnforcementPatch({ enforcement: { roster_over: "block_moves" }, allowIllegal: true, penaltyPoints: 3 });
  assert.ok("value" in ok);
  if ("value" in ok) assert.deepEqual(ok.value, { enforcement: { roster_over: "block_moves" }, allowIllegal: true, penaltyPoints: 3 });
});

test("markDay writes zero and penalty marks, prunes old days and replaces today", () => {
  const settings = { legality: { enforcement: { roster_over: "zero_lineup", cap_over: "points_penalty" }, penaltyPoints: 4 } };
  const marks = markDay({ "2020-01-01": { x: { zero: true } }, "2026-07-10": { a: { zero: true } } }, settings, "2026-07-10", [
    { franchiseId: "a", code: "cap_over" }, { franchiseId: "b", code: "roster_over" }, { franchiseId: "c", code: "moves_week" },
  ]);
  assert.equal(marks["2020-01-01"], undefined);
  assert.deepEqual(marks["2026-07-10"], { a: { penalty: 4 }, b: { zero: true } });
  const s2 = { legality: { ...settings.legality, marks: { ...marks, "2026-07-11": { a: { penalty: 4 } } } } };
  assert.deepEqual(zeroDays(s2, "b", "2026-07-01", "2026-07-31"), ["2026-07-10"]);
  assert.deepEqual(penaltyTotal(s2, "a", "2026-07-01", "2026-07-31"), { points: 8, days: 2 });
});

test("rangesSkipping splits a window around skipped days", () => {
  assert.deepEqual(rangesSkipping("2026-07-06", "2026-07-12", ["2026-07-08", "2026-07-09"]), [{ from: "2026-07-06", to: "2026-07-07" }, { from: "2026-07-10", to: "2026-07-12" }]);
  assert.deepEqual(rangesSkipping("2026-07-06", "2026-07-07", ["2026-07-06", "2026-07-07"]), []);
});

test("block_moves: only a move that sheds players fixes a roster-limit block", () => {
  const settings = { legality: { enforcement: { roster_over: "block_moves", rookies_min: "block_moves" } } };
  assert.deepEqual(blockingKinds(settings, [{ code: "roster_over" }, { code: "cap_floor" }]), ["roster_over"]);
  assert.equal(moveFixes(["roster_over"], -1), true);
  assert.equal(moveFixes(["roster_over"], 0), false);
  assert.equal(moveFixes(["roster_over", "rookies_min"], -1), false);
  assert.equal(moveFixes([], 1), true);
});

const JULY = Date.parse("2026-07-15T16:00:00Z");
let uniq = 7100;

async function overLimitLeague(db: any, legality: any, slots = true) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Enforce", commissionerUserId: "commish", teamCount: 2, seasonYear: 2026, inviteCode: `enf-${uniq++}`, state: "in_season",
    settings: { scoring: { format: "h2h_points", weights: { HR: 1 } }, ...(slots ? { roster: { slots: { UTIL: 1 } } } : {}), legality },
  }).returning();
  const fs: any[] = [];
  for (let i = 0; i < 2; i++) {
    const [f] = await db.insert(hostedFranchises).values({ leagueId: league.id, name: `E${i + 1}`, userId: `eu${i}`, claimToken: `enf-ct-${uniq}-${i}`, draftPosition: i + 1 }).returning();
    fs.push(f);
  }
  // Team 1 carries two active players against a limit of one.
  await addPlayer(db, league.id, fs[0].id, `enf-${uniq}-a1`, { season: 2026, via: "draft" });
  await addPlayer(db, league.id, fs[0].id, `enf-${uniq}-a2`, { season: 2026, via: "draft" });
  await addPlayer(db, league.id, fs[1].id, `enf-${uniq}-b1`, { season: 2026, via: "draft" });
  return { league, fs, tag: uniq };
}

test("block_moves refuses an add for an illegal team and lets a legal one through", async () => {
  const { db } = await createTestDb();
  const { league, fs } = await overLimitLeague(db, { enforcement: { roster_over: "block_moves" } });
  const issues = await sweepLeague(db, league, JULY);
  assert.ok(issues.some((i) => i.franchiseId === fs[0].id && i.code === "roster_over"));
  const settings = { ...league.settings, legality: { ...league.settings.legality, issues } };
  await db.update(hostedLeagues).set({ settings }).where(eq(hostedLeagues.id, league.id));
  await assert.rejects(assertLegalForMove(db, { id: league.id, settings }, fs[0].id, 1, JULY), (e: any) => e.code === "illegal_roster");
  await assertLegalForMove(db, { id: league.id, settings }, fs[0].id, -1, JULY);
  await assertLegalForMove(db, { id: league.id, settings }, fs[1].id, 1, JULY);
});

test("lock_team: the sweep locks an illegal team, keeps the rest of settings, and marks the day", async () => {
  const { db } = await createTestDb();
  const { league, fs } = await overLimitLeague(db, { enforcement: { roster_over: "lock_team" }, allowIllegal: true });
  // The sweep only visits live leagues; call it and read the league back.
  await runLegalitySweep(db, JULY);
  const [after]: any[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.ok(after.settings?.legality?.at, "the sweep visited the league");
  assert.equal(after.settings.legality.enforcement.roster_over, "lock_team");
  assert.equal(after.settings.legality.allowIllegal, true);
  assert.equal(after.settings.teamLocks?.[fs[0].id]?.by, LEGALITY_LOCK_BY);
  assert.equal(after.settings.teamLocks?.[fs[1].id], undefined);
});

test("zero_lineup and points_penalty marks change a points week", async () => {
  const { db } = await createTestDb();
  const { league, fs, tag } = await overLimitLeague(db, { enforcement: {} }, false);
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2026-07-06", endsOn: "2026-07-12" }]);
  await appendStatEvents(db, [
    { sourceEventKey: `z:${tag}:a1`, gameDate: "2026-07-07", playerId: `enf-${tag}-a1`, stat: "HR", value: 3 },
    { sourceEventKey: `z:${tag}:a1b`, gameDate: "2026-07-09", playerId: `enf-${tag}-a1`, stat: "HR", value: 2 },
    { sourceEventKey: `z:${tag}:b1`, gameDate: "2026-07-08", playerId: `enf-${tag}-b1`, stat: "HR", value: 4 },
  ]);
  const read = async () => {
    const [m]: any[] = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
    const aIsA = m.franchiseA === fs[0].id;
    return { mine: aIsA ? m.result.a : m.result.b, theirs: aIsA ? m.result.b : m.result.a, pen: m.result.penalties };
  };
  await scoreWeek(db, league.id, 1);
  assert.deepEqual((({ mine, theirs }) => ({ mine, theirs }))(await read()), { mine: 5, theirs: 4 });
  // Team 1 zeroed on Jul 7 and docked 1.5 on Jul 9.
  const marks = { "2026-07-07": { [fs[0].id]: { zero: true } }, "2026-07-09": { [fs[0].id]: { penalty: 1.5 } } };
  await db.update(hostedLeagues).set({ settings: { ...league.settings, legality: { marks } } }).where(eq(hostedLeagues.id, league.id));
  await scoreWeek(db, league.id, 1);
  const r = await read();
  assert.equal(r.mine, 0.5);
  assert.equal(r.theirs, 4);
});

test("C4: a penalty-adjusted points score is stored to the cent", async () => {
  const { db } = await createTestDb();
  const { league, fs, tag } = await overLimitLeague(db, { enforcement: {} }, false);
  await generateSchedule(db, league.id, [{ week: 1, startsOn: "2026-07-06", endsOn: "2026-07-12" }]);
  await appendStatEvents(db, [
    { sourceEventKey: `c4:${tag}:a1`, gameDate: "2026-07-07", playerId: `enf-${tag}-a1`, stat: "HR", value: 5 },
    { sourceEventKey: `c4:${tag}:b1`, gameDate: "2026-07-08", playerId: `enf-${tag}-b1`, stat: "HR", value: 4 },
  ]);
  // 5 HR at 0.23 is 1.15; docked 0.1 that is 1.0499999999999998 unrounded.
  const marks = { "2026-07-08": { [fs[0].id]: { penalty: 0.1 } } };
  await db.update(hostedLeagues).set({ settings: { ...league.settings, scoring: { format: "h2h_points", weights: { HR: 0.23 } }, legality: { marks } } }).where(eq(hostedLeagues.id, league.id));
  await scoreWeek(db, league.id, 1);
  const [m]: any[] = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  assert.equal(m.franchiseA === fs[0].id ? m.result.a : m.result.b, 1.05);
});

test("a sweep lock leaves the fixes open but not free-agent adds", () => {
  const base = "/api/hosted/leagues/L1";
  assert.equal(sweepLockAllows(`${base}/roster/drop`, {}), true);
  assert.equal(sweepLockAllows(`${base}/roster/park`, {}), true);
  assert.equal(sweepLockAllows(`${base}/fun/roster/slot`, {}), true);
  assert.equal(sweepLockAllows(`${base}/fun/roster/move`, { drop: "p1" }), true);
  assert.equal(sweepLockAllows(`${base}/fun/roster/move`, { add: "p9" }), false, "an add is not a fix");
  assert.equal(sweepLockAllows(`${base}/fun/roster/move`, { add: "p9", drop: "p1" }), false);
  assert.equal(sweepLockAllows(`${base}/trades`, {}), false);
  // RS-03: the lineup tools only move players between the team's own spots, as the slot move does.
  for (const tool of ["start-active", "optimize", "copy-forward"]) assert.equal(sweepLockAllows(`${base}/fun/roster/${tool}`, {}), true, tool);
});

test("sweeps racing on several instances tell each manager once and post one chat line", async () => {
  const { db } = await createTestDb();
  const { league, fs } = await overLimitLeague(db, { enforcement: {} });
  // Prod runs the 06:10 cron on every instance; three sweeps start together, a fourth follows later that day.
  await Promise.all([runLegalitySweep(db, JULY), runLegalitySweep(db, JULY + 5), runLegalitySweep(db, JULY + 9)]);
  await runLegalitySweep(db, JULY + 3_600_000);
  const notes: any[] = await db.select().from(hostedNotifications).where(eq(hostedNotifications.leagueId, league.id));
  assert.equal(notes.filter((n) => n.type === "legality_issue").length, 1);
  assert.equal(notes[0].userId, fs[0].userId);
  const chat: any[] = await db.select().from(hostedLeagueChat).where(eq(hostedLeagueChat.leagueId, league.id));
  assert.equal(chat.filter((c) => String(c.body).startsWith("Roster check:")).length, 1);
  const [after]: any[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.equal(after.settings.legality.claims?.[`notice:${fs[0].id}`], "2026-07-15");
  assert.equal(after.settings.legality.notifiedOn?.[fs[0].id], "2026-07-15");
  assert.ok(after.settings.legality.issues.some((i: any) => i.code === "roster_over"), "the issues still refresh on every run");
});

test("the sweep keeps settings saved while it runs (settings audit, Sep 28 2026)", async () => {
  const { db } = await createTestDb();
  const { league, fs } = await overLimitLeague(db, { enforcement: { roster_over: "lock_team" } });
  // The sweep reads every live league up front. Right after that read, a commissioner saves settings:
  // a new can't-drop entry, a changed enforcement mode, and a lock of his own on team 2.
  let fired = false;
  const racing: any = new Proxy(db, {
    get(target: any, prop) {
      if (prop === "select" && !fired) {
        fired = true;
        return (...args: any[]) => ({
          from: (tbl: any) => ({
            where: async (cond: any) => {
              const rows = await target.select(...args).from(tbl).where(cond);
              const [cur]: any[] = await target.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
              const s = cur.settings;
              await target.update(hostedLeagues).set({ settings: { ...s, cantDrop: { list: [{ playerId: "p-keep" }] }, legality: { ...s.legality, enforcement: { roster_over: "lock_team", il_healthy: "block_moves" } }, teamLocks: { [fs[1].id]: { at: "2026-07-15T00:00:00Z", by: "commish", note: "Commissioner lock" } } } }).where(eq(hostedLeagues.id, league.id));
              return rows;
            },
          }),
        });
      }
      const v = target[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  await runLegalitySweep(racing, JULY);
  assert.ok(fired);
  const [after]: any[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  assert.deepEqual(after.settings.cantDrop, { list: [{ playerId: "p-keep" }] }, "the mid-sweep save survives");
  assert.equal(after.settings.legality.enforcement.il_healthy, "block_moves", "the commissioner's enforcement change survives");
  assert.ok(after.settings.legality.issues.some((i: any) => i.code === "roster_over"), "the sweep's result is stored");
  assert.equal(after.settings.teamLocks?.[fs[0].id]?.by, LEGALITY_LOCK_BY, "the sweep's own lock lands");
  assert.equal(after.settings.teamLocks?.[fs[1].id]?.by, "commish", "the commissioner's lock stays");
});
