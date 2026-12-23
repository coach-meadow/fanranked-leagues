import { siteName } from "../../league-site/identity";
/**
 * Creating a hosted league (Best Ball 40 plan R3, Oct 15 2026): the one owner of POST /api/hosted/leagues, so the
 * route and the public rooms (D3: a body with room.template, admin only) build a league the same way. It validates the body, writes the
 * league and its teams, and applies the wizard's draft, schedule and divisions in one transaction through the owners
 * the separate routes use (draftSetup.ts, seasonEngine.ts, leagueSettings.ts). A refused body throws an AppError with
 * the status and message the route sends; a refused draft throws DraftSetupError, and a refused name a DraftEngineError.
 */
import { AppError } from "../middleware/asyncRoute";
import { clockNow } from "../lib/clock";
import { assertClean } from "../lib/profanity";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { clampTeamName, clampLeagueName, NAME_MIN, nameTooShort } from "../../shared/hosted/names";
import { isLeagueTypeChoice, storedLeagueType, draftKindOf, STANDARD_KEEPER_COUNT, teamCountRange, teamsRangeProblem, standardRosterSlots, type LeagueTypeChoice } from "../../shared/hosted/setup";
import { roundRobinDivisions } from "@shared/hosted/scoringPeriods";
import { playoffTeamsOverProblem, divisionsOverTeamsProblem } from "../../shared/hosted/standings";
import { applySetupTier, isSetupTier } from "../../shared/hosted/playoffDraftTiers";
import { siteHostedFlag } from "../../shared/hosted/siteHosted";
import { validatePayouts, placesPay } from "../../shared/hosted/payouts";
import { applySeasonPlan } from "../../shared/hosted/seasonPlan";
import { scoringSeasonProblem } from "../../shared/hosted/scoringFormats";
import { keeperDraftProblem } from "../../shared/hosted/keeperSalaryCap";
import { contractSplitProblem } from "../../shared/hosted/draftMath";
import { keeperLeagueTypeProblem } from "../../shared/hosted/keeperCost";
import { newLeagueRules, type SavedRules } from "../../shared/hosted/rules";
import { seasonDatesProblem, defaultSeasonYear, seasonYearProblem, draftStartProblem } from "../../shared/hosted/calendar";
import { NEW_LEAGUE_REVIEW } from "../../shared/hosted/transactions";
import { ROOM_TEMPLATES, isRoomTemplate, roomCreateBody, roomSettings, type RoomTemplate } from "../../shared/hosted/publicRooms";
import { isFootballKind } from "../../shared/hosted/funRules";
import { isFunKind, isDraftKind, defaultGameSettings, defaultMembership, validateGameSection } from "./fun/kinds";
import { settingsFromSetup, withLeagueTypeFormat } from "./leagueSetup";
import { copiedLeagueFor, withCopiedSections, copiedAt } from "./copySource";
import { planToday } from "./seasonPlan";
import { copiesSettingProblem } from "./playerCopies";
import { finishLeagueCreate } from "./fun/onboarding";
import { hostingOpenFor, isAdminUser, createCapExceeded, CREATE_CAP_MESSAGE } from "./hostingGate";
import { createDraftForLeague } from "./draftSetup";
import { generateSchedule } from "./seasonEngine";
import { updateLeagueSettings } from "./leagueSettings";
import { leagueNumberOf } from "./fun/leagueNumber";
import type { HostedDb } from "./core/db";
import { TEST_DRAFT_KEY, type TestDraftMark } from "../../shared/hosted/testDraft";
import { newClaimToken } from "./openSeats";


/**
 * League templates (FR-ONB-1): sane defaults, everything editable later. A league made from one also stores its type's
 * standard roster (templateRoster), so its drafts play the roster fit and its room shows slots.
 */
const TEMPLATES: Record<string, { leagueType: "dynasty" | "keeper"; settings: Record<string, unknown> }> = {
  dynasty_roto: { leagueType: "dynasty", settings: { scoring: { format: "roto_5x5" } } },
  dynasty_h2h_cats: { leagueType: "dynasty", settings: { scoring: { format: "h2h_categories" } } },
  dynasty_points: { leagueType: "dynasty", settings: { scoring: { format: "h2h_points" } } },
  keeper: { leagueType: "keeper", settings: { scoring: { format: "roto_5x5" }, keepers: { count: STANDARD_KEEPER_COUNT } } },
};

/**
 * The roster a league made from a plain template (no wizard sections) stores: its league type's standard, the one the
 * wizard starts on (standardRosterSlots). Before Nov 1 2026 these leagues had no roster.slots, so the draft room fell
 * back to "every player scores" and the season roster fit was off. The type
 * is the one the body names, else the template's. A wizard create sends its own roster section and never reads this.
 */
export const templateRoster = (t: LeagueTypeChoice): { roster: { slots: Record<string, number> } } => ({ roster: { slots: standardRosterSlots(t) } });

/** The room template a room create asks for: an admin's, and one FanRanked defines. */
function roomTemplateFor(room: any, adminCreator: boolean): RoomTemplate {
  if (!adminCreator) throw new AppError(403, "Only an admin can open a room");
  if (!isRoomTemplate(room?.template)) throw new AppError(400, "That room template does not exist");
  return room.template;
}

/** The league type a create body names, and the template it starts from (only one the server defines: an own key, so "toString" and friends are not templates). */
export function createTemplateOf(body: any): { leagueTypeIn: LeagueTypeChoice | null; templateKey: string; fullSeasonType: string } {
  const leagueTypeIn = isLeagueTypeChoice(body?.leagueType) ? body.leagueType : null;
  const templateKey = Object.hasOwn(TEMPLATES, String(body?.template ?? "")) ? String(body.template) : leagueTypeIn === "keeper" ? "keeper" : "dynasty_roto";
  // Guillotine and Best Ball are league types, saved as redraft with the format fixed on by fullSeasonSettings.
  return { leagueTypeIn, templateKey, fullSeasonType: leagueTypeIn ? storedLeagueType(leagueTypeIn) : TEMPLATES[templateKey].leagueType };
}

/**
 * The settings a full-season create stores, from its parts: the template (and its type's roster, templateRoster), the
 * new-league trade review, the wizard's sections (settingsFromSetup), the new-league rules, the setup stamp, `extra`
 * (the FanRanked-hosted flag) and a room's settings, with the league type's format fixed on (withLeagueTypeFormat).
 * createHostedLeague writes it; the wizard's Grand Prize line (grandPrize/setupNote.ts) reads the same, so the line
 * never disagrees with the league it makes. Pure.
 */
export function fullSeasonSettings(o: { leagueTypeIn: LeagueTypeChoice | null; templateKey: string; sections: Record<string, any> | null; setupMeta: Record<string, unknown> | null; extra: Record<string, unknown>; room: RoomTemplate | null; teamCount: number; seasonYear: number }): Record<string, any> {
  const template = TEMPLATES[o.templateKey];
  return withLeagueTypeFormat(o.leagueTypeIn, { ...template.settings, trades: { ...NEW_LEAGUE_REVIEW, ...((template.settings as any)?.trades ?? {}) }, ...(o.sections ? {} : { template: o.templateKey, ...templateRoster(o.leagueTypeIn ?? template.leagueType) }), ...(o.sections ?? {}), rules: o.sections?.rules ?? newLeagueRules(template.settings.rules as SavedRules | undefined), ...(o.setupMeta ? { setup: o.setupMeta } : {}), ...o.extra, ...(o.room ? roomSettings(o.room) : {}) }, { teamCount: o.teamCount, seasonYear: o.seasonYear });
}

/**
 * The settings a wizard create body would store (the wizard's Review previews: the Grand Prize line in
 * grandPrize/setupNote.ts and the constitution in constitution.ts), built exactly as createHostedLeague builds them:
 * fullSeasonSettings over settingsFromSetup, with the season plan's calendar applied the way the create applies it.
 * Null when it is not a full-season wizard body, or when the create would refuse an answer (the Review's own problems
 * say what to fix). Pure.
 */
export function wizardSettingsOf(body: any, today: string = planToday()): { settings: Record<string, any>; rosters: ReturnType<typeof settingsFromSetup>["rosters"]; fullSeasonType: string; teamCount: number; seasonYear: number } | null {
  if (!body || typeof body !== "object" || (body.kind != null && body.kind !== "dynasty") || !body.setup || typeof body.setup !== "object") return null;
  let sections: Record<string, any>;
  let rosters: ReturnType<typeof settingsFromSetup>["rosters"];
  try { ({ sections, rosters } = settingsFromSetup(body.setup, "dynasty")); } catch { return null; }
  const { leagueTypeIn, templateKey, fullSeasonType } = createTemplateOf(body);
  const teamCount = Number(body.teamCount);
  const seasonYear = Number(body.seasonYear) || defaultSeasonYear(today);
  // The create's own team count range (teamCountRange), checked before anything is built per team: the Review's
  // constitution preview lays out one seat per team.
  const teamRange = teamCountRange("dynasty");
  if (!Number.isInteger(teamCount) || teamCount < teamRange.min || teamCount > teamRange.max) return null;
  const planned = applySeasonPlan(sections, seasonYear, { from: today, teamCount });
  if (planned && "problem" in planned) return null;
  if (planned) sections = { ...sections, ...planned.sections };
  const settings = fullSeasonSettings({ leagueTypeIn, templateKey, sections, setupMeta: null, extra: {}, room: null, teamCount, seasonYear });
  return { settings, rosters, fullSeasonType, teamCount, seasonYear };
}

/**
 * The open seats' names a copied league starts with (Copy a League I Run, Dec 1 2026): the wizard sends the other teams'
 * names from the league it copies, in seat order, for the seats after the commissioner's (every seat when the
 * commissioner holds none). A name too short, too long or not clean is left as "Team N". Returns one entry per seat,
 * "" where the seat keeps its standard name.
 */
export function copiedSeatNames(raw: unknown, teamCount: number, commissionerHasTeam: boolean): string[] {
  const names = Array.isArray(raw) ? raw.slice(0, 64) : [];
  const offset = commissionerHasTeam ? 1 : 0;
  return Array.from({ length: teamCount }, (_, i) => {
    const n = i < offset ? "" : clampTeamName(typeof names[i - offset] === "string" ? names[i - offset] : "");
    if (!n || n.length < NAME_MIN) return "";
    try { assertClean(n, "That team name"); return n; } catch { return ""; }
  });
}

/** The signed-in creator, as the auth middleware sets it (hostingGate reads the email for the admin check). */
export type LeagueCreator = { id: string; email?: string | null };

/**
 * Create a league from a create body (the wizard's, an old client's, or a fun kind's). Returns what the route sends:
 * the league with its number, its teams, and the draft, MiLB draft and schedule the body asked for.
 */
export const FOOTBALL_CREATE_REFUSED = "Football leagues are made from the football create page";

/** Server-only parts of a create no client body can set: an admin test league's marker (server/hosted/testDraft.ts). */
/**
 * `demo`: a demo league's create (server/hosted/demo), which keeps its own per-user cap instead of the daily create cap.
 * Its value is the league's first settings.demo, written with the league itself: from its first row the league is a demo
 * league to every job, so no wall-clock pass ever starts its draft or runs its day.
 */
export interface LeagueCreateInternal { testDraft?: TestDraftMark; demo?: Record<string, unknown> }

export async function createHostedLeague(db: HostedDb, user: LeagueCreator, body: any, internal: LeagueCreateInternal = {}) {
  const adminCreator = isAdminUser(user);
  // A public room (Best Ball 40 plan D3): admins only, built from its template; the body gives at most a name and a season.
  const room = body?.room != null ? roomTemplateFor(body.room, adminCreator) : null;
  if (room) body = roomCreateBody(room, { name: clampLeagueName(body.name) || ROOM_TEMPLATES[room].name, seasonYear: Number(body.seasonYear) || undefined });
  // A football kind has its own create path (football playoff spec R0); here it would fall through to dynasty.
  if (isFootballKind(body?.kind)) throw new AppError(400, FOOTBALL_CREATE_REFUSED);
  const kind = isFunKind(body?.kind) ? body.kind : "dynasty";
  const gate = hostingOpenFor(kind, user);
  if (!gate.open) throw new AppError(403, gate.reason ?? "");
  if (!adminCreator && !internal.demo && await createCapExceeded(db as any, user.id, clockNow())) throw new AppError(429, CREATE_CAP_MESSAGE);
  const name = clampLeagueName(body?.name);
  if (name.length < NAME_MIN) throw new AppError(400, nameTooShort("League"));
  assertClean(name, "That league name");
  if (body?.teamName) assertClean(String(body.teamName), "That team name");
  // A team name the commissioner typed meets the same minimum as every other team name (W024); none sent keeps "Team 1".
  const teamNameIn = clampTeamName(body?.teamName);
  if (teamNameIn && teamNameIn.length < NAME_MIN) throw new AppError(400, nameTooShort("Team"));
  const mode = kind === "playoff_draft" || (kind !== "dynasty" && body?.mode === "postseason") ? "postseason" : "season";
  // On-ramp PRD: the wizard names the league type and sends the settings sections it walked
  // through; they are validated like a settings patch and written with the row, so a new league never
  // waits on someone pressing Save on the Rosters page.
  const { leagueTypeIn, templateKey, fullSeasonType } = createTemplateOf(body);
  const template = TEMPLATES[templateKey];
  // Guillotine and Best Ball are league types, saved as redraft with the format fixed on below.
  const leagueType = kind === "dynasty" ? fullSeasonType : "redraft";
  const setup = kind === "dynasty" && body?.setup && typeof body.setup === "object" ? settingsFromSetup(body.setup, kind) : null;
  const setupMeta = setup ? { via: "wizard", at: new Date(clockNow()).toISOString(), rosters: setup.rosters } : null;
  // A dynasty league's keeper rules: no draft pick cost, and salaries on the team salary cap.
  if (setup?.sections?.keepers) { const p = keeperLeagueTypeProblem(leagueType, { keepers: setup.sections.keepers }); if (p) throw new AppError(400, p); }
  // Copies of each player: above 1 needs migration 0090 and a league without a cap or keeper costs.
  if (setup?.sections?.pool?.copies != null) { const p = await copiesSettingProblem(db as any, { id: "", state: "setup" }, {}, { ...template.settings, ...setup.sections }); if (p) throw new AppError(400, p); }
  // Hosted by FanRanked: admins only, and the site holds no team in its own league.
  const siteHosted = body?.siteHosted === true && adminCreator;
  if (body?.siteHosted === true && !siteHosted) throw new AppError(403, `Only an admin can host a league as ${siteName()}`);
  const commissionerHasTeam = !siteHosted && body?.commissionerHasTeam !== false;
  if (!name) throw new AppError(400, "League name is required");
  // Draft kinds fix the team count; pick kinds start with just the host and grow on join.
  const teamCount = isDraftKind(kind) ? Number(body?.teamCount) : (commissionerHasTeam ? 1 : 0);
  const teamRange = teamCountRange(kind);
  if (isDraftKind(kind) && (!Number.isInteger(teamCount) || teamCount < teamRange.min || teamCount > teamRange.max)) {
    throw new AppError(400, teamsRangeProblem(teamRange));
  }
  // Payout places stop at the league's last place, as the settings route checks them (leagueSettings.ts).
  // Every wizard create pays its places by the final finish (newLeagueDues), so it may add a Regular Season row.
  const payoutProblem = validatePayouts(setup?.sections?.dues?.payouts, teamCount, placesPay(setup?.sections));
  if (payoutProblem) throw new AppError(400, payoutProblem);
  const funGameDefaults: any = kind !== "dynasty" ? defaultGameSettings(kind, mode) : null;
  if (kind === "playoff_draft" && funGameDefaults) {
    funGameDefaults.format = "points";
    const rr = Number(body?.rounds); if (Number.isInteger(rr) && rr >= 1 && rr <= 40) funGameDefaults.rounds = rr;
    // How Teams Are Built: a tier picked on the create form; none leaves the league as before.
    if (body?.setupTier != null) {
      if (!isSetupTier(body.setupTier)) throw new AppError(400, "setupTier must be simple, medium or advanced");
      const t = applySetupTier({
        ...funGameDefaults, setupTier: body.setupTier,
        positionLimits: body.setupTier === "medium" ? { maxHitters: Number(body?.hitters), maxPitchers: Number(body?.pitchers) } : null,
        rosterSlots: body.setupTier === "advanced" ? body?.rosterSlots ?? null : null,
        // Tiers are cumulative: Medium and Advanced set their own points; Advanced toggles adds/drops and trades (off by default).
        ...(body.setupTier !== "simple" && body?.weights && typeof body.weights === "object" ? { weights: body.weights } : {}),
        ...(body.setupTier === "advanced" ? { moves: body?.moves, trades: body?.trades } : {}),
      });
      if (t.error) throw new AppError(400, t.error);
      const bad = validateGameSection(t.game);
      if (bad) throw new AppError(400, bad);
      Object.assign(funGameDefaults, t.game);
    }
  }
  // The FanRanked-hosted flag rides on every kind's settings, a full-season league's included (Best Ball 40 F1, Oct 15 2026).
  const siteHostedSettings = siteHosted ? { siteHosted: siteHostedFlag(user.id, new Date(clockNow()).toISOString()) } : {};
  // A fun league starts on every new league's rules too (newLeagueRules), so Ohtani is two players there as well.
  const funSettings = kind !== "dynasty"
    ? { game: funGameDefaults, membership: { ...defaultMembership(kind), maxMembers: isDraftKind(kind) ? teamCount : defaultMembership(kind).maxMembers }, scoring: { format: "points" }, rules: newLeagueRules(undefined), ...siteHostedSettings }
    : null;
  // A full-season league is set up for a season the wizard offers: the season under way by
  // default, read on one Eastern day for the whole request. The fun kinds keep their own postseason and season rules.
  const today = planToday();
  const seasonYear = Number(body?.seasonYear) || (kind === "dynasty" ? defaultSeasonYear(today) : mode === "postseason" ? new Date(clockNow()).getFullYear() : new Date(clockNow()).getFullYear() + 1);
  if (kind === "dynasty") { const p = seasonYearProblem(seasonYear, today); if (p) throw new AppError(400, p); }
  // Stats recorded only from 2027 games on: the wizard's scoring waits for the league's season too.
  const seasonProblem = scoringSeasonProblem(setup?.sections?.scoring, seasonYear);
  if (seasonProblem) throw new AppError(400, seasonProblem);
  // The season plan: a wizard that sends settings.schedule.plan gets its calendar dates and its
  // schedule windows from the one builder, whatever dates the request carried. Without a plan nothing changes.
  let plannedWindows: unknown[] | null = null;
  if (kind === "dynasty" && setup) {
    const planned = applySeasonPlan(setup.sections, seasonYear, { from: today, teamCount });
    if (planned && "problem" in planned) throw new AppError(400, planned.problem);
    if (planned) { Object.assign(setup.sections, planned.sections); plannedWindows = planned.plan.windows; }
  }
  // The wizard's trade deadline and schedule stay inside the league's own season.
  if (kind === "dynasty") {
    const datesProblem = seasonDatesProblem(seasonYear, { tradeDeadline: setup?.sections?.calendar?.tradeDeadline, windows: plannedWindows ?? body?.schedule?.windows });
    if (datesProblem) throw new AppError(400, datesProblem);
  }
  // Wizard in one call (WP10 10.13): the league, its teams and the draft, schedule and divisions it asked for go in
  // one transaction through the owners the separate routes use (draftSetup.ts, seasonEngine.ts, leagueSettings.ts);
  // a refused draft or schedule leaves no half-made league. Old clients that still send the three follow-up calls
  // keep working: the routes stay. The three ride only on a dynasty league; the pick kinds have no draft here.
  // Separate MLB and MiLB drafts: the wizard may add a MiLB draft beside an MLB-only startup draft.
  const extras = kind === "dynasty" ? { draft: body?.draft, minorsDraft: body?.minorsDraft, schedule: body?.schedule, divisions: body?.divisions } : { draft: undefined, minorsDraft: undefined, schedule: undefined, divisions: undefined };
  for (const [k, v] of Object.entries(extras)) if (v != null && (typeof v !== "object" || Array.isArray(v))) throw new AppError(400, `${k} must be an object`);
  if (extras.minorsDraft && extras.draft?.mlbOnly !== true) throw new AppError(400, "A MiLB draft comes with a separate MLB draft.");
  // The wizard's own team-count checks, so a hand-made request cannot make a bracket that never starts or
  // divisions that cannot all hold a team.
  const playoffsOver = kind === "dynasty" ? playoffTeamsOverProblem(Number(setup?.sections?.playoffs?.teams ?? 0), teamCount) : null;
  if (playoffsOver) throw new AppError(400, playoffsOver);
  const divisionsOver = Array.isArray(extras.divisions?.names) ? divisionsOverTeamsProblem(extras.divisions.names.length, teamCount) : null;
  if (divisionsOver) throw new AppError(400, divisionsOver);
  // A draft start on or after the first scored day, read from the calendar the season plan built.
  const lateDraft = draftStartProblem(extras.draft?.scheduledAt, setup?.sections?.calendar); if (lateDraft) throw new AppError(400, lateDraft);
  // A keeper cost the startup draft can work with, when the wizard sent keepers; the wizard's Problems say the same.
  const keeperDraft = setup?.sections?.keepers ? keeperDraftProblem({ ...template.settings, ...setup.sections }, draftKindOf(extras.draft)) : null;
  if (keeperDraft) throw new AppError(400, keeperDraft);
  // A contract league with Minors spots drafts in two parts (rules v2, rule 8): its startup auction comes with the snake
  // draft for its prospects. The wizard sends both; a create that leaves the second out is refused.
  const splitDrafts = setup?.sections?.keepers ? contractSplitProblem({ ...template.settings, ...setup.sections }, { startup: !!extras.draft, minors: !!extras.minorsDraft }) : null;
  if (splitDrafts) throw new AppError(400, splitDrafts);
  // Copy a League I Run: a wizard create that names the league it copies keeps that league's sections the
  // wizard has no step for (copySource.ts withCopiedSections), when the creator runs it.
  const copyOf = kind === "dynasty" && body?.copyOf != null ? await copiedLeagueFor(db, body.copyOf, user.id) : null;
  const leagueValues = {
    name,
    leagueType,
    kind, mode,
    // Public unless the creator picked Private. The commissioner changes it under Settings > League Visibility. A demo
    // league or an admin test league is always private (leagueVisibility.ts keeps a demo league private).
    visibility: internal.demo || internal.testDraft || body?.visibility === "private" ? "private" : "public",
    commissionerUserId: user.id,
    teamCount,
    seasonYear,
    state: kind === "dynasty" || kind === "long_ball" ? "setup" : "predraft",
    inviteCode: newClaimToken(),
    // Trade engine plan: new leagues start on NEW_LEAGUE_REVIEW (shared/hosted/transactions.ts) unless the template says otherwise.
    settings: kind === "dynasty"
      ? ((settings) => (copyOf ? withCopiedSections(settings, copyOf, copiedAt()) : settings))(fullSeasonSettings({ leagueTypeIn, templateKey, sections: setup?.sections ?? null, setupMeta, extra: { ...siteHostedSettings, ...(internal.testDraft ? { [TEST_DRAFT_KEY]: internal.testDraft } : {}), ...(internal.demo ? { demo: internal.demo } : {}) }, room, teamCount, seasonYear }))
      : internal.demo ? { ...funSettings, demo: internal.demo } : funSettings,
  };
  const seatNames = kind === "dynasty" ? copiedSeatNames(body?.teamNames, teamCount, commissionerHasTeam) : [];
  const { league, franchises, draft, minorsDraft, schedule } = await db.transaction(async (tx) => {
    const [league] = await tx.insert(hostedLeagues).values(leagueValues).returning();
    const franchiseRows = Array.from({ length: teamCount }, (_, i) => ({
      leagueId: league.id,
      name: commissionerHasTeam && i === 0 && clampTeamName(body?.teamName) ? clampTeamName(body.teamName) : seatNames[i] || `Team ${i + 1}`,
      userId: commissionerHasTeam && i === 0 ? user.id : null,
      claimToken: newClaimToken(),
      draftPosition: i + 1,
    }));
    const franchises = franchiseRows.length ? await tx.insert(hostedFranchises).values(franchiseRows).returning() : [];
    // Divisions first: the wizard names them and the seats go round-robin (roundRobinDivisions), the way its own PATCH did.
    if (extras.divisions) {
      const names = Array.isArray(extras.divisions.names) ? extras.divisions.names : [];
      const assignments = extras.divisions.assignments && typeof extras.divisions.assignments === "object" ? extras.divisions.assignments : roundRobinDivisions(names, franchises.map((f: { id: string }) => f.id));
      await updateLeagueSettings(tx as any, league.id, { divisions: { names, assignments } } as any, user.id);
    }
    const schedule = extras.schedule
      ? await generateSchedule(tx as any, league.id, (plannedWindows ?? (Array.isArray(extras.schedule.windows) ? extras.schedule.windows : [])) as any[], { divisionWeeks: extras.schedule.divisionWeeks != null ? Number(extras.schedule.divisionWeeks) : undefined })
      : null;
    const draft = extras.draft
      ? (await createDraftForLeague(tx as any, { league: league as any, franchises, actorUserId: user.id }, extras.draft)).draft
      : null;
    // The MiLB draft keeps the startup draft's order, so both halves pick in the same seats. It is a snake draft or
    // an auction on its own budget, whatever the startup draft is.
    const minorsDraft = draft && extras.minorsDraft
      ? (await createDraftForLeague(tx as any, { league: league as any, franchises, actorUserId: user.id }, { ...extras.minorsDraft, type: "reserve", format: draftKindOf(extras.minorsDraft) ?? "snake", draftOrder: draft.draftOrder })).draft
      : null;
    return { league, franchises, draft, minorsDraft, schedule };
  });
  // WP10 10.7: the number and the commissioner's setup notice for every kind, not only dynasty.
  const numbered = await finishLeagueCreate(db as any, league);
  return { league: { ...numbered, number: leagueNumberOf(numbered) }, franchises, ...(draft ? { draft } : {}), ...(minorsDraft ? { minorsDraft } : {}), ...(schedule ? { schedule } : {}) };
}
