/**
 * Multiple teams per manager (Fantrax Premium parity, Sep 26 2026).
 *
 * A league with settings.membership.multiTeam on lets one user hold several
 * franchises. Every request names the team it acts for with the
 * `x-franchise-id` header (or `?fid=`); the membership helpers in the hosted
 * routers resolve it here. With no header the user's first team by draft
 * position acts, so a single-team manager sees no change.
 *
 * The requested id rides in AsyncLocalStorage so the ~150 existing
 * loadMembership(id, userId) call sites pick it up without each passing req.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq } from "drizzle-orm";
import { hostedFranchises } from "../../shared/models/hostedLeagues";
import { resolveLeagueId } from "./fun/leagueNumber";
import type { HostedDb } from "./core/db";
import { isTeamManager, teamManagerIds } from "../../shared/hosted/coManagers";
import { managesTeam } from "./teamManagers";

/** A team row as these helpers read it. `coManagerUserIds`: its co-managers, when membership attached them. */
export interface OwnedFranchise { id: string; userId: string | null; draftPosition?: number | null; name?: string; coManagerUserIds?: readonly string[] | null }

/** League setting: may one user hold several franchises? Off by default. */
export const multiTeamOn = (settings: any): boolean => settings?.membership?.multiTeam === true;

/** The requested franchise id on a request: header first, then ?fid=. */
export function requestedFranchiseId(req: { headers?: Record<string, any>; query?: Record<string, any> }): string | null {
  const h = req.headers?.["x-franchise-id"];
  const raw = (Array.isArray(h) ? h[0] : h) ?? req.query?.fid;
  const s = typeof raw === "string" ? raw.trim() : "";
  return s && s.length <= 64 ? s : null;
}

/**
 * The user's franchises in a league, first by draft position: the teams they own and the teams they co-manage
 *. The one place "is this user a manager of this team" is answered for a league's rows; every
 * membership check (mine, owned, the acting team, the draft room's team, a trade's side) reads it.
 */
export function ownedFranchises<T extends OwnedFranchise>(franchises: T[], userId: string | null | undefined): T[] {
  if (!userId) return [];
  return franchises
    .filter((f) => isTeamManager(f, userId))
    .sort((a, b) => (a.draftPosition ?? 1e9) - (b.draftPosition ?? 1e9));
}

export type ActingResult<T> = { ok: true; mine: T | null; owned: T[] } | { ok: false; owned: T[]; error: string };

/**
 * The acting franchise: an explicit id must belong to the user; without one
 * the first team acts. A user with no team gets mine = null.
 */
export function resolveActingFranchise<T extends OwnedFranchise>(franchises: T[], userId: string | null | undefined, requested: string | null | undefined): ActingResult<T> {
  const owned = ownedFranchises(franchises, userId);
  if (requested) {
    const hit = owned.find((f) => f.id === requested);
    if (!hit) return { ok: false, owned, error: "That team is not yours in this league" };
    return { ok: true, mine: hit, owned };
  }
  return { ok: true, mine: owned[0] ?? null, owned };
}

// ── Request context ──────────────────────────────────────────────────────────

const store = new AsyncLocalStorage<{ fid: string | null }>();

/** The franchise id the current request asked to act as, if any. */
export const currentRequestedFranchiseId = (): string | null => store.getStore()?.fid ?? null;

/** Run fn with a requested franchise id in context (tests and workers). */
export const withRequestedFranchise = <R>(fid: string | null, fn: () => R): R => store.run({ fid }, fn);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ActingContextOptions {
  /**
   * Who is asking when req.user is not set yet. routes/index.ts passes the
   * auth module's userFromRequest, which verifies the bearer token without
   * rejecting anonymous requests, so the ownership check runs whatever the
   * mount order or per-route auth.
   */
  resolveUser?: (req: any) => Promise<{ id: string } | null>;
}

/**
 * Express middleware: puts the requested id in context and, on
 * /api/hosted/leagues/:id URLs, refuses an id the signed-in user does not own
 * in that league (403 acting_team_not_yours), so the client forgets a stale
 * remembered team instead of silently acting as the first one. A malformed
 * id is refused the same way (it used to throw in the uuid lookup and slip
 * through). Trade and draft URLs resolve leniently in the helper.
 */
export function actingFranchiseContext(db: HostedDb, opts: ActingContextOptions & { ttlMs?: number; now?: () => number } = {}) {
  // A manager with several teams sends the header on every request, and
  // each one paid a league lookup plus this ownership read before the route loaded the same rows. A
  // confirmed ownership is remembered for a minute. A refusal is never remembered, and the membership
  // helpers still check the id against fresh franchise rows (actingFor), so a team handed on inside the
  // minute acts as the user's first team there rather than the old one.
  const ttlMs = opts.ttlMs ?? 60_000;
  const now = opts.now ?? Date.now;
  const confirmed = new Map<string, number>();
  return async (req: any, res: any, next: any) => {
    const fid = requestedFranchiseId(req);
    if (!fid) return store.run({ fid: null }, () => next());
    const hit = /^\/api\/(?:hosted|app\/v1)\/leagues\/([^/]+)\//.exec(String(req.originalUrl ?? req.url ?? "").split("?")[0] + "/");
    if (hit && hit[1] !== "home") {
      let userId: string | null = req.user?.id ?? null;
      if (!userId && opts.resolveUser) {
        try { userId = (await opts.resolveUser(req))?.id ?? null; } catch { userId = null; }
      }
      if (userId) {
        const refuse = () => res.status(403).json({ error: "That team is not yours in this league", code: "acting_team_not_yours" });
        if (!UUID_RE.test(fid)) return refuse();
        const key = `${userId}|${hit[1]}|${fid}`;
        const seen = confirmed.get(key);
        if (seen == null || now() - seen >= ttlMs) try {
          const leagueId = await resolveLeagueId(db as any, hit[1]);
          if (UUID_RE.test(leagueId)) {
            // Owner or co-manager (teamManagers.ts managesTeam, the same rule as ownedFranchises).
            if (!(await managesTeam(db, leagueId, fid, userId))) { confirmed.delete(key); return refuse(); }
            if (confirmed.size >= 10_000) confirmed.clear();
            confirmed.set(key, now());
          }
        } catch { /* league lookup failed: let the route answer */ }
      }
    }
    return store.run({ fid }, () => next());
  };
}

/**
 * The acting franchise for a membership helper. An explicit id the user does
 * not own is refused on league URLs by the middleware; anywhere else (a trade
 * or draft URL carrying another league's id) it falls back to the first team.
 */
export function actingFor<T extends OwnedFranchise>(franchises: T[], userId: string | null | undefined): { mine: T | null; owned: T[] } {
  const r = resolveActingFranchise(franchises, userId, currentRequestedFranchiseId());
  if (r.ok) return { mine: r.mine, owned: r.owned };
  return { mine: r.owned[0] ?? null, owned: r.owned };
}

/**
 * Whether a membership has a seat: a commissioner, or someone running a team. On a public league every signed-in
 * visitor is a member (reads), so a write that changes league state checks this instead.
 */
export function hasSeat(m: { isCommissioner: boolean; owned: readonly unknown[] }): boolean {
  return m.isCommissioner || m.owned.length > 0;
}

/**
 * The acting franchise in a draft room. The requested team (x-franchise-id,
 * checked with resolveActingFranchise so it must be the user's in the draft's
 * league) acts for queue edits, bids and the room's own view. A requested id
 * the user does not own is ignored. Turn actions (pick, pass, nominate) go to
 * the user's team on the clock when they own it, whatever is requested, so a
 * manager watching as one team can still make the other team's pick. With no
 * request, the team on the clock acts, else the first team.
 */
export function draftActingFranchise<T extends OwnedFranchise>(
  franchises: T[], userId: string | null | undefined, requested: string | null | undefined,
  onClockFranchiseId: string | null | undefined, turn = false,
): { mine: T | null; owned: T[] } {
  const r = resolveActingFranchise(franchises, userId, requested);
  const owned = r.owned;
  const onClock = onClockFranchiseId ? owned.find((f) => f.id === onClockFranchiseId) ?? null : null;
  if (turn && onClock) return { mine: onClock, owned };
  if (requested && r.ok && r.mine) return { mine: r.mine, owned };
  return { mine: onClock ?? owned[0] ?? null, owned };
}

/**
 * For routes keyed by a trade: the user's team that is party to it. The
 * requested team wins when it is a party; otherwise the first owned party.
 */
export function partyFranchise<T extends OwnedFranchise>(owned: T[], involved: string[], fallback: T | null): T | null {
  const req = currentRequestedFranchiseId();
  const asked = req ? owned.find((f) => f.id === req && involved.includes(f.id)) : null;
  return asked ?? owned.find((f) => involved.includes(f.id)) ?? fallback;
}

/**
 * The team a caller acts for on a trade: their team that is party to it, by partyFranchise, else the
 * acting team, so the engine refuses a caller with no team in the deal. `parties` narrows who counts (a withdraw: the
 * proposer). Every trade write reads it, the website's and the app's.
 */
export function tradeSideOf<T extends OwnedFranchise>(m: { owned: T[]; mine: T | null }, trade: { payload?: unknown }, parties?: string[]): string {
  const involved = parties ?? Array.from(new Set((((trade.payload as any)?.assets ?? []) as any[]).flatMap((a: any) => [a.from, a.to]))).map(String);
  return (partyFranchise(m.owned, involved, m.mine) ?? m.mine)!.id;
}

/** Does any user manage two different teams among these franchise ids (as owner or co-manager)? */
export function sameOwnerAcross(franchises: OwnedFranchise[], ids: string[]): boolean {
  const seen = new Map<string, string>();
  for (const id of new Set(ids)) {
    for (const u of teamManagerIds(franchises.find((f) => f.id === id))) {
      if (seen.has(u) && seen.get(u) !== id) return true;
      seen.set(u, id);
    }
  }
  return false;
}

// ── Notifications ────────────────────────────────────────────────────────────

/**
 * Payload fields that tell a manager with several teams which one a
 * notification is about: `forTeam` (the team name) always, and `multiTeam`
 * when the user runs more than one team in the league, which the email and
 * push renderers use to name the team.
 */
export async function teamTag(tx: any, leagueId: string, franchise: { id: string; name?: string | null; userId?: string | null }): Promise<{ forTeam?: string; forFranchiseId: string; multiTeam?: true }> {
  const out: { forTeam?: string; forFranchiseId: string; multiTeam?: true } = { forFranchiseId: franchise.id };
  if (franchise.name) out.forTeam = String(franchise.name);
  if (franchise.userId) {
    try {
      const rows = await tx.select({ id: hostedFranchises.id }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, leagueId), eq(hostedFranchises.userId, franchise.userId)));
      if (rows.length > 1) out.multiTeam = true;
    } catch { /* tag is best effort */ }
  }
  return out;
}

/** " (Team Name)" for a multi-team manager's notification, else "". */
export const teamSuffix = (payload: any): string => payload?.multiTeam && payload?.forTeam ? ` (${String(payload.forTeam)})` : "";
