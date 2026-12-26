/**
 * Auction draft engine (dynasty build plan 4.1). Same tables, event log and
 * clock worker as the snake engine; the lot lives in hosted_drafts.current_lot
 * (migration 0067) so nothing here runs until schemaProbe sees the column.
 *
 *   nominating  the team on the turn puts a player up at an opening bid
 *   bidding     everyone else bids a proxy max; the price sits one increment
 *               over the runner-up; a late price change tops the clock up
 *   won         the lot becomes a selection with the bid the
 *               winner called, then the next team nominates
 *
 * Keeper auctions pre-load kept players as round 0 selections at their
 * contract salary so the budget already reflects them. Leagues priced by last
 * price (settings.keepers.priceBasis "last_price", for auction leagues without
 * contracts) seed each keeper at his last price plus the keeper raise instead.
 */
import { and, asc, desc, eq, lt, ne, isNotNull, sql } from "drizzle-orm";
import { hostedDraftsV2, hostedDraftSelectionsV2, AUCTION_PROBE_COLUMN } from "../../shared/models/hostedDraftsV2";
import { DRAFT_SETTINGS_LOCKED, AUCTION_BUDGET_LINES } from "@shared/hosted/draftSettingsSheet";
import { hostedDraftEvents, hostedDraftQueues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { columnExists } from "./schemaProbe";
import { startDraft as startSnakeDraft, undoLastPick, reopenDraftRosters, rostersFilledFor, assertFinishedUndoOpen, assertUndoTarget, legalCandidates, poolCheckFor, type UndoTarget } from "./draftEngine";
import { appendEvent } from "./draftEvents";
import { draftablePlayer } from "./draftPicks";
import { takenTracker } from "./draftTaken";
import { err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { computePickDeadline, autopickChoice, compareDraftsNewestFirst, draftOptionsOf } from "./draftMath";
import { roomSettingsOf } from "@shared/hosted/draftRoomSettings";
import { ROOM_COMMISH_ONLY } from "@shared/hosted/auctionRoom";
import { draftKindOf, type DraftKind } from "@shared/hosted/setup";
import type { StartupDrafts } from "@shared/hosted/keeperPreview";
import { resolveAuctionSettings, AUCTION_CLOCK_MIN_SECONDS, bidClockAfterBid, maxBidFor, maxBidUnderCap, bidOverCapMessage, bidOrderAfterBid, LOT_CLOSED_MESSAGE, WHOLE_DOLLAR_BID, resolveLot, lowestNextBid, nominatorFor, seatAfter, auctionDone, teamsShortOfMinimum, publicLot, type StoredLot, type AuctionSettings, type PublicLot } from "@shared/hosted/auction";
import { resolveKeeperSettings, heldAtCut } from "@shared/hosted/keeperCost";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { resolveEnforcement } from "@shared/hosted/capEnforcement";
import { capSheets } from "./contracts";
import { keeperPricesFor } from "./keeperLedger";
import type { PoolRankedResolver } from "./clockWorker";
import type { PoolFilter } from "./pool";
import { notifySealedLotTx, notifyDraftLifecycleTx } from "./notifyEvents";
import { playerNamesFor } from "./transactions";
import { leagueEntersDraft, handOffCompletedDraft } from "./draftHandoff";
import { notSampleLeague } from "./leagueScope";
import { notDemoLeague } from "./demoLeagues";
import { leagueById } from "./rows";

type DraftRow = typeof hostedDraftsV2.$inferSelect;

export const auctionOn = (db: HostedDb) => columnExists(db, "hosted_drafts", AUCTION_PROBE_COLUMN);

/** The draft row, locked for this transaction (as the snake engine's loadDraft), so two lot writes never overwrite each other. */
async function loadAuction(tx: HostedDb, draftId: string) {
  const [draft] = await tx.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId)).for("update");
  if (!draft) throw err("not_found", `draft ${draftId} not found`);
  if (draft.format !== "auction") throw err("bad_format", "not an auction draft");
  return draft;
}

/**
 * The open lot of an auction draft, or null (a snake draft, no lot up, or migration 0067 not applied). The base draft
 * model has no current_lot column, so a read of it never sees the lot (DR15): every reader outside this engine asks here.
 */
export async function currentLotOf(db: HostedDb, draftId: string): Promise<StoredLot | null> {
  if (!(await auctionOn(db))) return null;
  const [row] = await db.select({ currentLot: hostedDraftsV2.currentLot }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
  return (row?.currentLot as StoredLot | null) ?? null;
}

/**
 * Pause: an auction's clock belongs to its open lot, so the paused event records which lot
 * was up, in which state and with which player, beside the time left. Nothing for a snake draft.
 */
export async function auctionPauseMark(tx: HostedDb, draftId: string): Promise<Record<string, unknown>> {
  const lot = await currentLotOf(tx, draftId);
  return lot ? { lotNo: lot.lotNo, lotState: lot.state, lotPlayerId: lot.playerId } : {};
}

/**
 * Resume (AU3): the time left goes back to the lot when the same lot is still up in the same state (at least the
 * shortest auction clock, never more than a full one), else the lot starts the clock its state runs on: the nomination
 * clock or the bid clock. The stored lot's deadline is rewritten too. Null for a draft with no lot (a snake draft).
 */
export async function auctionResumeClock(tx: HostedDb, draftId: string, paused: any, nowMs: number): Promise<{ deadline: Date; seconds: number | null } | null> {
  const lot = await currentLotOf(tx, draftId);
  if (!lot) return null;
  const [draft] = await tx.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
  const s = settingsOf(draft);
  const full = lot.state === "nominating" ? s.nominationClockSeconds : s.bidClockSeconds;
  const left = Number(paused?.remainingSeconds);
  const same = paused?.lotNo === lot.lotNo && paused?.lotState === lot.state && (paused?.lotPlayerId ?? null) === (lot.playerId ?? null);
  const seconds = same && Number.isFinite(left) && left > 0 ? Math.min(full, Math.max(Math.min(full, AUCTION_CLOCK_MIN_SECONDS), Math.ceil(left))) : null;
  const deadline = clockEnd(draft, seconds ?? full, nowMs);
  await tx.update(hostedDraftsV2).set({ currentLot: { ...lot, deadline: deadline.toISOString() }, updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draftId));
  return { deadline, seconds };
}

/**
 * The league's startup auction's settings, from its newest startup row (as startupDraftOf below picks it), or null
 * when its startup draft is not an auction or the auction columns are not there. The blind Free-Agent Auction of a
 * league scheduled before its minimum bid and increment were saved to its settings reads them here (AU4).
 */
export async function startupAuctionSettings(db: HostedDb, leagueId: string): Promise<AuctionSettings | null> {
  if (!(await auctionOn(db))) return null;
  const rows = await db.select().from(hostedDraftsV2).where(and(eq(hostedDraftsV2.leagueId, leagueId), eq(hostedDraftsV2.type, "startup")));
  const row = rows.sort(compareDraftsNewestFirst)[0];
  return row?.format === "auction" ? settingsOf(row) : null;
}

/**
 * One draft's auction settings (budget, minimum bid, clocks, bidding), or null for a snake draft or when the auction
 * columns are not there. The apps' Draft Settings reads the budget it offers to change here.
 */
export async function draftAuctionSettings(db: HostedDb, draftId: string): Promise<AuctionSettings | null> {
  if (!(await auctionOn(db))) return null;
  const [row] = await db.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
  return row?.format === "auction" ? settingsOf(row) : null;
}

/**
 * The league's startup draft as the keeper rules read it: its kind and, for an
 * auction, its budget. The newest startup row wins (compareDraftsNewestFirst), so a later MiLB or supplemental draft
 * never does. A keeper cost save reads startupDraftsOf instead. Null when the league has no startup draft or the auction columns (migration 0067) are not there; the
 * caller then falls back to its guess from the settings.
 */
export async function startupDraftOf(db: HostedDb, leagueId: string): Promise<{ draft: DraftKind; budget: number | null } | null> {
  if (!(await auctionOn(db))) return null;
  const rows: (typeof hostedDraftsV2.$inferSelect)[] = await db.select().from(hostedDraftsV2).where(and(eq(hostedDraftsV2.leagueId, leagueId), eq(hostedDraftsV2.type, "startup")));
  const row = rows.sort(compareDraftsNewestFirst)[0];
  if (!row) return null;
  const draft = draftKindOf(row) ?? "snake";
  return { draft, budget: draft === "auction" ? settingsOf(row).budget : null };
}

/**
 * Whether the startup auction's budget can still be changed, for League Settings > Keepers: the draft
 * the change goes to (PUT /api/hosted/drafts/:id/settings, draftOrder.updateDraftSetup), or why not. Null when the
 * newest startup draft is not an auction, or the auction columns are not there.
 */
export async function startupAuctionBudgetEdit(db: HostedDb, leagueId: string): Promise<{ draftId: string | null; locked: string | null } | null> {
  if (!(await auctionOn(db))) return null;
  const rows: (typeof hostedDraftsV2.$inferSelect)[] = await db.select().from(hostedDraftsV2).where(and(eq(hostedDraftsV2.leagueId, leagueId), eq(hostedDraftsV2.type, "startup")));
  const row = rows.sort(compareDraftsNewestFirst)[0];
  if (!row) return { draftId: null, locked: AUCTION_BUDGET_LINES.unscheduled };
  if (draftKindOf(row) !== "auction") return null;
  if (row.status !== "scheduled") return { draftId: null, locked: DRAFT_SETTINGS_LOCKED.started };
  const [picked] = await db.select({ id: hostedDraftSelectionsV2.id }).from(hostedDraftSelectionsV2).where(and(eq(hostedDraftSelectionsV2.draftId, row.id), ne(hostedDraftSelectionsV2.madeBy, "keeper"))).limit(1);
  return picked ? { draftId: null, locked: DRAFT_SETTINGS_LOCKED.picked } : { draftId: row.id, locked: null };
}

/**
 * The league's startup drafts as a keeper cost save reads them: the format of
 * the newest one that has not finished (scheduled, running or paused), and of the newest finished one. Null when the
 * league has no startup draft or the auction columns (migration 0067) are not there.
 */
export async function startupDraftsOf(db: HostedDb, leagueId: string): Promise<StartupDrafts | null> {
  if (!(await auctionOn(db))) return null;
  const rows: (typeof hostedDraftsV2.$inferSelect)[] = (await db.select().from(hostedDraftsV2).where(and(eq(hostedDraftsV2.leagueId, leagueId), eq(hostedDraftsV2.type, "startup")))).sort(compareDraftsNewestFirst);
  if (!rows.length) return null;
  const pending = rows.find((r) => r.status !== "complete");
  const finished = rows.find((r) => r.status === "complete");
  return { pending: pending ? draftKindOf(pending) ?? "snake" : null, lastFinished: finished ? draftKindOf(finished) ?? "snake" : null };
}

/** An auction's pool check for a queue save (AU6), or null: not an auction, or no pool check is set. */
export async function auctionQueuePool(tx: HostedDb, draftId: string): Promise<((playerId: string) => boolean) | null> {
  if (!(await auctionOn(tx))) return null;
  const [d] = await tx.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
  return d?.format === "auction" ? poolCheckFor(d, tx) : null;
}

/**
 * An auction held in the room: lots run with no
 * clock. The nominating team puts a player up from its phone (or the commissioner does for it), bids come from managers'
 * phones or the commissioner taps a team in, and the commissioner says Sold. Every bid called in a room is the price, so
 * its bidding is open whatever the settings say.
 */
export const inRoomAuction = (draft: { mode?: string | null }): boolean => draft?.mode === "offline";

export const settingsOf = (draft: any): AuctionSettings => {
  const s = resolveAuctionSettings(draft.auction, draft.mode === "live" ? "live" : "slow", null);
  return inRoomAuction(draft) ? { ...s, bidding: "open" } : s;
};

const clockEnd = (draft: DraftRow, seconds: number, nowMs: number) => new Date(computePickDeadline(nowMs, seconds, draft.pauseStartMinutes, draft.pauseEndMinutes, draft.timezone));
/** A lot's clock, or none in the room. */
const lotClock = (draft: DraftRow, seconds: number, nowMs: number): Date | null => (inRoomAuction(draft) ? null : clockEnd(draft, seconds, nowMs));

/** Picks Come From (Draft Room Settings): in the room, a manager's own nomination or bid is refused when the commissioner takes them all. */
function assertRoomSource(draft: DraftRow, madeBy: string | undefined) {
  if (inRoomAuction(draft) && madeBy !== "commissioner" && roomSettingsOf(draftOptionsOf(draft).room).source === "commish") throw err("commish_only", ROOM_COMMISH_ONLY);
}

/** Spent dollars and filled spots per team from the selections so far (keepers included). */
export async function teamBooks(tx: HostedDb, draftId: string, order: string[]): Promise<Record<string, { spent: number; filled: number }>> {
  const rows = await tx.select({ franchiseId: hostedDraftSelectionsV2.franchiseId, bid: hostedDraftSelectionsV2.bid }).from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draftId));
  const out: Record<string, { spent: number; filled: number }> = {};
  for (const id of order) out[id] = { spent: 0, filled: 0 };
  for (const r of rows) { const b = out[r.franchiseId] ?? (out[r.franchiseId] = { spent: 0, filled: 0 }); b.spent = Math.round((b.spent + Number(r.bid ?? 0)) * 100) / 100; b.filled += 1; }
  return out;
}

/**
 * A hard team cap at the podium: each team's cap room for the season, keepers and every salary on its
 * books counted (contracts.capSheets), less the lots it has won in this auction (each bid becomes his salary when the
 * draft fills the rosters; a keeper's round 0 lot is already a salary on the books). Null where no hard cap applies: no
 * team cap, Over the Cap not Blocked, or a MiLB auction, whose winners sit in Minors spots at the Minors share and stay
 * flagged after the draft as before (rosterEngine draftCapFlags).
 */
export async function podiumCapRooms(tx: HostedDb, draft: any): Promise<Record<string, number> | null> {
  if (draft.type === "reserve") return null;
  const league = await leagueById(tx, draft.leagueId);
  if (!league || !hostedCapConfig(league.settings, league.seasonYear) || resolveEnforcement(league.settings).mode !== "hard") return null;
  const { sheets } = await capSheets(tx, league.id, Number(league.seasonYear));
  const won = await tx.select({ franchiseId: hostedDraftSelectionsV2.franchiseId, bid: hostedDraftSelectionsV2.bid, pickNo: hostedDraftSelectionsV2.pickNo }).from(hostedDraftSelectionsV2)
    .where(and(eq(hostedDraftSelectionsV2.draftId, draft.id), sql`${hostedDraftSelectionsV2.round} > 0`));
  const out: Record<string, number> = {};
  for (const s of sheets) out[s.franchiseId] = s.room;
  // A finished auction reopened by an undo already filled the rosters with its earlier lots (draftUndo.rostersFilledFor):
  // those salaries are on the cap sheets, so they are not taken off again.
  for (const r of won) if (!rostersFilledFor(draft, Number(r.pickNo))) out[r.franchiseId] = Math.round(((out[r.franchiseId] ?? 0) - Number(r.bid ?? 0)) * 100) / 100;
  return out;
}

const roomOf = (rooms: Record<string, number> | null, fid: string): number | null => (rooms ? rooms[fid] ?? 0 : null);

async function takenIds(tx: HostedDb, draftId: string): Promise<Set<string>> {
  const rows = await tx.select({ playerId: hostedDraftSelectionsV2.playerId }).from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draftId));
  return new Set(rows.map((r) => r.playerId));
}

async function completeDraft(tx: HostedDb, draft: DraftRow, nowMs: number) {
  const [row] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draft.id));
  await tx.update(hostedDraftsV2).set({ status: "complete", currentLot: null, currentPickNo: null, currentPickDeadline: null, completedAt: new Date(nowMs), updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draft.id));
  await appendEvent(tx, draft.id, "draft_completed", { totalPicks: Number(row?.n ?? 0) });
  await notifyDraftLifecycleTx(tx, draft, "draft_complete", { nowMs, extra: { totalPicks: Number(row?.n ?? 0) } });
  // WP8 8.1: won lots become rosters (with their bids) and the league opens, in this transaction.
  await handOffCompletedDraft(tx, draft.leagueId);
  return { completed: true as const };
}

/**
 * Open the nomination for `turn`, or complete the draft when every roster is full. `from` is the seat the search for
 * the nominator starts at (AU1): the seat after the last nominator once a lot sells, the same nominator when his lot is
 * put back up; the turn number picks the seat only when it is not given (the first lot).
 */
async function openLot(tx: HostedDb, draft: DraftRow, turn: number, nowMs: number, from?: string | null) {
  const order = draft.draftOrder as string[];
  const books = await teamBooks(tx, draft.id, order);
  const filled = Object.fromEntries(order.map((id) => [id, books[id]?.filled ?? 0]));
  // A team that cannot pay the minimum bid for every open spot (keepers took its budget) is passed over, never waited on.
  const broke = teamsShortOfMinimum(settingsOf(draft), order, books, draft.rounds);
  const nominator = auctionDone(order, filled, draft.rounds, broke) ? null : nominatorFor(order, turn, filled, draft.rounds, broke, from);
  if (!nominator) return completeDraft(tx, draft, nowMs);
  const [row] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draft.id));
  const lotNo = Number(row?.n ?? 0) + 1;
  const deadline = lotClock(draft, settingsOf(draft).nominationClockSeconds, nowMs);
  const lot: StoredLot = { state: "nominating", turn, lotNo, nominator, playerId: null, nominatedBy: null, price: 0, leader: null, maxBids: {}, bidOrder: [], deadline: deadline?.toISOString() ?? null };
  await tx.update(hostedDraftsV2).set({ currentLot: lot, currentPickNo: null, currentPickDeadline: deadline, updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draft.id));
  await appendEvent(tx, draft.id, "nomination_open", { lotNo, turn, franchiseId: nominator, deadline: lot.deadline });
  return { completed: false as const, nominator, deadline, lotNo };
}

/** An auction in the room with no lot (one started before its lots ran, Dec 11 2026): the next turn by the lots won. */
async function openRoomLot(tx: HostedDb, draft: DraftRow, nowMs: number) {
  const [won] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelectionsV2).where(and(eq(hostedDraftSelectionsV2.draftId, draft.id), sql`${hostedDraftSelectionsV2.round} > 0`));
  return openLot(tx, draft, Number(won?.n ?? 0) + 1, nowMs);
}

/** Before a nomination or bid in the room: a running auction in the room always has its lot. Nothing for any other draft. */
export async function ensureRoomLot(db: HostedDb, draftId: string, nowMs: number): Promise<void> {
  if (!(await auctionOn(db))) return;
  await db.transaction(async (tx) => {
    const [draft] = await tx.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId)).for("update");
    if (draft?.format === "auction" && inRoomAuction(draft) && draft.status === "active" && !draft.currentLot) await openRoomLot(tx, draft, nowMs);
  });
}

/**
 * Keeper auction: kept players come in as round 0 selections, and the price is
 * charged to the team's budget (teamBooks sums the bids). The price is the
 * contract salary, or with priceBasis "last_price" the last price paid plus the
 * keeper raise (frozen at the cut when there was one; keeperLedger.keeperPricesFor).
 */
async function seedKeepers(tx: HostedDb, draft: DraftRow) {
  // A MiLB auction runs on a budget of its own: keepers were priced in the MLB auction, so none come in here.
  if (draft.type === "reserve") return 0;
  const order = draft.draftOrder as string[];
  const league = await leagueById(tx, draft.leagueId);
  const rules = resolveKeeperSettings(league?.settings);
  // After the keeper cut every rostered player is a keeper (the rest were released and the flags reset); before it, the flags say.
  // Only the startup auction reads the whole roster that way: a rookie or supplemental auction later in the season must not
  // pull every rostered player in as a keeper and charge him to the budget.
  // A contract league has no cut: every player on a roster is under contract, so the startup auction loads them all.
  const cutThisSeason = draft.type === "startup" && ((rules.count > 0 && Number((league?.settings as any)?.keepers?.cutSeason) === Number(league?.seasonYear)) || contractModeOn(league?.settings));
  const kept = await tx.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt }).from(hostedRosters)
    .where(cutThisSeason ? eq(hostedRosters.leagueId, draft.leagueId) : and(eq(hostedRosters.leagueId, draft.leagueId), eq(hostedRosters.keeper, true)));
  // A free-agent add since the keeper cut is not a keeper (heldAtCut); a contract league's whole roster is under contract.
  const cutAt = contractModeOn(league?.settings) ? null : (league?.settings as any)?.keepers?.cutAt;
  const rows = kept.filter((k) => order.includes(k.franchiseId) && (!cutThisSeason || heldAtCut(k, cutAt)));
  if (rows.length === 0) return 0;
  const contracts = await tx.select({ playerId: hostedContracts.playerId, salary: hostedContracts.salary }).from(hostedContracts).where(eq(hostedContracts.leagueId, draft.leagueId));
  const byPlayer = new Map(contracts.map((c) => [c.playerId, c]));
  const lastPrice = rules.priceBasis === "last_price" && league ? await keeperPricesFor(tx, league, rows) : null;
  const s = settingsOf(draft);
  let i = 0;
  for (const k of rows) {
    const c: any = byPlayer.get(k.playerId);
    const price = lastPrice?.get(String(k.playerId))?.price ?? (c ? Number(c.salary) : s.minBid);
    i += 1;
    await tx.insert(hostedDraftSelectionsV2).values({ draftId: draft.id, pickNo: i, round: 0, slotInRound: i, franchiseId: k.franchiseId, playerId: k.playerId, madeBy: "keeper", bid: String(price) }).onConflictDoNothing();
  }
  await appendEvent(tx, draft.id, "keepers_loaded", { count: i, priceBasis: rules.priceBasis });
  return i;
}

/** Start any draft: auctions seed keepers and open the first nomination; snake drafts use the snake engine. */
export async function startAnyDraft(db: HostedDb, draftId: string, nowMs: number) {
  if (await auctionOn(db)) {
    const [d] = await db.select({ format: hostedDraftsV2.format }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
    if (d?.format === "auction") {
      return db.transaction(async (tx) => {
        const draft = await loadAuction(tx, draftId);
        if (draft.status === "active") return { alreadyActive: true };
        if (draft.status !== "scheduled") throw err("bad_state", `cannot start from ${draft.status}`);
        await tx.update(hostedDraftsV2).set({ status: "active", startedAt: new Date(nowMs), updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draftId));
        await appendEvent(tx, draftId, "draft_started", { format: "auction" });
        await leagueEntersDraft(tx, draft.leagueId); // WP8 8.2
        await notifyDraftLifecycleTx(tx, draft, "draft_started", { nowMs });
        await seedKeepers(tx, draft);
        // An auction held in the room (mode offline) opens its first nomination with no clock (inRoomAuction): the
        // commissioner says Sold, and tickAuctions never settles or nominates for it. Pasted results still go in.
        return openLot(tx, { ...draft, status: "active" }, 1, nowMs);
      });
    }
  }
  return startSnakeDraft(db, draftId, nowMs);
}

export interface NominateInput {
  draftId: string;
  /** The nominating team; the commissioner may omit it to nominate for the team on the turn. */
  franchiseId?: string | null;
  playerId: string;
  bid?: number | null;
  madeBy: "user" | "commissioner" | "autopick";
  madeByUserId?: string;
  isInPool?: (playerId: string) => boolean;
  /** The lot the room showed (AU2): refused with "That lot has closed." when another lot is up by the time the row is locked. */
  lotNo?: number | null;
  /** Max Players From One MLB Team, asked inside the lock for the team the lot goes to (DC14). */
  clubCheck?: ClubCheck;
}

/**
 * Why a team may not take this player under Max Players From One MLB Team, or null (draftLegality.mlbTeamPickProblem,
 * passed in by the routes). It reads through `tx`, the lot's own transaction, so it sees the lot as locked.
 */
export type ClubCheck = (tx: HostedDb, franchiseId: string, playerId: string) => Promise<string | null>;

/** The lot the caller saw is not the one up now (AU2). A lot number alone can come back (an undo), so a bid may name the player too. */
function lotMoved(lot: StoredLot | null, expect: { lotNo?: number | null; playerId?: string | null }): boolean {
  if (expect.lotNo != null && lot?.lotNo !== Number(expect.lotNo)) return true;
  return expect.playerId != null && lot?.playerId !== expect.playerId;
}

async function nominateTx(tx: HostedDb, draft: DraftRow, input: NominateInput, nowMs: number) {
  if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
  const lot = draft.currentLot as StoredLot | null;
  if (lotMoved(lot, { lotNo: input.lotNo })) throw err("lot_moved", LOT_CLOSED_MESSAGE);
  assertRoomSource(draft, input.madeBy);
  // In the room the commissioner may put a different player up while a lot is out (he named the wrong one): it opens
  // again for the same nominating turn.
  const recall = inRoomAuction(draft) && input.madeBy === "commissioner" && lot?.state === "bidding";
  if (!lot || (lot.state !== "nominating" && !recall)) throw err("bad_state", "no nomination is open");
  const fid = input.madeBy === "user" ? input.franchiseId : input.franchiseId ?? (recall ? lot.nominatedBy ?? lot.nominator : lot.nominator);
  if (!fid) throw err("no_team", "pick a team");
  if (input.madeBy === "user" && fid !== lot.nominator) throw err("not_your_turn", "another team is nominating");
  const s = settingsOf(draft);
  const order = draft.draftOrder as string[];
  if (!order.includes(fid)) throw err("no_team", "that team is not in this draft");
  // The snake pick's own check (draftPicks.draftablePlayer): in the pool, not already on a roster in the league or taken
  // in another running draft, every copy counted, and a two-way player's pitcher record put up as his hitter record.
  const playerId = await draftablePlayer(tx, draft, fid, input.playerId, input.isInPool);
  // The team the lot goes to opens the bidding, so it could win him, whoever put him up for it.
  const club = input.clubCheck ? await input.clubCheck(tx, fid, playerId) : null;
  if (club) throw err("pick_not_allowed", club);
  const books = await teamBooks(tx, draft.id, order);
  const mineBooks = books[fid] ?? { spent: 0, filled: 0 };
  const budgetMax = maxBidFor(s, mineBooks, draft.rounds);
  if (budgetMax < s.minBid) throw err("roster_full", "that team cannot add another player");
  // A hard team cap: a nomination by a manager or the commissioner opens no higher than the cap room. The
  // clock's own nomination still opens at the minimum, so a team out of room never stalls the room (flagged after the draft).
  const capRoom = input.madeBy === "autopick" ? null : roomOf(await podiumCapRooms(tx, draft), fid);
  const cap = maxBidUnderCap(s, mineBooks, draft.rounds, capRoom);
  const bid = input.bid != null && Number.isFinite(Number(input.bid)) ? Math.round(Number(input.bid) * 100) / 100 : s.minBid;
  if (!Number.isInteger(bid)) throw err("bad_bid", WHOLE_DOLLAR_BID);
  if (bid < s.minBid) throw err("bid_low", `the opening bid is at least ${s.minBid}`);
  if (bid > cap && bid <= budgetMax) throw err("bid_over_cap", bidOverCapMessage(cap));
  if (bid > cap) throw err("bid_too_high", `that team can bid at most ${cap}`);
  const deadline = lotClock(draft, s.bidClockSeconds, nowMs);
  const next: StoredLot = { ...lot, state: "bidding", playerId, nominatedBy: fid, price: bid, openingBid: bid, leader: fid, maxBids: { [fid]: bid }, bidOrder: [fid], deadline: deadline?.toISOString() ?? null };
  await tx.update(hostedDraftsV2).set({ currentLot: next, currentPickDeadline: deadline, updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draft.id));
  // `nominator`: whose turn it was (the commissioner may open a lot for another team), so an undo puts it back up for him (AU1).
  await appendEvent(tx, draft.id, "lot_opened", { lotNo: lot.lotNo, playerId, franchiseId: fid, nominator: lot.nominator, price: bid, madeBy: input.madeBy, deadline: next.deadline });
  return { lot: publicLot(next, fid, s.bidding === "sealed"), maxBid: cap };
}

export async function nominate(db: HostedDb, input: NominateInput, nowMs: number) {
  return db.transaction(async (tx) => nominateTx(tx, await loadAuction(tx, input.draftId), input, nowMs));
}

/** Open bidding: the team with the high bid does not bid against itself. */
export const OPEN_BID_LEADING = "You have the high bid.";

export interface BidInput {
  draftId: string; franchiseId: string; max: number;
  /** The lot and player the room showed (AU2): a bid never lands on the next player up. Both optional, for an old open tab. */
  lotNo?: number | null; playerId?: string | null;
  /** Max Players From One MLB Team, asked inside the lock for the player actually on the lot. */
  clubCheck?: ClubCheck;
  /** Who sent it: the team's manager (the default), or in the room the commissioner tapping the team in. */
  madeBy?: "user" | "commissioner";
}

/**
 * A bid on the lot up now. Open bidding: the bid is the price, at least one step over the
 * price on the board, and the team with the high bid cannot bid against itself. Proxy: the bid is a hidden most, and the
 * price only moves when the lead changes hands or the runner-up rises. Sealed: one hidden bid per team.
 */
export async function placeBid(db: HostedDb, input: BidInput, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadAuction(tx, input.draftId);
    if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
    const lot = draft.currentLot as StoredLot | null;
    if (lotMoved(lot, input)) throw err("lot_moved", LOT_CLOSED_MESSAGE);
    if (!lot || lot.state !== "bidding") throw err("bad_state", "nothing is up for bid");
    assertRoomSource(draft, input.madeBy);
    // The bid clock ran out: the lot is sold to the high bid, even before the clock worker settles it.
    if (draft.currentPickDeadline && new Date(draft.currentPickDeadline).getTime() <= nowMs) throw err("bid_closed", "Bidding on this player has closed.");
    const order = draft.draftOrder as string[];
    if (!order.includes(input.franchiseId)) throw err("not_member", "that team is not in this draft");
    // Max Players From One MLB Team: a team may not bid on a player it could not hold.
    const club = input.clubCheck && lot.playerId ? await input.clubCheck(tx, input.franchiseId, lot.playerId) : null;
    if (club) throw err("pick_not_allowed", club);
    // A team that already has him (a league with copies of each player) may not bid on him, as it could not draft him.
    if (lot.playerId && (await takenTracker(tx, draft)).forTeam(input.franchiseId).has(lot.playerId)) throw err("player_taken", "Your team already has this player.");
    const s = settingsOf(draft);
    const books = await teamBooks(tx, draft.id, order);
    const mineBooks = books[input.franchiseId] ?? { spent: 0, filled: 0 };
    const budgetMax = maxBidFor(s, mineBooks, draft.rounds);
    if (budgetMax < s.minBid) throw err("roster_full", "your roster is full");
    // A hard team cap: no bid past the team's cap room, keepers and salaries on the roster counted.
    const cap = maxBidUnderCap(s, mineBooks, draft.rounds, roomOf(await podiumCapRooms(tx, draft), input.franchiseId));
    const max = Math.round(Number(input.max) * 100) / 100;
    if (!Number.isFinite(max)) throw err("bad_bid", "enter a bid");
    if (!Number.isInteger(max)) throw err("bad_bid", WHOLE_DOLLAR_BID);
    if (max > cap && max <= budgetMax) throw err("bid_over_cap", bidOverCapMessage(cap));
    if (max > cap) throw err("bid_too_high", `you can bid at most ${cap}`);
    if (s.bidding === "sealed") {
      // Sealed: one hidden bid per team, at least the opening bid, changeable until the clock ends; the clock never resets.
      if (max < lot.price) throw err("bid_low", `bid at least the opening ${lot.price}`);
      const maxBids = { ...lot.maxBids, [input.franchiseId]: max };
      const bidOrder = bidOrderAfterBid(lot.bidOrder, input.franchiseId, lot.maxBids[input.franchiseId], max);
      const next: StoredLot = { ...lot, maxBids, bidOrder };
      await tx.update(hostedDraftsV2).set({ currentLot: next, updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draft.id));
      await appendEvent(tx, draft.id, "bid", { lotNo: lot.lotNo, playerId: lot.playerId, bidders: bidOrder.length, sealed: true });
      return { lot: publicLot(next, input.franchiseId, true), leading: false, sealed: true, maxBid: cap };
    }
    const mine = lot.maxBids[input.franchiseId];
    const isLeader = lot.leader === input.franchiseId;
    if (isLeader && s.bidding === "open") throw err("bid_low", OPEN_BID_LEADING);
    // The bid box's own floor (lowestNextBid, AU-07): one step over the price, or over its own max for the leader.
    const floor = lowestNextBid(s.bidding, s.increment, { price: lot.price, myMax: mine ?? null }, isLeader);
    if (max < floor) throw err("bid_low", isLeader && mine != null ? `your max is already ${mine}; go to at least ${floor}` : `the bid is ${lot.price}; go to at least ${floor}`);
    const maxBids = { ...lot.maxBids, [input.franchiseId]: max };
    // A team that comes up to another's max later stands behind it in a tie.
    const bidOrder = bidOrderAfterBid(lot.bidOrder, input.franchiseId, mine, max);
    const r = resolveLot(maxBids, bidOrder, s.increment, lot.price, s.bidding);
    const changed = r.leader !== lot.leader || r.price !== lot.price;
    // A price change tops the clock up when little is left; with more left the clock runs on.
    const leftMs = draft.currentPickDeadline ? new Date(draft.currentPickDeadline).getTime() - nowMs : 0;
    const topUp = changed && !inRoomAuction(draft) ? bidClockAfterBid(leftMs, s) : null;
    const deadline = topUp != null ? clockEnd(draft, topUp, nowMs) : null;
    const next: StoredLot = { ...lot, maxBids, bidOrder, leader: r.leader, price: r.price, deadline: deadline ? deadline.toISOString() : lot.deadline };
    await tx.update(hostedDraftsV2).set({ currentLot: next, ...(deadline ? { currentPickDeadline: deadline } : {}), updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draft.id));
    if (changed) await appendEvent(tx, draft.id, "bid", { lotNo: lot.lotNo, playerId: lot.playerId, price: r.price, franchiseId: r.leader, bidders: bidOrder.length, deadline: next.deadline, ...(input.madeBy ? { by: input.madeBy } : {}) });
    return { lot: publicLot(next, input.franchiseId), leading: r.leader === input.franchiseId, maxBid: cap };
  });
}

/** The bid clock ran out: the leader wins at the price on the board. */
export async function settleLot(db: HostedDb, draftId: string, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadAuction(tx, draftId);
    const lot = draft.currentLot as StoredLot | null;
    if (draft.status !== "active" || !lot || lot.state !== "bidding" || !lot.leader || !lot.playerId) return { skipped: true as const };
    if (draft.currentPickDeadline && new Date(draft.currentPickDeadline).getTime() > nowMs) return { skipped: true as const };
    return settleLotTx(tx, draft, lot, nowMs);
  });
}

/**
 * Sold (an auction held in the room): the commissioner closes the lot up now; the high bid wins at the price on the
 * board, and the next team in order nominates. `expect` is the lot and player his screen showed (AU2).
 */
export async function sellRoomLot(db: HostedDb, draftId: string, expect: { lotNo?: number | null; playerId?: string | null }, nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadAuction(tx, draftId);
    if (!inRoomAuction(draft)) throw err("bad_state", "Only an auction held in the room is closed by hand. This one closes on its clock.");
    if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
    const lot = draft.currentLot as StoredLot | null;
    if (lotMoved(lot, expect)) throw err("lot_moved", LOT_CLOSED_MESSAGE);
    if (!lot || lot.state !== "bidding" || !lot.leader || !lot.playerId) throw err("bad_state", "Nothing is up for bid.");
    return settleLotTx(tx, draft, lot, nowMs);
  });
}

/** The lot goes to its leader: the selection, its event, and the next nomination (the clock's close and Sold). */
async function settleLotTx(tx: HostedDb, draft: DraftRow, lot: StoredLot, nowMs: number) {
  const draftId = draft.id as string;
  const playerId = lot.playerId;
  if (!playerId) return { skipped: true as const };
  const s = settingsOf(draft);
  const books = await teamBooks(tx, draftId, draft.draftOrder as string[]);
  // AU5: a bid is checked against the team's money and spots when placed, but results entered by hand since (or a
  // keeper's price) can fill the team or spend its budget. A bid that no longer fits is dropped and the lot resolved
  // again from the opening bid; with none left the player goes back and the nomination re-opens.
  const fits = (fid: string) => { const most = maxBidFor(s, books[fid] ?? { spent: 0, filled: 0 }, draft.rounds); return most >= s.minBid && Number(lot.maxBids[fid]) <= most; };
  const dropped = !lot.bidOrder.every(fits);
  if (dropped) {
    const bidOrder = lot.bidOrder.filter(fits);
    if (!bidOrder.length) return { skipped: false as const, selection: null, advance: await openLot(tx, draft, lot.turn, nowMs, lot.nominator) };
    const maxBids = Object.fromEntries(bidOrder.map((id) => [id, lot.maxBids[id]]));
    const r = resolveLot(maxBids, bidOrder, s.increment, s.bidding === "sealed" ? lot.price : lot.openingBid ?? s.minBid, s.bidding);
    Object.assign(lot, { maxBids, bidOrder, leader: r.leader, price: r.price });
  } else if (s.bidding === "sealed") {
    // Sealed bids open now: the highest wins at its own bid.
    const r = resolveLot(lot.maxBids, lot.bidOrder, s.increment, lot.price, "sealed");
    if (r.leader) Object.assign(lot, { leader: r.leader, price: r.price });
  }
  if (!lot.leader) return { skipped: true as const };
  const round = (books[lot.leader]?.filled ?? 0) + 1;
  // A lot being settled has its player, so the cast below only tells the insert so.
  const [selection] = await tx.insert(hostedDraftSelectionsV2).values({
    draftId, pickNo: lot.lotNo, round, slotInRound: lot.lotNo, franchiseId: lot.leader, playerId: lot.playerId as string, madeBy: "auction", bid: String(lot.price),
  }).returning();
  await appendEvent(tx, draftId, "pick_made", { pickNo: lot.lotNo, round, slotInRound: lot.lotNo, franchiseId: lot.leader, playerId: lot.playerId, madeBy: "auction", bid: lot.price, bidders: lot.bidOrder.length });
  // Sealed bids are hidden, so every bidder hears how the lot went.
  if (settingsOf(draft).bidding === "sealed") {
    const names = await playerNamesFor(tx, [playerId]).catch(() => ({} as Record<string, string>));
    await notifySealedLotTx(tx, draft, { playerId, leader: lot.leader, price: lot.price, maxBids: lot.maxBids, bidOrder: lot.bidOrder }, names[playerId] ?? null, nowMs);
  }
  const advance = await openLot(tx, draft, lot.turn + 1, nowMs, seatAfter(draft.draftOrder as string[], lot.nominator));
  return { skipped: false as const, selection, advance };
}

/**
 * After results are written in by hand (the offline paste, DR10), the open lot's number is stale: those picks took it.
 * The auction keeps its bidding lot under the next free
 * number, or opens the next nomination when nothing is up or the player on the lot was just entered. The caller's
 * transaction holds the draft row. An auction in the room (inRoomAuction) does the same with no clock.
 */
export async function realignLotAfterEntry(tx: HostedDb, draftId: string, nowMs: number) {
  const draft = await loadAuction(tx, draftId);
  const lot = draft.currentLot as StoredLot | null;
  if (draft.status !== "active") return;
  // An auction in the room that started before its lots ran has none yet: its next nomination opens now.
  if (!lot) {
    if (inRoomAuction(draft)) await openRoomLot(tx, draft, nowMs);
    return;
  }
  const [row] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draftId));
  const lotNo = Number(row?.n ?? 0) + 1;
  if (lot.lotNo === lotNo) return;
  if (lot.state === "bidding" && lot.playerId && !(await takenIds(tx, draftId)).has(lot.playerId)) {
    await tx.update(hostedDraftsV2).set({ currentLot: { ...lot, lotNo }, updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draftId));
    return;
  }
  await openLot(tx, draft, lot.turn, nowMs, lot.nominator);
}

/** The nomination clock ran out: put up the nominator's top queued player, else the best available, at the minimum. */
export async function expireNomination(db: HostedDb, draftId: string, rankedPool: string[], nowMs: number) {
  return db.transaction(async (tx) => {
    const draft = await loadAuction(tx, draftId);
    const lot = draft.currentLot as StoredLot | null;
    if (draft.status !== "active" || !lot || lot.state !== "nominating" || !lot.nominator) return { skipped: true as const };
    if (draft.currentPickDeadline && new Date(draft.currentPickDeadline).getTime() > nowMs) return { skipped: true as const };
    // A nominator who cannot pay the minimum bid (DR4: an auction that stalled on one before the fix) is passed over.
    const order = draft.draftOrder as string[];
    if (teamsShortOfMinimum(settingsOf(draft), order, await teamBooks(tx, draftId, order), draft.rounds).has(lot.nominator)) return openLot(tx, draft, lot.turn, nowMs, lot.nominator);
    const [q] = await tx.select().from(hostedDraftQueues).where(and(eq(hostedDraftQueues.draftId, draftId), eq(hostedDraftQueues.franchiseId, lot.nominator)));
    // Players on a roster in the league or taken in another running draft are never put up (draftTaken.takenTracker).
    const taken = (await takenTracker(tx, draft)).forTeam(lot.nominator);
    // AU6: the snake autopick's filter (draftEngine.legalCandidates): the queue kept to the draft's pool, and the queue
    // and the ranked list to players the nominator may take under the league's limits, Max Players From One MLB Team
    // among them. When the limits leave nobody, the best available from the ranked pool still goes up, so the clock never
    // ends the auction for want of a legal player.
    const queued = (q?.queue as string[]) ?? [];
    const c = await legalCandidates(tx, draft, lot.nominator, queued, rankedPool, taken, undefined, queued.length ? await poolCheckFor(draft, tx) : null);
    const choice = autopickChoice({ queue: c.queue, taken, rankedPool: c.ranked }) ?? autopickChoice({ queue: [], taken, rankedPool });
    if (!choice) return completeDraft(tx, draft, nowMs);
    const r = await nominateTx(tx, draft, { draftId, franchiseId: lot.nominator, playerId: choice, bid: null, madeBy: "autopick" }, nowMs);
    return { skipped: false as const, ...r };
  });
}

/**
 * The team whose nominating turn put this player up, from the lot's lot_opened event (the latest, should he have been
 * put up again after an undo): `nominator`, or the team that opened it on events written before that field. Null when
 * there is no such event (a pasted result).
 */
async function lotNominator(tx: HostedDb, draftId: string, playerId: string): Promise<string | null> {
  const [ev] = await tx.select({ payload: hostedDraftEvents.payload }).from(hostedDraftEvents)
    .where(and(eq(hostedDraftEvents.draftId, draftId), eq(hostedDraftEvents.type, "lot_opened"), sql`${hostedDraftEvents.payload}->>'playerId' = ${playerId}`))
    .orderBy(desc(hostedDraftEvents.seq)).limit(1);
  const p: any = ev?.payload ?? null;
  return p?.nominator ?? p?.franchiseId ?? null;
}

/** God mode: put the last won lot back up for its turn (keepers stay). */
export async function undoAny(db: HostedDb, draftId: string, actorUserId: string, nowMs: number, target: UndoTarget = {}) {
  if (await auctionOn(db)) {
    const [d] = await db.select({ format: hostedDraftsV2.format }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
    if (d?.format === "auction") {
      return db.transaction(async (tx) => {
        const draft = await loadAuction(tx, draftId);
        if (!["active", "paused", "complete"].includes(draft.status)) throw err("bad_state", `cannot undo from ${draft.status}`);
        // PD4: a finished auction its season has moved past stays finished, as a snake draft does.
        await assertFinishedUndoOpen(tx, draft, nowMs);
        const [last] = await tx.select().from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draftId)).orderBy(desc(hostedDraftSelectionsV2.pickNo)).limit(1);
        if (!last || Number(last.round) === 0) throw err("nothing_to_undo", "no won lots to undo");
        assertUndoTarget(Number(last.pickNo), target);
        await tx.delete(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.id, last.id));
        await appendEvent(tx, draftId, "undo", { pickNo: last.pickNo, playerId: last.playerId, by: actorUserId });
        await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId, action: "draft_undo_pick", payload: { draftId, pickNo: last.pickNo, playerId: last.playerId } });
        const [won] = await tx.select({ n: sql<number>`count(*)` }).from(hostedDraftSelectionsV2).where(and(eq(hostedDraftSelectionsV2.draftId, draftId), sql`${hostedDraftSelectionsV2.round} > 0`));
        if (draft.status === "complete") await tx.update(hostedDraftsV2).set({ status: "active", completedAt: null, updatedAt: new Date(nowMs) }).where(eq(hostedDraftsV2.id, draftId));
        // The finished auction filled rosters (DR5): the undone lot's player, contract and stint come off, and the re-sold
        // lot fills its winner's roster when the auction completes again, as the snake engine's undo does.
        if (draft.status === "complete" || rostersFilledFor(draft, Number(last.pickNo))) await reopenDraftRosters(tx, draft, { franchiseId: last.franchiseId, playerId: last.playerId, pickNo: Number(last.pickNo) }, actorUserId);
        return openLot(tx, { ...draft, status: "active" }, Number(won?.n ?? 0) + 1, nowMs, await lotNominator(tx, draftId, String(last.playerId)));
      });
    }
  }
  return undoLastPick(db, draftId, actorUserId, nowMs, target);
}

export interface AuctionTick { scanned: number; settled: number; nominated: number; completed: number; errors: { draftId: string; message: string }[] }

/** Clock worker: close lots whose bid clock ran out and auto-nominate for sleepers. */
export async function tickAuctions(db: HostedDb, resolveRankedPool: PoolRankedResolver, nowMs: number, /** This draft alone, when given. */ only?: string): Promise<AuctionTick> {
  const out: AuctionTick = { scanned: 0, settled: 0, nominated: 0, completed: 0, errors: [] };
  if (!(await auctionOn(db))) return out;
  const due = await db.select().from(hostedDraftsV2).where(and(
    eq(hostedDraftsV2.status, "active"), eq(hostedDraftsV2.format, "auction"), isNotNull(hostedDraftsV2.currentPickDeadline), lt(hostedDraftsV2.currentPickDeadline, new Date(nowMs)),
    // An offline auction is held elsewhere and entered by paste (DR10): no clock settles or nominates for it.
    ne(hostedDraftsV2.mode, "offline"),
    notSampleLeague(hostedDraftsV2.leagueId), notDemoLeague(hostedDraftsV2.leagueId),
    only ? eq(hostedDraftsV2.id, only) : undefined,
  ));
  out.scanned = due.length;
  for (const draft of due) {
    try {
      const lot = draft.currentLot as StoredLot | null;
      if (lot?.state === "bidding") {
        const r: any = await settleLot(db, draft.id, nowMs);
        if (!r.skipped) out.settled++;
        if (r.advance?.completed) out.completed++;
      } else if (lot?.state === "nominating") {
        const rankedPool = await resolveRankedPool(draft.poolFilter as PoolFilter, { leagueId: draft.leagueId });
        const r: any = await expireNomination(db, draft.id, rankedPool, nowMs);
        if (!r.skipped) out.nominated++;
        if (r.completed) out.completed++;
      }
    } catch (e) { out.errors.push({ draftId: draft.id, message: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}

export interface AuctionView {
  format: "auction";
  settings: AuctionSettings;
  spots: number;
  lot: PublicLot | null;
  books: Record<string, { spent: number; filled: number; left: number; maxBid: number }>;
  selections: { pickNo: number; round: number; franchiseId: string; playerId: string; bid: number; madeBy: string }[];
}

/** What the room shows: the lot (with only the viewer's own max), every team's books, won lots with prices. */
export async function auctionView(db: HostedDb, draftId: string, viewer: string | null): Promise<AuctionView | null> {
  if (!(await auctionOn(db))) return null;
  const [d] = await db.select().from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draftId));
  if (!d || d.format !== "auction") return null;
  const s = settingsOf(d);
  const order = d.draftOrder as string[];
  const rows = await db.select().from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draftId)).orderBy(asc(hostedDraftSelectionsV2.pickNo));
  const books: AuctionView["books"] = {};
  for (const id of order) books[id] = { spent: 0, filled: 0, left: s.budget, maxBid: 0 };
  for (const r of rows) { const b = books[r.franchiseId] ?? (books[r.franchiseId] = { spent: 0, filled: 0, left: s.budget, maxBid: 0 }); b.spent = Math.round((b.spent + Number(r.bid ?? 0)) * 100) / 100; b.filled += 1; }
  // A hard team cap: each team's max bid is held to its cap room too, as the podium refuses past it.
  const rooms = d.status === "active" || d.status === "paused" ? await podiumCapRooms(db, d).catch(() => null) : null;
  for (const id of Object.keys(books)) { books[id].left = Math.round((s.budget - books[id].spent) * 100) / 100; books[id].maxBid = maxBidUnderCap(s, books[id], d.rounds, roomOf(rooms, id)); }
  const lot = publicLot(d.currentLot as StoredLot | null, viewer, s.bidding === "sealed");
  if (lot) lot.deadline = d.currentPickDeadline ? new Date(d.currentPickDeadline).toISOString() : null;
  return { format: "auction", settings: s, spots: d.rounds, lot, books, selections: rows.map((r) => ({ pickNo: r.pickNo, round: r.round, franchiseId: r.franchiseId, playerId: r.playerId, bid: Number(r.bid ?? 0), madeBy: r.madeBy })) };
}
