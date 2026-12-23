/**
 * Admin view-as for hosted leagues.
 *
 * The site admin can open any hosted league as its commissioner, or as any one
 * manager (franchise), and see exactly what that person sees. The client sends
 * `x-fr-view-as: commissioner | <franchiseId>` (plus `x-fr-view-as-league` for
 * URLs that do not name the league) on every /api/hosted/* request while the
 * mode is on for that league. The iPhone app sends the same headers on its
 * /api/app/v1 league and draft requests.
 *
 * - `viewAsContext` (mounted on /api/hosted in routes/index.ts, and on
 *   /api/app/v1 in appApi.routes.ts) checks the
 *   caller is an admin (the same ADMIN_EMAILS list requireAdmin reads) and
 *   resolves the league. A non-admin's header is ignored entirely. The result
 *   rides in AsyncLocalStorage so the ~120 loadMembership(id, userId) call
 *   sites pick it up without each passing req (the same trick as
 *   actingFranchise.ts).
 * - Manager mode is read-only: every non-GET request is refused with
 *   403 { error: "view_only" } so an admin never acts as a user by accident.
 * - Commissioner mode allows writes (the admin is helping run the league). Per-user reads (watchlist,
 *   notes, notify prefs, votes, inbox) read as the commissioner.
 * - Only league URLs, and trade and draft URLs (league from the header), are
 *   ever viewed-as; every other /api/hosted URL ignores the header.
 * - `viewAsMembership` is what the membership helpers call: for the admin in
 *   view-as on this league it returns the membership to use instead.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { eq } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { resolveLeagueId } from "./fun/leagueNumber";
import { isAdminEmail } from "../routes/middleware";
import { READ_ONLY_POSTS } from "./leagueReadCache";
import type { HostedDb } from "./core/db";

export type ViewAsMode = "commissioner" | "manager";

export interface ViewAsContext {
  mode: ViewAsMode;
  /** Manager mode: the franchise the admin stands in. */
  franchiseId: string | null;
  /** The league the mode applies to (UUID). */
  leagueId: string;
  /** The admin's real user id. The mode only ever applies to this caller. */
  adminUserId: string;
  teamName: string | null;
}

/** What the league meta routes return so the client banner labels itself from the server. */
export interface ViewAsInfo { mode: ViewAsMode; franchiseId?: string | null; teamName?: string | null }

export const VIEW_AS_HEADER = "x-fr-view-as";
export const VIEW_AS_LEAGUE_HEADER = "x-fr-view-as-league";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const store = new AsyncLocalStorage<ViewAsContext | null>();

/** The view-as mode of the current request, if an admin turned one on. */
export const currentViewAs = (): ViewAsContext | null => store.getStore() ?? null;

/** Run fn with a view-as context (tests and workers). */
export const withViewAs = <R>(ctx: ViewAsContext | null, fn: () => R): R => store.run(ctx, fn);

export { isAdminEmail };

const headerOf = (req: any, name: string): string | null => {
  const h = req.headers?.[name];
  const raw = Array.isArray(h) ? h[0] : h;
  const s = typeof raw === "string" ? raw.trim() : "";
  return s && s.length <= 64 ? s : null;
};

/** The view-as a request asks for: "commissioner" or a franchise uuid; anything else is null. */
export function requestedViewAs(req: any): { mode: ViewAsMode; franchiseId: string | null } | null {
  const v = headerOf(req, VIEW_AS_HEADER);
  if (!v) return null;
  if (v === "commissioner") return { mode: "commissioner", franchiseId: null };
  if (UUID_RE.test(v)) return { mode: "manager", franchiseId: v };
  return null;
}

/**
 * The URL families view-as applies to: a league URL (/api/hosted/leagues/:id/...),
 * and the league-scoped URLs that do not name their league (trades, drafts),
 * which read the league from x-fr-view-as-league. Anything else (creating a
 * league, the leagues list, push subscriptions, claims) is never viewed-as.
 *
 * The iPhone app's API has the same two families:
 * its league URLs (/api/app/v1/leagues/:id/...) and its draft URLs
 * (/api/app/v1/drafts/:id/...), which name no league. Every app trade URL sits
 * under /leagues/:id, so the app has no trades family. The app's other URLs (/me,
 * the leagues list, devices, mocks, the admin lookup) are never viewed-as.
 */
const LEAGUE_URL_RES = [/^\/api\/hosted\/leagues\/([^/?]+)/, /^\/api\/app\/v1\/leagues\/([^/?]+)/];
const LEAGUE_SCOPED_RES = [/^\/api\/hosted\/(trades|drafts)\//, /^\/api\/app\/v1\/drafts\//];

/** The league a request is scoped to: "none" when view-as does not apply to its URL. */
function leagueScopeOf(req: any): { key: string | null } | "none" {
  const url = String(req.originalUrl ?? req.url ?? "").split("?")[0];
  for (const re of LEAGUE_URL_RES) {
    const hit = re.exec(url);
    if (hit) return hit[1] === "home" ? "none" : { key: decodeURIComponent(hit[1]) };
  }
  if (LEAGUE_SCOPED_RES.some((re) => re.test(url))) return { key: headerOf(req, VIEW_AS_LEAGUE_HEADER) };
  return "none";
}

// Manager view sends the franchise id on every request: its league and name are remembered for a
// minute (the same pattern as resolveLeagueId's number cache). Misses are never remembered.
const FRANCHISE_TTL_MS = 60_000;
const FRANCHISE_CACHE_MAX = 5_000;
const franchiseCache = new WeakMap<object, Map<string, { leagueId: string; name: string | null; at: number }>>();
/** Forget remembered franchises (tests). */
export function resetViewAsCache(db?: HostedDb) { if (db) franchiseCache.delete(db as any); }

async function franchiseInfo(db: HostedDb, id: string): Promise<{ leagueId: string; name: string | null } | null> {
  const cache = franchiseCache.get(db as any);
  const hit = cache?.get(id);
  if (hit && Date.now() - hit.at < FRANCHISE_TTL_MS) return hit;
  const [f] = await (db as any).select({ leagueId: hostedFranchises.leagueId, name: hostedFranchises.name })
    .from(hostedFranchises).where(eq(hostedFranchises.id, id));
  if (!f) return null;
  const m = cache ?? new Map<string, { leagueId: string; name: string | null; at: number }>();
  if (m.size >= FRANCHISE_CACHE_MAX) m.clear();
  const v = { leagueId: String(f.leagueId), name: f.name ?? null, at: Date.now() };
  m.set(id, v);
  if (!cache) franchiseCache.set(db as any, m);
  return v;
}

export const VIEW_ONLY_CODE = "view_only";
const STREAM_TICKET_RE = /^\/api\/hosted\/drafts\/[^/]+\/stream\/ticket$/;
/**
 * The app's POSTs that compute an answer and write nothing (leagueReadCache.ts READ_ONLY_POSTS, today the trade
 * preview), so manager view may build a trade offer as the team would. The website's list is left as
 * it was: /api/hosted view-as answers exactly as before.
 */
const APP_READ_ONLY_POSTS = READ_ONLY_POSTS.filter((r) => r.route.startsWith("/api/app/v1/")).map((r) => r.re);
export const viewOnlyMessage = (teamName: string | null) =>
  `You are viewing as ${teamName || "this team"}. Switch back to act.`;

export interface ViewAsMiddlewareOptions {
  /** Who is asking when req.user is not set yet (routes/index.ts passes auth's userFromRequest). */
  resolveUser?: (req: any) => Promise<{ id: string; email?: string | null } | null>;
  /** Admin check; defaults to the ADMIN_EMAILS list requireAdmin uses. */
  isAdmin?: (user: { id: string; email?: string | null }) => boolean;
}

/**
 * Express middleware for /api/hosted. Puts a verified admin's view-as in
 * context and refuses writes while viewing as a manager.
 */
export function viewAsContext(db: HostedDb, opts: ViewAsMiddlewareOptions = {}) {
  const isAdmin = opts.isAdmin ?? ((u) => isAdminEmail(u.email ?? null));
  return async (req: any, res: any, next: any) => {
    const asked = requestedViewAs(req);
    if (!asked) return next();
    const scope = leagueScopeOf(req);
    if (scope === "none") return next();
    let user: { id: string; email?: string | null } | null = req.user ?? null;
    if (!user && opts.resolveUser) {
      try { user = await opts.resolveUser(req); } catch { user = null; }
    }
    // A non-admin's header means nothing.
    if (!user?.id || !isAdmin(user)) return next();
    let ctx: ViewAsContext | null = null;
    try {
      const key = scope.key;
      const urlLeagueId = key ? await resolveLeagueId(db as any, key) : null;
      if (asked.mode === "manager") {
        const f = await franchiseInfo(db, asked.franchiseId!);
        // The franchise must belong to the league the URL names (when it names one).
        if (f && (!urlLeagueId || !UUID_RE.test(urlLeagueId) || urlLeagueId === f.leagueId)) {
          ctx = { mode: "manager", franchiseId: asked.franchiseId!, leagueId: f.leagueId, adminUserId: user.id, teamName: f.name };
        }
      } else if (urlLeagueId && UUID_RE.test(urlLeagueId)) {
        ctx = { mode: "commissioner", franchiseId: null, leagueId: urlLeagueId, adminUserId: user.id, teamName: null };
      }
    } catch (err) {
      console.warn("[view-as] resolve failed, continuing as the admin:", (err as any)?.message ?? err);
      ctx = null;
    }
    if (!ctx) return next();
    const m = String(req.method ?? "GET").toUpperCase();
    // A draft stream ticket only opens a read (the live draft room, Sep 27 2026), so manager view may take one.
    const path = String(req.originalUrl ?? req.url ?? "").split("?")[0];
    const readOnlyPost = m === "POST" && (STREAM_TICKET_RE.test(path) || APP_READ_ONLY_POSTS.some((re) => re.test(path)));
    if (ctx.mode === "manager" && m !== "GET" && m !== "HEAD" && m !== "OPTIONS" && !readOnlyPost) {
      return res.status(403).json({ error: VIEW_ONLY_CODE, code: VIEW_ONLY_CODE, message: viewOnlyMessage(ctx.teamName) });
    }
    return store.run(ctx, () => next());
  };
}

interface VAFranchise { id: string; userId: string | null; name?: string | null; draftPosition?: number | null }
interface VALeague { id: string; commissionerUserId: string; settings: any }

const coOf = (league: VALeague): string[] =>
  Array.isArray(league.settings?.commissioners?.co) ? league.settings.commissioners.co : [];

export interface ViewAsMembership<F> {
  mine: F | null;
  owned: F[];
  isCommissioner: boolean;
  /** The user id per-user reads (watchlist, notify prefs, votes) should use. */
  viewUserId: string;
  viewAs: ViewAsInfo;
}

const byPos = (a: VAFranchise, b: VAFranchise) => (a.draftPosition ?? 1e9) - (b.draftPosition ?? 1e9);

/**
 * The league owner's teams by draft position; the first is the seat commissioner view stands in (null when they run
 * none). The app's admin lookup (server/mobile/appAdmin.ts) names the same seat.
 */
export function commissionerTeams<F extends VAFranchise>(league: Pick<VALeague, "commissionerUserId">, franchises: F[]): F[] {
  const owner = league.commissionerUserId;
  return franchises.filter((f) => !!owner && f.userId === owner).sort(byPos);
}

/**
 * The membership the admin gets in view-as, or null when view-as does not
 * apply (no context, a different caller, a different league, an unknown team).
 */
export function viewAsMembership<F extends VAFranchise>(league: VALeague, franchises: F[], userId: string | null | undefined): ViewAsMembership<F> | null {
  const ctx = currentViewAs();
  if (!ctx || !userId || ctx.adminUserId !== userId || ctx.leagueId !== league.id) return null;
  if (ctx.mode === "commissioner") {
    const owner = league.commissionerUserId;
    const owned = commissionerTeams(league, franchises);
    const seat = owned[0] ?? null;
    // Per-user reads (watchlist, notes, prefs, votes, inbox) show the commissioner's own; writes still act as the admin.
    return { mine: seat, owned, isCommissioner: true, viewUserId: owner || userId, viewAs: { mode: "commissioner", franchiseId: seat?.id ?? null, teamName: seat?.name ?? null } };
  }
  const f = franchises.find((x) => x.id === ctx.franchiseId);
  if (!f) return null;
  const owner = f.userId;
  const owned = owner ? franchises.filter((x) => x.userId === owner).sort(byPos) : [f];
  const isCommissioner = !!owner && (owner === league.commissionerUserId || coOf(league).includes(owner));
  return {
    mine: f, owned, isCommissioner,
    // An unclaimed team has no user: a sentinel that matches no franchise and no stored preference.
    viewUserId: owner ?? `view-as:${f.id}`,
    viewAs: { mode: "manager", franchiseId: f.id, teamName: f.name ?? null },
  };
}

/**
 * For deep helpers that check `actorUserId === league.commissionerUserId`: true
 * when the actor is the league's owner, or the admin viewing this league as
 * its commissioner.
 */
export function actsAsCommissioner(league: { id: string; commissionerUserId: string }, actorUserId: string | null | undefined): boolean {
  if (!actorUserId) return false;
  if (league.commissionerUserId === actorUserId) return true;
  const ctx = currentViewAs();
  return !!ctx && ctx.mode === "commissioner" && ctx.adminUserId === actorUserId && ctx.leagueId === league.id;
}
