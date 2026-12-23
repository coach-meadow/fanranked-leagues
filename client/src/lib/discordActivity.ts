/**
 * Running inside a Discord Activity (integration phase 4, Sep 22 2026).
 * Discord opens the site in an iframe at <clientId>.discordsays.com and
 * proxies requests to www.fanranked.com. Two things change in that world:
 * every API call goes through the /.proxy/ prefix, and the member is signed
 * in with a short-lived activity token minted from their linked Discord
 * identity instead of a Supabase session. Everything else is the same app.
 */

const KEY = "fr.activity.token";
let token: string | null = null;

export function inDiscordActivity(): boolean {
  return typeof window !== "undefined" && /\.discordsays\.com$/.test(window.location.hostname);
}

/** API paths need the proxy prefix inside the iframe; anywhere else they are untouched. */
export function apiPath(url: string): string {
  if (!inDiscordActivity()) return url;
  return url.startsWith("/api/") ? `/.proxy${url}` : url;
}

export function getActivityToken(): string | null {
  if (token) return token;
  if (!inDiscordActivity()) return null;
  try { token = sessionStorage.getItem(KEY); } catch { token = null; }
  return token;
}

export function setActivityToken(next: string | null): void {
  token = next;
  try { if (next) sessionStorage.setItem(KEY, next); else sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
  try { window.dispatchEvent(new CustomEvent("fr:activity-token", { detail: { token: next } })); } catch { /* SSR */ }
}
