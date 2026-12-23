import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useSport } from "@/hooks/use-sport";
import { signInPageFrom, signInPageServes } from "@/lib/signupFlow";
import type { Sport } from "@shared/constants/sports";

/** Kill switch, ON since Aug 26 2026. The Aug 3 codeless-email bug is gone:
 *  both the "Confirm sign up" (new address) and "Magic link or OTP" (existing)
 *  Supabase templates now carry {{ .Token }}, verified live end to end — a
 *  never-seen address received the 8-digit code and verifyOtp issued a
 *  session. Flip to false to fall back to Google-only. */
export const EMAIL_SIGNIN_ENABLED = true;

const SignInPopup = lazy(() => import("./SignInPopup").then((m) => ({ default: m.SignInPopup })));

const here = () => window.location.pathname + window.location.search + window.location.hash;

/** Whether a Sign In pressed on a `sport` page at `address` opens the full sign-in page (true) or the popup. */
export function signInOpensPage(sport: Sport, address: string): boolean {
  return sport !== "football" && signInPageServes(address);
}

/**
 * The house sign-in, behind every button that asks for an account. On the baseball side it is the full sign-up or
 * sign-in page: opening it goes
 * there, and the page brings the visitor back to this address signed in, exactly as Google's round trip always has.
 * The popup (SignInPopup.tsx) still serves where the page cannot (lib/signupFlow.ts signInPageServes) and on the football side,
 * where the page's copy and its Pro offer do not apply. `sport` is for a page outside the /football prefix that
 * belongs to football (its articles).
 *
 * A new account sees Pick Your Plan and First Steps on the way back, from every button, except a
 * `join` press (joining, claiming or taking over a league): the page shows the sign-in alone and a new account comes
 * straight back to finish it.
 *
 * `onClose(true)` when an email code just signed the person in on the page; `onClose()` for a dismissal. Neither is
 * called when the page opens: the visitor has left, and what the caller stored for their return stays stored.
 */
export function SignInDialog({ open, onClose, sport, join = false }: { open: boolean; onClose: (signedIn?: boolean) => void; sport?: Sport; join?: boolean }) {
  const routeSport = useSport();
  const [, navigate] = useLocation();
  // The page was tried and this browser would not hold the flow: the popup, until it closes.
  const [popup, setPopup] = useState(false);
  const toPage = open && !popup && typeof window !== "undefined" && signInOpensPage(sport ?? routeSport, here());
  const sent = useRef(false);
  useEffect(() => {
    if (!open) {
      sent.current = false;
      setPopup(false);
      return;
    }
    if (!toPage || sent.current) return;
    sent.current = true;
    const page = signInPageFrom(here(), Date.now(), join);
    if (page) navigate(page);
    else setPopup(true);
  }, [open, toPage, join, navigate]);
  // The popup's code loads the first time it is needed, which on the baseball side is rarely: the header carries this
  // file on every page.
  const show = open && !toPage;
  const [used, setUsed] = useState(false);
  if (show && !used) setUsed(true);
  return used ? <Suspense fallback={null}><SignInPopup open={show} onClose={onClose} /></Suspense> : null;
}
