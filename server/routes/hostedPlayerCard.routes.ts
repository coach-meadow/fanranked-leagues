/** The player card (plan 4.1): one player as this league sees him, and each of its tabs' reads. */
import { Router } from "express";
import { isPickKind } from "@shared/hosted/funRules";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { clockNow } from "../lib/clock";
import { playerCard } from "../hosted/fun/playerCard";
import { playerProfile } from "../hosted/fun/playerProfile";
import { playerCareer, playerSeasonTrend } from "../hosted/fun/playerCareer";
import { playerCardFrank } from "../hosted/cardValue";
import { hostedPlayerMoves } from "../hosted/playerMoves";
import { providerIdsOfPlayer } from "../sync/providerPlayerIds";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { claimsViewFor } from "../hosted/transactions";
import { settingsViewerOf } from "../hosted/leagueApi";
import { leagueFrankPricing, playerSevenYearPriced } from "../hosted/leagueFrank";
import { loadCardMembership } from "./hostedFunRequest";
import { replyFailed } from "./hostedMember";

const router = Router();

/**
 * The player card's Career view: each MLB season he played, priced in this league's settings. Its
 * own read, asked for when the view is opened, so the card itself never waits on a career's worth of seasons.
 */
router.get("/api/hosted/leagues/:id/fun/player/:playerId/career", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadCardMembership(req.params.id, req.user);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    const career = await playerCareer(db as any, m.league as any, String(req.params.playerId));
    if (!career) return res.status(404).json({ error: "Player not found" });
    res.json(career);
  } catch (err) { replyFailed(res, err, "[player-career] failed:", "His seasons did not load."); }
});

/**
 * The player card's Value tab, Frank's half: his seven seasons priced in this
 * league's settings, each season's rank, the total and its rank (server/hosted/cardValue.ts). Its own read, asked for
 * when the tab opens. Members only, as the profile is.
 */
router.get("/api/hosted/leagues/:id/fun/player/:playerId/frank", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadCardMembership(req.params.id, req.user);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    res.json(await playerCardFrank(db as any, String(req.params.playerId), await leagueFrankPricing(m.league as any)));
  } catch (err) { replyFailed(res, err, "[player-frank] failed:", "The projected seasons did not load."); }
});

/**
 * The player card's Moves tab: his moves in this league in every season it holds, the imported seasons and its own, grouped by season.
 * Free; members only, as the profile is (server/hosted/playerMoves.ts).
 */
router.get("/api/hosted/leagues/:id/fun/player/:playerId/moves", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadCardMembership(req.params.id, req.user);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    const playerId = String(req.params.playerId);
    const ids = await providerIdsOfPlayer(playerId);
    res.json(await hostedPlayerMoves(db as any, m.league as any, playerId, { fantrax: ids.get("fantrax") ?? [], yahoo: ids.get("yahoo") ?? [] }));
  } catch (err) { replyFailed(res, err, "[player-moves] failed:", "His moves did not load."); }
});

/**
 * The card Overview's Frank Seven-Year tile and window: his seven seasons priced in this league's
 * settings (server/hosted/leagueFrank.ts playerSevenYearPriced), its own read so the profile's payload stays as it is.
 * Members only, as the profile is.
 */
router.get("/api/hosted/leagues/:id/fun/player/:playerId/seven-year", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadCardMembership(req.params.id, req.user);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    res.json(await playerSevenYearPriced(db as any, String(req.params.playerId), await leagueFrankPricing(m.league as any)));
  } catch (err) { replyFailed(res, err, "[player-seven-year] failed:", "The seven projected years did not load."); }
});

/**
 * The Value Trend for a season the manager picks: rolling 7, 15 and 30 games and the season to date
 * for that year, in the league's money. `?season=2024`; left out, his newest season. Members only, as the profile is.
 */
router.get("/api/hosted/leagues/:id/fun/player/:playerId/trend", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadCardMembership(req.params.id, req.user);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    const raw = req.query.season;
    if (raw != null && !/^\d{4}$/.test(String(raw))) return res.status(400).json({ error: "Pick a season by its year." });
    const trend = await playerSeasonTrend(db as any, m.league as any, String(req.params.playerId), raw != null ? Number(raw) : null);
    if (!trend) return res.status(404).json({ error: "Player not found" });
    if (trend === "unknown-season") return res.status(400).json({ error: "He has no MLB games on file for that season." });
    res.json(trend);
  } catch (err) { replyFailed(res, err, "[player-trend] failed:", "That season did not load."); }
});

/** The player profile: the card plus ranges, the MLB game log, value trend, schedule, splits and league moves. */
router.get("/api/hosted/leagues/:id/fun/player/:playerId/profile", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadCardMembership(req.params.id, req.user);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    const profile = await playerProfile(db as any, m.league as any, String(req.params.playerId), m.mine?.id ?? null, clockNow(), claimsViewFor(m.league, settingsViewerOf(m)), settingsViewerOf(m));
    if (!profile) return res.status(404).json({ error: "Player not found" });
    // The injury editor is a roster tool (IL slots, injury badges); a pick-based pool has neither.
    const injuryEditor = !!m.isCommissioner && !isPickKind(m.league.kind);
    // Keeper and Dynasty Values: the Keeper Outlook tab, for a rostered player in a league that keeps players.
    const keeperOutlook = keeperOutlookKind(m.league as any) != null && profile.owners.length > 0;
    // Contract leagues: the card's Contract tab (GET .../contracts/:playerId/card).
    const contract = contractModeOn((m.league as any).settings);
    // `contract` answers whether the tab shows, so his salary line's numbers go beside it.
    res.json({ ...profile, salary: profile.contract, keeperOutlook, contract, viewer: { commissioner: !!m.isCommissioner, injuryEditor } });
  } catch (err: any) { replyFailed(res, err, "[player-profile] failed:", `The profile did not load: ${String(err?.message ?? err).slice(0, 200)}`); }
});

router.get("/api/hosted/leagues/:id/fun/player/:playerId", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await loadCardMembership(req.params.id, req.user);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (!m.isMember) return res.status(403).json({ error: "Not a member of this league" });
    const card = await playerCard(db as any, m.league as any, String(req.params.playerId), m.mine?.id ?? null, clockNow(), settingsViewerOf(m));
    if (!card) return res.status(404).json({ error: "Player not found" });
    res.json(card);
  } catch (err: any) { replyFailed(res, err, "[player-card] failed:", `The card did not load: ${String(err?.message ?? err).slice(0, 200)}`); }
});

export default router;
