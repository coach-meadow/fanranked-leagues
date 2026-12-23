import { test } from "node:test";
import assert from "node:assert/strict";
import { rulesSummary, capRuleRows, draftRuleRows, draftRuleLine, enforcementSummary, pickRuleSentences, prizeText, rosterRuleSentences } from "./rulesSummary";
import { scoringContext } from "./scoringFormats";
import type { Prize } from "./prizes";

/** A league saved on the Fantasy Baseball Leagues Default roster before Oct 26 2026 (three OF, five minors spots): saved leagues keep their slots. */
const SAVED_DEFAULT_SLOTS = { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 3, UTIL: 1, SP: 4, RP: 2, P: 1, BN: 5, IL: 2, MiLB: 5 };
const base = { scoring: { format: "h2h_categories", categories: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K", "ERA", "WHIP"] }, roster: { slots: SAVED_DEFAULT_SLOTS }, waivers: { mode: "faab" }, faab: { budget: 100 }, playoffs: { teams: 6, weeksPerRound: 1 }, calendar: { tradeDeadline: "2027-07-31" } };

test("rules summary: a default league reads exactly as before", () => {
  assert.deepEqual(rulesSummary(base, { leagueType: "dynasty", teamCount: 12 }), [
    { label: "League Type", value: "Dynasty", detail: "" },
    { label: "Scoring", value: "Head-to-Head Categories", detail: "5x5, R, HR, RBI, SB, AVG, W, SV, K, ERA, WHIP" },
    { label: "Roster", value: "21 Starting and Bench Spots", detail: "9 hitters, 7 pitchers, 5 bench, 2 IL, 5 minors" },
    { label: "Lineups", value: "Daily", detail: "Each spot locks at its first pitch" },
    { label: "Waiver Mode", value: "FAAB, $100", detail: "Claims run every day at 3:00 AM Eastern" },
    { label: "Trade Review", value: "No Review", detail: "A trade goes through as soon as every team in it accepts and takes effect the next day. Deadline Sat, Jul 31" },
    { label: "Playoffs", value: "6 Teams", detail: "3 rounds, 1 week each" },
    { label: "Keepers", value: "Whole Roster", detail: "The whole roster carries over each year" },
  ]);
  // Defaults written out explicitly add nothing either.
  const explicit = { ...base, trades: { pickSeasons: 3, conditions: ["finish", "protect", "usage", "swap"] }, membership: { multiTeam: false }, legality: { enforcement: { roster_over: "notify" }, allowIllegal: false }, playoffs: { ...base.playoffs, toiletBowl: false, placement: "none" }, rules: { roster: { rookies: { min: 0, max: 0 } } } };
  assert.deepEqual(rulesSummary(explicit, { leagueType: "dynasty", teamCount: 12 }), rulesSummary(base, { leagueType: "dynasty", teamCount: 12 }));
  assert.deepEqual(capRuleRows(base), []);
  assert.equal(enforcementSummary(base), null);
  assert.deepEqual(pickRuleSentences(base), []);
  assert.deepEqual(rosterRuleSentences(base), []);
  assert.deepEqual(draftRuleRows({ type: "startup", format: "snake", rounds: 25, pickClockSeconds: 3600, options: {} }), []);
  assert.equal(draftRuleLine({ type: "startup", format: "snake" }), null);
});

test("rules summary: a league that trades only its coming draft's picks names no pick horizon (X08)", () => {
  assert.deepEqual(pickRuleSentences({ trades: { pickSeasons: 2 } }, { leagueType: "redraft" }), []);
  assert.deepEqual(pickRuleSentences({ trades: { pickSeasons: 2 } }, { leagueType: "dynasty" }), ["Picks tradeable 2 seasons ahead"]);
  // Swap rights are the one condition a redraft league offers, so a list of only swap rights is its standard and names
  // nothing; a dynasty league with the same list has turned the other kinds off.
  assert.deepEqual(pickRuleSentences({ trades: { conditions: ["swap"] } }, { leagueType: "redraft" }), []);
  assert.deepEqual(pickRuleSentences({ trades: { conditions: ["swap"] } }, { leagueType: "dynasty" }), ["Pick conditions: swap rights"]);
});

const many = {
  ...base,
  scoring: { ...base.scoring, h2hMode: "most_categories" },
  roster: { slots: { ...SAVED_DEFAULT_SLOTS, TAXI: 2 }, customSlots: [{ key: "X1", label: "Flex", eligible: ["OF", "SP"], count: 1 }] },
  rules: { ipMinimum: 30, gamesCapPerSlot: 162, roster: { rookies: { min: 1, max: 4 }, minActive: { C: 1, SP: 3 }, minors: { ageMax: 25, affiliateCounts: false } } },
  trades: { pickSeasons: 5, conditions: ["finish"] },
  membership: { multiTeam: true },
  playoffs: { teams: 6, weeksPerRound: 1, toiletBowl: true, placement: "third" },
  divisions: { names: ["East", "West"], assignments: {} },
  cap: { enabled: true, capAmount: 260, capFloor: 150, capGrowth: { type: "percent", value: 5 }, bySeason: { "2028": 300 }, perTeam: { t1: -10 }, rollover: { enabled: true, maxAmount: 25 }, enforcement: { mode: "soft", luxuryTaxPct: 50, floorEnforced: true }, rookieToStandard: true, rookieConversion: { mode: "percent", value: 20 }, resign: { enabled: true, pct: 15 }, arbitration: { mode: "allocation" }, rookies: { enabled: true, years: 3, scale: [{ round: 1, salary: 12 }, { round: 2, salary: 6 }] }, tags: { transition: { enabled: true, topNAvg: 10, minRaisePct: 10 } }, faabRatio: 0.5 },
  legality: { enforcement: { roster_over: "block_moves", cap_over: "points_penalty" }, allowIllegal: true },
  dues: { amount: 50, perTeam: { t2: 75 } },
  prizes: { list: [{ id: "p1", name: "Champion", kind: "champion", amount: 300 }, { id: "p2", name: "Weekly High", kind: "weekly_high", pct: 10 }] },
};

test("rules summary: a league with many settings on names each one", () => {
  const lines = rulesSummary(many, { leagueType: "dynasty", teamCount: 12 });
  const by = (label: string) => lines.find((l) => l.label === label);
  assert.match(by("Scoring")!.detail, /Most categories wins the week/);
  assert.deepEqual(by("Roster"), { label: "Roster", value: "22 Starting and Bench Spots", detail: "9 hitters, 7 pitchers, 1 Flex, 5 bench, 2 IL, 5 minors, 2 taxi" });
  assert.equal(by("Lineup and Roster Rules")?.value, "1 to 4 Rookies");
  assert.match(by("Lineup and Roster Rules")!.detail, /1 C, 3 SP.*age 25 or under.*affiliate alone/);
  assert.equal(by("Innings Minimum")?.value, "30 Innings");
  assert.equal(by("Hitter Games Cap")?.value, "162 Games");
  assert.equal(by("Trade Review")?.detail, "A trade goes through as soon as every team in it accepts and takes effect the next day. Deadline Sat, Jul 31. Picks tradeable 5 seasons ahead. Pick conditions: finish upgrades");
  assert.equal(by("Multiple Teams per Manager")?.value, "On");
  assert.match(by("Playoffs")!.detail, /toilet bowl.*third-place game/);
  assert.deepEqual(by("Divisions"), { label: "Divisions", value: "2 Divisions", detail: "East, West" });
  // An old settings.cap reads as the keeper engine's cap: no growth, no season table, no contracts.
  assert.equal(by("Team Salary Cap")!.detail, "Luxury tax, 50% of the overage. Dropping a kept player costs 50% of his salary this season. Cap floor $150");
  assert.equal(by("Contracts"), undefined);
  assert.equal(by("Illegal Roster Enforcement")?.value, "Block Moves, Points Penalty");
  assert.match(by("Illegal Roster Enforcement")!.detail, /5 points per day.*go through/);
  assert.equal(by("Dues")?.detail, "1 team pays a different amount");
  assert.deepEqual(by("Prizes"), { label: "Prizes", value: "2 Prizes", detail: "Champion $300, Weekly High 10% of the pot" });
  for (const l of lines) { assert.ok(!/—/.test(l.value + l.detail), `no em-dash in ${l.label}`); assert.ok(!/\.\.\.|…/.test(l.value + l.detail), `no ellipsis in ${l.label}`); }
});

test("rules tab rows: the keeper cap and the draft in plain sentences", () => {
  const cap = capRuleRows(many, (id) => (id === "t1" ? "Team One" : id));
  assert.deepEqual(cap.map((r) => r.label), ["Team Salary Cap", "Over the Cap", "Dropping a Kept Player", "Minors Salary Counts", "Cap Floor", "Team Cap Change", "Unused Room Carries Over", "Cap Space in Trades", "Salary by Draft Round"]);
  assert.equal(cap.find((r) => r.label === "Team Cap Change")?.value, "Team One -$10, every season");
  assert.match(cap.find((r) => r.label === "Cap Floor")!.value, /cannot drop or trade away salary/);
  assert.match(cap.find((r) => r.label === "Over the Cap")!.value, /taxed 50%/);
  assert.match(cap.find((r) => r.label === "Salary by Draft Round")!.value, /FAAB bid times 0\.5, at least \$1/);
  assert.equal(cap.find((r) => r.label === "Unused Room Carries Over")?.value, "Up to $25 of unused room adds to next season's cap.");

  const d = { type: "startup", format: "snake", rounds: 25, pickClockSeconds: 4 * 3600, options: { order: "linear", roundClocks: [{ throughRound: 2, seconds: 8 * 3600 }], pauseDays: [6, 0] } };
  assert.deepEqual(draftRuleRows(d), [
    { label: "Draft Order", value: "Linear. Round one's order repeats every round." },
    { label: "Clock by Round", value: "Rounds 1 to 2: 8 hours; later rounds: 4 hours." },
    { label: "Days Off", value: "The clock does not run on Sunday and Saturday." },
  ]);
  assert.equal(draftRuleLine(d)?.value, "Linear order");
  assert.equal(draftRuleLine({ type: "startup", format: "auction", bidding: "sealed" })?.value, "Sealed-bid auction");
  assert.equal(draftRuleLine({ type: "reserve", format: "snake" })?.value, "MiLB draft");
  assert.equal(draftRuleLine({ type: "startup", format: "snake", mlbOnly: true })?.value, "MLB only");
  assert.match(draftRuleRows({ type: "startup", format: "snake", mlbOnly: true }).find((r) => r.label === "Draft Type")?.value ?? "", /left out; they go to the MiLB draft/);
  assert.equal(draftRuleRows({ type: "startup", format: "snake" }).some((r) => r.label === "Player Pool"), false, "a plain startup draft has no pool row");
});

test("rules summary: categories read by name, a built stat by its label and any catalog stat by its short name", () => {
  const s = { ...base, scoring: { format: "roto_5x5", categories: ["R", "CS_B", "K_P", "KPCT", "KMBB"], customCats: [{ key: "KMBB", label: "Strikeouts Minus Walks", formula: "K_P - BB_P", pitcher: true }] } };
  assert.equal(rulesSummary(s).find((l) => l.label === "Scoring")!.detail, "R, CS, K, K%, Strikeouts Minus Walks");
});

test("rules summary: a guillotine league's innings tile is its Innings Minimum per Week, never a stored minimum the engine ignores (W001)", () => {
  const roto = { ...base, scoring: { format: "roto_5x5", categories: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"] }, rules: { ipMinimum: 1000 } };
  const tile = (s: unknown) => rulesSummary(s, { leagueType: "redraft", teamCount: 12 }).find((l) => l.label === "Innings Minimum" || l.label === "Innings Minimum per Week");
  assert.deepEqual(tile({ ...roto, guillotine: { enabled: true } }), { label: "Innings Minimum per Week", value: "15 Innings", detail: "Per week of each period, before pitching rate categories count" });
  assert.equal(tile({ ...roto, guillotine: { enabled: true, ipPerWeek: 0 } }), undefined);
  assert.equal(tile({ ...roto, scoring: { format: "points", weights: { HR: 4 } }, guillotine: { enabled: true } }), undefined);
  // Outside a guillotine league the stored minimum stands where rate categories are scored.
  assert.equal(tile(roto)?.value, "1000 Innings");
  assert.equal(tile({ ...roto, scoring: { format: "points", weights: { HR: 4 } } }), undefined);
});

test("rules summary: a points league's Scoring tile counts only the stats that score (W009b)", () => {
  const detail = (weights: Record<string, number>) => rulesSummary({ ...base, scoring: { format: "h2h_points", weights } }).find((l) => l.label === "Scoring")?.detail;
  assert.equal(detail({ HR: 4, R: 1, SB: 0 }), "2 scored stats");
  assert.equal(detail({ HR: 4, R: 1 }), "2 scored stats");
  assert.equal(detail({ HR: 4, SB: 0 }), "1 scored stat");
});

test("rules summary: dues print with cents and separators (audit W078)", () => {
  assert.equal(rulesSummary({ ...base, dues: { amount: 25.5 } }).find((l) => l.label === "Dues")?.value, "$25.50 per Team");
  assert.equal(rulesSummary({ ...base, dues: { amount: 1000 } }).find((l) => l.label === "Dues")?.value, "$1,000 per Team");
});

test("rules summary: prizes and the salary cap print money with separators, as dues do (W078)", () => {
  const big = { ...many, cap: { ...many.cap, capAmount: 2500, capFloor: 1250 }, prizes: { list: [{ id: "p1", name: "Champion", kind: "champion", amount: 1250 }, { id: "p2", name: "Runner-Up", kind: "standings", place: 2, amount: 12.5 }] } };
  const lines = rulesSummary(big, { leagueType: "dynasty", teamCount: 12 });
  const by = (label: string) => lines.find((l) => l.label === label);
  assert.equal(by("Prizes")?.detail, "Champion $1,250, Runner-Up $12.50");
  assert.equal(by("Team Salary Cap")?.value, "$2,500 per Team");
  assert.match(by("Team Salary Cap")!.detail, /Cap floor \$1,250$/);
  // The Rules tab's cap rows print the same amounts.
  const cap = capRuleRows(big, (id) => id);
  assert.match(cap.find((r) => r.label === "Team Salary Cap")!.value, /^\$2,500 per team\./);
  assert.match(cap.find((r) => r.label === "Cap Floor")!.value, /^\$1,250\./);
});

test("rules summary: the playoff extras named are the ones the bracket plays, so a stored toilet bowl in a 4-of-4 bracket is left out", () => {
  const all4 = { ...base, playoffs: { teams: 4, weeksPerRound: 1, toiletBowl: true, placement: "third" } };
  const playoffs = rulesSummary(all4, { leagueType: "dynasty", teamCount: 4 }).find((l) => l.label === "Playoffs")!;
  assert.equal(playoffs.detail, "2 rounds, 1 week each. Plus a third-place game");
  assert.doesNotMatch(playoffs.detail, /toilet bowl/);
  // With 2 or more teams outside the bracket the toilet bowl is played and named.
  assert.match(rulesSummary(all4, { leagueType: "dynasty", teamCount: 6 }).find((l) => l.label === "Playoffs")!.detail, /Plus a toilet bowl for the teams that miss and a third-place game$/);
});

test("rules summary: the best ball rule in another league type reads as Auto-Set Best Lineup (W023)", () => {
  const pts = { ...base, scoring: { format: "h2h_points" }, rules: { bestBall: true } };
  const lineups = rulesSummary(pts, { leagueType: "dynasty", teamCount: 12 }).find((r) => r.label === "Lineups")!;
  // The tile values print in Title Case (rulesSummary), so the value reads as the switch's own name.
  assert.equal(lineups.value, "Auto-Set Best Lineup");
  assert.ok(!rulesSummary(pts, { leagueType: "dynasty", teamCount: 12 }).some((r) => /^Best Ball$/i.test(r.value)));
});

test("rules summary: divisions show only where head-to-head standings use them (W010)", () => {
  const roto = { ...base, scoring: { format: "roto_5x5", categories: base.scoring.categories }, playoffs: { teams: 0 }, divisions: { names: ["East", "West"], assignments: {} } };
  assert.equal(rulesSummary(roto, { leagueType: "dynasty", teamCount: 12 }).find((l) => l.label === "Divisions"), undefined);
  const points = { ...roto, scoring: { format: "points", weights: { HR: 4 } } };
  assert.equal(rulesSummary(points, { leagueType: "dynasty", teamCount: 12 }).find((l) => l.label === "Divisions"), undefined);
  const h2h = { ...base, divisions: { names: ["East", "West"], assignments: {} } };
  assert.equal(rulesSummary(h2h, { leagueType: "dynasty", teamCount: 12 }).find((l) => l.label === "Divisions")?.detail, "East, West");
});

test("rules summary: the Waivers tile prints the FAAB budget with separators", () => {
  const waivers = (budget: number) => rulesSummary({ ...base, faab: { budget } }, { leagueType: "dynasty", teamCount: 12 }).find((l) => l.label === "Waiver Mode")?.value;
  assert.equal(waivers(1000), "FAAB, $1,000");
  assert.equal(waivers(100), "FAAB, $100");
});

test("rules summary: a best ball league's Season has no trade deadline; other leagues keep it (W018)", async () => {
  const { withBestBallLeague } = await import("./bestBallLeague");
  const { DEFAULT_SEASON_PLAN } = await import("./seasonPlan");
  const season = { schedule: { plan: DEFAULT_SEASON_PLAN }, calendar: { openingDay: "2027-03-25", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06", seasonEnd: "2027-09-26" } };
  const bb = withBestBallLeague({ ...base, ...season, scoring: { format: "points" } });
  const row = rulesSummary(bb, { leagueType: "redraft", teamCount: 12 }).find((r) => r.label === "Season Calendar");
  assert.ok(row, "the Season row");
  assert.doesNotMatch(row.detail, /trade deadline/i);
  const dyn = rulesSummary({ ...base, ...season }, { leagueType: "dynasty", teamCount: 12 }).find((r) => r.label === "Season Calendar");
  assert.match(dyn?.detail ?? "", /trade deadline/i);
});

test("rules summary: the League Type line names the picked type, never Redraft for a guillotine or best ball league (W087 B1)", () => {
  const type = (s: unknown, leagueType?: string) => rulesSummary(s, { leagueType, teamCount: 12 }).find((l) => l.label === "League Type")?.value;
  assert.equal(type(base, "keeper"), "Keeper");
  assert.equal(type({ ...base, guillotine: { enabled: true } }, "redraft"), "Guillotine");
  assert.equal(type({ ...base, bestBallLeague: { enabled: true } }, "redraft"), "Best Ball");
  assert.equal(type(base), undefined, "no type passed, no line");
});

test("rules summary: a scoring period off the Monday week is a rule, and the Season line words the plan for it (Nov 17 2026)", async () => {
  const { DEFAULT_SEASON_PLAN } = await import("./seasonPlan");
  const period = (schedule: object) => rulesSummary({ ...base, schedule }, { leagueType: "dynasty", teamCount: 12 }).find((l) => l.label === "Scoring Period")?.value;
  assert.equal(period({}), undefined, "the Monday week is the standard, so it is not a line");
  assert.equal(period({ period: { kind: "weekly", startDay: 1 } }), undefined);
  assert.equal(period({ period: { kind: "weekly", startDay: 4 } }), "Weekly, Thursday to Wednesday");
  assert.equal(period({ period: { kind: "semiweekly", startDay: 1, splitDay: 5 } }), "Semi-Weekly, Mon-Thu and Fri-Sun");
  assert.equal(period({ period: { kind: "daily" } }), "Daily");
  // Roto has no matchups, so no period line.
  assert.equal(rulesSummary({ ...base, scoring: { format: "roto_5x5", categories: ["HR"] }, schedule: { period: { kind: "daily" } } }).find((l) => l.label === "Scoring Period"), undefined);
  const calendar = { openingDay: "2027-03-25", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06", seasonEnd: "2027-09-26" };
  const season = (p: unknown) => rulesSummary({ ...base, calendar, schedule: { plan: DEFAULT_SEASON_PLAN, ...(p ? { period: p } : {}) } }, { leagueType: "dynasty", teamCount: 12 }).find((l) => l.label === "Season Calendar")!.detail;
  assert.equal(season(null), "The opening days join the first full week. The All-Star break joins the week after. The season plays through the last game. The trade deadline is 3 weeks before the playoffs");
  assert.equal(season({ kind: "daily" }), "No matchups on the All-Star break days. The season plays through the last game. The trade deadline is 3 weeks before the playoffs");
  assert.equal(season({ kind: "biweekly", startDay: 1 }), "The opening days join the first full scoring period. The season plays through the last game. The trade deadline is 3 weeks before the playoffs");
});

test("contracts audit CO15 (Nov 21 2026): a contract league's cap rows are the contract rules, not the keeper cap's", () => {
  const s = { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260, dropPct: 50, minorsPct: 25 }, contracts: { enabled: true, maxYears: 3, cutPenaltyPct: 100 } } };
  const rows = capRuleRows(s, (id) => id);
  assert.deepEqual(rows.map((r) => r.label), ["Team Salary Cap", "Over the Cap", "Cutting a Player", "Minors Salary Counts", "Cap Space in Trades", "How Salaries Are Set"]);
  const text = JSON.stringify(rows);
  assert.ok(!/50%|Dropping a Kept Player|snake round|FAAB bid/.test(text), text);
  assert.match(rows.find((r) => r.label === "Cutting a Player")!.value, /100% of his salary for each season left/);
  assert.match(rows.find((r) => r.label === "Minors Salary Counts")!.value, /rookie deal counts nothing/);
  const tile = rulesSummary(s, { leagueType: "dynasty", teamCount: 12 }).find((r) => r.label === "Team Salary Cap");
  assert.ok(tile && /100% of his salary for each season left/.test(tile.detail ?? "") && !/kept player/.test(tile.detail ?? ""), JSON.stringify(tile));
});

test("LU9: the Playoffs line of a weekly league with two-week rounds says each week locks on its own", () => {
  const playoffs = (rules: Record<string, unknown>, weeksPerRound: number) => rulesSummary({ ...base, rules, playoffs: { teams: 4, weeksPerRound } }).find((r) => r.label === "Playoffs")!.detail;
  const weekly = { lineups: { cadence: "weekly", lock: "first_pitch" } };
  assert.equal(playoffs(weekly, 2), "2 rounds, 2 weeks each. A round longer than a week runs like back-to-back weeks: the lineup locks again at the start of each week, and adds, drops and trades made during a week land the next week. The round's score is all its weeks added together");
  assert.equal(playoffs(weekly, 1), "2 rounds, 1 week each");
  assert.equal(playoffs({ lineups: { cadence: "daily", lock: "first_pitch" } }, 2), "2 rounds, 2 weeks each");
});

// Dec 9 2026: a category prize read "The season leader in KPCT".
test("a category prize's words name the stat by the league's label, never its key", () => {
  const sctx = scoringContext({ customCats: [{ key: "R_RBI", label: "Runs Plus RBI", formula: "R + RBI", pitcher: false }] });
  const prize = (stat: string) => ({ id: stat, name: stat, kind: "season_stat", stat, amount: 10 } as Prize);
  assert.equal(prizeText(prize("KPCT"), sctx).who, "The season leader in K%");
  assert.equal(prizeText(prize("OAVG"), sctx).who, "The season leader in BAA");
  assert.equal(prizeText(prize("R_RBI"), sctx).who, "The season leader in Runs Plus RBI");
  assert.equal(prizeText(prize("HR")).who, "The season leader in HR");
});
