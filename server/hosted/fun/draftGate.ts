/**
 * The fun-league draft room gate.
 * A scheduled fun-kind draft's room and player pool open one hour before the
 * start. Before then a member's read of the room (GET /api/hosted/drafts/:id)
 * and its pool (GET /api/hosted/drafts/:id/pool) answers 423 with the open time.
 *
 * Keyed off the draft row's status and scheduledAt only, never team counts
 * (the clock worker removes open seats at the start). A draft that is active,
 * paused or complete, or has no start time, is never gated. The commissioner,
 * co-commissioners, admins and an admin viewing the league as its commissioner
 * always get in, so setup can be checked any time.
 */
import { actsAsCommissioner, isAdminEmail } from "../viewAs";
import { kindInfo } from "@shared/hosted/funRules";

/** The room opens this long before the scheduled start. */
export const ROOM_OPENS_BEFORE_MS = 60 * 60_000;

export interface GateDraft { status: string | null | undefined; scheduledAt: Date | string | null | undefined }
export interface GateLeague { id: string; kind?: string | null; commissionerUserId: string; settings: any }

const msOf = (v: Date | string | null | undefined): number | null => {
  if (v == null) return null;
  const ms = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return Number.isFinite(ms) ? ms : null;
};

/** When the room opens: the start minus one hour, only while the draft is scheduled and has a start time. Pure. */
export function draftRoomOpensAt(draft: GateDraft | null | undefined): Date | null {
  if (!draft || draft.status !== "scheduled") return null;
  const at = msOf(draft.scheduledAt);
  return at == null ? null : new Date(at - ROOM_OPENS_BEFORE_MS);
}

/** True while the room is still closed at `nowMs`. Pure. */
export function draftRoomClosed(draft: GateDraft | null | undefined, nowMs: number): boolean {
  const opens = draftRoomOpensAt(draft);
  return !!opens && nowMs < opens.getTime();
}

/**
 * Who walks past the gate: the commissioner, a co-commissioner (settings.commissioners.co), an admin email,
 * or an admin viewing this league as its commissioner. Kept as one predicate so it can be swapped later.
 */
export function canBypassDraftGate({ league, userId, email }: { league: GateLeague; userId: string | null | undefined; email?: string | null }): boolean {
  if (!userId) return isAdminEmail(email ?? null);
  if (league.commissionerUserId === userId) return true;
  const co = league.settings?.commissioners?.co;
  if (Array.isArray(co) && co.includes(userId)) return true;
  if (isAdminEmail(email ?? null)) return true;
  return actsAsCommissioner(league, userId);
}

export interface DraftGateBlock { error: "draft_room_closed"; opensAt: string; scheduledAt: string }

/** The 423 body when this caller may not read the room yet, else null. Only kinds the registry marks roomGated (the MLB fun kinds) are gated. */
export function draftGateBlock(args: { league: GateLeague; draft: GateDraft; userId: string | null | undefined; email?: string | null; nowMs: number }): DraftGateBlock | null {
  if (!kindInfo(args.league.kind)?.roomGated) return null;
  const opens = draftRoomOpensAt(args.draft);
  if (!opens || args.nowMs >= opens.getTime()) return null;
  if (canBypassDraftGate(args)) return null;
  return { error: "draft_room_closed", opensAt: opens.toISOString(), scheduledAt: new Date(msOf(args.draft.scheduledAt)!).toISOString() };
}

/**
 * What the Draft tab needs from the draft row beside the card status (meta.draft): the room's open time
 * from the server, and the line under "Draft Night" (style, format, rounds, clock, time zone, order). Pure.
 */
export function draftTabFields(row: { status: string | null; scheduledAt: Date | string | null; mode?: string | null; format?: string | null; rounds?: number | null; pickClockSeconds?: number | null; pauseStartMinutes?: number | null; pauseEndMinutes?: number | null; timezone?: string | null; draftOrder?: unknown; poolFilter?: any } | null | undefined) {
  if (!row) return {};
  const opens = draftRoomOpensAt(row);
  return {
    roomOpensAt: opens ? opens.toISOString() : null,
    mode: row.mode ?? null,
    format: row.format ?? "snake",
    order: row.poolFilter?.options?.order === "linear" ? "linear" : "snake",
    rounds: row.rounds ?? null,
    pickClockSeconds: row.pickClockSeconds ?? null,
    // The sleep window: minutes of the day in the draft's zone, both null for none.
    pauseStartMinutes: row.pauseStartMinutes ?? null,
    pauseEndMinutes: row.pauseEndMinutes ?? null,
    timezone: row.timezone ?? null,
    draftOrder: Array.isArray(row.draftOrder) ? (row.draftOrder as unknown[]).map(String) : [],
  };
}
