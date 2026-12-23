/**
 * Offseason Mode and Season Mode on the server. The rules
 * live in shared/hosted/seasonMode.ts; this module adds the schedule facts
 * only the database knows (the last matchup of the season and whether a
 * started week is still unscored), the gates the move and trade engines
 * call, and the commissioner switch.
 */
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { etDate } from "@shared/hosted/etTime";
import { hostedLeagues, hostedLeagueAudit, hostedDrafts } from "../../shared/models/hostedLeagues";
import { contractModeOn, faAuctionModeOf } from "@shared/hosted/keeperSalaryCap";
import { lastRolloverOf, rolledInto } from "@shared/hosted/contractOffseason";
import { blindAuctionWindowOf } from "./blindAuction";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { spreadOf } from "@shared/hosted/jsonRead";
import { resolveSeasonMode, seasonModeApplies, addsClosedMessage, type ScheduleFacts, type SeasonMode, type SeasonModeInfo } from "@shared/hosted/seasonMode";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { columnExists, tableExists } from "./schemaProbe";
import { leagueScoringWindows, type DayWindow } from "@shared/hosted/seasonWindow";
import { leagueById, lockLeagueSettings } from "./rows";

type LeagueLike = { id: string; kind?: string | null; mode?: string | null; state?: string; seasonYear?: number; settings?: unknown };
/** A league with what the mode reads: the row itself, or a caller's partial one that already held all of it. */
type FullLeague = LeagueLike & { state: string; seasonYear: number };

/** This season's schedule facts for the mode: the last matchup end and whether a started week is unscored. */
export async function scheduleFacts(db: HostedDb, league: { id: string; seasonYear: number }, today: string): Promise<ScheduleFacts> {
  if (!(await tableExists(db, "hosted_matchups"))) return {};
  const scope = (await columnExists(db, "hosted_matchups", "season_year"))
    ? and(eq(hostedMatchups.leagueId, league.id), or(eq(hostedMatchups.seasonYear, league.seasonYear), isNull(hostedMatchups.seasonYear)))
    : eq(hostedMatchups.leagueId, league.id);
  const [row]: { last: string | null; open: boolean | null }[] = await db.select({
    last: sql<string | null>`max(${hostedMatchups.endsOn})::text`,
    open: sql<boolean | null>`bool_or(${hostedMatchups.status} <> 'final' and ${hostedMatchups.startsOn} <= ${today}::date)`,
  }).from(hostedMatchups).where(scope);
  // The day the draft finished (the last step into in_season), which starts Season Mode before Opening Day.
  const [moved]: { at: Date }[] = await db.select({ at: hostedLeagueAudit.createdAt }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "state_transition"), sql`${hostedLeagueAudit.payload}->>'to' = 'in_season'`))
    .orderBy(desc(hostedLeagueAudit.createdAt)).limit(1);
  return { lastMatchupEnd: row?.last ?? null, unfinishedStarted: !!row?.open, inSeasonSince: moved?.at ? etDate(new Date(moved.at).getTime()) : null };
}

/**
 * The league's mode right now, or null for a league the modes do not cover. Loads the full row when the
 * caller passed a partial one (the gates often hold only id and settings).
 */
export async function seasonModeFor(db: HostedDb, league: LeagueLike, nowMs = clockNow()): Promise<SeasonModeInfo | null> {
  let full = league as FullLeague;
  if (league.state == null || league.seasonYear == null || league.kind === undefined) {
    const row = await leagueById(db, league.id);
    if (!row) return null;
    full = { ...row, settings: league.settings ?? row.settings };
  }
  if (!seasonModeApplies(full)) return null;
  const today = etDate(nowMs);
  let facts: ScheduleFacts = {};
  try { facts = await scheduleFacts(db, full, today); } catch (e) { console.warn("[seasonMode] schedule facts unavailable:", e); }
  const info = resolveSeasonMode(full, today, facts);
  // Only a contract league in Season Mode before Opening Day can be held by its Free-Agent Auction; nothing else pays for the read.
  if (info?.addsOpen && info.mode === "season" && today < info.openingDay && contractModeOn(full.settings) && (await faAuctionHolds(db, full, nowMs))) {
    return resolveSeasonMode(full, today, { ...facts, faAuctionHolds: true });
  }
  return info;
}

/**Whether a contract league's Free-Agent Auction still decides this season's unsigned
 * players, so free-agent adds and claims wait for it even after the rookie draft put the league in season. Blind Daily:
 * its window this season is ahead or open (never before migration 0136's tables exist, since the auction cannot run
 * without them). Live: a draft made since the rollover (the auction) is still to run. A league in its startup season
 * has no Free-Agent Auction yet.
 */
async function faAuctionHolds(db: HostedDb, league: FullLeague, nowMs: number): Promise<boolean> {
  const last = lastRolloverOf(league.settings);
  if (!rolledInto(last, Number(league.seasonYear))) return false;
  try {
    if (faAuctionModeOf(league.settings) === "blind") {
      const w = await blindAuctionWindowOf(db, league, nowMs);
      return !!w && w.season === Number(league.seasonYear) && w.state !== "ended";
    }
    const pending: { id: string }[] = await db.select({ id: hostedDrafts.id }).from(hostedDrafts)
      .where(and(eq(hostedDrafts.leagueId, league.id), inArray(hostedDrafts.status, ["scheduled", "active", "paused"]), gt(hostedDrafts.createdAt, new Date(last!.at))));
    return pending.length > 0;
  } catch (e) { console.warn("[seasonMode] free-agent auction state unavailable:", e); return false; }
}

/**
 * The days a season-mode league's stats count (shared/hosted/seasonWindow.ts), with the current season run to its
 * last matchup when playoff weeks go past Season Ends; null for a league the modes do not cover (no window applies).
 * Unlike seasonModeFor().finalDay this never stretches to today while a week waits to be scored: a day past the
 * last matchup and Season Ends is never a scored day (F4, Oct 16 2026).
 */
export async function scoredWindowsFor(db: HostedDb, league: { id: string; kind?: string | null; mode?: string | null; seasonYear: number; settings?: unknown }): Promise<DayWindow[] | null> {
  if (!seasonModeApplies(league)) return null;
  let last: string | null = null;
  try { last = (await scheduleFacts(db, league, etDate(clockNow()))).lastMatchupEnd ?? null; } catch (e) { console.warn("[seasonMode] schedule facts unavailable:", e); }
  return leagueScoringWindows(league, { finalDay: last });
}

/** True when roster rules are paused for this league today (Offseason Mode). */
export async function rosterRulesPaused(db: HostedDb, league: LeagueLike, nowMs = clockNow()): Promise<boolean> {
  try { return (await seasonModeFor(db, league, nowMs))?.rosterRulesOn === false; } catch (e) { console.warn("[seasonMode] mode unavailable:", e); return false; }
}

/**
 * Why free agent adds and waiver claims are closed now, or null: Offseason Mode unless the commissioner opened them, a
 * best ball league, or a contract league's Free-Agent Auction still to finish. The gate below refuses with it, and the
 * Players list and the Waivers list (site, phone and app) say it in place of an Add or Claim button.
 */
export async function addsClosedProblem(db: HostedDb, league: LeagueLike, nowMs = clockNow()): Promise<string | null> {
  const info = await seasonModeFor(db, league, nowMs);
  return info && !info.addsOpen ? addsClosedMessage(info) : null;
}

/** Free agent adds and waiver claims: refused in Offseason Mode unless the commissioner opened them, and in a best ball league. */
export async function assertAddsOpen(db: HostedDb, league: LeagueLike, nowMs = clockNow()) {
  const problem = await addsClosedProblem(db, league, nowMs);
  if (problem) throw err("offseason_adds_closed", problem);
}

/** Drops: refused only in a best ball league (draft and hold). Why drops are closed now, or null; the drop gates (dropRules.ts) refuse with it as moves_closed. */
export async function dropsClosedProblem(db: HostedDb, league: LeagueLike, nowMs = clockNow()): Promise<string | null> {
  const info = await seasonModeFor(db, league, nowMs);
  return info && !info.dropsOpen ? addsClosedMessage(info) : null;
}

/**
 * The commissioner switch. "offseason" only once the regular season is over; "season" any time; "auto"
 * drops the switch so the league follows the calendar again. Returns the mode after the change.
 */
export async function setSeasonMode(db: HostedDb, league: LeagueLike, to: SeasonMode | "auto", actorUserId: string, nowMs = clockNow()): Promise<SeasonModeInfo> {
  const before = await seasonModeFor(db, league, nowMs);
  if (!before) throw err("bad_request", "Season and Offseason Mode apply to season-long leagues only.");
  if (to !== "auto" && to !== "season" && to !== "offseason") throw err("bad_request", "mode must be season, offseason or auto");
  if (to === "offseason" && before.mode === "season" && !before.canSetOffseason) throw err("bad_state", `Offseason Mode can start once the regular season ends (${before.regularSeasonEnd}).`);
  const today = etDate(nowMs);
  await db.transaction(async (tx: HostedDb) => {
    const row = await lockLeagueSettings(tx, league.id);
    const cur = { ...spreadOf(row?.settings) };
    const season = { ...spreadOf(cur.season) };
    if (to === "auto") delete season.manual;
    else season.manual = { mode: to, setOn: today, seasonYear: Number(before.seasonYear), by: actorUserId };
    cur.season = season;
    await tx.update(hostedLeagues).set({ settings: cur, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "season_mode_changed", payload: { from: before.mode, to, on: today } });
  });
  const after = await seasonModeFor(db, { id: league.id }, nowMs);
  return after!;
}
