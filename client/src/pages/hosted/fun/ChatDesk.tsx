import { siteName } from "../../../../../league-site/identity";
/**
 * The desktop Chat tab in the league's navy frame: Chat, Threads and
 * Side Games as three pages, the channel list beside the conversation, and each line with its manager's team. A pinned
 * thread sits over the conversation; the other threads keep their place in it.
 */
import { useQuery } from "@tanstack/react-query";
import { CHANNEL_GROUPS } from "@shared/hosted/chatChannels";
import { boardThreadTitle } from "@shared/hosted/board";
import { Lock } from "lucide-react";
import { FOCUS, SmallButton } from "./AppShell";
import type { BracketTeamLook } from "./BracketTree";
import { mirrorNote, renderFeedLine, useChannelParam, useChatChannels, useChatParam, type ChannelListData } from "./ChatChannels";
import { ChatPanel, type ChatTeam } from "./ChatPanel";
import { threadExtra } from "./chatStream";
import { Card, CardHead } from "./DesktopShell";
import { FrameTabs, LeagueFrameProvider } from "./leagueFrame";
import { SideGamesDesk } from "./SideGamesDesk";
import { NEW_THREAD, ThreadsDesk } from "./ThreadsDesk";

type ChatView = "chat" | "threads" | "games";
export interface ChatFranchise { id: string; name: string; userId?: string | null; manager?: string | null; logoUrl?: string | null }

/** The team a line is from: the one it was matched to, else its writer's, else the one team run by a manager of that name. */
export function chatTeamOf(teams: readonly ChatFranchise[]) {
  const look = (t: ChatFranchise | undefined): ChatTeam | null => (t ? { id: t.id, name: t.name, logo: t.logoUrl ?? null } : null);
  return (m: { userId: string; displayName: string | null; franchiseId?: string | null }): ChatTeam | null => {
    const own = teams.find((t) => (m.franchiseId ? t.id === m.franchiseId : !!t.userId && t.userId === m.userId));
    if (own) return look(own);
    const named = teams.filter((t) => !t.userId && !!m.displayName && t.manager === m.displayName);
    return named.length === 1 ? look(named[0]) : null;
  };
}

function ChannelNav({ list, current, onPick }: { list: ChannelListData; current: string | null; onPick: (slug: string) => void }) {
  const note = mirrorNote(list.channels);
  return (
    <nav aria-label="Chat channels" className="min-h-0 overflow-y-auto border-r border-border bg-muted/40 py-2.5 text-[13px]">
      {list.discord && (
        <div className="mb-1.5 border-b border-border px-4 pb-3 pt-1 text-[12px]">
          <b className="flex items-center gap-1.5 text-[13px] font-semibold"><span className="h-3.5 w-3.5 shrink-0 rounded-[3px] bg-[#5865F2]" aria-hidden="true" /><span className="[overflow-wrap:anywhere]">{list.discord.guildName ?? "League Discord"}</span></b>
          {note && <div className="pt-0.5 text-muted-foreground [overflow-wrap:anywhere]">{note}</div>}
          <a href={list.discord.url} target="_blank" rel="noreferrer" className={`font-semibold text-primary hover:underline ${FOCUS}`}>Open in Discord</a>
        </div>
      )}
      {CHANNEL_GROUPS.map((group) => {
        const rows = list.channels.filter((c) => c.group === group);
        if (!rows.length) return null;
        return (
          <div key={group}>
            <div className="px-4 pb-1 pt-2 text-[12px] font-semibold text-muted-foreground">{group}</div>
            {rows.map((c) => {
              const on = c.id === current;
              return (
                <button key={c.id} type="button" data-no-touch-target onClick={() => onPick(c.slug)} aria-current={on ? "true" : undefined} className={`flex w-full items-center gap-1 px-4 py-2 text-left font-semibold ${FOCUS} ${on ? "bg-background text-secondary shadow-[inset_3px_0_0_hsl(var(--primary))] dark:text-foreground" : "text-foreground/80 hover:bg-background/60"}`}>
                  <span aria-hidden="true">{c.isPrivate ? <Lock className="h-3 w-3" /> : "#"}</span><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.slug}</span>
                  {c.unread > 0 && <span className="text-[12px] tabular-nums text-primary" aria-label={`${c.unread} new`}>{c.unread}</span>}
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

export function ChatDesk({ leagueId, isCommissioner, userId, names, teams, look }: { leagueId: string; isCommissioner: boolean; userId: string | null; names: string[]; teams: ChatFranchise[]; /** A team's picture and record. */ look: BracketTeamLook }) {
  const board = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/board`], refetchInterval: 60_000 });
  const channels = useChatChannels(leagueId);
  const [slug, setSlug] = useChannelParam();
  const [mark, setView] = useChatParam("chat");
  const [thread, setThread] = useChatParam("thread");
  const on = !!board.data?.on;
  const view: ChatView = mark === "games" ? "games" : mark === "threads" && (on || board.isLoading) ? "threads" : "chat";
  const teamOf = chatTeamOf(teams);
  const openThread = (id: string | null) => { setView("threads"); setThread(id, { replace: true }); };
  const threads: any[] = on ? board.data.threads ?? [] : [];
  const pinned = threads.filter((t) => t.pinned);

  const list = channels.list && channels.list.channels.length >= 2 ? channels.list : null;
  const channel = list ? list.channels.find((c) => c.slug === slug) ?? list.channels.find((c) => c.isMain) ?? list.channels[0] : null;
  const main = !channel || channel.isMain;
  const discord = list?.discord && channel?.mirrored ? channel.discordUrl ?? list.discord.url : null;
  const conversation = (
    <div className="flex min-h-0 min-w-0 flex-col">
      <CardHead title={channel ? `# ${channel.slug}` : "League Chat"} right={channel ? <span className="flex items-center gap-3.5 text-[12px]"><span className="text-muted-foreground">{channel.topic}</span>{discord && <a href={discord} target="_blank" rel="noreferrer" className={`font-semibold text-primary hover:underline ${FOCUS}`}>Open in Discord</a>}</span> : undefined} />
      {main && pinned.map((t) => (
        <button key={t.id} type="button" data-no-touch-target onClick={() => openThread(t.id)} className={`flex flex-wrap items-baseline gap-x-3 border-b border-border bg-muted/60 px-5 py-2 text-left text-[13px] hover:bg-muted ${FOCUS}`}><b className="font-semibold text-primary">{boardThreadTitle(t)}</b><span className="text-[12px] text-muted-foreground">Pinned thread, {t.replies} {t.replies === 1 ? "reply" : "replies"}</span></button>
      ))}
      <div className="min-h-0 flex-1">
        <ChatPanel
          key={channel?.id ?? "all"} leagueId={leagueId} names={names} userId={userId} fill teamOf={teamOf}
          channel={channel ? { id: channel.id, slug: channel.slug, readOnly: channel.readOnly, mirrored: channel.mirrored } : undefined}
          renderSystem={renderFeedLine}
          emptyText={channel?.kind === "feed" ? `Nothing here yet. ${siteName()} posts in this channel as things happen.` : undefined}
          onSeen={channel ? (at) => channels.markSeen(channel.id, at) : undefined}
          extras={main ? threads.filter((t) => !t.pinned).map(threadExtra) : []} onExtra={openThread}
          tools={main && on ? <SmallButton variant="outline" className="h-10" onClick={() => openThread(NEW_THREAD)}>New Thread</SmallButton> : undefined}
        />
      </div>
    </div>
  );
  return (
    <>
      <div className="mb-4">
        <LeagueFrameProvider value="open">
          <FrameTabs<ChatView> label="Chat pages" active={view} onChange={(v) => setView(v === "chat" ? null : v)} items={[{ key: "chat", label: "Chat" }, ...(on ? [{ key: "threads" as const, label: "Threads" }] : []), { key: "games", label: "Side Games" }]} />
        </LeagueFrameProvider>
      </div>
      <LeagueFrameProvider value="navy">
        {view === "threads" ? <ThreadsDesk leagueId={leagueId} isCommissioner={isCommissioner} userId={userId} teamOf={teamOf} open={thread} setOpen={(id) => setThread(id, { replace: true })} />
          : view === "games" ? <SideGamesDesk leagueId={leagueId} isCommissioner={isCommissioner} userId={userId} teams={{ list: teams.map((t) => ({ id: t.id, name: t.name, userId: t.userId ?? null })), look }} />
          // The channel list decides the layout, so the chat waits for it rather than drawing one and then the other.
          : channels.pending ? <Card><CardHead title="League Chat" /><div className="py-8 text-center text-[13px] text-muted-foreground">Loading.</div></Card>
          : <Card><div className={`grid h-[680px] ${list ? "grid-cols-[210px_minmax(0,1fr)]" : ""}`}>{list && <ChannelNav list={list} current={channel?.id ?? null} onPick={(s) => setSlug(s, { replace: true })} />}{conversation}</div></Card>}
      </LeagueFrameProvider>
    </>
  );
}
