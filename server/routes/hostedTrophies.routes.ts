/** The trophy case with its share card (plan 5.4), and a pool's postseason bracket. */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { trophyCase, trophyCard } from "../hosted/fun/trophies";
import { member } from "./hostedFunRequest";
import { memberOrReply, replyFailed } from "./hostedMember";

const router = Router();

/** Trophy case (hardening plan 5.4): a manager's awards, weekly highs and past titles, and a share card. */
router.get("/api/hosted/leagues/:id/fun/trophies", isAuthenticated, member(async (m, req) => {
  const fid = String(req.query.franchiseId ?? m.mine?.id ?? "");
  if (!fid) throw new Error("franchiseId required");
  return trophyCase(db as any, m.league as any, fid);
}));
router.get("/api/hosted/leagues/:id/fun/trophies/card.png", isAuthenticated, async (req: any, res: any) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const fid = String(req.query.franchiseId ?? m.mine?.id ?? "");
    if (!fid) return res.status(400).json({ error: "Pick a team" });
    const tc = await trophyCase(db as any, m.league as any, fid);
    const png = await trophyCard(m.league as any, tc);
    res.set({ "Content-Type": "image/png", "Cache-Control": "private, max-age=600" }).send(png);
  } catch (err: any) { replyFailed(res, err, "[trophy-card] failed:", `The card did not render: ${String(err?.message ?? err).slice(0, 160)}`); }
});

export default router;
