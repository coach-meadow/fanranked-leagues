import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { noteDbHeader } from "./dbOutage";
import { supabase } from "./supabase";
import { apiPath, getActivityToken } from "@/lib/discordActivity";
import { getViewAs } from "./adminViewAs";
import { sampleUrl, sampleWriteBlocked, SAMPLE_WRITE_MESSAGE } from "./sampleMode";
import { trackSampleNudge } from "./analytics";
import { actingTeamHeaders, clearActingTeamFor } from "./actingTeam";
import { takeEarlyResponse } from "./leagueBoot";
import { viewAsHeaders, viewOnlyWriteMessage } from "./leagueViewAs";
import { errMsg, errStatus } from "./errMsg";
import { toast } from "@/hooks/use-toast";
import { noteRequestAuth } from "./authBillingCache";
import { registerRequestTokenSink } from "./authSession";
import { previousPageHref } from "./previousPage";

/**
 * Per-league headers for a hosted request: the admin's league view-as when it is on
 * for this league (lib/leagueViewAs.ts), else the acting team. A view-as request never
 * names an acting team: the admin stands in the seat the server picks.
 */
export function leagueHeaders(url: string): Record<string, string> {
  const va = viewAsHeaders(url);
  return va["x-fr-view-as"] ? va : actingTeamHeaders(url);
}

/** Error thrown when an API response is not ok. Carries the request id so the
 *  UI can show it and the user can quote it when reporting issues. The server
 *  emits X-Request-Id on every response and also includes `requestId` in the
 *  error JSON body (see server/index.ts error middleware). */
export class ApiError extends Error {
  readonly status: number;
  readonly requestId: string | null;
  readonly bodyText: string;
  constructor(status: number, requestId: string | null, bodyText: string) {
    const preview = bodyText.length > 200 ? `${bodyText.slice(0, 200)}…` : bodyText;
    super(`${status}: ${preview}`);
    this.name = "ApiError";
    this.status = status;
    this.requestId = requestId;
    this.bodyText = bodyText;
  }
}

/**
 * Throws ApiError for a non-2xx response (also used by lib/publicJson.ts). Every response passes here, so it also
 * reads the server's database-outage header for the outage banner (lib/dbOutage.ts).
 */
export async function throwIfResNotOk(res: Response) {
  noteDbHeader(res);
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    // Prefer the id from the body (authoritative for the request Express handled)
    // over the header, falling back to the header if the body isn't JSON.
    let requestId: string | null = res.headers.get("X-Request-Id");
    try {
      const parsed = JSON.parse(text) as { requestId?: string };
      if (typeof parsed.requestId === "string" && parsed.requestId.length > 0) {
        requestId = parsed.requestId;
      }
    } catch {
      // non-JSON body — keep header value
    }
    throw new ApiError(res.status, requestId, text);
  }
}

/**
 * Auth token cache.
 *
 * Previously every request (and every React Query fetch) awaited
 * `supabase.auth.getSession()`. auth-js serializes getSession() through a
 * `navigator.locks` mutex; a single user action here fans out into a burst of
 * concurrent auth-gated requests (e.g. after a vote: matchup refetch +
 * player-ratings/vote-stats invalidations in the popup and Header + the
 * Header's interval stats poll). On mobile WebKit that lock contention can
 * stall a getSession() call, and because every subsequent request awaited it,
 * one stuck lock froze all further requests — the user could cast one vote and
 * then nothing worked. We instead keep the access token in a module variable,
 * fed by onAuthStateChange (which fires INITIAL_SESSION, SIGNED_IN,
 * TOKEN_REFRESHED, SIGNED_OUT), so the request path never contends on the lock.
 */
let cachedAccessToken: string | null = null;

// Seed the cache once. onAuthStateChange emits INITIAL_SESSION right after
// subscribing with the persisted session, and again on every refresh/sign
// in/out, keeping the token current (including auto-refresh) without any
// per-request lock acquisition.
let authReady: Promise<void> = (async () => {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    cachedAccessToken = session?.access_token ?? null;
  } catch {
    // Auth unavailable (e.g., Googlebot rendering environment) — proceed without auth
  }
})();

supabase.auth.onAuthStateChange((_event, session) => {
  cachedAccessToken = session?.access_token ?? null;
});

// The session store sets the token itself before it refetches the page for a
// new identity (lib/authSession.ts): sign-out refetches signed out before
// supabase.auth.signOut() resolves and fires SIGNED_OUT, and a sign-in must not
// depend on which onAuthStateChange listener Supabase calls first.
registerRequestTokenSink((token) => { cachedAccessToken = token; });

/**
 * A 401 with a token in hand means the cached token went stale (auth-js refreshes
 * on its own timer, and a backgrounded tab can miss it). Refresh once, briefly,
 * and let the caller retry. Returns true when a different token is now cached.
 * Seen Sep 3 2026 on the SCV league: reads recovered, writes toasted Unauthorized.
 */
async function refreshCachedToken(): Promise<boolean> {
  const before = cachedAccessToken;
  if (!before) return false;
  try {
    const { data } = await Promise.race([
      supabase.auth.refreshSession(),
      new Promise<{ data: { session: null } }>((resolve) => setTimeout(() => resolve({ data: { session: null } }), 4000)),
    ]);
    if (data.session?.access_token) cachedAccessToken = data.session.access_token;
  } catch {
    // keep whatever we have
  }
  return cachedAccessToken !== before;
}

export async function getAuthHeaders(): Promise<Record<string, string>> {
  // Wait for the initial session resolution only, and only briefly — a stalled
  // auth lock must never block requests (especially votes) indefinitely.
  if (authReady) {
    try {
      await Promise.race([
        authReady,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // ignore — fall through with whatever token we have (possibly none)
    }
    authReady = null as unknown as Promise<void>;
  }
  // Inside a Discord Activity the signed activity token stands in for the Supabase session.
  const activity = getActivityToken();
  const headers: Record<string, string> = activity
    ? { Authorization: `Bearer ${activity}` }
    : cachedAccessToken
    ? { Authorization: `Bearer ${cachedAccessToken}` }
    : {};
  // Lets the session store tell a returning visitor's restore from a real sign-in (lib/authBillingCache.ts).
  noteRequestAuth(!!headers.Authorization);
  // Admin support mode: the server honors this only for verified admins, only
  // on reads, and never on /api/admin/* (see server/auth/middleware.ts).
  const viewAs = getViewAs();
  if (viewAs) headers["X-Admin-View-As"] = viewAs.id;
  return headers;
}

// POST-shaped READS: endpoints that take a request body but compute rather
// than mutate. Allowed through the view-as guard so pages that price or
// evaluate (player values, the League Hub roster overlay) render for the
// impersonated user instead of silently degrading. Add here only endpoints
// with no server-side writes.
const VIEW_AS_READONLY_POSTS = ["/api/projections/player-values"];

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  // Admin view-as is read-only: writes would act as the ADMIN and fail the
  // target's ownership checks with confusing errors ("League not found").
  // Fail fast with a clear message instead — except /api/admin/* (which the
  // server never impersonates, mirroring server/auth/middleware.ts) and the
  // compute-only POSTs above.
  if (
    method !== "GET" && method !== "HEAD" && getViewAs() &&
    !url.startsWith("/api/admin") &&
    !VIEW_AS_READONLY_POSTS.some((p) => url.startsWith(p))
  ) {
    throw new Error("View-as is read-only. Exit view-as mode (banner below) to make changes.");
  }
  // Admin league view-as: viewing as a manager is read-only; the server refuses too.
  const viewOnly = viewOnlyWriteMessage(url, method);
  if (viewOnly) throw new Error(viewOnly);
  // Sample league: nothing inside it can be changed by a visitor; say so before the request leaves.
  if (method !== "GET" && method !== "HEAD" && sampleWriteBlocked(url)) {
    trackSampleNudge(url);
    throw new Error(SAMPLE_WRITE_MESSAGE);
  }
  const send = async () => fetch(apiPath(sampleUrl(url)), {
    method,
    headers: {
      ...(await getAuthHeaders()),
      // Multiple teams per manager: the team this league's requests act for; or the admin's view-as.
      ...leagueHeaders(url),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  let res = await send();
  if (res.status === 401 && (await refreshCachedToken())) res = await send();
  if (await staleActingTeam(res, url)) res = await send();

  await throwIfResNotOk(res);
  return res;
}

/**
 * A 403 acting_team_not_yours means the remembered team is no longer the caller's
 * (the seat was opened or reassigned). Forget it and let the caller retry once
 * as the first team.
 */
async function staleActingTeam(res: Response, url: string): Promise<boolean> {
  if (res.status !== 403 || !actingTeamHeaders(url)["x-franchise-id"]) return false;
  try { const body = await res.clone().json(); if (body?.code !== "acting_team_not_yours") return false; } catch { return false; }
  return clearActingTeamFor(url);
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const url = typeof queryKey[0] === 'string' ? queryKey[0] : queryKey.join("/");
    const authHeaders = await getAuthHeaders();
    // The site-wide Referrer-Policy: no-referrer strips the Referer header on
    // every request, which left article_views.referrer empty. For the article
    // fetch (the request the server counts as a view), pass what the page can
    // see: the off-site referrer and the current URL with its utm_* params.
    // encodeURI keeps the header values ASCII-clean; fetch throws otherwise.
    const viewHeaders: Record<string, string> = {};
    if (/^\/api\/blog\/[^/?]+$/.test(url)) {
      if (document.referrer) viewHeaders["x-doc-referrer"] = encodeURI(document.referrer).slice(0, 2000);
      viewHeaders["x-page-url"] = encodeURI(window.location.href).slice(0, 2000);
      // The in-app page before this one, so a click from another article
      // credits that article (document.referrer never changes in the SPA).
      const prev = previousPageHref();
      if (prev) viewHeaders["x-prev-page"] = encodeURI(prev).slice(0, 2000);
    }
    const firstUrl = apiPath(sampleUrl(url));
    const firstHeaders = { ...authHeaders, ...viewHeaders, ...leagueHeaders(url) };
    // League pages: adopt the identical request the early loader already started (lib/leagueBoot.ts).
    const early = takeEarlyResponse(firstUrl, firstHeaders);
    let res = (early && (await early)) || (await fetch(firstUrl, { headers: firstHeaders }));
    if (res.status === 401 && (await refreshCachedToken())) {
      res = await fetch(apiPath(sampleUrl(url)), { headers: { ...(await getAuthHeaders()), ...viewHeaders, ...leagueHeaders(url) } });
    }
    if (await staleActingTeam(res, url)) {
      res = await fetch(apiPath(sampleUrl(url)), { headers: { ...(await getAuthHeaders()), ...viewHeaders, ...viewAsHeaders(url) } });
    }

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

/**
 * A failure worth one more try: the request never got an answer (fetch threw a
 * network TypeError) or the server answered 5xx. A 4xx is a real answer (signed
 * out, not allowed, not found, conflict, rate limited) and fails at once.
 */
export function isTransientError(error: unknown): boolean {
  const status = errStatus(error);
  if (status !== null) return status >= 500 && status <= 599;
  return error instanceof TypeError && /fetch|network|load failed/i.test(error.message);
}

/** Queries retry once, and only for a transient failure. */
export function retryTransientOnce(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && isTransientError(error);
}

/**
 * The toast a failed write shows when the mutation has no onError of its own.
 * A mutation-level onError replaces this default (TanStack merges the defaults
 * under the mutation's options), so pages that already explain a failure do
 * not toast twice. Callers that handle the error themselves through
 * mutateAsync or an inline message set `meta: { toastOnError: false }`.
 */
export function toastMutationError(
  error: unknown,
  _variables: unknown,
  _onMutateResult: unknown,
  context?: { meta?: Record<string, unknown> },
): void {
  if (context?.meta?.toastOnError === false) return;
  toast({ title: "That did not go through", description: errMsg(error), variant: "destructive" });
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: retryTransientOnce,
    },
    mutations: {
      retry: false,
      onError: toastMutationError,
    },
  },
});
