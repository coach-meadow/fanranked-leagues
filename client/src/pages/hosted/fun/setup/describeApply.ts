/**
 * Describe Your League: the answers read out of a commissioner's description, written into the setup
 * wizard the way each step's own controls write them (one settle per answer, in step order, so a new league type or
 * team count brings its own standard draft, roster and bracket first and a stated answer then lands on top). An answer
 * the league cannot take (a team count outside the range, playoffs in a rotisserie league) is skipped, never forced.
 * Every answer is a row of its step, so each shows there and on the League Sheet, marked where it is off the standard.
 */
import { LEAGUE_TYPES, SCORING_LABEL, ROSTER_PRESETS, WAIVER_PRESETS, TRADE_PRESETS, DRAFT_PLANS, categoryLabel, isH2h, rosterPresetFor } from "@shared/hosted/setup";
import { MAX_WEEKS_PER_ROUND } from "@shared/hosted/scoringPeriods";
import { FAAB_BUDGET_MAX } from "@shared/hosted/waivers";
import { isPointsFormat } from "@shared/hosted/scoringFormats";
import { playoffTeamChoices } from "@shared/hosted/standings";
import { resizePlayoffs } from "@shared/hosted/seasonPlan";
import { withoutTemplate } from "@shared/hosted/keeperTemplates";
import { fmtMoney } from "@shared/hosted/money";
import type { DescribedSetup } from "@shared/hosted/setupDescribe";
import { settle, scoringForFormat, wizardTeamCountChoices, stepsFor, wizardContracts, wizardDraftOff, STEP_LABEL, type StepKey, type WizardState } from "./wizardState";

/** One answer filled in, for the list the commissioner checks. */
export interface FilledAnswer { step: StepKey; label: string; value: string }

export interface DescribeResult {
  state: WizardState;
  filled: FilledAnswer[];
  /** Answers the description gave that this league could not take, in words. */
  skipped: string[];
}

const labelOf = <T extends { key: string; label: string }>(list: readonly T[], key: string) => list.find((x) => x.key === key)?.label ?? key;

export function applyDescribedSetup(start: WizardState, d: DescribedSetup, today?: string): DescribeResult {
  let s = start;
  const filled: FilledAnswer[] = [];
  const skipped: string[] = [];
  const put = (patch: Partial<WizardState>) => { s = settle(s, { ...s, ...patch }, today); };
  const note = (step: StepKey, label: string, value: string) => filled.push({ step, label, value });

  if (d.name) { put({ name: d.name }); note("basics", "League Name", d.name); }
  if (d.leagueType) { put({ leagueType: d.leagueType }); note("basics", "League Type", labelOf(LEAGUE_TYPES, d.leagueType)); }
  if (d.teamCount != null) {
    const choices = wizardTeamCountChoices(s, today);
    if (choices.includes(d.teamCount)) { put({ teamCount: d.teamCount }); note("basics", "Teams", String(d.teamCount)); }
    else skipped.push(`${d.teamCount} teams: a ${labelOf(LEAGUE_TYPES, s.leagueType)} league takes ${Math.min(...choices)} to ${Math.max(...choices)}`);
  }
  if (d.scoringFormat) {
    put({ scoring: scoringForFormat(s, d.scoringFormat) });
    if (s.scoring.format === d.scoringFormat) note("scoring", "Scoring Format", SCORING_LABEL[d.scoringFormat]);
    else skipped.push(`${SCORING_LABEL[d.scoringFormat]}: a ${labelOf(LEAGUE_TYPES, s.leagueType)} league does not use it`);
  }
  if (d.categories.length && !isPointsFormat(s.scoring.format)) {
    put({ scoring: { ...s.scoring, categories: d.categories } });
    note("scoring", "Categories", d.categories.map((c) => categoryLabel(c)).join(", "));
  }
  if (d.h2hMode && s.scoring.format === "h2h_categories") {
    put({ scoring: { ...s.scoring, h2hMode: d.h2hMode } });
    note("scoring", "Head-to-Head Record", d.h2hMode === "each_category" ? "Each category is a win or loss" : "Most categories wins the week");
  }
  if (d.rosterPreset) {
    // The league type's own version of the shape: the FanRanked Default keeps a dynasty or keeper league's
    // minors spots. A shape the type does not offer (Deep Dynasty in a guillotine league) is skipped.
    const p = rosterPresetFor(s.leagueType, d.rosterPreset);
    if (p) { put({ rosterPreset: p.key, slots: { ...p.slots } }); note("rosters", "Roster Shape", p.label); }
    else skipped.push(`${labelOf(ROSTER_PRESETS, d.rosterPreset)} roster: a ${labelOf(LEAGUE_TYPES, s.leagueType)} league does not offer it`);
  }
  if (d.slots.length) {
    // The whole lineup described replaces the roster; a few spots named change only those.
    const slots: Record<string, number> = d.rosterComplete ? {} : { ...s.slots };
    for (const { slot, count } of d.slots) { if (count > 0) slots[slot] = count; else delete slots[slot]; }
    put({ rosterPreset: "custom", slots });
    note("rosters", "Roster Spots", d.slots.map(({ slot, count }) => `${slot} ${count}`).join(", "));
  }
  const hasTransactions = stepsFor(s).includes("freeagents");
  if (d.waiverMode) {
    if (hasTransactions) { put({ waiverPreset: d.waiverMode }); note("freeagents", "Waiver Mode", d.waiverMode === "faab" ? "FAAB" : labelOf(WAIVER_PRESETS, d.waiverMode)); }
    else skipped.push(`${labelOf(WAIVER_PRESETS, d.waiverMode)} waivers: a ${labelOf(LEAGUE_TYPES, s.leagueType)} league has no adds`);
  }
  if (d.faabBudget != null && hasTransactions && s.waiverPreset === "faab") {
    // A contract league bids from cap room and has no waiver budget (waivers.bidLimitOf), so a stated one is not taken.
    if (wizardContracts(s)) skipped.push(`${fmtMoney(d.faabBudget)} FAAB budget: a ${labelOf(LEAGUE_TYPES, s.leagueType)} league's waiver bids come out of cap room`);
    else if (d.faabBudget > FAAB_BUDGET_MAX) skipped.push(`${fmtMoney(d.faabBudget)} FAAB budget: a league's budget goes up to ${fmtMoney(FAAB_BUDGET_MAX)}`);
    else { put({ faab: d.faabBudget }); note("freeagents", "FAAB Budget", fmtMoney(d.faabBudget)); }
  }
  if (d.tradeReview) {
    if (hasTransactions) { put({ tradePreset: d.tradeReview }); note("trades", "Trade Review", labelOf(TRADE_PRESETS, d.tradeReview)); }
    else skipped.push(`trade review: a ${labelOf(LEAGUE_TYPES, s.leagueType)} league has no trades`);
  }
  if (d.draftPlan) {
    // A plan the league cannot draft by (a contract league's snake drafts, wizardDraftOff) is skipped with the reason.
    const off = wizardDraftOff(s, d.draftPlan);
    if (off) skipped.push(`${labelOf(DRAFT_PLANS, d.draftPlan)} draft: ${off.charAt(0).toLowerCase()}${off.slice(1).replace(/\.$/, "")}`);
    else { put({ draft: { ...s.draft, key: d.draftPlan } }); note("draft", "Draft Plan", labelOf(DRAFT_PLANS, d.draftPlan)); }
  }
  if (d.keepersPerTeam != null) {
    if (s.leagueType === "keeper") { put({ keeperSettings: withoutTemplate({ ...s.keeperSettings, count: d.keepersPerTeam }) }); note("keepers", "Keepers per Team", String(d.keepersPerTeam)); }
    else skipped.push(`${d.keepersPerTeam} keepers per team: only a Keeper league sets a count`);
  }
  if (d.playoffTeams != null) {
    if (isH2h(s.scoring.format) && playoffTeamChoices(s.teamCount).includes(d.playoffTeams)) { put({ playoffs: resizePlayoffs(s.playoffs, d.playoffTeams) }); note("season", "Playoff Teams", String(d.playoffTeams)); }
    else skipped.push(isH2h(s.scoring.format) ? `${d.playoffTeams} playoff teams: this bracket takes ${playoffTeamChoices(s.teamCount).join(", ")}` : `playoffs: a ${SCORING_LABEL[s.scoring.format]} league's standings decide the champion`);
  }
  if (d.weeksPerRound != null && isH2h(s.scoring.format) && s.playoffs.teams > 0) {
    if (d.weeksPerRound > MAX_WEEKS_PER_ROUND) skipped.push(`${d.weeksPerRound} weeks per playoff round: a round lasts up to ${MAX_WEEKS_PER_ROUND} weeks`);
    else { put({ playoffs: { ...s.playoffs, weeksPerRound: d.weeksPerRound } }); note("season", "Weeks per Playoff Round", String(d.weeksPerRound)); }
  }
  if (d.duesPerTeam != null && d.duesPerTeam > 0) { put({ duesAmount: d.duesPerTeam }); note("money", "Dues per Team", fmtMoney(d.duesPerTeam)); }
  return { state: s, filled, skipped };
}

/** "Basics", "Scoring": the step a filled answer sits on. */
export const filledStepName = (a: FilledAnswer) => STEP_LABEL[a.step];
