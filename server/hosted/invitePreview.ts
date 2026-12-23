import { siteName } from "../../league-site/identity";
/**
 * Invite preview: everything the
 * invite page shows an invited manager before they join. Who is asking, the
 * commissioner's pinned note, the seat the link is for, the dated steps
 * (keepers, draft, opening day), the rules as tiles, every seat in the room.
 *
 * One builder serves both links: /leagues/join/:code (open join, or pinned
 * with ?team=) and /leagues/claim/:token (pinned to that franchise). The claim
 * page used to auto-claim on sign-in from a bare card; it now renders this
 * preview and claims on the button.
 */
import { asc, eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { users } from "../../shared/models/auth";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { carryOverStepOf, type CarryOverStep } from "../../shared/hosted/setup";
import { seasonPeriods, periodOf } from "@shared/hosted/scoringPeriods";
import { applySeasonPlan } from "../../shared/hosted/seasonPlan";
import { bestBallLeagueOn, bestBallPeriodOf, bestBallPeriods, bestBallInviteLines, type BestBallPeriod } from "../../shared/hosted/bestBallLeague";
import { rulesSummary, keeperRuleLine, draftRuleLine, type RuleLine } from "../../shared/hosted/rulesSummary";
import { inviteRuleSections, type InviteRuleSection } from "../../shared/hosted/inviteRules";
import { usesKeepers } from "../../shared/hosted/keeperRules";
import { leagueTypeLabelOf } from "../../shared/hosted/leagueType";
import { isPublicRoom, roomTemplateOf, roomClosedAt, roomPaceLine, roomDraftPlan, roomDraftStart, roomRuleCards, houseTeamsOf, roomFillDeadline, ROOM_DRAFT_ROUNDS, ROOM_TEMPLATES, ROOM_WHEN_FULL, type RoomRuleCards, type RoomTemplate } from "../../shared/hosted/publicRooms";
import { isFootballKind, leaguePathFor } from "../../shared/hosted/funRules";
import { outsideRules } from "../../shared/hosted/outsideRules";
import { importedHandleOf, joinableTeams, previousManagerOf, seatAnswer, type PreviousManager, type SeatRefusal } from "../../shared/hosted/join";
import { providerName } from "../../shared/hosted/oldHost";
import { draftOptionsOf } from "../../shared/hosted/draftMath";
import { titleCase } from "../../shared/hosted/titleCase";
import type { HostedDb } from "./core/db";
import { isDraftKind } from "./fun/kinds";
import { draftScheduledEmailsByDefault } from "./fun/notifyPrefs";
import { coManagedTeams } from "./teamManagers";
import { isDynasty } from "./fun/dynastyShell";
import { isSitePool, runByFanRanked, SITE_HOST_NAME } from "../../shared/hosted/siteHosted";
import { managerPick, poolIdentities } from "./managerNames";
import { leagueNumberOf } from "./fun/leagueNumber";
import { addOnGame } from "./addOnGames";
import { poolEntries } from "./addOnGames";
import { draftStartErrorFor } from "./draftStart";
import { rosterCountsByTeam } from "./rollover";
import { outsideContest } from "./outsideContest";
import { duesCollection, duesHeldTag, duesTrustLine, type DuesCollectMode } from "../../shared/hosted/duesCollection";

type League = { id: string; name: string; kind: string; mode: string; seasonYear: number; state: string; visibility: string; leagueType: string; teamCount: number; commissionerUserId: string; inviteCode: string; settings: any };
type Franchise = { id: string; name: string; userId: string | null; claimToken: string; createdAt: Date | null; draftPosition: number | null };

export interface InviteSeat { id: string; name: string; logoUrl: string | null; /** Players on the roster today. */ rosterCount: number; keepers: number; taken: boolean; /** Present only on a claim link, so the button can claim. */ claimToken?: string; /** An open team's manager on the host the league came from (settings.importedFrom.teams), so a joiner can tell which team is theirs: their handle there, never a real name (shared/hosted/join.ts importedHandleOf); null when the import has none. Never sent for a taken team. */ manager?: string | null }
export interface InviteStep { key: "seat" | "keepers" | "draft" | "season" | "lineup"; title: string; detail: string; /** ISO date or datetime the step is about; null for "take your seat". */ at: string | null }

export interface InvitePreview {
  league: { id: string; number: number | null; /** Where the league's page lives (a football league's is under /football). */ path: string; name: string; kind: string; mode: string; seasonYear: number; state: string; visibility: string; leagueType: string; /** The type's name as picked ("Guillotine", "Best Ball", ...): leagueTypeLabelOf. */ typeLabel: string; teamCount: number; scoring: string | null; game: any; logoUrl: string | null; sitePool: boolean; siteHosted: boolean };
  commissioner: { name: string; logoUrl: string | null; firstName: string };
  note: { body: string; byName: string | null; at: string } | null;
  /** `startFailed`: the scheduled start passed and failed (settings.draftStart.error); the commissioner has to set a new time (LIFE-9). */
  draft: { at: string | null; status: string | null; mode: string | null; rounds: number | null; format: string; pool: string; startFailed?: boolean } | null;
  season: { opens: string; firstWeekEnds: string | null; weeks: number; tradeDeadline: string; playoffsStart: string; seasonEnd: string; keeperDeadline: string | null };
  /** `min`: the fewest a team must keep (0 when the league sets none), so the keeper step can say "up to". */
  keepers: { count: number; min?: number; deadline: string | null; rule: string } | null;
  /** `held` is the "Held by Treasury Partner" tag (null when the commissioner collects); `trustLine` says who holds the money. */
  dues: { amount: number; note: string | null; collect: DuesCollectMode; held: string | null; trustLine: string } | null;
  importedFrom: { provider: string; at: string | null } | null;
  pinnedTeam: InviteSeat | null;
  /** Why the pinned seat cannot be taken, when it cannot. */
  pinnedProblem: "taken" | "unknown" | null;
  /**
   * `claimed`: the seat is taken, by a manager or as a public room's house team (E7). `rosterCount`: players on the
   * roster, draft leagues only. `previousManager`: whose team it was on the host the league came from, their handle
   * there (shared/hosted/join.ts previousManagerOf), for every team the import names, so the page's team list shows it beside Open and Taken alike; absent for a league made on FanRanked.
   */
  members: { id: string; name: string; claimed: boolean; joinedAt: Date | null; logoUrl: string | null; isCommissioner: boolean; isMine: boolean; rosterCount?: number; previousManager?: PreviousManager }[];
  openTeams: InviteSeat[];
  rules: RuleLine[];
  /** The rules as League Setup draws them: a table per setup step, each line's longer words and picture for its info tip. Empty where `rules` is the fun kinds' tiles. */
  ruleSections: InviteRuleSection[];
  steps: InviteStep[];
  /** The league's connected Discord: its server invite, only for a signed-in reader who runs a team here; null otherwise. */
  discord: { guildName: string | null; inviteUrl: string } | null;
  draftKind: boolean;
  claimed: number; cap: number; openJoin: boolean;
  mine: string | null;
  gate: any;
  /** A pool's entry close (poolEntry.ts: the site pool's first day, a Box Pool's first Wild Card pitch); null for every other league. */
  entries: import("./addOnGames").PoolEntries | null;
  /** Whether this link seats a new manager now, by the routes' own rule (shared/hosted/join.ts seatAnswer); `reason` says why not. */
  joinable: { ok: boolean; reason: SeatRefusal | null; message: string | null };
  /** A Best Ball 40 room: its template, whether it drafts live, whether FanRanked closed it, and its season's fill deadline (ISO day). Null for every other league. */
  room: { template: RoomTemplate; name: string; express: boolean; closed: boolean; fillDeadline: string; rounds: number; cards: RoomRuleCards } | null;
  /** The Grand Prize chip on the join page and the room page (grandPrizeBadge): on, or off with the reason; null for a viewer the launch switch hides it from. */
  grandPrize: { on: boolean; line: string } | null;
}

/**
 * Who an invite says is asking. The invite page, the invite email, the
 * nudge and the link preview card (server/og/cards/invite.ts) all name the commissioner by this one rule: the
 * account's first and last name; else its display name or username (managerPick); else the manager name the league's
 * old host gave the commissioner's team (their handle there, never a real name: importedHandleOf); else
 * that team's name. `short` is the name used inside a sentence ("Ask Sam
 * for yours"): the first name, else the same fallbacks without the team's name. Null where nothing names them.
 */
export interface InviteHostName { name: string | null; short: string | null; profileImageUrl: string | null }
export async function inviteHostName(db: HostedDb, league: { commissionerUserId: string; settings?: any }, team: { id: string; name: string | null } | null): Promise<InviteHostName> {
  const d = db as any;
  const [cu] = await d.select({ firstName: users.firstName, lastName: users.lastName, profileImageUrl: users.profileImageUrl }).from(users).where(eq(users.id, league.commissionerUserId)).catch(() => [null]);
  const first = String(cu?.firstName ?? "").trim();
  const full = [cu?.firstName, cu?.lastName].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
  // Read only for an account with no first or last name, which is the rare one.
  const [handle] = full ? [null] : await d.select({ displayName: users.displayName, username: users.username }).from(users).where(eq(users.id, league.commissionerUserId)).catch(() => [null]);
  // The old host's handle for his team, never the real name the import may also carry (importedHandleOf).
  const own = full || managerPick(handle) || (team ? importedHandleOf(league.settings?.importedFrom, team.id) : null) || "";
  return { name: own || String(team?.name ?? "").trim() || null, short: first || own || null, profileImageUrl: cu?.profileImageUrl ?? null };
}

/** The commissioner inside a sentence when nothing names them: "Ask your commissioner for yours." */
export const UNNAMED_COMMISSIONER = "your commissioner";

const HOST_LABEL: Record<string, string> = { yahoo: "Yahoo", fantrax: "Fantrax", espn: "ESPN", cbs: "CBS", rtsports: "RTSports", nfc: "NFBC" };
export const hostLabel = (p: string | null | undefined) => (p ? HOST_LABEL[p] ?? p : "");

const fmtDay = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "");
const fmtWhen = (iso: string) => `${new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`;

/** The dated steps a joiner walks through, from the league's calendar and draft. Pure. */
/**
 * What inviteSteps reads. `bestBall` is a best ball league's lineup period (it sets every lineup itself); null otherwise.
 * `room` is a Best Ball 40 room (E1): it drafts when its last seat fills, on its template's clock for its season, and
 * says so when FanRanked closed it before its draft (E2).
 */
type InviteStepsInput = { /** Nobody in the league has a player yet: keepers start after this season, so there is nothing to set now. */ firstSeason?: boolean; /** The league came over from a host with its rosters: its next step (setup.ts carryOverStepOf), which words the no-draft step. */ carryOver?: CarryOverStep | null; state: string; leagueType: string; draft: InvitePreview["draft"]; season: InvitePreview["season"]; keepers: InvitePreview["keepers"]; pinnedName: string | null; rosterCount: number; lineupCadence: "daily" | "weekly"; /** What the league's first matchup spans, where it is not a week (a scoring period off the weekly one). */ firstPeriodWord?: "week" | "scoring period"; bestBall?: BestBallPeriod | null; room?: { template: RoomTemplate; seasonYear: number; closed: boolean } | null; today?: string; nowMs?: number; /** Whether "Draft scheduled" emails a member who saved nothing (notifyPrefs.ts draftScheduledEmailsByDefault, the default here), so the no-draft step promises only what is sent. */ draftScheduledEmail?: boolean };

/** A league site may send no email, and says so as it is asked: its owner can turn email on or off. */
let sendsEmail = (): boolean => true;
export const setSendsEmail = (read: () => boolean): void => { sendsEmail = read; };

/**
 * How a new manager hears the draft's time once it is set, for the steps that have no draft yet. The email an hour
 * before the draft is on for everyone; "Draft scheduled" emails only when `emails` (on by default in a full-season league,
 * notifyDefaults.ts FULL_SEASON_EMAIL), so without
 * it the step points at the league page, which always shows the time.
 */
export function draftTimeNewsLine(emails: boolean, where: "League tab" | "league page"): string {
  if (!sendsEmail()) return `The time shows on the ${where} once it is set.`;
  return emails ? "You get an email when it is set, and a reminder one hour before it starts." : `The time shows on the ${where} once it is set, and you get an email one hour before the draft starts.`;
}

/** How a new person gets in, on the invite's first step. A league site signs people in its own way and says so. */
let signInLine = "Free, no card.";
export const setSignInLine = (line: string): void => { signInLine = line; };

/**
 * The keeper step's line. A league whose minimum is below its limit says "up to"; one that requires them all keeps "Choose N".
 */
function keeperStepDetail(k: { count: number; min?: number | null }): string {
  const upTo = (k.min ?? 0) < k.count;
  return `${upTo ? `Keep up to ${k.count}` : `Choose ${k.count}`} from your roster. Players you do not keep go back in the pool.`;
}

export function inviteSteps(input: InviteStepsInput): InviteStep[] {
  return inviteStepsRaw(input).map((st) => ({ ...st, title: titleCase(st.title) }));
}

function inviteStepsRaw(input: InviteStepsInput): InviteStep[] {
  const out: InviteStep[] = [];
  const today = input.today ?? new Date(clockNow()).toISOString().slice(0, 10);
  out.push({ key: "seat", title: input.pinnedName ? `Take ${input.pinnedName}` : "Take Your Seat", detail: input.rosterCount > 0 ? `${input.rosterCount} players are already on it. ${signInLine}` : signInLine, at: null });
  const bestBall = input.bestBall ? bestBallInviteLines(input.bestBall) : null;
  if (input.state === "in_season") {
    if (bestBall) out.push({ key: "lineup", title: "Your Best Lineup Is Set for You", detail: bestBall.lineup, at: null });
    else out.push({ key: "lineup", title: `Set Your Lineup`, detail: input.lineupCadence === "weekly" ? "The week's lineup locks at its first pitch." : "Tonight's lineup locks at first pitch.", at: null });
    return out;
  }
  // A league before its first draft has no roster to keep from, so it gets no keeper step here.
  if (!input.firstSeason && input.keepers && input.keepers.count > 0 && input.keepers.deadline && input.keepers.deadline >= today) {
    out.push({ key: "keepers", title: `Set keepers by ${fmtDay(input.keepers.deadline)}`, detail: keeperStepDetail(input.keepers), at: input.keepers.deadline });
  }
  const d = input.draft;
  const emails = input.draftScheduledEmail ?? draftScheduledEmailsByDefault();
  if (input.room?.closed) out.push({ key: "draft", title: "Room Closed", detail: `${siteName()} closed this room before its draft. Join another room from Public Leagues.`, at: null });
  else if (d?.status === "complete") out.push({ key: "draft", title: "Draft Complete", detail: "Rosters are set.", at: d.at });
  // Offline draft: held elsewhere, no time to show; the commissioner enters the results.
  else if (d?.mode === "offline") out.push({ key: "draft", title: "Offline Draft", detail: "The draft is held elsewhere. The commissioner enters the results here.", at: null });
  else if (d?.status === "active") out.push({ key: "draft", title: "Draft in Progress", detail: "Jump in; your queue picks for you until you do.", at: d.at });
  else if (d?.startFailed) out.push({ key: "draft", title: "Draft Needs a New Time", detail: "Draft needs a new time from the commissioner.", at: null });
  // A room's draft runs on its template's clock for that start (shared/hosted/publicRooms.ts), set when it filled.
  else if (d?.at && input.room) out.push({ key: "draft", title: `Draft ${fmtWhen(d.at)}`, detail: `Snake, ${d.rounds ?? "?"} rounds. ${roomPaceLine(input.room.template, Date.parse(d.at), input.room.seasonYear)}.`, at: d.at });
  else if (d?.at) out.push({ key: "draft", title: `Draft ${fmtWhen(d.at)}`, detail: `${d.format === "auction" ? "Auction" : "Snake"}, ${d.rounds ?? "?"} rounds${d.pool === "unrostered" ? ", from the unrostered pool" : ""}. ${d.mode === "live" ? `About ${Math.round(((d.rounds ?? 20) * 12 * 75) / 3600 * 10) / 10} hours, everyone at once.` : "Hours per pick over a few days."}`, at: d.at });
  else if (input.room) out.push({ key: "draft", title: ROOM_WHEN_FULL, detail: roomDraftPlan(input.room.template, input.nowMs ?? clockNow(), input.room.seasonYear), at: null });
  // F25: a league that came over with its rosters has its own next step; a dynasty league may hold no rookie draft at all.
  else if (input.carryOver === "rookie_draft") out.push({ key: "draft", title: "No Rookie Draft Scheduled", detail: `Your team came over with its players. The commissioner may schedule a rookie draft. ${draftTimeNewsLine(emails, "League tab")}`, at: null });
  else if (input.carryOver === "keepers_then_draft") out.push({ key: "draft", title: "Draft After the Keeper Deadline", detail: `The commissioner schedules the draft once keepers are in. ${draftTimeNewsLine(emails, "League tab")}`, at: null });
  else out.push({ key: "draft", title: "Draft Not Scheduled Yet", detail: draftTimeNewsLine(emails, "league page"), at: null });
  out.push({ key: "season", title: `Season opens ${fmtDay(input.season.opens)}`, detail: `${bestBall ? bestBall.season : input.lineupCadence === "weekly" ? "Weekly lineups" : "Daily lineups"}${input.season.firstWeekEnds ? `. First ${input.firstPeriodWord ?? "week"} scores through ${fmtDay(input.season.firstWeekEnds)}` : ""}.`, at: input.season.opens });
  // ...and says when keepers start instead, after the season it is about to play.
  if (input.firstSeason && input.keepers && input.keepers.count > 0) {
    const next = Number(input.season.opens.slice(0, 4)) + 1;
    out.push({ key: "keepers", title: `Keepers start in ${next}`, detail: `This season everyone drafts a full team. After it, each team keeps up to ${input.keepers.count}.`, at: null });
  }
  return out;
}

/** A room's facts for its page: its template, whether FanRanked closed it, its fill deadline, its rounds and its rules. */
function inviteRoom(template: RoomTemplate, s: any, seasonYear: number, draft: InvitePreview["draft"]): NonNullable<InvitePreview["room"]> {
  const rounds = Number(draft?.rounds) || ROOM_DRAFT_ROUNDS;
  // The clock is the one for the draft's start, or for a start the day after a fill now while the room fills.
  const startMs = draft?.at ? Date.parse(draft.at) : Date.parse(roomDraftStart(template, clockNow()));
  return {
    template, name: ROOM_TEMPLATES[template].name, express: ROOM_TEMPLATES[template].express, closed: !!roomClosedAt(s),
    fillDeadline: roomFillDeadline(seasonYear), rounds, cards: roomRuleCards(s, { template, seasonYear, rounds, startMs }),
  };
}

export async function invitePreview(db: HostedDb, league: League, opts: { userId?: string | null; isAdmin?: boolean; pinnedTeamId?: string | null; claimToken?: string | null } = {}): Promise<InvitePreview> {
  const d = db as any;
  const s = league.settings ?? {};
  const franchises: Franchise[] = await d.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId, claimToken: hostedFranchises.claimToken, createdAt: hostedFranchises.createdAt, draftPosition: hostedFranchises.draftPosition })
    .from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(asc(hostedFranchises.draftPosition), asc(hostedFranchises.createdAt));
  const membership = s.membership ?? {};
  // A public room's house teams (E7) are taken seats: they show with the members, by name, and never as open teams.
  const house = new Set(houseTeamsOf(s));
  const seatTaken = (f: Franchise) => !!f.userId || house.has(f.id);
  const claimed = franchises.filter(seatTaken).length;
  const draftKind = isDraftKind(league.kind);
  const cap = draftKind ? league.teamCount : (membership.maxMembers ?? 500);
  const sitePool = isSitePool(league as any);
  const identity = sitePool ? await poolIdentities(db, franchises.map((f) => f.userId)) : new Map();
  const logoOf = (f: Franchise) => s.logos?.[f.id] ?? (sitePool && f.userId ? identity.get(f.userId)?.logoUrl ?? null : null);
  const nameOf = (f: Franchise) => (sitePool && f.userId && identity.get(f.userId)?.name) || f.name;

  // Roster counts and keeper flags per team (fun kinds never fill the rosters table).
  const counts = draftKind ? await rosterCountsByTeam(d as any, league.id) : new Map<string, { n: number; keepers: number }>();
  // An open team's manager by their handle on the old host, never a real name: anyone can open this page.
  const hostManager = (f: Franchise): string | null => importedHandleOf(s.importedFrom, f.id);
  const seatOf = (f: Franchise, withToken = false): InviteSeat => ({ id: f.id, name: f.name, logoUrl: logoOf(f), rosterCount: counts.get(f.id)?.n ?? 0, keepers: counts.get(f.id)?.keepers ?? 0, taken: !!f.userId, ...(f.userId ? {} : { manager: hostManager(f) }), ...(withToken ? { claimToken: f.claimToken } : {}) });

  // Who is asking: the commissioner's team name and logo, or their first name.
  const commishSeat = franchises.find((f) => f.userId === league.commissionerUserId) ?? null;
  const host = await inviteHostName(db, league, commishSeat ? { id: commishSeat.id, name: nameOf(commishSeat) } : null);
  // A FanRanked-hosted league is FanRanked's, not the admin's who made it. `firstName` is printed
  // inside sentences only ("Ask Sam for yours"), so with no name it is the lower-case "your commissioner".
  const commissioner = runByFanRanked(league.settings)
    ? { name: SITE_HOST_NAME, firstName: SITE_HOST_NAME, logoUrl: null }
    : { name: host.name ?? "Your commissioner", firstName: host.short ?? UNNAMED_COMMISSIONER, logoUrl: (commishSeat ? logoOf(commishSeat) : null) ?? host.profileImageUrl };

  // The draft: the latest row, or nothing.
  const drafts = await d.select().from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
  const dr = drafts.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0] ?? null;
  // A scheduled start that came and failed (the clock worker's record for this start time) waits on the commissioner.
  const startFailed = !!dr && dr.status === "scheduled" && !!dr.scheduledAt && new Date(dr.scheduledAt).getTime() <= clockNow() && !!draftStartErrorFor(s, dr.id, dr.scheduledAt);
  const draft = dr ? { at: dr.scheduledAt ? new Date(dr.scheduledAt).toISOString() : dr.startedAt ? new Date(dr.startedAt).toISOString() : null, status: dr.status ?? null, mode: dr.mode ?? null, rounds: dr.rounds ?? null, format: s.draft?.format === "auction" || (dr as any).auction ? "auction" : "snake", pool: (dr.poolFilter as any)?.kind === "unrostered" && (dr.poolFilter as any)?.wholePool !== true ? "unrostered" : "universe", startFailed } : null;

  // The calendar.
  const cal = resolveCalendar(s.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  // A league with a season plan counts the plan's matchup weeks; any other cuts its calendar into periods.
  const planned = league.mode === "postseason" ? null : applySeasonPlan(s, league.seasonYear, { teamCount: league.teamCount });
  // A weekly best ball room (F8) scores every week from Opening Day, the short first and last weeks included.
  const bestBall = bestBallLeagueOn(s) ? bestBallPeriodOf(s) : null;
  const weeks = league.mode === "postseason" ? [] : bestBall === "week" ? bestBallPeriods(cal) : planned && !("problem" in planned) ? planned.plan.windows : seasonPeriods(cal, periodOf(s));
  const kc = Number(s.keepers?.count ?? 0);
  const keepers = usesKeepers({ leagueType: league.leagueType, settings: s }) ? { count: kc, min: Math.min(kc, Math.max(0, Number(s.keepers?.min ?? 0) || 0)), deadline: cal.keeperDeadline ?? null, rule: keeperRuleLine(s.keepers) } : null;
  // What `weeks` holds: weeks, or the scoring periods of a league off the weekly period (the plan's, else the stored one).
  const firstPeriodWord = league.mode === "postseason" || bestBall === "week" || (planned && !("problem" in planned) ? planned.plan.period : periodOf(s)).kind === "weekly" ? "week" as const : "scoring period" as const;
  const season = { opens: cal.openingDay, firstWeekEnds: weeks[0]?.endsOn ?? null, weeks: weeks.length, tradeDeadline: cal.tradeDeadline, playoffsStart: cal.playoffsStart, seasonEnd: cal.seasonEnd, keeperDeadline: keepers?.deadline ?? null };
  const duesAmt = Number(s.dues?.amount ?? 0);
  const collection = duesCollection(s);
  const dues = duesAmt > 0 ? {
    amount: duesAmt, note: s.dues?.note ? String(s.dues.note) : null, collect: collection.mode, held: duesHeldTag(collection),
    trustLine: duesTrustLine(collection, host.short),
  } : null;
  const importedFrom = s.importedFrom?.provider ? { provider: String(s.importedFrom.provider), at: s.importedFrom.importedAt ? String(s.importedFrom.importedAt).slice(0, 10) : null } : null;

  // The seat the link is for.
  let pinned: Franchise | null = null; let pinnedProblem: InvitePreview["pinnedProblem"] = null;
  if (opts.claimToken) { pinned = franchises.find((f) => f.claimToken === opts.claimToken) ?? null; if (!pinned) pinnedProblem = "unknown"; }
  else if (opts.pinnedTeamId) { pinned = franchises.find((f) => f.id === opts.pinnedTeamId) ?? null; if (!pinned) pinnedProblem = "unknown"; }
  if (pinned && pinned.userId && pinned.userId !== opts.userId) pinnedProblem = "taken";
  // Multiple teams per manager: a claim link to an open seat still offers the claim to someone who runs another team.
  const secondSeat = !!opts.claimToken && s.membership?.multiTeam === true && !!pinned && !pinned.userId;
  const mine = opts.userId && !secondSeat ? franchises.find((f) => f.userId === opts.userId)?.id ?? null : null;
  const openTeams = draftKind ? joinableTeams(s, franchises).map((f) => seatOf(f)) : [];
  const dyn = isDynasty(league as any);
  const rules = dyn ? rulesSummary(s, { leagueType: league.leagueType, teamCount: league.teamCount })
    : isFootballKind(league.kind) && dr ? outsideRules().inviteRules(s, dr)
    : [];
  // Draft options: linear order, clock by round, days off, a reserve draft, sealed bids. The auction
  // format and bidding live on the v2 row; they are read when that column exists.
  let draftLine: RuleLine | null = null;
  if (dyn && dr && dr.status !== "complete") {
    let format: string = draft?.format ?? "snake"; let bidding: string | null = null;
    try {
      const { auctionOn } = await import("./auctionEngine");
      if (await auctionOn(db)) {
        const { hostedDraftsV2 } = await import("../../shared/models/hostedDraftsV2");
        const [v2] = await d.select({ format: hostedDraftsV2.format, auction: hostedDraftsV2.auction }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, dr.id));
        if (v2?.format) format = v2.format;
        bidding = (v2?.auction as any)?.bidding ?? null;
      }
    } catch { /* the plain draft row is enough */ }
    if (draft && format === "auction") draft.format = "auction";
    const line = draftRuleLine({ type: dr.type, format, rounds: dr.rounds, thirdRoundReversal: dr.thirdRoundReversal, pickClockSeconds: dr.pickClockSeconds, options: draftOptionsOf(dr) as any, bidding, commissionerSet: !isPublicRoom(s) });
    if (line) { draftLine = { ...line, value: titleCase(line.value) }; rules.push(draftLine); }
  }
  const cadence: "daily" | "weekly" = s.rules?.lineups?.cadence === "weekly" || s.rules?.lineups?.cadence === "period" ? "weekly" : "daily";
  const roomTemplate = roomTemplateOf(s);
  // A first season: nobody has a player yet and the draft has not run, so there is nothing to keep until next year.
  const firstSeason = draftKind && dr?.status !== "complete" && Array.from(counts.values()).every((c) => c.n === 0);
  const ruleSections = dyn ? inviteRuleSections(s, { leagueType: league.leagueType, teamCount: league.teamCount, seasonYear: Number(league.seasonYear), firstSeason, extra: draftLine ? [draftLine] : [], calendar: { opens: cal.openingDay, seasonEnd: cal.seasonEnd, tradeDeadline: cal.tradeDeadline ?? null, playoffsStart: cal.playoffsStart ?? null } }) : [];
  const steps = dyn ? inviteSteps({ draftScheduledEmail: draftScheduledEmailsByDefault(league.kind), firstSeason, carryOver: carryOverStepOf(league, Array.from(counts.values()).some((c) => c.n > 0)), state: league.state, leagueType: league.leagueType, draft, season, keepers, pinnedName: pinned && !pinnedProblem ? pinned.name : null, rosterCount: pinned ? counts.get(pinned.id)?.n ?? 0 : 0, lineupCadence: cadence, firstPeriodWord, bestBall, room: roomTemplate ? { template: roomTemplate, seasonYear: Number(league.seasonYear), closed: !!roomClosedAt(s) } : null }) : [];

  // The seat this link offers, by the door it is: a claim link or the invite link (JOIN-4, JOIN-22).
  const entries = await poolEntries(db, league as any);
  const seat = seatAnswer(opts.claimToken ? "claim" : "join", {
    kind: league.kind, state: league.state, openJoin: membership.openJoin !== false, draftStatuses: drafts.map((x: any) => String(x.status)),
    entriesClosed: !!entries?.closed, full: claimed >= cap,
  });
  const joinable = seat.ok ? { ok: true, reason: null, message: null } : { ok: false, reason: seat.reason, message: seat.message };

  // The league's Discord server invite goes only to a signed-in reader who runs a team here: the
  // invite page is public and its code is listed for public leagues. A joiner gets it once seated, here or on the Discord card.
  const seatedHere = !!opts.userId && (franchises.some((f) => f.userId === opts.userId) || (await coManagedTeams(db, opts.userId)).some((c) => c.leagueId === league.id));
  const discord = !seatedHere ? null : await import("../discord/guild").then(async (g) => { const c = await g.guildConnection(db, league.id).catch(() => null); const url = c && c.status === "connected" ? await g.ensureInviteUrl(db, league.id) : null; return url ? { guildName: c!.guildName, inviteUrl: url } : null; }).catch(() => null);

  return {
    discord,
    league: { id: league.id, number: leagueNumberOf(league), path: leaguePathFor({ id: league.id, kind: league.kind, number: leagueNumberOf(league) }), name: league.name, kind: league.kind, mode: league.mode, seasonYear: league.seasonYear, state: league.state, visibility: league.visibility, leagueType: league.leagueType, typeLabel: leagueTypeLabelOf(league), teamCount: league.teamCount, scoring: s.scoring?.format ?? null, game: s.game ?? null, logoUrl: s.logoUrl ?? null, sitePool, siteHosted: runByFanRanked(league.settings) },
    commissioner,
    // The commissioner's note is for the league, so it shows once you hold a seat, never on the invite.
    note: mine && s.note?.body ? { body: String(s.note.body), byName: s.note.byName ?? null, at: String(s.note.at ?? "") } : null,
    draft, season, keepers, dues, importedFrom,
    pinnedTeam: pinned ? seatOf(pinned, !!opts.claimToken) : null,
    pinnedProblem,
    members: franchises.map((f) => {
      const previousManager = previousManagerOf(s.importedFrom, f.id, providerName);
      return { id: f.id, name: nameOf(f), claimed: seatTaken(f), joinedAt: f.createdAt ?? null, logoUrl: logoOf(f), isCommissioner: f.userId === league.commissionerUserId, isMine: !!opts.userId && f.userId === opts.userId, ...(draftKind ? { rosterCount: counts.get(f.id)?.n ?? 0 } : {}), ...(previousManager ? { previousManager } : {}) };
    }),
    openTeams, rules, ruleSections, steps, draftKind,
    claimed, cap, openJoin: membership.openJoin !== false, mine,
    gate: await addOnGame(league.kind)?.gate?.(db, league as any) ?? null,
    // A pool's entry close; null for every other league.
    entries, joinable,
    room: roomTemplate ? inviteRoom(roomTemplate, s, Number(league.seasonYear), draft) : null,
    // Null when it is hidden.
    grandPrize: (await outsideContest().badges(db, [league], clockNow(), { isAdmin: opts.isAdmin === true })).get(league.id) ?? null,
  };
}
