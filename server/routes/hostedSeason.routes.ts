/**
 * The league through its season: its state and settings, who changes position eligibility, the playoffs, and League
 * Home's scoreboard, live scoring, activity and matchup detail (task B4).
 */
import { Router } from "express";
import { and, eq, inArray, desc } from "drizzle-orm";
import { lessLines } from "@shared/hosted/pointsMatchup";
import { isReserveSlot, isPitcherSeat } from "@shared/hosted/rosterSlots";
import { hostedMatchups, hostedRosters, hostedLeagueAudit } from "@shared/schema";
import { leagueScoringRead } from "@shared/hosted/scoringExtras";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { lightScoreboard } from "@shared/hosted/matchupPayload";
import { validateRules as validateLeagueRules, seatedLine } from "@shared/hosted/rules";
import { resolveLeagueId } from "../hosted/fun/leagueNumber";
import { clockNow } from "../lib/clock";
import { scoresByDay, countedSeatsByDay, type DaySeats } from "../hosted/dayLineups";
import { matchupColumns, matchupCapLeftOut, transitionLeagueState, previewWeek } from "../hosted/seasonEngine";
import { settingsViewerOf } from "../hosted/leagueApi";
import { etDate } from "../hosted/scoring/statSync";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { viewerTeamIds } from "../hosted/membership";
import { isViewerId } from "../hosted/leagueViewer";
import { DraftEngineError } from "../hosted/core/errors";
import { playerTotalsByDay } from "../hosted/scoring/ledger";
import { mintLiveTicket, verifyLiveTicket } from "../hosted/liveToken";
import { liveStreams, cachedScoreboard, type ScoresPayload } from "../hosted/liveStream";
import { customSlotsFor } from "../hosted/fun/dynastyShell";
import { previewEligibility } from "../hosted/eligibility";
import { saveCommissionerSettings } from "../hosted/commissionerSettings";
import { startPlayoffs, advancePlayoffs, playoffBracket } from "../hosted/playoffEngine";
import { replyFailed } from "./hostedMember";
import { playersById, engineErrors, loadMembership, leagueAction } from "./hostedRequest";

const router = Router();

router.post("/api/hosted/leagues/:id/state", isAuthenticated, leagueAction("commissioner",
  (m, req) => transitionLeagueState(db as any, m.league.id, String(req.body?.to ?? ""), req.user.id),
));

// Visibility, the Grand Prize guard, the sections and the chat line: one path (commissionerSettings.ts), the app's too.
router.patch("/api/hosted/leagues/:id/settings", isAuthenticated, leagueAction("commissioner",
  (m, req) => saveCommissionerSettings(db as any, m.league, { userId: req.user.id, email: req.user?.email ?? null, viewer: settingsViewerOf(m) }, req.body ?? {}),
));

// ── Position Eligibility: Who Changes ───────────────────────────
// Proposed eligibility rules against the sitewide positions. The engine does the work on the server
// (server/hosted/eligibility.ts previewEligibility); the settings page only displays the result.

function eligibilityBody(req: any): unknown {
  const e = req.body?.eligibility;
  const bad = validateLeagueRules({ eligibility: e });
  if (bad) throw new DraftEngineError("bad_request", bad);
  return e;
}

router.post("/api/hosted/leagues/:id/eligibility/preview", isAuthenticated, leagueAction("commissioner", (m, req) =>
  previewEligibility(db as any, { leagueId: m.league.id, seasonYear: m.league.seasonYear, eligibility: eligibilityBody(req) })));

/** The setup wizard, before the league exists: the draft pool for the chosen season. */
router.post("/api/hosted/eligibility/preview", isAuthenticated, async (req: any, res) => {
  try {
    const seasonYear = Number(req.body?.seasonYear);
    if (!Number.isInteger(seasonYear) || seasonYear < 2020 || seasonYear > 2100) return res.status(400).json({ error: "seasonYear required" });
    res.json(await previewEligibility(db as any, { leagueId: null, seasonYear, eligibility: eligibilityBody(req) }));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] eligibility preview error:", "Preview failed"); }
});

// ── Playoffs (task B6) ───────────────────────────────────────────────────────

router.get("/api/hosted/leagues/:id/playoffs", isAuthenticated, leagueAction("member",
  (m) => playoffBracket(db as any, m.league.id),
));
router.post("/api/hosted/leagues/:id/playoffs/start", isAuthenticated, leagueAction("commissioner",
  (m, req) => startPlayoffs(db as any, m.league.id, req.user.id),
));
router.post("/api/hosted/leagues/:id/playoffs/advance", isAuthenticated, leagueAction("commissioner",
  (m, req) => advancePlayoffs(db as any, m.league.id, req.user.id),
));

// ── League home: scoreboard + activity (task B4) ─────────────────────────────

/** Live scoreboard: the current week's matchups scored on the fly, shared by every viewer (speed pass, Sep 26 2026). */
router.get("/api/hosted/leagues/:id/scoreboard", isAuthenticated, leagueAction("member", async (m) =>
  lightScoreboard(await cachedScoreboard(db as any, m.league, etDate(clockNow())), opponentsPerPeriodOf(m.league.settings), viewerTeamIds(m))));

// ── Live scoring push ─────────────────
// EventSource cannot carry the bearer token, so a member first takes a two-minute ticket (liveToken.ts), then
// opens the stream with it. The stream pushes when the stat sync writes ledger rows for a player the league
// rosters (liveBus.ts, liveStream.ts).

router.post("/api/hosted/leagues/:id/live/ticket", isAuthenticated, leagueAction("member", async (m, req) =>
  mintLiveTicket(req.user.id, m.league.id)));

router.get("/api/hosted/leagues/:id/live", async (req: any, res) => {
  try {
    // A sample league runs on a frozen clock: nothing will ever change, so tell EventSource to stop (204).
    if (isViewerId(req.user?.id)) return res.status(204).end();
    const leagueId = await resolveLeagueId(db as any, String(req.params.id));
    const who = verifyLiveTicket(req.query.t, leagueId);
    if (!who) return res.status(401).json({ error: "Live ticket expired" });
    const m = await loadMembership(leagueId, who.userId);
    const perPeriod = opponentsPerPeriodOf(m?.league.settings);
    // With several opponents a period each viewer gets their own cut of the push, the same one GET /scoreboard serves.
    const view = m && perPeriod > 1 ? (p: ScoresPayload) => ({ ...p, scoreboard: lightScoreboard(p.scoreboard, perPeriod, viewerTeamIds(m)) }) : undefined;
    (await liveStreams()).open(req, res, { leagueId, userId: who.userId, view });
  } catch (err) {
    console.error("[hosted] live stream error:", err);
    if (!res.headersSent) res.status(500).json({ error: "Live scores unavailable" });
  }
});

const ACTIVITY_ACTIONS = new Set([
  "league_imported", "state_transition", "waiver_awarded", "trade_executed",
  "dues_paid", "roster_drop",
]);

router.get("/api/hosted/leagues/:id/activity", isAuthenticated, leagueAction("member", async (m) => {
  // Hardening plan 1.6: the feed asks for the kinds it shows, so a chatty league never pushes them out of the window.
  const events = await db
    .select()
    .from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, m.league.id), inArray(hostedLeagueAudit.action, Array.from(ACTIVITY_ACTIONS))))
    .orderBy(desc(hostedLeagueAudit.createdAt))
    .limit(30);
  const pids = events.flatMap((e) => {
    const p = e.payload as any;
    return [p?.playerId, ...(p?.assets ?? []).map((a: any) => a.playerId)].filter(Boolean);
  });
  return { events, playersById: await playersById(pids) };
}));

/** Matchup detail: per-category totals + day-by-day production per side. */
router.get("/api/hosted/leagues/:id/matchups/:matchupId/detail", isAuthenticated, leagueAction("member", async (m, req) => {
  const [matchup] = await db
    .select(await matchupColumns(db as any))
    .from(hostedMatchups)
    .where(and(eq(hostedMatchups.leagueId, m.league.id), eq(hostedMatchups.id, req.params.matchupId)));
  if (!matchup) throw new DraftEngineError("not_found", "matchup not found");
  const [previewed] = await previewWeek(db as any, m.league.id, matchup.week, { matchupId: matchup.id });

  // Day-by-day: sum each side's scoring players per date in the window.
  const sides = [matchup.franchiseA, matchup.franchiseB].filter(Boolean) as string[];
  const rosterRows = await db
    .select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot })
    .from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, m.league.id), inArray(hostedRosters.franchiseId, sides)));
  const currentActive = (fid: string) => rosterRows
    .filter((r) => r.franchiseId === fid && !isReserveSlot(r.slot))
    .map((r) => r.playerId);
  // Hardening plan 1.3: a past day reads the seat it was scored from; today and later read the roster as it stands.
  const daySeats = scoresByDay(m.league);

  const days: string[] = [];
  for (let d = new Date(`${matchup.startsOn}T12:00:00Z`); d.toISOString().slice(0, 10) <= matchup.endsOn; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  // The seats for the whole window come from one snapshot read per side
  // (today and later share one seating), and one ledger read covers every player on every day. It used to
  // be a snapshot read and a ledger read per side per day.
  const seatsBySide = new Map<string, Map<string, DaySeats>>();
  if (daySeats) {
    // Best ball counts its pick, not the seat: the day view adds up to the matchup score.
    for (const fid of sides) seatsBySide.set(fid, await countedSeatsByDay(db as any, m.league, fid, days).catch(() => new Map<string, DaySeats>()));
  }
  const playersOn = (fid: string, date: string) => (daySeats ? seatsBySide.get(fid)?.get(date)?.starters ?? currentActive(fid) : currentActive(fid));
  // R8: a player seated in a pitcher seat counts his pitching only, as the matchup score does.
  const customSlots = customSlotsFor(m.league as any);
  const pitcherSeated = (fid: string, date: string, id: string) => daySeats && isPitcherSeat(seatsBySide.get(fid)?.get(date)?.slotOf[id], customSlots);
  const everyone = new Set<string>();
  for (const fid of sides) for (const date of days) for (const id of playersOn(fid, date)) everyone.add(id);
  const byDay = days.length ? await playerTotalsByDay(db as any, Array.from(everyone), days[0], days[days.length - 1], leagueScoringRead(m.league)) : new Map();
  // A day leaves out what the matchup's caps left out of the score (a start past the starts cap), so the
  // days add up to the score.
  const capped = await matchupCapLeftOut(db as any, m.league, { startsOn: String(matchup.startsOn), endsOn: String(matchup.endsOn), week: Number(matchup.week) }, sides);
  const daily: Record<string, { date: string; a: Record<string, number>; b: Record<string, number> }> = {};
  for (const date of days) {
    const [aT, bT] = sides.map((fid) => {
      const lines = byDay.get(date);
      const sum: Record<string, number> = {};
      for (const id of new Set(playersOn(fid, date))) {
        const line = lines?.get(id);
        if (!line) continue;
        for (const [stat, v] of Object.entries(seatedLine(line, pitcherSeated(fid, date, id)))) sum[stat] = (sum[stat] ?? 0) + (v as number);
      }
      return capped ? lessLines(sum, (capped.leftOut.get(fid) ?? []).filter((l) => l.date === date).map((l) => l.line)) : sum;
    });
    daily[date] = { date, a: aT ?? {}, b: bT ?? {} };
  }
  return {
    matchup,
    result: previewed?.result ?? matchup.result,
    live: previewed?.live ?? false,
    days: days.map((d) => daily[d]),
  };
}));

export default router;
