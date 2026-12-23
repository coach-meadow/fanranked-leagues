/**
 * Admin view-as for hosted leagues: the admin opens a league
 * as its commissioner or as one manager and sees what they see.
 *
 * State lives in sessionStorage, per league, under `fr.viewAs.<key>` for every
 * id the league is fetched under (its UUID and its seven-digit number), so it
 * is per tab and gone when the tab closes. `fr.viewAs.active` names the league
 * last opened this way, for /api/hosted URLs that do not name a league.
 *
 * Every /api/hosted request for that league carries `x-fr-view-as`
 * (`commissioner` or the franchise id) and `x-fr-view-as-league`. The server
 * honors the header only for a verified admin (server/hosted/viewAs.ts) and
 * refuses writes in manager view. `?viewAs=commissioner|<franchiseId>` on a
 * league page URL seeds the state (the admin directory links that way), and
 * `?viewAs=off` clears it; the parameter is then stripped from the address bar.
 * `&from=<path>` names the admin page to return to on Stop viewing.
 */
import { leagueKeyOf } from "./actingTeam";

export type LeagueViewAsMode = "commissioner" | "manager";
export interface LeagueViewAs {
  mode: LeagueViewAsMode;
  franchiseId: string | null;
  /** Best-known label for the banner until the server's meta names the team. */
  teamName?: string | null;
  /** The ids this league is stored under. */
  keys: string[];
}

const PREFIX = "fr.viewAs.";
const ACTIVE = `${PREFIX}active`;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Where Stop viewing goes: the admin page the league was opened from.
 *  Outside PREFIX on purpose, so it never counts as view-as being on.
 */
const RETURN = "fr.viewAsReturn";
const DEFAULT_RETURN = "/admin/leagues";

/** The page to land on after Stop viewing; reading it forgets it. The admin
 *  is not a member of most leagues, so staying on the league page only shows
 *  "you cannot view this league". */
export function takeLeagueViewAsReturn(): string {
  try {
    const v = sessionStorage.getItem(RETURN);
    sessionStorage.removeItem(RETURN);
    if (v && v.startsWith("/") && !v.startsWith("//")) return v;
  } catch { /* ignore */ }
  return DEFAULT_RETURN;
}

const listeners = new Set<() => void>();
let version = 0;
function changed() {
  version++;
  for (const l of Array.from(listeners)) { try { l(); } catch { /* a listener never breaks the rest */ } }
}
/** For useSyncExternalStore. */
export const subscribeLeagueViewAs = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const leagueViewAsVersion = () => version;

function read(key: string): LeagueViewAs | null {
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    const v = raw ? JSON.parse(raw) : null;
    if (!v || (v.mode !== "commissioner" && v.mode !== "manager")) return null;
    if (v.mode === "manager" && !UUID_RE.test(String(v.franchiseId ?? ""))) return null;
    return { mode: v.mode, franchiseId: v.franchiseId ?? null, teamName: v.teamName ?? null, keys: Array.isArray(v.keys) ? v.keys : [key] };
  } catch { return null; }
}

/** The view-as state for a league, by any id it is fetched under. */
export function getLeagueViewAs(leagueKey: string | null | undefined): LeagueViewAs | null {
  return leagueKey ? read(String(leagueKey)) : null;
}

/** The league last opened in view-as this tab, if the mode is still on. */
export function activeLeagueViewAs(): { key: string; state: LeagueViewAs } | null {
  try {
    const key = sessionStorage.getItem(ACTIVE);
    const state = key ? read(key) : null;
    return key && state ? { key, state } : null;
  } catch { return null; }
}

/** Turn view-as on for a league under every id it is fetched by. `silent` defers the notice (see seed). */
export function setLeagueViewAs(keys: (string | number | null | undefined)[], state: Omit<LeagueViewAs, "keys">, silent = false) {
  const ks = Array.from(new Set(keys.filter((k) => k != null && String(k) !== "").map(String)));
  if (!ks.length) return;
  try {
    for (const k of ks) sessionStorage.setItem(PREFIX + k, JSON.stringify({ ...state, keys: ks }));
    sessionStorage.setItem(ACTIVE, ks[0]);
  } catch { /* private window or blocked storage: the mode simply does not turn on */ }
  if (!silent) changed();
}

/** Once the league loads, store the state under its other ids too (UUID and number). */
export function aliasLeagueViewAs(fromKey: string, keys: (string | number | null | undefined)[]) {
  const cur = read(fromKey);
  if (!cur) return;
  const ks = Array.from(new Set([...cur.keys, ...keys.filter((k) => k != null && String(k) !== "").map(String)]));
  if (ks.length === cur.keys.length && ks.every((k) => read(k))) return;
  try { for (const k of ks) sessionStorage.setItem(PREFIX + k, JSON.stringify({ ...cur, keys: ks })); } catch { /* ignore */ }
}

/** Turn view-as off everywhere in this tab (every league's keys and the active pointer). Returns whether anything was on. */
export function clearAllLeagueViewAs(silent = false): boolean {
  let any = false;
  try {
    const drop: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); if (k && k.startsWith(PREFIX)) drop.push(k); }
    any = drop.length > 0;
    for (const k of drop) sessionStorage.removeItem(k);
  } catch { /* ignore */ }
  if (!silent) changed();
  return any;
}

/** Is any league in view-as this tab (the early loader and live streams stand down). */
export function anyLeagueViewAs(): boolean {
  try { for (let i = 0; i < sessionStorage.length; i++) if (sessionStorage.key(i)?.startsWith(PREFIX)) return true; } catch { /* ignore */ }
  return false;
}

/**
 * A seed made during render is not announced there (a subscriber such as the
 * banner must not update while another component renders). It waits here for
 * flushSeededLeagueViewAs(), which the league page calls from an effect.
 */
let pendingSeedAt: number | null = null;

function viewAsParam(): string | null {
  if (typeof window === "undefined") return null;
  try { return new URLSearchParams(window.location.search).get("viewAs"); } catch { return null; }
}

/**
 * Whether the address bar carries a `?viewAs=` that turns the mode on and is
 * waiting for the admin check (`off` never waits). The league page holds its
 * first request until this is false, so the request goes out in the right view.
 */
export function viewAsSeedPending(): boolean {
  const raw = viewAsParam();
  return raw != null && raw.trim() !== "" && raw.trim() !== "off";
}

/**
 * Seed the state from `?viewAs=` on a league page, then strip the parameter.
 * Safe to call during render: it writes storage and the address bar but never
 * notifies subscribers; call flushSeededLeagueViewAs() after mount.
 * Returns true when the state changed. `?viewAs=off` always clears every
 * league's view-as in this tab, including the active pointer.
 *
 * Turning the mode on is for a confirmed admin only:
 * the server ignores the header for anyone else, but the page would still block
 * that member's own writes. `isAdmin` null means the check has not answered:
 * the parameter stays put and nothing changes. False strips it and changes nothing.
 */
export function seedLeagueViewAsFromUrl(leagueKey: string, isAdmin: boolean | null): boolean {
  if (typeof window === "undefined") return false;
  let params: URLSearchParams;
  try { params = new URLSearchParams(window.location.search); } catch { return false; }
  const raw = params.get("viewAs");
  if (raw == null) return false;
  const v = raw.trim();
  const off = v === "off" || v === "";
  if (!off && isAdmin == null) return false;
  const from = params.get("from");
  params.delete("viewAs");
  params.delete("from");
  const qs = params.toString();
  try { window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`); } catch { /* ignore */ }
  if (!off && !isAdmin) return false;
  const before = read(leagueKey);
  let didChange = false;
  if (off) {
    didChange = clearAllLeagueViewAs(true);
  } else {
    const next: Omit<LeagueViewAs, "keys"> | null = v === "commissioner"
      ? { mode: "commissioner", franchiseId: null }
      : UUID_RE.test(v) ? { mode: "manager", franchiseId: v } : null;
    if (!next) return false;
    // Same-site paths only, so a crafted link cannot send Stop viewing off the site.
    if (from && from.startsWith("/") && !from.startsWith("//")) {
      try { sessionStorage.setItem(RETURN, from); } catch { /* ignore */ }
    }
    if (before && before.mode === next.mode && before.franchiseId === next.franchiseId) return false;
    setLeagueViewAs(before?.keys?.length ? before.keys : [leagueKey], next, true);
    didChange = true;
  }
  if (didChange) pendingSeedAt = Date.now();
  return didChange;
}

/**
 * Announce a seed made during render. Returns the time of the seed (league
 * reads cached before it belong to the old view and should be dropped), or
 * null when nothing was seeded.
 */
export function flushSeededLeagueViewAs(): number | null {
  const at = pendingSeedAt;
  if (at == null) return null;
  pendingSeedAt = null;
  changed();
  return at;
}

const LEAGUE_URL_RE = /^\/api\/hosted\/leagues\/([^/?]+)/;

/** League-scoped URLs that do not name their league; the server reads it from x-fr-view-as-league. */
const LEAGUE_SCOPED_RE = /^\/api\/hosted\/(trades|drafts)\//;

/**
 * The state that applies to a request URL: its league's; for a trade or a draft
 * not yet linked to its league, the active one. Every other hosted URL
 * (creating a league, the leagues list, push, claims) is never viewed-as.
 */
export function viewAsForUrl(url: string): { key: string; state: LeagueViewAs } | null {
  if (!url.startsWith("/api/hosted/")) return null;
  const key = leagueKeyOf(url);
  if (key) { const state = read(key); return state ? { key, state } : null; }
  if (LEAGUE_URL_RE.test(url) || !LEAGUE_SCOPED_RE.test(url)) return null;
  return activeLeagueViewAs();
}

/** The headers for a request, or nothing when view-as is off for its league. */
export function viewAsHeaders(url: string): Record<string, string> {
  const hit = viewAsForUrl(url);
  if (!hit) return {};
  const value = hit.state.mode === "commissioner" ? "commissioner" : hit.state.franchiseId;
  if (!value) return {};
  return { "x-fr-view-as": value, "x-fr-view-as-league": hit.key };
}

/** Manager view is read-only: the message for a write the client refuses before sending. */
export function viewOnlyWriteMessage(url: string, method: string): string | null {
  if (method === "GET" || method === "HEAD") return null;
  // A draft stream ticket only opens a read, so the live draft room streams in manager view too.
  if (method === "POST" && /^\/api\/hosted\/drafts\/[^/?]+\/stream\/ticket(\?|$)/.test(url)) return null;
  const hit = viewAsForUrl(url);
  if (!hit || hit.state.mode !== "manager") return null;
  return `You are viewing as ${hit.state.teamName || "this team"}. Switch back to act.`;
}

/** A query key the league view reads (dropped when the mode changes). */
export const isHostedQueryKey = (key: readonly unknown[]) => typeof key[0] === "string" && key[0].startsWith("/api/hosted/");
