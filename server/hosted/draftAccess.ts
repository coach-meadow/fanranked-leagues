/**
 * Admin draft room access: the site admin can open the draft
 * room of any hosted league.
 *
 * - Spectator by default. An admin (ADMIN_EMAILS, the list requireAdmin reads)
 *   who is not a member of the league reads the room (detail, pool, events,
 *   chat, grades, export, stream) with no team: no pick, no queue, no chat
 *   line. Every write still needs real membership, or admin view-as in
 *   commissioner mode (viewAs.ts), which gives full commissioner powers.
 * - `draftAdminContext` (mounted on /api/hosted/drafts in routes/index.ts)
 *   notes that the caller is an admin in AsyncLocalStorage, so the route's
 *   loadDraftMembership(draftId, userId), which only sees a user id, can tell.
 *   The same trick as viewAs.ts and actingFranchise.ts.
 * - The draft stream is opened by EventSource, which sends neither the bearer
 *   nor the view-as header. The ticket route signs the admin context into the
 *   ticket (`va`: "admin" | "commissioner" | a franchise id, liveToken.ts), and
 *   the stream runs its membership check inside that context.
 * - `canBypassDraftRoomGate` is the one answer to "may this caller open the
 *   room before it opens": commissioner, co-commissioner, admin view-as
 *   commissioner, or an admin. The Playoff League Prep gate (423
 *   draft_room_closed until an hour before the start) should call it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { isAdminEmail, actsAsCommissioner, type ViewAsInfo } from "./viewAs";
import { currentRequestedFranchiseId, draftActingFranchise } from "./actingFranchise";
import { ownerForPick } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { currentLotOf } from "./auctionEngine";
import { loadMembership } from "./membership";
import { draftById } from "./rows";

/** How an admin is in the room: watching, or standing in via view-as. Null for everyone else. */
export type AdminDraftView = "spectator" | "commissioner" | "manager";

interface DraftAdminCtx { adminUserId: string }
const store = new AsyncLocalStorage<DraftAdminCtx | null>();

/** The admin the current request belongs to, when the caller is one. */
export const currentDraftAdmin = (): DraftAdminCtx | null => store.getStore() ?? null;

/** Run fn with the caller marked as an admin (the stream after a signed ticket, tests). */
export const withDraftAdmin = <R>(adminUserId: string, fn: () => R): R => store.run({ adminUserId }, fn);

/** True when userId is the admin this request was verified for. */
export const isDraftAdmin = (userId: string | null | undefined): boolean =>
  !!userId && currentDraftAdmin()?.adminUserId === userId;

export interface DraftAdminContextOptions {
  /** Who is asking when req.user is not set yet (routes/index.ts passes auth's userFromRequest). */
  resolveUser?: (req: any) => Promise<{ id: string; email?: string | null } | null>;
  /** Admin check; defaults to the ADMIN_EMAILS list. */
  isAdmin?: (user: { id: string; email?: string | null }) => boolean;
}

/** Express middleware for /api/hosted/drafts: marks a verified admin caller for the membership helper. */
export function draftAdminContext(opts: DraftAdminContextOptions = {}) {
  const isAdmin = opts.isAdmin ?? ((u) => isAdminEmail(u.email ?? null));
  return async (req: any, _res: any, next: any) => {
    let user: { id: string; email?: string | null } | null = req.user ?? null;
    if (!user && opts.resolveUser) {
      try { user = await opts.resolveUser(req); } catch { user = null; }
    }
    if (!user?.id || !isAdmin(user)) return next();
    return store.run({ adminUserId: user.id }, () => next());
  };
}

interface GateLeague { id: string; commissionerUserId: string; settings?: any }

/**
 * May this caller open the draft room even while it is closed to managers?
 * Commissioner, co-commissioner, the admin in view-as commissioner mode, or
 * any admin. `user.email` is checked when given; otherwise the request's
 * admin context (draftAdminContext) answers.
 */
export function canBypassDraftRoomGate(
  user: { id: string; email?: string | null } | null | undefined,
  dm: { league: GateLeague; isCommissioner?: boolean },
): boolean {
  if (!user?.id) return false;
  if (dm.isCommissioner) return true;
  const co: string[] = Array.isArray(dm.league.settings?.commissioners?.co) ? dm.league.settings.commissioners.co : [];
  if (co.includes(user.id)) return true;
  if (actsAsCommissioner(dm.league, user.id)) return true;
  return isAdminEmail(user.email ?? null) || isDraftAdmin(user.id);
}

/**
 * The membership an admin who is not in the league gets in the draft room: a
 * member for reads, with no team and no commissioner powers. Null when the
 * caller is a member already or is not an admin. `email` answers the admin check
 * on a route without the draft routes' admin context (the league player card's reads).
 */
export function adminSpectatorMembership<M extends { league: GateLeague; isMember: boolean; isCommissioner: boolean; mine: unknown; owned: unknown[] }>(
  m: M, userId: string, email?: string | null,
): (M & { adminView: AdminDraftView }) | null {
  if (m.isMember || !canBypassDraftRoomGate({ id: userId, email }, m)) return null;
  return { ...m, isMember: true, isCommissioner: false, mine: null, owned: [], adminView: "spectator" };
}

/** The admin view of a membership that came through view-as, else null. */
export const adminViewOf = (viewAs: ViewAsInfo | null | undefined): AdminDraftView | null =>
  viewAs ? (viewAs.mode === "commissioner" ? "commissioner" : "manager") : null;

/** What the stream ticket carries for this membership: "admin", "commissioner", a franchise id, or nothing. */
export function draftTicketClaim(dm: { adminView?: AdminDraftView | null; viewAs?: ViewAsInfo | null }): string | null {
  if (dm.viewAs?.mode === "commissioner") return "commissioner";
  if (dm.viewAs?.mode === "manager") return dm.viewAs.franchiseId ?? "admin";
  return dm.adminView === "spectator" ? "admin" : null;
}

/**
 * A draft and the caller's place in its league (moved from hosted.routes.ts for the app's room read, Nov 6 2026);
 * null when either is missing. An admin outside the league reads as a spectator with no team. Multiple teams per
 * manager: the room's switcher names the team (x-franchise-id, validated against the draft's league);
 * turn actions go to the user's team on the clock; with no team named, the team on the clock acts, else the first team.
 */
export async function loadDraftRoomMembership(db: HostedDb, draftId: string, userId: string, opts: { turn?: boolean } = {}) {
  const draft = await draftById(db, draftId);
  if (!draft) return null;
  const loaded = await loadMembership(db, draft.leagueId, userId);
  if (!loaded) return null;
  const m = adminSpectatorMembership(loaded, userId) ?? { ...loaded, adminView: adminViewOf(loaded.viewAs) as AdminDraftView | null };
  if (m.owned.length > 1) {
    const lot = draft.status === "active" ? await currentLotOf(db, draft.id) : null;
    const onClock = draft.status !== "active" ? null
      : lot?.state === "nominating" ? lot.nominator ?? null // auction: the team on the nomination turn
      : draft.currentPickNo
        ? (await ownerForPick(db as any, draft, Number(draft.currentPickNo)).catch(() => null))?.franchiseId ?? null
        : null;
    const { mine } = draftActingFranchise(m.franchises, userId, currentRequestedFranchiseId(), onClock, opts.turn === true);
    if (mine) return { draft, ...m, mine };
  }
  return { draft, ...m };
}

/**
 * The stream's membership check for a ticket that carries an admin claim: the
 * claim was signed for an admin by the ticket route, so the check runs as that
 * admin (a read-only spectator unless the admin is in the league).
 */
export function streamMembership<R>(load: (draftId: string, userId: string) => Promise<R>) {
  return (draftId: string, userId: string, claim?: { va?: string }): Promise<R> =>
    claim?.va ? withDraftAdmin(userId, () => load(draftId, userId)) : load(draftId, userId);
}

/**
 * An admin's write in a league's draft (view-as commissioner): Best effort.
 */
export async function auditAdminDraftWrite(db: HostedDb, dm: { league: { id: string }; draft: { id: string }; adminView?: AdminDraftView | null }, actorUserId: string, action: string, payload: Record<string, unknown> = {}) {
  if (!dm.adminView) return;
  try {
    await (db as any).insert(hostedLeagueAudit).values({
      leagueId: dm.league.id, actorUserId, action: "admin_draft_action",
      payload: { draftId: dm.draft.id, action, adminView: dm.adminView, ...payload },
    });
  } catch (e) {
    console.warn("[hosted] admin draft audit failed:", (e as any)?.message ?? e);
  }
}
