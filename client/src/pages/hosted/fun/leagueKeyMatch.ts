/**
 * Matcher for cached query keys that name one league (by number or id), used by forgetLeagueCache. Pure, so a
 * test can load it without the client's query client.
 *
 * Sep 28 2026 incident: the first version built this regex from a template literal with `\?`, which a template
 * literal turns into a bare `?`, so `new RegExp` threw "nothing to repeat" after every successful create. The
 * create page caught it as "Could not create league" and managers created the same league again and again
 * (11 copies of one league in nine minutes). Built from plain strings now, with a test.
 */
export function leagueKeyMatcher(names: string[]): RegExp | null {
  const clean = names.map((n) => String(n).replace(/[^0-9a-zA-Z-]/g, "")).filter(Boolean);
  if (clean.length === 0) return null;
  // [?] rather than an escaped ?, so no escaping layer can turn it back into a bare quantifier.
  return new RegExp("/(" + clean.join("|") + ")(?:/|[?]|$)");
}
