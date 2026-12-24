/** In-app notification inbox (hardening plan 4.2): the same events push and email carry, newest first. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Bell } from "lucide-react";
import { Sheet } from "./Sheet";
import { Loading, LoadError, EmptyState, FOCUS, fmtWhenEt } from "./AppShell";
import { DeskButton } from "./DesktopShell";
import { FrameSheet, SHEET_ROW } from "./FrameSheet";
import { FrameTabs } from "./leagueFrame";
import { etDate } from "@shared/hosted/etTime";
import { INBOX_KIND_LABEL, inboxKind, inboxTabs, type InboxKind } from "@shared/hosted/inboxKinds";

export type InboxItem = { id: string; title: string; body: string; url: string; at: string; status: string; /** Which tab it sits under (shared/hosted/inboxKinds.ts). */ kind?: string };
const inboxKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/fun/inbox`;
export const useInbox = (leagueId: string) => useQuery<{ items: InboxItem[] }>({ queryKey: [inboxKey(leagueId)], staleTime: 30_000 });

/** The empty inbox's line for a league with trades, claims and lineups; a format without them passes its own. */
export const INBOX_EMPTY_LINE = "Trade offers, claims, IL news, lock warnings and recaps land here as they happen.";

/** Settings' one line on the inbox: how many notices, and the newest one's day. */
export function inboxLine(items: InboxItem[]): string {
  if (items.length === 0) return "Nothing yet";
  const newest = items.reduce((t, n) => (new Date(n.at) > new Date(t) ? n.at : t), items[0].at);
  return `${items.length} notice${items.length === 1 ? "" : "s"}, newest ${fmtWhenEt(newest, { month: "short", day: "numeric" })}`;
}

export function InboxPanel({ leagueId, compact = false, emptyLine = INBOX_EMPTY_LINE }: { leagueId: string; compact?: boolean; emptyLine?: string }) {
  const q = useInbox(leagueId);
  const pad = compact ? "px-4" : "px-6";
  if (q.isLoading) return <Loading pad={pad} />;
  if (q.error) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const items = q.data?.items ?? [];
  if (items.length === 0) return <EmptyState title="Nothing Yet" line={emptyLine} />;
  return (
    <div>
      {items.map((n) => {
        const cls = `block border-b border-border/70 ${pad} py-2 text-[13px]`;
        const body = (<>
          <div className="flex items-baseline justify-between gap-2"><b className="min-w-0 truncate">{n.title}</b><span className="shrink-0 text-[11px] text-muted-foreground">{fmtWhenEt(n.at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></div>
          <div className="text-muted-foreground">{n.body}</div>
        </>);
        // TEAM-10: a notice with nowhere to go reads as plain text, never a dead "#" link.
        return n.url ? <Link key={n.id} href={n.url} className={cls}>{body}</Link> : <div key={n.id} className={cls}>{body}</div>;
      })}
    </div>
  );
}

export function InboxSheet({ leagueId, emptyLine, onClose }: { leagueId: string; emptyLine?: string; onClose: () => void }) {
  return <Sheet title="Notifications" onClose={onClose}><div className="-mx-5 mt-2"><InboxPanel leagueId={leagueId} compact emptyLine={emptyLine} /></div></Sheet>;
}

/** When it came: "Today, 3:05 AM", else "Jul 8, 3:05 AM", on the league's clock. */
const whenCame = (at: string) => (etDate(new Date(at).getTime()) === etDate(Date.now())
  ? `Today, ${fmtWhenEt(at, { hour: "numeric", minute: "2-digit" })}` : fmtWhenEt(at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));

/**
 * The desktop inbox: a tab for each kind of notice the list holds, newest first, a green
 * dot on what arrived since this browser last opened it. Mark All Read clears the dots at once; closing does too.
 */
export function InboxDeskSheet({ leagueId, emptyLine = INBOX_EMPTY_LINE, seen, onRead, onClose }: { leagueId: string; /** The line for an empty list; a side game says its own. */ emptyLine?: string; seen: number; /** Marks everything read; absent where the sheet only lists (Settings). */ onRead?: () => void; onClose: () => void }) {
  const q = useInbox(leagueId);
  const [picked, setPicked] = useState<"all" | InboxKind>("all");
  const items = q.data?.items ?? [];
  const tabs = inboxTabs(items);
  const active = tabs.some((t) => t.key === picked) ? picked : "all";
  const isNew = (n: InboxItem) => new Date(n.at).getTime() > seen;
  const shown = active === "all" ? items : items.filter((n) => inboxKind(n.kind) === active);
  return (
    <FrameSheet title="Notifications" wide="lg" onClose={onClose}
      right={items.length === 0 || !onRead ? undefined : items.some(isNew) ? <button type="button" onClick={onRead} className={`text-[12px] font-semibold text-white hover:underline ${FOCUS}`}>Mark All Read</button> : <span className="text-[12px] text-muted-foreground">All Read</span>}
      tabs={items.length > 0 ? <FrameTabs items={tabs} active={active} onChange={setPicked} label="Kind of notice" /> : undefined}>
      {q.isLoading ? <Loading pad="px-5" /> : q.error ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} /> : items.length === 0 ? <EmptyState title="Nothing Yet" line={emptyLine} /> : shown.map((n) => {
        const cls = `${SHEET_ROW} !items-start`;
        const body = (<>
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${isNew(n) ? "bg-primary" : ""}`}>{isNew(n) && <span className="sr-only">New</span>}</span>
          <span className="min-w-0 flex-1 leading-snug">
            <span className="block font-semibold text-foreground">{n.title}</span>
            {n.body && <span className="block text-foreground">{n.body}</span>}
            <span className="mt-0.5 block text-[12px] text-muted-foreground">{INBOX_KIND_LABEL[inboxKind(n.kind)]}, {whenCame(n.at)}</span>
          </span>
        </>);
        return n.url
          ? <Link key={n.id} href={n.url} onClick={onClose} className={`${cls} hover:bg-muted/50`}>{body}<span className="shrink-0 text-[12px] font-semibold text-primary">Open</span></Link>
          : <div key={n.id} className={cls}>{body}</div>;
      })}
    </FrameSheet>
  );
}

/** When this browser last opened the league's inbox: a per-viewer marker, like the chat's (no read state on the server). */
const SEEN_KEY = (leagueId: string) => `fr-inbox-seen:${leagueId}`;
function readSeen(leagueId: string): number {
  try { return Number(localStorage.getItem(SEEN_KEY(leagueId)) ?? 0) || 0; } catch { return 0; }
}
function writeSeen(leagueId: string, at: number) {
  try { localStorage.setItem(SEEN_KEY(leagueId), String(at)); } catch { /* storage blocked */ }
}

/**
 * The desktop league header's bell (claims management, Oct 10 2026): the phone reaches the inbox from More; the
 * desktop had it only at the foot of Settings. The count is what arrived since this browser last opened it.
 */
export function InboxBell({ leagueId }: { leagueId: string }) {
  const q = useInbox(leagueId);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(() => readSeen(leagueId));
  const items = q.data?.items ?? [];
  const unread = items.filter((n) => new Date(n.at).getTime() > seen).length;
  const markRead = () => {
    const newest = items.reduce((t, n) => Math.max(t, new Date(n.at).getTime() || 0), seen);
    writeSeen(leagueId, newest); setSeen(newest);
  };
  return (
    <>
      <DeskButton variant="ghost" h={32} icon={<Bell className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>
        Notifications{unread > 0 && <span className="ml-1 rounded-full bg-primary px-1.5 text-[11px] font-bold leading-[18px] text-primary-foreground" aria-label={`${unread} new`}>{unread}</span>}
      </DeskButton>
      {open && <InboxDeskSheet leagueId={leagueId} seen={seen} onRead={markRead} onClose={() => { markRead(); setOpen(false); }} />}
    </>
  );
}
