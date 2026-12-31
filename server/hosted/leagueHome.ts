/**
 * The signed-in /leagues home: one card per
 * league with the number that matters, the next clocked deadline, one
 * action and the chat state, plus the per-member "hide this league" flag.
 *
 * Every card comes from data the league pages already keep: franchises,
 * finalized matchups (standing), the current week's matchup (this week),
 * the schedule's first pitch (lineup and pick locks), scheduled drafts and
 * the league chat. Nothing here writes except setLeagueHidden, which stores
 * the flag on the league's settings JSON next to notifyPrefs (no migration).
 */
import { withPodiumDecision } from "@shared/hosted/commishOverrides";
import { isCoCommissioner } from "@shared/hosted/commissioners";
import { and, asc, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { KindSport } from "../../shared/hosted/funRules";
import { ofSport } from "./leagueScope";
import { notPrivateLines } from "./chatChannels";
import { clockNow, frozenMsFor, runWithClock } from "../lib/clock";
import { createBoundedCache } from "../cache";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedLeagueChat } from "../../shared/models/hostedLeagueChat";
import { hostedDailyPicks } from "../../shared/models/hostedFun";
import { etDate, shiftIsoDay } from "../../shared/hosted/etTime";
import { isSample } from "./leagueViewer";
import { demoClockMs, demoSettingsOf } from "./demoLeagues";
import { closedSeasons } from "../../shared/hosted/seasonHistory";
import { periodRecord } from "../../shared/hosted/matchupOrder";
import { POSTSEASON_START, resolveCalendar } from "../../shared/hosted/calendar";
import type { HostedDb } from "./core/db";
import { h2hStandings, currentWeek } from "./seasonEngine";
import { cachedWeekPreview } from "./seasonReadCache";
import { leagueCardStatus, leagueUrl } from "./fun/onboarding";
import { ensureLeagueNumbers, ensureLeagueNumbersThrottled, leagueNumberOf } from "./fun/leagueNumber";
import { earliestLockMs } from "./fun/daySchedule";
import { ownedFranchises } from "./actingFranchise";
import { attachCoManagers, managedTeamsWhere } from "./teamManagers";
import { isSiteHosted, isSitePool } from "../../shared/hosted/siteHosted";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { franchiseLogo } from "../../shared/hosted/franchiseLogo";
import { tableExists } from "./schemaProbe";
import { playerNamesFor } from "./transactions";
import type { StandingsRow } from "./fun/standingsRows";
import { longBallUnit } from "../../shared/hosted/longBallUnit";
import { hostedFormatOf, hostedFormatLabelOf, type HostedFormat } from "../../shared/hosted/leagueType";
import { draftRoomPathFor, isFunKind, isSeasonKind } from "../../shared/hosted/funRules";
import { roundOneSlot } from "../../shared/hosted/draftMath";
import { h2hStandingsApply, scoringStyleOf, type ScoringStyle } from "../../shared/hosted/standings";
import { isTestLeague } from "../../shared/hosted/testDraft";
import { ordinal } from "@shared/hosted/ordinal";

export type HomeGroup = "in_season" | "october" | "setting_up" | "done";

/** A demo league's card carries its day; every other card leaves the key out, so the website's answer for it is unchanged. */
const demoDateOf = (league: { settings?: unknown }): { demoDate?: string } => {
  const demo = demoSettingsOf(league);
  return demo ? { demoDate: demo.today } : {};
};

export interface HomeNext {
  kind: "lineup" | "draft" | "pick" | "entries";
  /** ISO time the clock runs out. Only clocked deadlines appear here. */
  at: string;
  label: string;
  detail?: string;
}

export interface LeagueHomeCard {
  id: string;
  number: number | null;
  href: string;
  name: string;
  kind: string;
  mode: string;
  leagueType: string;
  /** The league's format among the nine. */
  format: HostedFormat;
  /** The format by name as a page prints it (hostedFormatLabelOf): the format's own, and Contract for a league on contracts, whose key is the league it is saved as. */
  formatName: string;
  /** The league's scoring format among the five, null outside the season kinds. */
  scoring: ScoringStyle | null;
  teamCount: number;
  seasonYear: number;
  state: string;
  group: HomeGroup;
  isCommissioner: boolean;
  sandbox: boolean;
  /** The site's One and Done pool (settings.sitePool). The home page's Your Leagues card leaves it out even after it closes. */
  sitePool: boolean;
  hidden: boolean;
  /** Closed FINISHED_HIDE_DAYS or more ago and not shown again by the member: the list folds it behind Show Finished Leagues (WP10 10.10). */
  finished: boolean;
  myTeam: string | null;
  /** The team's uploaded logo (settings.logos), null when it has none. */
  myLogo: string | null;
  /** The team this card is for (multiple teams per manager, Sep 26 2026): one card per team, null for a commissioner without one. */
  franchiseId: string | null;
  /** How many teams the member runs in this league; above 1 the client opens the league acting as franchiseId. */
  myTeamCount: number;
  /** Unique per card: the league id, plus the team id when the member runs several. */
  key: string;
  seats: { claimed: number; members: number };
  standing: { rank: number; w: number; l: number; t: number } | null;
  /** oppStanding: the opponent's place and record, for the head-to-head card. */
  thisWeek: { week: number; opponent: string; mine: number; theirs: number; ties: number; scoring: "categories" | "points"; live: boolean; oppStanding?: { rank: number; w: number; l: number; t: number } | null; oppLogo?: string | null } | null;
  /** Fun formats: the team's place from the format's own standings, the leader's total and the unit. */
  place: { rank: number; of: number; total: number | null; leader: number | null; unit: "pts" | "ft" } | null;
  /** One and Done: today's picks by slot (H hitter, P pitcher), names best effort. */
  picksToday: { slot: "H" | "P"; name: string }[] | null;
  /** The most recent season this team won the league, for the gold banner; null when it never has. */
  title: number | null;
  draft: { at: string | null; status: string | null; pick: number | null } | null;
  /** The league's latest draft, the one `draft` describes; null with no draft. */
  draftId: string | null;
  next: HomeNext | null;
  action: { label: string; href: string };
  chat: { lastAt: string | null; recent: number };
  /** Opening Day (ISO) for a season league that has drafted and not begun; the key is absent on every other league. */
  opensOn?: string;
  /** A demo league's day (server/hosted/demo, settings.demo.today); the key is absent on every other league. */
  demoDate?: string;
}

export interface LeagueHomeDeps {
  /** One sport's leagues only; every sport's when left out (the apps' league list). */
  sport?: KindSport;
  nowMs?: number;
  /** Earliest first pitch on an ET date (ms), or null when nothing is scheduled. */
  earliestLock?: (db: HostedDb, date: string) => Promise<number | null>;
  /** Live category/points totals for the current week (previewWeek). Off in tests. */
  liveScores?: boolean;
  /** A fun league's ranked standings (standingsRows with the production player lookup). Off when absent. */
  funStandings?: (league: any, franchises: { id: string; name: string; userId: string | null }[]) => Promise<StandingsRow[]>;
  /**
   * A Season Points or Rotisserie league's rows, best first. With this a card of those formats reads its place from
   * them and skips the head-to-head table, which has no games to count there. The app's My Leagues deck passes it
   * (server/routes/appApi.routes.ts); the website's home does not, so its cards stay as they were.
   */
  seasonRows?: (league: any) => Promise<{ franchiseId: string; points: number }[]>;
}

/** Fun standings run every format's scoring; the home refetches every few minutes, so one read serves 90 seconds. */
const FUN_CACHE_MS = 90_000;
const funCache = createBoundedCache<{ at: number; rows: StandingsRow[] }>({ name: "hosted-fun-standings", maxEntries: 2_000 });
async function cachedFunStandings(deps: LeagueHomeDeps, league: any, franchises: any[], nowMs: number): Promise<StandingsRow[] | null> {
  if (!deps.funStandings) return null;
  const hit = funCache.get(league.id);
  if (hit && nowMs - hit.at < FUN_CACHE_MS) return hit.rows;
  const rows = await deps.funStandings(league, franchises.map((f) => ({ id: f.id, name: f.name, userId: f.userId ?? null })));
  funCache.set(league.id, { at: nowMs, rows }, FUN_CACHE_MS);
  return rows;
}


/** The newest archived season each franchise won (awards.champion), and when each league's newest archive row
 *  was written (the closing time a league without settings.history falls back to), across these leagues. */
async function archiveFacts(db: HostedDb, leagueIds: string[], settingsOf: (leagueId: string) => unknown): Promise<{ titles: Map<string, number>; archivedAt: Map<string, number> }> {
  const titles = new Map<string, number>();
  const archivedAt = new Map<string, number>();
  if (!leagueIds.length || !(await tableExists(db, "hosted_season_archive"))) return { titles, archivedAt };
  const rows = await db.select({ leagueId: hostedSeasonArchive.leagueId, season: hostedSeasonArchive.season, awards: hostedSeasonArchive.awards, rolledAt: hostedSeasonArchive.rolledAt })
    .from(hostedSeasonArchive).where(inArray(hostedSeasonArchive.leagueId, leagueIds));
  for (const r of rows) {
    const champ = (withPodiumDecision(r, settingsOf(r.leagueId)).awards as { champion?: unknown } | null)?.champion;
    if (typeof champ === "string" && Number(r.season) > (titles.get(champ) ?? 0)) titles.set(champ, Number(r.season));
    const at = r.rolledAt ? new Date(r.rolledAt).getTime() : NaN;
    if (Number.isFinite(at) && at > (archivedAt.get(r.leagueId) ?? 0)) archivedAt.set(r.leagueId, at);
  }
  return { titles, archivedAt };
}

/** A closed league leaves the member's list this long after it closed, unless the member shows it (WP10 10.10). */
export const FINISHED_HIDE_DAYS = 30;
const CLOSED_STATES = new Set(["offseason", "complete"]);

/** When the league last closed a season (ms): the newest settings.history closedAt, else the newest archive row. Null when nothing says. Pure. */
export function closedAtOf(settings: any, archivedAtMs: number | null | undefined): number | null {
  const history = closedSeasons(settings?.history);
  let at: number | null = null;
  for (const h of history) {
    const t = h?.closedAt ? Date.parse(String(h.closedAt)) : NaN;
    if (Number.isFinite(t) && (at == null || t > at)) at = t;
  }
  return at ?? (archivedAtMs != null && Number.isFinite(archivedAtMs) ? archivedAtMs : null);
}

/** Finished: a closed league whose closing time is FINISHED_HIDE_DAYS or more behind now. The server decides; the client only renders. Pure. */
export function isFinished(l: { state: string }, closedAtMs: number | null, nowMs: number): boolean {
  return CLOSED_STATES.has(l.state) && closedAtMs != null && nowMs - closedAtMs >= FINISHED_HIDE_DAYS * 86_400_000;
}

/** The member asked to keep seeing a finished league (memberPrefs[userId].showFinished). */
export function showsFinishedFor(settings: any, userId: string): boolean {
  return settings?.memberPrefs?.[userId]?.showFinished === true;
}

/** First Wild Card game day per season, the entry lock for October pools
 *  when the schedule has not been loaded yet. */
const WILD_CARD_DATE: Record<number, string> = POSTSEASON_START;

const FORMAT_LABEL: Record<string, string> = {
  dynasty: "Dynasty",
  long_ball: "Long Ball",
  one_and_done: "One and Done",
  october_box: "October Box Pool",
  playoff_draft: "Playoff Draft",
};
export function formatLabel(kind: string | null | undefined): string {
  return FORMAT_LABEL[kind ?? ""] ?? (kind ?? "League");
}

/** Which section of the home a league sits in. */
export function homeGroup(l: { state: string; mode: string }): HomeGroup {
  if (l.state === "offseason") return "done";
  if (l.mode === "postseason") return "october";
  if (l.state === "in_season") return "in_season";
  return "setting_up";
}

/** The member's own hide flag, stored on the league settings (memberPrefs[userId].hidden). */
export function isHiddenFor(settings: any, userId: string): boolean {
  return settings?.memberPrefs?.[userId]?.hidden === true;
}

/** Hide or show a league for one member. Showing a closed league also marks it showFinished, so the 30-day
 *  auto-hide (isFinished) leaves it alone; hiding clears that mark. */
export async function setLeagueHidden(db: HostedDb, league: { id: string; state?: string; settings: any }, userId: string, hidden: boolean): Promise<boolean> {
  const prefs: Record<string, any> = { ...((league.settings ?? {}).memberPrefs ?? {}) };
  const mine: Record<string, any> = { ...(prefs[userId] ?? {}) };
  if (hidden) { mine.hidden = true; delete mine.showFinished; }
  else { delete mine.hidden; if (CLOSED_STATES.has(league.state ?? "")) mine.showFinished = true; }
  if (Object.keys(mine).length > 0) prefs[userId] = mine; else delete prefs[userId];
  const settings = { ...(league.settings ?? {}), memberPrefs: prefs };
  await db.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  return hidden;
}

/** Cards for every league the member owns a franchise in or commissions; `deps.sport` keeps one sport's. */
export async function leagueHomeCards(db: HostedDb, userId: string, deps: LeagueHomeDeps = {}): Promise<LeagueHomeCard[]> {
  const nowMs = deps.nowMs ?? clockNow();
  const earliestLock = deps.earliestLock ?? earliestLockMs;
  const liveScores = deps.liveScores ?? true;
  const today = etDate(nowMs);
  const tomorrow = etDate(nowMs, 1);

  // The leagues where they run a team, as its owner or a co-manager (teamManagers.ts).
  const owned = await db
    .select({ leagueId: hostedFranchises.leagueId })
    .from(hostedFranchises)
    .where(await managedTeamsWhere(db, userId));
  const ownedIds: string[] = owned.map((o) => o.leagueId);
  // Speed build: the numbering probe scans every league, so the home runs it at most once a minute;
  // a league here still without a number is numbered now and re-read.
  await ensureLeagueNumbersThrottled(db).catch(() => 0);
  // The leagues they run: as the commissioner, or as a co-commissioner, team or not.
  const runs = or(eq(hostedLeagues.commissionerUserId, userId), sql`(${hostedLeagues.settings} -> 'commissioners' -> 'co') @> jsonb_build_array(${userId}::text)`);
  const readLeagues = (): Promise<any[]> => db
    .select()
    .from(hostedLeagues)
    .where(and(ownedIds.length > 0 ? or(runs, inArray(hostedLeagues.id, ownedIds)) : runs, deps.sport ? ofSport(deps.sport) : undefined));
  let found = await readLeagues();
  if (found.some((l) => leagueNumberOf(l) == null) && (await ensureLeagueNumbers(db).catch(() => 0)) > 0) found = await readLeagues();
  // FanRanked-hosted leagues and the sample leagues belong to the site: only a member with a
  // team there sees them here. Admins get the hosted ones in their own list; samples live at /leagues/sample.
  // Admin test leagues (testDraft.ts) never show here, team or not: the admin reaches them from Admin > Test Draft.
  const leagues = found.filter((l) => !isTestLeague(l.settings) && (!(isSiteHosted(l.settings) || l.visibility === "sample") || ownedIds.includes(l.id)));
  if (leagues.length === 0) return [];
  const leagueIds = leagues.map((l) => l.id);

  const [status, franchises, chatRows, draftRows] = await Promise.all([
    leagueCardStatus(db, leagueIds),
    db
      .select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, name: hostedFranchises.name, userId: hostedFranchises.userId, draftPosition: hostedFranchises.draftPosition })
      .from(hostedFranchises)
      .where(inArray(hostedFranchises.leagueId, leagueIds)),
    db
      .select({
        leagueId: hostedLeagueChat.leagueId,
        lastAt: sql<string | null>`max(${hostedLeagueChat.createdAt})`,
        recent: sql<string>`count(*) filter (where ${hostedLeagueChat.userId} <> ${userId} and ${hostedLeagueChat.userId} <> 'system' and ${hostedLeagueChat.createdAt} > ${new Date(nowMs - 24 * 3_600_000)})`,
      })
      .from(hostedLeagueChat)
      // A commissioners' channel (chat channels, migration 0125) never counts toward a row every member sees.
      .where(and(inArray(hostedLeagueChat.leagueId, leagueIds), await notPrivateLines(db)))
      .groupBy(hostedLeagueChat.leagueId),
    db
      .select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, draftOrder: hostedDrafts.draftOrder, status: hostedDrafts.status, poolFilter: hostedDrafts.poolFilter })
      .from(hostedDrafts)
      .where(inArray(hostedDrafts.leagueId, leagueIds)),
  ]);
  await attachCoManagers(db, franchises, leagueIds);
  const chatById = new Map<string, { lastAt: string | null; recent: number }>();
  for (const r of chatRows) chatById.set(r.leagueId, { lastAt: r.lastAt ? new Date(r.lastAt).toISOString() : null, recent: Number(r.recent ?? 0) });
  const draftById = new Map<string, any>();
  for (const d of draftRows) draftById.set(d.id, d);
  const { titles, archivedAt } = await archiveFacts(db, leagueIds, (id) => leagues.find((l) => l.id === id)?.settings).catch(() => ({ titles: new Map<string, number>(), archivedAt: new Map<string, number>() }));

  // One and Done: which of today's slots each of this member's teams has filled.
  const myFranchiseIds = ownedFranchises(franchises, userId).map((f) => f.id);
  const picksToday = new Map<string, Set<string>>();
  const pickRows: { franchiseId: string; slot: string; playerId: string | null }[] = [];
  if (myFranchiseIds.length > 0) {
    const picks = await db
      .select({ franchiseId: hostedDailyPicks.franchiseId, slot: hostedDailyPicks.slot, playerId: hostedDailyPicks.playerId })
      .from(hostedDailyPicks)
      .where(and(
        inArray(hostedDailyPicks.franchiseId, myFranchiseIds),
        eq(hostedDailyPicks.gameDate, today),
        inArray(hostedDailyPicks.status, ["pending", "locked", "scored"]),
      ));
    for (const p of picks) {
      if (!picksToday.has(p.franchiseId)) picksToday.set(p.franchiseId, new Set());
      picksToday.get(p.franchiseId)!.add(p.slot);
      pickRows.push(p);
    }
  }
  const pickNames = pickRows.length ? await playerNamesFor(db, pickRows.map((p) => p.playerId)) : {};

  // First pitch today and tomorrow, fetched once and only when a league needs it.
  let lockToday: number | null | undefined;
  let lockTomorrow: number | null | undefined;
  const nextFirstPitch = async (): Promise<number | null> => {
    if (lockToday === undefined) lockToday = await earliestLock(db, today);
    if (lockToday != null && lockToday > nowMs) return lockToday;
    if (lockTomorrow === undefined) lockTomorrow = await earliestLock(db, tomorrow);
    return lockTomorrow != null && lockTomorrow > nowMs ? lockTomorrow : null;
  };

  const cards: LeagueHomeCard[] = [];
  for (const l of leagues) {
    // One card per team the member runs here (first by draft position), or one team-less card for a commissioner.
    const mineHere = ownedFranchises(franchises.filter((f) => f.leagueId === l.id), userId);
    for (const mine of (mineHere.length ? mineHere : [null]) as any[]) {
      const st = status.get(l.id) ?? { claimed: 0, members: 0, draftAt: null, draftStatus: null, draftId: null };
      // A sample league runs on its frozen day (settings.sample.today), as its own pages do: the deck's week and score
      // come from that day, not the real one, so the card and the league agree.
      const frozen = isSample(l) ? frozenMsFor(l.settings) : null;
      // A demo league (server/hosted/demo) runs on its own clock with the demo cut, as its own pages do; it can be played,
      // so it counts down to its own next lineup lock.
      const demoMs = frozen == null ? demoClockMs(l) : null;
      const leagueToday = frozen != null ? etDate(frozen) : demoMs != null ? etDate(demoMs) : today;
      const onLeagueClock = <T,>(read: () => Promise<T>): Promise<T> => (frozen != null ? runWithClock(frozen, read) : demoMs != null ? runWithClock(demoMs, read, { asOf: true }) : read());
      // A co-commissioner gets the commissioner's card: Finish Setup and the setup state. The engines
      // still decide what each one may do; this is only how the card reads.
      const isCommissioner = l.commissionerUserId === userId || isCoCommissioner(l, userId);
      const group = homeGroup(l);
      const finished = isFinished(l, closedAtOf(l.settings, archivedAt.get(l.id)), nowMs) && !showsFinishedFor(l.settings, userId);
      const href = leagueUrl(l);
      const number = leagueNumberOf(l);

      // Standing and this week: head-to-head leagues in season.
      let standing: LeagueHomeCard["standing"] = null;
      let thisWeek: LeagueHomeCard["thisWeek"] = null;
      // Drafted in December, first game in March: the league is open, but no week is under way and nothing is live.
      const openingDay = l.state === "in_season" && l.kind === "dynasty" ? resolveCalendar(l.settings?.calendar, Number(l.seasonYear), l.mode === "postseason" ? "postseason" : "season").openingDay : null;
      const opensOn = openingDay && leagueToday < openingDay ? openingDay : null;
      const seasonRanked = !!deps.seasonRows && l.kind === "dynasty" && !h2hStandingsApply(l.settings?.scoring?.format);
      if (l.state === "in_season" && l.kind === "dynasty" && mine && !seasonRanked) {
        try {
          const rows = await h2hStandings(db, l.id);
          const idx = rows.findIndex((r) => r.franchiseId === mine.id);
          if (idx >= 0) standing = { rank: idx + 1, w: rows[idx].w, l: rows[idx].l, t: rows[idx].t };
          const standingOf = (fid: string) => { const i = rows.findIndex((r) => r.franchiseId === fid); return i >= 0 ? { rank: i + 1, w: rows[i].w, l: rows[i].l, t: rows[i].t } : null; };
          const week = opensOn ? null : await currentWeek(db, l.id, leagueToday);
          if (week != null) {
            const gameRows: any[] = await db
              .select({ id: hostedMatchups.id, week: hostedMatchups.week, franchiseA: hostedMatchups.franchiseA, franchiseB: hostedMatchups.franchiseB, status: hostedMatchups.status, result: hostedMatchups.result })
              .from(hostedMatchups)
              .where(and(eq(hostedMatchups.leagueId, l.id), eq(hostedMatchups.week, week), or(eq(hostedMatchups.franchiseA, mine.id), eq(hostedMatchups.franchiseB, mine.id))))
              .orderBy(asc(hostedMatchups.createdAt), asc(hostedMatchups.id));
            const m = gameRows[0];
            if (m && m.franchiseB) {
              let result: any = m.status === "final" ? m.result : null;
              let live = false;
              if (!result && liveScores) {
                // The Matchups tab's cached week (seasonReadCache.ts), so the card and the tab show one score.
                const preview = await onLeagueClock(() => cachedWeekPreview(db, l, week, leagueToday));
                const hit = preview.find((p) => p.matchup.id === m.id);
                if (hit) { result = hit.result; live = !!hit.live; }
              }
              const opponentId = m.franchiseA === mine.id ? m.franchiseB : m.franchiseA;
              const opponent = franchises.find((f) => f.id === opponentId)?.name ?? "Opponent";
              const oppStanding = standingOf(opponentId);
              const oppLogo = franchiseLogo(l.settings, opponentId);
              if (result && result.kind !== "bye") {
                const iAmA = m.franchiseA === mine.id;
                if (result.kind === "h2h_points") {
                  const a = Number(result.a ?? 0), b = Number(result.b ?? 0);
                  thisWeek = { week, opponent, mine: iAmA ? a : b, theirs: iAmA ? b : a, ties: 0, scoring: "points", live, oppStanding, oppLogo };
                } else {
                  const w = Number(result.wins ?? 0), lo = Number(result.losses ?? 0), t = Number(result.ties ?? 0);
                  thisWeek = { week, opponent, mine: iAmA ? w : lo, theirs: iAmA ? lo : w, ties: t, scoring: "categories", live, oppStanding, oppLogo };
                }
              } else {
                thisWeek = { week, opponent, mine: 0, theirs: 0, ties: 0, scoring: "categories", live: true, oppStanding, oppLogo };
              }
              // Several opponents a week: every home card reads these fields, so they carry the week's record, not one game.
              if (thisWeek && gameRows.length > 1) {
                const games = gameRows.filter((g) => g.franchiseB);
                const record = periodRecord(games.map((g) => ({ franchiseA: g.franchiseA, franchiseB: g.franchiseB, result: g.status === "final" ? g.result : null })), mine.id, false);
                thisWeek = { ...thisWeek, opponent: `${games.length} Opponents`, mine: record.w, theirs: record.l, ties: record.t, scoring: "categories", oppStanding: null, oppLogo: null };
              }
            }
          }
        } catch (err) {
          console.warn(`[league-home] standings for ${l.id} failed:`, err);
        }
      }

      // MLB fun formats: place, total and the leader's total from the format's own standings (football ranks elsewhere). Hidden leagues skip the work.
      let place: LeagueHomeCard["place"] = null;
      const hidden = isHiddenFor(l.settings, userId);
      if (mine && !hidden && isFunKind(l.kind) && l.state !== "setup" && l.state !== "predraft" && l.state !== "drafting") {
        try {
          const rows = await onLeagueClock(() => cachedFunStandings(deps, l, franchises.filter((f) => f.leagueId === l.id), frozen ?? demoMs ?? nowMs));
          const me = rows?.find((r) => r.franchiseId === mine.id);
          if (rows && me) place = { rank: me.rank, of: rows.length, total: me.total, leader: rows[0]?.total ?? null, unit: l.kind === "long_ball" ? longBallUnit((l.settings as any)?.game) : "pts" };
        } catch (err) {
          console.warn(`[league-home] fun standings for ${l.id} failed:`, err);
        }
      }
      if (mine && !hidden && seasonRanked && l.state === "in_season") {
        try {
          const rows = await onLeagueClock(() => deps.seasonRows!(l));
          const at = rows.findIndex((r) => r.franchiseId === mine.id);
          if (at >= 0) place = { rank: at + 1, of: rows.length, total: rows[at].points, leader: rows[0]?.points ?? null, unit: "pts" };
        } catch (err) {
          console.warn(`[league-home] season standings for ${l.id} failed:`, err);
        }
      }
      const picksTodayMine = l.kind === "one_and_done" && mine
        ? pickRows.filter((p) => p.franchiseId === mine.id).sort((a, b) => a.slot.localeCompare(b.slot))
          .map((p) => ({ slot: (p.slot === "P" ? "P" : "H") as "H" | "P", name: (p.playerId && pickNames[p.playerId]) || (p.slot === "P" ? "Pitcher picked" : "Hitter picked") }))
        : null;
      // The gold banner: an archived title, or a finished fun league this team leads.
      let title: number | null = mine ? titles.get(mine.id) ?? null : null;
      if (mine && title == null && place?.rank === 1 && (l.state === "offseason" || l.state === "complete")) title = l.seasonYear;

      // Draft: scheduled time and the member's pick slot, once the order is set (none while a random draw waits).
      let draft: LeagueHomeCard["draft"] = null;
      if (st.draftId) {
        draft = { at: st.draftAt, status: st.draftStatus, pick: roundOneSlot(draftById.get(st.draftId), mine?.id) };
      }

      // The next clocked deadline. Open loops with no clock (invites out, seats
      // open) never appear here.
      let next: HomeNext | null = null;
      if (draft?.status === "scheduled" && draft.at && new Date(draft.at).getTime() > (demoMs ?? nowMs)) {
        next = { kind: "draft", at: draft.at, label: "Draft Starts", detail: draft.pick ? `You pick ${ordinal(draft.pick)}` : undefined };
      } else if (l.state === "in_season" && demoMs != null) {
        // A demo league's next lineup lock is its own day's first pitch (or the next day's), on its clock.
        if (l.kind === "dynasty" && mine) {
          const today0 = await onLeagueClock(() => earliestLock(db, leagueToday));
          const at = today0 != null && today0 > demoMs ? today0 : await onLeagueClock(() => earliestLock(db, shiftIsoDay(leagueToday, 1)));
          if (at != null && at > demoMs) next = { kind: "lineup", at: new Date(at).toISOString(), label: "Lineup Locks" };
        }
      } else if (l.state === "in_season" && frozen == null) {
        // A sample league's day never comes round: no lineup lock or pick to count down to, as nothing can be set there.
        if (l.kind === "one_and_done" && mine) {
          const at = await nextFirstPitch();
          if (at != null) {
            const have = picksToday.get(mine.id) ?? new Set<string>();
            const both = have.has("H") && have.has("P");
            const forToday = lockToday != null && lockToday > nowMs;
            next = {
              kind: "pick",
              at: new Date(at).toISOString(),
              label: forToday ? (both ? "Picks in, Lock at First Pitch" : "Pick Due") : "Tomorrow's Pick",
              detail: forToday && !both ? `Missing ${[!have.has("H") ? "hitter" : null, !have.has("P") ? "pitcher" : null].filter(Boolean).join(" and ")}` : undefined,
            };
          }
        } else if ((l.kind === "dynasty" || l.kind === "playoff_draft") && mine) {
          const at = await nextFirstPitch();
          if (at != null) next = { kind: "lineup", at: new Date(at).toISOString(), label: "Lineup Locks" };
        }
      } else if (l.kind === "october_box" && mine && (l.state === "setup" || l.state === "predraft")) {
        const date = WILD_CARD_DATE[l.seasonYear];
        const at = date ? await earliestLock(db, date) : null;
        if (at != null && at > nowMs) next = { kind: "entries", at: new Date(at).toISOString(), label: "Entries Lock" };
      }

      // One action per card.
      let action: LeagueHomeCard["action"];
      // HQ-36: Open Draft Room opens the room, not the league page.
      if (next?.kind === "draft") action = { label: "Open Draft Room", href: st.draftId ? draftRoomPathFor(l, st.draftId) : href };
      else if (next?.kind === "lineup") action = { label: "Set Lineup", href: `${href}?tab=team` };
      // The button matches the deadline beside it: tomorrow's pick, or today's picks already in.
      else if (next?.kind === "pick") action = { label: next.label === "Tomorrow's Pick" ? "Make Tomorrow's Pick" : next.label.startsWith("Picks in") ? "Change Today's Picks" : "Make Today's Pick", href };
      else if (next?.kind === "entries") action = { label: "Pick Your Boxes", href };
      else if (group === "setting_up" && isCommissioner) action = { label: "Finish Setup", href: `${href}?tab=league` };
      else action = { label: "Open", href };

      cards.push({
        id: l.id,
        number,
        href,
        name: l.name,
        kind: l.kind,
        mode: l.mode,
        leagueType: l.leagueType,
        format: hostedFormatOf(l),
        formatName: hostedFormatLabelOf(l),
        scoring: isSeasonKind(l.kind) ? scoringStyleOf(l.settings) : null,
        teamCount: l.teamCount,
        seasonYear: l.seasonYear,
        state: l.state,
        group,
        isCommissioner,
        sandbox: l.settings?.sandbox === true,
        sitePool: isSitePool(l),
        hidden,
        finished,
        myTeam: mine?.name ?? null,
        myLogo: franchiseLogo(l.settings, mine?.id),
        franchiseId: mine?.id ?? null,
        myTeamCount: mineHere.length,
        key: mineHere.length > 1 && mine ? `${l.id}:${mine.id}` : l.id,
        seats: { claimed: st.claimed, members: st.members },
        standing,
        thisWeek,
        ...(opensOn ? { opensOn } : {}),
        place,
        picksToday: picksTodayMine,
        title,
        draft,
        draftId: st.draftId ?? null,
        next,
        action,
        chat: chatById.get(l.id) ?? { lastAt: null, recent: 0 },
        ...demoDateOf(l),
      });
    }
  }

  // Soonest deadline first inside a group; sandbox, finished and hidden leagues sink.
  const groupOrder: Record<HomeGroup, number> = { in_season: 0, october: 1, setting_up: 2, done: 3 };
  cards.sort((a, b) => {
    if (a.hidden !== b.hidden) return a.hidden ? 1 : -1;
    if (a.finished !== b.finished) return a.finished ? 1 : -1;
    if (groupOrder[a.group] !== groupOrder[b.group]) return groupOrder[a.group] - groupOrder[b.group];
    if (a.sandbox !== b.sandbox) return a.sandbox ? 1 : -1;
    const ta = a.next ? new Date(a.next.at).getTime() : Infinity;
    const tb = b.next ? new Date(b.next.at).getTime() : Infinity;
    if (ta !== tb) return ta - tb;
    return a.name.localeCompare(b.name) || (a.myTeam ?? "").localeCompare(b.myTeam ?? "");
  });
  return cards;
}

/**
 * The players on a member's hosted teams, with the leagues each one is in, for the home's Player News
 *. Leagues the member hid from their list are left out, and so are football leagues.
 */
export async function rosteredPlayersFor(db: HostedDb, userId: string): Promise<Map<string, string[]>> {
  const rows: any[] = await db
    .select({ playerId: hostedRosters.playerId, league: hostedLeagues.name, settings: hostedLeagues.settings })
    .from(hostedRosters)
    .innerJoin(hostedFranchises, eq(hostedFranchises.id, hostedRosters.franchiseId))
    .innerJoin(hostedLeagues, eq(hostedLeagues.id, hostedRosters.leagueId))
    .where(and(await managedTeamsWhere(db, userId), ofSport("baseball")));
  const out = new Map<string, string[]>();
  for (const r of rows) {
    if (isHiddenFor(r.settings, userId)) continue;
    const list = out.get(r.playerId) ?? [];
    if (!list.includes(r.league)) list.push(r.league);
    out.set(r.playerId, list);
  }
  return out;
}

// ── FanRanked-hosted leagues, for admins ────────────────────

export interface SiteHostedRow { id: string; number: number | null; name: string; kind: string; href: string; state: string; draftAt: string | null; claimed: number; teamCount: number; inviteCode: string }

/** Every FanRanked-hosted baseball league that is not finished, soonest draft first: the admin's list on /leagues. */
export async function siteHostedRows(db: HostedDb): Promise<SiteHostedRow[]> {
  const rows = await db.select().from(hostedLeagues)
    .where(and(sql`${hostedLeagues.settings} -> 'siteHosted' is not null`, ne(hostedLeagues.state, "complete"), ofSport("baseball")));
  if (!rows.length) return [];
  const ids = rows.map((l) => l.id);
  const [status, franchises] = await Promise.all([
    leagueCardStatus(db, ids),
    db.select({ leagueId: hostedFranchises.leagueId, userId: hostedFranchises.userId }).from(hostedFranchises).where(inArray(hostedFranchises.leagueId, ids)),
  ]);
  return rows.map((l) => {
    const st: any = status.get(l.id) ?? {};
    return {
      id: l.id, number: leagueNumberOf(l), name: l.name, kind: l.kind ?? "dynasty", href: leagueUrl(l), state: l.state,
      draftAt: st.draftAt && st.draftStatus !== "complete" ? new Date(st.draftAt).toISOString() : null,
      claimed: franchises.filter((f) => f.leagueId === l.id && f.userId).length,
      teamCount: Number(l.teamCount ?? 0), inviteCode: String(l.inviteCode ?? ""),
    };
  }).sort((a, b) => (a.draftAt ?? "9999").localeCompare(b.draftAt ?? "9999") || a.name.localeCompare(b.name));
}
