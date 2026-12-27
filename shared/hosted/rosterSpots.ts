/**
 * Roster Spots: how many of a team's spots are filled and open, spot by spot, for the My Team rail's
 * card and the phone's section. The seats, the limit and which reserve spots count come from their owners
 * (rosterSlots.ts, team-day's roster.max); this only counts them and says it. Pure.
 */
import {
  ACTIVE_SLOTS, RESERVE_SLOTS, activeCount, capacityOf, hasSlots, isBenchSeat, isCustomSlotKey, isPitcherSeat,
  reserveRosterOf, reserveSpotsLeftActive, rowsHeldAgainstLimit, slotCode, slotCount, slotEligible, slotLabel,
  type CustomSlot, type RosterSlots,
} from "./rosterSlots";

export type RosterSpotKind = "hitter" | "pitcher" | "bench" | "reserve";
export interface RosterSpotRow {
  key: string;
  label: string;
  kind: RosterSpotKind;
  used: number;
  spots: number;
  open: number;
  /** "3 of 4", or "1 open" where a starting spot has nobody in it. */
  count: string;
  /** A starting spot with nobody in it. */
  short: boolean;
  /** The first row of its group (pitchers, then the bench). */
  starts: boolean;
}
export interface RosterSpots {
  rows: RosterSpotRow[];
  /** "Active 29 of 35". */
  active: string;
  /** "OF, 2 SP open", or null when every starting spot is filled. */
  needs: string | null;
  /** What follows the needs on the phone's closed line, or the whole line without any. */
  rest: string;
}

type SeatRow = { slot: string | null };

export interface RosterSpotsInput {
  slots: RosterSlots | null | undefined;
  custom?: readonly CustomSlot[] | null;
  /** The team's players with the seat each holds today. */
  players: readonly SeatRow[];
  settings: unknown;
  /** The roster limit in force today (team-day's roster.max), larger in a league that expands its off-season rosters. */
  limit: number | null | undefined;
}

/** Null when there is nothing to count: a league with no roster shape, or a team with nobody on it. */
export function rosterSpots({ slots, custom, players, settings, limit }: RosterSpotsInput): RosterSpots | null {
  if ((!hasSlots(slots) && !custom?.length) || players.length === 0) return null;
  const customs = custom ?? [];
  const reserve = reserveRosterOf(settings);
  const starters = [...ACTIVE_SLOTS, ...customs.map((c) => c.key)];
  const held = (key: string) => players.filter((p) => p.slot === key).length;
  const row = (key: string, kind: RosterSpotKind, used: number, spots: number, label: string): RosterSpotRow => {
    const open = Math.max(0, spots - used);
    const short = open > 0 && (kind === "hitter" || kind === "pitcher");
    return { key, label, kind, used, spots, open, short, starts: false, count: short ? `${open} open` : `${used} of ${spots}` };
  };
  const seats = starters.filter((k) => capacityOf(slots, k, customs) > 0)
    .map((k) => row(k, isPitcherSeat(k, customs) ? "pitcher" : "hitter", held(k), capacityOf(slots, k, customs), isCustomSlotKey(k) ? slotLabel(k, customs) : slotCode(k)));
  // The bench is what the limit leaves after the starting spots and any reserve spot the league counts as active.
  const room = limit == null ? slotCount(slots, "BN") : Math.max(0, limit - activeCount(slots, customs) - reserveSpotsLeftActive(slots, reserve));
  const benched = players.filter((p) => isBenchSeat(p.slot)).length;
  const bench = row("BN", "bench", benched, room, "Bench");
  const parked = RESERVE_SLOTS.filter((k) => slotCount(slots, k) > 0).map((k) => row(k, "reserve", held(k), slotCount(slots, k), slotCode(k)));
  const rows = [
    ...seats.filter((r) => r.kind === "hitter"), ...seats.filter((r) => r.kind === "pitcher"),
    ...(room > 0 || benched > 0 ? [bench] : []), ...parked,
  ].map((r, i, all) => ({ ...r, starts: i > 0 && r.kind !== all[i - 1].kind && r.kind !== "reserve" }));

  const size = limit ?? activeCount(slots, customs) + room + reserveSpotsLeftActive(slots, reserve);
  const active = `Active ${rowsHeldAgainstLimit(players, reserve).length} of ${size}`;
  const short = rows.filter((r) => r.short);
  const needs = short.length ? `${short.map((r) => (r.open > 1 ? `${r.open} ${r.label}` : r.label)).join(", ")} open` : null;
  const rest = needs ? (bench.open ? `, ${bench.open} on the bench` : "") : bench.open ? `${bench.open} open on the bench` : active;
  return { rows, active, needs, rest };
}

type BenchPlayer = SeatRow & { positions: string[]; locked?: boolean };

/** The bench players who can start at a spot now, in the roster's order. */
export function benchFor<T extends BenchPlayer>(players: readonly T[], key: string, custom: readonly CustomSlot[] = []): T[] {
  return players.filter((p) => isBenchSeat(p.slot) && !p.locked && slotEligible(p, key, custom));
}

/** "Find an OF", "Find a 2B"; a league's own spot is "Find a Player", since its name need not read as a position. */
export function findLabel(row: Pick<RosterSpotRow, "key" | "label">): string {
  if (isCustomSlotKey(row.key)) return "Find a Player";
  return `Find ${/^([AFHILMNORSX])/.test(row.label) ? "an" : "a"} ${row.label}`;
}
