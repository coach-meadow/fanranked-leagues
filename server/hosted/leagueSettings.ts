/**
 * League settings updates (task A3): the one write path for the settings
 * jsonb every engine reads. Sections are whitelisted and validated; a patch
 * replaces whole sections (no deep merge inside a section, so removing a
 * slot or category actually removes it). A finished week keeps the rules it was played
 * under (SC8, shared/hosted/weekRules.ts) unless the commissioner re-scores the
 * season with the current rules.
 */
import { and, eq, gte, isNotNull } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues, hostedLeagueAudit, hostedDrafts } from "../../shared/models/hostedLeagues";
import { bustOpenLeaguesCache } from "./openLeagues";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { validateGameSection, validateMembershipSection, gamePatchProblem } from "./fun/kinds";
import { isFootballKind, isSeasonKind } from "@shared/hosted/funRules";
import { draftPollTimes, validateDraftPollSection } from "./fun/onboarding";
import { validatePayouts, placesPay } from "../../shared/hosted/payouts";
import { validatePrizes } from "@shared/hosted/prizes";
import { validateMarketplace } from "@shared/hosted/marketplace";
import { languageProblem } from "@shared/hosted/profanity";
import { normalizeRosterColumns, pruneColumnValues, columnValuesOf } from "@shared/hosted/rosterColumns";
import { lowerAfterCategories, scoringSeasonProblem, unknownScoringKeyProblem } from "@shared/hosted/scoringFormats";
import { validateAutoStart } from "./fun/startActive";
import { playoffsProblem } from "@shared/hosted/playoffEligibility";
import { copiesSettingProblem } from "./playerCopies";
import { twoWayChangeProblem } from "./twoWay";
import { planOnSave, syncPlannedSchedule, seasonStarted } from "./seasonPlan";
import { bestBallOn } from "./dayLineups";
import { playoffsSaveProblem } from "./playoffEngine";
import { calendarSaveProblem, calendarOptsOf, resolveCalendar, draftDateOf } from "@shared/hosted/calendar";
import { keyDateUses } from "@shared/hosted/leagueType";
import { SHARED_SECTION_VALIDATORS, divisionWeeksPairProblem, type SettingsSection } from "@shared/hosted/settingsValidation";
import { fieldAt, isObj, spreadOf } from "@shared/hosted/jsonRead";
import { salaryCapProblem, legacyCapProblem, keepContractMode, waiverBidSourceSaveProblem } from "@shared/hosted/keeperSalaryCap";
import { keeperLeagueTypeProblem } from "@shared/hosted/keeperCost";
import { keeperDraftSaveProblem } from "@shared/hosted/keeperRules";
import { keeperSaveDraft } from "@shared/hosted/keeperPreview";
import { resolvePool, poolClubsChanged } from "@shared/hosted/playerPool";
import { startupDraftsOf } from "./auctionEngine";
import { draftsOnNewPool, writeDraftPools } from "./draftOrder";
import { KEEPER_ENGINE_KEYS } from "@shared/hosted/keeperTemplates";
import { guillotineProblem, guillotineFacts, guillotineTypeChange } from "@shared/hosted/guillotine";
import { bestBallLeagueProblem } from "@shared/hosted/bestBallLeague";
import { faabMinBidProblem } from "@shared/hosted/waivers";
import { resolveRules, minActiveProblem, keepTwoWayRule } from "@shared/hosted/rules";
import { rosterStarterProblem, normalizeCustomSlots } from "@shared/hosted/rosterSlots";
import { tidyDivisions, tiebreakerList, resolveDivisions } from "@shared/hosted/standings";
import { withRuleHistory } from "@shared/hosted/scoringExtras";
import { captureWeekRules, keptRulesChanged, withWeekRules } from "@shared/hosted/weekRules";
import { etDate, fmtIsoDay } from "@shared/hosted/etTime";
import { startupDraftLateProblem } from "@shared/hosted/draftMath";
import { isPublicRoom } from "@shared/hosted/publicRooms";
import { rebuildOnStoredDatesTx, weeksWithoutKeptRules } from "./seasonEngine";
import { redatePendingClaims, settleAfterSwitch } from "./waiverEngine";
import { contractsFromImportedTerms } from "./rosterImport";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { settingsSaveChanges } from "@shared/hosted/settingsChangeNotice";
import { lockLeagueSettings, requireLockedLeague } from "./rows";

/** The actor a job's own settings write names (the Box Pool's boxes): not a person, so no member is emailed about it. */
export const SYSTEM_ACTOR = "system";

/** Keeper keys only the keeper engine writes (the cut and the release window). A client patch carrying them has them dropped, never stored. */
export function withoutKeeperEngineKeys(keepers: unknown): unknown {
  if (!isObj(keepers)) return keepers;
  const out = { ...keepers };
  for (const k of KEEPER_ENGINE_KEYS) delete out[k];
  return out;
}

/** Cap keys only the engine writes. A client patch carrying them has them dropped, never stored. */
export const ENGINE_CAP_KEYS = ["luxuryTaxBooked"] as const;
export function withoutEngineCapKeys(cap: unknown): unknown {
  if (!isObj(cap)) return cap;
  const out = { ...cap };
  for (const k of ENGINE_CAP_KEYS) delete out[k];
  return out;
}

export interface SettingsPatch {
  scoring?: { format?: string; categories?: string[]; weights?: Record<string, number>; customCats?: unknown[]; lowerIsBetter?: string[] };
  roster?: { slots?: Record<string, number>; customSlots?: unknown[]; columns?: unknown[] };
  faab?: { budget?: number };
  cap?: { enabled?: boolean; total?: number; cutPenaltyTiers?: number[]; draftSalary?: number };
  keepers?: { count?: number };
  trades?: { review?: string };
  game?: Record<string, unknown>;
  membership?: { openJoin?: boolean; maxMembers?: number; multiTeam?: boolean; /** League Emails Off: no league email to anyone. */ emailOff?: boolean };
}

/** Every section a settings write accepts: the pure checks in shared/hosted/settingsValidation.ts plus the ones that need server modules. */
const SECTION_VALIDATORS: Record<string, (v: SettingsSection) => string | null> = {
  ...SHARED_SECTION_VALIDATORS,
  // Auto-start: { default?: boolean, [franchiseId]: boolean }.
  autoStart: validateAutoStart,
  // Phase 4 fun formats.
  game: validateGameSection,
  membership: validateMembershipSection,
  draftPoll: validateDraftPollSection,
  // Marketplace listing (plan 7.5).
  // Looking for Managers: the listing's pitch and contact show on public pages, so both pass the profanity screen.
  marketplace(v) {
    const bad = validateMarketplace(v);
    if (bad) return bad;
    if (typeof v.blurb === "string") { const bad = languageProblem(v.blurb, "That pitch"); if (bad) return bad; }
    if (typeof v.contact === "string") { const bad = languageProblem(v.contact, "That contact line"); if (bad) return bad; }
    return null;
  },
};

/**
 * The sections whose checks read only the keys they know (game, membership) keep any other key a save sends, so each
 * save could add more to the settings row every league read loads. Such a section may not grow past this size; one
 * already past it (none is near it) still saves a change that does not grow it.
 */
export const OPEN_SECTION_BYTES_MAX = 64 * 1024;
const OPEN_SECTIONS: ReadonlySet<string> = new Set(["game", "membership"]);
export const SECTION_TOO_LARGE = (section: string) => `The ${section} settings are too large to save`;

/**
 * Validate every section of a patch (throws DraftEngineError). Shared with league creation (on-ramp PRD). A league's
 * stored tie-breakers in the pre-Sep 28 2026 object shape become their list here, in the patch, so a league can always
 * re-send (or clone) its own settings and the list is what is saved (replay F11).
 */
export function validateSettingsSections(patch: Record<string, unknown>): string[] {
  if (patch?.tiebreakers != null) patch.tiebreakers = tiebreakerList(patch.tiebreakers);
  const sections = Object.keys(patch ?? {});
  for (const section of sections) {
    const validate = SECTION_VALIDATORS[section];
    if (!validate) throw err("bad_section", `unknown settings section ${section}`);
    const value = patch[section];
    if (typeof value !== "object" || value == null) throw err("bad_section", `section ${section} must be an object`);
    const problem = validate(value as SettingsSection);
    if (problem) throw err("invalid_settings", problem);
  }
  return sections;
}

/**
 * `opts.check`: a guard run inside the transaction on the locked league row and the settings exactly as they would be
 * written, before the write; throwing stops the save (the Grand Prize rule-change warning, grandPrize/ruleChange.ts).
 */
/** `incoming` without the keys it blanks (null) where the stored value is a group of settings, which stay as they are. */
function withoutBlankParts(stored: unknown, incoming: unknown): unknown {
  if (!isObj(incoming)) return incoming;
  return Object.fromEntries(Object.entries(incoming).filter(([k, v]) => !(v === null && isObj(fieldAt(stored, k)))));
}

/** The refusal a settings save gets when another save changed the same sections after the page loaded. */
export const STALE_SETTINGS_MESSAGE = "Someone saved these settings after you opened this page. Reload the page to see their change, then make yours again.";

/**True when a settings save after `loadedMs` (the league's updatedAt as the saver's page loaded it) touched
 * one of `sections`.
 */
async function savedSinceLoad(tx: HostedDb, league: { id: string; updatedAt?: Date | string | null }, loadedMs: number, sections: string[]): Promise<boolean> {
  const updatedMs = league.updatedAt ? new Date(league.updatedAt).getTime() : NaN;
  if (!Number.isFinite(updatedMs) || updatedMs <= loadedMs) return false;
  const rows: { payload: any }[] = await (tx as any).select({ payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "settings_updated"), gte(hostedLeagueAudit.createdAt, new Date(loadedMs - 60_000))));
  return rows.some((r) => Number(r.payload?.at) > loadedMs && Array.isArray(r.payload?.sections) && r.payload.sections.some((x: string) => sections.includes(x)));
}

/**A save that moves the first scored day onto or before the league's
 * scheduled startup draft. Only a save that moves Opening Day is checked, so a league already in that state still saves
 * anything else. A public room's draft keeps its own Opening Day backstop (publicRooms.ts).
 */
async function openingDayDraftProblem(tx: HostedDb, league: any, next: any): Promise<string | null> {
  if (isPublicRoom(league.settings)) return null;
  const mode = league.mode === "postseason" ? "postseason" : "season";
  const opening = resolveCalendar(next?.calendar, Number(league.seasonYear), mode).openingDay;
  if (opening === resolveCalendar(league.settings?.calendar, Number(league.seasonYear), mode).openingDay) return null;
  const drafts: { type: string; scheduledAt: Date | null }[] = await (tx as any).select({ type: hostedDrafts.type, scheduledAt: hostedDrafts.scheduledAt }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, league.id), eq(hostedDrafts.type, "startup"), eq(hostedDrafts.status, "scheduled"), isNotNull(hostedDrafts.scheduledAt)));
  const late = drafts.find((d) => startupDraftLateProblem({ ...league, settings: next }, d.type, d.scheduledAt));
  if (!late) return null;
  return `Scoring would begin on ${fmtIsoDay(opening, true)}, on or before the startup draft on ${fmtIsoDay(draftDateOf(late.scheduledAt)!, true)}. Pick a later season start, or move the draft earlier first.`;
}

export async function updateLeagueSettings(
  db: HostedDb,
  leagueId: string,
  patch: SettingsPatch,
  actorUserId: string,
  opts: { check?: (tx: HostedDb, league: any, next: any) => Promise<void>; /** The league's updatedAt as the saver's page loaded it; optional, so the app and older pages still save. */ loadedAt?: string | number | Date | null } = {},
) {
  // The patch as it was sent, read by section name; the check below refuses a section that is not an object or a list.
  const body = patch as Record<string, unknown>;
  const sections = validateSettingsSections(body);
  if (sections.length === 0) throw err("bad_request", "no settings sections in patch");
  let before: any = null;
  let planApplied = false;
  const out = await (db as any).transaction(async (tx: any) => {
    // Hardening plan 1.6: the row is locked for the read-modify-write, so a sweep saving beside a commissioner cannot drop either change.
    const league: any = await requireLockedLeague(tx, leagueId);
    // A football league keeps its own settings path (football playoff spec R0); these sections are baseball's.
    if (isFootballKind(league.kind)) throw err("invalid_settings", "Football league settings are changed from the football league page");
    // A page that loaded the league before another save to the same sections would write those sections
    // back from its old copy, so it is told to reload instead (409).
    const loadedMs = opts.loadedAt == null || opts.loadedAt === "" ? NaN : new Date(opts.loadedAt as any).getTime();
    if (Number.isFinite(loadedMs) && await savedSinceLoad(tx, league, loadedMs, sections)) throw err("stale_settings", STALE_SETTINGS_MESSAGE);
    const settings = { ...(league.settings as any) };
    // Guillotine is a league type picked at creation: no settings write turns it on or off.
    // (Best Ball's settings.bestBallLeague is not a settings section at all, so no write reaches it.)
    const typeChange = guillotineTypeChange(league.settings, patch);
    if (typeChange) throw err("invalid_settings", typeChange);
    // L-S2 / L-S4 on every write path (the generic PATCH, the assistant, the fun PUT): Long Ball takes no in-season
    // moves and a closed fun season keeps its scoring. Checked against the locked row's game section.
    if (body.game) {
      const gp = gamePatchProblem(league, settings.game, body.game);
      if (gp) throw err(gp.status === 409 ? "scoring_locked" : "invalid_settings", gp.error);
    }
    // Payout places stop at the league's team count (up to 64); the section check above only knows the 64 cap. A Regular
    // Season row needs places that pay the final finish, the same rule the editor offers by. placesPay is
    // set once, when the league is made (newLeagueDues), so the check reads the stored value and the write below drops the patch's.
    const duesPayouts = fieldAt(body, "dues", "payouts");
    if (duesPayouts != null) {
      const p = validatePayouts(duesPayouts, league.teamCount, placesPay(settings));
      if (p) throw err("invalid_settings", p);
    }
    // Prize standings places stop at the team count the same way.
    const prizeList = fieldAt(body, "prizes", "list");
    if (prizeList != null) {
      const p = validatePrizes(prizeList, league.teamCount);
      if (p) throw err("invalid_settings", p);
    }
    for (const section of sections) {
      // Per-team dues and part payments are written only by the dues routes; a settings page
      // holding an older copy of the dues section must not overwrite them. placesPay is the league's from creation (W002).
      // The dues payout account (stripeAccountId) is the server's to set, from a future payout onboarding, never a settings
      // save: a commissioner or co-commissioner could otherwise point card payments anywhere.
      const incoming: unknown = section === "dues" ? (({ perTeam: _perTeam, partial: _partial, placesPay: _placesPay, stripeAccountId: _payout, ...rest }) => rest)(spreadOf(body[section]))
        // The luxury tax book (which seasons are already taxed) belongs to the legality sweep (C7, Sep 29 2026): a settings
        // page echoing its stale copy back could un-book a season and tax it twice.
        : section === "cap" ? withoutEngineCapKeys(body[section])
        // The keeper cut's own marks: a page or template echoing a stale or empty copy must not
        // reopen a cut, lose its backup, or move the release window.
        : section === "keepers" ? withoutKeeperEngineKeys(body[section])
        // Division names are saved trimmed, whichever client sent them (W047).
        : section === "divisions" ? tidyDivisions(body.divisions)
        // A poll's times are stored as ISO strings, as setDraftPoll stores them: the worker casts closesAt for every league.
        : section === "draftPoll" ? draftPollTimes(body.draftPoll as SettingsSection)
        // A blanked part of the rules (rules.roster: null, say) is no change: spread in, it wiped
        // every roster rule back to its default and turned Two-Way Players to One Player. A blank value still clears a key.
        : section === "rules" ? withoutBlankParts(settings.rules, body.rules) : body[section];
      // A section that is a list (tiebreakers) replaces whole. Spreading it into an object turned
      // ["h2h","points_for"] into {"0":"h2h","1":"points_for"}, which resolveTiebreakers ignored.
      if (Array.isArray(incoming)) { settings[section] = [...incoming]; continue; }
      const part = incoming as SettingsSection;
      settings[section] = { ...(Array.isArray(settings[section]) ? {} : settings[section] ?? {}), ...part };
      // League Calendar: a date the commissioner cleared arrives as null (settingsDiff.ts) and is removed, so its default applies again.
      if (section === "calendar") for (const k of Object.keys(settings.calendar)) if (settings.calendar[k] == null || settings.calendar[k] === "") delete settings.calendar[k];
      // Explicit whole-collection replaces: lists/maps inside a section
      // overwrite rather than merge, so removals stick.
      for (const key of ["categories", "weights", "slots", "cutPenaltyTiers", "boxes", "hitterWeights", "pitcherWeights", "multipliers", "teamIds", "teams", "customCats", "lowerIsBetter"]) {
        if (part[key] !== undefined) settings[section][key] = part[key];
      }
      if (OPEN_SECTIONS.has(section)) {
        const size = JSON.stringify(settings[section]).length;
        if (size > OPEN_SECTION_BYTES_MAX && size > JSON.stringify((league.settings as any)?.[section] ?? {}).length) throw err("invalid_settings", SECTION_TOO_LARGE(section));
      }
    }
    // SC11: a category added to a league with a saved Lower Wins list carries its default direction into the list, as the
    // stat picker does, unless the save sent its own list (one that differs from the saved one).
    const sentCategories = fieldAt(body, "scoring", "categories"), sentLower = fieldAt(body, "scoring", "lowerIsBetter");
    const savedLower = (league.settings as any)?.scoring?.lowerIsBetter;
    if (Array.isArray(sentCategories) && Array.isArray(settings.scoring?.lowerIsBetter)
      && (sentLower === undefined || JSON.stringify(sentLower) === JSON.stringify(savedLower))) {
      settings.scoring.lowerIsBetter = lowerAfterCategories(settings.scoring.lowerIsBetter, (league.settings as any)?.scoring?.categories, sentCategories);
    }
    // Two-Way Players: every path lands here (League Settings, the fun PUT, the assistant, the app).
    // A save that moves the rule is refused after the draft or while a team holds a two-way player (twoWayChangeProblem);
    // any other save keeps the rule the league holds.
    if (body.rules) {
      const prevRules = (league.settings as any)?.rules;
      const held = keepTwoWayRule(prevRules, settings.rules);
      const sent = keepTwoWayRule(prevRules, settings.rules, true);
      if (resolveRules(sent).roster.twoWay !== resolveRules(held).roster.twoWay) {
        const problem = await twoWayChangeProblem(tx, league);
        if (problem) throw err("invalid_settings", problem);
      }
      settings.rules = sent;
    }
    // Contract Mode is chosen when the league is created and never changes: every save keeps it.
    if (body.keepers) settings.keepers = keepContractMode((league.settings as any)?.keepers, settings.keepers);
    // Waiver Bids From changes only before the season starts: teams plan their money around it. A cap
    // or keeper change that flips bids between cap room and FAAB is held the same way (Claude Review on #4214),
    // ahead of the checks on the values, since no value can change now.
    if (body.faab || body.keepers || body.cap) {
      const problem = waiverBidSourceSaveProblem(league.state, league.settings, settings);
      if (problem) throw err("invalid_settings", problem);
    }
    // The team salary cap is a keeper rule: a patch turning the old settings.cap on is refused.
    if (body.cap) {
      const problem = legacyCapProblem(body.cap);
      if (problem) throw err("invalid_settings", problem);
    }
    // The keeper engine's team cap needs keepers that cost a salary: checked on the merged keepers section.
    if (body.keepers) {
      const problem = salaryCapProblem(settings) ?? keeperLeagueTypeProblem(league.leagueType, settings);
      if (problem) throw err("invalid_settings", problem);
      // A keeper cost the league's startup draft cannot charge is refused, as the wizard
      // refuses it: checked against a startup draft that has not finished, else the format the settings name when there
      // is none. Once the newest startup draft has finished, nothing is refused here; Schedule Draft is the gate.
      const startups = isSeasonKind(league.kind) ? await startupDraftsOf(tx, league.id) : null;
      const keeperDraft = keeperDraftSaveProblem(league, settings, keeperSaveDraft(startups, league.settings));
      if (keeperDraft) throw err("invalid_settings", keeperDraft);
    }
    // Stats the ingest records only from 2027 games on: a league scores them once it plays that season.
    if (body.scoring) {
      const saved = (league.settings as any)?.scoring;
      // A season league scores its categories and point values off the stat catalog; fun kinds keep their own game section.
      const problem = scoringSeasonProblem(settings.scoring, league.seasonYear, saved) ?? (isSeasonKind(league.kind) ? unknownScoringKeyProblem(settings.scoring, saved) : null);
      if (problem) throw err("invalid_settings", problem);
    }
    // Player pool: a team list sent without a mode edits the saved custom pool, so the
    // merged section must still be custom.
    if (fieldAt(body, "pool", "teams") != null && settings.pool?.mode !== "custom") throw err("invalid_settings", "pool.teams goes with pool.mode custom");
    // New clubs reach every draft of the league that has not started; while one runs the
    // change waits. Fun kinds keep their own pools.
    let draftPools: Awaited<ReturnType<typeof draftsOnNewPool>> = [];
    if (body.pool && isSeasonKind(league.kind) && poolClubsChanged(resolvePool(league.settings), resolvePool(settings))) {
      const planned = await draftsOnNewPool(tx, league, resolvePool(settings), clockNow());
      if (typeof planned === "string") throw err("invalid_settings", planned);
      draftPools = planned;
    }
    // Playoffs are head-to-head only (WP9, D3): checked on the merged settings, so neither a bracket saved into a
    // roto league nor a format change that leaves one behind gets through. The page sends teams 0 with the change.
    if (body.playoffs || body.scoring) {
      const problem = playoffsProblem(settings);
      if (problem) throw err("invalid_settings", problem);
    }
    // Best ball leagues: points scoring and the best ball rule stay on.
    if (body.scoring || body.rules) {
      const problem = bestBallLeagueProblem(settings);
      if (problem) throw err("invalid_settings", problem);
    }
    // Best ball picks every finished day at read time from today's roster spots and today's
    // Auto-Set Best Lineup switch, so a change to either mid-season re-picked the whole season. Both are fixed once the
    // season is under way; a closed season (no longer in season) is frozen and may change for the next one.
    if ((body.rules || patch.roster) && league.state === "in_season") {
      const was = bestBallOn(league as any), now = bestBallOn({ ...(league as any), settings });
      const slotsOf = (x: any) => JSON.stringify([x?.roster?.slots ?? null, normalizeCustomSlots(x?.roster?.customSlots)]);
      const flipped = was !== now;
      const reshaped = was && slotsOf(league.settings) !== slotsOf(settings);
      if ((flipped || reshaped) && await seasonStarted(tx, league as any)) {
        throw err("invalid_settings", flipped
          ? "Auto-Set Best Lineup cannot be turned on or off once the season starts: every finished day would be picked again."
          : "Roster spots cannot change once the season starts while Auto-Set Best Lineup is on: every finished day would be picked again.");
      }
    }
    // A FAAB minimum bid above the budget: checked on the merged waivers and faab sections.
    if (sections.some((s) => s === "waivers" || s === "faab")) {
      const problem = faabMinBidProblem(settings, league.kind);
      if (problem) throw err("invalid_settings", problem);
    }
    // Division Weeks need one opponent a period: checked on the merged schedule, since a client sends only the key that changed.
    if (body.schedule) {
      const problem = divisionWeeksPairProblem(settings.schedule);
      if (problem) throw err("invalid_settings", problem);
    }
    // A season-long roster needs a spot that scores (W040), checked on the merged roster; fun kinds are not checked.
    if (patch.roster && isSeasonKind(league.kind) && settings.roster?.slots) {
      const problem = rosterStarterProblem(settings.roster.slots, normalizeCustomSlots(settings.roster.customSlots));
      if (problem) throw err("invalid_settings", problem);
    }
    // A Minimum Starters value the merged roster cannot meet (W122): refused on a Rules or Rosters save until cleared.
    if ((sections.includes("roster") || sections.includes("rules")) && settings.roster?.slots) {
      const problem = minActiveProblem(resolveRules(settings.rules), settings.roster.slots);
      if (problem) throw err("invalid_settings", problem);
    }
    // Copies of each player: when it may change, the migration it needs, and the settings it cannot share a league with.
    if (sections.some((s) => s === "pool" || s === "cap" || s === "keepers")) {
      const problem = await copiesSettingProblem(tx, league, league.settings, settings);
      if (problem) throw err("invalid_settings", problem);
    }
    // Roster columns: a removed column takes its stored values with it, so a new column never inherits them.
    if (fieldAt(body, "roster", "columns") !== undefined && settings.rosterColumnValues) {
      settings.rosterColumnValues = pruneColumnValues(columnValuesOf(settings), normalizeRosterColumns(settings.roster?.columns));
    }
    // SP9: a calendar save is checked whole (a client sends only the dates that changed), and Season End never moves into the past mid-season.
    if (body.calendar) {
      const problem = calendarSaveProblem((league.settings as any)?.calendar, settings.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season",
        { today: etDate(clockNow()), inSeason: league.state === "in_season", calendar: calendarOptsOf(keyDateUses(league)) });
      if (problem) throw err("invalid_settings", problem);
    }
    // The season plan: before Opening Day its dates go into the calendar; once the season starts it is frozen.
    const planned = await planOnSave(tx, league, settings, patch);
    planApplied = planned.applied;
    // SP2/SP3: a seeded bracket keeps its shape, Playoff Teams stops at the team count, and no save runs the bracket further past Season End.
    if (body.playoffs || body.calendar) {
      const problem = await playoffsSaveProblem(tx, league, league.settings, planned.settings, { planApplied: planned.applied });
      if (problem) throw err("invalid_settings", problem);
    }
    // The season's start never moves onto or before a scheduled startup draft.
    if (planned.applied || body.calendar || body.playoffs || fieldAt(body, "schedule", "plan") !== undefined || fieldAt(body, "schedule", "period") !== undefined) {
      const problem = await openingDayDraftProblem(tx, league, planned.settings);
      if (problem) throw err("invalid_settings", problem);
    }
    // Guillotine leagues: roto or points, one period per cut inside the season. Checked on the settings as
    // they will be saved, after the season plan has rewritten the calendar (X04), so a plan or playoff save that
    // shortens the season is caught as well as a calendar edit.
    if (planned.applied || body.guillotine || body.scoring || body.calendar) {
      const problem = guillotineProblem(planned.settings, guillotineFacts(league, planned.settings));
      if (problem) throw err("invalid_settings", problem);
    }
    if (opts.check) await opts.check(tx, league, planned.settings);
    // The options a finished day keeps (scoringExtras.ts settingsOn): a change notes the value it replaced.
    // SC8: finished weeks keep the rules they were played under. A week finalized before rules were
    // kept has none on record, so a change to them first notes the rules it had: the settings as they were until now.
    let next = planned.settings;
    if (keptRulesChanged(league.settings, next)) {
      const weeks = await weeksWithoutKeptRules(tx, league as any);
      if (weeks.length) { const rules = captureWeekRules(league.settings); next = withWeekRules(next, league.seasonYear, weeks.map((week) => ({ week, rules }))); }
    }
    const saved = withRuleHistory(league.settings, next, etDate(clockNow()));
    const updatedAt = new Date(clockNow());
    await tx.update(hostedLeagues).set({ settings: saved, updatedAt }).where(eq(hostedLeagues.id, leagueId));
    // The team salary cap turned on (F23, Dec 3 2026): salaries and contract years an import kept become cap sheet rows.
    if (!hostedCapConfig(league.settings) && hostedCapConfig(saved)) await contractsFromImportedTerms(tx, { ...league, settings: saved }, updatedAt.getTime());
    if (draftPools.length) await writeDraftPools(tx, draftPools, updatedAt);
    // `at`: the save's updatedAt, which a later save's stale check (LS3) compares with the time its page loaded.
    // `changes`: what a person's save changed, as the League Sheet reads it, for the members' League Settings Changes
    // email (settingsChangeNotices.ts). A job's own write (actor "system") carries none, so it never sends one.
    const changes = actorUserId === SYSTEM_ACTOR ? null : settingsSaveChanges(league, league.settings, saved);
    await tx.insert(hostedLeagueAudit).values({
      leagueId, actorUserId, action: "settings_updated", payload: { sections, patch, at: updatedAt.getTime(), ...(changes ? { changes } : {}) },
    });
    // New division assignments build the schedule again on its own dates while no week has been scored, so a
    // team moved into a division does not keep the byes it had in the Division Weeks.
    let scheduleRebuilt: number | null = null;
    if (body.divisions && Number(saved.schedule?.divisionWeeks ?? 0) > 0
      && JSON.stringify(resolveDivisions(league.settings)) !== JSON.stringify(resolveDivisions(saved))) {
      scheduleRebuilt = await rebuildOnStoredDatesTx(tx, leagueId, { skipIfScored: true });
    }
    // WA2: a new waiver schedule re-dates the pending claims, so moving the run earlier strands none of them.
    if (sections.includes("waivers")) await redatePendingClaims(tx, { ...league, settings: saved }, clockNow());
    before = league.settings;
    return { ok: true, settings: saved, updatedAt: updatedAt.toISOString(), ...(scheduleRebuilt ? { scheduleRebuilt } : {}) };
  });
  // A plan save rebuilds a schedule that no longer matches it (nothing is scored before the season starts).
  if (planApplied) {
    const synced = await syncPlannedSchedule(db, leagueId, { before });
    if (synced.rebuilt) out.scheduleRebuilt = synced.weeks;
  }
  // A switch to first come, first served settles the claims already in, so no add after it waits behind them.
  if (sections.includes("waivers") && before) await settleAfterSwitch(db, leagueId, before);
  // Looking for Managers on or off changes the Host page list: clear its cache (review of #2349).
  if (sections.includes("marketplace")) bustOpenLeaguesCache();
  // Excluded games and the league median game change finished weeks: re-score the ones they touch.
  if (body.scoring && before) {
    try {
      const { rescoreForScoringChange } = await import("./weekFinalize");
      const rescored = await rescoreForScoringChange(db, leagueId, before, out.settings);
      if (rescored.length) out.rescored = rescored;
    } catch (e) { console.warn("[hosted-settings] re-score after a scoring change failed:", e); }
  }
  return out;
}

/**
 * Change one part of a league's settings under a row lock (hardening plan 1.6).
 * Sweeps that used to spread `{ ...league.settings, x }` from a stale read
 * (IL alerts, waiver run times) go through here so nobody's change is lost.
 */
export async function patchLeagueSettings(db: HostedDb, leagueId: string, mutate: (settings: any) => any, nowMs = clockNow()): Promise<any> {
  return (db as any).transaction(async (tx: any) => {
    const league = await requireLockedLeague(tx, leagueId);
    const next = mutate({ ...((league.settings as any) ?? {}) });
    await tx.update(hostedLeagues).set({ settings: next, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, leagueId));
    return next;
  });
}

/**
 * Claim one event before announcing it: settings[section][key] = value, written under the row lock only when the stored
 * value is not already `value` (with `onlyIfAbsent`, only when nothing is stored). True only for the caller that wrote
 * it. Two sweeps at once (two servers during a deploy) both read the event as new from their own copy of the settings;
 * the second waits on the first one's lock, re-reads, finds the key set and gets false, so the event is announced once.
 */
export async function claimLeagueSettingsKey(db: HostedDb, leagueId: string, section: string, key: string, value: unknown, opts: { onlyIfAbsent?: boolean; nowMs?: number } = {}): Promise<boolean> {
  return (db as any).transaction(async (tx: any) => {
    const league = await lockLeagueSettings(tx, leagueId);
    if (!league) return false;
    const settings = (league.settings as any) ?? {};
    const map = settings[section] && typeof settings[section] === "object" && !Array.isArray(settings[section]) ? settings[section] : {};
    const stored = map[key];
    if (opts.onlyIfAbsent ? stored != null : JSON.stringify(stored) === JSON.stringify(value)) return false;
    await tx.update(hostedLeagues).set({ settings: { ...settings, [section]: { ...map, [key]: value } }, updatedAt: new Date(opts.nowMs ?? clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    return true;
  });
}
