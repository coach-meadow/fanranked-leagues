import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { stepYahooSeason, readThrough, runTeamLogTick, runLeagueTeamLog, loadTeamLogState, loadTeamLogSeason, lazyResolver, type StepContext, type TeamLogDeps, type TeamLogResolver } from "./teamLog";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { TEAM_LOG_KIND, TEAM_LOG_LINES, TEAM_LOG_STATE_SEASON, emptySeason, logIndex, appendDay, computeHolds, type GameRow, type TeamLogState } from "../../shared/hosted/teamLog";

// A fake Yahoo: two teams, the same two players every day; one call per date.
function fakeDeps(calls: string[]): TeamLogDeps {
  return {
    rostersAt: async (_u, _k, date) => { calls.push(date); return [
      { teamKey: "k.t.1", players: [{ playerId: "1", name: "One", positionType: "B", selectedPosition: "OF" }] },
      { teamKey: "k.t.2", players: [{ playerId: "2", name: "Two", positionType: "P", selectedPosition: date.endsWith("2") ? "BN" : "SP" }] },
    ]; },
    gameWeeks: async () => [], teamWeekStats: async () => ({}),
    gameLog: async () => [], sleep: async () => {}, pauseMs: 0,
  };
}

test("stepYahooSeason: stops at the budget and picks up after the last date, never twice", async () => {
  const calls: string[] = [];
  const now = Date.parse("2018-04-20T12:00:00Z");
  const ctx: StepContext = {
    db: { execute: async () => ({ rows: [] }) } as any, league: { id: "L" }, userId: "u", deps: fakeDeps(calls), teamOwner: { "k.t.1": "A" },
    resolver: { resolve: async (_s: number, list: any[]) => new Map(list.map((x: any) => [x.ref, 7])) } as any,
    persist: false, nowMs: now, budget: { left: 3, used: 0 }, relines: { left: 2 },
  };
  const first = await stepYahooSeason(ctx, 2018, "k", null);
  assert.equal(calls.length, 3);
  assert.equal(first.cursor, calls[2]);
  ctx.budget = { left: 5, used: 0 };
  const second = await stepYahooSeason(ctx, 2018, "k", first);
  assert.equal(calls.length, 8);
  assert.equal(new Set(calls).size, 8, "no date read twice");
  assert.equal(second.days, 8);
  assert.deepEqual(second.owners, ["A", "yh:k.t.2"]);
  assert.equal(second.players[0].mlbam, 7);
  assert.equal(second.complete, false);
  assert.ok(second.holds!.length >= 2);
});

test("readThrough: yesterday after the morning, never past the season's end", () => {
  assert.equal(readThrough("2026-09-28", Date.parse("2026-09-27T11:00:00Z")), "2026-09-26");
  assert.equal(readThrough("2026-09-28", Date.parse("2026-09-27T09:00:00Z")), "2026-09-25");
  assert.equal(readThrough("2018-10-01", Date.parse("2026-09-27T11:00:00Z")), "2018-10-01");
});

// ── Settled leagues and the lazy resolver ────────────

const NOW = Date.parse("2026-10-14T12:00:00.000Z");
const TODAY = "2026-10-14";
let db: any, client: any;
let uniq = 0;
/** Every statement the client runs, with its parameters (kinds are parameters). */
let statements: string[] = [];

before(async () => {
  ({ db, client } = await createTestDb({ projections: true }));
  const orig = client.query.bind(client);
  client.query = async (text: string, params?: unknown[], ...rest: any[]) => { statements.push(`${text} ${JSON.stringify(params ?? [])}`); return orig(text, params, ...rest); };
});
beforeEach(() => { resetSchemaProbe(); statements = []; });

/** Deps that fail the test if the run reaches Yahoo or a game log. */
const throwingDeps: TeamLogDeps = {
  rostersAt: async () => { throw new Error("rostersAt"); }, gameWeeks: async () => { throw new Error("gameWeeks"); },
  teamWeekStats: async () => { throw new Error("teamWeekStats"); }, gameLog: async () => { throw new Error("gameLog"); },
  sleep: async () => { throw new Error("sleep"); }, pauseMs: 0,
};

async function yahooLeague(state: Partial<TeamLogState> | null, yahooSeasons: number[] = [2024, 2025]): Promise<any> {
  const n = uniq++;
  const [l] = await db.insert(hostedLeagues).values({ name: `Log ${n}`, commissionerUserId: "c", teamCount: 2, seasonYear: 2026, inviteCode: `tl-${n}-${Math.random().toString(36).slice(2, 8)}`, state: "in_season", settings: { yahooImport: { status: "done", userId: "u1" } } }).returning();
  for (const y of yahooSeasons) await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data) values (${l.id}, ${y}, 'rosters', 'yahoo', ${JSON.stringify({ teams: [{ teamKey: `431.l.${n}.t.1`, players: [] }] })}::jsonb)`);
  if (state) {
    const full: TeamLogState = { v: 1, status: "done", userId: "u1", updatedAt: "2026-10-14T00:00:00.000Z", calls: 0, seasons: {}, ...state };
    await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data) values (${l.id}, ${TEAM_LOG_STATE_SEASON}, ${TEAM_LOG_KIND}, 'fanranked', ${JSON.stringify(full)}::jsonb)`);
  }
  return l;
}
const complete = { due: 180, read: 180, complete: true, source: "yahoo" as const, lines: TEAM_LOG_LINES };
const settledSeasons = { 2024: complete, 2025: complete, 2026: { due: 200, read: 200, complete: false, source: "native" as const, builtOn: TODAY } };
const stateWrites = () => statements.filter((x) => /^\s*insert into hosted_season_history/i.test(x) && x.includes(`"${TEAM_LOG_KIND}"`) && x.includes(`,${TEAM_LOG_STATE_SEASON},`)).length;

test("runTeamLogTick: a settled league is idle; no stints, resolver or Yahoo", async () => {
  const l = await yahooLeague({ seasons: settledSeasons });
  statements = [];
  const r = await runTeamLogTick(db, { only: l.id, nowMs: NOW, deps: throwingDeps });
  assert.deepEqual(r, { leagues: 0, calls: 0, throttled: false, idle: 1 });
  for (const s of statements) assert.doesNotMatch(s, /trade_stints|hosted_roster_history|player_id_map|data->'teams'/, s);
  assert.equal(stateWrites(), 0, "an already-done state with no error is not written");
});

test("runTeamLogTick: a queued state on a settled league is saved once as done", async () => {
  const l = await yahooLeague({ status: "queued", error: "old", seasons: settledSeasons });
  statements = [];
  const r = await runTeamLogTick(db, { only: l.id, nowMs: NOW, deps: throwingDeps });
  assert.deepEqual([r.leagues, r.idle], [0, 1]);
  assert.equal(stateWrites(), 1);
  const s = await loadTeamLogState(db, l.id);
  assert.deepEqual([s?.status, s?.error], ["done", null]);
  statements = [];
  await runTeamLogTick(db, { only: l.id, nowMs: NOW, deps: throwingDeps });
  assert.equal(stateWrites(), 0);
});

test("runTeamLogTick: the league's own season built yesterday still runs", async () => {
  const l = await yahooLeague({ seasons: { ...settledSeasons, 2026: { ...settledSeasons[2026], builtOn: "2026-10-13" } } });
  const r = await runTeamLogTick(db, { only: l.id, nowMs: NOW, deps: throwingDeps });
  assert.deepEqual([r.leagues, r.idle, r.calls], [1, 0, 0]);
  const s = await loadTeamLogState(db, l.id);
  assert.deepEqual([s?.status, s?.error], ["done", null]);
  for (const x of statements) assert.doesNotMatch(x, /player_id_map/, "nobody to resolve: no resolver");
});

test("runTeamLogTick: a complete season added up under an older rule is added up again to its last matchup, from game logs only", async () => {
  const l = await yahooLeague({ seasons: { ...settledSeasons, 2024: { ...complete, lines: 1 } } }, [2024]);
  // 2024: one hitter starts every day Apr 1-5; the league's matchups end Apr 3.
  const row = emptySeason(2024, "yahoo", { start: "2024-04-01", end: "2024-04-05" }, `431.l.${uniq - 1}`, "t");
  const idx = logIndex(row);
  for (const d of ["2024-04-01", "2024-04-02", "2024-04-03", "2024-04-04", "2024-04-05"]) appendDay(row, idx, d, [{ owner: "A", teamKey: `431.l.${uniq - 1}.t.1`, players: [{ ref: "y:1", name: "One", side: "H", slot: "OF", mlbam: 11 }] }]);
  const games: GameRow[] = [{ date: "2024-04-01", stats: { ab: 4, hits: 2 } }, { date: "2024-04-04", stats: { ab: 4, hits: 4, hr: 3 } }];
  row.holds = computeHolds(row, new Map([[0, games]]));
  row.complete = true;
  row.checksum = { teamWeeks: 1, matchedTeamWeeks: 1, cats: 1, matchedCats: 1, samples: [] };
  await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data) values (${l.id}, 2024, ${TEAM_LOG_KIND}, 'fanranked', ${JSON.stringify(row)}::jsonb)`);
  await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data) values (${l.id}, 2024, 'matchups', 'yahoo', ${JSON.stringify({ weeks: [{ week: 1, start: "2024-03-28", end: "2024-03-31" }, { week: 2, start: "2024-04-01", end: "2024-04-03" }] })}::jsonb)`);
  assert.deepEqual(row.holds[0][5], { ab: 8, hits: 6, hr: 3 }, "the old rule counted Apr 4");
  // A game log that never comes: the season keeps its lines and is added up again on a later tick.
  const down: TeamLogDeps = { ...throwingDeps, sleep: async () => {}, gameLog: async () => { throw new Error("statsapi down"); } };
  await runTeamLogTick(db, { only: l.id, nowMs: NOW, deps: down });
  const kept = (await loadTeamLogSeason(db, l.id, 2024))!;
  assert.deepEqual([kept.linesV, kept.holds![0][5]], [undefined, { ab: 8, hits: 6, hr: 3 }]);
  assert.equal((await loadTeamLogState(db, l.id))?.status, "done");
  const logs: string[] = [];
  const deps: TeamLogDeps = { ...throwingDeps, gameLog: async (season, id) => { logs.push(`${season}:${id}`); return games; } };
  const r = await runTeamLogTick(db, { only: l.id, nowMs: NOW, deps });
  assert.deepEqual([r.leagues, r.calls], [1, 0], "no Yahoo calls");
  assert.deepEqual(logs, ["2024:11"]);
  const again = (await loadTeamLogSeason(db, l.id, 2024))!;
  assert.deepEqual([again.linesV, again.scored, again.holds![0][4], again.holds![0][5], again.holds![0][6]], [TEAM_LOG_LINES, { start: "2024-04-01", end: "2024-04-03" }, 3, { ab: 4, hits: 2 }, "1001"]);
  const s = await loadTeamLogState(db, l.id);
  assert.equal(s?.seasons["2024"].lines, TEAM_LOG_LINES);
  // Settled now: the next tick reads nothing.
  const next = await runTeamLogTick(db, { only: l.id, nowMs: NOW, deps: throwingDeps });
  assert.deepEqual([next.leagues, next.idle], [0, 1]);
});

test("lazyResolver: made on the first resolve, once, and its failure surfaces on resolve", async () => {
  let made = 0;
  const real: TeamLogResolver = { resolve: async (_season, list) => new Map(list.map((x) => [x.ref, 7])) };
  const r = lazyResolver(async () => { made++; return real; });
  assert.equal(made, 0);
  const list = [{ ref: "y:1", yahooId: "1", name: "One", side: "H" as const }];
  assert.deepEqual(await r.resolve(2025, list), new Map([["y:1", 7]]));
  await r.resolve(2025, list);
  assert.equal(made, 1);
  const broken = lazyResolver(async () => { throw new Error("no memo"); });
  await assert.rejects(broken.resolve(2025, list), /no memo/);
});

const dialect = new PgDialect();
const lineupReads = () => statements.filter((x) => x.includes("hosted_lineups")).length;

test("runLeagueTeamLog: an own season with nothing to build is checked once a day", async () => {
  const l = await yahooLeague(null, []);
  await runLeagueTeamLog(db, l, { deps: throwingDeps, budget: { left: 10, used: 0 }, nowMs: NOW });
  assert.equal(lineupReads(), 1);
  assert.deepEqual((await loadTeamLogState(db, l.id))?.ownCheckedOn, { season: 2026, on: TODAY });
  statements = [];
  await runLeagueTeamLog(db, l, { deps: throwingDeps, budget: { left: 10, used: 0 }, nowMs: NOW });
  assert.equal(lineupReads(), 0, "not again today");
  statements = [];
  await runLeagueTeamLog(db, l, { deps: throwingDeps, budget: { left: 10, used: 0 }, nowMs: NOW + 86_400_000 });
  assert.equal(lineupReads(), 1, "tomorrow it checks again");
});

test("runLeagueTeamLog: a thrown own-season build is not stamped and tries again next tick", async () => {
  const l = await yahooLeague(null, []);
  const failing = new Proxy(db, { get: (t: any, k) => (k === "execute" ? async (q: any) => { if (dialect.sqlToQuery(q).sql.includes("hosted_lineups")) throw new Error("lineups down"); return t.execute(q); } : t[k]) });
  const logs: string[] = [];
  await runLeagueTeamLog(failing, l, { deps: throwingDeps, budget: { left: 10, used: 0 }, nowMs: NOW, log: (x) => logs.push(x) });
  assert.deepEqual(logs, ["native 2026: lineups down"]);
  assert.equal((await loadTeamLogState(db, l.id))?.ownCheckedOn ?? null, null);
  statements = [];
  await runLeagueTeamLog(db, l, { deps: throwingDeps, budget: { left: 10, used: 0 }, nowMs: NOW });
  assert.equal(lineupReads(), 1, "the next tick builds it again");
});
