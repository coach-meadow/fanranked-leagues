/**
 * What a manager looks through and marks: streams, hot players, the weekly recap, prospects, injury tags, player
 * notes and the watchlist.
 */
import { Router } from "express";
import { eq } from "drizzle-orm";
import { hostedRosters } from "@shared/schema";
import { seatMask } from "../hosted/lineupVisibility";
import { isDynasty } from "../hosted/fun/dynastyShell";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { settingsViewerOf } from "../hosted/leagueApi";
import { streamsFor } from "../hosted/fun/streams";
import { hotFor } from "../hosted/fun/hot";
import { prospectsFor } from "../hosted/fun/prospects";
import { watchlistOf, setWatched, setWatchlist, watchTeamOf } from "../hosted/fun/watchlists";
import { injuryTagsView, setInjuryTypes, setInjuryTag } from "../hosted/fun/injuryTags";
import { notesView, notesIndex, savePlayerNote, setLeagueNotesBy, canWriteLeagueNotes, leagueNotesBy, readOnlyNotes } from "../hosted/fun/playerNotes";
import { weekFacts, renderRecap, postWeeklyRecap, recapPosted } from "../hosted/fun/weeklyRecap";
import { writeLimiter, loadMembership, commishAct, member, loadCardMembership } from "./hostedFunRequest";
import { memberOrReply, replyFailed } from "./hostedMember";

const router = Router();

/** Hardening plan 5.1: free agents to stream this week, ranked by my category needs. */
router.get("/api/hosted/leagues/:id/fun/streams", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    if (!isDynasty(m.league)) return res.status(400).json({ error: "Streams are for dynasty leagues" });
    const slot = String(req.query.slot ?? "H") === "P" ? "P" : "H";
    const rostered = await db.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, m.league.id));
    res.json(await streamsFor(db as any, m.league as any, m.mine?.id ?? null, rostered.map((r) => r.playerId), slot as "H" | "P"));
  } catch (err: any) { replyFailed(res, err, "[streams] failed:", `Streams did not load: ${String(err?.message ?? err).slice(0, 160)}`); }
});

/** Who is hot (hardening plan 5.2): the last seven days across the pool, rostered and free agents. */
router.get("/api/hosted/leagues/:id/fun/hot", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    if (!isDynasty(m.league)) return res.status(400).json({ error: "Who is hot is for dynasty leagues" });
    res.json(await hotFor(db as any, m.league as any, { tables: String(req.query.tables ?? "") === "1" }));
  } catch (err: any) { replyFailed(res, err, "[hot] failed:", `Who is hot did not load: ${String(err?.message ?? err).slice(0, 160)}`); }
});

/** Weekly recap (hardening plan 5.2): read any week's recap; commissioners can post it to chat now. */
router.get("/api/hosted/leagues/:id/fun/recap/week", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const week = Number(req.query.week);
    if (!Number.isFinite(week) || week < 1) return res.status(400).json({ error: "Pick a week" });
    const facts = await weekFacts(db as any, m.league as any, week);
    res.json(facts ? { facts, text: renderRecap(facts), posted: recapPosted(m.league as any, week) } : { facts: null, text: "", posted: false });
  } catch (err: any) { replyFailed(res, err, "[recap-week] failed:", `The recap did not load: ${String(err?.message ?? err).slice(0, 160)}`); }
});

router.post("/api/hosted/leagues/:id/fun/recap/post", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isCommissioner) return res.status(403).json({ error: "Only the commissioner can post the recap" });
    const week = Number(req.body?.week);
    if (!Number.isFinite(week) || week < 1) return res.status(400).json({ error: "Pick a week" });
    const r = await postWeeklyRecap(db as any, m.league as any, week);
    if (!r) return res.status(400).json({ error: "That week has no matchups yet" });
    res.json({ ok: true, sent: r.sent, text: r.text });
  } catch (err: any) { replyFailed(res, err, "[recap-post] failed:", `The recap was not posted: ${String(err?.message ?? err).slice(0, 160)}`); }
});

/** Prospect tracker (hardening plan 5.3): rostered prospects across the league and the best free ones. */
router.get("/api/hosted/leagues/:id/fun/prospects", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const board = await prospectsFor(db as any, m.league as any);
    // Hide Rosters Until the Deadline: another team's seats wait for their lock.
    const seatOf = await seatMask(db as any, m.league as any, settingsViewerOf(m), board.rostered.map((r) => ({ franchiseId: r.ownerId, playerId: r.id })));
    res.json({ ...board, rostered: board.rostered.map((r) => ({ ...r, slot: seatOf(r.ownerId, r.id, r.slot) })) });
  } catch (err: any) { replyFailed(res, err, "[prospects] failed:", `Prospects did not load: ${String(err?.message ?? err).slice(0, 160)}`); }
});

/** Custom injury types and tags: members read them, the commissioner sets them. */
router.get("/api/hosted/leagues/:id/fun/injury-types", isAuthenticated, member(async (m) => injuryTagsView(db as any, m.league as any)));
router.put("/api/hosted/leagues/:id/fun/injury-types", isAuthenticated, writeLimiter, commishAct(async (m, req) => ({ types: await setInjuryTypes(db as any, m.league.id, req.user.id, req.body?.types) })));
router.put("/api/hosted/leagues/:id/fun/injury-tags/:playerId", isAuthenticated, writeLimiter, commishAct(async (m, req) => setInjuryTag(db as any, m.league as any, req.user.id, String(req.params.playerId), req.body ?? {})));

/** Member action with engine error codes, like commishAct (player notes, Sep 26 2026). `load`: who counts as a member;
 *  the card's reads pass loadCardMembership, so an admin outside the league reads as a spectator. */
const memberAct = (
  handler: (m: NonNullable<Awaited<ReturnType<typeof loadCardMembership>>>, req: any) => Promise<unknown>,
  load: (id: string, req: any) => ReturnType<typeof loadCardMembership> = (id, req) => loadMembership(id, req.user.id),
) => async (req: any, res: any) => {
  try {
    const m = await load(req.params.id, req);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    res.json(await handler(m, req));
  } catch (err) {
    if (err instanceof DraftEngineError) {
      const status = err.code === "not_found" ? 404 : err.code === "bad_franchise" ? 403 : err.code === "bad_request" || err.code === "invalid" ? 400 : 409;
      return res.status(status).json({ error: err.message, code: err.code });
    }
    replyFailed(res, err, "[hosted-fun] notes error:", "Request failed");
  }
};

/** Player notes: my private note and the league's notes on a player. Without playerId, the index of both.
 *  The player card's Notes tab reads it, so an admin outside the league reads it as a spectator: the league's notes, read only (`readOnly`, no write); the writes below stay members only.
 */
router.get("/api/hosted/leagues/:id/fun/player-notes", isAuthenticated, memberAct(async (m, req) => {
  const settings = (m.league as any).settings;
  const pid = String(req.query.playerId ?? "").trim();
  const me = m.viewUserId ?? req.user.id; // admin view-as reads the seat's notes
  const view = pid ? notesView(settings, me, !!m.isCommissioner, pid) : { ...notesIndex(settings, me), canWrite: canWriteLeagueNotes(settings, !!m.isCommissioner), by: leagueNotesBy(settings) };
  return "adminView" in m && m.adminView === "spectator" ? readOnlyNotes(view) : view;
}, (id, req) => loadCardMembership(id, req.user)));
/** scope "mine": set or clear my private note. scope "league": add a note, or edit / delete one by noteId. */
router.put("/api/hosted/leagues/:id/fun/player-notes", isAuthenticated, writeLimiter, memberAct(async (m, req) => savePlayerNote(
  db as any, m.league as any, { userId: req.user.id, mine: m.mine ?? null, isCommissioner: !!m.isCommissioner },
  { scope: req.body?.scope, playerId: req.body?.playerId, text: req.body?.text, noteId: req.body?.noteId },
)));
/** Commissioner: league notes by the commissioner only, or by any member. */
router.put("/api/hosted/leagues/:id/fun/player-notes/settings", isAuthenticated, writeLimiter, commishAct(async (m, req) => ({ by: await setLeagueNotesBy(db as any, m.league.id, req.body?.leagueNotesBy) })));

/**
 * Watchlist on the server (hardening plan 5.4): read mine, change mine. One list per team, the acting team's.
 * The website sends one flip, { playerId, watched }, so a browser that never loaded the list can't replace it. A page
 * open since before Dec 24 2026 still sends the whole list as { ids }.
 */
router.get("/api/hosted/leagues/:id/fun/watchlist", isAuthenticated, member(async (m, req) => ({ ids: watchlistOf((m.league as any).settings, m.viewUserId ?? req.user.id, watchTeamOf(m as any)) })));
router.put("/api/hosted/leagues/:id/fun/watchlist", isAuthenticated, writeLimiter, memberAct(async (m, req) => {
  // A public league reads as "member" for anyone signed in; only its managers and commissioners keep a watchlist in it.
  if (!m.mine && !m.isCommissioner) throw new DraftEngineError("bad_franchise", "Only this league's managers can keep a watchlist here");
  const playerId = String(req.body?.playerId ?? "").trim();
  if (playerId) {
    if (typeof req.body?.watched !== "boolean") throw new DraftEngineError("bad_request", "Say whether to watch him or stop watching him");
    const { ids } = await setWatched(db as any, m.league.id, req.user.id, playerId, req.body.watched, watchTeamOf(m as any));
    return { ids };
  }
  return { ids: await setWatchlist(db as any, m.league.id, req.user.id, req.body?.ids, watchTeamOf(m as any)) };
}));

export default router;
