/** The share card: a PNG of a team's day, a dynasty week or a trade. */
import { Router } from "express";
import { and, asc, eq, gte, lte, or } from "drizzle-orm";
import { leagueTypeLabelOf } from "@shared/hosted/leagueType";
import { periodRecord } from "../../shared/hosted/matchupOrder";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { clockNow } from "../lib/clock";
import { windowFor } from "../hosted/fun/standingsRows";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { etDate } from "../hosted/scoring/statSync";
import { h2hStandings, seasonStandings, matchupScope } from "../hosted/seasonEngine";
import { buildCardHtml, renderCardPng, dynastyCardData, tradeCardData, parseCardDate } from "../hosted/fun/shareCard";
import { rateLimit } from "../middleware/rateLimit";
import { BrowserPoolBusyError } from "../lib/browserPool";
import { tradePage } from "../hosted/tradePage";
import { loadMembership } from "./hostedFunRequest";
import { replyFailed } from "./hostedMember";
import { addOnGame } from "../hosted/addOnGames";

const router = Router();

// Each miss renders in the shared Chromium; per user, generous for real sharing.
const shareCardLimiter = rateLimit({ name: "share-card", windowMs: 60_000, max: 20 });

/** Share card PNG (1080x1350) for the caller's team on a date. Cached 10 minutes. */
router.get("/api/hosted/leagues/:id/fun/card.png", isAuthenticated, shareCardLimiter, async (req: any, res) => {
  try {
    // Strict YYYY-MM-DD near today: the date is part of the PNG cache key.
    const date = parseCardDate(req.query.date, etDate(clockNow()));
    if (!date) return res.status(400).json({ error: "Invalid date" });
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m || !m.isMember) return res.status(404).json({ error: "League not found" });
    const { league, franchises } = m;
    const dateLabel = new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const fname = (fid: string | null) => franchises.find((f) => f.id === fid)?.name ?? "Your team";
    const ord = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th");
    const win = windowFor(league);
    let data: any;
    // Trade engine plan 3.3: ?trade=<id> renders the trade card instead of the team card.
    if (typeof req.query.trade === "string" && req.query.trade) {
      const page = await tradePage(db as any, league, String(req.query.trade), { franchiseId: m.mine?.id ?? null, isCommissioner: m.isCommissioner, franchiseIds: m.owned.map((f) => f.id) });
      if (!page) return res.status(404).json({ error: "Trade not found" });
      const deal = page.blocks.deal;
      const card = tradeCardData({ leagueName: league.name, dateLabel, season: deal.seasons.earned, teams: deal.teams.map((d) => ({ name: d.name, gets: d.gets.map((a) => a.label), dollars: d.in.earned })), status: page.trade.status });
      const png = await renderCardPng(`trade2:${page.trade.id}:${page.trade.status}:${page.trade.version}`, buildCardHtml(card));
      return res.set({ "Content-Type": "image/png", "Cache-Control": "private, max-age=600" }).send(png);
    }
    const played = addOnGame(league.kind);
    if (played) {
      data = { leagueName: league.name, dateLabel, ...(await played.shareCard(db as any, m, date)) };
    } else if (!league.kind || league.kind === "dynasty") {
      // Formatting drift: the dynasty league gets its own card; it used to fall through to the Box Pool one.
      const format = (league.settings as any)?.scoring?.format ?? "h2h_categories";
      const h2h = format === "h2h_categories" || format === "h2h_points";
      let row: any = null; let rank = 0; let total = franchises.length; let rotoPoints: number | null = null;
      if (h2h) {
        const rows = await h2hStandings(db as any, league.id);
        rank = rows.findIndex((r) => r.franchiseId === m.mine?.id) + 1; row = rows.find((r) => r.franchiseId === m.mine?.id) ?? null; total = rows.length || total;
      } else {
        const st: any = await seasonStandings(db as any, league.id, `${league.seasonYear}-01-01`, `${league.seasonYear}-12-31`);
        const totals: any[] = st?.standings?.totals ?? st?.totals ?? [];
        rank = totals.findIndex((r) => r.franchiseId === m.mine?.id) + 1; rotoPoints = totals.find((r) => r.franchiseId === m.mine?.id)?.points ?? null; total = totals.length || total;
      }
      let matchup: { week: number; opp: string } | null = null;
      let weekRecord: { w: number; l: number; t: number; games: number } | null = null;
      if (m.mine) {
        // Only this team's games that cover today, not the season's rows. Several opponents a week: the first game names the opponent and the week's record rides on the card.
        const mineId = m.mine.id;
        const rows = await db.select({ week: hostedMatchups.week, a: hostedMatchups.franchiseA, b: hostedMatchups.franchiseB, status: hostedMatchups.status, result: hostedMatchups.result }).from(hostedMatchups)
          .where(and(await matchupScope(db as any, league), or(eq(hostedMatchups.franchiseA, mineId), eq(hostedMatchups.franchiseB, mineId)), lte(hostedMatchups.startsOn, date), gte(hostedMatchups.endsOn, date)))
          .orderBy(asc(hostedMatchups.createdAt), asc(hostedMatchups.id));
        const cur = rows[0];
        if (cur) matchup = { week: Number(cur.week), opp: rows.length > 1 ? `${rows.length} Opponents` : fname(cur.a === mineId ? cur.b : cur.a) };
        if (rows.length > 1) weekRecord = periodRecord(rows.map((r: any) => ({ franchiseA: r.a, franchiseB: r.b, result: r.status === "final" ? r.result : null })), mineId, false);
      }
      data = dynastyCardData({ leagueName: league.name, dateLabel, teamName: fname(m.mine?.id ?? null), h2h, row, rank, total, matchup, rotoPoints, typeLabel: leagueTypeLabelOf(league as any) });
      if (weekRecord && h2h) data.rows = [...data.rows, { label: "Week Record", value: `${weekRecord.w}-${weekRecord.l}${weekRecord.t ? `-${weekRecord.t}` : ""}` }];
    } else {
      return res.status(400).json({ error: "This league has no share card" });
    }
    const png = await renderCardPng(`${league.id}:${m.mine?.id ?? "x"}:${date}:${league.kind}`, buildCardHtml(data));
    res.set({ "Content-Type": "image/png", "Cache-Control": "private, max-age=600" }).send(png);
  } catch (err) {
    if (err instanceof BrowserPoolBusyError) {
      res.set("Retry-After", "5");
      return res.status(503).json({ error: "Card renderer busy, retry shortly" });
    }
    // A league site has no browser to draw one with (league-site/server/swaps/browserPool.ts).
    if (err instanceof Error && (err as { code?: unknown }).code === "no_browser") return res.status(501).json({ error: err.message });
    replyFailed(res, err, "[hosted-fun] card error:", "Failed to render card");
  }
});

export default router;
