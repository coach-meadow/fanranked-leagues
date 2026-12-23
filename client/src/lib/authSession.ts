/**
 * The Supabase session, held once for the whole app.
 *
 * useAuth() used to keep the session in component state, so each of the ~6
 * hooks mounted on a page ran its own getSession(), its own PKCE code exchange
 * and its own onAuthStateChange listener. Every listener's INITIAL_SESSION
 * invalidated /api/auth/user and /api/billing/status, which cancelled and
 * refired the in-flight request once per mounted hook. Here there is one
 * listener, and queries are invalidated only when the identity changes.
 */
import type { Session } from "@supabase/auth-js";
import type { Query, QueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { getActivityToken } from "@/lib/discordActivity";
import { clearViewAs } from "@/lib/adminViewAs";
import { clearAllLeagueViewAs } from "@/lib/leagueViewAs";
import { AUTH_USER_KEY, BILLING_STATUS_KEY, anyUnauthedRequest, billingNeedsRefetch, identityChange, lastBillingFetchAuthed } from "@/lib/authBillingCache";

export interface AuthSnapshot {
  session: Session | null;
  /** True until the first session answer (or the 5 s timeout). */
  loading: boolean;
  activityToken: string | null;
}

const SERVER_SNAPSHOT: AuthSnapshot = { session: null, loading: true, activityToken: null };
let snapshot: AuthSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();
const clients = new Set<QueryClient>();
/** undefined until the session first resolves; then the user id or null. */
let identity: string | null | undefined;
let started = false;

function emit(next: Partial<AuthSnapshot>) {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((l) => l());
}

/**
 * Where the request token lives (lib/queryClient.ts registers it). Set before a
 * sign-in or sign-out refetch so those requests carry the new identity.
 */
let setRequestToken: (token: string | null) => void = () => {};
export function registerRequestTokenSink(sink: (token: string | null) => void): void {
  setRequestToken = sink;
}

/** Mark billing stale in every registered client. */
export function invalidateBilling(): void {
  clients.forEach((qc) => {
    qc.invalidateQueries({ queryKey: [...BILLING_STATUS_KEY] });
  });
}

/** Record a session answer. Called by the listener, the initial read, the code exchange and logout. */
export function applySession(session: Session | null): void {
  const prev = identity;
  const next = session?.user?.id ?? null;
  identity = next;
  const wasLoading = snapshot.loading;
  const changed = snapshot.session?.access_token !== session?.access_token || wasLoading;
  if (changed) emit({ session, loading: false });
  // Capacitor shell hook (client/src/lib/nativePush.ts): no listeners on the plain website.
  if (wasLoading || prev !== next) {
    try { window.dispatchEvent(new CustomEvent("fr:auth", { detail: { authed: !!session } })); } catch { /* SSR */ }
  }
  const change = identityChange(prev, next, anyUnauthedRequest());
  if (change === "signedIn") {
    setRequestToken(session?.access_token ?? null);
    refetchForNewUser();
  } else if (change === "signedOut") {
    setRequestToken(null);
    forgetUser();
  } else if (billingNeedsRefetch(prev, next, lastBillingFetchAuthed())) {
    // Re-resolve ad-free status when the first answer disagrees with how billing already went out.
    invalidateBilling();
  }
}

/** The /api/auth/user entry is keyed by identity, so the new one fetches on its own; leave it out. */
const notAuthUser = (q: Query) => q.queryKey[0] !== AUTH_USER_KEY;

/**
 * A user arrived (an in-page email-code sign-in, an account switch, or a slow
 * restore after requests went out bare). staleTime is Infinity, so without this
 * a page that loaded signed out keeps its signed-out answers. One invalidation
 * covers billing too, so billing is not invalidated twice (a second
 * invalidation cancels and refires the first request).
 */
function refetchForNewUser(): void {
  clients.forEach((qc) => {
    void qc.invalidateQueries({ predicate: notAuthUser });
  });
}

/**
 * A user left. Their data must not keep rendering: unmounted entries are
 * dropped, mounted ones go back to empty and refetch signed out (resetting
 * notifies their components; removing would not). Admin view-as is the
 * departing user's mode, so it ends too.
 */
function forgetUser(): void {
  clearViewAs();
  clearAllLeagueViewAs();
  clients.forEach((qc) => {
    qc.removeQueries({ queryKey: [AUTH_USER_KEY] });
    qc.removeQueries({ type: "inactive" });
    void qc.resetQueries({ type: "active", predicate: notAuthUser });
  });
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  emit({ activityToken: getActivityToken() });

  // Handle PKCE OAuth callback: exchange code for session (once, not once per hook).
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code");
  if (code) {
    supabase.auth.exchangeCodeForSession(code).then(({ data, error }) => {
      if (error) {
        console.error("[AUTH] Code exchange failed:", error.message);
        if (snapshot.loading) applySession(null);
        return;
      }
      applySession(data.session);
      // Clean up ONLY the auth params: deep-link params riding along on
      // the redirect (e.g. /connections?connect=yahoo) must survive so
      // the destination page can act on them after sign-in.
      const cleaned = new URLSearchParams(window.location.search);
      for (const p of ["code", "state", "error", "error_description"]) cleaned.delete(p);
      const qs = cleaned.toString();
      window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    });
  } else {
    // Race getSession against a timeout so an unreachable Supabase
    // (e.g. ERR_SSL_PROTOCOL_ERROR) doesn't block the page forever.
    const sessionPromise = supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (error) {
        console.warn("[AUTH] getSession failed:", error.message);
        return null;
      }
      return session;
    });
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
    Promise.race([sessionPromise, timeoutPromise]).then((session) => {
      // The listener may already have answered with the real session; a late
      // timeout must not sign the visitor out.
      if (session || snapshot.loading) applySession(session);
    });
  }

  supabase.auth.onAuthStateChange((_event, session) => applySession(session));

  // The Discord Activity page sets its token after the SDK handshake; the new
  // token is part of the auth/user key, so re-rendering refetches the user.
  window.addEventListener("fr:activity-token", () => emit({ activityToken: getActivityToken() }));
}

export function subscribeAuth(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getAuthSnapshot = (): AuthSnapshot => snapshot;
export const getServerAuthSnapshot = (): AuthSnapshot => SERVER_SNAPSHOT;

/** Query clients to invalidate on identity changes (the app has one; tests may make more). */
export function registerAuthQueryClient(qc: QueryClient): () => void {
  clients.add(qc);
  return () => { clients.delete(qc); };
}
