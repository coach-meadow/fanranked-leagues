/**
 * Start active players (hardening plan 4.3): every open active spot takes a bench player
 * who has a game that day and fits the spot. Starters keep their seats, nobody idle is
 * benched, and a player whose game has started stays put. On a day ahead the result is
 * that day's planned seat instead of the roster.
 *
 * Auto-start (Fantrax parity, Sep 26 2026): with `swapIdle` a starter who has no game
 * that day also gives up his seat to a bench player who has one, when the bench player
 * fits a seat; a starter nobody can replace stays. Teams opt in with
 * settings.autoStart[franchiseId] (the commissioner sets settings.autoStart.default),
 * and daily-lineup leagues run it once each morning before the first lock
 * (runAutoStart, called from the day snapshot sweep).
 */
import { and, eq, inArray } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { players } from "../../../shared/models/players";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import type { HostedLeague } from "../../../shared/models/hostedLeagues";
import { fieldAt, spreadOf } from "../../../shared/hosted/jsonRead";
import { assignSlots, hasSlots, isScoringSlot, isReserveSlot, type SlotKey } from "../../../shared/hosted/rosterSlots";
import { seatBudgetsFor } from "../capMoves";
import { etDate } from "../../../shared/hosted/etTime";
import { autoStartRuns } from "../../../shared/hosted/rules";
import type { HostedDb } from "../core/db";
import { currentRows, plannedSeat, savePlannedSeat, refreshTeamDay } from "../dayLineups";
import { rosterStatusFor } from "../rosterStatus";
import { eligiblePositionsFor, leagueRules } from "../eligibility";
import { lineupLockRead, lineupWriteFor } from "../weeklyRoster";
import { gamesOn, isCalledOffStatus } from "./daySchedule";
import { teamIdFor } from "./mlbTeams";
import { isDynasty, gameFor, toFunSlot, fromFunSlot, customSlotsFor } from "./dynastyShell";

/** `note`: the refusal in words, where `reason` is one a manager is told (one_lineup). */
export interface StartActiveResult { date: string; seated: { playerId: string; name: string; slot: string }[]; benched?: { playerId: string; name: string }[]; reason?: string; note?: string }

/** Is auto-start on for a team? Its own choice wins; otherwise the league default (off unless the commissioner turns it on). */
export function autoStartOn(settings: unknown, franchiseId: string): boolean {
  const a = fieldAt(settings, "autoStart");
  if (!a || typeof a !== "object") return false;
  const own = fieldAt(a, franchiseId);
  if (typeof own === "boolean") return own;
  return fieldAt(a, "default") === true;
}

export function validateAutoStart(v: unknown): string | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "autoStart must map teams to true or false";
  for (const [k, on] of Object.entries(v)) {
    if (k === "ranOn") { if (on != null && typeof on !== "string") return "autoStart.ranOn is set by the engine"; continue; }
    if (typeof on !== "boolean") return `autoStart.${k} must be true or false`;
  }
  return null;
}

export async function startActivePlayers(db: HostedDb, league: HostedLeague, franchiseId: string, date: string, nowMs = clockNow(), opts: { swapIdle?: boolean } = {}): Promise<StartActiveResult> {
  const dyn = isDynasty(league);
  const slots = gameFor(league).rosterSlots;
  const custom = customSlotsFor(league);
  if (!hasSlots(slots)) return { date, seated: [], reason: "no_slots" };
  const today = etDate(nowMs);
  // L5: a day that is over has nothing to fill. The fill writes today's live seats, so a past day's
  // schedule must never drive it.
  if (date < today) return { date, seated: [], reason: "past_day" };
  const rows = await currentRows(db, league.id, franchiseId);
  if (rows.length === 0) return { date, seated: [] };
  const ids = rows.map((r) => r.playerId);
  // L4: the lock rule the team-day view and the slot move use (weekly windows, best ball, first pitch).
  const lockRead = await lineupLockRead(db, league, ids, { date, nowMs });
  const locked = lockRead.locked;
  // A day ahead fills that day's plan; a league that locks player by player for the week fills its one lineup now.
  const write = lineupWriteFor(league, lockRead.wl, date, nowMs);
  if (write.refusal) return { date, seated: [], reason: "one_lineup", note: write.refusal };
  const ahead = write.ahead;
  const planned = ahead ? await plannedSeat(db, franchiseId, date) : null;
  const [people, elig, games, status] = await Promise.all([
    db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids)) as Promise<{ id: string; name: string; team: string; positions: string[] }[]>,
    eligiblePositionsFor(db, league, ids),
    gamesOn(db, date),
    // A failed status read fills by the schedule alone, as before.
    rosterStatusFor(db, league, rows, { today: date, write: false }).catch((e) => { console.warn("[start-active] status unavailable:", e); return new Map(); }),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const playing = new Set<number>();
  // A postponed or cancelled game is no game (as Optimize Lineup reads it).
  for (const g of games) { if (isCalledOffStatus(g.status)) continue; playing.add(Number(g.homeTeamId)); playing.add(Number(g.awayTeamId)); }
  // RS-01: a player on the injured list (or under an IL-eligible custom status) has no game even when his club plays, as
  // Optimize Lineup reads it: the fill never starts him, and auto-start benches him for a bench player who plays.
  const hasGame = (pid: string) => { if (status.get(pid)?.onIl) return false; const t = teamIdFor(byId.get(pid)?.team ?? ""); return t != null && playing.has(Number(t)); };
  const seatNow = (r: { playerId: string; slot: string | null }) => planned?.[r.playerId] ?? (dyn ? toFunSlot(r.slot) : (r.slot ?? "auto"));
  const people0 = rows.map((r) => {
    const parked = seatNow(r);
    // A player parked in a reserve spot (IR, NA, TAXI, MiLB) keeps it: the fill only seats bench players.
    const hold = isReserveSlot(parked) ? { onIl: true, onIl60: true, prospect: true, notActive: true, taxiOk: true } : {};
    return { id: r.playerId, positions: elig.get(r.playerId) ?? byId.get(r.playerId)?.positions ?? [], parked, hold };
  });
  // The Active Roster Cap the fill holds where the Bench counts as reserve: a bench player is seated only
  // while the active roster's salary stays under it. Null elsewhere.
  const budget = (await seatBudgetsFor(db, league, nowMs))?.(franchiseId) ?? null;
  // Where everyone sits before the fill: the seats the lineup shows, so nobody else moves. RS-02: the candidates are not
  // benched first, so a player without a game seated by automatic seating (a row straight off the draft or an add) never
  // takes the seat a candidate shows; the candidates then float and keep, or get, the seats nobody else holds.
  const before = assignSlots(people0.map((p) => ({ id: p.id, positions: p.positions, parked: p.parked, ...p.hold })), slots, custom, budget).slotOf;
  const base = people0.map((p) => ({ ...p, candidate: (p.parked === "BN" || p.parked === "auto") && hasGame(p.id) && !locked.has(p.id) }));
  // The fill: candidates float, everyone else stays pinned.
  const after = assignSlots(base.map((p) => ({ id: p.id, positions: p.positions, parked: p.candidate ? "auto" : (before[p.id] ?? p.parked), ...p.hold })), slots, custom, budget).slotOf;
  const scoring = (slot: string | undefined) => isScoringSlot(slot ?? "", custom);
  const placed = base.filter((p) => p.candidate && scoring(after[p.id]));
  const final: Record<string, string> = { ...before };
  for (const p of placed) final[p.id] = after[p.id] as SlotKey;
  // RS-06: the answer names only real changes. A candidate automatic seating already showed starting keeps (and now
  // holds) his seat, but he is not newly started.
  let seated = placed.filter((p) => !scoring(before[p.id])).map((p) => ({ playerId: p.id, name: byId.get(p.id)?.name ?? p.id, slot: String(after[p.id]) }));
  let writes = placed.length;
  // Swap idle starters (auto-start): bench players with a game float first, idle starters after them, everyone
  // else stays pinned. The matching seats as many as it can, so an idle starter only loses a seat someone takes.
  const benched: { playerId: string; name: string }[] = [];
  if (opts.swapIdle) {
    const idle = base.filter((p) => scoring(final[p.id]) && !hasGame(p.id) && !locked.has(p.id));
    const waiting = base.filter((p) => final[p.id] === "BN" && hasGame(p.id) && !locked.has(p.id));
    if (idle.length && waiting.length) {
      const floating = new Set([...idle, ...waiting].map((p) => p.id));
      const order = [...base.filter((p) => !floating.has(p.id)), ...waiting, ...idle];
      const swapped = assignSlots(order.map((p) => ({ id: p.id, positions: p.positions, parked: floating.has(p.id) ? "auto" : (final[p.id] ?? p.parked), ...p.hold })), slots, custom, budget).slotOf;
      for (const p of waiting) if (scoring(swapped[p.id])) { final[p.id] = swapped[p.id]; writes++; seated = [...seated, { playerId: p.id, name: byId.get(p.id)?.name ?? p.id, slot: String(swapped[p.id]) }]; }
      for (const p of idle) {
        final[p.id] = swapped[p.id] ?? "BN";
        if (!scoring(final[p.id])) benched.push({ playerId: p.id, name: byId.get(p.id)?.name ?? p.id });
      }
    }
  }
  if (writes === 0) return { date, seated: [] };
  if (ahead) {
    await savePlannedSeat(db, league.id, franchiseId, date, final, nowMs);
  } else {
    for (const r of rows) {
      if (!(r.playerId in final)) continue;
      const next = final[r.playerId];
      const stored = dyn ? fromFunSlot(next) : next;
      // currentRows carries no row id, so the row is found by league, team and player.
      if (stored !== r.slot) await db.update(hostedRosters).set({ slot: stored }).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, r.playerId))).catch(() => {});
    }
    // today's snapshot takes the fill now. Auto-start (swapIdle) skips it: the day sweep snapshots right after.
    if (!opts.swapIdle) await refreshTeamDay(db, league, franchiseId, nowMs);
  }
  return { date, seated, ...(opts.swapIdle ? { benched } : {}) };
}

/** Auto-start runs once a day, from 6 AM Eastern, before the day's first lock. */
export const AUTO_START_FROM_HOUR_ET = 6;

/**
 * The daily auto-start pass for one league (daily-lineup leagues only): every opted-in team fills open
 * spots and swaps idle starters. Runs once per Eastern day (settings.autoStart.ranOn); a team whose
 * lineup is locked by the commissioner is skipped. Returns the teams it changed.
 */
export async function runAutoStart(db: HostedDb, league: HostedLeague, nowMs = clockNow()): Promise<{ teams: number; ran: boolean }> {
  const today = etDate(nowMs);
  const a = fieldAt(league.settings, "autoStart");
  if (!a || typeof a !== "object" || fieldAt(a, "ranOn") === today) return { teams: 0, ran: false };
  if (!autoStartRuns(leagueRules(league))) return { teams: 0, ran: false };
  const hourEt = Number(new Date(nowMs).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })) % 24;
  if (hourEt < AUTO_START_FROM_HOUR_ET) return { teams: 0, ran: false };
  const { hostedFranchises } = await import("../../../shared/models/hostedLeagues");
  const { teamLockOf } = await import("../../../shared/hosted/leagueGuards");
  const { patchLeagueSettings } = await import("../leagueSettings");
  const franchises: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  let teams = 0;
  for (const f of franchises) {
    if (!autoStartOn(league.settings, f.id) || teamLockOf(league.settings, f.id)) continue;
    try { const r = await startActivePlayers(db, league, f.id, today, nowMs, { swapIdle: true }); if (r.seated.length) teams++; }
    catch (e) { console.warn("[auto-start]", league.id, f.id, e); }
  }
  await patchLeagueSettings(db, league.id, (s) => ({ ...s, autoStart: { ...spreadOf(s.autoStart), ranOn: today } }), nowMs);
  return { teams, ran: true };
}
