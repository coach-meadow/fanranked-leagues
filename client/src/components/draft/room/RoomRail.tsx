/**
 * The season room's rail and phone tabs (draft room overhaul, Nov 1 2026; boards Main.dc.html, YourTurn.dc.html,
 * PhoneTurn.dc.html and PhoneChat.dc.html). Light mode takes the boards' colors and sizes exactly; dark mode the app's
 * tokens. Display only: DraftRoom hands in the seats, needs, queue rows and its own Draft button and drag handlers.
 *
 * - RailCard + RailTabBar: the rail's top card, "My Team" | "Queue N" (| "Categories" where the room has a Category
 *   Meter, room/LeagueCategoryMeter.tsx) with a note on the right.
 * - MyTeamSlots: the lineup as a two-column slot grid and the Biggest Needs line (a finished draft's rail); TeamTabs +
 *   SeatRows the running room's lineup, any team's, seat by seat; MyTeamPicks the plain list a league with no roster slots
 *   keeps.
 * - QueueList + QueueSwitches: numbered queue rows (the club's tag and Draft; the name opens his card; arrows reorder) and
 *   the auto-pick, auto-draft and instant-pick switches.
 * - WatchingNote: a spectator (no team) sees this in place of an empty My Team and Queue.
 * - RoomPhoneTabs: the phone's fixed bottom bar, Players, Board, My Team, Queue and Chat, standing on the sticky footer ad.
 */
import type { ComponentType, ReactNode, Ref } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { shortName } from "@/components/draft/room/shortName";
import { PosTintChip } from "@/components/draft/PosChip";
import type { PoolPlayer } from "@shared/mockDraft/types";
import { TeamBadge } from "@/components/ui/team-badge";
import type { SlotCell, SlotRow } from "./railTabs";
import { PlayerNameButton } from "./PlayerNameButton";
import { boardName } from "./leagueBoardView";

const INK = "text-[#1A2233] dark:text-foreground";
const MUTED = "text-[#5B6475] dark:text-muted-foreground";
const NAVY = "text-[#16264A] dark:text-foreground";
const LINE = "border-[#EEF1F5] dark:border-border";

/** "cats": the Category Meter (room/LeagueCategoryMeter.tsx), where Pick Impact reads a category league. */
export type RailTab = "team" | "queue" | "cats";

/** Names longer than this read "V. Guerrero Jr." (the room's shortName) in the grid's half-width cell, never cut. */
export const SLOT_NAME_CHARS = 16;
const slotName = (name: string) => (name.length <= SLOT_NAME_CHARS ? name : shortName(name));

/** The rail's white card (boards: 12px radius, #E3E7EE border, 12px 14px padding). In the desktop rail it gives way to
 *  the chat past 60% of the rail's height, its body scrolling inside it (a full 23-seat lineup). */
export function RailCard({ children, testId, tight = false, className = "" }: { children: ReactNode; testId: string; tight?: boolean; className?: string }) {
  return (
    <section className={`flex min-h-0 flex-none flex-col rounded-xl border border-[#E3E7EE] bg-white px-[14px] pt-3 dark:border-border dark:bg-card ${tight ? "pb-3" : "pb-[14px]"} ${className}`} data-testid={testId}>
      {children}
    </section>
  );
}

/** "My Team" | "Queue 3" (| "Categories" with `cats`): 14px, the open tab navy and bold over a 2px green line; the note
 *  sits on the right. */
export function RailTabBar({ tab, onTab, queueCount, note, cats = false }: { tab: RailTab; onTab: (t: RailTab) => void; queueCount: number; note: ReactNode; cats?: boolean }) {
  const tabs: { key: RailTab; label: string }[] = [
    { key: "team", label: "My Team" }, { key: "queue", label: queueCount > 0 ? `Queue ${queueCount}` : "Queue" },
    ...(cats ? [{ key: "cats" as const, label: "Categories" }] : []),
  ];
  return (
    <div role="tablist" aria-label={cats ? "My team, queue and categories" : "My team and queue"} className={`flex flex-none items-center gap-[18px] border-b ${LINE} ${tab === "queue" ? "mb-1" : "mb-2.5"}`}>
      {tabs.map((t) => {
        const on = tab === t.key;
        return (
          <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => onTab(t.key)}
            className={`whitespace-nowrap border-b-2 bg-transparent px-0 pb-2 text-[14px] ${on ? `border-[#2D7A22] font-bold ${NAVY} dark:border-primary` : `border-transparent font-semibold ${MUTED}`}`}
            data-testid={`rail-tab-${t.key}`}>
            {t.label}
          </button>
        );
      })}
      <span className={`ml-auto pb-2 text-right text-[12px] ${MUTED}`} data-testid="rail-tab-note">{note}</span>
    </div>
  );
}

/** My Team | Categories over the lineup (Option B), with the note on the right; `dense` in the desktop's rail. */
export function TeamTabs({ tab, onTab, note, cats, dense = false }: { tab: RailTab; onTab: (t: RailTab) => void; note: ReactNode; cats: boolean; dense?: boolean }) {
  const tabs: { key: RailTab; label: string }[] = [{ key: "team", label: "My Team" }, ...(cats ? [{ key: "cats" as const, label: "Categories" }] : [])];
  return (
    <div role="tablist" aria-label="My team and categories" className={`flex flex-none items-center gap-1 ${dense ? "px-[7px] pb-[5px] pt-[7px]" : "px-2.5 pb-1.5 pt-2"}`}>
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => onTab(t.key)}
          className={`whitespace-nowrap rounded-lg font-bold ${dense ? "h-8 px-2 text-[12.5px]" : "h-10 px-3 text-[13px]"} ${tab === t.key ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`} data-testid={`rail-tab-${t.key}`}>{t.label}</button>
      ))}
      <span className={`ml-auto whitespace-nowrap pr-1 text-right text-[12px] ${MUTED}`} data-testid="rail-tab-note">{note}</span>
    </div>
  );
}

/** Moving a player between seats in your own My Team: the room hands in who is picked up, which
 *  seats take him, and what a tap does.
 */
export interface SeatMove { movingId: string | null; canTake: (row: SlotRow) => boolean; onRow: (row: SlotRow) => void }

/** The lineup: one line per seat, the club's tag and the name, "Empty" for an open seat. `dense` in the desktop's rail.
 *  With `move`, a tap on a player picks him up (green), the seats he can take tint green, and a tap on one moves him. */
export function SeatRows({ rows, dense = false, pickOf, move }: { rows: readonly SlotRow[]; dense?: boolean; /** Where he was taken: "2 (19)", the round then the overall pick; absent, nothing. */ pickOf?: (playerId: string) => string | null; move?: SeatMove }) {
  return (
    <div data-testid="seat-rows">
      {rows.map((r) => {
        const picked = !!move?.movingId && r.player?.id === move.movingId;
        const target = !!move?.movingId && !picked && move.canTake(r);
        const tappable = !!move && (!!r.player || target);
        const tone = picked ? "bg-[#E7F4E4] ring-1 ring-inset ring-[#2D7A22] dark:bg-primary/15 dark:ring-primary" : target ? "bg-[#F3FAF1] dark:bg-primary/5" : "";
        const body = (
          <>
            <b className={`w-[34px] flex-none font-display text-[15px] font-normal leading-none tracking-[0.3px] ${target ? "text-[#2D7A22] dark:text-primary" : MUTED}`}>{r.slot}</b>
            {r.player
              ? <>
                <span className={`whitespace-nowrap font-semibold ${INK}`}>{r.player.name}</span>{r.player.team && <TeamBadge team={r.player.team} />}
                {pickOf && <span className={`ml-auto whitespace-nowrap text-[11.5px] tabular-nums ${MUTED}`} data-testid={`slot-pick-${r.key}`}>{pickOf(r.player.id)}</span>}
              </>
              : <span className="text-[#7C899B] dark:text-muted-foreground">Empty</span>}
          </>
        );
        const cls = `flex items-center gap-1.5 border-t border-[#F1F3F6] px-[11px] dark:border-border ${dense ? "min-h-[29px] text-[12.5px]" : "min-h-10 text-[14px]"}${tappable ? ` w-full text-left ${tone}` : tone ? ` ${tone}` : ""}`;
        return tappable
          ? <button key={r.key} type="button" className={cls} onClick={() => move!.onRow(r)} aria-pressed={picked} data-testid={`slot-row-${r.key}`} data-move={picked ? "picked" : target ? "target" : undefined}>{body}</button>
          : <div key={r.key} className={cls} data-testid={`slot-row-${r.key}`}>{body}</div>;
      })}
    </div>
  );
}

/** "Needs 1B, OF, SP" (the Queue tab's note); nothing when every starting slot is filled. */
export function NeedsNote({ needs }: { needs: readonly string[] }) {
  if (!needs.length) return null;
  return <>Needs <strong className={`font-semibold ${INK}`}>{needs.join(", ")}</strong></>;
}

/** My Team: the lineup seat by seat in two columns, then the Biggest Needs line (and the strategy read once it has one). */
export function MyTeamSlots({ cells, needs, strategy }: { cells: readonly SlotCell[]; needs: readonly string[]; strategy: string | null }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1" data-testid="my-team-slots">
        {cells.map((c) => (
          <div key={c.key} className="flex h-[26px] min-w-0 items-center gap-2" data-testid={`slot-cell-${c.slot}`}>
            <span className="w-[34px] flex-none rounded-[5px] bg-[#EEF1F5] py-[3px] text-center text-[11px] font-bold leading-[1.15] text-[#4A5466] dark:bg-muted dark:text-muted-foreground">{c.slot}</span>
            {c.kind === "player"
              ? <span className={`whitespace-nowrap text-[13px] font-semibold ${INK}`} title={c.player.name}>{slotName(c.player.name)}</span>
              : <span className="whitespace-nowrap text-[13px] font-normal text-[#8A93A3] dark:text-muted-foreground">{c.text}</span>}
          </div>
        ))}
      </div>
      <div className={`mt-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t ${LINE} pt-2.5 text-[12px] ${MUTED}`} data-testid="biggest-needs">
        {needs.length
          ? <span>Biggest Needs <strong className={`font-semibold ${INK}`}>{needs.join(", ")}</strong></span>
          : <span>Every starting slot is filled.</span>}
        {strategy && <span data-testid="strategy-line">{strategy}</span>}
      </div>
    </>
  );
}

/** A league with no roster slots (every player scores): the team in pick order. */
export function MyTeamPicks({ players }: { players: readonly PoolPlayer[] }) {
  if (!players.length) return <p className={`text-[13px] ${MUTED}`} data-testid="my-team-picks">Your picks land here. Every player you draft scores.</p>;
  return (
    <ol className="space-y-1" data-testid="my-team-picks">
      {players.map((p, i) => (
        <li key={p.id} className="flex h-[26px] items-center gap-2 text-[13px]">
          <span className={`w-4 flex-none text-[12px] tabular-nums ${MUTED}`}>{i + 1}</span>
          <PosTintChip pos={p.position} size="sm" />
          <span className={`whitespace-nowrap font-semibold ${INK}`}>{p.name}</span>
          {p.team && <span className={`ml-auto flex-none text-[12px] ${MUTED}`}>{p.team}</span>}
        </li>
      ))}
    </ol>
  );
}

/** `name` is what the row prints ("R. Anthony"); `fullName` what its buttons say to a screen reader. */
export interface QueueRow { id: string; name: string; fullName: string; position: string; gone: boolean; line: string | null; /** His club, for the phone's tag. */ team: string | null; /** Where a player no MLB club holds plays, as the server sends it; the tag prints it in place of the team. */ club?: string | null; /** The phone's line beside the tag: "SP · $27.4". */ phoneLine: string }

/** The desktop queue's sizes: the arrows, then the rank in Bebas Neue,
 *  then the player as the board strip's cards read him (first name small over the last, one line each, then his position
 *  and club), then Draft and an X the same size beside it.
 */
const DESKTOP_QUEUE = {
  row: "items-center gap-1.5 border-t border-[#EEF1F4] px-[9px] py-1.5",
  arrows: "w-5 flex-none flex-col items-center gap-0.5",
  arrow: "flex h-[15px] w-5 items-center justify-center rounded bg-[#EEF1F4] text-[#16264A] hover:bg-[#DDE3E9] disabled:cursor-default disabled:opacity-40 dark:bg-muted dark:text-foreground",
  arrowIcon: "h-2.5 w-2.5",
  rank: "w-[22px] flex-none text-center font-display text-[24px]",
  first: "text-[10.5px]",
  last: "text-[13px]",
  remove: "h-[30px] w-[30px] flex-none items-center justify-center rounded-[7px] border border-[#D5DBE5] bg-white text-[#5B6475] no-underline hover:border-destructive hover:text-destructive dark:border-border dark:bg-card dark:text-muted-foreground",
  removeIcon: "h-3.5 w-3.5",
};
/** The phone's: the same row larger. The arrows stack in one 36px column, each 30px tall, so a tap
 *  anywhere in its half moves the row; the X is Draft's 44px height.
 */
const PHONE_QUEUE: typeof DESKTOP_QUEUE = {
  row: "min-h-[68px] items-center gap-2 border-t border-[#EEF1F4] px-2.5 py-1",
  arrows: "flex-none flex-col gap-0.5",
  arrow: "flex h-[30px] w-9 items-center justify-center rounded-md bg-[#EEF1F4] text-[#16264A] disabled:opacity-40 dark:bg-muted dark:text-foreground",
  arrowIcon: "h-4 w-4",
  rank: "w-6 flex-none text-center font-display text-[28px]",
  first: "text-[11.5px]",
  last: "text-[15px]",
  remove: "h-11 w-11 flex-none items-center justify-center rounded-lg border border-[#D5DBE5] bg-white text-[#5B6475] no-underline dark:border-border dark:bg-card dark:text-muted-foreground",
  removeIcon: "h-4 w-4",
};

/** Queue rows (YourTurn board): number, position, name, a short stat line and Draft on your turn; a 44px row. On a
 *  phone (Option B) the full name over the club's tag, then Move Up, Remove and Draft, every control a 44px target. */
export function QueueList({ rows, listRef, draftButton, onRemove, empty, phone = false, onOpen, onMoveUp, onMoveDown }: {
  rows: readonly QueueRow[];
  listRef: Ref<HTMLDivElement>;
  /** The room's Draft button for a player (gray while you wait, null for a spectator or once the draft is done). */
  draftButton: (id: string) => ReactNode;
  onRemove: (id: string) => void;
  empty: string;
  phone?: boolean;
  /** A tap on a name opens his card (room/RoomPlayerCard.tsx); absent, the name is plain text. */
  onOpen?: (id: string) => void;
  /** Move Up and Move Down: a row's place in the list. */
  onMoveUp?: (index: number) => void;
  onMoveDown?: (index: number) => void;
}) {
  if (!rows.length) return <p className={`py-2 text-[13px] ${MUTED} ${phone ? "px-3" : "px-[11px]"}`} data-testid="queue-empty">{empty}</p>;
  const look = phone ? PHONE_QUEUE : DESKTOP_QUEUE;
  return (
    <div ref={listRef} data-testid="queue-list">
      {rows.map((r, i) => {
        const { first, last } = boardName(r.fullName);
        const name = (
          <span className="block">
            {first && <span className={`block whitespace-nowrap ${look.first} font-normal leading-[1.1] ${MUTED}`}>{first}</span>}
            <span className={`block whitespace-nowrap ${look.last} font-bold leading-[1.15] ${INK}`}>{last}</span>
          </span>
        );
        return (
          <div key={r.id} data-queue-row className={`flex ${look.row} dark:border-border${r.gone ? " text-destructive line-through" : ""}`} data-testid={`queue-row-${r.id}`}>
            <div className={`flex ${look.arrows}`}>
              <button type="button" onClick={() => onMoveUp?.(i)} disabled={i === 0} aria-label={`Move ${r.fullName} up`} className={look.arrow} data-testid={`queue-up-${r.id}`}><ChevronUp className={look.arrowIcon} strokeWidth={3} aria-hidden /></button>
              <button type="button" onClick={() => onMoveDown?.(i)} disabled={i === rows.length - 1} aria-label={`Move ${r.fullName} down`} className={look.arrow} data-testid={`queue-down-${r.id}`}><ChevronDown className={look.arrowIcon} strokeWidth={3} aria-hidden /></button>
            </div>
            <span className={`${look.rank} leading-none ${NAVY}`} data-testid={`queue-rank-${r.id}`}>{i + 1}</span>
            <div className="min-w-0 flex-1">
              {onOpen && !r.gone ? <PlayerNameButton name={name} onOpen={() => onOpen(r.id)} testId={`queue-name-${r.id}`} className="block text-left" /> : name}
              <div className={`mt-px flex items-center gap-1.5 text-[11.5px] ${MUTED}`} data-testid={`queue-line-${r.id}`}>{r.team && <TeamBadge team={r.team} club={r.club} />}<span>{phone ? r.phoneLine : r.position}</span></div>
            </div>
            {r.gone
              ? <span className="rounded bg-destructive/15 px-1 text-[10px] font-bold text-destructive no-underline" data-testid={`gone-${r.id}`}>Gone</span>
              : draftButton(r.id)}
            <button type="button" onClick={() => onRemove(r.id)} aria-label={`Remove ${r.fullName} from queue`} className={`flex ${look.remove}`} data-testid={`queue-remove-${r.id}`}><X className={look.removeIcon} strokeWidth={2.5} aria-hidden /></button>
          </div>
        );
      })}
    </div>
  );
}

export interface QueueSwitch { on: boolean; onChange: (on: boolean) => void }

/** The queue's switches: auto-pick from the queue at 0:00 (the board's line), then auto-draft and instant pick. A phone's
 *  labels are 44px targets already, so they stack without the gap. */
export function QueueSwitches({ autopick, autoDraft, instant, phone = false }: { autopick: QueueSwitch | null; autoDraft: QueueSwitch | null; instant: QueueSwitch | null; phone?: boolean }) {
  const row = (s: QueueSwitch, label: string, testId: string) => (
    <label className={`flex cursor-pointer items-center justify-between gap-2 border-t border-[#EEF1F4] font-medium leading-snug dark:border-border ${phone ? "min-h-11 px-3 text-[14px]" : "min-h-[34px] px-[11px] text-[12.5px]"} ${INK}`}>
      <span>{label}</span>
      <input type="checkbox" checked={s.on} onChange={(e) => s.onChange(e.target.checked)} className="peer sr-only" data-testid={testId} />
      <span aria-hidden className="relative h-[18px] w-8 flex-none rounded-[9px] bg-[#C5CDD6] after:absolute after:left-0.5 after:top-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-white peer-checked:bg-[#2D7A22] peer-checked:after:left-4 peer-focus-visible:ring-2 peer-focus-visible:ring-primary dark:peer-checked:bg-primary" />
    </label>
  );
  return (
    <>
      {autopick && row(autopick, "Auto-Pick From My Queue", "toggle-auto-queue")}
      {autoDraft && row(autoDraft, "Auto-Draft My Picks", "toggle-auto-draft")}
      {instant && row(instant, "Pick From My Queue When I'm Up", "toggle-instant-pick")}
    </>
  );
}

/** A spectator (no team in the draft): one note where My Team and the Queue would be. */
export function WatchingNote() {
  return (
    <RailCard testId="rail-watching" tight>
      <h2 className={`m-0 text-[14px] font-bold ${NAVY}`}>Watching</h2>
      <p className={`mt-1 text-[13px] leading-snug ${MUTED}`}>You don't have a team in this draft. Every pick shows on the board and in Room Chat.</p>
    </RailCard>
  );
}

export type PhoneRoomTab = "players" | "board" | "team" | "queue" | "chat" | "tools";

const TAB_LABEL: Record<PhoneRoomTab, string> = { players: "Players", board: "Board", team: "My Team", queue: "Queue", chat: "Chat", tools: "Tools" };
/** The room's four tabs, in the app's order. A finished draft has no queue, so its Draft Board takes that place. */
const APP_TABS: PhoneRoomTab[] = ["players", "queue", "team", "chat"];
const DONE_TABS: PhoneRoomTab[] = ["players", "board", "team", "chat"];

/** The phone's bottom tabs, as the iPhone app draws them: fixed, 58px, four words in the titling
 *  face, the open tab on a pale green pill, the Queue's count and Chat's unread beside their words. The board lives in
 *  the header's strip, so it has no tab until the draft is over (`done`).
 */
export function RoomPhoneTabs({ tab, onTab, queueCount, unread, done = false, last = "chat" }: { tab: PhoneRoomTab; onTab: (t: PhoneRoomTab) => void; queueCount: number; unread: number; /** The draft is over. */ done?: boolean; /** The fourth tab: Chat, or the Mock Draft Machine's Tools (it has no chat). */ last?: "chat" | "tools" }) {
  const tabs = (done ? DONE_TABS : APP_TABS).map((k) => (k === "chat" ? last : k));
  const shown: PhoneRoomTab = tabs.includes(tab) ? tab : "players";
  return (
    <nav aria-label="Room sections" className="fixed inset-x-0 bottom-[var(--fr-ad-footer-h,0px)] z-40 border-t border-[#E2E6EA] bg-white pb-[env(safe-area-inset-bottom)] dark:border-border dark:bg-card" data-testid="room-phone-tabs">
      <div className="mx-auto grid h-[58px] max-w-md grid-cols-4 items-center gap-1 px-2">
        {tabs.map((k) => {
          const on = shown === k;
          // The open Chat tab is read (Room Chat marks it seen), so its badge never flashes there.
          const badge = k === "queue" ? queueCount : k === "chat" && !on ? unread : 0;
          return (
            <button key={k} type="button" aria-current={on ? "page" : undefined} onClick={() => onTab(k)}
              aria-label={badge > 0 ? `${TAB_LABEL[k]}, ${badge}${k === "chat" ? " unread" : ""}` : undefined}
              className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border-none p-0 font-display text-[19px] leading-none ${on ? "bg-[#E3F0DD] text-[#1F5C17] dark:bg-primary/15 dark:text-primary" : "bg-transparent text-[#16264A] dark:text-foreground"}`}
              data-testid={`room-tab-${k}`}>
              <span className="pt-0.5" data-testid={`room-tab-label-${k}`}>{TAB_LABEL[k]}</span>
              {badge > 0 && <span className="rounded-full bg-[#2D7A22] px-[7px] font-sans text-[11px] font-bold leading-[18px] tabular-nums text-white dark:bg-primary dark:text-primary-foreground" data-testid={`room-tab-badge-${k}`}>{badge}</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** One tab of a phone's bottom bar. */
export interface PhoneTab<T extends string> {
  key: T;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number | string }>;
  /** The count on the icon; none at zero. */
  badge?: number;
  /** What the count is, read out after it ("Chat, 2 unread"). */
  badgeWord?: string;
}

/**
 * The bar itself, five tabs across: the league draft room's (RoomPhoneTabs) and the DraftMachine's. It has no state of its own, so a caller may
 * call it as a function. `testId` is the bar's test id and `tabTestId` the start of each tab's.
 */
export function PhoneTabBar<T extends string>({ label, tabs, tab, onTab, testId, tabTestId }: {
  label: string; tabs: readonly PhoneTab<T>[]; tab: T; onTab: (t: T) => void; testId: string; tabTestId: string;
}) {
  return (
    <nav aria-label={label} className="fixed inset-x-0 bottom-[var(--fr-ad-footer-h,0px)] z-40 border-t border-[#E2E6EA] bg-white pb-[env(safe-area-inset-bottom)] dark:border-border dark:bg-card" data-testid={testId}>
      <div className="mx-auto grid h-[58px] max-w-md grid-cols-5">
        {tabs.map((t) => {
          const k = t.key;
          const on = tab === k;
          const badge = t.badge ?? 0;
          const Icon = t.icon;
          return (
            <button key={k} type="button" aria-current={on ? "page" : undefined} onClick={() => onTab(k)}
              aria-label={badge > 0 ? `${t.label}, ${badge}${t.badgeWord ? ` ${t.badgeWord}` : ""}` : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 border-none bg-transparent p-0 text-[11.5px] leading-[14px] ${on ? "font-bold text-[#1F5C17] shadow-[inset_0_3px_0_#2D7A22] dark:text-primary dark:shadow-[inset_0_3px_0_hsl(var(--primary))]" : "font-semibold text-[#55657F] dark:text-muted-foreground"}`}
              data-testid={`${tabTestId}-${k}`}>
              <span className="relative">
                <Icon className="h-[22px] w-[22px]" strokeWidth={1.7} />
                {badge > 0 && (
                  <span className="absolute -right-3 -top-1.5 rounded-full bg-[#2D7A22] px-[5px] text-[10px] font-bold leading-[15px] tabular-nums text-white dark:bg-primary dark:text-primary-foreground" data-testid={`${tabTestId}-badge-${k}`}>{badge}</span>
                )}
              </span>
              <span data-testid={`${tabTestId}-label-${k}`}>{t.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
