/**
 * Leagues and who is in them (FR-ONB-1..4): what a member may create, the wizard's previews, create, the list and
 * League Home, hide, the league detail and claiming a team by its link.
 */
import { Router } from "express";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { isSiteHosted, siteHostedFlag } from "@shared/hosted/siteHosted";
import { hostedLeagues, hostedFranchises, hostedDrafts } from "@shared/schema";
import { ensureLeagueNumbers, ensureLeagueNumbersThrottled, resolveLeagueId, leagueNumberOf } from "../hosted/fun/leagueNumber";
import { clockNow } from "../lib/clock";
import { outsideContest } from "../hosted/outsideContest";
import { redactSettings, settingsViewerOf } from "../hosted/leagueApi";
import { lookupPlayerFacts } from "../hosted/fun/playerFacts";
import { standingsRows } from "../hosted/fun/standingsRows";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { copiesIndexReady } from "../hosted/playerCopies";
import { leagueCardStatus } from "../hosted/fun/onboarding";
import { hostingStatusFor } from "../hosted/hostingGate";
import { claimByToken, claimTarget, claimWebBody, SeatRefused } from "../hosted/joinLeague";
import { DraftSetupError } from "../hosted/draftSetup";
import { createHostedLeague } from "../hosted/leagueCreate";
import { AppError } from "../middleware/asyncRoute";
import { leagueHomeCards, setLeagueHidden, siteHostedRows, rosteredPlayersFor } from "../hosted/leagueHome";
import { newsFeed, PLAYER_NEWS_CACHE_PREFIX } from "../news/playerNewsFeed";
import { cacheGetOrCompute } from "../cache";
import { isCoCommissioner } from "../hosted/fun/gaps";
import { managedTeamsWhere } from "../hosted/teamManagers";
import { notSeededDraft, ofSport } from "../hosted/leagueScope";
import { leagueById } from "../hosted/rows";
import { wizardConstitutionPreview } from "../hosted/constitutionWizard";
import { isTestLeague } from "../hosted/testLeague";
import { leagueTaken } from "../hosted/leagueTaken";
import { getAdminEmails, isAdminEmail } from "./middleware";
import { replyFailed } from "./hostedMember";
import { writeLimiter, engineErrors, memberOrReply } from "./hostedRequest";
import { wizardConstitution } from "./hostedConstitution.routes";

const router = Router();

/** Hosting is free for every format.
 *  Which formats a caller may create is one rule, server side: hosted/hostingGate.ts. The
 *  client gate reads it here so the Coming Soon page and the create button never disagree with the server.
 */
router.get("/api/hosted/hosting", isAuthenticated, async (req: any, res) => res.json({ ...hostingStatusFor(req.user), copiesReady: await copiesIndexReady(db) }));

/** The setup wizard's Review note: the wizard's create body in, { note } out (null when it does not show). Writes nothing. */
router.post("/api/hosted/setup/grand-prize-note", isAuthenticated, async (req: any, res) => {
  res.json({ note: outsideContest().setupNote(req.body, { isAdmin: isAdminEmail(req.user?.email) }) });
});

// The Scoring step's Open labels for the wizard's league type, size and season; null before launch for a non-admin.
router.get("/api/hosted/setup/grand-prize-scoring", isAuthenticated, async (req: any, res) => {
  res.json({ scoring: outsideContest().setupScoring(req.query ?? {}, { isAdmin: isAdminEmail(req.user?.email) }) });
});

/** The setup wizard's Review: the constitution the league would start with. The create body in; writes nothing. */
router.post("/api/hosted/setup/constitution-preview", isAuthenticated, async (req: any, res) => {
  res.json({ preview: wizardConstitutionPreview(req.body) });
});

router.post("/api/hosted/leagues", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const made = await createHostedLeague(db as any, req.user, req.body);
    await wizardConstitution(made.league.id, req.user.id, req.body?.constitution);
    leagueTaken(req, req.user.id);
    res.status(201).json(made);
  } catch (err) {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    // A refused draft inside the one-call create keeps the drafts route's own status (400 bad input, 409 cannot draft now).
    if (err instanceof DraftSetupError) {
      console.warn("[hosted] draft refused", "new league", err.status, err.message);
      return res.status(err.status).json({ error: err.message });
    }
    if (engineErrors(res, err)) return;
    replyFailed(res, err, "[hosted] create league error:", "Failed to create league");
  }
});

/** The member's baseball leagues. The draft room both sports share asks for ?sport=all. */
router.get("/api/hosted/leagues", isAuthenticated, async (req: any, res) => {
  try {
    const owned = await db
      .select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId })
      .from(hostedFranchises)
      .where(await managedTeamsWhere(db as any, req.user.id)); // owned or co-managed (teamManagers.ts)
    const ids = Array.from(new Set(owned.map((o) => o.leagueId)));
    // Seven-digit league numbers. Speed build: the numbering probe scans every league, so a
    // list runs it at most once a minute; a listed league still without a number is numbered now and re-read.
    await ensureLeagueNumbersThrottled(db as any).catch(() => 0);
    const readLeagues = () => db
      .select()
      .from(hostedLeagues)
      .where(and(
        ids.length > 0
          ? or(eq(hostedLeagues.commissionerUserId, req.user.id), inArray(hostedLeagues.id, ids))
          : eq(hostedLeagues.commissionerUserId, req.user.id),
        req.query.sport === "all" ? undefined : ofSport("baseball"),
      ));
    let leagues = await readLeagues();
    if (leagues.some((l) => leagueNumberOf(l) == null) && (await ensureLeagueNumbers(db as any).catch(() => 0)) > 0) leagues = await readLeagues();
    // Admin test leagues (testDraft.ts) stay out of the member's own list; Admin > Test Draft links to them.
    leagues = leagues.filter((l) => !isTestLeague(l.settings));
    const status = await leagueCardStatus(db as any, leagues.map((l) => l.id));
    // Each league's settings keep only this caller's own per-manager entries.
    const viewerFor = (l: typeof leagues[number]) => ({
      userId: req.user.id,
      franchiseIds: owned.filter((o) => o.leagueId === l.id).map((o) => o.id),
      isCommissioner: l.commissionerUserId === req.user.id || isCoCommissioner(l, req.user.id),
    });
    res.json({ leagues: leagues.map((l) => ({ ...l, settings: redactSettings(l.settings, viewerFor(l)), number: leagueNumberOf(l), status: status.get(l.id) ?? null })) });
  } catch (err) { replyFailed(res, err, "[hosted] list leagues error:", "Failed to list leagues"); }
});

/** The signed-in /leagues home: one card per league with the next clocked
 *  deadline, standing, this week, one action and chat state (server/hosted/leagueHome.ts). */
router.get("/api/hosted/leagues/home", isAuthenticated, async (req: any, res) => {
  try {
    const cards = await leagueHomeCards(db as any, req.user.id, { sport: "baseball", funStandings: (league, franchises) => standingsRows(db as any, league, franchises, lookupPlayerFacts) });
    // Admins also get the leagues FanRanked hosts, which no longer sit among their own.
    const admin = getAdminEmails().includes(String(req.user?.email ?? "").toLowerCase());
    const siteHosted = admin ? await siteHostedRows(db as any).catch(() => []) : undefined;
    res.json({ cards, now: new Date(clockNow()).toISOString(), ...(siteHosted ? { siteHosted } : {}) });
  } catch (err) { replyFailed(res, err, "[hosted] league home error:", "Failed to load your leagues"); }
});

/** Player News on the /leagues home: the newest player_news rows for the players on the
 *  member's hosted teams (scope=mine, each with the leagues he is in), or across MLB (scope=all). Cached five
 *  minutes under the player-news prefix, which the news sync clears when new rows land.
 */
router.get("/api/hosted/leagues/home/news", isAuthenticated, async (req: any, res) => {
  try {
    const scope = req.query.scope === "all" ? "all" : "mine";
    const key = `${PLAYER_NEWS_CACHE_PREFIX}home:${scope === "all" ? "all" : req.user.id}`;
    const items = await cacheGetOrCompute(key, 5 * 60_000, async () => {
      if (scope === "all") return (await newsFeed(null, 12)).map((it) => ({ ...it, leagues: [] as string[] }));
      const held = await rosteredPlayersFor(db as any, req.user.id);
      const rows = await newsFeed(Array.from(held.keys()), 12);
      return rows.map((it) => ({ ...it, leagues: held.get(it.playerId) ?? [] }));
    });
    res.json({ scope, items });
  } catch (err) { replyFailed(res, err, "[hosted] home news error:", "Failed to load player news"); }
});

/** Host a league as FanRanked, or hand it back. Admins only. The row keeps its commissioner
 *  (an admin) so every commissioner control still works; the flag moves it off that admin's own list and puts
 *  FanRanked's name on its invites and share cards.
 */
router.post("/api/hosted/admin/leagues/:id/site-hosted", isAuthenticated, async (req: any, res) => {
  try {
    if (!getAdminEmails().includes(String(req.user?.email ?? "").toLowerCase())) return res.status(403).json({ error: "Admins only" });
    const leagueId = await resolveLeagueId(db as any, String(req.params.id ?? ""));
    const league = await leagueById(db, leagueId);
    if (!league) return res.status(404).json({ error: "League not found" });
    const on = req.body?.on !== false;
    const { siteHosted: _drop, ...rest } = (league.settings ?? {}) as any;
    const settings = on ? { ...rest, siteHosted: isSiteHosted(league.settings) ? (league.settings as any).siteHosted : siteHostedFlag(req.user.id, new Date(clockNow()).toISOString()) } : rest;
    await db.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
    res.json({ ok: true, id: leagueId, siteHosted: on });
  } catch (err) { replyFailed(res, err, "[hosted] site-hosted toggle error:", "Failed to update the league"); }
});

/** Hide or show a league on the member's own /leagues home. Per member; the
 *  league itself is untouched and the member stays in it. */
router.post("/api/hosted/leagues/:id/hide", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const hidden = req.body?.hidden !== false;
    await setLeagueHidden(db as any, m.league, req.user.id, hidden);
    res.json({ ok: true, hidden });
  } catch (err) { replyFailed(res, err, "[hosted] hide league error:", "Failed to update the league"); }
});

router.get("/api/hosted/leagues/:id", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const drafts = await db
      .select()
      .from(hostedDrafts)
      .where(and(eq(hostedDrafts.leagueId, m.league.id), notSeededDraft(hostedDrafts.poolFilter)))
      .orderBy(asc(hostedDrafts.createdAt));
    res.json({
      league: { ...m.league, settings: redactSettings(m.league.settings, settingsViewerOf(m)) },
      // Claim tokens let anyone take over an unclaimed team, so only the
      // commissioner (who hands them out) gets to see them.
      franchises: m.isCommissioner ? m.franchises : m.franchises.map(({ claimToken: _claimToken, ...f }) => f),
      drafts,
      myFranchiseId: m.mine?.id ?? null,
      myFranchiseIds: m.owned.map((f) => f.id),
      isCommissioner: m.isCommissioner,
      // Admin view-as: present only while the admin views the league as someone else.
      ...(m.viewAs ? { viewAs: m.viewAs } : {}),
    });
  } catch (err) { replyFailed(res, err, "[hosted] league detail error:", "Failed to load league"); }
});

/** Claim a franchise via its token (FR-ONB-3). Idempotent for the claimer. The checks and writes live in hosted/joinLeague.ts, which the app's claim route runs too. */
router.post("/api/hosted/claim/:token", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const target = await claimTarget(db as any, req.params.token);
    if (!target) return res.status(404).json({ error: "Invalid claim link" });
    const claimed = await claimByToken(db as any, target, req.user, req.body ?? {});
    leagueTaken(req, req.user.id);
    res.json(claimWebBody(claimed));
  } catch (err) {
    if (err instanceof SeatRefused) return res.status(err.status).json(err.webBody());
    // A refused seat (a public room's house team, E7) answers with its own status and message.
    if (engineErrors(res, err)) return;
    replyFailed(res, err, "[hosted] claim error:", "Failed to claim team");
  }
});

export default router;
