/**
 * League membership for the hosted routes: the league row, its franchises and
 * the caller's place in it (which team is theirs, commissioner or not, member
 * or not). The one owner of what used to be four copies of loadMembership in
 * hosted.routes.ts, hostedFun.routes.ts, hostedTransactions.routes.ts and
 * hostedTradeHistory.routes.ts.
 *
 * Speed build: a league page fires about a dozen API calls at
 * once and every one re-read the league (settings JSON and all) and its
 * franchises. On a read (GET) those two rows are now shared for a few seconds
 * per league, and concurrent misses share one load. The memo is keyed on the
 * league's version (leagueReadCache.ts), so any league write drops it at once.
 *
 * What is never shared:
 *  - the per-user part. `mine`, `owned`, `isCommissioner`, `isMember`, the
 *    view-as seat: computed per request from the rows, for this caller.
 *  - the row objects. Every caller gets its own copy, so a handler that edits
 *    `m.league.settings` in place cannot leak it into another request.
 *  - writes. Outside a read scope (any POST, PATCH, PUT, DELETE, the lock
 *    gate, jobs, tests) the rows are read fresh, so a manager removed a
 *    second ago cannot act on a remembered seat.
 */
import { isUuid } from "@shared/uuid";
import { AsyncLocalStorage } from "node:async_hooks";
import { asc, eq } from "drizzle-orm";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { resolveLeagueId } from "./fun/leagueNumber";
import { actingFor } from "./actingFranchise";
import { viewAsMembership, type ViewAsInfo } from "./viewAs";
import { isSample, isViewerId, viewerSeat } from "./leagueViewer";
import { isCoCommissioner } from "./fun/gaps";
import { leagueVersion } from "./leagueReadCache";
import { noteCache } from "../lib/serverTiming";
import { attachCoManagers } from "./teamManagers";
import type { HostedDb } from "./core/db";

export type LeagueRow = typeof hostedLeagues.$inferSelect;
/**
 * A team row as membership hands it out: the table's row, with its co-managers (co-managers, Nov 16 2026) attached
 * as `coManagerUserIds` when it has any. shared/hosted/coManagers.ts isTeamManager reads it.
 */
export type FranchiseRow = typeof hostedFranchises.$inferSelect & { coManagerUserIds?: string[] };
export interface LeagueRows { league: LeagueRow; franchises: FranchiseRow[] }

/** How long a read shares a league's rows. Short: a write drops them at once; this bounds a job's write. */
export const MEMBERSHIP_MEMO_MS = 5_000;
const MAX_LEAGUES = 2_000;

interface Memo { rows: LeagueRows | null; at: number; v: number }
const memo = new Map<string, Memo>();
const inflight = new Map<string, { v: number; p: Promise<LeagueRows | null> }>();

// ── Read scope ───────────────────────────────────────────────────────────────

const scope = new AsyncLocalStorage<{ shared: boolean }>();

/** Run fn as a read: membership loads inside it may use the shared rows. */
export const withSharedLeagueReads = <R>(fn: () => R): R => scope.run({ shared: true }, fn);

/**
 * Run fn outside the shared rows, even inside a read: for a read whose league moves without a request write to drop the
 * memo (a demo league's background advance writes its progress as it goes; server/mobile/appDemo.ts polls it).
 */
export const withFreshLeagueReads = <R>(fn: () => R): R => scope.run({ shared: false }, fn);

/**
 * Express middleware (mounted on /api/hosted in routes/index.ts): a GET or HEAD runs as a read and may use
 * the shared rows. Everything else reads fresh, which is also the default for anything outside a request.
 */
export function leagueReadScope(req: any, _res: any, next: any) {
  if (req.method === "GET" || req.method === "HEAD") return withSharedLeagueReads(() => next());
  return scope.run({ shared: false }, () => next());
}

const sharedReadsOn = () => scope.getStore()?.shared === true;

/** Test hook. */
export function resetMembershipMemo(): void { memo.clear(); inflight.clear(); }

// ── Rows ─────────────────────────────────────────────────────────────────────

async function readRows(db: HostedDb, leagueId: string): Promise<LeagueRows | null> {
  const [league] = await (db as any).select().from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!league) return null;
  const franchises = await (db as any)
    .select()
    .from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, leagueId))
    .orderBy(asc(hostedFranchises.draftPosition));
  // Co-managers ride on the rows, so every check that reads `owned` / `mine` counts them (actingFranchise.ts ownedFranchises).
  await attachCoManagers(db, franchises, [leagueId]);
  return { league, franchises };
}

const copyOf = (rows: LeagueRows | null): LeagueRows | null => (rows ? structuredClone(rows) : null);

/**
 * The league row and its franchises (by draft position). Inside a read scope a recent load of the same
 * league at the same version is reused; anywhere else this reads the database. Always a private copy.
 */
export async function leagueRows(db: HostedDb, leagueId: string, opts: { now?: () => number } = {}): Promise<LeagueRows | null> {
  if (!sharedReadsOn()) return readRows(db, leagueId);
  const now = opts.now ?? Date.now;
  const v = leagueVersion(leagueId);
  const hit = memo.get(leagueId);
  if (hit && hit.v === v && now() - hit.at < MEMBERSHIP_MEMO_MS) { noteCache("hit membership"); return copyOf(hit.rows); }
  const running = inflight.get(leagueId);
  if (running && running.v === v) { noteCache("join membership"); return copyOf(await running.p); }
  noteCache("miss membership");
  const p = readRows(db, leagueId);
  inflight.set(leagueId, { v, p });
  try {
    const rows = await p;
    // A write that landed while this read ran left it stale: hand it back to this caller, never store it.
    if (leagueVersion(leagueId) === v) {
      memo.delete(leagueId);
      memo.set(leagueId, { rows, at: now(), v });
      while (memo.size > MAX_LEAGUES) memo.delete(memo.keys().next().value as string);
    }
    return copyOf(rows);
  } finally {
    if (inflight.get(leagueId)?.p === p) inflight.delete(leagueId);
  }
}

// ── The caller's place in the league ─────────────────────────────────────────

export interface MembershipOptions {
  /**
   * A public league reads for every signed-in visitor (the fun, transaction and trade-history routes). The
   * core hosted routes leave it off: a public league's draft room, rosters and settings are members-only there.
   */
  publicReads?: boolean;
}

export interface Membership extends LeagueRows {
  owned: FranchiseRow[];
  mine: FranchiseRow | null;
  isCommissioner: boolean;
  isMember: boolean;
  viewer: boolean;
  viewAs: ViewAsInfo | null;
  viewUserId: string | null;
}

/** Every team this caller runs, the acting one included. */
export const viewerTeamIds = (m: Pick<Membership, "owned" | "mine">): Set<string> => new Set([...m.owned, ...(m.mine ? [m.mine] : [])].map((f) => f.id));

/** Pure: this caller's membership from the league's rows. Per request, never cached. */
export function membershipOf(rows: LeagueRows, userId: string | null, opts: MembershipOptions = {}): Membership {
  const { league, franchises } = rows;
  // Multiple teams per manager: the acting team comes from x-franchise-id, else the first one.
  const { mine: acting, owned } = actingFor(franchises, userId);
  const mine = userId ? acting ?? viewerSeat(userId, franchises, league) : null;
  const isCommissioner = !!userId && (league.commissionerUserId === userId || isCoCommissioner(league, userId));
  // A sample league (sample.ts) reads for anyone; the gate already turned the caller into a viewer.
  const viewer = isSample(league) && isViewerId(userId);
  // Admin view-as: the admin stands in the commissioner's or one manager's seat.
  const va = viewAsMembership(league, franchises, userId);
  if (va) return { league, franchises, owned: va.owned, mine: va.mine, isCommissioner: va.isCommissioner, isMember: true, viewer, viewAs: va.viewAs, viewUserId: va.viewUserId };
  const isMember = isCommissioner || mine != null || (opts.publicReads === true && league.visibility === "public") || viewer;
  return { league, franchises, owned, mine, isCommissioner, isMember, viewer, viewAs: null, viewUserId: userId };
}

/** Load a league (UUID, league number or sample slug) and the caller's role in it; null when there is no such league. */
export async function loadMembership(db: HostedDb, idOrNumber: string, userId: string | null, opts: MembershipOptions = {}): Promise<Membership | null> {
  const leagueId = await resolveLeagueId(db, idOrNumber);
  // Not a league's id, and no league has that number or slug: a mistyped link, which the id column would refuse.
  if (!isUuid(leagueId)) return null;
  const rows = await leagueRows(db, leagueId);
  return rows ? membershipOf(rows, userId, opts) : null;
}
