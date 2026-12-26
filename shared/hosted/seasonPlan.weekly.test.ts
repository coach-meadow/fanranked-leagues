/**
 * A planned league's scoring period, part 1: a league that stores no scoring period builds, to the byte,
 * the plan it built before the period became one of the plan's inputs. The other periods are in seasonPlan.period.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { applySeasonPlan, buildSeasonPlan, seasonMonths, seasonPlanLine, seasonPlanProblem, seasonPlanSentences, seasonPlanText, type SeasonPlanOptions } from "./seasonPlan";

// ── The Monday week, before and after ────────────────────────────────────────

const PLAN_KEYS = ["frame", "options", "regular", "playoffs", "start", "end", "tradeDeadline", "playoffsStart", "unscored", "allStarSkipped", "windows", "calendar", "missingRounds"] as const;
const TEXT_KEYS = ["startNote", "skipLabel", "openingDays", "openingDaysTitle", "combineLabel", "allStarNote", "endNote", "skipEndLabel", "startLine", "allStarLine", "endLine", "warning"] as const;
const SUMMARY_KEYS = ["regularWeeks", "regularSpan", "playoffWeeks", "playoffSpan", "deadline"] as const;
const pick = (o: any, keys: readonly string[]) => keys.map((k) => o[k] ?? null);

/**
 * One hash over the plans a league without a scoring period builds: every special-week choice in 2026 and 2027 and in
 * a year MLB has not published (2028, whose estimated last game is a Thursday), with and without a bracket, in a
 * roto league and for a league set up mid-season. It covers the weeks, the playoff rounds, the trade deadline, the
 * calendar dates, the problems, the Season step's words, the month grids, the summary line, the rule sentences and
 * the settings a plan writes. Only the fields the plan had before the scoring period are hashed.
 */
function weeklyPlanFingerprint(extra: { period?: unknown } = {}): string {
  const h = createHash("sha256");
  const starts: Partial<SeasonPlanOptions>[] = [{ start: "opening" }, { start: "skip" }, { start: "custom", startDate: "04-07" }, { start: "custom", startDate: "04-12" }];
  const ends: Partial<SeasonPlanOptions>[] = [{ end: "last" }, { end: "skip" }, { end: "custom", endDate: "09-08" }, { end: "custom", endDate: "09-12" }];
  const brackets = [{ teams: 0 }, { teams: 2 }, { teams: 4 }, { teams: 6 }, { teams: 8 }, { teams: 4, weeksPerRound: 2 }, { teams: 6, weeksPerRound: 1, roundWeeks: [1, 1, 2] }, { teams: 8, weeksPerRound: 3 }];
  for (const year of [2026, 2027, 2028]) {
    const dated = (o: Partial<SeasonPlanOptions>) => ({ ...o, ...(o.startDate ? { startDate: `${year}-${o.startDate}` } : {}), ...(o.endDate ? { endDate: `${year}-${o.endDate}` } : {}) });
    let n = 0;
    for (const s of starts) for (const openingDays of ["combine", "own"] as const) for (const allStar of ["after", "before", "own", "skip"] as const) for (const e of ends) {
      const options = { ...dated(s), openingDays, allStar, ...dated(e), deadlineWeeks: (n++ % 4) + 1 } as SeasonPlanOptions;
      for (const p of brackets) {
        const plan = buildSeasonPlan(options, p, year, { h2h: true, ...extra });
        h.update(JSON.stringify(pick(plan, PLAN_KEYS)));
        if (p.teams !== 6) continue;
        h.update(String(seasonPlanProblem(options, p, year, { h2h: true, ...extra })));
        h.update(JSON.stringify(pick(buildSeasonPlan(options, p, year, { h2h: true, from: `${year}-05-20`, ...extra }), PLAN_KEYS)));
        h.update(JSON.stringify(pick(buildSeasonPlan(options, p, year, { h2h: false, ...extra }), PLAN_KEYS)));
        if (p.roundWeeks) continue;
        const text = seasonPlanText(plan);
        h.update(JSON.stringify([pick(text, TEXT_KEYS), pick(text.summary, SUMMARY_KEYS)]));
        h.update(seasonPlanLine(plan));
        h.update(seasonPlanSentences(options, { h2h: true, playoffs: true, ...extra }).join("|"));
        const applied = applySeasonPlan({ schedule: { plan: options, divisionWeeks: 2, ...extra }, playoffs: p, scoring: { format: "h2h_categories" }, calendar: { draftDay: `${year}-03-01` } }, year);
        const { period: _period, ...schedule } = (applied && "sections" in applied ? applied.sections.schedule : {}) as Record<string, unknown>;
        h.update(JSON.stringify(applied && "sections" in applied ? [{ ...applied.sections, schedule }, applied.plan.windows] : applied));
        if (e.end === "last" && openingDays === "combine") h.update(JSON.stringify(seasonMonths(plan)));
      }
    }
  }
  return h.digest("hex");
}

/**
 * The fingerprint of the builder on main before this change (e3475e97), from this same function. Re-pinned Dec 26 2026
 * when 2027's Opening Day in MLB_SEASON_DATES moved from Mar 25 to MLB's Mar 24: the builder did not change, and with the
 * old row the old fingerprint (4b5b4dcf...) still matched.
 */
const WEEKLY_BEFORE = "4976e11e302a0941bfd939ff8c9a043c06f3fd88668cb38b936fd5511eb1c273";

test("a league with no scoring period stored builds the plan it always built", () => {
  assert.equal(weeklyPlanFingerprint(), WEEKLY_BEFORE);
});
