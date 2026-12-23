/**
 * A league the commissioner runs, as setup wizard answers. The Copy door reads the league
 * (GET /fun/copy-source, server/hosted/copySource.ts) and opens the wizard on what this returns, so every step shows
 * the league's own answer and Create makes the new league the way any wizard league is made. Each answer is read back
 * from the settings section the wizard writes it to (setupPayload in wizardState.ts); an answer the league never
 * stored stays on the wizard's standard. The draft's style comes from the league's latest startup draft. Pure.
 */
import {
  WAIVER_PRESETS,
  TRADE_PRESETS,
  SCORING_PRESETS,
  scoringPresetsForType,
  formatsForLeagueType,
  rosterPresetOf,
  rosterPresetsFor,
  standardRosterSlots,
  rosterDeadlineOf,
  defaultDraftPlan,
  defaultAuctionBudget,
  defaultPlayoffs,
  waiverPresetPostDropDays,
  isH2h,
  minorsRoundsOf,
  type DraftPlan,
  type LeagueTypeChoice,
  type MinorsDraftPlan,
  type PlayoffsSection,
  type ScoringSection,
  type TradePresetKey,
  type WaiverPresetKey,
} from "@shared/hosted/setup";
import { resolvePeriod } from "@shared/hosted/scoringPeriods";
import { leagueTypeChoiceOf } from "@shared/hosted/leagueType";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { isPointsFormat } from "@shared/hosted/scoringFormats";
import { resolvePool, resolveCopies } from "@shared/hosted/playerPool";
import { resolveWaiverSettings, FAAB_BUDGET_DEFAULT } from "@shared/hosted/waivers";
import { resolveFaabByFinish } from "@shared/hosted/faabByFinish";
import { STANDARD_REVIEW_HOURS, DEFAULT_REVIEW_POLICY, DEFAULT_OFFER_EXPIRY_HOURS } from "@shared/hosted/transactions";
import { resolveSeasonPlan } from "@shared/hosted/seasonPlan";
import { resolveTiebreakers, tiebreakersToSave } from "@shared/hosted/standings";
import { resolvePayouts } from "@shared/hosted/payouts";
import { duesCollection } from "@shared/hosted/duesCollection";
import { placementModeOf } from "@shared/hosted/bracket";
import { reversalRoundOf, autopilotChoiceOf, minorsSpotCount, type DraftOptions } from "@shared/hosted/draftMath";
import { ET_ZONE, etToday, minutesToHhmm } from "@shared/hosted/etTime";
import { reserveRosterOf } from "@shared/hosted/rosterSlots";
import { initialState, settle, stepsFor, standardWizardKeepers, keepsPlayers, withAdvancedWaivers, type WizardAdvanced, type WizardState } from "./wizardState";

/** A draft as GET /fun/copy-source sends it (server/hosted/copySource.ts CopySourceDraft). */
export interface CopySourceDraft {
  type: string; mode: string; format: "snake" | "auction"; rounds: number; pickClockSeconds: number;
  pauseStartMinutes: number | null; pauseEndMinutes: number | null; timezone: string | null; thirdRoundReversal: boolean;
  options: DraftOptions; auction: Record<string, any> | null; mlbOnly: boolean;
}
/** What GET /fun/copy-source sends (server/hosted/copySource.ts CopySource). */
export interface CopySource {
  league: { id: string; name: string; leagueType: string; kind: string; teamCount: number; seasonYear: number };
  settings: Record<string, any>;
  teams: { name: string; commissioner: boolean }[];
  draft: CopySourceDraft | null;
  minorsDraft: CopySourceDraft | null;
}
/** The Copy door's own answers: the new league's name and season, and whether the teams keep their names. */
export interface CopyChoices { name: string; seasonYear: number; withTeams: boolean }

const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});
const num = (v: unknown): number | undefined => (v != null && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** The type the league was made as: Guillotine and Best Ball from their flags, and Contract for a dynasty league on contracts. */
export function copiedLeagueType(src: Pick<CopySource, "league" | "settings">): LeagueTypeChoice {
  const t = leagueTypeChoiceOf({ leagueType: src.league.leagueType, settings: src.settings });
  return t === "dynasty" && contractModeOn(src.settings) ? "contract" : t;
}

/** The league's scoring, with a format its type cannot use turned into the type's standard and missing lists filled from the format's card. */
function scoringOf(t: LeagueTypeChoice, sc: Record<string, any>): ScoringSection {
  const format = formatsForLeagueType(t).includes(sc.format) ? sc.format : formatsForLeagueType(t)[0];
  const card = (scoringPresetsForType(t).find((p) => p.key === format) ?? SCORING_PRESETS.find((p) => p.key === format))!.scoring;
  const out: ScoringSection = { format };
  if (isPointsFormat(format)) out.weights = { ...(Object.keys(obj(sc.weights)).length && format === sc.format ? sc.weights : card.weights ?? {}) };
  else {
    out.categories = [...(Array.isArray(sc.categories) && sc.categories.length && format === sc.format ? sc.categories : card.categories ?? [])];
    if (format === "h2h_categories") out.h2hMode = sc.h2hMode ?? card.h2hMode ?? "each_category";
  }
  if (Array.isArray(sc.customCats) && sc.customCats.length) out.customCats = sc.customCats.map((c: any) => ({ ...c }));
  if (Array.isArray(sc.lowerIsBetter)) out.lowerIsBetter = [...sc.lowerIsBetter];
  if (isPointsFormat(format) && num(sc.minGamePoints) != null) out.minGamePoints = Number(sc.minGamePoints);
  return out;
}

/** A MiLB draft's style as the Draft step holds it, or null when it is the one the plan reads with nothing set. */
function minorsPlanFrom(m: CopySourceDraft): MinorsDraftPlan {
  if (m.format === "auction") return { key: "auction", ...(num(m.auction?.budget) != null ? { budget: Number(m.auction!.budget) } : {}), ...(num(m.auction?.minBid) != null ? { minBid: Number(m.auction!.minBid) } : {}) };
  return m.mode === "slow" ? { key: "slow_snake", clockHours: Math.max(1, Math.round(m.pickClockSeconds / 3600)) } : { key: "live_snake", clockMinutes: Math.max(1, Math.round(m.pickClockSeconds / 60)) };
}

/**
 * The Draft step's plan from the league's latest startup draft: its type, rounds, clocks, pause, options and auction
 * rules. No draft: rosters entered by hand where the league said so, else Decide Later. The start time never carries
 * (a copy schedules its own draft), and the order is drawn at random, the wizard's standard.
 */
export function draftPlanFrom(t: LeagueTypeChoice, slots: Record<string, number>, teamCount: number, rosters: unknown, d: CopySourceDraft | null, m: CopySourceDraft | null): { draft: DraftPlan; budgetSet: boolean } {
  const base: DraftPlan = { ...defaultDraftPlan(t, slots, teamCount), budget: defaultAuctionBudget(teamCount) };
  if (!d) return { draft: { ...base, key: rosters === "manual" ? "manual" : "later" }, budgetSet: false };
  const o = d.options ?? {};
  const plan: DraftPlan = { ...base, rounds: d.rounds > 0 ? d.rounds : base.rounds, splitMinors: d.mlbOnly };
  // Eastern is every draft's zone unless one was picked, so only another zone is kept as a choice.
  if (d.timezone && d.timezone !== ET_ZONE) plan.timezone = d.timezone;
  if (d.format === "auction") {
    const a = obj(d.auction);
    plan.key = "auction";
    if (d.mode === "offline") plan.inPerson = true;
    if (num(a.budget) != null) plan.budget = Number(a.budget);
    if (num(a.minBid) != null) plan.minBid = Number(a.minBid);
    if (num(a.nominationClockSeconds) != null) plan.nominationClockSeconds = Number(a.nominationClockSeconds);
    if (num(a.bidClockSeconds) != null) plan.bidClockSeconds = Number(a.bidClockSeconds);
    if (num(a.bidTopUpSeconds) != null) plan.bidTopUpSeconds = Number(a.bidTopUpSeconds);
    // Every auction saved before Dec 1 2026 stored "proxy" as the old standard, not a choice, so a copy takes only
    // sealed and otherwise starts on the new standard, open bidding.
    if (a.bidding === "sealed") plan.bidding = "sealed";
    if (num(a.increment) != null && Number(a.increment) > 0) plan.increment = Number(a.increment);
  } else {
    const slow = d.mode === "slow";
    plan.key = slow ? "slow_snake" : "live_snake";
    if (slow) plan.clockHours = Math.max(1, Math.round(d.pickClockSeconds / 3600));
    else plan.clockMinutes = Math.max(1, Math.round(d.pickClockSeconds / 60));
    if (o.order === "linear") plan.order = "linear";
    plan.reversalRound = reversalRoundOf({ thirdRoundReversal: d.thirdRoundReversal, options: o });
    const rc = Array.isArray(o.roundClocks) ? o.roundClocks[0] : null;
    if (rc && num(rc.throughRound) != null && num(rc.seconds) != null) plan.roundClock = { throughRound: Number(rc.throughRound), clock: Math.max(1, Math.round(Number(rc.seconds) / (slow ? 3600 : 60))) };
    if (Array.isArray(o.pauseDays) && o.pauseDays.length) plan.daysOff = [...o.pauseDays];
    if (o.skipOnExpiry) plan.skipOnExpiry = true;
    if (o.equalRosters) plan.equalRosters = true;
    const autopilot = autopilotChoiceOf({ options: o });
    if (autopilot !== "standard") plan.autopilot = autopilot;
    if (o.pickForAbsent) plan.pickForAbsent = true;
  }
  // The overnight pause is a slow draft's: the startup draft's when it runs slow, else a slow MiLB draft's beside it. With
  // neither, it stays on the standard, which no live draft reads.
  const slowOne = d.mode === "slow" ? d : m && d.mlbOnly && m.mode === "slow" ? m : null;
  if (slowOne) {
    plan.overnight = slowOne.pauseStartMinutes != null && slowOne.pauseEndMinutes != null;
    if (plan.overnight) { plan.pauseFrom = minutesToHhmm(slowOne.pauseStartMinutes!); plan.pauseTo = minutesToHhmm(slowOne.pauseEndMinutes!); }
  }
  if (m && d.mlbOnly) {
    plan.minors = minorsPlanFrom(m);
    const spots = minorsSpotCount({ roster: { slots } });
    if (m.rounds > 0 && m.rounds !== minorsRoundsOf({ minorsRounds: null }, spots)) plan.minorsRounds = m.rounds;
  }
  return { draft: plan, budgetSet: plan.budget !== defaultAuctionBudget(teamCount) };
}

/** The bracket the league plays, its shape only (seeds, champions and places stay with the old league), or no bracket. */
function playoffsFrom(p: Record<string, any>, teamCount: number, format: ScoringSection["format"]): PlayoffsSection {
  const std = defaultPlayoffs(teamCount, format);
  if (!p || num(p.teams) == null) return std;
  return {
    teams: Number(p.teams), weeksPerRound: num(p.weeksPerRound) ?? std.weeksPerRound,
    reseed: typeof p.reseed === "boolean" ? p.reseed : std.reseed, consolation: typeof p.consolation === "boolean" ? p.consolation : std.consolation,
    divisionWinnersFirst: typeof p.divisionWinnersFirst === "boolean" ? p.divisionWinnersFirst : std.divisionWinnersFirst,
    ...(Array.isArray(p.roundWeeks) && p.roundWeeks.length ? { roundWeeks: p.roundWeeks.map(Number) } : {}),
  };
}

/**
 * The wizard's answers for a copy of `src`. `choices` names the new league, picks its season (dates the league chose
 * move with it, as a season change on Basics moves them) and says whether the other teams keep their names; the
 * commissioner's own team keeps its name either way. Every step counts as seen, so any step can be opened from the list.
 */
export function wizardFromLeague(src: CopySource, choices: CopyChoices, today: string = etToday()): WizardState {
  const set = obj(src.settings);
  const leagueType = copiedLeagueType(src);
  const teamCount = Math.max(1, Number(src.league.teamCount) || 12);
  const base = initialState(Number(src.league.seasonYear), today);
  const scoring = scoringOf(leagueType, obj(set.scoring));
  const rosterSet = obj(set.roster);
  const slots: Record<string, number> = Object.keys(obj(rosterSet.slots)).length ? Object.fromEntries(Object.entries(rosterSet.slots).map(([k, v]) => [k, Number(v) || 0])) : standardRosterSlots(leagueType);
  const rules = obj(set.rules);
  const lineups = obj(rules.lineups);
  const w = resolveWaiverSettings({ waivers: set.waivers }, "dynasty");
  const waiverPreset: WaiverPresetKey = WAIVER_PRESETS.some((p) => p.key === w.mode) ? (w.mode as WaiverPresetKey) : "faab";
  const trades = obj(set.trades);
  // A league that stored no review gets the new-league one, as a clone does (renewClone.ts withNewLeagueStamps).
  const tradePreset: TradePresetKey = TRADE_PRESETS.some((p) => p.key === trades.review) ? trades.review : "window";
  const pool = resolvePool(set);
  const copies = resolveCopies(set);
  const playoffSet = obj(set.playoffs);
  const schedule = obj(set.schedule);
  const dues = obj(set.dues);
  const collect = duesCollection(set);
  const { draft, budgetSet } = draftPlanFrom(leagueType, slots, teamCount, obj(set.setup).rosters, src.draft, src.minorsDraft);

  const adv: WizardAdvanced = {};
  if (obj(set.membership).multiTeam === true) adv.multiTeam = true;
  // The rules whole, with the innings minimum and maximum said outright (none is 0), so the wizard's standard never
  // stands in for a league that set its own or none.
  adv.rules = { ...rules, ipMinimum: Number(rules.ipMinimum) || 0, ipMax: Number(rules.ipMax) || 0 } as WizardAdvanced["rules"];
  const customSlots = Array.isArray(rosterSet.customSlots) ? rosterSet.customSlots : Array.isArray(set.customSlots) ? set.customSlots : [];
  if (customSlots.length) adv.customSlots = customSlots.map((c: any) => ({ ...c, eligible: [...(c.eligible ?? [])] }));
  if (obj(set.autoStart).default === true) adv.autoStart = true;
  if (obj(set.legality).allowIllegal === true) adv.allowIllegal = true;
  // Counts As Reserve Roster: the copy keeps the league's own set where it chose one.
  if (Array.isArray(rosterSet.reserveRoster)) adv.reserveRoster = [...reserveRosterOf({ roster: rosterSet })];
  const season = obj(set.season);
  if (typeof season.offseasonAdds === "boolean") adv.offseasonAdds = season.offseasonAdds;
  if (typeof season.offseasonTrades === "boolean") adv.offseasonTrades = season.offseasonTrades;
  // Extra FAAB by Finish carries over as the league set it, when it is on.
  const byFinish = resolveFaabByFinish(set);
  if (byFinish.method !== "off") adv.faabByFinish = byFinish;
  const limits = Object.fromEntries(["perSeasonLimit", "perPairLimit", "reversalDays", "pickSeasons"].filter((k) => num(trades[k]) != null).map((k) => [k, Number(trades[k])]));
  if (Object.keys(limits).length) adv.trades = limits;
  const sides = { ...(playoffSet.toiletBowl === true ? { toiletBowl: true } : {}), ...(placementModeOf(playoffSet) !== "none" ? { placement: placementModeOf(playoffSet) } : {}) };
  if (Object.keys(sides).length) adv.playoffs = sides;
  const tb = tiebreakersToSave(resolveTiebreakers(set));
  if (tb) adv.tiebreakers = tb;
  if (num(schedule.divisionWeeks) != null && Number(schedule.divisionWeeks) > 0) adv.divisionWeeks = Number(schedule.divisionWeeks);
  if (num(schedule.opponentsPerPeriod) != null && Number(schedule.opponentsPerPeriod) > 1) adv.opponentsPerPeriod = Number(schedule.opponentsPerPeriod);
  const sc = obj(set.scoring);
  if (sc.medianGame === true) adv.medianGame = true;
  if (sc.zeroZero === "skip") adv.zeroZero = "skip";
  if (Array.isArray(sc.matchupTiebreakers) && sc.matchupTiebreakers.length) adv.matchupTiebreakers = [...sc.matchupTiebreakers];
  if (Array.isArray(playoffSet.tiebreakers) && playoffSet.tiebreakers.length) adv.playoffTiebreakers = [...playoffSet.tiebreakers];
  const payouts = resolvePayouts(set);
  if (payouts.length) adv.payouts = payouts.map((p) => ({ ...p }));

  const keeperSettings = keepsPlayers({ leagueType }) && Object.keys(obj(set.keepers)).length
    ? { ...set.keepers } // the server's clonedSettings already took out the keeper cut's and rollover's season keys
    : standardWizardKeepers({ leagueType, draft });
  const mine = src.teams.find((t) => t.commissioner) ?? null;
  const others = src.teams.filter((t) => t !== mine).map((t) => t.name);

  let s: WizardState = {
    ...base,
    name: choices.name, teamName: mine?.name ?? "", leagueType, teamCount, scoring,
    ...(leagueType === "guillotine" && num(obj(set.guillotine).ipPerWeek) != null ? { guillotineIp: Number(set.guillotine.ipPerWeek) } : {}),
    rosterPreset: rosterPresetOf(slots, rosterPresetsFor(leagueType)) ?? "custom", slots,
    deadline: rosterDeadlineOf(lineups.cadence, w.addEffective), lock: typeof lineups.lock === "string" ? lineups.lock : base.lock,
    ...(lineups.dailyChanges === true ? { dailyChanges: true } : {}), ...(lineups.lockScope ? { lockScope: lineups.lockScope } : {}),
    ...(Array.isArray(lineups.lockDays) && lineups.lockDays.length ? { lockDays: [...lineups.lockDays] } : {}),
    il: obj(obj(rules.roster).il).qualifies ?? base.il,
    ...(Number(rules.startsMax) > 0 ? { startsMax: Number(rules.startsMax) } : {}),
    pool: { mode: pool.mode, teams: pool.mode === "custom" ? [...(pool.teams ?? [])] : [] },
    ...(copies > 1 ? { copies } : {}),
    waiverPreset, faab: num(obj(set.faab).budget) ?? FAAB_BUDGET_DEFAULT, runTime: w.runTime,
    // Waiver Bids From: a copy keeps the league's choice; a league saved before it has a separate FAAB.
    bidFrom: obj(set.faab).from === "cap_room" ? "cap_room" : "faab",
    postDropDays: w.postDropDays, postDropSet: w.postDropDays !== waiverPresetPostDropDays(waiverPreset),
    tradePreset,
    windowHours: tradePreset === "window" ? num(trades.windowHours) ?? STANDARD_REVIEW_HOURS.window : STANDARD_REVIEW_HOURS.window,
    voteHours: tradePreset === "vote" ? num(trades.windowHours) ?? STANDARD_REVIEW_HOURS.vote : STANDARD_REVIEW_HOURS.vote,
    reviewHours: tradePreset === "commissioner" ? num(trades.reviewHours) ?? STANDARD_REVIEW_HOURS.commissioner : STANDARD_REVIEW_HOURS.commissioner,
    votesToVeto: num(trades.votesToVeto) ?? DEFAULT_REVIEW_POLICY.votesToVeto, expiryHours: num(trades.expiryHours) ?? DEFAULT_OFFER_EXPIRY_HOURS,
    keeperSettings, draft, budgetSet,
    plan: resolveSeasonPlan(schedule.plan),
    ...(isH2h(scoring.format) && schedule.period ? { period: resolvePeriod(schedule.period) } : {}),
    playoffs: playoffsFrom(playoffSet, teamCount, scoring.format),
    divisionNames: Array.isArray(obj(set.divisions).names) ? set.divisions.names.map(String) : [],
    duesAmount: Number(dues.amount) > 0 ? Number(dues.amount) : 0, duesCollect: collect.mode, partnerUrl: collect.partnerUrl ?? "",
    adv,
    copiedFrom: { id: src.league.id, name: src.league.name, teamNames: choices.withTeams ? others : [] },
  };
  // The claim settings the waiver cards do not cover, written the way their rows write them.
  s = { ...s, ...withAdvancedWaivers(s, w) };
  // The new season: the league's chosen dates move with it, as a season change on Basics moves them.
  if (choices.seasonYear !== s.seasonYear) s = settle(s, { ...s, seasonYear: choices.seasonYear }, today);
  return { ...s, step: 0, seen: stepsFor(s) };
}
