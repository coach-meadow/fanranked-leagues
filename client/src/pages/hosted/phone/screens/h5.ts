/** Slice H5's screens (fo-dynasty, fo-keeper, fo-books, cap, auction, arbitration). Only slice H5 edits this file; see registry.ts. */
import { lazy } from "react";
import type { HostedScreen, HostedScreenRegistry } from "../types";

export const H5_SCREENS: HostedScreenRegistry = {
  "fo-dynasty": lazy(() => import("./frontOffice/DynastyFoScreen").then((m) => ({ default: m.DynastyFoScreen }))),
  "fo-keeper": lazy(() => import("./frontOffice/KeeperFoScreen").then((m) => ({ default: m.KeeperFoScreen }))),
  "fo-books": lazy(() => import("./frontOffice/ContractFoScreen").then((m) => ({ default: m.ContractFoScreen }))),
  cap: lazy(() => import("./frontOffice/CapScreen").then((m) => ({ default: m.CapScreen }))),
  auction: lazy(() => import("./frontOffice/AuctionScreen").then((m) => ({ default: m.AuctionScreen }))),
  // Not a place: fun/ArbitrationPanel.tsx draws it on Team with today's panel props ({ ctx: PanelCtx, compact }).
  arbitration: lazy(() => import("./frontOffice/ArbitrationScreen").then((m) => ({ default: m.ArbitrationScreen as unknown as HostedScreen }))),
};
