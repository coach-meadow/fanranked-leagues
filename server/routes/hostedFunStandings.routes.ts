/** The standings of every kind of league, One and Done's with games in progress counted. */
import { Router } from "express";
import { playerFlags as rosterPlayerFlags } from "../hosted/fun/teamDay";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { memberOrReply, replyFailed } from "./hostedMember";
import { addOnGame } from "../hosted/addOnGames";

const router = Router();

const playerFlags = (ids: string[], ctx?: Parameters<typeof rosterPlayerFlags>[2]) => rosterPlayerFlags(db, ids, ctx);

router.get("/api/hosted/leagues/:id/fun/standings", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const { league, franchises } = m;
    const frMeta = franchises.map((f) => ({ id: f.id, name: f.name, userId: f.userId, mine: f.id === m.mine?.id }));
    const played = addOnGame(league.kind);
    if (played) return res.json({ kind: league.kind, franchises: frMeta, ...(await played.standingsPage(db as any, m, req.query)) });

    res.status(400).json({ error: "Not a fun-format league" });
  } catch (err) { replyFailed(res, err, "[hosted-fun] standings error:", "Failed to load standings"); }
});

export default router;
