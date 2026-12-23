/**
 * Cache-Control values for public, caller-independent API reads (perf S2, S6,
 * S7). Cloudflare honours origin Cache-Control on public GETs once the
 * dashboard Cache Rule is on, so `s-maxage` here is how long the edge serves
 * a copy without asking us. Send one of these ONLY when the body is identical
 * for anonymous, signed-in, Pro and admin callers and depends on nothing but
 * the URL; anything that reads req.user stays `private, no-store`.
 *
 * Every endpoint that sends one is listed in the perf/server-caching PR body
 * (the list the Cloudflare rule is built from). Add new ones there too.
 */

/** Feeds and counters a minute or five of staleness never hurts. */
export const PUBLIC_API_CACHE = "public, max-age=60, s-maxage=300, stale-while-revalidate=600";

/**
 * Editorial reads (the staff board, blog list and articles): a publish or an
 * article save must show within about a minute, so the edge keeps a copy no
 * longer than the browser does. The in-process cache is cleared on the same
 * save, so the next edge revalidation gets the new body.
 */
export const PUBLIC_EDITORIAL_CACHE = "public, max-age=60, s-maxage=60, stale-while-revalidate=600";

/** Hosted league listings (seat counts may be up to a minute stale). */
export const PUBLIC_LISTING_CACHE = "public, max-age=30, s-maxage=60, stale-while-revalidate=120";

/** Live public counts that must stay fresh, such as the football rooms' forming seats (spec 10.5: 15 seconds). */
export const PUBLIC_LIVE_COUNT_CACHE = "public, max-age=15, s-maxage=15";

/** Anything that varies by caller. */
export const PRIVATE_NO_STORE = "private, no-store";

/**
 * A caller-dependent read with a version ETag (the League History parts): the
 * browser keeps the body but asks every time, and a 304 costs one probe.
 */
export const PRIVATE_REVALIDATE = "private, no-cache";
