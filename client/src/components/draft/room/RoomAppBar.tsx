/**
 * The live room's app bar, for full-season league rooms: one 52px row, edge to edge. Back to the
 * league, the room's title, the draft's state as one pill, where the draft is, then who is in the room (a button over the
 * same presence query as the In the Room card), the sound switch, the turn alerts bell and the room's actions (the
 * Commissioner menu, or the export link). A finished draft keeps Chat beside them. While a draft runs a phone has no app
 * bar (its status strip carries the room's menu); the recap keeps the one-row phone bar.
 */
import { RefreshCw } from "lucide-react";
import { memo, type ReactNode } from "react";
import { Link } from "wouter";
import { RoomTable, usePresence, type RoomTeam } from "@/components/draft/InTheRoomCard";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const NAVY = "text-[#16264A] dark:text-foreground";
const MUTED = "text-[#5B6475] dark:text-muted-foreground";
/** The boards' 36px outline control, shared by the sound switch and the Chat button. */
export const APP_BAR_BUTTON = "inline-flex h-[34px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#D5DBE5] bg-white text-[14px] font-semibold text-[#1A2233] hover:bg-[#F4F6F9] dark:border-border dark:bg-background dark:text-foreground dark:hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-[#16264A] focus-visible:ring-offset-1 dark:focus-visible:ring-foreground";

export type AppBarTone = "live" | "paused" | "muted";
const PILL: Record<AppBarTone, string> = {
  live: "bg-[#E8F3E3] text-[#1F5C17] dark:bg-primary/15 dark:text-primary",
  paused: "bg-[#FFF1D1] text-[#7A5200] dark:bg-amber-500/15 dark:text-amber-400",
  muted: "bg-[#EEF1F5] text-[#4A5466] dark:bg-muted dark:text-muted-foreground",
};

const ChevronLeft = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
);

export function SoundButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-pressed={on} aria-label={on ? "Sound on" : "Sound off"}
      title={on ? "Sound on: a click when you are on the clock" : "Sound off"} className={`${APP_BAR_BUTTON} w-[34px]`} data-testid="button-sound">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M11 5L6 9H3v6h3l5 4z" />
        {on ? <><path d="M15.5 8.5a5 5 0 010 7" /><path d="M18.5 5.5a9 9 0 010 13" /></> : <><path d="M16 9l5 6" /><path d="M21 9l-5 6" /></>}
      </svg>
    </button>
  );
}

export interface RoomAppBarProps {
  phone: boolean;
  /** The league page, or null when the draft has no league. */
  backHref: string | null;
  title: string;
  pill: { label: string; tone: AppBarTone };
  /** The admin's view pill, when an admin is looking in. */
  badge?: ReactNode;
  /** The hosted draft, for who is in the room; null for a room with no one else in it (the Mock Draft Machine). */
  draftId: string | null;
  /** The back link's word; "League" by default. */
  backLabel?: string;
  /** Pause or Resume and the Commissioner menu, or the classic room and export links. */
  actions: ReactNode;
  sound: { on: boolean; onToggle: () => void };
  /** The turn alerts bell (room/TurnAlertsMenu.tsx), beside the sound switch; on a phone, before the actions. */
  alerts?: ReactNode;
  /** Chat (a finished draft: the running room docks its feed). */
  chat: ReactNode;
  /** Where the draft is: "Round 2 of 18 · Pick #16 of 216". */
  note?: string | null;
}

/** "10 of 12 in the Room": the button that shows who. Its own 15 s poll. */
const HereButton = memo(function HereButton({ draftId }: { draftId: string }) {
  const teams = usePresence(draftId, true);
  if (teams.length === 0) return null;
  const auto = teams.filter((t) => t.autoPick).length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={`${APP_BAR_BUTTON} h-[34px] px-3 text-[13px]`} data-testid="app-bar-here">{teams.filter((t) => t.present).length} of {teams.length} in the Room{auto > 0 && <span className="ml-2 inline-flex items-center gap-1 border-l border-current/20 pl-2 text-primary" data-testid="app-bar-here-auto"><RefreshCw size={12} strokeWidth={2.75} aria-label="On Auto-Pick" />{auto}</span>}</button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[286px] p-3" data-testid="app-bar-here-list">
        <div className={`font-display text-[19px] leading-none ${NAVY}`}>In the Room</div>
        <RoomTable teams={teams} />
      </PopoverContent>
    </Popover>
  );
});

export function RoomAppBar({ phone, backHref, backLabel = "League", title, pill, badge, draftId, actions, sound, alerts = null, chat, note = null }: RoomAppBarProps) {
  if (phone) {
    return (
      <header className="flex min-h-[52px] items-center gap-2 border-b border-[#E3E7EE] bg-white py-1 pl-1 pr-2 dark:border-border dark:bg-card" data-testid="room-app-bar">
        {backHref && (
          <Link href={backHref} aria-label={`Back to ${backLabel.toLowerCase()}`} className="flex h-11 w-11 shrink-0 items-center justify-center text-[#1A2233] dark:text-foreground"><ChevronLeft size={20} /></Link>
        )}
        <h1 className={`m-0 min-w-0 flex-1 font-display text-[22px] font-normal leading-none tracking-[0.4px] ${NAVY} ${backHref ? "" : "pl-3"}`} data-testid="room-title">{title}</h1>
        {chat}
        {alerts}
        {actions}
      </header>
    );
  }
  return (
    <header className="flex h-[52px] flex-none items-center gap-3 border-b border-[#E2E6EA] bg-white px-4 dark:border-border dark:bg-card" data-testid="room-app-bar">
      {backHref && (
        <Link href={backHref} className={`flex h-[34px] flex-none items-center gap-0.5 whitespace-nowrap pr-1.5 text-[13px] font-semibold no-underline hover:text-[#1A2233] dark:hover:text-foreground ${MUTED}`}><ChevronLeft size={16} />{backLabel}</Link>
      )}
      <h1 className={`m-0 whitespace-nowrap font-display text-[24px] font-normal leading-none ${NAVY}`} data-testid="room-title">{title}</h1>
      <span className={`inline-flex h-6 items-center whitespace-nowrap rounded-xl px-[9px] text-[12px] font-semibold ${PILL[pill.tone]}`} data-testid="room-pill">{pill.label}</span>
      {badge}
      {note && <span className={`whitespace-nowrap text-[12.5px] ${MUTED}`} data-testid="room-note">{note}</span>}
      <span className="flex-1" />
      {draftId && <HereButton draftId={draftId} />}
      <SoundButton on={sound.on} onToggle={sound.onToggle} />
      {alerts}
      {actions}
      {chat}
    </header>
  );
}
