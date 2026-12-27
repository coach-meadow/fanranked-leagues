/**
 * Roster engine (FR-ROS-1..5, D3 "Salary Cap Forward"): roster ownership,
 * lineup validation with locks, contracts, dead-cap cuts, and tradeable cap
 * space over the 0031 tables. Cap complexity scales per league: leagues
 * without cap settings never touch the contract/ledger paths.
 *
 * League settings shape consumed here (settings jsonb on hosted_leagues):
 *   roster: { slots: { C:1, "1B":1, ..., UTIL:1, SP:4, RP:2, BN:5, IL:2, MiLB:5 } }
 *   cap:    { enabled: true, total: 260, cutPenaltyTiers: [0.75,0.5,0.25,0.1] }
 *   keepers:{ count: 5 }
 */
import { keeperRules, keeperCountOf } from "@shared/hosted/keeperRules";
import { clockNow } from "../lib/clock";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  hostedRosters, hostedContracts, hostedLineups, hostedCapLedger,
} from "../../shared/models/hostedRosters";
import { hostedDraftSelections, hostedDrafts, hostedLeagues, hostedLeagueAudit, hostedFranchises } from "../../shared/models/hostedLeagues";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { recordAcquire, recordRelease, forgetDraftStint } from "./rosterHistory";
import { clearCutPenaltyOnPickup } from "./deadCapPickup";
import { recordDraftLedger, keeperFactsFor, forgetDraftEntry, recordPickupLedger, recordReleaseSalary, seasonSalaryFor } from "./keeperLedger";
import { capSectionOf, contractModeOn, keptModel } from "@shared/hosted/keeperSalaryCap";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { salaryTermsAtSigning, signsAtAuction, termsEscalator } from "@shared/hosted/contractMode";
import { rookieDealFor, rookieDealsOn, lastRolloverOf } from "@shared/hosted/contractOffseason";
import { recordTransaction, playerNamesFor } from "./transactions";
import { etDate } from "./scoring/statSync";
import { hostedCapConfig, deadMoneySchedule, buildCapSheet, capHitFor, retainedCutShares, type HostedCapSettings, type CapSheet, type ContractTerms } from "@shared/hosted/contracts";
import { loadContracts, loadLedger, withTodaysSeats, contractsV2On, markYearsUnset, markPickupDeal } from "./contracts";
import { recordContractEvents } from "./contractHistory";
import type { ContractEventInput } from "@shared/hosted/contractHistory";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedDraftSelectionsV2 } from "../../shared/models/hostedDraftsV2";
import { auctionOn } from "./auctionEngine";
import { assertMoveAllowed, rosterLimitOf } from "./legality";
import { replacementSpotsFor, resolveRules, type SavedRules } from "@shared/hosted/rules";
import { assertInPool } from "./poolGate";
import { costForDraftPick, costForPickup, type Cost } from "@shared/hosted/salaryCost";
import { resolveEnforcement, addAllowed, shedAllowed, draftCapFlags } from "@shared/hosted/capEnforcement";
import { twoWayRule, canonicalPlayerId } from "./twoWay";
import { notifyWatchers } from "./fun/watchlists";
import { fitsOpenMinorsSpot, rosterStatusFor, warmStatusFacts, type RosterStatus } from "./rosterStatus";
import { saveDraftOptions } from "./draftOptions";
import { draftOptionsOf, filledAtPick, isOfflineDraft } from "@shared/hosted/draftMath";
import { bestBallLeagueOn } from "@shared/hosted/bestBallLeague";
import { isIlSlot, isMinorsSlot, isNaSlot, isTaxiSlot, addLandingSlot, countsAsReserve, leagueRosterSlotsOf, openMinorsSpots, openReserveSpots, reserveRosterOf, rowsHeldAgainstLimit, type AddLanding } from "@shared/hosted/rosterSlots";
import { resolveCopies, holdState } from "@shared/hosted/playerPool";
import { assertCanHold, lockPlayerForAdd } from "./playerCopies";
import { milbHoldProblem } from "./draftHolds";
import { postSystemMessage } from "./fun/onboarding";
import { MINORS_PICK_SLOT, bestSpot, rosterSlotForPick, spotsFor, type SpotFit } from "@shared/hosted/draftRun";
import { openSpotsNow } from "./draftRun";
import { eligiblePositionsFor } from "./eligibility";
import { draftById, leagueById, rosteredOwnersOf } from "./rows";

type LeagueRow = typeof hostedLeagues.$inferSelect;
/** The league as a roster write reads it: the row, or the parts of it a caller outside this module holds. */
type LeagueLike = { id: string; settings: unknown; name?: string; kind?: string | null; state?: string | null; seasonYear?: number | null };
type RosterRow = typeof hostedRosters.$inferSelect;
type ContractRow = typeof hostedContracts.$inferSelect;
/** A draft's pick as the fill reads it: the 0031 row, with the auction's bid where the 0067 columns exist. */
type SelectionRow = typeof hostedDraftSelections.$inferSelect & { bid?: number | string | null };

export interface LeagueConfig {
  roster?: { slots?: Record<string, number> };
  cap?: Record<string, unknown>;
  keepers?: { count?: number };
}

/** Contract engine (plan 1.5): the cap wizard's config plus the legacy fields. */
function capConfig(settings: LeagueConfig): HostedCapSettings | null {
  return hostedCapConfig(settings);
}

/** `league`, where the caller holds it: a league that counts the Bench as reserve reads today's seats (withTodaysSeats). */
async function sheetFor(db: HostedDb, leagueId: string, franchiseId: string, season: number, cap: HostedCapSettings, league?: { id: string; settings?: unknown; seasonYear?: number | null }): Promise<CapSheet> {
  const [contracts, ledger] = await Promise.all([loadContracts(db, leagueId).then((c) => (league ? withTodaysSeats(db, league, c) : c)), loadLedger(db, leagueId)]);
  return buildCapSheet(franchiseId, contracts, ledger, cap, season);
}

async function loadLeague(tx: HostedDb, leagueId: string): Promise<LeagueRow> {
  const league = await leagueById(tx, leagueId);
  if (!league) throw err("not_found", `league ${leagueId} not found`);
  return league;
}

// ── Draft -> rosters (the P1/P2 seam) ────────────────────────────────────────

/** Reserve spot counts from either roster shape (the fun game's rosterSlots or a dynasty league's roster.slots). */
export function reserveCaps(settings: unknown): { minors: number; taxi: number; na: number } {
  const game = spreadOf(fieldAt(settings, "game", "rosterSlots"));
  const roster = spreadOf(fieldAt(settings, "roster", "slots"));
  const n = (k: string) => Math.max(0, Number(game[k] ?? roster[k] ?? 0) || 0);
  return { minors: n("MiLB"), taxi: n("TAXI"), na: n("NA") };
}

/** Gives back the reserve spot reserveSlotFor counted, when the row it was for did not take it. */
function unbump(held: { minors: number; taxi: number; na: number }, slot: string): void {
  if (slot === "minors") held.minors--;
  else if (slot === "TAXI") held.taxi--;
  else if (slot === "NA") held.na--;
}

/** Where a reserve pick lands: MiLB while there is room, then TAXI and NA when he fits them, then the bench. Bumps the count it uses. */
export function reserveSlotFor(held: { minors: number; taxi: number; na: number }, caps: { minors: number; taxi: number; na: number }, fit?: { taxiOk: boolean; notActive: boolean }): string {
  if (held.minors < caps.minors) { held.minors++; return "minors"; }
  if (held.taxi < caps.taxi && fit?.taxiOk) { held.taxi++; return "TAXI"; }
  if (held.na < caps.na && fit?.notActive) { held.na++; return "NA"; }
  return "bench";
}

/**
 * Where one drafted player lands (the rule both the pick-by-pick fill and the fill at the draft's end use): a MiLB
 * (reserve) draft pick takes a reserve spot (reserveSlotFor); a rookie or startup pick takes the Minors spot only when he
 * meets the league's minors rule (minorsOk, PD5), else the Taxi or NA spot he fits; every other pick goes to the bench.
 * `held` is the team's reserve spots in use, bumped for the one this takes.
 */
function draftPickSlot(draftType: string, caps: { minors: number; taxi: number; na: number }, held: { minors: number; taxi: number; na: number }, fit?: { taxiOk: boolean; notActive: boolean; minorsOk?: boolean }): string {
  if (draftType === "reserve") return reserveSlotFor(held, caps, fit);
  if ((draftType === "rookie" || draftType === "startup") && caps.minors + caps.taxi + caps.na > 0) return reserveSlotFor(held, fit?.minorsOk ? caps : { ...caps, minors: 0 }, fit);
  return "bench";
}

/**
 * Does this draft put each pick on his team's roster the moment it is made? A startup or rookie snake draft of a dynasty, keeper or redraft league, before its season
 * opens. Left to the fill at the draft's end: a league with a salary cap or contracts (a pick's contract is signed
 * there, with the cap check across every pick), an offline draft (the commissioner enters picks out of order), a best
 * ball league, MiLB and supplemental drafts (they run in season, where a roster row starts scoring), and the other kinds.
 * Auctions never come here: their lots are written by auctionEngine. Pure.
 */
export function fillsRosterAtPick(draft: { type?: string | null; mode?: string | null }, league: { kind?: string | null; state?: string | null; settings?: unknown }): boolean {
  if (league.kind && league.kind !== "dynasty") return false;
  if (draft.type !== "startup" && draft.type !== "rookie") return false;
  if (isOfflineDraft(draft) || league.state === "in_season") return false;
  if (bestBallLeagueOn(league.settings) || capConfig(league.settings as LeagueConfig)) return false;
  return true;
}

/**
 * A pick goes onto his team's roster as it is made (fillsRosterAtPick), inside the pick's transaction. His spot follows
 * draftPickSlot from memory only (rosterStatusFor storedOnly): a pick never waits on statsapi. When a fact his Minors
 * spot needs is not in memory he goes to the bench and the fill at the draft's end judges him again (rosterSettle). A
 * player another team already holds (a free-agent add that won the race) refuses the pick, as the board would. The
 * first such pick is kept as rosterFillFrom, so the fill at the end adds only the picks before it. No-op for other drafts.
 */
export async function fillDraftPick(tx: HostedDb, draft: { id: string; leagueId: string; type?: string | null; mode?: string | null }, pick: { pickNo: number; franchiseId: string; playerId: string; /** Into a Roster Spot: the spot the pick was placed in (draftRun.bestSpot), which wins over the bench-or-Minors placement. */ slot?: string | null }): Promise<void> {
  if (String(pick.playerId).startsWith("forfeit:")) return;
  const league = await loadLeague(tx, draft.leagueId);
  if (!fillsRosterAtPick(draft, league)) return;
  await lockPlayerForAdd(tx, league.id, pick.playerId);
  const holders: string[] = (await tx.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, pick.playerId)))).map((r: { franchiseId: string }) => String(r.franchiseId));
  const hold = holdState(holders, String(pick.franchiseId), resolveCopies(league.settings));
  if (hold === "full") throw err("player_taken", "That player is already on a roster.");
  let settle = false;
  let minorsPlaced = false;
  if (hold === "open") {
    const caps = reserveCaps(league.settings);
    let slot = pick.slot ? rosterSlotForPick(pick.slot) : "bench";
    if (!pick.slot && caps.minors + caps.taxi + caps.na > 0) {
      const held = { minors: 0, taxi: 0, na: 0 };
      for (const r of await tx.select({ slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, pick.franchiseId)))) {
        if (isMinorsSlot(r.slot)) held.minors++;
        else if (isTaxiSlot(r.slot)) held.taxi++;
        else if (isNaSlot(r.slot)) held.na++;
      }
      let f: RosterStatus | undefined;
      try { f = (await rosterStatusFor(tx, league, [{ playerId: pick.playerId, slot: null }], { write: false, storedOnly: true })).get(pick.playerId); } catch (e) { console.warn("[rosterEngine] pick fit unavailable:", e); }
      if (!f || f.partial) settle = true;
      else slot = draftPickSlot(String(draft.type), caps, held, f);
    }
    minorsPlaced = !pick.slot && isMinorsSlot(slot);
    await tx.insert(hostedRosters).values({ leagueId: league.id, franchiseId: pick.franchiseId, playerId: pick.playerId, slot, acquiredVia: "draft", acquiredAt: new Date(clockNow()) });
    // He holds from the day he was picked (the fill at the end dates its picks by the draft's completion).
    await recordAcquire(tx, { leagueId: league.id, franchiseId: pick.franchiseId, playerId: pick.playerId, via: "draft", on: etDate(clockNow()) });
  }
  const [row] = await tx.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, draft.id));
  const o = draftOptionsOf(row);
  const patch: { rosterFillFrom?: number; rosterFilledEarly?: number[]; rosterSettle?: number[]; pickSlots?: Record<string, string> } = {};
  // A pick the fill put in a Minors spot does not count toward a full roster (Draft Setup's run rules, draftRun.ts).
  if (minorsPlaced && o.fillBase) patch.pickSlots = { ...(o.pickSlots ?? {}), [String(pick.pickNo)]: MINORS_PICK_SLOT };
  // rosterFillFrom is never lowered (the picks before it, made before rosters filled by the pick, fill at the end); a
  // pick below it made now (a skipped pick made up, a pick re-made after an undo) is listed on its own.
  if (o.rosterFillFrom == null) patch.rosterFillFrom = Number(pick.pickNo);
  else if (!filledAtPick(o, Number(pick.pickNo))) patch.rosterFilledEarly = [...(o.rosterFilledEarly ?? []), Number(pick.pickNo)].sort((a, b) => a - b);
  if (settle) patch.rosterSettle = Array.from(new Set([...(o.rosterSettle ?? []), Number(pick.pickNo)])).sort((a, b) => a - b);
  if (Object.keys(patch).length) await saveDraftOptions(tx, draft.id, patch);
}

/**
 * Before a manager's pick opens its transaction: load the facts his Minors spot reads (the 40-man map, his career line)
 * into memory, waited on for at most `timeoutMs`, so fillDraftPick can place him at once. Only for a draft that fills
 * at the pick in a league with reserve spots; never throws.
 */
export async function warmDraftPickFacts(db: HostedDb, draftId: string, playerId: string, timeoutMs = 1_500): Promise<void> {
  try {
    const [draft] = await db.select({ type: hostedDrafts.type, mode: hostedDrafts.mode, leagueId: hostedDrafts.leagueId }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
    if (!draft) return;
    const [league] = await db.select({ kind: hostedLeagues.kind, state: hostedLeagues.state, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
    if (!league || !fillsRosterAtPick(draft, league)) return;
    const caps = reserveCaps(league.settings);
    if (caps.minors + caps.taxi + caps.na === 0) return;
    await warmStatusFacts(db, [playerId], timeoutMs);
  } catch (e) {
    console.warn("[rosterEngine] pick facts not warmed:", e);
  }
}

/**
 * The spot the server places a pick in, in a draft whose picks go into roster spots (draftRun.bestSpot): read inside the
 * pick's transaction, before the pick is written. His positions are this league's; his Minors status is read only when no
 * starting or bench spot takes him and a Minors spot is open, from memory (storedOnly), so a pick never waits on statsapi.
 */
export async function autoPickSpot(tx: HostedDb, draft: { id: string; leagueId: string; poolFilter?: unknown }, franchiseId: string, playerId: string): Promise<string> {
  const open = await openSpotsNow(tx, draft, franchiseId);
  const league = await loadLeague(tx, draft.leagueId);
  const fit: SpotFit = { positions: (await eligiblePositionsFor(tx, league, [playerId])).get(playerId) ?? [], minorsOk: false };
  if (!spotsFor(fit, open).length && open.some((s) => s.key === MINORS_PICK_SLOT && s.open > 0)) {
    try { fit.minorsOk = !!(await rosterStatusFor(tx, league, [{ playerId, slot: null }], { write: false, storedOnly: true })).get(playerId)?.minorsOk; } catch (e) { console.warn("[rosterEngine] minors fit unavailable:", e); }
  }
  return bestSpot(fit, open);
}

/**
 * What a named roster spot is checked against (Into a Roster Spot, draftRun.spotProblem): the player's positions in this
 * league and, for a Minors pick, whether he meets its Minors rule. Read before the pick's transaction, from memory where the Minors facts
 * are warm (warmDraftPickFacts); a fact that cannot be read leaves him out of the Minors spot, never out of the pick.
 */
export async function draftSpotFit(db: HostedDb, draftId: string, playerId: string, spot: string): Promise<SpotFit> {
  const [draft] = await db.select({ leagueId: hostedDrafts.leagueId }).from(hostedDrafts).where(eq(hostedDrafts.id, draftId));
  if (!draft) return { positions: [], minorsOk: false };
  const [league] = await db.select({ id: hostedLeagues.id, settings: hostedLeagues.settings, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (!league) return { positions: [], minorsOk: false };
  const positions = (await eligiblePositionsFor(db, league, [playerId])).get(playerId) ?? [];
  let minorsOk = false;
  // Only a Minors pick reads his status (it may wait on statsapi); every other spot goes by position.
  if (spot === MINORS_PICK_SLOT) try { minorsOk = !!(await rosterStatusFor(db, league, [{ playerId, slot: null }], { write: false })).get(playerId)?.minorsOk; } catch (e) { console.warn("[rosterEngine] minors fit unavailable:", e); }
  return { positions, minorsOk };
}

/** Populate rosters from a completed draft. Idempotent: existing ownership
 *  rows survive. In cap leagues, unsigned drafted players get 1-year
 *  contracts at the league's rookie/default scale (settings.cap.draftSalary
 *  or 1). */
export async function populateRostersFromDraft(db: HostedDb, draftId: string, opts: { fromPickNo?: number } = {}) {
  return db.transaction(async (tx) => {
    const draft = await draftById(tx, draftId);
    if (!draft) throw err("not_found", "draft not found");
    if (draft.status !== "complete") throw err("bad_state", "draft is not complete");
    const league = await loadLeague(tx, draft.leagueId);
    const cap = capConfig(league.settings as LeagueConfig);
    // Auction lots carry the bid and the podium years (0067); read them when the columns exist.
    const allSelections: SelectionRow[] = (await auctionOn(tx))
      ? await tx.select().from(hostedDraftSelectionsV2).where(eq(hostedDraftSelectionsV2.draftId, draftId))
      : await tx.select().from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draftId));
    // A refill after an undo adds only the re-made picks; the earlier ones filled rosters once already.
    const fromPickNo = opts.fromPickNo;
    const selections = fromPickNo != null ? allSelections.filter((s) => Number(s.pickNo) >= fromPickNo) : allSelections;
    // Pick by pick: picks from rosterFillFrom on went onto rosters as they were made (fillDraftPick), so the
    // fill adds none of them: a player traded or dropped during the draft stays where he went. The ones placed on the
    // bench for want of a fact (rosterSettle) are judged again here, with the full read, if still on that bench.
    const fillOpts = draftOptionsOf(draft);
    const atPick = (s: SelectionRow) => filledAtPick(fillOpts, Number(s.pickNo));
    const rosterSettle = fillOpts.rosterSettle;
    const settle = new Set<number>((rosterSettle ?? []).map(Number));
    let added = 0;
    // Reserve drafts fill reserve spots only: the minor-league spot while the team has room there, then the
    // taxi squad and the not-active spot where the player fits them, else the bench.
    const reserve = draft.type === "reserve";
    // PD5: a rookie draft pick who qualifies for a Minors spot takes an open one, as a MiLB pick does,
    // then the Taxi or NA spot he fits, then the bench. Players the team already holds fill those spots first.
    // A startup draft does the same: its prospects took no Minors spot and every team came out of a 40-round
    // startup draft 9 over its active limit, with 10 Minors spots empty.
    const rookie = draft.type === "rookie" || draft.type === "startup";
    const caps = reserve || rookie ? reserveCaps(league.settings) : { minors: 0, taxi: 0, na: 0 };
    const held = new Map<string, { minors: number; taxi: number; na: number }>();
    const heldBy = (fid: string) => { let h = held.get(fid); if (!h) { h = { minors: 0, taxi: 0, na: 0 }; held.set(fid, h); } return h; };
    if ((reserve || rookie) && caps.minors + caps.taxi + caps.na > 0) {
      for (const r of await tx.select({ franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.leagueId, draft.leagueId))) {
        if (isMinorsSlot(r.slot)) heldBy(r.franchiseId).minors++;
        else if (isTaxiSlot(r.slot)) heldBy(r.franchiseId).taxi++;
        else if (isNaSlot(r.slot)) heldBy(r.franchiseId).na++;
      }
    }
    // Hard cap at draft completion: each team's room before the draft's contracts, then every signed pick in order.
    const roomBefore = new Map<string, number>();
    const signed: { franchiseId: string; playerId: string; salary: number; pickNo: number }[] = [];
    // Contract mode: every player won at an auction waits 24 hours for his team to pick his deal's years.
    // Rookie deals (contract leagues, step 2, D7): a rookie or MiLB draft pick signs a rookie deal by his pick, 3 seasons.
    const rookieDeals = !!cap && contractModeOn(league.settings) && rookieDealsOn(cap.config) && (draft.type === "rookie" || draft.type === "reserve");
    const contractAuction = !!cap && contractModeOn(league.settings) && draft.type !== "reserve" && !rookieDeals;
    // Salary terms: a rookie deal locks the league's rookie terms; a lot won where there is nothing to pick
    // (one length, one contract type) signs that deal now; any other lot waits for Set Years, which locks its terms.
    // The every-player-kept model: a rookie floats from his first season up on a 1-year row ($0 in a Minors
    // spot, his salary the rookie salary his first season up); a lot won after the league's first rollover (the
    // Free-Agent Auction) floats too; only the startup auction's winners wait for Set Years.
    const kept = keptModel(league.settings);
    const rookieTerms = rookieDeals ? termsEscalator(salaryTermsAtSigning(league.settings, kept ? "floating" : "rookie")) : null;
    const signedNow = contractAuction ? signsAtAuction(league.settings, { rolledOver: lastRolloverOf(league.settings) != null }) : null;
    const yearsOpen: string[] = [];
    // Contract history: each new signing in a contract league (a keeper lot keeps the deal he has).
    const history: ContractEventInput[] = [];
    if (cap) {
      const [contracts0, ledger0] = await Promise.all([loadContracts(tx, draft.leagueId), loadLedger(tx, draft.leagueId)]);
      for (const fid of new Set(selections.map((x) => String(x.franchiseId)))) roomBefore.set(fid, buildCapSheet(fid, contracts0, ledger0, cap, league.seasonYear).room);
    }
    // Taxi and NA fit read the player's status (rookie, age, off an active roster); only asked for when the league has those spots.
    // Copies of each player: who holds each player now. A pick lands only when the team does not
    // have him and a copy is left; with one copy that is the one-owner index's ON CONFLICT DO NOTHING, in code.
    const copies = resolveCopies(league.settings);
    const holders = new Map<string, string[]>();
    for (const r of await rosteredOwnersOf(tx, draft.leagueId)) {
      const l = holders.get(r.playerId) ?? []; l.push(String(r.franchiseId)); holders.set(r.playerId, l);
    }
    // A rookie pick's Minors spot needs the league's minors rule (minorsOk, the rule the MiLB draft's pool is built on).
    let fit = new Map<string, { taxiOk: boolean; notActive: boolean; minorsOk?: boolean }>();
    if ((reserve && caps.taxi + caps.na > 0) || (rookie && caps.minors + caps.taxi + caps.na > 0)) {
      const ids = selections.filter((s) => !atPick(s) || settle.has(Number(s.pickNo))).map((s) => String(s.playerId)).filter((id) => !id.startsWith("forfeit:"));
      try { fit = await rosterStatusFor(tx, league, ids.map((playerId) => ({ playerId, slot: null })), { write: false }); } catch (e) { console.warn("[rosterEngine] reserve fit unavailable:", e); }
    }
    // PD1: a pick another team already holds every copy of cannot land. It is reported to the league, never
    // dropped without a word, and the keeper ledger leaves it out (the drafting team does not hold him).
    const skipped: { pickNo: number; franchiseId: string; playerId: string; holders: string[] }[] = [];
    for (const s of selections) {
      // Keeper customization: a "round 1 plus next" slot is spent with nobody in it.
      if (String(s.playerId).startsWith("forfeit:")) continue;
      if (atPick(s)) {
        if (settle.has(Number(s.pickNo)) && (reserve || rookie)) {
          const slot = draftPickSlot(String(draft.type), caps, heldBy(s.franchiseId), fit.get(String(s.playerId)));
          if (slot !== "bench") {
            const moved = await tx.update(hostedRosters).set({ slot }).where(and(
              eq(hostedRosters.leagueId, draft.leagueId), eq(hostedRosters.franchiseId, s.franchiseId), eq(hostedRosters.playerId, s.playerId),
              eq(hostedRosters.acquiredVia, "draft"), eq(hostedRosters.slot, "bench"),
            )).returning({ id: hostedRosters.id });
            // Not on that bench any more (moved, traded or dropped during the draft): the spot it would have taken stays open.
            if (!moved.length) unbump(heldBy(s.franchiseId), slot);
          }
        }
        continue;
      }
      const hold = holdState(holders.get(String(s.playerId)) ?? [], String(s.franchiseId), copies);
      if (hold === "full") skipped.push({ pickNo: Number(s.pickNo), franchiseId: String(s.franchiseId), playerId: String(s.playerId), holders: holders.get(String(s.playerId)) ?? [] });
      if (hold !== "open") continue;
      // Into a Roster Spot (Draft Setup): the spot the server placed the pick in wins over the bench-or-Minors placement.
      const named = fillOpts.pickSlots?.[String(s.pickNo)];
      const slot = named && fillOpts.placeInSlot ? rosterSlotForPick(named) : reserve || rookie ? draftPickSlot(String(draft.type), caps, heldBy(s.franchiseId), fit.get(String(s.playerId))) : "bench";
      const inserted = await tx
        .insert(hostedRosters)
        .values({
          leagueId: draft.leagueId,
          franchiseId: s.franchiseId,
          playerId: s.playerId,
          slot,
          acquiredVia: "draft",
          // The app clock, not the database's now(): a demo league lives in 2026 (server/hosted/demo) and the stint
          // start, keeper facts and the minors clock compare this with it. clockNow() is Date.now() everywhere else.
          acquiredAt: new Date(clockNow()),
        })
        .onConflictDoNothing()
        .returning({ id: hostedRosters.id });
      if (inserted.length === 0) skipped.push({ pickNo: Number(s.pickNo), franchiseId: String(s.franchiseId), playerId: String(s.playerId), holders: holders.get(String(s.playerId)) ?? [] });
      if (inserted.length > 0) {
        added++;
        holders.set(String(s.playerId), [...(holders.get(String(s.playerId)) ?? []), String(s.franchiseId)]);
        // Drafted players hold from the day the draft completed.
        await recordAcquire(tx, { leagueId: draft.leagueId, franchiseId: s.franchiseId, playerId: s.playerId, via: "draft", on: etDate(new Date(draft.completedAt ?? clockNow()).getTime()) });
        if (cap) {
          // Cost source (plan 3.1): auction bid, round table, rookie scale, or the draft salary.
          const won = s.bid != null && Number.isFinite(Number(s.bid));
          const deal = rookieDeals ? rookieDealFor(cap.config, { round: Number(s.round), slotInRound: Number(s.slotInRound), teamCount: (draft.draftOrder as unknown[])?.length ?? 12 }) : null;
          // A rookie deal's salary is the rule's ($1 for every pick, rules v2), never a winning bid: a contract league's
          // prospect drafts are snake drafts (draftMath.contractProspectDraftProblem), and a bid on an old row is not a salary.
          const cost = deal
            ? { salary: deal.salary, years: kept ? 1 : deal.years, contractType: "rookie" as const, source: "rookie" as const }
            : won
            ? { salary: Number(s.bid), years: 1, contractType: "standard" as const, source: "auction" as const }
            : draft.type === "supplemental" || draft.type === "reserve"
              ? costForPickup(league.settings, cap, null)
              : costForDraftPick(league.settings, cap, { round: Number(s.round), slotInRound: Number(s.slotInRound), teamCount: (draft.draftOrder as unknown[])?.length ?? 12, bid: null, rookie: fieldAt(capSectionOf(league.settings), "rookies") ? undefined : false });
          const rookie = cost.contractType === "rookie" ? cost.salary : null;
          const salary = cost.salary;
          const fixed = won && signedNow && Number(s.round) > 0 ? signedNow : null;
          const years = fixed ? fixed.years : cost.years;
          const inserted = await tx.insert(hostedContracts).values({
            leagueId: draft.leagueId,
            franchiseId: s.franchiseId,
            playerId: s.playerId,
            salary: String(salary),
            years,
            startSeason: league.seasonYear,
          }).onConflictDoNothing().returning({ id: hostedContracts.id });
          if (inserted.length) signed.push({ franchiseId: s.franchiseId, playerId: s.playerId, salary, pickNo: Number(s.pickNo ?? 0) });
          if (inserted.length && await contractsV2On(tx)) {
            const escalator = rookie != null ? rookieTerms : fixed ? termsEscalator(fixed.terms) : null;
            await tx.update(hostedContractsV2).set({ contractType: rookie != null ? "rookie" : "standard", acquisitionRound: Number(s.round), ...(escalator ? { escalator } : {}) }).where(eq(hostedContractsV2.id, inserted[0].id));
          }
          // A keeper loaded into the auction (round 0) keeps the deal he has; a lot won here is a new signing.
          if (inserted.length && won && contractAuction && Number(s.round) > 0 && !fixed) yearsOpen.push(inserted[0].id);
          if (inserted.length && Number(s.round) > 0) history.push({ playerId: String(s.playerId), franchiseId: String(s.franchiseId), event: "signed", season: Number(league.seasonYear), salary, years, startSeason: Number(league.seasonYear), actorUserId: "system", detail: { via: deal ? "rookie" : won ? "auction" : "draft" } });
        }
      }
    }
    await markYearsUnset(tx, yearsOpen, clockNow());
    await recordContractEvents(tx, league, history);
    // Keeper customization: the ledger remembers each player's round and whether he came in as a keeper.
    const lost = new Set(skipped.map((k) => `${k.franchiseId}:${k.playerId}`));
    if (draft.type !== "supplemental" && draft.type !== "reserve") await recordDraftLedger(tx, league, selections.filter((s) => !String(s.playerId).startsWith("forfeit:") && !lost.has(`${s.franchiseId}:${s.playerId}`)));
    if (skipped.length) await reportSkippedPicks(tx, league, draftId, skipped);
    // A pick that put a team over a hard cap is flagged, not undone: the cap sheet and the legality sweep read this row.
    const overCap = cap ? draftCapFlags(resolveEnforcement(league.settings), roomBefore, signed.sort((a, b) => a.pickNo - b.pickNo)) : {};
    if (Object.keys(overCap).length) {
      await tx.insert(hostedLeagueAudit).values({ leagueId: draft.leagueId, actorUserId: "system", action: "draft_over_cap", payload: { draftId, season: league.seasonYear, teams: overCap } });
    }
    return { added, total: selections.length, ...(Object.keys(overCap).length ? { overCap } : {}), ...(skipped.length ? { skipped } : {}) };
  });
}

/**
 * PD1: the picks a draft's fill could not seat because another team already held the player. Inside the fill's transaction; the chat line is not mirrored to Discord from here.
 */
async function reportSkippedPicks(tx: HostedDb, league: LeagueRow, draftId: string, skipped: { pickNo: number; franchiseId: string; playerId: string; holders: string[] }[]): Promise<void> {
  await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: "system", action: "draft_picks_skipped", payload: { draftId, picks: skipped } });
  const fids = Array.from(new Set(skipped.flatMap((k) => [k.franchiseId, ...k.holders])));
  const teams = new Map<string, string>((await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.id, fids))).map((f: { id: string; name: string }) => [String(f.id), String(f.name)]));
  const names = await playerNamesFor(tx, skipped.map((k) => k.playerId));
  for (const k of skipped) {
    const team = teams.get(k.franchiseId) ?? "A team";
    const holder = k.holders.map((h) => teams.get(h)).filter(Boolean).join(" and ") || "another team";
    const line = `Pick ${k.pickNo} did not reach a roster: ${holder} already had ${names[k.playerId] ?? "that player"}, so ${team} is one player short. The commissioner can seat a player with Edit a Roster.`;
    // Its own savepoint, so a chat write that fails leaves the fill standing.
    try { await tx.transaction((inner) => postSystemMessage(inner, league.id, line, { discord: false })); } catch (e) { console.warn("[rosterEngine] skipped pick line not posted:", e); }
  }
}

/**
 * Undo of a pick after a dynasty, keeper or redraft draft filled rosters: take back what the
 * fill wrote for that one pick, inside the caller's transaction. The roster row the draft added (acquiredVia "draft"),
 * the contract it signed this season, the draft stint and the keeper-ledger entry go; a player the team no longer
 * holds (traded or dropped since) is left alone. Returns whether a roster row came off.
 */
export async function unfillDraftPick(tx: HostedDb, league: { id: string; seasonYear: number }, pick: { franchiseId: string; playerId: string }): Promise<boolean> {
  const removed = await tx.delete(hostedRosters).where(and(
    eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, pick.franchiseId),
    eq(hostedRosters.playerId, pick.playerId), eq(hostedRosters.acquiredVia, "draft"),
  )).returning({ id: hostedRosters.id });
  if (removed.length === 0) return false;
  await tx.delete(hostedContracts).where(and(
    eq(hostedContracts.leagueId, league.id), eq(hostedContracts.franchiseId, pick.franchiseId),
    eq(hostedContracts.playerId, pick.playerId), eq(hostedContracts.startSeason, Number(league.seasonYear)),
  ));
  await forgetDraftStint(tx, { leagueId: league.id, franchiseId: pick.franchiseId, playerId: pick.playerId });
  await forgetDraftEntry(tx, league, pick);
  return true;
}

// ── Cap accounting ───────────────────────────────────────────────────────────

export interface CapSummary {
  capTotal: number;
  salaries: number;
  deadCap: number;
  tradedIn: number;
  tradedOut: number;
  room: number;
  /** The season's full cap sheet (plan 1.5). */
  sheet?: CapSheet;
}

function summaryFromSheet(s: CapSheet): CapSummary {
  return { capTotal: s.capTotal, salaries: s.salaries, deadCap: s.deadCap, tradedIn: s.tradedIn, tradedOut: s.tradedOut, room: s.room, sheet: s };
}

export async function capSummary(db: HostedDb, leagueId: string, franchiseId: string, season: number): Promise<CapSummary> {
  const league = await loadLeague(db, leagueId);
  const cap = capConfig(league.settings as LeagueConfig);
  if (!cap) throw err("cap_disabled", "league does not use a salary cap");
  return summaryFromSheet(await sheetFor(db, leagueId, franchiseId, season, cap, league));
}

/** D3: tradeable cap space — paired ledger entries moving room between teams. */
export async function tradeCapSpace(
  db: HostedDb,
  leagueId: string,
  fromFranchiseId: string,
  toFranchiseId: string,
  amount: number,
  season: number,
  ref: Record<string, unknown> = {},
) {
  if (!(amount > 0)) throw err("bad_amount", "cap trade amount must be positive");
  return db.transaction(async (tx) => {
    const league = await loadLeague(tx, leagueId);
    if (!capConfig(league.settings as LeagueConfig)) throw err("cap_disabled", "league does not use a salary cap");
    const giver = await capSummaryTx(tx, league, fromFranchiseId, season);
    if (giver.room < amount) throw err("insufficient_cap", `franchise has ${giver.room} cap room, needs ${amount}`);
    await tx.insert(hostedCapLedger).values([
      { leagueId, franchiseId: fromFranchiseId, season, entryType: "cap_trade_out", amount: String(amount), ref },
      { leagueId, franchiseId: toFranchiseId, season, entryType: "cap_trade_in", amount: String(amount), ref },
    ]);
    return { ok: true };
  });

  async function capSummaryTx(tx: HostedDb, league: LeagueRow, franchiseId: string, season: number): Promise<CapSummary> {
    return summaryFromSheet(await sheetFor(tx, league.id, franchiseId, season, capConfig(league.settings as LeagueConfig)!));
  }
}

// ── Roster mutations ─────────────────────────────────────────────────────────

/**
 * What a pickup signs for in a cap league: the league's pickup cost for the bid (salaryCost.costForPickup), unless Salary
 * Stays All Season gives him the salary he had earlier this season (keeperLedger.seasonSalaryFor). The one price every
 * pickup signs at: an add (signPickupContract) and a waiver award (transactionEngine.awardClaim).
 */
export async function pickupCost(tx: HostedDb, league: { id: string; seasonYear?: number | null; settings?: unknown }, cap: HostedCapSettings, playerId: string, bid: number | null | undefined): Promise<Cost> {
  const cost = costForPickup(league.settings, cap, bid ?? null);
  const carried = await seasonSalaryFor(tx, league, playerId);
  return carried == null ? cost : { ...cost, salary: carried };
}

/**
 * The contract a pickup signs in a cap league, inside the caller's transaction and before his roster row lands: the
 * pickup cost (or the salary given), refused when the team has no room under the league's Over the Cap rule. Nothing
 * in a league with no cap. addPlayer and the commissioner's Edit a Roster (fun/commish.ts, fun/retroMove.ts) both sign
 * here, so a commissioner's add carries a salary like any other pickup. A contract
 * still held for him elsewhere is refused in words, not a database error. Returns the salary signed, or null without a cap.
 */
export async function signPickupContract(
  tx: HostedDb, league: LeagueLike, franchiseId: string, playerId: string,
  opts: { season: number; salary?: number; bid?: number | null; years?: number; /** Where his row lands (addLandingSlot); the bench when left out. */ landing?: string },
): Promise<number | null> {
  const cap = capConfig(league.settings as LeagueConfig);
  if (!cap) return null;
  const salary = opts.salary ?? (await pickupCost(tx, league, cap, playerId, opts.bid)).salary;
  // He lands on the bench, so an Active Roster Cap must fit his salary too, unless the spot he lands in
  // counts as reserve (a Reserve spot, or the Bench where the league counts it as reserve): then the team cap alone.
  const { room, active } = await sheetFor(tx, league.id, franchiseId, opts.season, cap);
  const landsActive = !countsAsReserve(opts.landing ?? "bench", reserveRosterOf(league.settings));
  const gate = addAllowed(resolveEnforcement(league.settings), room, salary, cap.config.capUnit, landsActive ? active : null);
  if (!gate.ok) throw err("insufficient_cap", gate.reason ?? "over the cap");
  const [held] = await tx.select({ id: hostedContracts.id }).from(hostedContracts).where(and(eq(hostedContracts.leagueId, league.id), eq(hostedContracts.playerId, playerId)));
  if (held) throw err("conflict", "This player still has a contract on another team's books, so he cannot sign a new one");
  await tx.insert(hostedContracts).values({
    leagueId: league.id, franchiseId, playerId,
    salary: String(salary), years: opts.years ?? 1, startSeason: opts.season, escalatorPct: "0",
  });
  return salary;
}

/** After a pickup's roster row lands: a contract league marks the deal as the 1-year pickup that cuts free, and the contract history keeps the signing. */
export async function notePickupSigned(
  tx: HostedDb, league: LeagueLike, franchiseId: string, playerId: string,
  opts: { season: number; actorUserId?: string | null; byCommissioner?: boolean; cleared?: { amount: number }[] },
): Promise<void> {
  const cleared = opts.cleared ?? [];
  await markPickupDeal(tx, league, franchiseId, playerId);
  const [c] = (await loadContracts(tx, league.id, franchiseId)).filter((x) => x.playerId === playerId);
  if (c) await recordContractEvents(tx, league, [{ playerId, franchiseId, event: "signed", season: opts.season, salary: c.salary, years: c.years, startSeason: c.startSeason, actorUserId: opts.actorUserId ?? null, detail: { via: "pickup", ...(opts.byCommissioner ? { byCommissioner: true } : {}), ...(cleared.length ? { cleared: Math.round(cleared.reduce((n, x) => n + x.amount, 0) * 100) / 100 } : {}) } }]);
}

/**
 * Where a pickup's row lands, by rosterSlots.addLandingSlot: an open Minors spot he fits, else the
 * bench, else an open Reserve spot when the roster limit is reached or his salary does not fit under a hard Active Roster Cap. Nothing is read in a league with no
 * open Minors or Reserve spot, so every other add lands on the bench as before. `salary` is the pickup's price where it was read
 * here, so the signing charges the same.
 */
async function pickupLanding(tx: HostedDb, league: LeagueLike, franchiseId: string, playerId: string, cap: HostedCapSettings | null, opts: { salary?: number; bid?: number | null; season: number; via?: string }): Promise<{ slot: AddLanding; salary?: number }> {
  const reserve = reserveRosterOf(league.settings);
  const slots = leagueRosterSlotsOf(league.settings);
  const spotOpen = (held: { slot: string | null }[]) => openMinorsSpots(slots, held, reserve) + openReserveSpots(slots, held, reserve) > 0;
  if (!slots || !spotOpen([])) return { slot: "bench" };
  const rows: { slot: string | null }[] = await tx.select({ slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  if (!spotOpen(rows)) return { slot: "bench" };
  // The roster limit as the legality sweep holds it (legality.rosterLimitOf, with the IL replacement spots).
  const limit = rosterLimitOf(league as Parameters<typeof rosterLimitOf>[0]); // seasonYear may be null on this row type; passed through unchanged.
  const limitFull = limit > 0 && rowsHeldAgainstLimit(rows, reserve).length >= limit + replacementSpotsFor(resolveRules(fieldAt(league.settings, "rules") as SavedRules | null | undefined), rows);
  let activeFits = true, salary: number | undefined;
  if (cap?.activeCap != null && resolveEnforcement(league.settings).mode === "hard" && !countsAsReserve("bench", reserve)) {
    salary = opts.salary ?? (await pickupCost(tx, league, cap, playerId, opts.bid)).salary;
    const { active } = await sheetFor(tx, league.id, franchiseId, opts.season, cap);
    activeFits = !active || active.room >= salary;
  }
  // A blind auction award (via "draft") keeps its own landing: the bench, or Reserve.
  const minorsOk = opts.via !== "draft" && await fitsOpenMinorsSpot(tx, league, playerId, rows, !limitFull && activeFits);
  return { slot: addLandingSlot({ slots, rows, reserve, limitFull, activeFits, minorsOk }), ...(salary != null ? { salary } : {}) };
}

/**
 * Hold one team's roster moves to one at a time until the transaction ends, as
 * lockPlayerForAdd holds one player's adds: every limit an add reads (the roster limit, Adds per Week and Season, cap
 * room) is read under it, so two adds sent together cannot both pass on the same roster. Taken before the player's lock.
 */
export async function lockTeamRoster(db: HostedDb, leagueId: string, franchiseId: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`roster:${leagueId}`}), hashtext(${String(franchiseId)}))`);
}

/** Add a free agent. Cap leagues require room for the salary. */
export async function addPlayer(
  db: HostedDb,
  leagueId: string,
  franchiseId: string,
  rawPlayerId: string,
  opts: { salary?: number; bid?: number | null; via?: string; season: number; byCommissioner?: boolean; actorUserId?: string; overrideReason?: string | null; /** Player pool: a commissioner seating a player outside the pool on purpose. */ poolOverride?: boolean; /** The player this add dropped, already gone from the roster (Force a Drop with Each Claim). */ drop?: string | null; /** The deal's length in seasons where the signing sets it (a contract league's blind auction award, blindAuction.ts); 1 otherwise. */ years?: number },
) {
  return db.transaction(async (tx) => {
    const league = await loadLeague(tx, leagueId);
    // Two-way rule (plan 7.9): the pitcher record folds into the hitter record.
    const playerId = canonicalPlayerId(rawPlayerId, twoWayRule(league.settings));
    const cap = capConfig(league.settings as LeagueConfig);
    // One add per team at a time, before any limit is read. A draft's award (blind auction) is the draft's own write.
    if (opts.via !== "draft") await lockTeamRoster(tx, leagueId, franchiseId);
    // Copies of each player: a copy must be left and the team must not have him already.
    // WA7: under the player's add lock, so a second team adding him at the same moment waits and then finds him taken.
    await lockPlayerForAdd(tx, leagueId, playerId);
    await assertCanHold(tx, league, franchiseId, playerId, { message: "player is already on a roster in this league" });
    // PD2: while a split league's MiLB draft has not finished, nobody picks up a player its pool would offer.
    { const milb = await milbHoldProblem(tx, leagueId, playerId, { byCommissioner: opts.byCommissioner }); if (milb) throw err("milb_hold", milb); }
    // Player pool: drafts checked the frozen pool already; every other add asks the league's pool now.
    if (opts.via !== "draft") await assertInPool(tx, { id: leagueId, settings: league.settings }, playerId, { byCommissioner: opts.byCommissioner, override: opts.poolOverride, actorUserId: opts.actorUserId });
    if (opts.via !== "waiver" && opts.via !== "draft") await assertMoveAllowed(tx, league, franchiseId, { isCommissioner: opts.byCommissioner, actorUserId: opts.actorUserId, overrideReason: opts.overrideReason ?? null, pickup: { playerId, drop: opts.drop ?? null, kind: "free_agent" } });
    // An open Minors spot he fits, else the bench, else an open Reserve spot when the bench cannot take him (pickupLanding);
    // the slot rides back so the move's receipt can say where he went.
    const landing = await pickupLanding(tx, league, franchiseId, playerId, cap, opts);
    const signed = cap ? await signPickupContract(tx, league, franchiseId, playerId, { season: opts.season, salary: landing.salary ?? opts.salary, bid: opts.bid, years: opts.years, landing: landing.slot }) : null;
    const slot = landing.slot;
    await tx.insert(hostedRosters).values({
      leagueId, franchiseId, playerId, slot, acquiredVia: opts.via ?? "waiver", acquiredAt: new Date(clockNow()),
    });
    await recordAcquire(tx, { leagueId, franchiseId, playerId, via: opts.via ?? "waiver" });
    const cleared = opts.via !== "draft" ? await clearCutPenaltyOnPickup(tx, league, franchiseId, playerId, clockNow()) : [];
    if (opts.via !== "draft") await recordPickupLedger(tx, league, { franchiseId, playerId, via: (opts.via ?? "waiver") === "waiver" ? "waiver" : "fa", bid: opts.bid ?? null, salary: signed });
    // Contract mode: an in-season pickup signs a 1-year deal that cuts free, and the history keeps it.
    if (cap && opts.via !== "draft") await notePickupSigned(tx, league, franchiseId, playerId, { season: opts.season, actorUserId: opts.actorUserId, byCommissioner: opts.byCommissioner, cleared });
    await recordTransaction(tx, { leagueId, kind: "add", franchiseId, payload: { franchiseId, add: playerId, slot, names: await playerNamesFor(tx, [playerId]) }, ref: { via: opts.via ?? "waiver" } });
    return { ok: true, slot };
  });
}

/**
 * What releasing a rostered player does to his team's cap, read without writing anything: the contract that ends
 * (its row and terms) and the dead money the release books, season -> amount. releasePlayer acts on it; a waiver
 * award reads it first so it can decide the cap before it drops anyone (replay finding F7, Oct 16 2026).
 */
export async function releaseCapEffect(
  tx: HostedDb,
  league: LeagueLike,
  row: { playerId: string; franchiseId: string },
  season: number,
): Promise<{ contract: ContractRow | null; terms: ContractTerms | undefined; schedule: Record<string, number> }> {
  const cap = capConfig(league.settings as LeagueConfig);
  const none = { contract: null, terms: undefined, schedule: {} };
  if (!cap) return none;
  const { playerId, franchiseId } = row;
  const [contract] = await tx.select().from(hostedContracts).where(and(eq(hostedContracts.leagueId, league.id), eq(hostedContracts.franchiseId, franchiseId), eq(hostedContracts.playerId, playerId)));
  if (!contract) return none;
  const terms = (await loadContracts(tx, league.id, franchiseId)).find((c) => c.playerId === playerId);
  // Dead money schedule (plan 1.5): one ledger row per season it hits. The keeper engine's cap charges
  // only for dropping a player the team kept, a share of his salary this season.
  const keptPlayer = !cap.dropKeptOnly || ((await keeperFactsFor(tx, league, [row])).get(playerId)?.kept ?? 0) > 0;
  return { contract, terms, schedule: terms && keptPlayer ? deadMoneySchedule(terms, season, cap) : {} };
}

export interface ReleaseResult {
  /** The roster row that left. */
  row: RosterRow;
  /** The contract row it ended, before deletion (cap leagues). */
  contract: ContractRow | null;
  /** Its terms as the cap engine read them (the contract type rides along for a reversal). */
  terms?: ContractTerms;
  deadCap: number;
  deadMoney: Record<string, number>;
}

/**
 * The one release path: a manager's drop, a waiver award's drop and a queued drop at the day
 * boundary all leave the roster here, so every one books dead money the same way and respects the floor.
 * In cap leagues the floor gate runs before any write, so a caller that runs many drops in one transaction
 * can mark this one invalid and carry on; then the contract row goes and its dead money lands on the
 * ledger one row per season it hits. Runs inside the caller's transaction.
 */
export async function releasePlayer(
  tx: HostedDb,
  league: LeagueLike,
  franchiseId: string,
  playerId: string,
  season: number,
  opts: { nowMs?: number; actorUserId?: string | null } = {},
): Promise<ReleaseResult> {
  const leagueId: string = league.id;
  const cap = capConfig(league.settings as LeagueConfig);
  // Locked for the release: a second drop of him sent at the same moment waits here, then
  // finds him gone, so his dead money (and any retained share on a former team) books once.
  const [row] = await tx
    .select()
    .from(hostedRosters)
    .where(and(
      eq(hostedRosters.leagueId, leagueId),
      eq(hostedRosters.franchiseId, franchiseId),
      eq(hostedRosters.playerId, playerId),
    ))
    .for("update");
  if (!row) throw err("not_rostered", "player is not on this roster");
  const { contract, terms, schedule } = await releaseCapEffect(tx, league, row, season);
  // Floor (plan 3.4): in season a team under the floor may not shed salary.
  if (cap && terms) { const sheet = await sheetFor(tx, leagueId, franchiseId, season, cap); const gate = shedAllowed(resolveEnforcement(league.settings), sheet.used, sheet.floor, capHitFor(terms, season, cap.config), league.state === "in_season"); if (!gate.ok) throw err("under_floor", gate.reason ?? "under the floor"); }
  await tx.delete(hostedRosters).where(eq(hostedRosters.id, row.id));
  await recordRelease(tx, { leagueId, playerId, nowMs: opts.nowMs });
  // Hardening plan 5.4: watchers hear about the drop.
  await notifyWatchers(tx, leagueId, playerId, franchiseId);
  let deadCap = 0;
  let deadMoney: Record<string, number> = {};
  if (cap && contract) {
    await tx.delete(hostedContracts).where(eq(hostedContracts.id, contract.id));
    for (const [s, amount] of Object.entries(schedule)) {
      if (!(amount > 0)) continue;
      await tx.insert(hostedCapLedger).values({
        leagueId, franchiseId, season: Number(s),
        entryType: "dead_cap", amount: String(amount),
        ref: { playerId, contractYears: contract.years, cutSeason: season, schedule },
      });
    }
    // Retained salary: each former team's share stays on its books as dead money.
    if (terms) {
      for (const r of retainedCutShares(terms, season, cap.config)) {
        await tx.insert(hostedCapLedger).values({ leagueId, franchiseId: r.franchiseId, season: r.season, entryType: "dead_cap", amount: String(r.amount), ref: { playerId, cutSeason: season, retained: true, cutBy: franchiseId } });
      }
    }
    deadCap = schedule[String(season)] ?? 0;
    deadMoney = schedule;
    // Salary Stays All Season: the salary he leaves with is the one the next team that picks him up this season signs for.
    await recordReleaseSalary(tx, league, { franchiseId, playerId, salary: Number(contract.salary) }, opts.nowMs);
    // Contract history: the cut, with the dead money it booked season by season.
    await recordContractEvents(tx, league, [{ playerId, franchiseId, event: "cut", season, salary: Number(contract.salary), years: terms ? terms.years : Number(contract.years), startSeason: terms ? terms.startSeason : Number(contract.startSeason), actorUserId: opts.actorUserId ?? null, detail: { deadMoney: schedule } }], opts.nowMs);
  }
  return { row, contract: contract ?? null, terms, deadCap, deadMoney };
}

/** The contract a release ended, as a drop's ledger payload keeps it so a reversal can put it back (transactions.reverseRosterMove). */
export function endedContractPayload(contract: ContractRow | null, terms?: { contractType?: string | null; retained?: unknown[] | null; escalator?: unknown } | null) {
  return contract ? { salary: String(contract.salary), years: Number(contract.years), startSeason: Number(contract.startSeason), escalatorPct: String(contract.escalatorPct ?? 0), ...(terms?.contractType && terms.contractType !== "standard" ? { contractType: terms.contractType } : {}), ...(terms?.retained?.length ? { retained: terms.retained } : {}), ...(terms?.escalator ? { escalator: terms.escalator } : {}) } : null;
}

/** Drop a player. In cap leagues, remaining salary hits the ledger as dead
 *  cap using the tier for remaining contract years (FR-ROS-5). */
export async function dropPlayer(
  db: HostedDb,
  leagueId: string,
  franchiseId: string,
  playerId: string,
  season: number,
  actorUserId?: string,
) {
  return db.transaction(async (tx) => {
    const league = await loadLeague(tx, leagueId);
    const { row, contract, terms, deadCap, deadMoney } = await releasePlayer(tx, league, franchiseId, playerId, season, { actorUserId: actorUserId ?? null });
    // Hardening plan 3.3: the drop remembers the seat and the contract it ends, so a reversal can put both back.
    await recordTransaction(tx, { leagueId, kind: "drop", franchiseId, actorUserId, payload: {
      franchiseId, drop: playerId, slot: row.slot ?? "bench", names: await playerNamesFor(tx, [playerId]), season,
      contract: endedContractPayload(contract, terms),
    } });
    await tx.insert(hostedLeagueAudit).values({
      leagueId, actorUserId: actorUserId ?? "system", action: "roster_drop",
      payload: { franchiseId, playerId, deadCap },
      // The app clock: players on waivers read this drop's time against it (a demo league lives in 2026).
      createdAt: new Date(clockNow()),
    });
    return { ok: true, deadCap, deadMoney };
  });
}

// ── Lineups (FR-ROS-1/3) ─────────────────────────────────────────────────────

export interface LineupValidationInput {
  /** playerId -> eligible positions (from the players entity system). */
  positionsOf: (playerId: string) => string[];
  /** Lineup lock instant for this period (ms); null = never locks. */
  lockAtMs: number | null;
}

export async function setLineup(
  db: HostedDb,
  leagueId: string,
  franchiseId: string,
  periodKey: string,
  assignments: Record<string, string[]>,
  input: LineupValidationInput,
  nowMs: number,
) {
  return db.transaction(async (tx) => {
    if (input.lockAtMs != null && nowMs >= input.lockAtMs) {
      throw err("lineup_locked", "lineups are locked for this period");
    }
    const league = await loadLeague(tx, leagueId);
    const slots: Record<string, number> = (league.settings as LeagueConfig)?.roster?.slots ?? {};
    const roster = await tx
      .select()
      .from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
    const rostered = new Set(roster.map((r: RosterRow) => r.playerId));

    const used = new Set<string>();
    for (const [slotName, playerIds] of Object.entries(assignments)) {
      const reserve = slotName === "IL" || slotName === "IR" ? "IR" : slotName === "IL60" || slotName === "IR60" ? "IR60" : slotName === "MiLB" ? "MiLB" : null;
      const capCount = reserve ? (slots[reserve] ?? slots[slotName]) : slots[slotName];
      if (capCount == null) throw err("bad_slot", `unknown lineup slot ${slotName}`);
      if (playerIds.length > capCount) throw err("slot_overflow", `${slotName} holds ${capCount}, got ${playerIds.length}`);
      for (const pid of playerIds) {
        if (!rostered.has(pid)) throw err("not_rostered", `player ${pid} is not on this roster`);
        if (used.has(pid)) throw err("player_double_slotted", `player ${pid} appears twice`);
        used.add(pid);
        const eligible = input.positionsOf(pid);
        const slotOk =
          slotName === "BN" || isIlSlot(slotName) || slotName === "MiLB" || slotName === "NA" || slotName === "TAXI" || slotName === "UTIL" || slotName === "DH"
            ? true
            : slotName === "P"
              ? eligible.includes("SP") || eligible.includes("RP")
              : slotName === "CI" ? eligible.includes("1B") || eligible.includes("3B")
              : slotName === "MI" ? eligible.includes("2B") || eligible.includes("SS")
              : slotName === "IF" ? ["1B", "2B", "3B", "SS"].some((x) => eligible.includes(x))
              : eligible.includes(slotName);
        if (!slotOk) throw err("ineligible_position", `player ${pid} is not eligible at ${slotName}`);
      }
    }

    const existing = await tx
      .select({ id: hostedLineups.id })
      .from(hostedLineups)
      .where(and(eq(hostedLineups.franchiseId, franchiseId), eq(hostedLineups.periodKey, periodKey)));
    if (existing.length > 0) {
      await tx.update(hostedLineups)
        .set({ assignments, updatedAt: new Date(nowMs) })
        .where(eq(hostedLineups.id, existing[0].id));
    } else {
      await tx.insert(hostedLineups).values({ leagueId, franchiseId, periodKey, assignments });
    }
    return { ok: true };
  });
}

// ── Keepers (FR-ROS-4) ───────────────────────────────────────────────────────

export async function setKeepers(
  db: HostedDb,
  leagueId: string,
  franchiseId: string,
  playerIds: string[],
  deadlineMs: number | null,
  nowMs: number,
) {
  // A player named twice is kept once: the list is never longer than the roster below.
  playerIds = [...new Set(playerIds.map(String))];
  return db.transaction(async (tx) => {
    if (deadlineMs != null && nowMs > deadlineMs) throw err("keeper_deadline", "The keeper deadline has passed.");
    const league = await loadLeague(tx, leagueId);
    const rules = keeperRules(league.settings);
    const roster = await tx
      .select()
      .from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
    const bySlot = new Map<string, string | null>(roster.map((r: RosterRow) => [r.playerId, r.slot ?? null]));
    for (const pid of playerIds) {
      if (!bySlot.has(pid)) throw err("not_rostered", `player ${pid} is not on this roster`);
    }
    // With minorsFree on, players in a Minors slot keep without using a spot.
    const counted = keeperCountOf(playerIds.map((pid) => ({ slot: bySlot.get(pid) ?? null })), rules);
    if (rules.count > 0 && counted > rules.count) throw err("too_many_keepers", `league allows ${rules.count} keepers${rules.minorsFree ? " (Minors slot players are free)" : ""}`);
    await tx.update(hostedRosters)
      .set({ keeper: false })
      .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
    if (playerIds.length) {
      await tx.update(hostedRosters)
        .set({ keeper: true })
        .where(and(
          eq(hostedRosters.leagueId, leagueId),
          eq(hostedRosters.franchiseId, franchiseId),
          inArray(hostedRosters.playerId, playerIds),
        ));
    }
    // KE10: remember that this team's list was saved for the season (keeperCost.keepersSaved). The flags
    // alone cannot tell a team that chose to keep nobody from one nobody looked at; the declared status and the hold
    // before an automatic lock (keeperCuts.teamsLockingEmptyFor) read the mark. Written in SQL onto the stored JSON,
    // never from the row read above, so this write cannot put back a stale copy of the league's settings.
    await tx.update(hostedLeagues).set({
      settings: sql`jsonb_set(coalesce(${hostedLeagues.settings}, '{}'::jsonb), '{keepers}', coalesce(${hostedLeagues.settings}->'keepers', '{}'::jsonb) || jsonb_build_object('savedTeams', coalesce(${hostedLeagues.settings}->'keepers'->'savedTeams', '{}'::jsonb) || jsonb_build_object(${String(franchiseId)}::text, ${Number(league.seasonYear)}::int)))`,
    }).where(eq(hostedLeagues.id, leagueId));
    return { ok: true, keepers: playerIds.length };
  });
}
