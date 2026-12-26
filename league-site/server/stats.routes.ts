/**
 * The draft room's stat lines on a league site: last season's stats and the last three years', at the addresses the
 * room's own code asks FanRanked for (client/src/components/draft/room/useRoomStats.ts). Asked for
 * projections the host never uploaded, player-values answers no season, which the room reads as not having any.
 */
import { Router } from "express";
import { recentCompletedMlbSeasons } from "../../shared/hosted/calendar";
import { etDate } from "../../shared/hosted/etTime";
import { computePublicPlayerValues, getLastSeasonsLedger, LAST_SEASONS_COUNT } from "./swaps/frankValues";

const router = Router();

router.post("/api/projections/player-values", async (req, res) => {
  res.json(await computePublicPlayerValues(req.body));
});

router.get("/api/projections/last-3-years", async (_req, res) => {
  const lines = await getLastSeasonsLedger(recentCompletedMlbSeasons(etDate(Date.now()), LAST_SEASONS_COUNT));
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json(lines);
});

export default router;
