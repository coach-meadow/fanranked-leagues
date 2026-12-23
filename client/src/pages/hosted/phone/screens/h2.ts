/** Slice H2's screens (players, waivers, trades). Only slice H2 edits this file; see registry.ts. */
import { lazy } from "react";
import type { HostedScreenRegistry } from "../types";

export const H2_SCREENS: HostedScreenRegistry = {
  players: lazy(() => import("./players/PlayersScreen").then((m) => ({ default: m.PlayersScreen }))),
  waivers: lazy(() => import("./waivers/WaiversScreen").then((m) => ({ default: m.WaiversScreen }))),
  trades: lazy(() => import("./trades/TradesScreen").then((m) => ({ default: m.TradesScreen }))),
};
