import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isUserOnClock } from "@shared/mockDraft/engine";
import type { DraftPick, DraftState } from "@shared/mockDraft/types";
import { trackEvent } from "@/lib/analytics";
import {
  isRevealSpeed, REVEAL_MS, RevealController, SOUND_STORAGE_KEY, SPEED_STORAGE_KEY,
  type RevealSnapshot, type RevealSpeed,
} from "@/lib/mockDraft/reveal";

/**
 * Paced reveal for the four mock-draft pages (spec item 1). Feed it the
 * authoritative post-`advance()` state and the `made[]` list from the same
 * call; render `displayState` in the room. The pages stay thin: they keep
 * persisting the authoritative state exactly as before.
 *
 * - `made` is revealed one pick at a time at the chosen speed (1.6 s / 0.9 s
 *   / instant), persisted in localStorage `fr_mock_speed`.
 * - A resumed or rewound state (no matching `made`) snaps: the reveal is
 *   considered complete.
 * - Sound: a short generated click when the human comes on the clock, off
 *   by default (`fr_mock_sound`), muted under prefers-reduced-motion.
 * - `document.title` gets a "You're up" prefix while the human is on the clock.
 */
export interface PacedReveal extends RevealSnapshot {
  /** Reveal done (or nothing to reveal) and the human is on the clock. */
  onClock: boolean;
  skip: () => void;
  pause: () => void;
  resume: () => void;
  togglePause: () => void;
  speed: RevealSpeed;
  setSpeed: (s: RevealSpeed) => void;
  soundOn: boolean;
  setSoundOn: (on: boolean) => void;
}

function readSpeed(): RevealSpeed {
  try {
    const v = localStorage.getItem(SPEED_STORAGE_KEY);
    return isRevealSpeed(v) ? v : "1x";
  } catch {
    return "1x";
  }
}

function readSound(): boolean {
  try { return localStorage.getItem(SOUND_STORAGE_KEY) === "1"; } catch { return false; }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

// The room's one WebAudio context; no asset. Created lazily after a user
// gesture (they clicked Start or Draft) so autoplay rules pass.
let audioCtx: AudioContext | null = null;
function roomAudio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  audioCtx ??= new AC();
  if (audioCtx.state === "suspended") void audioCtx.resume();
  return audioCtx;
}

/** Ready the audio on a tap or key in the page, so a sound can play later from a hidden tab (turn alerts). */
export function unlockRoomAudio(): void {
  try { roomAudio(); } catch { /* no audio, no problem */ }
}

// A tiny two-tone click.
export function playOnClockClick(): void {
  try {
    const audio = roomAudio();
    if (!audio) return;
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.exponentialRampToValueAtTime(1320, t + 0.06);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.2, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.2);
  } catch { /* no audio, no problem */ }
}

/** The live room's turn chime for a hidden tab (turn alerts): two soft bell notes, longer than the click, so it
 *  carries from another tab. */
export function playTurnChime(): void {
  try {
    const audio = roomAudio();
    if (!audio) return;
    const t = audio.currentTime;
    for (const [freq, at] of [[784, 0], [1175, 0.16]] as const) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t + at);
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.25, t + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.6);
      osc.connect(gain).connect(audio.destination);
      osc.start(t + at);
      osc.stop(t + at + 0.65);
    }
  } catch { /* no audio, no problem */ }
}

const TITLE_PREFIX = "You're up · ";

/** Live hosted drafts: every pick is a real one on a server clock, so a pick lands the moment it arrives,
 *  its flip included. Only
 *  the rest of a burst wait this long each, and the room (not this hook) owns the tab title and the sound.
 */
export const LIVE_REVEAL_MS = 350;

export function usePacedReveal(state: DraftState | null, made: readonly DraftPick[] | null, opts: { live?: boolean } = {}): PacedReveal {
  const live = !!opts.live;
  const [speed, setSpeedState] = useState<RevealSpeed>(readSpeed);
  const [soundOn, setSoundState] = useState<boolean>(readSound);

  // The controller owns the cadence; setSpeed pushes the new interval in.
  const controller = useMemo(() => new RevealController(live ? LIVE_REVEAL_MS : REVEAL_MS[speed], undefined, live), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => controller.dispose(), [controller]);

  // `made` rides along with `state` (set in the same batch), so the load is
  // keyed on the state object alone; a stale `made` fails the tail check.
  // Loading during render (the "derived state" pattern) means the first
  // paint already shows the trimmed display state instead of flashing every
  // pick. Silent: the snapshot is read right below, so no listener needs to
  // fire mid-render.
  const [loaded, setLoaded] = useState<DraftState | null | undefined>(undefined);
  if (loaded !== state) {
    setLoaded(state);
    controller.load(state, made, { silent: true });
  }

  const snap = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const onClock = !snap.revealing && !!snap.displayState && isUserOnClock(snap.displayState);

  const setSpeed = useCallback((s: RevealSpeed) => {
    setSpeedState(s);
    try { localStorage.setItem(SPEED_STORAGE_KEY, s); } catch { /* ignore */ }
    trackEvent("mock_reveal_speed", { value: s });
    if (!live) controller.setSpeedMs(REVEAL_MS[s]);
  }, [controller, live]);

  const setSoundOn = useCallback((on: boolean) => {
    setSoundState(on);
    try { localStorage.setItem(SOUND_STORAGE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
    if (on) playOnClockClick(); // preview, and it unlocks the audio context on the gesture
  }, []);

  const skip = useCallback(() => {
    if (controller.getSnapshot().revealing) trackEvent("mock_skip_to_pick");
    controller.skip();
  }, [controller]);
  const pause = useCallback(() => controller.pause(), [controller]);
  const resume = useCallback(() => controller.resume(), [controller]);
  const togglePause = useCallback(() => controller.togglePause(), [controller]);

  // On-clock side effects: sound (after a reveal, not on first mount) and the
  // tab title prefix.
  const wasOnClock = useRef<boolean | null>(null);
  useEffect(() => {
    if (!live && wasOnClock.current === false && onClock && soundOn && !prefersReducedMotion()) playOnClockClick();
    wasOnClock.current = onClock;
  }, [onClock, soundOn, live]);

  useEffect(() => {
    if (typeof document === "undefined" || !onClock || live) return;
    const base = document.title.startsWith(TITLE_PREFIX) ? document.title.slice(TITLE_PREFIX.length) : document.title;
    document.title = TITLE_PREFIX + base;
    return () => {
      if (document.title.startsWith(TITLE_PREFIX)) document.title = document.title.slice(TITLE_PREFIX.length);
    };
  }, [onClock, live]);

  return {
    ...snap,
    onClock,
    skip, pause, resume, togglePause,
    speed, setSpeed,
    soundOn, setSoundOn,
  };
}
