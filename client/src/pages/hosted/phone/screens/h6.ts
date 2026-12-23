/** Slice H6's screens, direction B "My Ledger": dynasty-ledger (a contract league's Dynasty tab),
 *  keeper-ledger (a Keeper or Salary Cap league's Front Office) and assets-ledger (a dynasty league's Front Office). Only
 *  slice H6 edits this file; see registry.ts.
 */
import { lazy } from "react";
import type { HostedScreenRegistry } from "../types";

export const H6_SCREENS: HostedScreenRegistry = {
  "dynasty-ledger": lazy(() => import("./dynasty/DynastyLedgerScreen").then((m) => ({ default: m.DynastyLedgerScreen }))),
  "keeper-ledger": lazy(() => import("./dynasty/FoLedgerScreen").then((m) => ({ default: m.KeeperLedgerScreen }))),
  "assets-ledger": lazy(() => import("./dynasty/FoLedgerScreen").then((m) => ({ default: m.AssetsLedgerScreen }))),
};
