/**
 * A "Sign In to <do it>" press that finishes <do it> once the sign-in lands, so the create
 * doors and the public-league takeover need no second press. `ask(payload)` opens SignInDialog (the sign-in page, or
 * on football the popup) and remembers the press; once a user is signed in and the page says it is `ready`,
 * `run(payload)` is called once. An email code in the popup signs in on the page, so the press is kept in memory until
 * the user arrives. The sign-in page and Google leave the page and come back, so the press also rides in
 * sessionStorage under `key` for exactly the next time the page opens: read at mount and cleared right after.
 * Closing the popup without signing in cancels the press, and so does coming back from the sign-in page still signed
 * out, so a later sign-in (the header's) never creates a league or takes a team nobody confirmed again. `payload` is
 * plain JSON (a form to restore).
 *
 * A new account passes Pick Your Plan and First Steps on its way back, and from First Steps it can
 * go somewhere else first. So the stored press lasts PRESS_LIFE_MS: back within that, the press finishes; later, the
 * page opens as it would for anyone, and the button is there to press again.
 *
 * `join`: the press joins, claims or takes over a league. The
 * sign-in page then shows the sign-in alone and a new account comes straight back, with no Pick Your Plan or First
 * Steps (lib/signupFlow.ts signInPageFrom). Coming back still signed out (Back out of the sign-in page) ends that
 * straight-back flow with the press.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/hooks/use-auth";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { endDirectSignupFlow } from "@/lib/signupFlow";

/** How long a stored press waits for its sign-in: room for a sign-up, a look at the plans and a checkout, no more. */
export const PRESS_LIFE_MS = 30 * 60_000;

/** The press stored under `key`, or null when there is none, it is too old, or it is not one of ours. */
export function readMark<T>(key: string, now: number = Date.now()): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw == null) return null;
    const mark = JSON.parse(raw) as { at?: unknown; payload?: T } | null;
    if (!mark || typeof mark.at !== "number" || now - mark.at > PRESS_LIFE_MS || now < mark.at || mark.payload == null) return null;
    return mark.payload;
  } catch { return null; }
}
export function writeMark(key: string, payload: unknown, now: number = Date.now()): void {
  try { sessionStorage.setItem(key, JSON.stringify({ at: now, payload })); } catch { /* no storage: the in-page sign-in still finishes */ }
}
function clearMark(key: string): void {
  try { sessionStorage.removeItem(key); } catch { /* no storage */ }
}

export function useSignInThen<T>(key: string, run: (payload: T) => void, ready = true, join = false): { pending: T | null; ask: (payload: T) => void; dialog: ReactNode } {
  const { user, isLoading } = useAuth();
  const [pending, setPending] = useState<T | null>(() => readMark<T>(key));
  // A press that came in with the page is for a visitor who arrives signed in. One who arrives signed out backed out
  // of signing in: the press is over, as it is when the popup is closed.
  const arrived = useRef(pending != null);
  useEffect(() => {
    if (!arrived.current || isLoading) return;
    arrived.current = false;
    if (user) return;
    setPending(null);
    if (join) endDirectSignupFlow();
  }, [isLoading, user, join]);
  const [open, setOpen] = useState(false);
  // The press is run once even when an effect runs twice (React's strict mode); a new press arms it again.
  const fired = useRef(false);
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; });
  // The mark serves one page load only: a press from an earlier visit never fires on a later one.
  useEffect(() => { clearMark(key); }, [key]);
  useEffect(() => {
    if (pending == null || !user || !ready || fired.current) return;
    fired.current = true;
    setPending(null);
    clearMark(key);
    runRef.current(pending);
  }, [pending, user, ready, key]);
  const ask = (payload: T) => {
    fired.current = false;
    writeMark(key, payload);
    setPending(payload);
    setOpen(true);
  };
  // Closed on the page. A verified email code (`signedIn`) keeps the in-memory press until the user state arrives;
  // a dismissal cancels it. Either way the stored mark goes: nothing is leaving the page.
  const dialog = <SignInDialog open={open} join={join} onClose={(signedIn) => {
    setOpen(false);
    clearMark(key);
    if (!signedIn) { setPending(null); fired.current = false; }
  }} />;
  return { pending, ask, dialog };
}
