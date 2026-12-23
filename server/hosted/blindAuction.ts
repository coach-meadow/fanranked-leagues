/**
 * The blind daily Free-Agent Auction's I/O, over the pure rules in
 * shared/hosted/blindAuction.ts:
 *
 *   - blindAuctionRead: the page for one viewer. The players up for bid with his own bid on each and never anyone
 *     else's, his nomination for today, the lots that closed with the winner, the price, the years and how many bids
 *     there were, and every team's room to bid. Only the viewer's own bid rows are loaded for it;
 *   - nominateBlind, placeBlindBid, withdrawBlindBid: the three writes, each one at a time per league (the league row
 *     is locked), each checked by the shared rules and refused in plain words. A prospect-eligible player cannot be
 *     nominated (rule 8: rosterStatus.auctionProspectIds, the rule the startup auction's pool is cut by);
 *   - awardBlindLot and runBlindAuctions (the job, server/jobs/hostedBlindAuction.jobs.ts): every open lot past its
 *     close is awarded in the order they close. A lot is awarded once: the award re-reads it as open under the league
 *     lock, so a second run finds nothing to do.
 *
 * An awarded player signs through the roster engine's addPlayer, the way a live-auction win lands on a roster (a bench
 * spot acquired at the draft, the cap gate, a contract at the price), with the deal's years set from the winning bid;
 * the contract history gets the signing, the league log and the chat a line each.
 *
 * The tables are migration 0136 (PREPARED, NOT APPLIED). Until they exist the read says the auction is not open yet,
 * every write is refused with that sentence, and the job does nothing. "Now" is the request clock (clockNow), so a
 * sample or demo league reads on its own day; the job leaves both alone unless it is run for one league.
 */
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedBlindLots, hostedBlindBids, BLIND_LOTS_TABLE, BLIND_BIDS_TABLE } from "../../shared/models/hostedBlindAuction";
import {
  resolveBlindAuction, withStartupAuctionPrices, blindAuctionWindow, blindLotClosesAt, blindTeamBooks, blindRostersFull, blindBidProblem, blindNominationProblem, awardBlindLot as awardOf,
  blindAuctionPage, blindAuctionOff, blindNominatedChat, blindAwardChat, blindUnsoldChat, blindBidLine,
  BLIND_NOT_READY, BLIND_NOT_BLIND, BLIND_NO_CONTRACTS, BLIND_BIDDING_CLOSED, BLIND_NOMINATOR_KEEPS, BLIND_NO_BID, BLIND_LOT_GONE, BLIND_NO_TEAM,
  type BlindAuctionPage, type BlindAuctionSettings, type BlindBidFacts, type BlindBooks, type BlindLotFacts, type BlindPlayerFacts, type BlindTeamBooks, type BlindWindow,
} from "@shared/hosted/blindAuction";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { lastRolloverOf } from "@shared/hosted/contractOffseason";
import { holdProblemMessage } from "@shared/hosted/playerPool";
import { ownMoveLockRefusal } from "@shared/hosted/leagueGuards";
import { positionOverrideOf } from "@shared/hosted/commishOverrides";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { etDate } from "@shared/hosted/etTime";
import { clockNow } from "../lib/clock";
import { seasonAge } from "../lib/playerStats";
import { type HostedDb } from "./core/db";
import { DraftEngineError, err } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { loadContracts, loadLedger, contractCapOf, lockSigningTerms } from "./contracts";
import { defaultSalaryKind, salaryTermsAtSigning } from "@shared/hosted/contractMode";
import { calendarsOf, playerFacts, rosteredOf } from "./contractOffseason";
import { recordContractEvents } from "./contractHistory";
import { addPlayer } from "./rosterEngine";
import { holdStateFor } from "./playerCopies";
import { milbHoldProblem } from "./draftHolds";
import { auctionProspectIds } from "./rosterStatus";
import { startupAuctionSettings } from "./auctionEngine";
import { checkPool } from "./poolGate";
import { twoWayRule, canonicalPlayerId } from "./twoWay";
import { leagueRules } from "./eligibility";
import { gameFor } from "./fun/dynastyShell";
import { rosterLimit, leaguePhase, pastCutDownOn } from "./fun/freeAgency";
import { postSystemMessage } from "./fun/onboarding";
import { notSampleLeague } from "./leagueScope";
import { jobLeagueRows, type JobScope } from "./jobScope";
import { lockLeague, requireLockedLeague } from "./rows";

/** The auction's tables are there (migration 0136 applied). */
export async function blindAuctionReady(db: HostedDb): Promise<boolean> {
  return (await tableExists(db, BLIND_LOTS_TABLE)) && (await tableExists(db, BLIND_BIDS_TABLE));
}

const ms = (v: unknown): number => new Date(v as string | number | Date).getTime();
const num = (v: unknown): number | null => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));

const lotFacts = (r: any): BlindLotFacts => ({
  id: String(r.id), playerId: String(r.playerId), nominatedBy: String(r.nominatedBy), nominatedOn: String(r.nominatedOn).slice(0, 10), nominatedAtMs: ms(r.nominatedAt), closesAtMs: ms(r.closesAt),
  status: r.status === "awarded" ? "awarded" : r.status === "unsold" ? "unsold" : "open", winnerFranchiseId: r.winnerFranchiseId ? String(r.winnerFranchiseId) : null,
  price: num(r.price), years: num(r.years), bidCount: num(r.bidCount), awardedAtMs: r.awardedAt ? ms(r.awardedAt) : null,
});

const bidFacts = (r: any): BlindBidFacts => ({
  lotId: String(r.lotId), franchiseId: String(r.franchiseId), salary: Number(r.salary), years: Number(r.years), atMs: ms(r.salaryAt),
  result: r.result === "won" || r.result === "lost" || r.result === "void" ? r.result : null, voidReason: r.voidReason ?? null,
});

/** The auction as it stands in a league: every team's room to bid, this season's lots and the window. No bids. */
interface AuctionState {
  s: BlindAuctionSettings;
  /** The league's settings as the auction reads them (withStartupAuctionPrices). */
  settings: any;
  season: number;
  unit: string;
  today: string;
  teams: { franchiseId: string; name: string; abbr: string }[];
  books: Map<string, BlindTeamBooks>;
  lots: BlindLotFacts[];
  window: BlindWindow;
}

async function loadState(db: HostedDb, league: any, nowMs: number): Promise<AuctionState> {
  const cap = contractCapOf(league);
  const season = Number(league.seasonYear);
  // The startup auction's minimum bid and increment (AU4), from its row for a league scheduled before they were saved.
  const saved = (league.settings as any)?.draft?.auction;
  const settings: any = withStartupAuctionPrices(league.settings ?? {}, saved?.minBid != null && saved?.increment != null ? null : await startupAuctionSettings(db, league.id).catch(() => null));
  const s = resolveBlindAuction(settings);
  const { cal, next } = calendarsOf(league);
  const last = lastRolloverOf(settings);
  // Before the first rollover the league is in its startup season and the auction's season is the next one.
  const [contracts, ledger, franchises, rostered, lotRows] = await Promise.all([
    loadContracts(db, league.id), loadLedger(db, league.id),
    db.select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)) as Promise<{ id: string; name: string; abbrev: string | null }[]>,
    rosteredOf(db, league.id),
    db.select().from(hostedBlindLots).where(and(eq(hostedBlindLots.leagueId, league.id), eq(hostedBlindLots.season, season))) as Promise<any[]>,
  ]);
  const rosters = Array.from(rostered, ([key, slot]) => ({ franchiseId: key.slice(0, key.indexOf(":")), slot }));
  const books = blindTeamBooks({
    settings, season, cap, contracts, ledger, rosters, franchiseIds: franchises.map((f) => String(f.id)),
    rosterLimit: rosterLimit(gameFor(league), leagueRules(league), leaguePhase(league, nowMs), pastCutDownOn(league, nowMs)),
  });
  const lots = lotRows.map(lotFacts);
  const today = etDate(nowMs);
  const window = blindAuctionWindow({ cal, next, season, last, today, rostersFull: blindRostersFull(books), nominationDays: lots.map((l) => l.nominatedOn), settings: s });
  return {
    s, settings, season, unit: cap.config.capUnit, today, books, lots, window,
    teams: franchises.map((f) => ({ franchiseId: String(f.id), name: String(f.name), abbr: franchiseAbbr(String(f.name), f.abbrev) })),
  };
}

/** Why this league has no blind auction to run, or null. */
function offLine(settings: unknown): string | null {
  if (!contractModeOn(settings)) return BLIND_NO_CONTRACTS;
  return resolveBlindAuction(settings).on ? null : BLIND_NOT_BLIND;
}

/**
 * The window of a league whose Free-Agent Auction is Blind Daily, or null (a live auction, a league with no contracts,
 * or the tables are not there yet). The Front Office reads it to know whether the auction is ahead, open or over; the
 * calendar alone cannot say, because the auction also ends once every roster is full or after the quiet days.
 */
export async function blindAuctionWindowOf(db: HostedDb, league: any, nowMs = clockNow()): Promise<BlindWindow | null> {
  if (offLine(league.settings) || !(await blindAuctionReady(db))) return null;
  return (await loadState(db, league, nowMs)).window;
}

// ── The read ─────────────────────────────────────────────────────────────────

/**
 * GET /api/hosted/leagues/:id/contracts/blind-auction: the Free-Agent Auction for one viewer. Blind on the server: the
 * only bid rows read are the viewer's own team's, so no other team's bid, salary or years can be in the answer. Any
 * league gets an answer: `on` false where the auction is live (or the league signs no contracts), `ready` false until
 * the tables exist.
 */
export async function blindAuctionRead(db: HostedDb, league: any, viewer: { franchiseId: string | null }, opts: { nowMs?: number } = {}): Promise<BlindAuctionPage> {
  const season = Number(league.seasonYear);
  const off = offLine(league.settings);
  if (off) return blindAuctionOff(season, off);
  if (!(await blindAuctionReady(db))) return blindAuctionOff(season, BLIND_NOT_READY, { on: true });
  const nowMs = opts.nowMs ?? clockNow();
  const state = await loadState(db, league, nowMs);
  const mine = viewer.franchiseId && state.books.has(viewer.franchiseId) ? viewer.franchiseId : null;
  const lotIds = state.lots.map((l) => l.id);
  const bidRows: any[] = mine && lotIds.length
    ? await db.select().from(hostedBlindBids).where(and(eq(hostedBlindBids.leagueId, league.id), eq(hostedBlindBids.franchiseId, mine), inArray(hostedBlindBids.lotId, lotIds)))
    : [];
  const facts = await playerFacts(db, Array.from(new Set(state.lots.map((l) => l.playerId))));
  const players = new Map<string, BlindPlayerFacts>(Array.from(facts, ([id, f]) => [id, {
    name: f.name, positions: positionOverrideOf(league.settings, id) ?? f.positions, mlbTeam: f.mlbTeam, age: seasonAge(f.birthDate, season) ?? f.age,
  }] as [string, BlindPlayerFacts]));
  const books: BlindBooks = { settings: state.settings, unit: state.unit, nowMs, today: state.today, window: state.window, teams: state.teams, books: state.books, lots: state.lots, bids: bidRows.map(bidFacts), players };
  return blindAuctionPage(books, { franchiseId: mine });
}

// ── The writes ───────────────────────────────────────────────────────────────

/** The league row, locked: one auction write or award at a time per league. Refuses where there is no blind auction. */
async function lockAuctionLeague(tx: HostedDb, leagueId: string): Promise<any> {
  const fresh = await requireLockedLeague(tx, leagueId);
  const off = offLine(fresh.settings);
  if (off) throw err("no_blind_auction", off);
  return fresh;
}

const askOf = (ask: { salary?: unknown; years?: unknown }) => ({ salary: Number(ask?.salary), years: Number(ask?.years) });

export interface BlindWriteResult { lotId: string; playerId: string; name: string; /** "$50 a year for 3 years", or null after a withdrawal. */ bid: string | null; closesAt: string }

/**
 * Nominate a free agent { playerId, salary, years }: one a team a day (Eastern) while the auction is open. The
 * nominating team must bid, so its bid is checked and saved with the lot; bidding closes 24 hours later.
 */
export async function nominateBlind(db: HostedDb, league: { id: string }, franchiseId: string, ask: { playerId: string; salary: unknown; years: unknown }, actorUserId: string, nowMs = clockNow()): Promise<BlindWriteResult> {
  if (!(await blindAuctionReady(db))) throw err("not_ready", BLIND_NOT_READY);
  const out = await db.transaction(async (tx) => {
    const fresh = await lockAuctionLeague(tx, league.id);
    const state = await loadState(tx, fresh, nowMs);
    const team = state.teams.find((t) => t.franchiseId === franchiseId);
    if (!team) throw err("bad_franchise", BLIND_NO_TEAM);
    { const locked = ownMoveLockRefusal(fresh.settings, franchiseId); if (locked) throw err("team_locked", locked); }
    const playerId = canonicalPlayerId(String(ask.playerId ?? ""), twoWayRule(fresh.settings));
    const facts = playerId ? (await playerFacts(tx, [playerId])).get(playerId) : undefined;
    if (!facts) throw err("not_found", "That player was not found.");
    const [hold, pool, prospects] = await Promise.all([holdStateFor(tx, fresh, franchiseId, playerId), checkPool(tx, fresh.settings, playerId), auctionProspectIds(tx, fresh, [playerId])]);
    const bid = askOf(ask);
    const problem = blindNominationProblem({
      window: state.window, settings: state.s, nominatedToday: state.lots.filter((l) => l.nominatedBy === franchiseId && l.nominatedOn === state.today).length,
      player: { name: facts.name, rostered: hold !== "open", poolMessage: pool.ok ? null : pool.message ?? "That player is outside this league's pool.", onLot: state.lots.some((l) => l.status === "open" && l.playerId === playerId), prospect: prospects.has(playerId) },
    }) ?? blindBidProblem(bid, state.books.get(franchiseId), state.s, state.unit);
    if (problem) throw err("blind_refused", problem);
    // PD2: a split league's MiLB draft still to finish holds every player its pool would offer.
    { const milb = await milbHoldProblem(tx, fresh.id, playerId, { name: facts.name }); if (milb) throw err("blind_refused", milb); }
    const closesAtMs = blindLotClosesAt(nowMs, state.window.openingDay, state.s.lotMs);
    const [lot] = await tx.insert(hostedBlindLots).values({
      leagueId: fresh.id, season: state.season, playerId, nominatedBy: franchiseId, nominatedOn: state.today, nominatedAt: new Date(nowMs), closesAt: new Date(closesAtMs), createdAt: new Date(nowMs),
    }).returning({ id: hostedBlindLots.id });
    await tx.insert(hostedBlindBids).values({ lotId: lot.id, leagueId: fresh.id, franchiseId, salary: String(bid.salary), years: bid.years, salaryAt: new Date(nowMs), createdAt: new Date(nowMs), updatedAt: new Date(nowMs) });
    // The log names the player and who put him up, never the bid.
    await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId, action: "blind_lot_nominated", payload: { lotId: lot.id, playerId, name: facts.name, franchiseId, franchiseName: team.name, season: state.season, closesAt: new Date(closesAtMs).toISOString() } });
    return {
      result: { lotId: String(lot.id), playerId, name: facts.name, bid: blindBidLine(bid, state.unit), closesAt: new Date(closesAtMs).toISOString() },
      chat: blindNominatedChat({ team: team.name, player: facts.name, closesAtMs }),
    };
  });
  await postSystemMessage(db, league.id, out.chat).catch(() => {});
  return out.result;
}

/** A lot that is open for bids now, or the refusal. */
async function openLot(tx: HostedDb, leagueId: string, lotId: string, nowMs: number): Promise<BlindLotFacts> {
  const [row] = /^[0-9a-f-]{36}$/i.test(lotId) ? await tx.select().from(hostedBlindLots).where(and(eq(hostedBlindLots.id, lotId), eq(hostedBlindLots.leagueId, leagueId))) : [];
  if (!row) throw err("not_found", BLIND_LOT_GONE);
  const lot = lotFacts(row);
  if (lot.status !== "open" || nowMs >= lot.closesAtMs) throw err("bidding_closed", BLIND_BIDDING_CLOSED);
  return lot;
}

const myBid = async (tx: HostedDb, lotId: string, franchiseId: string): Promise<any | null> =>
  (await tx.select().from(hostedBlindBids).where(and(eq(hostedBlindBids.lotId, lotId), eq(hostedBlindBids.franchiseId, franchiseId))))[0] ?? null;

/**
 * Place a bid on a player up for bid, or change the one the team has { lotId, salary, years }, until bidding closes.
 * The cap, the roster spot and the contract slot are checked now and again at the award. A bid's value is its salary
 * and its years together (blindBidValue), so a change to either takes its place in line from now (a tie in value goes
 * to the earlier bid); saving the same salary and years keeps it.
 */
export async function placeBlindBid(db: HostedDb, league: { id: string }, franchiseId: string, ask: { lotId: string; salary: unknown; years: unknown }, nowMs = clockNow()): Promise<BlindWriteResult> {
  if (!(await blindAuctionReady(db))) throw err("not_ready", BLIND_NOT_READY);
  return db.transaction(async (tx) => {
    const fresh = await lockAuctionLeague(tx, league.id);
    const lot = await openLot(tx, fresh.id, String(ask.lotId ?? ""), nowMs);
    const state = await loadState(tx, fresh, nowMs);
    if (!state.books.has(franchiseId)) throw err("bad_franchise", BLIND_NO_TEAM);
    { const locked = ownMoveLockRefusal(fresh.settings, franchiseId); if (locked) throw err("team_locked", locked); }
    const bid = askOf(ask);
    const name = (await playerFacts(tx, [lot.playerId])).get(lot.playerId)?.name ?? lot.playerId;
    const hold = await holdStateFor(tx, fresh, franchiseId, lot.playerId);
    const problem = (hold === "open" ? null : holdProblemMessage(hold, name)) ?? (await milbHoldProblem(tx, fresh.id, lot.playerId, { name })) ?? blindBidProblem(bid, state.books.get(franchiseId), state.s, state.unit);
    if (problem) throw err("blind_refused", problem);
    const existing = await myBid(tx, lot.id, franchiseId);
    if (existing) {
      const moved = Number(existing.salary) !== bid.salary || Number(existing.years) !== bid.years;
      await tx.update(hostedBlindBids).set({ salary: String(bid.salary), years: bid.years, updatedAt: new Date(nowMs), ...(moved ? { salaryAt: new Date(nowMs) } : {}) }).where(eq(hostedBlindBids.id, existing.id));
    } else {
      await tx.insert(hostedBlindBids).values({ lotId: lot.id, leagueId: fresh.id, franchiseId, salary: String(bid.salary), years: bid.years, salaryAt: new Date(nowMs), createdAt: new Date(nowMs), updatedAt: new Date(nowMs) });
    }
    return { lotId: lot.id, playerId: lot.playerId, name, bid: blindBidLine(bid, state.unit), closesAt: new Date(lot.closesAtMs).toISOString() };
  });
}

/** Withdraw the team's bid { lotId } before bidding closes. The nominating team's bid stays in. */
export async function withdrawBlindBid(db: HostedDb, league: { id: string }, franchiseId: string, lotId: string, nowMs = clockNow()): Promise<BlindWriteResult> {
  if (!(await blindAuctionReady(db))) throw err("not_ready", BLIND_NOT_READY);
  return db.transaction(async (tx) => {
    const fresh = await lockAuctionLeague(tx, league.id);
    const lot = await openLot(tx, fresh.id, String(lotId ?? ""), nowMs);
    if (lot.nominatedBy === franchiseId) throw err("nominator_bid", BLIND_NOMINATOR_KEEPS);
    const existing = await myBid(tx, lot.id, franchiseId);
    if (!existing) throw err("not_found", BLIND_NO_BID);
    await tx.delete(hostedBlindBids).where(eq(hostedBlindBids.id, existing.id));
    const name = (await playerFacts(tx, [lot.playerId])).get(lot.playerId)?.name ?? lot.playerId;
    return { lotId: lot.id, playerId: lot.playerId, name, bid: null, closesAt: new Date(lot.closesAtMs).toISOString() };
  });
}

// ── The award ────────────────────────────────────────────────────────────────

export type BlindAwardOutcome = "awarded" | "unsold" | "skipped";

/**
 * Award one lot whose bidding has closed. Every bid is checked again against the team's books as they stand now (the
 * teams that won earlier lots have less room), a bid that no longer fits is void, and the valid bid with the highest
 * value wins for its years, at the lowest salary whose value beats the next valid bid's by the minimum raise (a lone
 * bid pays its own salary; shared/hosted/blindAuction.ts blindPrice). The winner signs through the roster engine; if that signing is
 * refused (the engine's own cap or roster gate), that bid is void too and the next one wins. With no valid bid he stays
 * a free agent. Safe to run twice: the lot is re-read as open under the league lock, so it is awarded once.
 */
export async function awardBlindLot(db: HostedDb, lotId: string, nowMs = clockNow()): Promise<BlindAwardOutcome> {
  if (!(await blindAuctionReady(db))) return "skipped";
  const [seen] = await db.select({ leagueId: hostedBlindLots.leagueId }).from(hostedBlindLots).where(eq(hostedBlindLots.id, lotId));
  if (!seen) return "skipped";
  const out = await db.transaction(async (tx) => {
    const fresh = await lockLeague(tx, seen.leagueId);
    if (!fresh || !contractModeOn(fresh.settings)) return null;
    const [row] = await tx.select().from(hostedBlindLots).where(and(eq(hostedBlindLots.id, lotId), eq(hostedBlindLots.status, "open"), lte(hostedBlindLots.closesAt, new Date(nowMs))));
    if (!row) return null;
    const lot = lotFacts(row);
    const state = await loadState(tx, fresh, nowMs);
    const bids: (BlindBidFacts & { id: string })[] = (await tx.select().from(hostedBlindBids).where(eq(hostedBlindBids.lotId, lot.id))).map((r) => ({ ...bidFacts(r), id: String(r.id) }));
    const name = (await playerFacts(tx, [lot.playerId])).get(lot.playerId)?.name ?? lot.playerId;
    const teamName = (franchiseId: string) => state.teams.find((t) => t.franchiseId === franchiseId)?.name ?? "A team";

    // Each team's own reason it can no longer sign him, found once: he left the pool of free agents, or its books.
    const holds = new Map<string, string | null>();
    for (const b of bids) { const hold = await holdStateFor(tx, fresh, b.franchiseId, lot.playerId); holds.set(b.franchiseId, hold === "open" ? null : holdProblemMessage(hold, name) ?? `${name} is no longer a free agent.`); }
    const refused = new Map<string, string>();
    const problem = (b: BlindBidFacts) => refused.get(b.franchiseId) ?? holds.get(b.franchiseId) ?? blindBidProblem(b, state.books.get(b.franchiseId), state.s, state.unit);

    let award = awardOf(bids, problem, state.s);
    while (award.winner && award.price != null) {
      const w = award.winner;
      try {
        // A savepoint: a refusal rolls back only this signing, and the next bid is tried.
        await addPlayer(tx, fresh.id, w.franchiseId, lot.playerId, { salary: award.price, years: w.years, via: "draft", season: state.season, actorUserId: "system" });
        // The deal locks the league's salary terms now: its own type where the league offers one, floating
        // under Team's Choice (a blind bid names no type yet).
        await lockSigningTerms(tx, fresh.id, lot.playerId, salaryTermsAtSigning(fresh.settings, defaultSalaryKind(fresh.settings)));
        break;
      } catch (e) {
        if (!(e instanceof DraftEngineError)) throw e;
        refused.set(w.franchiseId, e.message);
        award = awardOf(bids, problem, state.s);
      }
    }

    const voidWhy = new Map(award.voided.map((v) => [v.bid.franchiseId, v.why] as [string, string]));
    for (const b of bids) {
      const result = award.winner?.franchiseId === b.franchiseId ? "won" : voidWhy.has(b.franchiseId) ? "void" : "lost";
      await tx.update(hostedBlindBids).set({ result, voidReason: voidWhy.get(b.franchiseId) ?? null, updatedAt: new Date(nowMs) }).where(eq(hostedBlindBids.id, b.id));
    }
    const w = award.winner;
    const closed = await tx.update(hostedBlindLots).set({
      status: w ? "awarded" : "unsold", winnerFranchiseId: w?.franchiseId ?? null, price: w && award.price != null ? String(award.price) : null, years: w?.years ?? null, bidCount: award.bids, awardedAt: new Date(nowMs),
    }).where(and(eq(hostedBlindLots.id, lot.id), eq(hostedBlindLots.status, "open"))).returning({ id: hostedBlindLots.id });
    if (!closed.length) throw err("bad_state", "the lot was awarded elsewhere");
    if (!w || award.price == null) {
      await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId: "system", action: "blind_lot_unsold", payload: { lotId: lot.id, playerId: lot.playerId, name, season: state.season, bids: award.bids } });
      return { outcome: "unsold" as const, leagueId: String(fresh.id), chat: blindUnsoldChat({ player: name }) };
    }
    await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId: "system", action: "blind_lot_awarded", payload: { lotId: lot.id, playerId: lot.playerId, name, franchiseId: w.franchiseId, franchiseName: teamName(w.franchiseId), salary: award.price, years: w.years, bids: award.bids, season: state.season } });
    await recordContractEvents(tx, fresh, [{ playerId: lot.playerId, franchiseId: w.franchiseId, event: "signed", season: state.season, salary: award.price, years: w.years, startSeason: state.season, actorUserId: "system", detail: { via: "auction", bid: w.salary } }], nowMs);
    return { outcome: "awarded" as const, leagueId: String(fresh.id), chat: blindAwardChat({ team: teamName(w.franchiseId), player: name, years: w.years, price: award.price, bids: award.bids }, state.unit) };
  });
  if (!out) return "skipped";
  await postSystemMessage(db, out.leagueId, out.chat).catch(() => {});
  return out.outcome;
}

export interface BlindAuctionRun { due: number; awarded: number; unsold: number; errors: { lotId: string; message: string }[] }

/**
 * The job's step: award every open lot whose bidding has closed, in the order they close (a team that wins an earlier
 * lot has less room for a later one). Never a sample league (frozen on its own day) or a demo league (its own 2026
 * clock); `scope.leagueId` runs it for that one league on the clock passed in. Safe to rerun: an awarded lot is not open.
 */
export async function runBlindAuctions(db: HostedDb, nowMs = clockNow(), scope: JobScope = {}): Promise<BlindAuctionRun> {
  const out: BlindAuctionRun = { due: 0, awarded: 0, unsold: 0, errors: [] };
  if (!(await blindAuctionReady(db))) return out;
  const due: { id: string }[] = await db.select({ id: hostedBlindLots.id }).from(hostedBlindLots).where(and(
    eq(hostedBlindLots.status, "open"), lte(hostedBlindLots.closesAt, new Date(nowMs)), jobLeagueRows(hostedBlindLots.leagueId, scope),
    ...(scope.leagueId ? [] : [notSampleLeague(hostedBlindLots.leagueId)]),
  )).orderBy(asc(hostedBlindLots.closesAt), asc(hostedBlindLots.nominatedAt), asc(hostedBlindLots.id));
  out.due = due.length;
  for (const lot of due) {
    try {
      const r = await awardBlindLot(db, String(lot.id), nowMs);
      if (r === "awarded") out.awarded++;
      else if (r === "unsold") out.unsold++;
    } catch (e) { out.errors.push({ lotId: String(lot.id), message: e instanceof Error ? e.message : String(e) }); }
  }
  return out;
}
