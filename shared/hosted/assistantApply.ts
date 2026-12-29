/**
 * Commissioner assistant "Apply This" for settings drafts. Pure.
 *
 * The assistant drafts a partial change, like {roster:{slots:{BN:5}}}. The
 * settings write path (updateLeagueSettings) merges each section one level
 * deep and replaces whole collections (roster.slots, scoring.categories), so
 * sending the draft as is would wipe the other slots. planAssistantSettings
 * deep-merges the draft onto the league's current settings and returns:
 *   - patch: what to send to updateLeagueSettings. Each drafted key carries its
 *     full merged value, so the section-level merge there lands on exactly the
 *     merged result.
 *   - changes: every setting that moves, labelled for the before and after preview.
 *   - capWizard: true when the draft would turn the old settings.cap on, which the settings write refuses
 *     (the team salary cap is a keeper rule since Oct 8 2026).
 * Merge rules: objects merge key by key; a slot map merges per slot; lists
 * (categories, tiebreakers, payouts) replace whole, so a draft that gives a
 * list gives the full list, and the preview shows it; null removes a key, and
 * a slot count of 0 removes that slot.
 */
import { ADD_EFFECTIVE_LABELS, WAIVER_MODE_LABELS, PENDING_CLAIM_VIEWER_LABELS, INJURED_CLAIM_BLOCK_LABELS, MINORS_CLAIM_BLOCK_LABELS, FREE_AGENT_MODE_LABELS, FREE_AGENT_SYSTEM_LABELS, OPEN_UNTIL_LABELS } from "./waivers";
import { REVIEW_MODE_LABELS } from "./transactions";
import { payoutLabel } from "./payouts";
import { RESERVE_SPOT_NAMES, SCORING_LABEL } from "./setup";
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";
import { H2H_MODE_LABELS, TIEBREAKER_LABELS } from "./standings";
import { LINEUP_VISIBILITY_LABELS } from "./lineupVisibility";
import { DAY_SHORT } from "./etTime";
import { MEDIAN_MODE_LABELS, ZERO_ZERO_LABELS } from "./scoringExtras";
import { CONDITION_LABELS, type ConditionKind } from "./pickConditions";
import { RESERVE_ROSTER_LABELS, slotLabel } from "./rosterSlots";
import { CALENDAR_LABELS } from "./calendar";
import { keepTwoWayRule, IL_QUALIFIES_LABELS, LINEUP_CADENCE_LABELS, NA_FITS_LABELS, TAXI_FITS_LABELS } from "./rules";
import { keepContractMode } from "./keeperSalaryCap";
import { FAAB_BY_FINISH_METHOD_LABELS, FINISH_BASIS_LABELS } from "./faabByFinish";
import { isObj } from "./jsonRead";

/** The sections the assistant is told it may draft (assistant.ts settingsSummary). */
// schedule: Division Weeks at the End lives at schedule.divisionWeeks, the one schedule path a draft may write.
export const ASSISTANT_SECTIONS = ["scoring", "roster", "cap", "waivers", "faab", "trades", "keepers", "dues", "rules", "calendar", "divisions", "tiebreakers", "playoffs", "schedule"] as const;
const SECTION_SET = new Set<string>(ASSISTANT_SECTIONS);

export interface SettingChange { path: string; label: string; before: string; after: string }
export interface AssistantSettingsPlan {
  patch: Record<string, any>;
  after: Record<string, any>;
  changes: SettingChange[];
  capWizard: boolean;
  unknownSections: string[];
}

const SLOT_MAPS = new Set(["roster.slots"]);

function clone(v: any): any {
  return Array.isArray(v) ? v.map(clone) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v;
}

/** Deep merge of a draft onto a base. Objects merge; lists and plain values replace; null removes; 0 removes a slot. */
export function deepMerge(base: any, draft: any, path: string[] = []): any {
  if (!isObj(draft)) return clone(draft);
  const out: Record<string, any> = isObj(base) ? { ...base } : {};
  const slotMap = SLOT_MAPS.has(path.join("."));
  for (const [k, v] of Object.entries(draft)) {
    if (v === null || v === undefined || (slotMap && v === 0)) { delete out[k]; continue; }
    out[k] = isObj(v) ? deepMerge(out[k], v, [...path, k]) : clone(v);
  }
  return out;
}

/** Leaf values by dotted path. Lists are leaves. */
function flatten(v: any, prefix: string, out: Map<string, any>) {
  if (isObj(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
    return out;
  }
  if (prefix) out.set(prefix, v);
  return out;
}

const same = (a: any, b: any) => (a == null && b == null) || JSON.stringify(a) === JSON.stringify(b);

/** `sections`: the settings sections the draft may write; the assistant's own list unless a caller (the app's settings catalog, settingsFields.ts) names its own. */
export function planAssistantSettings(current: Record<string, any> | null | undefined, draft: Record<string, any> | null | undefined, sections: ReadonlySet<string> = SECTION_SET): AssistantSettingsPlan {
  const cur: Record<string, any> = isObj(current) ? current : {};
  const d: Record<string, any> = isObj(draft) ? draft : {};
  const patch: Record<string, any> = {};
  const after: Record<string, any> = {};
  const unknownSections: string[] = [];
  for (const [section, dv] of Object.entries(d)) {
    if (!sections.has(section)) { unknownSections.push(section); continue; }
    const cv = cur[section];
    if (Array.isArray(dv)) { patch[section] = clone(dv); after[section] = clone(dv); continue; }
    if (!isObj(dv)) { unknownSections.push(section); continue; }
    const sp: Record<string, any> = {};
    for (const [k, v] of Object.entries(dv)) {
      if (v === undefined) continue;
      // A removed key goes as null: the section merge in updateLeagueSettings cannot delete, and resolvers read null as unset.
      if (v === null) { sp[k] = null; continue; }
      sp[k] = isObj(v) ? deepMerge(isObj(cv) ? cv[k] : undefined, v, [section, k]) : clone(v);
    }
    patch[section] = sp;
    after[section] = deepMerge(cv, dv, [section]);
    // Two-Way Players is not a setting anyone changes: the save keeps the league's rule
    // (updateLeagueSettings), so the preview never shows it moving.
    if (section === "rules") { patch.rules = keepTwoWayRule(cur.rules, patch.rules); after.rules = keepTwoWayRule(cur.rules, after.rules); }
    // Contract Mode is chosen when a league is created: a plan cannot turn it on or off.
    if (section === "keepers") { patch.keepers = keepContractMode(cur.keepers, patch.keepers); after.keepers = keepContractMode(cur.keepers, after.keepers); }
  }
  const changes: SettingChange[] = [];
  for (const section of Object.keys(after)) {
    const b = flatten(cur[section], section, new Map());
    const a = flatten(after[section], section, new Map());
    const paths = [...new Set([...b.keys(), ...a.keys()])];
    for (const p of paths) {
      const bv = b.get(p), av = a.get(p);
      if (same(bv, av)) continue;
      changes.push({ path: p, label: settingLabel(p), before: settingValue(p, bv), after: settingValue(p, av) });
    }
  }
  const capWizard = cur.cap?.enabled !== true && after.cap?.enabled === true;
  return { patch, after, changes, capWizard, unknownSections };
}

/** A settings section key's name as League Settings shows it (the section titles in DynastySettings.tsx). */
const SECTION_TITLES: Record<string, string> = {
  scoring: "Scoring", roster: "Roster Spots", cap: "Salary Cap", waivers: "Waivers and Free Agents", trades: "Trade Review and Limits",
  keepers: "Keepers", dues: "Dues and Payouts", rules: "Lineup and Roster Rules", calendar: "League Calendar", divisions: "Divisions",
  tiebreakers: "Tie-Breakers", playoffs: "Playoffs", legality: "Roster Legality", season: "Season Status", membership: "Members",
  schedule: "Schedule", faab: "FAAB Budget", draft: "Draft", rollover: "Rollover Schedule", playerPool: "Player Pool",
};

/**
 * Each settings path's field, by its help entry (W087 O3): the preview names a setting with the label its field and
 * tip carry (SETTINGS_HELP), so a rename there reaches the assistant too. Paths a field writes with no help entry
 * are in PATH_LABELS with the field's own words; anything else falls back to "Section: Words".
 */
export const PATH_HELP: Record<string, SettingsHelpKey> = {
  "scoring.format": "scoringFormat", "scoring.categories": "categories", "scoring.h2hMode": "h2hRecord", "scoring.medianGame": "medianGame",
  "scoring.medianMode": "medianGameMode", "scoring.minGamePoints": "minGamePoints", "scoring.zeroZero": "countZeroZero", "scoring.matchupTiebreakers": "matchupTiebreakers", "playoffs.tiebreakers": "playoffTiebreakers", "scoring.excludeGames": "excludedGames", "scoring.customCats": "customCategories",
  "rules.lineups.cadence": "lineupCadence", "rules.lineups.lock": "lineupLock", "rules.lineups.lockScope": "lineupLockScope", "rules.lineups.dailyChanges": "dailyLineupChanges", "rules.lineups.lockByDay": "lockByDay", "rules.lineups.lockDays": "lockDays", "rules.bestBall": "bestBall",
  "rules.gamesCapPerSlot": "gamesCapPerSlot", "rules.gamesCapBySlot": "gamesCapBySlot", "rules.ipMinimum": "ipMinimum", "rules.gsMinimum": "gsMinimum", "rules.gamesMinimum": "gamesMinimum",
  "rules.startsMax": "startsMax", "rules.ipMax": "ipMax",
  "rules.eligibility.countMinors": "eligCountMinors", "rules.eligibility.dhNeedsGames": "eligDhGames", "rules.eligibility.primaryOnly": "eligPrimaryOnly",
  "rules.roster.il.qualifies": "ilQualifies", "rules.roster.il.graceDays": "ilGraceDays", "rules.roster.il.forceActivation": "ilForceActivation",
  "rules.roster.il.replacementSpots": "ilReplacementSpots", "rules.roster.il.autoPark": "ilAutoPark",
  "rules.roster.minors.rule": "minorsEligibleBy", "rules.roster.minors.abMax": "minorsCareerAb", "rules.roster.minors.ipMax": "minorsCareerIp",
  "rules.roster.minors.autoGraduate": "minorsGraduate", "rules.roster.minors.graceDays": "minorsGraceDays", "rules.roster.minors.international": "overseasProspects",
  "rules.roster.minors.ageMax": "minorsAgeMax", "rules.roster.minors.gamesMax": "minorsGamesMax", "rules.roster.minors.pitcherGamesMax": "minorsPitcherGamesMax", "rules.roster.minors.daysOnRosterMax": "minorsDaysOnRoster",
  "rules.roster.minors.affiliateCounts": "minorsAffiliate", "rules.roster.minors.locked": "minorsLocked", "rules.roster.twoWay": "twoWayPlayers",
  "rules.roster.offseason.expandedMax": "expandedRosterMax", "rules.roster.offseason.enforceCutDown": "enforceCutDown",
  "rules.roster.rookies.min": "rookieMin", "rules.roster.rookies.max": "rookieMax", "rules.roster.minActive": "minStarters", "rules.roster.mlbTeamMax": "mlbTeamMax", "rules.roster.lineupVisibility": "lineupVisibility",
  "rules.roster.taxi.fits": "taxiFits", "rules.roster.taxi.rookiesOnly": "taxiRookiesOnly", "rules.roster.taxi.ageMax": "taxiAgeMax", "rules.roster.na.fits": "naFits",
  "rules.transactions.weeklyLimit": "addsPerWeek", "rules.transactions.seasonLimit": "addsPerSeason",
  "rules.transactions.faWeeklyLimit": "faAddsPerWeek", "rules.transactions.faSeasonLimit": "faAddsPerSeason",
  "rules.transactions.claimWeeklyLimit": "claimsPerWeek", "rules.transactions.claimSeasonLimit": "claimsPerSeason",
  "waivers.mode": "waiverMode", "faab.budget": "faabBudget", "faab.byFinish.method": "faabByFinish", "faab.byFinish.fromPlace": "faabByFinishFrom", "faab.byFinish.amount": "faabByFinishAmount", "faab.byFinish.start": "faabByFinishStart",
  "faab.byFinish.step": "faabByFinishStep", "faab.byFinish.startPct": "faabByFinishStartPct", "faab.byFinish.stepPct": "faabByFinishStepPct", "faab.byFinish.places": "faabByFinishPlaces", "faab.byFinish.finish": "faabByFinishBasis",
  "waivers.freeAgents": "playersNotOnWaivers", "waivers.addEffective": "instantAdds",
  "waivers.freeAgentSystem": "freeAgentSystem", "waivers.openPickups": "openPickups", "waivers.openAfterRunDay": "openPickupsAfter", "waivers.openUntil": "openPickupsUntil", "waivers.openUntilDay": "openPickupsUntilDay", "waivers.openUntilTime": "openPickupsUntilTime",
  "waivers.runDays": "runDays", "waivers.runTime": "runTime", "waivers.postDropDays": "postDropDays", "waivers.minBid": "waiverMinBid",
  "waivers.pendingVisibleTo": "pendingClaimsVisibleTo", "waivers.showHighBids": "showHighBids", "waivers.winnerPays": "waiverWinnerPays", "waivers.bidTieBreak": "bidTieBreak", "waivers.groupOrder": "claimGroupOrder", "waivers.blockInjured": "blockInjuredClaims", "waivers.blockMinors": "blockMinorClaims", "waivers.requireDrop": "forceDropWithClaim", "waivers.requireAdd": "forceClaimWithDrop", "waivers.preventChurn": "preventWaiverChurn",
  "trades.review": "tradeReview", "trades.votesToVeto": "vetoesToKill", "trades.windowHours": "reviewWindow", "trades.reviewHours": "reviewWindow",
  "trades.expiryHours": "offerExpiry", "trades.perSeasonLimit": "tradesPerSeason", "trades.perPairLimit": "tradesPerPair", "trades.reversalDays": "reversalWindow",
  "trades.pickSeasons": "pickHorizon", "trades.conditions": "pickConditions",
  "trades.nextSeasonFaab": "nextSeasonFaab", "trades.tradeAdds": "tradeAdds", "trades.capSpaceSeasons": "capSpaceSeasons", "trades.capSpaceLimit": "capSpaceLimit",
  "keepers.count": "keepersPerTeam", "keepers.min": "keeperMinimum", "keepers.minorsFree": "minorsKeepFree", "keepers.minorsExempt": "minorsKeepExempt", "keepers.prospectSpots": "prospectSpots",
  "keepers.costType": "keeperCostChoice", "keepers.cost.model": "keeperCost", "keepers.cost.escalation": "keeperPickEscalation", "keepers.cost.firstKeep": "keeperFirstKeep", "keepers.cost.floor": "keeperPastFirstRound",
  "keepers.cost.collision": "keeperSameRound", "keepers.cost.rounds": "keeperRoundsForfeited", "keepers.cost.undrafted.round": "keeperPickupRound",
  "keepers.raisePct": "keeperRaisePct", "keepers.visibility": "keeperVisibility", "keepers.late": "keeperMissedDeadline",
  "keepers.years.maxConsecutive": "keeperMaxConsecutive", "keepers.years.maxTotal": "keeperMaxTotal",
  "keepers.caps.pitchers": "keeperMaxPitchers", "keepers.caps.hitters": "keeperMaxHitters", "keepers.caps.minors": "keeperMaxMinors",
  "roster.reserveRoster": "reserveRoster", "roster.slots.RES": "slotReserve",
  "keepers.salaryCap.amount": "capTotal", "keepers.salaryCap.activeCap": "activeRosterCap", "keepers.salaryCap.floor": "capFloor", "keepers.salaryCap.overCap": "keeperOverCap", "keepers.salaryCap.minorsPct": "keeperMinorsCount",
  "keepers.escalator.maxRaise": "keeperMaxRaise", "keepers.escalator.market": "keeperMarketCorrection", "keepers.escalator.rankBy": "keeperFinishRankBy",
  "keepers.escalator.tiers": "keeperFinishRaise", "keepers.raiseFlat": "keeperRaiseFlat", "keepers.raiseFlatMode": "keeperRaiseFlatMode", "keepers.inflation": "keeperInflation",
  "dues.amount": "duesPerTeam", "dues.payouts": "payouts",
  // Each path is the one the engines read. Division weeks are schedule.divisionWeeks; the FAAB
  // budget is faab.budget only; the Championship's length comes from playoffs.roundWeeks, a list the page sets, so no
  // single path drafts it.
  "divisions.names": "divisionNames", "schedule.divisionWeeks": "divisionWeeks", tiebreakers: "tiebreakers",
  "playoffs.teams": "playoffTeams", "playoffs.weeksPerRound": "weeksPerRound", "playoffs.reseed": "reseedEachRound",
  "playoffs.consolation": "consolationBracket", "playoffs.toiletBowl": "toiletBowl", "playoffs.toiletBowlFormat": "toiletBowlFormat", "playoffs.divisionWinnersFirst": "divisionWinnersFirst", "playoffs.placement": "placementGames", "playoffs.roundWeeks": "playoffRoundLengths",
  "scoring.milb.levels": "milbLevels", "scoring.milb.weight": "milbWeight",
  "keepers.salaryCap.luxuryTaxPct": "luxuryTax", "keepers.salaryCap.ilReliefPct": "ilRelief", "keepers.salaryCap.carryover.enabled": "capRollover",
  "keepers.salaryCap.carryover.max": "capRolloverMax", "keepers.salaryCap.perTeam": "teamCapChange", "keepers.salaryCap.dropPct": "keeperDropCost",
  "keepers.salaryCap.tradeSpace": "capSpaceTrades", "keepers.salarySource.pickup": "pickupSalary", "keepers.salarySource.pickupSalary": "pickupSalaryAmount", "keepers.salarySource.keepSeasonSalary": "keepSeasonSalary",
  "keepers.salarySource.faabRatio": "faabToCapRatio", "keepers.salarySource.roundTable": "salaryByRound",
  "calendar.openingDay": "seasonStart", "calendar.seasonEnd": "seasonEnd",
};

/** Paths a field writes that have no help entry, in the field's words; and the older cap section (settings.cap). */
export const PATH_LABELS: Record<string, string> = {
  "scoring.lowerIsBetter": "Lower Wins Categories", "keepers.salaryCap.enabled": "Team Salary Cap", "dues.collect": "Collect Dues With", "dues.note": "What the Pot Pays",
  "divisions.assignments": "Division Assignments", "dues.perTeam": "Team Amounts",
  "scoring.milb.enabled": "Score Players in Minors Spots", "roster.slots.UTIL": "Utility Spots", "roster.slots.Util": "Utility Spots",
  "calendar.tradeDeadline": "Trade Deadline", "calendar.keeperDeadline": "Keeper Deadline",
  "cap.enabled": "Salary Cap", "cap.total": "Salary Cap Amount", "cap.capAmount": "Salary Cap Amount", "cap.capFloor": "Salary Cap Floor",
  "cap.draftSalary": "Draft Salary", "cap.cutPenaltyTiers": "Cut Penalty Tiers",
};

/**
 * Position eligibility's six numbers: the help entry of the row each sits in and its season column
 * (PositionEligibilityEditor). The label is the row's with the season; the app's settings catalog reads the row's help.
 */
export const ELIGIBILITY_FIELDS: Readonly<Record<string, readonly [SettingsHelpKey, string]>> = {
  hitterPrior: ["eligHitterGames", "Last Season"], hitterCurrent: ["eligHitterGames", "This Season"],
  spPrior: ["eligSpStarts", "Last Season"], spCurrent: ["eligSpStarts", "This Season"],
  rpPrior: ["eligRpAppearances", "Last Season"], rpCurrent: ["eligRpAppearances", "This Season"],
};
/** The injured spots' stored keys are IR and IR60; an IL or IL60 key names the same spot. */
const SLOT_ALIAS: Record<string, string> = { IL: "IR", IL60: "IR60" };
/** A reserve spot's name is setup's (RESERVE_SPOT_NAMES, keyed IL and IL60), whichever key the draft used. */
const RESERVE_KEY: Record<string, string> = { IR: "IL", IR60: "IL60" };

// Title Case (CLAUDE.md): short articles, conjunctions and prepositions stay lower case in the middle.
const SMALL = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "per", "for", "by", "with"]);
const words = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").split(" ").filter(Boolean)
  .map((w, i) => (w === w.toUpperCase() ? w : i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1))).join(" ");

/** A settings section key (a top-level settings key such as "waivers") as League Settings names it. */
export function settingsSectionTitle(key: string): string {
  return SECTION_TITLES[key] ?? words(key);
}

/** A Title Case label for a dotted settings path. */
export function settingLabel(path: string): string {
  const help = PATH_HELP[path];
  if (help) return SETTINGS_HELP[help].label;
  if (PATH_LABELS[path]) return PATH_LABELS[path];
  const parts = path.split(".");
  const [section, ...rest] = parts;
  if (section === "roster" && rest[0] === "slots" && rest[1]) { const k = RESERVE_KEY[rest[1]] ?? rest[1]; return RESERVE_SPOT_NAMES[k] ?? `${slotLabel(SLOT_ALIAS[k] ?? k)} Spots`; }
  if (section === "rules" && rest[0] === "eligibility" && ELIGIBILITY_FIELDS[rest[1]]) { const [k, season] = ELIGIBILITY_FIELDS[rest[1]]; return `${SETTINGS_HELP[k].label} (${season})`; }
  if (section === "rules" && rest.slice(0, 2).join(".") === "roster.minActive" && rest[2]) return `${SETTINGS_HELP.minStarters.label}: ${slotLabel(rest[2])}`;
  if (section === "calendar" && rest.length === 1 && (CALENDAR_LABELS as Record<string, string>)[rest[0]]) return (CALENDAR_LABELS as Record<string, string>)[rest[0]];
  if (section === "scoring" && rest[0] === "weights" && rest[1]) return `${rest[1]} Points`;
  const title = SECTION_TITLES[section] ?? words(section);
  return rest.length ? `${title}: ${rest.map(words).join(" ")}` : title;
}

/**
 * Settings with a fixed set of choices: each stored value and the words League Settings shows for it. The preview
 * reads it, and the Ask box's drafts (settingsDraft.ts) offer the stored values as the only choices.
 */
export const OPTION_LABELS: Record<string, Readonly<Record<string, string>>> = {
  "scoring.format": SCORING_LABEL, "scoring.h2hMode": H2H_MODE_LABELS, "scoring.medianMode": MEDIAN_MODE_LABELS, "scoring.zeroZero": ZERO_ZERO_LABELS,
  "waivers.mode": WAIVER_MODE_LABELS, "waivers.pendingVisibleTo": PENDING_CLAIM_VIEWER_LABELS, "waivers.blockInjured": INJURED_CLAIM_BLOCK_LABELS, "waivers.blockMinors": MINORS_CLAIM_BLOCK_LABELS,
  "trades.review": REVIEW_MODE_LABELS, "waivers.freeAgents": FREE_AGENT_MODE_LABELS, "waivers.freeAgentSystem": FREE_AGENT_SYSTEM_LABELS, "waivers.openUntil": OPEN_UNTIL_LABELS,
  "faab.byFinish.method": FAAB_BY_FINISH_METHOD_LABELS, "faab.byFinish.finish": FINISH_BASIS_LABELS,
};
/** List settings whose items come from a fixed set (a draft gives the whole new list). */
export const LIST_OPTION_LABELS: Record<string, Readonly<Record<string, string>>> = { "trades.conditions": CONDITION_LABELS, "roster.reserveRoster": RESERVE_ROSTER_LABELS };

/**
 * Stored codes that are not a draft's fixed choices (OPTION_LABELS) but still read as League Settings words them: the Ask box's answer card printed "Lineup Lock, Your League: first_pitch", "Who Fits an IL Spot,
 * Your League: any" and "Run Days, Your League: 1, 4". Display only: a draft's choices are still OPTION_LABELS.
 */
const VALUE_WORDS: Record<string, Readonly<Record<string, string>>> = {
  "rules.lineups.cadence": LINEUP_CADENCE_LABELS, "rules.lineups.lock": { first_pitch: "First pitch" }, "rules.roster.il.qualifies": IL_QUALIFIES_LABELS,
  "rules.roster.lineupVisibility": LINEUP_VISIBILITY_LABELS, "rules.roster.taxi.fits": TAXI_FITS_LABELS, "rules.roster.na.fits": NA_FITS_LABELS,
  "waivers.addEffective": ADD_EFFECTIVE_LABELS,
};
/** Lists of stored codes, the same way: run days as day names, tie-breakers by name. */
const LIST_WORDS: Record<string, (k: unknown) => string> = {
  "waivers.runDays": (k) => DAY_SHORT[Number(k)] ?? String(k),
  "rules.lineups.lockDays": (k) => DAY_SHORT[Number(k)] ?? String(k),
  tiebreakers: (k) => (TIEBREAKER_LABELS as Record<string, string>)[String(k)] ?? String(k),
};

/** A readable value for the preview. */
export function settingValue(path: string, v: any): string {
  if (v === undefined || v === null || v === "") return "Not Set";
  const words = VALUE_WORDS[path];
  if (words && typeof v === "string" && words[v]) return words[v];
  const item = LIST_WORDS[path];
  if (item && Array.isArray(v) && v.length) return v.map(item).join(", ");
  const options = OPTION_LABELS[path];
  if (options && (typeof v === "string" || typeof v === "number")) return options[String(v)] ?? String(v);
  if (path === "trades.conditions" && Array.isArray(v)) return v.length ? v.map((k) => CONDITION_LABELS[k as ConditionKind] ?? String(k)).join(", ") : "None";
  if (path === "dues.payouts" && Array.isArray(v)) return v.length ? v.map((p: any) => `${payoutLabel(p)}: ${p?.pct}%`).join(", ") : "None";
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (Array.isArray(v)) return v.length ? v.map((x) => (isObj(x) || Array.isArray(x) ? JSON.stringify(x) : String(x))).join(", ") : "None";
  if (isObj(v)) return JSON.stringify(v);
  return String(v);
}
