/**
 * Buttons that answer the press (speed pass, Sep 26 2026). When a button's
 * handler returns a promise, the button goes pending on that same tap
 * (disabled, aria-busy, dimmed) until it settles, and a second tap in the
 * meantime does nothing, so a slow write can never go twice. A handler that
 * returns nothing behaves as before.
 */
import { useCallback, useRef, useState } from "react";

export function usePress(onClick?: () => unknown): { busy: boolean; press: () => void } {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const press = useCallback(() => {
    if (!onClick || inFlight.current) return;
    const out = onClick();
    if (out && typeof (out as Promise<unknown>).then === "function") {
      inFlight.current = true;
      setBusy(true);
      (out as Promise<unknown>).then(
        () => { inFlight.current = false; setBusy(false); },
        () => { inFlight.current = false; setBusy(false); },
      );
    }
  }, [onClick]);
  return { busy, press };
}

/** Pressed and pending looks: a nudge on press, no double-tap zoom delay, a wait cursor while pending. */
export const PRESS_CLS = "touch-manipulation transition-transform active:translate-y-px aria-busy:cursor-progress aria-busy:opacity-70";
