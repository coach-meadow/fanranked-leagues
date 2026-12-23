/**
 * Player page historical archive (shared/baseball/rankArchive.ts). Fixtures
 * are shaped like the real historical_ranking_* / historical_projections rows
 * and use real numbers: Bobby Witt Jr. (2024 roto $53 #3, March 2025 NFBC
 * ADP 1.6, 2024 projections ~28 HR / 41 SB vs 32 / 31 actual), a Tarik
 * Skubal-like pitcher, a prospect who has not debuted, and Ohtani's DH/SP rows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRankArchive,
  boxInningsToDecimal,
  fmtAdp,
  fmtDollars,
  fmtRank,
  fmtSignedDollars,
  isArchiveDisplayable,
  lastMarchAdp,
  marchDynasty,
  monthlyRanks,
  monthYearLabel,
  pickPlayerRows,
  preseasonExperts,
  profitOf,
  prospectConsensusByPlayer,
  prospectConsensusKey,
  type ProspectConsensusRow,
  slotValueAt,
  archiveSections,
  TWO_WAY_SECONDARY_NOTE,
  type ArchiveEntryRow,
  type ArchiveProjectionRow,
  type EarnedCurve,
} from "./rankArchive";

const WITT = "664c57af-c62b-46e6-a405-56463b9099b4";
let n = 0;
/** One entry row on its own list unless a listId is given. */
function row(p: Partial<ArchiveEntryRow> & Pick<ArchiveEntryRow, "sourceKey" | "listType" | "asOfDate">): ArchiveEntryRow {
  n++;
  return {
    listId: `L${n}`,
    sourceName: p.sourceKey,
    expert: null,
    scoring: "roto",
    positionScope: "overall",
    season: Number(p.asOfDate.slice(0, 4)),
    url: `https://example.com/list/${n}`,
    snapshotUrl: null,
    rank: null,
    adp: null,
    value: null,
    pos: "SS",
    playerId: WITT,
    ...p,
  };
}
const nfbc = (date: string, adp: number, season = Number(date.slice(0, 4))) =>
  row({ sourceKey: "fangraphs_nfbc_adp", sourceName: "NFBC ADP (FanGraphs)", listType: "adp", asOfDate: date, season, adp, rank: Math.round(adp), snapshotUrl: `https://web.archive.org/web/${date.replace(/-/g, "")}/fangraphs` });
const rt = (date: string, adp: number, scoring: "roto" | "points", expert = scoring === "roto" ? "RT Sports drafts (Roto 5x5)" : "RT Sports drafts (Fantasy Pts)") =>
  row({ sourceKey: "rtsports_adp", sourceName: "RT Sports", expert, listType: "adp", scoring, asOfDate: date, adp, rank: Math.round(adp) });
const redraft = (sourceKey: string, expert: string, date: string, rank: number, scoring = "roto") =>
  row({ sourceKey, sourceName: sourceKey, expert, listType: "redraft", scoring, asOfDate: date, rank });
const dynasty = (sourceKey: string, date: string, rank: number) => row({ sourceKey, expert: sourceKey, listType: "dynasty", asOfDate: date, rank });
const prospect = (sourceKey: string, date: string, rank: number, playerId: string | null = WITT) =>
  row({ sourceKey, expert: sourceKey, listType: "prospect", scoring: "unknown", asOfDate: date, rank, playerId });
const earned = (season: number, scoring: "roto" | "points", value: number, rank: number, pos = "SS") =>
  row({ sourceKey: "fanranked_earned", sourceName: "Fantasy Baseball Leagues $ Earned", expert: "Player Values (actuals)", listType: "earned", scoring, asOfDate: `${season}-10-06`, season, value, rank, pos, playerId: null });

/** A $ Earned curve whose rank r is worth (60 - r) dollars, with real Witt values at #3 and #9. */
function curve(season: number, scoring: "roto" | "points", overrides: Record<number, number> = {}): EarnedCurve {
  const values = Array.from({ length: 400 }, (_, i) => overrides[i + 1] ?? 60 - (i + 1));
  return { season, scoring, values };
}

const WITT_LINES = [
  { season: 2024, pa: 709, runs: 125, hr: 32, rbi: 109, sb: 31, avg: 0.332, ops: 0.977 },
  { season: 2023, pa: 694, runs: 97, hr: 30, rbi: 96, sb: 49, avg: 0.276, ops: 0.814 },
  { season: 2022, pa: 632, runs: 82, hr: 20, rbi: 80, sb: 30, avg: 0.254, ops: 0.722 },
];

/** Witt's 2024 final-capture projections (real values, Mar 2024 FanGraphs captures). */
const WITT_PROJ_2024: ArchiveProjectionRow[] = [
  ["steamer", { PA: 676.842, R: 102.015, HR: 30.7826, RBI: 94, SB: 42.2993, AVG: 0.2785, OPS: 0.834 }],
  ["zips", { PA: 670, R: 97, HR: 26, RBI: 97, SB: 35, AVG: 0.2748, OPS: 0.8042 }],
  ["atc", { PA: 657.093, R: 99.2078, HR: 29.3321, RBI: 90, SB: 42.0805, AVG: 0.2808, OPS: 0.834 }],
  ["thebat", { PA: 656.541, R: 102.908, HR: 27.5214, RBI: 83, SB: 46.2575, AVG: 0.2771, OPS: 0.818 }],
  ["thebatx", { PA: 657.063, R: 107.471, HR: 31.1958, RBI: 90, SB: 47.5996, AVG: 0.2884, OPS: 0.862 }],
  ["fangraphsdc", { PA: 672, R: 99, HR: 28, RBI: 95, SB: 39, AVG: 0.2767, OPS: 0.8184 }],
  ["zipsdc", { PA: 672, R: 97, HR: 26, RBI: 97, SB: 35, AVG: 0.2748, OPS: 0.8042 }],
].map(([system, stats]) => ({ system: system as string, season: 2024, capture: "final", asOfDate: "2024-03-13", playerType: "hitter", stats: stats as Record<string, unknown>, snapshotUrl: `https://web.archive.org/web/20240313/${system}` }));

function wittEntries(): ArchiveEntryRow[] {
  return [
    // NFBC: the March 2025 readings (season 2025), plus an April one that must not count.
    nfbc("2025-02-15", 1.5),
    nfbc("2025-03-07", 1.71),
    nfbc("2025-03-17", 1.64),
    nfbc("2025-04-05", 1.4),
    nfbc("2024-03-24", 2.56),
    nfbc("2024-11-11", 2.0, 2025),
    rt("2025-03-18", 1.9, "roto"),
    rt("2025-03-10", 2.4, "points"),
    rt("2025-03-07", 3.0, "roto", "RT Sports drafts (Roto 5x5 AL-only)"),
    // Preseason experts 2025: CBS has two versions (latest wins), one too early, one ROS, one positional, one AL-only.
    redraft("cbs_rankings", "Scott White", "2025-02-01", 3),
    redraft("cbs_rankings", "Scott White", "2025-03-24", 1),
    redraft("cbs_rankings", "Scott White", "2025-03-24", 2, "points"),
    redraft("razzball", "Grey", "2025-02-10", 2),
    redraft("espn_karabell", "Eric Karabell", "2025-01-10", 9),
    redraft("cbs_rankings", "Scott White (AL-only)", "2025-03-01", 1),
    row({ sourceKey: "rotoballer", listType: "ros", asOfDate: "2025-03-20", rank: 40 }),
    row({ sourceKey: "rotoballer", listType: "redraft", positionScope: "SS", asOfDate: "2025-03-20", rank: 1 }),
    row({ sourceKey: "underdog_adp", listType: "adp", scoring: "best_ball", asOfDate: "2025-03-20", adp: 1.2, rank: 1 }),
    row({ sourceKey: "cbs_adp", listType: "adp", asOfDate: "2025-03-20", adp: 1.1, rank: 1 }),
    // Dynasty / prospect history.
    prospect("mlb_pipeline", "2021-02-10", 7),
    prospect("fangraphs_blogs", "2021-02-20", 14),
    prospect("mlb_pipeline", "2022-04-20", 1),
    dynasty("razzball", "2022-02-10", 15),
    dynasty("tdg", "2022-02-25", 33),
    dynasty("pitcherlist", "2022-03-05", 22),
    dynasty("razzball", "2025-03-01", 1),
    dynasty("tdg", "2025-03-15", 2),
    // $ Earned
    earned(2024, "roto", 53, 3),
    earned(2024, "points", 46, 3),
    earned(2025, "roto", 34, 9),
    earned(2025, "points", 31.4, 9),
  ];
}

const wittArchive = () =>
  buildRankArchive({
    playerId: WITT,
    side: "hitter",
    currentSeason: 2025,
    entries: wittEntries(),
    projections: WITT_PROJ_2024,
    earnedCurves: [curve(2024, "roto", { 3: 53 }), curve(2025, "roto", { 2: 47, 9: 34 }), curve(2025, "points", { 2: 40 })],
    seasonLines: [...WITT_LINES, { season: 2025, pa: 687, runs: 99, hr: 23, rbi: 88, sb: 38, avg: 0.295, ops: 0.852 }],
    debutDate: "2022-04-07",
  });

test("display filter: hides underdog, cbs_adp, positional, ROS, auction and league-only lists", () => {
  const base = { sourceKey: "razzball", sourceName: "Razzball", expert: "Grey", listType: "redraft", positionScope: "overall" };
  assert.equal(isArchiveDisplayable(base), true);
  assert.equal(isArchiveDisplayable({ ...base, sourceKey: "underdog_adp", listType: "adp" }), false);
  assert.equal(isArchiveDisplayable({ ...base, sourceKey: "cbs_adp", listType: "adp" }), false);
  assert.equal(isArchiveDisplayable({ ...base, positionScope: "SP" }), false);
  assert.equal(isArchiveDisplayable({ ...base, listType: "ros" }), false);
  assert.equal(isArchiveDisplayable({ ...base, listType: "auction" }), false);
  assert.equal(isArchiveDisplayable({ ...base, expert: "RT Sports drafts (Roto 5x5 AL-only)" }), false);
  assert.equal(isArchiveDisplayable({ ...base, expert: "Chris Towers (NL-only)" }), false);
});

test("NFBC: the last March reading, not February or April", () => {
  const rows = wittEntries().filter((r) => r.sourceKey === "fangraphs_nfbc_adp");
  const adp = lastMarchAdp(rows, 2025);
  assert.equal(adp?.adp, 1.64);
  assert.equal(adp?.date, "2025-03-17");
  assert.match(adp!.url, /web\.archive\.org/, "links the Wayback capture when there is one");
  assert.equal(lastMarchAdp(rows, 2023), null);
});

test("preseason experts: each source and expert's latest Jan 15 to Mar 31 list, by scoring view", () => {
  const rows = wittEntries().filter((r) => r.listType === "redraft" && isArchiveDisplayable(r));
  assert.deepEqual(preseasonExperts(rows, 2025, "roto").map((d) => [d.expert, d.rank]), [["Scott White", 1], ["Grey", 2]]);
  assert.deepEqual(preseasonExperts(rows, 2025, "points").map((d) => [d.expert, d.rank]), [["Scott White", 2]]);
  assert.equal(preseasonExperts(rows, 2025, "all").length, 3);
});

test("dynasty March: median of Feb-Mar dynasty lists, else the prospect median", () => {
  const all = wittEntries();
  const dyn = all.filter((r) => r.listType === "dynasty");
  const pro = all.filter((r) => r.listType === "prospect");
  assert.deepEqual(marchDynasty(dyn, pro, 2022), { rank: 22, prospect: false, lists: 3 });
  assert.deepEqual(marchDynasty(dyn, pro, 2021), { rank: 11, prospect: true, lists: 2 });
  assert.equal(marchDynasty(dyn, pro, 2019), null);
});

test("slot value and profit", () => {
  const curves = [curve(2025, "roto", { 2: 47 })];
  assert.equal(slotValueAt(curves, 2025, "roto", 1.64), 47, "ADP 1.64 rounds to pick 2");
  assert.equal(slotValueAt(curves, 2025, "roto", 0.4), 59, "an ADP under 0.5 is pick 1");
  assert.equal(slotValueAt(curves, 2025, "points", 2), null, "no curve for that scoring");
  assert.equal(slotValueAt(curves, 2025, "roto", null), null);
  assert.deepEqual(profitOf(34, 47), { profit: -13, tone: "bad" });
  assert.deepEqual(profitOf(41, 18), { profit: 23, tone: "good" });
  assert.deepEqual(profitOf(20.3, 20.1), { profit: 0, tone: "even" });
  assert.deepEqual(profitOf(null, 18), { profit: null, tone: null });
});

test("Witt: draft price rows newest first with earned, slot and profit", () => {
  const a = wittArchive();
  assert.deepEqual(a.lineColumns, ["R", "HR", "RBI", "SB", "AVG"]);
  assert.deepEqual(a.price.roto.map((r) => r.season), [2025, 2024, 2023, 2022, 2021]);
  const y25 = a.price.roto[0];
  assert.equal(y25.nfbc?.adp, 1.64);
  assert.equal(y25.rt?.adp, 1.9, "the Roto 5x5 list, never AL-only");
  assert.equal(y25.expertBest?.rank, 1);
  assert.equal(y25.expertMedian, 2, "median of 1 and 2 = 1.5, rounds to 2");
  assert.equal(y25.expertCount, 2);
  assert.deepEqual(y25.dynasty, { rank: 2, prospect: false, lists: 2 });
  assert.deepEqual(y25.line, ["99", "23", "88", "38", ".295"]);
  assert.equal(y25.slotValue, 47);
  assert.equal(y25.earned, 34);
  assert.equal(y25.earnedRank, 9);
  assert.equal(y25.profit, -13);
  const y24 = a.price.roto[1];
  assert.equal(y24.earned, 53);
  assert.equal(y24.earnedRank, 3);
  assert.equal(y24.nfbc?.adp, 2.56);
  assert.equal(y24.slotValue, 53, "ADP 2.56 -> pick 3, his own $53");
  // Points: experts and earned switch, RT switches to the Fantasy Pts list.
  const p25 = a.price.points[0];
  assert.equal(p25.earned, 31.4);
  assert.equal(p25.rt?.adp, 2.4);
  assert.equal(p25.expertCount, 1);
  assert.equal(p25.slotValue, 40);
  // All: every scoring's experts, roto earned.
  assert.equal(a.price.all[0].expertCount, 3);
  assert.equal(a.price.all[0].earned, 34);
  // 2021: no MLB line, before his debut season -> minors.
  const y21 = a.price.roto.find((r) => r.season === 2021)!;
  assert.equal(y21.status, "minors");
  assert.equal(y21.line, null);
  assert.deepEqual(y21.dynasty, { rank: 11, prospect: true, lists: 2 });
});

test("Witt: preseason spread seasons carry dots, NFBC diamond and the earned ring", () => {
  const a = wittArchive();
  assert.deepEqual(a.spread.roto.map((s) => s.season), [2025]);
  const s = a.spread.roto[0];
  assert.deepEqual(s.dots.map((d) => d.rank), [1, 2]);
  assert.deepEqual(s.band, { lo: 1, hi: 2 });
  assert.equal(s.nfbc?.adp, 1.64);
  assert.deepEqual(s.earned, { value: 34, rank: 9 });
  assert.equal(a.spread.points[0].earned?.value, 31.4);
  assert.ok(s.dots.every((d) => d.url.startsWith("https://")));
});

test("Witt: 2024 projected vs actual (~28 HR / 41 SB projected, 32 / 31 actual)", () => {
  const a = wittArchive();
  assert.deepEqual(a.projections.columns, ["PA", "R", "HR", "RBI", "SB", "AVG", "OPS"]);
  assert.equal(a.projections.defaultSeason, 2024);
  const s = a.projections.seasons[0];
  assert.deepEqual(s.rows.map((r) => r.label), ["Steamer", "ZiPS", "ATC", "THE BAT", "THE BAT X", "Depth Charts", "ZiPS DC"]);
  assert.equal(s.systemCount, 7);
  assert.equal(s.average![2], "28");
  assert.equal(s.average![4], "41");
  assert.deepEqual(s.actual, ["709", "125", "32", "109", "31", ".332", ".977"]);
  assert.deepEqual(s.delta![2], { text: "+4", tone: "good" });
  assert.deepEqual(s.delta![4], { text: "-10", tone: "bad" });
  assert.equal(s.delta![5].text, "+.053");
});

test("Witt: rank timeline monthly medians, prospect line cut at debut, KPIs", () => {
  const t = wittArchive().timeline;
  assert.deepEqual(t.dynasty.map((p) => [p.month, p.median, p.lo, p.hi, p.n]), [
    ["2022-02", 24, 15, 33, 2],
    ["2022-03", 22, 22, 22, 1],
    ["2025-03", 1.5, 1, 2, 2],
  ]);
  assert.deepEqual(t.prospect.map((p) => p.month), ["2021-02"], "the Apr 20 2022 list is after his Apr 7 debut");
  assert.equal(t.start, "2021-01-01");
  assert.equal(t.end, "2025-10-31");
  assert.deepEqual(t.kpis.firstDynasty, { rank: 24, month: "2022-02" });
  assert.deepEqual(t.kpis.dynastyNow, { rank: 2, month: "2025-03" });
  assert.deepEqual(t.kpis.bestProspect, { rank: 7, month: "2021-02" });
  assert.deepEqual(t.kpis.lowestNfbc, { adp: 1.4, date: "2025-04-05" });
  assert.equal(t.nfbc.length, 6);
});

test("monthly ranks count each source once a month (its latest list)", () => {
  const pts = monthlyRanks([dynasty("razzball", "2024-05-01", 30), dynasty("razzball", "2024-05-20", 10), dynasty("tdg", "2024-05-10", 20)]);
  assert.deepEqual(pts, [{ month: "2024-05", date: "2024-05-15", median: 15, lo: 10, hi: 20, n: 2 }]);
});

test("pitcher: IP/W/SV/K/ERA/WHIP line, ERA and WHIP deltas are better when lower", () => {
  const SKUBAL = "105";
  const a = buildRankArchive({
    playerId: SKUBAL,
    side: "pitcher",
    currentSeason: 2024,
    entries: [
      { ...nfbc("2024-03-20", 49.4), playerId: SKUBAL, pos: "SP" },
      { ...redraft("cbs_rankings", "Scott White", "2024-03-01", 23), playerId: SKUBAL, pos: "SP" },
      { ...earned(2024, "roto", 41, 5, "SP") },
    ],
    projections: [
      { system: "steamer", season: 2024, capture: "final", asOfDate: "2024-03-07", playerType: "pitcher", stats: { IP: 171.333, W: 11, SV: 0, SO: 198, ERA: 3.33, WHIP: 1.14 }, snapshotUrl: null },
      { system: "zips", season: 2024, capture: "final", asOfDate: "2024-03-13", playerType: "pitcher", stats: { IP: 103.667, W: 6, SV: 0, SO: 108, ERA: 3.65, WHIP: 1.14 }, snapshotUrl: null },
      { system: "zips", season: 2024, capture: "feb1", asOfDate: "2024-02-01", playerType: "pitcher", stats: { IP: 90, W: 5, SV: 0, SO: 90, ERA: 4, WHIP: 1.2 }, snapshotUrl: null },
      { system: "steamer", season: 2024, capture: "final", asOfDate: "2024-03-07", playerType: "hitter", stats: { PA: 1 }, snapshotUrl: null },
    ],
    earnedCurves: [curve(2024, "roto", { 49: 18 })],
    seasonLines: [{ season: 2024, ip: 192.0, wins: 18, saves: 0, so: 228, era: 2.39, whip: 0.92 }],
    debutDate: "2020-08-18",
  });
  assert.deepEqual(a.lineColumns, ["IP", "W", "SV", "K", "ERA", "WHIP"]);
  const r = a.price.roto[0];
  assert.deepEqual(r.line, ["192.0", "18", "0", "228", "2.39", "0.92"]);
  assert.equal(r.slotValue, 18);
  assert.equal(r.profit, 23);
  assert.equal(r.profitTone, "good");
  const p = a.projections.seasons[0];
  assert.deepEqual(a.projections.columns, ["IP", "W", "SV", "SO", "ERA", "WHIP"]);
  assert.equal(p.systemCount, 2, "feb1 captures and hitter rows are left out");
  assert.deepEqual(p.rows[0].cells, ["171.1", "11", "0", "198", "3.33", "1.14"]);
  assert.deepEqual(p.average, ["137.2", "9", "0", "153", "3.49", "1.14"]);
  assert.deepEqual(p.delta![4], { text: "-1.10", tone: "good" });
  assert.deepEqual(p.delta![5], { text: "-0.22", tone: "good" });
  assert.deepEqual(p.delta![2], { text: "0", tone: "even" });
  assert.equal(p.delta![0].tone, "good");
});

test("prospect who has not debuted: no MLB lines, prospect ranks only", () => {
  const PID = "prospect-1";
  const a = buildRankArchive({
    playerId: PID,
    side: "hitter",
    currentSeason: 2026,
    entries: [prospect("mlb_pipeline", "2025-03-01", 40, PID), prospect("razzball", "2026-02-15", 18, null), prospect("fangraphs_blogs", "2026-03-10", 25, PID)],
    projections: [],
    earnedCurves: [],
    seasonLines: [],
    debutDate: null,
  });
  assert.deepEqual(a.price.roto.map((r) => [r.season, r.status, r.dynasty?.rank, r.dynasty?.prospect]), [
    [2026, "minors", 22, true],
    [2025, "minors", 40, true],
  ]);
  const s = archiveSections(a);
  assert.deepEqual(s, { seasons: true, spread: false, projections: false, history: true });
  assert.equal(a.timeline.prospect.length, 3);
  assert.equal(a.timeline.kpis.bestProspect?.rank, 18);
  assert.equal(a.timeline.kpis.firstDynasty, null);
});

test("Ohtani: two rows on one list keep the side's row; another player's linked rows are dropped", () => {
  const DH = "a122dbdd-c93f-43e7-8212-d35572dd8252";
  const SP = "2e1b29fe-b58d-4acc-a1e4-0478af795408";
  const dh = { ...earned(2023, "roto", 45, 2, "DH"), listId: "E23" };
  const sp = { ...earned(2023, "roto", 13, 91, "SP"), listId: "E23" };
  const linkedToDh = { ...redraft("cbs_rankings", "Scott White", "2023-03-01", 1), pos: "DH", playerId: DH };
  const loneDh = { ...redraft("razzball", "Grey", "2023-03-01", 3), pos: "DH", playerId: null };
  assert.deepEqual(pickPlayerRows([dh, sp, linkedToDh, loneDh], SP, "pitcher", true).map((r) => r.value ?? r.rank), [13]);
  assert.deepEqual(pickPlayerRows([dh, sp, linkedToDh, loneDh], DH, "hitter", true).map((r) => r.value ?? r.rank).sort(), [1, 3, 45]);
  // A one-way player keeps a lone row whatever its printed position.
  assert.equal(pickPlayerRows([{ ...loneDh, pos: "UT" }], "someone", "pitcher").length, 1);
});

test("two-way secondary side (Ohtani SP): ADP and experts stay, Slot Value and Profit are left out, Earned stays per side", () => {
  const SP = "2e1b29fe-b58d-4acc-a1e4-0478af795408";
  const input = (twoWaySecondary: boolean) =>
    buildRankArchive({
      playerId: SP,
      side: "pitcher",
      twoWay: true,
      twoWaySecondary,
      currentSeason: 2025,
      entries: [
        { ...nfbc("2025-03-20", 1.5), playerId: null, pos: "DH,SP" },
        { ...redraft("cbs_rankings", "Scott White", "2025-03-01", 1), playerId: null, pos: "SP/DH" },
        { ...earned(2025, "roto", 45, 2, "DH"), listId: "E25" },
        { ...earned(2025, "roto", -2, 392, "SP"), listId: "E25" },
      ],
      projections: [],
      earnedCurves: [curve(2025, "roto", { 2: 47 })],
      seasonLines: [{ season: 2025, ip: 47.0, wins: 1, saves: 0, so: 62, era: 2.87, whip: 1.04 }],
      debutDate: "2018-03-29",
    });
  const a = input(true);
  const r = a.price.roto[0];
  assert.equal(r.nfbc?.adp, 1.5);
  assert.equal(r.expertCount, 1);
  assert.equal(r.earned, -2, "the SP row's own $ Earned");
  assert.equal(r.earnedRank, 392);
  assert.equal(r.slotValue, null);
  assert.equal(r.profit, null);
  assert.equal(r.profitTone, null);
  assert.ok(a.price.points.concat(a.price.all).every((x) => x.slotValue == null && x.profit == null));
  assert.equal(a.priceNote, TWO_WAY_SECONDARY_NOTE);
  // The same rows on a primary side price the slot as usual and carry no note.
  const b = input(false);
  assert.equal(b.price.roto[0].slotValue, 47);
  assert.equal(b.price.roto[0].profit, -49);
  assert.equal(b.priceNote, null);
});

test("formatters", () => {
  assert.equal(fmtDollars(53), "$53");
  assert.equal(fmtDollars(-4.6), "-$5");
  assert.equal(fmtDollars(null), "-");
  assert.equal(fmtSignedDollars(12), "+$12");
  assert.equal(fmtSignedDollars(-13), "-$13");
  assert.equal(fmtSignedDollars(0), "$0");
  assert.equal(fmtAdp(1.64), "1.6");
  assert.equal(fmtRank(14.5), "#15");
  assert.equal(monthYearLabel("2020-02"), "Feb 2020");
  assert.equal(monthYearLabel("2025-03-17"), "Mar 2025");
  assert.equal(boxInningsToDecimal(192.1), 192 + 1 / 3);
  assert.equal(boxInningsToDecimal(null), null);
});

test("no archive rows: every section hides", () => {
  const a = buildRankArchive({ playerId: "x", side: "hitter", currentSeason: 2026, entries: [], projections: [], earnedCurves: [], seasonLines: [], debutDate: null });
  assert.deepEqual(a.price.roto, []);
  assert.deepEqual(archiveSections(a), { seasons: false, spread: false, projections: false, history: false });
  assert.deepEqual(archiveSections(undefined), { seasons: false, spread: false, projections: false, history: false });
});

test("NFBC: Fantasy Baseball Leagues's own NFBC snapshots (nfbc_adp) join the FanGraphs copy as one series", () => {
  const live = (date: string, adp: number) => row({ sourceKey: "nfbc_adp", sourceName: "NFBC ADP", expert: "NFBC", listType: "adp", asOfDate: date, season: Number(date.slice(0, 4)), adp, rank: Math.round(adp) });
  const a = buildRankArchive({
    playerId: WITT, side: "hitter", currentSeason: 2027, projections: [], earnedCurves: [], seasonLines: [], debutDate: null,
    entries: [nfbc("2026-03-10", 2.1), live("2026-03-30", 1.8), live("2027-03-28", 1.4)],
  });
  const p2027 = a.price.all.find((r) => r.season === 2027);
  const p2026 = a.price.all.find((r) => r.season === 2026);
  assert.equal(p2027?.nfbc?.adp, 1.4, "a season with only the live feed still shows NFBC");
  assert.equal(p2026?.nfbc?.adp, 1.8, "the latest March reading wins across both keys");
  assert.deepEqual(a.timeline.nfbc.map((x) => x.adp), [2.1, 1.8, 1.4]);
});

test("prospect consensus: per-player latest list per source, median across at least two sources, pitcher side only when every list says pitcher", () => {
  const e = (sourceKey: string, asOfDate: string, mlbamId: string, rank: number, pos: string | null = "SS", importedAt = "2026-01-01"): ProspectConsensusRow =>
    ({ season: 2026, sourceKey, asOfDate, importedAt, mlbamId, rank, pos, playerName: `P${mlbamId}` });
  const rows: ProspectConsensusRow[] = [
    // source a: a top 500 in January, then a top 60 in March that drops player 2
    e("a", "2026-01-10", "1", 3), e("a", "2026-01-10", "2", 80),
    e("a", "2026-03-20", "1", 1),
    // source b: one list, both players
    e("b", "2026-02-01", "1", 2), e("b", "2026-02-01", "2", 60),
    // source c: two lists on the same date, the later import wins
    e("c", "2026-02-15", "1", 9, "SS", "2026-02-15T10:00"), e("c", "2026-02-15", "1", 4, "SS", "2026-02-15T12:00"),
    // player 3 on one source only
    e("a", "2026-03-20", "3", 30),
    // pitcher: every list a pitcher code
    e("a", "2026-03-20", "4", 5, "RHP"), e("b", "2026-02-01", "4", 7, "SP/RP"),
    // a pitcher on one list, a hitter on another: hitter side
    e("a", "2026-03-20", "5", 12, "P"), e("b", "2026-02-01", "5", 14, "OF"),
  ];
  const c = prospectConsensusByPlayer(rows);
  assert.equal(c.get(prospectConsensusKey(2026, "1"))?.rank, 2, "median of a's latest (1), b (2), c's later import (4)");
  assert.equal(c.get(prospectConsensusKey(2026, "1"))?.sources, 3);
  assert.equal(c.get(prospectConsensusKey(2026, "2"))?.rank, 70, "player 2 keeps a's January 80 (his latest a list) with b's 60");
  assert.equal(c.get(prospectConsensusKey(2026, "3")), undefined, "one source is not a consensus");
  assert.equal(c.get(prospectConsensusKey(2026, "4"))?.pitcherOnly, true);
  assert.equal(c.get(prospectConsensusKey(2026, "5"))?.pitcherOnly, false);
  assert.equal(c.get(prospectConsensusKey(2026, "4"))?.name, "P4");
});
