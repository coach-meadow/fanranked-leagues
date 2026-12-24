import { test } from "node:test";
import assert from "node:assert/strict";
import { standingPlaces } from "./franchiseHistory";
import {
  SEASON_AWARD_KEYS, seasonAwardKeys, seasonFinishes, seasonPlaces, franchiseHistoryOf, franchiseCard, teamsList, sortFranchises, franchiseSortDir, pinFranchise,
  franchiseCoverageText, franchiseNote, historyCorrectionsOf, franchiseSpanText, teamNameRuns, cardKeyOf, managerGroups, meetingText, headToHeadNote, teamKeyOf, seasonResultText, wltText, seasonFinishText, currentTitleNote, DEFAULT_FRANCHISE_SORT,
  finishScale, trophyCounts, rivalMargin, rivalTotalsText, meetingScore,
  type FranchiseHistoryInput, type FranchiseRow, type FranchiseSeasonInput, type FranchiseSeasonLine, type FranchiseSortKey,
} from "./franchiseHistory";
import { awardHolder } from "./seasonAwards";
import { historyFinals, type ArchiveAwardsFull, type ArchiveLine, type ArchivedSeasonRow, type PastFinal } from "./archivedSeason";
import { bracketEntrants } from "./playoffBracket";
import { titleCounts } from "./recordBook";
import type { HistoryGame, HistoryMatchups, HistoryStandingRow, HistoryStandings } from "./historyShapes";

const current = [{ id: "A", name: "Aces" }, { id: "B", name: "Bats" }, { id: "C", name: "Cards" }, { id: "D", name: "Dogs" }, { id: "E", name: "Eels" }];
const line = (rank: number, name: string, franchiseId: string | null = null) => ({ rank, name, franchiseId, line: "1-1" });
const obj = (m: Map<string, number>) => Object.fromEntries(m);

test("no champion named: no finishes", () => {
  assert.deepEqual(obj(seasonFinishes({ standings: [line(1, "Aces", "A")], awards: {} }, current)), {});
  assert.deepEqual(obj(seasonFinishes({ standings: [line(1, "Aces", "A")], awards: null }, current)), {});
});

test("champion and runner-up ids, places[3], then the remaining lines", () => {
  const s: ArchivedSeasonRow = {
    standings: [line(1, "Bats", "B"), line(2, "Aces", "A"), line(3, "Cards", "C"), line(4, "Dogs", "D"), line(5, "Eels", "E")],
    awards: { champion: "A", championName: "Aces", runnerUp: "C", runnerUpName: "Cards", places: [{ place: 3, franchiseId: "E", name: "Eels" }] },
  };
  assert.deepEqual(obj(seasonFinishes(s, current)), { A: 1, C: 2, E: 3, B: 4, D: 5 });
});

test("a champion named only resolves by a unique current name", () => {
  const s: ArchivedSeasonRow = { standings: [line(1, "Dogs"), line(2, "Aces")], awards: { championName: "Dogs" } };
  assert.deepEqual(obj(seasonFinishes(s, current)), { D: 1, A: 2 });
});

test("an ambiguous champion name places no one but uses up first place", () => {
  const twins = [{ id: "X", name: "Twins" }, { id: "Y", name: "Twins" }, { id: "A", name: "Aces" }];
  const s: ArchivedSeasonRow = { standings: [line(1, "Twins"), line(2, "Aces")], awards: { championName: "Twins" } };
  assert.deepEqual(obj(seasonFinishes(s, twins)), { A: 2 });
});

test("no runner-up named: the second line takes second place", () => {
  const s: ArchivedSeasonRow = { standings: [line(1, "Aces", "A"), line(2, "Bats", "B"), line(3, "Cards", "C")], awards: { champion: "A" } };
  assert.deepEqual(obj(seasonFinishes(s, current)), { A: 1, B: 2, C: 3 });
});

test("a places[1] entry repeating the champion is ignored", () => {
  const s: ArchivedSeasonRow = { standings: [line(1, "Aces", "A"), line(2, "Bats", "B")], awards: { champion: "A", places: [{ place: 1, franchiseId: "B", name: "Bats" }, { place: 2, franchiseId: "A", name: "Aces" }] } };
  assert.deepEqual(obj(seasonFinishes(s, current)), { A: 1, B: 2 }, "place 1 is taken and Aces is already placed, so Bats takes the next open place from its line");
});

test("an unlinked line uses up its place", () => {
  const s: ArchivedSeasonRow = { standings: [line(1, "Aces", "A"), line(2, "Somebody Gone"), line(3, "Bats", "B")], awards: { champion: "A" } };
  assert.deepEqual(obj(seasonFinishes(s, current)), { A: 1, B: 3 });
});

test("a renewed archive: names only, resolved to current teams", () => {
  const s: ArchivedSeasonRow = {
    standings: [line(1, "Bats"), line(2, "Cards"), line(3, "Aces"), line(4, "Old Name")],
    awards: { champion: null, championName: "Bats", runnerUp: null, runnerUpName: "Cards", places: [{ place: 3, franchiseId: null, name: "Aces" }] },
  };
  assert.deepEqual(obj(seasonFinishes(s, current)), { B: 1, C: 2, A: 3 });
});

test("a runner-up whose name no current team carries keeps its line from taking another place", () => {
  const s: ArchivedSeasonRow = { standings: [line(1, "Aces", "A"), line(2, "Gone"), line(3, "Bats", "B")], awards: { champion: "A", runnerUpName: "Gone" } };
  assert.deepEqual(obj(seasonFinishes(s, current)), { A: 1, B: 3 });
});

test("lines are read in rank order", () => {
  const s: ArchivedSeasonRow = { standings: [line(3, "Cards", "C"), line(1, "Aces", "A"), line(2, "Bats", "B")], awards: { champion: "A" } };
  assert.deepEqual(obj(seasonFinishes(s, current)), { A: 1, B: 2, C: 3 });
});

test("property: places are unique and each franchise is placed once, across random archives", () => {
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const names = ["Aces", "Bats", "Cards", "Dogs", "Eels", "Gone", "Twins"];
  const teams = [...current, { id: "T1", name: "Twins" }, { id: "T2", name: "Twins" }];
  for (let i = 0; i < 300; i++) {
    const n = 2 + Math.floor(rand() * 6);
    const standings = Array.from({ length: n }, (_, r) => { const name = pick(names); const t = teams.find((x) => x.name === name); return line(r + 1, name, rand() < 0.5 && t ? t.id : null); });
    const ref = () => (rand() < 0.5 ? pick(teams).id : null);
    const awards = {
      champion: ref(), championName: rand() < 0.8 ? pick(names) : null, runnerUp: ref(), runnerUpName: rand() < 0.5 ? pick(names) : null,
      places: rand() < 0.5 ? Array.from({ length: 1 + Math.floor(rand() * 3) }, () => ({ place: 1 + Math.floor(rand() * 5), franchiseId: ref(), name: pick(names) })) : null,
    };
    const m = seasonFinishes({ standings, awards }, teams);
    const places = Array.from(m.values());
    assert.equal(new Set(places).size, places.length, `unique places in case ${i}`);
    assert.ok(places.every((p) => Number.isInteger(p) && p >= 1), `whole places in case ${i}`);
  }
});

// ---- League History PR 9a: seasonFinishes becomes the current-franchise subset of seasonPlaces. ----

/** seasonFinishes as it was before PR 9a (franchiseHistory.ts at 1543d0c4), pasted verbatim: the parity reference. */
function oldSeasonFinishes(s: ArchivedSeasonRow, current: readonly { id: string; name: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  const awards = s.awards;
  if (!awards?.champion && !awards?.championName) return out;
  const teams = [...current];
  const usedPlaces = new Set<number>();
  const placedIds = new Set<string>();
  const placedNames = new Set<string>();
  const place = (n: number, id: string | null, name: string | null | undefined) => {
    usedPlaces.add(n);
    if (id) { out.set(id, n); placedIds.add(id); }
    if (name) placedNames.add(name);
  };
  place(1, awardHolder(awards.champion, awards.championName, teams), awards.championName);
  if (awards.runnerUp || awards.runnerUpName) place(2, awardHolder(awards.runnerUp, awards.runnerUpName, teams), awards.runnerUpName);
  const places = (Array.isArray(awards.places) ? awards.places : [])
    .map((p) => ({ n: Number(p.place), p }))
    .filter((x) => Number.isInteger(x.n) && x.n >= 1)
    .sort((a, b) => a.n - b.n);
  for (const { n, p } of places) {
    const id = awardHolder(p.franchiseId, p.name, teams);
    if (usedPlaces.has(n) || (id && placedIds.has(id))) continue;
    place(n, id, p.name);
  }
  const lines: ArchiveLine[] = (Array.isArray(s.standings) ? s.standings : []).filter((l: ArchiveLine) => l && typeof l === "object");
  const ranked = [...lines].sort((a, b) => Number(a.rank) - Number(b.rank));
  let next = 1;
  for (const l of ranked) {
    const id = l.franchiseId ? String(l.franchiseId) : awardHolder(null, l.name, teams);
    if ((id && placedIds.has(id)) || (l.name && placedNames.has(l.name))) continue;
    while (usedPlaces.has(next)) next++;
    place(next, id, l.name);
  }
  return out;
}

/** A seeded generator for the parity tests: a 32-bit LCG kept exact with Math.imul, so its period is 2^32. (The float
 *  form `(seed * 1103515245 + 12345) % 2^31` loses bits past 2^53 and repeats after about 10,000 draws.) */
const seeded = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

/** The old answer for the current franchises only, in the order the old map wrote them. */
const currentOnly = (m: Map<string, number>, teams: readonly { id: string }[]) => Object.fromEntries(Array.from(m).filter(([k]) => teams.some((t) => t.id === k)));
const archive = (standings: unknown[], awards: Record<string, unknown> | null): ArchivedSeasonRow => ({ standings, awards: awards as ArchiveAwardsFull | null });
const yl = (rank: number, name: string, franchiseId: string | null, manager: string | null = null, managerId: string | null = null, rec = "10-10") =>
  ({ rank, franchiseId, name, line: rec, ...(manager ? { manager } : {}), ...(managerId ? { managerId } : {}) });

/** Each archive shape a writer produces (spec-pr9 section 2.1): award ids and names come from the line they name. */
const WRITER_FIXTURES: { label: string; row: ArchivedSeasonRow; teams?: { id: string; name: string }[] }[] = [
  {
    label: "a rollover season with all ids",
    row: archive([line(1, "Bats", "B"), line(2, "Aces", "A"), line(3, "Cards", "C"), line(4, "Dogs", "D"), line(5, "Eels", "E")],
      { champion: "A", championName: "Aces", runnerUp: "B", runnerUpName: "Bats", bestRecord: "B", bestRecordName: "Bats", mostPoints: "B", mostPointsName: "Bats", playoffChampion: true, toiletBowlLoser: null, toiletBowlLoserName: null, places: [] }),
  },
  {
    label: "a Yahoo import with two unlinked teams carrying guids",
    row: archive([yl(1, "Aces", "A", "Ann", "GA"), yl(2, "Bombers", null, "Gus", "G1"), yl(3, "Cards", "C", "Cy", "GC"), yl(4, "Dingers", null, "Hal", "G2"), yl(5, "Dogs", "D", "Dee", "GD")],
      { champion: null, championName: "Bombers", runnerUp: "A", runnerUpName: "Aces", bestRecord: "A", bestRecordName: "Aces", mostPoints: null, mostPointsName: "Bombers", playoffChampion: true, imported: true, source: "yahoo", note: null }),
  },
  {
    label: "a CSV season, names only, one matching a current name",
    row: archive([yl(1, "Old Timers", null, null, null, "812 pts"), yl(2, "Cards", null, null, null, "790 pts"), yl(3, "Nobody", null, null, null, "700 pts")],
      { champion: null, championName: "Old Timers", runnerUp: null, runnerUpName: "Cards", bestRecord: null, bestRecordName: "Old Timers", mostPoints: null, mostPointsName: "Old Timers", playoffChampion: true, imported: true, source: "csv", note: null }),
  },
  {
    label: "a renewed season with null ids in lines and awards",
    row: archive([line(1, "Bats"), line(2, "Aces"), line(3, "Cards"), line(4, "Gone Guys")],
      { champion: null, championName: "Aces", runnerUp: null, runnerUpName: "Bats", bestRecord: null, bestRecordName: "Bats", mostPoints: null, mostPointsName: "Bats", playoffChampion: true, toiletBowlLoser: null, toiletBowlLoserName: "Gone Guys", places: [{ place: 3, franchiseId: null, name: "Cards" }], renewedFrom: "old-league" }),
  },
  {
    label: "placements (#2232)",
    row: archive([line(1, "Bats", "B"), line(2, "Aces", "A"), line(3, "Dogs", "D"), line(4, "Cards", "C"), line(5, "Eels", "E")],
      { champion: "A", championName: "Aces", runnerUp: "D", runnerUpName: "Dogs", playoffChampion: true, toiletBowlLoser: "C", toiletBowlLoserName: "Cards", places: [{ place: 3, franchiseId: "E", name: "Eels" }, { place: 5, franchiseId: "B", name: "Bats" }] }),
  },
  {
    label: "a duplicate name in one season (an import names the first line with it)",
    row: archive([yl(1, "Sluggers", null), yl(2, "Bats", "B"), yl(3, "Sluggers", null), yl(4, "Aces", "A")],
      { champion: null, championName: "Sluggers", runnerUp: "B", runnerUpName: "Bats", playoffChampion: true, imported: true, source: "csv" }),
  },
  {
    // buildArchiveSeason's output (server/hosted/historyImport.ts) for a Fantrax season whose runner-up "Slugger Bros"
    // matches no line: the writer takes the first line that is not the champion's, Bob's unlinked "Sluggers".
    label: "an import whose runner-up matches no line, so it takes the next line, which shares the linked champion's name",
    row: archive([yl(1, "Sluggers", "A", "Ann", null, "10-2"), yl(2, "Sluggers", null, "Bob", null, "9-3"), yl(3, "Bats", "B", "Cy", null, "5-7")],
      { champion: "A", championName: "Sluggers", runnerUp: null, runnerUpName: "Sluggers", bestRecord: "A", bestRecordName: "Sluggers", mostPoints: null, mostPointsName: null, playoffChampion: true, imported: true, source: "fantrax", note: null }),
  },
  {
    label: "a name two current teams share",
    teams: [{ id: "X", name: "Twins" }, { id: "Y", name: "Twins" }, { id: "A", name: "Aces" }],
    row: archive([line(1, "Twins"), line(2, "Aces"), line(3, "Twins")], { champion: null, championName: "Twins", runnerUp: null, runnerUpName: "Aces", playoffChampion: true, imported: true, source: "csv" }),
  },
  {
    label: "a line whose franchise was deleted (line and award carry the gone id)",
    row: archive([line(1, "Ghosts", "GONE"), line(2, "Aces", "A"), line(3, "Bats", "B")],
      { champion: "GONE", championName: "Ghosts", runnerUp: "A", runnerUpName: "Aces", bestRecord: "GONE", bestRecordName: "Ghosts", playoffChampion: true, places: [] }),
  },
  { label: "an archive naming no champion", row: archive([line(1, "Aces", "A"), line(2, "Bats", "B")], { champion: null, championName: null, runnerUp: "B", runnerUpName: "Bats" }) },
  { label: "an archive with no awards", row: archive([line(1, "Aces", "A")], null) },
  {
    label: "one manager with two teams",
    row: archive([yl(1, "Bombers", null, "Gus", "G1"), yl(2, "Aces", "A", "Ann", "GA"), yl(3, "Dingers", null, "Gus", "G1"), yl(4, "Mashers", null, "Mo")],
      { champion: null, championName: "Bombers", runnerUp: "A", runnerUpName: "Aces", playoffChampion: true, imported: true, source: "yahoo" }),
  },
  {
    label: "a champion that is also named as a placement (the skip tests unchanged)",
    row: archive([line(1, "Aces", "A"), line(2, "Bats", "B"), line(3, "Cards", "C"), line(4, "Dogs", "D"), line(5, "Eels", "E")],
      { champion: "A", championName: "Aces", runnerUp: "B", runnerUpName: "Bats", places: [{ place: 3, franchiseId: "A", name: "Aces" }, { place: 4, franchiseId: "C", name: "Cards" }] }),
  },
  {
    label: "a fun league's close (points lines, the leader's id)",
    row: archive([yl(1, "Cards", "C", null, null, "812 pts"), yl(2, "Aces", "A", null, null, "790 pts"), yl(3, "Gone Club", "GONE2", null, null, "")],
      { champion: "C", championName: "Cards", runnerUp: "A", runnerUpName: "Aces", playoffChampion: false, closedBy: "auto" }),
  },
];

test("parity: seasonFinishes gives every current franchise the place the old rule gave it, and nothing else", () => {
  for (const f of WRITER_FIXTURES) {
    const teams = f.teams ?? current;
    const got = obj(seasonFinishes(f.row, teams));
    assert.deepEqual(got, currentOnly(oldSeasonFinishes(f.row, teams), teams), f.label);
    assert.deepEqual(Object.keys(got), Object.keys(currentOnly(oldSeasonFinishes(f.row, teams), teams)), `${f.label}: same order`);
    assert.ok(Object.keys(got).every((k) => teams.some((t) => t.id === k)), `${f.label}: current franchises only`);
  }
});

test("parity: random writer-shaped archives (rollover, renewed, import) place every current franchise as before", () => {
  const rand = seeded(11);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const teams = [...current, { id: "T1", name: "Twins" }, { id: "T2", name: "Twins" }];
  const names = ["Aces", "Bats", "Cards", "Dogs", "Eels", "Twins", "Gone", "Old Club", "Sluggers"];
  const ids = [...teams.map((t) => t.id), "GONE1", "GONE2"];
  const managers = [null, "Gus", "Hal", " gus ", "Mo"];
  for (let i = 0; i < 600; i++) {
    const mode = pick(["rollover", "renewed", "import"] as const);
    const n = 2 + Math.floor(rand() * 7);
    const lines: ReturnType<typeof yl>[] = [];
    for (let r = 0; r < n; r++) {
      const id = mode === "renewed" ? null : mode === "rollover" || rand() < 0.5 ? pick(ids) : null;
      const manager = mode === "import" ? pick(managers) : null;
      const managerId = manager && rand() < 0.5 ? `G-${manager.trim().toLowerCase()}` : null;
      // An import often repeats the line above's name (two teams one season called the same).
      const name = mode === "import" && r > 0 && rand() < 0.3 ? lines[r - 1].name : pick(names);
      lines.push(yl(r + 1, name, id, manager, managerId));
    }
    // A writer takes an award from a line: rollover by the line's id; an import by the first line with the name, or,
    // when the name matches no line, the top line for the champion and the first other line for the runner-up
    // (buildArchiveSeason).
    const from = (l: (typeof lines)[number]) => (mode === "import" ? lines.find((x) => x.name === l.name)! : l);
    const champ = mode === "import" && rand() < 0.4 ? lines[0] : from(pick(lines));
    const runner = rand() < 0.7 ? (mode === "import" && rand() < 0.5 ? lines.find((x) => x !== champ) ?? null : from(pick(lines))) : null;
    const places = mode !== "import" && rand() < 0.5 ? Array.from({ length: 1 + Math.floor(rand() * 3) }, () => { const l = pick(lines); return { place: 1 + Math.floor(rand() * n), franchiseId: l.franchiseId, name: l.name }; }) : null;
    const awards = rand() < 0.1 ? {} : { champion: champ.franchiseId, championName: champ.name, runnerUp: runner?.franchiseId ?? null, runnerUpName: runner?.name ?? null, places };
    const row = archive([...lines].sort(() => rand() - 0.5), awards);
    assert.deepEqual(obj(seasonFinishes(row, teams)), currentOnly(oldSeasonFinishes(row, teams), teams), `case ${i} (${mode}): ${JSON.stringify(row)}`);
  }
});

test("parity: any archive, hand-edited or not, places every current franchise as before, in the same order", () => {
  // Awards here need not come from any line: ids and names are drawn apart, so the shapes no writer produces are in.
  const rand = seeded(23);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const teams = [...current, { id: "T1", name: "Twins" }, { id: "T2", name: "Twins" }];
  const names = ["Aces", "Bats", "Cards", "Twins", "Gone", "Old Aces", "Sluggers", "sluggers"];
  const ids = [null, null, ...teams.map((t) => t.id), "GONE1", "GONE2"];
  const managers = [null, null, "Gus", "Hal", " gus "];
  for (let i = 0; i < 1000; i++) {
    const n = 1 + Math.floor(rand() * 7);
    const lines = Array.from({ length: n }, (_, r) => { const manager = pick(managers); return yl(r + 1, pick(names), pick(ids), manager, manager && rand() < 0.5 ? "G1" : null); });
    const ref = () => ({ id: pick(ids), name: rand() < 0.8 ? pick(names) : null });
    const c = ref(), r = ref();
    const places = rand() < 0.5 ? Array.from({ length: 1 + Math.floor(rand() * 3) }, () => { const p = ref(); return { place: 1 + Math.floor(rand() * (n + 1)), franchiseId: p.id, name: p.name }; }) : null;
    const row = archive([...lines].sort(() => rand() - 0.5), { champion: c.id, championName: c.name, runnerUp: rand() < 0.7 ? r.id : null, runnerUpName: rand() < 0.7 ? r.name : null, places });
    const want = Object.entries(currentOnly(oldSeasonFinishes(row, teams), teams));
    assert.deepEqual(Array.from(seasonFinishes(row, teams)), want, `case ${i}: ${JSON.stringify(row)}`);
  }
});

test("hand-edited shapes: an award naming, by name only, a line that carries a current id places that franchise as before", () => {
  // Aces played as "Old Aces" and was renamed since, and the award lost its id. Only awardHolder places a current
  // franchise, so the old answer stands: no one under the award, and the line skipped by name.
  const row = archive([line(1, "Old Aces", "A"), line(2, "Bats", "B"), line(3, "Cards", "C")], { champion: null, championName: "Old Aces" });
  assert.deepEqual(obj(seasonFinishes(row, current)), currentOnly(oldSeasonFinishes(row, current), current));
  assert.deepEqual(obj(seasonFinishes(row, current)), { B: 2, C: 3 });
  assert.deepEqual(obj(seasonPlaces(row, current)), { "t:old aces": 1, B: 2, C: 3 }, "the award keeps its own name key");
  // An award whose id is no current franchise and no line carries: its name finds a line with a current id.
  const goneId = archive([line(1, "Old Aces", "A"), line(2, "Bats", "B")], { champion: "GONE", championName: "Old Aces" });
  assert.deepEqual(obj(seasonFinishes(goneId, current)), currentOnly(oldSeasonFinishes(goneId, current), current));
  assert.deepEqual(obj(seasonFinishes(goneId, current)), { B: 2 });
  assert.deepEqual(obj(seasonPlaces(goneId, current)), { "f:GONE": 1, B: 2 });
});

test("an import's runner-up taken from the next line keeps the linked champion's title, and the team that left takes second", () => {
  const f = WRITER_FIXTURES.find((x) => x.label.startsWith("an import whose runner-up matches no line"))!;
  assert.deepEqual(obj(seasonFinishes(f.row, current)), { A: 1, B: 3 });
  assert.deepEqual(obj(seasonPlaces(f.row, current)), { A: 1, "m:bob": 2, B: 3 }, "Bob's unlinked line was the runner-up");
});

test("seasonPlaces: a line whose name key an earlier line holds takes its place under no key", () => {
  // "bombers" is not "Bombers", so the name skip lets it take a place; before, it took the place under Bombers' key.
  const row = archive([yl(1, "Aces", "A"), yl(2, "Dingers", null, "Bob"), yl(3, "Bombers", null, "Bob"), yl(4, "bombers", null), yl(5, "Bats", "B")], { champion: "A", championName: "Aces" });
  assert.deepEqual(obj(seasonPlaces(row, current)), { A: 1, "m:bob": 2, "t:bombers": 3, B: 5 });
  assert.deepEqual(obj(seasonFinishes(row, current)), { A: 1, B: 5 });
});

test("seasonPlaces keeps the teams that left, each under its franchise key", () => {
  const row = archive([yl(1, "Ghosts", "GONE"), yl(2, "Bombers", null, "Gus", "G1"), yl(3, "Mashers", null, "Mo"), yl(4, "Pasted", null), yl(5, "Aces", "A"), yl(6, "Dingers", null, "Gus", "G1")],
    { champion: "GONE", championName: "Ghosts", runnerUp: null, runnerUpName: "Bombers" });
  assert.deepEqual(obj(seasonPlaces(row, current)), { "f:GONE": 1, "g:G1": 2, "m:mo": 3, "t:pasted": 4, A: 5, "t:dingers": 6 });
  assert.deepEqual(obj(seasonFinishes(row, current)), { A: 5 });
});

// ---- League History PR 9b: past awards as franchise keys (seasonAwardKeys), the trophy case's past loop. ----

/** trophies.ts' past loop as it was before PR 9b, pasted: the awards one franchise held in one archived season. */
function oldPast(aw: ArchiveAwardsFull, franchiseId: string, teams: readonly { id: string; name: string }[]): string[] {
  const a = aw as Record<string, string | null | undefined>;
  const out: string[] = [];
  for (const k of ["champion", "runnerUp", "bestRecord", "mostPoints"]) if (awardHolder(a[k], a[`${k}Name`], teams) === franchiseId) out.push(k);
  return out;
}

test("seasonAwardKeys gives every current franchise the awards the trophy case's old loop gave it", () => {
  for (const f of WRITER_FIXTURES) {
    const teams = f.teams ?? current;
    const got = seasonAwardKeys(f.row, teams);
    for (const t of teams) assert.deepEqual(got.filter((a) => a.key === t.id).map((a) => a.award), oldPast(f.row.awards ?? {}, t.id, teams), `${f.label}: ${t.id}`);
  }
});

test("seasonAwardKeys: SEASON_AWARD_KEYS order, teams that left under their keys, an award nobody holds left out", () => {
  assert.deepEqual(SEASON_AWARD_KEYS, ["champion", "runnerUp", "bestRecord", "mostPoints"]);
  const yahoo = WRITER_FIXTURES.find((x) => x.label.startsWith("a Yahoo import"))!;
  assert.deepEqual(seasonAwardKeys(yahoo.row, current), [{ award: "champion", key: "g:G1" }, { award: "runnerUp", key: "A" }, { award: "bestRecord", key: "A" }, { award: "mostPoints", key: "g:G1" }]);
  const gone = WRITER_FIXTURES.find((x) => x.label.startsWith("a line whose franchise was deleted"))!;
  assert.deepEqual(seasonAwardKeys(gone.row, current), [{ award: "champion", key: "f:GONE" }, { award: "runnerUp", key: "A" }, { award: "bestRecord", key: "f:GONE" }]);
  assert.deepEqual(seasonAwardKeys(archive([line(1, "Aces", "A")], null), current), []);
});

// ---- League History PR 9b: a commissioner's aliases link past teams on read. ----

test("with no aliases every parity fixture places as before", () => {
  for (const f of WRITER_FIXTURES) {
    const teams = f.teams ?? current;
    assert.deepEqual(Array.from(seasonPlaces(f.row, teams, {})), Array.from(seasonPlaces(f.row, teams)), f.label);
    assert.deepEqual(obj(seasonFinishes(f.row, teams, {})), currentOnly(oldSeasonFinishes(f.row, teams), teams), f.label);
    assert.deepEqual(seasonAwardKeys(f.row, teams, {}), seasonAwardKeys(f.row, teams), f.label);
  }
});

test("with an alias the aliased franchise takes the line's place and awards", () => {
  const teams = [{ id: "A", name: "Aces" }, { id: "B", name: "Bats" }, { id: "E", name: "Eels" }];
  const row = archive([yl(1, "Bombers", null, "Gus", "G1"), yl(2, "Aces", "A", "Ann"), yl(3, "Bats", "B", "Bo")],
    { champion: null, championName: "Bombers", runnerUp: "A", runnerUpName: "Aces", mostPoints: null, mostPointsName: "Bombers", imported: true, source: "yahoo" });
  assert.deepEqual(obj(seasonFinishes(row, teams)), { A: 2, B: 3 });
  assert.deepEqual(obj(seasonFinishes(row, teams, { "m:gus": "E" })), { E: 1, A: 2, B: 3 });
  assert.deepEqual(seasonAwardKeys(row, teams, { "m:gus": "E" }), [{ award: "champion", key: "E" }, { award: "runnerUp", key: "A" }, { award: "mostPoints", key: "E" }]);
});

// ---- League History PR 9b: All-Time Standings and the Franchise Card (franchiseHistoryOf), on one fixture league. ----
//
// Current teams Aces, Bats, Cards, Dogs, Eels (A to E), today's playoff field four. 2020 an ESPN head-to-head season (records
// in the lines, no weekly games); 2021 an ESPN roto pull ("0-0" lines); 2022 Yahoo before game flags (six seeds, a mixed
// playoff week, Gus's unlinked "Bombers" under guid G); 2023 Yahoo with game flags (Gus as "Dingers", a first-round bye,
// a mixed playoff week, Mashers with no standings row, a "Ghost Team" with neither a row nor a line); 2024 played here
// (a title bracket, a placement game, a toilet bowl, a team that left); 2025 pasted points lines.

const CUR = [{ id: "A", name: "Aces" }, { id: "B", name: "Bats" }, { id: "C", name: "Cards" }, { id: "D", name: "Dogs" }, { id: "E", name: "Eels" }];
const al = (rank: number, name: string, franchiseId: string | null, line: string, extra: Record<string, unknown> = {}) => ({ rank, name, franchiseId, line, ...extra });
const row = (rank: number, teamKey: string, name: string, franchiseId: string | null, rec: [number, number], seed: number | null, extra: Partial<HistoryStandingRow> = {}): HistoryStandingRow =>
  ({ teamKey, name, franchiseId, manager: null, rank, wins: rec[0], losses: rec[1], ties: 0, pct: null, pointsFor: null, gamesBack: null, playoffSeed: seed, stats: {}, ...extra });
const standings = (rows: HistoryStandingRow[]): HistoryStandings => ({ format: "h2h_categories", categories: ["HR"], rows, champion: null, runnerUp: null, playoffs: true, leagueName: null, teams: rows.length });
const side = (teamKey: string, name: string, franchiseId: string | null) => ({ teamKey, name, franchiseId, points: null, stats: {} });
const cat = (a: ReturnType<typeof side>, b: ReturnType<typeof side>, won: boolean, flags: { consolation?: boolean } = {}): HistoryGame => ({ a, b, result: { kind: "h2h_categories", wins: won ? 4 : 2, losses: won ? 2 : 4, ties: 0, perCategory: [{ cat: "HR", a: 3, b: 1, winner: "a" }] }, ...(flags.consolation != null ? { playoff: true, consolation: flags.consolation } : {}) });
const week = (w: number, games: HistoryGame[], o: { playoff?: boolean; consolation?: boolean; round?: number | null } = {}) => ({ week: w, start: null, end: null, playoff: !!o.playoff, consolation: !!o.consolation, round: o.round ?? null, games });
const matchups = (weeks: ReturnType<typeof week>[]): HistoryMatchups => ({ format: "h2h_categories", categories: ["HR"], weeks, startWeek: 1, endWeek: weeks[weeks.length - 1].week, playoffStartWeek: null });
/** The server's mapping of imported finals (server/hosted/franchiseHistory franchiseHistoryInput). */
function imported(m: HistoryMatchups, season: number) {
  const f = historyFinals(m, season);
  const finals: PastFinal[] = f.rows.map((r) => ({ franchiseA: r.franchiseA, franchiseB: r.franchiseB, week: r.week, season, result: r.result, playoffRound: r.playoffRound, bracket: r.bracket, gameFlag: r.gameFlag }));
  return { finals, unlinked: new Map(Array.from(f.teams).filter(([, t]) => !t.linked).map(([id, t]) => [id, t.name] as [string, string])) };
}
const own = (season: number, week: number, a: string, b: string, ap: number, bp: number, o: { playoffRound?: number; bracket?: string } = {}): PastFinal =>
  ({ franchiseA: a, franchiseB: b, week, season, result: { kind: "h2h_points", a: ap, b: bp, winner: ap > bp ? "a" : "b" }, playoffRound: o.playoffRound ?? null, bracket: o.bracket ?? null });

const A = side("t.1", "Aces", "A"), B = side("t.2", "Bats", "B"), C = side("t.3", "Cards", "C"), D = side("t.4", "Dogs", "D");

// 2022 Yahoo, pulled before game flags: six seeds, today's field four, a mixed playoff week with no game flags.
const BOMB = side("t.5", "Bombers", null), MASH = side("t.6", "Mashers", null);
const m22 = imported(matchups([
  week(1, [cat(A, B, true), cat(C, D, true), cat(BOMB, MASH, true)]),
  week(20, [cat(C, A, true), cat(B, D, true), cat(BOMB, MASH, false)], { playoff: true, round: 1 }),
]), 2022);
// 2023 Yahoo with game flags: Gus's team is "Dingers" now (guid G), a first-round bye for Aces, a mixed playoff week,
// Mashers with no standings row, and a team with neither a row nor a line.
const DING = side("t.5", "Dingers", null), MASH23 = side("t.6", "Mashers", null), GHOST = side("t.9", "Ghost Team", null);
const m23 = imported(matchups([
  week(1, [cat(A, B, true), cat(DING, C, true), cat(GHOST, D, false)]),
  week(20, [cat(B, DING, true, { consolation: false }), cat(C, D, true, { consolation: true })], { playoff: true, round: 1 }),
  week(21, [cat(A, B, true, { consolation: false }), cat(MASH23, D, true, { consolation: true })], { playoff: true, round: 2 }),
]), 2023);

const season = (s: Partial<FranchiseSeasonInput> & Pick<FranchiseSeasonInput, "season" | "archive">): FranchiseSeasonInput =>
  ({ source: "here", detail: ["standings"], standings: null, finals: [], finalsFrom: null, unlinked: new Map(), ...s });

const SEASONS: FranchiseSeasonInput[] = [
  // 2020 ESPN head to head: records in the lines, no weekly games stored.
  season({ season: 2020, source: "espn", archive: { standings: [al(1, "Aces", "A", "10-4"), al(2, "Bats", "B", "8-6"), al(3, "Cards", "C", "6-8"), al(4, "Dogs", "D", "4-10")], awards: { champion: "A", championName: "Aces", runnerUp: "B", runnerUpName: "Bats", imported: true, source: "espn" } } }),
  // 2021 ESPN roto: every line "0-0".
  season({ season: 2021, source: "espn", archive: { standings: [al(1, "Bats", "B", "0-0"), al(2, "Aces", "A", "0-0"), al(3, "Cards", "C", "0-0"), al(4, "Dogs", "D", "0-0")], awards: { champion: "B", championName: "Bats", runnerUp: "A", runnerUpName: "Aces", imported: true, source: "espn" } } }),
  season({
    season: 2022, source: "yahoo", detail: ["standings", "matchups"], finalsFrom: "import", ...m22,
    standings: standings([row(1, "t.3", "Cards", "C", [9, 3], 1), row(2, "t.1", "Aces", "A", [8, 4], 2), row(3, "t.2", "Bats", "B", [7, 5], 3), row(4, "t.4", "Dogs", "D", [6, 6], 4), row(5, "t.5", "Bombers", null, [5, 7], 5, { manager: "Gus", managerId: "G" }), row(6, "t.6", "Mashers", null, [1, 11], 6, { manager: "Mo" })]),
    archive: { standings: [al(1, "Cards", "C", "9-3"), al(2, "Aces", "A", "8-4"), al(3, "Bats", "B", "7-5"), al(4, "Dogs", "D", "6-6"), al(5, "Bombers", null, "5-7", { manager: "Gus", managerId: "G" }), al(6, "Mashers", null, "1-11", { manager: "Mo" })],
      awards: { champion: "C", championName: "Cards", runnerUp: "A", runnerUpName: "Aces", bestRecord: "C", bestRecordName: "Cards", mostPoints: null, mostPointsName: "Bombers", imported: true, source: "yahoo" } },
  }),
  season({
    season: 2023, source: "yahoo", detail: ["standings", "matchups"], finalsFrom: "import", ...m23,
    standings: standings([row(1, "t.1", "Aces", "A", [10, 2], 1), row(2, "t.2", "Bats", "B", [8, 4], 2), row(3, "t.5", "Dingers", null, [7, 5], 3, { manager: "Gus", managerId: "G" }), row(4, "t.3", "Cards", "C", [5, 7], null), row(5, "t.4", "Dogs", "D", [3, 9], null)]),
    archive: { standings: [al(1, "Aces", "A", "10-2"), al(2, "Bats", "B", "8-4"), al(3, "Dingers", null, "7-5", { manager: "Gus", managerId: "G" }), al(4, "Cards", "C", "5-7"), al(5, "Dogs", "D", "3-9"), al(6, "Mashers", null, "2-10", { manager: "Mo" })],
      awards: { champion: "A", championName: "Aces", runnerUp: "B", runnerUpName: "Bats", bestRecord: "A", bestRecordName: "Aces", mostPoints: null, mostPointsName: "Dingers", imported: true, source: "yahoo" } },
  }),
  // 2024 played here: a title bracket, a placement game, a toilet bowl, and a team that left (its franchise deleted).
  season({
    season: 2024, source: "here", detail: ["standings", "matchups"], finalsFrom: "own",
    finals: [
      own(2024, 1, "A", "B", 10, 8), own(2024, 1, "C", "D", 9, 7), own(2024, 1, "E", "GONE", 5, 6),
      own(2024, 2, "B", "C", 8, 6), own(2024, 2, "D", "E", 7, 3), own(2024, 2, "GONE", "A", 4, 9),
      own(2024, 3, "A", "GONE", 11, 2, { playoffRound: 1 }), own(2024, 3, "B", "C", 6, 5, { playoffRound: 1 }), own(2024, 3, "D", "E", 4, 5, { playoffRound: 1, bracket: "toilet" }),
      own(2024, 4, "B", "A", 9, 8, { playoffRound: 2 }), own(2024, 4, "C", "GONE", 7, 1, { playoffRound: 2, bracket: "place3" }), own(2024, 4, "E", "D", 6, 2, { playoffRound: 2, bracket: "toilet" }),
    ],
    archive: { standings: [al(1, "Aces", "A", "2-0"), al(2, "Bats", "B", "1-1"), al(3, "Cards", "C", "1-1"), al(4, "Old Club", "GONE", "1-1"), al(5, "Dogs", "D", "1-1"), al(6, "Eels", "E", "0-2")],
      awards: { champion: "B", championName: "Bats", runnerUp: "A", runnerUpName: "Aces", bestRecord: "A", bestRecordName: "Aces", mostPoints: "A", mostPointsName: "Aces", toiletBowlLoser: "D", toiletBowlLoserName: "Dogs", places: [{ place: 3, franchiseId: "C", name: "Cards" }] } },
  }),
  // 2025 pasted: names only, points lines.
  season({ season: 2025, source: "pasted", archive: { standings: [al(1, "Dogs", null, "812 pts"), al(2, "Aces", null, "790 pts"), al(3, "Bats", null, "700 pts"), al(4, "Cards", null, "650 pts"), al(5, "Eels", null, "600 pts")], awards: { champion: null, championName: "Dogs", runnerUp: null, runnerUpName: "Aces", imported: true, source: "csv" } } }),
];

const INPUT: FranchiseHistoryInput = { current: CUR, aliases: {}, playoffTeams: 4, seasons: SEASONS };

const H = franchiseHistoryOf(INPUT);
const rowOf = (key: string) => H.teams.find((t) => t.key === key)!;
const lineOf = (key: string, season: number) => H.seasons[key].find((l) => l.season === season)!;

test("franchiseHistoryOf: records count the seasons played head to head only", () => {
  assert.deepEqual(rowOf("A").record, { w: 30, l: 10, t: 0 }, "2020 by its lines, 2022 and 2023 by the import's format, 2024 by its games");
  assert.equal(rowOf("A").recordSeasons, 4);
  assert.deepEqual([lineOf("A", 2021).h2h, lineOf("A", 2021).record, lineOf("A", 2021).line], [null, null, "0-0"], "an ESPN roto season's 0-0 counts for nothing");
  assert.deepEqual([lineOf("A", 2025).h2h, lineOf("A", 2025).record, lineOf("A", 2025).line], [false, null, "790 pts"]);
  assert.deepEqual([lineOf("A", 2020).h2h, lineOf("A", 2024).h2h], [true, true]);
  assert.equal(rowOf("A").pct, ".750");
  assert.equal(rowOf("E").pct, ".000");
  assert.deepEqual([rowOf("A").name, rowOf("A").teamName, rowOf("A").teamNames.map((t) => t.name)], ["Aces", "Aces", ["Aces", "Aces", "Aces", "Aces", "Aces", "Aces"]], "no manager known: the team's name");
});

test("franchiseHistoryOf: titles are titleCounts', and each equals the seasons with result Champion", () => {
  const counts = titleCounts(SEASONS.map((s) => ({ season: s.season, standings: s.archive.standings, awards: s.archive.awards })), CUR, (id) => CUR.find((c) => c.id === id)?.name);
  for (const t of counts) assert.deepEqual(H.titles[t.key], t.seasons, t.key);
  for (const r of H.teams) assert.equal(r.titles, H.seasons[r.key].filter((l) => l.result === "Champion").length, r.key);
  assert.deepEqual(H.titles.A, [2020, 2023]);
  assert.equal(rowOf("A").runnerUp, 4);
});

test("franchiseHistoryOf: who made the playoffs, by title games, by the Season Viewer's entrants, or unknown", () => {
  // 2023 by its title games: the bye team made it; a consolation team in the mixed week did not.
  assert.deepEqual(["A", "B", "g:G", "C", "D", "m:mo"].map((k) => lineOf(k, 2023).result), ["Champion", "Runner-Up", "Made Playoffs", "Missed Playoffs", "Missed Playoffs", "Missed Playoffs"]);
  // 2024 by its title bracket: the toilet bowl teams missed.
  assert.deepEqual(["B", "A", "C", "f:GONE", "D", "E"].map((k) => lineOf(k, 2024).result), ["Champion", "Runner-Up", "Third Place", "Made Playoffs", "Toilet Bowl", "Missed Playoffs"]);
  // 2022, pulled before game flags: the Season Viewer's entrants (bracketEntrants, today's field of four).
  const s22 = SEASONS.find((s) => s.season === 2022)!;
  const entrants = bracketEntrants(s22.standings!.rows, 4, null).teams;
  assert.deepEqual(entrants, ["t.3", "t.1", "t.2", "t.4"]);
  assert.deepEqual(["C", "A", "B", "D", "g:G", "m:mo"].map((k) => lineOf(k, 2022).result), ["Champion", "Runner-Up", "Made Playoffs", "Made Playoffs", "Missed Playoffs", "Missed Playoffs"]);
  // 2020, 2021 and 2025 unknown.
  assert.deepEqual([lineOf("C", 2020).result, lineOf("C", 2021).result, lineOf("C", 2025).result], [null, null, null]);
  assert.deepEqual([rowOf("A").playoffs, rowOf("A").playoffSeasons, rowOf("C").playoffs, rowOf("E").playoffSeasons], [3, 3, 2, 1]);
});

test("franchiseHistoryOf: places, best and average finish, awards and the season line's facts", () => {
  assert.deepEqual([rowOf("A").best, rowOf("A").bestCount, rowOf("A").avg, rowOf("A").placedSeasons], [1, 2, 1.7, 6]);
  assert.deepEqual([rowOf("D").best, rowOf("D").avg], [1, 3.8]);
  assert.deepEqual(lineOf("A", 2024).awards, ["bestRecord", "mostPoints"]);
  assert.deepEqual(lineOf("g:G", 2022).awards, ["mostPoints"], "an award by name only goes to the line's team");
  assert.deepEqual([lineOf("g:G", 2023).manager, lineOf("A", 2024).teams, lineOf("A", 2024).source, lineOf("A", 2020).games, lineOf("A", 2024).games, lineOf("A", 2020).opens], ["Gus", 6, "here", false, true, true]);
  assert.deepEqual(H.seasons.A.map((l) => l.season), [2025, 2024, 2023, 2022, 2021, 2020], "newest first");
});

test("franchiseHistoryOf: a manager who left keeps one row across their team names; rows split current then former, each in the default sort", () => {
  const g = rowOf("g:G");
  assert.deepEqual([g.franchiseId, g.name, g.teamName, g.teamNames, g.seasons, g.first, g.last], [null, "Gus", "Dingers", [{ season: 2023, name: "Dingers" }, { season: 2022, name: "Bombers" }], 2, 2022, 2023]);
  assert.deepEqual(H.teams.map((t) => t.key), ["A", "B", "C", "D", "E", "g:G", "f:GONE", "m:mo"]);
  const list = teamsList(H, true);
  assert.deepEqual([list.on, list.teams.map((t) => t.key), list.former.map((t) => t.key)], [true, ["A", "B", "C", "D", "E"], ["g:G", "f:GONE", "m:mo"]]);
  assert.deepEqual(list.coverage, { seasons: 6, first: 2020, last: 2025, recordSeasons: 4, placedSeasons: 6, playoffSeasons: 3 });
});

test("franchiseHistoryOf: imported ids map to the line's key; an id with neither a row nor a line keeps its own", () => {
  const f23 = H.finals.filter((f) => f.season === 2023);
  assert.ok(f23.some((f) => f.franchiseA === "B" && f.franchiseB === "g:G" && f.playoff), "yh:t.5 through the standings row to G's line");
  assert.ok(f23.some((f) => f.franchiseA === "m:mo" && f.franchiseB === "D" && !f.playoff), "yh:t.6 has no standings row: its archive line by name");
  assert.ok(f23.some((f) => f.franchiseA === "yh:t.9"), "neither: its own key");
  assert.deepEqual(H.names, { "yh:t.9": "Ghost Team" });
  const d = franchiseCard(H, "D")!;
  const ghost = d.rivals.find((r) => r.key === "yh:t.9")!;
  assert.deepEqual([ghost.card, ghost.name, ghost.franchiseId], [false, "Ghost Team", null]);
  assert.equal(d.rivals.find((r) => r.key === "m:mo")!.card, true);
  assert.ok(H.finals.every((f) => !("perCategory" in (f.result ?? {}))), "slim results");
});

test("franchiseCard: rivals in pairRecords order, playoff meetings, meetings newest first, the seasons with no games, null for an unknown key", () => {
  const a = franchiseCard(H, "A")!;
  assert.deepEqual(a.team, rowOf("A"));
  assert.deepEqual(a.titleSeasons, [2023, 2020]);
  assert.deepEqual(a.rivals.map((r) => [r.key, r.record, r.pct, r.playoff]), [
    ["f:GONE", { w: 2, l: 0, t: 0 }, "1.000", { w: 1, l: 0, t: 0 }],
    ["B", { w: 4, l: 1, t: 0 }, ".800", { w: 1, l: 1, t: 0 }],
    ["C", { w: 0, l: 1, t: 0 }, ".000", { w: 0, l: 1, t: 0 }],
  ]);
  const b = a.rivals.find((r) => r.key === "B")!;
  assert.deepEqual(b.meetings.map((m) => [m.season, m.week, m.result, m.playoff]), [[2024, 4, "L", true], [2024, 1, "W", false], [2023, 21, "W", true], [2023, 1, "W", false], [2022, 1, "W", false]]);
  assert.deepEqual(b.last, b.meetings[0]);
  assert.deepEqual(a.noGames, [2020], "2020 was head to head with no games; 2021 and 2025 were not head to head");
  assert.equal(franchiseCard(H, "nobody"), null);
});

test("franchiseHistoryOf: a current franchise with no archived season still gets a row", () => {
  const h = franchiseHistoryOf({ ...INPUT, current: [...CUR, { id: "F", name: "Foxes" }] });
  const f = h.teams.find((t) => t.key === "F")!;
  assert.deepEqual([f.franchiseId, f.name, f.seasons, f.first, f.record, f.pct, f.titles, f.best, f.avg, f.playoffSeasons], ["F", "Foxes", 0, null, null, "-", 0, null, null, 0]);
  assert.deepEqual(h.seasons.F, []);
  assert.deepEqual(franchiseHistoryOf({ current: CUR, aliases: {}, playoffTeams: null, seasons: [] }).coverage, { seasons: 0, first: null, last: null, recordSeasons: 0, placedSeasons: 0, playoffSeasons: 0 });
});

test("franchiseHistoryOf with an alias: the aliased former team joins the current franchise", () => {
  const h = franchiseHistoryOf({ ...INPUT, aliases: { "m:mo": "E" } });
  assert.equal(h.teams.find((t) => t.key === "m:mo"), undefined);
  const e = h.teams.find((t) => t.key === "E")!;
  assert.deepEqual([e.seasons, e.first, e.name, e.teamNames.map((t) => t.name)], [4, 2022, "Mo", ["Eels", "Eels", "Mashers", "Mashers"]], "the alias makes Mo the franchise's manager");
});

// ---- Sort, pin and sentences ----

const fr = (key: string, o: Partial<FranchiseRow>): FranchiseRow => ({ key, franchiseId: key, name: key, teamName: key, teamNames: [], seasons: 1, first: 2024, last: 2024, record: null, recordSeasons: 0, pct: "-", titles: 0, runnerUp: 0, playoffs: 0, playoffSeasons: 0, best: null, bestCount: 0, avg: null, placedSeasons: 0, ...o });
const ROWS = [
  fr("Ann", { titles: 2, record: { w: 10, l: 4, t: 0 }, best: 1, avg: 2.5, seasons: 4, runnerUp: 1, playoffs: 3 }),
  fr("Bob", { titles: 2, record: { w: 12, l: 2, t: 0 }, best: 1, avg: 1.5, seasons: 3, runnerUp: 0, playoffs: 2 }),
  fr("Cy", { titles: 0, record: null, best: null, avg: null, seasons: 5, runnerUp: 2, playoffs: 0 }),
  fr("Dee", { titles: 0, record: { w: 12, l: 6, t: 0 }, best: 3, avg: 4, seasons: 2, runnerUp: 0, playoffs: 1 }),
];
const order = (key: FranchiseSortKey, dir: "asc" | "desc") => sortFranchises(ROWS, { key, dir }).map((r) => r.key);

test("sortFranchises: each column both ways, nulls last either way, and the tie order", () => {
  assert.deepEqual(order("titles", "desc"), ["Bob", "Ann", "Dee", "Cy"], "ties by Win Pct, then best, then name");
  assert.deepEqual(order("titles", "asc"), ["Dee", "Cy", "Bob", "Ann"]);
  assert.deepEqual(order("manager", "asc"), ["Ann", "Bob", "Cy", "Dee"]);
  assert.deepEqual(order("manager", "desc"), ["Dee", "Cy", "Bob", "Ann"]);
  assert.deepEqual(order("record", "desc"), ["Bob", "Dee", "Ann", "Cy"], "wins, then fewer losses; no record last");
  assert.deepEqual(order("record", "asc"), ["Ann", "Dee", "Bob", "Cy"]);
  assert.deepEqual(order("pct", "desc"), ["Bob", "Ann", "Dee", "Cy"]);
  assert.deepEqual(order("pct", "asc"), ["Dee", "Ann", "Bob", "Cy"]);
  assert.deepEqual(order("best", "asc"), ["Bob", "Ann", "Dee", "Cy"]);
  assert.deepEqual(order("best", "desc"), ["Dee", "Bob", "Ann", "Cy"]);
  assert.deepEqual(order("avg", "asc"), ["Bob", "Ann", "Dee", "Cy"]);
  assert.deepEqual(order("avg", "desc"), ["Dee", "Ann", "Bob", "Cy"]);
  assert.deepEqual(order("seasons", "desc"), ["Cy", "Ann", "Bob", "Dee"]);
  assert.deepEqual(order("seasons", "asc"), ["Dee", "Bob", "Ann", "Cy"]);
  assert.deepEqual(order("runnerUp", "desc"), ["Cy", "Ann", "Bob", "Dee"]);
  assert.deepEqual(order("playoffs", "desc"), ["Ann", "Bob", "Dee", "Cy"]);
  assert.deepEqual(order("playoffs", "asc"), ["Cy", "Dee", "Bob", "Ann"]);
  assert.deepEqual(DEFAULT_FRANCHISE_SORT, { key: "titles", dir: "desc" });
  assert.deepEqual((["manager", "seasons", "record", "pct", "titles", "runnerUp", "playoffs", "best", "avg"] as FranchiseSortKey[]).map(franchiseSortDir), ["asc", "desc", "desc", "desc", "desc", "desc", "desc", "asc", "asc"]);
});

test("pinFranchise: the viewer's row first; unchanged without a viewer or with an unknown id", () => {
  assert.deepEqual(pinFranchise(ROWS, "Dee").map((r) => r.key), ["Dee", "Ann", "Bob", "Cy"]);
  assert.deepEqual(pinFranchise(ROWS, null).map((r) => r.key), ["Ann", "Bob", "Cy", "Dee"]);
  assert.deepEqual(pinFranchise(ROWS, "nobody").map((r) => r.key), ["Ann", "Bob", "Cy", "Dee"]);
});

test("franchiseCoverageText, franchiseNote and franchiseSpanText", () => {
  const tail = " Each finish is credited to the manager's current team. This season counts once the league rolls over.";
  assert.equal(franchiseCoverageText(H.coverage), "6 seasons in the books, 2020 to 2025. Record and Win Pct count the 4 played head to head. Playoffs are known for 3 of 6." + tail);
  assert.equal(franchiseCoverageText({ seasons: 1, first: 2025, last: 2025, recordSeasons: 0, placedSeasons: 0, playoffSeasons: 1 }), "1 season in the books, 2025. No season was played head to head, so there are no records. Finishes are known for 0 of 1." + tail);
  assert.equal(franchiseCoverageText({ seasons: 2, first: 2024, last: 2025, recordSeasons: 2, placedSeasons: 2, playoffSeasons: 2 }), "2 seasons in the books, 2024 to 2025." + tail);
  assert.equal(franchiseCoverageText({ seasons: 0, first: null, last: null, recordSeasons: 0, placedSeasons: 0, playoffSeasons: 0 }), null);
  assert.equal(franchiseNote(rowOf("A")), "Record and Win Pct count its 4 head-to-head seasons. Playoffs are known for 3 of its 6 seasons.");
  assert.equal(franchiseNote(fr("x", { seasons: 2, recordSeasons: 1, playoffSeasons: 2 })), "Record and Win Pct count its 1 head-to-head season.");
  assert.equal(franchiseNote(fr("x", { seasons: 1, recordSeasons: 1, playoffSeasons: 1 })), null);
  assert.equal(franchiseNote(fr("x", { seasons: 1, recordSeasons: 0, playoffSeasons: 0 })), "Playoffs are known for 0 of its 1 season.");
  assert.equal(franchiseSpanText(rowOf("A")), "6 seasons, 2020 to 2025.");
  assert.equal(franchiseSpanText(rowOf("f:GONE")), "1 season, 2024.");
  assert.equal(franchiseSpanText({ seasons: 0, first: null, last: null }), "No seasons in the books yet.");
});

test("teamNameRuns, meetingText and headToHeadNote", () => {
  const tn = (...xs: [number, string][]) => xs.map(([season, name]) => ({ season, name }));
  assert.deepEqual(teamNameRuns({ franchiseId: null, teamName: "x", teamNames: [] }), []);
  assert.deepEqual(teamNameRuns({ franchiseId: null, teamName: "Dingers", teamNames: tn([2025, "Dingers"], [2024, "Dingers"], [2023, "Bombers"], [2021, "Bombers"], [2020, "Dingers"]) }),
    [{ seasons: "2024 to 2025", name: "Dingers" }, { seasons: "2023", name: "Bombers" }, { seasons: "2021", name: "Bombers" }, { seasons: "2020", name: "Dingers" }], "a gap year breaks a run");
  assert.deepEqual(teamNameRuns({ franchiseId: "A", teamName: "Aces", teamNames: tn([2025, "Aces"], [2024, "Aces"]) }), [{ seasons: "2024 to 2025", name: "Aces" }]);
  assert.deepEqual(teamNameRuns({ franchiseId: "A", teamName: "New Aces", teamNames: tn([2025, "Aces"]) }), [{ seasons: "Now", name: "New Aces" }, { seasons: "2025", name: "Aces" }]);
  assert.deepEqual(teamNameRuns({ franchiseId: "A", teamName: "Aces", teamNames: [] }), [{ seasons: "Now", name: "Aces" }]);
  assert.equal(meetingText({ season: 2024, week: 22, mine: 1, theirs: 0, result: "W", playoff: false }), "2024, Week 22: W");
  assert.equal(meetingText({ season: 2024, week: 23, mine: 0, theirs: 1, result: "L", playoff: true }), "2024, Week 23, playoffs: L");
  assert.equal(headToHeadNote([]), null);
  assert.equal(headToHeadNote([2019]), "No weekly games are stored for 2019.");
  assert.equal(headToHeadNote([2019, 2020]), "No weekly games are stored for 2019 and 2020.");
  assert.equal(headToHeadNote([2018, 2019, 2020]), "No weekly games are stored for 2018, 2019 and 2020.");
});

test("seasonResultText: each word and each precedence pair", () => {
  const none = { champion: false, runnerUp: false, place: null, toiletBowl: false, made: null };
  assert.equal(seasonResultText(none), null);
  assert.equal(seasonResultText({ ...none, champion: true, runnerUp: true, place: 3, toiletBowl: true, made: true }), "Champion");
  assert.equal(seasonResultText({ ...none, runnerUp: true, place: 3, toiletBowl: true, made: false }), "Runner-Up");
  assert.equal(seasonResultText({ ...none, place: 3, toiletBowl: true, made: false }), "Third Place");
  assert.equal(seasonResultText({ ...none, place: 5, made: true }), "Fifth Place");
  assert.equal(seasonResultText({ ...none, place: 2, made: true }), "Made Playoffs", "only a placement from third place on");
  assert.equal(seasonResultText({ ...none, toiletBowl: true, made: true }), "Toilet Bowl");
  assert.equal(seasonResultText({ ...none, made: true }), "Made Playoffs");
  assert.equal(seasonResultText({ ...none, made: false }), "Missed Playoffs");
});

test("teamKeyOf: trimmed, 1 to 200 characters, strings only", () => {
  assert.equal(teamKeyOf(""), null);
  assert.equal(teamKeyOf("  "), null);
  assert.equal(teamKeyOf("x".repeat(201)), null);
  assert.equal(teamKeyOf("x".repeat(200)), "x".repeat(200));
  assert.equal(teamKeyOf(42), null);
  assert.equal(teamKeyOf(null), null);
  assert.equal(teamKeyOf("3f8c0a3e-9b1d-4c2e-8f5a-0d7e6b5c4a39"), "3f8c0a3e-9b1d-4c2e-8f5a-0d7e6b5c4a39");
  assert.equal(teamKeyOf(" g:abc "), "g:abc");
});

test("wltText: recordLine's line, ties only when there are some, and a dash with no game", () => {
  assert.equal(wltText({ w: 10, l: 12, t: 0 }), "10-12");
  assert.equal(wltText({ w: 9, l: 8, t: 1 }), "9-8-1");
  assert.equal(wltText({ w: 0, l: 1, t: 0 }), "0-1");
  assert.equal(wltText({ w: 0, l: 0, t: 0 }), "-");
  assert.equal(wltText(null), "-");
  assert.equal(wltText(undefined), "-");
});

test("seasonFinishText and currentTitleNote", () => {
  assert.equal(seasonFinishText({ place: 3, teams: 12 }), "3rd of 12");
  assert.equal(seasonFinishText({ place: 1, teams: 10 }), "1st of 10");
  assert.equal(seasonFinishText({ place: null, teams: 10 }), "-");
  assert.equal(currentTitleNote(2026), "The 2026 title counts here once the league rolls over. The share card counts it now.");
});

// ---- Oct 15 2026: All-Time Standings by manager, not by team name. ----

/** A season with only archive lines and a champion, for the manager tests. */
const mSeason = (y: number, lines: ReturnType<typeof al>[], champion: string | null, championName: string): FranchiseSeasonInput =>
  season({ season: y, source: "yahoo", archive: { standings: lines, awards: { champion, championName, imported: true, source: "yahoo" } } });

test("managerGroups: a team another manager ran first is that manager's, and its title and games go with them", () => {
  const cur = [{ id: "X", name: "Xmen", manager: "Ann Lee" }, { id: "Y", name: "Yaks" }];
  const seasons = [
    // 2021: Bob ran the team the import linked to X by name; Cy ran Y.
    { ...mSeason(2021, [al(1, "Xmen", "X", "9-3", { manager: "Bob" }), al(2, "Yaks", "Y", "3-9", { manager: "Cy" })], "X", "Xmen"), finals: [own(2021, 1, "X", "Y", 9, 3)] },
    // 2022 and 2023: Ann runs X (the newest line, so X's manager); Cy still runs Y.
    mSeason(2022, [al(1, "Yaks", "Y", "8-4", { manager: "Cy" }), al(2, "Ann's Team", "X", "4-8", { manager: "Ann" })], "Y", "Yaks"),
    { ...mSeason(2023, [al(1, "Xmen", "X", "7-5", { manager: "Ann" }), al(2, "Yaks", "Y", "5-7", { manager: "Cy" })], "X", "Xmen"), finals: [own(2023, 1, "X", "Y", 7, 5)] },
  ];
  const h = franchiseHistoryOf({ current: cur, aliases: {}, playoffTeams: null, seasons });
  const x = h.teams.find((t) => t.key === "X")!, bob = h.teams.find((t) => t.key === "m:bob")!;
  assert.deepEqual([x.name, x.teamName, x.seasons, x.titles, x.teamNames.map((t) => t.name)], ["Ann Lee", "Xmen", 2, 1, ["Xmen", "Ann's Team"]], "the seat's manager names the row");
  assert.deepEqual([bob.franchiseId, bob.name, bob.teamName, bob.seasons, bob.titles], [null, "Bob", "Xmen", 1, 1]);
  assert.deepEqual(h.teams.find((t) => t.key === "Y")!.name, "Cy", "no seat name: the import's nickname");
  assert.deepEqual(h.finals.map((f) => [f.season, f.franchiseA, f.franchiseB]), [[2021, "m:bob", "Y"], [2023, "X", "Y"]]);
  assert.deepEqual(franchiseCard(h, "m:bob")!.rivals.map((r) => [r.key, r.name]), [["Y", "Cy"]]);
  assert.deepEqual(h.titles, { "m:bob": [2021], Y: [2022], X: [2023] });
});

test("manager corrections (Oct 16 2026): a season moves to the manager the commissioner names, or to a typed name", () => {
  const cur = [{ id: "X", name: "Xmen", manager: "Ann Lee" }, { id: "Y", name: "Yaks" }];
  const seasons = [
    { ...mSeason(2021, [al(1, "Xmen", "X", "9-3", { manager: "Bob" }), al(2, "Yaks", "Y", "3-9", { manager: "Cy" })], "X", "Xmen"), finals: [own(2021, 1, "X", "Y", 9, 3)] },
    mSeason(2022, [al(1, "Yaks", "Y", "8-4", { manager: "Cy" }), al(2, "Ann's Team", "X", "4-8", { manager: "Ann" })], "Y", "Yaks"),
    { ...mSeason(2023, [al(1, "Xmen", "X", "7-5", { manager: "Ann" }), al(2, "Yaks", "Y", "5-7", { manager: "Cy" })], "X", "Xmen"), finals: [own(2023, 1, "X", "Y", 7, 5)] },
  ];
  // The import says Bob ran X in 2021; the commissioner says it was Ann (X's manager), and that Dee ran Y in 2022.
  const managers = { "2021|X": "X", "2022|Y": "name:Dee" };
  const h = franchiseHistoryOf({ current: cur, aliases: {}, managers, playoffTeams: null, seasons });
  assert.ok(!h.teams.some((t) => t.key === "m:bob"), "Bob had only the season that moved");
  const x = h.teams.find((t) => t.key === "X")!, y = h.teams.find((t) => t.key === "Y")!, dee = h.teams.find((t) => t.key === "m:dee")!;
  assert.deepEqual([x.name, x.seasons, x.titles], ["Ann Lee", 3, 2]);
  assert.deepEqual([y.seasons, y.titles], [2, 0]);
  assert.deepEqual([dee.name, dee.franchiseId, dee.seasons, dee.titles, dee.teamName], ["Dee", null, 1, 1, "Yaks"]);
  assert.deepEqual(h.seasons.X.map((l) => [l.season, l.manager]), [[2023, "Ann"], [2022, "Ann"], [2021, null]], "a moved season shows no imported name");
  assert.deepEqual(h.finals.map((f) => [f.season, f.franchiseA, f.franchiseB]), [[2021, "X", "Y"], [2023, "X", "Y"]]);

  const c = historyCorrectionsOf({ current: cur, aliases: {}, managers, playoffTeams: null, seasons }, [2022]);
  assert.deepEqual(c.seasons.map((s) => [s.season, s.skipped]), [[2023, false], [2022, true], [2021, false]], "newest first, left-out seasons listed");
  assert.deepEqual(c.seasons[2].teams.map((t) => [t.key, t.name, t.managerKey, t.manager, t.edit]), [["X", "Xmen", "X", "Ann Lee", "X"], ["Y", "Yaks", "Y", "Cy", null]]);
  assert.deepEqual(c.seasons[1].teams.find((t) => t.key === "Y")!.manager, "Dee");
  assert.deepEqual(c.managers.map((m) => m.name), ["Ann Lee", "Cy", "Dee"]);
});

test("managerGroups: one manager across a team that left and a current team is one row; a guid joins nicknames", () => {
  const cur = [{ id: "X", name: "Xmen" }, { id: "Y", name: "Yaks" }];
  const seasons = [
    mSeason(2020, [al(1, "Old Club", null, "9-3", { manager: "Gus", managerId: "G1" }), al(2, "Yaks", "Y", "3-9", { manager: "Cy" })], null, "Old Club"),
    mSeason(2021, [al(1, "Xmen", "X", "9-3", { manager: "Gussy", managerId: "G1" }), al(2, "Yaks", "Y", "3-9", { manager: "Cy" })], "X", "Xmen"),
    mSeason(2022, [al(1, "Xmen", "X", "9-3", { manager: "Gussy" }), al(2, "Yaks", "Y", "3-9", { manager: "--hidden--" })], "X", "Xmen"),
  ];
  const h = franchiseHistoryOf({ current: cur, aliases: {}, playoffTeams: null, seasons });
  assert.deepEqual(h.teams.map((t) => [t.key, t.name, t.seasons, t.titles]), [["X", "Gussy", 3, 3], ["Y", "Cy", 3, 0]], "a hidden nickname names nobody, so the line stays its franchise's");
  assert.deepEqual(h.seasons.X.map((l) => l.name), ["Xmen", "Xmen", "Old Club"]);
  assert.equal(cardKeyOf(h, "g:G1"), "X", "a link made before the manager rows (the team that left) opens its manager's card");
  assert.equal(franchiseCard(h, "g:G1")!.team.key, "X");
  assert.equal(cardKeyOf(h, "nobody"), null);
});

test("managerGroups: two current franchises never merge, and one manager counts once a season", () => {
  const cur = [{ id: "X", name: "Xmen" }, { id: "Y", name: "Yaks" }];
  const e = (season: number, key: string, manager: string | null, name = key) => ({ season, key, line: { rank: 1, name, franchiseId: key.length === 1 ? key : null, manager } });
  // One nickname runs both current franchises: each keeps its own lines.
  const both = managerGroups([e(2021, "X", "Sam"), e(2021, "Y", "Sam"), e(2022, "X", "Sam"), e(2022, "Y", "Sam")], cur);
  assert.deepEqual([both.keyOf(2021, "X"), both.keyOf(2021, "Y"), both.keyOf(2022, "Y")], ["X", "Y", "Y"]);
  // Pat ran two teams that left in one season: the first keeps the manager, the other its own key.
  const two = managerGroups([e(2021, "t:a", "Pat"), e(2021, "t:b", "Pat"), e(2022, "t:b", "Pat")], cur);
  assert.deepEqual([two.keyOf(2021, "t:a"), two.keyOf(2021, "t:b"), two.keyOf(2022, "t:b")], ["m:pat", "t:b", "m:pat"]);
  // A key no entry has stays itself (an unlinked imported team in the games).
  assert.equal(two.keyOf(2021, "yh:t.9"), "yh:t.9");
});

test("standingPlaces: each standings row's final place, by franchise then by name; a row with no line has none", () => {
  const s: ArchivedSeasonRow = { standings: [line(1, "Aces", "A"), line(2, "Bats", "B"), line(3, "Old Club", null)], awards: { champion: "B", championName: "Bats", runnerUp: "A", runnerUpName: "Aces" } };
  const rows = [{ teamKey: "t1", franchiseId: "A", name: "Renamed Aces" }, { teamKey: "t2", franchiseId: "B", name: "Bats" }, { teamKey: "t3", franchiseId: null, name: " old club" }, { teamKey: "t4", franchiseId: null, name: "Nobody" }];
  assert.deepEqual(standingPlaces(s, rows), { t1: 2, t2: 1, t3: 3 });
  assert.deepEqual(standingPlaces({ standings: [], awards: {} }, rows), {});
});

// ---- The desktop's Finish Dots and Franchise Card ----

test("trophyCounts: titles from the title seasons, runner-up by its result, third by its place, newest first", () => {
  const l = (season: number, place: number | null, result: string | null) => ({ season, place, result }) as FranchiseSeasonLine;
  const counts = trophyCounts({ titleSeasons: [2019, 2022], seasons: [l(2023, 3, "Third Place"), l(2022, 1, "Champion"), l(2021, 2, "Runner-Up"), l(2020, 3, "Made Playoffs"), l(2018, null, null)] });
  assert.deepEqual(counts.map((c) => [c.label, c.years]), [["Titles", [2022, 2019]], ["Runner-Up", [2021]], ["Third Place", [2023, 2020]]]);
});

test("finishScale is the lowest finish of any row, and null with none", () => {
  const r = (...places: number[]) => ({ finishes: places.map((place, i) => ({ season: 2020 + i, place })) }) as unknown as FranchiseRow;
  assert.equal(finishScale([r(1, 4), r(11), r()]), 11);
  assert.equal(finishScale([r(), {} as FranchiseRow]), null);
});

test("a rival's margin, totals and scores in categories and in points", () => {
  const record = { w: 2, l: 1, t: 0 };
  const cats = { record, totals: { kind: "categories" as const, mine: 28, theirs: 20, ties: 6 } };
  const pts = { record, totals: { kind: "points" as const, mine: 512.45, theirs: 530.1, ties: 0 } };
  assert.deepEqual([rivalMargin(cats), rivalTotalsText(cats)], [8, "28-20-6"]);
  assert.deepEqual([rivalMargin(pts), rivalTotalsText(pts)], [-17.6, "512.5-530.1"]);
  assert.deepEqual([rivalMargin({ record }), rivalTotalsText({})], [1, null], "no totals: games won less lost");
  assert.equal(meetingScore({ mine: 11, theirs: 4 }), "11-4");
  assert.equal(meetingScore({ mine: 102, theirs: 98.52 }), "102.0-98.5");
});
