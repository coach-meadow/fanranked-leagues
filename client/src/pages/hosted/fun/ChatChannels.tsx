import { siteName } from "../../../../../league-site/identity";
/**
 * League chat with channels (Option A, Nov 9 2026; server/hosted/chatChannels.ts, migration 0125): a channel list
 * beside the conversation on a desktop, and on a phone the list first with a tap opening the conversation. Each
 * channel's lines are the chat panel's own (ChatPanel.tsx), so sending, reactions, pictures and @mentions are the one
 * chat's. The Chat tab (ChatTab.tsx) shows this only for a league with two or more channels; every other league keeps
 * the single stream.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Lock } from "lucide-react";
import { CHANNEL_GROUPS, feedLineFor, seenParam, type ChatChannelView } from "@shared/hosted/chatChannels";
import { FOCUS } from "./AppShell";
import { ChatPanel, type SystemLine } from "./ChatPanel";
import type { StreamExtra } from "./chatStream";
import { channelSeenBase, readChannelSeen, withChannelSeen, writeChannelSeen } from "./chatUnread";
import { goWithin } from "./SetupChecklist";
import { urlWithParam, useUrlParam } from "./tabParam";

export interface ChannelListData { channels: ChatChannelView[]; discord: { guildName: string | null; url: string } | null }

/**
 * The league's channels for this member, with unread counts from this device's seen times. `markSeen` moves one
 * channel's time forward (the open conversation calls it), which asks for the list again.
 */
export function useChatChannels(leagueId: string) {
  const [seen, setSeen] = useState(() => readChannelSeen(leagueId));
  const since = useMemo(() => channelSeenBase(leagueId), [leagueId]);
  const sent = seenParam(seen);
  const key = `/api/hosted/leagues/${leagueId}/chat/channels?since=${since}${sent ? `&seen=${sent}` : ""}`;
  // The last answer stays up while the next one loads, so a count never blinks out when a channel is opened.
  const q = useQuery<ChannelListData>({ queryKey: [key], refetchInterval: 30_000, placeholderData: (prev) => prev });
  const markSeen = useCallback((channelId: string, at: number) => {
    setSeen((cur) => {
      const next = withChannelSeen(cur, channelId, at);
      if (next !== cur) writeChannelSeen(leagueId, next);
      return next;
    });
  }, [leagueId]);
  return { list: q.data ?? null, pending: q.isPending, markSeen };
}

/** A FanRanked line in a channel: a titled update with one link into the league, in place of the muted centered line. */
function FeedLine({ line }: { line: SystemLine }) {
  const feed = feedLineFor(line.body);
  return (
    <div className="my-1.5 rounded-md border border-border bg-background px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-1.5 text-[13px] font-bold"><span>{feed.title}</span><span className="text-[11px] font-normal text-muted-foreground">{new Date(line.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span></div>
      <div className="mt-0.5 text-[13px] text-foreground/80 [overflow-wrap:anywhere]">{line.body}</div>
      <button type="button" onClick={() => goWithin(`?tab=${feed.link.tab}`)} className={`mt-1 text-[12px] font-semibold text-primary ${FOCUS}`}>{feed.link.label}</button>
    </div>
  );
}
export const renderFeedLine = (m: SystemLine): ReactNode => <FeedLine line={m} />;

/**
 * The channel the link names (`?tab=chat&channel=trade-talk`), so a link or a notice can open one and Back steps out
 * of it. Leaving the chat takes it off the link, so another tab's link does not carry it.
 */
export const useChannelParam = () => useChatParam("channel");
/** The same for any of the chat's own marks on the link (`?tab=chat&chat=threads`, ChatDesk.tsx). */
export function useChatParam(name: string) {
  const param = useUrlParam(name);
  useEffect(() => () => {
    try { const url = urlWithParam(name, null); if (url != null) window.history.replaceState(window.history.state, "", url); } catch { /* no window */ }
  }, [name]);
  return param;
}

function ChannelRow({ c, on, compact, onPick }: { c: ChatChannelView; on: boolean; compact: boolean; onPick: () => void }) {
  const fresh = c.unread > 0;
  return (
    <button
      type="button" onClick={onPick} aria-current={on ? "true" : undefined}
      className={`flex w-full items-center gap-1.5 text-left ${FOCUS} ${compact ? "min-h-14 flex-wrap border-b border-border/60 px-4 py-1.5 text-[15px]" : "min-h-9 px-3.5 text-[14px] hover:bg-muted"} ${on ? "bg-secondary/10 font-bold text-foreground" : fresh ? "font-bold text-foreground" : "text-foreground/80"}`}
    >
      <span className="flex w-3 shrink-0 items-center text-muted-foreground" aria-hidden="true">{c.isPrivate ? <Lock className="h-3 w-3" /> : "#"}</span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.slug}</span>
      {fresh && <span className="min-w-[22px] rounded bg-primary px-1.5 py-px text-center text-[12px] font-bold tabular-nums text-primary-foreground" aria-label={`${c.unread} new`}>{c.unread}</span>}
      {compact && c.lastLine && <span className="basis-full pl-[18px] text-[12px] font-normal text-muted-foreground [overflow-wrap:anywhere]">{c.lastLine}</span>}
    </button>
  );
}

/**
 * What the Discord box says about the channels listed: every one is its Discord channel, or only the ones named are.
 * Null when none is mirrored.
 */
export function mirrorNote(channels: readonly Pick<ChatChannelView, "slug" | "mirrored">[]): string | null {
  const on = channels.filter((c) => c.mirrored).map((c) => `#${c.slug}`);
  if (!on.length) return null;
  if (on.length === channels.length) return "Every channel here is the same channel in Discord.";
  const named = on.length === 1 ? on[0] : `${on.slice(0, -1).join(", ")} and ${on[on.length - 1]}`;
  return `Messages in ${named} also post in this league's Discord.`;
}

function ChannelList({ list, current, compact, onPick }: { list: ChannelListData; current: string | null; compact: boolean; onPick: (c: ChatChannelView) => void }) {
  const note = mirrorNote(list.channels);
  return (
    <nav aria-label="Chat channels" className={`min-h-0 overflow-y-auto ${compact ? "flex-1 bg-background pt-2" : "border-r border-border bg-card py-2.5"}`}>
      {list.discord && (
        <div className={`${compact ? "mx-4" : "mx-3"} mb-2.5 rounded-md border border-border bg-background p-2.5 text-[12px]`}>
          <div className="flex items-center gap-1.5 text-[13px] font-bold"><span className="h-3.5 w-3.5 shrink-0 rounded-[3px] bg-[#5865F2]" aria-hidden="true" /><span className="[overflow-wrap:anywhere]">{list.discord.guildName ?? "League Discord"}</span></div>
          {note && <div className="mt-0.5 text-muted-foreground [overflow-wrap:anywhere]">{note}</div>}
          <div className="mt-1" />
          <a href={list.discord.url} target="_blank" rel="noreferrer" className={`font-semibold text-primary ${FOCUS}`}>Open in Discord</a>
        </div>
      )}
      {CHANNEL_GROUPS.map((group) => {
        const rows = list.channels.filter((c) => c.group === group);
        if (!rows.length) return null;
        return (
          <div key={group}>
            <div className={`${compact ? "px-4" : "px-3.5"} pb-1 pt-2.5 text-[11px] font-bold text-muted-foreground`}>{group}</div>
            {rows.map((c) => <ChannelRow key={c.id} c={c} on={!compact && c.id === current} compact={compact} onPick={() => onPick(c)} />)}
          </div>
        );
      })}
    </nav>
  );
}

/**
 * The Chat tab's body for a league with channels. `tools` and `extras` (the Thread button and the board's threads)
 * belong to the main channel only.
 */
export function ChannelChat({ leagueId, list, markSeen, compact = false, names = [], userId = null, tools, extras = [], onExtra }: {
  leagueId: string; list: ChannelListData; markSeen: (channelId: string, at: number) => void; compact?: boolean; names?: string[]; userId?: string | null;
  tools?: ReactNode; extras?: StreamExtra[]; onExtra?: (id: string) => void;
}) {
  const [slug, setSlug] = useChannelParam();
  const named = slug ? list.channels.find((c) => c.slug === slug) ?? null : null;
  // A desktop always has a conversation up: the one the link names, else the main channel. A phone opens on the list.
  const channel = named ?? (compact ? null : list.channels.find((c) => c.isMain) ?? list.channels[0]);
  const showList = !compact || !channel;
  return (
    <div className={compact ? "flex h-[calc(100dvh-290px)] min-h-[320px] flex-col" : "grid h-[600px] grid-cols-[240px_minmax(0,1fr)] border-t border-border"}>
      {showList && <ChannelList list={list} current={channel?.id ?? null} compact={compact} onPick={(c) => setSlug(c.slug, { replace: !compact })} />}
      {channel && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className={`flex flex-wrap items-center border-b border-border ${compact ? "gap-1 px-3.5 py-1" : "min-h-[54px] gap-3 px-6 py-2.5"}`}>
            {compact && <button type="button" onClick={() => setSlug(null, { replace: true })} aria-label="Back to channels" className={`-ml-3 flex h-11 w-11 items-center justify-center ${FOCUS}`}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>}
            <h2 className="font-display text-[22px] leading-none text-foreground [overflow-wrap:anywhere]"># {channel.slug}</h2>
            {!compact && <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">{channel.topic}</span>}
            {compact && <span className="flex-1" />}
            {list.discord && channel.mirrored && <a href={channel.discordUrl ?? list.discord.url} target="_blank" rel="noreferrer" className={`whitespace-nowrap text-[12px] font-semibold text-primary ${compact ? "flex min-h-11 items-center" : ""} ${FOCUS}`}>Open in Discord</a>}
          </div>
          <ChatPanel
            key={channel.id}
            leagueId={leagueId}
            channel={{ id: channel.id, slug: channel.slug, readOnly: channel.readOnly, mirrored: channel.mirrored }}
            names={names}
            userId={userId}
            compact={compact}
            fill
            renderSystem={renderFeedLine}
            emptyText={channel.kind === "feed" ? `Nothing here yet. ${siteName()} posts in this channel as things happen.` : "No messages yet. Say hello to the league."}
            onSeen={(at) => markSeen(channel.id, at)}
            extras={channel.isMain ? extras : []}
            onExtra={onExtra}
            tools={channel.isMain ? tools : undefined}
          />
        </div>
      )}
    </div>
  );
}
