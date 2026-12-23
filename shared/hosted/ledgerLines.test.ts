/**
 * P5: a season value line carries every stat the ledger scores that the statsapi
 * season split states, so season-range points match what the same games score in the ledger.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { combineLedgerLines, combinedSeasonLedger, hitterLedgerLine, pitcherLedgerLine } from "./ledgerLines";
import { derivedStat, pointsScore } from "./scoringFormats";

test("a pitcher's season line scores HR allowed, blown saves, complete games and shutouts", () => {
  const ledger = { OUTS: 18, K_P: 6, HR_P: 2, BS: 1, CG: 1, SHO: 0 };
  const w = { IP: 3, K_P: 1, HR_P: -2, BS: -3, CG: 5, SHO: 5 };
  const line = pitcherLedgerLine({ ip: 6, so: 6, hra: 2, bs: 1, cg: 1, sho: 0 });
  assert.equal(pointsScore(line, w), pointsScore(ledger, w));
  assert.equal(pointsScore(line, w), 18 + 6 - 4 - 3 + 5);
  const more = pitcherLedgerLine({ ip: 1, gp: 3, gs: 1, gf: 1, svo: 2, r: 4, ibb: 1, hbp: 1, wp: 2, bk: 1, tbf: 9, pc: 40 });
  assert.deepEqual([more.G_P, more.GS, more.GF, more.SVO, more.R_P, more.IBB_P, more.HBP_P, more.WP, more.BK, more.TBF, more.PC], [3, 1, 1, 2, 4, 1, 1, 2, 1, 9, 40]);
});

test("a hitter's season line scores PA, IBB, GIDP, sacrifices and LOB when it states them", () => {
  const line = hitterLedgerLine({ ab: 4, hits: 1, pa: 5, ibb: 1, gidp: 1, sac: 1, lob: 3 });
  assert.equal(pointsScore(line, { PA: 0.1, IBB: 1, GIDP: -1, SAC: 1, LOB: -0.5 }), 0.5 + 1 - 1 + 1 - 1.5);
});

test("a line that does not state a stat leaves its key out", () => {
  const line = hitterLedgerLine({ ab: 4, hits: 1 });
  assert.equal("PA" in line, false);
  assert.equal("HR_P" in pitcherLedgerLine({ ip: 6 }), false);
});

// Last 3 Years (the draft room's third stats source, Nov 2026): several seasons combined into one line per side.

const near = (a: number | null, b: number, msg?: string) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${msg ?? ""} ${a} vs ${b}`);

test("seasons combined: counting stats sum, a box score stat stays only when every season states it", () => {
  const a = hitterLedgerLine({ ab: 500, hits: 150, doubles: 30, triples: 2, hr: 30, runs: 90, rbi: 100, sb: 10, cs: 2, bb: 60, so: 120, hbp: 5, sf: 5, pa: 570, ibb: 4 });
  const b = hitterLedgerLine({ ab: 100, hits: 20, doubles: 4, triples: 0, hr: 2, runs: 10, rbi: 8, sb: 1, cs: 1, bb: 10, so: 30, hbp: 1, sf: 1, pa: 112 });
  const line = combineLedgerLines([a, b])!;
  assert.deepEqual([line.AB, line.H, line["2B"], line.HR, line.R, line.RBI, line.SB, line.CS_B, line.BB, line.K_B, line.HBP, line.SF, line.PA], [600, 170, 34, 32, 100, 108, 11, 3, 70, 150, 6, 6, 682]);
  assert.equal("IBB" in line, false, "IBB is on one season only, so a partial sum never reads as the total");
  assert.equal(combineLedgerLines([]), null);
  assert.deepEqual(combineLedgerLines([a]), a, "one season reads as itself");
});

test("seasons combined: rates come from the summed parts, never an average of the seasons' rates", () => {
  const a = hitterLedgerLine({ ab: 500, hits: 150, doubles: 30, triples: 2, hr: 30, bb: 60, hbp: 5, sf: 5 });
  const b = hitterLedgerLine({ ab: 100, hits: 20, doubles: 4, triples: 0, hr: 2, bb: 10, hbp: 1, sf: 1 });
  const line = combineLedgerLines([a, b])!;
  near(derivedStat("AVG", line), 170 / 600, "AVG = H / AB");
  assert.notEqual(derivedStat("AVG", line), (0.3 + 0.2) / 2, "not the average of .300 and .200");
  near(derivedStat("OBP", line), (170 + 70 + 6) / (600 + 70 + 6 + 6), "OBP");
  const tb = 170 + 34 + 2 * 2 + 3 * 32;
  near(derivedStat("SLG", line), tb / 600, "SLG = TB / AB");
  near(derivedStat("OPS", line), (170 + 70 + 6) / 682 + tb / 600, "OPS");

  const p1 = pitcherLedgerLine({ ip: 180, er: 60, so: 200, wins: 14, bb: 50, h: 150, qs: 20 });
  const p2 = pitcherLedgerLine({ ip: 20 + 1 / 3, er: 15, so: 20, wins: 1, bb: 12, h: 25, qs: 0 });
  const p = combineLedgerLines([p1, p2])!;
  assert.equal(p.OUTS, 540 + 61);
  assert.deepEqual([p.ER, p.K_P, p.W, p.QS, p.BB_P, p.H_P], [75, 220, 15, 20, 62, 175]);
  near(derivedStat("ERA", p), (75 * 27) / 601, "ERA = 9 x ER / IP");
  near(derivedStat("WHIP", p), ((62 + 175) * 3) / 601, "WHIP = (BB + H) / IP");
  near(derivedStat("K9", p), (220 * 27) / 601, "K/9");
});

test("seasons combined by player: missing seasons use what exists, none means no line", () => {
  const s = (hitters: { playerId: string; stats: Record<string, number> }[], pitchers: { playerId: string; stats: Record<string, number> }[] = []) => ({ hitters, pitchers });
  const book = combinedSeasonLedger([
    s([{ playerId: "vet", stats: { ab: 500, hits: 140, hr: 20 } }]),
    s([{ playerId: "vet", stats: { ab: 450, hits: 120, hr: 15 } }, { playerId: "rookie", stats: { ab: 80, hits: 20, hr: 3 } }]),
    s([{ playerId: "vet", stats: { ab: 520, hits: 150, hr: 25 } }, { playerId: "rookie", stats: { ab: 400, hits: 110, hr: 18 } }]),
  ]);
  assert.deepEqual(Object.keys(book.hitters).sort(), ["rookie", "vet"]);
  assert.deepEqual([book.hitters.vet.AB, book.hitters.vet.H, book.hitters.vet.HR], [1470, 410, 60]);
  assert.deepEqual([book.hitters.rookie.AB, book.hitters.rookie.H, book.hitters.rookie.HR], [480, 130, 21], "two seasons of three");
  assert.equal(book.hitters.prospect, undefined, "no MLB season, no line");
  assert.deepEqual(book.pitchers, {});
  assert.deepEqual(combinedSeasonLedger([]), { hitters: {}, pitchers: {} });
  const twice = combinedSeasonLedger([s([{ playerId: "x", stats: { ab: 10, hits: 1 } }, { playerId: "x", stats: { ab: 300, hits: 90 } }])]);
  assert.equal(twice.hitters.x.AB, 300, "a season listing him twice reads his last line, as one season's book does");
});

test("seasons combined by player: a two-way player's sides never mix", () => {
  // Ohtani's records sit apart by id (routeTwoWayRecord): the hitter record bats every season, the pitcher record
  // pitched two of the three. A position player who pitched mop-up innings keeps his one-inning line on its own side.
  const book = combinedSeasonLedger([
    { hitters: [{ playerId: "ohtani-h", stats: { ab: 600, hits: 180, hr: 54 } }, { playerId: "util", stats: { ab: 300, hits: 75 } }], pitchers: [] },
    { hitters: [{ playerId: "ohtani-h", stats: { ab: 610, hits: 170, hr: 55 } }], pitchers: [{ playerId: "ohtani-p", stats: { ip: 47, er: 19, so: 62 } }, { playerId: "util", stats: { ip: 1, er: 3 } }] },
    { hitters: [{ playerId: "ohtani-h", stats: { ab: 590, hits: 165, hr: 50 } }], pitchers: [{ playerId: "ohtani-p", stats: { ip: 120, er: 40, so: 150 } }] },
  ]);
  assert.deepEqual([book.hitters["ohtani-h"].AB, book.hitters["ohtani-h"].HR], [1800, 159]);
  assert.equal(book.pitchers["ohtani-h"], undefined);
  assert.deepEqual([book.pitchers["ohtani-p"].OUTS, book.pitchers["ohtani-p"].ER, book.pitchers["ohtani-p"].K_P], [501, 59, 212]);
  assert.equal(book.hitters["ohtani-p"], undefined);
  assert.equal("OUTS" in book.hitters.util, false, "his batting line carries no pitching");
  assert.deepEqual([book.hitters.util.AB, book.pitchers.util.OUTS, book.pitchers.util.ER], [300, 3, 3]);
});
test("categoryLineField: a league category as the value line field the player page's tables name, on its side only", async () => {
  const { categoryLineField, categoryLineFields } = await import("./ledgerLines");
  assert.deepEqual(["R", "HR", "RBI", "SB", "H", "BB", "K_B", "AVG", "OBP", "SLG", "OPS", "2B", "PA"].map((c) => categoryLineField(c, "H")),
    ["runs", "hr", "rbi", "sb", "hits", "bb", "so", "avg", "obp", "slg", "ops", "doubles", "pa"]);
  assert.deepEqual(["W", "SV", "HLD", "QS", "K_P", "K", "BB_P", "H_P", "HR_P", "ERA", "WHIP", "K9", "IP", "OUTS"].map((c) => categoryLineField(c, "P")),
    ["wins", "saves", "holds", "qs", "so", "so", "bb", "h", "hra", "era", "whip", "k9", "ip", "ip"]);
  // The other side's categories, and any category that is no single field, mark nothing.
  assert.deepEqual(["W", "ERA", "K", "NSB", "TB", "KPCT"].map((c) => categoryLineField(c, "H")), [null, null, null, null, null, null]);
  assert.deepEqual(["R", "AVG", "BB", "H"].map((c) => categoryLineField(c, "P")), [null, null, null, null]);
  assert.deepEqual([...categoryLineFields(["R", "HR", "W", "NSB", "AVG"], "H")], ["runs", "hr", "avg"]);
});

test("ledgerValueLine: a card range row back in the season table's fields, the rates from the row's own", async () => {
  const { ledgerValueLine } = await import("./ledgerLines");
  const hit = ledgerValueLine({ AB: 600, H: 163, "2B": 31, "3B": 2, HR: 36, R: 109, RBI: 102, SB: 38, CS: 0, BB: 82, K_B: 186, HBP: 0, SF: 0, PA: 720 }, { AVG: 0.262, OBP: null, SLG: 0.511 }, "H");
  assert.equal(hit.hits, 163); assert.equal(hit.runs, 109); assert.equal(hit.so, 186); assert.equal(hit.pa, 720); assert.equal(hit.avg, 0.262); assert.equal(hit.slg, 0.511);
  assert.equal(hit.obp, undefined, "a rate the row leaves blank stays out");
  const arm = ledgerValueLine({ OUTS: 545, W: 14, L: 6, SV: 0, HLD: 0, K_P: 220, BB_P: 40, ER: 60 }, { ERA: 2.97, WHIP: 1.02, K9: 10.9 }, "P");
  assert.equal(Math.round(arm.ip * 3), 545); assert.equal(arm.wins, 14); assert.equal(arm.so, 220); assert.equal(arm.era, 2.97); assert.equal(arm.k9, 10.9);
});
