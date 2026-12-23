import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LEAGUE_PAGE_MODULES, LEAGUE_PAGE_ZONES, LEAGUE_PAGE_PRESETS, defaultLeaguePage, normalizeLeaguePage, presetLayout, moveModule, placeOf, sameLeaguePage, fitsZone, leaguePageModule,
  type LeaguePageLayout,
} from "./leaguePage";

const all = (l: LeaguePageLayout) => [...LEAGUE_PAGE_ZONES.flatMap((z) => l.zones[z]), ...l.hidden];

test("every module sits in exactly one place, in every preset and the default", () => {
  const ids = LEAGUE_PAGE_MODULES.map((m) => m.id).sort();
  assert.equal(new Set(ids).size, ids.length, "module ids are unique");
  for (const p of LEAGUE_PAGE_PRESETS) {
    const l = presetLayout(p.key);
    assert.deepEqual(all(l).sort(), ids, p.key);
    for (const z of LEAGUE_PAGE_ZONES) for (const id of l.zones[z]) assert.ok(fitsZone(id, z), `${p.key}: ${id} fits ${z}`);
  }
});

test("the default page keeps the shipped order", () => {
  const d = defaultLeaguePage();
  assert.deepEqual(d.zones.main, ["matchups", "grandPrize", "winLines", "standings", "tradeBlock", "recentMoves", "commissioner"]);
  assert.deepEqual(d.zones.rail, ["myTeam", "lineupGrade", "bestAvailable", "chat", "liveGames"]);
  assert.deepEqual(d.zones.wide, ["keeperMarket", "dynastyPower", "scheduleCompare"]);
  assert.deepEqual(d.zones.moreMain, ["lineupGrades", "draft", "hot", "capSheet", "power", "picks", "leagueHistory", "members"]);
  assert.deepEqual(d.zones.moreRail, ["waivers", "activity", "news", "dues"]);
  assert.ok(d.hidden.includes("playoffOdds"));
});

test("normalize reads garbage as the default", () => {
  assert.ok(sameLeaguePage(normalizeLeaguePage(null), defaultLeaguePage()));
  assert.ok(sameLeaguePage(normalizeLeaguePage("x"), defaultLeaguePage()));
  assert.ok(sameLeaguePage(normalizeLeaguePage({ zones: 5 }), defaultLeaguePage()));
});

test("normalize drops unknown ids and repeats, moves misfits home, and fills in modules the save predates", () => {
  const l = normalizeLeaguePage({ zones: { main: ["standings", "nope", "standings", "liveGames"], rail: ["matchups"] }, hidden: ["chat", "matchups"] });
  assert.deepEqual(l.zones.main.slice(0, 1), ["standings"]);
  assert.ok(!l.zones.main.includes("liveGames"), "Live Games has no main version");
  assert.equal(placeOf(l, "liveGames").zone, "rail");
  assert.equal(placeOf(l, "matchups").zone, "rail", "first place wins");
  assert.equal(placeOf(l, "chat").zone, "hidden");
  // Never mentioned: back where the default page has it.
  assert.equal(placeOf(l, "dues").zone, "moreRail");
  assert.equal(placeOf(l, "mySeason").zone, "hidden");
  assert.equal(all(l).length, LEAGUE_PAGE_MODULES.length);
});

test("a module added after the save lands after its default neighbour, first when it leads its zone, last when its neighbours moved away", () => {
  // A layout saved before Win Lines and Lineup Grade: Win Lines goes under Matchups, Lineup Grade under My Team, and Lineup Grades on top of More About the League.
  const saved = { zones: { main: ["matchups", "standings"], rail: ["chat", "myTeam", "liveGames"], moreMain: ["power", "draft"] }, hidden: LEAGUE_PAGE_MODULES.map((m) => m.id).filter((id) => !["matchups", "standings", "chat", "myTeam", "liveGames", "power", "draft", "winLines", "lineupGrade", "lineupGrades"].includes(id)) };
  const l = normalizeLeaguePage(saved);
  assert.deepEqual(l.zones.main, ["matchups", "winLines", "standings"]);
  assert.deepEqual(l.zones.rail, ["chat", "myTeam", "lineupGrade", "liveGames"]);
  assert.deepEqual(l.zones.moreMain, ["lineupGrades", "power", "draft"]);
  // My Team moved to main: Lineup Grade still goes to the rail, last, since nothing the default rail puts before it is there.
  const m = normalizeLeaguePage({ ...saved, zones: { ...saved.zones, main: ["myTeam", "matchups"], rail: ["chat", "liveGames"] } });
  assert.deepEqual(m.zones.rail, ["chat", "liveGames", "lineupGrade"]);
  // Hidden on purpose stays hidden.
  assert.equal(placeOf(normalizeLeaguePage({ ...saved, hidden: [...saved.hidden, "lineupGrade"] }), "lineupGrade").zone, "hidden");
});

test("moveModule moves, reorders, hides and refuses a zone without the version", () => {
  const d = defaultLeaguePage();
  const a = moveModule(d, "liveGames", "rail", 0);
  assert.equal(a.zones.rail[0], "liveGames");
  const b = moveModule(a, "standings", "rail", 1);
  assert.deepEqual(b.zones.rail.slice(0, 2), ["liveGames", "standings"]);
  assert.ok(!b.zones.main.includes("standings"));
  const c = moveModule(b, "standings", "hidden");
  assert.equal(placeOf(c, "standings").zone, "hidden");
  assert.equal(moveModule(c, "liveGames", "main"), c, "no main version: unchanged");
  assert.equal(all(c).length, LEAGUE_PAGE_MODULES.length);
});

test("League History (Oct 14 2026): the Record Book, Awards and Season History cards became one, and a saved layout keeps a card in their slot", () => {
  const retired = ["recordBook", "awards", "seasonHistory"];
  for (const id of retired) assert.equal(leaguePageModule(id), undefined, `${id} left the catalog`);
  assert.equal(leaguePageModule("leagueHistory")?.title, "League History");
  // Shown where the first of them was, once.
  const a = normalizeLeaguePage({ zones: { moreMain: ["draft", "recordBook", "awards", "seasonHistory", "picks"] } });
  assert.deepEqual(a.zones.moreMain.filter((id) => ["draft", "leagueHistory", "picks"].includes(id)), ["draft", "leagueHistory", "picks"]);
  assert.equal(all(a).filter((id) => id === "leagueHistory").length, 1);
  // All three hidden: hidden.
  assert.equal(placeOf(normalizeLeaguePage({ zones: { main: ["matchups"] }, hidden: retired }), "leagueHistory").zone, "hidden");
  // Shown beats hidden, whichever zone it was in.
  const b = normalizeLeaguePage({ zones: { rail: ["myTeam", "awards"] }, hidden: ["recordBook", "seasonHistory"] });
  assert.equal(placeOf(b, "leagueHistory").zone, "rail");
  assert.ok(b.zones.rail.indexOf("leagueHistory") > b.zones.rail.indexOf("myTeam"), "in the slot Awards had, after My Team");
  // A layout that never named any of them gets League History where the default page has it.
  assert.equal(placeOf(normalizeLeaguePage({ zones: { main: ["matchups"] } }), "leagueHistory").zone, "moreMain");
  // No layout comes out with a retired id, and every module sits in one place.
  for (const l of [a, b, normalizeLeaguePage({ zones: { wide: ["seasonHistory"] }, hidden: ["awards", "leagueHistory"] })]) {
    for (const id of retired) assert.ok(!all(l).includes(id), id);
    assert.equal(all(l).length, LEAGUE_PAGE_MODULES.length);
  }
  assert.equal(presetLayout("commissioner").zones.moreMain.at(-1), "leagueHistory", "the commissioner preset keeps it last in More About the League");
});

test("normalize reads an id that is an Object property as unknown", () => {
  const l = normalizeLeaguePage({ zones: { main: ["toString", "__proto__", "constructor", "matchups"] }, hidden: ["hasOwnProperty"] });
  assert.equal(all(l).length, LEAGUE_PAGE_MODULES.length);
  assert.ok(!all(l).some((id) => ["toString", "__proto__", "constructor", "hasOwnProperty"].includes(id)));
});

test("the Grand Prize card (PR 8): a main and a rail version, and a layout saved before it gets it under Matchups", () => {
  assert.ok(fitsZone("grandPrize", "main") && fitsZone("grandPrize", "rail"));
  const before = { zones: { main: ["matchups", "winLines", "standings"], rail: ["myTeam"] }, hidden: [] as string[] };
  assert.deepEqual(normalizeLeaguePage(before).zones.main.slice(0, 3), ["matchups", "grandPrize", "winLines"]);
  assert.equal(placeOf(normalizeLeaguePage({ ...before, hidden: ["grandPrize"] }), "grandPrize").zone, "hidden", "hidden on purpose stays hidden");
});
