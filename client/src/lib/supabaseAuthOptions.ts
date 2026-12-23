/**
 * Options for the browser's Supabase auth client.
 *
 * The client only ever used `supabase.auth` (OTP, OAuth, session refresh), yet
 * shipped the whole supabase-js client (Realtime, Storage, PostgREST, Functions:
 * about 170 KB) in the entry bundle. It now builds
 * the same `AuthClient` from @supabase/auth-js that supabase-js builds inside
 * `createClient`, with exactly the options supabase-js would pass, so the stored
 * session (localStorage `sb-<project ref>-auth-token`, also read by the inline
 * scripts in client/index.html and client/src/boot/earlyLeague.js), the PKCE
 * verifier and token refresh behave byte for byte as before.
 * supabaseAuthOptions.test.ts checks this against supabase-js itself.
 */
import type { GoTrueClientOptions } from "@supabase/auth-js";

export function supabaseAuthOptions(supabaseUrl: string, supabaseKey: string): GoTrueClientOptions {
  // supabase-js: validateSupabaseUrl() trims, requires http(s) and adds a trailing slash.
  const trimmed = supabaseUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) throw new Error("Invalid supabaseUrl: Must be a valid HTTP or HTTPS URL.");
  const baseUrl = new URL(trimmed.endsWith("/") ? trimmed : `${trimmed}/`);
  // Every key supabase-js passes, including the undefined ones: GoTrueClient
  // merges with Object.assign, so an explicit undefined overrides its default
  // exactly as it does under supabase-js.
  return {
    url: new URL("auth/v1", baseUrl).href,
    headers: { Authorization: `Bearer ${supabaseKey}`, apikey: `${supabaseKey}` },
    storageKey: `sb-${baseUrl.hostname.split(".")[0]}-auth-token`,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    storage: undefined,
    userStorage: undefined,
    // The one option this app sets (it was `auth: { flowType: "pkce" }`).
    flowType: "pkce",
    lock: undefined,
    debug: undefined,
    throwOnError: undefined,
    fetch: undefined,
    hasCustomAuthorizationHeader: false,
  };
}
