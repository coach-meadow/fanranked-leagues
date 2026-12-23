/**
 * Draft room event patching (draft room overhaul #8, Nov 2 2026). A live room used to refetch the whole draft detail
 * on every stream event and the pool on every pick, so a 12-team room on the two-second auto-draft clock had twelve
 * clients pulling both every two seconds. The pick events now carry the selection row, and a room applies the events
 * of a plain pick (pick_made, clock_started, undo) to its cached detail and pool the way the next GET would return
 * them. Everything else refetches, as before: seats, settings, order, keepers, the start and the finish, pauses,
 * resumes, Set Clock, auto-draft switches, passes, reassigned picks, pick trades and any type this file does not name.
 *
 * Pure: plain data in, plain data out. The room's cache sync (client/src/pages/hosted/fun/draftCacheSync.ts) runs it,
 * and server/hosted/draftEventPatch.test.ts replays engine runs through it against fresh reads of the same rows.
 *
 * Every answer is either the detail after the event or a reason to refetch: an event from before this change (no
 * selection row), a pick slot already holding someone else, a pick on a team the room does not have as its owner (a
 * trade the room has not heard of), a draft that is not active in the room's copy. When in doubt, refetch.
 */
import { CHAT_HIDDEN_EVENT, CHAT_REMOVED_EVENT } from "./chatSafety";
import { franchiseForDraftPick, isOfflineDraft } from "./draftMath";

export interface DraftEvent { seq: number; type: string; payload?: any }

/** pick_made's payload: the selection row as the draft detail lists it (`id`, `madeByUserId` and `createdAt` since Nov 2 2026). */
export interface PickMadePayload {
  pickNo: number; round: number; slotInRound: number; franchiseId: string; playerId: string; madeBy: string;
  id: string; madeByUserId: string | null; createdAt: string;
}

/** A selection row as GET /api/hosted/drafts/:id sends it (every column of hosted_draft_selections). */
export interface DetailSelection {
  id: string; draftId: string; pickNo: number; round: number; slotInRound: number; franchiseId: string; playerId: string;
  madeBy: string; madeByUserId: string | null; createdAt: string;
}

const isoOf = (v: Date | string): string => (v instanceof Date ? v.toISOString() : String(v));

/** The pick_made payload for a selection row the engine just wrote. */
export function pickMadePayload(row: { id: string; pickNo: number; round: number; slotInRound: number; franchiseId: string; playerId: string; madeBy: string; madeByUserId?: string | null; createdAt: Date | string }): PickMadePayload {
  return {
    pickNo: Number(row.pickNo), round: Number(row.round), slotInRound: Number(row.slotInRound), franchiseId: row.franchiseId, playerId: row.playerId, madeBy: row.madeBy,
    id: row.id, madeByUserId: row.madeByUserId ?? null, createdAt: isoOf(row.createdAt),
  };
}

/** The detail fields a patch reads or writes; the rest of the detail rides along untouched. */
export interface PatchableDetail {
  /** The last event the server had when it read this detail (GET /api/hosted/drafts/:id, Nov 2 2026). */
  eventSeq?: number | null;
  draft: { id: string; status: string; mode?: string | null; currentPickNo: number | null; currentPickDeadline: string | null; draftOrder: unknown; thirdRoundReversal?: boolean | null; poolFilter?: unknown };
  selections: readonly { id?: string; pickNo: number; playerId: string }[];
  onClockFranchiseId: string | null;
  myFranchiseIds?: readonly string[];
  pickOwners?: Readonly<Record<number, { franchiseId: string }>>;
  pickRows?: Readonly<Record<number, { used: boolean }>>;
  playersById?: Readonly<Record<string, unknown>>;
  auction?: unknown;
}

/**
 * A drafted player as the detail's playersById lists him (the players table's columns). `club`: where a player no MLB
 * club holds plays, as his pool row and the detail both send it (clubLabel); absent for everyone else.
 */
export interface PlayerInfo { name: string | null; team: string | null; positions: string[] | null; club?: string | null }
/**
 * The room's word on a drafted player, from the pool rows it has seen: his name, team and positions; `false` when the
 * pool lists him with no players row (his name is his id), so the detail lists nothing for him either; undefined when
 * the room has never seen him.
 */
export type PlayerLookup = (playerId: string) => PlayerInfo | false | undefined;

export type PatchResult<T> = { ok: true; detail: T } | { ok: false; reason: string };

/** Events that change nothing the detail holds; the room keeps its chat and reactions from them on its own. */
export const DETAIL_SILENT_EVENTS: ReadonlySet<string> = new Set(["chat", "reaction", CHAT_HIDDEN_EVENT, CHAT_REMOVED_EVENT]);
/** The events of a plain pick, applied in place. Every other type refetches the detail. */
export const PATCHED_EVENTS: ReadonlySet<string> = new Set(["pick_made", "clock_started", "undo"]);

/**
 * Why a room's detail can never be patched, or null when it can: an auction (lots, books and bids change with every
 * event), an offline draft (picks land in any slot), a manager with several teams (the team the detail acts as follows
 * the clock), or a server too old to say where its read sits in the event log.
 */
export function roomPatchBlock(detail: PatchableDetail | null | undefined): string | null {
  if (!detail?.draft) return "the detail has not loaded";
  if (typeof detail.eventSeq !== "number") return "the detail has no event number";
  if (detail.auction) return "an auction";
  if (isOfflineDraft(detail.draft)) return "an offline draft";
  if ((detail.myFranchiseIds?.length ?? 0) > 1) return "a manager with several teams";
  return null;
}

const ok = <T>(detail: T): PatchResult<T> => ({ ok: true, detail });
const no = <T>(reason: string): PatchResult<T> => ({ ok: false, reason });
const isPickNo = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;
const isText = (s: unknown): s is string => typeof s === "string" && s.length > 0;

/** The detail after one event, applied on top of the event before it; or why the room should refetch instead. */
export function applyDraftEvent<T extends PatchableDetail>(detail: T, e: DraftEvent, lookup: PlayerLookup): PatchResult<T> {
  if (DETAIL_SILENT_EVENTS.has(e.type)) return ok(detail);
  if (!PATCHED_EVENTS.has(e.type)) return no(`${e.type} changes more than a pick`);
  if (detail.draft?.status !== "active") return no(`the room has the draft ${detail.draft?.status ?? "unloaded"}`);
  const p = e.payload ?? {};
  if (e.type === "pick_made") return pickMade(detail, p, lookup);
  if (e.type === "clock_started") return clockStarted(detail, p);
  return undo(detail, p);
}

function pickMade<T extends PatchableDetail>(detail: T, p: any, lookup: PlayerLookup): PatchResult<T> {
  if (!isPickNo(p.pickNo) || !isPickNo(p.round) || !isPickNo(p.slotInRound) || !isText(p.franchiseId) || !isText(p.playerId) || !isText(p.madeBy) || !isText(p.id) || !isText(p.createdAt)) {
    return no("a pick event without its selection row");
  }
  const held = detail.selections.find((s) => s.pickNo === p.pickNo);
  if (held) return held.id === p.id ? ok(detail) : no(`pick ${p.pickNo} already holds another selection`);
  let playersById = detail.playersById ?? {};
  if (!(p.playerId in playersById)) {
    const info = lookup(p.playerId);
    if (info === undefined) return no(`the room has no name for ${p.playerId}`);
    if (info) playersById = { ...playersById, [p.playerId]: { id: p.playerId, name: info.name, team: info.team, positions: info.positions, ...(info.club ? { club: info.club } : {}) } };
  }
  const row: DetailSelection = {
    id: p.id, draftId: detail.draft.id, pickNo: p.pickNo, round: p.round, slotInRound: p.slotInRound, franchiseId: p.franchiseId,
    playerId: p.playerId, madeBy: p.madeBy, madeByUserId: p.madeByUserId ?? null, createdAt: p.createdAt,
  };
  // The detail lists selections by pick number.
  const selections = [...detail.selections];
  const at = selections.findIndex((s) => s.pickNo > p.pickNo);
  selections.splice(at < 0 ? selections.length : at, 0, row);
  // The engine stamps the season's pick row spent when the pick is made (markPickUsed).
  const pr = detail.pickRows?.[p.pickNo];
  const pickRows = pr && !pr.used ? { ...detail.pickRows, [p.pickNo]: { ...pr, used: true } } : detail.pickRows;
  return ok({ ...detail, selections, playersById, ...(pickRows !== detail.pickRows ? { pickRows } : {}) } as T);
}

function clockStarted<T extends PatchableDetail>(detail: T, p: any): PatchResult<T> {
  if (!isPickNo(p.pickNo) || !isText(p.franchiseId) || !isText(p.deadline)) return no("a clock event without its pick");
  // The pick's owner as the room has it: a team the room does not expect means a trade it has not heard of.
  const owner = detail.pickOwners?.[p.pickNo]?.franchiseId ?? franchiseForDraftPick(p.pickNo, detail.draft);
  if (owner !== p.franchiseId) return no(`pick ${p.pickNo} came up for a team the room does not have holding it`);
  return ok({ ...detail, draft: { ...detail.draft, currentPickNo: p.pickNo, currentPickDeadline: p.deadline }, onClockFranchiseId: p.franchiseId } as T);
}

function undo<T extends PatchableDetail>(detail: T, p: any): PatchResult<T> {
  if (!isPickNo(p.pickNo) || !isText(p.playerId)) return no("an undo without its pick");
  const held = detail.selections.find((s) => s.pickNo === p.pickNo);
  if (!held) return ok(detail);
  if (held.playerId !== p.playerId || (isText(p.selectionId) && held.id !== p.selectionId)) return no(`the undone pick ${p.pickNo} is not the one the room shows`);
  const selections = detail.selections.filter((s) => s !== held);
  // The detail names the players its selections hold; the undone one goes unless another team still has him.
  let playersById = detail.playersById;
  if (playersById && p.playerId in playersById && !selections.some((s) => s.playerId === p.playerId)) {
    const { [p.playerId]: _gone, ...rest } = playersById;
    playersById = rest;
  }
  // The pick row stays spent: undo leaves it stamped (the re-made pick stamps it again).
  return ok({ ...detail, selections, playersById } as T);
}

// ── The pool ─────────────────────────────────────────────────────────────────

export interface PoolRowLike { id: string; rank?: number | null; name?: string | null; age?: number | null; adp?: number | null; onIl?: boolean; prospect?: boolean }
/** GET /api/hosted/drafts/:id/pool's body, the parts a pick changes. */
export interface PoolBody {
  players: readonly PoolRowLike[];
  takenCount?: number;
  pickedTags?: Readonly<Record<string, { onIl: boolean; prospect: boolean }>>;
  pickedRanks?: Readonly<Record<string, number>>;
  pickedAges?: Readonly<Record<string, number>>;
  pickedAdp?: Readonly<Record<string, number>>;
  minorsHidden?: number;
}
export interface PoolRoom {
  /** An outside game's pool (outsideGame.ts roomPool) numbers its rows by place among the players left; baseball's ranks
   *  hold still (draftPoolRows). */
  outside: boolean;
  /** The team the pool was read for: its own pick changes who it may still draft in an outside game. */
  myFranchiseId: string | null;
  /** Copies of each player (the detail's league.copies); unknown or more than one leaves the pool to a refetch. */
  copies: number | null;
}

/**
 * The cached pool after a pick, as GET /pool would send it now: the player's row off the list and, in baseball, his
 * board rank, age, market ADP and tags moved to the drafted maps (draftPoolRows); in an outside game the rows after his move up
 * a place. The same pool when it already reads that way; null when the room cannot be sure (refetch it).
 */
export function poolAfterPick<P extends PoolBody>(pool: P, pick: { playerId: string; franchiseId: string }, room: PoolRoom): P | null {
  const rows = pool.players;
  const at = rows.findIndex((r) => r.id === pick.playerId);
  const takenCount = typeof pool.takenCount === "number" ? { takenCount: pool.takenCount + 1 } : {};
  if (room.outside) {
    if (room.myFranchiseId != null && pick.franchiseId === room.myFranchiseId) return null;
    // That pool lists every player still on the board, so a drafted player missing from it is already off.
    if (at < 0) return pool;
    const players = [...rows.slice(0, at), ...rows.slice(at + 1).map((r) => (typeof r.rank === "number" ? { ...r, rank: r.rank - 1 } : r))];
    return { ...pool, players, ...takenCount } as P;
  }
  if (room.copies !== 1) return null;
  if (at < 0) return pool.pickedRanks?.[pick.playerId] != null ? pool : null;
  const row = rows[at];
  if (typeof row.rank !== "number") return null;
  const players = [...rows.slice(0, at), ...rows.slice(at + 1)];
  const pickedRanks = { ...pool.pickedRanks, [row.id]: row.rank };
  const pickedAges = row.age != null ? { ...pool.pickedAges, [row.id]: row.age } : pool.pickedAges;
  const pickedAdp = row.adp != null ? { ...pool.pickedAdp, [row.id]: row.adp } : pool.pickedAdp;
  const pickedTags = row.onIl || row.prospect ? { ...pool.pickedTags, [row.id]: { onIl: !!row.onIl, prospect: !!row.prospect } } : pool.pickedTags;
  return { ...pool, players, pickedRanks, ...(pickedAges ? { pickedAges } : {}), ...(pickedAdp ? { pickedAdp } : {}), ...(pickedTags ? { pickedTags } : {}), ...takenCount } as P;
}
