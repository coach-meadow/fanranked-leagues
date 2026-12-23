/**
 * Lineup reminders (task D3): when a week's lock is less than a day away and
 * a manager hasn't saved a lineup for it, ping them once. Deduped by an
 * existing notification of the same type + periodKey, so restarts and
 * repeated ticks never double-send.
 */
import { teamTag } from "./actingFranchise";
import { and, eq, inArray, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { inSeasonLive } from "./leagueScope";


import { everyMs, workerTick } from "./tick";
import { matchupScope } from "./seasonEngine";
import { hostedLeagues, hostedNotifications } from "../../shared/models/hostedLeagues";
import { cutOf } from "../../shared/hosted/guillotine";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedLineups } from "../../shared/models/hostedRosters";
import type { HostedDb } from "./core/db";
import { lineupLockMs } from "./seasonEngine";
import { scoresByDay } from "./dayLineups";
import { enqueueInviteNudges } from "./inviteNudge";
import { enqueueDraftNudges } from "./draftNudges";
import { sendHostedInvite } from "../email/hostedInvite";
import { seatRows, currentRows } from "./dayLineups";
import { resolveRules, minActiveShortfalls, minActiveLine, dailyLineupChanges, playerWindowLock } from "@shared/hosted/rules";
import { etDate } from "@shared/hosted/etTime";
import { leagueNoticePath } from "@shared/hosted/funRules";
import { isWeekly, lockWindows, weekLockAt, calendarLockWindows } from "./weeklyRoster";
import { teamRowsOf } from "./rows";

/**
 * Minimum starters per slot: the lines a
 * reminder carries when the roster as it seats today is under the league's
 * floor for a slot. Empty when the rule is off or the seating is unavailable.
 */
export async function minActiveMentions(db: HostedDb, league: any, franchiseId: string): Promise<string[]> {
  const rules = resolveRules(league.settings?.rules);
  if (Object.keys(rules.roster.minActive).length === 0) return [];
  try {
    const { seat } = await seatRows(db, league, await currentRows(db, league.id, franchiseId));
    const seated: Record<string, number> = {};
    for (const slot of Object.values(seat)) seated[slot] = (seated[slot] ?? 0) + 1;
    return minActiveShortfalls(rules, seated).map(minActiveLine);
  } catch { return []; }
}

const LOOKAHEAD_MS = 24 * 3_600_000;

export async function enqueueLineupReminders(db: HostedDb, nowMs: number): Promise<{ enqueued: number }> {
  const leagues = await (db as any)
    .select()
    .from(hostedLeagues)
    .where(inSeasonLive());
  let enqueued = 0;

  for (const league of leagues) {
    const slots = (league.settings as any)?.roster?.slots ?? {};
    if (Object.keys(slots).length === 0) continue; // no lineups in this league
    // Weekly roster mode (#2151, Sep 24 2026) made weekly-cadence leagues score by day too, which
    // silently dropped them here. #2171 promised them a reminder before each weekly lock (every
    // seated manager, once per week, payload.weekly), so they come through; only daily leagues skip.
    // Daily Lineup Changes: the week holds only adds, drops and trades, so the lineup is a daily one (lock alerts cover it).
    const weekly = isWeekly(league) && !dailyLineupChanges(resolveRules(league.settings?.rules));
    // Hardening plan 0.4: a daily league that scores by day writes D<date> rows, never a week
    // lineup, so every manager would look empty. Lock alerts cover daily lineups.
    if (scoresByDay(league) && !weekly) continue;

    // The next week whose lock is ahead of now but within the window.
    let target: { week: number; periodKey: string; lockAt: number } | null = null;
    if (weekly) {
      // A weekly league locks at the window's first pitch (weeklyRoster), not ET midnight of its first day.
      const rows: { week: number; startsOn: string; endsOn: string; playoffRound: number | null }[] = await (db as any)
        .select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, playoffRound: hostedMatchups.playoffRound })
        .from(hostedMatchups)
        .where(await matchupScope(db, league));
      const seen = new Set<number>();
      const matchups = rows.filter((w) => !seen.has(w.week) && !!seen.add(w.week)).map((w) => ({ week: w.week, startsOn: String(w.startsOn), endsOn: String(w.endsOn), playoffRound: w.playoffRound ?? null })).sort((a, b) => a.week - b.week);
      // A league with no matchup schedule locks on its calendar periods (weeklyRoster.calendarLockWindows).
      const windows = lockWindows(league, matchups.length ? matchups : calendarLockWindows(league));
      const today = etDate(nowMs), horizon = etDate(nowMs + LOOKAHEAD_MS);
      const rules = resolveRules(league.settings?.rules);
      for (const w of windows) {
        if (w.startsOn > horizon || w.endsOn < today) continue; // cannot lock inside the lookahead
        const lockAt = await weekLockAt(db, rules, w.startsOn, w.endsOn);
        if (lockAt <= nowMs || lockAt - nowMs > LOOKAHEAD_MS) continue;
        // Each later week of a long playoff round locks on its own, so it gets its own reminder (its own key).
        if (!target || lockAt < target.lockAt) target = { week: w.week, periodKey: `W${w.week}${w.part && w.part > 1 ? `.${w.part}` : ""}-${league.seasonYear}`, lockAt };
      }
    } else {
      const weeks = await (db as any)
        .select({ week: hostedMatchups.week })
        .from(hostedMatchups)
        .where(await matchupScope(db, league))
        .groupBy(hostedMatchups.week);
      for (const w of weeks) {
        const periodKey = `W${w.week}-${league.seasonYear}`;
        const lockAt = await lineupLockMs(db, league.id, periodKey);
        if (lockAt == null || lockAt <= nowMs) continue;
        if (lockAt - nowMs > LOOKAHEAD_MS) continue;
        if (!target || lockAt < target.lockAt) target = { week: w.week, periodKey, lockAt };
      }
    }
    if (!target) continue;

    const franchises = await teamRowsOf(db, league.id);
    // A team cut from a guillotine league has no lineup to set.
    const managed = franchises.filter((f: any) => f.userId && !cutOf(league.settings, f.id));
    if (managed.length === 0) continue;

    const lineups = await (db as any)
      .select({ franchiseId: hostedLineups.franchiseId })
      .from(hostedLineups)
      .where(and(
        eq(hostedLineups.leagueId, league.id),
        eq(hostedLineups.periodKey, target.periodKey),
      ));
    const hasLineup = new Set(lineups.map((l: any) => l.franchiseId));

    const missing = managed.filter((f: any) => !hasLineup.has(f.id));
    if (missing.length === 0) continue;
    // Discord: the league sees who has not set a lineup, once per period. A weekly
    // league's lineup is the roster as seated, so "has not set" means nothing there; no channel post.
    if (!weekly) import("./discord").then((d) => d.discordInBackground(d.postLineupNudge(db, league.id, { periodKey: target!.periodKey, week: target!.week, lockAt: new Date(target!.lockAt).toISOString(), teams: missing.map((f: any) => f.name) }))).catch(() => undefined);

    // Dedupe: one reminder per user per period, ever.
    const existing = await (db as any)
      .select({ userId: hostedNotifications.userId, payload: hostedNotifications.payload })
      .from(hostedNotifications)
      .where(and(
        eq(hostedNotifications.leagueId, league.id),
        eq(hostedNotifications.type, "lineup_reminder"),
        sql`${hostedNotifications.payload}->>'periodKey' = ${target.periodKey}`,
        inArray(hostedNotifications.userId, missing.map((f: any) => f.userId)),
      ));
    // Multiple teams per manager: one reminder per team; an older row without a team covers all of that user's teams.
    const already = new Set(existing.map((e: any) => `${e.userId}:${e.payload?.forFranchiseId ?? "*"}`));

    for (const f of missing) {
      if (already.has(`${f.userId}:*`) || already.has(`${f.userId}:${f.id}`)) continue;
      const minActive = await minActiveMentions(db, league, f.id);
      await (db as any).insert(hostedNotifications).values({
        userId: f.userId,
        leagueId: league.id,
        draftId: null,
        type: "lineup_reminder",
        payload: { ...(await teamTag(db, league.id, f)), periodKey: target.periodKey, week: target.week, lockAt: new Date(target.lockAt).toISOString(), ...(weekly ? { weekly: true, leagueName: league.name, ...(playerWindowLock(resolveRules(league.settings?.rules)) ? { byPlayer: true } : {}) } : {}), ...(minActive.length ? { minActive } : {}), url: leagueNoticePath(league.id, "team") },
        scheduledAt: new Date(nowMs),
      });
      enqueued++;
    }
  }
  return { enqueued };
}

const TICK_MS = 30 * 60_000;

/** Wire the worker. A missing hosted_* table backs the tick off 15 minutes instead of switching it off (WP5). */
export function registerLineupReminders(db: HostedDb) {
  const run = workerTick("lineupReminders", TICK_MS, async () => {
    const r = await enqueueLineupReminders(db, clockNow());
    if (r.enqueued > 0) console.log(`[hosted-lineup] reminders enqueued=${r.enqueued}`);
    // Invite nudges three days before a scheduled draft.
    const n = await enqueueInviteNudges(db, clockNow(), (msg) => sendHostedInvite(db as any, msg));
    if (n.sent > 0) console.log(`[hosted-lineup] invite nudges sent=${n.sent}`);
    // WP4 4.8: commissioner nudges (no draft scheduled, open seats a day out, paused for a day).
    const dn = await enqueueDraftNudges(db, clockNow());
    if (dn.unscheduled || dn.seatsOpen || dn.pausedLong) console.log(`[hosted-lineup] draft nudges unscheduled=${dn.unscheduled} seatsOpen=${dn.seatsOpen} pausedLong=${dn.pausedLong}`);
  }, { label: "hosted-lineup" });
  const timer = everyMs(TICK_MS, run, "lineupReminders");
  console.log("[hosted-lineup] registered (30m tick, 24h lookahead)");
  return { tick: run, stop: timer.stop };
}
