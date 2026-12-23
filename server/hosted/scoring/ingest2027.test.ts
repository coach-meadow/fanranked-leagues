/**
 * The 2027 gate. A game before 2027 maps to exactly the keys it always did, and no play-by-play is fetched for
 * it; a 2027 game adds the extended fields and the game feats. The global fetch is stubbed.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { boxscoreToEvents, createStatsapiAdapter, asDayFetch } from "./ingest";
import { gameSeason, wantsPlayByPlay } from "./ingestRules";

// A statsapi player blob with every field the 2027 ingest reads (a two-way line so all three sections show).
const BATTING = { runs: 1, doubles: 1, triples: 1, homeRuns: 1, strikeOuts: 0, baseOnBalls: 0, hits: 4, atBats: 5, rbi: 4, plateAppearances: 5, leftOnBase: 1, groundOuts: 1, airOuts: 0, pickoffs: 1, stolenBases: 0, caughtStealing: 0 };
const FIELDING = { assists: 1, putOuts: 2, errors: 0, chances: 3, caughtStealing: 1, passedBall: 1, stolenBases: 2, pickoffs: 0 };
const PITCHING = { gamesPitched: 1, gamesStarted: 0, outs: 3, wins: 1, hits: 0, baseOnBalls: 0, strikeOuts: 2, battersFaced: 4, numberOfPitches: 15, strikes: 10, atBats: 4, inheritedRunners: 2, inheritedRunnersScored: 1, stolenBases: 1, caughtStealing: 1, pickoffs: 1, groundOuts: 1, airOuts: 0 };

/** Exactly what this blob produced before Oct 5 2026 (and still does for a game before 2027). */
const LEGACY_KEYS = ["2B", "3B", "A", "AB", "G_P", "H", "HR", "K_P", "LOB", "OUTS", "PA", "PC", "PO", "R", "RBI", "TBF", "W"];

const statsOf = (ev: { stat: string }[]) => ev.map((e) => e.stat).sort();

test("boxscoreToEvents: without the 2027 flag the keys are exactly the old ones, whatever the blob carries", () => {
  assert.deepEqual(statsOf(boxscoreToEvents(1, "2026-10-04", "p", BATTING as any, PITCHING as any, FIELDING as any)), LEGACY_KEYS);
  assert.deepEqual(statsOf(boxscoreToEvents(1, "2026-10-04", "p", BATTING as any, PITCHING as any, FIELDING as any, { extended: false, playFeats: { GSH: 1 } })), LEGACY_KEYS);
});

test("boxscoreToEvents: a 2027 game adds the extended fields and the game feats", () => {
  const ev = boxscoreToEvents(9, "2027-04-02", "p", BATTING as any, PITCHING as any, FIELDING as any, { extended: true, playFeats: { GSH: 1, WOH: 1 } });
  const by = Object.fromEntries(ev.map((e) => [e.stat, e.value]));
  assert.deepEqual(
    { GO_B: by.GO_B, AO_B: by.AO_B, PKO_B: by.PKO_B, CH: by.CH, CS_C: by.CS_C, SB_C: by.SB_C, PB: by.PB },
    { GO_B: 1, AO_B: undefined, PKO_B: 1, CH: 3, CS_C: 1, SB_C: 2, PB: 1 },
  );
  assert.deepEqual(
    { IR: by.IR, IRS: by.IRS, SB_P: by.SB_P, CS_P: by.CS_P, PKO_P: by.PKO_P, GO_P: by.GO_P, AO_P: by.AO_P, STR: by.STR, AB_P: by.AB_P },
    { IR: 2, IRS: 1, SB_P: 1, CS_P: 1, PKO_P: 1, GO_P: 1, AO_P: undefined, STR: 10, AB_P: 4 },
  );
  // Feats: 4 hits with a single, double, triple and homer; a relief win; the play-by-play's slam and walk-off.
  assert.deepEqual({ MHG: by.MHG, CYC: by.CYC, RW: by.RW, GSH: by.GSH, WOH: by.WOH, NH: by.NH, PG: by.PG }, { MHG: 1, CYC: 1, RW: 1, GSH: 1, WOH: 1, NH: undefined, PG: undefined });
  for (const k of LEGACY_KEYS) assert.ok(k in by, `${k} still recorded`);
  assert.ok(ev.every((e) => e.sourceEventKey === `9:p:${e.stat}`));
});

test("boxscoreToEvents: doubles and triples allowed are kept from 2027, the parts of Total Bases Allowed", () => {
  const line = { gamesPitched: 1, gamesStarted: 1, outs: 18, hits: 6, doubles: 2, triples: 1, homeRuns: 1, earnedRuns: 3, battersFaced: 26 };
  const by = (ev: { stat: string; value: number }[]) => Object.fromEntries(ev.map((e) => [e.stat, e.value]));
  const now = by(boxscoreToEvents(9, "2027-04-02", "p", undefined, line as any, undefined, { extended: true }));
  assert.deepEqual({ H_P: now.H_P, "2B_P": now["2B_P"], "3B_P": now["3B_P"], HR_P: now.HR_P }, { H_P: 6, "2B_P": 2, "3B_P": 1, HR_P: 1 });
  const before = by(boxscoreToEvents(1, "2026-10-04", "p", undefined, line as any, undefined));
  assert.deepEqual([before["2B_P"], before["3B_P"]], [undefined, undefined]);
});

test("boxscoreToEvents: a catcher's steals against are kept from 2027, and the play-by-play's double plays go to the pitcher's record", () => {
  const catcher = { putOuts: 8, caughtStealing: 1, stolenBases: 2 };
  const by = (ev: { stat: string; value: number; playerId: string }[]) => Object.fromEntries(ev.map((e) => [e.stat, [e.value, e.playerId]]));
  const now = by(boxscoreToEvents(9, "2027-04-02", "c", undefined, undefined, catcher as any, { extended: true }));
  assert.deepEqual([now.CS_C, now.SB_C], [[1, "c"], [2, "c"]]);
  assert.equal(by(boxscoreToEvents(1, "2026-10-04", "c", undefined, undefined, catcher as any)).SB_C, undefined);
  // A two-way player: his double plays induced land on the pitcher record.
  const twoWay = by(boxscoreToEvents(9, "2027-04-02", { hitter: "h", pitcher: "p" }, BATTING as any, PITCHING as any, undefined, { extended: true, playFeats: { GIDP_P: 2 } }));
  assert.deepEqual(twoWay.GIDP_P, [2, "p"]);
});

test("ingest rules: season of a schedule row, and which games get a play-by-play", () => {
  assert.equal(gameSeason({ season: "2026" }, "2026-10-04"), 2026);
  assert.equal(gameSeason({ season: "2027" }, "2027-03-26"), 2027);
  assert.equal(gameSeason({}, "2027-03-26"), 2027);
  assert.equal(wantsPlayByPlay({ detailedState: "Final" }), true);
  assert.equal(wantsPlayByPlay({ detailedState: "Completed Early: Rain" }), true);
  assert.equal(wantsPlayByPlay({ detailedState: "In Progress" }), false);
  assert.equal(wantsPlayByPlay({ detailedState: "Suspended: Rain" }), false);
});

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const player = (id: number) => ({ person: { id, fullName: `P${id}` }, stats: { batting: BATTING, pitching: {}, fielding: FIELDING } });
const boxFor = (id: number) => ({ teams: { home: { team: { abbreviation: "NYY" }, players: { [`ID${id}`]: player(id) } }, away: { team: { abbreviation: "BOS" }, players: {} } } });
const PBP = { allPlays: [
  { result: { eventType: "home_run", rbi: 4, awayScore: 0, homeScore: 4 }, about: { inning: 1, halfInning: "bottom", isComplete: true }, matchup: { batter: { id: 200 } } },
  { result: { eventType: "grounded_into_double_play", rbi: 0, awayScore: 0, homeScore: 4 }, about: { inning: 2, halfInning: "top", isComplete: true }, matchup: { batter: { id: 300 }, pitcher: { id: 200 } } },
  { result: { eventType: "strikeout", rbi: 0, awayScore: 5, homeScore: 4 }, about: { inning: 9, halfInning: "top", isComplete: true }, matchup: { batter: { id: 300 } } },
  { result: { eventType: "double", rbi: 2, awayScore: 5, homeScore: 6 }, about: { inning: 9, halfInning: "bottom", isComplete: true }, matchup: { batter: { id: 200 } } },
] };

function stub(calls: string[], opts: { pbpFails?: boolean } = {}) {
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("/schedule?")) {
      return { json: async () => ({ dates: [{ games: [
        { gamePk: 100, season: "2026", status: { detailedState: "Final" } },
        { gamePk: 200, season: "2027", status: { detailedState: "Final" } },
        { gamePk: 300, season: "2027", status: { detailedState: "In Progress" } },
      ] }] }) } as any;
    }
    const pbp = /\/game\/(\d+)\/playByPlay/.exec(u);
    if (pbp) { if (opts.pbpFails) throw new Error("timed out"); return { json: async () => PBP } as any; }
    const pk = Number(/\/game\/(\d+)\/boxscore/.exec(u)?.[1]);
    return { json: async () => boxFor(pk) } as any;
  }) as any;
}

const resolve = (m: number) => `m${m}`;

test("adapter: a 2026 game keeps its old keys and never loads a play-by-play; a final 2027 game gets the feats", async () => {
  const calls: string[] = [];
  stub(calls);
  const adapter = createStatsapiAdapter(resolve);
  const r = asDayFetch(await adapter.fetchDayEvents("2026-10-04"));
  const of = (pk: number) => r.events.filter((e) => e.gamePk === pk).map((e) => e.stat).sort();
  // Game 100 (2026): the same keys the box score always gave, no extended field, no feat.
  assert.deepEqual(of(100), ["2B", "3B", "A", "AB", "H", "HR", "LOB", "PA", "PO", "R", "RBI"]);
  assert.ok(!calls.some((c) => c.includes("/game/100/playByPlay")), "no play-by-play for a 2026 game");
  // Game 200 (2027, final): extended fields, line feats and the play-by-play's grand slam and walk-off.
  for (const k of ["GO_B", "PKO_B", "CH", "CS_C", "SB_C", "PB", "MHG", "CYC", "GSH", "WOH", "GIDP_P"]) assert.ok(of(200).includes(k), `200 has ${k}`);
  // Game 300 (2027, live): extended fields and line feats, but no play-by-play until it is final.
  assert.ok(of(300).includes("GO_B") && of(300).includes("MHG"));
  assert.ok(!of(300).includes("WOH") && !calls.some((c) => c.includes("/game/300/playByPlay")));
  assert.deepEqual(r.failedGames, []);
  // The 2026 game's extended stats were not read, so the sync leaves any backfilled row of them alone.
  assert.ok(r.unreadStats?.includes("STR") && r.unreadStats.includes("GSH") && !r.unreadStats.includes("H"));
  // A final game's play-by-play is read once.
  await adapter.fetchDayEvents("2026-10-04");
  assert.equal(calls.filter((c) => c.includes("/game/200/playByPlay")).length, 1);
});

test("adapter: a play-by-play that fails fails its game for the run, so the sync cannot zero a feat", async () => {
  const calls: string[] = [];
  stub(calls, { pbpFails: true });
  const realWarn = console.warn;
  console.warn = () => {};
  try {
    const r = asDayFetch(await createStatsapiAdapter(resolve).fetchDayEvents("2027-06-01"));
    assert.deepEqual(r.failedGames, [200]);
    assert.equal(r.events.filter((e) => e.gamePk === 200).length, 0);
    assert.ok(r.events.some((e) => e.gamePk === 100));
  } finally { console.warn = realWarn; }
});

test("adapter: extendedFrom 2026 (the 2026 backfill) reads a 2026 game's extended fields and play-by-play too", async () => {
  const calls: string[] = [];
  stub(calls);
  const r = asDayFetch(await createStatsapiAdapter(resolve, { extendedFrom: 2026 }).fetchDayEvents("2026-10-04"));
  const of100 = r.events.filter((e) => e.gamePk === 100).map((e) => e.stat);
  for (const k of ["GO_B", "PKO_B", "CH", "MHG", "CYC"]) assert.ok(of100.includes(k), `100 has ${k}`);
  assert.ok(calls.some((c) => c.includes("/game/100/playByPlay")));
  assert.equal(r.unreadStats, undefined, "every game read in full");
  // The live sync passes no option, and a 2025 game stays below the backfill's season.
  const calls2: string[] = [];
  stub(calls2);
  await createStatsapiAdapter(resolve, { extendedFrom: 2027 }).fetchDayEvents("2026-10-04");
  assert.ok(!calls2.some((c) => c.includes("/game/100/playByPlay")));
});
