import { siteName } from "../../../../../league-site/identity";
/**
 * League chat inside the fun-league shell (phone Chat tab + desktop Chat
 * tab). Same endpoints as the lobby's chat card; system lines muted.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { errMsg } from "@/lib/errMsg";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, getAuthHeaders, leagueHeaders } from "@/lib/queryClient";
import { apiPath } from "@/lib/discordActivity";
import { Avatar, SmallButton, rowKeys } from "./AppShell";
import { teamInitials } from "./teamInitials";
import { latestAt, readSeenAt, writeSeenAt } from "./chatUnread";
import { mergeStream, type StreamExtra } from "./chatStream";
import { PollBar } from "./BoardPanel";
import { useOptimisticAction } from "./useOptimisticAction";
import { exactKey, appendChatMessage, myDisplayName } from "./optimistic";
import { CHAT_IMAGE, LEAGUE_CHAT_REACTIONS, mentionPattern } from "@shared/hosted/leagueChat";

import { repliesSeen, markThreadSeen } from "./threadSeen";

type Msg = { id: string; userId: string; displayName: string | null; body: string; createdAt: string; source?: string; /** Written in Discord by a member no team is matched to (decided on the server). */ unmatched?: boolean; replyTo?: { id: string; displayName: string | null; body: string } | null };

/** The channel a panel shows (chat channels, ChatChannels.tsx). Without one the panel is the league's single stream. */
export type PanelChannel = { id: string; slug: string; readOnly: boolean; mirrored: boolean };
/** Who a line is from, on the desktop page: the team behind the manager, for its picture and name. */
export type ChatTeam = { id: string; name: string; logo: string | null };
/** A FanRanked line, as a channel draws it in place of the muted centered line. */
export type SystemLine = { id: string; body: string; createdAt: string };

/**
 * `extras` (usability plan piece 5) are board threads and polls shown in
 * the same stream; `fill` makes the list take the parent's height with the
 * composer pinned at the bottom; `tools` sit beside Send.
 *
 * `channel` (chat channels, Nov 9 2026) narrows the panel to one channel: its lines, a composer that posts there, a
 * Reply on every line, and `renderSystem` drawing FanRanked's lines. Without it nothing here changes.
 */
const REACTIONS = LEAGUE_CHAT_REACTIONS;
const IMAGE = CHAT_IMAGE;

/** @everyone and @<team> read bold (hardening plan 4.5). */
function withMentions(body: string, names: string[]): ReactNode {
  if (!body.includes("@")) return body;
  // The chat owner's one matcher, so the bold marks exactly who the line notifies.
  const re = mentionPattern(names);
  const out: ReactNode[] = [];
  let last = 0; let i = 0;
  for (const m of body.matchAll(re)) {
    if (m.index! > last) out.push(body.slice(last, m.index));
    out.push(<b key={i++} className="text-primary">{m[0]}</b>);
    last = m.index! + m[0].length;
  }
  if (last < body.length) out.push(body.slice(last));
  return out;
}

export function ChatPanel({ leagueId, compact, extras = [], onExtra, tools, fill = false, names = [], userId = null, channel, renderSystem, emptyText, onSeen, teamOf }: { /** The desktop Chat page: a picture beside each line and the team by the manager's name. Left out, a line draws as it always has. */ teamOf?: (m: { userId: string; displayName: string | null; franchiseId?: string | null }) => ChatTeam | null;  leagueId: string; compact?: boolean; extras?: StreamExtra[]; onExtra?: (id: string) => void; tools?: ReactNode; fill?: boolean; names?: string[]; userId?: string | null; channel?: PanelChannel; renderSystem?: (m: SystemLine) => ReactNode; emptyText?: string; /** The newest line's time, each time the open channel shows a newer one. */ onSeen?: (at: number) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  // Writes go to the league's chat; a channel's read is the same address with the channel named.
  const base = `/api/hosted/leagues/${leagueId}/chat`;
  const key = channel ? `${base}?channel=${channel.id}` : base;
  // A channel opened again reads fresh at once (the site's queries otherwise keep what they have until the next poll).
  const q = useQuery<{ messages: Msg[] }>({ queryKey: [key], refetchInterval: 15_000, ...(channel ? { staleTime: 0 } : {}) });
  const messages = q.data?.messages ?? [];
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [replyTo, setReplyTo] = useState<{ id: string; who: string } | null>(null);
  // The list scrolls itself to the newest line; the page never jumps, so the header stays put.
  const listRef = useRef<HTMLDivElement>(null);
  const stream = mergeStream(messages, extras);
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }, [messages.length, extras.length]);
  useEffect(() => { const t = latestAt(messages); if (t > readSeenAt(leagueId)) writeSeenAt(leagueId, t); if (t) onSeen?.(t); }, [messages, leagueId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Speed pass: my message shows at the foot of the chat on Send and the box clears; a refusal
  // takes it back out, puts the words back in the box and says why. The chat refetches either way.
  const post = useOptimisticAction<{ body: string; typed: boolean; replyTo?: string }>({
    scope: `chat:${leagueId}`,
    run: (v) => apiRequest("POST", base, channel ? { body: v.body, channelId: channel.id, ...(v.replyTo ? { replyTo: v.replyTo } : {}) } : { body: v.body }),
    patches: (v) => [{ match: exactKey(key), patch: (old) => appendChatMessage(old, { userId, displayName: myDisplayName(old?.messages, userId), body: v.body }) }],
    settle: (c) => c.invalidateQueries({ queryKey: [key] }),
    errorTitle: "Message failed",
    onError: (_e, v) => { if (v.typed) setDraft((cur) => cur || v.body); },
  });
  const send = async (text?: string) => {
    const body = (text ?? draft).trim();
    if (!body || busy) return;
    // The chat may not have loaded yet; seed it so the message has a list to land in.
    if (qc.getQueryData([key]) === undefined) qc.setQueryData([key], { messages: [] });
    post.fire({ body, typed: !text, replyTo: replyTo?.id });
    if (!text) setDraft("");
    setReplyTo(null);
  };
  // Hardening plan 4.5: reactions, an @ picker, and images pasted straight into the composer.
  const [picking, setPicking] = useState<string | null>(null);
  const react = async (id: string, emoji: string) => {
    setPicking(null);
    if (id.startsWith("optimistic:")) return; // still on its way to the server
    try { await apiRequest("POST", `${base}/${id}/react`, { emoji }); qc.invalidateQueries({ queryKey: [key] }); }
    catch (e: any) { toast({ title: "Reaction not saved", description: errMsg(e), variant: "destructive" }); }
  };
  const mention = draft.match(/@([^@\s]*)$/);
  const suggestions = mention ? ["everyone", ...names].filter((n) => n.toLowerCase().startsWith(mention[1].toLowerCase())).slice(0, 6) : [];
  const pick = (n: string) => setDraft(draft.replace(/@([^@\s]*)$/, `@${n} `));
  const onPaste = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
    if (!file) return;
    e.preventDefault();
    setBusy(true);
    try {
      // Through Discord's proxy with the activity session when inside an Activity; the same call elsewhere.
      const r = await fetch(apiPath(`/api/hosted/leagues/${leagueId}/fun/chat/image`), { method: "POST", body: file, headers: { ...(await getAuthHeaders()), ...leagueHeaders(`/api/hosted/leagues/${leagueId}/`), "Content-Type": file.type }, credentials: "include" });
      const j = await r.json();
      if (!r.ok || !j.url) throw new Error(j.error ?? "Image not saved");
      setBusy(false);
      await send(`[image] ${j.url}`);
    } catch (err: any) { toast({ title: "Image not sent", description: errMsg(err), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const pad = compact ? "px-4" : teamOf ? "px-5" : "px-6";
  let lastDay = "";
  return (
    <div className={`flex flex-col ${fill ? "h-full min-h-0" : ""}`}>
      <div ref={listRef} className={`${pad} ${fill ? "min-h-0 flex-1" : `${compact ? "max-h-[60dvh]" : "max-h-[520px]"} min-h-[220px]`} overflow-y-auto py-2`}>
        {stream.map((it) => {
          if (it.kind === "thread") {
            const x = it.x;
            return (
              <div key={`t-${x.id}`} {...rowKeys(() => { markThreadSeen(leagueId, x.id, x.replies ?? 0); onExtra?.(x.id); })} className="my-1.5 cursor-pointer rounded-md border border-border px-3 py-2">
                <div className="flex items-center justify-between gap-2"><div className="min-w-0 truncate text-[13px] font-semibold">{x.pinned ? <span className="mr-1.5 text-[11px] font-bold text-primary">Pinned</span> : x.poll ? <span className="mr-1.5 text-[11px] font-bold text-muted-foreground">Poll</span> : null}{x.title}</div><span className={`shrink-0 text-[11px] ${(x.replies ?? 0) > repliesSeen(leagueId, x.id) ? "font-bold text-primary" : "text-muted-foreground"}`}>{(x.replies ?? 0) > repliesSeen(leagueId, x.id) ? `${(x.replies ?? 0) - repliesSeen(leagueId, x.id)} new` : `${x.replies ?? 0} ${x.replies === 1 ? "reply" : "replies"}`}</span></div>
                {x.sub && <div className="truncate text-[12px] text-muted-foreground">{x.sub}</div>}
                {x.poll && <PollBar poll={x.poll} compact />}
              </div>
            );
          }
          const m = it.m;
          const day = new Date(m.createdAt).toDateString();
          const showDay = day !== lastDay; lastDay = day;
          const sys = m.userId === "system";
          const team = teamOf?.(m) ?? null;
          const actions = (
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              {Object.entries((m as any).reactions ?? {}).map(([emoji, ids]: [string, any]) => (
                <button key={emoji} type="button" onClick={() => react(m.id, emoji)} className={`rounded-md border px-1.5 py-0.5 text-[12px] ${userId && (ids ?? []).includes(userId) ? "border-primary/50 bg-primary/10" : "border-border"}`}>{emoji} {(ids ?? []).length}</button>
              ))}
              {picking === m.id
                ? REACTIONS.map((emoji) => <button key={emoji} type="button" onClick={() => react(m.id, emoji)} className="rounded-md border border-border px-1.5 py-0.5 text-[14px]">{emoji}</button>)
                : <button type="button" onClick={() => setPicking(m.id)} className={channel && compact ? "min-h-11 px-2 text-[11px] font-semibold text-muted-foreground" : `${teamOf ? "mr-1.5 text-[12px]" : "text-[11px]"} font-semibold text-muted-foreground`}>React</button>}
              {channel && !channel.readOnly && !m.id.startsWith("optimistic:") && <button type="button" onClick={() => setReplyTo({ id: m.id, who: m.displayName ?? "Manager" })} className={`${teamOf ? "text-[12px]" : "text-[11px]"} font-semibold text-muted-foreground ${compact ? "min-h-11 px-2" : ""}`}>Reply</button>}
            </div>
          );
          const said = IMAGE.test(m.body) ? <img src={m.body.slice(8)} alt="" className="mt-1 max-h-64 max-w-full rounded-md border border-border" /> : <div className={teamOf ? "text-[13px] leading-relaxed [overflow-wrap:anywhere]" : "text-[14px]"}>{withMentions(m.body, names)}</div>;
          const time = new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
          return (
            <div key={m.id}>
              {showDay && (teamOf ? <div className="mb-1 mt-2.5 text-center text-[12px] font-semibold text-muted-foreground">{new Date(m.createdAt).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div> : channel
                ? <div className="mb-1 mt-2.5 text-center text-[11px] font-bold text-muted-foreground">{new Date(m.createdAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</div>
                : <div className="my-2 text-center text-[10px] font-bold tracking-wide text-muted-foreground">{new Date(m.createdAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).toUpperCase()}</div>)}
              {teamOf && !sys ? (
                <div className={`flex gap-3 py-[7px] ${(m as any).pending ? "opacity-60" : ""}`}>
                  <Avatar text={teamInitials(team?.name ?? m.displayName ?? "Manager")} src={team?.logo} size={32} title={team?.name} teamId={team?.id} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] text-muted-foreground"><span className="text-[13px] font-semibold text-primary">{m.displayName ?? "Manager"}</span> {[team?.name, m.source === "discord" ? "Discord" : null, m.unmatched ? "Not Matched to a Team" : null].filter(Boolean).join(", ")} <span className="tabular-nums">{time}</span></div>
                    {m.replyTo && <div className="my-0.5 border-l-2 border-border pl-2 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">Replying to {m.replyTo.displayName ?? "Manager"}: {m.replyTo.body}</div>}
                    {said}
                    {actions}
                  </div>
                </div>
              ) : sys ? (
                renderSystem ? renderSystem(m) : <div className="py-1 text-center text-[12px] italic text-muted-foreground">{m.body}</div>
              ) : (
                <div className={`py-1 ${(m as any).pending ? "opacity-60" : ""}`}>
                  <div className="flex items-baseline gap-1.5"><span className="text-[13px] font-bold">{m.displayName ?? "Manager"}</span>{m.source === "discord" && <span className={channel ? "rounded border border-border px-1 text-[10px] font-bold text-muted-foreground" : "rounded border border-border px-1 text-[9px] font-bold uppercase text-muted-foreground"} title="Sent from Discord">Discord</span>}{m.unmatched && <span className="rounded border border-border px-1 text-[10px] font-bold text-muted-foreground">Not Matched to a Team</span>}<span className={`${channel ? "text-[11px]" : "text-[10px]"} text-muted-foreground`}>{time}</span></div>
                  {m.replyTo && <div className="my-0.5 inline-block rounded border border-border bg-card px-2 py-[3px] text-[12px] text-muted-foreground [overflow-wrap:anywhere]">Replying to {m.replyTo.displayName ?? "Manager"}: {m.replyTo.body}</div>}
                  {said}
                  {actions}
                </div>
              )}
            </div>
          );
        })}
        {q.isLoading && <div className="py-8 text-center text-[13px] text-muted-foreground">Loading.</div>}
        {!q.isLoading && stream.length === 0 && <div className="py-8 text-center text-[13px] text-muted-foreground">{emptyText ?? "No messages yet. Say hello to the league."}</div>}
      </div>
      {channel?.readOnly && <div className={`${pad} border-t border-border py-3 text-[12px] text-muted-foreground`}>Only {siteName()} posts in this channel. The commissioner changes the rules in League Settings.</div>}
      {replyTo && !channel?.readOnly && <div className={`${pad} flex flex-wrap items-center gap-2 border-t border-border py-2 text-[12px] text-muted-foreground`}><span>Replying to {replyTo.who}.</span><button type="button" onClick={() => setReplyTo(null)} className={`font-bold text-primary ${compact ? "min-h-11 px-2" : ""}`}>Cancel</button></div>}
      {suggestions.length > 0 && <div className={`${pad} flex flex-wrap gap-1.5 border-t border-border py-1.5`}>{suggestions.map((n) => <SmallButton key={n} size="xs" variant="outline" onClick={() => pick(n)}>@{n}</SmallButton>)}</div>}
      {!channel?.readOnly && <div className={`${pad} flex gap-2 border-t border-border py-2.5`}>
        <input value={draft} maxLength={500} aria-label={channel ? `Message #${channel.slug}` : undefined} placeholder={channel ? (compact ? `Message #${channel.slug}` : `Message #${channel.slug}.${channel.mirrored ? " It posts in Discord too." : ""}`) : "Message the league. @ a team, or paste a picture."} onChange={(e) => setDraft(e.target.value)} onPaste={onPaste} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !busy && send()} className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm" />
        <SmallButton onClick={() => send()} disabled={busy || !draft.trim()}>Send</SmallButton>
        {tools}
      </div>}
    </div>
  );
}
