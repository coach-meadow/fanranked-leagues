/**
 * A lineup move: put a player in a slot he is eligible for, or swap him with the player who holds it.
 * Moved out of PUT /api/hosted/leagues/:id/fun/roster/slot so the iPhone app's move runs the same rules.
 * The website route sends `status` and `body` exactly as it always has. `code` is for the app, which branches on it;
 * the website's bodies carry a code only where they always did. `moved` says the shown seats changed, or the stored
 * choice of a player the move named did. `ctx.onlyTeam` (the app) refuses a player on any other roster; the website
 * passes none.
 */
import { and, eq } from "drizzle-orm";
import { hostedRosters } from "@shared/schema";
import { assignSlots, hasSlots, inSeatOrder, isMinorsSlot, isSeatKey, planMove, pinSeats, scoringStartersChanged, type CustomSlot } from "@shared/hosted/rosterSlots";
import { capacityOf as slotCapacityOf } from "@shared/hosted/rosterSlots";
import { reserveRoomProblem, reserveKindOfSlot, reserveFamily, parkSeats, type ParkSeat } from "@shared/hosted/reserveSpots";
import { shiftIsoDay } from "@shared/hosted/etTime";
import { isReserveSlot, benchIsReserve, capMoveMatters, reserveRosterOf } from "@shared/hosted/rosterSlots";
import { activationRoomProblem, activationRoomProblemForRows } from "./dynastyMoves";
import { rosterMoveCapProblem, seatBudgetsFor } from "../capMoves";
import { etDate } from "../scoring/statSync";
import { clockNow } from "../../lib/clock";
import { outsideContest } from "../outsideContest";
import { weekLock, dayLabel, lineupLockRead, lineupWriteFor, lockLines, wholeLineupLocked, NOT_WEEKLY } from "../weeklyRoster";
import { nameMap as playerNameMap, playerFlags as rosterPlayerFlags } from "./teamDay";
import { clearSlotOverrides } from "../slotOverrides";
import { minorsLockProblem, minorsLockedIds } from "../minorsLock";
import { eligiblePositionsFor } from "../eligibility";
import { plannedSeat, savePlannedSeat, bestBallOn, refreshTeamDay, dropFromPlans } from "../dayLineups";
import { isDynasty, gameFor, toFunSlot, fromFunSlot, customSlotsFor } from "./dynastyShell";
import type { Membership } from "../membership";
import type { db as appDb } from "../../db";

type Db = typeof appDb;

export interface SlotMoveAnswer { status: number; body: any; code?: string; moved?: boolean }

/** A team view row as reserveMovesFor reads it: the eligibility flags and the lock the team day already worked out (`lockMoveNote`: the lineup move's refusal for a locked row, in the lock's own words). */
export interface ReserveRow { playerId: string; name?: string | null; positions?: readonly string[]; locked?: boolean; lockMoveNote?: string | null; onIl?: boolean; onIl60?: boolean; prospect?: boolean; inMinors?: boolean; notActive?: boolean; taxiOk?: boolean; minorsOk?: boolean }
/** `parkBlocked`: the league's other reserve seats he cannot take now, each with the move's refusal. */
export interface ReserveMoves { park: string[]; activate: boolean; parkBlocked: { slot: string; reason: string }[] }

/** The lineup lock's refusal for a player whose game has started. */
const gameStartedLine = (name: string | null | undefined) => `${name ?? "That player"}'s game has started. Lineup changes reopen tomorrow.`;

/**
 * What the team's manager can do with each player's reserve spot now, by the rules rosterSlotMove runs: the seats he
 * can be parked in (shared/hosted/reserveSpots.ts parkSeats) and whether he can come back to the active roster.
 * A locked player can do neither; a player held in his minors spot (minorsLock.ts) cannot come back, and nobody can
 * while every active spot is taken (dynastyMoves.ts activationRoomProblem). Each seat he cannot take carries the
 * refusal the move would answer (parkSeats; the lineup lock's for a locked player). `rows` are the team day's player rows.
 */
export async function reserveMovesFor(db: Db, league: any, franchiseId: string, rows: readonly ReserveRow[]): Promise<Map<string, ReserveMoves>> {
  const none: ReserveMoves = { park: [], activate: false, parkBlocked: [] };
  const slots = gameFor(league).rosterSlots;
  if (!isDynasty(league) || !hasSlots(slots)) return new Map(rows.map((r) => [r.playerId, none]));
  const custom: CustomSlot[] = customSlotsFor(league);
  const stored = await db.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const heldDown = await minorsLockedIds(db as any, league, franchiseId, stored);
  // Each parked player's return counted on the rows after it (he gives up any IL replacement spot he earns).
  const full = (playerId: string) => !!activationRoomProblemForRows(league, stored, stored.map((s) => (s.playerId === playerId ? { ...s, slot: "bench" } : s)));
  const capacity = (seat: string) => slotCapacityOf(slots, seat as any, custom);
  return new Map(rows.map((r) => {
    // A minors spot takes only a player the league's minors rule lets in (minorsOk); the purple M (inMinors) is display only.
    const seats: ParkSeat[] = parkSeats({ ...r, id: r.playerId, positions: r.positions ?? [], inMinors: !!r.inMinors && !!r.minorsOk }, stored, capacity);
    if (r.locked) return [r.playerId, { ...none, parkBlocked: seats.map((s) => ({ slot: s.seat, reason: r.lockMoveNote ?? gameStartedLine(r.name) })) }];
    const parked = isReserveSlot(stored.find((s) => s.playerId === r.playerId)?.slot);
    const park = seats.filter((s) => !s.reason).map((s) => s.seat);
    const parkBlocked = seats.flatMap((s) => (s.reason ? [{ slot: s.seat, reason: s.reason }] : []));
    return [r.playerId, { park, activate: parked && !full(r.playerId) && !heldDown.has(r.playerId), parkBlocked }];
  }));
}

const refused = (status: number, body: any, code: string): SlotMoveAnswer => ({ status, body, code });

/**
 * A team's roster as the lineup move seats it: its rows in seat order (F10, so equally fitting players seat as the
 * day's snapshot and the fill seat them), names, and each player as the slot engine reads him (positions, his stored
 * or planned seat as `parked`, the reserve flags). `plannedDate`: a day ahead, whose planned seat stands in for the
 * stored one. Optimize Lineup (server/hosted/lineupOptimizer.ts) reads the same roster, so it suggests from the seats
 * the move will see.
 */
export async function seatingRoster(db: Db, league: any, franchiseId: string, plannedDate: string | null) {
  const dyn = isDynasty(league);
  const rows = inSeatOrder(await db.select({ id: hostedRosters.id, playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId))));
  const ids = rows.map((r) => r.playerId);
  const [names, flags, elig] = await Promise.all([playerNameMap(db, ids), rosterPlayerFlags(db, ids, { league, rows }), eligiblePositionsFor(db as any, league, ids)]);
  const planned = plannedDate ? await plannedSeat(db as any, franchiseId, plannedDate) : null;
  // A minors spot takes only a player the league's minors rule lets in (minorsOk: Age Limit, Games Max, Days on
  // Roster), as the park route and the day's scoring seat read it; the purple M (inMinors) alone is not enough.
  const stored = rows.map((r) => { const f = flags.get(r.playerId); return { id: r.playerId, positions: (elig.get(r.playerId) ?? names.get(r.playerId)?.positions ?? []) as string[], parked: planned?.[r.playerId] ?? (dyn ? toFunSlot(r.slot) : r.slot), ...f, inMinors: !!f?.inMinors && !!f?.minorsOk }; });
  return { rows, ids, names, stored, planned };
}

/** `body` is the website's request body: playerId, slot ("auto" clears the choice), displace, date, and for a commissioner franchiseId. */
export async function rosterSlotMove(db: Db, m: Membership | null, body: any, ctx: { actor: string | null; onlyTeam?: string }): Promise<SlotMoveAnswer> {
  if (!m) return refused(404, { error: "League not found" }, "league_not_found");
  if (m.league.kind !== "playoff_draft" && !isDynasty(m.league)) return refused(400, { error: "This format has no roster slots" }, "opens_on_web");
  const dyn = isDynasty(m.league);
  const slots = gameFor(m.league).rosterSlots;
  const custom: CustomSlot[] = customSlotsFor(m.league);
  if (!hasSlots(slots)) return refused(400, { error: "The commissioner has not set roster slots" }, "no_slots");
  const playerId = String(body?.playerId ?? "");
  const target = String(body?.slot ?? "auto");
  const displace = body?.displace ? String(body.displace) : null;
  // Hardening plan 4.3: a move on a day ahead saves as that day's planned seat and touches no roster row.
  const moveDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date ?? "")) ? String(body.date) : null;
  if (target !== "auto" && !isSeatKey(target, custom)) return refused(400, { error: "Unknown slot" }, "bad_slot");
  // Copies of each player: the caller's own copy first (a commissioner may name the team).
  const held = await db.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, m.league.id), eq(hostedRosters.playerId, playerId)));
  const wantTeam = m.isCommissioner && body?.franchiseId ? String(body.franchiseId) : m.mine?.id;
  const row = held.find((r) => r.franchiseId === wantTeam) ?? held[0];
  if (!row) return refused(404, { error: "That player is not on a roster in this league" }, "not_found");
  if (ctx.onlyTeam && row.franchiseId !== ctx.onlyTeam) return refused(403, { error: "That player is not on your roster." }, "not_your_player");
  if (row.franchiseId !== m.mine?.id && !m.isCommissioner) return refused(403, { error: "Not your roster" }, "not_your_player");
  // Lineup lock: once a player's game today has started, they
  // stay where they are, and nobody can be swapped into their spot either.
  // Best ball: the engine seats the day's best lineup, so a manager's seat never locks.
  const nowMs = clockNow();
  const dayOfMove = moveDate ?? etDate(nowMs);
  const bestBall = bestBallOn(m.league);
  const wlSlot = bestBall ? NOT_WEEKLY : await weekLock(db as any, m.league, nowMs);
  // A day ahead saves a plan; a league that locks player by player for the week writes its one lineup now (lineupWriteFor).
  const write = lineupWriteFor(m.league, wlSlot, dayOfMove, nowMs);
  const ahead = !!moveDate && write.ahead;
  const { rows, ids, names, stored } = await seatingRoster(db, m.league, row.franchiseId, ahead ? moveDate : null);
  if (dayOfMove < etDate(nowMs)) return refused(409, { error: "That day is over. Lineup changes apply to today and the days ahead.", code: "past_day" }, "past_day");
  // The whole lineup locked for the week (a weekly league that locks player by player never is: each row answers below).
  if (wholeLineupLocked(m.league, wlSlot, dayOfMove, nowMs)) return refused(409, { error: `Lineups are locked for the ${wlSlot.unit ?? "week"}. They reopen ${wlSlot.reopensOn ? dayLabel(wlSlot.reopensOn) : `when the ${wlSlot.unit ?? "week"} ends`}; a lineup for ${wlSlot.nextStartsOn ? dayLabel(wlSlot.nextStartsOn) : `the next ${wlSlot.unit ?? "week"}`} on can be set now.`, code: "week_locked" }, "week_locked");
  if (write.refusal) return refused(409, { error: write.refusal, code: "one_lineup" }, "one_lineup");
  // L4: the same lock rule the team-day view shows (weeklyRoster.lineupLockRead).
  const lockRead = await lineupLockRead(db as any, m.league, ids, { date: dayOfMove, nowMs, wl: wlSlot });
  const lockedAll = lockRead.locked;
  const locked = lockedAll;
  // What the lock is, in words (shared/hosted/lineupLock.ts): his own game today, the day's first game, or his first game of the week.
  const lockOf = (id: string, fallback?: string) => lockLines(lockRead, names.get(id)?.name ?? fallback);
  // Every player is pinned to the seat he shows today before the move is planned, the locked ones first,
  // so a move elsewhere never reshuffles a locked player through the auto pass and trips the lock on him.
  // The Active Roster Cap the automatic seating holds where the Bench counts as reserve; null elsewhere.
  const budget = (await seatBudgetsFor(db as any, m.league, nowMs))?.(row.franchiseId) ?? null;
  const roster = pinSeats(stored, slots, lockedAll, custom, budget);
  if (locked.has(playerId)) return refused(409, { error: lockOf(playerId).move }, "locked");
  if (displace && locked.has(displace)) return refused(409, { error: lockOf(displace).spot }, "locked");
  // Reserve spot rule: a move into an IL, MiLB, NA or TAXI spot needs an open one, counted from the
  // stored rows so a player parked over the count (or no longer eligible) still fills his spot. 0 spots = none.
  if (target !== "auto" && isReserveSlot(target)) {
    const full = reserveRoomProblem(target, slotCapacityOf(slots, target, custom), rows, playerId, displace);
    if (full) return refused(409, { error: full }, "reserve_spot");
  }
  const plan = target === "auto" ? null : planMove(roster, slots, playerId, target as any, displace, custom);
  if (plan?.error) throw Object.assign(new Error(plan.error), { status: 409 });
  const changes: Record<string, string | null> = plan ? plan.parked : { [playerId]: null };
  // Lock Players in Minors Slots: neither his own move nor a swap takes him out until he graduates, a
  // planned day included. The commissioner acting for another team is exempt.
  if (!(m.isCommissioner && row.franchiseId !== m.mine?.id)) {
    const leaving = rows.filter((r) => isMinorsSlot(r.slot) && r.playerId in changes && !isMinorsSlot(changes[r.playerId])).map((r) => r.playerId);
    const heldDown = await minorsLockProblem(db as any, m.league, row.franchiseId, leaving);
    if (heldDown) return refused(409, { error: heldDown, code: "minors_locked" }, "minors_locked");
  }
  // Pin everyone's resulting seat so one move never reshuffles the rest of
  // the lineup: the moved player (and any displaced one) get their planned
  // slot, and every auto-seated player keeps the seat they were in.
  const after = roster.map((p) => ({ ...p, parked: p.id in changes ? changes[p.id] : p.parked }));
  const seat = assignSlots(after, slots, custom, budget).slotOf;
  // Hardening plan 1.3: a locked player keeps his seat even when he held it by automatic seating. "moved" means a different seat from the one he shows today, not from the slot stored on his row; an
  // auto-seated player's stored slot and shown seat differ, and that is not a move.
  const shownNow = assignSlots(stored, slots, custom, budget).slotOf;
  const seatMoved = () => rows.some((r) => (seat[r.playerId] ?? "auto") !== (shownNow[r.playerId] ?? "auto"));
  const movedIds = rows.filter((r) => (seat[r.playerId] ?? "auto") !== (shownNow[r.playerId] ?? "auto")).map((r) => r.playerId).filter((id) => id !== playerId && id !== displace);
  if (movedIds.length && !ahead) {
    const stuck = movedIds.find((id) => lockedAll.has(id));
    if (stuck) return refused(409, { error: lockOf(stuck).held }, "locked");
  }
  // A move that brings a parked player back to the active roster (Activate, a move to the bench or a starting
  // slot) needs an open active spot, as the park route asks, counted on the rows after the move. A swap with an active
  // player keeps the count and always fits.
  if (!ahead) {
    const storedAfter = (r: { playerId: string; slot: string | null }) => {
      const next = dyn ? fromFunSlot(seat[r.playerId] ?? "auto") : (seat[r.playerId] ?? "auto");
      return reserveKindOfSlot(r.slot) && !reserveKindOfSlot(next) && !(r.playerId in changes) ? r.slot : next;
    };
    const full = activationRoomProblemForRows(m.league, rows, rows.map((r) => ({ ...r, slot: storedAfter(r) })), nowMs);
    // A swap whose displaced player does not fit the mover's spot (a starter for a minors player, and no prospect) is
    // refused for that reason: the full roster is only why it cannot go through as a call-up instead.
    if (full && plan?.swapMiss && displace) return refused(409, { error: `${plan.swapMiss}, so ${names.get(displace)?.name ?? "that player"} cannot take ${names.get(playerId)?.name ?? "this player"}'s spot. ${full}` }, "bad_move");
    if (full) return refused(409, { error: full }, "roster_full");
    // A hard cap refuses a move that puts more of a salary on the cap and leaves the team
    // over it (a player back from the IL or up from the Minors counts in full). The commissioner acting for another team is exempt.
    // The Reserve Roster: a move across the league's line between active and reserve is checked the same way;
    // with the Bench counted as reserve each player is read from the seat he shows today, so a bench player moved into
    // the lineup puts his salary on the active roster and a swap that sends as much down passes.
    if (!(m.isCommissioner && row.franchiseId !== m.mine?.id)) {
      const reserve = reserveRosterOf(m.league.settings);
      const bySeat = benchIsReserve(reserve);
      const before = (r: { playerId: string; slot: string | null }) => (bySeat ? (dyn ? fromFunSlot(shownNow[r.playerId] ?? "auto") : (shownNow[r.playerId] ?? r.slot)) : r.slot);
      const capMoves = rows.flatMap((r) => { const next = storedAfter(r); const was = before(r); return next !== was && capMoveMatters(was, next, reserve) ? [{ r, next, was }] : []; });
      const overCap = await rosterMoveCapProblem(db as any, m.league, row.franchiseId, Object.fromEntries(capMoves.map((x) => [x.r.playerId, x.next])), nowMs, bySeat ? Object.fromEntries(capMoves.map((x) => [x.r.playerId, x.was])) : undefined);
      if (overCap) return refused(409, { error: overCap, code: "cap_over" }, "cap_over");
    }
  }
  // Grand Prize (spec 2.3): a lineup move counts when it changes who scores; a planned day counts on the day it is saved.
  const contestMove = () => { if (scoringStartersChanged(shownNow, seat, custom)) outsideContest().noteMove({ leagueId: m.league.id, franchiseId: row.franchiseId, actorUserId: ctx.actor, kind: "lineup", atMs: nowMs }); };
  if (ahead) {
    await savePlannedSeat(db as any, m.league.id, row.franchiseId, moveDate!, seat);
    contestMove();
    return { status: 200, body: { ok: true, changes, seat, date: moveDate }, moved: seatMoved() };
  }
  let choiceChanged = false;
  let wrote = false;
  const reserveMoved: string[] = [];
  for (const r of rows) {
    const next = seat[r.playerId] ?? "auto";
    const stored = dyn ? fromFunSlot(next) : next;
    // Reserve spot rule: a parked player the seating bumped (over the count, or no longer eligible)
    // stays parked until his own move takes him out; another player's lineup move never ejects him.
    if (reserveKindOfSlot(r.slot) && !reserveKindOfSlot(stored) && !(r.playerId in changes)) continue;
    if (stored !== r.slot) {
      if (r.playerId in changes) choiceChanged = true;
      await db.update(hostedRosters).set({ slot: stored }).where(eq(hostedRosters.id, r.id));
      wrote = true;
      if ((isReserveSlot(r.slot) || isReserveSlot(stored)) && !reserveFamily(stored).includes(String(r.slot ?? ""))) reserveMoved.push(r.playerId);
    }
  }
  // Plans saved earlier for the days ahead leave a player who just moved into or out of a reserve spot where he is.
  if (reserveMoved.length) await dropFromPlans(db as any, row.franchiseId, reserveMoved, shiftIsoDay(etDate(nowMs), 1));
  // A player who left the spot the commissioner put him in leaves the override behind.
  if (reserveMoved.length) await clearSlotOverrides(db as any, m.league, reserveMoved, nowMs);
  // today's snapshot takes the move now, while the moved players are still unlocked.
  if (wrote) await refreshTeamDay(db as any, m.league, row.franchiseId, nowMs);
  contestMove();
  return { status: 200, body: { ok: true, changes, seat }, moved: seatMoved() || choiceChanged };
}
