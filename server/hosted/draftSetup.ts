/**
 * Scheduling a draft for a hosted league: the one owner of the request-to-draft-row rule (WP10 10.13, Oct 3 2026;
 * moved from the POST /api/hosted/leagues/:id/drafts handler so the create route can run it inside the league's
 * own transaction). Validates the body (format, clocks, sleep window, order, type, pool), freezes the pool into
 * the row, writes the startup picks, moves the league to predraft and posts the chat note. Throws
 * DraftSetupError with the HTTP status the route answers with; the route only maps it.
 */
import { and, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { notSeededDraft, SAMPLE_SEED_KEY } from "./leagueScope";
import { clockNow } from "../lib/clock";
import { hostedDraftPicks, hostedDrafts, hostedLeagues } from "../../shared/models/hostedLeagues";
import { tableExists } from "./schemaProbe";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { keeperRoundsProblemFor } from "./draftEngine";
import { DraftEngineError } from "./core/errors";
import type { HostedDb } from "./core/db";
import { addOnGame } from "./addOnGames";
import { validateDraftConfig, normalizeDraftOptions, storedReversal, orderDrawWaits, randomOrderWaits, mlbOnlyProblem, contractAuctionLeavesOutProspects, contractProspectDraftProblem, roundsProblem, compareDraftsNewestFirst, offseasonDraftProblem, startupDraftLateProblem, pastStartProblem, usesPickRows, pickRowDraftClashMessage, type DraftMode } from "./draftMath";
import { keeperDraftProblem, contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { keeperScheduleProblem } from "@shared/hosted/keeperRules";
import { funClockProblem, funDraftMode, funFormatProblem, parseSleepWindow } from "../../shared/hosted/funDraftClock";
import { tierChosen } from "@shared/hosted/playoffDraftTiers";
import { resolveAuctionSettings, validateAuctionSettings, auctionBudgetProblem, MILB_AUCTION_BUDGET } from "@shared/hosted/auction";
import { ET_ZONE, fmtWhenInZone } from "@shared/hosted/etTime";
import { draftBoardFor, keeperDraftOf } from "@shared/hosted/draftForm";
import { fmtMoney } from "@shared/hosted/money";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { draftKindOf, leagueStartupRounds, startupSetupOf, type DraftKind } from "@shared/hosted/setup";
import type { RuleBookDraft } from "@shared/hosted/rulesBook";
import { resolvePool, resolveCopies, poolFillProblem } from "@shared/hosted/playerPool";
import { AUCTION_NEEDS_ONE_COPY } from "@shared/hosted/playerCopies";
import { isPublicRoom } from "@shared/hosted/publicRooms";
import { longBallDefaultRounds } from "./fun/kinds";
import { auctionOn, auctionView, startupDraftOf } from "./auctionEngine";
import { basisDraftOrder, rankedFranchiseIds, recordStandingsOrder, restrictedPoolFillProblem, shuffledOrder, type BasisOrder, type DraftSetupCheck } from "./draftOrder";
import { draftOrderBasisOf } from "@shared/hosted/draftOrderBasis";
import { resolveDraftPool, type PoolFilter } from "./pool";
import { currentRookieClass } from "@shared/hosted/rookieClass";
import { twoWayRule } from "./twoWay";
import { toBoard } from "./fun/gaps";
import { getPlayersWithRankings, type PoolReader } from "../storage/players.storage";
import { minorsEligibleIds } from "./rosterStatus";
import { clearSlotNumbers, ensureStartupPicks, seasonSlotOrder, tradedRoundLeftOut, tradedRoundShortMessage, writeSlotNumbers } from "./picks";
import { recordDraftPriorState, recordDraftDate } from "./draftStart";
import { postSystemMessage, enqueueDraftScheduled } from "./fun/onboarding";
import { isFootballKind, isSeasonKind } from "../../shared/hosted/funRules";
import { preCutBoardNote } from "./preDraft";
import { keyDraftsOf, yearlyAuctionOf } from "@shared/hosted/draftHub";
import type { KeyDrafts } from "@shared/hosted/calendar";
import { secondDraftRoomWarning } from "./secondDraftRoom";
import { holdStartBeforeKeeperDeadline } from "./draftStartGuard";
import { draftById } from "./rows";

/** A refused draft request, with the status the route answers with (400 bad input, 409 the league cannot draft that way now). */
export class DraftSetupError extends DraftEngineError {
  constructor(public readonly status: number, message: string) { super("draft_setup", message); }
}
const bad = (message: string) => new DraftSetupError(400, message);
const conflict = (message: string) => new DraftSetupError(409, message);

export interface DraftSetupLeague { id: string; name: string; kind: string | null; leagueType?: string | null; mode?: string | null; state: string | null; settings: any; seasonYear: number }
export interface DraftSetupContext { league: DraftSetupLeague; /** `userId`: who runs the team, null for an open seat (a random order waits for a full league). */ franchises: { id: string; userId?: string | null }[]; actorUserId: string }

/** How deep a reserve (MiLB) draft looks for minors-eligible players: the pool's top players by rank. */
const RESERVE_CANDIDATES = 2500;
/**
 * The minors-eligible ids frozen into a draft (X09): for a reserve (MiLB) draft, the top RESERVE_CANDIDATES unrostered
 * players who qualify for this league's minors spot; for an MLB-only startup draft, everyone in the pool who does.
 * The filter's own `only` and `exclude` are cleared first, because resolveDraftPool applies them (restrictPool).
 */
async function minorsPoolIds(db: HostedDb, league: Parameters<typeof minorsEligibleIds>[1], filter: PoolFilter, kind: "reserve" | "mlbOnly"): Promise<string[]> {
  const open = { ...filter, only: undefined, exclude: undefined };
  if (kind === "reserve") {
    const base = await resolveDraftPool({ ...open, kind: "unrostered", leagueId: league.id }, { db });
    return minorsEligibleIds(db, league, base.rankedIds.slice(0, RESERVE_CANDIDATES));
  }
  const base = await resolveDraftPool(open, { db });
  return minorsEligibleIds(db, league, base.rankedIds);
}
/**
 * DS5: why a new draft would share the season's pick rows with a draft the league already has, or
 * null. Pick rows are keyed by season, round and original team, so two pick-row drafts (usesPickRows: a startup or
 * rookie draft held pick by pick) in one season would read and spend the same rows. The other draft counts when it has
 * not finished (scheduled, running or paused: it runs on this season's rows) or when it finished and spent pick rows of
 * the league's current season. A MiLB, supplemental or auction draft never counts, and a cancelled draft is gone (its
 * row is deleted; any pick rows it left were never spent, so they never count). Keeping each draft's rows apart is a
 * later change with a migration.
 */
async function pickRowDraftClash(db: HostedDb, league: DraftSetupLeague, type: string, format: DraftKind): Promise<string | null> {
  if (!usesPickRows({ seasonKind: isSeasonKind(league.kind), type, format })) return null;
  const d: any = db;
  const rows: { id: string; type: string; status: string; format?: string | null }[] = (await auctionOn(db))
    ? await d.select({ id: hostedDraftsV2.id, type: hostedDraftsV2.type, status: hostedDraftsV2.status, format: hostedDraftsV2.format }).from(hostedDraftsV2).where(and(eq(hostedDraftsV2.leagueId, league.id), inArray(hostedDraftsV2.type, ["startup", "rookie"])))
    : await d.select({ id: hostedDrafts.id, type: hostedDrafts.type, status: hostedDrafts.status }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), inArray(hostedDrafts.type, ["startup", "rookie"])));
  const others = rows.filter((r) => r.status !== "cancelled" && usesPickRows({ seasonKind: true, type: r.type, format: r.format ?? "snake" }));
  const season = Number(league.seasonYear);
  let other = others.find((r) => r.status !== "complete");
  const done = others.filter((r) => r.status === "complete");
  if (!other && done.length && (await tableExists(db, "hosted_draft_picks"))) {
    const spent: { draftId: string | null }[] = await d.selectDistinct({ draftId: hostedDraftPicks.usedByDraftId }).from(hostedDraftPicks)
      .where(and(eq(hostedDraftPicks.leagueId, league.id), eq(hostedDraftPicks.season, season), inArray(hostedDraftPicks.usedByDraftId, done.map((r) => r.id))));
    const ids = new Set(spent.map((r) => r.draftId));
    other = done.find((r) => ids.has(r.id));
  }
  return other ? pickRowDraftClashMessage({ existing: other.type, next: type, season, scheduled: other.status === "scheduled" }) : null;
}

/** The chat line a draft held somewhere else posts when it is set up. */
export function inPersonDraftLine(format: DraftKind, rounds: number, when: string | null = null): string {
  return format === "auction"
    ? `In-person auction set up: ${rounds} roster spots per team. The commissioner enters each player's team and winning bid in the draft room.`
    : `Offline draft set up: ${rounds} rounds${when ? `, ${when}` : ""}. The commissioner starts it in the draft room, with no pick clock.`;
}

/**
 * The draft row for a league from a POST /drafts body. Every rule the drafts route applied, unchanged. `opts.check`:
 * a guard on a startup draft's setup as it would be saved, before anything is written; throwing stops it (the Grand
 * Prize draft warning, grandPrize/ruleChange.ts). League creation never passes one.
 */
export async function createDraftForLeague(db: HostedDb, ctx: DraftSetupContext, body: any, opts: { check?: DraftSetupCheck; /** The Schedule form's request: a start on or before the keeper deadline waits for the commissioner's confirm (draftStartGuard.ts). */ keeperDeadlineHold?: boolean } = {}): Promise<{ draft: any; format: DraftKind; /** PD5: a rookie or MiLB draft with more rounds than some teams have open spots, in words for the commissioner; null otherwise. */ roomWarning: string | null }> {
  const { league, franchises, actorUserId } = ctx;
  const d: any = db;
  body = body ?? {};
  // A Football Playoff Draft holds exactly one draft, made with the league (football playoff spec 2.12).
  if (isFootballKind(league.kind)) throw bad("A football league holds one draft, made with the league.");

  // Playoff Draft and Long Ball: snake only, any pick clock from 15 seconds to 48 hours
  // (live up to 15 minutes, slow beyond), and an optional sleep window that runs on a live clock too.
  const funDraft = !isSeasonKind(league.kind);
  if (funDraft) {
    const fp = funFormatProblem(body, league.kind);
    if (fp) throw bad(fp);
    if (body.pickClockSeconds != null) { const cp = funClockProblem(body.pickClockSeconds); if (cp) throw bad(cp); }
    const sw = parseSleepWindow(body.pauseStartMinutes, body.pauseEndMinutes);
    if (typeof sw === "string") throw bad(sw);
  }
  // Offline draft: held elsewhere, so no start time and no clock; the commissioner enters the results.
  // Dynasty and keeper leagues only (a Playoff Draft or Long Ball draft runs in the room). An offline auction is an
  // auction held in person: no clock runs; its lots run in the room and the commissioner says Sold
  // (auctionEngine.ts inRoomAuction, Dec 11 2026), and Enter Results still takes players won (offlineDraft.ts).
  const offline = body.mode === "offline";
  if (offline && funDraft) throw bad("Offline drafts are for dynasty and keeper leagues.");
  const mode: DraftMode = offline ? "offline" : funDraft && body.pickClockSeconds != null ? funDraftMode(Number(body.pickClockSeconds)) : body.mode === "live" ? "live" : "slow";
  const funGame = league.settings?.game;
  const cfg = {
    teamCount: franchises.length,
    // How Teams Are Built: a Playoff Draft that picked a tier drafts exactly its roster (N players, hitters plus pitchers, or its slots).
    rounds: league.kind === "playoff_draft" && tierChosen(funGame) && body.type !== "supplemental" ? Number(funGame.rounds) || 10
      : Number(body.rounds) || (body.type === "supplemental" ? 1 : league.kind === "playoff_draft" ? funGame?.rounds ?? 10 : league.kind === "long_ball" ? longBallDefaultRounds(league.mode)
        // DS8: a full-season startup draft fills the league's draftable roster spots, as the wizard sets it.
        : isSeasonKind(league.kind) && (body.type ?? "startup") === "startup" ? leagueStartupRounds(league.settings) : 23),
    // An offline draft never runs its clock; the column still needs a value.
    pickClockSeconds: offline ? 8 * 3600 : Number(body.pickClockSeconds) || (mode === "live" ? 90 : 8 * 3600),
    mode,
    pauseStartMinutes: !offline && body.pauseStartMinutes != null && body.pauseStartMinutes !== "" ? Number(body.pauseStartMinutes) : null,
    pauseEndMinutes: !offline && body.pauseEndMinutes != null && body.pauseEndMinutes !== "" ? Number(body.pauseEndMinutes) : null,
    thirdRoundReversal: Boolean(body.thirdRoundReversal),
    // Draft room parity: order kind, round clocks and days off, kept in pool_filter.options.
    // Offline keeps the order and the run rules (Draft Setup: teams still pick into roster spots and passes still count).
    options: normalizeDraftOptions(offline ? {
      order: body.options?.order, reversalRound: body.options?.reversalRound, untilFull: body.options?.untilFull, skipFull: body.options?.skipFull,
      passEnds: body.options?.passEnds, placeInSlot: body.options?.placeInSlot, spendsSeasonPicks: body.options?.spendsSeasonPicks,
    } : body.options),
    livePauseOk: funDraft,
  };
  // A public room's open teams draft themselves (D2, D3): set by the server, never from a client's options bag.
  if (isPublicRoom(league.settings)) { cfg.options.autodraftOpenTeams = true; delete cfg.options.skipOnExpiry; delete cfg.options.equalRosters; delete cfg.options.autopilotNever; delete cfg.options.pickForAbsent; }
  // Auction (plan 4.1): rounds are roster spots to fill; the pick clock is the bid clock.
  const format: DraftKind = draftKindOf(body) ?? "snake";
  // Reversal at Any Round: a request for round 3 lands on the third_round_reversal column, as it always has.
  if (format !== "auction" && cfg.options.reversalRound != null && !cfg.thirdRoundReversal) {
    const { thirdRoundReversal, reversalRound } = storedReversal(cfg.options.reversalRound);
    cfg.thirdRoundReversal = thirdRoundReversal;
    if (reversalRound == null) delete cfg.options.reversalRound;
  }
  let auctionSettings: any = null;
  if (format === "auction") {
    if (!(await auctionOn(db))) throw conflict("Auction drafts open once migration 0067 is applied.");
    // Copies of each player: an auction sells each player once, so it needs one copy.
    if (resolveCopies(league.settings) > 1) throw bad(AUCTION_NEEDS_ONE_COPY);
    const ap = validateAuctionSettings(body.auction);
    if (ap) throw bad(ap);
    // A MiLB auction has a budget of its own, $50 unless set, never the league cap or the MLB budget.
    const milb = body.type === "reserve";
    auctionSettings = resolveAuctionSettings(body.auction, mode === "live" ? "live" : "slow", milb ? MILB_AUCTION_BUDGET : hostedCapConfig(league.settings)?.config.capAmount ?? null);
    cfg.pickClockSeconds = auctionSettings.bidClockSeconds;
    const rp = roundsProblem(cfg.rounds, "Roster Spots to Fill");
    if (rp) throw bad(rp);
    // Every auction, MLB or MiLB, must be able to pay the minimum bid for every spot it fills.
    const bp = auctionBudgetProblem(auctionSettings.budget, auctionSettings.minBid, cfg.rounds);
    if (bp) throw bad(bp);
  }
  // Custom freeze windows: the pause window and days off run in the league's chosen time zone.
  const timezone = String(body.timezone ?? ET_ZONE).slice(0, 40);
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); } catch { throw bad(`timezone must be an IANA zone such as ${ET_ZONE}`); }
  const errs = format === "auction" ? [] : validateDraftConfig({ ...cfg, type: body.type });
  if (errs.length) throw bad(errs.join("; "));

  // Order: explicit list, else draftPosition order, else random shuffle.
  let order: string[];
  if (Array.isArray(body.draftOrder)) {
    order = body.draftOrder;
    const valid = new Set(franchises.map((f) => f.id));
    if (order.length !== franchises.length || order.some((id) => !valid.has(id))) throw bad("draftOrder must contain every franchise exactly once");
  } else if (body.randomizeOrder) {
    order = franchises.map((f) => f.id);
    // A random order waits for a full league (randomOrderWaits). The row keeps the seat order and the
    // draw runs when the last team is claimed or the draft starts (draftOrder.ts drawPendingOrder).
    if (randomOrderWaits({ seasonKind: isSeasonKind(league.kind), publicRoom: isPublicRoom(league.settings), openSeats: franchises.filter((f) => !f.userId).length, offline })) {
      cfg.options.orderDrawPending = true;
    } else {
      order = shuffledOrder(order);
    }
  } else {
    order = franchises.map((f) => f.id);
  }

  // Supplemental drafts (plan 4.3) run in season over unrostered players, worst team first by default.
  const draftType = body.type === "rookie" ? "rookie" : body.type === "supplemental" ? "supplemental" : body.type === "reserve" ? "reserve" : "startup";
  // MiLB (reserve) drafts run in any season-long league, dynasty, keeper or redraft, as a snake draft
  // or an auction on its own budget; never in a fun kind.
  if (draftType === "reserve" && !isSeasonKind(league.kind)) throw bad("MiLB drafts are for dynasty, keeper and redraft leagues.");
  // A contract league's prospects are drafted in a snake draft and sign the $1 rookie deal (rules v2, rule 8): no auction.
  const prospectDraft = contractProspectDraftProblem({ settings: league.settings, type: draftType, format });
  if (prospectDraft) throw bad(prospectDraft);
  // The check the wizard and the create route run on a startup draft (keeperDraftProblem, the one owner): Schedule
  // Draft runs it for a contract league, so it cannot schedule a snake startup draft. Any other league that keeps
  // players cannot schedule a startup draft in a format its keeper cost cannot be charged
  // in, whatever format its last draft had: once a startup draft finishes the settings save no longer refuses a cost,
  // so this is the gate (and a league saved that way before the check is refused here too, with both ways out named).
  if (draftType === "startup" && contractModeOn(league.settings)) {
    const keeperDraft = keeperDraftProblem(league.settings, format);
    if (keeperDraft) throw bad(keeperDraft);
  } else if (draftType === "startup") {
    const keeperDraft = keeperScheduleProblem(league, format);
    if (keeperDraft) throw bad(keeperDraft);
  }
  // PD7: where keepers take snake draft picks (a pick cost, or No Cost in the team's last picks), a startup draft needs
  // a round for every keeper a team may hold.
  if (draftType === "startup" && isSeasonKind(league.kind)) {
    const keeperRounds = await keeperRoundsProblemFor(db, league, cfg.rounds, format);
    if (keeperRounds) throw bad(keeperRounds);
  }
  // DRAFT-2: a full-season league's offseason waits for the rollover before next season's startup, rookie or MLB-only
  // draft; scheduling one first moved the league to predraft on the old year and shut the rollover off.
  const offseasonProblem = offseasonDraftProblem(league, draftType);
  if (offseasonProblem) throw conflict(offseasonProblem);
  // DS5: one draft a season runs on the season's pick rows, until each draft keeps rows of its own.
  const pickRowClash = await pickRowDraftClash(db, league, draftType, format);
  if (pickRowClash) throw conflict(pickRowClash);
  // MLB-only startup drafts: the startup half of separate MLB and MiLB drafts.
  if (body.mlbOnly === true) {
    const problem = mlbOnlyProblem({ kind: league.kind, settings: league.settings, type: draftType });
    if (problem) throw bad(problem);
  }
  // A contract league's auction never offers prospect-eligible players (rules v2, Nov 17 2026), whatever the body says:
  // the same frozen list an MLB-only draft carries, so the room, nominations, queues and the clock all follow it.
  const mlbOnly = body.mlbOnly === true || contractAuctionLeavesOutProspects({ kind: league.kind, settings: league.settings, type: draftType, format });
  // The Grand Prize draft warning: a startup draft that would take a league built for the Open out of it waits for the
  // commissioner to confirm, before the pool is resolved or anything is written.
  if (opts.check && draftType === "startup") {
    const next = startupSetupOf({ format, mode, rounds: cfg.rounds, thirdRoundReversal: cfg.thirdRoundReversal, options: format === "auction" ? null : cfg.options, mlbOnly });
    if (next) await opts.check(db, league, next, clockNow());
  }
  // A rookie draft too: reverse standings, which after rollover are last
  // season's final standings (rankedFranchiseIds), unless the commissioner sends an order or randomizes.
  let standingsSource: Awaited<ReturnType<typeof rankedFranchiseIds>>["source"] | null = null;
  // An order already set on the season's picks stands: a league brought over with its old host's own
  // draft order (fantraxFullImport) drafts in that order, the one its pick board shows, not in reverse standings. A
  // startup draft too, in a full-season league brought over from a host, unless the commissioner sends an order or asks for a random one. Only an imported
  // league's: a league made here keeps a startup draft's seat order, whatever order a cancelled draft left on its picks.
  const keepsSetOrder = draftType === "rookie" || (draftType === "startup" && isSeasonKind(league.kind) && !!(league.settings as any)?.importedFrom);
  const setOrder = keepsSetOrder && format !== "auction" && !Array.isArray(body.draftOrder) && !body.randomizeOrder
    ? await seasonSlotOrder(db, league.id, Number(league.seasonYear), franchises.map((f) => f.id)) : null;
  // Rookie and MiLB Draft Order: a league that orders its yearly drafts from the brackets orders its rookie
  // and MiLB drafts that way (basisDraftOrder), falling back to reverse standings while the brackets have no final
  // results. A MiLB draft sent its order (the one made with a startup draft) keeps it.
  let bracketOrder: BasisOrder | null = null;
  if (setOrder) order = setOrder;
  else if ((draftType === "rookie" || draftType === "reserve") && draftOrderBasisOf(league.settings) === "brackets" && isSeasonKind(league.kind) && !Array.isArray(body.draftOrder) && !body.randomizeOrder) {
    bracketOrder = await basisDraftOrder(db, league, franchises.map((f) => f.id));
    order = bracketOrder.order;
    standingsSource = bracketOrder.source;
  } else if ((draftType === "supplemental" || draftType === "rookie") && !Array.isArray(body.draftOrder) && !body.randomizeOrder) {
    const { ranked, source } = await rankedFranchiseIds(db, league.id);
    const valid = new Set(franchises.map((f) => f.id));
    order = [...[...ranked].reverse().filter((id) => valid.has(id)), ...order.filter((id) => !ranked.includes(id))];
    standingsSource = source;
  }
  // Onboarding gap 3: a startup draft in a league that holds players drafts from the unrostered pool, so a
  // kept or imported player cannot be drafted twice. DS4: every full-season startup draft does, also one made before
  // anyone is rostered (the wizard's), so players put on a roster before the start (Import Rosters, keepers set by hand)
  // are off the board too; while rosters are empty it is the whole pool (wholePool). The keeper cut itself (the players
  // a team does not keep go back to the pool) runs when the draft starts (WP4 4.7, cutKeepersForDraftStart), so
  // cancelling a scheduled draft releases nobody.
  const seasonStartup = draftType === "startup" && isSeasonKind(league.kind);
  const holdsPlayers = seasonStartup
    ? (await d.select({ id: hostedRosters.id }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)).limit(1)).length > 0
    : false;
  // A body's poolFilter never carries draft options: they come only from cfg.options, normalized and validated above
  // (validateDraftConfig bounds the round clocks and days off), and are set on the pool filter below.
  let poolFilter: PoolFilter = body.poolFilter?.kind
    ? (({ options: _options, ...rest }) => rest)(body.poolFilter) as PoolFilter
    : { kind: draftType === "rookie" ? "fypd" : draftType === "supplemental" || seasonStartup ? "unrostered" : "universe", ...(draftType === "supplemental" || seasonStartup ? { leagueId: league.id } : {}), ...(seasonStartup && !holdsPlayers ? { wholePool: true } : {}) };
  // A rookie draft keeps the first-year class it was made for (shared/hosted/rookieClass.ts), so a slow draft that runs
  // past the next July, or one made in the fall and held in the spring, still drafts the same players.
  if (poolFilter.kind === "fypd" && poolFilter.classYear == null) poolFilter = { ...poolFilter, classYear: currentRookieClass(new Date(clockNow())) };
  // Two-way rule (plan 7.9): the pool remembers whether the pitcher record is drafted on its own.
  poolFilter = { ...poolFilter, twoWay: twoWayRule(league.settings) };
  // The board (Best Ball 40 F4): a public room, and a full-season redraft league, drafts off the season-long
  // consensus. The fun kinds store type "redraft" too and keep their own order. The server decides it, never the body.
  if (poolFilter.board !== undefined) { const { board: _board, ...rest } = poolFilter; poolFilter = rest; }
  // The seed mark (sampleDrafts.ts) hides a draft from its league's pages; only the seeder sets it, never a body.
  if (SAMPLE_SEED_KEY in poolFilter) { const { [SAMPLE_SEED_KEY]: _seed, ...rest } = poolFilter as PoolFilter & { [SAMPLE_SEED_KEY]?: unknown }; poolFilter = rest; }
  // Rank Players By: a full-season league's commissioner may pick the board on the Schedule form (`board`,
  // a field of its own, never the pool filter's); with none sent it is the board that suits the league (draftBoardFor).
  if (isPublicRoom(league.settings) || (isSeasonKind(league.kind) && draftBoardFor(draftType, league.leagueType, league.settings, body.board) === "season_long")) poolFilter = { ...poolFilter, board: "season_long" };
  // Copies of each player: an unrostered pool keeps a player until every copy is held.
  if (poolFilter.kind === "unrostered" && resolveCopies(league.settings) > 1) poolFilter = { ...poolFilter, copies: resolveCopies(league.settings) };
  // Player pool: copied into the draft row. A later change in League Settings reaches the
  // draft until it starts and is refused while it runs. Fun kinds keep their own pools.
  if (isSeasonKind(league.kind)) { const lp = resolvePool(league.settings); if (lp.mode !== "all") poolFilter = { ...poolFilter, pool: lp }; }
  // A side game drafts from a pool of its own: hitters only (Long Ball) or the playoff field (Playoff Draft).
  const drafted = addOnGame(league.kind)?.draftPool;
  if (drafted) {
    // The board reads this function's own db (replay O5): a test db, or the create transaction.
    const from = await drafted(db, { ...league, mode: league.mode ?? "season" }, toBoard(await getPlayersWithRankings("season_long", { db: db as unknown as PoolReader })));
    if ("problem" in from) throw conflict(from.problem);
    // L-D2: the pool must fill every roster.
    const short = poolFillProblem({ players: from.playerIds.length, teams: franchises.length, rounds: cfg.rounds, kind: league.kind as "long_ball" | "playoff_draft" });
    if (short) throw conflict(short);
    poolFilter = { kind: "custom", playerIds: from.playerIds, ...(from.fromField ? { twoWay: poolFilter.twoWay } : {}) } as PoolFilter;
  }
  // Reserve drafts: unrostered players who qualify for this league's minors spot right now, frozen into the draft.
  if (draftType === "reserve") {
    const only = await minorsPoolIds(db, league, poolFilter, "reserve");
    if (only.length === 0) throw conflict("No unrostered player qualifies for the minors spot under this league's rules.");
    poolFilter = { ...poolFilter, kind: "unrostered", leagueId: league.id, only };
  }
  // MLB-only startup drafts: everyone in the pool who qualifies for the minors spot right now is left
  // out, frozen into the draft like the reserve pool, so they are drafted only in the MiLB draft. The whole pool is
  // checked, not the reserve draft's top slice, so no minors-eligible player is left in.
  if (mlbOnly) {
    const exclude = await minorsPoolIds(db, league, poolFilter, "mlbOnly");
    poolFilter = { ...poolFilter, mlbOnly: true, exclude };
  }
  // DS3: a startup or rookie draft covers every traded pick row of the season, as cutting rounds does: a draft that stops
  // before one would leave its owner with nothing. Pick rows survive a cancelled startup draft, so a new one is checked.
  // The Draft Setup page's fixed board may stop short on purpose (dropsTradedRounds): it showed the commissioner which
  // traded picks come off, and only with options.spendsSeasonPicks, so the draft spends the season's rows past its last
  // round and no traded pick is left unused. Never for a rookie draft: the page never sends it there, and a hand-made
  // request must not spend a season's traded rookie picks (Claude Review on #4562).
  const dropsTraded = draftType !== "rookie" && body.dropsTradedRounds === true && body.options?.spendsSeasonPicks === true;
  if ((draftType === "startup" || draftType === "rookie") && format !== "auction" && isSeasonKind(league.kind) && !dropsTraded) {
    const left = await tradedRoundLeftOut(db, league.id, Number(league.seasonYear), cfg.rounds);
    if (left != null) throw bad(tradedRoundShortMessage(left));
  }
  // A restricted player pool (AL only, NL only, custom clubs) must have a player for every pick of a season-long
  // startup draft. Counted after the MLB-only cut, so the players it leaves out are not counted.
  if (draftType === "startup" && isSeasonKind(league.kind) && poolFilter.pool) {
    const short = await restrictedPoolFillProblem(db, poolFilter, { leagueId: league.id, teams: franchises.length, rounds: cfg.rounds, copies: resolveCopies(league.settings) });
    if (short) throw conflict(short);
  }
  if (format !== "auction" && Object.keys(cfg.options).length) poolFilter = { ...poolFilter, options: cfg.options };
  // An auction keeps no draft options but this one: its nomination order may still wait for a full league.
  if (format === "auction" && cfg.options.orderDrawPending) poolFilter = { ...poolFilter, options: { orderDrawPending: true } };

  const values = {
    leagueId: league.id,
    type: draftType,
    mode,
    rounds: cfg.rounds,
    thirdRoundReversal: cfg.thirdRoundReversal,
    pickClockSeconds: cfg.pickClockSeconds,
    pauseStartMinutes: cfg.pauseStartMinutes,
    pauseEndMinutes: cfg.pauseEndMinutes,
    timezone,
    draftOrder: order,
    poolFilter,
    // An offline snake draft keeps its time too: the league's Draft date and the room's countdown read
    // it, though the commissioner starts the draft (the clock worker never starts an offline one). An auction held in
    // person has none.
    scheduledAt: (!offline || format !== "auction") && body.scheduledAt ? (() => { const dt = new Date(body.scheduledAt); if (Number.isNaN(dt.getTime())) throw bad("scheduledAt must be a date"); return dt; })() : null,
  };
  // DS1: a start that is not at least a minute out is refused, as Change Time refuses it: the clock worker would start
  // the draft on its next tick with nobody in the room. Covers the Schedule form, the create route and its MiLB draft.
  const past = values.scheduledAt ? pastStartProblem(values.scheduledAt, clockNow()) : null;
  if (past) throw bad(past);
  // DRAFT-5: a startup draft starts before the season's first scored day, as the create wizard checks.
  // A public room's draft runs on FanRanked's clock with its own Opening Day backstop (publicRooms.ts).
  const late = isPublicRoom(league.settings) ? null : startupDraftLateProblem(league, draftType, values.scheduledAt);
  if (late) throw bad(late);
  // A start on or before the keeper deadline starts the draft, and cuts keepers, before teams have had their days to
  // declare: held until the commissioner confirms it. The last check, so nothing else can still refuse.
  // An offline draft's time starts nothing (the commissioner does), so it never cuts keepers early.
  if (opts.keeperDeadlineHold && !offline) await holdStartBeforeKeeperDeadline(db, league, { type: draftType, scheduledAt: values.scheduledAt });
  const [draft] = format === "auction"
    ? await d.insert(hostedDraftsV2).values({ ...values, format: "auction", auction: auctionSettings }).returning()
    : await d.insert(hostedDrafts).values(values).returning();
  // AU4: the blind Free-Agent Auction and the Front Office read the startup auction's minimum bid and bid increment from
  // the league's settings (settings.draft.auction), so the startup auction saves them there. Only those two keys change.
  if (format === "auction" && draftType === "startup") {
    const prices = JSON.stringify({ minBid: auctionSettings.minBid, increment: auctionSettings.increment });
    await d.update(hostedLeagues).set({ settings: sql`jsonb_set(coalesce(${hostedLeagues.settings}, '{}'::jsonb), '{draft}', coalesce(${hostedLeagues.settings}->'draft', '{}'::jsonb) || jsonb_build_object('auction', coalesce(${hostedLeagues.settings}#>'{draft,auction}', '{}'::jsonb) || ${prices}::jsonb))` }).where(eq(hostedLeagues.id, league.id));
  }
  // Startup picks as assets: a snake startup draft in a dynasty league gets one pick row per
  // round and team for this season, so the picks can be traded before and during the draft.
  if (draftType === "startup" && format !== "auction" && isSeasonKind(league.kind)) {
    await ensureStartupPicks(db, { ...draft, draftOrder: order }, Number(league.seasonYear), actorUserId).catch((e: any) => console.warn("[hosted] startup pick rows:", e?.message ?? e));
  } else if (orderDrawWaits(draft)) {
    // A rookie draft or an auction whose random order waits for its draw: the season's picks carry no
    // slot until it runs, so one an earlier order gave them goes. A snake startup draft's rows are settled just above.
    await clearSlotNumbers(db, draft, Number(league.seasonYear)).catch((e: any) => console.warn("[hosted] waiting draw slots:", e?.message ?? e));
  }
  // A rookie draft's automatic order is recorded like the Reverse Standings tool's, so its traded picks learn their slots.
  if ((draftType === "rookie" || bracketOrder) && standingsSource && format !== "auction") {
    await recordStandingsOrder(db, draft, order, standingsSource, actorUserId, clockNow(), bracketOrder ?? undefined).catch((e: any) => console.warn("[hosted] rookie draft order:", e?.message ?? e));
  }
  // The kept order's slots are written again for this draft: a snake draft numbers its even rounds the other way round.
  if (setOrder) await writeSlotNumbers(db, { ...draft, draftOrder: order }, Number(league.seasonYear)).catch((e: any) => console.warn("[hosted] kept draft order slots:", e?.message ?? e));
  if (draftType !== "supplemental" && draftType !== "reserve" && league.state !== "in_season") {
    // WP4 4.7: remember where the league was, so Cancel Draft can put it back.
    await recordDraftPriorState(db, league.id, league.state ?? "setup", clockNow()).catch((e: any) => console.warn("[hosted] draftStart.priorState:", e?.message ?? e));
    // X01: the draft's day becomes the league's Draft key date (an offline draft set up with no time sets none).
    await recordDraftDate(db, league, { type: draftType, scheduledAt: draft.scheduledAt, timezone: draft.timezone }, clockNow()).catch((e) => console.warn("[hosted] draft date:", e?.message ?? e));
    await d.update(hostedLeagues).set({ state: "predraft" }).where(eq(hostedLeagues.id, league.id));
  }
  // DR6: a keeper league whose cut is still to come says when the players who are
  // not kept join the board, rather than that every rostered player is off it.
  const boardNote = holdsPlayers ? await preCutBoardNote(db, league, draft).catch(() => null) : null;
  if (holdsPlayers) await postSystemMessage(db, league.id, boardNote ?? "Players already on a roster are off the draft board.").catch(() => {});
  import("../discord/events").then((ev) => ev.syncEventsInBackground(db, league.id)).catch(() => undefined);
  if (draft.scheduledAt) await enqueueDraftScheduled(db, league, { id: draft.id, scheduledAt: draft.scheduledAt, mode: draft.mode, rounds: draft.rounds, format }, { boardNote }).catch((e: any) => console.warn("[hosted] draft_scheduled notice:", e?.message ?? e));
  if (offline) await postSystemMessage(db, league.id, inPersonDraftLine(format, draft.rounds, draft.scheduledAt ? fmtWhenInZone(new Date(draft.scheduledAt), draft.timezone ?? ET_ZONE, { year: true }) : null)).catch(() => {});
  else await postSystemMessage(db, league.id, `Draft scheduled: ${draft.mode} ${format === "auction" ? `auction, ${draft.rounds} roster spots, ${fmtMoney(auctionSettings.budget)} budget` : `draft, ${draft.rounds} rounds`}${draft.scheduledAt ? `, starts ${fmtWhenInZone(new Date(draft.scheduledAt), draft.timezone ?? ET_ZONE, { year: true })}` : ""}.`).catch(() => {});
  // PD5: a rookie or MiLB draft longer than some teams' open spots is saved as asked; the commissioner hears the numbers.
  const roomWarning = isSeasonKind(league.kind) ? await secondDraftRoomWarning(db, draft) : null;
  return { draft, format, roomWarning };
}

/**
 * Every draft of a league for the shell's draft hub (plan 2.7c), newest first; the Rules read takes its next draft from
 * here. A seeded sample draft is left out: only the app's draft routes open it, by id (sampleDrafts.ts).
 */
export async function leagueDraftList(db: HostedDb, leagueId: string) {
  const rows: any[] = (await auctionOn(db))
    ? await db.select({ id: hostedDraftsV2.id, type: hostedDraftsV2.type, mode: hostedDraftsV2.mode, status: hostedDraftsV2.status, rounds: hostedDraftsV2.rounds, format: hostedDraftsV2.format, scheduledAt: hostedDraftsV2.scheduledAt, timezone: hostedDraftsV2.timezone, currentPickNo: hostedDraftsV2.currentPickNo, createdAt: hostedDraftsV2.createdAt, pickClockSeconds: hostedDraftsV2.pickClockSeconds, mlbOnly: sql<boolean>`coalesce((${hostedDraftsV2.poolFilter}->>'mlbOnly') = 'true', false)` }).from(hostedDraftsV2).where(and(eq(hostedDraftsV2.leagueId, leagueId), notSeededDraft(hostedDraftsV2.poolFilter)))
    : (await db.select().from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), notSeededDraft(hostedDrafts.poolFilter)))).map((d: any) => ({ id: d.id, type: d.type, mode: d.mode, status: d.status, rounds: d.rounds, format: "snake", scheduledAt: d.scheduledAt, timezone: d.timezone, currentPickNo: d.currentPickNo, createdAt: d.createdAt, pickClockSeconds: d.pickClockSeconds, mlbOnly: (d.poolFilter as any)?.mlbOnly === true }));
  // A later season's draft is named for what it is (yearlyAuctionOf), and a keeper league's yearly draft is its Keeper
  // Draft (keeperDraftOf). Both read the league, which is loaded only when a startup row needs a name.
  const league = rows.some((d) => d.type === "startup")
    ? (await db.select({ settings: hostedLeagues.settings, leagueType: hostedLeagues.leagueType }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)))[0] ?? null
    : null;
  const contracts = contractModeOn(league?.settings);
  return rows
    .sort(compareDraftsNewestFirst)
    .map((d) => ({ id: d.id, type: d.type, mode: d.mode, status: d.status, rounds: d.rounds, format: d.format, scheduledAt: d.scheduledAt ? new Date(d.scheduledAt).toISOString() : null, timezone: d.timezone ?? null, currentPickNo: d.currentPickNo, pickClockSeconds: d.pickClockSeconds ?? null, mlbOnly: !!d.mlbOnly, yearly: yearlyAuctionOf(d, rows, contracts), keeperDraft: keeperDraftOf(d, league) }));
}

/** The scheduled drafts Key Dates lists beside the calendar's one Draft date (draftHub.keyDraftsOf). None if they can't be read. */
export async function keyDraftsRead(db: HostedDb, league: { id: string; settings: unknown }): Promise<KeyDrafts | null> {
  const drafts = await leagueDraftList(db, league.id).catch(() => null);
  return drafts ? keyDraftsOf(drafts, (league.settings as any)?.calendar) : null;
}

/** The league's next draft as the rule book reads it: what the Rules tab loads from the list and the draft's own read. */
export async function nextDraftForRules(db: HostedDb, leagueId: string): Promise<RuleBookDraft | null> {
  const next = (await leagueDraftList(db, leagueId)).find((d) => d.status !== "complete");
  if (!next) return null;
  const row = await draftById(db, next.id);
  const auction = next.format === "auction" ? await auctionView(db, next.id, null) : null;
  return { ...next, row: row ?? null, bidding: auction?.settings.bidding ?? null };
}

/** The league's startup draft as the keeper rules read it: auctionEngine.startupDraftOf, kept here for its callers. */
export { startupDraftOf };

/**
 * The list of players left out by the MLB-only startup draft this MiLB draft runs beside (X09), or null when it runs
 * beside none. That is the league's newest MLB-only startup, unless another MiLB draft was made with it or after it
 * (the wizard makes the pair in one transaction, so they share a created time): that startup already has its MiLB
 * draft, and its frozen list, from an earlier season in a dynasty league, would bring back players who no longer
 * qualify for the minors spot. A keeper or redraft league's new MLB-only startup each season pairs again.
 */
async function companionLeftOut(db: HostedDb, draft: { id: string; leagueId: string }): Promise<string[] | null> {
  const startups = (await db.select({ createdAt: hostedDrafts.createdAt, poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, draft.leagueId), eq(hostedDrafts.type, "startup"))).orderBy(desc(hostedDrafts.createdAt))) as { createdAt: Date; poolFilter: Partial<PoolFilter> | null }[];
  const startup = startups.find((r) => r.poolFilter?.mlbOnly === true);
  const leftOut = startup?.poolFilter?.exclude;
  if (!startup || !Array.isArray(leftOut)) return null;
  const paired = await db.select({ id: hostedDrafts.id }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.leagueId, draft.leagueId), eq(hostedDrafts.type, "reserve"), ne(hostedDrafts.id, draft.id), gte(hostedDrafts.createdAt, startup.createdAt)))
    .limit(1);
  return paired.length ? null : leftOut.map(String);
}

/**
 * DS4: when a full-season startup draft starts (after the keeper cut), a league that holds players by then drafts from
 * the unrostered pool: a draft made before every startup draft used it still stores the universe pool, and one made
 * while rosters were empty drops its wholePool mark. The chat hears that players on a roster are off the board. True
 * when it wrote. Nothing changes for a draft already under way, any other draft, or a league with empty rosters.
 */
export async function settleStartupPoolAtStart(db: HostedDb, draftId: string): Promise<boolean> {
  const draft = await draftById(db, draftId);
  if (!draft || draft.status !== "scheduled" || draft.type !== "startup") return false;
  const pf: Partial<PoolFilter> = draft.poolFilter && typeof draft.poolFilter === "object" ? draft.poolFilter : { kind: "universe" };
  if (pf.kind !== "universe" && !(pf.kind === "unrostered" && pf.wholePool)) return false;
  const [league] = await db.select({ kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (!league || !isSeasonKind(league.kind)) return false;
  const held = await (db as any).select({ id: hostedRosters.id }).from(hostedRosters).where(eq(hostedRosters.leagueId, draft.leagueId)).limit(1);
  if (!held.length) return false;
  const { wholePool: _whole, ...rest } = pf;
  const copies = resolveCopies(league.settings);
  const next = { ...rest, kind: "unrostered", leagueId: draft.leagueId, ...(copies > 1 ? { copies } : {}) };
  const done = await db.update(hostedDrafts).set({ poolFilter: next, updatedAt: new Date(clockNow()) })
    .where(and(eq(hostedDrafts.id, draftId), eq(hostedDrafts.status, "scheduled"))).returning({ id: hostedDrafts.id });
  if (!done.length) return false;
  await postSystemMessage(db, draft.leagueId, "Players already on a roster are off the draft board.").catch(() => {});
  return true;
}

/** What refreshMinorsPools did: refreshed, or the reason it wrote nothing, with the list's size before and after. */
export interface MinorsPoolRefresh { draftId: string; refreshed: boolean; reason?: string; before: number; after: number }

/**
 * Rebuild the minors lists frozen into a scheduled reserve or MLB-only draft from player status now (X09). Every
 * reserve (MiLB) draft and every MLB-only startup draft, wherever it was scheduled; launchDraft calls it as the draft
 * starts, after the keeper cut. An MLB-only draft leaves out everyone who qualifies for the minors spot now. A MiLB
 * draft takes everyone who qualifies now plus everyone the MLB-only draft it runs beside left out (companionLeftOut),
 * so no player falls between the two drafts (players already on a roster drop out when the pool is read). Writes
 * nothing (reason) when the draft is gone (not_found), not scheduled (not_scheduled), offline (offline: both entry
 * routes check the pool before the draft starts, so it keeps the list it was made with), has no minors list or is a
 * fun kind's (not_minors), finds no eligible player (none_eligible: the old list stays) or would write the same set
 * (unchanged). During a draft the lists stay frozen.
 */
export async function refreshMinorsPools(db: HostedDb, draftId: string): Promise<MinorsPoolRefresh> {
  const out: MinorsPoolRefresh = { draftId, refreshed: false, before: 0, after: 0 };
  const draft = await draftById(db, draftId);
  if (!draft) return { ...out, reason: "not_found" };
  const pf: Partial<PoolFilter> = draft.poolFilter && typeof draft.poolFilter === "object" ? draft.poolFilter : {};
  const kind = draft.type === "reserve" && Array.isArray(pf.only) ? "reserve" : pf.mlbOnly === true && Array.isArray(pf.exclude) ? "mlbOnly" : null;
  const old = ((kind === "reserve" ? pf.only : kind === "mlbOnly" ? pf.exclude : null) ?? []).map(String);
  out.before = old.length;
  if (draft.status !== "scheduled") return { ...out, reason: "not_scheduled" };
  if (draft.mode === "offline") return { ...out, reason: "offline" };
  if (!kind) return { ...out, reason: "not_minors" };
  const [league] = await db.select({ id: hostedLeagues.id, kind: hostedLeagues.kind, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (!league || !isSeasonKind(league.kind)) return { ...out, reason: "not_minors" };
  let ids = await minorsPoolIds(db, league, pf as PoolFilter, kind);
  if (kind === "reserve") {
    if (ids.length === 0) return { ...out, reason: "none_eligible" };
    const leftOut = await companionLeftOut(db, draft);
    if (leftOut) ids = [...new Set([...ids, ...leftOut])];
  }
  out.after = ids.length;
  const was = new Set(old);
  if (new Set(ids).size === was.size && ids.every((id) => was.has(id))) return { ...out, reason: "unchanged" };
  // Guard on status in the write too: a draft that started meanwhile keeps the list it started with.
  const done = await db.update(hostedDrafts)
    .set({ poolFilter: kind === "reserve" ? { ...pf, only: ids } : { ...pf, exclude: ids }, updatedAt: new Date(clockNow()) })
    .where(and(eq(hostedDrafts.id, draftId), eq(hostedDrafts.status, "scheduled")))
    .returning({ id: hostedDrafts.id });
  if (!done.length) return { ...out, reason: "not_scheduled" };
  console.log(`[hosted] draft ${draftId}: minors pool refreshed, ${out.before} to ${out.after}`);
  return { ...out, refreshed: true };
}
