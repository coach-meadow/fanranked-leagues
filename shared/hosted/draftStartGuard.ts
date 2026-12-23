/**
 * The ask before a start that cuts keepers. In a league that keeps
 * a set number of players, the first start of its draft is also the keeper cut: every rostered player not marked as a
 * keeper is released (server/hosted/keeperCuts.ts cutKeepersForDraftStart), and once the draft has started that cannot
 * be undone from the Keepers page. Start Now, Run Automated Draft and the first result of an offline draft all cut, and
 * none of them said so. The server holds each of those, and a start time set on or before the keeper deadline, with a
 * 409 that carries these words until the commissioner sends the request again with `confirmKeeperCut: true`.
 *
 * Pure: the facts in, the words out. The read and the hold are server/hosted/draftStartGuard.ts.
 */
import { fmtIsoDay } from "./etTime";
import { plural } from "../words";

/** The code a held start carries (`{ error, code, detail }`), as the Grand Prize warning carries its own. */
export const KEEPER_CUT_CONFIRM = "keeper_cut_confirm";

/** What the keeper cut would find if the draft started now. */
export interface KeeperCutAtStart {
  season: number;
  /** Teams that hold players, and how many of them read as declared (keeperCost.keepersDeclared). */
  teams: number;
  declared: number;
  /** Players on rosters, and how many carry a keeper mark. */
  rostered: number;
  marked: number;
  /** The league's late rule or its minimum picks keepers for a team that marked none, so the released count is not known ahead. */
  lateFill: boolean;
  /** The keeper deadline as an ISO day, and whether it has passed (Eastern). */
  deadline: string | null;
  deadlinePassed: boolean;
}

/** Which action is being held: Start Now, Run Automated Draft, the first result of an offline draft, or a start time on or before the keeper deadline. */
export type KeeperCutMoment = "start" | "run" | "offline" | "schedule";

/** The confirm's words: a title, what happens, a note, and the two buttons. */
export interface KeeperCutWarning { title: string; body: string; note: string; keep: string; go: string }

/** "2 of 12 teams have declared keepers." */
export const declaredLine = (f: Pick<KeeperCutAtStart, "declared" | "teams">) =>
  `${f.declared} of ${plural(f.teams, "team has", "teams have")} declared keepers.`;

/** How many players the cut releases, from the marks as they stand; null when the late rule fills keepers, so the count is not known ahead. */
export const releasedAtCut = (f: Pick<KeeperCutAtStart, "rostered" | "marked" | "lateFill">): number | null =>
  f.lateFill ? null : Math.max(0, f.rostered - f.marked);

/** One team as the keeper cut would find it (the app's confirm lists them, Dec 5 2026). */
export interface KeeperCutTeam {
  franchiseId: string;
  name: string;
  /** Players on the team's roster, and how many carry a keeper mark. */
  rostered: number;
  keepers: number;
  /** The team's list reads as declared (keeperCost.keepersDeclared), as the facts' `declared` counts it. */
  declared: boolean;
  /** Players the cut releases from this team; null when the late rule picks this team's keepers, so it is not known ahead. */
  released: number | null;
}

/**
 * Each team that holds players, as the cut would find it: undeclared teams first (the ones the confirm is about), then by
 * name. `declared` is the caller's keepersDeclared read, the same one the facts count. Pure.
 */
export function keeperCutTeams(rows: readonly { franchiseId: string; name: string; rostered: number; keepers: number; declared: boolean }[], lateFill: boolean): KeeperCutTeam[] {
  return rows.filter((r) => r.rostered > 0)
    .map((r) => ({ ...r, released: lateFill && !r.declared ? null : Math.max(0, r.rostered - r.keepers) }))
    .sort((a, b) => Number(a.declared) - Number(b.declared) || a.name.localeCompare(b.name));
}

/** What the cut does to the players and teams, from the marks as they stand. */
function cutLine(f: KeeperCutAtStart): string {
  const open = Math.max(0, f.teams - f.declared);
  const released = releasedAtCut(f);
  if (released == null) {
    return open > 0
      ? `The league's late rule picks keepers for the ${plural(open, "team that has", "teams that have")} not declared, and every player not kept is released to the draft board.`
      : "Every player not kept is released to the draft board.";
  }
  const players = `${plural(released, "player who is not marked as a keeper is", "players who are not marked as keepers are")} released to the draft board`;
  return open > 0 ? `${players}, and the ${plural(open, "team that has", "teams that have")} not declared ${open === 1 ? "keeps" : "keep"} nobody.` : `${players}.`;
}

const OPENING: Record<Exclude<KeeperCutMoment, "schedule">, string> = {
  start: "Starting the draft locks keepers",
  run: "Running the draft locks keepers",
  offline: "The first result you enter starts the draft and locks keepers",
};

/**
 * The words of a held start. `schedule`: the start time is on or before the keeper deadline, so the draft would start
 * (and cut) before teams have had their days to declare.
 */
export function keeperCutWarning(f: KeeperCutAtStart, moment: KeeperCutMoment): KeeperCutWarning {
  const deadline = f.deadline ? fmtIsoDay(f.deadline, true) : null;
  if (moment === "schedule") {
    return {
      title: "Start Before the Keeper Deadline?",
      body: `This start time is on or before the keeper deadline${deadline ? ` (${deadline})` : ""}. Keepers lock when the draft starts, so teams lose the days after it to declare. ${declaredLine(f)}`,
      note: "Every player not marked as a keeper when the draft starts is released to the draft board. To give teams until the deadline, pick a start after it.",
      keep: "Change the Time",
      go: "Schedule Anyway",
    };
  }
  return {
    title: "Lock Keepers and Start?",
    body: `${OPENING[moment]} for ${f.season}. ${declaredLine(f)} ${cutLine(f)}`,
    note: `Once the draft starts, the keeper cut cannot be undone from the Keepers page.${deadline && !f.deadlinePassed ? ` The keeper deadline is ${deadline}.` : ""}`,
    keep: "Not Yet",
    go: moment === "start" ? "Lock Keepers and Start" : moment === "run" ? "Lock Keepers and Run" : "Lock Keepers and Enter",
  };
}

/** The held request's one-line refusal, for a screen that shows only the error (a toast, the iPhone app). */
export const keeperCutRefusal = (w: KeeperCutWarning, opts: { app?: boolean } = {}) =>
  `${w.body} ${w.note}${opts.app ? " To go ahead, do this on the website, where you can confirm it." : ""}`;
