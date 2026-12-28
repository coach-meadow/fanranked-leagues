/** The league inbox's read, and what arrived since this browser last opened it. Apart from the sheets, so the page can count without loading them. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

export type InboxItem = { id: string; title: string; body: string; url: string; at: string; status: string; /** Which tab it sits under (shared/hosted/inboxKinds.ts). */ kind?: string };
const inboxKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/fun/inbox`;
export const useInbox = (leagueId: string) => useQuery<{ items: InboxItem[] }>({ queryKey: [inboxKey(leagueId)], staleTime: 30_000 });

/** When this browser last opened the league's inbox: a per-viewer marker, like the chat's (no read state on the server). */
const SEEN_KEY = (leagueId: string) => `fr-inbox-seen:${leagueId}`;
function readSeen(leagueId: string): number {
  try { return Number(localStorage.getItem(SEEN_KEY(leagueId)) ?? 0) || 0; } catch { return 0; }
}
function writeSeen(leagueId: string, at: number) {
  try { localStorage.setItem(SEEN_KEY(leagueId), String(at)); } catch { /* storage blocked */ }
}

/** What arrived since this browser last opened the inbox: the desktop bell's count and the phone's dot on More. */
export function useInboxUnread(leagueId: string) {
  const q = useInbox(leagueId);
  const [seen, setSeen] = useState(() => readSeen(leagueId));
  const items = q.data?.items ?? [];
  const unread = items.filter((n) => new Date(n.at).getTime() > seen).length;
  const markRead = () => {
    const newest = items.reduce((t, n) => Math.max(t, new Date(n.at).getTime() || 0), seen);
    writeSeen(leagueId, newest); setSeen(newest);
  };
  return { seen, unread, markRead };
}
