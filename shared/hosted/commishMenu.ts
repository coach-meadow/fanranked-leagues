/**
 * The Commissioner menu's contents (draft room overhaul, Nov 1 2026): which commissioner actions a draft offers right
 * now, in the approved board's groups (Fix a Mistake, Seats and Picks, Board, then Finish Draft Now on its own), Set
 * Clock beside the draft-state button (board PhoneCommish), and the one-line status under the menu's title. Plain data in, plain data out, so the rules that used to sit inline in
 * CommishButtons are read and tested in one place; CommishMenu (CommishDraftSheet.tsx) draws it as a dropdown on
 * desktop and a bottom sheet on the phone. Shared so the iPhone app's draft read offers the same tools
 * (server/mobile/appDraftCommishViews.ts), along with the draft's admin tools outside the room (commishDraftAdmin).
 */
import { etDate } from "./etTime";
import { seasonModeApplies } from "./seasonMode";
import { leagueScoringWindow } from "./seasonWindow";
import { draftBeforeRollover } from "./seasonHistory";

export const UNDO_BEFORE_ROLLOVER = "This draft finished before the league rolled over to this season, so it can no longer be undone.";
export const UNDO_AFTER_SCORING = "This season's scoring has started, so the finished draft can no longer be undone. Fix a pick with a roster move instead.";

/**
 * Why Undo may not reopen a finished draft (PD4), or null; null for a draft that is not finished. Both engines refuse
 * with it and the menu hides Undo by it. A draft finished before the last rollover belongs to last season. A dynasty,
 * keeper or redraft league's draft closes once its first scored day has passed (Opening Day, or the day the draft
 * finished when that came later): its rosters have scored and moved on since, and reopening it would put the league back
 * into its draft, out of the waiver runs, week scoring and daily lineups.
 */
export function finishedDraftUndoProblem(
  draft: { status?: string | null; completedAt?: Date | string | null },
  league: { kind?: string | null; mode?: string | null; seasonYear?: number | string | null; settings?: unknown } | null | undefined,
  nowMs: number,
): string | null {
  if (draft.status !== "complete" || !league) return null;
  if (draftBeforeRollover(draft, league.settings)) return UNDO_BEFORE_ROLLOVER;
  if (!seasonModeApplies(league) || league.seasonYear == null) return null;
  const opening = leagueScoringWindow({ seasonYear: league.seasonYear, settings: league.settings }).from;
  const finished = draft.completedAt ? etDate(new Date(draft.completedAt).getTime()) : opening;
  const firstScored = finished > opening ? finished : opening;
  return etDate(nowMs) > firstScored ? UNDO_AFTER_SCORING : null;
}

/** Every action the menu can hold. `start`, `pause` and `resume` are the draft-state action (the visible button). */
export type CommishKey =
  | "start" | "pause" | "resume" | "setClock"
  | "undo" | "forcePick" | "owed"
  | "swap" | "autoTeams" | "autoRun" | "settings" | "trade" | "order"
  | "results" | "tvOpen" | "tvCopy" | "roomSettings" | "csv"
  | "finish";

export interface CommishItem { key: CommishKey; label: string; note: string; danger?: boolean }
export interface CommishGroup { title: string; items: CommishItem[] }

export interface CommishMenuInput {
  /** Hosted draft status: scheduled, active, paused or complete. */
  status: string;
  /** An offline draft (held in person): nobody is on a clock, so there is no pause or clock to set. An offline snake
   *  draft starts and takes a pick for the team up like any other; an auction held in person neither.
   */
  offline: boolean;
  auction: boolean;
  /** The draft's type ("startup", "supplemental", ...). */
  draftType: string;
  /** Teams in the draft order. */
  teams: number;
  /** A pick other than a keeper is in (Draft Settings close then). */
  anyPick: boolean;
  /** The last pick that was not a keeper: the player's full name (null when unknown) and its pick label, 3.03. `behind`: it
   *  landed behind the clock in a draft that skips picks, so Undo leaves it owed and the clock where it is. */
  last: { name: string | null; label: string; behind?: boolean } | null;
  /** Skipped picks still owed (Skip the Pick When the Clock Expires). */
  owed?: number;
  /** The team on the clock while it is not the commissioner's own turn, and that pick's label; null otherwise. */
  onClock: { team: string; label: string } | null;
  /** The TV board link loaded (never for an auction). */
  tv: boolean;
  /** Pick trades start from a pick on the room's Board: the classic room's Board tab, or the live room's Draft Board
   *  (draft room overhaul #12). The classic room keeps the order tools on that tab too. */
  boardTools: boolean;
  /** The live room (draft room overhaul #12): Draft Order opens its own sheet here instead of the Board. */
  orderSheet: boolean;
  /** The commissioner runs a team here; a pick trade needs one (canTradePick). */
  hasTeam: boolean;
  /** Undo can no longer reopen this finished draft (finishedDraftUndoProblem), so the menu leaves it out. */
  undoClosed?: boolean;
  /** A full-season league's room (the website's): the commissioner can switch Auto-Draft for any team. */
  autoTeams?: boolean;
}

export interface CommishMenu {
  /** The draft-state action: the visible button on desktop and the navy button at the top of the phone sheet. */
  primary: CommishItem | null;
  /** Set Clock: beside the draft-state button in the phone sheet, at the top of the desktop dropdown. */
  clock: CommishItem | null;
  groups: CommishGroup[];
  /** Finish Draft Now, red, below the groups. */
  finish: CommishItem | null;
}

const item = (key: CommishKey, label: string, note: string, danger = false): CommishItem => (danger ? { key, label, note, danger } : { key, label, note });

/** The menu for one draft as it stands. The conditions are the ones CommishButtons applied to each button. */
export function commishMenu(x: CommishMenuInput): CommishMenu {
  const live = x.status === "active" || x.status === "paused";
  const scheduled = x.status === "scheduled";
  const complete = x.status === "complete";

  // An auction held in person has nothing to start or pause: its main action is entering the results,
  // so it leads the menu and the room's bar, and the Board group leaves it out. An offline snake draft starts like any
  // draft, and once it runs Enter Results leads, as it has no clock.
  const results = item("results", "Enter Results", "Type in picks made off the site");
  const inPerson = x.offline && x.auction;
  const primary = scheduled && !inPerson ? item("start", "Start Now", "Start the draft now")
    : x.status === "active" && !x.offline ? item("pause", "Pause Draft", "Stop every clock")
    : x.status === "paused" ? item("resume", "Resume Draft", "Start the clocks again")
    : x.offline && !complete ? results
    : null;
  // A running clock only: an offline draft has none, and an auction runs on its nomination and bid clocks (setClock.ts).
  const clock = live && !x.offline && !x.auction ? item("setClock", "Set Clock", "Change the pick clock from the next pick") : null;

  const fix: CommishItem[] = [];
  if (x.last && (live || (complete && !x.auction && !x.undoClosed))) {
    const note = complete ? `Reopens the draft at pick ${x.last.label}` : x.offline ? `Opens pick ${x.last.label} again` : x.last.behind ? `Leaves pick ${x.last.label} owed again` : `Puts pick ${x.last.label} back on the clock`;
    fix.push(item("undo", `Undo ${x.last.name ?? "Pick"} (${x.last.label})`, note, true));
  }
  if (x.status === "active" && !x.auction && x.onClock) {
    fix.push(item("forcePick", `Force Pick for ${x.onClock.team}`, `Make pick ${x.onClock.label} for the team on the clock`));
  }

  if (x.status === "active" && x.owed) fix.push(item("owed", `Owed Picks (${x.owed})`, "Make, auto-pick or forfeit a skipped pick"));

  const seats: CommishItem[] = [];
  if (!complete && x.teams > 1) seats.push(item("swap", "Swap Seats", "Move managers between draft slots"));
  // Auto-Draft for any team: an open team is on it from the start, and the commissioner turns it off to
  // pick for that team by hand, or on for a manager who is not there. A snake draft's clock only.
  if (x.autoTeams && !complete && !x.offline && !x.auction) seats.push(item("autoTeams", "Auto-Draft Teams", "Turn Auto-Draft on or off for any team"));
  if (scheduled && !x.auction && x.draftType !== "supplemental" && !x.offline) seats.push(item("autoRun", "Run Automated Draft", "Fill every pick now, from queues and then best available"));
  if (scheduled && !x.anyPick) seats.push(item("settings", "Draft Settings", "Rounds and order, until the first pick"));
  if (!complete && !x.auction && x.boardTools && x.hasTeam) seats.push(item("trade", "Trade Picks", "From a pick on the Board"));
  if (scheduled && (x.orderSheet || x.boardTools)) seats.push(item("order", "Draft Order", x.orderSheet ? "Shuffle, reverse standings or a lottery" : "Shuffle, reverse standings or a lottery, on the Board"));

  const board: CommishItem[] = [];
  // DC13: a paused draft takes no picks, so Enter Results waits for Resume (the app reads this menu too).
  if (!complete && x.status !== "paused" && primary?.key !== "results") board.push(results);
  // The TV board: a snake draft, or an auction held in the room (its auction stage, Dec 11 2026).
  if (x.tv && (!x.auction || x.offline)) {
    board.push(item("tvOpen", "Open TV Board", "The board in a new tab"));
    board.push(item("tvCopy", "Copy TV Board Link", "Show the board on a big screen"));
    board.push(item("roomSettings", "Draft Room Settings", "The Pick Is In and what the TV shows"));
  }
  if (complete) board.push(item("csv", "Export CSV", "Every pick in a spreadsheet file"));

  const groups = [
    { title: "Fix a Mistake", items: fix },
    { title: "Seats and Picks", items: seats },
    { title: "Board", items: board },
  ].filter((g) => g.items.length > 0);

  const finish = live && !x.auction ? item("finish", "Finish Draft Now", "Picks still open stay empty", true) : null;
  return { primary, clock, groups, finish };
}

/** The line under the menu's title: "Draft is live · Pick 3.04 · 9 of 12 in the Room · 2 on Auto-Pick". */
export function commishStatusLine(x: { status: string; offline: boolean; auction?: boolean; pick: string | null; here: number; total: number; /** Teams on auto-pick (autoPickOf); 0 or left out says nothing. */ auto?: number }): string {
  const state = x.status === "scheduled" ? "Draft has not started"
    : x.status === "active" ? (x.offline ? (x.auction ? "Auction held in person" : "Offline draft") : "Draft is live")
    : x.status === "paused" ? "Draft is paused"
    : x.status === "complete" ? "Draft is complete"
    : "Draft";
  const parts = [state];
  if ((x.status === "active" || x.status === "paused") && x.pick) parts.push(`Pick ${x.pick}`);
  if (x.total > 0) parts.push(`${x.here} of ${x.total} in the Room`);
  if (x.total > 0 && x.auto && !x.offline && x.status !== "complete") parts.push(`${x.auto} on Auto-Pick`);
  return parts.join(" · ");
}

/** The draft's admin tools outside the room menu, for its commissioner. */
export interface CommishDraftAdmin {
  /** Change Time: a scheduled draft that runs in the room (ScheduleDraft.tsx ScheduledDraftTools, DraftHub.tsx). */
  schedule: boolean;
  /** Cancel Draft: a scheduled draft (ScheduleDraft.tsx); the engine refuses one with picks on the board. */
  cancel: boolean;
  /** Propose draft times, or use the poll's winner: before the league's draft (DraftHub.tsx, DraftPanel.tsx DraftPoll). */
  poll: boolean;
}

/**
 * Which of a draft's admin tools its commissioner gets. A Football Playoff Draft keeps one draft for the league's life and
 * sets its time from the football league page, so it gets none of these here.
 */
export function commishDraftAdmin(x: { status: string; offline: boolean; /** An auction (one held in person has no time to set). */ auction?: boolean; football: boolean; leagueState: string }): CommishDraftAdmin {
  const scheduled = x.status === "scheduled" && !x.football;
  return {
    // An offline snake draft has a time too; an auction held in person has none.
    schedule: scheduled && !(x.offline && x.auction),
    cancel: scheduled,
    poll: !x.football && (x.leagueState === "setup" || x.leagueState === "predraft"),
  };
}
