import { test } from "node:test";
import assert from "node:assert/strict";
import { seasonAwardItems } from "./seasonView";
import type { HistoryStandingRow } from "./historyShapes";
import { seasonSource, standingsFromArchive, type SeasonSource } from "./archivedSeason";
import { currentSeasonLabel, defaultSeasonView, pastSeasonChoices, seasonHasDetail, placeholderShowsPast, seasonTabs, seasonPlayedH2H, seasonShowsMatchups, SEASON_TABS, NO_SEASON_STATES, SEASON_SOURCE_LABEL, SEASON_SOURCE_NOTE, liveSeasonText, defaultHubSeason, parseSeasonYear, missingSeasonViews, seasonGapNote, SEASON_GAP_REASON, seasonScope, seasonStrip, seasonMarks, SEASON_MARKS, recordSeasonPicker, recordsAwards, ALL_TIME_LABEL, THIS_SEASON_AWARDS, type SeasonViewFacts, type RecordSeasonList } from "./seasonView";
import { awardRows } from "./seasonAwards";
import type { RecordLine } from "./recordBook";

const facts = (over: Partial<SeasonViewFacts> = {}): SeasonViewFacts => ({ state: "in_season", h2h: true, schedule: 20, past: [2025, 2024], ...over });

test("season view: a league in season opens on its own season, whatever its format or reads say", () => {
  assert.equal(defaultSeasonView(facts({ h2h: false, schedule: 0 })), "current", "roto and season points in season: no schedule ever, still this season");
  assert.equal(defaultSeasonView(facts({ schedule: "loading" })), "current", "H2H in season while the matchups load: no flash of last season");
  assert.equal(defaultSeasonView(facts({ schedule: "failed" })), "current", "H2H in season after the matchups read failed");
  assert.equal(defaultSeasonView(facts({ past: null })), "current", "nothing to wait for in season");
  assert.equal(defaultSeasonView(facts({ state: "drafting", schedule: 0 })), "current", "a running draft is the season starting");
});

test("season view: preseason with history opens on the newest past season", () => {
  assert.equal(defaultSeasonView(facts({ state: "predraft", h2h: false, schedule: 0 })), 2025, "roto in predraft");
  assert.equal(defaultSeasonView(facts({ state: "setup", schedule: 0 })), 2025, "H2H in setup with no schedule yet");
  assert.equal(defaultSeasonView(facts({ state: "predraft", schedule: 0, past: [2019, 2025, 2022] })), 2025, "newest, whatever the order");
  assert.equal(defaultSeasonView(facts({ state: "predraft", schedule: 14 })), "current", "H2H with this season's schedule built opens on it");
});

test("season view: preseason never decides while a read it needs is in flight", () => {
  assert.equal(defaultSeasonView(facts({ state: "predraft", schedule: "loading" })), null, "H2H while the matchups load");
  assert.equal(defaultSeasonView(facts({ state: "predraft", past: null, schedule: 0 })), null, "while the season list loads");
  assert.equal(defaultSeasonView(facts({ state: "predraft", h2h: false, past: null })), null);
  assert.equal(defaultSeasonView(facts({ state: "predraft", h2h: false, schedule: "loading" })), 2025, "roto never waits on matchups");
});

test("season view: a failed matchups read keeps the league's own season", () => {
  assert.equal(defaultSeasonView(facts({ state: "predraft", schedule: "failed" })), "current");
});

test("season view: the offseason state keeps the season just completed; no history keeps the league's own", () => {
  // seasonYear advances only on offseason -> predraft, so the league's own season is the one just completed and the
  // newest past season is the one before it.
  assert.equal(NO_SEASON_STATES.has("offseason"), false);
  assert.equal(defaultSeasonView(facts({ state: "offseason", h2h: false, past: [2025, 2024] })), "current", "roto offseason opens on the season it just finished, not 2025");
  assert.equal(defaultSeasonView(facts({ state: "offseason", schedule: 18 })), "current", "H2H offseason still holding its season's matchups");
  assert.equal(defaultSeasonView(facts({ state: "offseason", schedule: 0 })), "current", "the same, whatever the matchups read says");
  assert.equal(defaultSeasonView(facts({ state: "offseason", past: null })), "current", "nothing to wait for");
  assert.equal(defaultSeasonView(facts({ state: "predraft", past: [], schedule: 0 })), "current", "no history: the league's own season");
  assert.equal(defaultSeasonView(facts({ state: "setup", h2h: false, past: [] })), "current");
});

test("placeholderShowsPast: the season list says once it lands; before that a rollover or a finished import hints a past season", () => {
  const member = (settings: any) => ({ member: true, settings });
  assert.equal(placeholderShowsPast([2025], member({})), true, "the list landed with a past season");
  assert.equal(placeholderShowsPast([], member({ history: { lastRollover: { season: 2025 } } })), false, "the list landed empty: the hint no longer counts");
  assert.equal(placeholderShowsPast(null, member({})), false, "a new league");
  assert.equal(placeholderShowsPast(null, member(null)), false);
  assert.equal(placeholderShowsPast(null, member({ history: { lastRollover: { season: 2025, at: "2026-10-01" } } })), true, "rolled over");
  assert.equal(placeholderShowsPast(null, member({ yahooImport: { status: "done", seasons: [{ season: 2025, finished: true }] } })), true, "imported a finished season from Yahoo");
  assert.equal(placeholderShowsPast(null, member({ fantraxImport: { status: "done", seasons: [{ season: 2025, finished: true }] } })), true, "from Fantrax");
  assert.equal(placeholderShowsPast(null, member({ yahooImport: { status: "running", seasons: [{ season: 2026, finished: false }] } })), false, "only an unfinished season so far");
  assert.equal(placeholderShowsPast(null, member({ yahooImport: { status: "failed" } })), false, "an import with no seasons");
  assert.equal(placeholderShowsPast(null, { member: false, settings: { history: { lastRollover: { season: 2025 } } } }), false, "a visitor is refused the list and lands on the league's own season");
});

test("season list: every past season with something to show, newest first", () => {
  const rows = [
    { season: 2027, detail: ["standings"] },
    { season: 2026, detail: ["standings", "matchups"] },
    { season: 2025, detail: ["standings", "matchups", "draft", "transactions", "rosters"] },
    { season: "2023", detail: ["standings"] },
    { season: 2024, detail: [] },
    { season: 2022, detail: ["matchups"], inProgress: true },
    { season: 2021 },
  ];
  assert.deepEqual(pastSeasonChoices(rows, 2027), [
    { season: 2026, label: "2026", inProgress: false, detail: ["standings", "matchups"] },
    { season: 2025, label: "2025", inProgress: false, detail: ["standings", "matchups", "draft", "transactions", "rosters"] },
    { season: 2023, label: "2023", inProgress: false, detail: ["standings"] },
    { season: 2022, label: "2022", inProgress: true, detail: ["matchups"] },
  ], "the league's own season and later stay out; a season with nothing to show stays out; each carries what it shows");
  assert.equal(seasonHasDetail({ season: 2026, detail: ["standings"] }), true);
  assert.equal(seasonHasDetail({ season: 2026, detail: [] }), false);
  assert.equal(seasonHasDetail({ season: 2026, detail: null }), false);
});

test("seasonTabs: Final always, then what the season holds; Matchups only for a head-to-head season", () => {
  const t = (standings: boolean, matchups: boolean, moves: boolean, h2h: boolean, draft = false, rosters = false) => seasonTabs({ standings, matchups, draft, moves, rosters, h2h });
  assert.deepEqual(t(true, true, true, true), ["final", "standings", "matchups", "moves"]);
  assert.deepEqual(t(true, true, true, false), ["final", "standings", "moves"], "matchups stored, but the season was not played head to head");
  assert.deepEqual(t(true, false, false, true), ["final", "standings"], "a head-to-head season with no matchups stored");
  assert.deepEqual(t(false, false, false, false), ["final"]);
  assert.deepEqual(t(false, true, true, true), ["final", "matchups", "moves"]);
  assert.deepEqual(t(true, true, true, true, true, true), ["final", "standings", "matchups", "draft", "moves", "rosters"], "every view");
  assert.deepEqual(t(true, false, false, false, true, false), ["final", "standings", "draft"], "a draft alone");
  assert.deepEqual(t(false, false, false, false, false, true), ["final", "rosters"], "rosters alone");
  assert.deepEqual(t(true, true, false, false, true, true), ["final", "standings", "draft", "rosters"], "a roto season: draft and rosters, no matchups");
  assert.deepEqual(SEASON_TABS, ["final", "standings", "matchups", "draft", "moves", "rosters"]);
  for (const s of [true, false]) for (const m of [true, false]) for (const v of [true, false]) for (const h of [true, false]) for (const d of [true, false]) for (const r of [true, false]) {
    const tabs = t(s, m, v, h, d, r);
    assert.deepEqual(tabs, SEASON_TABS.filter((x) => tabs.includes(x)), "always in SEASON_TABS order");
    assert.equal(tabs.includes("matchups"), m && h, "matchups only when stored and played head to head");
    assert.equal(tabs.includes("draft"), d, "draft by its flag");
    assert.equal(tabs.includes("rosters"), r, "rosters by their flag");
  }
});

test("seasonPlayedH2H: a stored format only, imported standings first, then matchups; null when none is stored", () => {
  const played = (standings: { format: string | null } | null, matchups: { format: string | null } | null, fromArchive: string[] = []) => seasonPlayedH2H({ standings, matchups, fromArchive });
  assert.equal(played({ format: "h2h_categories" }, null), true);
  assert.equal(played({ format: "h2h_points" }, null), true);
  assert.equal(played(null, { format: "h2h_points" }), true, "matchups with no standings");
  assert.equal(played({ format: "roto_5x5" }, { format: "h2h_categories" }), false, "imported standings' format decides");
  assert.equal(played({ format: "points" }, null), false, "a season-points season");
  assert.equal(played({ format: "roto_5x5" }, null), false, "a roto season");
  assert.equal(played(null, null), null, "nothing stored: the league's format decides");
  assert.equal(played({ format: null }, { format: "h2h_categories" }), true);
  assert.equal(played({ format: "" }, { format: "h2h_points" }), true, "an empty format is none");
  // Standings built from the archive's lines carry a guessed format: it counts for nothing (an ESPN or Yahoo standings
  // pull writes "0-0" for a roto league, which standingsFromArchive reads as head-to-head categories).
  assert.equal(played({ format: "h2h_categories" }, null, ["standings"]), null, "a guessed format, no matchups");
  assert.equal(played({ format: "points" }, null, ["standings"]), null);
  assert.equal(played({ format: "h2h_categories" }, { format: "h2h_points" }, ["standings", "matchups"]), true, "the league's own finals are head to head");
  assert.equal(played({ format: "h2h_categories" }, { format: "h2h_categories" }, ["standings"]), true, "imported matchups count");
  assert.equal(seasonPlayedH2H({ standings: { format: "roto_5x5" }, matchups: null }), false, "no fromArchive: the standings were imported");
  // A roto league's ESPN season pulled as standings only, through the archive.
  const espn = standingsFromArchive([{ rank: 1, name: "Aces", line: "0-0" }, { rank: 2, name: "Bats", line: "0-0" }], { championName: "Aces" });
  assert.equal(espn?.format, "h2h_categories", "the guess");
  assert.equal(seasonPlayedH2H({ standings: espn, matchups: null, fromArchive: ["standings"] }), null);
  assert.equal(seasonShowsMatchups({ past: true, leagueH2H: false, pastH2H: seasonPlayedH2H({ standings: espn, matchups: null, fromArchive: ["standings"] }) }), false, "a roto league keeps no matchups for it");
});

test("seasonShowsMatchups: the league's own season by the league's format, a past season by its own", () => {
  const shows = (past: boolean, leagueH2H: boolean, pastH2H: boolean | null) => seasonShowsMatchups({ past, leagueH2H, pastH2H });
  // The league's own season keeps the Oct 9 rule, whatever a past season was.
  assert.equal(shows(false, true, null), true);
  assert.equal(shows(false, false, null), false);
  assert.equal(shows(false, false, true), false, "a head-to-head past season does not open the current season's matchups");
  assert.equal(shows(false, true, false), true);
  // A past season: its own format decides once its read lands.
  assert.equal(shows(true, false, true), true, "played head to head, now roto: its matchups show");
  assert.equal(shows(true, true, false), false, "played roto, now head to head: no matchups");
  assert.equal(shows(true, true, true), true);
  assert.equal(shows(true, false, false), false);
  // Until it lands, the league's format.
  assert.equal(shows(true, true, null), true);
  assert.equal(shows(true, false, null), false);
  // From a season read: the season's stored format.
  assert.equal(shows(true, false, seasonPlayedH2H({ standings: { format: "h2h_points" }, matchups: { format: "h2h_points" }, fromArchive: [] })), true);
  assert.equal(shows(true, true, seasonPlayedH2H({ standings: { format: "roto_5x5" }, matchups: null, fromArchive: [] })), false);
});

test("season picker: the league's own season reads as this season, past seasons as their year", () => {
  assert.equal(currentSeasonLabel(2027), "2027 (This Season)");
  assert.deepEqual(pastSeasonChoices([{ season: 2026, detail: ["standings"] }], 2027).map((c) => c.label), ["2026"]);
});

test("liveSeasonText: the offseason's season is over and waits for the rollover; any other state is in progress", () => {
  assert.deepEqual(liveSeasonText("offseason"), { chip: "Season Over", note: "It goes in the books when the commissioner rolls the league over." });
  for (const state of ["in_season", "drafting", "predraft", "setup", ""]) {
    assert.deepEqual(liveSeasonText(state), { chip: "In Progress", note: "This season's standings and matchups are on the League tab." }, state);
  }
});

test("defaultHubSeason: the newest finished season, else the newest, else none", () => {
  const row = (season: number, inProgress = false) => ({ season, inProgress });
  assert.equal(defaultHubSeason([row(2026, true), row(2025), row(2024)]), 2025, "an imported season still in progress is passed over");
  assert.equal(defaultHubSeason([row(2025), row(2024)]), 2025);
  assert.equal(defaultHubSeason([row(2026, true), row(2025, true)]), 2026, "nothing finished: the newest");
  assert.equal(defaultHubSeason([]), null);
});

test("season source copy: a label and a note for every source, no em-dash", () => {
  const ALL: SeasonSource[] = ["here", "yahoo", "fantrax", "espn", "pasted"];
  assert.deepEqual(Object.keys(SEASON_SOURCE_LABEL).sort(), [...ALL].sort());
  assert.deepEqual(Object.keys(SEASON_SOURCE_NOTE).sort(), [...ALL].sort());
  for (const s of ALL) {
    assert.ok(SEASON_SOURCE_LABEL[s] && !SEASON_SOURCE_LABEL[s].includes("\u2014"), s);
    assert.ok(SEASON_SOURCE_NOTE[s].endsWith(".") && !SEASON_SOURCE_NOTE[s].includes("\u2014"), s);
  }
  // Every source seasonSource can answer has its copy.
  const answers = [seasonSource({ awards: null }, null), seasonSource({ awards: { imported: true, source: "yahoo" } }, null), seasonSource({ awards: { imported: true, source: "csv" } }, null), seasonSource(null, "espn"), seasonSource(null, "fantrax")];
  for (const a of answers) assert.ok(a && SEASON_SOURCE_LABEL[a] && SEASON_SOURCE_NOTE[a], String(a));
});

test("parseSeasonYear: a four-digit year, as a string or a number; null for anything else", () => {
  const cases: [unknown, number | null][] = [
    ["2025", 2025], [2025, 2025],
    ["25", null], ["20250", null], [" 2025", null], ["2025a", null], ["", null], [null, null], [undefined, null], [2025.5, null],
  ];
  for (const [v, want] of cases) assert.equal(parseSeasonYear(v), want, JSON.stringify(v) ?? "undefined");
});

test("missingSeasonViews: what a season does not store, in tab order; matchups only for a head-to-head season", () => {
  const has = (matchups: boolean, draft: boolean, moves: boolean, rosters: boolean) => ({ matchups, draft, moves, rosters });
  assert.deepEqual(missingSeasonViews({ has: has(true, true, true, false), h2h: true }), ["rosters"]);
  assert.deepEqual(missingSeasonViews({ has: has(true, false, false, false), h2h: true }), ["draft", "moves", "rosters"]);
  assert.deepEqual(missingSeasonViews({ has: has(false, false, false, false), h2h: false }), ["draft", "moves", "rosters"], "a roto or points season never had matchups");
  assert.deepEqual(missingSeasonViews({ has: has(false, false, false, false), h2h: true }), ["matchups", "draft", "moves", "rosters"]);
  assert.deepEqual(missingSeasonViews({ has: has(true, true, true, true), h2h: true }), []);
});

test("seasonGapNote: Final's line, verbatim, with a reason only where one covers the source", () => {
  const line = (source: "here" | "yahoo" | "fantrax" | "espn" | "pasted", gap: string | null) => [SEASON_SOURCE_NOTE[source], gap].filter(Boolean).join(" ");
  const note = (season: number, source: "here" | "yahoo" | "fantrax" | "espn" | "pasted", has: [boolean, boolean, boolean, boolean], h2h: boolean) =>
    line(source, seasonGapNote(season, source, missingSeasonViews({ has: { matchups: has[0], draft: has[1], moves: has[2], rosters: has[3] }, h2h })));
  assert.equal(note(2025, "yahoo", [true, true, true, false], true), "Imported from Yahoo. Not stored for 2025: closing rosters.");
  assert.equal(note(2024, "here", [true, false, false, false], true), "Played on Fantasy Baseball Leagues. Not stored for 2024: the draft, moves and closing rosters.");
  assert.equal(note(2023, "fantrax", [false, false, false, false], false), "Imported from Fantrax. Not stored for 2023: the draft, moves and closing rosters.");
  assert.equal(note(2019, "pasted", [false, false, false, false], true), "Standings pasted in by the commissioner. Not stored for 2019: matchups, the draft, moves and closing rosters. Pasted seasons bring standings only.");
  assert.equal(note(2020, "espn", [false, false, false, false], false), "Imported from ESPN. Not stored for 2020: the draft, moves and closing rosters. Seasons pulled from ESPN bring standings only.");
  assert.equal(note(2025, "yahoo", [true, true, true, true], true), "Imported from Yahoo.", "a season storing every view");
  assert.equal(seasonGapNote(2025, "yahoo", missingSeasonViews({ has: { matchups: true, draft: true, moves: true, rosters: true }, h2h: true })), null);
  assert.equal(seasonGapNote(2025, "pasted", []), null, "nothing missing, no line, whatever the source");
  assert.equal(seasonGapNote(2025, null, ["draft"]), "Not stored for 2025: the draft.", "no source, no reason");
  assert.deepEqual(Object.keys(SEASON_GAP_REASON).sort(), ["espn", "pasted"]);
});

test("seasonScope: the league's own season, a past one, or one not played yet; a league with no season reads current (PR 7c)", () => {
  assert.equal(seasonScope(2027, 2027), "current");
  assert.equal(seasonScope(2025, 2027), "past");
  assert.equal(seasonScope(2030, 2027), "future");
  assert.equal(seasonScope(2025, "2027"), "past", "a string season reads as its year");
  assert.equal(seasonScope(2027, "2027"), "current");
  assert.equal(seasonScope(2025, null), "current");
  assert.equal(seasonScope(2025, undefined), "current");
  assert.equal(seasonScope(2025, "soon"), "current");
});

const line = (key: RecordLine["key"], label: string, o: Partial<RecordLine> = {}): RecordLine => ({ key, label, franchiseId: "f1", name: "Aces", value: "1", week: 3, season: 2025, ...o });
const LINES: RecordLine[] = [
  line("best", "Best Week", { franchiseId: "f2", name: "Bats", value: "151.5 pts", week: 7 }),
  line("worst", "Lowest Week"),
  line("rout", "Biggest Win", { value: "by 60 pts" }),
  line("closest", "Closest Win"),
  line("streak", "Longest Win Streak", { value: "5 weeks", week: 9 }),
  line("seasonTotal", "Most Points This Season"),
];
const AWARDS = {
  champion: "f1", championName: "Aces", runnerUp: "f2", runnerUpName: "Bats", bestRecord: "f3", bestRecordName: "Cards", mostPoints: "f2", mostPointsName: "Bats",
  toiletBowlLoser: null, toiletBowlLoserName: "Old Club", places: [{ place: 3, franchiseId: "f4", name: "Dogs" }],
};

test("seasonStrip: Best Record, Most Points, Toilet Bowl Loser, then Top Week; never the podium's rows (PR 7c)", () => {
  const strip = seasonStrip(awardRows(AWARDS, "final"), LINES);
  assert.deepEqual(strip.map((i) => [i.key, i.label, i.name, i.franchiseId]), [
    ["bestRecord", "Best Record", "Cards", "f3"], ["mostPoints", "Most Points", "Bats", "f2"], ["toiletBowl", "Toilet Bowl Loser", "Old Club", null], ["topWeek", "Top Week", "Bats", "f2"],
  ]);
  assert.deepEqual(strip.slice(0, 3).map((i) => [i.value, i.week]), [[null, null], [null, null], [null, null]], "the archive stores the team, not the number");
  assert.deepEqual([strip[3].value, strip[3].week], ["151.5 pts", 7], "Top Week carries the best line's value and week");
  const noBowl = seasonStrip(awardRows({ ...AWARDS, toiletBowlLoserName: null, mostPointsName: null }, "final"), LINES);
  assert.deepEqual(noBowl.map((i) => i.key), ["bestRecord", "topWeek"], "an award with no team drops out");
  assert.deepEqual(seasonStrip(awardRows(AWARDS, "final"), LINES.filter((l) => l.key !== "best")).map((i) => i.key), ["bestRecord", "mostPoints", "toiletBowl"], "no best line, no Top Week");
  assert.deepEqual(seasonStrip(awardRows(AWARDS, "final"), []).map((i) => i.key), ["bestRecord", "mostPoints", "toiletBowl"], "a season with no matchups");
  assert.deepEqual(seasonStrip([], []), []);
});

test("seasonMarks: only the biggest win and the longest streak, in the record book's order (PR 7c)", () => {
  assert.deepEqual(SEASON_MARKS, ["rout", "streak"]);
  assert.deepEqual(seasonMarks(LINES).map((l) => l.label), ["Biggest Win", "Longest Win Streak"]);
  assert.deepEqual(seasonMarks([LINES[4], LINES[2]]).map((l) => l.key), ["streak", "rout"], "the order the lines came in");
  assert.deepEqual(seasonMarks([LINES[0]]), []);
});

// ── The Records view's Season control (League History PR 8b) ────────────────

const RECORD_LIST: RecordSeasonList = {
  seasonYear: 2026,
  live: { season: 2026 },
  seasons: [
    { season: 2025, detail: ["standings"] },
    { season: 2024, detail: ["matchups"] },
    { season: 2023, detail: ["standings"] },
    { season: 2022, detail: ["matchups"], inProgress: true },
    { season: 2021, detail: [] },
  ],
};

test("recordSeasonPicker: All Time, this season while under way, then finished past seasons newest first", () => {
  const all = recordSeasonPicker(RECORD_LIST, null);
  assert.deepEqual(all.choices.map((c) => c.label), [ALL_TIME_LABEL, "2026 (This Season)", "2025", "2024", "2023"], "no in-progress 2022, no 2021 with nothing stored");
  assert.deepEqual(all.choices.map((c) => c.value), ["all", "2026", "2025", "2024", "2023"]);
  assert.deepEqual([all.season, all.value, all.open], [null, "all", null]);
  const y24 = recordSeasonPicker(RECORD_LIST, 2024);
  assert.deepEqual([y24.season, y24.value, y24.open], [2024, "2024", 2024]);
  const now = recordSeasonPicker(RECORD_LIST, 2026);
  assert.deepEqual([now.season, now.value, now.open], [2026, "2026", null], "this season has no full-season link");
  for (const wanted of [2022, 1999]) {
    const p = recordSeasonPicker(RECORD_LIST, wanted);
    assert.deepEqual([p.season, p.value, p.open], [null, "all", null], `${wanted} reads as All Time`);
  }
  const off = recordSeasonPicker({ ...RECORD_LIST, live: null }, 2026);
  assert.ok(!off.choices.some((c) => c.label.includes("(This Season)")));
  assert.equal(off.season, null);
});

test("recordsAwards: a past season's, this season's, or All Time's pick", () => {
  assert.deepEqual(recordsAwards(null, RECORD_LIST), { season: undefined, title: THIS_SEASON_AWARDS });
  assert.deepEqual(recordsAwards(null, { ...RECORD_LIST, live: null }), { season: 2025, title: "2025 Awards" });
  assert.equal(recordsAwards(null, { ...RECORD_LIST, live: null, seasons: [{ season: 2022, detail: ["matchups"], inProgress: true }] }), null);
  assert.deepEqual(recordsAwards(2024, RECORD_LIST), { season: 2024, title: "2024 Awards" });
  assert.deepEqual(recordsAwards(2026, RECORD_LIST), { season: undefined, title: THIS_SEASON_AWARDS });
});

test("the desktop Final's awards: the podium's first two and Best Record with their value, Top Week before the Toilet Bowl", () => {
  const rows = [{ teamKey: "t1", name: "Aces", franchiseId: "A" }, { teamKey: "t2", name: "Bats", franchiseId: null }] as unknown as HistoryStandingRow[];
  const awards = awardRows({ champion: "A", championName: "Aces", runnerUp: null, runnerUpName: "Bats", bestRecord: "A", bestRecordName: "Aces", mostPoints: "A", mostPointsName: "Aces", toiletBowlLoser: null, toiletBowlLoserName: "Gone" }, "final");
  const best = [{ key: "best", label: "Most Categories in a Week", name: "Bats", franchiseId: null, value: "10 cats", week: 7, season: 2025, detail: null }] as unknown as RecordLine[];
  const items = seasonAwardItems(awards, best, rows, (r) => `${r.teamKey} value`, () => null);
  assert.deepEqual(items.map((i) => [i.key, i.value, i.week]), [["champion", "t1 value", null], ["runnerUp", "t2 value", null], ["bestRecord", "t1 value", null], ["mostPoints", null, null], ["topWeek", "10 cats", 7], ["toiletBowl", null, null]]);
});
