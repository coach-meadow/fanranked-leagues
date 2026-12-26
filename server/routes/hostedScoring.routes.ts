/**
 * The schedule, scoring weeks and the standings (FR-SCR-5), with the reads built on them: best ball lineups, bench
 * points, win lines, lineup grades and category standings.
 */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { hostedMatchups } from "@shared/schema";
import { medianGameOn, medianModeOf } from "@shared/hosted/scoringExtras";
import { resolveDivisions, tiebreakersShown, tiebreakerFootnote, h2hModeOf, opponentsPerPeriodOf } from "@shared/hosted/standings";
import { readsWholeSeason, seasonAdjustmentNotes } from "@shared/hosted/commishOverrides";
import { lightSeason } from "@shared/hosted/matchupPayload";
import { clockNow } from "../lib/clock";
import {
  leagueMatchups, matchupScope, setCustomSchedule, rebuildSchedule, generateSchedule, scoreWeek, rescoreWeekByHand,
  h2hStandings, seasonStandings,
} from "../hosted/seasonEngine";
import { gamesBetween } from "../hosted/fun/daySchedule";
import { etDate } from "../hosted/scoring/statSync";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { queryDay } from "./hostedQuery";
import { scheduleWindowsFor } from "../hosted/seasonPlan";
import { buildSetupSchedule } from "../hosted/leagueSetup";
import { viewerTeamIds } from "../hosted/membership";
import { isSample } from "../hosted/leagueViewer";
import { DraftEngineError } from "../hosted/core/errors";
import { finalizeDueWeeks, rescoreSeasonWithCurrentRules } from "../hosted/weekFinalize";
import { guillotineBoardRead } from "../hosted/guillotineEngine";
import { bestBallLineupView } from "../hosted/bestBallLineupView";
import { seasonOptimal, lineupGradeView } from "../hosted/optimalLineup";
import { winLinesView } from "../hosted/winLines";
import { cachedLeagueRead } from "../hosted/leagueReadCache";
import { cachedSeasonStandings } from "../hosted/seasonReadCache";
import { teamActivity } from "../hosted/teamActivity";
import { replyFailed } from "./hostedMember";
import { loadMembership, leagueAction } from "./hostedRequest";

const router = Router();

// Thin wrappers over the tested engines. Same membership rules as P1.
router.post("/api/hosted/leagues/:id/schedule", isAuthenticated, leagueAction("commissioner", (m, req) => {
  // A league with a season plan builds from the plan's windows; any other sends its own.
  const windows = scheduleWindowsFor(m.league as any, req.body?.windows);
  if (!windows.length) throw new DraftEngineError("bad_request", "windows required: [{week, startsOn, endsOn}]");
  return generateSchedule(db as any, m.league.id, windows, { divisionWeeks: req.body?.divisionWeeks != null ? Number(req.body.divisionWeeks) : undefined });
}));

/** The setup checklist's Build (F27): a head-to-head league with no schedule gets one on its own periods, no windows sent. */
router.post("/api/hosted/leagues/:id/schedule/default", isAuthenticated, leagueAction("commissioner", (m) => buildSetupSchedule(db as any, m.league as any)));

/** Build the schedule again from scratch while nothing has been scored (onboarding gap 3). */
router.post("/api/hosted/leagues/:id/schedule/rebuild", isAuthenticated, leagueAction("commissioner", (m, req) => {
  const windows = scheduleWindowsFor(m.league as any, req.body?.windows, { rebuild: true });
  if (!windows.length) throw new DraftEngineError("bad_request", "windows required: [{week, startsOn, endsOn}]");
  return rebuildSchedule(db as any, m.league.id, windows, { divisionWeeks: req.body?.divisionWeeks != null ? Number(req.body.divisionWeeks) : undefined });
}));

/** Commissioner rewrites whole weeks by hand (plan 2.6). */
router.post("/api/hosted/leagues/:id/schedule/custom", isAuthenticated, leagueAction("commissioner", (m, req) => {
  const matchups = Array.isArray(req.body?.matchups) ? req.body.matchups : [];
  return setCustomSchedule(db as any, m.league.id, matchups, req.body?.dates ?? {});
}));

router.get("/api/hosted/leagues/:id/matchups", isAuthenticated, leagueAction("member", async (m, req) => {
  const week = req.query.week ? Number(req.query.week) : null;
  const matchups = await leagueMatchups(db as any, m.league, week);
  // A whole season with several opponents a period is cut to what the page draws; one asked-for week stays whole.
  return { matchups: week ? matchups : lightSeason(matchups, opponentsPerPeriodOf(m.league.settings), viewerTeamIds(m)) };
}));

router.post("/api/hosted/leagues/:id/score-week", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const week = Number(req.body?.week);
  // Hardening plan 0.1: a week that has not ended is scored only on purpose (force), never by a stray click.
  if (!req.body?.force) {
    const rows = await db.select({ endsOn: hostedMatchups.endsOn }).from(hostedMatchups)
      .where(and(await matchupScope(db as any, m.league), eq(hostedMatchups.week, week)));
    const endsOn = rows.reduce((max: string, r: any) => (String(r.endsOn) > max ? String(r.endsOn) : max), "");
    if (endsOn && endsOn >= etDate(clockNow())) throw new DraftEngineError("week_open", `Week ${week} has not ended. Send force to score it as it stands.`);
  }
  return scoreWeek(db as any, m.league.id, week);
}));

/** Recompute a finalized week after a stat correction (hardening plan 0.1). */
router.post("/api/hosted/leagues/:id/rescore-week", isAuthenticated, leagueAction("commissioner",
  (m, req) => rescoreWeekByHand(db as any, m.league.id, Number(req.body?.week), req.user.id),
));

/** Re-Score With Current Rules (SC8): every finished regular-season week, scored again under today's scoring rules. */
router.post("/api/hosted/leagues/:id/rescore-current-rules", isAuthenticated, leagueAction("commissioner",
  (m, req) => rescoreSeasonWithCurrentRules(db as any, m.league.id, req.user.id),
));

/** Run the nightly finalization for this league now: due weeks, corrections, playoffs. */
router.post("/api/hosted/leagues/:id/finalize-due", isAuthenticated, leagueAction("commissioner",
  (m) => finalizeDueWeeks(db as any, { leagueId: m.league.id }),
));

router.get("/api/hosted/leagues/:id/standings", isAuthenticated, leagueAction("member", async (m, req) => {
  const format = (m.league.settings as any)?.scoring?.format ?? "h2h_categories";
  // The tie-breakers in play: division record only with divisions, and the footnote in the Rules tab's words.
  const tiebreakers = tiebreakersShown(m.league.settings);
  const meta = { divisions: resolveDivisions(m.league.settings), tiebreakers, tiebreakerLine: tiebreakerFootnote(tiebreakers, format), h2hMode: h2hModeOf(m.league.settings), median: medianGameOn(m.league.settings) ? { mode: medianModeOf(m.league.settings) } : null };
  const notes = seasonAdjustmentNotes(m.league.settings, m.league.seasonYear, (id) => m.franchises.find((f) => f.id === id)?.name);
  if (format === "h2h_categories" || format === "h2h_points") {
    return { kind: "h2h", standings: await h2hStandings(db as any, m.league.id), ...meta, notes };
  }
  const from = queryDay(req.query.from, `${m.league.seasonYear}-01-01`);
  const to = queryDay(req.query.to, `${m.league.seasonYear}-12-31`);
  // The default range is the app's shared season read (seasonReadCache.ts); any other range is computed for this request.
  const shared = from === `${m.league.seasonYear}-01-01` && to === `${m.league.seasonYear}-12-31`;
  const table = shared ? await cachedSeasonStandings(db as any, m.league) : await seasonStandings(db as any, m.league.id, from, to);
  return { ...table, notes: readsWholeSeason(from, to, m.league.seasonYear) ? notes : [] };
}));

/** Guillotine leagues: the Chopping Block, with the live period's scores. Viewers share one read a minute. */
router.get("/api/hosted/leagues/:id/guillotine", isAuthenticated, leagueAction("member", (m) => guillotineBoardRead(db as any, m.league)));

/**
 * Best ball: the lineup best ball counted for a team over one period (the day, or a weekly league's
 * week) holding `?date=` (today when left out), with what each player was worth. `?franchiseId=` any team in the
 * league, else the acting team. Every member sees every team's, as the matchup's day view shows both sides.
 */
router.get("/api/hosted/leagues/:id/best-ball-lineup", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member" });
    const asked = typeof req.query.franchiseId === "string" && req.query.franchiseId ? String(req.query.franchiseId) : m.mine?.id ?? null;
    if (!asked || !m.franchises.some((f) => f.id === asked)) return res.status(404).json({ error: "Team not found" });
    const date = typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : null;
    res.json(await bestBallLineupView(db as any, m.league, asked, date));
  } catch (err) { replyFailed(res, err, "[hosted] best ball lineup error:", "Could not load the lineup"); }
});

/** Optimal lineup points and points left on the bench, season to date. Points leagues with daily lineups only. */
router.get("/api/hosted/leagues/:id/bench-points", isAuthenticated, leagueAction("member", async (m) => {
  // The membership load already read every franchise.
  const fids = m.franchises.map((f) => f.id);
  return { rows: await seasonOptimal(db as any, m.league, fids) };
}));

/** Win Lines: the category totals that win in leagues like this one, against one team's week or season. */
router.get("/api/hosted/leagues/:id/win-lines", isAuthenticated, leagueAction("member", (m, req) => {
  const asked = typeof req.query.franchiseId === "string" && req.query.franchiseId ? String(req.query.franchiseId) : m.mine?.id ?? null;
  const fid = asked && m.franchises.some((f) => f.id === asked) ? asked : null;
  if (!fid) throw new DraftEngineError("bad_request", "franchiseId is required");
  const matchupId = typeof req.query.matchupId === "string" && req.query.matchupId ? String(req.query.matchupId) : null;
  return winLinesView(db as any, m.league, fid, undefined, matchupId);
}));

/** Lineup Grade: every team's lineup against its hindsight-best one, and one team's biggest miss last week. */
router.get("/api/hosted/leagues/:id/lineup-grades", isAuthenticated, leagueAction("member", (m, req) => {
  const asked = typeof req.query.franchiseId === "string" && req.query.franchiseId ? String(req.query.franchiseId) : m.mine?.id ?? null;
  const fid = asked && m.franchises.some((f) => f.id === asked) ? asked : null;
  return lineupGradeView(db as any, m.league, m.franchises.map((f) => f.id), fid);
}));

/** The day's MLB games, for the commissioner's excluded games picker. */
router.get("/api/hosted/leagues/:id/scoring/games", isAuthenticated, leagueAction("member", async (m, req) => {
  const date = String(req.query.date ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new DraftEngineError("bad_request", "date must be YYYY-MM-DD");
  const games = await gamesBetween(db as any, date, date);
  return { date, games: games.map((g) => ({ gamePk: g.gamePk, away: g.awayAbbrev, home: g.homeAbbrev, status: g.status, start: g.startUtc })) };
}));

/** The standings' Moves and Waiver / FAAB columns. */
// Speed pass: league-wide, so shared; it moves only on a write (a move, a claim run) or the minute passing.
router.get("/api/hosted/leagues/:id/team-activity", isAuthenticated, leagueAction("member", async (m) =>
  cachedLeagueRead("team-activity", m.league.id, [m.league.seasonYear], { ttlMs: 60_000, sample: isSample(m.league) }, () => teamActivity(db as any, m.league))));

/** Hardening plan 4.4: every team's season totals and rank in every category, whatever the head-to-head format. */
router.get("/api/hosted/leagues/:id/fun/category-standings", isAuthenticated, leagueAction("member", async (m) => {
  return { ...await cachedSeasonStandings(db as any, m.league), notes: seasonAdjustmentNotes(m.league.settings, m.league.seasonYear, (id) => m.franchises.find((f) => f.id === id)?.name) };
}));

export default router;
