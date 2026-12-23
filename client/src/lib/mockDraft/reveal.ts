/**
 * Paced-reveal state machine for the Mock Draft Machine (spec item 1).
 *
 * The engine's `advance()` runs every CPU pick at once and returns the
 * authoritative post-advance state plus the picks it made. The room should
 * instead show those picks one at a time on a cadence, so this controller
 * keeps a "shown" cursor into the authoritative pick list and derives a
 * display state from it: the first `shown` picks, with the not-yet-shown
 * players put back on the board. Only the authoritative state is ever
 * persisted; a resumed draft is treated as fully revealed.
 *
 * Pure TypeScript with the timer injected so node:test can drive it with
 * mock timers; `usePacedReveal` is the thin React wrapper.
 */
import { isUserOnClock } from "@shared/mockDraft/engine";
import type { DraftPick, DraftState } from "@shared/mockDraft/types";

export type RevealSpeed = "1x" | "2x" | "instant";

/** Milliseconds per revealed pick at each speed setting. */
export const REVEAL_MS: Record<RevealSpeed, number> = { "1x": 1600, "2x": 900, instant: 0 };
export const REVEAL_SPEEDS: readonly RevealSpeed[] = ["1x", "2x", "instant"];
export const SPEED_LABEL: Record<RevealSpeed, string> = { "1x": "1x", "2x": "2x", instant: "Instant" };
export const SPEED_STORAGE_KEY = "fr_mock_speed";
export const SOUND_STORAGE_KEY = "fr_mock_sound";

export function isRevealSpeed(v: unknown): v is RevealSpeed {
  return v === "1x" || v === "2x" || v === "instant";
}

/** True when `made` is exactly the tail of `state.picks` (same overalls and
 *  players), which is the only situation where revealing them makes sense.
 *  A stale `made` after a rewind or resume fails this and the room snaps. */
export function isTail(state: DraftState, made: readonly DraftPick[]): boolean {
  if (made.length === 0 || made.length > state.picks.length) return false;
  const start = state.picks.length - made.length;
  for (let i = 0; i < made.length; i++) {
    const a = state.picks[start + i];
    const b = made[i];
    if (a.overall !== b.overall || a.playerId !== b.playerId) return false;
  }
  return true;
}

/** The display state with only the first `shown` picks applied. Hidden picks'
 *  players go back on the board (keepers never were on it). */
export function displayAt(state: DraftState, shown: number): DraftState {
  if (shown >= state.picks.length) return state;
  const hidden = state.picks.slice(shown);
  const kept = new Set(Object.values(state.keepers ?? {}));
  const restored = hidden.map((p) => p.playerId).filter((id) => !kept.has(id));
  return {
    ...state,
    picks: state.picks.slice(0, shown),
    available: [...state.available, ...restored],
    complete: false,
  };
}

/** Is this pick a keeper seated in his slot (state.keepers), not a pick someone just made? */
export function isSeatedKeeper(state: DraftState, pick: DraftPick): boolean {
  return state.keepers?.[pick.overall] === pick.playerId;
}

export interface RevealSnapshot {
  /** What the room renders. Equals the authoritative state once the reveal is done. */
  displayState: DraftState | null;
  /** True while picks remain to be revealed (paused or not). */
  revealing: boolean;
  /** Picks still to reveal. */
  remaining: number;
  paused: boolean;
  /** Picks until the human is on the clock, counted by overall; null when the
   *  authoritative state does not end with the human on the clock. */
  upIn: number | null;
  /** The pick revealed by the latest tick (null after a snap or skip). */
  lastRevealed: DraftPick | null;
  /** Monotonic counter, bumps on every revealed pick (animation keys). */
  seq: number;
}

type Timer = { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void };

const REAL_TIMER: Timer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class RevealController {
  private target: DraftState | null = null;
  private shown = 0;
  private paused = false;
  private lastRevealed: DraftPick | null = null;
  private seq = 0;
  private handle: unknown = null;
  private snapshot: RevealSnapshot;
  private listeners = new Set<() => void>();

  private ms: number;

  /**
   * `landFirst` (live rooms): the first new pick lands at once and only the rest of a burst wait their turn. A keeper
   * seated in his slot before the draft started is not a new pick, so a live room never paces one: the keeper slots the
   * clock steps over land with the pick before them.
   */
  constructor(speedMs: number, private readonly timer: Timer = REAL_TIMER, private readonly landFirst = false) {
    this.ms = speedMs;
    this.snapshot = this.build();
  }

  /** Milliseconds per revealed pick (0 = instant). */
  speedMs(): number {
    return this.ms;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  getSnapshot = (): RevealSnapshot => this.snapshot;

  /** New authoritative state from the page. Reveals `made` when it is the
   *  tail of `state.picks` and the speed is not instant; otherwise snaps. */
  load(state: DraftState | null, made: readonly DraftPick[] | null | undefined, opts: { silent?: boolean } = {}): void {
    this.clearTimer();
    this.lastRevealed = null;
    if (!state || !made || !isTail(state, made) || this.speedMs() <= 0) {
      this.target = state;
      this.shown = state ? state.picks.length : 0;
      this.paused = false;
      this.emit(opts.silent);
      return;
    }
    this.target = state;
    this.shown = state.picks.length - made.length;
    this.paused = false;
    if (this.landFirst) {
      this.passKeepers();
      if (this.revealing()) {
        this.lastRevealed = state.picks[this.shown];
        this.shown += 1;
        this.seq += 1;
        this.passKeepers();
      }
    }
    this.emit(opts.silent);
    this.schedule();
  }

  /** Show the authoritative state as-is (resume, rewind, restart). */
  snap(state: DraftState | null): void {
    this.load(state, null);
  }

  /** Apply every remaining pick at once. */
  skip(): void {
    if (!this.target || !this.revealing()) return;
    this.clearTimer();
    this.shown = this.target.picks.length;
    this.paused = false;
    this.lastRevealed = null;
    this.emit();
  }

  pause(): void {
    if (!this.revealing() || this.paused) return;
    this.clearTimer();
    this.paused = true;
    this.emit();
  }

  resume(): void {
    if (!this.revealing() || !this.paused) return;
    this.paused = false;
    this.emit();
    this.schedule();
  }

  togglePause(): void {
    if (this.paused) this.resume();
    else this.pause();
  }

  /** Change the cadence: an in-flight wait is rescheduled at the new speed;
   *  instant finishes the reveal. */
  setSpeedMs(ms: number): void {
    this.ms = ms;
    if (!this.revealing() || this.paused) return;
    if (ms <= 0) { this.skip(); return; }
    this.clearTimer();
    this.schedule();
  }

  dispose(): void {
    this.clearTimer();
    this.listeners.clear();
  }

  private revealing(): boolean {
    return !!this.target && this.shown < this.target.picks.length;
  }

  private schedule(): void {
    if (!this.revealing() || this.paused) return;
    const ms = this.speedMs();
    if (ms <= 0) { this.skip(); return; }
    this.handle = this.timer.set(() => this.tick(), ms);
  }

  private tick(): void {
    this.handle = null;
    if (!this.target || !this.revealing() || this.paused) return;
    this.lastRevealed = this.target.picks[this.shown];
    this.shown += 1;
    this.seq += 1;
    if (this.landFirst) this.passKeepers();
    this.emit();
    this.schedule();
  }

  /** Step the cursor over keepers seated in their slots: they show with the pick before them, with no flip of their own. */
  private passKeepers(): void {
    const t = this.target;
    if (!t?.keepers) return;
    while (this.shown < t.picks.length && isSeatedKeeper(t, t.picks[this.shown])) this.shown += 1;
  }

  private clearTimer(): void {
    if (this.handle != null) {
      this.timer.clear(this.handle);
      this.handle = null;
    }
  }

  private build(): RevealSnapshot {
    const target = this.target;
    const revealing = this.revealing();
    const remaining = target ? target.picks.length - this.shown : 0;
    return {
      displayState: target ? (revealing ? displayAt(target, this.shown) : target) : null,
      revealing,
      remaining,
      paused: this.paused && revealing,
      upIn: target && isUserOnClock(target) ? remaining : null,
      lastRevealed: this.lastRevealed,
      seq: this.seq,
    };
  }

  /** Rebuild the snapshot; `silent` skips listener notification (used when
   *  the React wrapper loads during its own render and reads the snapshot
   *  right after). */
  private emit(silent = false): void {
    this.snapshot = this.build();
    if (silent) return;
    for (const fn of Array.from(this.listeners)) fn();
  }
}
