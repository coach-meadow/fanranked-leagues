/**
 * A league on display (`visibility = "sample"`): anyone reads it as a viewer who stands in one of its teams and changes
 * nothing. This says which league and which user id those are. The gate that turns a request into a viewer's is the
 * site's own (FanRanked's is sample.ts); a site without one never makes a viewer.
 */
export const VIEWER_ID = "sample-viewer";

export const isSample = (league: { visibility?: string | null } | null | undefined) => league?.visibility === "sample";
export const isViewerId = (userId: string | null | undefined) => !!userId && (userId === VIEWER_ID || userId.startsWith(`${VIEWER_ID}:`));
/** The franchise a viewer is standing in, from `sample-viewer:<franchiseId>`. */
export const viewerSeatId = (userId: string | null | undefined) => (userId && userId.startsWith(`${VIEWER_ID}:`) ? userId.slice(VIEWER_ID.length + 1) : null);
/**
 * `mine` for a viewer: the ?as seat, else the sample league's first team (franchises in membership's order, by draft
 * position). The website's sample page has always opened on that first team and sent it as ?as from then on; the app
 * names no seat, so a read without one stands in the same team. A seat the league lacks is no team,
 * and anyone who is not a viewer, or a league that is not a sample, gets nothing here.
 */
export function viewerSeat<F extends { id: string }>(userId: string | null | undefined, franchises: F[], league: { visibility?: string | null } | null | undefined): F | null {
  if (!isViewerId(userId)) return null;
  const id = viewerSeatId(userId);
  if (id) return franchises.find((f) => f.id === id) ?? null;
  return isSample(league) ? franchises[0] ?? null : null;
}

/** Where a viewer request keeps the signed-in person behind it. Set by the site's gate, never from the request. */
const VISITOR = Symbol("sampleVisitor");

/** Before the gate stands a request in as the viewer: remember who signed in, if anyone did. */
export function keepVisitor(req: any): void {
  const id = req.user?.id;
  if (typeof id === "string" && id && !isViewerId(id)) req[VISITOR] = id;
}

/**
 * The signed-in person behind a sample viewer request, else null (signed out, or not a viewer request): whose blocks
 * hide lines from the read, and who a Report or Block from it counts as.
 */
export const sampleVisitorId = (req: unknown): string | null => {
  const id = (req as Record<symbol, unknown> | null | undefined)?.[VISITOR];
  return typeof id === "string" ? id : null;
};
