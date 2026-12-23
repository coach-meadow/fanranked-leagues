/**
 * Where an OAuth round trip may send the browser back to: a same-site path
 * only (no scheme, no host, no protocol-relative "//"). Anything else gets
 * the caller's fallback. Shared by the Discord and Notion account links.
 */
export function sameSitePath(r: unknown, fallback: string): string {
  return typeof r === "string" && /^\/(?!\/)[\w\-./?=&%#]*$/.test(r) ? r : fallback;
}
