/**
 * Taking a seat in a league: the invite link (open join, or pinned to a team with ?team=) and a team's claim link. The
 * website's routes (POST /api/hosted/join/:code, POST /api/hosted/claim/:token) and the iPhone app's
 * (POST /api/app/v1/join/:code, POST /api/app/v1/claim/:token) call these, so both doors run one set of checks: which
 * door seats a new manager in which state (shared/hosted/join.ts seatAnswer), a public room's own refusal, one team per
 * manager, a team someone else holds, a seat lost to a race, the team name's length and language.
 *
 * Moved out of the two website routes unchanged: the same reads in the same order, the same writes, and
 * the same answers. A refusal throws SeatRefused, whose `webBody` is the JSON those routes always sent; a refused name
 * and a public room's refusal still throw the engine's own DraftEngineError, which each caller maps as before.
 */
import { and, eq } from "drizzle-orm";
import { hostedDrafts, hostedFranchises, hostedLeagueAudit, hostedLeagues } from "../../shared/models/hostedLeagues";
import { users } from "../../shared/models/auth";
import { clampTeamName, NAME_MIN, nameTooShort } from "../../shared/hosted/names";
import { blankSeatTaken, CHOOSE_TEAM_MESSAGE, isOpenFranchise, joinableTeams, mustChooseTeam, pickOpenFranchise, REMOVED_BY_COMMISSIONER_MESSAGE, seatAnswer, type SeatRefusal } from "../../shared/hosted/join";
import { isPublicRoom } from "../../shared/hosted/publicRooms";
import { runByFanRanked, isSitePool } from "../../shared/hosted/siteHosted";
import { clockNow } from "../lib/clock";
import { assertClean } from "../lib/profanity";
import { lateClaimTakesClock } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { hasSeat, multiTeamOn, ownedFranchises } from "./actingFranchise";
import { isDemoLeague } from "./demoLeagues";
import type { Membership } from "./membership";
import { attachCoManagers, coManagedTeams, managedTeamsWhere } from "./teamManagers";
import { enqueueLeagueJoined } from "./fun/onboarding";
import { isDraftKind } from "./fun/kinds";
import { leagueNumberOf } from "./fun/leagueNumber";
import { poolEntries } from "./addOnGames";
import { poolIdentities } from "./managerNames";
import { lockMemberSeats, removedFromLeague, takeSeat } from "./openSeats";
import { openingFilled } from "./orphans";
import { rosterCountsByTeam } from "./rollover";
import { roomJoinProblemFor } from "./publicRooms";
import { isSample } from "./leagueViewer";
import { leagueById, teamIdsOf, teamRowsInOrder } from "./rows";

export type LeagueRow = typeof hostedLeagues.$inferSelect;
type FranchiseRow = typeof hostedFranchises.$inferSelect;

/**
 * Why a door seated nobody. The seat rule's own reasons, plus: a public room that stopped taking joins, the team the
 * link names already has a manager, the seat went to someone else between the read and the write, a team name under
 * the minimum, a claim link to a team another manager holds, a second team in a league that allows one, and a join that
 * names no team where the open teams already hold players (shared/hosted/join.ts mustChooseTeam), and a person the
 * commissioner removed coming back by the invite link (shared/hosted/join.ts removedByCommissioner).
 */
export type SeatRefusedReason = SeatRefusal | "room_closed" | "team_taken" | "seat_race" | "name_too_short" | "already_claimed" | "already_in_league" | "choose_team" | "removed";

/** A door that seats nobody. `webBody` is what the website's route answers: it names the code only where it always did. */
export class SeatRefused extends Error {
  constructor(readonly status: number, message: string, readonly reason: SeatRefusedReason, private readonly webCode = false) {
    super(message);
    this.name = "SeatRefused";
  }
  webBody(): { error: string; code?: string } {
    return this.webCode ? { error: this.message, code: this.reason } : { error: this.message };
  }
}

/** A second team in a league that allows one, as the claim link has always answered it. */
const alreadyRunsTeam = () => new SeatRefused(409, "You already run a team in this league", "already_in_league", true);

/** The league an invite code opens; null for no league, or a sample league, which seats nobody. */
export async function leagueForInvite(db: HostedDb, code: string): Promise<LeagueRow | null> {
  const [league] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.inviteCode, code));
  return league && !isSample(league) ? league : null;
}

/** The team and league a claim token names; null for no team, no league, or a sample league. */
export async function claimTarget(db: HostedDb, token: string): Promise<{ franchise: FranchiseRow; league: LeagueRow } | null> {
  const [franchise] = await (db as any).select().from(hostedFranchises).where(eq(hostedFranchises.claimToken, token));
  if (!franchise) return null;
  const league: any = await leagueById(db, franchise.leagueId);
  return league && !isSample(league) ? { franchise, league } : null;
}

/** The person joining (the signed-in user: an id and an email). The email is never used for a team name. */
export interface Joiner { id: string; email?: string | null }

/**
 * The name a team takes when its new manager typed none: their username, else their display name, else their first name, read from their account.
 * Never a piece of their email, which every manager in the league sees. Empty when none is long enough.
 */
async function accountTeamName(db: HostedDb, userId: string): Promise<string> {
  const [u] = await (db as any).select({ username: users.username, displayName: users.displayName, firstName: users.firstName }).from(users).where(eq(users.id, userId)).catch(() => [null]);
  const name = clampTeamName(u?.username || u?.displayName || u?.firstName || "");
  return name.length >= NAME_MIN ? name : "";
}

/** "Team N" for the first N no team in the league is already called. */
function freeTeamName(franchises: { name: unknown }[], from: number): string {
  const taken = new Set(franchises.map((f) => String(f.name).trim().toLowerCase()));
  let n = Math.max(1, from);
  while (taken.has(`team ${n}`)) n++;
  return `Team ${n}`;
}
export interface SeatAnswerIds { leagueId: string; leagueNumber: number | null; franchiseId: string }

/** The commissioner log's action for a team that got its manager by the invite link or its claim link. */
export const MANAGER_JOINED = "manager_joined";

/**
 * What follows a seat taken by a link, beside the notice. The commissioner log gets a row naming the team
 * and the door, written as the person who joined, so the log's own "who" column says who took the team; until then a
 * join left no row, and a manager whose account has no name showed on Members under the team's name only. A team
 * listed as open comes off that list (orphans.ts openingFilled). A full-season league whose draft is running hands the
 * team's picks to its manager from here (draftEngine.lateClaimTakesClock, DR7). None is a reason the join fails. A league
 * FanRanked runs (the site pool, a public room) takes joins all day and logs none, as it sends no notice.
 */
async function afterSeatTaken(db: HostedDb, league: LeagueRow, team: { id: string; name: string }, userId: string, door: "invite" | "claim"): Promise<void> {
  await openingFilled(db, league, team.id, team.name).catch((e) => console.warn("[hosted] open team list not cleared:", e));
  if (league.state !== "setup") await lateClaimTakesClock(db, team.id, clockNow()).catch((e) => console.warn("[hosted] late claim: the draft clock was not handed over:", e));
  if (runByFanRanked(league.settings)) return;
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: userId, action: MANAGER_JOINED, payload: { franchiseId: team.id, franchiseName: team.name, userId, door }, createdAt: new Date(clockNow()) })
    .catch((e: unknown) => console.warn("[hosted] join log row failed:", e));
}

/**
 * What the invite link did. `already`: the caller had a team here, and nothing changed. `seated`: a draft league seated
 * them on an open team (`fellBack`: the team the link named was gone, so they took the first open one). `added`: any
 * other league added a team for them.
 */
export type JoinOutcome =
  | ({ kind: "already"; teamName: string } & SeatAnswerIds)
  | ({ kind: "seated"; fellBack: boolean; teamName: string } & SeatAnswerIds)
  | ({ kind: "added"; teamName: string } & SeatAnswerIds);

/** The website's answer to a join, as POST /api/hosted/join/:code always sent it. */
export function joinWebBody(o: JoinOutcome) {
  const base = { ok: true as const, leagueId: o.leagueId, leagueNumber: o.leagueNumber, franchiseId: o.franchiseId };
  if (o.kind === "already") return { ...base, already: true as const };
  if (o.kind === "seated") return { ...base, fellBack: o.fellBack, teamName: o.teamName };
  return base;
}

/**
 * Join by the league's invite link. `body.teamName` names a new or unnamed team; `body.franchiseId` picks an open team
 * in a draft league. Where the open teams already hold players the joiner has to pick one (mustChooseTeam): a join
 * that names none, or names one that is gone, is refused with `choose_team` and seats nobody. The iPhone app's join
 * runs the same rule: until then it took the first open team, which in a league brought over from another
 * host is somebody else's roster.
 */
export async function joinByInvite(db: HostedDb, league: LeagueRow, user: Joiner, body: { teamName?: unknown; franchiseId?: unknown }): Promise<JoinOutcome> {
  const d = db as any;
  const settings = league.settings as any;
  const ids = (franchiseId: string): SeatAnswerIds => ({ leagueId: league.id, leagueNumber: leagueNumberOf(league), franchiseId });
  const franchises: FranchiseRow[] = await teamRowsInOrder(d, league.id);
  // A team they run here already, as its owner or a co-manager (co-managers, Nov 16 2026), answers the link as done.
  const existing = ownedFranchises(await attachCoManagers(db, franchises, [league.id]), user.id)[0];
  if (existing) return { kind: "already", ...ids(existing.id), teamName: existing.name };
  const refused = await inviteRefusal(db, league, franchises);
  if (refused) throw refused;
  // The commissioner took them off a team here: the league's shared invite link does
  // not undo it. A claim link or a fresh emailed invite from the commissioner does (openSeats.ts removedFromLeague).
  if (await removedFromLeague(db, league.id, user.id)) throw new SeatRefused(403, REMOVED_BY_COMMISSIONER_MESSAGE, "removed", true);
  const draftKind = isDraftKind(league.kind as string);
  // The site pool ignores a typed entry name; the member plays as the FanRanked username.
  const typedName = isSitePool(league as any) ? (await poolIdentities(db, [user.id])).get(user.id)?.name ?? "" : clampTeamName(body.teamName);
  // With no name typed, the team takes the name on the
  // person's account (accountTeamName), never a piece of their email address.
  const nameOrHandle = typedName || (await accountTeamName(db, user.id));
  if (typedName && typedName.length < NAME_MIN) throw new SeatRefused(400, nameTooShort("Team"), "name_too_short");
  if (draftKind) {
    // A public room seats a joiner on its next open team (Best Ball 40 plan D3): nobody picks a team there.
    const wanted = body.franchiseId && !isPublicRoom(settings) ? String(body.franchiseId) : null;
    let pick = pickOpenFranchise(franchises, wanted);
    // The empty team the page offered was taken a moment ago by another joiner, and the open teams left are all alike:
    // the next one seats this joiner instead of a refusal (blankSeatTaken).
    const taken = !pick.ok && pick.code === "taken" && wanted ? franchises.find((f) => f.id === wanted) : undefined;
    if (taken) {
      const counts = await rosterCountsByTeam(db, league.id);
      const left = joinableTeams(settings, franchises).map((f) => ({ name: f.name, rosterCount: counts.get(f.id)?.n ?? 0 }));
      const next = blankSeatTaken({ rosterCount: counts.get(taken.id)?.n ?? 0 }, left) ? pickOpenFranchise(franchises, null) : null;
      if (next?.ok) pick = { ...next, fellBack: true };
    }
    if (!pick.ok) throw new SeatRefused(409, pick.message, pick.code === "full" ? "full" : "team_taken");
    // Nobody is seated on a roster they did not choose: the first open team of a league brought over
    // from another host is somebody else's team.
    if (!isPublicRoom(settings) && (!wanted || pick.fellBack)) {
      const open = joinableTeams(settings, franchises);
      const counts = open.length > 1 ? await rosterCountsByTeam(db, league.id) : null;
      if (counts && mustChooseTeam(open.map((f) => ({ rosterCount: counts.get(f.id)?.n ?? 0 })))) throw new SeatRefused(409, CHOOSE_TEAM_MESSAGE, "choose_team", true);
    }
    // A team that already has a name keeps it; the joiner's name only fills a placeholder.
    // No usable name: a placeholder team keeps its own name ("Team 3"), renameable from Settings.
    const name = pick.rename && nameOrHandle ? nameOrHandle : String(pick.franchise.name);
    if (pick.rename && nameOrHandle) assertClean(name, "That team name");
    // One team per person, checked again under the seat's lock: two joins at once never seat them twice.
    if (!(await takeSeat(db, { franchiseId: pick.franchise.id, userId: user.id, name, onlyTeam: alreadyRunsTeam }))) throw new SeatRefused(409, "That team was just taken. Try the link again.", "seat_race");
    await enqueueLeagueJoined(db, league as any, { id: pick.franchise.id, name, userId: user.id }).catch((e) => console.warn("[hosted-fun] join notice failed:", e));
    await afterSeatTaken(db, league, { id: pick.franchise.id, name }, user.id, "invite");
    return { kind: "seated", ...ids(pick.franchise.id), fellBack: pick.fellBack, teamName: name };
  }
  const teamName = nameOrHandle || freeTeamName(franchises, franchises.length + 1);
  assertClean(teamName, "That team name");
  // One entry per person, checked again under the person's seat lock: two
  // taps of Join at once used to add two entries.
  const added = await d.transaction(async (tx: any) => {
    await lockMemberSeats(tx, league.id, user.id);
    const [had] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises)
      .where(and(eq(hostedFranchises.leagueId, league.id), await managedTeamsWhere(tx, user.id))).limit(1);
    if (had) return { had };
    const now: { id: string }[] = await teamIdsOf(tx, league.id);
    const [row] = await tx.insert(hostedFranchises).values({
      leagueId: league.id, name: teamName, userId: user.id,
      claimToken: `j${Math.random().toString(36).slice(2, 13)}`, draftPosition: now.length + 1,
    }).returning();
    if (now.length + 1 !== league.teamCount) {
      await tx.update(hostedLeagues).set({ teamCount: now.length + 1, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
    }
    return { fr: row };
  });
  if (added.had) return { kind: "already", ...ids(added.had.id), teamName: added.had.name };
  const fr = added.fr;
  await enqueueLeagueJoined(db, league as any, { id: fr.id, name: teamName, userId: user.id }).catch((e) => console.warn("[hosted-fun] join notice failed:", e));
  await afterSeatTaken(db, league, { id: fr.id, name: teamName }, user.id, "invite");
  return { kind: "added", ...ids(fr.id), teamName };
}

/**
 * Why the invite link seats nobody new right now, or null when it seats one. A public room's own refusal first, then the
 * one seat rule (shared/hosted/join.ts seatAnswer), the same answer the invite page's button shows: claim links only, a
 * pool's entries locked (the site pool's first day, a Box Pool's first Wild Card pitch), a draft running, the state past
 * the invite link's window (a dynasty league seats new managers in its offseason too), no open team. joinByInvite
 * throws it; joinPathFor reads it for the league page's Join prompt, so the prompt never offers a seat the join refuses.
 * `franchises` are the league's teams.
 */
export async function inviteRefusal(db: HostedDb, league: LeagueRow, franchises: readonly { userId: string | null }[]): Promise<SeatRefused | null> {
  const membership = (league.settings as any)?.membership ?? {};
  const roomClosed = await roomJoinProblemFor(db, league as any);
  if (roomClosed) return new SeatRefused(409, roomClosed, "room_closed");
  const draftKind = isDraftKind(league.kind as string);
  const statuses = draftKind ? (await (db as any).select({ status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id))).map((x: { status: unknown }) => String(x.status)) : [];
  const seat = seatAnswer("join", {
    kind: league.kind, state: league.state, openJoin: membership.openJoin !== false, draftStatuses: statuses,
    entriesClosed: !!(await poolEntries(db, league as any))?.closed,
    full: draftKind ? !franchises.some(isOpenFranchise) : franchises.length >= (membership.maxMembers ?? 500),
  });
  return seat.ok ? null : new SeatRefused(seat.reason === "claim_only" ? 403 : 409, seat.message, seat.reason, seat.reason === "draft_under_way");
}

/** Who reads a league page: the membership parts joinPathFor needs (hosted/membership.ts Membership). */
type PageReader = Pick<Membership, "league" | "franchises" | "owned" | "isCommissioner" | "viewAs" | "viewer">;

/**
 * Where the league page sends a reader with no team in a public league to join it: the invite link, while it seats a
 * new manager now by the join's own rule (inviteRefusal); null otherwise. Never for someone who runs a team here, as
 * owner or co-manager, a commissioner or co-commissioner, an admin viewing as a seat, or a sample league's viewer, and
 * never for a private league (its invite code is its secret), a sample or demo league, the site pool or a public room
 * (each has its own page to join from). A signed-out reader (no seat) gets the same answer.
 */
export async function joinPathFor(db: HostedDb, m: PageReader): Promise<string | null> {
  const { league } = m;
  if (hasSeat(m) || m.viewAs || m.viewer) return null;
  if (league.visibility !== "public" || !league.inviteCode) return null;
  if (isSample(league) || isDemoLeague(league) || isSitePool(league as any) || isPublicRoom(league.settings)) return null;
  return (await inviteRefusal(db, league, m.franchises)) ? null : `/leagues/join/${league.inviteCode}`;
}

/** What a claim link did. `already`: the caller held this team before, so nothing but a new name could change. */
export interface ClaimOutcome extends SeatAnswerIds { already: boolean; teamName: string }

/** The website's answer to a claim, as POST /api/hosted/claim/:token always sent it. */
export const claimWebBody = (o: ClaimOutcome) => ({ ok: true as const, leagueId: o.leagueId, leagueNumber: o.leagueNumber, franchiseId: o.franchiseId });

/**
 * A team name a claim may set: clamped, at least NAME_MIN long, clean. Empty means keep the team's name. A short name
 * is refused with SeatRefused; a dirty one with the engine's profanity error.
 */
export function claimTeamName(raw: unknown): string {
  const teamName = clampTeamName(raw);
  if (teamName && teamName.length < NAME_MIN) throw new SeatRefused(400, nameTooShort("Team"), "name_too_short");
  if (teamName) assertClean(teamName, "That team name");
  return teamName;
}

/**
 * Claim a team by its token (FR-ONB-3). Safe to repeat for the claimer. The new name is checked after every other
 * refusal and before anything is written, so a refused name seats nobody, on the website and in the app alike.
 */
export async function claimByToken(db: HostedDb, target: { franchise: FranchiseRow; league: LeagueRow }, user: Joiner, body: { teamName?: unknown }): Promise<ClaimOutcome> {
  const d = db as any;
  const { franchise, league: lg } = target;
  if (franchise.userId && franchise.userId !== user.id) throw new SeatRefused(409, "This team is already claimed", "already_claimed");
  if (!franchise.userId) {
    // The one seat rule (shared/hosted/join.ts seatAnswer): a finished one-off league seats nobody new, a dynasty
    // league's offseason is between seasons (WP2), and no new team while the draft runs (WP8 8.3).
    const statuses = lg.state === "drafting" ? (await d.select({ status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, lg.id))).map((x: { status: unknown }) => String(x.status)) : [];
    const seat = seatAnswer("claim", { kind: lg.kind, state: lg.state, draftStatuses: statuses });
    if (!seat.ok) throw new SeatRefused(409, seat.message, seat.reason, seat.reason === "draft_under_way");
    // Multiple teams per manager: a second team by claim link only where the league allows it.
    // A team they co-manage here counts as one they run.
    const already = [
      ...await d.select({ id: hostedFranchises.id }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, franchise.leagueId), eq(hostedFranchises.userId, user.id))),
      ...(await coManagedTeams(db, user.id)).filter((c) => c.leagueId === franchise.leagueId),
    ];
    if (already.length && !multiTeamOn(lg.settings)) throw alreadyRunsTeam();
  }
  const teamName = claimTeamName(body.teamName);
  if (!franchise.userId && !(await takeSeat(db, { franchiseId: franchise.id, userId: user.id, ...(multiTeamOn(lg.settings) ? {} : { onlyTeam: alreadyRunsTeam }) }))) {
    throw new SeatRefused(409, "This team was just claimed by someone else", "seat_race");
  }
  if (teamName) {
    await d.update(hostedFranchises).set({ name: teamName }).where(eq(hostedFranchises.id, franchise.id));
  }
  // The same "joined" notice the join link sends (host email + push, league chat); a re-claim by the same person is silent.
  if (!franchise.userId) {
    await enqueueLeagueJoined(db, lg as any, { id: franchise.id, name: teamName || franchise.name, userId: user.id }).catch((e) => console.warn("[hosted] claim notice failed:", e));
    await afterSeatTaken(db, lg, { id: franchise.id, name: teamName || franchise.name }, user.id, "claim");
  }
  return { leagueId: franchise.leagueId, leagueNumber: leagueNumberOf(lg), franchiseId: franchise.id, already: franchise.userId === user.id, teamName: teamName || franchise.name };
}
