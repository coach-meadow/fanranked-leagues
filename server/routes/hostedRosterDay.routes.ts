/** A team's day: the MLB games, the team-day page, and the manager's own adds, drops, lineup moves and column values. */
import { Router } from "express";
import { teamLockOf } from "@shared/hosted/leagueGuards";
import { contestActor, outsideContest } from "../hosted/outsideContest";
import { clockNow } from "../lib/clock";
import { dynastyRosterMove } from "../hosted/fun/rosterMove";
import { cantDropProblem as sharedCantDropProblem } from "../hosted/dropRules";
import { teamDayAnswer } from "../hosted/fun/teamDay";
import { rosterSlotMove } from "../hosted/fun/slotMove";
import { managerRosterMove } from "../hosted/fun/freeAgency";
import { addLandingRead } from "../hosted/fun/dynastyMoves";
import { isDynasty } from "../hosted/fun/dynastyShell";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { etDate } from "../hosted/scoring/statSync";
import { saveRosterColumnValue } from "../hosted/rosterColumnValues";
import { dayGames } from "../hosted/fun/dayGames";
import { writeLimiter, loadMembership } from "./hostedFunRequest";
import { memberOrReply, replyFailed } from "./hostedMember";

const router = Router();

/** The day's MLB games with scores: the League home's Tonight in MLB card. */
router.get("/api/hosted/leagues/:id/fun/games", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m || !m.isMember) return res.status(404).json({ error: "League not found" });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date ?? "")) ? String(req.query.date) : etDate(clockNow());
    res.json(await dayGames(db as any, date));
  } catch (err) { replyFailed(res, err, "[hosted-fun] games error:", "Failed to load games"); }
});

router.get("/api/hosted/leagues/:id/fun/team-day", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    if (m.league.kind !== "playoff_draft" && !isDynasty(m.league)) return res.status(400).json({ error: "Day view is for Playoff Draft and dynasty leagues" });
    const day = await teamDayAnswer(db, m, req.query);
    if ("error" in day) return res.status(400).json({ error: day.error });
    res.json(day);
  } catch (err) { replyFailed(res, err, "[hosted-fun] team-day error:", "Failed to load the day"); }
});

/**
 * Add / drop: a manager adds a free agent, drops a player, or
 * both in one move. The roster ceiling (draftable spots, else rounds) and
 * the lineup lock are enforced in managerRosterMove; the client shows a
 * confirmation first. Commissioners may pass franchiseId to act for a team.
 */
router.post("/api/hosted/leagues/:id/fun/roster/move", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    const fid = req.body?.franchiseId && m.isCommissioner ? String(req.body.franchiseId) : m.mine?.id;
    const fr = m.franchises.find((f) => f.id === fid);
    if (!fr) return res.status(403).json({ error: "You do not have a team in this league" });
    if (isDynasty(m.league)) {
      // Dynasty (plan 2.7): one shared path with the Discord /claim flow (server/hosted/fun/rosterMove.ts).
      const byCommissioner = m.isCommissioner && fid !== m.mine?.id;
      const out = await dynastyRosterMove(db as any, m.league, { id: fr.id, name: fr.name }, req.user.id,
        { add: req.body?.add ?? null, drop: req.body?.drop ?? null, bid: req.body?.bid, effective: req.body?.effective,
          // A claim's fallback drops, from the Players tab's add sheet (the claim engine keeps at most two).
          altDrops: Array.isArray(req.body?.altDropPlayerIds) ? req.body.altDropPlayerIds.map(String) : undefined }, { byCommissioner });
      // Grand Prize (spec 2.3): an add, a queued add or a claim; a drop on its own is not a counted move.
      if (req.body?.add) outsideContest().noteMove({ leagueId: m.league.id, franchiseId: fr.id, actorUserId: contestActor(req), kind: "claimed" in out ? "claim" : "add", playerId: String(req.body.add), atMs: clockNow() });
      if ("queued" in out) return res.json({ ok: true, ...out.body });
      return res.json(out);
    }
    if (req.body?.drop && !(m.isCommissioner && fid !== m.mine?.id)) { const p = await cantDropProblem(m.league.settings, String(req.body.drop)); if (p) return res.status(409).json({ error: p, code: "cant_drop" }); }
    const out = await managerRosterMove(db as any, m.league as any, { id: fr.id, name: fr.name }, req.user.id,
      { add: req.body?.add ?? null, drop: req.body?.drop ?? null, bid: req.body?.bid != null ? Number(req.body.bid) : null, effective: req.body?.effective === "tomorrow" ? "tomorrow" : null }, { isCommissioner: m.isCommissioner && fid !== m.mine?.id });
    if (req.body?.add) outsideContest().noteMove({ leagueId: m.league.id, franchiseId: fr.id, actorUserId: contestActor(req), kind: (out as any).claimed ? "claim" : "add", playerId: String(req.body.add), atMs: clockNow() });
    res.json({ ok: true, ...out });
  } catch (err: any) {
    if (err instanceof DraftEngineError) return res.status(err.code === "not_found" ? 404 : 409).json({ error: err.message, code: err.code });
    replyFailed(res, err, "[hosted-fun] roster move error:", "Failed to make the move");
  }
});

/** Where an add or a won claim would land on my team with no drop, for a full roster's add screens; `slot` null: he needs a drop. */
router.get("/api/hosted/leagues/:id/fun/roster/landing", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const add = String(req.query.add ?? "");
    if (!add) return res.status(400).json({ error: "Name the player" });
    if (!m.mine || !isDynasty(m.league)) return res.json({ slot: null });
    res.json(await addLandingRead(db as any, m.league, m.mine.id, add));
  } catch (err) { replyFailed(res, err, "[hosted-fun] add landing error:", "Failed to check the roster"); }
});

/** The can't-drop refusal for a player today, or null. Shared with the Discord /claim flow. */
const cantDropProblem = (settings: any, playerId: string) => sharedCantDropProblem(db as any, settings, playerId);

/**
 * Lineup move: put a player in a slot they are eligible for.
 * `slot` is any roster slot key (C, OF, UTIL, SP, BN, IR, IR60, MiLB, ...);
 * `auto` clears the choice. `displace` names the player currently holding
 * the slot to swap out. Owner or commissioner. planMove is the rule book.
 */
router.put("/api/hosted/leagues/:id/fun/roster/slot", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    const out = await rosterSlotMove(db, m, req.body, { actor: contestActor(req) });
    res.status(out.status).json(out.body);
  } catch (err: any) {
    if (err?.status === 409) return res.status(409).json({ error: err.message });
    replyFailed(res, err, "[hosted-fun] roster slot error:", "Failed to move player");
  }
});

/**
 * Custom roster columns: set one player's value in one column. Values are keyed by
 * player so they follow him across teams. The commissioner edits any value; a manager edits a
 * column marked for managers, for a player on his own roster. An empty value clears it.
 */
router.put("/api/hosted/leagues/:id/fun/roster-columns/value", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const fid = m.mine?.id ?? null;
    const out = await saveRosterColumnValue(db as any, m.league as any, { userId: req.user.id, isCommissioner: !!m.isCommissioner, franchiseId: fid, teamLocked: !!(fid && teamLockOf(m.league.settings, fid)) },
      { playerId: req.body?.playerId, columnId: req.body?.columnId, value: req.body?.value });
    res.json({ ok: true, ...out });
  } catch (err: any) {
    if (err instanceof DraftEngineError) return res.status(err.code === "not_found" ? 404 : err.code === "forbidden" ? 403 : 400).json({ error: err.message, code: err.code });
    replyFailed(res, err, "[hosted-fun] roster column error:", "Failed to save the value");
  }
});

export default router;
