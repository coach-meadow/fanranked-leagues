/** Lineup tools: copy today forward, start active players, optimize and auto-start. */
import { Router } from "express";
import { shiftIsoDay } from "@shared/hosted/etTime";
import { contestActor, outsideContest } from "../hosted/outsideContest";
import type { Membership } from "../hosted/membership";
import { clockNow } from "../lib/clock";
import { isDynasty } from "../hosted/fun/dynastyShell";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { etDate } from "../hosted/scoring/statSync";
import { clearPlannedSeats } from "../hosted/dayLineups";
import { startActivePlayers } from "../hosted/fun/startActive";
import { applyLineupMoves, lineupSuggestion, OptimizeRefusal } from "../hosted/lineupOptimizer";
import { saveAutoStart } from "../hosted/fun/autoStart";
import { writeLimiter, loadMembership } from "./hostedFunRequest";

const router = Router();

/**
 * The team a lineup write acts on: the team named in the body (`franchiseId`) when the caller owns it
 * or is the commissioner (the slot route already lets them move its players), else the caller's own team.
 */
function lineupTeamFor(m: Membership, body: any): { team: { id: string } } | { status: number; error: string } {
  const wanted = body?.franchiseId ? String(body.franchiseId) : null;
  let target: { id: string } | null = m.mine ?? null;
  if (wanted && wanted !== m.mine?.id) {
    if (!m.isCommissioner) return { status: 403, error: "Not your roster" };
    target = m.franchises.find((f) => f.id === wanted) ?? null;
    if (!target) return { status: 404, error: "That team is not in this league" };
  }
  if (!target) return { status: 403, error: "You have no team in this league" };
  return { team: target };
}

/** Hardening plan 4.3: the days ahead follow today's lineup again. L6: the team on the page, `franchiseId`, as Start Active Players takes it. */
router.post("/api/hosted/leagues/:id/fun/roster/copy-forward", isAuthenticated, writeLimiter, async (req: any, res: any) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    const t = lineupTeamFor(m, req.body);
    if ("error" in t) return res.status(t.status).json({ error: t.error });
    res.json({ franchiseId: t.team.id, cleared: await clearPlannedSeats(db as any, t.team.id, shiftIsoDay(etDate(clockNow()), 1)) });
  } catch (err: any) { res.status(500).json({ error: `Could not clear the days ahead: ${String(err?.message ?? err).slice(0, 160)}` }); }
});

/** Hardening plan 4.3: fill open active spots from the bench with players who have a game that day. */
router.post("/api/hosted/leagues/:id/fun/roster/start-active", isAuthenticated, writeLimiter, async (req: any, res: any) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!isDynasty(m.league) && m.league.kind !== "playoff_draft") return res.status(400).json({ error: "This format has no lineup" });
    // The team on the page gets filled. A commissioner can fill any team in the league; everyone else fills their own.
    const t = lineupTeamFor(m, req.body);
    if ("error" in t) return res.status(t.status).json({ error: t.error });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date ?? "")) ? String(req.body.date) : etDate(clockNow());
    const out = await startActivePlayers(db as any, m.league as any, t.team.id, date, clockNow());
    // L5: a day that is over has no lineup to fill; the fill would write today's seats from that day's games.
    if (out.reason === "past_day") return res.status(400).json({ error: "That day is over. Start Active Players fills today and the days ahead.", code: "past_day" });
    // A league that sets one lineup per week takes a day ahead only on the next week's first day (weeklyRoster.lineupWriteFor).
    if (out.reason === "one_lineup") return res.status(409).json({ error: out.note, code: "one_lineup" });
    // Grand Prize (spec 2.3): the manager pressed it and it seated someone. The morning runAutoStart never counts.
    if (out.seated.length > 0) outsideContest().noteMove({ leagueId: m.league.id, franchiseId: t.team.id, actorUserId: contestActor(req), kind: "lineup", atMs: clockNow() });
    res.json(out);
  } catch (err: any) { res.status(500).json({ error: `Could not fill the lineup: ${String(err?.message ?? err).slice(0, 160)}` }); }
});

/**
 * Optimize Lineup (phase 4, Nov 16 2026): the best lineup Frank projects for the team on the page (`franchiseId`, as
 * Start Active Players takes it) for `date`, and the moves to it. Read only; the sheet shows it before anything moves.
 */
router.get("/api/hosted/leagues/:id/fun/roster/optimize", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    const t = lineupTeamFor(m, { franchiseId: typeof req.query.franchiseId === "string" ? req.query.franchiseId : undefined });
    if ("error" in t) return res.status(t.status).json({ error: t.error });
    res.json(await lineupSuggestion(db as any, m.league, t.team.id, { date: req.query.date, nowMs: clockNow() }));
  } catch (err: any) { res.status(500).json({ error: `Could not read the lineup: ${String(err?.message ?? err).slice(0, 160)}` }); }
});

/** Apply the moves the sheet showed, through the lineup move (fun/slotMove.ts), benchings first. Lock gated as the other lineup writes. */
router.post("/api/hosted/leagues/:id/fun/roster/optimize", isAuthenticated, writeLimiter, async (req: any, res: any) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    const t = lineupTeamFor(m, req.body);
    if ("error" in t) return res.status(t.status).json({ error: t.error });
    const raw = Array.isArray(req.body?.moves) ? req.body.moves : null;
    if (!raw || raw.length > 80) return res.status(400).json({ error: "Send the moves to apply.", code: "bad_moves" });
    const moves = raw.map((x: any) => ({ playerId: String(x?.playerId ?? ""), from: String(x?.from ?? ""), to: String(x?.to ?? "") }));
    res.json(await applyLineupMoves(db as any, m, t.team.id, { date: req.body?.date, moves }, { actor: contestActor(req) }));
  } catch (err: any) {
    if (err instanceof OptimizeRefusal) return res.status(err.status).json({ error: err.message, code: err.code, applied: err.applied });
    res.status(500).json({ error: `Could not apply the lineup: ${String(err?.message ?? err).slice(0, 160)}` });
  }
});

/**
 * Auto-start: a manager turns the morning fill on or off for their team; the commissioner can set
 * any team. `on: null` clears the team's own choice so the league default applies.
 */
router.post("/api/hosted/leagues/:id/fun/roster/auto-start", isAuthenticated, writeLimiter, async (req: any, res: any) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!isDynasty(m.league) && m.league.kind !== "playoff_draft") return res.status(400).json({ error: "This format has no lineup" });
    const wanted = req.body?.franchiseId ? String(req.body.franchiseId) : m.mine?.id ?? null;
    if (!wanted) return res.status(403).json({ error: "You have no team in this league" });
    if (wanted !== m.mine?.id && !m.isCommissioner) return res.status(403).json({ error: "Not your team" });
    if (!m.franchises.some((f) => f.id === wanted)) return res.status(404).json({ error: "That team is not in this league" });
    const on = req.body?.on === null ? null : req.body?.on === true;
    const saved = await saveAutoStart(db as any, m.league.id, wanted, on);
    res.json({ franchiseId: saved.franchiseId, on: saved.on, leagueDefault: saved.leagueDefault });
  } catch (err: any) { res.status(500).json({ error: `Could not save auto-start: ${String(err?.message ?? err).slice(0, 160)}` }); }
});

export default router;
