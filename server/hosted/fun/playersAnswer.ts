/**
 * The Players board's answer for a season league or a Playoff Draft: GET /fun/available's branch, moved here unchanged
 * so the app's GET /players serves the same board. Two things differ by caller, so each passes them in:
 * the website lifts a stale sweep lock as it reads, and the app, whose reads never write, only asks whether one is stale.
 * A side game with a Players tab of its own (Long Ball) answers for itself.
 */
import { eq } from "drizzle-orm";
import { etDate } from "@shared/hosted/etTime";
import { activeInjuryTags } from "@shared/hosted/injuryTags";
import { playerCostKind } from "@shared/hosted/keeperCost";
import { PICKUP_SURPLUS_HEAD } from "@shared/hosted/keeperOutlook";
import { teamLockMessage, teamLockOf, teamMoveOff, teamMoveOffMessage } from "@shared/hosted/leagueGuards";
import { LEGALITY_LOCK_BY } from "@shared/hosted/legalityEnforcement";
import { resolveCopies, unavailableIds } from "@shared/hosted/playerPool";
import { reserveRosterOf, reserveSpotsLeftActive, rowsHeldAgainstLimit } from "@shared/hosted/rosterSlots";
import { leaguePickupRule } from "@shared/hosted/salaryCost";
import { dropNoteDays, rowClaimSystem } from "@shared/hosted/waivers";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { clockNow } from "../../lib/clock";
import { leagueRules } from "../eligibility";
import { ownerSalaryCells } from "../keeperLedger";
import { pickupValuesFor } from "../keeperOutlook";
import { moveBudget } from "../legality";
import type { Membership } from "../membership";
import { addsClosedProblem } from "../seasonMode";
import { waiverInfo } from "../waiverEngine";
import { weekLock } from "../weeklyRoster";
import { dynastyMovesOpen, gameFor, isDynasty } from "./dynastyShell";
import { leaguePhase, pastCutDownOn, lockedPlayerIds, movesOpen, rosterLimit } from "./freeAgency";
import { boardAnswerBase, boardLeaguePool, boardMatches, boardPageRows, boardPageSched, boardRange, dynastyPlayersBoard, leagueBoardRows, type PlayersBoard } from "./playersBoard";
import { playersMeta } from "./playersData";
import { parseBoardQuery, rankByPlayoffPoints } from "./playersQuery";
import { windowFor } from "./standingsRows";
import { tagBadge } from "./teamDay";
import { watchlistOf, watchTeamOf } from "./watchlists";
import { draftHeldRows, milbHeldIds, MILB_POOL_OWNER } from "../draftHolds";

/** Every roster row in a league. The slots stay on the server: nothing on the board says where a player sits. */
export const boardRosterRows = (db: any, leagueId: string): Promise<any[]> => db
  .select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId, slot: hostedRosters.slot, acquiredVia: hostedRosters.acquiredVia, acquiredAt: hostedRosters.acquiredAt })
  .from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));

export interface BoardAsk {
  /** The board's query, as parseBoardQuery reads it. */
  query: Record<string, unknown>;
  /** Whose watch list the board reads. */
  watchUserId: string;
  /** A side game's own board (addOnGames.ts); the app opens none, so it passes none. */
  gameBoard?: (slot: "H" | "P", range: string, today: string) => Promise<PlayersBoard>;
  /** Does the sweep's lock on this team no longer apply? The website lifts it as it answers; the app's read only asks. */
  staleLock: (leagueId: string, franchiseId: string) => Promise<boolean>;
}

/**
 * Whether the acting team's moves are open, and why adds are closed, as the board greys Add: the player card (app) reads
 * the same. WAIV-2: a locked or cut team's manager sees every Add greyed with the lock's own reason; a sweep
 * lock on a roster fixed since the sweep comes off first (WAIV-14). Off-Season Mode or a best ball
 * league: the reason adds are closed, so the board greys Add and says why.
 */
export async function rosterGate(db: any, m: Membership, staleLock: BoardAsk["staleLock"]): Promise<{ movesOpen: boolean; addsClosed: string | null }> {
  let myLock = m.mine && !m.isCommissioner ? teamLockOf(m.league.settings, m.mine.id) : null;
  if (myLock?.by === LEGALITY_LOCK_BY && await staleLock(m.league.id, m.mine!.id).catch(() => false)) myLock = null;
  return {
    movesOpen: !myLock && (dynastyMovesOpen(m.league) ?? m.league.state === "in_season"),
    // Team Permissions: a team whose adds and claims the commissioner turned off sees Add greyed with why.
    addsClosed: myLock ? teamLockMessage(null, myLock, true)
      : m.mine && !m.isCommissioner && teamMoveOff(m.league.settings, m.mine.id, ["adds"]) ? teamMoveOffMessage("adds")
      : await addsClosedProblem(db as any, m.league as any, clockNow()).catch(() => null),
  };
}

/** One page of the league's board for this reader. Rows are the cached board with the league and the reader laid over. */
export async function leagueBoardAnswer(db: any, m: Membership, rosterRows: any[], ask: BoardAsk): Promise<any> {
  const win = windowFor(m.league as any);
  // PD1: a player picked in a draft still running is held for that team, so the board shows him taken, not free.
  const onRoster = new Set(rosterRows.map((r) => `${r.franchiseId}:${r.playerId}`));
  const heldRows: any[] = [...rosterRows, ...(await draftHeldRows(db, m.league.id)).filter((h) => !onRoster.has(`${h.franchiseId}:${h.playerId}`))];
  const rosteredIds: string[] = heldRows.map((r) => r.playerId);
  // Server-side pages: the slot's whole board is built once per league, slot, range and
  // day, kept in the league read cache, and every request filters, sorts and pages it here. Who owns whom,
  // waivers, injury tags and the reader's watch list are joined per request, so a roster move shows at once.
  const bq = parseBoardQuery(ask.query);
  const today = etDate(clockNow());
  const dynasty = isDynasty(m.league);
  const game = dynasty ? gameFor(m.league) : (m.league.settings as any)?.game;
  const post = !dynasty && bq.range === "post";
  // A Playoff Draft's Postseason view leads with whoever has scored the most playoff points.
  if (post && !bq.sort) { bq.sort = "points"; bq.dir = -1; }
  // The board's own range (boardRange), never the raw ?range=: a junk value cannot add a cache entry and push other
  // leagues' boards out of the shared cache.
  const buildRange = post ? "season" : boardRange(bq.range);
  const boardFor = (slot: "H" | "P") => (dynasty ? dynastyPlayersBoard(m.league, game, slot, buildRange, today) : ask.gameBoard!(slot, buildRange, today));
  const board = await boardFor(bq.slot);
  if (!board.field) {
    return { kind: m.league.kind, players: [], total: 0, fieldPending: true, format: game?.format ?? "points", categories: game?.categories ?? [], ...playersMeta(ask.query.range, today), teamSched7: {} };
  }
  const copies = dynasty ? resolveCopies(m.league.settings) : 1;
  const blocked = new Set(dynasty ? unavailableIds(heldRows, m.mine?.id ?? null, copies) : rosteredIds);
  // PD2: a player the split league's MiLB draft still holds shows as held by it, not free, and cannot be added.
  const milbHeld = dynasty ? await milbHeldIds(db, m.league.id) : new Set<string>();
  for (const id of milbHeld) blocked.add(id);
  const rosteredAny = new Set(rosteredIds);
  const ownerOf = new Map<string, string>();
  for (const r of heldRows) {
    const nm = m.franchises.find((f) => f.id === r.franchiseId)?.name ?? "Rostered";
    const had = dynasty ? ownerOf.get(r.playerId) : null;
    ownerOf.set(r.playerId, had ? `${had}, ${nm}` : nm);
  }
  for (const id of milbHeld) if (!ownerOf.has(id)) ownerOf.set(id, MILB_POOL_OWNER);
  const wv = await waiverInfo(db as any, m.league).catch(() => null);
  const injuryTags = dynasty ? activeInjuryTags((m.league as any).settings, today) : new Map();
  // The per-request layer: only the rows it changes are copied.
  // Waiver Dates: a player whose status the commissioner set carries the mark (WAIVERS_SET_LINE).
  const waiversSet = new Set<string>(wv?.waiversSet ?? []);
  const touched = new Set<string>([...Array.from(ownerOf.keys()), ...Object.keys(wv?.onWaivers ?? {}), ...Array.from(waiversSet), ...Array.from(injuryTags.keys())]);
  const overlay = (rows0: any[]) => leagueBoardRows(post ? rankByPlayoffPoints(rows0) : rows0, rosteredAny, touched,
    (r) => ({ owner: ownerOf.get(r.id) ?? null, addable: copies > 1 && !blocked.has(r.id), waiversUntil: wv?.onWaivers?.[r.id] ?? null, waiversSet: waiversSet.has(r.id), claimRunsAt: wv?.claimRunsAt?.[r.id] ?? null, injuryTag: dynasty ? tagBadge(injuryTags.get(r.id)) : null }));
  const watched = new Set(watchlistOf((m.league as any).settings, ask.watchUserId, watchTeamOf(m as any)));
  const caps = new Set<string>(board.capabilities);
  const qctx = { watched, caps, today, post };
  // Find any player: hitters and pitchers, every availability and level, owners shown.
  const otherBoard = () => boardFor(bq.slot === "H" ? "P" : "H");
  const result = await boardMatches(board, otherBoard, overlay, bq, qctx);
  const base = boardAnswerBase(dynasty ? "dynasty" : m.league.kind, board, bq, result);
  if (bq.countOnly) return base;
  const page = result.players;
  const wlPool = dynasty ? await weekLock(db as any, m.league, clockNow()) : { weekly: false, locked: false, nextStartsOn: null } as any;
  const lockedPool = wlPool.weekly ? new Set<string>() : await lockedPlayerIds(db as any, page.map((r) => r.id), clockNow(), leagueRules(m.league));
  // The owner's salary on a rostered player's row, in a league whose players cost a salary.
  const salaryOf = dynasty ? await ownerSalaryCells(db as any, m.league, rosterRows, page.map((r) => String(r.id))) : new Map<string, string>();
  // A free agent's Pickup Surplus (Keeper and Dynasty Values, Phase 2): in a league whose keepers cost a salary under
  // the cap, Frank's next season against what his pickup signs for: a FAAB claim at the league's minimum bid (the bid
  // the claim confirm starts at), an add at once at no bid (waivers.rowClaimSystem).
  const pickupRule = dynasty && playerCostKind(m.league as any) === "salary" ? leaguePickupRule(m.league.settings) : null;
  const pickupBids = new Map<string, number | null>(page.filter((r) => !r.owner).map((r) => [String(r.id), wv && rowClaimSystem(wv.settings.mode, wv.freeAgents, r.waiversUntil) === "faab" ? Number(wv.settings.minBid) || 0 : null]));
  const pickupOf = pickupRule
    ? await pickupValuesFor(db as any, m.league, pickupBids, pickupRule).catch((err) => { console.warn("[hosted-fun] pickup surplus unavailable:", err?.message ?? err); return new Map(); })
    : new Map();
  const players = boardPageRows(page, (r) => ({ ...(dynasty ? { injuryTag: r.injuryTag ?? null } : {}), locked: lockedPool.has(r.id), ...(salaryOf.has(r.id) ? { salary: salaryOf.get(r.id) } : {}), ...(pickupOf.has(r.id) ? { pickup: pickupOf.get(r.id) } : {}) }));
  // A search mixes slots: each row's other-slot schedule comes from the other board's clubs.
  const teamSched7 = await boardPageSched(board, otherBoard, bq, players);
  if (dynasty) {
    const myCount = m.mine ? rowsHeldAgainstLimit(rosterRows.filter((r: any) => r.franchiseId === m.mine!.id), reserveRosterOf(m.league.settings)).length : 0;
    const gate = m.mine ? await rosterGate(db, m, ask.staleLock) : null;
    return {
      ...base, statsSeason: board.statsSeason,
      leaguePool: boardLeaguePool(m.league.settings),
      // The commissioner's adds-per-week and per-season limits (rules.transactions), so the board can say
      // what is left before the add or claim engines refuse the move. Null when the league sets no limit.
      roster: m.mine ? { count: myCount, max: rosterLimit(game, leagueRules(m.league), leaguePhase(m.league as any), pastCutDownOn(m.league as any)), movesOpen: gate!.movesOpen,
        addsClosed: gate!.addsClosed,
        budget: (() => { const t = leagueRules(m.league).transactions; return t.weeklyLimit > 0 || t.seasonLimit > 0; })() ? await moveBudget(db as any, m.league as any, m.mine.id).catch(() => null) : null } : null,
      // A cap league's pickup rule (salaryCost.pickupRuleOf): the add and claim confirms print what the move signs for.
      contract: leaguePickupRule(m.league.settings),
      // The Players list's Pickup Surplus column head, when a row on the page carries one.
      pickupHead: pickupOf.size ? PICKUP_SURPLUS_HEAD : null,
      format: game.format, categories: board.categories, latestRound: null,
      // `freeAgentsNow`: how a free agent is acquired right now (an add at once, or a claim and its system), with the open
      // pickups window; the board picks Add or Claim from it and a row's own hold (waivers.rowClaimSystem).
      waivers: wv ? { mode: wv.settings.mode, nextRunAt: wv.nextRunAt, minBid: wv.settings.minBid, postDropDays: dropNoteDays(wv.settings), freeAgents: wv.settings.freeAgents, addEffective: wv.settings.addEffective, effectiveOn: wlPool.locked ? wlPool.nextStartsOn : null, requireDrop: wv.settings.requireDrop, freeAgentsNow: wv.freeAgents, openPickups: wv.openPickups, systemsLine: wv.systemsLine } : null,
      fieldTeams: board.fieldTeams,
      players,
      teamSched7,
      window: win, mode: m.league.mode,
    };
  }
  return {
    ...base,
    roster: m.mine ? { count: rowsHeldAgainstLimit(rosterRows.filter((r: any) => r.franchiseId === m.mine!.id), reserveRosterOf(m.league.settings)).length, max: rosterLimit(game, leagueRules(m.league), leaguePhase(m.league as any), pastCutDownOn(m.league as any)) + reserveSpotsLeftActive(game.rosterSlots, reserveRosterOf(m.league.settings)), movesOpen: movesOpen(game) && (dynastyMovesOpen(m.league) ?? m.league.state === "in_season") } : null,
    format: game?.format ?? "points", categories: board.categories, latestRound: board.latestRound,
    waivers: wv ? { mode: wv.settings.mode, nextRunAt: wv.nextRunAt, minBid: wv.settings.minBid, postDropDays: dropNoteDays(wv.settings), freeAgents: wv.settings.freeAgents, addEffective: wv.settings.addEffective, requireDrop: wv.settings.requireDrop, freeAgentsNow: wv.freeAgents, openPickups: wv.openPickups, systemsLine: wv.systemsLine } : null,
    fieldTeams: board.fieldTeams, fieldFinal: board.fieldFinal, fieldNote: board.fieldNote,
    players,
    teamSched7,
  };
}
