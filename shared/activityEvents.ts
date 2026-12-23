/**
 * What the site reports for activity tracking: the sign-in heartbeat's area, the mock draft's events, and the
 * location the client's beacon sends. How a path becomes an area name, and what each is called in the admin, is
 * ./activityAreas.ts.
 */

export const SITE_AREA = "_site";

/** Room events the client reports to /api/activity/mock (a mock runs in the
 *  browser, so page views alone can't say whether anyone drafted). */
export const MOCK_DRAFT_EVENTS = {
  started: "mock-draft/started",
  finished: "mock-draft/finished",
} as const;
export type MockDraftEvent = keyof typeof MOCK_DRAFT_EVENTS;

/**
 * What the beacon reports for a location. The league look keeps its tab and view in the query, so those pages send
 * path + look/tab/view; every other page sends the path alone, exactly as before.
 */
export function beaconPath(path: string, search: string): string {
  const q = new URLSearchParams(search);
  if (q.get("look") !== "league") return path;
  const keep = new URLSearchParams();
  keep.set("look", "league");
  for (const k of ["tab", "view"]) {
    const v = q.get(k);
    if (v) keep.set(k, v);
  }
  return `${path}?${keep.toString()}`;
}
