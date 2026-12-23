import { siteName } from "../../../league-site/identity";
/**
 * The site's view of a database outage.
 *
 * The server marks every API answer `X-FanRanked-Db: down` while its database ping fails, and answers public
 * reads from their last good copy (server/lib/lastGood.ts). Any response this site reads through
 * lib/queryClient.ts passes here; the first one so marked turns the outage on, the OutageBanner shows, and it
 * checks /healthz until the database answers again.
 */
import { useSyncExternalStore } from "react";

const DB_HEADER = "X-FanRanked-Db";

/** What a failed sign-in says while the database (or Supabase's sign-in, which runs on it) is down. */
export const SIGN_IN_OUTAGE_MESSAGE =
  `Signing in isn't working right now because ${siteName()} is having trouble reaching its database. Your account is fine. Try again in a few minutes.`;

let down = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (down === next) return;
  down = next;
  for (const l of listeners) l();
}

/** Read one API response's outage header. Never throws. */
export function noteDbHeader(res: Pick<Response, "headers"> | null | undefined): void {
  try {
    if (res?.headers?.get(DB_HEADER) === "down") set(true);
  } catch {
    // a response without readable headers says nothing
  }
}

/** Whether the site currently believes the database is down. */
export function dbOutageActive(): boolean {
  return down;
}

/** Test hook and the banner's all-clear. */
export function clearDbOutage(): void {
  set(false);
}

/** Ask /healthz once. True when the database answers; sets the outage either way. */
export async function checkDbHealth(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await fetchImpl("/healthz", { cache: "no-store" });
    const body = (await r.json()) as { db?: string };
    const ok = body?.db === "ok";
    set(!ok);
    return ok;
  } catch {
    // The site itself did not answer: not a database outage this banner can speak to.
    return true;
  }
}

/**
 * The words for a failed sign-in. A Supabase auth error that is a server failure (5xx) or never got an answer
 * (`AuthRetryableFetchError`, status 0) means the sign-in service is down, which on Dec 12 2026 was the database
 * under it; anything else (a bad code, a rate limit) keeps its own words.
 */
export function signInFailureText(error: { message?: string; status?: number; name?: string } | null | undefined): string {
  const status = typeof error?.status === "number" ? error.status : null;
  const unreachable = error?.name === "AuthRetryableFetchError" || status === 0 || (status != null && status >= 500);
  return unreachable ? SIGN_IN_OUTAGE_MESSAGE : String(error?.message ?? "Sign in failed.");
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** React: re-renders when the outage starts or ends. */
export function useDbOutage(): boolean {
  return useSyncExternalStore(subscribe, dbOutageActive, () => false);
}
