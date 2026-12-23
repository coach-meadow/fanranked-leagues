/**
 * Hide Rosters Until the Deadline (Fantrax parity, Nov 6 2026): whether other teams can see a team's lineup before it
 * locks, stored at settings.rules.roster.lineupVisibility. All Teams ("all", the default) shows every lineup as it is
 * set. Own Team ("own") keeps a team's lineup choices to itself until each seat locks.
 *
 * Rosters stay public: who is on a team, and who sits in a reserve spot, is never hidden. Only who starts and who sits on
 * the bench is. The commissioner sees everything. A best ball league sets no lineups, so the rule does nothing there.
 *
 * Pure. server/hosted/lineupVisibility.ts adds the lock (weeklyRoster.lockedIdsFor), and every read that returns another
 * team's seat goes through it. Who may see a seat is decided on the server, never by a client `if`.
 */
import { issueKindOf } from "./legalityEnforcement";
import { isReserveSlot } from "./rosterSlots";

export const LINEUP_VISIBILITY = ["all", "own"] as const;
export type LineupVisibility = (typeof LINEUP_VISIBILITY)[number];
/** The choices as League Settings and the wizard show them. */
export const LINEUP_VISIBILITY_LABELS: Record<LineupVisibility, string> = { all: "All Teams", own: "Own Team" };

/** The line above a team page whose seats are hidden from the viewer. */
export const LINEUP_HIDDEN_NOTE = "This league keeps lineups private until they lock, so these players show without their spots.";
/** The rule in full, for the Rules tab. */
export const LINEUP_HIDDEN_TEXT = "Each team sees only its own lineup until it locks. Rosters stay public, and the commissioner sees every lineup.";

type Rules = { bestBall?: boolean; roster: { lineupVisibility?: LineupVisibility } };

/** Does this league keep lineups private until they lock? */
export const lineupsHidden = (rules: Rules): boolean => rules.roster.lineupVisibility === "own" && !rules.bestBall;

/** Who is reading a seat. A read with no person behind it (a league API token) is NO_LINEUP_VIEWER: it sees what any other team sees. */
export interface LineupViewer { franchiseIds: readonly string[]; isCommissioner: boolean }
export const NO_LINEUP_VIEWER: LineupViewer = { franchiseIds: [], isCommissioner: false };

/** May this viewer always see this team's lineup? */
export const seesLineup = (viewer: LineupViewer, franchiseId: string | null | undefined): boolean =>
  viewer.isCommissioner || (!!franchiseId && viewer.franchiseIds.includes(franchiseId));

/** A seat as a viewer who may not see it reads it: a reserve spot is a roster fact and stays; a start or a bench seat is null. */
export const maskedSeat = (slot: string | null | undefined): string | null => (isReserveSlot(slot) ? String(slot) : null);

/**
 * Is a stored lineup's period still open, by its key? P<date> is a plan, always open. D<date> is a day's snapshot,
 * rewritten while the day is live, so it stays open through that day. A week key (W...) follows its `locked` flag.
 */
export function lineupPeriodOpen(periodKey: string, today: string, locked: boolean): boolean {
  if (periodKey.startsWith("P")) return true;
  if (/^D\d{4}-\d{2}-\d{2}$/.test(periodKey)) return periodKey.slice(1) >= today;
  return !locked;
}

/** The sweep's issues a viewer may read: a short starting spot is counted from the team's seats, so another team's stays out. */
export function issuesFor<T extends { franchiseId: string; code: string }>(rules: Rules, issues: readonly T[], viewer: LineupViewer): T[] {
  if (!lineupsHidden(rules)) return [...issues];
  return issues.filter((i) => issueKindOf(i.code) !== "min_active" || seesLineup(viewer, i.franchiseId));
}
