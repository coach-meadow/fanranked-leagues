/**
 * The Ask box and the commissioner's assistant (plan 6.7): questions about settings, a setup from a description, and
 * settings changes previewed and applied.
 */
import { Router } from "express";
import { askLogOfAnswer, askLogOfDescribe, askLogOfDraft } from "@shared/hosted/settingsAskLog";
import { ASK_PER_HOUR, ASK_LIMIT_MESSAGE } from "@shared/hosted/settingsAsk";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { postSystemMessage } from "../hosted/fun/onboarding";
import { settingsUpdatedLine } from "../hosted/commissionerSettings";
import { rateLimit } from "../middleware/rateLimit";
import { askSetupQuestion, askLeagueQuestion, draftLeagueChange } from "../hosted/settingsAsk";
import { describeSetup } from "../hosted/setupDescribe";
import { withAskLog } from "../hosted/settingsAskLog";
import { askAssistant, previewAssistantSettings, applyAssistantSettings } from "../hosted/assistant";
import { replyFailed } from "./hostedMember";
import { writeLimiter, engineErrors, leagueAction } from "./hostedRequest";

const router = Router();

// The Ask box's answers: a question about a setting, answered from the settings index by Haiku 5.5.
// Setup is open to anyone, signed in or not (the wizard works signed out); a league's League Settings is its
// commissioner's. Both share one per-person hourly cap; settingsAsk.ts holds the site-wide daily one. Each call is
// recorded in the Ask log (settingsAskLog.ts, migration 0123) with what it came to, for the admin's Ask Box list.
const askLimiter = rateLimit({ name: "settings-ask", windowMs: 3_600_000, max: ASK_PER_HOUR, message: ASK_LIMIT_MESSAGE });
router.post("/api/hosted/settings-ask", askLimiter, async (req: any, res: any) => {
  try {
    res.json(await withAskLog(db as any, { place: "setup", question: req.body?.question }, () => askSetupQuestion({ question: req.body?.question, setup: req.body?.setup }), askLogOfAnswer));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] settings ask error:", "Answers are not available right now. The settings list still works as you type."); }
});
// Describe Your League: a description in, the wizard's answers out; anyone, like the wizard itself.
router.post("/api/hosted/setup/describe", askLimiter, async (req: any, res: any) => {
  try {
    res.json(await withAskLog(db as any, { place: "describe", question: req.body?.text }, () => describeSetup({ text: req.body?.text }), askLogOfDescribe));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] setup describe error:", "Filling in a setup is not available right now. Every step still works by hand."); }
});
router.post("/api/hosted/leagues/:id/settings-ask", isAuthenticated, askLimiter, leagueAction("commissioner", (m, req) =>
  withAskLog(db as any, { place: "league", leagueId: m.league.id, question: req.body?.question }, () => askLeagueQuestion(db as any, m.league, { question: req.body?.question, values: req.body?.values }), askLogOfAnswer)));
// A change asked for in the Ask box, drafted and previewed (PR4b); Confirm goes to the assistant's apply route below.
router.post("/api/hosted/leagues/:id/settings-ask/draft", isAuthenticated, askLimiter, leagueAction("commissioner", (m, req) =>
  withAskLog(db as any, { place: "draft", leagueId: m.league.id, question: req.body?.question }, () => draftLeagueChange(db as any, m.league, { question: req.body?.question, settings: req.body?.settings, values: req.body?.values }), askLogOfDraft)));
router.post("/api/hosted/leagues/:id/assistant", isAuthenticated, writeLimiter, leagueAction("commissioner", (m, req) => askAssistant(db as any, m.league, { question: String(req.body?.question ?? ""), history: Array.isArray(req.body?.history) ? req.body.history : [] })));
// "Apply This" on a settings draft: preview the before and after, then apply the merged draft.
router.post("/api/hosted/leagues/:id/assistant/settings/preview", isAuthenticated, leagueAction("commissioner", (m, req) => previewAssistantSettings(db as any, m.league.id, req.body?.settings)));
router.post("/api/hosted/leagues/:id/assistant/settings/apply", isAuthenticated, writeLimiter, leagueAction("commissioner", async (m, req) => {
  const out = await applyAssistantSettings(db as any, m.league.id, req.body?.settings, req.user.id);
  const line = settingsUpdatedLine(out.sections);
  if (line) await postSystemMessage(db as any, m.league.id, line).catch(() => {});
  return out;
}));

export default router;
