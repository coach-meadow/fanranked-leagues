/**
 * How many proxies stand between a visitor and the site, for Express's "trust proxy". Too few, and the site reads one
 * of its host's own addresses as every visitor, who then share one request limit; too many, and a visitor could make an
 * address up to get more tries at a password.
 *
 * Render puts three in front: Dec 28 2026, a site there was passed the visitor's address, a public one and a private one,
 * and an address the visitor made up came ahead of those three. GET /api/admin/visitor-address shows it for any host.
 */
export function proxiesInFront(vars: Record<string, string | undefined>): number | false {
  // At a plain address nothing is in front.
  if (!vars.PUBLIC_SITE_URL?.startsWith("https:")) return false;
  return vars.RENDER ? 3 : 1;
}
