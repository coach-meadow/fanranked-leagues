import { test } from "node:test";
import assert from "node:assert/strict";
import type { CellViewInput } from "./teamViewCells";
import { splitsView } from "./teamViewSplits";
import { trendsView } from "./teamViewTrends";
import { scheduleView } from "./teamViewSchedule";

const league = { id: "L", teamCount: 12, seasonYear: 2026, mode: "redraft", settings: { scoring: { format: "roto_5x5", categories: ["R", "HR", "AVG", "W", "ERA"] } } };

function input(view: CellViewInput["view"], over: Partial<CellViewInput> = {}): CellViewInput {
  return {
    view, league, hitCats: ["R", "HR", "AVG"], pitCats: ["W", "ERA"], ctx: null, points: false, startersOnly: true, stated: new Map(),
    rows: [
      { playerId: "raleigh", pitcher: false, slot: "C", line: {}, gp: 0, mlbamId: 663728, team: "SEA" },
      { playerId: "bench", pitcher: false, slot: "BN", line: {}, gp: 0, mlbamId: 1, team: "SEA" },
      { playerId: "skubal", pitcher: true, slot: "SP", line: {}, gp: 0, mlbamId: 669373, team: "DET" },
      { playerId: "miller", pitcher: true, slot: "RP", line: {}, gp: 0, mlbamId: 695243, team: "SD", il: false },
      { playerId: "hurt", pitcher: true, slot: "IL", line: {}, gp: 0, mlbamId: 2, team: "NYY", il: true },
      { playerId: "nomlb", pitcher: false, slot: "OF", line: {}, gp: 0, mlbamId: null, team: null },
    ],
    window: { season: 2026, from: "2026-09-13", to: "2026-09-13", wholeSeason: false },
    ...over,
  };
}

test("Splits: each row's line in the chosen split, the pitcher side for a pitcher; the date's season", async () => {
  let asked: { ids: number[]; season: number } | null = null;
  const deps = {
    lines: async (ids: number[], season: number) => {
      asked = { ids, season };
      return new Map([
        [663728, { hitting: { vl: { plateAppearances: 197, atBats: 167, hits: 30, homeRuns: 9, rbi: 29, avg: ".180", ops: ".636" } }, pitching: {} }],
        [669373, { hitting: {}, pitching: { vl: { battersFaced: 144, outs: 105, avg: ".264", ops: ".706", strikeOuts: 49, baseOnBalls: 4, homeRuns: 4 } } }],
      ]);
    },
  };
  const r = await splitsView(input("splits", { opt: "vl" }), deps);
  assert.deepEqual(asked, { ids: [663728, 1, 669373, 695243, 2], season: 2026 });
  // The league's own categories for each side: R, HR, AVG for hitters; W, ERA for pitchers.
  assert.deepEqual(r.rows.get("raleigh"), { PA: 197, HAB: "30/167", R: null, HR: 9, AVG: 0.18 });
  assert.deepEqual(r.rows.get("skubal"), { TBF: 144, IP: 35, W: null, ERA: null }, "by batter hand MLB has no decisions or earned runs");
  assert.equal(r.rows.has("miller"), false, "no line: dashes");
  assert.deepEqual(r.meta, { season: 2026, opt: "vl" });
});

test("Trends: window metrics against the season, Recent Form from the game log, Pts in a points league", async () => {
  const win = { hitters: [{ playerId: "raleigh", stats: { hits: 3, ab: 24, ops: 0.417, hr: 0, sb: 0, rbi: 1, so: 7, pa: 28 } }], pitchers: [{ playerId: "skubal", stats: { era: 2.77, whip: 1.31, so: 11, bb: 3, bf: 53 } }] };
  const season = { hitters: [{ playerId: "raleigh", stats: { hits: 82, ab: 451, ops: 0.66, hr: 23, sb: 2, rbi: 69, so: 164, pa: 530 } }], pitchers: [{ playerId: "skubal", stats: { era: 2.6, whip: 0.97, so: 186, bb: 27, tbf: 620 } }] };
  const games = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ date: `2026-08-${String(from + i).padStart(2, "0")}`, stats: { ab: 4, hits: 1, tb: 2, bb: 0, hbp: 0, sf: 0 } }));
  const logs: Record<number, any[]> = { 663728: games(20, 5), 669373: Array.from({ length: 6 }, (_, i) => ({ date: `2026-08-0${i + 1}`, stats: { gs: 1, ip: 6, er: 1, r: 1, so: 7, h: 4, bb: 1 } })) };
  const asked: string[] = [];
  const deps = {
    windowLines: async (s: number, f: string, t: string) => { asked.push(`${s}|${f}|${t}`); return win; },
    seasonLines: async () => season,
    gameLog: async (_s: number, id: number, group: "hitting" | "pitching") => { asked.push(`${id}|${group}`); return logs[id] ?? []; },
  };
  const r = await trendsView(input("trends", { window: { season: 2026, from: "2026-08-31", to: "2026-09-13", wholeSeason: false }, points: true, rows: input("trends").rows.slice(0, 3).map((x) => ({ ...x, points: x.playerId === "raleigh" ? 12.5 : null })) }), deps);
  assert.ok(asked.includes("2026|2026-08-31|2026-09-13"));
  assert.ok(asked.includes("669373|pitching") && asked.includes("663728|hitting"));
  const ral = r.rows.get("raleigh")!;
  assert.deepEqual(ral.OPS, { v: 0.417, d: -0.243, t: "down" });
  assert.equal((ral.FORM as any).kind, "ops");
  assert.equal((ral.FORM as any).pts[0].d, "08-15", "Recent Form starts 30 days before the date");
  assert.equal(ral.PTS, 12.5);
  const sk = r.rows.get("skubal")!;
  assert.equal((sk.FORM as any).kind, "gs");
  assert.deepEqual((sk.FORM as any).pts.map((p: any) => p.v), Array(6).fill(66), "6 IP, 1 ER, 7 K, 4 H, 1 BB");
  assert.equal(r.rows.get("bench")!.FORM, null, "no game log: a dash");
  assert.deepEqual(r.meta, { season: 2026, since: "2026-08-15" });
});

const DET = 116, SEA = 136, CIN = 113, LAA = 108, SD = 135, MIA = 146;
const games = [
  { date: "2026-09-14", gamePk: 1, venueId: null, venueName: null, homeTeamId: LAA, awayTeamId: SEA, homeProbable: 900, awayProbable: 901 },
  { date: "2026-09-14", gamePk: 2, venueId: null, venueName: null, homeTeamId: CIN, awayTeamId: DET, homeProbable: 902, awayProbable: 669373 },
  { date: "2026-09-15", gamePk: 3, venueId: null, venueName: null, homeTeamId: CIN, awayTeamId: DET, homeProbable: 903, awayProbable: 904 },
  { date: "2026-09-16", gamePk: 4, venueId: null, venueName: null, homeTeamId: SD, awayTeamId: MIA, homeProbable: null, awayProbable: null },
  { date: "2026-09-20", gamePk: 5, venueId: null, venueName: null, homeTeamId: SEA, awayTeamId: LAA, homeProbable: 901, awayProbable: null },
  { date: "2026-09-20", gamePk: 6, venueId: null, venueName: null, homeTeamId: SEA, awayTeamId: LAA, homeProbable: 905, awayProbable: 900 },
];
const scheduleDeps = (today: string) => ({
  games: async () => games,
  probables: async (ids: number[]) => new Map(ids.filter((id) => id === 900).map((id) => [id, { name: "Reid Detmers", hand: "L" as const }])),
  scores: async (days: string[]) => ({
    hitters: new Map(days.includes("2026-09-14") ? [["663728|2026-09-14", 34]] : []),
    pitchers: new Map(days.includes("2026-09-14") ? [["669373|2026-09-14", 48]] : []),
  }),
  seasonStarts: async () => new Map([["skubal", 26], ["miller", 0]]),
  today: () => today,
});

test("Schedule, Opponents: each day's games with the probable he faces; a starter's starts and off days", async () => {
  const r = await scheduleView(input("sched", { opt: "opp" }), scheduleDeps("2026-09-13"));
  const ral = r.rows.get("raleigh")!;
  assert.deepEqual(ral.D1, [{ opp: "LAA", home: false, sp: "R. Detmers", hand: "L" }]);
  assert.equal(ral.D2, "Off");
  assert.deepEqual(ral.D7, [{ opp: "LAA", home: true, sp: null, hand: null }, { opp: "LAA", home: true, sp: "R. Detmers", hand: "L" }], "a doubleheader keeps both games");
  assert.equal(ral.GMS, 3);
  const sk = r.rows.get("skubal")!;
  assert.deepEqual(sk.D1, [{ opp: "CIN", home: false, starts: true }]);
  assert.deepEqual(sk.D2, [{ opp: "CIN", home: false, starts: false, dim: true }]);
  assert.equal(sk.GMS, "1 GS");
  assert.deepEqual(r.rows.get("miller")!.D3, [{ opp: "MIA", home: true, starts: false }], "a reliever's games are his days");
  assert.equal(r.rows.get("hurt")!.D1, "IL");
  assert.equal(r.rows.get("nomlb")!.D1, "Off");
  // Starters playing: Raleigh (C) and nomlb (OF, no games) for hitters; Skubal on his start, Miller on his game days.
  assert.deepEqual(r.totals.hitters, { D1: 1, D2: 0, D3: 0, D4: 0, D5: 0, D6: 0, D7: 1 });
  assert.deepEqual(r.totals.pitchers, { D1: 1, D2: 0, D3: 1, D4: 0, D5: 0, D6: 0, D7: 0 });
  assert.deepEqual(r.meta.starterGames, { H: 3, P: 3 }, "every game of the starters: Raleigh 3; Skubal 2 and Miller 1");
  assert.deepEqual(r.meta.days, ["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18", "2026-09-19", "2026-09-20"]);
});

test("Schedule, Matchup Ratings: Stream Scores on 1 to 10 for days from today; a day already played has none", async () => {
  const live = await scheduleView(input("sched", { opt: "rate" }), scheduleDeps("2026-09-13"));
  assert.deepEqual(live.rows.get("raleigh")!.D1, [{ opp: "LAA", home: false, sp: "R. Detmers", hand: "L", r: 3.4 }]);
  assert.deepEqual(live.rows.get("skubal")!.D1, [{ opp: "CIN", home: false, starts: true, r: 4.8 }]);
  assert.deepEqual(live.rows.get("skubal")!.D2, [{ opp: "CIN", home: false, starts: false, dim: true }], "a starter's off day is not rated");
  assert.deepEqual(live.rows.get("miller")!.D3, [{ opp: "MIA", home: true, starts: false, r: null }], "the pitcher board rates starts only");
  assert.equal(live.rows.get("raleigh")!.AVGR, 3.4);
  let asked: string[] | null = null;
  const past = await scheduleView(input("sched", { opt: "rate" }), { ...scheduleDeps("2026-10-30"), scores: async (days: string[]) => { asked = days; return { hitters: new Map(), pitchers: new Map() }; } });
  assert.deepEqual(asked, [], "no board read for days already played");
  assert.equal(past.rows.get("raleigh")!.AVGR, null);
});
