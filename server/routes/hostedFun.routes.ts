/**
 * The league page's API: the routers behind /api/hosted/.../fun and the public and join
 * pages, in the order they answer. Each is a thin layer over server/hosted/fun; what they share is
 * hostedFunRequest.ts.
 */
import { Router } from "express";
import { writeLimiter } from "./hostedFunRequest";
import leagueRoutes from "./hostedFunLeague.routes";
import joinRoutes from "./hostedJoin.routes";
import publicRoutes from "./hostedPublic.routes";
import standingsRoutes from "./hostedFunStandings.routes";
import playersRoutes from "./hostedFunPlayers.routes";
import onboardingRoutes from "./hostedOnboarding.routes";
import rosterDayRoutes from "./hostedRosterDay.routes";
import exportsRoutes from "./hostedExports.routes";
import copiesRoutes from "./hostedCopies.routes";
import sideGamesRoutes from "./hostedSideGames.routes";
import sandboxRoutes from "./hostedSandbox.routes";
import marketRoutes from "./hostedMarket.routes";
import discordRoutes from "./hostedDiscord.routes";
import settingsRoutes from "./hostedFunSettings.routes";
import seatsRoutes from "./hostedSeats.routes";
import shareCardRoutes from "./hostedShareCard.routes";
import commishRoutes from "./hostedCommish.routes";
import playerCardRoutes from "./hostedPlayerCard.routes";
import inboxRoutes from "./hostedInbox.routes";
import lineupToolsRoutes from "./hostedLineupTools.routes";
import scoutingRoutes from "./hostedScouting.routes";
import trophiesRoutes from "./hostedTrophies.routes";
import feedsRoutes from "./hostedFunFeeds.routes";
import teamIdentityRoutes from "./hostedTeamIdentity.routes";

const router = Router();
router.use("/api/hosted", writeLimiter);

// Mounted in one fixed order, so a path two of them could match is always answered by the same one.
router.use(leagueRoutes);
router.use(joinRoutes);
router.use(publicRoutes);
router.use(standingsRoutes);
router.use(playersRoutes);
router.use(onboardingRoutes);
router.use(rosterDayRoutes);
router.use(exportsRoutes);
router.use(copiesRoutes);
router.use(sideGamesRoutes);
router.use(sandboxRoutes);
router.use(marketRoutes);
router.use(discordRoutes);
router.use(settingsRoutes);
router.use(seatsRoutes);
router.use(shareCardRoutes);
router.use(commishRoutes);
router.use(playerCardRoutes);
router.use(inboxRoutes);
router.use(lineupToolsRoutes);
router.use(scoutingRoutes);
router.use(trophiesRoutes);
router.use(feedsRoutes);
router.use(teamIdentityRoutes);

export default router;
