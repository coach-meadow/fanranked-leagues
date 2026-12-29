/**
 * The league as the app shell reads it: one read with its teams, settings, draft and the caller's place, and the card
 * of the Open.
 */
import { isSitePool } from "../../shared/hosted/siteHosted";
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { memberDues } from "@shared/hosted/duesCollection";
import { draftScheduledFact, leagueTypeLabelOf, namedContract } from "@shared/hosted/leagueType";
import { houseTeamsOf, roomWelcomeOf } from "@shared/hosted/publicRooms";
import { joinableTeams, previousManagerOf } from "@shared/hosted/join";
import { providerName } from "@shared/hosted/oldHost";
import { hostedFranchises } from "@shared/schema";
import { hostedIngestLog } from "../../shared/models/hostedIngest";
import { keyDraftsOf, type DraftHubRow } from "@shared/hosted/draftHub";
import { resolveCalendar, phaseOn } from "@shared/hosted/calendar";
import { resolveMarketplace, orphanMap } from "@shared/hosted/marketplace";
import { seasonModeFor } from "../hosted/seasonMode";
import { reigningChampionId } from "../hosted/rollover";
import { outsideContest } from "../hosted/outsideContest";
import { clockNow, frozenMsFor } from "../lib/clock";
import { isDynasty } from "../hosted/fun/dynastyShell";
import { leagueById } from "../hosted/rows";
import { ensureLeagueNumbers, ensureLeagueNumbersThrottled, leagueNumberOf } from "../hosted/fun/leagueNumber";
import { prefsOf } from "../hosted/fun/notifyPrefs";
import { leaguePageOf, teamRailOf } from "../hosted/leaguePage";
import { teamlessCoCommissionerRows } from "../hosted/fun/gaps";
import { gamesOn, isLiveStatus, isFinalStatus } from "../hosted/fun/daySchedule";
import { roomStartupDrafts } from "../hosted/draftOptions";
import { handoffLinkFor, mayHandOff } from "../hosted/leagueHandoff";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { largestRosterOf } from "../hosted/draftEngine";
import { etDate } from "../hosted/scoring/statSync";
import { funDraftDefaultRounds, isFunKind } from "../hosted/fun/kinds";
import { leaguePreDraftRead } from "../hosted/preDraft";
import { joinPathFor } from "../hosted/joinLeague";
import { hasSeat, multiTeamOn } from "../hosted/actingFranchise";
import { isSample } from "../hosted/leagueViewer";
import { ensureRostersFromDraft } from "../hosted/draftRosters";
import { draftTabFields } from "../hosted/fun/draftGate";
import { pollTally, leagueDraftRows, picksOpenOnStart, enqueuePicksOpen } from "../hosted/fun/onboarding";
import { draftStartErrorFor } from "../hosted/draftStart";
import { auctionOn } from "../hosted/auctionEngine";
import { leagueDraftList } from "../hosted/draftSetup";
import { seatActivity } from "../hosted/memberActivity";
import { discordViewFull } from "../hosted/discord";
import { apiView, redactSettings, settingsViewerOf, apiTokenLive } from "../hosted/leagueApi";
import { listSandboxes, sandboxOf } from "../hosted/sandbox";
import { renewalOf } from "../hosted/renewClone";
import { hasPlayedASeason } from "../hosted/leagueLifecycle";
import { teamColorsFor } from "../hosted/teamColor";
import { teamManagerName, poolIdentities } from "../hosted/managerNames";
import { coManagerNames } from "../hosted/coManagers";
import { isDemoLeague } from "../hosted/demoLeagues";
import { hostOrderStands, seasonPickRounds } from "../hosted/picks";
import { getAdminEmails, isAdminEmail } from "./middleware";
import { commissionerOrReply, memberOrReply, replyFailed } from "./hostedMember";
import { addOnGame, poolEntries } from "../hosted/addOnGames";
import { transitionLeagueState } from "../hosted/seasonEngine";
import { engineErrors } from "./hostedFunRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/fun", isAuthenticated, async (req: any, res) => {
  try {
    // The numbering probe runs at most once a minute once every league has a number.
    await ensureLeagueNumbersThrottled(db as any).catch(() => 0);
    const m = await memberOrReply(req, res);
    if (!m) return;
    if (leagueNumberOf(m.league) == null && (await ensureLeagueNumbers(db as any).catch(() => 0)) > 0) {
      const numbered = await leagueById(db, m.league.id);
      if (numbered) m.league = numbered;
    }
    let { league } = m;
    try {
      const r = await ensureRostersFromDraft(db as any, league);
      if (r.populated || league.state !== "in_season") { const fresh = await leagueById(db, league.id); if (fresh) league = fresh; }
    } catch (e) { console.warn("[hosted-fun] ensureRosters:", e); }
    // In the site pool a member is the FanRanked username and profile picture, not a typed entry name.
    // The caller's own row is written through so emails, share cards and the admin list agree with the page.
    const sitePool = isSitePool(league);
    // Every fun league carries the manager's name per team.
    const identity = await poolIdentities(db as any, m.franchises.map((f) => f.userId));
    // Co-managers: each team's co-managers by name, for the Members table and the team page. Empty
    // until a team has one (and before migration 0133), so the payload is unchanged for every team without.
    const coNames = isSample(league) ? new Map<string, string[]>() : await coManagerNames(db as any, m.franchises);
    // Members screen: the commissioner sees when each manager was last on FanRanked and, in a keeper
    // league, who has declared keepers and the deadline (hosted/memberActivity.ts, which the app's Members screen reads too).
    const { lastActive, keepers: keeperStatus, keptByTeam } = await seatActivity(db as any, m);
    if (sitePool && m.mine?.userId) {
      const me = identity.get(m.mine.userId);
      if (me && me.name !== m.mine.name) await db.update(hostedFranchises).set({ name: me.name }).where(eq(hostedFranchises.id, m.mine.id)).catch(() => undefined);
    }
    // Today's slate feeds both the live dot and the live counts: one read.
    let todaysSlate: Promise<any[]> | null = null;
    const todaysGames = () => (todaysSlate ??= gamesOn(db as any, etDate(clockNow())));
    const franchiseName = (f: { userId: string | null; name: string }) => (sitePool && f.userId && identity.get(f.userId)?.name) || f.name;
    const franchiseLogo = (f: { id: string; userId: string | null }) => (league.settings as any)?.logos?.[f.id] ?? (sitePool && f.userId ? identity.get(f.userId)?.logoUrl ?? null : null);
    // Team color (Team Page Views, Oct 29 2026): each team's own color fills its block on the Team page.
    const teamColors = await teamColorsFor(db as any, league.id);
    // Which teams a joiner can take, by the join route's seat rule, and which are a public room's house teams (E7):
    // the invite sheet and the members panel show these, so a house team never reads as an open team. Both records of
    // the house teams count (a room's draft keeps a copy); any other league reads nothing more.
    const roomDrafts = await roomStartupDrafts(db as any, league);
    const openIds = new Set(joinableTeams(league.settings, m.franchises, roomDrafts).map((f) => f.id));
    const houseIds = new Set(houseTeamsOf(league.settings, roomDrafts));
    const sampleLeague = isSample(league);
    // Draft tab Direction A: the room's open time, the order and the draft line ride along.
    // The row comes from the same read as the card status (with the auction columns once they exist, so an
    // auction reads as one); nowMs is the server clock the tab's countdown and room check run on.
    const draft = await (async () => {
      const { status, rows } = await leagueDraftRows(db as any, [league.id], { v2: await auctionOn(db as any) });
      const card = status.get(league.id) ?? null;
      if (!card?.draftId) return card;
      // WP4 4.2: the start that failed, when the clock worker recorded one for this draft.
      // A demo league's draft counts down on its own clock (server/hosted/demo); every other league's on the wall clock.
      return { ...card, ...draftTabFields(rows.get(league.id) ?? null), nowMs: isDemoLeague(league) ? clockNow() : Date.now(), startError: draftStartErrorFor(league.settings, card.draftId) };
    })();
    const playedASeason = await hasPlayedASeason(db as any, league).catch(() => false);
    const drafts = isDynasty(league) ? await leagueDraftList(db as any, league.id) : undefined;
    // What a side game adds to the page (hosted/addOnGames.ts); null for a season league.
    const played = addOnGame(league.kind);
    const myPage = await played?.myPage?.(db as any, { league, mine: m.mine });
    res.json({
      league: {
        id: league.id, number: leagueNumberOf(league), name: league.name, kind: league.kind, leagueType: league.leagueType, mode: league.mode, seasonYear: league.seasonYear, state: league.state, hasPlayedASeason: playedASeason,
        // DE9: a league still before its draft with no draft on the clock; Key Dates mark its Draft date as planned only.
        draftScheduled: draftScheduledFact(league.state, draft),
        // The scheduled drafts the calendar's one Draft date does not cover, for Key Dates.
        keyDrafts: drafts ? keyDraftsOf(drafts as DraftHubRow[], (league.settings as any)?.calendar) : null,
        inviteCode: league.inviteCode, visibility: league.visibility, game: (league.settings as any)?.game ?? null, logoUrl: (league.settings as any)?.logoUrl ?? null,
        sitePool,
        calendar: (league.settings as any)?.calendar ?? null,
        rules: (league.settings as any)?.rules ?? null,
        waivers: (league.settings as any)?.waivers ?? null,
        discord: await discordViewFull(db as any, league.settings, league.id, hasSeat(m)),
        api: apiView(apiTokenLive(league) ? league.settings : null),
        marketplace: resolveMarketplace(league.settings),
        sandbox: sandboxOf(league.settings),
        renewal: renewalOf(league.settings),
        sandboxes: m.isCommissioner ? await listSandboxes(db as any, league.id) : [],
        orphans: orphanMap(league.settings),
        settings: isDynasty(league) ? redactSettings(league.settings, settingsViewerOf(m)) : undefined,
        // League Settings sends this back with a save, so a save made from an old copy is refused.
        updatedAt: league.updatedAt ?? null,
        createdAt: league.createdAt ?? null,
        phase: phaseOn(resolveCalendar((league.settings as any)?.calendar, league.seasonYear, (league.mode as any) === "postseason" ? "postseason" : "season"), etDate(clockNow())),
        // Off-Season Mode and Season Mode: null for the October and fun formats.
        seasonMode: await seasonModeFor(db as any, league as any, clockNow()).catch(() => null),
      },
      // The public sample league never shows a real account's name to its readers; the manager themselves still sees it.
      // Claim tokens seat a specific manager on a specific team, so only the commissioner sees them (invite sheet, on-ramp PRD).
      // An open team's manager on the host the league came from: the commissioner's
      // Members card, invite dropdown and claim link list say whose team it was there.
      franchises: m.franchises.map((f) => ({ id: f.id, name: franchiseName(f), abbrev: f.abbrev ?? null, userId: f.userId, open: openIds.has(f.id), house: houseIds.has(f.id), manager: teamManagerName(f, identity, { sample: sampleLeague, readerId: req.user.id }), ...(coNames.has(f.id) ? { coManagers: coNames.get(f.id) } : {}), pointsCache: f.pointsCache, logoUrl: franchiseLogo(f), color: teamColors.get(f.id) ?? null, joinedAt: (f as any).createdAt ?? null, ...(m.isCommissioner ? { claimToken: f.claimToken, ...(f.userId ? {} : { previousManager: previousManagerOf((league.settings as any)?.importedFrom, f.id, providerName) }), lastActiveAt: f.userId ? lastActive.get(f.userId) ?? null : null, ...(keptByTeam ? { keepersKept: keptByTeam.get(f.id)?.keepers ?? 0, keepersSaved: keptByTeam.get(f.id)?.saved === true, holdsPlayers: (keptByTeam.get(f.id)?.n ?? 0) > 0 } : {}) } : {}) })),
      // The reigning champion's team: its logo carries a gold ring on the league's screens.
      reigningChampion: await reigningChampionId(db as any, league, m.franchises.map((f) => ({ id: f.id, name: franchiseName(f) }))).catch(() => null),
      myFranchiseId: m.mine?.id ?? null,
      // Nov 28 2026: a signed-in reader with no team in a public league that seats a new manager now gets the invite
      // link, for the page's Join This League prompt (hosted/joinLeague.ts joinPathFor decides); null for everyone else.
      joinPath: await joinPathFor(db as any, m),
      // Multiple teams per manager: every team the caller runs here, for the header switcher.
      myFranchiseIds: m.owned.map((f) => f.id),
      multiTeam: multiTeamOn(league.settings),
      // Sample league: the page shows the strip and the team switcher, and blocks writes client-side too.
      viewer: !!(m as any).viewer,
      sample: isSample(league) ? { today: (league.settings as any)?.sample?.today ?? null, nowMs: frozenMsFor(league.settings), slug: (league.settings as any)?.sample?.slug ?? null, ...(namedContract(league) ? { typeName: leagueTypeLabelOf(league) } : {}) } : null,
      // A postseason One and Done league shows a Wild Card countdown until the field is set.
      gate: await played?.gate?.(db as any, league) ?? null,
      entries: isSitePool(league) ? await poolEntries(db as any, league as any) : null,
      pickWindow: myPage?.pickWindow ?? null,
      // Admin view-as: per-user fields read as the seat's user; viewAs labels the banner.
      userId: m.viewUserId ?? req.user.id,
      isCommissioner: m.isCommissioner,
      ...(m.viewAs ? { viewAs: m.viewAs } : {}),
      // Playoff readiness C6: admins see the FanRanked pool tool.
      isAdmin: getAdminEmails().includes(String(req.user?.email ?? "").toLowerCase()),
      commissionerUserId: league.commissionerUserId,
      membership: (league.settings as any)?.membership ?? null,
      autoPick: !!(m.mine && (league.settings as any)?.autoPick?.[m.mine.id]),
      autoPickDays: myPage?.autoPickDays ?? null,
      coCommissioners: (league.settings as any)?.commissioners?.co ?? [],
      // Co-commissioners who own no team here, by name: Members lists them apart from the seats. Commissioners only.
      teamlessCoCommissioners: m.isCommissioner ? await teamlessCoCommissionerRows(db as any, league, m.franchises) : [],
      isOwner: m.viewAs ? (m.viewAs.mode === "commissioner" || league.commissionerUserId === m.viewUserId) : league.commissionerUserId === req.user.id,
      // Hand Off League: the open link, to the one who may hand the league off; null for everyone else.
      handoff: handoffLinkFor(league as any, req.user),
      // Who may hand it off at all (hosted/leagueHandoff.ts decides): the page shows the section only then.
      canHandOff: mayHandOff(league as any, req.user),
      // COMM-3: a league that finished a season keeps its year and its record, also after a rollover reads predraft again.
      // Not secret: every member sees it (Key Dates leave Trades Reopen out for a first-season league).
      hasPlayedASeason: playedASeason,
      poll: pollTally((league.settings as any)?.draftPoll),
      myVote: (league.settings as any)?.draftPoll?.votes?.[m.viewUserId ?? req.user.id] ?? null,
      draft,
      // A public room's Welcome sheet draft box; null for every other league.
      roomWelcome: roomWelcomeOf(league.settings, draft ? { scheduledAt: draft.draftAt, status: draft.draftStatus } : null,
        { filled: m.franchises.filter((f) => f.userId || houseIds.has(f.id)).length, total: m.franchises.length }, Number(league.seasonYear), clockNow()),
      drafts,
      // The League tab before the draft: no team holds a player yet, the draft order is not set yet.
      // shared/hosted/preDraft.ts says which cards wait on each. Null for the October and fun formats.
      preDraft: isDynasty(league) ? await leaguePreDraftRead(db as any, league) : null,
      // The most players any team holds: the Schedule the Draft form shows the keeper rounds
      // refusal (keeperCost.startupKeeperRoundsProblem) before Schedule is pressed. Commissioners only; null for everyone else.
      largestRoster: isDynasty(league) && m.isCommissioner ? await largestRosterOf(db as any, league.id).catch(() => null) : null,
      // DS13: whether the draft order the league's old host sent still stands (null: it sent none). The Schedule form's
      // "The order came over from Fantrax" reads it.
      hostOrderStands: isDynasty(league) ? await hostOrderStands(db as any, league, m.franchises).catch(() => null) : null,
      // The Grand Prize (spec 2.5): what this viewer sees about it on this league, decided by grandPrize/meta.ts alone; null when it does not show.
      grandPrize: await outsideContest().leagueMeta(db as any, league as any, { userId: m.viewUserId ?? req.user.id, franchiseIds: m.owned.map((f) => f.id), isAdmin: isAdminEmail(req.user?.email) }, clockNow())
        .catch((e) => { console.warn("[hosted-fun] grand prize meta:", e?.message ?? e); return null; }),
      // L-D1: the rounds the Long Ball draft form starts at (6 for October, 10 for a season).
      defaultDraftRounds: funDraftDefaultRounds(league.kind, league.mode),
      // DS3: a rookie draft's form starts at the season's highest pick-row round, so no traded pick is left out.
      rookieDraftRounds: isDynasty(league) ? await seasonPickRounds(db as any, league.id, Number(league.seasonYear)).catch(() => null) : undefined,
      // Only someone with a team (or the commissioner) reads the commissioner's note.
      note: m.mine || m.isCommissioner ? (league.settings as any)?.note ?? null : null,
      keeperStatus,
      notifyPrefs: prefsOf(league.settings, m.viewUserId ?? req.user.id, league.kind),
      // League dues for the Welcome sheet: amount, who holds it and how to pay.
      dues: memberDues(league.settings),
      // Customize Your League Page: the member's saved desktop League tab layout, null for the default.
      leaguePage: leaguePageOf(league.settings, m.viewUserId ?? req.user.id),
      teamRail: teamRailOf(league.settings, m.viewUserId ?? req.user.id),
      nudge: myPage?.nudge ?? null,
      history: (league.settings as any)?.history ?? [],
      liveNow: (await todaysGames()).some((g) => isLiveStatus(g.status)),
      live: await (async () => {
        // Plan 5.2: the live marker with counts and the box-score feed's last refresh.
        const today = etDate(clockNow());
        const games = await todaysGames();
        const [log] = await db.select({ at: hostedIngestLog.lastSyncedAt }).from(hostedIngestLog).where(and(eq(hostedIngestLog.gameDate, today), eq(hostedIngestLog.source, "statsapi"))).limit(1).catch(() => [] as any[]);
        return { date: today, inProgress: games.filter((g) => isLiveStatus(g.status)).length, final: games.filter((g) => isFinalStatus(g.status)).length, total: games.length, updatedAt: log?.at ? new Date(log.at).toISOString() : null };
      })(),
    });
  } catch (err) { replyFailed(res, err, "[hosted-fun] meta error:", "Failed to load league"); }
});

// The league page's Grand Prize card: the member's standing, built by grandPrize/card.ts, which also decides
// who sees it (admins only until launch). { card: null } when it does not show.
router.get("/api/hosted/leagues/:id/fun/grand-prize", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const viewer = { userId: m.viewUserId ?? req.user.id, franchiseIds: m.owned.map((f) => f.id), isAdmin: isAdminEmail(req.user?.email) };
    res.json({ card: await outsideContest().leagueCard(db as any, m.league as any, viewer, clockNow()) });
  } catch (err) { replyFailed(res, err, "[hosted-fun] grand prize card error:", "Failed to load the card of the Open"); }
});

/** Commissioner: open a pick-based league for play (setup/predraft -> in_season). */
router.post("/api/hosted/leagues/:id/fun/start", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    if (!isFunKind(m.league.kind)) return res.status(400).json({ error: "Not a fun-format league" });
    let state = m.league.state;
    if (state === "setup") state = (await transitionLeagueState(db as any, m.league.id, "predraft", req.user.id)).to;
    if (state === "predraft") state = (await transitionLeagueState(db as any, m.league.id, "in_season", req.user.id)).to;
    if (picksOpenOnStart(m.league)) await enqueuePicksOpen(db as any, m.league).catch((e) => console.warn("[hosted-fun] picks-open notice failed:", e));
    res.json({ ok: true, state });
  } catch (err) {
    if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to start" });
  }
});

export default router;
