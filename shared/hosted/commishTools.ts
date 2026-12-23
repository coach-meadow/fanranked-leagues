/**
 * Which commissioner tools a league offers right now, outside the draft room (the draft room's menu is commishMenu.ts):
 * the roster editor and its effective date, the waiver tools (run now, the waiver order, a FAAB adjustment), the
 * can't-drop list and team locks, the members tools and the log. Plain data in, plain data out, so the website's
 * panels (CommishTools.tsx, WaiversPanel.tsx) and the app's `can` block (GET /api/app/v1/leagues/:id/commish/tools)
 * read one rule.
 */
import { bestBallLeagueOn } from "./bestBallLeague";
import { waiverBidsFromCapRoom, NO_WAIVER_BUDGET } from "./keeperSalaryCap";
import { fmtMoney } from "./money";

/** The seats a dated (retroactive) roster move may put a player in, in the order the editor lists them. */
export const RETRO_SEATS = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "OF", "UTIL", "SP", "RP", "P", "BN", "IR", "IR60", "NA", "TAXI", "MiLB"] as const;

const isDynastyKind = (kind: string | null | undefined) => !kind || kind === "dynasty";
const isDraftPoolKind = (kind: string | null | undefined) => kind === "long_ball" || kind === "playoff_draft";

/**
 * Edit a Roster: the draft pools in season; a dynasty league in season, before it (setup, predraft) and between seasons.
 */
export function rosterEditShown(kind: string | null | undefined, state: string | null | undefined): boolean {
  if ((isDraftPoolKind(kind) || isDynastyKind(kind)) && state === "in_season") return true;
  return isDynastyKind(kind) && (state === "setup" || state === "predraft" || state === "offseason");
}

/**
 * A roster edit with an effective date (a retroactive move, which re-scores finished weeks): in season only, and never
 * in Long Ball, which scores current rosters for the whole season, so a date would change nothing.
 */
export const rosterEditDated = (kind: string | null | undefined, state: string | null | undefined): boolean =>
  rosterEditShown(kind, state) && state === "in_season" && kind !== "long_ball";

/** A dated move may name the seat the player lands in: dynasty rosters only. Moving a player to another team needs a date too. */
export const rosterEditSeat = (kind: string | null | undefined, state: string | null | undefined): boolean => rosterEditDated(kind, state) && isDynastyKind(kind);

/**
 * Adjust FAAB's one rule: the server's refusal (transactionEngine.adjustFaab) and every place that offers the tool (the
 * Waivers screen's button, the app's `can`, the Commissioner Tools row). Bids from cap room leave no waiver budget to
 * adjust (rules v2, Nov 17 2026; Dec 1 2026 for salary-cap leagues). Null when the league has a budget to adjust.
 */
export const faabAdjustRefusal = (settings: unknown): string | null => (waiverBidsFromCapRoom(settings) ? NO_WAIVER_BUDGET.adjust : null);

/** The amounts an adjustment may be: whole or cents, never zero, at most $100,000 either way (transactionEngine.adjustFaab). */
export const faabAdjustAmountOk = (amount: number): boolean => Number.isFinite(amount) && amount !== 0 && Math.abs(amount) <= 100_000;

/** Adjust FAAB's words where it opens under its row (Round 2, Dec 13 2026): the field's own line and the Not Saved line. */
export const FAAB_ADJUST_WORDS = {
  amountProblem: "Enter an amount, like 10 to add or -10 to take away.",
  notSaved: "Not saved",
  notSavedWhy: "Enter an amount first. Nothing changed.",
  /** The reason an Undo carries to the league feed and chat. */
  undoReason: "Undo",
} as const;

/** The line over the fields: what the picked team has left of its budget for the season. */
export const faabLeftLine = (team: string, left: number, budget: number, season: number): string => `${team} has ${fmtMoney(left)} of ${fmtMoney(budget)} left for ${season}.`;

/**
 * Undo for an adjustment just saved: the opposite amount
 * for the same team and season, sent as any adjustment is, so it is logged, posted and checked the same way.
 */
export function faabAdjustUndo(done: { franchiseId: string; amount: number; season: number }): { franchiseId: string; amount: number; season: number; reason: string } {
  return { franchiseId: done.franchiseId, amount: -done.amount, season: done.season, reason: FAAB_ADJUST_WORDS.undoReason };
}

export interface WaiverTools {
  /** Process Claims: run the league's waivers now. */
  run: boolean;
  /** Set Order: a rolling league's waiver order. */
  order: boolean;
  /** Adjust FAAB: add to or take from a team's budget. */
  faab: boolean;
}

/**
 * The commissioner's waiver tools for the league's waiver mode. A first-come league (continual) still holds claims on
 * dropped and cut players, so Process Claims shows whenever one is pending (WAIV-20). A best ball league makes no moves.
 */
export function waiverTools(mode: string | null | undefined, anyPending: boolean, settings?: unknown, freeAgentSystem?: string | null): WaiverTools {
  if (bestBallLeagueOn(settings)) return { run: false, order: false, faab: false };
  // A league whose free agents run on their own system (waivers.claimSystemOf) keeps that system's tools too.
  const systems = [mode, freeAgentSystem ?? mode];
  return { run: mode !== "continual" || anyPending, order: systems.includes("rolling"), faab: systems.includes("faab") && faabAdjustRefusal(settings) == null };
}

export interface CommishToolsInput {
  kind: string | null | undefined;
  state: string | null | undefined;
  settings: unknown;
  /** The waiver mode the league runs (resolveWaiverSettings). */
  waiverMode: string | null | undefined;
  /** The system its free agent claims run on (waivers.claimSystemOf), where that is not the waiver mode. */
  freeAgentSystem?: string | null;
  /** Any claim still pending in the league. */
  anyPendingClaim: boolean;
  /** The caller is the league's owner (not a co-commissioner): hands the league over, names co-commissioners. */
  isOwner: boolean;
  /** Managers may run more than one team (settings.membership.multiTeam). */
  multiTeam: boolean;
}

export interface CommishToolsCan {
  members: boolean;
  coCommissioners: boolean;
  transfer: boolean;
  assignTeam: boolean;
  rosterEdit: boolean;
  rosterEditDated: boolean;
  rosterEditSeat: boolean;
  runWaivers: boolean;
  waiverOrder: boolean;
  faabAdjust: boolean;
  cantDrop: boolean;
  teamLocks: boolean;
  log: boolean;
}

/**
 * Every tool above for one league and commissioner. The can't-drop list and team locks are a dynasty league's settings
 * (DynastySettings.tsx), and a draft-and-hold (best ball) league offers neither.
 */
export function commishToolsCan(x: CommishToolsInput): CommishToolsCan {
  const waivers = isDynastyKind(x.kind) ? waiverTools(x.waiverMode, x.anyPendingClaim, x.settings, x.freeAgentSystem) : { run: false, order: false, faab: false };
  const guards = isDynastyKind(x.kind) && !bestBallLeagueOn(x.settings);
  return {
    members: true,
    coCommissioners: x.isOwner,
    transfer: x.isOwner,
    assignTeam: x.multiTeam,
    rosterEdit: rosterEditShown(x.kind, x.state),
    rosterEditDated: rosterEditDated(x.kind, x.state),
    rosterEditSeat: rosterEditSeat(x.kind, x.state),
    runWaivers: waivers.run,
    waiverOrder: waivers.order,
    faabAdjust: waivers.faab,
    cantDrop: guards,
    teamLocks: guards,
    log: true,
  };
}
