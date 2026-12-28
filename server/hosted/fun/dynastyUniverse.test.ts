import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDynastyBoard, poolOf, type UniversePlayer } from "./dynastyUniverse";
import { scoringContext } from "@shared/hosted/scoringFormats";

const U = (id: string, positions: string[], extra: Partial<UniversePlayer> = {}): UniversePlayer => ({
  id, name: id, team: "LAD", positions, isProspect: false, age: null, eta: null, mlbamId: null, consensusRank: null, ...extra,
});
const line = (playerId: string, stats: Record<string, number>) => ({ playerId, name: playerId, team: "LAD", positions: [], stats } as any);

const universe: UniversePlayer[] = [
  U("star-h", ["OF"], { consensusRank: 1 }),
  U("il-h", ["1B"], { consensusRank: 5 }),            // full-season IL: no line, no price
  U("cup-h", ["SS"], { consensusRank: 300 }),          // 12 PA call-up: line, no price
  U("prospect-h", ["OF"], { isProspect: true, consensusRank: 40, age: 20, eta: "2027" }),
  U("callup-p", ["SP"], { isProspect: true, consensusRank: 90 }), // prospect with an MLB line
  U("ace-p", ["SP"], { consensusRank: 2 }),
  U("noname-p", ["RP"]),                                // nothing at all
];
const lines = {
  hitters: [line("star-h", { games: 150, pa: 640, ab: 560, hits: 170, hr: 40, runs: 100 }), line("cup-h", { games: 4, pa: 12, ab: 11, hits: 3, hr: 1, runs: 2 })],
  pitchers: [line("ace-p", { games: 30, ip: 190, so: 220, era: 2.5 }), line("callup-p", { games: 2, ip: 8, so: 9, era: 4.5 })],
};
const values = new Map<string, { rank: number; dollars: number; rate?: number | null; kind: "H" | "P" }>([
  ["star-h", { rank: 1, dollars: 45.2, rate: 48.8, kind: "H" }],
  ["ace-p", { rank: 1, dollars: 38.1, kind: "P" }],
]);
const base = { universe, lines, values, scope: "all" as const, pool: "all" as const, rostered: new Set<string>(), cats: ["HR", "R", "K_P", "ERA"], weights: {} };

test("every hitter in the universe gets a row, priced first, then consensus order, then name", () => {
  const rows = buildDynastyBoard({ ...base, slot: "H" });
  assert.deepEqual(rows.map((r) => r.id), ["star-h", "il-h", "prospect-h", "cup-h"]);
  const star = rows[0];
  assert.equal(star.unpriced, false); assert.equal(star.rank, 1); assert.equal(star.ytd.HR, 40); assert.equal(star.ytd.AB, 560);
  assert.equal(star.dollars, 45.2); assert.equal(star.rate, 48.8, "the $/162 pace dollar rides along with $ earned");
  const il = rows[1];
  assert.equal(il.unpriced, true); assert.equal(il.rank, null); assert.equal(il.hasLine, false); assert.equal(il.ytd.HR, null); assert.equal(il.ytd.G, null);
  const cup = rows[3];
  assert.equal(cup.unpriced, true); assert.equal(cup.hasLine, true); assert.equal(cup.ytd.HR, 1); assert.equal(cup.ytd.AB, 11);
});

test("a site that prices nobody ranks each side by its stats, with no dollars", () => {
  const statRanks = new Map([["cup-h", { rank: 1, overallRank: 2, kind: "H" as const }], ["ace-p", { rank: 1, overallRank: 1, kind: "P" as const }]]);
  const rows = buildDynastyBoard({ ...base, values: new Map(), statRanks, slot: "H" });
  assert.deepEqual(rows.map((r) => [r.id, r.rank, r.overallRank, r.dollars]), [["cup-h", 1, 2, null], ["star-h", null, null, null], ["il-h", null, null, null], ["prospect-h", null, null, null]]);
});

test("pitchers: a prospect with an MLB line shows the line; a player with no rank sorts last by name", () => {
  const rows = buildDynastyBoard({ ...base, slot: "P" });
  assert.deepEqual(rows.map((r) => r.id), ["ace-p", "callup-p", "noname-p"]);
  assert.equal(rows[1].prospect, true); assert.equal(rows[1].ytd.IP, 8); assert.equal(rows[1].ytd.K_P, 9);
  assert.equal(rows[2].consensusRank, null); assert.equal(rows[2].unpriced, true);
});

test("pools: mlb hides prospects without a line, minors is prospects only, il follows the injured set", () => {
  const mlb = buildDynastyBoard({ ...base, slot: "H", pool: "mlb" }).map((r) => r.id);
  assert.deepEqual(mlb, ["star-h", "il-h", "cup-h"]);
  const mlbP = buildDynastyBoard({ ...base, slot: "P", pool: "mlb" }).map((r) => r.id);
  assert.ok(mlbP.includes("callup-p"), "a called-up prospect with a line belongs to the MLB pool too");
  const minors = buildDynastyBoard({ ...base, slot: "H", pool: "minors" }).map((r) => r.id);
  assert.deepEqual(minors, ["prospect-h"]);
  const il = buildDynastyBoard({ ...base, slot: "H", pool: "il", onIl: new Set(["il-h"]) }).map((r) => r.id);
  assert.deepEqual(il, ["il-h"]);
});

test("the Minors pool leads with prospect consensus, not the dollar rank of a cup-of-coffee journeyman", () => {
  const u = [
    U("top-prospect", ["SS"], { isProspect: true, consensusRank: 12 }),
    U("aaa-vet", ["OF"], { isProspect: true, consensusRank: 900 }),
    U("unranked-kid", ["OF"], { isProspect: true }),
  ];
  const v = new Map([["aaa-vet", { rank: 150, dollars: -12, kind: "H" as const }]]);
  const l = { hitters: [line("aaa-vet", { games: 20, pa: 60, ab: 55, hits: 10, hr: 1, runs: 4 })], pitchers: [] };
  const minors = buildDynastyBoard({ ...base, universe: u, values: v, lines: l, slot: "H", pool: "minors" }).map((r) => r.id);
  assert.deepEqual(minors, ["top-prospect", "aaa-vet", "unranked-kid"]);
  const everyone = buildDynastyBoard({ ...base, universe: u, values: v, lines: l, slot: "H", pool: "all" }).map((r) => r.id);
  assert.deepEqual(everyone, ["aaa-vet", "top-prospect", "unranked-kid"], "other pools still lead with the priced players");
});

test("free-agent scope drops rostered players and nothing else; the whole slot is otherwise present", () => {
  const rows = buildDynastyBoard({ ...base, slot: "H", scope: "fa", rostered: new Set(["star-h", "il-h"]) });
  assert.deepEqual(rows.map((r) => r.id), ["prospect-h", "cup-h"]);
  const all = buildDynastyBoard({ ...base, slot: "H" });
  const hitters = universe.filter((p) => !p.positions.some((x) => x === "SP" || x === "RP" || x === "P"));
  assert.equal(all.length, hitters.length);
  assert.equal(new Set(all.map((r) => r.id)).size, all.length, "no duplicate rows");
});

test("a value keyed to the other side of the ball does not price this slot", () => {
  const twoWay = [U("ohtani", ["DH", "SP"], { consensusRank: 3 })];
  const v = new Map([["ohtani", { rank: 4, dollars: 30, kind: "H" as const }]]);
  const h = buildDynastyBoard({ ...base, universe: twoWay, values: v, slot: "H" });
  const p = buildDynastyBoard({ ...base, universe: twoWay, values: v, slot: "P" });
  assert.equal(h[0].rank, 4); assert.equal(p[0].rank, null); assert.equal(p[0].unpriced, true);
});

test("poolOf falls back to mlb", () => {
  assert.equal(poolOf("minors"), "minors"); assert.equal(poolOf("il"), "il"); assert.equal(poolOf("all"), "all");
  assert.equal(poolOf(undefined), "mlb"); assert.equal(poolOf("junk"), "mlb");
});

test("the league's player pool drops unrostered players outside it and keeps rostered ones visible (plans/player-pools-spec.md)", () => {
  const u = [
    U("al-h", ["OF"], { team: "NYY", consensusRank: 1 }),
    U("nl-h", ["OF"], { team: "LAD", consensusRank: 2 }),
    U("nl-rostered-h", ["1B"], { team: "ATL", consensusRank: 3 }),
    U("fa-h", ["SS"], { team: "FA", consensusRank: 4 }),
  ];
  const al = { mode: "al" as const, crossLeague: "keep" as const, graceDays: 14 };
  const rostered = new Set(["nl-rostered-h"]);
  const fa = buildDynastyBoard({ ...base, universe: u, lines: { hitters: [], pitchers: [] }, values: new Map(), slot: "H", scope: "fa", rostered, leaguePool: al }).map((r) => r.id);
  assert.deepEqual(fa, ["al-h"]);
  const all = buildDynastyBoard({ ...base, universe: u, lines: { hitters: [], pitchers: [] }, values: new Map(), slot: "H", scope: "all", rostered, leaguePool: al }).map((r) => r.id);
  assert.deepEqual(all, ["al-h", "nl-rostered-h"]);
  const none = buildDynastyBoard({ ...base, universe: u, lines: { hitters: [], pitchers: [] }, values: new Map(), slot: "H", scope: "fa", rostered, leaguePool: { ...al, mode: "all" } }).map((r) => r.id);
  assert.deepEqual(none, ["al-h", "nl-h", "fa-h"]);
});

test("valueStat derives singles from a hitter's value line and never from a pitcher's", async () => {
  const { valueStat } = await import("./dynastyUniverse");
  assert.equal(valueStat({ hits: 3, doubles: 1, triples: 0, hr: 1 }, "1B"), 1);
  assert.equal(valueStat({ singles: 5, hits: 3 }, "1B"), 5);
  assert.ok(Number.isNaN(valueStat({ h: 6, ip: 6 }, "1B")));
  assert.equal(valueStat({ hr: 2 }, "HR"), 2);
});

test("club: a college, high school or overseas player's row says where he plays; everyone else's is null", () => {
  const u = [
    U("mlb-h", ["OF"], { team: "NYY", level: "MLB" }),
    U("college-h", ["SS"], { team: "FA", level: "NCAA", affiliation: "Vanderbilt" }),
    U("npb-h", ["OF"], { team: "FA", level: "NPB", affiliation: "Hanshin Tigers" }),
    U("prep-h", ["3B"], { team: "FA", level: "HS" }),
    U("signed-h", ["2B"], { team: "BOS", level: "A", affiliation: "Vanderbilt" }),
    U("veteran-h", ["1B"], { team: "FA" }),
  ];
  const rows = buildDynastyBoard({ ...base, universe: u, lines: { hitters: [], pitchers: [] }, values: new Map(), slot: "H" });
  const club = Object.fromEntries(rows.map((r) => [r.id, r.club]));
  assert.deepEqual(club, { "mlb-h": null, "college-h": "Vanderbilt", "npb-h": "Hanshin Tigers", "prep-h": "High School", "signed-h": null, "veteran-h": null });
  assert.equal(rows.find((r) => r.id === "college-h")!.team, "FA", "the team field is unchanged");
});

test("a college, high school or overseas player sits under the Minors chip, never the MLB one", () => {
  const withKids = [...universe, U("college-h", ["SS"], { team: "FA", level: "NCAA" }), U("npb-h", ["OF"], { team: "FA", level: "NPB" }), U("rookie-ball-h", ["2B"], { level: "ROK" })];
  const ids = (pool: "mlb" | "minors") => buildDynastyBoard({ ...base, universe: withKids, slot: "H", pool }).map((r) => r.id);
  assert.ok(ids("minors").includes("college-h") && ids("minors").includes("npb-h"));
  assert.ok(!ids("mlb").includes("college-h") && !ids("mlb").includes("npb-h"));
  // An unranked minor leaguer the affiliate sync made stays where he was.
  assert.ok(ids("mlb").includes("rookie-ball-h") && !ids("minors").includes("rookie-ball-h"));
});

test("with no prospect list, a minor leaguer sits under the Minors chip by his level", () => {
  const u = [U("mlb-h", ["OF"], { level: "MLB" }), U("aa-h", ["2B"], { level: "AA" }), U("up-h", ["SS"], { level: "AAA" })];
  const lines = { hitters: [line("up-h", { games: 5, ab: 12, hits: 3 })], pitchers: [] };
  const ids = (pool: "mlb" | "minors") => buildDynastyBoard({ ...base, universe: u, lines, values: new Map(), slot: "H", pool }).map((r) => r.id).sort();
  assert.deepEqual(ids("minors"), ["aa-h", "up-h"]);
  assert.deepEqual(ids("mlb"), ["mlb-h", "up-h"], "one with an MLB line this season is under both");
});

// Dave Thomas Memorial League (Fantrax keeper import, Dec 9 2026): K%, R+RBI, NSVH, BB/9 and BAA read "-" on the
// Players tab because only the keys a value line names were read. Every other category now comes from the scoring owner.
test("a league's derived and custom categories read off the season line as the league scores them", () => {
  const ctx = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
  const hitter = { games: 150, pa: 600, ab: 533, hits: 136, hr: 30, runs: 90, rbi: 95, sb: 4, so: 132, bb: 55, hbp: 5, sf: 4 };
  const closer = { games: 60, ip: 62.1, so: 80, wins: 3, losses: 2, saves: 30, holds: 4, bs: 5, er: 20, era: 2.89, bb: 22, h: 45, aba: 225, tbf: 255 };
  const u = [U("bat", ["OF"]), U("arm", ["RP"])];
  const ls = { hitters: [line("bat", hitter)], pitchers: [line("arm", closer)] };
  const cats = ["AB", "HR", "KPCT", "R_RBI", "IP", "NSVH", "BB9", "OAVG", "ERA", "GO_P"];
  const b = { ...base, universe: u, lines: ls, cats, ctx };
  const bat = buildDynastyBoard({ ...b, slot: "H" })[0].ytd;
  assert.equal(bat.KPCT, 0.22, "K% = SO / PA, kept to three places (132 / 600)");
  assert.equal(bat.R_RBI, 185, "R+RBI: the league's own formula");
  assert.equal(bat.HR, 30, "a key the line names reads as before");
  const arm = buildDynastyBoard({ ...b, slot: "P" })[0].ytd;
  assert.equal(arm.IP, 62.1);
  assert.equal(arm.NSVH, 29, "NSVH = SV + HLD - BS");
  assert.equal(arm.BB9, 3.19);
  assert.equal(arm.OAVG, 0.2, "BAA = hits against over at-bats against (45 / 225)");
  assert.equal(arm.ERA, 2.89, "ERA keeps the line's own figure");
  assert.equal(arm.GO_P, null, "a box score stat the 2026 line does not carry is blank, never zero");
  // No at-bats against on the line: BAA is blank, not .000.
  const noAb = buildDynastyBoard({ ...b, lines: { hitters: [], pitchers: [line("arm", { ...closer, aba: undefined as any })] }, slot: "P" })[0].ytd;
  assert.equal(noAb.OAVG, null);
});
