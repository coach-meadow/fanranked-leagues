import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveRules, resolveEligibilityRules, validateRules, lockAtMs, capByGames, underIpMinimum, bestBallLineup, ilQualifies, minorsQualifies, minorsCapsOk, minorsGamesCapText, activationDue, ilActivationClock, ilClearedLine, rosterLimitFor, mustCut, weekWindowOf, moveAllowance, isRookie, rookieRuleOn, rookieCountProblem, minActiveShortfalls, minActiveLine, normalizeMinActive, rosterCountAfter, periodLineupLines, IL_QUALIFIES, IL_QUALIFIES_LABELS, RULE_LIMITS_MAX, ROOKIE_LIMIT, rookieMinimumCap, CAP_WINDOW_WORD, capWindowOf, pitchingMinimumsApply, autoStartRuns, autoStartOffered, AUTO_START_HINT, minActiveProblem, addsUsedLabel } from "./rules";

test("roster rules (Sep 26 2026): rookie min and max, starters per slot, defaults and validation", () => {
  const off = resolveRules({});
  assert.deepEqual(off.roster.rookies, { min: 0, max: 0 });
  assert.deepEqual(off.roster.minActive, {});
  assert.equal(rookieRuleOn(off), false);
  assert.equal(rookieCountProblem(off, 40), null);
  // Rookie = the MLB limits with minor-league play this season or the prospect flag; unknown careers count as under.
  assert.equal(isRookie({ careerAb: 40, careerIp: 0, milbThisSeason: true, prospect: false }), true);
  assert.equal(isRookie({ careerAb: null, careerIp: null, milbThisSeason: false, prospect: true }), true);
  assert.equal(isRookie({ careerAb: 200, careerIp: 0, milbThisSeason: true, prospect: true }), false);
  assert.equal(isRookie({ careerAb: 40, careerIp: 0, milbThisSeason: false, prospect: false }), false);
  const r = resolveRules({ roster: { rookies: { min: 2, max: 5 }, minActive: { C: 1, SP: 3, BN: 4, XX: 2, OF: 0 } } } as any);
  assert.equal(rookieRuleOn(r), true);
  assert.equal(rookieCountProblem(r, 3), null);
  assert.match(rookieCountProblem(r, 6) ?? "", /6 rookies; the league allows 5/);
  assert.match(rookieCountProblem(r, 1) ?? "", /1 rookie; the league requires at least 2/);
  // A team already out of range may move toward it, or make a move that keeps its count, but not away from it.
  assert.equal(rookieCountProblem(r, 1, 0), null, "0 rookies against a minimum of 2: adding one is allowed");
  assert.equal(rookieCountProblem(r, 0, 0), null, "0 rookies: a non-rookie move is allowed");
  assert.equal(rookieCountProblem(r, 6, 7), null, "7 rookies against a maximum of 5: dropping one is allowed");
  assert.match(rookieCountProblem(r, 1, 2) ?? "", /requires at least 2/);
  assert.match(rookieCountProblem(r, 6, 5) ?? "", /allows 5/);
  // Unknown slots, the bench and zeros drop out of the starters floor.
  assert.deepEqual(r.roster.minActive, { C: 1, SP: 3 });
  assert.deepEqual(normalizeMinActive(null), {});
  assert.deepEqual(minActiveShortfalls(r, { C: 1, SP: 2 }), [{ slot: "SP", want: 3, have: 2 }]);
  assert.deepEqual(minActiveShortfalls(r, { C: 1, SP: 3 }), []);
  assert.deepEqual(minActiveShortfalls(r, {}), [{ slot: "C", want: 1, have: 0 }, { slot: "SP", want: 3, have: 0 }]);
  assert.equal(minActiveLine({ slot: "SP", want: 3, have: 2 }), "SP needs 3 starters; you have 2.");
  assert.equal(minActiveLine({ slot: "C", want: 1, have: 0 }), "C needs 1 starter; you have 0.");
  assert.equal(validateRules({ roster: { rookies: { min: 1, max: 3 }, minActive: { SP: 3 } } }), null);
  assert.equal(validateRules({ roster: { rookies: { min: 4, max: 3 } } }), "Rookie Minimum cannot be above Rookie Maximum.");
  // The Rookie Minimum box stops at the maximum; with no maximum (0) it stops at the rule's limit.
  assert.equal(rookieMinimumCap({ min: 0, max: 3 }), 3);
  assert.equal(rookieMinimumCap({ min: 2, max: 0 }), ROOKIE_LIMIT);
  assert.equal(rookieMinimumCap(undefined), ROOKIE_LIMIT);
  assert.match(validateRules({ roster: { rookies: { max: 99 } } }) ?? "", /Rookie Maximum must be a whole number from 0 to 40\./);
  assert.equal(validateRules({ roster: { minActive: { BN: 2 } } }), "rules.roster.minActive.BN is not a starting slot");
  assert.match(validateRules({ roster: { minActive: { SP: 99 } } }) ?? "", /Minimum Starters at SP must be a whole number from 0 to 15\./);
  assert.equal(validateRules({ roster: { minActive: [1] } }), "rules.roster.minActive must be an object");
});

test("minors eligibility (Sep 26 2026): affiliate rule, age, career games and roster days", () => {
  const def = resolveRules({});
  assert.deepEqual([def.roster.minors.ageMax, def.roster.minors.gamesMax, def.roster.minors.daysOnRosterMax, def.roster.minors.affiliateCounts], [0, 0, 0, true]);
  // Default: a player on an affiliate fits whatever his career line says (the pre-Sep 26 behavior).
  assert.equal(minorsQualifies({ prospect: false, careerAb: 900, careerIp: 0, onAffiliate: true }, def), true);
  assert.equal(minorsQualifies({ prospect: false, careerAb: 900, careerIp: 0, onAffiliate: false }, def), false);
  // Affiliate alone no longer counts: the thresholds decide.
  const strict = resolveRules({ roster: { minors: { affiliateCounts: false } } } as any);
  assert.equal(minorsQualifies({ prospect: false, careerAb: 900, careerIp: 0, onAffiliate: true }, strict), false);
  assert.equal(minorsQualifies({ prospect: false, careerAb: 40, careerIp: 0, onAffiliate: true }, strict), true);
  assert.equal(minorsQualifies({ prospect: true, careerAb: null, careerIp: null, onAffiliate: true }, strict), true);
  // Age: over the limit is never eligible, affiliate or not; unknown age does not cap.
  const age = resolveRules({ roster: { minors: { ageMax: 26 } } } as any);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 10, careerIp: 0, age: 27, onAffiliate: true }, age), false);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 10, careerIp: 0, age: 26 }, age), true);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 10, careerIp: 0, age: null }, age), true);
  // Career games: at or past the limit ends the spot.
  const games = resolveRules({ roster: { minors: { gamesMax: 45 } } } as any);
  assert.equal(minorsCapsOk({ careerGames: 45 }, games), false);
  assert.equal(minorsCapsOk({ careerGames: 44 }, games), true);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 10, careerIp: 0, careerGames: 60, onAffiliate: true }, games), false);
  // Hitters and pitchers apart.
  const split = resolveRules({ roster: { minors: { gamesMax: 25, pitcherGamesMax: 10 } } } as any);
  assert.equal(minorsCapsOk({ careerGames: 12, careerHitGames: 0, careerPitchGames: 12 }, split), false, "a pitcher with 12 games pitched is past 10");
  assert.equal(minorsCapsOk({ careerGames: 9, careerHitGames: 0, careerPitchGames: 9 }, split), true);
  assert.equal(minorsCapsOk({ careerGames: 20, careerHitGames: 20, careerPitchGames: 0 }, split), true, "a hitter with 20 games is under 25");
  assert.equal(minorsCapsOk({ careerGames: 25, careerHitGames: 25, careerPitchGames: 0 }, split), false);
  assert.equal(minorsCapsOk({ careerGames: 30 }, split), true, "unknown split games do not cap");
  const pitchOnly = resolveRules({ roster: { minors: { pitcherGamesMax: 10 } } } as any);
  assert.equal(minorsCapsOk({ careerGames: 80, careerHitGames: 80, careerPitchGames: 0 }, pitchOnly), true, "no hitter limit set");
  assert.equal(minorsCapsOk({ careerGames: 30, careerHitGames: 30, careerPitchGames: 0 }, resolveRules({ roster: { minors: { gamesMax: 25 } } } as any)), false, "one shared limit still counts the larger side");
  assert.deepEqual(minorsGamesCapText(split.roster.minors), ["under 25 career games as a hitter", "under 10 career games as a pitcher"]);
  assert.deepEqual(minorsGamesCapText(games.roster.minors), ["under 45 career games"]);
  assert.match(validateRules({ roster: { minors: { pitcherGamesMax: 5000 } } }) ?? "", /Minors Pitcher Games Limit must be a whole number from 0 to 3,000\./);
  // Days on the roster: past the limit ends the spot.
  const days = resolveRules({ roster: { minors: { daysOnRosterMax: 30 } } } as any);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 10, careerIp: 0, daysOnRoster: 31 }, days), false);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 10, careerIp: 0, daysOnRoster: 30 }, days), true);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 10, careerIp: 0, daysOnRoster: null }, days), true);
  assert.equal(validateRules({ roster: { minors: { ageMax: 25, gamesMax: 50, daysOnRosterMax: 45, affiliateCounts: false } } }), null);
  assert.match(validateRules({ roster: { minors: { ageMax: 99 } } }) ?? "", /Minors Age Limit must be a whole number from 0 to 50\./);
  assert.equal(validateRules({ roster: { minors: { affiliateCounts: "no" } } }), "rules.roster.minors.affiliateCounts must be boolean");
});

test("resolveRules fills defaults and validateRules rejects junk", () => {
  const r = resolveRules({ gamesCapPerSlot: 162, lineups: { cadence: "weekly" } as any });
  assert.equal(r.eligibility.hitterCurrent, 10);
  assert.equal(r.gamesCapPerSlot, 162);
  assert.equal(r.lineups.cadence, "weekly");
  assert.equal(r.lineups.lock, "first_pitch");
  assert.equal(validateRules({ lineups: { lock: "13:00" } }), null);
  assert.match(validateRules({ lineups: { lock: "1pm" } }) ?? "", /HH:MM/);
  assert.match(validateRules({ eligibility: { hitterCurrent: 999 } }) ?? "", /^Hitter Games \(This Season\) must be a whole number from 0 to 162\.$/);
  assert.match(validateRules({ eligibility: { spPrior: 41 } }) ?? "", /^Starts for SP \(Last Season\) must be a whole number from 0 to 40\.$/);
  assert.match(validateRules({ eligibility: { countMinors: "yes" } }) ?? "", /must be boolean/);
});

const STD = { hitterPrior: 20, hitterCurrent: 10, spPrior: 5, spCurrent: 3, rpPrior: 8, rpCurrent: 5, countMinors: true, dhNeedsGames: false, primaryOnly: false };

test("eligibility rules: absent or the old default read as Fantasy Baseball Leagues Standard", () => {
  assert.deepEqual(resolveRules({}).eligibility, STD);
  assert.deepEqual(resolveEligibilityRules(undefined), STD);
  assert.deepEqual(resolveEligibilityRules({ gamesThisSeason: 5, gamesLastSeason: 20, spStarts: 3, rpAppearances: 5, keepFeedPositions: true }), STD);
  // A partial old shape that matches the old default on every key it sets is Standard too.
  assert.deepEqual(resolveEligibilityRules({ gamesThisSeason: 5 }), STD);
});

test("eligibility rules: a customized old shape maps onto the new numbers, prior pitching stays Standard", () => {
  assert.deepEqual(resolveEligibilityRules({ gamesThisSeason: 8, gamesLastSeason: 30, spStarts: 4, rpAppearances: 7, keepFeedPositions: false }),
    { ...STD, hitterPrior: 30, hitterCurrent: 8, spCurrent: 4, rpCurrent: 7 });
  // Only Keep Listed Positions changed: dropped, so Standard.
  assert.deepEqual(resolveEligibilityRules({ keepFeedPositions: false }), { ...STD, hitterPrior: 20, hitterCurrent: 5, spCurrent: 3, rpCurrent: 5 });
  assert.deepEqual(resolveEligibilityRules({ gamesThisSeason: 0, gamesLastSeason: 0 }), { ...STD, hitterPrior: 0, hitterCurrent: 0, spCurrent: 3, rpCurrent: 5 });
});

test("eligibility rules: new keys win, fill from Standard and clamp junk", () => {
  assert.deepEqual(resolveEligibilityRules({ hitterPrior: 30, dhNeedsGames: true, gamesThisSeason: 99 }), { ...STD, hitterPrior: 30, dhNeedsGames: true });
  assert.deepEqual(resolveEligibilityRules({ spCurrent: -4, countMinors: "no" }), { ...STD, spCurrent: 0 });
  assert.deepEqual(resolveRules({ eligibility: { rpPrior: 12 } as any }).eligibility, { ...STD, rpPrior: 12 });
});

test("lockAtMs: first pitch by default, fixed Eastern hour when set", () => {
  const rules = resolveRules({});
  assert.equal(lockAtMs(rules, "2026-10-03", 123), 123);
  const fixed = resolveRules({ lineups: { lock: "13:00" } as any });
  assert.equal(lockAtMs(fixed, "2026-10-03", 123), Date.parse("2026-10-03T13:00:00-04:00"));
  assert.equal(lockAtMs(fixed, "2026-12-03", null), Date.parse("2026-12-03T13:00:00-05:00"));
});

test("capByGames stops at the cap in date order; IP minimum flags a thin staff", () => {
  const lines = [
    { date: "2026-04-03", games: 1, line: { HR: 1 } },
    { date: "2026-04-01", games: 1, line: { HR: 2 } },
    { date: "2026-04-02", games: 1, line: { HR: 0 } },
  ];
  const r = capByGames(lines, 2);
  assert.equal(r.games, 2);
  assert.equal(r.line.HR, 2);
  assert.equal(r.capped, true);
  assert.equal(capByGames(lines, 0).games, 3);
  assert.equal(underIpMinimum({ OUTS: 2700 }, resolveRules({ ipMinimum: 1000 })), true);
  assert.equal(underIpMinimum({ OUTS: 3300 }, resolveRules({ ipMinimum: 1000 })), false);
});

test("bestBallLineup seats the highest values into the scarcest fitting slots", () => {
  const out = bestBallLineup([
    { id: "judge", positions: ["OF"], value: 10 },
    { id: "rice", positions: ["1B", "C"], value: 8 },
    { id: "harper", positions: ["1B"], value: 9 },
    { id: "skubal", positions: ["SP"], value: 12 },
    { id: "scrub", positions: ["OF"], value: 0 },
  ], { C: 1, "1B": 1, OF: 1, UTIL: 1, SP: 1, BN: 3 });
  assert.deepEqual(out.starters.sort(), ["harper", "judge", "rice", "skubal"]);
  assert.deepEqual(out.bySlot["1B"], ["harper"]);
  assert.deepEqual(out.bySlot.C, ["rice"]);
});

test("roster rules: IL qualification, minors by flag or stats, grace, offseason ceilings", () => {
  const any = resolveRules({});
  assert.equal(any.roster.il.graceDays, 2);
  assert.equal(ilQualifies({ code: "D10", description: "10-Day Injured List", il: true }, any), true);
  assert.equal(ilQualifies({ code: "A", description: "Active", il: false }, any), false);
  const il60 = resolveRules({ roster: { il: { qualifies: "il60" } } } as any);
  assert.equal(ilQualifies({ code: "D10", description: "10-Day Injured List", il: true }, il60), false);
  assert.equal(ilQualifies({ code: "D60", description: "60-Day Injured List", il: true }, il60), true);
  const il10 = resolveRules({ roster: { il: { qualifies: "il10" } } } as any);
  assert.equal(ilQualifies({ code: null, description: "7-Day IL", il: true }, il10), false);
  assert.equal(ilQualifies({ code: null, description: "15-Day IL", il: true }, il10), true);

  assert.equal(minorsQualifies({ prospect: true, careerAb: 40, careerIp: 0 }, any), true);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 400, careerIp: 0 }, any), false);
  assert.equal(minorsQualifies({ prospect: false, careerAb: 20, careerIp: 10 }, any), true);
  assert.equal(minorsQualifies({ prospect: true, careerAb: null, careerIp: null }, any), true);
  const flagOnly = resolveRules({ roster: { minors: { rule: "prospect", autoGraduate: false } } } as any);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 900, careerIp: 0 }, flagOnly), true);
  assert.equal(minorsQualifies({ prospect: false, careerAb: 1, careerIp: 0 }, flagOnly), false);
  const statsOnly = resolveRules({ roster: { minors: { rule: "stats" } } } as any);
  assert.equal(minorsQualifies({ prospect: true, careerAb: 200, careerIp: 0 }, statsOnly), false);

  assert.equal(activationDue(null, "2026-09-02", any), false);
  assert.equal(activationDue("2026-09-01", "2026-09-02", any), false);
  assert.equal(activationDue("2026-08-31", "2026-09-02", any), true);
  assert.equal(activationDue("2026-01-01", "2026-09-02", resolveRules({ roster: { il: { forceActivation: false } } } as any)), false);

  const expanded = resolveRules({ roster: { offseason: { expandedMax: 40 } } } as any);
  assert.equal(rosterLimitFor(26, "offseason", expanded), 40);
  assert.equal(rosterLimitFor(26, "in_season", expanded), 26);
  assert.equal(rosterLimitFor(26, "offseason", any), 26);
  assert.equal(mustCut(30, 26, true, any), 4);
  assert.equal(mustCut(30, 26, false, any), 0);
  // The expansion ends at cut-down day, not Opening Day; with Enforce Cut-Down Day off the
  // preseason keeps it until Opening Day.
  assert.equal(rosterLimitFor(26, "preseason", expanded), 40, "preseason before cut-down");
  assert.equal(rosterLimitFor(26, "preseason", expanded, true), 26, "preseason on or after cut-down");
  assert.equal(rosterLimitFor(26, "offseason", expanded, true), 40, "the offseason after Season Ends");
  const lax = resolveRules({ roster: { offseason: { expandedMax: 40, enforceCutDown: false } } } as any);
  assert.equal(rosterLimitFor(26, "preseason", lax, true), 40);
  // The toggle covers the preseason only; in season the limit always holds.
  assert.equal(mustCut(30, 26, true, lax, "preseason"), 0);
  assert.equal(mustCut(30, 26, true, lax, "in_season"), 4);
  assert.equal(mustCut(30, 26, true, lax, "playoffs"), 4);
  assert.equal(mustCut(30, 26, true, expanded, "preseason"), 4);
  assert.equal(validateRules({ roster: { il: { qualifies: "il90" } } }), "Who Fits an IL Spot must be \"Any IL stint\", \"10-day IL or longer\" or \"60-day IL only\".");
  assert.equal(validateRules({ roster: { minors: { abMax: 130 }, offseason: { enforceCutDown: true } } }), null);
});

test("transaction limits: Monday week window and allowance", () => {
  assert.deepEqual(weekWindowOf("2026-09-02"), { from: "2026-08-31", to: "2026-09-06" });
  assert.deepEqual(weekWindowOf("2026-09-06"), { from: "2026-08-31", to: "2026-09-06" });
  assert.deepEqual(weekWindowOf("2026-09-07"), { from: "2026-09-07", to: "2026-09-13" });
  const none = resolveRules({});
  assert.equal(moveAllowance(none, 99, 999).ok, true);
  const capped = resolveRules({ transactions: { weeklyLimit: 3, seasonLimit: 40 } } as any);
  assert.equal(moveAllowance(capped, 2, 10).ok, true);
  assert.equal(moveAllowance(capped, 3, 10).ok, false);
  assert.match(moveAllowance(capped, 3, 10).reason ?? "", /Weekly/);
  assert.match(moveAllowance(capped, 0, 40).reason ?? "", /Season/);
  assert.equal(validateRules({ transactions: { weeklyLimit: 3 } }), null);
  assert.equal(validateRules({ transactions: { weeklyLimit: -1 } }), "Adds per Week must be a whole number from 0 to 500.");
});

test("rosterCountAfter: one in per add, one out per drop", () => {
  assert.equal(rosterCountAfter(17, 1, 0), 18);
  assert.equal(rosterCountAfter(18, 1, 1), 18);
  assert.equal(rosterCountAfter(18, 0, 1), 17);
});

test("IL qualifies: one list of choices and labels, and the validator names them (W118)", () => {
  assert.equal(validateRules({ roster: { il: { qualifies: "il15" } } }), "Who Fits an IL Spot must be \"Any IL stint\", \"10-day IL or longer\" or \"60-day IL only\".");
  assert.equal(validateRules({ roster: { il: { qualifies: "il10" } } }), null);
  assert.deepEqual(Object.keys(IL_QUALIFIES_LABELS), [...IL_QUALIFIES]);
});

test("a scoring period's lineup lock reads as a 7:05 PM style clock (W118)", () => {
  const lines = periodLineupLines(resolveRules({ lineups: { cadence: "period", lock: "19:05" } }), {});
  assert.ok(lines?.text.includes("7:05 PM Eastern"), lines?.text);
});

test("Rules > Limits and the rookie limits are checked against the limits the editors read (W116)", () => {
  assert.equal(validateRules({ startsMax: RULE_LIMITS_MAX.startsMax }), null);
  assert.equal(validateRules({ startsMax: RULE_LIMITS_MAX.startsMax + 1 }), `Starts Maximum must be a whole number from 0 to ${RULE_LIMITS_MAX.startsMax}.`);
  assert.equal(validateRules({ gamesCapBySlot: { SP: RULE_LIMITS_MAX.gamesCapBySlot + 1 } }), `Games Cap for SP must be a whole number from 0 to ${RULE_LIMITS_MAX.gamesCapBySlot}.`);
  assert.equal(validateRules({ roster: { rookies: { max: ROOKIE_LIMIT + 1 } } }), `Rookie Maximum must be a whole number from 0 to ${ROOKIE_LIMIT}.`);
});

test("windowLockUnit: null for a daily league, the week or the month a window lock covers (audit W017)", async () => {
  const { windowLockUnit } = await import("./rules");
  assert.equal(windowLockUnit(resolveRules({}), {}), null);
  assert.equal(windowLockUnit(resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } }), {}), "week");
  assert.equal(windowLockUnit(resolveRules({ lineups: { cadence: "period", lock: "first_pitch" } }), { schedule: { period: { kind: "monthly" } } }), "month");
});

test("the cap window: matchup for head-to-head, season otherwise, the cut period for a guillotine (C03 A1)", () => {
  assert.equal(capWindowOf("roto_5x5"), "season");
  assert.equal(capWindowOf("points"), "season");
  assert.equal(capWindowOf("h2h_categories"), "matchup");
  assert.equal(capWindowOf("h2h_points"), "matchup");
  assert.equal(capWindowOf(undefined), "season");
  assert.equal(capWindowOf("roto_5x5", true), "period");
  assert.equal(capWindowOf("points", true), "period");
  assert.equal(CAP_WINDOW_WORD.period, "cut period");
  assert.equal(CAP_WINDOW_WORD[capWindowOf("h2h_points")], "matchup");
});

test("the pitching minimums apply only to category formats outside a guillotine (C03 A1)", () => {
  assert.equal(pitchingMinimumsApply("roto_5x5"), true);
  assert.equal(pitchingMinimumsApply("h2h_categories"), true);
  assert.equal(pitchingMinimumsApply("h2h_points"), false);
  assert.equal(pitchingMinimumsApply("points"), false);
  assert.equal(pitchingMinimumsApply("roto_5x5", true), false);
  assert.equal(pitchingMinimumsApply("h2h_categories", true), false);
});

test("auto-start runs only for daily lineups (C03 A2)", () => {
  assert.equal(autoStartRuns(resolveRules({})), true);
  assert.equal(autoStartRuns(resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } })), false);
  assert.equal(autoStartRuns(resolveRules({ lineups: { cadence: "period", lock: "first_pitch" } })), false);
});

test("Auto-Start is offered only where it runs, and not for best ball (W069)", () => {
  assert.equal(autoStartOffered(resolveRules({})), true, "daily lineups");
  assert.equal(autoStartOffered(resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } })), false);
  assert.equal(autoStartOffered(resolveRules({ lineups: { cadence: "period", lock: "first_pitch" } })), false);
  assert.equal(autoStartOffered(resolveRules({ bestBall: true })), false, "a lineup set for the team makes it moot");
  assert.ok(!AUTO_START_HINT.startsWith("Daily lineups"), "the toggle shows only for daily lineups, so the hint does not say so");
});

test("minActiveProblem (W122): a minimum for a slot the roster lacks, or above its count, is flagged; a fitting one passes", async () => {
  const { ROSTER_PRESETS } = await import("./setup");
  const standard = ROSTER_PRESETS.find((p) => p.key === "standard")!.slots;
  const min = (minActive: Record<string, number>) => resolveRules({ roster: { minActive } } as Parameters<typeof resolveRules>[0]);
  assert.equal(minActiveProblem(min({ CI: 1 }), standard), "Minimum Starters per Spot asks for 1 CI, but the roster has no CI spot.");
  assert.equal(minActiveProblem(min({ SP: 5 }), standard), "Minimum Starters per Spot asks for 5 SP, but the roster has 4 SP spots.");
  assert.equal(minActiveProblem(min({ SP: 2 }), { ...standard, SP: 1 }), "Minimum Starters per Spot asks for 2 SP, but the roster has 1 SP spot.");
  assert.equal(minActiveProblem(min({ SP: 4 }), standard), null);
  assert.equal(minActiveProblem(min({}), standard), null);
  // No roster section: nothing to compare with.
  assert.equal(minActiveProblem(min({ CI: 1 }), null), null);
  assert.equal(minActiveProblem(min({ CI: 1 }), undefined), null);
});

test("a refused rule names the setting and its options as the editor shows them (W087)", () => {
  assert.equal(validateRules({ roster: { twoWay: "both" } } as any), 'Two-Way Players must be "One player, scores both ways" or "Separate hitter and pitcher".');
  assert.equal(validateRules({ roster: { minors: { rule: "age" } } } as any), 'Who Fits a Minors Spot must be "Prospect flag or stats", "Prospect flag only" or "Career stats only".');
  assert.equal(validateRules({ roster: { taxi: { fits: "anyone" } } } as any), 'Who Fits a Taxi Spot must be "Called-up rookies" or "Rookie status (older rule)".');
  assert.equal(validateRules({ roster: { na: { fits: "anyone" } } } as any), 'Who Fits an NA Spot must be "Non-IL inactive list" or "Off an active roster (older rule)".');
  assert.equal(validateRules({ lineups: { lock: "noon" } } as any), "Lineup Lock must be first pitch or a time (HH:MM).");
  assert.equal(validateRules({ lineups: { cadence: "monthly" } } as any), "Roster Deadline must be daily, weekly or once per scoring period.");
});

test("the separate free agent and waiver claim limits: 0 means no limit, and each kind counts alone", async () => {
  const { addKindLimitProblem, resolveRules, validateRules, DEFAULT_RULES } = await import("./rules");
  assert.deepEqual(DEFAULT_RULES.transactions, { weeklyLimit: 0, seasonLimit: 0, faWeeklyLimit: 0, faSeasonLimit: 0, claimWeeklyLimit: 0, claimSeasonLimit: 0 });
  const off = resolveRules({});
  assert.equal(addKindLimitProblem(off, "free_agent", 99, 99), null);
  assert.equal(addKindLimitProblem(off, "claim", 99, 99), null);
  // A league saved before these fields existed reads them as no limit and keeps its combined limit.
  const old = resolveRules({ transactions: { weeklyLimit: 3 } });
  assert.equal(old.transactions.weeklyLimit, 3);
  assert.equal(old.transactions.claimWeeklyLimit, 0);
  const rules = resolveRules({ transactions: { faWeeklyLimit: 2, faSeasonLimit: 10, claimWeeklyLimit: 1, claimSeasonLimit: 4 } });
  assert.equal(addKindLimitProblem(rules, "free_agent", 1, 1), null);
  assert.equal(addKindLimitProblem(rules, "free_agent", 2, 2), "Weekly free agent add limit reached (2). Moves reset Monday.");
  assert.equal(addKindLimitProblem(rules, "free_agent", 0, 10), "Season free agent add limit reached (10).");
  assert.equal(addKindLimitProblem(rules, "claim", 1, 1, "Moves reset Sunday."), "Weekly waiver claim limit reached (1). Moves reset Sunday.");
  assert.equal(addKindLimitProblem(rules, "claim", 0, 4), "Season waiver claim limit reached (4).");
  assert.equal(validateRules({ transactions: { claimWeeklyLimit: 3, faSeasonLimit: 0 } }), null);
  assert.match(String(validateRules({ transactions: { claimSeasonLimit: 501 } })), /Waiver Claims per Season/);
  assert.match(String(validateRules({ transactions: { faWeeklyLimit: -1 } })), /Free Agent Adds per Week/);
});

// First Pitch Locks.
test("First Pitch Locks: a league that never chose reads what its Roster Deadline always did, and its words do not change", async () => {
  const { lockScopeOf, lockScopeOffered, dayLockMode, playerWindowLock, firstGameDayLock, lineupRuleWords, periodLineupLines: periodLines } = await import("./rules");
  const daily = resolveRules({}), weekly = resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } }), period = resolveRules({ lineups: { cadence: "period", lock: "first_pitch" } });
  assert.deepEqual(daily.lineups, { cadence: "daily", lock: "first_pitch" }, "no key is added to a league that stores none");
  assert.deepEqual(weekly.lineups, { cadence: "weekly", lock: "first_pitch" });
  assert.deepEqual([lockScopeOf(daily), lockScopeOf(weekly), lockScopeOf(period)], ["player", "first_game", "first_game"]);
  assert.deepEqual([playerWindowLock(weekly), playerWindowLock(period), firstGameDayLock(daily)], [false, false, false]);
  assert.equal(lockScopeOffered(resolveRules({ lineups: { cadence: "daily", lock: "13:00" } })), false, "a fixed time locks every spot at once");
  // The day's own lock: a daily league by its lock, a weekly league player by player (its game-under-way check).
  assert.equal(dayLockMode(daily, "2026-09-23"), "player");
  assert.equal(dayLockMode(weekly, "2026-09-23"), "player");
  assert.equal(dayLockMode(resolveRules({ lineups: { cadence: "daily", lock: "13:00" } }), "2026-09-23"), "time");
  assert.equal(dayLockMode(resolveRules({ lineups: { cadence: "daily", lock: "first_pitch", lockByDay: { "3": "13:00" } } }), "2026-09-23"), "time", "a Wednesday with its own fixed time");
  assert.deepEqual(lineupRuleWords(daily, {}), { short: "Daily, lock at first pitch", text: "Set daily. Each spot locks at its first pitch." });
  assert.deepEqual(lineupRuleWords(weekly, {}), { short: "Weekly, lock at first pitch", text: "Set weekly. The lineup locks at the week's first pitch and holds all week; adds, drops and trades made during the week land the following week." });
  assert.equal(lineupRuleWords(resolveRules({ lineups: { cadence: "daily", lock: "13:00" } }), {}).short, "Daily, lock at 1:00 PM ET");
  assert.equal(periodLines(period, { schedule: { period: { kind: "monthly" } } })?.short, "Once per scoring month");
});

test("First Pitch Locks: the two new choices resolve, read and say what they do", async () => {
  const { lockScopeOf, dayLockMode, playerWindowLock, firstGameDayLock, lineupRuleWords, lockScopeLabel, lockScopeHint, LINEUP_LOCK_SCOPES } = await import("./rules");
  const byPlayer = resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch", lockScope: "player" } });
  const firstGame = resolveRules({ lineups: { cadence: "daily", lock: "first_pitch", lockScope: "first_game" } });
  assert.deepEqual([lockScopeOf(byPlayer), playerWindowLock(byPlayer), firstGameDayLock(byPlayer)], ["player", true, false]);
  assert.deepEqual([lockScopeOf(firstGame), playerWindowLock(firstGame), firstGameDayLock(firstGame)], ["first_game", false, true]);
  assert.equal(dayLockMode(firstGame, "2026-09-23"), "first_game");
  assert.equal(dayLockMode(byPlayer, "2026-09-23"), "player", "a weekly league's game-under-way check stays player by player");
  assert.equal(dayLockMode(resolveRules({ lineups: { cadence: "daily", lock: "first_pitch", lockScope: "first_game", lockByDay: { "3": "13:00" } } }), "2026-09-23"), "time", "a weekday's fixed time still wins that day");
  assert.equal(lineupRuleWords(firstGame, {}).short, "Daily, lock at the day's first game");
  assert.equal(lineupRuleWords(firstGame, {}).text, "Set daily. Every spot locks when the day's first game starts.");
  assert.equal(lineupRuleWords(byPlayer, {}).short, "Weekly, each player locks at his first game");
  assert.ok(lineupRuleWords(byPlayer, {}).text.startsWith("Set weekly. Each player locks at his club's first game of the week"), lineupRuleWords(byPlayer, {}).text);
  const monthly = resolveRules({ lineups: { cadence: "period", lock: "first_pitch", lockScope: "player" } });
  assert.equal(lineupRuleWords(monthly, { schedule: { period: { kind: "monthly" } } }).short, "Once per scoring month, each player locks at his first game");
  // A choice that is switched away from does not ride along: daily with a weekly league's choice, a fixed time with any.
  assert.equal(lockScopeOf(resolveRules({ lineups: { ...byPlayer.lineups, cadence: "daily" } })), "player");
  assert.equal("lockScope" in resolveRules({ lineups: { ...byPlayer.lineups, cadence: "daily" } }).lineups, false);
  assert.equal(lockScopeOf(resolveRules({ lineups: { ...firstGame.lineups, cadence: "weekly" } })), "first_game");
  assert.equal("lockScope" in resolveRules({ lineups: { ...firstGame.lineups, lock: "13:00" } }).lineups, false);
  // The validator names the choices as the select shows them.
  assert.equal(validateRules({ lineups: { cadence: "weekly", lockScope: "player" } }), null);
  assert.equal(validateRules({ lineups: { cadence: "weekly", lockScope: "everyone" } }), "First Pitch Locks must be \"Each player at his first game of the week\" or \"Everyone at the week's first game\".");
  for (const cadence of ["daily", "weekly", "period"] as const) for (const scope of LINEUP_LOCK_SCOPES) {
    for (const text of [lockScopeLabel(scope, cadence), lockScopeHint(scope, cadence)]) assert.ok(text.length > 0 && !/[—–]/.test(text), text);
  }
});

// Daily Lineup Changes.
test("Daily Lineup Changes: weekly moves with a lineup set by the day, and nothing changes for a league without it", async () => {
  const { dailyLineupChanges, lineupLocksPerWindow, lineupCadenceOf, locksPerWindow, lockScopeOf, dayLockMode, playerWindowLock, firstGameDayLock, lineupRuleWords, windowLockUnit } = await import("./rules");
  const weekly = resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } });
  assert.deepEqual([dailyLineupChanges(weekly), lineupLocksPerWindow(weekly), lineupCadenceOf(weekly)], [false, true, "weekly"]);
  assert.deepEqual([dailyLineupChanges(resolveRules({})), lineupLocksPerWindow(resolveRules({})), lineupCadenceOf(resolveRules({}))], [false, false, "daily"]);
  const on = resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch", dailyChanges: true } });
  assert.deepEqual([dailyLineupChanges(on), locksPerWindow(on), lineupLocksPerWindow(on), lineupCadenceOf(on)], [true, true, false, "daily"], "moves stay weekly; the lineup does not");
  assert.equal(windowLockUnit(on, {}), "week", "a trade still waits for the next week");
  // The lineup locks as a daily league's does: each player at his own game unless the league picks the day's first game.
  assert.deepEqual([lockScopeOf(on), dayLockMode(on, "2026-09-23"), playerWindowLock(on), firstGameDayLock(on)], ["player", "player", false, false]);
  const firstGame = resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch", dailyChanges: true, lockScope: "first_game" } });
  assert.deepEqual([lockScopeOf(firstGame), dayLockMode(firstGame, "2026-09-23"), firstGameDayLock(firstGame)], ["first_game", "first_game", true]);
  assert.equal("lockScope" in resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch", dailyChanges: true, lockScope: "player" } }).lineups, false, "each player is what a daily lineup already does");
  assert.equal(autoStartRuns(on), true, "the morning fill runs where the lineup is set by the day");
  assert.equal(autoStartOffered(on), true);
  // Stored only when on, and only in a weekly or per-period league.
  assert.equal("dailyChanges" in resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch", dailyChanges: false } }).lineups, false);
  assert.equal("dailyChanges" in resolveRules({ lineups: { cadence: "daily", lock: "first_pitch", dailyChanges: true } }).lineups, false);
  assert.equal(resolveRules({ lineups: { cadence: "period", lock: "first_pitch", dailyChanges: true } }).lineups.dailyChanges, true);
  assert.equal(validateRules({ lineups: { cadence: "weekly", dailyChanges: true } }), null);
  assert.equal(validateRules({ lineups: { cadence: "weekly", dailyChanges: "yes" } }), "Daily Lineup Changes must be on or off.");
  assert.deepEqual(lineupRuleWords(on, {}), { short: "Weekly, daily lineup changes, lock at first pitch", text: "Adds, drops and trades land once per week: one made after the week locks takes effect the following week. The lineup is set daily from the players on the roster. Each spot locks at its first pitch." });
  assert.equal(lineupRuleWords(firstGame, {}).short, "Weekly, daily lineup changes, lock at the day's first game");
  const monthly = resolveRules({ lineups: { cadence: "period", lock: "13:00", dailyChanges: true } });
  assert.deepEqual(lineupRuleWords(monthly, { schedule: { period: { kind: "monthly" } } }), { short: "Once per scoring month, daily lineup changes", text: "Adds, drops and trades land once per scoring month: one made after the month locks takes effect the following month. The lineup is set daily from the players on the roster. Every spot locks at 1:00 PM Eastern." });
});

test("LU12: a fixed lock hour follows the real daylight-saving dates (2027: Mar 14 and Nov 7)", () => {
  const rules = resolveRules({ lineups: { cadence: "daily", lock: "19:00" } });
  assert.equal(lockAtMs(rules, "2027-03-10", null), Date.UTC(2027, 2, 11, 0, 0, 0), "still standard time: 7 pm EST");
  assert.equal(lockAtMs(rules, "2027-03-15", null), Date.UTC(2027, 2, 15, 23, 0, 0), "daylight time: 7 pm EDT");
  assert.equal(lockAtMs(rules, "2027-11-03", null), Date.UTC(2027, 10, 3, 23, 0, 0), "still daylight time");
  assert.equal(lockAtMs(rules, "2027-11-08", null), Date.UTC(2027, 10, 9, 0, 0, 0), "standard time again");
});

test("LU13: the daily first-game hint says adds and drops wait for tomorrow once the day's first game starts", async () => {
  const { lockScopeHint } = await import("./rules");
  assert.equal(lockScopeHint("first_game", "daily"), "Every spot locks when the first MLB game of the day starts. From then on, adds wait until tomorrow and drops land tomorrow.");
});

test("SC10: per-matchup caps and minimums scale with a matchup's length against the league's usual period", async () => {
  const { matchupRules, matchupScale } = await import("./rules");
  const r = resolveRules({ startsMax: 7, ipMax: 60, ipMinimum: 20, gamesCapPerSlot: 7, gamesCapBySlot: { C: 5 } });
  // A regular week keeps every number; a 14-day playoff round doubles them; a 4-day opening week shrinks them.
  assert.equal(matchupRules(r, {}, "2027-04-05", "2027-04-11"), r);
  const two = matchupRules(r, {}, "2027-09-13", "2027-09-26");
  assert.deepEqual([two.startsMax, two.ipMax, two.ipMinimum, two.gamesCapPerSlot, two.gamesCapBySlot.C], [14, 120, 40, 14, 10]);
  assert.equal(matchupRules(r, {}, "2027-03-25", "2027-03-28").ipMinimum, 11);
  // A daily league's day, either half of a semi-weekly week and a calendar month keep the numbers; a set number never scales to 0.
  assert.equal(matchupScale("daily", 1), 1);
  assert.equal(matchupScale("daily", 7), 7);
  assert.equal(matchupScale("semiweekly", 3), 1);
  assert.equal(matchupScale("semiweekly", 4), 1);
  assert.equal(matchupScale("monthly", 30), 1);
  assert.equal(matchupScale("custom", 21), 1);
  const one = resolveRules({ startsMax: 1 });
  assert.equal(matchupRules(one, {}, "2027-04-05", "2027-04-07").startsMax, 1);
});

test("addsUsedLabel: the phone count line's short adds label, the period's limit first", () => {
  assert.equal(addsUsedLabel({ weekUsed: 0, weeklyLimit: 7, seasonUsed: 3, seasonLimit: 60, thisPeriod: "this week" }), "0 of 7 Adds Used");
  assert.equal(addsUsedLabel({ weekUsed: 0, weeklyLimit: 0, seasonUsed: 3, seasonLimit: 60 }), "3 of 60 Adds Used");
  assert.equal(addsUsedLabel({ weekUsed: 0, weeklyLimit: 0, seasonUsed: 0, seasonLimit: 0 }), null);
  assert.equal(addsUsedLabel(null), null);
});

test("IL activation clock (Dec 4 2026): paused in Offseason Mode, and a date from before the season restarts on its first day", () => {
  const rules = resolveRules({ roster: { il: { forceActivation: true, graceDays: 2 } } } as any);
  const offseason = { rosterRulesOn: false, seasonStartedOn: null };
  // Nobody is on an MLB injured list, roster rules are paused, so nothing counts down.
  assert.deepEqual(ilActivationClock(null, "2026-12-04", rules, offseason), { running: false, since: null, restarted: false, due: false, graceLeft: null });
  // A date an earlier read left behind changes nothing while the rules are paused, however old it is.
  assert.deepEqual(ilActivationClock("2026-12-04", "2027-02-20", rules, offseason), { running: false, since: null, restarted: false, due: false, graceLeft: null });
  // Season Mode from Mar 13 (the draft): the December date restarts there, so he has his two days and is due on Mar 15.
  const season = { rosterRulesOn: true, seasonStartedOn: "2027-03-13" };
  assert.deepEqual(ilActivationClock("2026-12-04", "2027-03-13", rules, season), { running: true, since: "2027-03-13", restarted: true, due: false, graceLeft: 2 });
  assert.deepEqual(ilActivationClock("2026-12-04", "2027-03-14", rules, season), { running: true, since: "2027-03-13", restarted: true, due: false, graceLeft: 1 });
  assert.equal(ilActivationClock("2026-12-04", "2027-03-15", rules, season).due, true);
  // In season the stored date is the clock, and no date starts it today, as before.
  assert.deepEqual(ilActivationClock("2027-06-14", "2027-06-15", rules, season), { running: true, since: "2027-06-14", restarted: false, due: false, graceLeft: 1 });
  assert.deepEqual(ilActivationClock(null, "2027-06-15", rules, season), { running: true, since: "2027-06-15", restarted: false, due: false, graceLeft: 2 });
  assert.equal(ilActivationClock("2027-06-13", "2027-06-15", rules, season).due, true);
  // A league the modes do not cover (a Playoff Draft) keeps its clock exactly as it was.
  assert.deepEqual(ilActivationClock("2026-10-01", "2026-10-02", rules, null), { running: true, since: "2026-10-01", restarted: false, due: false, graceLeft: 1 });
  // No grace days: due at once in season, never in the offseason.
  const noGrace = resolveRules({ roster: { il: { forceActivation: true, graceDays: 0 } } } as any);
  assert.equal(ilActivationClock(null, "2027-06-15", noGrace, season).due, true);
  assert.equal(ilActivationClock(null, "2026-12-04", noGrace, offseason).due, false);
});

test("the off-the-injured-list chat line says what happens in plain words", () => {
  assert.equal(ilClearedLine("Nick Kurtz", 2, false), "Nick Kurtz is off the injured list. 2 days to activate him, or he moves to the bench.");
  assert.equal(ilClearedLine("Luis Robert Jr.", 1, true), "Luis Robert Jr. is off the 60-day injured list. 1 day to activate him, or he moves to the bench.");
  assert.equal(ilClearedLine(null, 3, false), "A player is off the injured list. 3 days to activate him, or he moves to the bench.");
});
