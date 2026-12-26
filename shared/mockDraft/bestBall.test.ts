import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BEST_BALL_LINEUP_DEFAULT, bestBallFill, bestBallLineupLabel, bestBallModel, bestBallOpenSpot, bestBallPosition, bestBallSpotCount, bestBallSpots, bestBallValues, cleanBestBallLineup, openSpotWeight, weeklyDraws,
  type BestBallModel, type BestBallRules,
} from "./bestBall";
import type { PlayerLines } from "./pickImpact";
import { pointsScore, type StatLine } from "../hosted/scoringFormats";
import { likelyPlan, type LikelyOption } from "./pickPlan";
import { liveValueLabel } from "./liveRoom";

// TRAX10 Best Ball's points (Fantrax rules page, Nov 13 2026), on ledger keys.
const WEIGHTS: Record<string, number> = { H: 1, R: 1, RBI: 1, BB: 1, HR: 3, SB: 3, IP: 1.5, K_P: 1.5, ER: -1.5, W: 3, SV: 6, QS: 3 };
const RULES: BestBallRules = { slots: { ...BEST_BALL_LINEUP_DEFAULT }, weeks: 26 };

/** A hitter line scaled from a full-time line: `q` is his quality (1 = a good regular), `pa` his plate appearances. */
const hitter = (q: number, pa = 650): PlayerLines => {
  const s = pa / 650;
  return { hitter: { AB: 580 * s, H: 150 * s * q, R: 85 * s * q, RBI: 85 * s * q, HR: 25 * s * q, SB: 10 * s * q, BB: 60 * s * q } };
};
const starter = (q: number, gs = 30): PlayerLines => {
  const s = gs / 30;
  return { pitcher: { OUTS: 540 * s, K_P: 190 * s * q, ER: 70 * s / q, W: 12 * s * q, SV: 0, QS: 17 * s * q, GS: gs, BB_P: 50 * s, H_P: 150 * s } };
};
const reliever = (q: number): PlayerLines => ({ pitcher: { OUTS: 195, K_P: 80 * q, ER: 22 / q, W: 3, SV: 30 * q, QS: 0, GS: 0, BB_P: 20, H_P: 50 } });

interface Fixture { pool: { id: string; position: string }[]; ledger: Map<string, PlayerLines> }

/** A 12-team pool: 30 at each infield spot, 90 outfielders, 140 starters, 60 relievers, catchers weaker than the rest. */
function fixture(): Fixture {
  const pool: { id: string; position: string }[] = [];
  const ledger = new Map<string, PlayerLines>();
  const add = (id: string, position: string, lines: PlayerLines) => { pool.push({ id, position }); ledger.set(id, lines); };
  for (let i = 0; i < 30; i++) add(`c${i}`, "C", hitter(0.85 - i * 0.012, 520));
  for (const pos of ["1B", "2B", "3B", "SS"]) for (let i = 0; i < 30; i++) add(`${pos}${i}`, pos, hitter(1.1 - i * 0.012));
  for (let i = 0; i < 90; i++) add(`of${i}`, i % 3 === 0 ? "CF" : i % 3 === 1 ? "LF" : "RF", hitter(1.12 - i * 0.005));
  for (let i = 0; i < 140; i++) add(`sp${i}`, "SP", starter(1.2 - i * 0.004));
  for (let i = 0; i < 60; i++) add(`rp${i}`, "RP", reliever(1.1 - i * 0.008));
  return { pool, ledger };
}

const FX = fixture();
const MODEL = bestBallModel({ pool: FX.pool, ledger: FX.ledger, weights: WEIGHTS, teams: 12, rules: RULES, scenarios: 400 });

const side = (pos: string) => (["SP", "RP", "P"].includes(pos) ? "P" : "H");

/**
 * The stand-ins a roster is measured against, worked out apart from the model's own code: a position the roster holds
 * nobody at moves toward the deeper group by the share of the other positions it has filled.
 */
function standInsFor(model: BestBallModel, roster: readonly string[]): BestBallModel["standIn"] {
  const { shape, position, standIn, openStandIn, scenarios } = model;
  const at = (pos: string) => roster.filter((id) => position.get(id) === pos).length;
  const onSide = (sd: string) => roster.filter((id) => side(position.get(id)!) === sd).length;
  const flexOnly = (["H", "P"] as const).filter((sd) => shape.flex[sd] > 0 && ![...shape.base.keys()].some((pos) => side(pos) === sd));
  const filled = [...shape.base.keys()].filter((pos) => at(pos) > 0).length + flexOnly.filter((sd) => onSide(sd) > 0).length;
  const w = openSpotWeight(filled, shape.base.size + flexOnly.length);
  const mix = (usual: Float32Array, open: Float32Array | null | undefined) => (open ? Float32Array.from({ length: scenarios }, (_, s) => (1 - w) * usual[s] + w * open[s]) : usual);
  const base = new Map<string, Float32Array>();
  for (const [pos, usual] of standIn.base) base.set(pos, at(pos) ? usual : mix(usual, openStandIn.base.get(pos)));
  const flex = { ...standIn.flex };
  for (const sd of flexOnly) if (!onSide(sd) && flex[sd]) flex[sd] = mix(flex[sd]!, openStandIn.flex[sd]);
  return { base, flex };
}

/**
 * The oracle: your best weekly lineup's season points with `roster` and stand-ins, set by brute force each week. The
 * stand-ins are those of `measuredOn` (the roster a candidate is valued for), so with and without him read the same.
 */
function lineupPoints(model: BestBallModel, roster: readonly string[], measuredOn: readonly string[] = roster): number {
  const { scenarios, shape, draws, position } = model;
  const standIn = standInsFor(model, measuredOn);
  let total = 0;
  for (let s = 0; s < scenarios; s++) {
    const left: Record<string, number[]> = { H: [], P: [] };
    const byPos = new Map<string, number[]>();
    for (const id of roster) {
      const pos = position.get(id)!;
      if (!shape.base.has(pos)) { left[side(pos)].push(draws.get(id)![s]); continue; }
      byPos.set(pos, [...(byPos.get(pos) ?? []), draws.get(id)![s]]);
    }
    for (const [pos, k] of shape.base) {
      const week = [...(byPos.get(pos) ?? []), ...new Array<number>(k).fill(standIn.base.get(pos)![s])].sort((a, b) => b - a);
      total += week.slice(0, k).reduce((a, b) => a + b, 0);
      left[side(pos)].push(...week.slice(k));
    }
    for (const sd of ["H", "P"] as const) {
      const k = shape.flex[sd];
      if (!k) continue;
      const week = [...left[sd], ...new Array<number>(k).fill(standIn.flex[sd]![s])].sort((a, b) => b - a);
      total += week.slice(0, k).reduce((a, b) => a + b, 0);
    }
  }
  return (total / scenarios) * model.rules.weeks;
}

test("bestBallValues: each value is the lineup with him minus the lineup without him, week by week", () => {
  const roster = ["c0", "1B0", "1B1", "of0", "of1", "of2", "of3", "of4", "of5", "sp0", "sp1", "rp0"];
  const candidates = ["c1", "1B2", "2B0", "of6", "sp2", "rp1", "SS5"];
  const values = bestBallValues(MODEL, roster, candidates);
  const base = lineupPoints(MODEL, roster);
  for (const id of candidates) {
    const want = lineupPoints(MODEL, [...roster, id], roster) - base;
    assert.ok(Math.abs(values.get(id)! - want) < 0.11, `${id}: ${values.get(id)} vs ${want}`);
  }
});

test("weeklyDraws: a season of simulated weeks adds up to the projected season points", () => {
  for (const [id, pos, lines] of [["h", "1B", hitter(1)], ["part", "1B", hitter(0.9, 400)], ["s", "SP", starter(1)], ["r", "RP", reliever(1)]] as const) {
    const season = (lines.hitter ? pointsScore(lines.hitter as StatLine, WEIGHTS) : 0) + (lines.pitcher ? pointsScore(lines.pitcher as StatLine, WEIGHTS) : 0);
    const d = weeklyDraws(id, lines, pos, WEIGHTS, 26, 4000);
    const mean = d.reduce((a, b) => a + b, 0) / d.length;
    assert.ok(Math.abs(mean * 26 - season) / season < 0.04, `${id}: ${mean * 26} vs ${season}`);
  }
  // The same id always draws the same weeks.
  assert.deepEqual(weeklyDraws("h", hitter(1), "1B", WEIGHTS, 26, 50), weeklyDraws("h", hitter(1), "1B", WEIGHTS, 26, 50));
});

// A full lineup but for the catcher: every infield spot, five outfielders and three good UT bats.
const FULL_BUT_C = ["1B0", "2B0", "3B0", "SS0", "of0", "of1", "of2", "of3", "of4", "1B1", "2B1", "3B1"];

test("bestBallValues: the first catcher fills a spot only a catcher can, the second only helps through UT", () => {
  const first = bestBallValues(MODEL, FULL_BUT_C, ["c0"]).get("c0")!;
  const second = bestBallValues(MODEL, [...FULL_BUT_C, "c1"], ["c0"]).get("c0")!;
  assert.ok(first > 0);
  // Not zero: catchers sit about one week in five, and the second catcher plays in the first one's off weeks.
  assert.ok(second < first * 0.7, `second catcher ${second} vs first ${first}`);
});

test("bestBallValues: on a deep roster an average bat adds little, since he only counts in weeks he beats your regulars", () => {
  const deep = [...FULL_BUT_C, "c0", "c1", "SS1", "2B2", "3B2", "of5", "of6"];
  const alone = bestBallValues(MODEL, [], ["of60"]).get("of60")!;
  const onDeep = bestBallValues(MODEL, deep, ["of60"]).get("of60")!;
  // Weekly swings are big (a hitter's week runs about half his average either way), so even depth keeps some value.
  assert.ok(onDeep < alone * 0.6, `on a deep roster ${onDeep} vs alone ${alone}`);
  assert.ok(onDeep >= 0);
});

test("bestBallValues: with your UT spots still open, any good bat adds nearly his full margin", () => {
  const ofs = ["of0", "of1", "of2", "of3", "of4"];
  const sixth = bestBallValues(MODEL, ofs, ["of5"]).get("of5")!;
  const alone = bestBallValues(MODEL, [], ["of5"]).get("of5")!;
  assert.ok(sixth > alone * 0.8, `sixth with UT open ${sixth} vs alone ${alone}`);
});

test("bestBallValues: players you have are left out, and a player without a line has no value", () => {
  const v = bestBallValues(MODEL, ["of0"], ["of0", "of1", "nobody"]);
  assert.equal(v.has("of0"), false);
  assert.equal(v.has("nobody"), false);
  assert.ok(v.has("of1"));
});

test("bestBallValues: a lineup with SP and RP spots values relievers against relievers", () => {
  const rules: BestBallRules = { slots: { C: 1, OF: 3, UT: 1, SP: 2, RP: 2, P: 1 }, weeks: 26 };
  const m = bestBallModel({ pool: FX.pool, ledger: FX.ledger, weights: WEIGHTS, teams: 12, rules, scenarios: 300 });
  const roster = ["sp0", "sp1", "rp0"];
  const candidates = ["rp1", "sp2", "of0"];
  const values = bestBallValues(m, roster, candidates);
  const base = lineupPoints(m, roster);
  for (const id of candidates) assert.ok(Math.abs(values.get(id)! - (lineupPoints(m, [...roster, id], roster) - base)) < 0.11, id);
});

// "an empty position is important to fill". TRAX10 at pick 100: every position held but third base,
// and the board put an outfielder and a second shortstop over every third baseman.
test("openSpotWeight: the share of the other positions already filled", () => {
  assert.equal(openSpotWeight(0, 7), 0);
  assert.equal(openSpotWeight(3, 7), 0.5);
  assert.equal(openSpotWeight(6, 7), 1);
  assert.equal(openSpotWeight(0, 1), 0, "one position in all: nothing to compare");
});

test("bestBallValues: the last empty position counts for more, a filled one and an empty roster read as before", () => {
  // The same model with no deeper stand-ins: what every value read before the rule.
  const usual: BestBallModel = { ...MODEL, openStandIn: MODEL.standIn };
  const allBut3B = ["c0", "1B0", "2B0", "SS0", "of0", "of1", "sp0", "sp1"];
  const third = bestBallValues(MODEL, allBut3B, ["3B8"]).get("3B8")!;
  const thirdUsual = bestBallValues(usual, allBut3B, ["3B8"]).get("3B8")!;
  assert.ok(third > thirdUsual + 5, `the first third baseman ${third} vs ${thirdUsual} before`);
  // A second shortstop, an outfielder and a pitcher are valued as before: those positions hold a player.
  for (const id of ["SS8", "of8", "sp8"]) assert.equal(bestBallValues(MODEL, allBut3B, [id]).get(id), bestBallValues(usual, allBut3B, [id]).get(id), id);
  // Once a third baseman is on the roster, the next one is measured against the usual stand-in again.
  assert.equal(bestBallValues(MODEL, [...allBut3B, "3B0"], ["3B8"]).get("3B8"), bestBallValues(usual, [...allBut3B, "3B0"], ["3B8"]).get("3B8"));
  // An empty roster: every spot is open, so none is a hole and the first pick reads as before.
  const everyone = FX.pool.map((p) => p.id);
  assert.deepEqual(bestBallValues(MODEL, [], everyone), bestBallValues(usual, [], everyone));
  // Half the other positions filled moves the stand-in half as far.
  const half = ["c0", "1B0", "2B0"];
  const part = bestBallValues(MODEL, half, ["3B8"]).get("3B8")! - bestBallValues(usual, half, ["3B8"]).get("3B8")!;
  assert.ok(part > 0 && part < third - thirdUsual, `half filled adds ${part}, all but one adds ${third - thirdUsual}`);
});

test("bestBallPosition: primary position, outfield as OF, a bare P as a starter", () => {
  assert.equal(bestBallPosition({ position: "RF" }), "OF");
  assert.equal(bestBallPosition({ position: "CF" }), "OF");
  assert.equal(bestBallPosition({ position: "P" }), "SP");
  assert.equal(bestBallPosition({ position: "SS" }), "SS");
});

test("bestBallLineupLabel and cleanBestBallLineup", () => {
  assert.equal(bestBallLineupLabel(BEST_BALL_LINEUP_DEFAULT), "C 1, 1B 1, 2B 1, 3B 1, SS 1, OF 5, UT 3, P 9");
  assert.deepEqual(cleanBestBallLineup({ C: "2", OF: 4.6, UT: -1, P: "40", NOPE: 3 }), { C: 2, OF: 5, P: 15 });
  assert.equal(cleanBestBallLineup({ C: 0 }), null);
});

test("likelyPlan with revalue: the pick after a planned catcher is valued with him on your team", () => {
  const opt = (playerId: string, value: number, position: string, odds: number[]): LikelyOption => ({ playerId, value, position, odds });
  const options = [opt("cA", 50, "C", [0.9, 0.9]), opt("cB", 48, "C", [0.9, 0.9]), opt("ofA", 30, "OF", [0.9, 0.9])];
  const plain = likelyPlan(options, [96, 97], false);
  assert.deepEqual(plain.slots.map((s) => s.playerId), ["cA", "cB"]);
  const revalue = (planned: readonly string[]) => new Map(options.map((o) => [o.playerId, planned.some((p) => p.startsWith("c")) && o.position === "C" ? 10 : o.value]));
  const plan = likelyPlan(options, [96, 97], false, { revalue });
  assert.deepEqual(plan.slots.map((s) => s.playerId), ["cA", "ofA"]);
  assert.equal(plan.slots[1].value, 30);
});

test("liveValueLabel: a best ball points league counts Lineup Pts", () => {
  assert.equal(liveValueLabel("points", true), "Lineup Pts");
  assert.equal(liveValueLabel("points"), "Pts Added");
  assert.equal(liveValueLabel("roto", true), "Roto Pts");
});

test("bestBallSpots: a roster against the counted lineup, with the empty position open", () => {
  // No third baseman, two first basemen, two outfielders, two starters.
  const roster = [["jensen", "C"], ["burleson", "1B"], ["harper", "1B"], ["keaschall", "2B"], ["abrams", "SS"], ["greene", "OF"], ["pca", "CF"], ["gilbert", "SP"], ["sanchez", "SP"]]
    .map(([id, position]) => ({ id, position }));
  const spots = bestBallSpots(BEST_BALL_LINEUP_DEFAULT, roster);
  assert.deepEqual(spots.map((s) => s.spot), ["C", "1B", "2B", "3B", "SS", "OF", "UT", "P"], "the room's order, counted spots only");
  assert.deepEqual(spots.map(bestBallSpotCount), ["1 of 1", "1 of 1", "1 of 1", "Open", "1 of 1", "2 of 5", "1 of 3", "2 of 9"]);
  const by = new Map(spots.map((s) => [s.spot, s]));
  assert.deepEqual(by.get("1B")!.playerIds, ["burleson", "harper"], "both first basemen are listed; one counts");
  assert.equal(by.get("1B")!.have, 2);
  assert.deepEqual(by.get("OF")!.playerIds, ["greene", "pca"], "a center fielder is an outfielder");
  assert.equal(by.get("UT")!.have, 1, "the second first baseman is the one hitter past the base spots");
  assert.deepEqual(by.get("UT")!.playerIds, [], "who lands at UT changes by the week");
  assert.equal(by.get("UT")!.open, false, "UT sits beside base spots, so it is never the open one");
  assert.deepEqual(by.get("P")!.playerIds, ["gilbert", "sanchez"], "with no SP or RP spot, every pitcher is at P");
  assert.deepEqual(spots.filter((s) => s.open).map((s) => s.spot), ["3B"]);
  assert.equal(bestBallOpenSpot(spots, { position: "3B" }), "3B", "a third baseman fills the open spot");
  assert.equal(bestBallOpenSpot(spots, { position: "SS" }), null, "shortstop is filled");
  assert.equal(bestBallOpenSpot(spots, { position: "SP" }), null, "P holds two pitchers");
  assert.equal(bestBallOpenSpot(bestBallSpots(BEST_BALL_LINEUP_DEFAULT, roster.slice(0, 7)), { position: "RP" }), "P", "with no pitcher yet, any pitcher fills P");
  assert.equal(bestBallOpenSpot(spots, { position: "DH" }), null, "a DH lands at UT, which is never the open one");
});

test("bestBallSpots: an empty roster opens every position, and a lineup with SP and RP spots keeps P for the rest", () => {
  const empty = bestBallSpots(BEST_BALL_LINEUP_DEFAULT, []);
  assert.deepEqual(empty.filter((s) => s.open).map((s) => s.spot), ["C", "1B", "2B", "3B", "SS", "OF", "P"], "UT is flex beside base spots");
  const slots = { C: 1, OF: 3, UT: 1, SP: 2, RP: 1, P: 2, BN: 5 };
  const roster = [["s1", "SP"], ["s2", "SP"], ["s3", "SP"], ["r1", "RP"], ["of1", "LF"]].map(([id, position]) => ({ id, position }));
  const spots = bestBallSpots(slots, roster);
  assert.deepEqual(spots.map((s) => s.spot), ["C", "OF", "UT", "SP", "RP", "P"], "the bench is not a counted spot");
  assert.deepEqual(spots.map(bestBallSpotCount), ["Open", "1 of 3", "0 of 1", "2 of 2", "1 of 1", "1 of 2"], "a third starter is the one pitcher past SP and RP");
});

test("bestBallTeamPoints: a team's best weekly lineup from the players it holds, nothing for a spot nobody fills", async () => {
  const { bestBallTeamPoints: teamPoints, bestBallLineupPoints } = await import("./bestBall");
  const bestBallTeamPoints = (m: BestBallModel, roster: readonly string[]) => teamPoints(m, roster).lineup;
  const season = (ids: readonly string[], m: BestBallModel = MODEL) =>
    ids.reduce((sum, id) => sum + m.draws.get(id)!.reduce((a, b) => a + b, 0) / m.scenarios * m.rules.weeks, 0);
  const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) < 0.06, `${what}: ${got} vs ${want}`);
  assert.equal(bestBallTeamPoints(MODEL, []), 0, "nobody drafted, no points");
  assert.equal(bestBallTeamPoints(MODEL, ["nobody"]), 0, "a player without a line adds nothing");
  // Everyone has a spot of his own (one per infield spot, five OF, three more bats in UT, nine arms in P): every week counts.
  const fits = ["c0", "1B0", "2B0", "3B0", "SS0", "of0", "of1", "of2", "of3", "of4", "c1", "1B1", "of5", "sp0", "sp1", "sp2", "sp3", "sp4", "sp5", "rp0", "rp1", "rp2"];
  near(bestBallTeamPoints(MODEL, fits), season(fits), "a roster that fits the lineup scores every player's season");
  // One more bat than the lineup counts: each week the weakest of the four left for three UT spots sits.
  const extra = [...fits, "2B1"];
  const more = bestBallTeamPoints(MODEL, extra);
  assert.ok(more > bestBallTeamPoints(MODEL, fits), "the extra bat counts in the weeks he beats one of them");
  assert.ok(more < season(extra) - 1, "and sits in the rest");
  // A lineup of one catcher and nothing else: two catchers score the better of the two each week.
  const one = bestBallModel({ pool: FX.pool, ledger: FX.ledger, weights: WEIGHTS, teams: 12, rules: { slots: { C: 1 }, weeks: 26 }, scenarios: 400 });
  const a = one.draws.get("c0")!;
  const b = one.draws.get("c1")!;
  let best = 0;
  for (let s = 0; s < one.scenarios; s++) best += Math.max(a[s], b[s]);
  near(bestBallTeamPoints(one, ["c0", "c1"]), (best / one.scenarios) * 26, "the better catcher each week");
  assert.equal(bestBallTeamPoints(one, ["of0"]), 0, "no spot for an outfielder in that lineup");
  // `everyone` is the same weeks with every player counted, so a roster that fits keeps all of it.
  near(teamPoints(MODEL, fits).everyone, season(fits), "everyone counted");
  assert.equal(teamPoints(MODEL, fits).lineup, teamPoints(MODEL, fits).everyone);
  // Lineup points beside the season points: the share of the simulated weeks the best lineup keeps.
  assert.equal(bestBallLineupPoints(MODEL, fits, 9000), 9000, "a roster that fits the lineup scores exactly its season points");
  const kept = teamPoints(MODEL, extra);
  assert.equal(bestBallLineupPoints(MODEL, extra, 9400), Math.round(9400 * (kept.lineup / kept.everyone) * 10) / 10);
  assert.ok(bestBallLineupPoints(MODEL, extra, 9400) < 9400, "an extra bat sits some weeks");
  assert.equal(bestBallLineupPoints(MODEL, [], 0), 0);
  assert.equal(bestBallLineupPoints(MODEL, ["nobody"], 0), 0);
});

test("bestBallFill: each counted spot filled up to what it counts, primary positions only", () => {
  const at = (id: string, position: string) => ({ id, position });
  // No catcher, two shortstops (one spills to UT), six outfielders (one more to UT), four starters and a reliever.
  const roster = [at("a", "1B"), at("b", "2B"), at("c", "3B"), at("d", "SS"), at("e", "SS"), ...[1, 2, 3, 4, 5, 6].map((i) => at(`of${i}`, i === 1 ? "CF" : "OF")),
    ...[1, 2, 3, 4].map((i) => at(`sp${i}`, "SP")), at("rp", "RP"), at("pk", "PICK")];
  const fill = bestBallFill(BEST_BALL_LINEUP_DEFAULT, roster);
  const by = Object.fromEntries(fill.spots.map((s) => [s.slot, `${s.filled}/${s.total}`]));
  assert.deepEqual(by, { C: "0/1", "1B": "1/1", "2B": "1/1", "3B": "1/1", SS: "1/1", OF: "5/5", UT: "2/3", P: "5/9" });
  assert.equal(fill.total, 22);
  assert.equal(fill.filled, 16);
  assert.deepEqual(bestBallFill(BEST_BALL_LINEUP_DEFAULT, []), { spots: fill.spots.map((s) => ({ ...s, filled: 0 })), filled: 0, total: 22 });
});
