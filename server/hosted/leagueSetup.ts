import { siteName } from "../../league-site/identity";
/**
 * League setup (on-ramp PRD, Sep 24 2026): the settings a new league is
 * created with, the checklist a commissioner works through until the season
 * opens, and the seat tools that checklist leans on (transfer the commissioner
 * role, change the team count, open the season on hand-entered rosters).
 */
import { clockNow } from "../lib/clock";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedDrafts, hostedDraftPicks } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { normalizeRules, newLeagueRules, resolveRules, minActiveProblem } from "../../shared/hosted/rules";
import { normalizeCalendar, openSeasonFrom, resolveCalendar } from "../../shared/hosted/calendar";
import { etDate, fmtDraftStartEt } from "../../shared/hosted/etTime";
import { faabMinBidProblem, resolveWaiverSettings } from "../../shared/hosted/waivers";
import {
  SETUP_SECTIONS, SCORING_VALUE_LABEL, isH2h, slotLine, teamCountRange, teamsRangeProblem, rostersPlanOf, carryOverStepOf, rolledOverStepOf, carryOverStepLine, carryOverOpenLine, carryOverOpenLabel,
  CARRY_OVER_STEP_LABELS, openSeasonProblem, type OpenSeasonFacts, type LeagueTypeChoice, type RostersPlan, type SetupPayload,
  rulesAreSet,
} from "../../shared/hosted/setup";
import { defaultScheduleWindows } from "./seasonPlan";
import { scheduleWeekCount } from "./missingSchedule";
import { guillotineProblem, guillotineFacts, newGuillotineProblem } from "../../shared/hosted/guillotine";
import { normalizeEnforcementPatch } from "../../shared/hosted/legalityEnforcement";
import { normalizeSeasonPatch } from "../../shared/hosted/seasonMode";
import { newBestBallLeague, bestBallLeagueProblem, bestBallRosterProblem } from "../../shared/hosted/bestBallLeague";
import { fieldAt } from "../../shared/hosted/jsonRead";
import { draftBeforeRollover } from "../../shared/hosted/seasonHistory";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { validateSettingsSections, withoutEngineCapKeys } from "./leagueSettings";
import { playoffsProblem } from "../../shared/hosted/playoffEligibility";
import { rosterStarterProblem, normalizeCustomSlots } from "../../shared/hosted/rosterSlots";
import { isDraftKind } from "./fun/kinds";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { CO_COMMISSIONER_MAX } from "../../shared/hosted/commissioners";
import { postSystemMessage, enqueueCommissionerTransferred } from "./fun/onboarding";
import { transitionLeagueState, rebuildOnStoredDatesTx, generateSchedule } from "./seasonEngine";
import { resolveDivisions, reseatDivisions } from "../../shared/hosted/standings";
import { discordForKind } from "../../shared/hosted/discord";
import { outsideHostsIfAny } from "./outsideHosts";
import { setupHref } from "../../shared/hosted/discordSetup";
import { guildConnection, guildsReady } from "../discord/guild";
import { salaryCapProblem, legacyCapProblem } from "@shared/hosted/keeperSalaryCap";
import { hostedDuesLedger } from "../../shared/models/hostedDues";
import { duesCollection } from "../../shared/hosted/duesCollection";
import { fmtMoney } from "../../shared/hosted/money";
import { newLeagueDues } from "../../shared/hosted/payouts";
import { actsAsCommissioner } from "./viewAs";
import { leagueDraftList } from "./draftSetup";
import { isDynasty } from "./fun/dynastyShell";
import { users } from "../../shared/models/auth";
import { lockLeagueSettings, requireLeague } from "./rows";
import { newClaimToken } from "./openSeats";


async function audit(db: HostedDb, leagueId: string, actorUserId: string, action: string, payload: any = {}) {
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action, payload, createdAt: new Date(clockNow()) });
}

// ── Settings from the wizard ─────────────────────────────────────────────────

/**
 * The switches a setup may turn that League Settings saves through routes of their own: Allow Illegal
 * Moves (POST /legality/enforcement) and the two offseason switches (POST /season-mode/settings). They are not
 * settings sections a settings write takes, so each is checked here by the owner that route uses, and only the keys
 * named here ride along: a setup never sets an enforcement mode, a penalty or the season mode. Each is stored as its
 * route stores it, and a switch left on its default stores nothing.
 */
function setupSwitches(sections: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  const { legality, season } = sections;
  delete sections.legality;
  delete sections.season;
  if (legality) {
    if (Object.keys(legality).some((k) => k !== "allowIllegal")) throw err("bad_section", "setup.legality takes only allowIllegal");
    if (legality.allowIllegal != null && typeof legality.allowIllegal !== "boolean") throw err("invalid_settings", "Allow Illegal Moves must be on or off.");
    const n = normalizeEnforcementPatch(legality);
    if ("error" in n) throw err("invalid_settings", n.error);
    if (n.value.allowIllegal === true) out.legality = { allowIllegal: true };
  }
  if (season) {
    if (Object.keys(season).some((k) => k !== "offseasonAdds" && k !== "offseasonTrades")) throw err("bad_section", "setup.season takes only offseasonAdds and offseasonTrades");
    const n = normalizeSeasonPatch(season);
    if ("error" in n) throw err("invalid_settings", n.error);
    if (Object.keys(n.value).length) out.season = n.value;
  }
  return out;
}

/** Validate and normalize the wizard's sections the way the settings route would, before the league row exists. */
export function settingsFromSetup(setup: SetupPayload | null | undefined, kind: string): { sections: Record<string, any>; rosters: RostersPlan } {
  const sections: Record<string, any> = {};
  if (!setup || typeof setup !== "object") return { sections, rosters: "draft" };
  for (const key of Object.keys(setup)) {
    if (key === "rosters") continue;
    if (!(SETUP_SECTIONS as readonly string[]).includes(key)) throw err("bad_section", `unknown setup section ${key}`);
    const v = (setup as any)[key];
    if (v == null) continue;
    if (typeof v !== "object") throw err("bad_section", `setup.${key} must be an object`);
    sections[key] = v;
  }
  // A guillotine league's Innings per Week (W001); the league type alone turns a guillotine on, so nothing else rides here.
  if (sections.guillotine && Object.keys(sections.guillotine).some((k) => k !== "ipPerWeek")) throw err("bad_section", "setup.guillotine takes only ipPerWeek");
  // Taken out before the section checks, which know only the sections a settings write takes, and put back below.
  const switches = setupSwitches(sections);
  validateSettingsSections(sections);
  if (sections.cap) sections.cap = withoutEngineCapKeys(sections.cap);
  // The team salary cap is a keeper rule: the old settings.cap cannot turn one on.
  const capProblem = legacyCapProblem(sections.cap);
  if (capProblem) throw err("invalid_settings", capProblem);
  // The keeper engine's team cap needs keepers that cost a salary.
  const keeperCapProblem = salaryCapProblem(sections);
  if (keeperCapProblem) throw err("invalid_settings", keeperCapProblem);
  // Playoffs are head-to-head only (WP9, D3); the wizard sends the format with the bracket.
  const playoffProblem = playoffsProblem(sections);
  if (playoffProblem) throw err("invalid_settings", playoffProblem);
  // A roster needs a spot that scores (W040); the wizard and League Settings run the same check.
  if (sections.roster?.slots) {
    const noStarter = rosterStarterProblem(sections.roster.slots, normalizeCustomSlots(sections.roster.customSlots));
    if (noStarter) throw err("invalid_settings", noStarter);
  }
  // A new league gets the Oct 6 2026 NA and taxi rules unless the wizard sent its own (filled before normalizing,
  // which would otherwise write the existing-league defaults).
  if (sections.rules) sections.rules = normalizeRules(newLeagueRules(sections.rules));
  // A Minimum Starters value the roster cannot meet (W122), when both are sent; the wizard runs the same check.
  if (sections.rules && sections.roster?.slots) {
    const staleMin = minActiveProblem(resolveRules(sections.rules), sections.roster.slots);
    if (staleMin) throw err("invalid_settings", staleMin);
  }
  if (sections.calendar) sections.calendar = normalizeCalendar(sections.calendar);
  if (sections.waivers) sections.waivers = { ...resolveWaiverSettings({ waivers: sections.waivers }, kind), lastRunAt: null };
  // A FAAB minimum bid above the budget, on the waivers and faab sections together.
  const minBidProblem = faabMinBidProblem(sections, kind);
  if (minBidProblem) throw err("invalid_settings", minBidProblem);
  // A new league saves its own payout split, an empty one too, and its places pay the final finish.
  sections.dues = newLeagueDues(sections.dues);
  Object.assign(sections, switches);
  const rosters: RostersPlan = setup.rosters === "manual" || setup.rosters === "later" ? setup.rosters : "draft";
  return { sections, rosters };
}

/**
 * A new league's settings with its type's fixed format: a Guillotine or Best Ball league turns its
 * format on here, at creation, and nowhere else (no settings write may change it after). It is checked against the
 * league being made: a guillotine league scores by roto or points with a season long enough for one period per cut; a
 * best ball league scores by points with the best ball rule on.
 */
export function withLeagueTypeFormat(choice: LeagueTypeChoice | null, sent: Record<string, any>, league: { teamCount: number; seasonYear: number }): Record<string, any> {
  // Only a guillotine league keeps a guillotine section, so a stray one never turns another league into a guillotine.
  const { guillotine: _stray, ...others } = sent;
  const settings = choice === "guillotine" ? sent : others;
  if (choice === "best_ball") {
    const out = newBestBallLeague(settings);
    // At create only (W082): an existing best ball league's settings saves keep their reserve spots and never start failing.
    const problem = bestBallLeagueProblem(out) ?? bestBallRosterProblem(fieldAt(out, "roster", "slots") as Record<string, number> | null | undefined);
    if (problem) throw err("invalid_settings", problem);
    return out;
  }
  if (choice !== "guillotine") return settings;
  const out = { ...settings, guillotine: { ...(settings.guillotine ?? {}), enabled: true } };
  const problem = newGuillotineProblem(out, league);
  if (problem) throw err("invalid_settings", problem);
  return out;
}

// ── The checklist ────────────────────────────────────────────────────────────

/**
 * A button a row carries for the commissioner (F3, F27): Open the Season, with the teams that still have no manager
 * (the confirm dialog asks about them) or the reason it cannot open yet; Build, for a head-to-head league with no
 * schedule. The server decides when a row has one; the page only draws it.
 */
export type SetupAction = { kind: "open_season"; unclaimed: number; blocked: string | null } | { kind: "build_schedule" };
export interface SetupItem { key: "settings" | "seats" | "keepers" | "helper" | "schedule" | "draft" | "start" | "discord" | "dues"; label: string; done: boolean; detail: string; href: string; /** Nice to have: never holds the checklist back from complete. */ optional?: boolean; /** An optional step the page tags Recommended instead of Optional; it counts exactly as an optional one. */ recommended?: boolean; action?: SetupAction }
export interface SetupInvite { email: string; at: string; claimed: boolean }
export interface SetupChecklist { items: SetupItem[]; complete: boolean; rosters: RostersPlan; state: string; invites?: SetupInvite[]; commissionerName?: string | null }

/**
 * Who the commissioner emailed and whether they are in yet: An
 * address the commissioner dismissed since its last invite is left out (fun/commish.ts dismissInvite, Dec 4 2026: a
 * manager who joined under another address never matched, stayed "not yet in" and was reminded before the draft).
 */
export async function pendingInvites(db: HostedDb, leagueId: string, seatedUserIds: string[]): Promise<SetupInvite[]> {
  const all: { action: string; payload: any; at: Date | null }[] = await db.select({ action: hostedLeagueAudit.action, payload: hostedLeagueAudit.payload, at: hostedLeagueAudit.createdAt }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, leagueId), inArray(hostedLeagueAudit.action, ["invites_sent", "invite_dismissed"])));
  const rows = all.filter((r) => r.action === "invites_sent");
  const dismissed = new Map<string, string>();
  for (const r of all) if (r.action === "invite_dismissed" && typeof r.payload?.email === "string") { const k = r.payload.email.toLowerCase(); const at = r.at ? new Date(r.at).toISOString() : ""; if (at > (dismissed.get(k) ?? "")) dismissed.set(k, at); }
  const seated = new Set<string>();
  if (seatedUserIds.length) {
    const us = await db.select({ email: users.email }).from(users).where(inArray(users.id, seatedUserIds));
    for (const u of us) if (u.email) seated.add(String(u.email).toLowerCase());
  }
  const latest = new Map<string, string>();
  for (const r of rows) for (const e of (r.payload?.emails ?? []) as string[]) { const k = String(e).toLowerCase(); const at = r.at ? new Date(r.at).toISOString() : ""; if (!latest.has(k) || at > (latest.get(k) ?? "")) latest.set(k, at); }
  return [...latest.entries()].filter(([email, at]) => !(dismissed.get(email) && dismissed.get(email)! >= at)).map(([email, at]) => ({ email, at, claimed: seated.has(email) })).sort((a, b) => b.at.localeCompare(a.at));
}

type Franchise = { id: string; name: string; userId: string | null };
type DraftRow = { id: string; status: string; type?: string; mode?: string | null; scheduledAt?: string | null };

/** The draft row of the checklist: where the league's latest draft stands, or `none` when it has none. */
function draftDetail(latest: DraftRow | null, none: string): string {
  if (!latest) return none;
  if (latest.status === "complete") return "Draft complete.";
  if (latest.mode === "offline") return "Offline draft, results entered by the commissioner. Enter them in the draft room.";
  if (latest.status === "active" || latest.status === "paused") return "Draft in progress.";
  if (latest.scheduledAt) return `Draft scheduled for ${fmtDraftStartEt(latest.scheduledAt)}.`;
  return "Draft room is set up; start it by hand.";
}

/** Players per team, by franchise id. */
async function rosterCounts(db: HostedDb, leagueId: string): Promise<Map<string, number>> {
  const rows = await db.select({ franchiseId: hostedRosters.franchiseId, n: sql<string>`count(*)` }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId)).groupBy(hostedRosters.franchiseId);
  return new Map(rows.map((r) => [String(r.franchiseId), Number(r.n)]));
}

/**
 * Where the checklist's Draft row goes in a full-season league (VW3, Dec 4 2026): the League tab's Draft screen, where
 * Schedule the Draft is. The row used to link to the League tab itself, the page the checklist is already on, so its Go
 * button did nothing.
 */
export const DRAFT_SCREEN_HREF = "?tab=league&view=draft";

/** Weeks of this season's schedule built so far (missingSchedule.ts, which the draft hand-off reads too). */
const scheduleWeeks = scheduleWeekCount;

/**
 * The checklist's Schedule row before a schedule exists (SB2, Dec 4 2026: it said to wait until the league is full, and
 * a commissioner with open teams waited past his draft). Pairings read the league's teams, never its managers.
 */
export const SCHEDULE_BUILD_LINE = "Build the weekly matchups. Teams without a manager are included, so there is no need to wait for the league to fill.";

/** The facts openSeasonProblem decides on, read for one league. */
function openSeasonFacts(franchises: Franchise[], counts: Map<string, number>, format: string, weeks: number): OpenSeasonFacts {
  return { emptyTeams: franchises.filter((f) => !(counts.get(f.id) ?? 0)).map((f) => f.name), unclaimed: franchises.filter((f) => !f.userId).length, h2h: isH2h(format), scheduleWeeks: weeks };
}

/** The Open the Season button: the open teams the dialog asks about, or why it cannot open yet (an open team is no reason: the dialog confirms it). */
function openSeasonAction(facts: OpenSeasonFacts): SetupAction {
  return { kind: "open_season", unclaimed: facts.unclaimed, blocked: openSeasonProblem(facts, { confirmUnclaimed: true }) };
}

/**
 * The drafts of the season the league is in: a draft that finished before the last rollover belongs to last season
 * (draftBeforeRollover), so a rolled-over league's checklist never reads it as this season's draft done.
 */
async function draftsThisSeason(db: HostedDb, settings: unknown, drafts: DraftRow[]): Promise<DraftRow[]> {
  if (!fieldAt(settings, "history", "lastRollover", "at") || !drafts.length) return drafts;
  const done: { id: string; completedAt: Date | null }[] = await db.select({ id: hostedDrafts.id, completedAt: hostedDrafts.completedAt }).from(hostedDrafts)
    .where(and(inArray(hostedDrafts.id, drafts.map((d) => d.id)), isNotNull(hostedDrafts.completedAt)));
  const last = new Set(done.filter((d) => draftBeforeRollover(d, settings)).map((d) => d.id));
  return drafts.filter((d) => !last.has(d.id));
}

export async function setupChecklist(db: HostedDb, league: any, franchises: Franchise[], allDrafts: DraftRow[], nowMs = clockNow()): Promise<SetupChecklist> {
  const s = (league.settings ?? {}) as any;
  const drafts = await draftsThisSeason(db, s, allDrafts);
  // F3: a league brought over with players on its teams has its own next step by league type
  // (carryOverStepOf), and so has a league that rolled over here with its players (rolledOverStepOf); the roster read
  // is skipped where the answer cannot change it.
  const counts = s.importedFrom || s.setup?.rosters === "manual" || s.history?.lastRollover ? await rosterCounts(db, league.id) : new Map<string, number>();
  const rosters: RostersPlan = rostersPlanOf(s);
  const carry = carryOverStepOf(league, counts.size > 0) ?? rolledOverStepOf(league, counts.size > 0);
  const format = String(s.scoring?.format ?? "roto_5x5");
  const items: SetupItem[] = [];
  // A fun format (WP10 10.7): its settings are set at creation, so the list is the seats and the draft, both on the Draft tab.
  const fun = !isSeasonKind(league.kind);

  const settingsDone = rulesAreSet(s);
  const slots = s.roster?.slots ?? null;
  if (!fun) items.push({ key: "settings", label: "Scoring, Rosters and Transactions", done: settingsDone, href: "?tab=settings&settings=league&group=scoring",
    detail: settingsDone ? `${(SCORING_VALUE_LABEL as any)[format] ?? format}${slots ? ` · ${slotLine(slots)}` : ""}` : "Pick the scoring format and roster spots on Settings." });

  // A league brought over from another host may have one step left to finish the move, right after the settings it fills in.
  const moveStep = fun ? null : outsideHostsIfAny()?.setupStep(s);
  if (moveStep) items.push(moveStep);

  const claimed = franchises.filter((f) => f.userId).length;
  items.push({ key: "seats", label: "Teams Claimed", done: franchises.length > 0 && claimed >= franchises.length, href: fun ? "?tab=draft" : "?tab=settings&settings=league&group=members",
    detail: `${claimed} of ${franchises.length} teams have a manager.${claimed < franchises.length ? " Send the invite link, or a claim link for a specific team." : ""}` });

  if (fun) {
    if (isDraftKind(league.kind)) {
      const live = drafts.filter((d) => d.status !== "cancelled");
      const latest = live[0] ?? null;
      items.push({ key: "draft", label: "Draft", done: live.length > 0, href: "?tab=draft", detail: draftDetail(latest, "Schedule the draft from the Draft tab when the league is full.") });
    }
    return { items, complete: items.every((i) => i.done), rosters, state: String(league.state) };
  }

  if (league.leagueType === "keeper") {
    const n = Number(s.keepers?.count ?? 0);
    items.push({ key: "keepers", label: "Keepers", done: n > 0, href: "?tab=settings&settings=league&group=keepers&section=keepers", detail: n > 0 ? `${n} keepers per team.` : "Set how many players each team keeps." });
  }

  const weeks = isH2h(format) ? await scheduleWeeks(db, league.id) : 0;
  if (isH2h(format)) {
    // F27: an imported league comes over with no schedule (the wizard builds one); the row builds it in one press.
    items.push({ key: "schedule", label: "Schedule", done: weeks > 0, href: "?tab=settings&settings=league&group=season", detail: weeks > 0 ? `${weeks} weeks built.` : SCHEDULE_BUILD_LINE, ...(weeks > 0 ? {} : { action: { kind: "build_schedule" as const } }) });
  }

  const live = drafts.filter((d) => d.status !== "cancelled");
  const latest = live[0] ?? null;
  const inSeason = league.state === "in_season";
  if (rosters === "manual") {
    const filled = franchises.filter((f) => (counts.get(f.id) ?? 0) > 0).length;
    const entered = franchises.length > 0 && filled >= franchises.length;
    items.push({ key: "draft", label: "Rosters Entered", done: entered, href: "?tab=settings&settings=league&group=rosters",
      detail: `${filled} of ${franchises.length} teams have players. Use Edit a Roster under Settings > Rosters.` });
    items.push({ key: "start", label: "Open the Season", done: inSeason, href: "?tab=league",
      detail: inSeason ? "The season is open." : "Once every team has players, open the season from here.",
      ...(entered && !inSeason ? { action: openSeasonAction(openSeasonFacts(franchises, counts, format, weeks)) } : {}) });
  } else if (carry) {
    const cal = resolveCalendar(s.calendar, Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season");
    items.push({ key: "draft", label: CARRY_OVER_STEP_LABELS[carry], done: live.length > 0, href: DRAFT_SCREEN_HREF, ...(carry === "rookie_draft" ? { optional: true } : {}),
      detail: latest ? draftDetail(latest, "") : carryOverStepLine(carry, cal.keeperDeadline, { keepersLocked: Number(s.keepers?.cutSeason) === Number(league.seasonYear) }) });
    // Not the next step before openSeasonFrom: a dynasty league sees when it opens, any other league no row at all.
    const from = openSeasonFrom(cal);
    const open = etDate(nowMs) >= from;
    if (carry === "rookie_draft" || (open && !latest)) {
      items.push({ key: "start", label: carryOverOpenLabel(carry), done: inSeason, href: "?tab=league", ...(carry === "rookie_draft" ? {} : { optional: true }),
        detail: inSeason ? "The season is open." : carryOverOpenLine(carry, { from, open, hasDraft: !!latest }),
        ...(open && !latest && !inSeason ? { action: openSeasonAction(openSeasonFacts(franchises, counts, format, weeks)) } : {}) });
    }
  } else {
    items.push({ key: "draft", label: "Draft", done: live.length > 0, href: DRAFT_SCREEN_HREF,
      detail: draftDetail(latest, rosters === "later" ? "Schedule the startup draft from the League tab when the league is full." : "Schedule the startup draft from the League tab.") });
  }

  // A league Discord: the commissioner connects a server and every manager who links takes a seat there.
  // Only where the site's Discord app is set up (env + tables); a bare install never shows the step.
  if (discordForKind(league.kind) && (await guildsReady(db).catch(() => false))) {
    const conn = await guildConnection(db, league.id).catch(() => null);
    const on = !!conn && conn.status === "connected";
    items.push({ key: "discord", label: "League Discord", done: on, optional: true, href: on ? "?tab=settings&settings=league&group=messages" : setupHref("server"),
      detail: on ? `Connected to ${conn!.guildName ?? "your server"}. Managers who connect their Discord under My Team take a seat there.` : "Optional. Bring your league's Discord server over: its channels show in league chat with the same messages both ways, every move posts there, and each manager shows under their team name." });
  }

  // Dues: only for a league that charges them. Optional, so it never holds the checklist back.
  const duesItem = await duesChecklistItem(db, league).catch(() => null);
  if (duesItem) items.push(duesItem);

  return { items, complete: items.filter((i) => !i.optional).every((i) => i.done), rosters, state: String(league.state) };
}

/**
 * The checklist as a member reads it, for GET .../fun/setup and the app. The commissioner gets every link and the
 * emailed invites; a manager gets the state with no links, and who is setting the league up (onboarding gap 1).
 * The fun draft formats show the same checklist on their Draft tab, so their drafts are read too (WP10 10.7).
 */
export async function memberSetupChecklist(db: HostedDb, m: { league: any; franchises: Franchise[]; isCommissioner: boolean }): Promise<SetupChecklist> {
  const { league, franchises } = m;
  const drafts = isDynasty(league) || isDraftKind(league.kind ?? "") ? await leagueDraftList(db, league.id) : [];
  const list = await setupChecklist(db, league, franchises, drafts as DraftRow[]);
  if (m.isCommissioner) {
    list.invites = await pendingInvites(db, league.id, franchises.map((f) => f.userId).filter(Boolean) as string[]).catch(() => []);
    return list;
  }
  const [c] = await db.select({ name: users.firstName }).from(users).where(eq(users.id, league.commissionerUserId));
  const seat = franchises.find((f) => f.userId === league.commissionerUserId);
  return { items: list.items.map(({ action: _commissionerOnly, ...i }) => ({ ...i, href: "" })), complete: list.complete, rosters: list.rosters, state: list.state, commissionerName: seat?.name ?? c?.name ?? null };
}

/** The checklist's dues row: who collects, and how many teams have paid this season. Null when the league charges no dues. */
async function duesChecklistItem(db: HostedDb, league: any): Promise<SetupItem | null> {
  const s = (league.settings ?? {}) as any;
  if (!(Number(s.dues?.amount) > 0)) return null;
  const c = duesCollection(s);
  const rows = await db.select({ status: hostedDuesLedger.status }).from(hostedDuesLedger)
    .where(and(eq(hostedDuesLedger.leagueId, league.id), eq(hostedDuesLedger.season, Number(league.seasonYear))));
  const owing = rows.filter((r) => r.status === "pending" || r.status === "paid");
  const paid = owing.filter((r) => r.status === "paid").length;
  const count = owing.length ? ` ${paid} of ${owing.length} paid.` : "";
  const href = "?tab=settings&settings=league&group=money";
  if (c.mode === "partner" && !c.partnerUrl) {
    return { key: "dues", label: "Dues", done: false, optional: true, href, detail: `Add your ${c.partnerName} link so managers can pay.` };
  }
  const how = c.mode === "partner" ? `Managers pay on ${c.partnerName}.` : "You collect and mark teams paid on the Dues box.";
  return { key: "dues", label: "Dues", done: owing.length > 0 && paid >= owing.length, optional: true, href, detail: `${fmtMoney(s.dues.amount)} per team. ${how}${count}` };
}

// ── Seat tools ───────────────────────────────────────────────────────────────

/**
 * Hand the commissioner role to a seated manager. The old commissioner stays as a co-commissioner. `unseatedCo` also
 * lets a co-commissioner with no team take over: only when the commissioner's account is going and nobody seated is
 * next in line (server/account/deleteAccount.ts). `previousLeaves` hands the league over outright: the old commissioner is
 * not kept as a co-commissioner, and is dropped from that list if named there (a league set up for someone else,
 * server/hosted/leagueHandoff.ts).
 */
export async function transferCommissioner(db: HostedDb, league: { id: string; settings: any; commissionerUserId: string }, actorUserId: string, userId: string, opts: { unseatedCo?: boolean; previousLeaves?: boolean } = {}) {
  // COMM-2: the owner, or an admin viewing the league as its commissioner; the owner (not the admin) stays as co-commissioner.
  if (!actsAsCommissioner(league, actorUserId)) throw err("bad_franchise", "Only the commissioner can hand the league to someone else");
  const previous = league.commissionerUserId;
  if (!userId || userId === league.commissionerUserId) throw err("bad_request", "Pick a different manager");
  const [seat] = await db.select().from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, league.id), eq(hostedFranchises.userId, userId)));
  const named: string[] = Array.isArray(league.settings?.commissioners?.co) ? league.settings.commissioners.co : [];
  if (!seat && !(opts.unseatedCo && named.includes(userId))) throw err("bad_request", "That person is not seated in this league");
  const co: string[] = named.filter((u: string) => u !== userId && !(opts.previousLeaves && u === previous));
  if (!opts.previousLeaves && !co.includes(previous)) {
    // The old commissioner stays as a co-commissioner, which would push one off a full list: refused instead.
    if (co.length >= CO_COMMISSIONER_MAX) throw err("bad_request", `You already have ${CO_COMMISSIONER_MAX} co-commissioners, the most a league can have. Remove one first, so you can stay on as a co-commissioner, or hand the league to one of them.`);
    co.unshift(previous);
  }
  const next = co.slice(0, CO_COMMISSIONER_MAX);
  await db.update(hostedLeagues).set({ commissionerUserId: userId, settings: { ...league.settings, commissioners: { co: next } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  await audit(db, league.id, actorUserId, "commissioner_transferred", { to: userId, franchiseId: seat?.id ?? null, franchiseName: seat?.name ?? null });
  await postSystemMessage(db, league.id, `${seat?.name ?? "A co-commissioner"} is now the commissioner.`);
  const [old] = await db.select({ name: hostedFranchises.name }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, league.id), eq(hostedFranchises.userId, previous)));
  // A hand-off comes from FanRanked, which set the league up and leaves it (leagueHandoff.ts).
  await enqueueCommissionerTransferred(db, { id: league.id, name: (league as any).name ?? "your league" }, userId, opts.previousLeaves ? `${siteName()}` : old?.name ?? null, { leaves: opts.previousLeaves === true }).catch(() => {});
  import("../discord/guild").then((g) => g.setCommissionerRole(db, league.id, userId, true)).catch(() => undefined);
  return { commissionerUserId: userId, co: next };
}

/** Change the team count while the league is still being set up. Adds open seats at the end or removes open seats. */
export async function setTeamCount(db: HostedDb, league: { id: string; kind?: string | null; leagueType?: string | null; seasonYear: number; state: string; settings: any; teamCount: number }, actorUserId: string, teamCount: number) {
  if (!isDraftKind(league.kind ?? "")) throw err("invalid", "This format grows as people join; there is no team count to set");
  if (league.state !== "setup" && league.state !== "predraft") throw err("locked", "Teams are fixed once the league has started");
  const range = teamCountRange(league.kind);
  if (!Number.isInteger(teamCount) || teamCount < range.min || teamCount > range.max) throw err("bad_request", teamsRangeProblem(range));
  // Guillotine (X04): one period per cut must still fit the season at the new count, the check creation and settings
  // saves run, over the league's own saved calendar.
  const guillotine = guillotineProblem(league.settings, guillotineFacts({ ...league, teamCount }, league.settings));
  if (guillotine) throw err("bad_request", guillotine);
  const drafts = await db.select({ id: hostedDrafts.id }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id)).limit(1);
  if (drafts.length) throw err("locked", "The league has a draft. Cancel its drafts on the League tab before changing the team count");
  return db.transaction(async (tx) => {
    // The settings written below are re-read under the row lock, so a settings save beside this one is kept.
    const locked = await lockLeagueSettings(tx, league.id);
    // The team rows are locked too, so a manager taking an open seat waits for this change, or it sees the seat taken.
    const franchises = await tx.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition)).for("update");
    let added = 0, removed = 0;
    if (teamCount > franchises.length) {
      const rows = Array.from({ length: teamCount - franchises.length }, (_, i) => ({ leagueId: league.id, name: `Team ${franchises.length + i + 1}`, userId: null, claimToken: newClaimToken(), draftPosition: franchises.length + i + 1 }));
      await tx.insert(hostedFranchises).values(rows);
      added = rows.length;
    } else if (teamCount < franchises.length) {
      const open = franchises.filter((f) => !f.userId).sort((a, b) => (b.draftPosition ?? 0) - (a.draftPosition ?? 0));
      const need = franchises.length - teamCount;
      if (open.length < need) throw err("conflict", `Only ${open.length} open team${open.length === 1 ? "" : "s"}; remove ${need - open.length} more manager${need - open.length === 1 ? "" : "s"} first`);
      const ids = open.slice(0, need).map((f) => f.id);
      const rostered = await tx.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.franchiseId, ids))).limit(1);
      if (rostered.length) throw err("conflict", "An open team still holds players; clear its roster first");
      await tx.delete(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), inArray(hostedDraftPicks.originalFranchiseId, ids)));
      await tx.delete(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, league.id), inArray(hostedDraftPicks.currentFranchiseId, ids)));
      // Only a team still without a manager goes (IJ9); one claimed meanwhile stops the change and nothing is removed.
      const gone = await tx.delete(hostedFranchises).where(and(eq(hostedFranchises.leagueId, league.id), inArray(hostedFranchises.id, ids), isNull(hostedFranchises.userId))).returning({ id: hostedFranchises.id });
      if (gone.length < need) throw err("conflict", "A manager just joined one of those open teams. Check the teams and try again");
      removed = ids.length;
    }
    // Seats stay numbered 1..N in draft-position order.
    const left = await tx.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
    for (let i = 0; i < left.length; i++) await tx.update(hostedFranchises).set({ draftPosition: i + 1 }).where(eq(hostedFranchises.id, left[i].id));
    const settings = { ...((locked?.settings as any) ?? league.settings ?? {}) };
    // A new team joins the smallest division and a removed one leaves its division, before the schedule is
    // built again below, so no team sits out the Division Weeks.
    const divisions = resolveDivisions(settings);
    if (divisions && (added || removed)) settings.divisions = { ...settings.divisions, assignments: reseatDivisions(divisions, left.map((f: { id: string }) => f.id)) };
    if (settings.membership && (league.kind === "long_ball" || league.kind === "playoff_draft")) settings.membership = { ...settings.membership, maxMembers: teamCount };
    // SP3: Playoff Teams never runs past the league (the bracket would never start).
    if (Number(settings.playoffs?.teams ?? 0) > teamCount) settings.playoffs = { ...settings.playoffs, teams: teamCount };
    await tx.update(hostedLeagues).set({ teamCount, settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
    // SP3: a schedule built for the old count is built again for the teams there are now, on the same dates, so no team
    // plays a removed team or sits out the season. A build the new count cannot make (too many opponents a period) refuses the change.
    let scheduleRebuilt: number | null = null;
    if (added || removed) scheduleRebuilt = await rebuildOnStoredDatesTx(tx, league.id);
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "team_count_set", payload: { from: franchises.length, to: teamCount, added, removed, ...(scheduleRebuilt ? { scheduleRebuilt } : {}) } });
    return { teamCount, added, removed, ...(scheduleRebuilt ? { scheduleRebuilt } : {}) };
  });
}

/**
 * Open the season on the rosters the teams hold (hand-entered, or brought over from a host). It cannot be undone and
 * the league can no longer be deleted, so it runs only when openSeasonProblem finds nothing (F3, Dec 3 2026): every
 * team has a player, a head-to-head league has its schedule, and every team has a manager unless the commissioner
 * confirmed opening with open teams (`confirmUnclaimed`). The website's setup checklist is the only caller; the app
 * has none.
 */
export async function openSeasonWithRosters(db: HostedDb, league: { id: string; state: string; kind?: string | null }, actorUserId: string, opts: { confirmUnclaimed?: boolean } = {}) {
  const row = await requireLeague(db, league.id);
  if (row.state !== "setup" && row.state !== "predraft") throw err("bad_transition", "The season is already open");
  const franchises: Franchise[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition));
  const format = String((row.settings as any)?.scoring?.format ?? "roto_5x5");
  const facts = openSeasonFacts(franchises, await rosterCounts(db, league.id), format, isH2h(format) ? await scheduleWeeks(db, league.id) : 0);
  const problem = openSeasonProblem(facts, opts);
  if (problem) throw err("conflict", problem);
  if (row.state === "setup") await transitionLeagueState(db, league.id, "predraft", actorUserId);
  const out = await transitionLeagueState(db, league.id, "in_season", actorUserId);
  await postSystemMessage(db, league.id, "The season is open. Lineups lock at first pitch.");
  return out;
}

/**
 * The setup checklist's Build (F27): a head-to-head league with no schedule yet gets one on the league's own periods
 * (defaultScheduleWindows), as the wizard builds one at creation. An imported league comes over without one, and
 * Open the Season needs it. For a league with no schedule at all, in any state up to and through its season (a league
 * whose draft finished with none gets one at the hand-off, missingSchedule.ts; this stays the way in by hand); once
 * weeks exist the Schedule tools under Settings change them week by week.
 */
export async function buildSetupSchedule(db: HostedDb, league: { id: string; state: string; seasonYear: number; mode?: string | null; settings?: any; teamCount?: number | null }) {
  if (!["setup", "predraft", "drafting", "in_season"].includes(String(league.state))) throw err("locked", "The season is over. Next season's schedule is built after the rollover.");
  if (!isH2h(String(league.settings?.scoring?.format ?? "roto_5x5"))) throw err("bad_request", "Only a head-to-head league has a schedule of matchups.");
  if ((await scheduleWeeks(db, league.id)) > 0) throw err("schedule_exists", "The schedule is already built. Rebuild it from Settings > Season.");
  const windows = defaultScheduleWindows(league);
  if (!windows.length) throw err("bad_request", "The league's calendar leaves no weeks before the playoffs. Check the key dates under Settings.");
  return generateSchedule(db, league.id, windows);
}

/** Remove one name from the import's unmatched list once the commissioner added or dismissed it. */
export async function resolveUnmatched(db: HostedDb, leagueId: string, team: string, name: string) {
  return db.transaction(async (tx) => {
    const row = await lockLeagueSettings(tx, leagueId);
    const settings: any = { ...((row?.settings as any) ?? {}) };
    const list: { team: string; players: string[] }[] = Array.isArray(settings.importedFrom?.unmatched) ? settings.importedFrom.unmatched : [];
    const next = list.map((u) => (u.team === team ? { ...u, players: (u.players ?? []).filter((p) => p !== name) } : u)).filter((u) => (u.players ?? []).length > 0);
    settings.importedFrom = { ...(settings.importedFrom ?? {}), unmatched: next };
    await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    return { left: next.reduce((n, u) => n + u.players.length, 0) };
  });
}
