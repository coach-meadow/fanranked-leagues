/**
 * League read-API token (dynasty build plan 7.4). One token per league,
 * made by the commissioner, shown once, stored as a SHA-256 hash under
 * settings.api. Anyone holding it can read the league's export datasets
 * over /api/league-api/v1 without signing in. Rotating makes a new one and
 * revoking clears it; both are audited.
 */
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { withoutHandoff } from "../../shared/hosted/leagueHandoff";
import { clockNow } from "../lib/clock";
import { eq } from "drizzle-orm";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { type HostedDb } from "./core/db";
import { createRateLimiter } from "./rateLimit";
import { teamKey } from "./fun/watchlists";
import { resolveRules } from "../../shared/hosted/rules";
import { issuesFor } from "../../shared/hosted/lineupVisibility";
import { commissionerUserIds } from "../../shared/hosted/commissioners";
import { requireLeague } from "./rows";

export const TOKEN_PREFIX = "frl_";
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export interface ApiView { on: boolean; prefix: string | null; createdAt: string | null }
export function apiView(settings: any): ApiView {
  const a = settings?.api ?? {};
  return a.hash ? { on: true, prefix: a.prefix ?? null, createdAt: a.createdAt ?? null } : { on: false, prefix: null, createdAt: null };
}

/** Who is reading the settings: the user (the view-as seat's user for an admin), the teams they run, and whether
 *  they are a commissioner. With no viewer every per-manager entry is dropped. */
export interface SettingsViewer { userId: string | null; franchiseIds: readonly string[]; isCommissioner: boolean }
const NOBODY: SettingsViewer = { userId: null, franchiseIds: [], isCommissioner: false };

/** The SettingsViewer for a loaded membership: its acting team plus every team it runs. */
export function settingsViewerOf(m: { viewUserId?: string | null; mine?: { id: string } | null; owned?: readonly { id: string }[]; isCommissioner: boolean }): SettingsViewer {
  const ids = new Set<string>((m.owned ?? []).map((f) => f.id));
  if (m.mine) ids.add(m.mine.id);
  return { userId: m.viewUserId ?? null, franchiseIds: Array.from(ids), isCommissioner: m.isCommissioner };
}

const keepKeys = (map: unknown, keep: Set<string>): Record<string, unknown> =>
  map && typeof map === "object" ? Object.fromEntries(Object.entries(map as Record<string, unknown>).filter(([k]) => keep.has(k))) : {};

/** Members see settings without the API hash or the Discord webhook. Roster column values are served
 *  with the roster, filtered by who may see each column, so a commissioner-only column never rides along here.
 *  Player notes are served by the notes routes only: private notes belong to their writer.
 *  Per-manager plans: claimGroups and claimOrder (keyed by team), watchlists (keyed by
 *  team:<id>, or by user for the older per-person list), notifyPrefs and memberPrefs (keyed by user) keep only the
 *  viewer's own entries, commissioners included. claimAltDrops is keyed by claim id and never rides here: the
 *  waivers route serves each manager's own. The dues Stripe account id is the commissioner's only.
 */
export function redactSettings(settings: any, viewer: SettingsViewer = NOBODY): any {
  if (!settings || typeof settings !== "object") return settings;
  // The hand-off link (leagueHandoff.ts) makes its holder the commissioner: it reaches its maker through meta.handoff only.
  const { api: _api, discord: _discord, rosterColumnValues: _values, claimAltDrops: _alts, ...rest } = withoutHandoff(settings);
  const out = withoutNotes(rest);
  // Hide Rosters Until the Deadline: a short starting spot is read from a team's seats, so it stays that team's.
  if (Array.isArray(out.legality?.issues)) out.legality = { ...out.legality, issues: issuesFor(resolveRules(out.rules), out.legality.issues, viewer) };
  const teams = new Set(viewer.franchiseIds);
  const users = new Set(viewer.userId ? [viewer.userId] : []);
  const watchKeys = new Set([...viewer.franchiseIds.map(teamKey), ...users]);
  for (const key of ["claimGroups", "claimOrder"]) if (key in out) out[key] = keepKeys(out[key], teams);
  if ("watchlists" in out) out.watchlists = keepKeys(out.watchlists, watchKeys);
  for (const key of ["notifyPrefs", "memberPrefs"]) if (key in out) out[key] = keepKeys(out[key], users);
  // The commissioner's note is for the league: someone with no team
  // and no commissioner seat (a public or open-join reader) does not get it through settings either. Oct 6 2026.
  if (!viewer.isCommissioner && viewer.franchiseIds.length === 0) { delete out.note; delete out.commishNote; }
  if (!viewer.isCommissioner && out.dues && typeof out.dues === "object" && "stripeAccountId" in out.dues) {
    const { stripeAccountId: _acct, ...dues } = out.dues;
    out.dues = dues;
  }
  // The Fantrax Helper's link token: whoever holds it can post Fantrax pages into this league with no
  // sign-in (the relay, fantraxImport.routes.ts), so it reaches the commissioner only, through GET /fun/history/fantrax.
  // What the run did (finishedAt, read, outcome) stays: the import card reads it for everyone.
  if (!viewer.isCommissioner && out.fantraxHelper && typeof out.fantraxHelper === "object") {
    const { token: _token, userId: _by, ...run } = out.fantraxHelper;
    out.fantraxHelper = run;
  }
  return out;
}

/** Settings without the player notes maps (private notes per user and the league's notes), for any payload a person reads. */
export function withoutNotes(settings: any): any {
  if (!settings || typeof settings !== "object") return settings;
  const { playerNotes: _mine, leagueNotes: _league, ...rest } = settings;
  return rest;
}

/**
 * `madeBy`: the commissioner the token belongs to, the actor unless an admin made it standing in a commissioner's seat
 * (view-as). The token works only while that person runs the league (apiTokenLive).
 */
export async function createApiToken(db: HostedDb, leagueId: string, actorUserId: string, madeBy: string = actorUserId): Promise<{ token: string; prefix: string; createdAt: string }> {
  const league: any = await requireLeague(db, leagueId);
  const token = `${TOKEN_PREFIX}${randomBytes(24).toString("hex")}`;
  const prefix = token.slice(0, 12);
  const createdAt = new Date(clockNow()).toISOString();
  const settings = { ...(league.settings as any), api: { hash: sha(token), prefix, createdAt, createdBy: madeBy } };
  await (db as any).update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
  await (db as any).insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "api_token_created", payload: { prefix, rotated: !!(league.settings as any)?.api?.hash } });
  return { token, prefix, createdAt };
}

export async function revokeApiToken(db: HostedDb, leagueId: string, actorUserId: string): Promise<{ ok: true }> {
  const league: any = await requireLeague(db, leagueId);
  const { api: _api, ...rest } = (league.settings as any) ?? {};
  await (db as any).update(hostedLeagues).set({ settings: rest, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
  await (db as any).insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "api_token_revoked", payload: {} });
  return { ok: true };
}

export function verifyApiToken(settings: any, token: string | null | undefined): boolean {
  const hash = settings?.api?.hash;
  if (!hash || !token || typeof token !== "string" || !token.startsWith(TOKEN_PREFIX)) return false;
  const a = Buffer.from(sha(token), "hex"), b = Buffer.from(String(hash), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Whether the league's token still stands: there is one, and the commissioner or
 * co-commissioner who made it still runs the league. A co-commissioner who is removed, steps down or leaves takes the
 * token's access with them, whichever path took the role; the commissioner makes a new one. A token saved before
 * `createdBy` was kept has no maker to check. Pure.
 */
export function apiTokenLive(league: { commissionerUserId?: string | null; settings: any }): boolean {
  const api = league.settings?.api;
  if (!api?.hash) return false;
  return !api.createdBy || commissionerUserIds(league).includes(String(api.createdBy));
}

/** Bearer header first, then ?token= for spreadsheet importers that cannot set headers. */
export function tokenFromRequest(req: any): string | null {
  const h = String(req.headers?.authorization ?? "");
  if (/^bearer\s+/i.test(h)) return h.replace(/^bearer\s+/i, "").trim() || null;
  const q = req.query?.token;
  return typeof q === "string" && q ? q : null;
}

/** Reads over the token API: per token, generous enough for a sheet that refreshes every minute. */
export const apiReadLimiter = createRateLimiter(120, 60_000);
