/**
 * The league constitution and its versions (plan 7.2): read, write, publish from settings, sign, acknowledge, and
 * FanRanked AI's checks.
 */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { rateLimit } from "../middleware/rateLimit";
import {
  getConstitution, saveConstitution, constitutionVersion, ackConstitution, publishFromSettings,
  setConstitutionSigning, signConstitution, managerCount, type TemplateRead,
} from "../hosted/constitution";
import { publishFromWizard } from "../hosted/constitutionWizard";
import { checkArticle, writeRule, readPasted } from "../hosted/constitutionAi";
import { ruleBookInputRead } from "../hosted/ruleBookInput";
import { loadMembership, leagueAction } from "./hostedRequest";

const router = Router();

// Written from League Settings: the commissioner's read carries what the template is built from.
const constitutionTemplateRead = async (m: any, userId: string): Promise<TemplateRead> => ({ input: (await ruleBookInputRead(db as any, m, userId)).input, managers: managerCount(m.franchises) });

/**
 * Version 1 of the constitution when the wizard's Review switch is on (`constitution: { answers }` in the create body).
 * The league is made either way: a constitution that fails to write is left for the Rules tab, where the commissioner
 * can write it from League Settings.
 */
export async function wizardConstitution(leagueId: string, userId: string, input: any) {
  if (!input || typeof input !== "object") return;
  try {
    const m = await loadMembership(leagueId, userId);
    if (!m?.isCommissioner) return;
    await publishFromWizard(db as any, m.league.id, { userId, name: m.mine?.name ?? "Commissioner" }, input.answers, await constitutionTemplateRead(m, userId));
  } catch (e) {
    console.error("[hosted] constitution at create:", e);
  }
}

router.get("/api/hosted/leagues/:id/constitution", isAuthenticated, leagueAction("member", async (m, req) => getConstitution(db as any, m.league.id, m.viewUserId ?? req.user.id, m.isCommissioner && !m.viewAs ? await constitutionTemplateRead(m, req.user.id) : null, managerCount(m.franchises))));
router.post("/api/hosted/leagues/:id/constitution/publish", isAuthenticated, leagueAction("commissioner", async (m, req) => publishFromSettings(db as any, m.league.id, { userId: req.user.id, name: m.mine?.name ?? "Commissioner" }, req.body ?? {}, await constitutionTemplateRead(m, req.user.id))));
router.put("/api/hosted/leagues/:id/constitution/signing", isAuthenticated, leagueAction("commissioner", (m, req) => setConstitutionSigning(db as any, m.league.id, { userId: req.user.id }, req.body ?? {})));
router.post("/api/hosted/leagues/:id/constitution/sign", isAuthenticated, leagueAction("member", (m, req) => signConstitution(db as any, m.league.id, req.user.id, req.body ?? {})));
// FanRanked AI on the constitution: Rule Check, Write a Rule and Paste, for the commissioner. Each is one
// Haiku 5.5 call under the Ask box's site-wide daily ceiling, with its own hourly cap per person. Nothing is written.
const CONSTITUTION_AI_PER_HOUR = 60;
const constitutionAiLimiter = rateLimit({ name: "constitution-ai", windowMs: 3_600_000, max: CONSTITUTION_AI_PER_HOUR, message: `The AI has read ${CONSTITUTION_AI_PER_HOUR} times for you this hour. You can still edit the articles yourself.` });
router.post("/api/hosted/leagues/:id/constitution/ai/check", isAuthenticated, constitutionAiLimiter, leagueAction("commissioner", async (m, req) => checkArticle(m.league, await constitutionTemplateRead(m, req.user.id), req.body ?? {})));
router.post("/api/hosted/leagues/:id/constitution/ai/write", isAuthenticated, constitutionAiLimiter, leagueAction("commissioner", async (m, req) => writeRule(m.league, await constitutionTemplateRead(m, req.user.id), req.body ?? {})));
router.post("/api/hosted/leagues/:id/constitution/ai/paste", isAuthenticated, constitutionAiLimiter, leagueAction("commissioner", async (m, req) => readPasted(m.league, await constitutionTemplateRead(m, req.user.id), req.body ?? {})));
router.put("/api/hosted/leagues/:id/constitution", isAuthenticated, leagueAction("commissioner", (m, req) => saveConstitution(db as any, m.league.id, { userId: req.user.id, name: m.mine?.name ?? "Commissioner" }, req.body ?? {})));
router.get("/api/hosted/leagues/:id/constitution/versions/:version", isAuthenticated, leagueAction("member", (m, req) => constitutionVersion(db as any, m.league.id, Number(req.params.version))));
router.post("/api/hosted/leagues/:id/constitution/ack", isAuthenticated, leagueAction("member", (m, req) => ackConstitution(db as any, m.league.id, req.user.id)));

export default router;
