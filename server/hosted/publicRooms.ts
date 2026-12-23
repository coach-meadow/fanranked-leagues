/**
 * Public rooms, the server side (Best Ball 40 plan D3, Oct 15 2026): a room fills, then draws its draft order and
 * schedules its draft. The rules and times, a slow room's or an Express room's, are shared/hosted/publicRooms.ts; the
 * writes go through the owners the commissioner's own buttons use (randomizeDraftOrder, saveDraftOptions,
 * rescheduleDraft, cancelScheduledDraft). Seat writes reach this file through openSeats.ts's seat-taken and seat-saved
 * hooks, which hosted.routes.ts registers. The admin Rooms tab (E2) lists and closes rooms here, the spawner (E3)
 * keeps rooms open, the Opening Day backstop (D4) finishes their drafts and the fill deadline (E5) closes the rooms
 * that never filled; server/jobs/hostedRooms.jobs.ts runs all three on a clock. Members vote here to fill a room's
 * empty seats with house teams (E7).
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { users } from "../../shared/models/auth";
import { isPublicRoom, roomTemplateOf, roomFilledAt, roomClosedAt, withRoomFilled, withRoomClosed, roomStateOf, roomFactsOf, roomLeaveProblem, roomJoinProblem, roomDraftStart, roomClockFor, roomFilledLine, roomName, nextRoomNumber, roomsToOpen, isRoomTemplate, roomBackstopOf, roomBackstopStep, roomBackstopWarningLine, roomBackstopLine, roomFillDeadlinePassed, roomUnfilledLine, roomUnfilledNotice, ROOM_TEMPLATES, ROOM_CLOSED_LINE, type RoomClock, type RoomFacts, type RoomState, type RoomTemplate,
  houseVoteOf, withHouseVote, houseTeamsOf, isHouseTeam, withHouseTeams, houseTeamName, seatedMembersOf, houseVoteStep, houseVoteView, houseVoteStartedLine, houseVoteEndedLine, houseTeamsLine, HOUSE_VOTE_MEMBERS_ONLY, type HouseVoteAction, type HouseVoteView, type RoomSeats } from "../../shared/hosted/publicRooms";
import { joinableTeams } from "../../shared/hosted/join";
import { draftOptionsOf } from "../../shared/hosted/draftMath";
import { clockNow } from "../lib/clock";
import { defaultSeasonYear } from "../../shared/hosted/calendar";
import { planToday } from "./seasonPlan";
import { openSeatsOf, vacateSeat } from "./openSeats";
import { createHostedLeague, type LeagueCreator } from "./leagueCreate";
import { randomizeDraftOrder } from "./draftOrder";
import { saveDraftOptions, roomStartupDrafts } from "./draftOptions";
import { rescheduleDraft, cancelScheduledDraft } from "./fun/draftSchedule";
import { postSystemMessage } from "./fun/onboarding";
import { notifyRoomClosedTx } from "./notifyEvents";
import { leagueNumberOf } from "./fun/leagueNumber";
import { autodraftEveryTeam } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { notDemo } from "./demoLeagues";
import { leagueById, lockLeague } from "./rows";

/**
 * What afterSeatChange found: not a room, a room still filling, a room it scheduled now, one scheduled (or drafting)
 * before, a closed room, or a full room with no draft to schedule.
 */
export type RoomFill = "not_room" | "open" | "filled" | "scheduled" | "closed" | "no_draft";

/**
 * A room's startup draft (the newest, as the Draft tab shows it) and its league row, locked in that order: the order
 * cancelScheduledDraft and startDraft lock them in, so a room's fill or leave never deadlocks with an admin's cancel
 * or start. Every room path takes these two before any of its teams' rows (E7): a seat taken or vacated locks the room
 * first through openSeats.ts's seat-changing hook (beforeSeatChange), and the vote's pass renames teams under these
 * locks. So no path holds a team's row while it waits on the room, and a join racing the last yes never deadlocks.
 */
type LeagueRow = typeof hostedLeagues.$inferSelect;
type RoomDraft = typeof hostedDrafts.$inferSelect;

async function lockRoom(tx: HostedDb, leagueId: string) {
  const [draft] = await tx.select().from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.type, "startup"))).orderBy(desc(hostedDrafts.createdAt)).limit(1).for("update");
  const league = await lockLeague(tx, leagueId);
  return { draft: draft ?? null, league: league ?? null };
}

/** A room's teams in draft slot order: the seats the fill and the vote on house teams read. */
async function roomTeams(db: HostedDb, leagueId: string): Promise<{ id: string; name: string; userId: string | null }[]> {
  return db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, leagueId)).orderBy(asc(hostedFranchises.draftPosition), asc(hostedFranchises.createdAt));
}

/** Who sits in a room and how many seats a joiner could still take, by the join route's seat rule. */
const roomSeatsOf = (league: { kind?: string | null; settings?: any }, teams: { id: string; userId: string | null }[]): RoomSeats =>
  ({ seated: seatedMembersOf(teams), open: openSeatsOf(league, teams).open });

/**
 * Fills a room on its locks: marks it full (ending any vote on house teams), draws the draft order and schedules the
 * draft for the next day (1 PM Eastern, or 8 PM for Express) on the clock for that start, with `lineFor`'s chat line.
 * The one way a room fills, from its last join (afterSeatChange) or a vote that turned its empty seats into house
 * teams (E7). `league.settings` may carry writes not saved yet; this saves them with the fill.
 */
async function fillRoom(tx: HostedDb, league: LeagueRow, draft: RoomDraft, template: RoomTemplate, nowMs: number, lineFor: (startIso: string, clock: RoomClock) => string): Promise<void> {
  const settings = roomFilledAt(league.settings) ? league.settings : withRoomFilled(withHouseVote(league.settings, null), new Date(nowMs).toISOString());
  if (settings !== league.settings) await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
  const start = roomDraftStart(template, nowMs);
  const clock = roomClockFor(template, Date.parse(start), Number(league.seasonYear));
  await randomizeDraftOrder(tx, draft.id, league.commissionerUserId, nowMs);
  await saveDraftOptions(tx, draft.id, { roundClocks: clock.roundClocks.length ? clock.roundClocks : undefined });
  await rescheduleDraft(tx, { ...league, settings }, league.commissionerUserId,
    { draftId: draft.id, scheduledAt: start, pickClockSeconds: clock.pickClockSeconds }, nowMs, { chatLine: lineFor(start, clock) });
}

/** Ends a room's open vote on house teams on its locks, with a chat line saying why (E7). No vote open: nothing. */
async function endHouseVote(tx: HostedDb, league: LeagueRow, change: "joined" | "left", nowMs: number): Promise<void> {
  if (!houseVoteOf(league.settings)) return;
  await tx.update(hostedLeagues).set({ settings: withHouseVote(league.settings, null), updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
  await postSystemMessage(tx, league.id, houseVoteEndedLine(change));
}

/**
 * After a seat changes in a league: when it is a room and no seat is open, mark it full, draw the draft order and
 * schedule the draft for the next day (1 PM Eastern, or 8 PM for Express), on the clock for that start. One
 * transaction on the locked room, so two joins that fill a room at once draw one order and post one line. A room
 * already scheduled, drafting or closed is left alone. takeSeat runs this in the seat's own transaction, so a fill
 * that fails gives the seat back and the join fails with it; the joiner's retry fills the room. A full room with no
 * draft to schedule is not marked full. A join that leaves the room filling ends any vote on house teams (E7).
 */
export async function afterSeatChange(db: HostedDb, leagueId: string, nowMs = clockNow()): Promise<RoomFill> {
  return db.transaction(async (tx) => {
    const { draft, league } = await lockRoom(tx, leagueId);
    const template = roomTemplateOf(league?.settings);
    if (!league || !template) return "not_room";
    const state = roomStateOf(league.settings, draft);
    if (state === "closed") return "closed";
    if (state !== "open" && state !== "full") return "scheduled";
    if (!roomFilledAt(league.settings)) {
      const seats = await tx.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId));
      if (openSeatsOf(league, seats).open > 0) {
        await endHouseVote(tx, league, "joined", nowMs);
        return "open";
      }
    }
    if (!draft || draft.status !== "scheduled") {
      console.warn(`[rooms] ${leagueId} is full with no scheduled draft to start`);
      return "no_draft";
    }
    await fillRoom(tx, league, draft, template, nowMs, roomFilledLine);
    return "filled";
  });
}

/**
 * A member leaves their seat (the leave route). A room refuses once it is full, read under its locks, so a leave
 * never slips in after the last join filled it; the seat write ends any vote on house teams (E7, beforeSeatChange).
 * Any other league just opens the seat. The refusal, or null once left.
 */
export async function leaveSeat(db: HostedDb, league: { id: string; settings: any }, franchiseId: string): Promise<string | null> {
  // A league is a room from its creation on (only the room create writes settings.room), so this read decides.
  if (!isPublicRoom(league.settings)) { await vacateSeat(db, franchiseId); return null; }
  return db.transaction(async (tx) => {
    const room = await lockRoom(tx, league.id);
    const problem = roomLeaveProblem(room.league?.settings, room.draft);
    if (problem) return problem;
    await vacateSeat(tx, franchiseId);
    return null;
  });
}

/** Why nobody takes a house team over, whichever seat write tries (the join link, a claim link, an open team's claim). */
export const HOUSE_TEAM_TAKEN = "That is a house team, so nobody can take it over.";

/** The room a team is in: its league id and settings, or null when the team's league is not a room. */
async function roomOfTeam(db: HostedDb, franchiseId: string): Promise<{ leagueId: string; settings: any } | null> {
  const [f] = await db.select({ leagueId: hostedFranchises.leagueId, settings: hostedLeagues.settings }).from(hostedFranchises)
    .innerJoin(hostedLeagues, eq(hostedLeagues.id, hostedFranchises.leagueId)).where(eq(hostedFranchises.id, franchiseId));
  return f && roomTemplateOf(f.settings) ? f : null;
}

/**
 * The seat-changing hook (E7), in the seat write's transaction and before it: a room takes its locks before the
 * team's row (lockRoom says why). A take of a house team is refused, by either record of them, and the throw undoes
 * the take. A vacate (a leave, the commissioner's unassign or Open Team) ends any vote on house teams, since the
 * members it counted changed. Any other league is a read and nothing more.
 */
export async function beforeSeatChange(db: HostedDb, franchiseId: string, change: "take" | "vacate"): Promise<void> {
  const room = await roomOfTeam(db, franchiseId);
  if (!room) return;
  const { draft, league } = await lockRoom(db, room.leagueId);
  if (!league) return;
  if (change === "take" && isHouseTeam(league.settings, franchiseId, [draft])) throw new DraftEngineError("bad_state", HOUSE_TEAM_TAKEN);
  if (change === "vacate") await endHouseVote(db, league, "left", clockNow());
}

/** The seat-taken hook: afterSeatChange for the room the team is in. Any other league is a read and nothing more. */
export async function afterSeatTaken(db: HostedDb, franchiseId: string): Promise<RoomFill> {
  const room = await roomOfTeam(db, franchiseId);
  return room ? afterSeatChange(db, room.leagueId) : "not_room";
}

/**
 * Why someone can't join this league through its invite link, as a room, or null (roomJoinProblem): closed, or full
 * with house teams by either record of them (E7). Any other league: null, with no read.
 */
export async function roomJoinProblemFor(db: HostedDb, league: { id: string; settings: any }): Promise<string | null> {
  return isPublicRoom(league.settings) ? roomJoinProblem(league.settings, await roomStartupDrafts(db, league)) : null;
}

/**
 * The open seats become house teams and the room fills (E7), on the room's locks: each team nobody manages, in draft
 * slot order, is named "House Team 1", "House Team 2" and so on and listed as a house team, in the settings and on
 * the room's draft (houseTeamsOf reads both), then the room fills the way its last join fills it (fillRoom), with its
 * own chat line. A room with no draft to schedule refuses.
 */
async function fillWithHouseTeams(tx: HostedDb, league: LeagueRow, draft: RoomDraft, template: RoomTemplate, teams: { id: string; userId: string | null }[], nowMs: number): Promise<void> {
  if (!draft || draft.status !== "scheduled") throw new DraftEngineError("bad_state", "This room has no draft to schedule yet, so its seats can't fill.");
  const open = joinableTeams(league.settings, teams, [draft]);
  const names = open.map((_, i) => houseTeamName(i + 1));
  for (const [i, t] of open.entries()) await tx.update(hostedFranchises).set({ name: names[i] }).where(and(eq(hostedFranchises.id, t.id), isNull(hostedFranchises.userId)));
  await saveDraftOptions(tx, draft.id, { houseTeams: open.map((t) => t.id) });
  const settings = withHouseTeams(withHouseVote(league.settings, null), open.map((t) => t.id));
  await fillRoom(tx, { ...league, settings }, draft, template, nowMs, (start, clock) => houseTeamsLine(names, start, clock));
}

/**
 * A room member's step in the vote on house teams (E7): ask, say yes, or withdraw their yes (houseVoteStep has the
 * rules). One transaction on the room's locks, so it never races a join or a leave. The yes that makes it every seated
 * member's turns each open seat into a house team and fills the room in that same transaction, and once that commits
 * the spawner opens the next room, as after a fill by a join. What the member sees of the vote afterwards.
 */
export async function voteHouseTeams(db: HostedDb, leagueId: string, userId: string, action: HouseVoteAction, nowMs = clockNow()): Promise<HouseVoteView> {
  const passed: boolean = await db.transaction(async (tx) => {
    const { draft, league } = await lockRoom(tx, leagueId);
    const template = roomTemplateOf(league?.settings);
    if (!league || !template) throw new DraftEngineError("not_found", "Room not found");
    const teams = await roomTeams(tx, leagueId);
    if (!teams.some((t) => t.userId === userId)) throw new DraftEngineError("bad_franchise", HOUSE_VOTE_MEMBERS_ONLY);
    const seats = roomSeatsOf(league, teams);
    const step = houseVoteStep(league.settings, draft, seats, userId, action, new Date(nowMs).toISOString());
    if (!step.ok) throw new DraftEngineError("bad_state", step.problem);
    if (step.passed) {
      await fillWithHouseTeams(tx, league, draft, template, teams, nowMs);
      return true;
    }
    if (step.changed) await tx.update(hostedLeagues).set({ settings: withHouseVote(league.settings, step.vote), updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, leagueId));
    if (step.started) await postSystemMessage(tx, leagueId, houseVoteStartedLine(teams.find((t) => t.userId === userId)?.name ?? "A member", seats.open, seats.seated.length));
    return false;
  });
  if (passed) await openNextRooms(db, "house teams filled a room");
  return houseVoteFor(db, leagueId, userId);
}

/** The vote on house teams as a room member sees it (E7). Refused for anyone not seated in the room. */
export async function houseVoteFor(db: HostedDb, leagueId: string, userId: string): Promise<HouseVoteView> {
  const league = await leagueById(db, leagueId);
  if (!league || !roomTemplateOf(league.settings)) throw new DraftEngineError("not_found", "Room not found");
  const teams = await roomTeams(db, leagueId);
  if (!teams.some((t) => t.userId === userId)) throw new DraftEngineError("bad_franchise", HOUSE_VOTE_MEMBERS_ONLY);
  const draft = (await roomDraftsOf(db, [leagueId])).get(leagueId) ?? null;
  return houseVoteView(league.settings, draft, teams, roomSeatsOf(league, teams), userId);
}

/** A room as the admin Rooms tab lists it (E2). */
export interface RoomRow {
  id: string; number: number | null; name: string; template: RoomTemplate; state: RoomState; seasonYear: number;
  /** Seats taken counts the house teams (E7) too; `house` says how many of them there are. */
  seats: number; claimed: number; open: number; house: number; inviteCode: string; createdAt: string | null; filledAt: string | null; closedAt: string | null; draftAt: string | null;
}

/** Each room's startup draft by league id, the newest per room (roomDraftOf for many rooms at once). */
async function roomDraftsOf(db: HostedDb, leagueIds: string[]): Promise<Map<string, RoomDraft>> {
  const out = new Map<string, RoomDraft>();
  if (!leagueIds.length) return out;
  const drafts = await db.select().from(hostedDrafts).where(and(inArray(hostedDrafts.leagueId, leagueIds), eq(hostedDrafts.type, "startup"))).orderBy(desc(hostedDrafts.createdAt));
  for (const d of drafts) if (!out.has(d.leagueId)) out.set(d.leagueId, d);
  return out;
}

/** Every room with its startup draft (the newest, or null), newest room first: what the Rooms tab and the room jobs read. */
async function loadRooms(db: HostedDb): Promise<{ league: LeagueRow; draft: RoomDraft | null }[]> {
  const leagues = await db.select().from(hostedLeagues)
    .where(and(sql`${hostedLeagues.settings} -> 'room' ->> 'template' is not null`, notDemo())).orderBy(desc(hostedLeagues.createdAt));
  const rooms = leagues.filter((l) => roomTemplateOf(l.settings));
  const drafts = await roomDraftsOf(db, rooms.map((l) => l.id));
  return rooms.map((league) => ({ league, draft: drafts.get(league.id) ?? null }));
}

/** Every room, newest first, with its seats, where it stands and when it drafts. */
export async function listRooms(db: HostedDb): Promise<RoomRow[]> {
  const rooms = await loadRooms(db);
  if (!rooms.length) return [];
  const ids = rooms.map((r) => r.league.id);
  const seats = await db.select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, userId: hostedFranchises.userId }).from(hostedFranchises).where(inArray(hostedFranchises.leagueId, ids));
  return rooms.map(({ league: l, draft }) => {
    const facts = roomFactsOf(l.settings, draft)!;
    const count = openSeatsOf(l, seats.filter((s) => s.leagueId === l.id), [draft]);
    return {
      id: l.id, number: leagueNumberOf(l), name: l.name, template: facts.template, state: facts.state, seasonYear: Number(l.seasonYear),
      seats: count.seats, claimed: count.claimed, open: count.open, house: houseTeamsOf(l.settings, [draft]).length, inviteCode: l.inviteCode,
      createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : null, filledAt: roomFilledAt(l.settings), closedAt: roomClosedAt(l.settings),
      draftAt: facts.draftAt,
    };
  });
}

/** The room facts the public listings send (E1), by league id, for the rooms among `leagues`. */
export async function roomFactsFor(db: HostedDb, leagues: { id: string; settings?: any }[]): Promise<Map<string, RoomFacts>> {
  const rooms = leagues.filter((l) => roomTemplateOf(l.settings));
  const drafts = await roomDraftsOf(db, rooms.map((l) => l.id));
  return new Map(rooms.map((l) => [l.id, roomFactsOf(l.settings, drafts.get(l.id))!]));
}

/**
 * Close a room before its draft (E2's Close button): it leaves every listing, nobody can join it, its scheduled draft
 * is cancelled and its chat says why. Members keep their seats until they leave, and a closed room lets them. One
 * transaction on the locked room (draft, then league, as a fill locks them), so a join filling the room at the same
 * moment either schedules first (and the close cancels that draft) or finds the room closed. Refused once the draft
 * has started; closing twice is a no-op. The fill deadline (E5) says why in its own `chatLine`, and closes only a room
 * still filling (`onlyIfOpen`): a room that filled a moment before keeps its draft and comes back not closed.
 */
export async function closeRoom(db: HostedDb, leagueId: string, actorUserId: string, nowMs = clockNow(), opts: { chatLine?: string; onlyIfOpen?: boolean; notice?: { subject: string; line: string } } = {}): Promise<{ closed: boolean; already?: boolean }> {
  return db.transaction(async (tx) => {
    const { draft, league } = await lockRoom(tx, leagueId);
    if (!league || !roomTemplateOf(league.settings)) throw new DraftEngineError("not_found", "Room not found");
    if (roomClosedAt(league.settings)) return { closed: true, already: true };
    if (opts.onlyIfOpen && roomStateOf(league.settings, draft) !== "open") return { closed: false };
    if (draft && draft.status !== "scheduled") throw new DraftEngineError("bad_state", "This room's draft has started, so it can't be closed.");
    const settings = withRoomClosed(league.settings, new Date(nowMs).toISOString());
    const line = opts.chatLine ?? ROOM_CLOSED_LINE;
    await tx.update(hostedLeagues).set({ settings, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, leagueId));
    if (draft) await cancelScheduledDraft(tx, { ...league, settings }, draft.id, actorUserId, nowMs, { chatLine: line });
    else await postSystemMessage(tx, leagueId, line);
    if (opts.notice) await notifyRoomClosedTx(tx, league, opts.notice, nowMs);
    return { closed: true };
  });
}

/** What a spawner run did (E3): the rooms it opened, and each template it could not open a room for, with why. */
export interface RoomsOpened { opened: { template: RoomTemplate; leagueId: string; name: string }[]; failed: { template: RoomTemplate; error: string }[] }

/**
 * The admin a template's rooms run under: the commissioner of its newest room. createHostedLeague checks an admin by
 * email, so a commissioner who is no longer on the admin list opens nothing.
 */
async function roomAdmin(db: HostedDb, userId: string): Promise<LeagueCreator> {
  const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  return { id: userId, email: u?.email ?? null };
}

/**
 * The spawner: keeps each template's rooms filling, two slow rooms and one
 * Express room at once. A template's newest room gives the season and the admin its rooms run under, so nothing opens
 * until an admin opens the first room of a season from the Rooms tab. Until the season's fill deadline it opens rooms
 * named "Best Ball 40 #N", N one past the highest number the template's rooms of that season use, until enough are
 * filling. One transaction under an advisory lock, so two runs at once (a fill and the job, or two fills) never open a
 * room each for one gap: the second waits, then counts what the first opened. Each template opens in its own
 * savepoint: one that fails is reported and leaves the other's rooms in place.
 */
export async function ensureOpenRooms(db: HostedDb, nowMs = clockNow()): Promise<RoomsOpened> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hosted_room_spawner'))`);
    const rooms = await loadRooms(tx);
    const out: RoomsOpened = { opened: [], failed: [] };
    for (const template of Object.keys(ROOM_TEMPLATES) as RoomTemplate[]) {
      const own = rooms.filter((r) => roomTemplateOf(r.league.settings) === template);
      const newest = own[0]?.league;
      if (!newest) continue;
      const seasonYear = Number(newest.seasonYear);
      const season = own.filter((r) => Number(r.league.seasonYear) === seasonYear);
      const need = roomsToOpen(template, season.filter((r) => roomStateOf(r.league.settings, r.draft) === "open").length, seasonYear, nowMs);
      if (!need) continue;
      const first = nextRoomNumberIn(rooms, template, seasonYear);
      try {
        out.opened.push(...await tx.transaction(async (sp) => {
          const admin = await roomAdmin(sp, newest.commissionerUserId);
          const made: RoomsOpened["opened"] = [];
          for (let i = 0; i < need; i++) {
            const name = roomName(template, first + i);
            const { league } = await createHostedLeague(sp, admin, { room: { template }, name, seasonYear });
            made.push({ template, name, leagueId: league.id });
          }
          return made;
        }));
      } catch (e: any) {
        out.failed.push({ template, error: e?.message ?? String(e) });
      }
    }
    return out;
  });
}

/** The number a template's next room of a season takes: one past the highest its rooms of that season use (E3). */
function nextRoomNumberIn(rooms: { league: LeagueRow }[], template: RoomTemplate, seasonYear: number): number {
  return nextRoomNumber(rooms.filter((r) => roomTemplateOf(r.league.settings) === template && Number(r.league.seasonYear) === seasonYear).map((r) => r.league.name));
}

/**
 * Open a room from the admin Rooms tab (E2). A room without a typed name takes its season's next "Best Ball 40 #N", the
 * name the spawner would give it, under the spawner's lock so a click and a spawner run never pick the same number.
 */
export async function openRoom(db: HostedDb, admin: LeagueCreator, body: { template?: unknown; name?: unknown; seasonYear?: unknown }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hosted_room_spawner'))`);
    const template = body.template;
    let name = String(body.name ?? "").trim() || undefined;
    if (!name && isRoomTemplate(template)) {
      const seasonYear = Number(body.seasonYear) || defaultSeasonYear(planToday());
      name = roomName(template, nextRoomNumberIn(await loadRooms(tx), template, seasonYear));
    }
    return createHostedLeague(tx, admin, { room: { template }, name, seasonYear: body.seasonYear });
  });
}

/** One log line for a spawner run. */
export const roomsOpenedText = (r: RoomsOpened): string =>
  `${r.opened.length ? `opened ${r.opened.map((o) => o.name).join(", ")}` : "no room to open"}${r.failed.map((f) => `; ${f.template} failed: ${f.error}`).join("")}`;

/** Once a room's fill is committed, open the room that replaces it (E3). It never throws; the spawner job catches up after a failure. */
async function openNextRooms(db: HostedDb, why: string): Promise<void> {
  try {
    const r = await ensureOpenRooms(db);
    console.log(`[rooms] ${why}: ${roomsOpenedText(r)}`);
  } catch (e) {
    console.error("[rooms] opening the next room failed; the spawner job will catch up:", e);
  }
}

/** The seat-saved hook (E3): once the seat that filled a room is committed, open the room that replaces it. */
export async function afterSeatSaved(db: HostedDb, _franchiseId: string, fill: unknown): Promise<void> {
  if (fill === "filled") await openNextRooms(db, "a room filled");
}

/** What a backstop run did (D4): rooms warned, rooms put on auto-draft, teams switched on, and rooms that failed. */
export interface RoomBackstopRun { warned: number; autodrafted: number; teams: number; failed: { leagueId: string; error: string }[] }

/**
 * Marks a room's startup draft with `key` and posts its line in league chat, once: under the room's locks, while the
 * draft is the one read and its status is one of `statuses`, and only when the mark is not there yet. `lineFor` gets
 * the draft as read under the locks. True when it marked it now.
 */
async function markRoomDraft(db: HostedDb, leagueId: string, draftId: string, key: "backstopWarnedAt" | "backstopAt", statuses: string[], lineFor: (draft: RoomDraft) => string, nowMs: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { draft } = await lockRoom(tx, leagueId);
    if (!draft || draft.id !== draftId || !statuses.includes(draft.status) || draftOptionsOf(draft)[key]) return false;
    const at = new Date(nowMs).toISOString();
    await saveDraftOptions(tx, draft.id, key === "backstopAt" ? { backstopAt: at } : { backstopWarnedAt: at });
    await postSystemMessage(tx, leagueId, lineFor(draft));
    return true;
  });
}

/**
 * The Opening Day backstop (Best Ball 40 plan D4): five days before Opening Day, a room whose draft is scheduled or
 * under way gets one league chat line; from noon Eastern the day before Opening Day, every team in a room still
 * drafting (active or paused) goes on auto-draft, so the clock worker makes the rest of the picks a few seconds apart
 * (AUTO_DRAFT_MS), and nobody can switch it off. A paused draft's line says the picks speed up once it resumes. Each
 * step is marked on the draft's options in the transaction that posts its line, so each line goes out once; a rerun
 * only switches on teams still off and pulls in a pick left on a long clock. Rooms only.
 */
export async function runRoomBackstop(db: HostedDb, nowMs = clockNow()): Promise<RoomBackstopRun> {
  const out: RoomBackstopRun = { warned: 0, autodrafted: 0, teams: 0, failed: [] };
  for (const { league, draft } of await loadRooms(db)) {
    const backstop = roomBackstopOf(league.settings, Number(league.seasonYear));
    const step = roomBackstopStep(roomStateOf(league.settings, draft), backstop, nowMs);
    if (!step || !draft) continue;
    try {
      if (step === "warn") {
        if (await markRoomDraft(db, league.id, draft.id, "backstopWarnedAt", ["scheduled", "active", "paused"], () => roomBackstopWarningLine(backstop), nowMs)) out.warned++;
        continue;
      }
      if (await markRoomDraft(db, league.id, draft.id, "backstopAt", ["active", "paused"], (d) => roomBackstopLine(backstop, d.status === "paused"), nowMs)) out.autodrafted++;
      out.teams += await autodraftEveryTeam(db, draft.id, nowMs);
    } catch (e: any) {
      out.failed.push({ leagueId: league.id, error: e?.message ?? String(e) });
    }
  }
  return out;
}

/** What a fill-deadline run did (E5): rooms closed, and rooms that failed. */
export interface RoomDeadlineRun { closed: number; failed: { leagueId: string; error: string }[] }

/**
 * The fill deadline: from March 13 of a room's season on the Eastern date, every
 * room still filling closes through closeRoom, as its commissioner: its draft is cancelled and one league chat line
 * says it did not fill by the deadline. A room that is full, scheduled or further along is left alone, read again
 * under the room's locks, and a closed room is never closed twice. Rooms only.
 */
export async function closeUnfilledRooms(db: HostedDb, nowMs = clockNow()): Promise<RoomDeadlineRun> {
  const out: RoomDeadlineRun = { closed: 0, failed: [] };
  for (const { league, draft } of await loadRooms(db)) {
    const seasonYear = Number(league.seasonYear);
    if (roomStateOf(league.settings, draft) !== "open" || !roomFillDeadlinePassed(seasonYear, nowMs)) continue;
    try {
      const r = await closeRoom(db, league.id, league.commissionerUserId, nowMs, { chatLine: roomUnfilledLine(seasonYear), onlyIfOpen: true, notice: roomUnfilledNotice(league.name, seasonYear) });
      if (r.closed && !r.already) out.closed++;
    } catch (e: any) {
      out.failed.push({ leagueId: league.id, error: e?.message ?? String(e) });
    }
  }
  return out;
}
