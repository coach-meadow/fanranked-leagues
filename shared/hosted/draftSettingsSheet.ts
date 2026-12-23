/**
 * The Draft Settings sheet's contents: which of a scheduled draft's settings its commissioner may change
 * before the first pick, and the sheet's words. Plain data in, plain data out, so the website's sheet
 * (DraftRoomTools.tsx DraftSettingsSheet) and the app's GET /drafts/:id/settings offer the same tools; the save itself is
 * server/hosted/draftOrder.ts updateDraftSetup, which checks every rule again.
 */
import { AUTOPILOT_MISSES_MAX, AUTOPILOT_MISSES_MIN, autopilotChoiceOf, autopilotOffered, equalRostersOffered, isOfflineDraft, pickForAbsentOffered, skipOnExpiryOffered, type AutopilotChoice, type DraftOptions } from "./draftMath";
import { SETTINGS_HELP } from "./settingsHelp";

export interface DraftSettingsTools {
  /** Snake or linear, and the reversal round: a full-season league's snake draft (an auction has a nomination order; a fun league always snakes). */
  order: boolean;
  /** Skip the Pick When the Clock Expires. */
  skipOnExpiry: boolean;
  /** Equal Roster Size After the Draft. */
  equalRosters: boolean;
  /** Auto-Draft After Missed Picks: a full-season league's draft in turn on a clock. */
  autopilot: boolean;
  /** Pick at Once for Managers Not in the Room: the same drafts when they run live. */
  pickForAbsent: boolean;
  /** What the rounds field is called: "Rounds", or "Roster Spots to Fill" in an auction. */
  roundsLabel: string;
}

/** The sheet's tools for this draft. `seasonLeague`: a full-season league (isSeasonKind). */
export function draftSettingsTools(draft: { mode?: string | null; type?: string | null }, x: { seasonLeague: boolean; auction: boolean }): DraftSettingsTools {
  const order = x.seasonLeague && !x.auction;
  const offline = isOfflineDraft(draft);
  return {
    order,
    skipOnExpiry: order && !offline && skipOnExpiryOffered(draft, x.auction),
    equalRosters: order && !offline && equalRostersOffered(draft, x.auction),
    autopilot: order && autopilotOffered(draft, x.auction),
    pickForAbsent: order && pickForAbsentOffered(draft, x.auction),
    roundsLabel: x.auction ? "Roster Spots to Fill" : "Rounds",
  };
}

/** Why the settings no longer change: the draft started, or a pick (not a keeper) is in. updateDraftSetup refuses with these. */
export const DRAFT_SETTINGS_LOCKED = {
  started: "Draft settings lock once the draft starts.",
  picked: "Picks are already in, so the draft settings are locked.",
} as const;

/**
 * League Settings > Keepers' Auction Budget: what the box says when it can be changed, and when no auction is scheduled yet.
 */
export const AUCTION_BUDGET_LINES = {
  editable: "Each team's budget in the startup auction. Press Save Budget to change it; the team salary cap is saved with the rest.",
  unscheduled: "No startup auction is scheduled yet. Set its budget when you schedule the draft on the League tab.",
} as const;

/** The lock line for a draft as it stands, or null while its settings can change. */
export function draftSettingsLockLine(status: string, anyPick: boolean): string | null {
  return status !== "scheduled" ? DRAFT_SETTINGS_LOCKED.started : anyPick ? DRAFT_SETTINGS_LOCKED.picked : null;
}

/** The sheet's words, ready to print. */
export const DRAFT_SETTINGS_COPY = {
  title: "Draft Settings",
  intro: "These change until the first pick is in. The order of teams stays as it is.",
  order: "Draft Order",
  snake: "Snake (order flips each round)",
  linear: "Linear (same order every round)",
  reversal: "Reversal Round",
  reversalNone: "None",
  skipOnExpiry: SETTINGS_HELP.skipOnExpiry.label,
  skipOnExpiryHint: "Off keeps the autopick.",
  equalRosters: SETTINGS_HELP.equalRosters.label,
  equalRostersHint: "Off lets traded picks leave rosters uneven.",
  autopilot: SETTINGS_HELP.autopilotMisses.label,
  pickForAbsent: SETTINGS_HELP.pickForAbsent.label,
  pickForAbsentHint: "Off gives every team its clock, in the room or not.",
  pickForAbsentWithSkip: "Not offered with Skip the Pick When the Clock Expires: a skipped pick waits for its manager.",
  save: "Save Settings",
} as const;

// ── Auto-Draft After Missed Picks ──────────────────────────────

/** A choice as a form field holds it: "standard", "never", or the count's digits. */
export const autopilotValue = (choice: AutopilotChoice): string => String(choice);

/** The draft's stored choice as a form field holds it. */
export const autopilotValueOf = (draft: { poolFilter?: unknown; options?: DraftOptions | null } | null | undefined): string => autopilotValue(autopilotChoiceOf(draft));

/** The choices in the order the picker lists them: Standard, Never, then each count. */
export function autopilotChoices(): { value: string; label: string }[] {
  const counts = Array.from({ length: AUTOPILOT_MISSES_MAX - AUTOPILOT_MISSES_MIN + 1 }, (_, i) => AUTOPILOT_MISSES_MIN + i);
  return [
    { value: "standard", label: "Standard" },
    { value: "never", label: "Never" },
    ...counts.map((n) => ({ value: String(n), label: n === 1 ? "After 1 missed pick" : `After ${n} missed picks in a row` })),
  ];
}

/**
 * The line under the picker: what Standard means for this draft as the form stands, so the commissioner sees which
 * choices read the same. `slow`: a slow draft. `skips`: Skip the Pick When the Clock Expires is on.
 */
export function autopilotStandardLine(x: { slow: boolean; skips: boolean }): string {
  if (x.skips) return "Standard with Skip the Pick When the Clock Expires is Never: a missed pick is skipped, not autopicked.";
  return x.slow
    ? "Standard in a slow draft is Never: a missed pick is autopicked and the team's next pick gets the full clock."
    : "Standard in a live draft is after 1 missed pick.";
}
