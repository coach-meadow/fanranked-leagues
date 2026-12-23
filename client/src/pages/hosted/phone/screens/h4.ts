import { lazy } from "react";
import type { HostedScreenRegistry } from "../types";

/** Slice H4's screens (activity, smallscreens, history, chat, rules, settings), each loaded on first open. Only slice H4 edits this file; see registry.ts. */
export const H4_SCREENS: HostedScreenRegistry = {
  activity: lazy(() => import("./moves/MovesScreen").then((m) => ({ default: m.MovesScreen }))),
  smallscreens: lazy(() => import("./small/SmallScreen").then((m) => ({ default: m.SmallScreen }))),
  history: lazy(() => import("./history/HistoryScreen").then((m) => ({ default: m.HistoryScreen }))),
  chat: lazy(() => import("./chat/ChatScreen").then((m) => ({ default: m.ChatScreen }))),
  rules: lazy(() => import("./rules/RulesScreen").then((m) => ({ default: m.RulesScreen }))),
  settings: lazy(() => import("./settings/SettingsScreen").then((m) => ({ default: m.SettingsScreen }))),
};
