/**
 * One read of a whole draft room for a client that keeps no copy of its own: the phone's Draft Room. It
 * calls the engines the web room's detail route calls (GET /api/hosted/drafts/:id in hosted.routes.ts), with the same
 * read order: the caller takes the stream cursor first, so everything read here is at least that new.
 *
 * The auction read hides other teams' bids (auctionView), and the queue is only ever the viewer's own. Each pick's worth
 * in the league's pick pricing is the detail route's own read (pickValuesFor); an auction's won lots add Frank's
 * Proj $ and the surplus over the price (keeperOutlook.ts auctionSoldValues). Either one failing costs only itself.
 */
import { and, asc, eq } from "drizzle-orm";
import { hostedDraftQueues, hostedDraftSelections } from "../../shared/models/hostedLeagues";
import { auctionView, type AuctionView } from "./auctionEngine";
import type { loadDraftRoomMembership } from "./draftAccess";
import { ownerForPick, pickOwnersFor } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { managerNames } from "./managerNames";
import { pickValuesFor } from "./fun/draftGrades";
import { auctionSoldValues } from "./keeperOutlook";
import { playerRowsFor, type PlayerRow } from "./transactions";
import { withLeagueOutfield } from "./eligibility";

export type DraftRoomMembership = NonNullable<Awaited<ReturnType<typeof loadDraftRoomMembership>>>;

export interface DraftRoomSnapshot {
  dm: DraftRoomMembership;
  cursor: number;
  nowMs: number;
  selections: (typeof hostedDraftSelections.$inferSelect)[];
  queue: { queue: string[]; watchlist: string[]; autopickEnabled: boolean } | null;
  /** The pick on the clock, active or paused; null in an auction, before the start and after the end. */
  current: { pickNo: number; franchiseId: string; originalFranchiseId: string } | null;
  traded: Record<number, { franchiseId: string; originalFranchiseId: string }>;
  auction: AuctionView | null;
  players: Record<string, PlayerRow>;
  /** Each team's manager by name, as the room's In the Room list names them (managerNames.ts). */
  managers: Map<string, string | null>;
  /** Overall pick number to its worth in the league's own pick pricing; empty for a startup draft. */
  pickValues: Record<number, number>;
  /** An auction's won lots by pick number: price, Frank's Proj $ and the surplus. Empty in a snake draft. */
  sold: Map<number, { price: number; value: number | null; surplus: number | null }>;
}

export async function draftRoomSnapshot(db: HostedDb, dm: DraftRoomMembership, cursor: number, nowMs: number): Promise<DraftRoomSnapshot> {
  const { draft, mine } = dm;
  const pickNo = (draft.status === "active" || draft.status === "paused") ? draft.currentPickNo : null;
  const [selections, queueRows, owner] = await Promise.all([
    (db as any).select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo)),
    mine
      ? (db as any).select().from(hostedDraftQueues).where(and(eq(hostedDraftQueues.draftId, draft.id), eq(hostedDraftQueues.franchiseId, mine.id)))
      : Promise.resolve([]),
    pickNo != null ? ownerForPick(db as any, draft, pickNo) : Promise.resolve(null),
  ]);
  const [traded, auction, managers, pickValues] = await Promise.all([
    pickOwnersFor(db, draft), auctionView(db, draft.id, mine?.id ?? null), managerNames(db, (dm.league as { settings?: unknown }).settings, dm.franchises),
    pickValuesFor(db, dm.league, draft).catch((e) => { console.warn("[draft snapshot] pick values:", e?.message ?? e); return {} as Record<number, number>; }),
  ]);
  const sold = auction
    ? await auctionSoldValues(db, dm.league as { seasonYear: number }, auction.selections).catch((e) => { console.warn("[draft snapshot] sold values:", e?.message ?? e); return new Map(); })
    : new Map();
  const row = queueRows[0];
  const queue = row ? { queue: (row.queue as string[] | null) ?? [], watchlist: (row.watchlist as string[] | null) ?? [], autopickEnabled: row.autopickEnabled !== false } : null;
  // A league with LF / CF / RF spots: each player's earned LF, CF and RF, as the website's room lists them.
  const rows = await playerRowsFor(db, [
    ...selections.map((s: { playerId: string }) => String(s.playerId)),
    ...(queue?.queue ?? []), ...(queue?.watchlist ?? []),
    auction?.lot?.playerId ?? "",
  ]);
  const players = Object.fromEntries((await withLeagueOutfield(db, dm.league as { settings: any; seasonYear: number }, Object.values(rows), (r) => r.id)).map((r) => [r.id, r]));
  return {
    dm, cursor, nowMs, selections, queue, traded, auction, players, managers, pickValues, sold,
    current: pickNo != null && owner ? { pickNo, franchiseId: owner.franchiseId, originalFranchiseId: owner.originalFranchiseId } : null,
  };
}
