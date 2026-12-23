/**
 * The full-page sign-up flow. The header's Sign In opens /signup or /signin (pages/Signup.tsx)
 * instead of the popup; a new account then lands on /welcome (pages/Welcome.tsx) for Pick Your Plan and First Steps,
 * and a returning member goes straight back to the page they came from.
 *
 * What the flow has to remember rides in sessionStorage, because Google and Apple leave the site and come back: the
 * page to return to, whether FanRanked Pro was added on the sign-up page, and how far /welcome got (a cancelled
 * Stripe checkout returns there). This module holds that record and the rules that read it. Its one import has no
 * imports of its own, on purpose: the header and useAuth load this on every page.
 */
import { paidGuestClaimPending } from "./pendingClaim";

export const SIGNUP_PATH = "/signup";
export const SIGNIN_PATH = "/signin";
export const WELCOME_PATH = "/welcome";

export type SignupPlan = "year" | "month";
export type SignInMethod = "google" | "apple" | "email";
export type WelcomeStage = "plan" | "steps";

export interface SignupFlow {
  /** The page to go back to once the flow ends. */
  next: string;
  /** FanRanked Pro was chosen, on the sign-up page or on Pick Your Plan. */
  wantPro: boolean;
  plan: SignupPlan;
  /** Checkout opens by itself once, right after the account exists ("Create your account, then checkout opens"). */
  autoCheckout: boolean;
  /** How far /welcome got, and for whom; null until it first shows. */
  stage: WelcomeStage | null;
  userId: string | null;
  /** The account was new when /welcome first showed, so its title still says so after a return from checkout. */
  fresh: boolean;
  /**
   * The visitor left a page in the middle of something and asked to come straight back to it (the Draft Kit's
   * download, Nov 10 2026): /welcome sends a new account back to `next` too, with no Pick Your Plan and no First
   * Steps. Off for every other way in.
   */
  direct: boolean;
  /**
   * The page load that asked for `direct` (pageLoadId), null when nobody did. The sign-up page honours `direct` only
   * in that same page load, so a flow left behind by an abandoned visit cannot make a later, unrelated sign-in direct.
   */
  directPage: number | null;
  /**
   * The sign-up page shows the sign-in alone, with no FanRanked Pro offer: a press that joins a league. Only with `direct`.
   */
  quiet: boolean;
  ts: number;
}

const FLOW_KEY = "fr_signup_flow";
const FLOW_MAX_AGE_MS = 2 * 60 * 60_000;
const LAST_METHOD_KEY = "fr_last_signin";

/** An account counts as new for this long after it is created (also the window for GA4's sign_up, hooks/use-auth). */
export const NEW_ACCOUNT_WINDOW_MS = 30 * 60_000;

/**
 * How far behind the server a device clock may run and still count. The server stamps the account a moment before
 * the browser reads it, so a clock even a few seconds slow reads the age as negative.
 */
export const CLOCK_SKEW_MS = 10 * 60_000;

/**
 * True while an account is new. `createdAt` is the users row's creation time, on the server's clock; `skewMs` is how
 * far behind it this device's clock may be (0 keeps GA4's sign_up rule as it always was).
 */
export function isNewAccount(createdAt: string | Date | null | undefined, now: number = Date.now(), skewMs = 0): boolean {
  if (!createdAt) return false;
  const age = now - new Date(createdAt).getTime();
  return age >= -skewMs && age <= NEW_ACCOUNT_WINDOW_MS;
}

const FLOW_PAGES = [SIGNUP_PATH, SIGNIN_PATH, WELCOME_PATH];

/**
 * A path as the router reads it, so "/Welcome", "/%77elcome" and "/./welcome" are all seen as /welcome: dot segments
 * resolved, escapes decoded, lower case (wouter matches without case), no trailing slash. Null when it is not a path
 * on this site.
 */
function routedPath(raw: string): string | null {
  try {
    const here = "https://fanranked.invalid";
    const url = new URL(raw, here);
    if (url.origin !== here) return null;
    return decodeURIComponent(url.pathname).toLowerCase().replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
}

/**
 * A page on this site that is safe to send someone back to: one leading slash, never "//" or a backslash (both leave
 * the site), no control characters, and never a page of this flow. Anything else is the home page.
 */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 600) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  if ([...raw].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return "/";
  const path = routedPath(raw);
  if (!path || FLOW_PAGES.includes(path)) return "/";
  return raw;
}

export function storage(kind: "session" | "local"): Storage | null {
  try {
    return (kind === "session" ? globalThis.sessionStorage : globalThis.localStorage) ?? null;
  } catch {
    return null; // storage blocked
  }
}

const EMPTY_FLOW: Omit<SignupFlow, "ts"> = { next: "/", wantPro: false, plan: "year", autoCheckout: false, stage: null, userId: null, fresh: false, direct: false, directPage: null, quiet: false };

/** The flow in progress in this tab, or null when there is none or it went stale. */
export function readFlow(now: number = Date.now()): SignupFlow | null {
  try {
    const raw = storage("session")?.getItem(FLOW_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<SignupFlow>;
    if (typeof p.ts !== "number" || now - p.ts > FLOW_MAX_AGE_MS) return null;
    return {
      next: safeNextPath(p.next),
      wantPro: p.wantPro === true,
      plan: p.plan === "month" ? "month" : "year",
      autoCheckout: p.autoCheckout === true,
      stage: p.stage === "plan" || p.stage === "steps" ? p.stage : null,
      userId: typeof p.userId === "string" ? p.userId : null,
      fresh: p.fresh === true,
      direct: p.direct === true,
      directPage: p.direct === true && typeof p.directPage === "number" ? p.directPage : null,
      quiet: p.direct === true && p.quiet === true,
      ts: p.ts,
    };
  } catch {
    return null;
  }
}

/** Change part of the flow, starting one when there is none. Returns the flow as written. */
export function writeFlow(patch: Partial<Omit<SignupFlow, "ts">>, now: number = Date.now()): SignupFlow {
  const flow: SignupFlow = { ...EMPTY_FLOW, ...(readFlow(now) ?? {}), ...patch, ts: now };
  flow.next = safeNextPath(flow.next);
  try {
    storage("session")?.setItem(FLOW_KEY, JSON.stringify(flow));
  } catch {
    /* storage blocked or full: the flow still works for this page, and ends on the home page */
  }
  return flow;
}

export function clearFlow(): void {
  try {
    storage("session")?.removeItem(FLOW_KEY);
  } catch {
    /* storage blocked */
  }
}

/** Begin a flow from the page the visitor is on (the header's Sign In): a fresh record that returns there. */
export function startSignupFlow(from: string, now: number = Date.now()): SignupFlow {
  clearFlow();
  return writeFlow({ next: from }, now);
}

/**
 * A number that names this page load: the same for as long as the document lives (in-page navigation, the
 * back-forward cache), different after any reload or fresh visit.
 */
export function pageLoadId(): number {
  return globalThis.performance?.timeOrigin ?? 0;
}

/**
 * Begin a flow that comes straight back to `from`, a new account included (the Draft Kit's download; a league join,
 * `quiet`, through signInPageFrom). `direct` is tied to the page load that asked for it: see flowForSignupPage.
 */
export function startDirectSignupFlow(from: string, now: number = Date.now(), page: number = pageLoadId(), quiet = false): SignupFlow {
  clearFlow();
  return writeFlow({ next: from, direct: true, directPage: page, quiet }, now);
}

/**
 * The flow as the sign-up or sign-in page finds it when it mounts. `next` is the page's own `?next=` (a link from an
 * email or an ad), which joins the flow once.
 *
 * `direct` survives only when this visit is the one that asked for it: no `?next=` of the page's own, and the same
 * page load that started the direct flow (the sign-up and sign-in pages swap without a reload, so the choice between
 * them keeps it). A flow left over from an abandoned visit, found again by a later visit to /signup, is an ordinary
 * flow from then on: a new account sees Pick Your Plan and First Steps as it always did.
 */
export function flowForSignupPage(next: string | null, now: number = Date.now(), page: number = pageLoadId()): SignupFlow {
  if (next) return writeFlow({ next, direct: false, directPage: null, quiet: false }, now);
  const flow = readFlow(now) ?? writeFlow({}, now);
  return flow.direct && flow.directPage !== page ? writeFlow({ direct: false, directPage: null, quiet: false }, now) : flow;
}

/**
 * The page a direct flow returns to calls this when it loads without having been returned to (the visitor pressed
 * Back out of the sign-up page): the flow it started is over. Any other flow is left alone.
 */
export function endDirectSignupFlow(now: number = Date.now()): void {
  if (readFlow(now)?.direct) clearFlow();
}

/** The provider Supabase names on a session, as one of ours; null for anything else. */
export function signInMethod(provider: unknown): SignInMethod | null {
  return provider === "google" || provider === "apple" || provider === "email" ? provider : null;
}

/** Remember how this browser last signed in, for the sign-in page's "Last Used" note. */
export function rememberSignInMethod(provider: unknown): void {
  const method = signInMethod(provider);
  if (!method) return;
  try {
    const store = storage("local");
    if (store && store.getItem(LAST_METHOD_KEY) !== method) store.setItem(LAST_METHOD_KEY, method);
  } catch {
    /* storage blocked */
  }
}

export function lastSignInMethod(): SignInMethod | null {
  try {
    return signInMethod(storage("local")?.getItem(LAST_METHOD_KEY));
  } catch {
    return null;
  }
}

/** Where the header's Sign In goes: the sign-in page for a browser that has signed in before, else the sign-up page. */
export function signupEntryPath(): string {
  return lastSignInMethod() ? SIGNIN_PATH : SIGNUP_PATH;
}

/**
 * Whether the full sign-up page can serve a Sign In pressed at `from`. Not for a guest who has paid and not yet
 * claimed it (Supporter.tsx keeps the claim): the Go Pro page redeems the claim the moment they sign in there, and the
 * full page would offer them Pro a second time first. Not from an address the flow will not keep (safeNextPath): the
 * visitor would end on the home page, not back where they pressed it.
 */
export function signInPageServes(from: string): boolean {
  return !paidGuestClaimPending() && safeNextPath(from) === from;
}

/**
 * A baseball Sign In button: begins a
 * flow that comes back to `from` and gives the page to open. Null means the popup stays (signInPageServes, or this
 * browser will not hold the flow), and no flow is left behind.
 *
 * A new account sees Pick Your Plan and First Steps on the way back, whichever button it pressed, except `join`: a press that joins, claims or takes over a
 * league starts a quiet direct flow, so the sign-up page shows
 * the sign-in alone and /welcome sends a new account straight back to finish the join.
 */
export function signInPageFrom(from: string, now: number = Date.now(), join = false): string | null {
  if (!signInPageServes(from)) return null;
  if (join) startDirectSignupFlow(from, now, pageLoadId(), true);
  else startSignupFlow(from, now);
  if (readFlow(now)?.next !== from) {
    clearFlow();
    return null; // storage blocked
  }
  return signupEntryPath();
}

/**
 * /welcome acts on a "leave" decision: the flow is over, and the visitor goes to the page it kept, exactly as kept
 * (its query and hash with it: the Draft Kit's return marker rides there), in place of /welcome in the history.
 */
export function leaveWelcome(flow: SignupFlow | null, navigate: (to: string, options: { replace: true }) => void): void {
  const next = flow?.next ?? "/";
  clearFlow();
  navigate(next, { replace: true });
}

/**
 * The sign-in code this browser asked for last. Every new code cancels the one before it, so a member who went to
 * their inbox and came back to an empty email box, typed their address again and sent a fresh code, then typed the
 * code they were holding, was refused every time (a paying member, Nov 26 2026: five codes, four refusals, and "it
 * asks for my e-mail" again each time). Remembered here, both sign-ins (the sign-up page and the popup) reopen on
 * the code box instead, and a second send for the same address inside `CODE_RESEND_ASK_MS` asks first.
 */
export interface SentCode {
  email: string;
  /** When it was sent, epoch ms. */
  at: number;
}

const SENT_CODE_KEY = "fr_code_sent";
/** How long a sent code reopens the code box: comfortably past a slow inbox. */
export const SENT_CODE_REMEMBER_MS = 15 * 60_000;
/** A second code for the same address this soon is sent only when asked for in so many words. */
export const CODE_RESEND_ASK_MS = 5 * 60_000;

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function rememberSentCode(email: string, now: number = Date.now()): void {
  try {
    storage("local")?.setItem(SENT_CODE_KEY, JSON.stringify({ email: email.trim(), at: now }));
  } catch {
    /* storage blocked */
  }
}

/** The code still worth typing, or null when none was sent lately. */
export function sentCode(now: number = Date.now()): SentCode | null {
  try {
    const raw = storage("local")?.getItem(SENT_CODE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<SentCode>;
    if (typeof v.email !== "string" || typeof v.at !== "number" || !emailLooksValid(v.email)) return null;
    if (now - v.at > SENT_CODE_REMEMBER_MS || v.at > now + CLOCK_SKEW_MS) return null;
    return { email: v.email, at: v.at };
  } catch {
    return null;
  }
}

/** Signed in, or chose another address: the code box no longer reopens. */
export function forgetSentCode(): void {
  try {
    storage("local")?.removeItem(SENT_CODE_KEY);
  } catch {
    /* storage blocked */
  }
}

/** The code just sent to this same address, when sending another would cancel it before it is used. */
export function codeSentRecently(email: string, now: number = Date.now()): SentCode | null {
  const sent = sentCode(now);
  return sent && sameEmail(sent.email, email) && now - sent.at < CODE_RESEND_ASK_MS ? sent : null;
}

/**
 * What the code box says when a code is refused. Supabase's own words ("Token has expired or is invalid") give no
 * way out; nearly always the code is from an earlier email, so say that. Any other message is short and accurate
 * ("Email rate limit exceeded") and passes through.
 */
export function codeErrorMessage(raw: string): string {
  return /expired|invalid|otp/i.test(raw)
    ? "That code didn't work. Use the code from your newest email: each new code replaces the one before it. Or send a new code."
    : raw;
}

/** "8:40 AM": when a code went out, in the visitor's own clock. */
export function sentAtLabel(at: number): string {
  return new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** A plausible email address, the same test the sign-in popup uses. */
export function emailLooksValid(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
