import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_PLAY_EXPLAINER, allPlayLine, allPlayOf, scheduleMatrix, weekRecord, type CompareMatchup } from "./scheduleCompare";
import { h2hCategories } from "./scoringFormats";

const LOW = new Set(["ERA", "WHIP", "L"]);
const lower = (c: string) => LOW.has(c);
const pts = (week: number, a: string, b: string, pa: number, pb: number): CompareMatchup =>
  ({ week, a, b, result: { kind: "h2h_points", a: pa, b: pb, winner: Math.abs(pa - pb) < 1e-9 ? "tie" : pa > pb ? "a" : "b" } });

/** The standings tally h2hStandings applies to stored results (median games aside). */
function storedRecords(teams: string[], ms: CompareMatchup[], mode: "points" | "each_category" | "most_categories") {
  const rec = new Map(teams.map((t) => [t, { w: 0, l: 0, t: 0 }]));
  const add = (id: string, w: number, l: number, t: number) => { const r = rec.get(id)!; r.w += w; r.l += l; r.t += t; };
  for (const m of ms) {
    const r = m.result; if (!m.b || !r || r.kind === "bye") continue;
    if (r.kind === "h2h_points") { const w = r.winner === "a" ? 1 : 0, l = r.winner === "b" ? 1 : 0, t = r.winner === "tie" ? 1 : 0; add(m.a, w, l, t); add(m.b, l, w, t); }
    else if (mode === "most_categories") { const w = r.wins > r.losses ? 1 : 0, l = r.losses > r.wins ? 1 : 0, t = r.wins === r.losses ? 1 : 0; add(m.a, w, l, t); add(m.b, l, w, t); }
    else { add(m.a, r.wins, r.losses, r.ties); add(m.b, r.losses, r.wins, r.ties); }
  }
  return rec;
}

test("points: the swap rule and the diagonal", () => {
  // Week 1: A 100 v B 90, C 80 v D 70. Week 2: A 50 v C 60, B 95 v D 95.
  const ms = [pts(1, "A", "B", 100, 90), pts(1, "C", "D", 80, 70), pts(2, "A", "C", 50, 60), pts(2, "B", "D", 95, 95)];
  const m = scheduleMatrix(["A", "B", "C", "D"], ms, "points", lower);
  const stored = storedRecords(["A", "B", "C", "D"], ms, "points");
  m.teams.forEach((t, i) => assert.deepEqual(m.cells[i][i], stored.get(t)));
  // A with B's schedule: week 1 B played A, so A plays B (100 v 90, W); week 2 B played D (50 v 95, L).
  assert.deepEqual(m.cells[0][1], { w: 1, l: 1, t: 0 });
  // D with B's schedule: week 1 vs A (70 v 100, L); week 2 B played D, so D plays B (95 v 95, T).
  assert.deepEqual(m.cells[3][1], { w: 0, l: 1, t: 1 });
});

test("bye weeks are skipped for the schedule owner and for the team without numbers", () => {
  const ms: CompareMatchup[] = [pts(1, "A", "B", 10, 5), { week: 1, a: "C", b: null, result: { kind: "bye" } }, pts(2, "A", "C", 1, 2), { week: 2, a: "B", b: null, result: { kind: "bye" } }];
  const m = scheduleMatrix(["A", "B", "C"], ms, "points", lower);
  assert.deepEqual(m.cells[2][2], { w: 1, l: 0, t: 0 }); // C's own: bye week 1, beat A week 2
  assert.deepEqual(m.cells[2][0], { w: 1, l: 0, t: 0 }); // C with A's schedule: week 1 vs B but C had no numbers; week 2 A played C, so C plays A
  assert.deepEqual(m.cells[1][2], { w: 0, l: 0, t: 0 }); // B with C's schedule: week 1 C bye, week 2 B had the bye
});

test("categories: each-category, one-win, lower-is-better, voided rates, and the diagonal", () => {
  const cats = ["R", "HR", "ERA", "WHIP"];
  const line = (r: number, hr: number, er: number, outs: number, bbh: number) => ({ R: r, HR: hr, ER: er, OUTS: outs, BB_P: bbh, H_P: 0 });
  const t: Record<string, any> = { A: line(30, 5, 10, 60, 20), B: line(25, 7, 6, 60, 25), C: line(30, 2, 12, 54, 15), D: line(20, 9, 3, 27, 9) };
  const mk = (week: number, a: string, b: string): CompareMatchup => { const r = h2hCategories(t[a], t[b], cats); return { week, a, b, result: { kind: "h2h_categories", ...r } }; };
  const ms = [mk(1, "A", "B"), mk(1, "C", "D"), mk(2, "A", "C"), mk(2, "B", "D")];
  for (const mode of ["each_category", "most_categories"] as const) {
    const m = scheduleMatrix(["A", "B", "C", "D"], ms, mode, lower);
    const stored = storedRecords(["A", "B", "C", "D"], ms, mode);
    m.teams.forEach((id, i) => assert.deepEqual(m.cells[i][i], stored.get(id), `${mode} ${id}`));
  }
  // Lower ERA wins; a voided (null) side loses; equal values tie.
  const a = { cats: new Map<string, number | null>([["ERA", 3.1], ["AVG", null], ["HR", 4]]), order: ["ERA", "AVG", "HR"] };
  const b = { cats: new Map<string, number | null>([["ERA", 4.2], ["AVG", 0.25], ["HR", 4]]), order: ["ERA", "AVG", "HR"] };
  assert.deepEqual(weekRecord("each_category", a, b, (c) => c === "ERA"), { w: 1, l: 1, t: 1 });
  assert.deepEqual(weekRecord("most_categories", a, b, (c) => c === "ERA"), { w: 0, l: 0, t: 1 });
});

test("summary: average, luck and better or worse schedules", () => {
  const ms = [pts(1, "A", "B", 100, 90), pts(1, "C", "D", 80, 70), pts(2, "A", "C", 50, 60), pts(2, "B", "D", 95, 95)];
  const m = scheduleMatrix(["A", "B", "C", "D"], ms, "points", lower);
  const a = m.summary[0];
  assert.deepEqual(a.actual, m.cells[0][0]);
  const avgW = m.cells[0].reduce((s, c) => s + c.w, 0) / 4;
  assert.equal(a.luck, Math.round((a.actual.w - avgW) * 10) / 10);
  assert.equal(a.better + a.worse <= 3, true);
});

test("a pairing that happened uses its stored winners, even when rounded numbers disagree", () => {
  // Stored: A beat B on AVG (true values .2994 v .2986), but the import rounded both to .299.
  const ms: CompareMatchup[] = [
    { week: 1, a: "A", b: "B", result: { kind: "h2h_categories", wins: 1, losses: 0, ties: 0, perCategory: [{ cat: "AVG", a: 0.299, b: 0.299, winner: "a" }] } },
    { week: 1, a: "C", b: "D", result: { kind: "h2h_categories", wins: 0, losses: 1, ties: 0, perCategory: [{ cat: "AVG", a: 0.25, b: 0.3, winner: "b" }] } },
  ];
  const m = scheduleMatrix(["A", "B", "C", "D"], ms, "each_category", () => false);
  assert.deepEqual(m.cells[0][0], { w: 1, l: 0, t: 0 }); // the real win stands
  assert.deepEqual(m.cells[1][0], { w: 0, l: 1, t: 0 }); // B with A's schedule: A played B, so B plays A, the real loss
  assert.deepEqual(m.cells[0][2], { w: 0, l: 1, t: 0 }); // A with C's schedule: a new pairing, compared on numbers (.299 v .300)
});

test("Yahoo history: regular weeks only, former teams by team key, mode from the standings", async () => {
  const { fromYahooHistory } = await import("./scheduleCompare");
  const side = (id: string | null, key: string) => ({ franchiseId: id, teamKey: key, name: key.toUpperCase() });
  const res = (w: string) => ({ kind: "h2h_categories", perCategory: [{ cat: "R", a: w === "a" ? 2 : 1, b: w === "a" ? 1 : 2, winner: w }] });
  const data = { playoffStartWeek: 3, format: "h2h_categories", weeks: [
    { week: 1, games: [{ a: side("F1", "t1"), b: side(null, "t2"), result: res("a") }] },
    { week: 2, games: [{ a: side(null, "t2"), b: side("F1", "t1"), result: res("a") }] },
    { week: 3, games: [{ a: side("F1", "t1"), b: side(null, "t2"), result: res("a") }] },
  ] };
  const h = fromYahooHistory(data, { rows: [{ teamKey: "t1", wins: 1, losses: 1, ties: 0 }, { teamKey: "t2", wins: 1, losses: 1, ties: 0 }] });
  assert.equal(h.matchups.length, 2); // week 3 is a playoff week
  assert.equal(h.mode, "most_categories"); // 2 games in 2 weeks
  assert.deepEqual(h.teams.map((t) => t.id).sort(), ["F1", "yahoo:t2"]);
  assert.deepEqual(h.standings.get("F1"), { w: 1, l: 1, t: 0 });
  const m = scheduleMatrix(h.teams.map((t) => t.id), h.matchups, h.mode, () => false);
  h.teams.forEach((t, i) => assert.deepEqual(m.cells[i][i], h.standings.get(t.id)));
});

test("several opponents a week: the diagonal is the real record and a cell sums against each opponent", () => {
  // One week, three teams play each other: A 10, B 20, C 30.
  const ms = [pts(1, "A", "B", 10, 20), pts(1, "A", "C", 10, 30), pts(1, "B", "C", 20, 30)];
  const m = scheduleMatrix(["A", "B", "C"], ms, "points", () => false);
  assert.deepEqual(m.cells.map((row, i) => row[i]), [{ w: 0, l: 2, t: 0 }, { w: 1, l: 1, t: 0 }, { w: 2, l: 0, t: 0 }]);
  // C playing A's schedule (A faced B and C): C meets B and meets A, and beats both.
  assert.deepEqual(m.cells[2][0], { w: 2, l: 0, t: 0 });
  // B playing A's schedule: B meets B's own slot as A (a win over A) and C (a loss): 1-1.
  assert.deepEqual(m.cells[1][0], { w: 1, l: 1, t: 0 });
});

test("all-play: every team each week, real games as stored, byes skipped, luck against the real record", () => {
  // Week 1: A 100 v B 90, C 80 v D 70. Week 2: A 50 v C 60, B 95 v D 95.
  const ms = [pts(1, "A", "B", 100, 90), pts(1, "C", "D", 80, 70), pts(2, "A", "C", 50, 60), pts(2, "B", "D", 95, 95)];
  const m = scheduleMatrix(["A", "B", "C", "D"], ms, "points", lower);
  const ap = (id: string) => m.summary.find((x) => x.franchiseId === id)!.allPlay;
  // A: week 1 beats B, C, D (3-0); week 2 50 loses to B 95, C 60, D 95 (0-3).
  assert.deepEqual(ap("A").record, { w: 3, l: 3, t: 0 });
  // B: week 1 loses to A, beats C and D; week 2 beats A and C, ties D.
  assert.deepEqual(ap("B").record, { w: 4, l: 1, t: 1 });
  // A went 1-1 for real against a .500 all-play rate: no luck. B went 0-1-1 (0.5 wins) against .750 over 2 games: -1.0.
  assert.equal(ap("A").luck, 0);
  assert.equal(ap("B").luck, -1);
  assert.equal(ap("B").pct, 0.75);
  // A bye week counts nothing for the team on it.
  const bye = scheduleMatrix(["A", "B", "C"], [pts(1, "A", "B", 10, 5), { week: 1, a: "C", b: null, result: { kind: "bye" } }], "points", lower);
  assert.deepEqual(bye.summary[2].allPlay.record, { w: 0, l: 0, t: 0 });
  assert.deepEqual(bye.summary[0].allPlay.record, { w: 1, l: 0, t: 0 });
});

test("all-play: each category counts every category against every team; one-win one game a team", () => {
  const cat = (week: number, a: string, b: string, per: [string, number, number][]): CompareMatchup => ({
    week, a, b, result: { kind: "h2h_categories", perCategory: per.map(([c, x, y]) => ({ cat: c, a: x, b: y, winner: x === y ? "tie" : x > y ? "a" : "b" })) },
  });
  const ms = [cat(1, "A", "B", [["HR", 5, 3], ["R", 10, 12]]), cat(1, "C", "D", [["HR", 4, 4], ["R", 1, 2]])];
  const each = scheduleMatrix(["A", "B", "C", "D"], ms, "each_category", () => false);
  // A: v B real 1-1; v C HR 5>4 R 10>1 = 2-0; v D HR 5>4 R 10>2 = 2-0.
  assert.deepEqual(each.summary[0].allPlay.record, { w: 5, l: 1, t: 0 });
  const one = scheduleMatrix(["A", "B", "C", "D"], ms, "most_categories", () => false);
  // A: v B real 1-1 is a tie; beats C and D.
  assert.deepEqual(one.summary[0].allPlay.record, { w: 2, l: 0, t: 1 });
});

test("all-play: the line ready to print", () => {
  assert.equal(allPlayLine(allPlayOf({ w: 30, l: 12, t: 3 }, { w: 10, l: 4, t: 1 })), "All-Play 30-12-3 (.700). The real record matches that rate.");
  assert.equal(allPlayLine(allPlayOf({ w: 2, l: 2, t: 0 }, { w: 2, l: 0, t: 0 })), "All-Play 2-2-0 (.500). 1.0 win more than that rate gives over the real games.");
  assert.equal(allPlayLine(allPlayOf({ w: 3, l: 1, t: 0 }, { w: 0, l: 2, t: 0 })), "All-Play 3-1-0 (.750). 1.5 wins fewer than that rate gives over the real games.");
  assert.match(ALL_PLAY_EXPLAINER, /^All-Play: /);
});
