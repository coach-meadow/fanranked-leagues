import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { drawsCategoryLines, lightScoreboard, lightSeason } from "./matchupPayload";
import { periodLetter, periodRecord } from "./matchupOrder";
import { weekLeader } from "./recordBook";

const CATS = ["R", "HR", "RBI", "SB", "AVG", "OPS", "W", "SV", "K", "ERA", "WHIP", "QS"];
const LOWER = new Set(["ERA", "WHIP"]);
const lower = (c: string) => LOWER.has(c);

/** Repeatable noise, so a failure here reads the same on every run. */
function rng(seed: number) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

const id = (prefix: string, n: number) => `${prefix}${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

/** One week's stat line for every team: a team's line is the same in each of its games. */
function linesFor(teams: string[], next: () => number) {
  return new Map(teams.map((t) => [t, Object.fromEntries(CATS.map((c) => [c, LOWER.has(c) ? Number((next() * 5).toFixed(3)) : Math.floor(next() * 90)]))]));
}

function resultFor(a: Record<string, number>, b: Record<string, number>) {
  const perCategory = CATS.map((cat) => {
    const better = lower(cat) ? a[cat] < b[cat] : a[cat] > b[cat];
    return { cat, a: a[cat], b: b[cat], winner: a[cat] === b[cat] ? "tie" : better ? "a" : "b" };
  });
  const count = (w: string) => perCategory.filter((c) => c.winner === w).length;
  return { kind: "h2h_categories", wins: count("a"), losses: count("b"), ties: count("tie"), perCategory };
}

/** A 30-team, 7-opponent season the way periodPairings lays it out: seven rounds of 15 games a week. */
function season(weeks = 22, teamCount = 30, perPeriod = 7, seed = 7) {
  const next = rng(seed);
  const teams = Array.from({ length: teamCount }, (_, i) => id("f", i));
  const rows: any[] = [];
  let n = 0;
  for (let week = 1; week <= weeks; week++) {
    const lines = linesFor(teams, next);
    for (let round = 1; round <= perPeriod; round++) {
      const order = [teams[0], ...teams.slice(1).map((_, i) => teams[1 + ((i + (week - 1) * perPeriod + round) % (teamCount - 1))])];
      for (let i = 0; i < teamCount / 2; i++) {
        const [a, b] = [order[i], order[teamCount - 1 - i]];
        rows.push({ id: id("m", n++), leagueId: id("l", 1), week, franchiseA: a, franchiseB: b, startsOn: "2027-06-14", endsOn: "2027-06-20", status: "final", result: resultFor(lines.get(a)!, lines.get(b)!), playoffRound: null, bracket: null, seasonYear: 2027 });
      }
    }
  }
  return { teams, rows };
}

const none = new Set<string>();
const week1 = (rows: any[]) => rows.filter((m) => m.week === 1);
const shuffled = <T,>(rows: T[], seed: number) => { const next = rng(seed); return rows.map((r) => [next(), r] as const).sort((x, y) => x[0] - y[0]).map(([, r]) => r); };

test("one opponent a period gets the very same rows and board back", () => {
  const rows = [{ id: "m1", week: 1, franchiseA: "a", franchiseB: "b", result: resultFor({ R: 1 } as any, { R: 2 } as any) }];
  assert.equal(lightSeason(rows, 1, none), rows);
  const board = { week: 1, matchups: rows };
  assert.equal(lightScoreboard(board, 1, none), board);
});

test("a One and Done pool's empty board stays empty", () => {
  assert.equal(lightScoreboard(null, 7, none), null);
});

test("the viewer's games keep their lines in every week, and every game keeps its score and row", () => {
  const { teams, rows } = season();
  const me = teams[3];
  const light = lightSeason(rows, 7, new Set([me]));
  assert.equal(light.length, rows.length);
  for (const [i, m] of light.entries()) {
    const full = rows[i];
    if (m.franchiseA === me || m.franchiseB === me) assert.deepEqual(m.result, full.result);
    const { perCategory: _dropped, ...score } = full.result;
    const { perCategory: _kept, ...lightScore } = m.result;
    assert.deepEqual(lightScore, score);
    assert.equal(m.id, full.id);
  }
  assert.ok(light.some((m) => !m.result.perCategory), "other teams' games lose their lines");
});

test("the week's record and letter read the same off the light rows", () => {
  const { teams, rows } = season();
  const light = lightSeason(rows, 7, none);
  for (const t of teams.slice(0, 6)) {
    const mine = (list: any[]) => week1(list).filter((m) => m.franchiseA === t || m.franchiseB === t);
    assert.deepEqual(periodRecord(mine(light), t, false), periodRecord(mine(rows), t, false));
    assert.deepEqual(periodRecord(mine(light), t, true), periodRecord(mine(rows), t, true));
    assert.equal(periodLetter(mine(light), t), periodLetter(mine(rows), t));
  }
});

test("Team of the Week comes out the same with most of the lines gone, whatever order the rows arrive in", () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { rows } = season(1, 30, 7, seed);
    const expected = weekLeader(rows, lower);
    assert.ok(expected);
    for (const order of [rows, shuffled(rows, seed), [...rows].reverse()]) {
      const light = lightSeason(order, 7, none);
      assert.ok(light.filter((m) => m.result.perCategory).length < rows.length / 2, "most games dropped their lines");
      assert.deepEqual(weekLeader(light, lower), expected);
    }
  }
});

test("a playoff game stays whole, with its round and bracket", () => {
  const { rows } = season(1, 4, 3);
  const bowl = { ...rows[0], id: "p1", week: 23, playoffRound: 1, bracket: "toilet" };
  const again = { ...rows[1], id: "p2", week: 23, playoffRound: 1, franchiseA: bowl.franchiseA, franchiseB: bowl.franchiseB };
  const light = lightSeason([bowl, again], 3, none);
  assert.deepEqual(light[1].result, again.result, "a repeated playoff pairing still keeps its lines");
  assert.equal(light[0].bracket, "toilet");
  assert.equal(light[0].playoffRound, 1);
});

test("the season rows drop the columns no screen reads", () => {
  const { rows } = season(1);
  const [m] = lightSeason(rows, 7, none) as any[];
  for (const key of ["leagueId", "seasonYear", "bracket", "playoffRound"]) assert.equal(key in m, false, key);
  for (const key of ["id", "week", "franchiseA", "franchiseB", "startsOn", "endsOn", "status", "result"]) assert.equal(key in m, true, key);
});

test("the scoreboard row carries the id and the result, and a game not started is left out", () => {
  const { teams, rows } = season(1);
  const board = { week: 1, matchups: rows.map((m, i) => ({ id: m.id, franchiseA: m.franchiseA, franchiseB: m.franchiseB, startsOn: m.startsOn, endsOn: m.endsOn, status: "scheduled", live: true, result: i === rows.length - 1 ? null : m.result })) };
  const me = teams[3];
  const light = lightScoreboard(board, 7, new Set([me]));
  assert.equal(light.matchups.length, rows.length - 1);
  assert.ok(light.matchups.every((m: any) => Object.keys(m).sort().join() === "id,result"));
  const byId = new Map(rows.map((m) => [m.id, m]));
  for (const m of light.matchups) {
    const full = byId.get(m.id);
    if (full.franchiseA === me || full.franchiseB === me) assert.ok(m.result.perCategory, "my live game keeps its lines");
  }
});

test("Team of the Week so far reads the same off the light scoreboard", () => {
  const { rows } = season(1);
  const board = { week: 1, matchups: rows.map((m) => ({ id: m.id, franchiseA: m.franchiseA, franchiseB: m.franchiseB, result: m.result })) };
  const light = lightScoreboard(board, 7, none);
  const byId = new Map(light.matchups.map((m: any) => [m.id, m]));
  const joined = rows.map((m) => ({ ...m, result: (byId.get(m.id) as any).result }));
  assert.deepEqual(weekLeader(joined, lower), weekLeader(rows, lower));
});

test("a scoreboard week with no team playing twice, a playoff round, stays whole", () => {
  const board = { week: 23, matchups: [{ id: "p1", franchiseA: "a", franchiseB: "b", status: "scheduled", result: resultFor({ R: 1 } as any, { R: 2 } as any) }, { id: "p2", franchiseA: "c", franchiseB: "d", status: "scheduled", result: null }] };
  assert.equal(lightScoreboard(board, 7, none), board);
});

test("a phone card draws lines only when it has them, and a one-opponent league draws as it always did", () => {
  const stripped = { kind: "h2h_categories", wins: 7, losses: 5, ties: 0 };
  assert.equal(drawsCategoryLines({ ...stripped, perCategory: [] }, 7), true);
  assert.equal(drawsCategoryLines(stripped, 7), false);
  assert.equal(drawsCategoryLines(stripped, 1), true);
  assert.equal(drawsCategoryLines({ kind: "h2h_points", a: 1, b: 2 }, 7), false);
  assert.equal(drawsCategoryLines(null, 7), false);
});

test("the weight budget for 30 teams at 7 games a week over 22 weeks", () => {
  const { teams, rows } = season();
  const me = new Set([teams[3]]);
  const kb = (o: unknown) => { const s = JSON.stringify(o); return { raw: s.length / 1024, gzip: gzipSync(s).length / 1024 }; };
  const before = kb({ matchups: rows });
  const after = kb({ matchups: lightSeason(rows, 7, me) });
  assert.ok(after.raw < before.raw * 0.55, `season raw ${after.raw.toFixed(0)} KB, was ${before.raw.toFixed(0)} KB`);
  assert.ok(after.gzip < before.gzip * 0.55, `season gzip ${after.gzip.toFixed(0)} KB, was ${before.gzip.toFixed(0)} KB`);
  const live = week1(rows).map((m) => ({ id: m.id, franchiseA: m.franchiseA, franchiseB: m.franchiseB, startsOn: m.startsOn, endsOn: m.endsOn, status: "scheduled", live: true, result: m.result }));
  const pushBefore = kb({ week: 1, matchups: live }).raw;
  const pushAfter = kb(lightScoreboard({ week: 1, matchups: live }, 7, me)).raw;
  assert.ok(pushAfter < pushBefore * 0.4, `push ${pushAfter.toFixed(0)} KB, was ${pushBefore.toFixed(0)} KB`);
  console.log(`season ${before.raw.toFixed(0)} KB raw, ${before.gzip.toFixed(0)} KB gzip -> ${after.raw.toFixed(0)} KB raw, ${after.gzip.toFixed(0)} KB gzip; push ${pushBefore.toFixed(0)} KB -> ${pushAfter.toFixed(0)} KB`);
});
