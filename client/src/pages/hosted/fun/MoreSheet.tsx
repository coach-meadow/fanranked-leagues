import { siteName } from "../../../../../league-site/identity";
/**
 * The phone bottom bar's More sheet (usability plan piece 1): the three tabs
 * that do not earn a thumb slot (Chat, Rules, Settings) plus the invite.
 * One row per destination, plain words, the chat row says when there is
 * something unread.
 */
import { MessageSquare, BookOpen, Settings, UserPlus, Bell, Download, Monitor, ChevronRight, type LucideIcon } from "lucide-react";
import { useLeagueViewModeContext } from "@/hooks/use-league-view-mode";
import { canInstall, promptInstall } from "./pwa";
import { Sheet } from "./Sheet";
import type { IntentProps } from "./prefetch";

type Row = { key: string; label: string; sub?: string; icon: LucideIcon; unread?: boolean; intent?: IntentProps };

/** `intent` starts the row's screen loading on a pointer over, a press or focus (the League History row). */
export interface MoreRow { key: string; label: string; sub?: string; icon: LucideIcon; intent?: IntentProps }

/** A row of a grouped sheet: its label over one fact, no icon box. */
export interface MoreGroupRow { key: string; label: string; sub?: string }
/** A grouped sheet's group: a head over its rows. */
export interface MoreGroup { name: string; rows: MoreGroupRow[] }

/** `extra` rows (playoff readiness A1) let a format park a tab in the sheet: Draft for Long Ball, Week for One and Done. */
/** `hide` drops rows a format does not want: the site pool has no chat. `rulesSub`, `settingsSub` and `inboxSub` reword the Rules, Settings and Notifications rows. */
/** `groups` (the synced league look, slice A4, Nov 22 2026) draws only these rows, under their group heads, in place of
 *  the hosted rows; `title` names the sheet in place of the league. Without them the sheet is today's. */
export function MoreSheet({ leagueName, unreadChat, unreadInbox = 0, onPick, onInvite, onInbox, onClose, extra = [], hide = [], rulesSub, settingsSub, inboxSub, groups, title }: { leagueName: string; unreadChat: boolean; /** Notices that arrived since the inbox was last opened. */ unreadInbox?: number; onPick: (tab: string) => void; onInvite: () => void; onInbox?: () => void; onClose: () => void; extra?: MoreRow[]; hide?: string[]; rulesSub?: string; settingsSub?: string; inboxSub?: string; groups?: MoreGroup[]; title?: string }) {
  const viewMode = useLeagueViewModeContext();
  const rows: Row[] = ([
    ...extra,
    { key: "chat", label: "Chat", sub: unreadChat ? "New messages" : "League chat, message board, side games", icon: MessageSquare, unread: unreadChat },
    { key: "rules", label: "Rules", sub: rulesSub ?? "Key dates, constitution, settings summary", icon: BookOpen },
    { key: "settings", label: "Settings", sub: settingsSub ?? "Your team and league settings", icon: Settings },
    { key: "invite", label: "Invite Friends", sub: "Link and QR code for open teams", icon: UserPlus },
    ...(onInbox ? [{ key: "inbox", label: "Notifications", sub: unreadInbox > 0 ? `${unreadInbox} new` : inboxSub ?? "Trade offers, claims, IL news, recaps", icon: Bell, unread: unreadInbox > 0 }] : []),
    ...(canInstall() ? [{ key: "install", label: "Install the App", sub: `Add ${siteName()} to your home screen`, icon: Download }] : []),
    ...(viewMode?.canToggle && viewMode.mode !== "desktop" ? [{ key: "desktop", label: "Switch to Desktop", sub: "The full desktop layout. Pinch to zoom.", icon: Monitor }] : []),
  ] as Row[]).filter((r) => !hide.includes(r.key));
  if (groups) {
    return (
      <Sheet title={title ?? leagueName} onClose={onClose}>
        <div className="-mx-2 -mt-3 pb-1">
          {groups.map((g) => (
            <div key={g.name} role="group" aria-label={g.name}>
              <div className="px-2 pb-1 pt-3 font-display text-[18px] leading-none text-muted-foreground">{g.name}</div>
              {g.rows.map((r) => (
                <button key={r.key} type="button" onClick={() => { onClose(); onPick(r.key); }}
                  className="flex min-h-[52px] w-full items-center gap-3 border-b border-border/70 px-2 py-1.5 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[18px] leading-none text-secondary dark:text-foreground">{r.label}</span>
                    {r.sub && <span className="mt-[3px] block text-[12px] text-muted-foreground">{r.sub}</span>}
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          ))}
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title={leagueName} onClose={onClose}>
      <div className="-mx-2">
        {rows.map((r) => (
          <button
            key={r.key}
            type="button"
            {...r.intent}
            onClick={() => { onClose(); if (r.key === "invite") onInvite(); else if (r.key === "inbox") onInbox?.(); else if (r.key === "install") void promptInstall(); else if (r.key === "desktop") { viewMode?.setMode("desktop"); window.scrollTo({ top: 0 }); } else onPick(r.key); }}
            className="flex min-h-14 w-full items-center gap-3 border-b border-border/70 px-2 py-2 text-left last:border-b-0"
          >
            <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border text-foreground">
              <r.icon className="h-[18px] w-[18px]" />
              {r.unread && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-primary" aria-label="Unread" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-display text-[18px] leading-none">{r.label}</span>
              {r.sub && <span className={`mt-0.5 block text-[12px] ${r.unread ? "font-semibold text-primary" : "text-muted-foreground"}`}>{r.sub}</span>}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        ))}
      </div>
    </Sheet>
  );
}
