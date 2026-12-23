/**
 * Unread chat for the phone shell's More item (usability plan piece 1).
 * The shell remembers, per league and per device, when the manager last
 * had the chat open; a newer message from someone else counts as unread.
 * Pure helpers here so the rule is testable without React.
 */
export type ChatMsgLite = { userId: string; createdAt: string };

const KEY = (leagueId: string) => `fr-chat-seen:${leagueId}`;

export function readSeenAt(leagueId: string): number {
  try { return Number(localStorage.getItem(KEY(leagueId)) ?? 0) || 0; } catch { return 0; }
}

export function writeSeenAt(leagueId: string, at: number) {
  try { localStorage.setItem(KEY(leagueId), String(at)); } catch { /* private mode */ }
}

/** Newest message time in the list, or 0 when there are none. */
export function latestAt(messages: ChatMsgLite[]): number {
  let best = 0;
  for (const m of messages) { const t = new Date(m.createdAt).getTime(); if (t > best) best = t; }
  return best;
}

/** True when a message from another manager arrived after the manager last had the chat open. */
export function hasUnread(messages: ChatMsgLite[], seenAt: number, myUserId: string | null | undefined): boolean {
  for (const m of messages) {
    if (m.userId === "system") continue;
    if (myUserId && m.userId === myUserId) continue;
    if (new Date(m.createdAt).getTime() > seenAt) return true;
  }
  return false;
}

/** The phone bottom bar's More item covers the three tabs that live in its sheet. */
export const MORE_TABS = ["chat", "rules", "settings"] as const;
export type MoreTab = (typeof MORE_TABS)[number];
/** The bottom bar key a tab lights up; `moreTabs` is the format's own list of tabs parked in the More sheet. */
export function bottomKeyFor(tab: string, moreTabs: readonly string[] = MORE_TABS): string {
  return moreTabs.includes(tab) ? "more" : tab;
}

// ── Chat channels: a seen time per channel, per league and per device ─────────

const CHANNEL_KEY = (leagueId: string) => `fr-chat-seen-ch:${leagueId}`;

/** When this device last had each of the league's channels open: channel id to time. Empty when none was. */
export function readChannelSeen(leagueId: string): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(CHANNEL_KEY(leagueId)) ?? "{}");
    const out: Record<string, number> = {};
    if (raw && typeof raw === "object") for (const [id, at] of Object.entries(raw)) if (Number(at) > 0) out[id] = Number(at);
    return out;
  } catch { return {}; }
}

/** The seen times after one channel showed a line from `at`: a copy when it moved forward, the same object when not. */
export function withChannelSeen(seen: Readonly<Record<string, number>>, channelId: string, at: number): Readonly<Record<string, number>> {
  return at > (seen[channelId] ?? 0) ? { ...seen, [channelId]: at } : seen;
}

export function writeChannelSeen(leagueId: string, seen: Readonly<Record<string, number>>) {
  try { localStorage.setItem(CHANNEL_KEY(leagueId), JSON.stringify(seen)); } catch { /* private mode */ }
}

const BASE_KEY = (leagueId: string) => `fr-chat-seen-base:${leagueId}`;

/**
 * The seen time for a channel this device never opened: when the manager last had the league's chat open before it
 * had channels, kept from the first look on, so that first look does not count the whole history as new and a later
 * visit does not forget what is still unread. 0 when the chat was never opened here.
 */
export function channelSeenBase(leagueId: string): number {
  try {
    const kept = localStorage.getItem(BASE_KEY(leagueId));
    if (kept != null) return Number(kept) || 0;
    const base = readSeenAt(leagueId);
    localStorage.setItem(BASE_KEY(leagueId), String(base));
    return base;
  } catch { return 0; }
}
