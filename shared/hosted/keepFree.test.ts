/**
 * Minors Players Keep Free (keepers.minorsFree) against the keeper limit, in every place that counts it.
 * A player in a Minors spot keeps free, however many; every other player, MLB or prospect, uses one of the 10. A prospect on the bench counts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { keeperRules, keeperCountOf, keeperProblem, minorsSpotWords, MINORS_FREE_OVER_NOTE } from "./keeperRules";
import { resolveKeeperSettings, keeperSetProblem, keeperSheetCanAdd, keeperSheetCounted, keeperSpots, type KeepCandidate } from "./keeperCost";
import { keeperDeskCount, keeperDeskOverLine } from "./keeperOutlook";
import { prospectMarkFlags } from "./prospectMarks";

const SETTINGS = { keepers: { count: 10, minorsFree: true, minorsExempt: true, prospectSpots: 0 } };
const mlb = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ playerId: `mlb${from + i}`, slot: "bench", minors: false, prospect: false }));
const minors = (n: number) => Array.from({ length: n }, (_, i) => ({ playerId: `pro${i}`, slot: "minors", minors: true, prospect: true }));
const benchProspects = (n: number) => Array.from({ length: n }, (_, i) => ({ playerId: `bp${i}`, slot: "bench", minors: false, prospect: true }));
const cand = (p: { playerId: string; slot: string; minors: boolean; prospect: boolean }): KeepCandidate => ({ ...p, positions: ["OF"], cost: { kind: "none" } });

test("Keep Free on: 10 MLB keepers and any number of prospects in Minors spots fit a 10-keeper limit", () => {
  const rules = keeperRules(SETTINGS);
  const set = [...mlb(10), ...minors(6)];
  assert.equal(keeperCountOf(set, rules), 10, "the six in Minors spots use no spot");
  assert.equal(keeperProblem(set, rules), null);
  assert.equal(keeperSetProblem(set.map(cand), resolveKeeperSettings(SETTINGS)), null, "the save's full check agrees");
  assert.equal(keeperSetProblem(set.map(cand), resolveKeeperSettings(SETTINGS), { atLock: true }), null, "and the lock's");
  // The slot alone decides where `minors` is not sent (the save reads the roster row's slot).
  assert.equal(keeperCountOf(set.map(({ slot }) => ({ slot })), rules), 10);
});

test("Keep Free on: MLB players are still capped at 10", () => {
  const rules = keeperRules(SETTINGS);
  assert.match(keeperProblem([...mlb(11), ...minors(3)], rules) ?? "", /allows 10 keepers \(players in a Minors spot are free\); you picked 11/);
  assert.match(keeperSetProblem([...mlb(11)].map(cand), resolveKeeperSettings(SETTINGS)) ?? "", /allows 10 keepers/);
});

test("Keep Free on: a prospect on the bench uses a spot; move him to a Minors spot and he keeps free", () => {
  const rules = keeperRules(SETTINGS);
  const benched = [...mlb(9), ...benchProspects(3)];
  assert.equal(keeperCountOf(benched, rules), 12);
  assert.match(keeperProblem(benched, rules) ?? "", /you picked 12/);
  const moved = benched.map((p) => (p.prospect ? { ...p, slot: "minors", minors: true } : p));
  assert.equal(keeperCountOf(moved, rules), 9);
  assert.equal(keeperProblem(moved, rules), null);
});

test("Keep Free off: a player in a Minors spot counts like anyone else", () => {
  const rules = keeperRules({ keepers: { count: 10 } });
  assert.equal(keeperCountOf([...mlb(10), ...minors(2)], rules), 12);
  assert.match(keeperProblem([...mlb(10), ...minors(2)], rules) ?? "", /allows 10 keepers; you picked 12/);
});

test("the Keepers pages: the desk count, the over line and the spot words say what keeps free", () => {
  const k = { count: 10, minorsFree: true, prospectSpots: 0, veteranLimit: 10 };
  const players = [...mlb(10), ...minors(4), ...benchProspects(2)];
  const fits = keeperDeskCount(k, players, new Set([...mlb(10), ...minors(4)].map((p) => p.playerId)));
  assert.deepEqual([fits.counted, fits.over], [10, false], "14 ticked, 10 counted");
  const over = keeperDeskCount(k, players, new Set(players.map((p) => p.playerId)));
  assert.deepEqual([over.counted, over.over], [12, true]);
  assert.equal(keeperDeskOverLine(k, over), `2 over the limit. ${MINORS_FREE_OVER_NOTE}`);
  assert.equal(keeperDeskOverLine({ ...k, minorsFree: false }, over), "2 over the limit", "no note where nothing keeps free");
  assert.equal(minorsSpotWords(true, true), "Minors, keeps free");
  assert.equal(minorsSpotWords(true, false), "Minors");
  assert.equal(minorsSpotWords(false, true), null);
});

test("the keeper sheet: a free Minors keeper can be ticked past the limit; anyone else cannot", () => {
  const players = [...mlb(11).map((p) => ({ playerId: p.playerId, free: false })), ...minors(3).map((p) => ({ playerId: p.playerId, free: true }))];
  const ten = new Set(mlb(10).map((p) => p.playerId));
  assert.equal(keeperSheetCanAdd("keep", players, ten, "pro0", 10), true, "a free Minors keeper past 10");
  assert.equal(keeperSheetCanAdd("keep", players, ten, "mlb10", 10), false, "an 11th MLB player");
  const withMinors = new Set([...ten, "pro0", "pro1"]);
  assert.equal(keeperSheetCounted(players, withMinors), 10);
  assert.equal(keeperSheetCanAdd("keep", players, new Set([...mlb(9).map((p) => p.playerId), "pro0", "pro1"]), "mlb10", 10), true, "free ones leave the spots open");
  assert.equal(keeperSheetCanAdd("release", players, withMinors, "mlb10", 0), true, "a release keeps any number");
});

test("the orange P and the purple M: the Players lists' rule", () => {
  const minorsSet = new Set([660271]);
  assert.deepEqual(prospectMarkFlags(true, 660271, minorsSet), { prospect: true, inMinors: false }, "a prospect shows the P only");
  assert.deepEqual(prospectMarkFlags(false, 660271, minorsSet), { prospect: false, inMinors: true }, "optioned, no prospect flag: the M");
  assert.deepEqual(prospectMarkFlags(false, 1, minorsSet), { prospect: false, inMinors: false });
  assert.deepEqual(prospectMarkFlags(false, null, minorsSet), { prospect: false, inMinors: false });
  assert.deepEqual(prospectMarkFlags(false, 660271, null), { prospect: false, inMinors: false }, "no minors list yet: no M");
});

test("keeper spots: a free keeper takes none, so the used and open spots add up to the count", () => {
  const players = [{ playerId: "a", keeper: true }, { playerId: "b", keeper: true, free: true }, { playerId: "c", keeper: true }, { playerId: "d" }];
  assert.deepEqual(keeperSpots(players, 3), { used: 2, open: 1 });
  assert.deepEqual(keeperSpots(players, 1), { used: 2, open: 0 });
});
