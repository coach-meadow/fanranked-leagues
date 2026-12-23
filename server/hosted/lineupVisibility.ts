/**
 * Hide Rosters Until the Deadline on the server: the I/O around shared/hosted/lineupVisibility.ts. A seat
 * shows once it locks, by the one lineup lock every other read uses (weeklyRoster.lockedIdsFor): a past day always, a day
 * ahead never, today player by player at first pitch or all at once at a fixed hour, and a locked week or period whole.
 * Every read that returns another team's seat passes its seats through seatMask, the team page through hidesTeamLineup.
 */
import { resolveRules } from "@shared/hosted/rules";
import { lineupsHidden, maskedSeat, seesLineup, type LineupViewer } from "@shared/hosted/lineupVisibility";
import { bestBallOn } from "./dayLineups";
import { lockedIdsFor, type LockOpts } from "./weeklyRoster";
import type { HostedDb } from "./core/db";

/** Does this league hide lineups at all? */
export const lineupsHiddenIn = (league: { kind?: string | null; settings?: any }): boolean => lineupsHidden(resolveRules(league.settings?.rules)) && !bestBallOn(league as any);

/** Does this viewer lose this team's unlocked seats? */
export const hidesTeamLineup = (league: { kind?: string | null; settings?: any }, viewer: LineupViewer, franchiseId: string | null | undefined): boolean =>
  lineupsHiddenIn(league) && !seesLineup(viewer, franchiseId);

/** How one viewer reads a seat: the stored seat, or the masked one when it is another team's and has not locked. */
export type SeatReader = (franchiseId: string | null | undefined, playerId: string, slot: string | null | undefined) => string | null;

const asStored: SeatReader = (_f, _p, slot) => slot ?? null;

/**
 * The reader for a set of roster rows, one lock read for all of them; `opts.date` names the day, today by default. A
 * league that shows its lineups, a commissioner, and a viewer who runs every team in `rows` read seats as stored, with
 * no query.
 */
export async function seatMask(db: HostedDb, league: any, viewer: LineupViewer, rows: readonly { franchiseId: string | null | undefined; playerId: string }[], opts: LockOpts = {}): Promise<SeatReader> {
  if (!lineupsHiddenIn(league)) return asStored;
  const others = rows.filter((r) => !seesLineup(viewer, r.franchiseId));
  if (!others.length) return asStored;
  const locked = await lockedIdsFor(db, league, others.map((r) => r.playerId), opts);
  return (franchiseId, playerId, slot) => (seesLineup(viewer, franchiseId) || locked.has(playerId) ? slot ?? null : maskedSeat(slot));
}
