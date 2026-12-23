/**
 * The Chat tab (usability plan piece 5): the chat itself first, full
 * height, composer pinned at the bottom, with the message board's threads
 * and polls folded into the same stream. Pick-em and the prospect bracket
 * sit behind a Side games choice so the tab named Chat opens on chat.
 *
 * A league with chat channels shows a channel list beside the conversation; the
 * board's threads and the Thread button stay in its main channel. Every other league keeps the single stream.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Segmented, SmallButton } from "./AppShell";
import { ChatPanel } from "./ChatPanel";
import { ChannelChat, useChatChannels } from "./ChatChannels";
import { ComposeSheet, ThreadSheet } from "./BoardPanel";
import { SideGamesPanel } from "./SideGamesPanel";
import { threadExtra } from "./chatStream";

export function ChatTab({ leagueId, isCommissioner, userId, compact = false, names = [] }: { leagueId: string; isCommissioner: boolean; userId: string | null; compact?: boolean; names?: string[] }) {
  const [view, setView] = useState<"chat" | "games">("chat");
  const boardKey = `/api/hosted/leagues/${leagueId}/board`;
  const board = useQuery<any>({ queryKey: [boardKey], refetchInterval: 60_000 });
  const [composing, setComposing] = useState(false);
  const [openThread, setOpenThread] = useState<string | null>(null);
  const extras = board.data?.on ? (board.data.threads ?? []).map(threadExtra) : [];
  const channels = useChatChannels(leagueId);
  const tools = board.data?.on ? <SmallButton variant="outline" onClick={() => setComposing(true)}>Thread</SmallButton> : undefined;
  const box = compact ? "flex h-[calc(100dvh-290px)] min-h-[320px] flex-col" : "flex h-[600px] flex-col";
  return (
    <>
      <Segmented className={compact ? "mx-4 mb-1 mt-2" : "mx-6 mb-2 mt-4"} items={[{ key: "chat", label: "Chat" }, { key: "games", label: "Side Games" }]} value={view} onChange={setView} />
      {view === "chat" ? (
        channels.pending ? (
          // The channel list decides the layout, so the chat waits for it rather than drawing one and then the other.
          <div className={box}><div className="py-8 text-center text-[13px] text-muted-foreground">Loading.</div></div>
        ) : channels.list && channels.list.channels.length >= 2 ? (
          <ChannelChat leagueId={leagueId} list={channels.list} markSeen={channels.markSeen} compact={compact} names={names} userId={userId} tools={tools} extras={extras} onExtra={(id) => setOpenThread(id)} />
        ) : (
          <div className={box}>
            <ChatPanel
              names={names}
              userId={userId}
              leagueId={leagueId}
              compact={compact}
              fill
              extras={extras}
              onExtra={(id) => setOpenThread(id)}
              tools={tools}
            />
          </div>
        )
      ) : (
        <SideGamesPanel leagueId={leagueId} isCommissioner={isCommissioner} userId={userId} compact={compact} />
      )}
      {composing && <ComposeSheet leagueId={leagueId} queryKey={boardKey} onClose={() => setComposing(false)} />}
      {openThread && <ThreadSheet leagueId={leagueId} postId={openThread} listKey={boardKey} isCommissioner={isCommissioner} userId={userId} onClose={() => setOpenThread(null)} />}
    </>
  );
}
