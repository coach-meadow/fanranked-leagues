/**
 * What a trade can carry (plans 2.3 and 2.4): draft picks and their conditions, cash, the trade block and each team's
 * roster panes, then accepting and resolving a trade.
 */
import { Router } from "express";
import { isTeamManager } from "@shared/hosted/coManagers";
import { pickSeasonList, futurePickSeasons, futurePickRounds } from "@shared/hosted/trades";
import { groupRanks, weakestGroup, type ValuedPlayer } from "@shared/hosted/tradeBlockMatch";
import { clockNow } from "../lib/clock";
import { contestActor, outsideContest } from "../hosted/outsideContest";
import { settingsViewerOf } from "../hosted/leagueApi";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { valuesFor } from "../hosted/playerValues";
import { dynastyPoolSeason } from "../hosted/fun/dynastyShell";
import { tradePlayerRows, tradeRoster } from "../hosted/tradeRoster";
import { generatePicks, listPicks, cashLedger, settleCash } from "../hosted/picks";
import { setPickOwners } from "../hosted/pickOwners";
import { acceptTrade, commissionerResolveTrade } from "../hosted/transactionEngine";
import { pendingConditions, commissionerSettle } from "../hosted/pickConditions";
import { rosteredOwnersOf } from "../hosted/rows";
import { leaguePickValues } from "../hosted/tradeValues";
import { replyFailed } from "./hostedMember";
import { playersById, engineErrors, leagueAction, tradeOrReply, tradeSide } from "./hostedRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/picks", isAuthenticated, leagueAction("member", async (m) => ({ picks: await listPicks(db as any, m.league.id) })));
/** Picks priced from projected standings (plan 6.2), and whether the league trades later seasons' picks (X08). */
router.get("/api/hosted/leagues/:id/picks/values", isAuthenticated, leagueAction("member", async (m) => ({ ...(await leaguePickValues(db as any, m.league)), futurePicks: futurePickSeasons(m.league) > 0 })));

router.post("/api/hosted/leagues/:id/picks/generate", isAuthenticated, leagueAction("commissioner", (m, req) => {
  // Pick horizon: with no seasons named, the league's tradeable seasons after this one.
  const seasons = Array.isArray(req.body?.seasons) ? req.body.seasons.map(Number) : pickSeasonList(m.league, m.league.seasonYear + 1);
  // With no rounds named, the rounds the rollover would add (futurePickRounds): the full draft's in a keeper league.
  return generatePicks(db as any, m.league.id, seasons, Number(req.body?.rounds ?? futurePickRounds(m.league)), req.user.id);
}));

/** Commissioner Mode's Draft Picks grid: who owns each pick, every change of one save together. */
router.put("/api/hosted/leagues/:id/picks/owners", isAuthenticated, leagueAction("commissioner", (m, req) => setPickOwners(db as any, m.league.id, req.user.id, req.body ?? {})));

router.get("/api/hosted/leagues/:id/cash", isAuthenticated, leagueAction("member", async (m) => ({ lines: await cashLedger(db as any, m.league.id) })));

/** Trade engine plan 6.2: every condition and swap right on the league's picks; the commissioner settles one by hand. */
router.get("/api/hosted/leagues/:id/picks/conditions", isAuthenticated, leagueAction("member", (m) => pendingConditions(db as any, m.league)));
router.post("/api/hosted/leagues/:id/picks/:pickId/resolve", isAuthenticated, leagueAction("commissioner", (m, req) => commissionerSettle(db as any, m.league, String(req.params.pickId), Number(req.body?.index ?? 0), req.body?.outcome === "met" ? "met" : req.body?.outcome === "clear" ? "clear" : "unmet", req.user.id)));

router.post("/api/hosted/leagues/:id/cash/settle", isAuthenticated, leagueAction("commissioner", (m, req) =>
  settleCash(db as any, m.league.id, String(req.body?.tradeId ?? ""), Number(req.body?.index ?? 0), req.body?.settled !== false, req.user.id, !!req.body?.back),
));

// ── Trade block (plan 2.3) ───────────────────────────────────────────────────

router.get("/api/hosted/leagues/:id/trade-block", isAuthenticated, leagueAction("member", async (m) => {
  const stored: Record<string, any> = (m.league.settings as any)?.tradeBlock ?? {};
  // Trade block tool: a player traded or dropped since he was posted leaves the block, every
  // block player carries his current-season rank and dollars, and
  // the viewer learns their thinnest position group so the private "What I could offer" panel can hold it back.
  const held = await rosteredOwnersOf(db, m.league.id);
  const owner = new Map(held.map((r) => [r.playerId, r.franchiseId]));
  const blocks: Record<string, any> = Object.fromEntries(Object.entries(stored).map(([fid, b]: [string, any]) => [fid, { ...b, players: ((b?.players ?? []) as string[]).filter((p) => owner.get(p) === fid) }]));
  const onBlock = new Set(Object.values(blocks).flatMap((b: any) => b.players as string[]));
  const facts: Record<string, any> = await playersById(held.map((r) => r.playerId));
  const values: Record<string, any> = await valuesFor(m.league, held.map((r) => r.playerId)).catch(() => ({}));
  const dollars = (id: string): number | null => (values[id]?.dollars ?? null);
  const names = Object.fromEntries(Object.entries(facts).filter(([id]) => onBlock.has(id)).map(([id, p]) => [id, { ...p, rank: values[id]?.rank ?? null, dollars: dollars(id) }]));
  // The Trade Block page prints each player's season in the league's categories, the trade table's own lines.
  const lines = onBlock.size ? await tradePlayerRows(db, m.league, Array.from(onBlock).map((playerId) => ({ playerId, slot: null }))).catch(() => null) : null;
  for (const p of lines?.players ?? []) if (names[p.playerId]) Object.assign(names[p.playerId], { stats: p.stats, line: p.line, pitcher: p.pitcher });
  let myWeakest: { group: string; rank: number; teams: number } | null = null;
  if (m.mine) {
    const rosters: Record<string, ValuedPlayer[]> = {};
    for (const r of held) (rosters[r.franchiseId] ??= []).push({ playerId: r.playerId, positions: facts[r.playerId]?.positions ?? [], value: dollars(r.playerId) });
    const teams = Object.keys(rosters).length;
    const w = weakestGroup(groupRanks(rosters)[m.mine.id], teams);
    if (w) myWeakest = { ...w, teams };
  }
  return { blocks, playersById: names, hitCats: lines?.hitCats ?? [], pitCats: lines?.pitCats ?? [], myWeakest, season: await dynastyPoolSeason(m.league).catch(() => null) };
}));

/**
 * The "My trade block" picker: the viewer's
 * roster with rank, dollars and the season line. The shape lives in server/hosted/tradeRoster.ts.
 */
router.get("/api/hosted/leagues/:id/trade-block/mine", isAuthenticated, leagueAction("team", (m) => tradeRoster(db, m.league, m.mine!.id, settingsViewerOf(m))));

/** The trade table's roster panes: any team in the league, the same rows as the picker. */
router.get("/api/hosted/leagues/:id/trade-roster", isAuthenticated, leagueAction("member", (m, req) => {
  const franchiseId = String(req.query.franchiseId ?? "");
  if (!franchiseId) throw new DraftEngineError("bad_request", "franchiseId required");
  return tradeRoster(db, m.league, franchiseId, settingsViewerOf(m));
}));

router.put("/api/hosted/leagues/:id/trade-block", isAuthenticated, leagueAction("team", async (m, req) => {
  const { tradeBlockEntryFrom, writeTradeBlock } = await import("../hosted/tradeBlock");
  const entry = await writeTradeBlock(db as any, m.league as any, { id: m.mine!.id, name: m.mine!.name }, req.user.id, tradeBlockEntryFrom(m.league, req.body, new Date(clockNow()).toISOString()));
  return { ok: true, block: entry };
}));

router.post("/api/hosted/trades/:tradeId/accept", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    // SCV pass 2: the commissioner accepts for a team nobody manages yet (an imported league's unclaimed teams).
    const forId = m?.isCommissioner && req.body?.franchiseId ? String(req.body.franchiseId) : null;
    const target = forId ? m!.franchises.find((f: any) => f.id === forId) : null;
    if (forId && !target) return res.status(404).json({ error: "That team is not in this league" });
    if (forId && target?.userId && !isTeamManager(target, req.user.id)) return res.status(403).json({ error: "That team has a manager; only they can accept" });
    const fid = forId ?? (m?.mine ? tradeSide(m, trade) : undefined);
    if (!fid) return res.status(403).json({ error: "You have no team in this league" });
    const drops = Array.isArray(req.body?.drops) ? req.body.drops.map(String) : [];
    const accepted = await acceptTrade(db as any, trade.id, fid, clockNow(), { drops });
    outsideContest().noteMove({ leagueId: trade.leagueId, franchiseId: fid, actorUserId: contestActor(req), kind: "trade", atMs: clockNow() });
    res.json(accepted);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade accept error:", "Failed to accept trade"); }
});

router.post("/api/hosted/trades/:tradeId/resolve", isAuthenticated, async (req: any, res) => {
  try {
    const found = await tradeOrReply(req, res);
    if (!found) return;
    const { trade, m } = found;
    if (!m?.isCommissioner) return res.status(403).json({ error: "Commissioner only" });
    const action = req.body?.action === "veto" ? "veto" as const : "approve" as const;
    res.json(await commissionerResolveTrade(db as any, trade.id, action, req.user.id, clockNow(), m.league.id, req.body?.reason ?? null));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] trade resolve error:", "Failed to resolve trade"); }
});

export default router;
