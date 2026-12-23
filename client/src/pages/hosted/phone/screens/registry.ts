/**
 * Hosted Leagues on Phones: the screen registry. A spec screen id (shell/hostedPlace.ts HOSTED_SPEC_IDS, the spec's
 * `#s-<id>`) to the component that draws it. A place with no registered screen draws today's screen inside the new
 * shell, so the shell works end to end before every slice lands.
 *
 * Each slice owns one file and registers only there, so slices never edit each other's files:
 *   h1.ts team, player, contracts · h2.ts players, waivers, trades · h3.ts league, standings, matchups, tables ·
 *   h4.ts activity, smallscreens, history, chat, rules, settings · h5.ts fo-dynasty, fo-keeper, fo-books, cap, auction,
 *   arbitration · h6.ts dynasty-ledger.
 * Register lazily, so each screen is its own chunk:
 *   export const H1_SCREENS: HostedScreenRegistry = {
 *     team: lazy(() => import("./team/TeamScreen").then((m) => ({ default: m.TeamScreen }))),
 *   };
 */
import type { HostedScreenRegistry } from "../types";
import { H1_SCREENS } from "./h1";
import { H2_SCREENS } from "./h2";
import { H3_SCREENS } from "./h3";
import { H4_SCREENS } from "./h4";
import { H5_SCREENS } from "./h5";
import { H6_SCREENS } from "./h6";

export const HOSTED_SCREENS: HostedScreenRegistry = { ...H1_SCREENS, ...H2_SCREENS, ...H3_SCREENS, ...H4_SCREENS, ...H5_SCREENS, ...H6_SCREENS };
