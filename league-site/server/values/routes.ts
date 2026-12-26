/**
 * The host's side of player values. The site's admins only (ADMIN_EMAILS), but for the credit, which every page shows.
 *
 *   GET  /api/site/values-credit     who to thank for the values in use, or null
 *   GET  /api/admin/values           the source picked, whether a key is saved, and what is in use now
 *   PUT  /api/admin/values           { source?, apiKey? }: a null key forgets the saved one
 *   POST /api/admin/values/sheet     { csv }: loads a spreadsheet, switches to it and answers the rows it could not use
 *   POST /api/admin/values/refresh   asks the picked source again now
 *   POST /api/admin/projections      { csv }: loads next season's projected stats, hitters or pitchers by the sheet's columns
 *   DELETE /api/admin/projections    forgets them
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { requireAdmin } from "../../../server/routes/middleware";
import { changeValues, loadProjections, loadSheet, removeProjections, ValuesError, valuesStatus } from "./change";
import { refreshValues, valuesCredit } from "./current";

const router = Router();

router.get("/api/site/values-credit", async (_req, res) => {
  res.json({ credit: await valuesCredit() });
});

router.get("/api/admin/values", requireAdmin, async (_req, res, next) => {
  try { res.json(await valuesStatus()); } catch (e) { next(e); }
});

/** Answers what the work gives, or tells the host what they can fix. */
const answer = (work: (req: Request) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => {
  try { res.json(await work(req)); }
  catch (e) { if (e instanceof ValuesError) res.status(400).json({ error: e.message, problems: e.problems }); else next(e); }
};
router.put("/api/admin/values", requireAdmin, answer((req) => changeValues(req.body)));
router.post("/api/admin/values/sheet", requireAdmin, answer((req) => loadSheet(req.body?.csv)));
router.post("/api/admin/values/refresh", requireAdmin, answer(async () => { await refreshValues({ now: true }); return valuesStatus(); }));
router.post("/api/admin/projections", requireAdmin, answer((req) => loadProjections(req.body?.csv)));
router.delete("/api/admin/projections", requireAdmin, answer(removeProjections));

export default router;
