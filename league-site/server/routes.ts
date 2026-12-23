/**
 * The routes a baseball league site answers: sign-in and the league's own, in the order FanRanked mounts them
 * (server/routes/index.ts), with none of its football, sync, ads or rankings routes. The sample and demo league gates
 * are left out with the features they guard.
 */
import type { Express, Router } from "express";
import { registerAuthRoutes, setupAuth } from "../../server/auth";
import { userFromRequest } from "../../server/auth/middleware";
import { setProHeldElsewhere } from "../../server/auth/pro";
import { db } from "../../server/db";
import { actingFranchiseContext } from "../../server/hosted/actingFranchise";
import { draftAdminContext } from "../../server/hosted/draftAccess";
import { leagueIdOfDraft, resolveLeagueId } from "../../server/hosted/fun/leagueNumber";
import { setDraftLineupSeating } from "../../server/hosted/draftRosters";
import { plugInSideGames } from "../../server/hosted/games";
import { setSendsEmail, setSignInLine } from "../../server/hosted/invitePreview";
import { leagueWriteBump } from "../../server/hosted/leagueReadCache";
import { seatLineupsAfterDraft } from "../../server/hosted/lineupOptimizer";
import { leagueReadScope } from "../../server/hosted/membership";
import { setValueSources } from "../../server/hosted/valueOrder";
import { PICKED_SOURCE, setFallbackSource } from "./values/current";
import { viewAsContext } from "../../server/hosted/viewAs";
import { serverTimingMiddleware } from "../../server/lib/serverTiming";
import { LAST_SEASON_SOURCE } from "../../server/players/lastSeasonOrder";
import clientErrorsRoutes from "../../server/routes/clientErrors.routes";
import discordRoutes from "../../server/routes/discord.routes";
import draftRoomRoutes from "../../server/routes/draftRoom.routes";
import draftTvRoutes from "../../server/routes/draftTv.routes";
import hostedRoutes from "../../server/routes/hosted.routes";
import hostedBackupsRoutes from "../../server/routes/hostedBackups.routes";
import hostedFunRoutes from "../../server/routes/hostedFun.routes";
import hostedHistoryRoutes from "../../server/routes/hostedHistory.routes";
import hostedSetupDraftRoutes from "../../server/routes/hostedSetupDraft.routes";
import hostedTeamManagersRoutes from "../../server/routes/hostedTeamManagers.routes";
import hostedTradeHistoryRoutes from "../../server/routes/hostedTradeHistory.routes";
import hostedTransactionsRoutes from "../../server/routes/hostedTransactions.routes";
import { requireAdmin } from "../../server/routes/middleware";
import sideGameRoutes from "../../server/routes/sideGames";
import emailLinks from "./emailLinks";
import accountRoutes from "./accounts/routes";
import backupRoutes from "./backup/routes";
import healthRoutes from "./health/routes";
import hostRoutes from "./hosts/routes";
import { whyMayNotStart } from "./hosts/hosts";
import { setHostingRule } from "../../server/hosted/hostingGate";
import { sendsEmail } from "./settings";
import statsRoutes from "./stats.routes";
import valuesRoutes from "./values/routes";

/** `setup`: the setup wizard's own, which answer before the rest of the site is open. */
export async function registerLeagueRoutes(app: Express, setup: Router): Promise<void> {
  // The side games this site switched on (league-site/addOns.ts), none by default.
  plugInSideGames();
  // Every draft's fill seats each team's best lineup.
  setDraftLineupSeating(seatLineupsAfterDraft);
  // There is nothing to buy here, so every signed-in member has every feature (league-site/client/subscription.ts).
  setProHeldElsewhere(async () => true);
  setSignInLine("Make an account with your email and a password.");
  setSendsEmail(sendsEmail);
  setHostingRule(whyMayNotStart);
  // Where player values come from, the most trusted first. Last season's stats need nothing connected.
  setValueSources([PICKED_SOURCE, LAST_SEASON_SOURCE]);
  setFallbackSource(LAST_SEASON_SOURCE);

  await setupAuth(app);
  app.use(setup);
  registerAuthRoutes(app);
  // Every admin route is admin-only, whether or not its handler says so, except the "am I an admin?" probe.
  app.use("/api/admin", (req, res, next) => (req.path === "/check" ? next() : requireAdmin(req, res, next)));

  app.use(accountRoutes);
  app.use(hostRoutes);
  app.use(clientErrorsRoutes);

  // Public, keyed by the link, so it sits outside the /api/hosted middleware.
  app.use(draftTvRoutes);
  app.use(draftRoomRoutes);
  app.use(statsRoutes);
  app.use(emailLinks);

  app.use("/api/hosted/leagues/:id", serverTimingMiddleware);
  // A write drops the league's shared cached reads; a read shares the league and franchise rows for a few seconds.
  app.use("/api/hosted", leagueWriteBump((id) => resolveLeagueId(db, id), (draftId) => leagueIdOfDraft(db, draftId)));
  app.use("/api/hosted", leagueReadScope);
  // Who the request acts as: an admin's view-as, then the team it names, then an admin watching a draft.
  app.use("/api/hosted", viewAsContext(db, { resolveUser: userFromRequest }));
  app.use("/api/hosted", actingFranchiseContext(db, { resolveUser: userFromRequest }));
  app.use("/api/hosted/drafts", draftAdminContext({ resolveUser: userFromRequest }));
  app.use(hostedSetupDraftRoutes);
  app.use(hostedRoutes);
  // Before the fun routes, so no fun route under /history/ can shadow the history parts.
  app.use(hostedHistoryRoutes);
  app.use(hostedFunRoutes);
  app.use(discordRoutes);
  app.use(hostedTransactionsRoutes);
  app.use(hostedTradeHistoryRoutes);
  app.use(hostedTeamManagersRoutes);
  app.use(hostedBackupsRoutes);
  app.use(sideGameRoutes);
  app.use(valuesRoutes);
  app.use(healthRoutes);
  app.use(backupRoutes);
}
