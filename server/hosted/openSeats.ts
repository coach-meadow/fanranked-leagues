/**
 * Open seats: one count for the Host page's Looking for Managers
 * list, the public league page and the marketplace, read off the same rule the
 * join route seats by (isOpenFranchise and joinableTeams, shared/hosted/join.ts).
 *
 * A draft league (dynasty, Playoff Draft, Long Ball) seats a joiner only on a
 * team that already exists and has no manager, orphaned or never claimed; a
 * team count above the team rows is not a seat anyone can take. A pick league
 * (One and Done, October Box) makes a team on join, up to membership.maxMembers.
 */
import crypto from "crypto";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { users } from "../../shared/models/auth";
import { joinableTeams, removedByCommissioner, SEAT_LOG_ACTIONS } from "../../shared/hosted/join";
import type { RoomDraftOptions } from "../../shared/hosted/publicRooms";
import type { HostedDb } from "./core/db";
import { isDraftKind } from "./fun/kinds";
import { clearTeamManagers, managedTeamsWhere } from "./teamManagers";

export interface SeatCount { seats: number; claimed: number; open: number }

/**
 * A public room's house teams (E7) are taken seats: never open, so a room they fill counts as full. `drafts`: the
 * room's startup draft, when the caller has it, for its copy of the house teams.
 */
export function openSeatsOf(league: { kind?: string | null; settings?: any }, franchises: { id: string; userId: string | null }[], drafts: readonly RoomDraftOptions[] = []): SeatCount {
  if (isDraftKind(league.kind ?? "dynasty")) {
    const open = joinableTeams(league.settings, franchises, drafts).length;
    return { seats: franchises.length, claimed: franchises.length - open, open };
  }
  const cap = Number(league.settings?.membership?.maxMembers ?? 500);
  return { seats: cap, claimed: franchises.length, open: Math.max(0, cap - franchises.length) };
}

/**
 * Seat writes (Best Ball 40 plan R2, Oct 15 2026): the one place that sets or clears who manages an existing team.
 * The join link, the claim link, an open team's claim, the commissioner's assign and unassign, opening a team and
 * leaving a league all write through these two, so a rule about seats (public rooms filling, for one) is added here. A new team made with its manager (a pick league's
 * join, a new or renewed league, an import) is a team created, not a seat taken, and stays with its creator.
 */

/** What runs before every seat taken or vacated, in the seat write's own transaction: a public room taking its locks (E7). */
type SeatChanging = (db: HostedDb, franchiseId: string, change: "take" | "vacate") => Promise<unknown>;
let seatChangingHook: SeatChanging | null = null;
/**
 * Registers what runs before every seat taken or vacated; hosted.routes.ts registers the public rooms' (E7). It runs
 * in the seat write's transaction, before the write, so a room locks its draft and its league before the team's row:
 * the one lock order every room path takes (lockRoom, server/hosted/publicRooms.ts). A throw refuses the write.
 */
export function setSeatChanging(fn: SeatChanging | null): void { seatChangingHook = fn; }

/** What runs after every seat taken: a public room filling (D3). */
type SeatTaken = (db: HostedDb, franchiseId: string) => Promise<unknown>;
let seatTakenHook: SeatTaken | null = null;
/**
 * Registers what runs after every seat taken; hosted.routes.ts registers the public rooms' fill (D3). A hook rather
 * than an import: a room's fill schedules its draft through modules that already depend on this one.
 */
export function setSeatTaken(fn: SeatTaken | null): void { seatTakenHook = fn; }

/** What runs once a taken seat is saved, with what the seat-taken hook returned: a full room opening the next one (E3). */
type SeatSaved = (db: HostedDb, franchiseId: string, taken: unknown) => Promise<unknown>;
let seatSavedHook: SeatSaved | null = null;
/**
 * Registers what runs after the seat's transaction commits; hosted.routes.ts registers the rooms' spawner (E3). It
 * never fails the seat: a failure is logged and the seat stays taken.
 */
export function setSeatSaved(fn: SeatSaved | null): void { seatSavedHook = fn; }

/**
 * Seats `userId` on a team nobody manages, renaming it when `name` is given. False when someone took it first: the
 * write is guarded on the empty seat, so two people racing for one team never both get it. The seat-changing hook runs
 * first and the seat-taken hook after, both in the same transaction: a room that fails to fill gives the seat back and
 * the take fails, so nothing is left full with no draft, and the joiner's retry fills it. The seat-saved hook runs once
 * the seat is committed; what it does (opening the next room) is never a reason the take fails.
 *
 * `onlyTeam`: the person may run no other team in the league. It is checked again inside the
 * seat's transaction under lockMemberSeats, so two of their requests at once (two tabs, two links) never both seat
 * them; the error it makes is thrown and nothing is written. The callers' own earlier check gives the usual answer.
 */
export async function takeSeat(db: HostedDb, seat: { franchiseId: string; userId: string; name?: string; onlyTeam?: () => Error }): Promise<boolean> {
  const set = seat.name === undefined ? { userId: seat.userId } : { userId: seat.userId, name: seat.name };
  let during: unknown;
  const before = seatChangingHook;
  const took: boolean = await db.transaction(async (tx) => {
    if (before) await before(tx, seat.franchiseId, "take");
    if (seat.onlyTeam) {
      const [f] = await tx.select({ leagueId: hostedFranchises.leagueId }).from(hostedFranchises).where(eq(hostedFranchises.id, seat.franchiseId));
      if (f && (await runsAnotherTeam(tx, f.leagueId, seat.userId, seat.franchiseId))) throw seat.onlyTeam();
    }
    const taken = await tx.update(hostedFranchises).set(set)
      .where(and(eq(hostedFranchises.id, seat.franchiseId), isNull(hostedFranchises.userId))).returning({ id: hostedFranchises.id });
    if (!taken.length) return false;
    if (seatTakenHook) during = await seatTakenHook(tx, seat.franchiseId);
    return true;
  });
  const saved = seatSavedHook;
  if (took && saved) await Promise.resolve().then(() => saved(db, seat.franchiseId, during)).catch((e) => console.error(`[seats] after the seat on ${seat.franchiseId} was taken:`, e));
  return took;
}

/**
 * One person's seat writes in one league, one at a time: a lock on the league and the person that lasts
 * until the caller's transaction ends. Taken before any team row, so it never waits on a lock it already blocks.
 */
export async function lockMemberSeats(tx: HostedDb, leagueId: string, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`seat:${leagueId}`}), hashtext(${String(userId)}))`);
}

/**
 * Whether `userId` runs a team in `leagueId` other than `exceptFranchiseId`, as its owner or a co-manager, read under
 * lockMemberSeats in the caller's transaction.
 */
export async function runsAnotherTeam(tx: HostedDb, leagueId: string, userId: string, exceptFranchiseId: string): Promise<boolean> {
  await lockMemberSeats(tx, leagueId, userId);
  const rows = await tx.select({ id: hostedFranchises.id }).from(hostedFranchises)
    .where(and(eq(hostedFranchises.leagueId, leagueId), await managedTeamsWhere(tx, userId), ne(hostedFranchises.id, exceptFranchiseId))).limit(1);
  return rows.length > 0;
}

/** A fresh claim token: twelve lower-case letters and digits, the shape a new team's has (leagueSetup.ts). */
export const newClaimToken = (): string => crypto.randomBytes(12).toString("base64url").replace(/[-_]/g, "").slice(0, 12).toLowerCase();

/**
 * Leaves a team with no manager. The seat-changing hook runs first, in the same transaction. The team's claim link
 * changes too: a removed manager's copy, or one sent earlier, no longer takes the team back,
 * and the commissioner sends the new one from Members or the invite sheet. The team's co-managers and
 * its co-manager link go too: the next manager starts with the team to themselves. So do the
 * moves the old manager left pending: claims, queued moves, open offers it sent and its
 * acceptances on other offers (transactionEngine.ts clearVacatedTeamMoves; imported when used, as that module reaches
 * this one through fun/gaps).
 */
export async function vacateSeat(db: HostedDb, franchiseId: string): Promise<void> {
  const before = seatChangingHook;
  const vacate = async (x: HostedDb) => {
    await x.update(hostedFranchises).set({ userId: null, claimToken: newClaimToken() }).where(eq(hostedFranchises.id, franchiseId));
    await clearTeamManagers(x, franchiseId);
    const { clearVacatedTeamMoves } = await import("./transactionEngine");
    await clearVacatedTeamMoves(x, franchiseId);
  };
  if (!before) { await vacate(db); return; }
  await db.transaction(async (tx) => {
    await before(tx, franchiseId, "vacate");
    await vacate(tx);
  });
}

/**
 * Hands a team from its owner to one of its co-managers (co-managers, Nov 16 2026: server/hosted/coManagers.ts
 * handOverTeam runs it in its own transaction, beside swapping the two people's places). False when `fromUserId` no
 * longer owns the team. No seat hook: the seat stays taken, only who owns it changes.
 */
export async function handOverSeat(tx: HostedDb, franchiseId: string, fromUserId: string, toUserId: string): Promise<boolean> {
  const moved = await tx.update(hostedFranchises).set({ userId: toUserId })
    .where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.userId, fromUserId))).returning({ id: hostedFranchises.id });
  return moved.length > 0;
}

/**
 * A football public room's seat (spec 6.2, RM2): the rooms matcher seats and frees drafters itself, inside its own
 * transaction under the fb_room_matcher lock (server/hosted/fb/rooms.ts). No seat hook runs: the hooks are what refuse
 * every other path into a room seat (fbBeforeSeatChange), and a room's start is decided by the matcher, not on fill.
 * False when someone took the seat first.
 */
export async function takeRoomSeat(tx: HostedDb, franchiseId: string, userId: string, at: Date): Promise<boolean> {
  // hosted_franchises has no updated_at column, so Drizzle leaves `updatedAt` out of the statement (here and in
  // vacateRoomSeat). The cast keeps the object as it was; taking the key out is a change for its own PR.
  const taken = await tx.update(hostedFranchises).set({ userId, updatedAt: at } as { userId: string })
    .where(and(eq(hostedFranchises.id, franchiseId), isNull(hostedFranchises.userId))).returning({ id: hostedFranchises.id });
  return taken.length > 0;
}

/**
 * Frees a football public room's seat, in the matcher's transaction; see takeRoomSeat. The seat's co-managers and its
 * co-manager link go with the drafter, as vacateSeat's do: the next drafter the
 * matcher seats starts with the team to themselves.
 */
export async function vacateRoomSeat(tx: HostedDb, franchiseId: string, at: Date): Promise<void> {
  await tx.update(hostedFranchises).set({ userId: null, updatedAt: at } as { userId: null }).where(eq(hostedFranchises.id, franchiseId));
  await clearTeamManagers(tx, franchiseId);
}

/**
 * Whether the commissioner took this person off a team here and has not let them back in since. The invite link and Take Over refuse them, as
 * the claim link already does by changing with every seat vacated (IJ2). A claim link the commissioner sends, the
 * commissioner's assign, or a fresh emailed invite brings them back. Read from the league's log; no new column.
 */
export async function removedFromLeague(db: HostedDb, leagueId: string, userId: string): Promise<boolean> {
  const rows = await db.select({ action: hostedLeagueAudit.action, actorUserId: hostedLeagueAudit.actorUserId, payload: hostedLeagueAudit.payload, at: hostedLeagueAudit.createdAt })
    .from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, leagueId), inArray(hostedLeagueAudit.action, [...SEAT_LOG_ACTIONS])));
  if (!removedByCommissioner(rows, userId, null)) return false;
  const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).catch(() => [null]);
  return removedByCommissioner(rows, userId, u?.email ?? null);
}
