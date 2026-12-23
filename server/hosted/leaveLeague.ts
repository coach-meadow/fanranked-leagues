/**
 * A manager leaves a hosted league on their own (usability plan piece 6): the seat opens, the team and its roster stay,
 * and the commissioner hands the league over first. The website's POST /api/hosted/leagues/:id/fun/leave and the app's
 * POST /api/app/v1/leagues/:id/leave both run leaveLeague, so the rule, the room check, the commissioner log row and
 * the league chat line are one. The rule and its words are shared/hosted/leaveLeague.ts.
 *
 * Its own module: the seat write is publicRooms.ts leaveSeat (a full room refuses under its locks), and the seat
 * owner fun/gaps.ts can't import publicRooms.ts without a cycle (publicRooms -> leagueCreate -> draftSetup -> gaps).
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { leaveRefusal, leftLeagueChatLine, type LeaveRefusal, type LeaveRefusalCode } from "../../shared/hosted/leaveLeague";
import type { HostedDb } from "./core/db";
import { postSystemMessage } from "./fun/onboarding";
import { leaveSeat } from "./publicRooms";
import { leaveCoManagedTeam } from "./coManagers";
import { afterSeatLeft } from "./fun/gaps";

/** The commissioner log action a leave writes. */
export const MEMBER_LEFT = "member_left";

/** The status the website answers each refusal with: the commissioner's is a 400, a full room's a 409. */
export const leaveRefusalStatus = (code: LeaveRefusalCode): 400 | 409 => (code === "room_locked" ? 409 : 400);

/**
 * `userId` gives up `team`, their seat in `league`. The refusal (the commissioner; a full public room), or null once
 * left: the seat is open, the commissioner log has a member_left row and league chat says the team is open. The log
 * row and the chat line never fail the leave, as on the website since it shipped.
 */
export async function leaveLeague(db: HostedDb, league: { id: string; settings: any; commissionerUserId: string | null }, team: { id: string; name: string; userId?: string | null; coManagerUserIds?: readonly string[] | null }, userId: string): Promise<LeaveRefusal | null> {
  // A co-manager gives up their place on the team, never the owner's seat: the team stays as it is.
  if (await leaveCoManagedTeam(db, league, team, userId)) {
    await afterSeatLeft(db, league.id, userId, team, userId).catch((e) => console.error("[hosted] after a leave:", e));
    return null;
  }
  const refusal = leaveRefusal(league, userId);
  if (refusal) return refusal;
  const roomProblem = await leaveSeat(db, league, team.id);
  if (roomProblem) return { code: "room_locked", message: roomProblem };
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: userId, action: MEMBER_LEFT, payload: { franchiseId: team.id, name: team.name } }).catch(() => {});
  await postSystemMessage(db, league.id, leftLeagueChatLine(team.name)).catch(() => {});
  // Someone who runs no other team here stops being a co-commissioner and leaves the Discord roles.
  await afterSeatLeft(db, league.id, userId, team, userId).catch((e) => console.error("[hosted] after a leave:", e));
  return null;
}

/**
 * Whether `userId` left `franchiseId` in the last `withinMs`, by the log row a leave writes (on the database's clock,
 * as the row's own time is). The app reads it so a retry of a leave already done answers that, not a refusal.
 */
export async function leftRecently(db: HostedDb, leagueId: string, userId: string, franchiseId: string, withinMs: number): Promise<boolean> {
  const [row] = await (db as any).select({ id: hostedLeagueAudit.id }).from(hostedLeagueAudit).where(and(
    eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.actorUserId, userId), inArray(hostedLeagueAudit.action, [MEMBER_LEFT, "co_manager_left"]),
    sql`${hostedLeagueAudit.payload}->>'franchiseId' = ${franchiseId}`,
    gte(hostedLeagueAudit.createdAt, sql`now() - (${Math.max(0, Math.round(withinMs))} * interval '1 millisecond')`),
  )).limit(1);
  return !!row;
}
