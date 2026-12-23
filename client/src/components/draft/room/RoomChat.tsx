/**
 * Room Chat (draft room overhaul, Nov 1 2026; boards Main.dc.html, YourTurn.dc.html, PhoneChat.dc.html): the live
 * draft room's chat with the draft in it. The feed (lib/mockDraft/roomFeed.ts) merges every made pick with the
 * messages and the room's moments; an All / Chat / Picks switch narrows it. Light mode matches the boards' colors and
 * sizes exactly; dark mode takes the app's tokens.
 *
 * Variants: "rail" is the desktop panel at the bottom of the room's right rail, "drawer" the same panel on the right
 * edge when the rail is not on screen (the Draft Board view), "phone" the full-height view the Chat button opens (or,
 * in a season room, the Chat tab). "dock" is the season room's rail panel: it fills the rail under the
 * My Team and Queue card down to the viewport's bottom edge, its bottom border dropped there, as on the boards.
 * With `herePopover`, "N Here" opens the In the Room list (the season rail has no In the Room card of its own).
 *
 * Reactions (hidden until migration 0117 is applied): a chip toggles your own reaction; the smiley button (desktop)
 * and the one-tap row (phone) react to the outlined item, which is the newest pick until you tap another pick or
 * message. A public room's Quick Chat presets replace the input (the server refuses anything else there).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";
import { RoomTable } from "@/components/draft/InTheRoomCard";
import { TeamBadge } from "@/components/ui/team-badge";
import { X } from "lucide-react";
import { PosChip, POS_CHIP } from "@/components/draft/PosChip";
import { DRAFT_REACTIONS, type ReactionChip } from "@shared/hosted/draftReactions";
import { filterFeed, latestPickTarget, type FeedFilter, type FeedItem, type FeedMessage, type FeedPick, type FeedTarget } from "@/lib/mockDraft/roomFeed";
import type { RoomChatModel } from "./useRoomChat";
import { THIN_SCROLL } from "./roomScroll";

export interface RoomChatHandle { focus: () => void }
export type RoomChatVariant = "rail" | "dock" | "panel" | "drawer" | "phone";

const FILTERS: { key: FeedFilter; label: string }[] = [{ key: "all", label: "All" }, { key: "picks", label: "Picks" }, { key: "chat", label: "Chat" }];
/** The boards' avatar colors, by the team's place in the draft order; FanRanked's own lines are navy. */
const AVATAR = ["bg-[#2D7A22]", "bg-[#0B5E78]", "bg-[#A21E52]", "bg-[#7A5800]", "bg-[#4F3AA8]", "bg-[#A8361A]"];
const avatarClass = (color: number) => (color < 0 ? "bg-[#16264A]" : AVATAR[color % AVATAR.length]);

const INK = "text-[#1A2233] dark:text-foreground";
const MUTED = "text-[#5B6475] dark:text-muted-foreground";
const LINE = "border-[#EEF1F5] dark:border-border";

/** A run note takes the position chip's own ink (POS_CHIP's text classes). */
const posInk = (pos: string) => (POS_CHIP[pos] ?? "").split(" ").filter((c) => /^(dark:)?text-/.test(c)).join(" ") || MUTED;

function noteClass(p: FeedPick): string {
  if (!p.note) return "";
  if (p.note.tone === "mine") return "font-semibold text-[#1F5C17] dark:text-primary";
  if (p.note.tone === "run") return `font-semibold ${posInk(p.position)}`;
  return `font-normal ${MUTED}`;
}

const DIVIDER_INK = { plain: MUTED, navy: "text-[#16264A] dark:text-foreground", green: "text-[#1F5C17] dark:text-primary" } as const;

const sameTarget = (a: FeedTarget | null, b: FeedTarget | null) => !!a && !!b && a.kind === b.kind && a.id === b.id;
const timeText = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** The boards' smiley, drawn inline (never an emoji as an icon). */
function SmileIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 007 0" /><path d="M9 9.5h.01" /><path d="M15 9.5h.01" />
    </svg>
  );
}

export function RoomChat({ chat, variant, onClose, handleRef, herePopover = false, safeBottom = true }: {
  chat: RoomChatModel; variant: RoomChatVariant; onClose?: () => void; handleRef?: MutableRefObject<RoomChatHandle | null>; herePopover?: boolean;
  /** The phone view clears the safe area under its composer; a Chat tab leaves that to the bottom tabs beneath it. */
  safeBottom?: boolean;
}) {
  const phone = variant === "phone";
  const panel = variant === "panel";
  // The club's tag and the player, then the pick, team and position.
  const tagged = panel || phone;
  // The running room's head is the three tabs; a sheet with its own close keeps the title.
  const tabsHead = panel || (phone && !onClose);
  // The rail panels read as seen only once they are scrolled onto the screen; the sheet, drawer and tab always are.
  const observed = variant === "rail" || variant === "dock";
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [chosen, setChosen] = useState<FeedTarget | null>(null);
  const [text, setText] = useState("");
  const [picker, setPicker] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const shown = filterFeed(chat.items, filter);
  const reactable = chat.reactionsReady;
  // What a one-tap reaction lands on: the item you tapped (while it is still in the feed), else the newest pick.
  const chosenLive = reactable && chosen && chat.items.some((it) => it.kind !== "divider" && sameTarget(it.target, chosen)) ? chosen : null;
  const target = chosenLive ?? latestPickTarget(chat.items);

  // Newest at the bottom: follow new lines while the reader is at the bottom, leave them be when scrolled up.
  const lastKey = shown[shown.length - 1]?.key ?? "";
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastKey, shown.length, filter]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };
  // A box that changes height (the docked rail growing as the page scrolls, a phone keyboard) keeps the newest line in
  // view while the reader is at the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Read while in view: the sheet, drawer and tab always are; the rail panels only once they are on the screen.
  const [inView, setInView] = useState(!observed);
  useEffect(() => {
    if (!observed) return;
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") { setInView(true); return; }
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [observed]);
  const seen = chat.seen;
  useEffect(() => { if (inView) seen(); }, [inView, chat.items.length, seen]);

  // The room's Chat button brings the rail panel into view and puts the cursor in it.
  useEffect(() => {
    if (!handleRef) return;
    handleRef.current = {
      focus: () => {
        sectionRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        inputRef.current?.focus({ preventScroll: true });
      },
    };
    return () => { handleRef.current = null; };
  }, [handleRef]);

  // The desktop reaction picker closes on a click outside it or Escape.
  useEffect(() => {
    if (!picker) return;
    const away = (e: MouseEvent) => { if (!pickerRef.current?.contains(e.target as Node)) setPicker(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setPicker(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [picker]);
  // The In the Room list (herePopover) closes the same way, or on a tap outside it.
  const [whoOpen, setWhoOpen] = useState(false);
  const whoRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!whoOpen) return;
    const away = (e: Event) => { if (!whoRef.current?.contains(e.target as Node)) setWhoOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setWhoOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); document.removeEventListener("keydown", esc); };
  }, [whoOpen]);

  const submit = () => {
    const body = text.trim();
    if (!body) return;
    stick.current = true;
    chat.send(body);
    setText("");
  };
  const reactWith = (emoji: string) => { if (target) chat.react(target, emoji); setPicker(false); };
  const choose = (t: FeedTarget | null) => { if (reactable && t) setChosen((c) => (sameTarget(c, t) ? null : t)); };
  const chooseKeys = (t: FeedTarget | null) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(t); } };
  const pickable = (t: FeedTarget | null) => (reactable && t ? { role: "button", tabIndex: 0, "aria-pressed": sameTarget(target, t), onClick: () => choose(t), onKeyDown: chooseKeys(t) } : {});

  const chips = (t: FeedTarget | null, list: ReactionChip[], column: boolean) => {
    if (!reactable || !t || list.length === 0) return null;
    return (
      <span className={`flex flex-none gap-1 ${column ? "flex-col items-end" : "mt-1 flex-wrap"}`}>
        {list.map((c) => (
          <button key={c.emoji} type="button" onClick={(e) => { e.stopPropagation(); chat.react(t, c.emoji); }}
            aria-label={`${c.emoji} ${c.count}${c.mine ? ", yours. Tap to take it back" : ". Tap to add yours"}`} aria-pressed={c.mine}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[12px] font-semibold ${INK} ${c.mine ? "border-primary/50 bg-primary/10" : "border-[#E3E7EE] bg-white dark:border-border dark:bg-background"}`}
            data-testid="room-chat-chip">
            {c.emoji} {c.count}
          </button>
        ))}
      </span>
    );
  };

  const pickRow = (p: FeedPick) => {
    const outlined = sameTarget(target, p.target);
    const surface = p.mine
      ? "border-[#CFE6C4] bg-[#EEF6EA] dark:border-primary/30 dark:bg-primary/10"
      : `bg-[#F7F9FB] dark:bg-muted/40 ${outlined ? "border-[#C9D3E3] dark:border-muted-foreground/40" : "border-transparent"}`;
    return (
      tagged ? (
      <div key={p.key} {...pickable(p.target)} className={`rounded-lg border px-2 py-1.5 ${p.mine ? "border-[#BFE0B3] bg-[#F2F8EF] dark:border-primary/40 dark:bg-primary/10" : "border-[#E2E6EA] bg-white dark:border-border dark:bg-card"}${reactable && p.target ? " cursor-pointer" : ""}`} data-testid="room-chat-pick">
        <div className={`flex items-center gap-1.5 text-[13px] font-semibold leading-[1.25] ${INK}`}>{p.club && <TeamBadge team={p.club} />}<span>{p.player}</span></div>
        <div className={`mt-px text-[11.5px] ${MUTED}`}>{p.label} {p.team} · {p.position}{p.note ? <span className={noteClass(p)} data-testid="room-chat-note"> · {p.note.text}</span> : null}</div>
        {chips(p.target, p.reactions, true)}
      </div>
      ) :
      <div key={p.key} {...pickable(p.target)} className={`flex items-start gap-2.5 rounded-[10px] border px-2.5 py-2 ${surface}${reactable && p.target ? " cursor-pointer" : ""}`} data-testid="room-chat-pick" data-latest={p.latest ? "1" : undefined}>
        <span className={`w-[30px] flex-none pt-0.5 text-[11px] font-bold tabular-nums ${MUTED}`}>{p.label}</span>
        <div className="min-w-0 flex-1">
          <div className={`text-[13px] leading-[1.35] ${INK}`}><strong className="font-bold">{p.team}</strong> took <strong className="font-bold">{p.player}</strong></div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <PosChip pos={p.position} />
            {p.note && <span className={`text-[12px] ${noteClass(p)}`} data-testid="room-chat-note">{p.note.text}</span>}
          </div>
        </div>
        {chips(p.target, p.reactions, true)}
      </div>
    );
  };

  const messageRow = (m: FeedMessage) => {
    const outlined = sameTarget(chosenLive, m.target);
    return (
      <div key={m.key} {...pickable(m.target)} className={`-mx-1.5 flex items-start gap-[9px] rounded-lg px-1.5${outlined ? " ring-1 ring-[#C9D3E3] dark:ring-muted-foreground/40" : ""}${reactable && m.target ? " cursor-pointer" : ""}`} data-testid="room-chat-message">
        <span className={`flex h-7 w-7 flex-none items-center justify-center rounded-full text-[11px] font-bold text-white ${avatarClass(m.color)}`} aria-hidden="true">{m.initials}</span>
        <div className="min-w-0">
          <div className={`text-[12px] ${MUTED}`}><strong className={`font-bold ${INK}`}>{m.name}</strong>{m.team ? ` · ${m.team}` : ""} · {timeText(m.at)}</div>
          <div className={`mt-px whitespace-pre-wrap break-words leading-[1.4] ${phone ? "text-[14px]" : "text-[13px]"} ${INK}`}>{m.text}</div>
          {chips(m.target, m.reactions, false)}
        </div>
      </div>
    );
  };

  const row = (it: FeedItem) => {
    if (it.kind === "pick") return pickRow(it);
    if (it.kind === "message") return messageRow(it);
    return (
      <div key={it.key} className={`flex items-center gap-2 text-[12px] font-bold ${DIVIDER_INK[it.tone]}`} data-testid="room-chat-divider">
        <span className="h-px flex-1 bg-[#E3E7EE] dark:bg-border" /><span className="text-center">{it.text}</span><span className="h-px flex-1 bg-[#E3E7EE] dark:bg-border" />
      </div>
    );
  };

  const empty = filter === "chat" ? "No messages yet. Say hello to the room." : filter === "picks" ? "No picks yet." : "No picks or messages yet.";
  const segment = (on: boolean) => on
    ? "bg-white font-bold text-[#16264A] shadow-[0_1px_2px_rgba(22,38,74,.12)] dark:bg-background dark:text-foreground"
    : "bg-transparent font-semibold text-[#4A5466] dark:text-muted-foreground";
  const presets = chat.quickChat && (
    <div className="flex min-w-0 flex-1 flex-wrap gap-1.5" data-testid="quick-chat">
      {chat.quickChat.map((line) => (
        <button key={line} type="button" onClick={() => { stick.current = true; chat.send(line); }}
          className={`h-8 rounded-full border border-[#E3E7EE] bg-[#F7F9FB] px-3 text-[13px] font-semibold dark:border-border dark:bg-muted ${INK}`}>{line}</button>
      ))}
    </div>
  );
  const input = (
    <label className="block min-w-0 flex-1">
      <span className="sr-only">Message the room</span>
      <input ref={inputRef} type="text" value={text} maxLength={500} placeholder={panel ? "Message" : "Message the Room"}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
        className={`w-full rounded-full border border-[#D5DBE5] bg-white text-[#1A2233] placeholder:text-[#8A93A3] dark:border-border dark:bg-background dark:text-foreground dark:placeholder:text-muted-foreground ${phone ? "h-11 px-4 text-[16px]" : "h-[38px] px-[14px] text-[13px]"}`}
        data-testid="room-chat-input" />
    </label>
  );
  const sendButton = (
    <button type="button" onClick={submit} className={`flex-none rounded-full border-none bg-[#16264A] font-bold text-white dark:bg-secondary dark:text-secondary-foreground ${phone ? "h-11 px-[18px] text-[14px]" : "h-[38px] px-4 text-[13px]"}`} data-testid="room-chat-send">Send</button>
  );

  return (
    <section ref={sectionRef} aria-label="Room chat"
      className={phone || variant === "drawer" || panel
        ? `flex h-full min-h-0 flex-col ${panel ? "bg-[#F7F9FB] dark:bg-background" : "bg-white dark:bg-card"}`
        : variant === "dock"
        // From 960px the rail sits beside the list and the panel takes what the rail has left; under that the rail
        // stacks under the list, so the panel keeps the rail panel's own height.
        ? "flex h-[min(640px,calc(100vh_-_150px))] min-h-[420px] flex-col overflow-hidden rounded-xl border border-[#E3E7EE] bg-white dark:border-border dark:bg-card min-[960px]:h-auto min-[960px]:min-h-[240px] min-[960px]:flex-1 min-[960px]:rounded-b-none min-[960px]:border-b-0"
        : "flex h-[min(640px,calc(100vh_-_150px))] min-h-[420px] flex-col overflow-hidden rounded-xl border border-[#E3E7EE] bg-white dark:border-border dark:bg-card"}
      data-testid={`room-chat-${variant}`}>
      {tabsHead ? (
        <div role="radiogroup" aria-label="Show in chat" className="flex flex-none items-center gap-1 px-2 pb-1.5 pt-2">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" role="radio" aria-checked={filter === f.key} onClick={() => { stick.current = true; setFilter(f.key); }}
              className={`h-[34px] rounded-lg px-2.5 text-[13px] font-bold ${filter === f.key ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`} data-testid={`feed-${f.key}`}>{f.label}</button>
          ))}
        </div>
      ) : (
      /* The board's rail is 372px; in a narrower rail the switch drops to its own row instead of squeezing the title. */
      <div className={`flex flex-none flex-wrap items-center gap-x-2.5 gap-y-2 border-b ${LINE} ${phone ? "px-4 py-2.5" : "px-[14px] pb-2.5 pt-3"}`}>
        <h2 className="m-0 whitespace-nowrap font-display text-[22px] leading-none tracking-[0.4px] text-[#16264A] dark:text-foreground">Room Chat</h2>
        {chat.here != null && (herePopover && chat.teams.length > 0 ? (
          <div ref={whoRef} className="relative">
            <button type="button" onClick={() => setWhoOpen((o) => !o)} aria-expanded={whoOpen} aria-haspopup="dialog"
              aria-label={`${chat.here} of ${chat.teams.length} here. Show who is in the room`}
              className={`flex items-center gap-[5px] whitespace-nowrap rounded-md text-[12px] ${MUTED} hover:text-[#16264A] dark:hover:text-foreground`} data-testid="room-chat-here">
              <span className="h-[7px] w-[7px] rounded-full bg-[#2D7A22] dark:bg-primary" aria-hidden="true" />{chat.here} Here
            </button>
            {whoOpen && (
              <div role="dialog" aria-label="In the Room"
                className="absolute left-0 top-[calc(100%+8px)] z-30 max-h-[260px] w-[min(280px,calc(100vw-32px))] overflow-y-auto rounded-[10px] border border-[#E3E7EE] bg-white p-3 text-[#1A2233] shadow-[0_8px_24px_rgba(22,38,74,.16)] dark:border-border dark:bg-popover dark:text-foreground"
                data-testid="room-chat-who">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[14px] font-bold text-[#16264A] dark:text-foreground">In the Room</span>
                  <span className={`text-[12px] tabular-nums ${MUTED}`}>{chat.here} of {chat.teams.length}</span>
                </div>
                <RoomTable teams={chat.teams} />
              </div>
            )}
          </div>
        ) : (
          <span className={`flex items-center gap-[5px] whitespace-nowrap text-[12px] ${MUTED}`} data-testid="room-chat-here">
            <span className="h-[7px] w-[7px] rounded-full bg-[#2D7A22] dark:bg-primary" aria-hidden="true" />{chat.here} Here
          </span>
        ))}
        <div role="radiogroup" aria-label="Show in chat" className="ml-auto flex gap-0.5 rounded-lg bg-[#EEF1F5] p-[3px] dark:bg-muted">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" role="radio" aria-checked={filter === f.key} onClick={() => { stick.current = true; setFilter(f.key); }}
              className={`rounded-md border-none px-2.5 text-[12px] ${phone ? "h-[30px]" : "h-6"} ${segment(filter === f.key)}`}>{f.label}</button>
          ))}
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close chat" className="-mr-2 flex h-10 w-10 flex-none items-center justify-center rounded-full text-[#16264A] hover:bg-[#EEF1F5] dark:text-foreground dark:hover:bg-muted" data-testid="room-chat-close">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
      )}

      <div className="relative min-h-0 flex-1">
        {/* The three panels' feed fills from the top, like every other list in the room, and keeps to the newest line
            once it overflows; a chat on its own stays anchored to its composer. */}
        <div ref={scrollRef} onScroll={onScroll} role="log" aria-label="Picks and messages" className={`absolute inset-0 overflow-y-auto overscroll-contain${panel ? ` ${THIN_SCROLL}` : ""}`}>
          <div className={`flex min-h-full flex-col ${panel ? "justify-start gap-1.5 px-2.5 py-2" : `justify-end gap-2.5 py-3 ${phone ? "px-4" : "px-[14px]"}`}`}>
            {shown.length === 0 ? <p className={`py-6 text-center text-[12px] ${MUTED}`}>{empty}</p> : shown.map(row)}
          </div>
        </div>
        {/* The fade wears the surface under it: the panel is gray, the dock and the sheet white. */}
        <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 ${panel ? "h-5 bg-gradient-to-b from-[#F7F9FB] to-[#F7F9FB]/0 dark:from-background dark:to-background/0" : "h-10 bg-gradient-to-b from-white to-white/0 dark:from-card dark:to-card/0"}`} />
      </div>

      {phone ? (
        <div className={`flex flex-none flex-col gap-2 border-t ${LINE} px-3 pt-2 ${safeBottom ? "pb-[max(10px,env(safe-area-inset-bottom))]" : "pb-2.5"}`}>
          {reactable && (
            <div aria-label="Quick reactions" className="flex gap-1.5" data-testid="room-chat-reactions">
              {DRAFT_REACTIONS.map((r) => (
                <button key={r.emoji} type="button" aria-label={`React with ${r.label}`} disabled={!target} onClick={() => reactWith(r.emoji)}
                  className="h-8 min-w-[44px] rounded-full border border-[#E3E7EE] bg-[#F7F9FB] px-2.5 text-[16px] disabled:opacity-50 dark:border-border dark:bg-muted">{r.emoji}</button>
              ))}
            </div>
          )}
          {presets ?? <div className="flex items-center gap-2">{input}{sendButton}</div>}
        </div>
      ) : (
        <div className={`flex flex-none items-center gap-2 border-t ${LINE} px-[14px] pb-[14px] pt-2.5`}>
          {presets ?? input}
          {reactable && (
            <div ref={pickerRef} className="relative flex-none">
              <button type="button" aria-label="Add a reaction" aria-expanded={picker} disabled={!target} onClick={() => setPicker((o) => !o)}
                title={target ? "React to the outlined pick or message" : "Reactions open with the first pick"}
                className="flex h-[38px] w-[38px] items-center justify-center rounded-full border border-[#D5DBE5] bg-white text-[#4A5466] disabled:opacity-50 dark:border-border dark:bg-background dark:text-muted-foreground"
                data-testid="room-chat-react">
                <SmileIcon />
              </button>
              {picker && (
                <div role="menu" aria-label="Reactions" className="absolute bottom-[46px] right-0 z-10 flex gap-1 rounded-full border border-[#E3E7EE] bg-white p-1 shadow-lg dark:border-border dark:bg-popover">
                  {DRAFT_REACTIONS.map((r) => (
                    <button key={r.emoji} type="button" role="menuitem" aria-label={`React with ${r.label}`} onClick={() => reactWith(r.emoji)}
                      className="h-8 min-w-[36px] rounded-full px-1.5 text-[16px] hover:bg-[#F7F9FB] dark:hover:bg-muted">{r.emoji}</button>
                  ))}
                </div>
              )}
            </div>
          )}
          {!presets && sendButton}
        </div>
      )}
    </section>
  );
}

/**
 * The chat on its own (the room's Chat button): full screen on a phone, a right-edge drawer on a desktop whose rail
 * is not showing it. Its own component at module level, so a room refetch never remounts it.
 */
export function RoomChatSheet({ chat, phone, onClose }: { chat: RoomChatModel; phone: boolean; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal={phone ? true : undefined} aria-label="Room chat"
      className={phone
        ? "fixed inset-0 z-[60] flex flex-col bg-white pt-[env(safe-area-inset-top)] dark:bg-card"
        : "fixed inset-y-0 right-0 z-[60] flex w-[400px] max-w-full flex-col border-l border-[#E3E7EE] bg-white shadow-2xl dark:border-border dark:bg-card"}
      data-testid={phone ? "room-chat-sheet" : "room-chat-drawer"}>
      <RoomChat chat={chat} variant={phone ? "phone" : "drawer"} onClose={onClose} />
    </div>
  );
}
