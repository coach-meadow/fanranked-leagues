/**
 * The commissioner's draft tools (WP4 4.6), one component for every room. The Commissioner menu (draft room overhaul,
 * Nov 1 2026, boards Main and PhoneCommish): the draft-state action (Start Now, Pause or Resume) stays one visible
 * button on desktop beside a navy "Commissioner" dropdown; on the phone one icon opens the same menu as a bottom
 * sheet, with Set Clock beside Pause or Resume (Set Clock heads the desktop dropdown). The menu holds every other
 * tool in the board's groups (commishMenu.ts decides which ones a draft offers):
 * undo and force pick, seat swaps, the automated draft, draft settings, pick trades (from a pick on the room's Board) and
 * the order tools (the classic room's Board tab, or the live room's Draft Order sheet, draft room overhaul #12), offline
 * results, the TV board, the CSV export, and Finish Draft Now. The Classic Room row left with the classic snake room
 * (draft room overhaul #14, Nov 2 2026).
 * Undo, Finish and Start ask first, inside the menu. Also here: the board export (DraftCsvButton) and the grades
 * panel (DraftGrades).
 */
import { useEffect, useId, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { errMsg } from "@/lib/errMsg";
import { downloadAuthed } from "@/lib/downloadFile";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePresence } from "@/components/draft/InTheRoomCard";
import { BigButton, fmtMoney } from "./AppShell";
import { Sheet, Field, useSheetChrome } from "./Sheet";
import { SeatSwapSheet, AutoDraftSheet, AutoDraftTeamsSheet, DraftSettingsSheet, SetClockSheet, DraftOrderSheet, LotterySheet, OwedPicksSheet } from "./DraftRoomTools";
import { useDraftTvLink } from "./DraftTvButton";
import { DraftRoomSettingsCard } from "./DraftRoomSettingsCard";
import { startDraftQuestion } from "./ScheduleDraft";
import { commishMenu, commishStatusLine, finishedDraftUndoProblem, type CommishItem, type CommishKey, type CommishMenu as MenuModel } from "@shared/hosted/commishMenu";
import { pickLabel } from "@shared/hosted/pickLabel";
import { draftOptionsOf, openSeatCounts, undoTargetOf } from "@shared/hosted/draftMath";
import { isSeasonKind } from "@shared/hosted/funRules";
import { offlineCheckLine } from "@shared/hosted/offlineDraft";
import { overallLabel } from "@shared/mockDraft/trades";
import type { useDraftRoom } from "./FunDraftRoom";

type Room = ReturnType<typeof useDraftRoom>;
type Ask = "start" | "undo" | "finish";

// The boards' light palette (navy #16264A, muted #5B6475, lines #E3E7EE, red #A3261B on #FFF5F4), with the site's
// tokens as the dark-mode equivalent. Red text lifts to red-400 on dark: the destructive token reads under 4.5:1 there.
const NAVY_TEXT = "text-[#16264A] dark:text-foreground";
const INK = "text-[#1A2233] dark:text-foreground";
const MUTED = "text-[#5B6475] dark:text-muted-foreground";
const RED_TEXT = "text-[#A3261B] dark:text-red-400";
const FOCUS_RING = "focus:outline-none focus-visible:ring-2 focus-visible:ring-[#16264A] focus-visible:ring-offset-1 dark:focus-visible:ring-foreground";
const NAVY_BTN = `border border-[#16264A] bg-[#16264A] text-white hover:bg-[#0F1B36] dark:border-secondary dark:bg-secondary dark:text-secondary-foreground dark:hover:bg-secondary/90 ${FOCUS_RING}`;
const OUTLINE_BTN = `border border-[#D5DBE5] bg-white text-[#1A2233] hover:bg-[#F4F6F9] dark:border-border dark:bg-background dark:text-foreground dark:hover:bg-muted ${FOCUS_RING}`;
const GREEN_BTN = `border border-[#2D7A22] bg-[#2D7A22] text-white hover:bg-[#1F5C17] dark:border-primary dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary/90 ${FOCUS_RING}`;
const RED_SOFT_BTN = `border border-[#F3C4BE] bg-[#FFF5F4] hover:bg-[#FDE9E6] dark:border-destructive/40 dark:bg-destructive/10 dark:hover:bg-destructive/20 ${RED_TEXT} ${FOCUS_RING}`;
const RED_BTN = `border border-[#A3261B] bg-[#A3261B] text-white hover:bg-[#8A1F16] dark:border-destructive dark:bg-destructive dark:text-destructive-foreground ${FOCUS_RING}`;

/** The boards' 24-unit line icons, drawn with the boards' own paths. */
function Glyph({ size = 18, stroke = 2, className, children }: { size?: number; stroke?: number; className?: string; children: ReactNode }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className ?? ""}`}>{children}</svg>;
}
const PauseGlyph = ({ size = 18 }: { size?: number }) => <Glyph size={size}><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></Glyph>;
const PlayGlyph = ({ size = 18 }: { size?: number }) => <Glyph size={size}><path d="M7 5l12 7-12 7z" /></Glyph>;
const ClockGlyph = () => <Glyph><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2" /><path d="M9 2h6" /></Glyph>;
const ChevronDownGlyph = () => <Glyph size={14} stroke={2.2}><path d="M6 9l6 6 6-6" /></Glyph>;
const SlidersGlyph = () => <Glyph size={20}><path d="M4 6h10" /><path d="M18 6h2" /><circle cx="16" cy="6" r="2" /><path d="M4 12h4" /><path d="M12 12h8" /><circle cx="10" cy="12" r="2" /><path d="M4 18h12" /><circle cx="18" cy="18" r="2" /></Glyph>;
const ROW_ICONS: Record<CommishKey, string> = {
  start: "M7 5l12 7-12 7z",
  pause: "M6 5h4v14H6z M14 5h4v14h-4z",
  resume: "M7 5l12 7-12 7z",
  setClock: "M20 13a8 8 0 11-16 0 8 8 0 0116 0z M12 9v4l2.5 2 M9 2h6",
  undo: "M9 14L4 9l5-5 M4 9h11a5 5 0 010 10h-3",
  forcePick: "M12 5v14 M5 12h14",
  owed: "M12 4a8 8 0 100 16 8 8 0 000-16z M12 8v4l3 2",
  swap: "M7 7h11l-3-3 M17 17H6l3 3",
  autoTeams: "M8 7h8a5 5 0 010 10H8A5 5 0 018 7z M16 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z",
  autoRun: "M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z",
  settings: "M4 6h16 M4 12h16 M4 18h16 M8 4v4 M16 10v4 M10 16v4",
  trade: "M4 7h14l-3-3 M20 17H6l3 3",
  order: "M10 6h10 M10 12h10 M10 18h10 M4 6h1 M4 12h1 M4 18h1",
  results: "M4 20h4L19 9l-4-4L4 16z",
  tvOpen: "M3 5h18v11H3z M8 20h8 M12 16v4",
  tvCopy: "M3 5h18v11H3z M8 20h8 M12 16v4",
  roomSettings: "M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12",
  csv: "M12 4v11 M7 10l5 5 5-5 M5 20h14",
  finish: "M5 21V4 M5 4h11l-2 4 2 4H5",
};

export interface CommishMenuProps {
  r: Room;
  /** Show the room's Board, where a pick trade starts (the classic room's Board tab, which holds the order tools too; the
   *  live room's Draft Board). */
  onShowBoard?: () => void;
  /** The live room (draft room overhaul #12): Draft Order opens its sheet here, with the lottery behind it. */
  orderSheet?: boolean;
  /** Force Pick: bring the player list up; the room's Draft buttons pick for the team on the clock. */
  onForcePick?: () => void;
  /** The phone trigger: the board's icon button in a header row ("icon"), a full-width row button ("bar"), or none, with
   *  `openRef` opening the sheet from outside (the phone room's menu, room/RoomMenuSheet.tsx). */
  phoneTrigger?: "icon" | "bar" | "none";
  openRef?: MutableRefObject<(() => void) | null>;
  /** The room's own phone layout, where it differs from the site's 768px phone (a season room is a phone under 1240px):
   *  true draws the phone sheet, never the desktop dropdown. Absent: the site's phone check. */
  phone?: boolean;
}

/** The Commissioner menu, for commissioners only. Nothing renders (and nothing loads) for anyone else. */
export function CommishMenu(props: CommishMenuProps) {
  if (!props.r.data?.isCommissioner || !props.r.d) return null;
  return <CommishMenuBody {...props} />;
}

/**
 * The body of a confirmed Start, Undo or Finish (DC7, Nov 22 2026): Undo names the pick its question names, so the server
 * can refuse when a newer pick landed first instead of taking back one the commissioner never saw.
 */
export function commishAskBody(what: "start" | "undo" | "finish", last: { pickNo: number } | null | undefined): { pickNo?: number } {
  return what === "undo" && last ? { pickNo: last.pickNo } : {};
}

function CommishMenuBody({ r, onShowBoard, orderSheet = false, onForcePick, phoneTrigger = "icon", openRef, phone }: CommishMenuProps) {
  const d = r.d!; const id = d.id;
  const sitePhone = useIsMobile();
  const isMobile = phone ?? sitePhone;
  const titleId = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!openRef) return;
    openRef.current = () => setOpen(true);
    return () => { openRef.current = null; };
  }, [openRef]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [tool, setTool] = useState<null | "results" | "swap" | "auto" | "autoTeams" | "settings" | "roomSettings" | "clock" | "order" | "lottery" | "owed">(null);
  // Loaded where the menu mounts, so Open and Copy run inside the tap (DraftTvButton.tsx).
  // The TV shows a snake draft's board and an auction held in the room (an online auction stays in the draft room).
  const tv = useDraftTvLink(id, !r.isAuction || !!r.offline);
  const csv = useDraftCsvExport(id);
  const teams = usePresence(id, open);

  const selections = r.data?.selections ?? [];
  const last = undoTargetOf(selections, d);
  const lastName = last ? r.poolById.get(last.playerId)?.name ?? null : null;
  const lastLabel = last ? pickLabel(last.round, last.slotInRound) : "";
  const lastBehind = !!last && d.status !== "complete" && !!draftOptionsOf(d).owedMade?.includes(last.pickNo);
  const n = d.draftOrder.length;
  const current = !r.isAuction && d.currentPickNo != null && n > 0 ? overallLabel(d.currentPickNo, n) : null;
  const onClockFid = r.data?.onClockFranchiseId ?? null;
  const menu = commishMenu({
    status: d.status, offline: r.offline, auction: r.isAuction, draftType: d.type, teams: n,
    anyPick: selections.some((x) => x.madeBy !== "keeper"),
    last: last ? { name: lastName, label: lastLabel, behind: lastBehind } : null,
    owed: r.owed.length,
    onClock: !r.myTurn && onClockFid && current ? { team: r.fname.get(onClockFid) ?? "the Team on the Clock", label: current } : null,
    tv: !!tv, boardTools: !!onShowBoard, orderSheet, hasTeam: !!r.data?.myFranchiseId,
    // PD4: a finished draft its season has moved past is not offered for Undo (the engines refuse it too).
    undoClosed: !!finishedDraftUndoProblem(d, r.data?.league ?? null, Date.now() + (r.data?.clockOffsetMs ?? 0)),
    autoTeams: isSeasonKind(r.data?.league?.kind),
  });
  const status = commishStatusLine({ status: d.status, offline: r.offline, auction: r.isAuction, pick: current, here: teams.filter((t) => t.present).length, total: teams.length, auto: teams.filter((t) => t.autoPick).length });

  // Playoff Draft and Long Ball say what the Open Seats setting does to unclaimed seats at the start (L-D5).
  const openSeats = openSeatCounts(d, r.data?.franchises ?? []);
  const question = ask === "start" ? startDraftQuestion(r.data?.league?.kind, r.data?.league?.openSeats, openSeats.auto, openSeats.byHand, !!r.offline)
    : ask === "undo" ? `Undo ${lastName ?? "the last pick"} (${lastLabel}, ${r.fname.get(last?.franchiseId ?? "") ?? "a team"})? That pick ${r.offline ? "opens again" : lastBehind ? "is owed again" : "goes back on the clock"}${d.status === "complete" ? ` and the draft reopens. The player comes off his team's roster${d.type === "supplemental" || d.type === "reserve" ? "" : ", and the league is back in its draft until the pick is made again"}` : ""}.`
    : ask === "finish" ? "Finish the draft now? Picks still open stay empty."
    : null;
  const confirm = question && ask ? { question, yes: ask === "start" ? "Yes, Start" : ask === "undo" ? "Yes, Undo" : "Yes, Finish", danger: ask !== "start" } : null;

  const close = () => { setOpen(false); setAsk(null); };
  const confirmAsk = async () => {
    const what = ask;
    if (!what || busy) return;
    setBusy(true);
    try {
      const ok = what === "start" ? "Draft started" : what === "undo" ? `Undid ${lastName ?? "the last pick"}` : "Draft finished";
      // Start Now: a start that cuts keepers waits for a second confirm with the numbers (KeeperCutHold.tsx).
      if (what === "start") { await r.keeperCut.post(`/api/hosted/drafts/${id}/start`, commishAskBody(what, last), ok, () => r.refresh()); return; }
      const out = await r.act("POST", `/api/hosted/drafts/${id}/${what}`, commishAskBody(what, last), ok);
      if (out) r.refresh();
    } finally { setBusy(false); close(); }
  };
  const pick = (key: CommishKey) => {
    switch (key) {
      case "start": case "undo": case "finish": setAsk(key); setOpen(true); return;
      case "pause": close(); void r.act("POST", `/api/hosted/drafts/${id}/pause`, {}, "Paused"); return;
      case "resume": close(); void r.act("POST", `/api/hosted/drafts/${id}/resume`, {}, "Resumed"); return;
      case "setClock": close(); setTool("clock"); return;
      case "forcePick": close(); onForcePick?.(); return;
      case "owed": close(); setTool("owed"); return;
      case "results": close(); setTool("results"); return;
      case "swap": close(); setTool("swap"); return;
      case "autoTeams": close(); setTool("autoTeams"); return;
      case "autoRun": close(); setTool("auto"); return;
      case "settings": close(); setTool("settings"); return;
      case "trade": close(); onShowBoard?.(); return;
      case "order": close(); if (orderSheet) setTool("order"); else onShowBoard?.(); return;
      case "tvOpen": tv?.open(); close(); return;
      case "tvCopy": void tv?.copy(); close(); return;
      case "roomSettings": close(); setTool("roomSettings"); return;
      case "csv": close(); void csv.go(); return;
    }
  };

  const panel = (sheet: boolean) => (
    <CommishPanel titleId={titleId} status={status} menu={menu} showPrimary={sheet || (orderSheet && menu.primary?.key !== "start")} closeButton={sheet} confirm={confirm} busy={busy}
      onPick={pick} onConfirm={() => { void confirmAsk(); }} onCancel={() => setAsk(null)} onClose={close} />
  );
  const tools = (
    <>
      {tool === "results" && <OfflineSheet r={r} onClose={() => setTool(null)} />}
      {tool === "swap" && <SeatSwapSheet r={r} onClose={() => setTool(null)} />}
      {tool === "auto" && <AutoDraftSheet r={r} onClose={() => setTool(null)} />}
      {tool === "autoTeams" && <AutoDraftTeamsSheet r={r} onClose={() => setTool(null)} />}
      {tool === "settings" && <DraftSettingsSheet r={r} onClose={() => setTool(null)} />}
      {tool === "roomSettings" && r.d && (
        <Sheet title="Draft Room Settings" onClose={() => setTool(null)}>
          <DraftRoomSettingsCard draftId={id} bag={draftOptionsOf(r.d).room} phones={!!r.offline && !r.isAuction} auction={!!r.offline && !!r.isAuction} keepers={isSeasonKind(r.data?.league?.kind)} card={false} />
        </Sheet>
      )}
      {tool === "clock" && <SetClockSheet r={r} onClose={() => setTool(null)} />}
      {tool === "owed" && <OwedPicksSheet r={r} onClose={() => setTool(null)} onDraft={(pickNo) => { r.setOwedTarget(pickNo); setTool(null); onForcePick?.(); }} />}
      {/* One sheet at a time: the lottery takes the order sheet's place and hands back to it, showing the draw. */}
      {tool === "order" && <DraftOrderSheet r={r} onClose={() => setTool(null)} onLottery={() => setTool("lottery")} />}
      {tool === "lottery" && <LotterySheet r={r} onClose={() => setTool("order")} />}
      {/* The keeper confirm of a held start (Start Now, Run Automated Draft, an offline draft's first result). */}
      {r.keeperCut?.dialog}
    </>
  );

  if (isMobile) {
    return (
      <>
        {phoneTrigger === "none" ? null : phoneTrigger === "bar" ? (
          <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className={`flex h-11 w-full items-center justify-center gap-2 rounded-[10px] text-[15px] font-semibold ${OUTLINE_BTN}`} data-testid="commish-menu-button">
            <span className={NAVY_TEXT}><SlidersGlyph /></span>Commissioner
          </button>
        ) : (
          <button type="button" onClick={() => setOpen(true)} aria-label="Commissioner menu" aria-haspopup="dialog" aria-expanded={open} className={`order-last flex h-11 w-11 shrink-0 items-center justify-center rounded-md ${NAVY_TEXT} ${FOCUS_RING}`} data-testid="commish-menu-button">
            <SlidersGlyph />
          </button>
        )}
        {open && <CommishSheet titleId={titleId} onClose={close}>{panel(true)}</CommishSheet>}
        {tools}
      </>
    );
  }
  // The running room's bar keeps Start Now, which nobody should have to look for; Pause lives in the menu (Option B). A
  // draft held elsewhere keeps Enter Results there in its place.
  const primary = menu.primary && (!orderSheet || menu.primary.key === "start" || menu.primary.key === "results") ? menu.primary : null;
  return (
    <>
      {primary && (
        <button type="button" onClick={() => pick(primary.key)} className={`inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-[14px] font-semibold ${primary.key === "pause" ? OUTLINE_BTN : GREEN_BTN}`} data-testid={`commish-${primary.key}`}>
          {primary.key === "pause" ? <PauseGlyph size={16} /> : primary.key === "results" ? null : <PlayGlyph size={16} />}{primary.key === "pause" ? "Pause" : primary.key === "resume" ? "Resume" : primary.label}
        </button>
      )}
      <Popover open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <PopoverTrigger asChild>
          <button type="button" className={`inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-[14px] font-semibold ${NAVY_BTN}`} data-testid="commish-menu-button">
            Commissioner<ChevronDownGlyph />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} aria-labelledby={titleId}
          className={`flex max-h-[var(--radix-popover-content-available-height)] w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border-[#E3E7EE] bg-white p-4 shadow-[0_10px_30px_rgba(13,20,36,.18)] dark:border-border dark:bg-card ${INK}`}
          data-testid="commish-menu">
          {panel(false)}
        </PopoverContent>
      </Popover>
      {tools}
    </>
  );
}

/** The phone's bottom sheet (board PhoneCommish): the scrim, the grab handle, and the sheet chrome (scroll lock, focus, Escape, Back). */
function CommishSheet({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  return (
    <div className="fixed inset-0 z-50 flex h-[100dvh] items-end bg-[rgba(13,20,36,.55)]" onClick={onClose}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[92dvh] w-full flex-col gap-3.5 overflow-y-auto rounded-t-[18px] bg-white px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-2 shadow-[0_-10px_30px_rgba(13,20,36,.25)] dark:bg-card ${INK}`}
        data-testid="commish-menu">
        <span aria-hidden="true" className="h-[5px] w-10 shrink-0 self-center rounded-[3px] bg-[#D5DBE5] dark:bg-border" />
        {children}
      </div>
    </div>
  );
}

/**
 * The menu itself, the same in the dropdown and the sheet: the title and status line, then (sheet only) the draft-state
 * action with Set Clock beside it (the dropdown keeps Set Clock alone, Pause sits outside it), the groups of 52px rows
 * (icon, label, one-line note, chevron), and Finish Draft Now. While an ask is open the groups give way to the question
 * and its two buttons. Exported for the render test.
 */
export function CommishPanel({ titleId, status, menu, showPrimary, closeButton, confirm, busy = false, onPick, onConfirm, onCancel, onClose }: {
  titleId: string; status: string; menu: MenuModel; showPrimary: boolean; closeButton: boolean;
  confirm: { question: string; yes: string; danger: boolean } | null; busy?: boolean;
  onPick: (key: CommishKey) => void; onConfirm: () => void; onCancel: () => void; onClose: () => void;
}) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className={`m-0 font-display text-[28px] font-normal leading-none tracking-[0.4px] ${NAVY_TEXT}`}>Commissioner</h2>
          <div className={`mt-1 text-[13px] ${MUTED}`} data-testid="commish-status">{status}</div>
        </div>
        {closeButton && (
          <button type="button" data-sheet-close onClick={onClose} aria-label="Close" className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-0 bg-[#EEF1F5] dark:bg-muted ${INK} ${FOCUS_RING}`}>
            <Glyph size={18} stroke={2.2}><path d="M6 6l12 12" /><path d="M18 6L6 18" /></Glyph>
          </button>
        )}
      </div>
      {confirm ? (
        <div role="alert" className="flex flex-col gap-3" data-testid="commish-ask">
          <p className={`m-0 text-[15px] font-semibold ${INK}`}>{confirm.question}</p>
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" onClick={onCancel} className={`h-12 rounded-[10px] text-[15px] font-semibold ${OUTLINE_BTN}`}>Cancel</button>
            <button type="button" onClick={onConfirm} disabled={busy} aria-busy={busy || undefined} className={`h-12 rounded-[10px] text-[15px] font-bold disabled:opacity-60 ${confirm.danger ? RED_BTN : NAVY_BTN}`} data-testid="commish-ask-yes">{confirm.yes}</button>
          </div>
        </div>
      ) : (
        <>
          {(showPrimary && menu.primary) || menu.clock ? (
            <div className={`grid gap-2.5 ${showPrimary && menu.primary && menu.clock ? "grid-cols-2" : "grid-cols-1"}`}>
              {showPrimary && menu.primary && (
                <button type="button" onClick={() => onPick(menu.primary!.key)} className={`flex h-[52px] items-center justify-center gap-2 rounded-[10px] text-[15px] font-bold ${NAVY_BTN}`} data-testid={`commish-${menu.primary.key}`}>
                  {menu.primary.key === "pause" ? <PauseGlyph /> : <PlayGlyph />}{menu.primary.label}
                </button>
              )}
              {menu.clock && (
                <button type="button" onClick={() => onPick("setClock")} className={`flex h-[52px] items-center justify-center gap-2 rounded-[10px] text-[15px] font-semibold ${OUTLINE_BTN}`} data-testid="commish-setClock">
                  <ClockGlyph />{menu.clock.label}
                </button>
              )}
            </div>
          ) : null}
          {menu.groups.map((g) => (
            <div key={g.title}>
              <div className={`mb-1 text-[12px] font-bold ${MUTED}`}>{g.title}</div>
              <div className="overflow-hidden rounded-xl border border-[#E3E7EE] dark:border-border">
                {g.items.map((it) => <CommishRow key={it.key} item={it} onPick={onPick} />)}
              </div>
            </div>
          ))}
          {menu.finish && (
            <button type="button" onClick={() => onPick("finish")} className={`h-12 rounded-[10px] text-[15px] font-bold ${RED_SOFT_BTN}`} data-testid="commish-finish">{menu.finish.label}</button>
          )}
        </>
      )}
    </>
  );
}

/** One 52px row: icon, label (red when it undoes or ends something), a one-line note, a chevron. A link when it leaves the room. */
function CommishRow({ item, onPick }: { item: CommishItem; onPick: (key: CommishKey) => void }) {
  const cls = `flex min-h-[52px] w-full items-center gap-3 border-0 border-t border-[#EEF1F5] bg-white px-3.5 py-2 text-left no-underline first:border-t-0 hover:bg-[#F7F8FA] dark:border-border dark:bg-card dark:hover:bg-muted ${item.danger ? RED_TEXT : INK} ${FOCUS_RING} focus-visible:ring-inset`;
  const body = (
    <>
      <Glyph><path d={ROW_ICONS[item.key]} /></Glyph>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{item.label}</span>
        <span className={`mt-px block text-[12px] font-normal ${MUTED}`}>{item.note}</span>
      </span>
      <Glyph size={16} className="text-[#9AA3B2] dark:text-muted-foreground"><path d="M9 6l6 6-6 6" /></Glyph>
    </>
  );
  return <button type="button" onClick={() => onPick(item.key)} className={cls} data-testid={`commish-${item.key}`}>{body}</button>;
}

/** Offline entry (plan 4.3): paste the results of a draft held elsewhere, check the matches, then enter them. */
function OfflineSheet({ r, onClose }: { r: ReturnType<typeof useDraftRoom>; onClose: () => void }) {
  const d = r.d!;
  const [text, setText] = useState("");
  const [finish, setFinish] = useState(false);
  const [check, setCheck] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (dryRun: boolean) => {
    setBusy(true);
    try {
      // The first results start the draft, so entering them may wait on the keeper confirm (KeeperCutHold.tsx).
      await r.keeperCut.post(`/api/hosted/drafts/${d.id}/offline`, { text, finish, dryRun }, dryRun ? undefined : "Results entered", (x) => {
        setCheck(x); if (!dryRun && x.problems?.length === 0) { r.refresh(); onClose(); } else if (!dryRun) r.refresh();
      });
    } finally { setBusy(false); }
  };
  const hint = r.isAuction ? "One won lot per line: Player, Team, bid, years (years optional)." : "One pick per line in draft order: Player, or Player, Team. A leading pick number is fine.";
  return (
    <Sheet title={r.isAuction ? "Enter Auction Results" : "Enter Draft Results"} onClose={onClose} wide>
      <Field label={hint} hint={r.isAuction ? "Lots are written straight to the board with their bids." : `Picks start at pick ${d.currentPickNo ?? 1} and follow the draft order; the team column just double-checks it.`}>
        <textarea value={text} onChange={(e) => { setText(e.target.value); setCheck(null); }} rows={10} className="w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs" placeholder={r.isAuction ? "Shohei Ohtani, Big Sticks, 61, 3\nBobby Witt Jr., The Long Haul, 48" : "1. Bobby Witt Jr.\n2. Shohei Ohtani, Big Sticks\nAaron Judge"} />
      </Field>
      {(!r.isAuction || r.offline) && <label className="mt-2 flex h-10 items-center justify-between rounded-md border border-border bg-background px-3 text-[13px]">{r.isAuction ? "Finish the auction after these players (open spots stay empty)" : "Finish the draft after these picks (open picks stay empty)"}<input type="checkbox" checked={finish} onChange={(e) => setFinish(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" /></label>}
      {check && (
        <div className="mt-3 max-h-56 overflow-y-auto rounded-md border border-border text-[12px]">
          {check.problems?.map((p: string, i: number) => <div key={`p${i}`} className="border-b border-border/70 px-2.5 py-1.5 text-destructive">{p}</div>)}
          {check.rows?.filter((x: any) => !x.problem).map((x: any) => <div key={x.line} className="flex justify-between border-b border-border/70 px-2.5 py-1.5"><span>line {x.line}: <b>{x.playerName}</b>{x.team ? ` to ${x.team}` : ""}{x.bid != null ? ` for ${fmtMoney(x.bid)}` : ""}{x.years != null ? `, ${x.years} yr` : ""}</span><span className="text-muted-foreground">ok</span></div>)}
          {check.problems?.length === 0 && <div className="px-2.5 py-1.5 text-muted-foreground">{offlineCheckLine({ dryRun: !!check.dryRun, rows: check.rows.length, applied: check.applied })}</div>}
        </div>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <button type="button" onClick={() => run(true)} disabled={busy || !text.trim()} className="h-11 rounded-lg border border-border bg-background text-sm font-bold disabled:opacity-40">Check Names</button>
        <BigButton onClick={() => run(false)} disabled={busy || (!text.trim() && !finish)}>{busy ? "Working" : "Enter Picks"}</BigButton>
      </div>
    </Sheet>
  );
}

/**
 * Export the board as CSV (WP4 4.4). A plain link sent no auth header and got a 401; this fetches with the
 * session and saves the file the server names (price and years columns on an auction). The hook is the Commissioner
 * menu's Export CSV row; DraftCsvButton is the same export as a button.
 */
export function useDraftCsvExport(draftId: string): { busy: boolean; go: () => Promise<void> } {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await downloadAuthed(`/api/hosted/drafts/${draftId}/export.csv`, `draft-${draftId.slice(0, 8)}.csv`); }
    catch (e) { toast({ title: "Export failed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return { busy, go };
}

export function DraftCsvButton({ draftId, className, children }: { draftId: string; className?: string; children: React.ReactNode }) {
  const { busy, go } = useDraftCsvExport(draftId);
  return <button type="button" onClick={go} disabled={busy} className={className} data-testid="draft-export-csv">{busy ? "Preparing" : children}</button>;
}

/** Draft grades (hardening plan 5.3): each team against the board its draft was ordered by (the server names it). */
export function DraftGrades({ id, compact = false }: { id: string; compact?: boolean }) {
  const key = `/api/hosted/drafts/${id}/grades`;
  const q = useQuery<any>({ queryKey: [key], staleTime: 5 * 60_000 });
  const pad = compact ? "px-4" : "px-5";
  if (q.isLoading) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Grading the draft.</div>;
  if (q.error || !q.data) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Grades did not load.</div>;
  const teams: any[] = q.data.teams ?? [];
  if (teams.length === 0) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No picks to grade yet.</div>;
  return (
    <div className={compact ? "border-b border-border" : ""}>
      {compact && <div className={`${pad} pt-3 text-[15px] font-bold`}>Draft Grades</div>}
      <div className={`${pad} pb-2 pt-1 text-[12px] text-muted-foreground`}>Against the {q.data.basis ?? "staff dynasty board"}. A player taken later than the board would take him grades up.</div>
      {teams.map((t) => (
        <div key={t.franchiseId} className={`grid items-center gap-3 border-t border-border/70 ${pad} py-2 text-[13px]`} style={{ gridTemplateColumns: "40px minmax(0,1fr)" }}>
          <span className="font-display text-[26px] leading-none">{t.grade}</span>
          {/* Names and best-pick lines wrap (AGENTS.md: never clip text with an ellipsis). */}
          <div className="min-w-0">
            <div className="break-words font-semibold">{t.name}</div>
            <div className="break-words text-[11px] text-muted-foreground">{t.best ? `Best pick: ${t.best.name} at ${t.best.pickNo}${t.best.surplus > 0 ? `, ${t.best.surplus} pick${t.best.surplus === 1 ? "" : "s"} after the board had him` : ""}` : `${t.picks} pick${t.picks === 1 ? "" : "s"}`}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
