/**
 * Leagues Looking for Managers: the
 * leagues that still have a seat open and are either Public (League
 * Visibility, Sep 28 2026: a public league with an open seat always lists) or
 * opted in through Looking for Managers (settings.marketplace.listed, which
 * also lists the league on /leagues/market and opens its public page; a
 * private league lists only by that explicit opt-in). The pitch is the
 * listing's blurb, optional; the card falls back to the format line when it is
 * blank. The Host page's second tab lists them; GET /api/hosted/open-leagues
 * serves this, cached in the route.
 *
 * Open seats come from openSeats.ts, the join route's own rule: a team with no
 * manager in a draft league, room under membership.maxMembers in a pick league.
 * Sample and sandbox leagues never list, and neither does a private league
 * that did not opt in.
 */
import { and, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { users } from "../../shared/models/auth";
import { POSTSEASON_START } from "../../shared/hosted/calendar";
import { etDate } from "../../shared/hosted/etTime";
import type { HostedDb } from "./core/db";
import { isDraftKind } from "./fun/kinds";
import { isDynasty } from "./fun/dynastyShell";
import { leagueNumberOf } from "./fun/leagueNumber";
import { ofSport } from "./leagueScope";
import { isSample } from "./leagueViewer";
import { isSitePool, runByFanRanked, SITE_HOST_NAME } from "../../shared/hosted/siteHosted";
import { sandboxOf } from "./sandbox";
import { isTestLeague } from "../../shared/hosted/testDraft";
import { entryLockAt, gamesBetween, isFinalStatus, isVoidStatus, type ScheduleGame } from "./fun/daySchedule";
import { resolveMarketplace } from "../../shared/hosted/marketplace";
import { roomClosedAt } from "../../shared/hosted/publicRooms";
import { hostedFormatOf, hostedFormatLabelOf, type HostedFormat } from "../../shared/hosted/leagueType";
import { openSeatsOf } from "./openSeats";
import { isPickKind } from "../../shared/hosted/funRules";
import { OPEN_STATES, DRAFT_UNDER_WAY_MESSAGE, joinBlockedByDraft } from "../../shared/hosted/join";
import { isDemoLeague } from "./demoLeagues";

export interface OpenLeague {
  id: string;
  number: number | null;
  name: string;
  kind: string;
  leagueType: string;
  /** The format the commissioner picked (hostedFormatOf): Guillotine and Best Ball are saved as redraft leagues. */
  format: HostedFormat;
  /** The format by name (hostedFormatLabelOf): Contract for a league on contracts, whose key is the league it is saved as. */
  formatName: string;
  mode: string;
  seasonYear: number;
  state: string;
  /** Raw scoring key: roto_5x5, h2h_categories, h2h_points, season_points, points, roto. */
  scoring: string | null;
  /** Playoff Draft: how teams are built (simple, medium, advanced), when the commissioner picked one. */
  tier: string | null;
  /** Seats in the league: the team rows of a draft league, the member cap of a pick league (openSeats.ts). */
  seats: number;
  claimed: number;
  /** Seats left; null for an open-entry pool (entryOpen), which shows no count and no fill bar. */
  openSeats: number | null;
  /** A pick league (One and Done, October Box) with a cap of OPEN_ENTRY_CAP or more: "Open entry". */
  entryOpen: boolean;
  pitch: string;
  inviteCode: string;
  /** The newest scheduled draft's start, ISO. */
  scheduledAt: string | null;
  /** October Box and One and Done: the first Wild Card pitch, when entries lock. ISO. */
  entryLockAt: string | null;
  hostName: string;
  /** The read-only public page (draft leagues only; a pick league's page is a member list). */
  lookInside: string | null;
  sample: boolean;
  createdAt: string;
}

export interface OpenLeaguesBody {
  leagues: OpenLeague[];
  /** The current season's postseason: the first Wild Card day and its first pitch when the schedule has it. */
  postseason: PostseasonFacts | null;
}

export interface PostseasonFacts {
  year: number;
  /** First Wild Card day, ET date. */
  start: string;
  /** The first Wild Card pitch, ISO; null until the schedule has it. */
  firstPitchAt: string | null;
  /** Once play has started: the next round and its first pitch, while one is still to come. */
  nextRound: { round: string; firstPitchAt: string } | null;
  /** Every World Series game is final (or called off) and the last one was before today. */
  finished: boolean;
}

const ROUND_ORDER = ["WC", "DS", "LCS", "WS"];

/** What the Host page's October band needs from the postseason schedule. Pure. */
export function postseasonFacts(year: number, start: string, games: ScheduleGame[], nowMs: number): PostseasonFacts {
  const playoff = games.filter((g) => g.seriesRound && ROUND_ORDER.includes(g.seriesRound));
  const first = entryLockAt(playoff);
  const startMs = (g: ScheduleGame) => (g.startUtc ? new Date(g.startUtc as any).getTime() : null);
  const begun = playoff.filter((g) => { const t = startMs(g); return t != null && t <= nowMs; });
  const current = begun.reduce((m, g) => Math.max(m, ROUND_ORDER.indexOf(String(g.seriesRound))), -1);
  let nextRound: PostseasonFacts["nextRound"] = null;
  if (current >= 0) {
    for (const r of ROUND_ORDER.slice(current + 1)) {
      const times = playoff.filter((g) => g.seriesRound === r && !isVoidStatus(g.status)).map(startMs).filter((t): t is number => t != null && t > nowMs);
      if (times.length) { nextRound = { round: r, firstPitchAt: new Date(Math.min(...times)).toISOString() }; break; }
    }
  }
  const ws = playoff.filter((g) => g.seriesRound === "WS");
  const dayOf = (g: ScheduleGame) => String((g.gameDate as unknown) instanceof Date ? (g.gameDate as unknown as Date).toISOString() : g.gameDate).slice(0, 10);
  const today = etDate(nowMs);
  const finished = ws.length > 0 && ws.every((g) => isFinalStatus(g.status) || isVoidStatus(g.status)) && ws.every((g) => dayOf(g) < today);
  return { year, start, firstPitchAt: first ? first.toISOString() : null, nextRound, finished };
}

/** Whether a postseason pick pool's entries are closed at `nowMs`: its postseason is over, or its first Wild Card pitch has passed. Pure. */
export function postseasonEntryClosed(post: PostseasonFacts | null, nowMs: number): boolean {
  if (!post) return false;
  if (post.finished) return true;
  return post.firstPitchAt != null && Date.parse(post.firstPitchAt) <= nowMs;
}

/** A pick league with a member cap this big reads as open entry, not a seat count (review of #2349). */
export const OPEN_ENTRY_CAP = 100;

const JOINABLE_DRAFT = ["setup", "predraft"];
// The seat rule's home is shared/hosted/join.ts (JOIN-10); these names stay importable from here.
export { OPEN_STATES, DRAFT_UNDER_WAY_MESSAGE, joinBlockedByDraft };

/** Joinable today by the join route's rules: a dynasty league seats managers in season, other draft kinds close at the draft. */
export function joinableState(kind: string, state: string): boolean {
  if (isDraftKind(kind) && !isDynasty({ kind })) return JOINABLE_DRAFT.includes(state);
  return (OPEN_STATES as readonly string[]).includes(state);
}

/**
 * The one exclusion rule for the three public listings, /api/hosted/public, /api/hosted/open-leagues and
 * /api/hosted/market (WP10 10.18, Oct 3 2026): never a sample league, a sandbox copy, an admin test league (testDraft.ts),
 * a closed league or a public room FanRanked closed (Best Ball 40 plan E2). Each
 * listing keeps its own inclusion test (public only, or public or Looking for Managers) and its seat rules. The
 * site-run One and Done pool stays in unless the caller leaves it out, as open-leagues does (the pool has its own
 * home on /leagues). Pure.
 */
export function listableLeagues<T extends { state: string | null; visibility?: string | null; settings: any }>(rows: T[], opts: { sitePool?: boolean } = {}): T[] {
  return rows.filter((l) => !isSample(l) && !isDemoLeague(l) && !sandboxOf(l.settings) && !isTestLeague(l.settings) && !roomClosedAt(l.settings) && (OPEN_STATES as readonly string[]).includes(l.state ?? "") && (opts.sitePool !== false || !isSitePool(l)));
}

/** Sort: a dated draft (or entry lock) soonest first, then the undated, newest league first. Pure. */
export function sortOpenLeagues<T extends { scheduledAt: string | null; entryLockAt: string | null; createdAt: string }>(rows: T[]): T[] {
  const when = (r: T) => { const v = r.scheduledAt ?? r.entryLockAt; return v ? Date.parse(v) : null; };
  return [...rows].sort((a, b) => {
    const wa = when(a), wb = when(b);
    if (wa != null && wb != null && wa !== wb) return wa - wb;
    if (wa != null && wb == null) return -1;
    if (wa == null && wb != null) return 1;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

export function scoringOf(l: any): string | null {
  const s = l.settings ?? {};
  if (isDynasty(l)) return s.scoring?.format ?? null;
  if (l.kind === "playoff_draft") return s.game?.format ?? "points";
  return "points";
}

/** A season's postseason facts from the day schedule; null when the season has no Wild Card date on file. */
async function loadPostseason(db: HostedDb, year: number, nowMs: number): Promise<PostseasonFacts | null> {
  const start = POSTSEASON_START[year];
  if (!start) return null;
  const games = await gamesBetween(db, `${year}-09-15`, `${year}-11-15`).catch(() => [] as ScheduleGame[]);
  return postseasonFacts(year, start, games, nowMs);
}

/** Display names for the commissioners: display name, then username, then first and last name. Never the email. */
export async function hostNames(db: HostedDb, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  try {
    const rows = await (db as any).select({ id: users.id, displayName: users.displayName, username: users.username, firstName: users.firstName, lastName: users.lastName }).from(users).where(inArray(users.id, ids));
    for (const u of rows) {
      const full = [u.firstName, u.lastName].map((x: any) => String(x ?? "").trim()).filter(Boolean).join(" ");
      const pick = [u.displayName, u.username, full].map((x) => String(x ?? "").trim()).find((x) => x.length >= 2);
      if (pick) out.set(u.id, pick);
    }
  } catch (err: any) {
    // A database without the users table (the pglite tests, pg code 42P01) falls back to the commissioner's
    // team name quietly; anything else is logged and falls back the same way.
    const code = err?.code ?? err?.cause?.code;
    if (code !== "42P01") console.error("[open-leagues] host names failed:", err);
  }
  return out;
}

/** Seats and open entry for any list card: a big pick pool reads "Open entry" with no count. Pure. */
export function seatFacts(l: { kind?: string | null; settings?: any }, franchises: { id: string; userId: string | null }[]) {
  const c = openSeatsOf(l, franchises);
  const entryOpen = isPickKind(l.kind) && c.seats >= OPEN_ENTRY_CAP;
  return { seats: c.seats, claimed: c.claimed, open: c.open, openSeats: entryOpen ? null : c.open, entryOpen };
}

// The route's one-minute cache lives here so a visibility or listing change can clear it (review of #2349).
let cache: { at: number; body: OpenLeaguesBody } | null = null;
const CACHE_MS = 60_000;

/** listOpenLeagues behind a one-minute in-process cache. */
export async function cachedOpenLeagues(db: HostedDb, nowMs: number): Promise<OpenLeaguesBody> {
  if (!cache || Date.now() - cache.at > CACHE_MS) cache = { at: Date.now(), body: await listOpenLeagues(db, nowMs) };
  return cache.body;
}

/** Drop the cache: the next request rebuilds the list. Called when a league's visibility or listing changes. */
export function bustOpenLeaguesCache(): void { cache = null; }

export async function listOpenLeagues(db: HostedDb, nowMs: number): Promise<OpenLeaguesBody> {
  const year = Number(etDate(nowMs).slice(0, 4));
  const rows = await (db as any).select().from(hostedLeagues).where(and(
    inArray(hostedLeagues.seasonYear, [year, year + 1]),
    inArray(hostedLeagues.state, [...OPEN_STATES]),
    ne(hostedLeagues.visibility, "sample"),
    or(eq(hostedLeagues.visibility, "public"), sql`coalesce(${hostedLeagues.settings} -> 'marketplace' ->> 'listed', 'false') = 'true'`),
    ofSport("baseball"), // football rooms list under /football only (spec 4.9)
  )).orderBy(desc(hostedLeagues.createdAt));
  // The site-run One and Done pool (settings.sitePool, sitePool.ts) has its own home on /leagues and never lists here.
  // The shared exclusions (listableLeagues), then this listing's own rules: invite-by-claim-link leagues stay out, and the kind's joinable states apply.
  const leagues = listableLeagues(rows as any[], { sitePool: false }).filter((l: any) => l.settings?.membership?.openJoin !== false && joinableState(l.kind ?? "dynasty", l.state));
  const ids = leagues.map((l: any) => l.id);
  const franchises = ids.length ? await (db as any).select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, userId: hostedFranchises.userId, name: hostedFranchises.name }).from(hostedFranchises).where(inArray(hostedFranchises.leagueId, ids)) : [];
  const drafts = ids.length ? await (db as any).select({ leagueId: hostedDrafts.leagueId, scheduledAt: hostedDrafts.scheduledAt, createdAt: hostedDrafts.createdAt }).from(hostedDrafts)
    .where(and(inArray(hostedDrafts.leagueId, ids), eq(hostedDrafts.status, "scheduled"))).orderBy(desc(hostedDrafts.createdAt)) : [];
  const names = await hostNames(db, Array.from(new Set(leagues.map((l: any) => String(l.commissionerUserId)))));
  const post = new Map<number, PostseasonFacts | null>();
  const years = Array.from(new Set([year, ...leagues.filter((l: any) => l.mode === "postseason").map((l: any) => Number(l.seasonYear))]));
  for (const y of years) post.set(y, await loadPostseason(db, y, nowMs));

  const out: OpenLeague[] = [];
  for (const l of leagues) {
    const mine = franchises.filter((f: any) => f.leagueId === l.id);
    const draftKind = isDraftKind(l.kind ?? "dynasty");
    const { seats, claimed, open, openSeats, entryOpen } = seatFacts(l, mine);
    if (open <= 0) continue;
    const draft = drafts.find((d: any) => d.leagueId === l.id && d.scheduledAt);
    // A draft league whose start time passed without the draft running leaves the list.
    if (draftKind && draft && new Date(draft.scheduledAt).getTime() <= nowMs) continue;
    const pick = isPickKind(l.kind);
    // A postseason pick pool (October Box, One and Done) leaves the list once its entries lock at the first Wild Card
    // pitch, or once that postseason is over.
    if (pick && l.mode === "postseason" && postseasonEntryClosed(post.get(Number(l.seasonYear)) ?? null, nowMs)) continue;
    const commishTeam = mine.find((f: any) => f.userId === l.commissionerUserId)?.name;
    const number = leagueNumberOf(l);
    out.push({
      id: l.id, number, name: l.name, kind: l.kind ?? "dynasty", leagueType: l.leagueType, format: hostedFormatOf(l), formatName: hostedFormatLabelOf(l), mode: l.mode, seasonYear: Number(l.seasonYear), state: l.state,
      scoring: scoringOf(l), tier: l.kind === "playoff_draft" && typeof l.settings?.game?.setupTier === "string" ? l.settings.game.setupTier : null,
      seats, claimed, openSeats, entryOpen,
      pitch: resolveMarketplace(l.settings).blurb.trim(),
      inviteCode: l.inviteCode,
      scheduledAt: draft ? new Date(draft.scheduledAt).toISOString() : null,
      entryLockAt: pick && l.mode === "postseason" ? post.get(Number(l.seasonYear))?.firstPitchAt ?? null : null,
      hostName: runByFanRanked(l.settings) ? SITE_HOST_NAME : names.get(String(l.commissionerUserId)) ?? (commishTeam ? String(commishTeam) : "The commissioner"),
      lookInside: draftKind ? `/leagues/public/${number ?? l.id}` : null,
      sample: false,
      createdAt: new Date(l.createdAt).toISOString(),
    });
  }
  return { leagues: sortOpenLeagues(out), postseason: post.get(year) ?? null };
}
