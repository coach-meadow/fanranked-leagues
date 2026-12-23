/**
 * The two switches for Sleeper baseball league sync.
 *
 * Sleeper was a football-only host here, and older Sleeper rows carry sport 'baseball' by accident (the column's
 * default, migration 0038), so the code has always ignored the column for Sleeper. Baseball needs the column to be
 * believed, which takes a data fix first (migration 0128). Hence two steps:
 *
 *  1. SLEEPER_SPORT_COLUMN_TRUSTED: From then on a Sleeper row's
 *     own sport is read (connectionSport), and admins can connect a Sleeper baseball league to test it.
 *  2. SLEEPER_BASEBALL_OPEN: launch day.
 *
 * Both are code constants on purpose, like YAHOO_SYNC_FROZEN: the server, the client and the SQL the server builds
 * must all agree, and a deploy is the switch.
 */
// On since Nov 12 2026.
export const SLEEPER_SPORT_COLUMN_TRUSTED = true;
export const SLEEPER_BASEBALL_OPEN = false;

/** Who may connect a Sleeper baseball league right now: nobody until the column can be trusted, then admins, then
 *  everyone once it opens. */
export function sleeperBaseballOn(
  viewer: { isAdmin: boolean },
  switches: { trusted: boolean; open: boolean } = { trusted: SLEEPER_SPORT_COLUMN_TRUSTED, open: SLEEPER_BASEBALL_OPEN },
): boolean {
  return switches.trusted && (switches.open || viewer.isAdmin);
}
