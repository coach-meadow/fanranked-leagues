/**
 * Set Clock (draft room overhaul, Nov 2026; board PhoneCommish): the commissioner changes a running draft's pick clock.
 * The pure rule, shared by the engine (draftEngine.setDraftPickClock) and the room's Set Clock sheet. Its own module
 * because it reads both the season and fun clock bounds (draftMath) and a football league's own (outsideRules.ts).
 *
 *   - Only a running draft (active or paused) takes a new clock: never an offline draft (no clock runs) or an auction
 *     (its nomination and bid clocks are its own).
 *   - The draft keeps its mode. A live clock stays inside the live bounds and a slow one inside the slow bounds, by
 *     the checks the draft was scheduled with (draftMath clockInBounds; a Football Playoff Draft's own clockProblem).
 *     Going from live to slow, or back, would change the draft's autopilot and notices, so it is not a clock change.
 *   - The lengths offered are the mode's presets that pass those checks, plus the clock the draft runs now.
 *   - The new clock runs every pick from the next one on. Round clocks give way to it, so every remaining round runs on
 *     the one clock. The pick on the clock keeps its deadline unless the commissioner restarts it.
 */
import { clockFitProblem, clockInBounds, draftOptionsOf, type DraftOptions } from "./draftMath";
import { FUN_CLOCK_PRESETS, LIVE_CLOCK_MAX_SECONDS, clockText } from "./funDraftClock";
import { isFootballKind } from "./funRules";
import { outsideRules } from "./outsideRules";

export interface SetClockDraft {
  status: string;
  mode: string | null | undefined;
  pickClockSeconds: number | null | undefined;
  poolFilter?: unknown;
  options?: DraftOptions | null;
  /** The overnight pause, when the draft has one: a slow clock must fit it and the days off (clockFitProblem). */
  pauseStartMinutes?: number | null;
  pauseEndMinutes?: number | null;
}
export interface SetClockLeague { kind: string | null | undefined; settings?: any }

/** A live clock's lengths: the schedule form's presets, then whole minutes up to the live line. */
const LIVE_CHOICES: readonly number[] = [...FUN_CLOCK_PRESETS, 180, 300, 600, LIVE_CLOCK_MAX_SECONDS];
/** A slow clock's: whole hours, as the schedule form's Pick Clock (Hours) box takes them. */
const SLOW_CHOICES: readonly number[] = [1, 2, 4, 8, 12, 24].map((h) => h * 3600);

/** Why this draft cannot take a new clock now, or null. */
export function setClockStateProblem(draft: Pick<SetClockDraft, "status" | "mode">, auction: boolean): string | null {
  if (draft.status !== "active" && draft.status !== "paused") return "The pick clock changes only while the draft runs.";
  if (draft.mode === "offline") return "An offline draft has no pick clock.";
  if (auction) return "An auction runs on its nomination and bid clocks.";
  return null;
}

/** Why `seconds` cannot be this draft's pick clock, or null: the bounds of the mode the draft runs in. */
export function setClockProblem(draft: SetClockDraft, league: SetClockLeague, seconds: unknown): string | null {
  if (isFootballKind(league.kind)) return outsideRules().clockProblem(draft, league.settings, seconds);
  const n = typeof seconds === "number" ? seconds : NaN;
  const bounds = clockInBounds(draft.mode === "slow" ? "slow" : "live", n);
  if (bounds || draft.mode !== "slow") return bounds;
  return clockFitProblem(n, draft.pauseStartMinutes ?? null, draft.pauseEndMinutes ?? null, draftOptionsOf(draft).pauseDays ?? null);
}

/** The lengths Set Clock offers this draft, shortest first: its mode's presets that pass setClockProblem, and its own clock. */
export function setClockChoices(draft: SetClockDraft, league: SetClockLeague): number[] {
  const presets = isFootballKind(league.kind) ? outsideRules().clockPresets(draft, league.settings)
    : draft.mode === "slow" ? SLOW_CHOICES : LIVE_CHOICES;
  const now = Number(draft.pickClockSeconds);
  const all = new Set<number>([...presets, ...(Number.isInteger(now) && now > 0 ? [now] : [])]);
  return Array.from(all).filter((s) => setClockProblem(draft, league, s) == null).sort((a, b) => a - b);
}

/** True when the draft runs round clocks, which a new clock replaces. */
export const setClockEndsRoundClocks = (draft: SetClockDraft): boolean =>
  (draftOptionsOf(draft).roundClocks?.length ?? 0) > 0;

/** The Set Clock sheet's line: the clock the draft runs now, and when a new one takes over. */
export function setClockNote(draft: SetClockDraft): string {
  const now = Number(draft.pickClockSeconds) > 0 ? `The pick clock is ${clockText(Number(draft.pickClockSeconds))} now. ` : "";
  return setClockEndsRoundClocks(draft)
    ? `${now}The early rounds run a clock of their own; the new clock replaces both from the next pick, so every round runs on it.`
    : `${now}The new clock starts with the next pick.`;
}

/** The room's chat line: "The commissioner set the pick clock to 2 minutes, starting with the next pick." */
export function setClockLine(seconds: number, how: { restarted: boolean; paused: boolean; roundClocksEnded: boolean }): string {
  const head = `The commissioner set the pick clock to ${clockText(seconds)}`;
  const pick = !how.restarted ? ", starting with the next pick." : how.paused ? ". This pick starts over on it when the draft resumes." : ". This pick starts over on it now.";
  return `${head}${pick}${how.roundClocksEnded ? " Every round from here runs on it." : ""}`;
}
