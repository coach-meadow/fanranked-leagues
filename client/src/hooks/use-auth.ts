import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import type { User } from "@shared/models/auth";
import { supabase } from "@/lib/supabase";
import { signInWithApple } from "@/lib/appleSignIn";
import { trackSignUp } from "@/lib/analytics";
import { setAdMember } from "@/lib/sitePixels";
import { apiPath } from "@/lib/discordActivity";
import { AUTH_BILLING_STALE_MS, authUserKey } from "@/lib/authBillingCache";
import { applySession, getAuthSnapshot, getServerAuthSnapshot, registerAuthQueryClient, subscribeAuth } from "@/lib/authSession";
import { forgetSentCode, isNewAccount, rememberSignInMethod } from "@/lib/signupFlow";
import { SIGN_IN_OUTAGE_MESSAGE, checkDbHealth, signInFailureText } from "@/lib/dbOutage";

/**
 * A Supabase email sign-in error as the Error the sign-in screens show. When Supabase's sign-in service fails
 * it says so in plain words, not "Database error saving new user",
 * and asks /healthz so the outage banner shows too.
 */
function signInError(error: { message?: string; status?: number; name?: string }): Error {
  const text = signInFailureText(error);
  if (text === SIGN_IN_OUTAGE_MESSAGE) void checkDbHealth();
  return new Error(text);
}

async function fetchUser(token: string | null | undefined): Promise<User | null> {
  if (!token) return null;

  const response = await fetch(apiPath("/api/auth/user"), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`${response.status}: ${response.statusText}`);

  return response.json();
}

/**
 * Start Google's sign-in; Supabase brings the visitor back to `redirectTo`. Any page on the site works: the
 * Supabase redirect allowlist covers https://www.fanranked.com/** (if it ever does not, Supabase falls back to the
 * Site URL, the home page).
 */
export async function signInWithGoogle(redirectTo: string): Promise<void> {
  await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
}

export function useAuth() {
  const queryClient = useQueryClient();
  // One session for the whole app (lib/authSession.ts): every useAuth() on the
  // page reads the same store, so there is one Supabase listener and one
  // /api/auth/user request instead of one per mounted hook.
  const { session, loading: sessionLoading, activityToken } = useSyncExternalStore(subscribeAuth, getAuthSnapshot, getServerAuthSnapshot);
  useEffect(() => registerAuthQueryClient(queryClient), [queryClient]);

  // Inside a Discord Activity the signed activity token is the session (phase 4).
  const token = activityToken ?? session?.access_token ?? null;
  // Keyed by identity, not the access token, so the hourly token refresh does not refetch the user.
  const identity = activityToken ?? session?.user?.id ?? null;
  const { data: user, isLoading: userLoading } = useQuery<User | null>({
    queryKey: authUserKey(identity),
    queryFn: () => fetchUser(token),
    enabled: !sessionLoading || !!activityToken,
    retry: false,
    staleTime: AUTH_BILLING_STALE_MS,
    // Ad iframes churn window focus during load; the react-query default of
    // refetch-on-focus refired this on every churn (observed 3x per page load).
    // The session store invalidates on real auth changes, so focus refetching adds nothing.
    refetchOnWindowFocus: false,
  });

  // How this browser last signed in, for the sign-in page's "Last Used" note (lib/signupFlow.ts).
  const provider = session?.user?.app_metadata?.provider;
  useEffect(() => rememberSignInMethod(provider), [provider]);
  // Signed in, by the code or any other way: the sign-in code waiting in this browser is done with.
  const sessionUserId = session?.user?.id ?? null;
  useEffect(() => { if (sessionUserId) forgetSentCode(); }, [sessionUserId]);

  // The ad pixels key a member's first-league conversion by their id (lib/adPixels.ts).
  const userId = user?.id ?? null;
  useEffect(() => setAdMember(userId), [userId]);

  // GA4 `sign_up` (registered as a key event): fires ONCE when a freshly
  // created account first loads on this device. "Fresh" = the users row was
  // created within the last 30 min (isNewAccount) — the OAuth round-trip and auth upsert
  // happen seconds before this query resolves, so the window is generous
  // without ever re-firing for returning sign-ins. localStorage dedupes
  // across the hook's many simultaneous mounts and later sessions.
  useEffect(() => {
    if (!user?.id || !isNewAccount(user.createdAt)) return;
    try {
      const key = "fr_signup_tracked";
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, user.id);
    } catch {
      return; // storage blocked: skip rather than risk double-counting
    }
    // "email" for magic-link signups, "google" or "apple" for OAuth.
    trackSignUp(session?.user?.app_metadata?.provider ?? "google", user.id);
  }, [user, session]);

  // Return to the page (and query) the user was on, not the homepage.
  const login = () => signInWithGoogle(window.location.href);

  /** Sign in with Apple, back to the same page as Google (lib/appleSignIn.ts; shown only when the server turns it on). */
  const loginWithApple = () => signInWithApple(window.location.href);

  /**
   * Passwordless email sign-in, step 1: send the one-time code.
   *
   * Exists because Google-only auth measurably loses people — a fifth of
   * subscriptions route around sign-in via guest checkout, and one member
   * (att.net) paid without ever completing the Google claim (Aug 2026).
   * Also the only sign-in that works inside Instagram/X webviews, where
   * Google OAuth breaks.
   */
  const loginWithEmail = async (email: string) => {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.href },
    });
    if (error) throw signInError(error);
  };

  /**
   * Step 2: redeem the code from the email (this project issues 8-digit codes).
   *
   * The code path is primary ON PURPOSE: this client uses PKCE, so the
   * email's magic LINK only works when opened in the same browser that
   * requested it — requesting on a laptop and tapping the link on a phone
   * fails. verifyOtp is browser-independent, so the code always works.
   */
  const verifyEmailCode = async (email: string, token: string) => {
    const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
    if (error) throw signInError(error);
  };

  const logout = async () => {
    // Identity goes to null here, before the network round trip: the session
    // store drops the request token and this user's cached data, ends admin
    // view-as, and refetches the page signed out (lib/authSession.ts), so ads
    // and signed-out states return immediately.
    applySession(null);
    await supabase.auth.signOut().catch(() => {});
  };

  return {
    user: user ?? null,
    session,
    isLoading: sessionLoading || userLoading,
    isAuthenticated: !!user,
    login,
    loginWithApple,
    loginWithEmail,
    verifyEmailCode,
    logout,
  };
}
