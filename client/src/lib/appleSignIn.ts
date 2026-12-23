/**
 * Sign in with Apple on the website (Nov 2026), next to Google and the email code.
 *
 * It goes through Supabase exactly as Google does: signInWithOAuth sends the visitor to Apple, Apple returns to
 * Supabase's callback, and Supabase returns to `redirectTo` with a PKCE code that lib/authSession.ts exchanges, so the
 * post-login handling is Google's. The iPhone app signs in with Apple through Supabase too (signInWithIdToken), and
 * with the app's bundle id in the provider's Client IDs the two land on the same Supabase user, so the same FanRanked
 * account. Setup.
 *
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export const AUTH_CONFIG_KEY = "/api/auth/config";

export interface AuthConfig {
  appleSignIn: boolean;
}

/** Fetched only while a sign-in surface is open, never on page load, and kept for ten minutes. */
export function authConfigQuery(open: boolean) {
  return { queryKey: [AUTH_CONFIG_KEY], enabled: open, staleTime: 10 * 60_000 };
}

/** On only when the server says so. Loading, an error or a server without the flag all read as off. */
export function appleSignInOn(config: AuthConfig | null | undefined): boolean {
  return config?.appleSignIn === true;
}

/** Whether to show the Apple button on a sign-in surface; `open` is whether that surface is showing. */
export function useAppleSignIn(open: boolean): boolean {
  const { data } = useQuery<AuthConfig>(authConfigQuery(open));
  return appleSignInOn(data);
}

/** Start Apple's sign-in; Supabase brings the visitor back to `redirectTo`. Errors are left as Google's are. */
export async function signInWithApple(redirectTo: string): Promise<void> {
  await supabase.auth.signInWithOAuth({ provider: "apple", options: { redirectTo } });
}
