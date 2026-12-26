/**
 * The setup wizard's server (its page is league-site/client/setup).
 *
 *   GET  /api/setup             where setup stands (SetupView in shared/hosted/siteSetup.ts)
 *   GET  /api/setup/sources     everything the site reads from and sends to, as it is now (SiteSourcesView)
 *   POST /api/setup/code        { code }: the one-time code from the host's settings or log
 *   POST /api/setup/database    builds every table and opens the site
 *   POST /api/setup/restore     a backup in place of an empty start (SiteRestored in shared/hosted/siteHealth.ts)
 *   POST /api/setup/owner       { name, email, password }: the owner's account
 *   GET  /api/setup/players     how far the player load has got; POST starts it again
 *   PUT  /api/setup/site        { name, color, logo }
 *   .../api/setup/notices       how the site tells its members things (notices.routes.ts)
 *   POST /api/setup/agent       { on }: lets an AI agent finish the setup (AgentKey, shown once), or ends that
 *   GET  /api/setup/ai          whether the host saved a Claude key (SiteAi); PUT { apiKey } tries and saves one, DELETE forgets it
 *   POST /api/setup/done        { step } for a step finished by keeping what is suggested, { finished: true } to close setup
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { SetupView } from "../../../shared/hosted/siteSetup";
import type { SiteRestored } from "../../../shared/hosted/siteHealth";
import { rateLimit } from "../../../server/middleware/rateLimit";
import { requireAdmin } from "../../../server/routes/middleware";
import { AccountError, readNewAccount } from "../accounts/accounts";
import { agentUntil, endAgent, letAgentIn } from "../agent/access";
import { siteSettings } from "../settings";
import { forgetCode, mayFinishSetup, siteOwned, takeCode, visitorOf } from "./access";
import { finishSetup, keepSuggested, makeOwner, nameSite, playerLoad, whileUnowned } from "./actions";
import { changeAiKey, siteAi } from "./ai";
import { noticesRoutes } from "./notices.routes";
import { siteSources } from "./sources";
import { setupSteps } from "./steps";

export type Answer = (work: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => Promise<void>;
/** Answers what the work gives, or tells the host what they can fix. */
const answer: Answer = (work) => async (req, res, next) => {
  try { res.json(await work(req, res)); }
  catch (e) { if (e instanceof AccountError) res.status(e.status).json({ error: e.message }); else next(e); }
};

export interface SetupHooks {
  isBuilt: () => boolean;
  /** Builds the database and opens the site. Throws a message for the host when it cannot. */
  build: () => Promise<void>;
  /** Puts back the backup in the request's body, and opens the site or starts it again. */
  restore: (req: Request) => Promise<SiteRestored>;
  loadPlayers: () => void;
}

export function setupRoutes(hooks: SetupHooks): Router {
  const router = Router();

  const view = async (req: Request): Promise<SetupView> => {
    const you = visitorOf(req);
    return {
      you, owned: siteOwned(), steps: you === "stranger" ? [] : await setupSteps(hooks.isBuilt()), finished: Boolean(siteSettings().choices.finished),
      agent: you === "admin" ? agentUntil() : null, dailyCount: you === "admin" ? !siteSettings().choices.noDailyCount : null,
    };
  };
  router.get("/api/setup", answer(view));
  router.get("/api/setup/sources", mayFinishSetup, answer(() => siteSources(hooks.isBuilt())));

  // Twelve random characters can't be guessed at ten tries a minute.
  router.post("/api/setup/code", rateLimit({ name: "setup-code", windowMs: 60_000, max: 10 }), answer(async (req, res) => {
    if (!takeCode(req.body?.code, res)) throw new AccountError("That is not the code. Copy it again from your site's settings or log.", 403);
    return { ok: true };
  }));

  router.post("/api/setup/database", mayFinishSetup, answer(async (req) => {
    await hooks.build();
    return view(req);
  }));

  router.post("/api/setup/restore", mayFinishSetup, answer(async (req, res) => {
    const restored = await whileUnowned(() => hooks.restore(req));
    forgetCode(res);
    return restored;
  }));

  router.post("/api/setup/owner", mayFinishSetup, answer(async (req, res) => {
    await makeOwner(readNewAccount(req.body), hooks.isBuilt);
    forgetCode(res);
    return { ok: true };
  }));

  router.get("/api/setup/players", requireAdmin, answer(playerLoad));
  router.post("/api/setup/players", requireAdmin, answer(async () => { hooks.loadPlayers(); return playerLoad(); }));
  router.put("/api/setup/site", requireAdmin, answer((req) => nameSite(req.body ?? {})));

  router.use(noticesRoutes(answer));

  router.post("/api/setup/agent", requireAdmin, answer(async (req) => (req.body?.on === true ? letAgentIn() : endAgent())));

  router.get("/api/setup/ai", requireAdmin, answer(async () => siteAi()));
  router.put("/api/setup/ai", requireAdmin, rateLimit({ name: "setup-ai", windowMs: 60_000, max: 10 }), answer((req) => changeAiKey(req.body?.apiKey ?? "")));
  router.delete("/api/setup/ai", requireAdmin, answer(() => changeAiKey(null)));

  router.post("/api/setup/done", requireAdmin, answer(async (req) => {
    const step = req.body?.step;
    if (req.body?.finished === true) await finishSetup();
    else if (step === "values" || step === "notices") await keepSuggested(step);
    else throw new AccountError("Name the step.");
    return view(req);
  }));

  return router;
}
