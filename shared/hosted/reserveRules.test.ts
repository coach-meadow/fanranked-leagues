/**
 * Who fits the NA and TAXI spots: the statsapi status classes, both rule modes,
 * the defaults an existing league resolves to, what a new league is created with, validation,
 * the lapse words and the rules text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mlbStatusClass } from "./mlbRosterStatus";
import { DEFAULT_RULES, NEW_LEAGUE_RESERVE_RULES, naQualifies, newLeagueRules, resolveRules, taxiQualifies, validateRules } from "./rules";
import { underRookieLimits, rookieStatus } from "./milbScoring";
import { RESERVE_WORDS, reserveMoveLine, reserveWhy } from "./reserveSpots";
import { naRuleText, rulesSummary, taxiRuleText } from "./rulesSummary";

test("status classes: every statsapi 40-man code sorts into one class", () => {
  const want: Record<string, string> = {
    A: "active",
    D0: "il", D7: "il", D10: "il", D15: "il", D45: "il", D60: "il", ILF: "il", RA: "il",
    RM: "minors", MIN: "minors", OPT: "minors", ASG: "minors", DEV: "minors", TAX: "minors",
    BRV: "inactive_list", PL: "inactive_list", FME: "inactive_list", RST: "inactive_list", SU: "inactive_list",
    ADM: "inactive_list", MIL: "inactive_list", IN: "inactive_list", TI: "inactive_list", NYR: "inactive_list",
    DES: "other", WA: "other", CL: "other", TR: "other", RL: "other", FA: "other", RET: "other", DEC: "other", BN: "other", NRI: "other", RES: "other", "40M": "other",
    XYZ: "other",
  };
  for (const [code, cls] of Object.entries(want)) assert.equal(mlbStatusClass(code), cls, code);
  assert.equal(mlbStatusClass(" brv "), "inactive_list", "trimmed and upper-cased");
  assert.equal(mlbStatusClass(null), "off_40");
  assert.equal(mlbStatusClass(undefined), "off_40");
  assert.equal(mlbStatusClass(""), "off_40");
});

const oldRules = resolveRules(undefined);
const newRules = resolveRules(newLeagueRules(undefined));

test("defaults: an existing league resolves to the Sep 26 rules; a new league gets the Oct 6 ones", () => {
  assert.equal(DEFAULT_RULES.roster.na.fits, "off_active_roster");
  assert.equal(DEFAULT_RULES.roster.taxi.fits, "rookie_status");
  assert.equal(oldRules.roster.na.fits, "off_active_roster");
  assert.equal(oldRules.roster.taxi.fits, "rookie_status");
  // A league saved before the new fields existed keeps its taxi settings and the old modes.
  const saved = resolveRules({ roster: { taxi: { rookiesOnly: false, ageMax: 25 } } });
  assert.deepEqual(saved.roster.taxi, { fits: "rookie_status", rookiesOnly: false, ageMax: 25 });
  assert.deepEqual(saved.roster.na, { fits: "off_active_roster" });
  assert.equal(newRules.roster.na.fits, NEW_LEAGUE_RESERVE_RULES.na.fits);
  assert.equal(newRules.roster.taxi.fits, NEW_LEAGUE_RESERVE_RULES.taxi.fits);
  assert.equal(newRules.roster.na.fits, "inactive_list");
  assert.equal(newRules.roster.taxi.fits, "called_up_rookie");
});

test("newLeagueRules fills only what the payload leaves unset", () => {
  const kept = newLeagueRules({ lineups: { cadence: "weekly", lock: "first_pitch" }, roster: { na: { fits: "off_active_roster" }, taxi: { ageMax: 24 } } });
  assert.equal(kept.roster?.na?.fits, "off_active_roster", "a commissioner's explicit choice stands");
  assert.deepEqual(kept.roster?.taxi, { fits: "called_up_rookie", ageMax: 24 });
  assert.deepEqual(kept.lineups, { cadence: "weekly", lock: "first_pitch" });
  const fromNothing = newLeagueRules(null);
  // Ohtani is two players in a new league unless its payload picks one player.
  assert.deepEqual(fromNothing, { roster: { na: { fits: "inactive_list" }, taxi: { fits: "called_up_rookie" }, twoWay: "two" } });
  assert.equal(newLeagueRules({ roster: { twoWay: "one" } }).roster?.twoWay, "one");
});

test("NA, old rule: anyone on a 40-man who is not active or on the IL; off the 40-man the facts decide", () => {
  const na = (liveCode: string | null, il = false, offMlbByFacts = false) => naQualifies({ liveCode, il, offMlbByFacts }, oldRules);
  assert.equal(na("A"), false);
  assert.equal(na("RM"), true);
  assert.equal(na("BRV"), true);
  assert.equal(na("D15", true), false, "an IL stint belongs in IR");
  assert.equal(na(null, false, true), true, "unsigned or a free agent");
  assert.equal(na(null, false, false), false);
});

test("NA, inactive list rule: only a non-IL inactive list on a 40-man fits", () => {
  const na = (liveCode: string | null, il = false, offMlbByFacts = false) => naQualifies({ liveCode, il, offMlbByFacts }, newRules);
  for (const c of ["BRV", "PL", "FME", "RST", "SU", "ADM", "MIL", "IN", "TI", "NYR"]) assert.equal(na(c), true, c);
  for (const c of ["A", "RM", "MIN", "OPT", "DES", "RA"]) assert.equal(na(c), false, c);
  assert.equal(na("D10", true), false);
  assert.equal(na(null, false, true), false, "a free agent or an unsigned player no longer fits");
});

test("taxi, rookie status rule: rookie status by rookieStatus, the rookiesOnly switch and the age limit as before", () => {
  assert.equal(taxiQualifies({ rookie: true, age: 30 }, oldRules), true);
  assert.equal(taxiQualifies({ rookie: false, age: 21 }, oldRules), false);
  // The old rule ignores the live status: a rookie in Triple-A fits.
  assert.equal(taxiQualifies({ rookie: true, liveCode: "RM", careerAb: 0, careerIp: 0 }, oldRules), true);
  const anyYoung = resolveRules({ roster: { taxi: { rookiesOnly: false, ageMax: 24 } } });
  assert.equal(taxiQualifies({ rookie: false, age: 23 }, anyYoung), true);
  assert.equal(taxiQualifies({ rookie: true, age: 26 }, anyYoung), false);
});

test("taxi, called-up rookie rule: on the active MLB roster and under 130 AB and 50 IP; no minor-league play needed", () => {
  const t = (liveCode: string | null, careerAb: number | null, careerIp: number | null, age: number | null = 23) => taxiQualifies({ rookie: false, age, liveCode, careerAb, careerIp }, newRules);
  assert.equal(t("A", 40, 0), true, "a called-up rookie with no minor-league line and no prospect flag fits");
  assert.equal(t("A", null, null), true, "no career line yet counts as under the limits");
  assert.equal(t("A", 129, 0), true);
  assert.equal(t("A", 130, 0), false, "at 130 career at-bats he is no longer a rookie");
  assert.equal(t("A", 0, 50), false, "at 50 career innings he is no longer a rookie");
  assert.equal(t("RM", 40, 0), false, "sent down");
  assert.equal(t("D15", 40, 0), false, "on the IL");
  assert.equal(t(null, 0, 0), false, "off every 40-man");
  // rookiesOnly does not apply to this rule; the age limit still does.
  const off = resolveRules(newLeagueRules({ roster: { taxi: { rookiesOnly: false, ageMax: 24 } } }));
  assert.equal(taxiQualifies({ rookie: false, age: 23, liveCode: "A", careerAb: 500, careerIp: 0 }, off), false);
  assert.equal(taxiQualifies({ rookie: false, age: 25, liveCode: "A", careerAb: 10, careerIp: 0 }, off), false);
  assert.equal(taxiQualifies({ rookie: false, age: 24, liveCode: "A", careerAb: 10, careerIp: 0 }, off), true);
});

test("rookie limits: one test for both rookieStatus and the called-up rule", () => {
  assert.equal(underRookieLimits({ careerAb: 129, careerIp: 49 }), true);
  assert.equal(underRookieLimits({ careerAb: 130, careerIp: 0 }), false);
  assert.equal(underRookieLimits({ careerAb: 0, careerIp: 50 }), false);
  assert.equal(rookieStatus({ careerAb: 10, careerIp: 0, milbThisSeason: false, prospect: false }), false, "rookieStatus still needs minor-league play or a flag");
  assert.equal(rookieStatus({ careerAb: 10, careerIp: 0, milbThisSeason: true, prospect: false }), true);
});

test("validation: the new fields take their listed values only", () => {
  assert.equal(validateRules({ roster: { na: { fits: "inactive_list" }, taxi: { fits: "called_up_rookie" } } }), null);
  assert.equal(validateRules({ roster: { na: { fits: "off_active_roster" }, taxi: { fits: "rookie_status" } } }), null);
  assert.match(validateRules({ roster: { na: { fits: "anyone" } } }) ?? "", /^Who Fits an NA Spot must be/);
  assert.match(validateRules({ roster: { taxi: { fits: true } } }) ?? "", /^Who Fits a Taxi Spot must be/);
  assert.match(validateRules({ roster: { na: "inactive_list" } }) ?? "", /rules\.roster\.na must be an object/);
  // What a new league is created with passes validation.
  assert.equal(validateRules(newLeagueRules(undefined)), null);
  assert.equal(validateRules(newRules), null);
});

test("lapse words follow the league's rule", () => {
  assert.equal(reserveWhy("na_ineligible", oldRules), RESERVE_WORDS.na_ineligible.why);
  assert.equal(reserveWhy("taxi_ineligible", oldRules), RESERVE_WORDS.taxi_ineligible.why);
  assert.equal(reserveWhy("na_ineligible", newRules), "he is off the inactive list");
  assert.equal(reserveWhy("taxi_ineligible", newRules), "he is no longer a rookie on the active MLB roster");
  assert.equal(reserveWhy("il_healthy", newRules), "he is healthy");
  assert.equal(reserveMoveLine({ name: "Pat", kind: "na_ineligible", why: reserveWhy("na_ineligible", newRules) }), "Move Pat out of the NA spot: he is off the inactive list.");
  assert.equal(reserveMoveLine({ name: "Pat", kind: "na_ineligible" }), "Move Pat out of the NA spot: he is back on an active MLB roster.", "a payload without the reason reads the Sep 26 words");
});

test("rules text: NA and taxi by mode, on the Rules tab and the invite page", () => {
  assert.match(naRuleText(oldRules).full, /off an active MLB roster/);
  assert.match(naRuleText(newRules).full, /inactive list that is not the injured list/);
  assert.equal(taxiRuleText(oldRules).full, "Rookie status (older rule): rookies only. A taxi spot does not score.");
  assert.match(taxiRuleText(newRules).full, /^Called-up rookies on the active MLB roster, under 130 career at-bats and 50 innings\./);
  const withAge = resolveRules(newLeagueRules({ roster: { taxi: { ageMax: 25 } } }));
  assert.match(taxiRuleText(withAge).full, /50 innings, age 25 or under\./);
  for (const t of [naRuleText(oldRules), naRuleText(newRules), taxiRuleText(oldRules), taxiRuleText(newRules)]) assert.ok(!/[—–]/.test(t.full + t.short));
  const settings = { scoring: { format: "roto_5x5" }, roster: { slots: { C: 1, BN: 2, NA: 1, TAXI: 2 } }, rules: newLeagueRules(undefined) };
  const lines = rulesSummary(settings);
  assert.equal(lines.find((l) => l.label === "NA Spots")?.value, "Non-IL Inactive List");
  assert.equal(lines.find((l) => l.label === "Taxi Spots")?.value, "Called-Up Rookies");
  const none = rulesSummary({ scoring: { format: "roto_5x5" }, roster: { slots: { C: 1, BN: 2 } } });
  assert.equal(none.some((l) => l.label === "NA Spots" || l.label === "Taxi Spots"), false, "no lines without the spots");
});

test("missing data under the new rules: a parked NA or taxi player keeps his spot, nobody new moves in", () => {
  const rules = resolveRules(newLeagueRules(undefined));
  // Status feed down: no live code for anyone.
  assert.equal(naQualifies({ liveCode: null, il: false, offMlbByFacts: true, parked: true, feedDown: true }, rules), true);
  assert.equal(naQualifies({ liveCode: null, il: false, offMlbByFacts: true, parked: false, feedDown: true }, rules), false);
  assert.equal(naQualifies({ liveCode: "BRV", il: true, offMlbByFacts: false, parked: true, feedDown: true }, rules), false);
  // Feed up, not on the list: the parked player does not fit (the lapse can start).
  assert.equal(naQualifies({ liveCode: "A", il: false, offMlbByFacts: false, parked: true, feedDown: false }, rules), false);
  // Taxi: the feed or the career lines missing.
  assert.equal(taxiQualifies({ rookie: false, liveCode: null, careerAb: null, careerIp: null, parked: true, dataMissing: true }, rules), true);
  assert.equal(taxiQualifies({ rookie: false, liveCode: "A", careerAb: null, careerIp: null, parked: false, dataMissing: true }, rules), false);
  assert.equal(taxiQualifies({ rookie: false, liveCode: "A", careerAb: 60, careerIp: 0, parked: false, dataMissing: false }, rules), true);
  // The old rules ignore the new flags.
  const old = resolveRules(undefined);
  assert.equal(naQualifies({ liveCode: null, il: false, offMlbByFacts: true, parked: false, feedDown: true }, old), true);
});
