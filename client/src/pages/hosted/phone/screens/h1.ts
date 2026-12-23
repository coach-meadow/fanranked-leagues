/** Slice H1's screens (team, player, contracts). Only slice H1 edits this file; see registry.ts. */
import { lazy } from "react";
import type { HostedScreen, HostedScreenRegistry } from "../types";

export const H1_SCREENS: HostedScreenRegistry = {
  team: lazy(() => import("./team/TeamScreen").then((m) => ({ default: m.TeamScreen }))),
  contracts: lazy(() => import("./contracts/ContractsPanels").then((m) => ({ default: m.ContractsScreen as HostedScreen }))),
  // Not a place: fun/PlayerCard.tsx draws it with today's card props (HostedPlayerCardProps), not a screen's ctx.
  player: lazy(() => import("./player/PlayerCardScreen").then((m) => ({ default: m.PlayerCardScreen as unknown as HostedScreen }))),
};
