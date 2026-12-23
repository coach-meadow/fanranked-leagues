/** Slice H3's screens (league, standings, matchups, tables). Only slice H3 edits this file; see registry.ts. */
import { lazy } from "react";
import type { HostedScreenRegistry } from "../types";

export const H3_SCREENS: HostedScreenRegistry = {
  league: lazy(() => import("./league/LeagueScreen").then((m) => ({ default: m.LeagueScreen }))),
  standings: lazy(() => import("./league/StandingsScreen").then((m) => ({ default: m.StandingsScreen }))),
  matchups: lazy(() => import("./league/MatchupsScreen").then((m) => ({ default: m.MatchupsScreen }))),
  tables: lazy(() => import("./league/TablesScreen").then((m) => ({ default: m.TablesScreen }))),
};
