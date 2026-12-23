/**
 * Spec block `chat` (Chat): Chat and Side Games as green tabs (the duplicate Chat / Rules / Settings switch is gone;
 * those are in More). A league with channels lists them by group (League Talk, League Feeds, Commissioners Only), each
 * a row with its name, a preview that ends on a whole word, and the unread count.
 *
 * Everything runs through today's code: useChatChannels and the channel in the link (fun/ChatChannels.tsx), the
 * board's threads (L/board, ComposeSheet, ThreadSheet). An open channel (ChannelChat), a league without channels
 * (ChatPanel's one stream) and Side Games (SideGamesPanel) are today's, drawn outside the kit's scope.
 */
import "./chat.css";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CHANNEL_GROUPS } from "@shared/hosted/chatChannels";
import { SmallButton } from "../../../fun/AppShell";
import { ChatPanel } from "../../../fun/ChatPanel";
import { ChannelChat, mirrorNote, useChannelParam, useChatChannels } from "../../../fun/ChatChannels";
import { ComposeSheet, ThreadSheet } from "../../../fun/BoardPanel";
import { SideGamesPanel } from "../../../fun/SideGamesPanel";
import { threadExtra } from "../../../fun/chatStream";
import { HostedCard, HostedRoot, QuietLine, SectionHead, ViewTabs } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";
import { previewOnWord } from "../h4words";

const TABS = [{ id: "chat", label: "Chat" }, { id: "games", label: "Side Games" }];
const BOX = "flex h-[calc(100dvh-290px)] min-h-[320px] flex-col bg-background";

export function ChatScreen({ ctx }: HostedScreenProps) {
  const leagueId = ctx.leagueId;
  const userId: string | null = ctx.meta?.userId ?? null;
  const names: string[] = (ctx.franchises ?? []).map((f: any) => f.name);
  const [view, setView] = useState<"chat" | "games">("chat");
  const boardKey = `/api/hosted/leagues/${leagueId}/board`;
  const board = useQuery<any>({ queryKey: [boardKey], refetchInterval: 60_000 });
  const [composing, setComposing] = useState(false);
  const [openThread, setOpenThread] = useState<string | null>(null);
  const extras = board.data?.on ? (board.data.threads ?? []).map(threadExtra) : [];
  const channels = useChatChannels(leagueId);
  const [slug, setSlug] = useChannelParam();
  const tools = board.data?.on ? <SmallButton variant="outline" onClick={() => setComposing(true)}>Thread</SmallButton> : undefined;
  const list = channels.list;
  const withChannels = !!list && list.channels.length >= 2;
  const open = withChannels && slug ? list!.channels.find((c) => c.slug === slug) ?? null : null;

  let body;
  if (view === "games") body = <div className="bg-background pb-4"><SideGamesPanel leagueId={leagueId} isCommissioner={ctx.isCommissioner} userId={userId} compact /></div>;
  else if (channels.pending) body = <HostedRoot><div className="body" style={{ paddingTop: 10 }}><HostedCard><QuietLine>Loading.</QuietLine></HostedCard></div></HostedRoot>;
  else if (open) body = <div className="bg-background"><ChannelChat leagueId={leagueId} list={list!} markSeen={channels.markSeen} compact names={names} userId={userId} tools={tools} extras={extras} onExtra={(id) => setOpenThread(id)} /></div>;
  else if (withChannels) {
    const note = mirrorNote(list!.channels);
    body = (
      <HostedRoot>
        <div className="body">
          {list!.discord && (
            <HostedCard style={{ paddingTop: 10 }}>
              <div className="fl">
                <span><b>{list!.discord.guildName ?? "League Discord"}</b>{note && <span className="d">{note}</span>}</span>
                <a className="link" href={list!.discord.url} target="_blank" rel="noreferrer">Open in Discord</a>
              </div>
            </HostedCard>
          )}
          {CHANNEL_GROUPS.map((group) => {
            const rows = list!.channels.filter((c) => c.group === group);
            if (!rows.length) return null;
            return (
              <div key={group}>
                <SectionHead title={group} level={3} />
                <HostedCard>
                  {rows.map((c) => (
                    <button key={c.id} type="button" className="chan" onClick={() => setSlug(c.slug)} aria-label={`${c.slug}${c.unread > 0 ? `, ${c.unread} new` : ""}`}>
                      <span><b># {c.slug}</b>{c.isPrivate && <span className="tag hch-priv">Private</span>}<span className="d hch-prev">{previewOnWord(c.lastLine) || "No posts yet"}</span></span>
                      {c.unread > 0 ? <span className="n">{c.unread}</span> : <span />}
                    </button>
                  ))}
                </HostedCard>
              </div>
            );
          })}
        </div>
      </HostedRoot>
    );
  } else {
    body = <div className={BOX}><ChatPanel names={names} userId={userId} leagueId={leagueId} compact fill extras={extras} onExtra={(id) => setOpenThread(id)} tools={tools} /></div>;
  }

  return (
    <>
      <HostedRoot><ViewTabs items={TABS} active={view} onChange={(id) => setView(id as "chat" | "games")} /></HostedRoot>
      {body}
      {composing && <ComposeSheet leagueId={leagueId} queryKey={boardKey} onClose={() => setComposing(false)} />}
      {openThread && <ThreadSheet leagueId={leagueId} postId={openThread} listKey={boardKey} isCommissioner={ctx.isCommissioner} userId={userId} onClose={() => setOpenThread(null)} />}
    </>
  );
}
