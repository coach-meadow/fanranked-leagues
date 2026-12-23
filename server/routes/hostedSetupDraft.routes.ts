/**
 * An unfinished Start a League setup, saved to the account.
 * The wizard (client/src/pages/hosted/fun/setup) saves an unfinished setup in
 * localStorage and, when signed in, here too, so it follows the commissioner
 * from one device to another. A save older than the stored one is refused and
 * the stored copy comes back (userPrefs.storage putSetupDraft). Clearing leaves
 * `{ clearedAt }`, and a save older than it is refused, so a finished setup never
 * comes back from another device (W126). GET returns `{ state, savedAt }`,
 * `{ clearedAt }` or null.
 */
import { Router } from "express";
import { z } from "zod";
import { isAuthenticated } from "../auth/middleware";
import { AppError, asyncRoute, badRequest, parseBody } from "../middleware/asyncRoute";
import { clearSetupDraft, getSetupDraft, putSetupDraft } from "../storage/userPrefs.storage";

const router = Router();

/** Largest setup we keep, serialized. A real one is a few KB. */
export const SETUP_DRAFT_MAX_BYTES = 64 * 1024;
/** How far ahead of the server's clock a savedAt may be (a phone's clock drifts a little, not by hours). */
export const SETUP_DRAFT_FUTURE_SLACK_MS = 60 * 60 * 1000;

const setupDraftSchema = z.object({
  state: z.object({ v: z.literal(1) }).passthrough(),
  savedAt: z.number().finite().positive(),
});
/** The clearing device's own time; an older cached client sends no body and gets the server's clock. */
const setupDraftClearSchema = z.object({ clearedAt: z.number().finite().positive().optional() }).optional();

router.get("/api/hosted/setup-draft", isAuthenticated, asyncRoute(async (req, res) => {
  res.json(await getSetupDraft(req.user!.id));
}));

router.put("/api/hosted/setup-draft", isAuthenticated, asyncRoute(async (req, res) => {
  const { state, savedAt } = parseBody(req, setupDraftSchema);
  if (savedAt > Date.now() + SETUP_DRAFT_FUTURE_SLACK_MS) {
    throw badRequest("That save is dated in the future. Check this device's clock.", "SETUP_DRAFT_FUTURE");
  }
  if (Buffer.byteLength(JSON.stringify(state)) > SETUP_DRAFT_MAX_BYTES) {
    throw new AppError(413, "That setup is too large to save to your account.", "SETUP_DRAFT_TOO_LARGE");
  }
  const { draft } = await putSetupDraft(req.user!.id, { state, savedAt });
  res.json(draft);
}));

router.delete("/api/hosted/setup-draft", isAuthenticated, asyncRoute(async (req, res) => {
  const body = parseBody(req, setupDraftClearSchema);
  const clearedAt = body?.clearedAt ?? Date.now();
  if (clearedAt > Date.now() + SETUP_DRAFT_FUTURE_SLACK_MS) {
    throw badRequest("That clear is dated in the future. Check this device's clock.", "SETUP_DRAFT_FUTURE");
  }
  await clearSetupDraft(req.user!.id, clearedAt);
  res.status(204).end();
}));

export default router;
