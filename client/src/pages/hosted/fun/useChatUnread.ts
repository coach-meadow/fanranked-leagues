import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { hasUnread, latestAt, readSeenAt, writeSeenAt, type ChatMsgLite } from "./chatUnread";

/**
 * Whether the league chat holds a message this manager has not seen
 * (usability plan piece 1). Shares the chat query with ChatPanel; while
 * `open` is true the newest message counts as seen.
 */
export function useChatUnread(leagueId: string, myUserId: string | null | undefined, open: boolean, enabled = true): boolean {
  const key = `/api/hosted/leagues/${leagueId}/chat`;
  // `enabled` false (the site pool, which has no chat) skips the poll altogether.
  const q = useQuery<{ messages: ChatMsgLite[] }>({ queryKey: [key], refetchInterval: open ? 15_000 : 60_000, enabled });
  const messages = q.data?.messages ?? [];
  const newest = latestAt(messages);
  const [seenAt, setSeenAt] = useState(() => readSeenAt(leagueId));
  useEffect(() => {
    if (!open || newest <= seenAt) return;
    writeSeenAt(leagueId, newest); setSeenAt(newest);
  }, [open, newest, seenAt, leagueId]);
  return !open && hasUnread(messages, seenAt, myUserId);
}
