/**
 * Replay finding F5: Ohtani's two records (DH and SP) share MLBAM 660271, and the stat feeds' id map
 * kept whichever row the players query returned last, so a whole game (bat and arm) landed on one record and flipped
 * between records across map refreshes. The resolver now routes by side: batting, fielding and home runs to the
 * hitter record, pitching to the pitcher record. The global fetch is stubbed; nothing reaches statsapi or Savant.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { boxscoreToEvents, createStatsapiAdapter, mlbamResolver, statSide, asDayFetch } from "./ingest";
import { homeRunEventsFromRows, presentBatters, createStatcastAdapter, STATCAST_STATS } from "./statcastAdapter";
import { loadMlbamResolver, mlbamIdMap, syncDay, statsapiLedgerFeed, resetStatSyncCache } from "./statSync";
import { appendStatEvents, playerTotals } from "./ledger";
import { TWO_WAY_PLAYERS } from "../../../shared/baseball/twoWayPlayers";
import { STAT_BY_KEY } from "../../../shared/hosted/statCatalog";
import { resetUnmappedPlayers } from "./unmappedPlayers";

const OHTANI = TWO_WAY_PLAYERS[0];
const DH = OHTANI.hitterId;
const SP = OHTANI.pitcherId;
const MLBAM = Number(OHTANI.mlbamId);

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; resetUnmappedPlayers(); resetStatSyncCache(); });

// A start where he also hits (the two-way rule): his statsapi player blob carries batting, pitching and fielding.
const BAT = { atBats: 4, hits: 2, homeRuns: 1, runs: 1, rbi: 2, baseOnBalls: 1, strikeOuts: 1, plateAppearances: 5, leftOnBase: 1 };
const PITCH = { outs: 18, inningsPitched: "6.0", earnedRuns: 1, strikeOuts: 9, baseOnBalls: 2, hits: 4, wins: 1, gamesPitched: 1, gamesStarted: 1, battersFaced: 23, numberOfPitches: 92, runs: 1 };
const FIELD = { putOuts: 1, assists: 1 };
const BAT_KEYS = ["AB", "H", "HR", "R", "RBI", "BB", "K_B", "PA", "LOB"];
const PITCH_KEYS = ["OUTS", "ER", "K_P", "BB_P", "H_P", "W", "QS", "G_P", "GS", "TBF", "PC", "R_P"];

test("mlbamResolver: a two-way MLBAM id resolves by side whatever order the rows come in", () => {
  for (const rows of [
    [{ id: DH, mlbamId: OHTANI.mlbamId }, { id: SP, mlbamId: OHTANI.mlbamId }],
    [{ id: SP, mlbamId: OHTANI.mlbamId }, { id: DH, mlbamId: OHTANI.mlbamId }],
  ]) {
    const r = mlbamResolver(rows);
    assert.equal(r(MLBAM, "hitter"), DH);
    assert.equal(r(MLBAM, "pitcher"), SP);
  }
});

test("mlbamResolver: another shared MLBAM id goes to the lowest player id, in any order; one record per id is unchanged", () => {
  const a = { id: "0de61fa7", mlbamId: "699823" };
  const b = { id: "bb1b8cdc", mlbamId: "699823" };
  for (const rows of [[a, b], [b, a]]) {
    const r = mlbamResolver([...rows, { id: "judge", mlbamId: 592450 }, { id: "nobody", mlbamId: null }]);
    assert.equal(r(699823, "hitter"), "0de61fa7");
    assert.equal(r(699823, "pitcher"), "0de61fa7");
    assert.equal(r(592450, "hitter"), "judge");
    assert.equal(r(592450, "pitcher"), "judge");
    assert.equal(r(1, "hitter"), null);
  }
});

test("mlbamResolver: with one of the two-way records missing, both sides land on the one that exists", () => {
  const onlySp = mlbamResolver([{ id: SP, mlbamId: OHTANI.mlbamId }]);
  assert.equal(onlySp(MLBAM, "hitter"), SP);
  assert.equal(onlySp(MLBAM, "pitcher"), SP);
  const onlyDh = mlbamResolver([{ id: DH, mlbamId: OHTANI.mlbamId }]);
  assert.equal(onlyDh(MLBAM, "pitcher"), DH);
});

test("statSide: every pitching key the box score writes is the arm; batting, fielding, feats and Statcast keys are the bat", () => {
  const all = boxscoreToEvents(1, "2027-06-01", "p",
    { ...BAT, doubles: 1, triples: 1, hitByPitch: 1, stolenBases: 1, caughtStealing: 1, sacFlies: 1, intentionalWalks: 1, groundIntoDoublePlay: 1, sacBunts: 1, groundOuts: 1, airOuts: 1, pickoffs: 1 } as any,
    { ...PITCH, outs: 27, hits: 0, completeGames: 1, shutouts: 1, losses: 1, saves: 1, holds: 1, blownSaves: 1, gamesFinished: 1, saveOpportunities: 1, homeRuns: 1, intentionalWalks: 1, hitBatsmen: 1, wildPitches: 1, balks: 1, inheritedRunners: 1, inheritedRunnersScored: 1, stolenBases: 1, caughtStealing: 1, pickoffs: 1, groundOuts: 1, airOuts: 1, strikes: 1, atBats: 1 } as any,
    { errors: 1, assists: 1, putOuts: 1, chances: 1, caughtStealing: 1, passedBall: 1 } as any,
    { extended: true, playFeats: { GSH: 1, WOH: 1 } },
  );
  assert.ok(all.length > 60);
  for (const e of all) {
    const def = STAT_BY_KEY.get(e.stat);
    assert.ok(def, `${e.stat} is in the catalog`);
    assert.equal(statSide(e.stat), def!.pitcher ? "pitcher" : "hitter", e.stat);
  }
  for (const k of PITCH_KEYS) assert.equal(statSide(k), "pitcher", k);
  for (const k of [...BAT_KEYS, "E", "A", "PO", "MHG", "GSH", "WOH"]) assert.equal(statSide(k), "hitter", k);
  for (const k of ["NH", "PG", "RW"]) assert.equal(statSide(k), "pitcher", k);
  for (const k of Array.from(STATCAST_STATS)) assert.equal(statSide(k), "hitter", k);
});

test("boxscoreToEvents: a two-way line puts the bat (and the glove) on the hitter record and the arm on the pitcher record", () => {
  const ev = boxscoreToEvents(900, "2026-06-01", { hitter: DH, pitcher: SP }, BAT as any, PITCH as any, FIELD as any);
  const on = (id: string) => ev.filter((e) => e.playerId === id).map((e) => e.stat).sort();
  assert.deepEqual(on(DH), [...BAT_KEYS, "A", "PO"].sort());
  assert.deepEqual(on(SP), [...PITCH_KEYS].sort());
  for (const e of ev) assert.equal(e.sourceEventKey, `900:${e.playerId}:${e.stat}`);
  // One id: exactly the events as before.
  const one = boxscoreToEvents(900, "2026-06-01", "x", BAT as any, PITCH as any, FIELD as any);
  assert.ok(one.every((e) => e.playerId === "x" && e.sourceEventKey === `900:x:${e.stat}`));
  assert.equal(one.length, ev.length);
});

const D = "2026-06-01";
function stubStatsapi(players: { id: number; name: string; batting?: object; pitching?: object; fielding?: object }[]) {
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    if (u.includes("/schedule?")) return { json: async () => ({ dates: [{ games: [{ gamePk: 900, status: { detailedState: "Final", abstractGameState: "Final" }, season: "2026" }] }] }) } as any;
    if (/\/game\/900\/boxscore/.test(u)) {
      return {
        json: async () => ({
          teams: {
            home: { team: { abbreviation: "LAD" }, players: Object.fromEntries(players.map((p) => [`ID${p.id}`, { person: { id: p.id, fullName: p.name }, stats: { batting: p.batting ?? {}, pitching: p.pitching ?? {}, fielding: p.fielding ?? {} } }])) },
            away: { team: { abbreviation: "SF" }, players: {} },
          },
        }),
      } as any;
    }
    throw new Error(`unexpected fetch ${u}`);
  }) as any;
}

test("statsapi adapter: Ohtani's one blob splits into his two records, both listed as present; anyone else is as before", async () => {
  stubStatsapi([
    { id: MLBAM, name: "Shohei Ohtani", batting: BAT, pitching: PITCH, fielding: FIELD },
    { id: 592450, name: "Aaron Judge", batting: { atBats: 4, hits: 1 } },
  ]);
  const resolve = mlbamResolver([{ id: DH, mlbamId: OHTANI.mlbamId }, { id: SP, mlbamId: OHTANI.mlbamId }, { id: "judge", mlbamId: "592450" }]);
  const r = asDayFetch(await createStatsapiAdapter(resolve).fetchDayEvents(D));
  const keys = r.events.map((e) => e.sourceEventKey);
  for (const k of BAT_KEYS) assert.ok(keys.includes(`900:${DH}:${k}`), k);
  for (const k of PITCH_KEYS) assert.ok(keys.includes(`900:${SP}:${k}`), k);
  assert.ok(!r.events.some((e) => e.playerId === DH && statSide(e.stat) === "pitcher"));
  assert.ok(!r.events.some((e) => e.playerId === SP && statSide(e.stat) === "hitter"));
  assert.deepEqual(r.events.filter((e) => e.playerId === "judge").map((e) => e.sourceEventKey).sort(), ["900:judge:AB", "900:judge:H"]);
  assert.deepEqual([...(r.presentPlayers ?? [])].sort(), [`900:${DH}`, `900:${SP}`, "900:judge"].sort());
});

test("statsapi adapter: an old one-argument resolver still works and keys a two-way blob to one record", async () => {
  stubStatsapi([{ id: MLBAM, name: "Shohei Ohtani", batting: BAT, pitching: PITCH }]);
  const r = asDayFetch(await createStatsapiAdapter((m) => (m === MLBAM ? "solo" : null)).fetchDayEvents(D));
  assert.ok(r.events.length > 0 && r.events.every((e) => e.playerId === "solo"));
  assert.deepEqual(r.presentPlayers, ["900:solo"]);
});

const savantRow = (gamePk: number, batter: number, dist: string) => ({ events: "home_run", game_pk: String(gamePk), batter: String(batter), hit_distance_sc: dist });

test("Statcast: a two-way batter's home runs land on his hitter record, and both records count as present", () => {
  const resolve = mlbamResolver([{ id: SP, mlbamId: OHTANI.mlbamId }, { id: DH, mlbamId: OHTANI.mlbamId }]);
  const rows = [savantRow(900, MLBAM, "431"), { events: "strikeout", game_pk: "901", batter: String(MLBAM), hit_distance_sc: "" }];
  const ev = homeRunEventsFromRows(rows, D, resolve);
  assert.ok(ev.length > 0 && ev.every((e) => e.playerId === DH && e.sourceEventKey.startsWith(`900:${DH}:`)));
  assert.deepEqual(presentBatters(rows, resolve).sort(), [`900:${DH}`, `900:${SP}`, `901:${DH}`, `901:${SP}`].sort());
});

async function seedPlayers(db: any, rows: { id: string; mlbam: string | null; sport?: string }[]) {
  for (const r of rows) await db.execute(sql`insert into players (id, name, positions, mlbam_id, sport) values (${r.id}, ${r.id}, ${"{}"}, ${r.mlbam}, ${r.sport ?? "baseball"})`);
}

test("loadMlbamResolver: two-way by side whatever the insert order; a football namesake never takes an MLB line", async () => {
  const { db } = await createTestDb();
  // The pitcher row last: the order that keyed whole games to the SP record in prod.
  await seedPlayers(db, [
    { id: DH, mlbam: OHTANI.mlbamId },
    { id: "0-qb-tyler-ferguson", mlbam: "621053", sport: "football" },
    { id: "6d55-rp-tyler-ferguson", mlbam: "621053" },
    { id: SP, mlbam: OHTANI.mlbamId },
  ]);
  const r = await loadMlbamResolver(db);
  assert.equal(r(MLBAM, "hitter"), DH);
  assert.equal(r(MLBAM, "pitcher"), SP);
  assert.equal(r(621053, "pitcher"), "6d55-rp-tyler-ferguson", "the football row has the lower id and is still left out");
});

test("mlbamIdMap: nothing resolves before the first refresh; a refresh within the hour reads nothing new", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db, [{ id: DH, mlbam: OHTANI.mlbamId }, { id: SP, mlbam: OHTANI.mlbamId }]);
  const ids = mlbamIdMap(db);
  assert.equal(ids.resolve(MLBAM, "pitcher"), null);
  await ids.refreshIfStale();
  assert.equal(ids.resolve(MLBAM, "pitcher"), SP);
  assert.equal(ids.resolve(MLBAM, "hitter"), DH);
  await seedPlayers(db, [{ id: "new-guy", mlbam: "700001" }]);
  await ids.refreshIfStale();
  assert.equal(ids.resolve(700001, "hitter"), null, "cached for the hour");
  const fresh = mlbamIdMap(db, 0);
  await fresh.refreshIfStale();
  assert.equal(fresh.resolve(700001, "hitter"), "new-guy");
});

test("syncDay with the routed feed heals a game the old map keyed wrong: the wrong record's rows zero, the right record gets them", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db, [{ id: DH, mlbam: OHTANI.mlbamId }, { id: SP, mlbam: OHTANI.mlbamId }]);
  // What the old map wrote: one sync keyed the whole game to the DH record, a later refresh keyed part of it to SP.
  const old = boxscoreToEvents(900, D, DH, BAT as any, PITCH as any, FIELD as any);
  await appendStatEvents(db, [...old, ...boxscoreToEvents(900, D, SP, { atBats: 4, hits: 2 } as any, undefined)]);
  const before = await playerTotals(db, [DH, SP], D, D);
  assert.equal(before.get(DH)?.K_P, 9);
  assert.equal(before.get(SP)?.H, 2, "batting doubled onto the pitcher record");

  stubStatsapi([{ id: MLBAM, name: "Shohei Ohtani", batting: BAT, pitching: PITCH, fielding: FIELD }]);
  const feed = await statsapiLedgerFeed(db);
  const r = await syncDay(db, feed, D);
  assert.ok(r.inserted > 0 && r.zeroed > 0);
  const after = await playerTotals(db, [DH, SP], D, D);
  const dh = after.get(DH) ?? {};
  const sp = after.get(SP) ?? {};
  for (const k of BAT_KEYS) { assert.equal(dh[k] ?? 0, (boxscoreToEvents(900, D, "x", BAT as any, undefined).find((e) => e.stat === k)?.value) ?? 0, `DH ${k}`); assert.equal(sp[k] ?? 0, 0, `SP ${k}`); }
  for (const k of PITCH_KEYS) { assert.ok((sp[k] ?? 0) > 0, `SP ${k}`); assert.equal(dh[k] ?? 0, 0, `DH ${k}`); }
  assert.equal(dh.PO, 1);

  // A second sync writes nothing: the routed ledger is stable.
  const again = await syncDay(db, feed, D);
  assert.deepEqual([again.inserted, again.corrected, again.zeroed], [0, 0, 0]);
});

test("the Statcast sync with the routed resolver moves a home run off the pitcher record", async () => {
  const { db } = await createTestDb();
  await seedPlayers(db, [{ id: DH, mlbam: OHTANI.mlbamId }, { id: SP, mlbam: OHTANI.mlbamId }]);
  const rows = [savantRow(900, MLBAM, "431")];
  await appendStatEvents(db, homeRunEventsFromRows(rows, D, () => SP));
  const csv = `events,game_pk,batter,hit_distance_sc\nhome_run,900,${MLBAM},431\n`;
  const statcast = createStatcastAdapter(await loadMlbamResolver(db), { fetchCsv: async () => csv });
  const r = await syncDay(db, statcast, D);
  assert.ok(r.inserted > 0 && r.zeroed > 0);
  const t = await playerTotals(db, [DH, SP], D, D);
  assert.equal(t.get(DH)?.HR_N, 1);
  assert.equal(t.get(DH)?.HR_DIST, 431);
  assert.equal(t.get(SP)?.HR_N ?? 0, 0);
});
