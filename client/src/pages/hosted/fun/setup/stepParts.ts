/**
 * What a step adds to the frame beside its rows: the blocks it draws over its table (the Season
 * Calendar, the Keeper Preview, the roster counts, the name boxes) and the full editors its Open rows draw. Each
 * step's file exports one StepPart; SetupStep.tsx lays them out the same way on every step.
 */
import type { ReactNode } from "react";
import type { RowContext, RowEditor, RowStep, SetupRow } from "./setupRows";
import type { WizardState } from "./wizardState";

/**
 * The editors each step draws, by name. A step's file must give exactly these (StepPart is typed by it), and
 * setupRows.test.ts checks every Open row names one of its own step's, so a row can never open nothing.
 */
export const STEP_EDITORS = {
  basics: [],
  scoring: ["categories", "directions", "points", "builtStats"],
  season: ["roundLengths", "divisionNames", "tiebreakers", "matchupTiebreakers", "playoffTiebreakers"],
  rosters: ["spots", "customSpots", "pool", "rules:eligibility", "rules:rookies", "rules:il", "rules:minors", "rules:offseason"],
  lineups: ["lockDays", "rules:lineups"],
  freeagents: ["runDays", "rules:limits", "byFinishPlaces"],
  trades: [],
  draft: ["roundClock", "daysOff"],
  keepers: ["keepers:keepers-cost", "keepers:keepers-contracts", "keepers:keepers-who", "keepers:keepers-long", "keepers:keepers-pick", "keepers:keepers-salary", "keepers:keepers-cap", "keepers:keepers-deadline", "keepers:slots"],
  money: ["payouts"],
} as const satisfies Record<RowStep, readonly RowEditor[]>;

export interface StepPartProps {
  s: WizardState;
  /** Writes a change that is not one row's (the Rounds warning's one-tap fix), with what Last Change calls it. */
  change: (patch: Partial<WizardState>, what: string) => void;
  /** True on a phone. */
  compact: boolean;
  ctx: RowContext;
}
export interface EditorProps {
  s: WizardState;
  /** The row that opened the editor. */
  row: SetupRow;
  /** Writes the editor's change as that row's. */
  set: (patch: Partial<WizardState>) => void;
  compact: boolean;
  ctx: RowContext;
}
export interface StepPart<S extends RowStep = RowStep> {
  /** Drawn under the step's cards and over its table. */
  top?: (p: StepPartProps) => ReactNode;
  /** The editors this step's Open rows draw, by the row's `editor`: every one STEP_EDITORS lists for the step. */
  editors: Record<(typeof STEP_EDITORS)[S][number], (p: EditorProps) => ReactNode>;
}
