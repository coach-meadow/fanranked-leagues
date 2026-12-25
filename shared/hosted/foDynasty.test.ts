/**
 * The dynasty Front Office's sums: a roster's seasons in Frank's dollars (a player under $0 adds nothing, as Dynasty
 * Power counts), the splits by side and by age, the weighted age, ranks that share ties, the picks held, a salary
 * league's salaries, surplus and cap room, the shape that says what the page shows, and the trade what-if with its
 * ledger and its refusals.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dynastyPage, dynastyWhatIf, dfoSeasons, dfoShape, dfoAgeGroup, dfoScenario, dfoMoves, dynastyWindow, dfoWindowFirstSeason, contentionWords, arrivingAndFading, type DfoInput } from "./foDynasty";
import { foPicks } from "./foPicks";
import { buildSeasonBoard } from "./pickBoard";
import { dynastyPower } from "./keeperBoards";

const TEAMS = [
  { franchiseId: "A", name: "Aces", abbr: "ACE", manager: "Ann" },
  { franchiseId: "B", name: "Bats", abbr: "BAT", manager: null },
  { franchiseId: "C", name: "Cubs", abbr: "CUB", manager: null },
];
/** Frank's dollars from 2027: seven seasons unless a player has fewer. */
const FRANK: Record<string, number[]> = {
  witt: [40, 38, 36, 34, 30, 26, 22], skenes: [30, 31, 32, 30, 28, 26, 24], vet: [20, 10, 4, 0.5, -2, -4, -6], minus: [-3, -3, -3, -3, -3, -3, -3],
  soto: [45, 44, 42, 40, 36, 30, 25], kid: [1, 6, 14, 20, 24, 26, 26],
  ace: [25, 22, 18, 12, 8, 4, 1],
};
const FACTS: Record<string, { name: string; positions: string[]; mlbTeam: string | null; age: number | null }> = {
  witt: { name: "Bobby Witt Jr.", positions: ["SS"], mlbTeam: "KC", age: 26.4 }, skenes: { name: "Paul Skenes", positions: ["SP"], mlbTeam: "PIT", age: 24.5 },
  vet: { name: "Old Vet", positions: ["1B"], mlbTeam: "NYY", age: 34.2 }, minus: { name: "Under Water", positions: ["RP"], mlbTeam: "COL", age: 31 },
  soto: { name: "Juan Soto", positions: ["LF"], mlbTeam: "NYM", age: 28.1 }, kid: { name: "The Kid", positions: ["SS"], mlbTeam: "SEA", age: 19.9 },
  ace: { name: "An Ace", positions: ["SP"], mlbTeam: "LAD", age: 30.3 }, ghost: { name: "Deep Prospect", positions: ["OF"], mlbTeam: null, age: null },
};
const ROSTERS = [
  ["A", "witt"], ["A", "skenes"], ["A", "vet"], ["A", "minus"],
  ["B", "soto"], ["B", "kid", true], ["B", "ghost", true],
  ["C", "ace"],
] as const;

const pick = (season: number, round: number, original: string, current = original, value = 10 / round) => ({ id: `${season}-${round}-${original}`, season, round, originalFranchiseId: original, currentFranchiseId: current, slotNo: null, value });
/** Two drafts of two rounds; A sent its 2027 first to C. */
const PICKS = [2027, 2028].flatMap((season) => [1, 2].flatMap((round) => TEAMS.map((t) => pick(season, round, t.franchiseId, season === 2027 && round === 1 && t.franchiseId === "A" ? "C" : t.franchiseId))));
function picksOf(list = PICKS) {
  const order = ["A", "B", "C"];
  return foPicks({
    picks: list, boards: Array.from(new Set(list.map((p) => p.season))).map((s) => buildSeasonBoard(list as any[], s, order, "standings")), teams: TEAMS,
    viewerFranchiseId: "A", basis: "worst_first", conditions: [], draftWord: "Rookie Draft", futurePicks: true, commissioner: false,
  });
}

function input(over: Partial<DfoInput> = {}): DfoInput {
  return {
    baseSeason: 2026, unit: "$", teams: TEAMS,
    rosters: ROSTERS.map(([franchiseId, playerId, minors]) => ({ franchiseId, playerId, minors: !!minors })),
    players: new Map(Object.entries(FACTS)),
    frank: new Map(Object.entries(FRANK).map(([id, list]) => [id, list.map((dollars, i) => ({ season: 2027 + i, dollars }))])),
    earned: new Map([["witt", 35], ["skenes", 22.5], ["soto", 41], ["ace", 18]]),
    last: { season: 2026, byTeam: new Map([["A", { place: 2, line: "80-70-12" }], ["B", { place: 1, line: "90-60-12" }], ["C", { place: 3, line: null }]]) },
    salary: null, picks: picksOf(), dates: [], minorsSlots: true, noCount: false, metrics: null,
    viewer: { franchiseId: "A", commissioner: false },
    ...over,
  };
}
const team = (page: ReturnType<typeof dynastyPage>, id: string) => page.teams.find((t) => t.franchiseId === id)!;

test("the seasons, the age groups and a scenario's shape", () => {
  assert.deepEqual(dfoSeasons(2026), [2027, 2028, 2029, 2030, 2031, 2032, 2033]);
  assert.deepEqual([dfoAgeGroup(25.9), dfoAgeGroup(26), dfoAgeGroup(29.9), dfoAgeGroup(30), dfoAgeGroup(null)], ["u25", "mid", "mid", "old", null]);
  const sc = dfoScenario({ partner: "B", send: ["witt", "witt", 3], cut: "x", getPicks: ["2027-1-2"] });
  assert.deepEqual(sc, { partner: "B", send: ["witt"], cut: [], get: [], sendPicks: [], getPicks: ["2027-1-2"] });
  assert.equal(dfoMoves(sc), 2);
  assert.equal(dfoMoves(dfoScenario(null)), 0);
});

test("a roster's seasons: a player under $0 adds nothing, the splits, players worth $1, the weighted age and shared ranks", () => {
  const page = dynastyPage(input());
  const a = team(page, "A"), b = team(page, "B"), c = team(page, "C");
  assert.deepEqual(page.seasons, [2027, 2028, 2029, 2030, 2031, 2032, 2033]);
  // 2027: witt 40 + skenes 30 + vet 20, the -3 player counted as 0.
  assert.deepEqual([a.seasons[0].value, a.seasons[0].hit, a.seasons[0].pit, a.seasons[0].u25, a.seasons[0].mid, a.seasons[0].old, a.seasons[0].n1], [90, 60, 30, 30, 40, 20, 3]);
  // 2031: vet is under $0 too, so only witt 30 and skenes 28 count, and only they weigh the age (four seasons older).
  assert.deepEqual([a.seasons[4].value, a.seasons[4].old, a.seasons[4].n1], [58, 0, 2]);
  assert.equal(a.seasons[4].age, Math.round(((30 * 30.4 + 28 * 28.5) / 58) * 10) / 10);
  assert.equal(a.seasons[0].age, Math.round(((40 * 26.4 + 30 * 24.5 + 20 * 34.2) / 90) * 10) / 10);
  assert.deepEqual([a.seasons[0].rank.value, b.seasons[0].rank.value, c.seasons[0].rank.value], [1, 2, 3]);
  // The age ranks from the youngest; B's teenager makes it the youngest roster by 2033.
  assert.equal(b.seasons[6].rank.age, 1);
  assert.equal(a.total.value, 90 + 79 + 72 + 64.5 + 58 + 52 + 46);
  assert.deepEqual([a.totalRank.value, b.totalRank.value, c.totalRank.value], [1, 2, 3]);
  assert.deepEqual(a.roster.slice(0, 2), ["A:witt", "A:skenes"], "the most seven-year dollars first");
  assert.deepEqual([a.lastLine, c.lastLine, a.earned, c.earned], ["2nd in 2026 · 80-70-12", "3rd in 2026", 57.5, 18]);
  assert.deepEqual([a.minors, b.minors], [0, 2]);

  // Each player's own row keeps his real numbers; a player Frank has no rows for is not projected.
  const minus = page.players.find((p) => p.playerId === "minus")!, ghost = page.players.find((p) => p.playerId === "ghost")!;
  assert.deepEqual([minus.values[0], minus.total, minus.side, minus.group, minus.plotted], [-3, -21, "P", "old", false]);
  assert.deepEqual([ghost.values.every((v) => v == null), ghost.total, ghost.late, ghost.group, ghost.plotted, ghost.earned], [true, null, null, null, false, null]);
  const kid = page.players.find((p) => p.playerId === "kid")!;
  assert.deepEqual([kid.total, kid.late, kid.minors, kid.group, kid.plotted, kid.salary], [117, 96, true, "u25", true, null]);

  // The same rule as Dynasty Power on the League tab, for the seasons it covers.
  const power = dynastyPower({ baseSeason: 2026, keepCount: null, minorsFree: false, teams: TEAMS.map((t) => ({ franchiseId: t.franchiseId, name: t.name, mine: false, players: ROSTERS.filter((r) => r[0] === t.franchiseId).map((r) => ({ name: r[1], minors: !!r[2], frank: (FRANK[r[1]] ?? []).map((dollars, i) => ({ season: 2027 + i, dollars, p25: null, p75: null })) })) })) });
  for (const row of power.rows) assert.deepEqual(row.cells.map((cell) => cell.amount), team(page, row.franchiseId).seasons.slice(0, 3).map((s) => s.value), `${row.name} matches Dynasty Power`);
});

test("the picks a team holds, the league's totals, the tiles and the charts", () => {
  const page = dynastyPage(input());
  const a = team(page, "A"), c = team(page, "C");
  assert.deepEqual(page.pickSeasons, [2027, 2028]);
  assert.deepEqual([a.seasons[0].picks, a.seasons[0].firsts, a.seasons[0].pickValue], [1, 0, 5]);
  assert.deepEqual([c.seasons[0].picks, c.seasons[0].firsts, c.seasons[0].pickValue], [3, 2, 25]);
  assert.deepEqual([a.seasons[2].picks, a.seasons[2].pickValue], [null, null], "no draft on the board for 2029");
  assert.deepEqual(a.picks, { held: 3, of: 4, firsts: 1, value: 20, valueRank: 3 });
  assert.deepEqual(c.picks, { held: 5, of: 4, firsts: 3, value: 40, valueRank: 1 });
  assert.equal(page.tradePicks.length, 12);
  assert.deepEqual(page.tradePicks.find((p) => p.key === "2027-1-1"), { key: "2027-1-1", season: 2027, round: 1, label: "2027 Round 1", ownerId: "C", from: "From Aces", value: 10, listed: true });
  assert.deepEqual([page.league.seasons.value[0], page.league.total.value, page.league.earned, page.league.minors, page.league.picks, page.league.pickValue], [161, a.total.value! + team(page, "B").total.value! + c.total.value!, 116.5, 2, 12, 90]);

  assert.deepEqual(page.tiles.map((t) => [t.key, t.value, t.label]), [
    ["now", "$161", "Frank $ on Rosters in 2027"], ["seven", "$931", "Seven-Year Frank $"], ["age", page.tiles[2].value, "Average Age, Weighted by Value"],
    ["minors", "2", "Players in the Minors"], ["picks", "1 of 12", "Rookie Picks Traded"], ["best", "$262", "Most Valuable Player"],
  ]);
  assert.deepEqual(page.tiles.map((t) => t.short), ["2027 Frank $", "Seven-Year Frank $", "Average Age", "In the Minors", "Picks Traded", "Juan Soto"], "one label a figure on the desktop's strip");
  assert.equal(page.tiles[0].sub, "8 players on 3 teams");
  assert.equal(page.tiles[3].sub, "$14 of Frank $ by 2029");
  assert.equal(page.tiles[5].sub, "Juan Soto, Bats");
  assert.match(page.tiles[2].sub!, /^Youngest: Bats, /);

  assert.equal(page.charts.max, 90);
  assert.deepEqual(page.charts.band[0], { season: 2027, value: 161, leader: { abbr: "ACE", value: 90 } });
  assert.deepEqual(page.charts.ranks.map((r) => r.cells[0]!.abbr), ["ACE", "BAT", "CUB"]);
  assert.deepEqual(page.charts.ranks[0].cells[6]!.abbr, "BAT", "Bats lead by 2033");
  assert.deepEqual([page.charts.plot.yMax, page.charts.plot.yTicks], [280, [0, 70, 140, 210, 280]]);

  // The dot strips: one list a season, the picked team's dot last.
  const strips = a.strips[0];
  assert.deepEqual(strips.map((s) => s.key), ["value", "total", "u25", "age", "picks"]);
  assert.deepEqual([strips[0].label, strips[0].value, strips[0].rank, strips[0].lo, strips[0].hi], ["Frank $ on the Roster, 2027", "$90", "1st most of 3", "$25 CUB", "ACE $90"]);
  assert.deepEqual(strips[0].dots.map((d) => d.mark), ["team", "team", "me"]);
  assert.equal(strips[4].label, "Pick Value to 2028");
  assert.equal(a.strips[3][0].label, "Frank $ on the Roster, 2030");
});

test("the shape: a piece the league does not have is left off", () => {
  const full = dynastyPage(input());
  assert.deepEqual(full.shape, { cost: "none", cap: false, capLimits: false, releases: false, values: true, minors: true, picks: true, earned: true, lastSeason: true, noCount: false });
  assert.deepEqual(full.notes, []);
  assert.equal(full.salarySeasons, 0);

  const bare = dynastyPage(input({ frank: new Map(), earned: null, last: null, picks: picksOf([]), minorsSlots: false, rosters: ROSTERS.map(([franchiseId, playerId]) => ({ franchiseId, playerId, minors: false })), noCount: true }));
  assert.deepEqual(bare.shape, { cost: "none", cap: false, capLimits: false, releases: false, values: false, minors: false, picks: false, earned: false, lastSeason: false, noCount: true });
  assert.deepEqual(bare.tiles.map((t) => t.key), ["players"]);
  assert.equal(bare.notes.length, 2);
  assert.match(bare.notes[0], /no keeper count yet.*Settings > Offseason > Keepers/);
  assert.match(bare.notes[1], /Frank has no projection/);
  assert.deepEqual([bare.teams[0].picks, bare.teams[0].lastLine, bare.teams[0].earned, bare.teams[0].strips[0]], [null, null, null, []]);
  assert.deepEqual([bare.league.picks, bare.league.pickValue, bare.league.earned, bare.pickSeasons, bare.tradePicks], [null, null, null, [], []]);
  assert.equal(bare.copy.partnerPicks, null);
  assert.doesNotMatch(bare.copy.assetsFoot + bare.copy.assetsNote + bare.copy.statementFoot + bare.copy.whatIfFoot, /pick|Earned|minor/i);

  // A league with a Minors spot nobody sits in still has the Minors pieces.
  assert.equal(dfoShape(input({ rosters: ROSTERS.map(([franchiseId, playerId]) => ({ franchiseId, playerId, minors: false })) })).minors, true);
  for (const page of [full, bare]) assert.doesNotMatch(JSON.stringify(page.copy) + JSON.stringify(page.notes) + JSON.stringify(page.tiles), /—|FRV|Contend|Retool|Rebuild/);
});

const SALARY: DfoInput["salary"] = {
  seasons: 4, minorsPct: 50, capLimits: true, releases: true,
  caps: new Map([["A", [100, 100, 110, 110]], ["B", [100, 100, 110, 110]], ["C", [100, 100, 110, 110]]]),
  byPlayer: new Map([
    ["A:witt", { now: "$30", seasons: [33, 36, 40, 44], raiseLine: "$30 +$3 yearly" }], ["A:skenes", { now: "$20", seasons: [22, 24, 26, 29], raiseLine: "$20 +$2 yearly" }],
    ["A:vet", { now: "$40", seasons: [44, 48, 53, 58], raiseLine: null }], ["A:minus", { now: "$5", seasons: [6, 7, 8, 9], raiseLine: null }],
    ["B:soto", { now: "$50", seasons: [55, 61, 67, 74], raiseLine: null }], ["B:kid", { now: "$4", seasons: [4, 5, 6, 7], raiseLine: null }],
    ["C:ace", { now: "$10", seasons: [11, 12, 13, 14], raiseLine: null }],
  ]),
};

test("a salary league: salaries if every player stays, Frank's dollars less them, cap room with a Minors salary counted in part", () => {
  const page = dynastyPage(input({ salary: SALARY }));
  assert.deepEqual([page.shape.cost, page.shape.cap, page.shape.capLimits, page.shape.releases, page.salarySeasons], ["salary", true, true, true, 4]);
  const a = team(page, "A"), b = team(page, "B");
  assert.deepEqual(a.seasons.slice(0, 5).map((s) => [s.salary, s.net, s.room, s.over]), [[105, -15, -5, true], [115, -36, -15, true], [127, -55, -17, true], [140, -75.5, -30, true], [null, null, null, false]]);
  // B's teenager is in the Minors: half of his $4 counts, so $57 of the $100 cap is used.
  assert.deepEqual([b.seasons[0].salary, b.seasons[0].room, b.seasons[0].rank.room, a.seasons[0].rank.room, a.seasons[0].rank.salary, a.seasons[0].rank.net], [59, 43, 2, 3, 1, 3]);
  assert.deepEqual([a.total.salary, a.total.net, a.totalRank.net], [487, -181.5, 3]);
  const witt = page.players.find((p) => p.playerId === "witt")!;
  assert.deepEqual(witt.salary, { now: "$30", seasons: [33, 36, 40, 44, null, null, null], raiseLine: "$30 +$3 yearly", surplus: 7 });
  assert.deepEqual(page.players.find((p) => p.playerId === "ghost")!.salary, { now: null, seasons: [null, null, null, null, null, null, null], raiseLine: null, surplus: null });
  assert.deepEqual(a.strips[0].map((s) => s.key), ["value", "total", "net", "room", "u25", "age", "picks"]);
  assert.deepEqual(a.strips[5].map((s) => s.key), ["value", "total", "u25", "age", "picks"], "no salary is projected for 2032");
  const tile = page.tiles.find((t) => t.key === "salary")!;
  assert.deepEqual([tile.value, tile.label, tile.sub], ["$175", "2027 Salaries", "Of $300 in caps, if every player stays"]);
  assert.match(page.notes[0], /Release Deadline/);
  assert.deepEqual(page.league.seasons.salary.slice(3, 5), [235, null]);
});

test("the what-if: a trade and a cut move both teams, the ledger prices each side by season, and no verdict is given", () => {
  const x = input();
  const before = JSON.stringify(dynastyPage(x));
  const out = dynastyWhatIf(x, "A", { partner: "B", send: ["vet"], cut: ["minus"], get: ["kid"], sendPicks: ["2028-1-1"], getPicks: ["2027-2-2"] });
  assert.ok(!("problem" in out));
  if ("problem" in out) return;
  assert.equal(out.moves, 5);
  // A loses vet (20, 10, 4, .5, then nothing) and gains the kid; cutting a player under $0 changes no total.
  assert.deepEqual(out.team.seasons.map((s) => s.value), [71, 75, 82, 84, 82, 78, 72]);
  assert.deepEqual(out.team.seasons.map((s) => s.change?.value), [-19, -4, 10, 19.5, 24, 26, 26]);
  assert.deepEqual(out.partner!.seasons.map((s) => s.value), [65, 54, 46, 40.5, 36, 30, 25]);
  assert.deepEqual(out.partner!.seasons[0].change, { value: 19, hit: 19, u25: -1, old: 20, age: out.partner!.seasons[0].change!.age, picks: -1, pickValue: -5 });
  assert.deepEqual([out.team.seasons[0].picks, out.team.seasons[0].change?.picks, out.team.seasons[1].picks, out.team.seasons[1].firsts], [2, 1, 1, 0]);
  assert.deepEqual([out.team.picks!.held, out.partner!.picks!.held], [3, 4]);
  assert.deepEqual([out.team.seasons[2].rank.value, out.partner!.seasons[2].rank.value], [1, 2]);
  assert.deepEqual(out.ledger.sends, { label: "ACE Sends", names: "Old Vet, 2028 Round 1", seasons: [-20, -10, -4, -0.5, 2, 4, 6], total: -22.5, pickValue: -10 });
  assert.deepEqual(out.ledger.gets, { label: "ACE Gets", names: "The Kid, 2027 Round 2", seasons: [1, 6, 14, 20, 24, 26, 26], total: 117, pickValue: 5 });
  assert.deepEqual(out.ledger.net, { label: "Net for ACE", names: "", seasons: [-19, -4, 10, 19.5, 24, 26, 26], total: 82.5, pickValue: -5 });
  assert.equal(out.ledger.cut, "Cut: Under Water");
  assert.deepEqual(out.capNotes, []);
  // The picked team's strips mark where it stood and the partner.
  assert.deepEqual(out.team.strips[0][0].dots.map((d) => d.mark), ["team", "two", "was", "me"]);
  assert.doesNotMatch(JSON.stringify(out), /wins|winner|verdict|fair|trade value/i);
  assert.equal(JSON.stringify(dynastyPage(x)), before, "the input is not changed");

  // Cuts alone need no partner; a partner picked with nothing moved changes nothing.
  const cut = dynastyWhatIf(x, "A", { cut: ["vet"] });
  assert.ok(!("problem" in cut) && cut.partner === null && cut.moves === 1 && cut.team.seasons[0].value === 70 && cut.ledger.sends.names === "Nothing yet");
  const idle = dynastyWhatIf(x, "A", { partner: "C" });
  assert.ok(!("problem" in idle) && idle.moves === 0 && idle.ledger.net.total === null && idle.team.seasons.every((s) => Object.keys(s.change ?? {}).length === 0));
  if (!("problem" in idle)) assert.deepEqual(idle.team.strips[0][0].dots.map((d) => d.mark), ["team", "team", "me"]);
});

test("the what-if in a salary league says what the moves do against the cap", () => {
  const out = dynastyWhatIf(input({ salary: SALARY }), "A", { partner: "B", send: ["vet"], get: ["kid"] });
  assert.ok(!("problem" in out));
  if ("problem" in out) return;
  assert.deepEqual([out.team.seasons[0].salary, out.team.seasons[0].room, out.team.seasons[0].change?.salary, out.team.seasons[0].change?.room], [65, 37, -40, 42]);
  assert.deepEqual(out.capNotes, ["Aces would have $37 of 2027 cap room.", "Bats would have $1 of 2027 cap room."]);
  const over = dynastyWhatIf(input({ salary: SALARY }), "A", { partner: "B", send: ["vet", "skenes"] });
  assert.ok(!("problem" in over) && over.capNotes[1] === "Bats would be $23 over its 2027 cap, which the league blocks.");
  const shown = dynastyWhatIf(input({ salary: { ...SALARY!, capLimits: false } }), "A", { partner: "B", send: ["vet", "skenes"] });
  assert.ok(!("problem" in shown) && shown.capNotes[1] === "Bats would be $23 over its 2027 cap (the cap is shown only here).");
});

test("the what-if refuses a scenario it cannot read, in plain words", () => {
  const x = input();
  const why = (team: string, sc: unknown) => { const out = dynastyWhatIf(x, team, sc); return "problem" in out ? out.problem : null; };
  assert.equal(why("Z", {}), "That team is not in this league.");
  assert.equal(why("A", { partner: "Z" }), "That trade partner is not in this league.");
  assert.equal(why("A", { partner: "A", send: ["witt"] }), "A team cannot trade with itself. Pick another team as the partner.");
  assert.equal(why("A", { send: ["witt"] }), "Pick a team to trade with first.");
  assert.equal(why("A", { partner: "B", send: ["soto"] }), "Juan Soto is not on Aces's roster.");
  assert.equal(why("A", { partner: "B", send: ["witt"], cut: ["witt"] }), "Bobby Witt Jr. cannot be both traded and cut.");
  assert.equal(why("A", { partner: "B", get: ["ace"] }), "An Ace is not on Bats's roster.");
  assert.equal(why("A", { partner: "B", sendPicks: ["2027-1-1"] }), "Aces does not hold the 2027 Round 1 pick it is sending.");
  assert.equal(why("A", { partner: "B", getPicks: ["2030-1-1"] }), "Bats does not hold one of the picks asked for.");
});

/* ---------- The 7-Year Projections ---------- */

test("contentionWords: a run, a broken set, one season, none", () => {
  assert.equal(contentionWords([2027, 2028, 2029]), "2027 to 2029");
  assert.equal(contentionWords([2027, 2033]), "2027, 2033");
  assert.equal(contentionWords([2030]), "2030");
  assert.equal(contentionWords([]), "None");
});

test("arrivingAndFading: who climbs after next season, who falls from next season to three after", () => {
  const S = [2027, 2028, 2029, 2030, 2031, 2032, 2033];
  const out = arrivingAndFading([
    { key: "kid", values: [1, 6, 14, 20, 24, 26, 26] },
    { key: "flat", values: [10, 10, 10.5, 10, 9, 8, 7] },
    { key: "small", values: [0, 1, 2, 2.5, 2, 1, 0] },
    { key: "vet", values: [20, 10, 4, 0.5, -2, -4, null] },
  ], S);
  assert.deepEqual(out.arriving, [{ key: "kid", season: 2032, value: 26 }], "a small climb or a small player is left out");
  assert.deepEqual(out.fading, [{ key: "vet", from: 2028, to: 2031, change: -10 }, { key: "flat", from: 2028, to: 2031, change: -1 }]);
});

test("dynastyWindow: places, shares, the gap to the top three, contention, falling out, carriers and the middle half", () => {
  const D = { franchiseId: "D", name: "Dons", abbr: "DON", manager: null };
  const x = input({
    teams: [...TEAMS, D], salary: null,
    rosters: [...ROSTERS.map(([franchiseId, playerId, minors]) => ({ franchiseId, playerId, minors: !!minors })), { franchiseId: "D", playerId: "dud", minors: false }],
    players: new Map([...Object.entries(FACTS), ["dud", { name: "One Year", positions: ["OF"], mlbTeam: "BOS", age: 33 }]]),
    frank: new Map([...Object.entries(FRANK), ["dud", [50, 1, 1, 1, 1, 1, 1]]].map(([id, list]) => [id as string, (list as number[]).map((dollars, i) => ({ season: 2027 + i, dollars }))])),
  });
  const ranges = new Map([["witt", [{ season: 2027, dollars: 40, p25: 44, p75: 44 }, { season: 2028, dollars: 38, p25: 30, p75: 44 }]]]);
  const w = dynastyWindow(x, { ranges, frankFrom: 2027, counted: "all", keeperCount: null, keepers: null, likely: new Set() });
  assert.deepEqual(w.teams.map((t) => t.franchiseId), ["A", "B", "C", "D"], "most seven-year dollars first");
  const A = w.teams.find((t) => t.franchiseId === "A")!, C = w.teams.find((t) => t.franchiseId === "C")!, Dn = w.teams.find((t) => t.franchiseId === "D")!;
  assert.deepEqual(A.seasons.map((s) => s.value), [90, 79, 72, 64.5, 58, 52, 46], "Under Water's -3 adds nothing");
  assert.deepEqual(A.seasons.map((s) => s.place), [1, 1, 1, 1, 2, 2, 2]);
  assert.equal(w.league.sum[0], 211);
  assert.equal(A.seasons[0].share, 42.7);
  assert.deepEqual(A.seasons[0].gap, { word: "Ahead of 4th", value: 65 });
  assert.deepEqual(C.seasons[0].gap, { word: "Behind 3rd", value: 21 }, "4th in 2027, behind the Bats' 46");
  assert.deepEqual(C.contention, { seasons: [2028, 2029, 2030, 2031, 2032, 2033], words: "2028 to 2033" });
  assert.equal(C.fallsOut, null, "in the top three and never out again");
  assert.deepEqual(Dn.contention.words, "2027, 2033");
  assert.deepEqual(Dn.fallsOut, { season: 2028, place: 4 }, "the first season out after being in");
  assert.deepEqual(A.best, { place: 1, seasons: [2027, 2028, 2029, 2030] });
  assert.deepEqual(A.seasons[0].carriers, ["A:witt", "A:skenes", "A:vet"]);
  assert.deepEqual([A.seasons[0].lo, A.seasons[0].hi], [null, null], "Frank's first season carries no range");
  assert.deepEqual([A.seasons[1].lo, A.seasons[1].hi], [71, 85], "one player's middle half around the team's 79");
  assert.equal(A.late?.from, 2030);
  assert.equal(A.late?.value, 220.5);
  assert.deepEqual(A.arriving, []);
  assert.equal(w.teams.find((t) => t.franchiseId === "B")!.arriving[0].key, "B:kid");
  assert.equal(w.players["A:witt"].likely, false);
  assert.match(w.notes[0], /expected values that fold in the chance a player stops earning/);
  assert.ok(!/[\u2013\u2014]/.test(w.notes.join(" ")), "no dashes in the words");

  // A member without Pro: the first season alone, nothing worked out from the later ones.
  const free = dfoWindowFirstSeason(w);
  assert.equal(free.locked, true);
  assert.equal(free.shown, 1);
  assert.deepEqual(free.league.sum, [211]);
  assert.deepEqual(free.teams.map((t) => t.franchiseId), ["A", "D", "B", "C"], "ordered by the first season's place");
  for (const t of free.teams) {
    assert.equal(t.seasons.length, 1);
    assert.deepEqual([t.total, t.totalPlace, t.late, t.best, t.fallsOut, t.age], [null, null, null, null, null, null]);
    assert.deepEqual([t.arriving, t.fading, t.contention.seasons], [[], [], []]);
  }
  for (const p of Object.values(free.players)) { assert.equal(p.values.length, 1); assert.equal(p.total, null); }
  assert.ok(!JSON.stringify(free).includes("220.5"), "no later season's sum leaks");
});
