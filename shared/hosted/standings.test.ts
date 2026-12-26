import { test } from "node:test";
import assert from "node:assert/strict";
import { h2hModeOfHostLabel, resolveDivisions, validateDivisions, resolveTiebreakers, validateTiebreakers, tiebreakerList, rankStandings, seedOrder, divisionStandings, divisionStandingsNote, playoffsUnderWay, finishOrder, byeCount, PLAYOFF_TEAM_OPTIONS, playoffTeamChoices, playoffTeamsLabel, validateCustomMatchups, divisionPairings, h2hModeOf, DEFAULT_TIEBREAKERS, tiebreakerChoices, withTiebreaker, tiebreakersToSave, tiebreakerLabel, tiebreakerOrder, tiebreakerHint, tidyDivisions, DEFAULT_DIVISION_NAMES, h2hStandingsApply, tiebreakersInPlay, tiebreakersShown, playoffTieSentence, type StandingRow } from "./standings";
import { defaultPlayoffs } from "./setup";

const row = (id: string, w: number, l: number, extra: Partial<StandingRow> = {}): StandingRow => ({ franchiseId: id, w, l, t: 0, pct: w / (w + l), pointsFor: 0, catWins: 0, divW: 0, divL: 0, divT: 0, division: null, ...extra });

test("divisions and tiebreakers resolve and validate", () => {
  assert.equal(resolveDivisions({}), null);
  assert.deepEqual(resolveDivisions({ divisions: { names: ["East", "West"], assignments: { a: 0 } } }), { names: ["East", "West"], assignments: { a: 0 } });
  assert.equal(validateDivisions({ names: ["Only"] }), "a league needs two or more divisions, or none");
  assert.equal(validateDivisions({ names: ["E", "W"], assignments: { a: 2 } }), "bad division for a");
  assert.equal(validateDivisions({ names: ["E", "W"], assignments: { a: 1 } }), null);
  assert.deepEqual(resolveTiebreakers({}), ["h2h", "points_for", "division"]);
  assert.deepEqual(resolveTiebreakers({ tiebreakers: ["division", "category_wins"] }), ["division", "category_wins", "h2h", "points_for"]);
  // Leagues saved before the Sep 28 2026 fix hold the list as an object keyed by position.
  assert.deepEqual(resolveTiebreakers({ tiebreakers: { 1: "division", 0: "points_for" } }).slice(0, 2), ["points_for", "division"]);
  assert.equal(validateTiebreakers(["coin"]), "unknown tiebreaker coin");
  assert.equal(h2hModeOf({ scoring: { h2hMode: "most_categories" } }), "most_categories");
  assert.equal(h2hModeOf({}), "each_category");
});

test("rankStandings: pct first, then head-to-head, points for, division record", () => {
  const rows = [row("a", 10, 5, { pointsFor: 100 }), row("b", 10, 5, { pointsFor: 120 }), row("c", 12, 3), row("d", 10, 5, { pointsFor: 90, divW: 5, divL: 0 })];
  const h2h = new Map([["b|a", { w: 2, l: 0, t: 0 }], ["a|b", { w: 0, l: 2, t: 0 }]]);
  const ranked = rankStandings(rows, ["h2h", "points_for", "division"], h2h, ["a", "b", "c", "d"]).map((r) => r.franchiseId);
  assert.equal(ranked[0], "c");
  assert.equal(ranked[1], "b"); // beat a head to head, more points than d
  assert.deepEqual(rankStandings(rows, ["draft_position"], new Map(), ["a", "b", "c", "d"]).map((r) => r.franchiseId).slice(1), ["d", "b", "a"]);
});

type Rec = { w: number; l: number; t: number };
/** Head-to-head records from "winner>loser" games, both directions. */
const games = (...list: string[]): Map<string, Rec> => {
  const m = new Map<string, Rec>();
  const add = (k: string, w: number, l: number) => { const c = m.get(k) ?? { w: 0, l: 0, t: 0 }; m.set(k, { w: c.w + w, l: c.l + l, t: 0 }); };
  for (const g of list) { const [a, b] = g.split(">"); add(`${a}|${b}`, 1, 0); add(`${b}|${a}`, 0, 1); }
  return m;
};
const ids = (rows: StandingRow[]) => rows.map((r) => r.franchiseId);
const permutations = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));

test("rankStandings (R4): level win pct goes straight to the tie-breakers, not to more wins", () => {
  // 116-83-11 and 114-81-15 are the same pct; the team with fewer wins has more points.
  const more = { franchiseId: "more", w: 116, l: 83, t: 11, pct: 121.5 / 210, pointsFor: 100, catWins: 0, divW: 0, divL: 0, divT: 0, division: null };
  const fewer = { ...more, franchiseId: "fewer", w: 114, l: 81, t: 15, pointsFor: 120 };
  assert.ok(Math.abs(more.pct - (fewer.w + fewer.t / 2) / 210) < 1e-12);
  assert.deepEqual(ids(rankStandings([more, fewer], ["h2h", "points_for", "division"], new Map(), ["more", "fewer"])), ["fewer", "more"]);
});

test("rankStandings (F12): head-to-head over the whole level group, the same order whatever order the rows come in", () => {
  // a beat b twice, c beat a, b beat c: in the group a 2-1, c 1-1, b 1-2. Points for alone would say b, c, a.
  const h2h = games("a>b", "a>b", "c>a", "b>c");
  const rows = [row("a", 5, 5, { pointsFor: 10 }), row("b", 5, 5, { pointsFor: 30 }), row("c", 5, 5, { pointsFor: 20 }), row("top", 9, 1)];
  for (const p of permutations(rows)) assert.deepEqual(ids(rankStandings(p, ["h2h", "points_for"], h2h, [])), ["top", "a", "c", "b"]);
});

test("rankStandings (F12): after head-to-head splits a group, each level goes on to the next tie-breaker (no restart)", () => {
  // Over the four: a 2-1, d 2-1, b 1-2, c 1-2. Within each level the one who won their game has fewer points.
  const h2h = games("a>b", "c>a", "a>d", "b>c", "d>b", "d>c");
  const rows = [row("a", 5, 5, { pointsFor: 10 }), row("b", 5, 5, { pointsFor: 10 }), row("c", 5, 5, { pointsFor: 20 }), row("d", 5, 5, { pointsFor: 20 })];
  for (const p of permutations(rows)) assert.deepEqual(ids(rankStandings(p, ["h2h", "points_for"], h2h, [])), ["d", "a", "c", "b"]);
  // A team that never met the rest of its group has no head-to-head wins there (.000).
  const lone = [row("x", 3, 3, { pointsFor: 50 }), row("y", 3, 3, { pointsFor: 1 }), row("z", 3, 3, { pointsFor: 99 })];
  assert.deepEqual(ids(rankStandings(lone, ["h2h", "points_for"], games("y>x"), [])), ["y", "z", "x"]);
  // What no tie-breaker separates keeps the order it came in.
  assert.deepEqual(ids(rankStandings([row("p", 1, 1), row("q", 1, 1)], ["h2h", "points_for"], new Map(), [])), ["p", "q"]);
});

test("seedOrder puts division winners first; byeCount; custom matchups; division pairings", () => {
  const divs = { names: ["E", "W"], assignments: { a: 0, b: 0, c: 1, d: 1 } as Record<string, number> };
  assert.deepEqual(seedOrder(["a", "b", "c", "d"], divs, true), ["a", "c", "b", "d"]);
  assert.deepEqual(seedOrder(["a", "b", "c", "d"], divs, false), ["a", "b", "c", "d"]);
  assert.equal(byeCount(6), 2);
  assert.equal(byeCount(8), 0);
  assert.equal(byeCount(5), 3);
  assert.equal(validateCustomMatchups([{ week: 1, a: "a", b: "b" }, { week: 1, a: "b", b: "c" }], ["a", "b", "c"]), "a team appears twice in week 1");
  assert.equal(validateCustomMatchups([{ week: 1, a: "a", b: "b" }, { week: 1, a: "c", b: null }], ["a", "b", "c"]), null);
  const pairs = divisionPairings(divs, ["a", "b", "c", "d"], 2, 5);
  assert.equal(pairs.length, 4);
  assert.ok(pairs.every((p) => p.week === 5 || p.week === 6));
  assert.ok(pairs.every((p) => !p.b || divs.assignments[p.a] === divs.assignments[p.b]));
});

test("byeCount at the 32-team ceiling; every offered bracket size fits the validator", () => {
  assert.equal(byeCount(32), 0);
  assert.equal(byeCount(20), 12);
  assert.equal(byeCount(24), 8);
  assert.ok(PLAYOFF_TEAM_OPTIONS.every((n) => n >= 2 && n <= 32));
  assert.equal(PLAYOFF_TEAM_OPTIONS[PLAYOFF_TEAM_OPTIONS.length - 1], 32);
});

test("playoffTeamChoices: every bracket stop that fits the league, plus a saved size off the list", () => {
  assert.deepEqual(playoffTeamChoices(6), [2, 4, 6]);
  assert.ok(playoffTeamChoices(6, 4).includes(2));
  assert.deepEqual(playoffTeamChoices(13), [2, 4, 6, 8, 10, 12]);
  assert.deepEqual(playoffTeamChoices(13, 7), [2, 4, 6, 7, 8, 10, 12]);
  assert.deepEqual(playoffTeamChoices(13, 0), [2, 4, 6, 8, 10, 12]);
  for (let n = 4; n <= 64; n++) assert.ok(playoffTeamChoices(n).includes(defaultPlayoffs(n, "h2h_categories").teams), `the standard bracket for ${n} teams is offered`);
});

test("playoffTeamsLabel names the byes", () => {
  assert.equal(playoffTeamsLabel(6), "6 teams (2 byes)");
  assert.equal(playoffTeamsLabel(8), "8 teams");
  assert.equal(playoffTeamsLabel(7), "7 teams (1 bye)");
});

test("tie-breaker choices never repeat a pick, and Total category wins is offered only where already picked (W013)", () => {
  assert.deepEqual(tiebreakerChoices(["h2h", "points_for", "division"], 1), ["points_for", "draft_position"]);
  assert.ok(tiebreakerChoices(["h2h", "category_wins", "division"], 1).includes("category_wins"));
  assert.ok(!tiebreakerChoices(["h2h", "category_wins", "division"], 0).includes("category_wins"));
  for (const picked of [["h2h", "points_for", "division"], ["points_for", "h2h"], ["h2h", "h2h", "division"], []]) {
    for (let slot = 0; slot < 3; slot++) {
      for (const key of ["h2h", "points_for", "division", "category_wins", "draft_position"]) {
        const n = withTiebreaker(picked, slot, key);
        assert.equal(n.length, 3, `${picked}/${slot}/${key}`);
        assert.equal(new Set(n).size, 3, `${picked}/${slot}/${key} repeats`);
      }
    }
  }
  assert.deepEqual(withTiebreaker(["h2h", "points_for", "division"], 0, "division"), ["division", "points_for", "h2h"]);
  assert.equal(tiebreakersToSave(DEFAULT_TIEBREAKERS), null);
  assert.equal(tiebreakersToSave(undefined), null);
  assert.equal(tiebreakersToSave(["h2h", "h2h", "points_for", "division"]), null);
  assert.deepEqual(tiebreakersToSave(["points_for", "h2h"]), ["points_for", "h2h", "division"]);
});

test("the points scored tie-breaker is named for the league's format (W097)", () => {
  assert.equal(tiebreakerLabel("points_for", "h2h_categories"), "Category wins");
  assert.equal(tiebreakerLabel("points_for", "roto_5x5"), "Category wins");
  assert.equal(tiebreakerLabel("points_for", undefined), "Category wins");
  assert.equal(tiebreakerLabel("points_for", "h2h_points"), "Points scored");
  assert.equal(tiebreakerLabel("points_for", "points"), "Points scored");
  assert.equal(tiebreakerLabel("h2h", "points"), "Head-to-head results");
  // The old total category wins key adds the same number, so a category league that saved it sees the same name (W087 SE12).
  assert.equal(tiebreakerLabel("category_wins", "h2h_categories"), "Category wins");
  assert.equal(tiebreakerLabel("category_wins", "roto_5x5"), "Category wins");
  assert.equal(tiebreakerLabel("category_wins", "h2h_points"), "Total category wins");
  // The Rules tab sentence.
  assert.equal(tiebreakerOrder(["points_for", "h2h", "category_wins", "draft_position"], "roto_5x5"), "Category wins, then head-to-head results, then category wins, then reverse draft position");
  assert.equal(tiebreakerOrder(["h2h", "points_for", "division"], "h2h_points"), "Head-to-head results, then points scored, then division record");
  assert.equal(tiebreakerOrder(["coin", "h2h"], "points"), "coin, then head-to-head results");
  assert.equal(tiebreakerOrder([], "points"), "");
  assert.equal(tiebreakerHint("points_for", "h2h_points"), "Every point a team scored in its matchups.");
  assert.equal(tiebreakerHint("points_for", "h2h_categories"), "Every category a team won in its matchups.");
  assert.equal(tiebreakerHint("h2h", "h2h_points"), undefined);
  assert.equal(tiebreakerHint(undefined, "h2h_points"), undefined);
});

test("division names: each needs its own name, and the saved names are trimmed (W047)", () => {
  assert.equal(validateDivisions({ names: ["East", " east "] }), "each division needs its own name");
  assert.equal(validateDivisions({ names: ["East", "West"] }), null);
  assert.deepEqual(tidyDivisions({ names: [" East ", "West"], assignments: { a: 0 } }), { names: ["East", "West"], assignments: { a: 0 } });
  assert.equal(tidyDivisions(null), null);
  assert.deepEqual(tidyDivisions({ assignments: { a: 1 } }), { assignments: { a: 1 } });
  // The standard names pass the same check, as many as the wizard offers.
  assert.equal(validateDivisions({ names: [...DEFAULT_DIVISION_NAMES] }), null);
});

test("finishOrder: the playoffs decide the places they settled, the standings fill the rest (audit W002)", () => {
  const st = ["A", "B", "C", "D"];
  assert.deepEqual(finishOrder(st, null), st, "no playoffs: the standings");
  assert.deepEqual(finishOrder(st, {}), st);
  assert.deepEqual(finishOrder(st, { champion: "C", runnerUp: "A" }), ["C", "A", "B", "D"]);
  // Placement games for six teams settle every place.
  const six = ["A", "B", "C", "D", "E", "F"];
  assert.deepEqual(finishOrder(six, { champion: "D", runnerUp: "B", places: { D: 1, B: 2, A: 3, F: 4, C: 5, E: 6 } }), ["D", "B", "A", "F", "C", "E"]);
  // Mid-playoffs: places settled before a champion is crowned hold; the rest come in standings order.
  assert.deepEqual(finishOrder(st, { places: { C: 3, A: 4 } }), ["B", "D", "C", "A"]);
  // A runner-up only counts beside a champion.
  assert.deepEqual(finishOrder(st, { runnerUp: "D" }), st);
  // An unknown id, a place out of range or a place taken twice is ignored.
  assert.deepEqual(finishOrder(st, { champion: "Z" }), st);
  assert.deepEqual(finishOrder(st, { champion: "C", places: { B: 9, D: 1 } }), ["C", "A", "B", "D"]);
  assert.deepEqual(st, ["A", "B", "C", "D"], "the standings are not changed");
});

test("divisions and tie-breakers apply only to head-to-head standings, division record only with two divisions (W010)", () => {
  assert.equal(h2hStandingsApply("roto_5x5"), false);
  assert.equal(h2hStandingsApply("points"), false);
  assert.equal(h2hStandingsApply("h2h_points"), true);
  assert.equal(h2hStandingsApply("h2h_categories"), true);
  // A league with no saved format scores as head-to-head, the bracket's rule.
  assert.equal(h2hStandingsApply(undefined), true);
  assert.deepEqual(tiebreakersInPlay(DEFAULT_TIEBREAKERS, 0), ["h2h", "points_for"]);
  assert.deepEqual(tiebreakersInPlay(DEFAULT_TIEBREAKERS, 2), DEFAULT_TIEBREAKERS);
  assert.ok(!tiebreakerChoices(["h2h", "points_for"], 2, { divisions: 0 }).includes("division"));
  assert.ok(tiebreakerChoices(["h2h", "points_for"], 2, { divisions: 2 }).includes("division"));
  // Already picked in this slot: kept, so the select never loses its own value.
  assert.ok(tiebreakerChoices(["h2h", "points_for", "division"], 2, { divisions: 0 }).includes("division"));
  // Without the option the choices are as before.
  assert.ok(tiebreakerChoices(["h2h", "points_for"], 2).includes("division"));
});

test("a saved league lists the three tie-breakers Settings shows: division record only with two divisions (W010)", () => {
  assert.deepEqual(tiebreakersShown({}), ["h2h", "points_for"]);
  assert.deepEqual(tiebreakersShown({ divisions: { names: ["East", "West"], assignments: {} } }), DEFAULT_TIEBREAKERS);
  // A saved order keeps its own three, less division record where no divisions are set.
  assert.deepEqual(tiebreakersShown({ tiebreakers: ["division", "draft_position", "h2h"] }), ["draft_position", "h2h"]);
  assert.deepEqual(tiebreakersShown({ tiebreakers: ["points_for", "h2h", "draft_position"] }), ["points_for", "h2h", "draft_position"]);
});

test("tiebreakerList: the pre-Sep 28 2026 object shape reads as its list in key order; other values pass through (F11)", () => {
  assert.deepEqual(tiebreakerList({ "0": "h2h", "1": "points_for", "2": "division" }), ["h2h", "points_for", "division"]);
  assert.deepEqual(tiebreakerList({ "10": "division", "2": "points_for", "1": "h2h" }), ["h2h", "points_for", "division"], "numeric key order, not string order");
  assert.deepEqual(tiebreakerList(["points_for"]), ["points_for"]);
  // Not the old shape: left for validateTiebreakers to refuse.
  const odd = { first: "h2h" };
  assert.equal(tiebreakerList(odd), odd);
  assert.equal(tiebreakerList("h2h"), "h2h");
  assert.equal(tiebreakerList(null), null);
  assert.equal(validateTiebreakers(tiebreakerList({ "0": "h2h", "1": "coin" })), "unknown tiebreaker coin");
});

test("h2hModeOfHostLabel reads each host's week rule", () => {
  assert.equal(h2hModeOfHostLabel("HEAD_TO_HEAD_ROTI_SINGLE_WIN"), "most_categories");
  assert.equal(h2hModeOfHostLabel("headone"), "most_categories");
  assert.equal(h2hModeOfHostLabel("HEAD_TO_HEAD_ROTI_MULTI_WIN"), "each_category");
  assert.equal(h2hModeOfHostLabel("head"), "each_category");
  assert.equal(h2hModeOfHostLabel("HEAD_TO_HEAD_EACH_CATEGORY"), "each_category");
  assert.equal(h2hModeOfHostLabel("HEAD_TO_HEAD_MOST_CATEGORIES"), "most_categories");
  assert.equal(h2hModeOfHostLabel("HEAD_TO_HEAD_ONE_WIN"), "most_categories");
  for (const silent of ["ROTISSERIE", "HEAD_TO_HEAD_POINTS_BASED", "headpoint", "roto", "head-to-head-categories", "", null, undefined]) assert.equal(h2hModeOfHostLabel(silent), null, String(silent));
});

test("divisionStandings groups in the saved order, keeps league order inside, and measures from each division's leader", () => {
  const rows = ["a", "b", "c", "d", "e"].map((franchiseId) => ({ franchiseId, w: 1, l: 1, t: 0 }));
  const divisions = { names: ["West", "East"], assignments: { a: 1, b: 0, c: 1, d: 0 } };
  const view = divisionStandings(rows, divisions, { winnersFirst: false, playoffTeams: 2, started: false });
  assert.deepEqual(view.groups.map((g) => [g.label, g.rows.map((r) => r.franchiseId)]), [["West", ["b", "d"]], ["East", ["a", "c"]], ["No Division", ["e"]]]);
  assert.equal(view.leader.get("d")?.franchiseId, "b");
  assert.equal(view.leader.get("c")?.franchiseId, "a");
  assert.equal(view.leader.get("e")?.franchiseId, "e");
  assert.deepEqual([...view.place.entries()], [["a", 1], ["b", 2], ["c", 3], ["d", 4], ["e", 5]]);
  assert.deepEqual([...view.inField], ["a", "b"]);
});

test("divisionStandings places teams the way the bracket seeds them, so a weak division's winner is in", () => {
  const rows = ["a", "b", "c", "d"].map((franchiseId) => ({ franchiseId, w: 1, l: 0, t: 0 }));
  const divisions = { names: ["East", "West"], assignments: { a: 0, b: 0, c: 0, d: 1 } };
  const byRecord = divisionStandings(rows, divisions, { winnersFirst: false, playoffTeams: 2, started: false });
  assert.deepEqual([...byRecord.inField], ["a", "b"]);
  const first = divisionStandings(rows, divisions, { winnersFirst: true, playoffTeams: 2, started: false });
  assert.deepEqual([...first.inField], ["a", "d"]);
  assert.equal(first.place.get("d"), 2);
  assert.equal(first.place.get("b"), 3);
  assert.deepEqual(first.groups.map((g) => g.rows.map((r) => r.franchiseId)), [["a", "b", "c"], ["d"]]);
});

test("divisionStandings drops an empty division and a team pointing past the saved names reads as no division", () => {
  const rows = ["a", "b"].map((franchiseId) => ({ franchiseId, w: 1, l: 0, t: 0 }));
  const view = divisionStandings(rows, { names: ["East", "West"], assignments: { a: 0, b: 5 } }, { winnersFirst: false, playoffTeams: 0, started: false });
  assert.deepEqual(view.groups.map((g) => g.label), ["East", "No Division"]);
  assert.equal(view.inField.size, 0);
});

test("divisionStandings marks nobody in before a game is played, and the note drops the playoff line", () => {
  const rows = ["a", "b"].map((franchiseId) => ({ franchiseId, w: 0, l: 0, t: 0 }));
  const view = divisionStandings(rows, { names: ["East", "West"], assignments: { a: 0, b: 1 } }, { winnersFirst: false, playoffTeams: 2, started: false });
  assert.equal(view.inField.size, 0);
  assert.equal(view.place.get("b"), 2);
  assert.equal(view.note, "GB is games behind the division leader.");
});

test("divisionStandingsNote says what the numbers mean for the league's seeding", () => {
  const gb = "GB is games behind the division leader.";
  assert.equal(divisionStandingsNote({ spots: 0, winnersFirst: true, divisions: 6, started: false }), gb);
  assert.equal(divisionStandingsNote({ spots: 12, winnersFirst: false, divisions: 6, started: false }), `The number is each team's spot if the playoffs started today, and green means in. 12 teams make it. ${gb}`);
  assert.equal(divisionStandingsNote({ spots: 12, winnersFirst: true, divisions: 6, started: false }), `The number is each team's spot if the playoffs started today, and green means in. 12 teams make it: the 6 division winners first, then the best records. ${gb}`);
  assert.equal(divisionStandingsNote({ spots: 4, winnersFirst: true, divisions: 6, started: false }), `The number is each team's spot if the playoffs started today, and green means in. 4 teams make it, division winners first. ${gb}`);
  assert.equal(divisionStandingsNote({ spots: 12, winnersFirst: true, divisions: 6, started: true }), `The number is each team's seed, and green made the playoffs. ${gb}`);
});

test("playoffsUnderWay waits for a playoff matchup's start date, so a bracket stored ahead does not count", () => {
  const regular = { playoffRound: null, startsOn: "2026-04-01" };
  const round1 = { playoffRound: 1, startsOn: "2026-08-31" };
  assert.equal(playoffsUnderWay([regular], "2026-09-05"), false);
  assert.equal(playoffsUnderWay([regular, round1], "2026-07-10"), false);
  assert.equal(playoffsUnderWay([regular, round1], "2026-08-31"), true);
});

test("the week editor's words: how pairings work, and why a week stays as it is", async () => {
  const { weekEditorNote, scheduleLockedLine } = await import("./standings");
  assert.equal(weekEditorNote("Week", 1), "Pick the two teams in each matchup. A team with no opponent has a bye.");
  assert.equal(weekEditorNote("Period", 3), "Pick the two teams in each matchup. Each team plays up to 3 a period.");
  assert.equal(scheduleLockedLine("Week", false), "A week that has been scored cannot change.");
  assert.equal(scheduleLockedLine("Period", true), "A playoff period is set by the bracket, so it cannot change here.");
});

test("playoffTieSentence says the league's Playoff Tie-Breakers before the higher seed", () => {
  assert.equal(playoffTieSentence([], "h2h_points"), "Ties advance the higher seed.");
  assert.equal(playoffTieSentence(["highest_seed"], "h2h_points"), "Ties advance the higher seed.");
  assert.equal(playoffTieSentence(["points_for", "h2h"], "h2h_points"), "Ties go to points scored, then head-to-head results, then the higher seed.");
  assert.equal(playoffTieSentence(["points_for"], "h2h_categories"), "Ties go to category wins, then the higher seed.");
  // Highest Seed always separates two seeds: nothing after it is read.
  assert.equal(playoffTieSentence(["draft_position", "highest_seed", "points_for"], "h2h_points"), "Ties go to reverse draft position, then the higher seed.");
});
