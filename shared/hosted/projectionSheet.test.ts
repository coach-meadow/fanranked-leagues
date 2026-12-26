import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProjectionSheet } from "./projectionSheet";

const read = (csv: string) => { const s = parseProjectionSheet(csv); assert.ok(!("refused" in s), JSON.stringify(s)); return s; };

test("a projection site's own hitter export is read, with its rates and extra columns passed over", () => {
  const s = read('"Name","Team","G","PA","AB","H","1B","2B","3B","HR","R","RBI","BB","SO","HBP","SF","SB","CS","AVG","wRC+","PlayerId","MLBAMID"\n"Aaron Judge","NYY",150,650,530,155,80,25,1,49,110,115,108,165,6,5,8,2,.292,180,"15640","592450"');
  assert.equal(s.side, "hitters");
  assert.deepEqual([s.rows[0].mlbamId, s.rows[0].stats], [592450, { games: 150, pa: 650, ab: 530, hits: 155, doubles: 25, triples: 1, hr: 49, runs: 110, rbi: 115, bb: 108, so: 165, hbp: 6, sf: 5, sb: 8, cs: 2, avg: 0.292 }]);
});

test("innings make it a pitcher sheet: H, R and HR are what the pitcher allowed", () => {
  const s = read("Player,W,L,SV,HLD,G,GS,IP,H,R,ER,HR,BB,SO,WHIP\nTarik Skubal,16,6,0,0,31,31,195.1,150,60,54,18,35,235,.95");
  assert.equal(s.side, "pitchers");
  const { stats, positions } = s.rows[0];
  assert.deepEqual([stats.h, stats.r, stats.hra, stats.gp, positions], [150, 60, 18, 31, ["P"]]);
  assert.equal(Math.round(stats.era * 100) / 100, 2.49, "ERA from earned runs");
});

test("what a sheet leaves out is worked out from what it gives, or the row says what is missing", () => {
  const s = read("Player,PA,BB,AVG,HR\nA,600,60,.300,20\nB,600,60,,20\nC,600,x,.300,20\n,1,1,1,1");
  assert.deepEqual([s.rows[0].stats.ab, s.rows[0].stats.hits], [540, 162]);
  assert.deepEqual(s.problems, [{ line: 3, player: "B", problem: "No hits or average." }, { line: 4, player: "C", problem: '"x" is not a stat.' }, { line: 5, player: "", problem: "No player." }]);
});

test("a sheet of both, of neither or with no names is refused", () => {
  for (const [csv, why] of [["Player,AB,H,IP,ERA\nA,1,1,1,1", /separate files/], ["Player,Rank\nA,1", /AB for hitters, or IP/], ["AB,H\n1,1", /Player, or MLB ID/], ["", /header row/]] as const) {
    const s = parseProjectionSheet(csv);
    assert.ok("refused" in s); assert.match(s.refused, why);
  }
});
