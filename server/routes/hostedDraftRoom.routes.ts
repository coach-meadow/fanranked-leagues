/**
 * The draft and its room (FR-DFT): Draft Setup, scheduling a draft, the room's detail, events, stream and presence,
 * and what a manager does there: pick, queue, auto-draft, chat and reactions.
 */
import { Router } from "express";
import { and, asc, eq } from "drizzle-orm";
import { leagueRosterSlotsOf, normalizeCustomSlots } from "@shared/hosted/rosterSlots";
import { maskBlockedEvent } from "@shared/hosted/chatSafety";
import { draftChatLine, draftChatName } from "@shared/hosted/draftChatLine";
import { keepersFillLastPicks, resolveKeeperSettings } from "@shared/hosted/keeperCost";
import { hostedDraftSelections, hostedDraftQueues, hostedRosters } from "@shared/schema";
import { hostOrderOf } from "@shared/hosted/pickBoard";
import { bracketOrderOffered } from "@shared/hosted/draftOrderBasis";
import { resolveCopies } from "@shared/hosted/playerPool";
import { isFootballKind, isSeasonKind } from "@shared/hosted/funRules";
import { outsideRules, outsideRulesIfAny } from "@shared/hosted/outsideRules";
import { QUEUE_MAX, queueFromBoard } from "../hosted/boardQueue";
import { clockNow } from "../lib/clock";
import { outsideContest } from "../hosted/outsideContest";
import { redactSettings, settingsViewerOf } from "../hosted/leagueApi";
import { preCutBoardNote } from "../hosted/preDraft";
import { assertChatClean, hiddenUsersFor } from "../hosted/chatSafety";
import { draftChatRead } from "../hosted/draftRoomChat";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { draftStartErrorFor } from "../hosted/draftStart";
import { createDraftForLeague, DraftSetupError } from "../hosted/draftSetup";
import { draftSetupFacts, saveDraftSetup } from "../hosted/draftSetupPage";
import { keeperCutConfirmResponse } from "../hosted/draftStartGuard";
import { roomPickProblem, startDraftNow } from "../hosted/draftCommish";
import { draftTicketClaim, streamMembership, auditAdminDraftWrite } from "../hosted/draftAccess";
import {
  setQueue, setAutoDraft, eventsSince, postChatMessage, ownerForPick, pickOwnersFor, pickRowsFor, latestEventSeq,
  sendPhonePick, keptRosterRows,
} from "../hosted/draftEngine";
import { countDraftRead } from "../hosted/draftReadMeter";
import { autoDraftSwitchTarget, openSeatsModeOf, orderDrawWaits } from "../hosted/draftMath";
import { resolveDraftPool, type PoolFilter } from "../hosted/pool";
import { mintDraftTicket } from "../hosted/liveToken";
import { createDraftStreamHandler } from "../hosted/draftStream";
import { draftPresence, roomTeams } from "../hosted/draftPresence";
import { toggleDraftReaction } from "../hosted/draftReactions";
import { managerNames } from "../hosted/managerNames";
import { minorsEligibleIds } from "../hosted/rosterStatus";
import { withLeagueOutfield } from "../hosted/eligibility";
import { auctionView } from "../hosted/auctionEngine";
import { orderLog } from "../hosted/draftOrder";
import { keeperPicksHidden } from "../hosted/dynastyBoard";
import { draftKeepersFor } from "../hosted/keeperOutlook";
import { playerRowsFor } from "../hosted/transactions";
import { isSecondDraftType, secondDraftRoomMessage, secondDraftRoomShorts } from "../hosted/secondDraftRoom";
import { pickValuesFor, draftGrades } from "../hosted/fun/draftGrades";
import { pickClockFor } from "../hosted/draftPickTimes";
import { isDemoLeague } from "../hosted/demoLeagues";
import { isAdminEmail } from "./middleware";
import { replyFailed } from "./hostedMember";
import {
  engineErrors, commissionerOrReply, leagueAction, loadDraftMembership, draftMemberOrReply, draftCommissionerOrReply,
  draftTeamOrReply, roomClosed,
} from "./hostedRequest";

const router = Router();

/** Draft Setup: what the page reads for the league, and the commissioner's choices kept in its settings. */
router.get("/api/hosted/leagues/:id/draft-setup", isAuthenticated, leagueAction("commissioner", (m, req) => draftSetupFacts(db as any, m.league, req.user.id)));
router.put("/api/hosted/leagues/:id/draft-setup", isAuthenticated, leagueAction("commissioner", (m, req) => saveDraftSetup(db as any, m.league, req.body?.setup)));
router.post("/api/hosted/leagues/:id/drafts", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    // The rule lives in draftSetup.ts (WP10 10.13), so the create route can run it inside the league transaction too.
    // The Grand Prize draft warning: a startup draft that would take a league built for the Open out of it stops with
    // a 409 carrying the warning (grandPrize/ruleChange.ts) until the commissioner sends it again with confirmGrandPrize: true.
    // A start time on or before the keeper deadline is held the same way (draftStartGuard.ts) until sent with confirmKeeperCut: true.
    const { confirmGrandPrize, confirmKeeperCut, ...body } = req.body ?? {};
    const guard = { ...(confirmGrandPrize === true ? {} : { check: outsideContest().draftGuard({ isAdmin: isAdminEmail(req.user?.email) }) }), keeperDeadlineHold: confirmKeeperCut !== true };
    const { draft, roomWarning } = await createDraftForLeague(db as any, { league: m.league as any, franchises: m.franchises, actorUserId: req.user.id }, body, guard);
    res.json({ draft, roomWarning });
  } catch (err) {
    const keeperHold = keeperCutConfirmResponse(err);
    if (keeperHold) return res.status(keeperHold.status).json(keeperHold.body);
    if (err instanceof DraftSetupError) {
      // Dec 8 2026 (Bat Flippers): a refused draft was invisible after the toast faded; the log keeps the reason.
      console.warn("[hosted] draft refused", req.params.id, err.status, err.message);
      return res.status(err.status).json({ error: err.message });
    }
    const held = outsideContest().heldSaveResponse(err);
    if (held) return res.status(held.status).json(held.body);
    replyFailed(res, err, "[hosted] create draft error:", "Failed to create draft");
  }
});

/**
 * PD5: the roster room warning for a rookie or MiLB draft the commissioner is setting up (?type=rookie|reserve&rounds=N),
 * read by the Schedule the Draft form and the Draft Settings sheet as the rounds change. { warning: null } when every
 * team has room, or for any other draft.
 */
router.get("/api/hosted/leagues/:id/drafts/room-check", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const type = String(req.query.type ?? "");
  const rounds = Number(req.query.rounds);
  if (!isSecondDraftType(type) || !Number.isInteger(rounds) || rounds < 1) return { warning: null };
  const shorts = await secondDraftRoomShorts(db as any, m.league as any, rounds, m.franchises.map((f) => f.id));
  return { warning: secondDraftRoomMessage(type, rounds, shorts) };
}));

/** Draft grades (hardening plan 5.3): every team against the staff board once picks are in. */
router.get("/api/hosted/drafts/:id/grades", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    res.json(await draftGrades(db as any, dm.league, dm.draft));
  } catch (err: any) { replyFailed(res, err, "[draft-grades] failed:", `Grades did not load: ${String(err?.message ?? err).slice(0, 160)}`); }
});

/**
 * Keeper and Dynasty Values, Phase 3: the room's keeper panel. A snake startup draft in a pick league: your
 * keepers' seats at Round Value and the picks whose keeper moved past a traded or shared round. An auction: each team's
 * budget after keepers and every available player's inflated price. { available: false } elsewhere.
 */
router.get("/api/hosted/drafts/:id/keepers", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    res.json(await draftKeepersFor(db as any, dm.league, dm.draft, { franchiseId: dm.mine?.id ?? null, hidden: keeperPicksHidden(dm.league, clockNow(), !!dm.isCommissioner) }));
  } catch (err) { replyFailed(res, err, "[draft-keepers] failed:", "The keeper panel did not load"); }
});

/**
 * The Pick Clock: every timed pick's time on the clock and each team's picks, average and total, slowest
 * first, for the room's Pick History. Null before the start, in an offline draft and in an auction.
 */
router.get("/api/hosted/drafts/:id/pick-clock", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    if (roomClosed(dm, req, res)) return;
    const names = new Map<string, string>(dm.franchises.map((f: any) => [String(f.id), String(f.name ?? "Team")]));
    const mine = new Set<string>(dm.owned.map((f: any) => String(f.id)));
    res.json({ pickClock: await pickClockFor(db as any, dm.draft, { names, mine }) });
  } catch (err) { replyFailed(res, err, "[draft-pick-clock] failed:", "The pick clock did not load"); }
});

router.get("/api/hosted/drafts/:id", isAuthenticated, async (req: any, res) => {
  try {
    // Event patching (draft room overhaul #8): the event log's last number, read before the draft row and everything
    // else, so the detail is at least that new and a room applies the events after it to its copy in place.
    const eventSeq = await latestEventSeq(db as any, req.params.id);
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    if (roomClosed(dm, req, res)) return;
    countDraftRead(dm.draft.id, "detail", req.user.id);
    // Speed build: the independent reads run three at a time (the pool has five connections) instead of
    // ten in a row. Same reads, same response.
    const [selections, [myQueue], onClock] = await Promise.all([
      db
        .select()
        .from(hostedDraftSelections)
        .where(eq(hostedDraftSelections.draftId, dm.draft.id))
        .orderBy(asc(hostedDraftSelections.pickNo)),
      dm.mine
        ? db.select().from(hostedDraftQueues).where(and(
            eq(hostedDraftQueues.draftId, dm.draft.id),
            eq(hostedDraftQueues.franchiseId, dm.mine.id),
          ))
        : Promise.resolve([undefined]),
      dm.draft.status === "active" && dm.draft.currentPickNo != null
        ? ownerForPick(db as any, dm.draft, dm.draft.currentPickNo).then((o) => o.franchiseId)
        : Promise.resolve(null),
    ]);
    const [pickOwners, pickRows, pickValues] = await Promise.all([
      pickOwnersFor(db as any, dm.draft),
      !isSeasonKind(dm.league.kind) ? Promise.resolve({}) : pickRowsFor(db as any, dm.draft),
      pickValuesFor(db as any, dm.league, dm.draft).catch(() => ({})),
    ]);
    // Your keepers before the draft seats them: the room's My Team lists them from the start.
    const myKeepers: string[] = dm.mine && dm.draft.type === "startup" && dm.draft.status === "scheduled" && isSeasonKind(dm.league.kind) && resolveKeeperSettings(dm.league.settings).count > 0
      ? (await keptRosterRows(db as any, dm.league)).filter((r: any) => r.franchiseId === dm.mine?.id).map((r: any) => String(r.playerId))
      : [];
    // Which of your players qualify for the league's Minors spots, so My Team seats them there.
    const myIds = new Set(dm.owned.map((f: any) => String(f.id)));
    const minorsEligible: string[] = isSeasonKind(dm.league.kind) && Number(leagueRosterSlotsOf(dm.league.settings)?.MiLB) > 0 && dm.mine
      ? await minorsEligibleIds(db as any, dm.league, [...selections.filter((x: any) => myIds.has(String(x.franchiseId))).map((x: any) => String(x.playerId)), ...myKeepers]).catch(() => [])
      : [];
    const [byId, keeperSlots, auction, boardNote] = await Promise.all([
      // `club`: a drafted college, high school or overseas player's row says where he plays, as his pool row did.
      playerRowsFor(db as any, [...selections.map((x: any) => String(x.playerId)), ...myKeepers], { club: true }),
      // Keeper customization: how many keepers will fill their rounds when a scheduled startup draft starts. No Cost
      // keepers count too (DR8): they take each team's last picks at the start, as seedKeeperSlots seats them.
      dm.draft.type === "startup" && dm.draft.status === "scheduled" && (resolveKeeperSettings(dm.league.settings).cost.model !== "none" || keepersFillLastPicks(dm.league.settings))
        ? db.select({ id: hostedRosters.id }).from(hostedRosters).where(Number((dm.league.settings as any)?.keepers?.cutSeason) === Number(dm.league.seasonYear)
          ? eq(hostedRosters.leagueId, dm.league.id) // after the cut every rostered player is a keeper
          : and(eq(hostedRosters.leagueId, dm.league.id), eq(hostedRosters.keeper, true))).then((rows) => rows.length)
        : Promise.resolve(0),
      auctionView(db as any, dm.draft.id, dm.mine?.id ?? null),
      // DR6: a keeper league's board before its keeper cut leaves out every rostered player; the room says so.
      preCutBoardNote(db as any, dm.league, dm.draft).catch(() => null),
    ]);
    const log = await orderLog(db as any, dm.draft.id);
    // A league with LF / CF / RF spots: each drafted player's earned LF, CF and RF, as his pool row listed them (withLeagueOutfield).
    const outfield = await withLeagueOutfield(db as any, dm.league, Object.entries(byId).map(([id, row]: [string, any]) => ({ id, row, positions: row?.positions ?? null })), (x) => x.id);
    const draftedPlayers = Object.fromEntries(outfield.map((x) => [x.id, x.positions === (x.row?.positions ?? null) ? x.row : { ...x.row, positions: x.positions }]));
    // The manager behind each team, named on a traded pick's cell on the room's board.
    const managers = isSeasonKind(dm.league.kind) ? await managerNames(db as any, dm.league.settings, dm.franchises as any[]).catch(() => new Map<string, string | null>()) : new Map<string, string | null>();
    res.json({
      eventSeq,
      draft: dm.draft,
      // A demo league's draft runs on the league's own clock (server/hosted/demo): how far it is from the wall clock, so
      // the room counts its deadlines down right. Left out for every other draft.
      ...(isDemoLeague(dm.league) ? { clockOffsetMs: clockNow() - Date.now() } : {}),
      // WP4 4.2: why a scheduled start did not go through, until the commissioner moves the draft.
      startError: draftStartErrorFor(dm.league.settings, dm.draft.id),
      selections,
      // Claim tokens are the commissioner's to hand out, same as the league detail.
      franchises: (dm.isCommissioner ? dm.franchises : dm.franchises.map(({ claimToken: _claimToken, ...f }: any) => f)).map((f: any) => (managers.has(f.id) ? { ...f, manager: managers.get(f.id) } : f)),
      myFranchiseId: dm.mine?.id ?? null,
      // Multiple teams per manager: every team the caller runs here, for the room's team switcher and turn checks.
      myFranchiseIds: dm.owned.map((f: any) => f.id),
      isCommissioner: dm.isCommissioner,
      adminView: dm.adminView,
      onClockFranchiseId: onClock,
      // Hardening plan 3.2: traded picks belong to their new owner in the room.
      pickOwners,
      // In-room pick trades: the pick row behind each overall pick, so the room can offer it in a trade.
      pickRows,
      // Hardening plan 5.3: what each pick is worth in the league's own pick pricing.
      pickValues,
      // Hardening plan 5.4: names for every selection, so the board never shows a bare id.
      playersById: draftedPlayers,
      myQueue: myQueue ?? null,
      keeperSlots,
      myKeepers,
      minorsEligible,
      boardNote,
      // DR10: an order no tool has set here that is the one the league's old host sent says so ("Team slot order" did not).
      hostOrder: !log && dm.draft.type === "startup" && !orderDrawWaits(dm.draft) ? hostOrderOf(dm.league.settings, dm.league.seasonYear, dm.draft.draftOrder as string[], dm.franchises as any[]) : null,
      // Dec 5 2026: the commissioner's order tools offer the order from the brackets where the league plays for it.
      bracketOrderTool: isSeasonKind(dm.league.kind) && bracketOrderOffered(dm.league.settings),
      // Playoff readiness B2: the room shows open spots from the roster shape.
      league: { id: dm.league.id, name: dm.league.name, kind: dm.league.kind ?? null, leagueType: dm.league.leagueType ?? null, inviteCode: dm.league.inviteCode ?? null, rosterSlots: leagueRosterSlotsOf(dm.league.settings), customSlots: normalizeCustomSlots((dm.league.settings as any)?.roster?.customSlots ?? (dm.league.settings as any)?.customSlots), seasonYear: dm.league.seasonYear, state: dm.league.state ?? null, settings: !isSeasonKind(dm.league.kind) ? null : redactSettings(dm.league.settings, settingsViewerOf(dm)), openSeats: openSeatsModeOf(dm.league.settings),
        // Football Draft Party (D15): the room tells the commissioner they pick for each team in person.
        party: isFootballKind(dm.league.kind) && outsideRules().isPartyDraft(dm.draft, dm.league.settings),
        // A football public room's Quick Chat presets (spec 7.1); null where chat is free text.
        quickChat: outsideRulesIfAny()?.quickChat(dm.league.settings) ?? null,
        // Copies of each player: with one, a drafted player is off every team's pool, so a room patches its pool in place.
        copies: resolveCopies(dm.league.settings) },
      auction,
      orderLog: log,
    });
  } catch (err) { replyFailed(res, err, "[hosted] draft detail error:", "Failed to load draft"); }
});

router.get("/api/hosted/drafts/:id/events", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    const after = Number(req.query.after) || 0;
    // The room polls here while its stream is down: that counts as being in the room (draftPresence.ts).
    draftPresence.touch(dm.draft.id, req.user.id);
    const [events, hidden] = await Promise.all([eventsSince(db as any, dm.draft.id, after), hiddenUsersFor(db as any, dm.viewUserId ?? req.user.id)]);
    res.json({ events: events.map((e: any) => maskBlockedEvent(e, hidden)) });
  } catch (err) { replyFailed(res, err, "[hosted] events error:", "Failed to load events"); }
});

/** SSE stream of draft events (FR-DFT-7 realtime), handler in hosted/draftStream.ts. EventSource cannot send the
 *  bearer header, so the room first takes a two-minute draft ticket here and opens /stream?t=<ticket>; a request
 *  that does carry a bearer still opens it without one. */
router.post("/api/hosted/drafts/:id/stream/ticket", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    // The admin's context rides in the signed ticket; the stream cannot see the view-as header.
    res.json(mintDraftTicket(req.user.id, dm.draft.id, undefined, undefined, draftTicketClaim(dm)));
  } catch (err) { replyFailed(res, err, "[hosted] draft ticket error:", "Draft stream unavailable"); }
});

router.get("/api/hosted/drafts/:id/stream", createDraftStreamHandler({
  loadMembership: streamMembership(loadDraftMembership),
  eventsSince: (draftId, after) => eventsSince(db as any, draftId, after),
  latestSeq: (draftId) => latestEventSeq(db as any, draftId),
  onOpen: (draftId, userId) => draftPresence.open(draftId, userId),
  hiddenUsers: (userId) => hiddenUsersFor(db as any, userId),
}));

/** In the Room: the draft's teams in draft order with their managers, each marked present while
 *  its manager has the room open (draftPresence.ts). Members only; the desktop room polls it every 15 s.
 */
router.get("/api/hosted/drafts/:id/presence", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    // The poll comes from an open room, so it counts too.
    draftPresence.touch(dm.draft.id, req.user.id);
    const franchises = (dm.franchises ?? []) as { id: string; name: string; userId?: string | null }[];
    const managers = await managerNames(db as any, (dm.league as any)?.settings, franchises);
    const teams = roomTeams((dm.draft as any).draftOrder as string[] | null, franchises, managers, draftPresence.present(dm.draft.id), dm.draft as any);
    res.json({ teams });
  } catch (err) { replyFailed(res, err, "[hosted] draft presence error:", "Failed to load the room"); }
});

router.post("/api/hosted/drafts/:id/start", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftCommissionerOrReply(req, res);
    if (!dm) return;
    // An auction held in person refuses (409 offline_draft); football, Playoff Draft and Long Ball pools are built first (draftCommish.ts).
    // A start that cuts keepers answers 409 keeper_cut_confirm with the numbers until sent with confirmKeeperCut: true.
    const result = await startDraftNow(db as any, dm, req.user.id, clockNow(), { confirmKeeperCut: req.body?.confirmKeeperCut === true });
    await auditAdminDraftWrite(db as any, dm, req.user.id, "start");
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] start draft error:", "Failed to start draft"); }
});

router.post("/api/hosted/drafts/:id/pick", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id, { turn: true });
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    if (!dm.mine && !dm.isCommissioner) return res.status(403).json({ error: "Not a member" });
    const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
    // Setup tiers: Medium enforces its hitter/pitcher counts (and so does any older league
    // with the caps), Advanced enforces slot fit; Simple and older shaped leagues draft freely. A commissioner with no team
    // here is checked for the team that owns the pick (SD7).
    const v = await roomPickProblem(db as any, dm, { pickNo: req.body?.pickNo, playerId: req.body?.playerId });
    if (v) return res.status(409).json({ error: v });
    const result = await sendPhonePick(db as any, {
      draftId: dm.draft.id,
      pickNo: Number(req.body?.pickNo),
      playerId: String(req.body?.playerId ?? ""),
      franchiseId: dm.mine?.id,
      madeBy: dm.mine ? "user" : "commissioner",
      madeByUserId: req.user.id,
      isInPool: (id) => pool.has(id),
      slot: typeof req.body?.slot === "string" && req.body.slot ? req.body.slot : null,
    }, clockNow());
    await auditAdminDraftWrite(db as any, dm, req.user.id, "pick", { playerId: String(req.body?.playerId ?? "") });
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] pick error:", "Failed to make pick"); }
});

router.put("/api/hosted/drafts/:id/queue", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftTeamOrReply(req, res);
    if (!dm) return;
    // DC1: the room names the team whose queue it shows, so a save made as the clock moves to another of
    // the manager's teams still lands on the list that was on screen. Only a team of the caller's counts.
    const named = typeof req.body?.franchiseId === "string" ? dm.owned.find((f: { id: string }) => f.id === req.body.franchiseId) ?? null : null;
    const team = named ?? dm.mine;
    // A field left out keeps what is saved (DC1, DC11): the room sends only what the manager changed, as the app does.
    const queue = Array.isArray(req.body?.queue) ? req.body.queue.slice(0, QUEUE_MAX).map(String) : undefined;
    const watchlist = Array.isArray(req.body?.watchlist) ? req.body.watchlist.slice(0, QUEUE_MAX).map(String) : undefined;
    const autopick = typeof req.body?.autopickEnabled === "boolean" ? req.body.autopickEnabled : undefined;
    // The room's own id for this save comes back in queue_saved, so that room knows its echo (DC1). Never stored.
    const saveId = typeof req.body?.saveId === "string" ? req.body.saveId.slice(0, 64) : undefined;
    const result = await setQueue(db as any, dm.draft.id, team.id, queue, watchlist, autopick, typeof req.body?.instantPick === "boolean" ? req.body.instantPick : undefined, saveId);
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] queue error:", "Failed to save queue"); }
});

// My queue from one of my boards: the board's order, kept to this
// draft's pool, replaces the queue. Body: { boardId }.
router.post("/api/hosted/drafts/:id/queue/board", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftTeamOrReply(req, res);
    if (!dm) return;
    if (dm.draft.status === "complete") return res.status(409).json({ error: "This draft is over." });
    const boardId = String(req.body?.boardId ?? "");
    if (!boardId) return res.status(400).json({ error: "Pick a board" });
    const out = await queueFromBoard(db as any, dm.draft, dm.mine.id, req.user.id, boardId);
    // DE6: before a keeper league's cut the board has no rostered players, so a board's best players are skipped. Say why.
    res.json({ ...out, boardNote: out.outside > 0 ? await preCutBoardNote(db as any, dm.league, dm.draft).catch(() => null) : null });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] queue from board error:", "Failed to load your board"); }
});

// Draft Rankings on My Team: my queue and switches, readable before the room opens.
router.get("/api/hosted/drafts/:id/my-rankings", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftTeamOrReply(req, res);
    if (!dm) return;
    const [q] = await db.select().from(hostedDraftQueues).where(and(eq(hostedDraftQueues.draftId, dm.draft.id), eq(hostedDraftQueues.franchiseId, dm.mine.id)));
    const opts = (dm.draft.poolFilter as any)?.options ?? {};
    res.json({ status: dm.draft.status, queue: (q?.queue as string[] | null) ?? [], autopickEnabled: q?.autopickEnabled !== false, autoDraft: opts.autoDraft?.[dm.mine.id] ?? null });
  } catch (err) { replyFailed(res, err, "[hosted] my rankings error:", "Failed to load your rankings"); }
});

// Auto-Draft switch: my picks go in two seconds after I come on the clock. With `franchiseId`
// the commissioner switches it for any team in the league: an open team he wants to pick for by hand, or a
// manager who is not there. Anyone else may name only a team of their own.
router.post("/api/hosted/drafts/:id/auto-draft", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id);
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    const target = autoDraftSwitchTarget(
      { mineId: dm.mine?.id ?? null, ownedIds: dm.owned.map((f: any) => f.id), isCommissioner: dm.isCommissioner, teamIds: dm.franchises.map((f: any) => f.id) },
      req.body?.franchiseId,
    );
    if ("refused" in target) {
      if (target.refused === "commissioner_only") return res.status(403).json({ error: "Commissioner only" });
      if (target.refused === "team_not_found") return res.status(404).json({ error: "That team is not in this league" });
      return res.status(403).json({ error: "You have no team in this league" });
    }
    const out = await setAutoDraft(db as any, dm.draft.id, target.franchiseId, req.body?.on === true, clockNow());
    if (target.forOther) await auditAdminDraftWrite(db as any, dm, req.user.id, "auto-draft", { franchiseId: target.franchiseId });
    res.json(out);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] auto-draft error:", "Failed to change auto-draft"); }
});

router.post("/api/hosted/drafts/:id/chat", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id);
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    if (!dm.isMember || dm.adminView === "spectator") return res.status(403).json({ error: "Not a member" });
    // Trimmed and cut to 500, refused when empty or off a football room's Quick Chat (shared/hosted/draftChatLine.ts).
    const line = draftChatLine(dm.league.settings, req.body?.body);
    if (line.problem != null) return res.status(400).json({ error: line.problem });
    const body = line.body;
    assertChatClean(body);
    const msg = await postChatMessage(db as any, dm.draft.id, req.user.id, body, draftChatName(dm));
    res.json({ message: msg });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] chat error:", "Failed to send message"); }
});

router.get("/api/hosted/drafts/:id/chat", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await draftMemberOrReply(req, res);
    if (!dm) return;
    // The newest 500 lines, oldest first, without the reader's blocked members, and the room's reactions (hosted/draftRoomChat.ts).
    res.json(await draftChatRead(db as any, dm.draft.id, dm.viewUserId ?? req.user.id));
  } catch (err) { replyFailed(res, err, "[hosted] chat list error:", "Failed to load chat"); }
});

/** Room Chat: one of the five reactions on a pick or a message, toggled per member, streamed to the room. */
router.post("/api/hosted/drafts/:id/reactions", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id);
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    if (!dm.isMember || dm.adminView === "spectator") return res.status(403).json({ error: "Not a member" });
    res.json(await toggleDraftReaction(db as any, { draftId: dm.draft.id, kind: req.body?.kind, targetId: req.body?.targetId, emoji: req.body?.emoji, userId: req.user.id }));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] reaction error:", "Failed to save the reaction"); }
});

export default router;
