/**
 * Is the database answering right now, as far as this process knows?
 *
 * Why: Postgres crashed for nine minutes (18:09-18:18 UTC) and every page that reads it failed after a
 * 10-second connect timeout, sign-in included, with nothing on screen saying why. This flag lets the API
 * say so (`X-FanRanked-Db: down`, read by the site's outage banner) and lets public reads answer from
 * their last good copy at once (server/lib/lastGood.ts) instead of queueing for a pool that cannot connect.
 *
 * Fed by one place: `pingDb` in server/db.ts, which both /healthz and the watchdog (every 30 s) call.
 * Any failed ping marks it down, a saturated pool included: a ping that waits five seconds behind
 * queued queries means visitors are waiting too. The next good ping clears it.
 */

let downSince: number | null = null;

/** A ping failed. Keeps the first failure's time while the outage lasts. */
export function markDbDown(now: number = Date.now()): void {
  if (downSince == null) downSince = now;
}

/** A ping answered. */
export function markDbUp(): void {
  downSince = null;
}

/** True while the last ping failed. */
export function dbIsDown(): boolean {
  return downSince != null;
}

/** When the current outage was first seen (ms), or null while the database answers. */
export function dbDownSince(): number | null {
  return downSince;
}
