/** In-app notification inbox (hardening plan 4.2): the same events push and email carry, newest first. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Bell } from "lucide-react";
import { Sheet } from "./Sheet";
import { Loading, LoadError, EmptyState, fmtWhenEt } from "./AppShell";
import { DeskButton } from "./DesktopShell";

export type InboxItem = { id: string; title: string; body: string; url: string; at: string; status: string };
const inboxKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/fun/inbox`;
export const useInbox = (leagueId: string) => useQuery<{ items: InboxItem[] }>({ queryKey: [inboxKey(leagueId)], staleTime: 30_000 });

/** The empty inbox's line for a league with trades, claims and lineups; a format without them passes its own. */
export const INBOX_EMPTY_LINE = "Trade offers, claims, IL news, lock warnings and recaps land here as they happen.";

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
  const show = () => {
    const newest = items.reduce((t, n) => Math.max(t, new Date(n.at).getTime() || 0), seen);
    writeSeen(leagueId, newest); setSeen(newest); setOpen(true);
  };
  return (
    <>
      <DeskButton variant="ghost" h={32} icon={<Bell className="h-3.5 w-3.5" />} onClick={show}>
        Notifications{unread > 0 && <span className="ml-1 rounded-full bg-primary px-1.5 text-[11px] font-bold leading-[18px] text-primary-foreground" aria-label={`${unread} new`}>{unread}</span>}
      </DeskButton>
      {open && <InboxSheet leagueId={leagueId} onClose={() => setOpen(false)} />}
    </>
  );
}
