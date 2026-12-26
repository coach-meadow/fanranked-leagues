/**
 * The Scoring Caps row in the matchups that are not a week long. The
 * row read "10 pitcher starts count per matchup." while the scorer counts 16 in the league's 11-day opening week and 20
 * over its joined All-Star break.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleBook, ruleNumbers } from "./rulesBook";

const PLAN = { start: "opening", openingDays: "combine", allStar: "after", end: "skip", deadlineWeeks: 4 };
const settings = (over: Record<string, unknown> = {}) => ({ scoring: { format: "h2h_points", weights: { HR: 4 } }, schedule: { plan: PLAN, period: { kind: "weekly", startDay: 1 } }, playoffs: { teams: 6, weeksPerRound: 1 }, rules: { startsMax: 10 }, ...over });
const input = (s: Record<string, unknown>, today = "2026-12-05") => ({ league: { kind: "dynasty", leagueType: "keeper", seasonYear: 2027, state: "setup", settings: s, calendar: (s as any).calendar }, franchises: [], isCommissioner: false, today, draft: null } as any);
const caps = (s: Record<string, unknown>, today?: string) => ruleBook(input(s, today)).scoring.rows.find((r) => r.label === "Scoring Caps")?.full ?? null;

test("a planned league's caps row names the matchups that scale, with the scorer's numbers", () => {
  assert.equal(caps(settings()), "10 pitcher starts count per matchup. A longer or shorter matchup gets them in proportion to its days: Week 1 (12 days) 17 starts, Week 16 (14 days) 20 starts.");
  // An innings cap scales with it.
  assert.equal(caps(settings({ rules: { startsMax: 10, ipMax: 70 } })), "10 pitcher starts count per matchup. 70 innings count per matchup. A longer or shorter matchup gets them in proportion to its days: Week 1 (12 days) 17 starts and 120 innings, Week 16 (14 days) 20 starts and 140 innings.");
  // The app's rule numbers print the same sentence.
  assert.equal(ruleNumbers(input(settings())).caps.line, caps(settings()));
});

test("with no plan, or once the season is on, the row says only that the caps scale; a season-long cap says nothing of it", () => {
  const general = "10 pitcher starts count per matchup. A longer or shorter matchup gets them in proportion to its days.";
  assert.equal(caps(settings({ schedule: {} })), general);
  assert.equal(caps(settings(), "2027-05-01"), general);
  // Every matchup a plain week (the opening days skipped, the All-Star week its own): nothing to add.
  assert.equal(caps(settings({ schedule: { plan: { ...PLAN, start: "skip", allStar: "own" } } })), "10 pitcher starts count per matchup.");
  assert.equal(caps(settings({ scoring: { format: "points", weights: { HR: 4 } } })), "10 pitcher starts count per season.");
  assert.equal(caps(settings({ rules: {} })), null);
});
