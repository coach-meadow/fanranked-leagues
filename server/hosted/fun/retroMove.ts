/**
 * Retroactive roster moves: a commissioner add,
 * drop, move between teams or seat change that takes effect on a past date.
 *
 * Normal moves take effect now (an add tomorrow, a drop today) and closed days
 * score from the lineup snapshot frozen while the day was live. A retro move
 * rewrites both from the effective date forward:
 *   - the roster history ledger gets stints dated on the effective date, so
 *     the player counts (or stops counting) for the team from that day;
 *   - every day snapshot from that date through today is patched so he sits in
 *     (or leaves) the chosen seat, and so is any weekly lineup a manager set for
 *     those weeks (weekly-lineup scoring reads the ledger on closed days);
 *   - a move between teams carries his contract, as a trade does, with no dead
 *     money;
 *
 *   - every finalized week from that date is re-scored and the standings
 *     caches are cleared.
 */
import { and, eq, gte, inArray, isNull, lte, ne, or, gt } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { hostedFranchises, hostedLeagueAudit } from "../../../shared/models/hostedLeagues";
import { hostedRosters, hostedLineups, hostedRosterHistory, hostedContracts } from "../../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../../shared/models/hostedContractsV2";
import { contractsV2On } from "../contracts";
import { tableExists } from "../schemaProbe";
import { players } from "../../../shared/models/players";
import { hostedMatchups } from "../../../shared/models/hostedMatchups";
import { type HostedDb } from "../core/db";
import { addOnGame } from "../addOnGames";
import { DraftEngineError } from "../core/errors";
import { etDate } from "../scoring/statSync";
import { isDraftKind } from "./kinds";
import { isDynasty, gameFor, fromFunSlot, customSlotsFor } from "./dynastyShell";
import { postSystemMessage } from "./onboarding";
import { historyEnabled, seedMissingStints } from "../rosterHistory";
import { dayKey, daysBetween } from "../dayLineups";
import { recordTransaction } from "../transactions";
import { closeOffersNaming } from "../transactionEngine";
import { assertInPool } from "../poolGate";
import { lockPlayerForAdd } from "../playerCopies";
import { draftHoldersOf, draftHeldMessage, milbHoldProblem } from "../draftHolds";
import { isReserveSlot, slotCount, ineligibleReason } from "../../../shared/hosted/rosterSlots";
import { eligiblePositionsFor } from "../eligibility";
import { fmtIsoMonthDay } from "../../../shared/hosted/etTime";
import { hostedCapConfig } from "../../../shared/hosted/contracts";
import { releasePlayer, signPickupContract, notePickupSigned, endedContractPayload } from "../rosterEngine";
import { clearCutPenaltyOnPickup } from "../deadCapPickup";

type League = { id: string; name?: string; kind?: string | null; state?: string; settings: any; seasonYear?: number | null };
const err = (code: string, msg: string) => new DraftEngineError(code, msg);

export interface RetroMoveInput {
  franchiseId: string;
  /** A free agent to add, or (with `slot` and already on this roster) the player whose seat changes. */
  add?: string | null;
  /** A player on this roster to drop, or to move when `toFranchiseId` is set. */
  drop?: string | null;
  toFranchiseId?: string | null;
  /** Seat in the fun slot vocabulary (C, OF, UTIL, BN, IR, NA, TAXI, MiLB). Empty means the bench. */
  slot?: string | null;
  effectiveDate: string;
  poolOverride?: boolean;
}

export interface RetroMoveResult {
  effectiveDate: string;
  added?: string; dropped?: string; moved?: string; reseated?: string;
  snapshotsPatched: number;
  rescored: { week: number; changed: number }[];
}

// ── Pure helpers ────────────────────────────────────────────────────────────

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Why an effective date is refused, or null when it is usable: a real date in the league's season, not after today. */
export function retroDateProblem(date: string, seasonYear: number | null | undefined, today: string): string | null {
  if (!ISO.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) return "Pick an effective date";
  if (date > today) return "The effective date cannot be in the future";
  if (seasonYear && Number(date.slice(0, 4)) !== Number(seasonYear)) return `The effective date must fall in the ${seasonYear} season`;
  return null;
}

/** The snapshot key a seat is stored under: the fun slot, with the bench as BN. */
export function snapshotSeat(slot: string | null | undefined): string {
  const s = String(slot ?? "").trim();
  if (!s || s === "auto" || s === "bench") return "BN";
  if (s === "il") return "IR";
  if (s === "il60") return "IR60";
  if (s === "minors") return "MiLB";
  return s;
}

/** Pure: a snapshot with the player taken out of every seat. */
export function withoutPlayer(assignments: Record<string, string[]> | null | undefined, playerId: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [slot, ids] of Object.entries(assignments ?? {})) {
    const left = (ids ?? []).filter((id) => id !== playerId);
    if (left.length) out[slot] = left;
  }
  return out;
}

/** The seat a player holds in a snapshot, or null. */
export function seatOf(assignments: Record<string, string[]> | null | undefined, playerId: string): string | null {
  for (const [slot, ids] of Object.entries(assignments ?? {})) if ((ids ?? []).includes(playerId)) return slot;
  return null;
}

/**
 * Pure: a snapshot with the player seated at `seat`. A full starting seat (its count from the league's
 * slot shape) sends its last occupant to the bench, so the day stays legal. The bench and reserve seats
 * never overflow.
 */
export function seatPlayer(assignments: Record<string, string[]> | null | undefined, playerId: string, seat: string, capacity: number): Record<string, string[]> {
  const out = withoutPlayer(assignments, playerId);
  const list = [...(out[seat] ?? [])];
  if (seat !== "BN" && !isReserveSlot(seat) && capacity > 0 && list.length >= capacity) {
    const bumped = list.pop()!;
    out.BN = [...(out.BN ?? []), bumped];
  }
  list.push(playerId);
  out[seat] = list;
  return out;
}

// ── The move ────────────────────────────────────────────────────────────────

async function playerNames(db: HostedDb, ids: string[]) {
  const out = new Map<string, string>();
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (uniq.length === 0) return out;
  try {
    const rows = await (db as any).select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, uniq));
    for (const r of rows) out.set(r.id, r.name);
  } catch { /* players table absent (test db) */ }
  return out;
}

/** Patch the day snapshots of one franchise from `from` through `to`. Returns how many rows changed. */
async function patchSnapshots(tx: any, franchiseId: string, from: string, to: string, edit: (a: Record<string, string[]>, date: string) => Record<string, string[]>): Promise<number> {
  const rows = await tx.select({ id: hostedLineups.id, periodKey: hostedLineups.periodKey, assignments: hostedLineups.assignments }).from(hostedLineups)
    .where(and(eq(hostedLineups.franchiseId, franchiseId), gte(hostedLineups.periodKey, dayKey(from)), lte(hostedLineups.periodKey, dayKey(to))));
  let n = 0;
  for (const r of rows) {
    const key = String(r.periodKey);
    if (!key.startsWith("D")) continue;
    const before = (r.assignments as Record<string, string[]>) ?? {};
    const after = edit(before, key.slice(1));
    if (JSON.stringify(after) === JSON.stringify(before)) continue;
    await tx.update(hostedLineups).set({ assignments: after }).where(eq(hostedLineups.id, r.id));
    n++;
  }
  return n;
}

/**
 * Patch the weekly lineups (W<week>-<season>) of one franchise for every matchup week that overlaps
 * [from, to]. Weekly-lineup leagues score the week from that lineup, bounded on closed days by the
 * roster history, so the lineup must seat an added player and may keep a dropped one for the days
 * before the move. `edit` gets whether the week started before the effective date. Only lineups a
 * manager set are patched; a week with none scores from the roster.
 */
async function patchWeekLineups(tx: any, league: League, franchiseId: string, from: string, to: string, edit: (a: Record<string, string[]>, startedBefore: boolean, key: string) => Record<string, string[]> | null): Promise<number> {
  const weeks = await tx.select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn }).from(hostedMatchups)
    .where(and(eq(hostedMatchups.leagueId, league.id), gte(hostedMatchups.endsOn, from), lte(hostedMatchups.startsOn, to)));
  const seen = new Map<number, string>();
  for (const w of weeks) if (!seen.has(Number(w.week))) seen.set(Number(w.week), String(w.startsOn).slice(0, 10));
  let n = 0;
  for (const [week, startsOn] of seen) {
    const key = `W${week}-${league.seasonYear}`;
    const [r] = await tx.select({ id: hostedLineups.id, assignments: hostedLineups.assignments }).from(hostedLineups)
      .where(and(eq(hostedLineups.franchiseId, franchiseId), eq(hostedLineups.periodKey, key)));
    if (!r) continue;
    const before = (r.assignments as Record<string, string[]>) ?? {};
    const after = edit(before, startsOn < from, key);
    if (!after || JSON.stringify(after) === JSON.stringify(before)) continue;
    await tx.update(hostedLineups).set({ assignments: after }).where(eq(hostedLineups.id, r.id));
    n++;
  }
  return n;
}

export interface CarriedContract { salary: number; years: number; startSeason: number; contractType: string }

/**
 * A move between teams carries the player's contract to the new team the way a trade does: same
 * salary, years and type, and no dead money for the old team. Returns the terms carried, or null
 * when the league keeps no contract for him.
 */
async function carryContract(tx: any, leagueId: string, playerId: string, toFranchiseId: string): Promise<CarriedContract | null> {
  if (!(await tableExists(tx, "hosted_contracts"))) return null;
  const v2 = await contractsV2On(tx);
  const table: any = v2 ? hostedContractsV2 : hostedContracts;
  const [c] = await tx.select().from(table).where(and(eq(table.leagueId, leagueId), eq(table.playerId, playerId)));
  if (!c) return null;
  await tx.update(table).set({ franchiseId: toFranchiseId }).where(and(eq(table.leagueId, leagueId), eq(table.playerId, playerId)));
  return { salary: Number(c.salary), years: Number(c.years), startSeason: Number(c.startSeason), contractType: v2 ? String(c.contractType ?? "standard") : "standard" };
}

/**
 * One retroactive commissioner move. Kinds, by the fields given:
 *   add                       add a free agent from the effective date;
 *   drop                      drop from the effective date;
 *   add + drop                a swap, the new player taking the dropped one's seat unless `slot` says otherwise;
 *   drop + toFranchiseId      move between teams from the effective date;
 *   add (on this roster) + slot  change his seat from the effective date.
 */
export async function retroRosterMove(
  db: HostedDb, league: League, actorUserId: string, input: RetroMoveInput,
  opts: { nowMs?: number; rescore?: boolean } = {},
): Promise<RetroMoveResult> {
  if (!isDraftKind(league.kind ?? "")) throw err("invalid", "This format has no rosters to edit");
  const nowMs = opts.nowMs ?? clockNow();
  const today = etDate(nowMs);
  const eff = String(input.effectiveDate ?? "").slice(0, 10);
  const problem = retroDateProblem(eff, league.seasonYear, today);
  if (problem) throw err("bad_request", problem);
  const add = input.add ? String(input.add) : null;
  const drop = input.drop ? String(input.drop) : null;
  const to = input.toFranchiseId ? String(input.toFranchiseId) : null;
  const rawSlot = input.slot ? String(input.slot).trim() : "";
  if (rawSlot.length > 8) throw err("bad_request", "Unknown seat");
  if (!add && !drop) throw err("bad_request", "Pick a player to add, drop or move");
  if (to && !drop) throw err("bad_request", "Pick the player to move");
  if (to && add) throw err("bad_request", "A move between teams names one player");
  if (to && to === input.franchiseId) throw err("bad_request", "Pick a different team to move him to");

  const dyn = isDynasty(league);
  const storedSlot = (s: string) => (dyn ? fromFunSlot(s || "auto") : s || "active");
  const shape: Record<string, number> = (gameFor(league)?.rosterSlots ?? {}) as Record<string, number>;
  const custom = customSlotsFor(league);
  const cap = (seat: string) => slotCount(shape as any, seat) || (custom.find((c) => c.key === seat)?.count ?? 0);
  if (rawSlot) {
    const seat = snapshotSeat(rawSlot);
    if (seat !== "BN" && !isReserveSlot(seat) && cap(seat) === 0) throw err("bad_request", `This league has no ${seat} seat`);
  }
  // A starting seat takes only a player eligible there (a hitter seat counts a pitcher's whole line). A named
  // seat he does not fit is refused; a swap with no seat named puts him in the dropped player's seat only where he fits
  // it, else on the bench. Reserve seats keep their own rules (the commissioner names them on purpose).
  const elig = await eligiblePositionsFor(db, league as any, [add, drop].filter(Boolean) as string[]).catch(() => new Map<string, string[]>());
  const seatRefusal = (playerId: string, seat: string) => (seat === "BN" || isReserveSlot(seat) ? null : ineligibleReason({ positions: elig.get(playerId) ?? [] }, seat, custom));
  const fitOrBench = (playerId: string, seat: string | undefined) => (seat && !seatRefusal(playerId, seat) ? seat : "BN");
  if (rawSlot) {
    const mover = add ?? drop;
    const why = mover ? seatRefusal(mover, snapshotSeat(rawSlot)) : null;
    if (why) throw err("invalid", why);
  }

  const result = await (db as any).transaction(async (tx: any) => {
    const [fr] = await tx.select().from(hostedFranchises).where(and(eq(hostedFranchises.id, input.franchiseId), eq(hostedFranchises.leagueId, league.id)));
    if (!fr) throw err("not_found", "Team not found");
    let toFr: any = null;
    if (to) {
      [toFr] = await tx.select().from(hostedFranchises).where(and(eq(hostedFranchises.id, to), eq(hostedFranchises.leagueId, league.id)));
      if (!toFr) throw err("not_found", "Team not found");
    }
    const ledger = await historyEnabled(tx);
    // Open a stint for every current row before anything moves, so the ledger holds the true start dates.
    if (ledger) await seedMissingStints(tx, league.id);

    const rosterRow = async (playerId: string) => {
      const [r] = await tx.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId)));
      return r ?? null;
    };
    const openStint = async (franchiseId: string, playerId: string) => {
      if (!ledger) return null;
      const [s] = await tx.select().from(hostedRosterHistory).where(and(eq(hostedRosterHistory.leagueId, league.id), eq(hostedRosterHistory.franchiseId, franchiseId), eq(hostedRosterHistory.playerId, playerId), isNull(hostedRosterHistory.releasedOn)));
      return s ?? null;
    };
    /** A player who leaves a team on the effective date must have joined it on or before that date. */
    const assertHeldBy = async (franchiseId: string, playerId: string, name: string) => {
      const s = await openStint(franchiseId, playerId);
      if (s && String(s.acquiredOn).slice(0, 10) > eff) throw err("bad_request", `${name} joined this team on ${fmtIsoMonthDay(String(s.acquiredOn).slice(0, 10))}. Pick that date or later.`);
    };
    const release = async (franchiseId: string, playerId: string) => {
      if (!ledger) return;
      await tx.update(hostedRosterHistory).set({ releasedOn: eff })
        .where(and(eq(hostedRosterHistory.leagueId, league.id), eq(hostedRosterHistory.franchiseId, franchiseId), eq(hostedRosterHistory.playerId, playerId), isNull(hostedRosterHistory.releasedOn)));
    };
    const acquire = async (franchiseId: string, playerId: string) => {
      if (!ledger) return;
      await tx.insert(hostedRosterHistory).values({ leagueId: league.id, franchiseId, playerId, acquiredOn: eff, via: "commissioner" });
    };

    const names = await playerNames(tx, [add, drop].filter(Boolean) as string[]);
    const nm = (id: string) => names.get(id) ?? id;
    const out: RetroMoveResult = { effectiveDate: eff, snapshotsPatched: 0, rescored: [] };
    // The seat the dropped player held each day, so a swap's new player takes it.
    const droppedSeat = new Map<string, string>();
    let carried: CarriedContract | null = null;
    // A cap or contract league: a drop ends his contract through releasePlayer and
    // an add signs the pickup deal, as a manager's drop and add do. The contract a drop ended rides in the ledger row.
    const capOn = !!hostedCapConfig(league.settings);
    const season = Number(league.seasonYear);
    let ended: ReturnType<typeof endedContractPayload> = null;

    if (drop) {
      const row = await rosterRow(drop);
      if (!row || row.franchiseId !== fr.id) throw err("not_found", "That player is not on this roster");
      await assertHeldBy(fr.id, drop, nm(drop));
      await release(fr.id, drop);
      out.snapshotsPatched += await patchSnapshots(tx, fr.id, eff, today, (a, date) => {
        const s = seatOf(a, drop);
        if (s) droppedSeat.set(date, s);
        return withoutPlayer(a, drop);
      });
      // Weekly lineups: the week he left keeps him for its earlier days (the ledger bounds them); later weeks lose him.
      out.snapshotsPatched += await patchWeekLineups(tx, league, fr.id, eff, today, (a, startedBefore, key) => {
        const s = seatOf(a, drop);
        if (s) droppedSeat.set(key, s);
        return startedBefore ? null : withoutPlayer(a, drop);
      });
      await closeOffersNaming(tx, league.id, { playerId: drop, franchiseId: fr.id }, null, nowMs);
      if (toFr) {
        const seat = snapshotSeat(rawSlot);
        await tx.update(hostedRosters).set({ franchiseId: toFr.id, slot: storedSlot(rawSlot), acquiredVia: "commissioner" }).where(eq(hostedRosters.id, row.id));
        await acquire(toFr.id, drop);
        carried = await carryContract(tx, league.id, drop, toFr.id);
        out.snapshotsPatched += await patchSnapshots(tx, toFr.id, eff, today, (a) => seatPlayer(a, drop, seat, cap(seat)));
        out.snapshotsPatched += await patchWeekLineups(tx, league, toFr.id, eff, today, (a, startedBefore) => seatPlayer(a, drop, seat, startedBefore ? 0 : cap(seat)));
        out.moved = drop;
      } else if (capOn) {
        // The stint already closed on the effective date above, so releasePlayer's own close finds nothing left open.
        const rel = await releasePlayer(tx, league, fr.id, drop, season, { nowMs, actorUserId });
        ended = endedContractPayload(rel.contract, rel.terms);
        out.dropped = drop;
      } else {
        await tx.delete(hostedRosters).where(eq(hostedRosters.id, row.id));
        out.dropped = drop;
      }
    }

    if (add) {
      await lockPlayerForAdd(tx, league.id, add); // WA7: one add of him at a time
      const row = await rosterRow(add);
      if (row && row.franchiseId === fr.id) {
        // A seat change for a player already here.
        if (!rawSlot) throw err("bad_request", "Pick the seat he moves to");
        if (drop) throw err("bad_request", "A seat change names one player");
        await assertHeldBy(fr.id, add, nm(add));
        const seat = snapshotSeat(rawSlot);
        await tx.update(hostedRosters).set({ slot: storedSlot(rawSlot) }).where(eq(hostedRosters.id, row.id));
        out.snapshotsPatched += await patchSnapshots(tx, fr.id, eff, today, (a) => seatPlayer(a, add, seat, cap(seat)));
        // A week already under way keeps his old seat; one lineup cannot split a week.
        out.snapshotsPatched += await patchWeekLineups(tx, league, fr.id, eff, today, (a, startedBefore) => (startedBefore ? null : seatPlayer(a, add, seat, cap(seat))));
        out.reseated = add;
      } else {
        if (row) throw err("conflict", "That player is already on a roster in this league");
        // PD1: a player picked in a draft still running joins that team when the draft ends, so no one seats him before then.
        const drafted = await draftHoldersOf(tx, league.id, add);
        if (drafted.length) throw err("conflict", draftHeldMessage(nm(add), drafted.includes(fr.id)));
        // PD2: a split league's MiLB draft still to finish holds its pool, on this dated path too.
        if (!league.kind || league.kind === "dynasty") { const milb = await milbHoldProblem(tx, league.id, add, { byCommissioner: true, name: names.get(add) ?? null }); if (milb) throw err("conflict", milb); }
        // A side game may hold only some players, on this dated path too, as commissionerRosterMove checks.
        const rosterProblem = addOnGame(league.kind)?.rosterProblem;
        if (rosterProblem) {
          const [p] = await tx.select({ positions: players.positions }).from(players).where(eq(players.id, add));
          if (!p) throw err("not_found", "That player was not found");
          const problem = rosterProblem(p.positions);
          if (problem) throw err("invalid", problem);
        }
        if (!league.kind || league.kind === "dynasty") await assertInPool(tx, { id: league.id, settings: league.settings }, add, { byCommissioner: true, override: !!input.poolOverride, actorUserId });
        if (ledger) {
          // Another team held him after the effective date: those games are theirs, so the add would double count.
          const clash = await tx.select({ franchiseId: hostedRosterHistory.franchiseId }).from(hostedRosterHistory)
            .where(and(eq(hostedRosterHistory.leagueId, league.id), eq(hostedRosterHistory.playerId, add), ne(hostedRosterHistory.franchiseId, fr.id), or(isNull(hostedRosterHistory.releasedOn), gt(hostedRosterHistory.releasedOn, eff))));
          if (clash.length) throw err("conflict", `${nm(add)} was on another roster after that date. Move him from that team instead, or pick a later date.`);
          // An old stint of his with this team that runs past the date closes on it.
          await tx.update(hostedRosterHistory).set({ releasedOn: eff })
            .where(and(eq(hostedRosterHistory.leagueId, league.id), eq(hostedRosterHistory.playerId, add), isNull(hostedRosterHistory.releasedOn)));
        }
        if (capOn) await signPickupContract(tx, league, fr.id, add, { season });
        await tx.insert(hostedRosters).values({ leagueId: league.id, franchiseId: fr.id, playerId: add, slot: storedSlot(rawSlot), acquiredVia: "commissioner", acquiredAt: new Date(`${eff}T16:00:00Z`) });
        await acquire(fr.id, add);
        if (capOn) await notePickupSigned(tx, league, fr.id, add, { season, actorUserId, byCommissioner: true, cleared: await clearCutPenaltyOnPickup(tx, league, fr.id, add, nowMs) });
        out.snapshotsPatched += await patchSnapshots(tx, fr.id, eff, today, (a, date) => {
          const seat = rawSlot ? snapshotSeat(rawSlot) : fitOrBench(add, droppedSeat.get(date));
          return seatPlayer(a, add, seat, cap(seat));
        });
        // A week that started before the date seats him without bumping anyone: the ledger counts him only from the date.
        out.snapshotsPatched += await patchWeekLineups(tx, league, fr.id, eff, today, (a, startedBefore, key) => {
          const seat = rawSlot ? snapshotSeat(rawSlot) : fitOrBench(add, droppedSeat.get(key));
          return seatPlayer(a, add, seat, startedBefore ? 0 : cap(seat));
        });
        out.added = add;
      }
    }

    const when = fmtIsoMonthDay(eff);
    const payload = { franchiseId: fr.id, add: out.added ?? null, drop: out.dropped ?? out.moved ?? null, toFranchiseId: toFr?.id ?? null, slot: rawSlot || "auto", reseated: out.reseated ?? null, effectiveDate: eff, retro: true, names: Object.fromEntries(names), ...(ended ? { season, contract: ended } : {}) };
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "roster_edit_retro", payload: { ...payload, franchiseName: fr.name, toFranchiseName: toFr?.name ?? null, ...(carried ? { contract: carried } : {}) } });
    await recordTransaction(tx, { leagueId: league.id, kind: "commissioner", franchiseId: fr.id, actorUserId, payload, nowMs });
    const parts = [
      out.added ? `added ${nm(out.added)}` : null,
      out.dropped ? `dropped ${nm(out.dropped)}` : null,
      out.moved ? `moved ${nm(out.moved)} to ${toFr.name}` : null,
      out.reseated ? `moved ${nm(out.reseated)} to ${snapshotSeat(rawSlot)}` : null,
    ].filter(Boolean);
    await postSystemMessage(tx, league.id, `The commissioner edited ${fr.name}, effective ${when}: ${parts.join(", ")}. Finished weeks from that date are re-scored.`);
    return out;
  });

  if (opts.rescore !== false && eff < today) {
    const { rescoreWeeksForDates } = await import("../weekFinalize");
    const dates = daysBetween(eff, etDate(nowMs, -1));
    const r = await rescoreWeeksForDates(db, dates, { leagueId: league.id, reason: "after a commissioner roster move" });
    result.rescored = r.map((x) => ({ week: x.week, changed: x.changed }));
  }
  // Standings caches: finished days' totals and the playoff odds read the old rosters.
  const { resetDayTotalsCache } = await import("../seasonEngine");
  resetDayTotalsCache();
  await import("../playoffOdds").then((m) => m.resetPlayoffOddsCache(league.id)).catch(() => undefined);
  return result;
}
