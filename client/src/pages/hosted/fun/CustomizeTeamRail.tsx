/**
 * Customize the My Team rail. Edit mode has the League page's frame (EditorChrome.tsx): a
 * sidebar on the left with In Your Rail and Cards to Add, a bar on every card in the rail (drag it, or use up, down
 * and remove), and Save and Cancel in a bar at the bottom. The rail draws the draft as it will look. The list rules
 * are in shared/hosted/teamRail.ts; this file only draws and stores them. The league's state still decides which
 * cards in the rail show at a given time.
 */
import { createContext, useContext, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { useToast } from "@/hooks/use-toast";
import {
  TEAM_RAIL_BLURBS, TEAM_RAIL_LABELS, hideTeamRailCard, placeTeamRailCard, teamRailLists, teamRailPrefsOf,
  type TeamRailCard, type TeamRailLists, type TeamRailPrefs,
} from "@shared/hosted/teamRail";
import { useEditorChrome, beginPointerDrag, DragGhost, EditorSidebar, SidebarHead, EditorBar, EditorBarSpacer } from "./EditorChrome";

/** The draft while editing, and Save, which stores it for this member in this league (the default saves as none). */
export function useTeamRailEdit(leagueId: string, prefs: TeamRailPrefs | null) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [draft, setDraft] = useState<TeamRailLists | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = teamRailLists(prefs);
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const res = await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/team-rail`, { prefs: teamRailPrefsOf(draft) });
      const body = await res.json().catch(() => ({}));
      qc.setQueryData([`/api/hosted/leagues/${leagueId}/fun`], (old: any) => (old ? { ...old, teamRail: body?.prefs ?? null } : old));
      setDraft(null);
      toast({ title: "Rail saved" });
    } catch (e) {
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return {
    /** The prefs the rail draws: the draft while editing, else the saved ones. */
    prefs: draft ? teamRailPrefsOf(draft) : prefs,
    draft,
    editing: !!draft,
    busy,
    dirty: !!draft && JSON.stringify(draft) !== JSON.stringify(saved),
    open: () => setDraft(saved),
    change: (l: TeamRailLists) => setDraft(l),
    cancel: () => setDraft(null),
    save,
  };
}

/** Where a drag would land: a place in the rail, or out of it (the Cards to Add list). */
type Target = { zone: "rail" | "hidden"; index: number };
type Drag = { card: TeamRailCard; x: number; y: number; target: Target | null };
type EditCtx = { lists: TeamRailLists; showing: Set<TeamRailCard>; onChange: (l: TeamRailLists) => void; drag: Drag | null; startDrag: (card: TeamRailCard, e: ReactPointerEvent) => void };
const Ctx = createContext<EditCtx | null>(null);
function useEdit(): EditCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("Rail edit parts belong inside TeamRailEditor");
  return c;
}

/** The target under the pointer: cards (in the rail or the sidebar) carry their place, and the pointer's half picks before or after. */
function targetAt(x: number, y: number): Target | null {
  const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-tr-zone]");
  if (!el) return null;
  let index = Number(el.dataset.trIndex ?? 0);
  if (el.dataset.trCard) {
    const r = el.getBoundingClientRect();
    if (y > r.top + r.height / 2) index += 1;
  }
  return { zone: el.dataset.trZone as Target["zone"], index };
}

/** A drop: the index counts the dragged card in its old place, so a move down the rail lands one higher. */
function dropAt(lists: TeamRailLists, card: TeamRailCard, t: Target): TeamRailLists {
  if (t.zone === "hidden") return hideTeamRailCard(lists, card);
  const own = lists.shown.indexOf(card);
  return placeTeamRailCard(lists, card, own >= 0 && own < t.index ? t.index - 1 : t.index);
}

/** Wraps the rail while editing: the sidebar, the bottom bar and the drag every card shares. */
export function TeamRailEditor({ lists, showing, busy, dirty, onChange, onSave, onCancel, children }: {
  lists: TeamRailLists; showing: Set<TeamRailCard>; busy: boolean; dirty: boolean;
  onChange: (l: TeamRailLists) => void; onSave: () => void; onCancel: () => void; children: ReactNode;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef({ lists, onChange });
  live.current = { lists, onChange };
  const top = useEditorChrome(onCancel, !!drag, () => setDrag(null));
  const startDrag = (card: TeamRailCard, e: ReactPointerEvent) => beginPointerDrag(e, top,
    (x, y) => setDrag({ card, x, y, target: targetAt(x, y) }),
    (x, y) => {
      const t = targetAt(x, y);
      setDrag(null);
      if (t) live.current.onChange(dropAt(live.current.lists, card, t));
    });
  return (
    <Ctx.Provider value={{ lists, showing, onChange, drag, startDrag }}>
      <CardSidebar top={top} />
      <EditorBar title="Editing Your Rail" hint="Drag a card by its bar, or add one from the list on the left." busy={busy} dirty={dirty}
        onReset={() => onChange(teamRailLists(null))} onCancel={onCancel} onSave={onSave} />
      {children}
      <EditorBarSpacer />
      {drag && <DragGhost x={drag.x} y={drag.y} title={TEAM_RAIL_LABELS[drag.card]} where={drag.target ? (drag.target.zone === "hidden" ? "Remove" : "In Your Rail") : "No place here"} />}
    </Ctx.Provider>
  );
}

const btn = "flex h-7 w-7 items-center justify-center rounded-md border border-primary/30 bg-background text-foreground hover:bg-muted disabled:opacity-35";

/** Up, down and remove, on a card's bar in the rail. Up and down step past the cards that aren't drawn now. */
function CardButtons({ card }: { card: TeamRailCard }) {
  const c = useEdit();
  const { shown } = c.lists;
  const i = shown.indexOf(card);
  const prev = shown.slice(0, i).map((x, k) => (c.showing.has(x) ? k : -1)).filter((k) => k >= 0).pop() ?? -1;
  const next = shown.findIndex((x, k) => k > i && c.showing.has(x));
  const label = TEAM_RAIL_LABELS[card];
  return (
    <>
      <button type="button" className={btn} aria-label={`Move ${label} up`} disabled={prev < 0} onClick={() => c.onChange(placeTeamRailCard(c.lists, card, prev))}><ArrowUp className="h-3.5 w-3.5" /></button>
      {/* After the next drawn card: its index is one less once this card leaves its place, so inserting there lands after it. */}
      <button type="button" className={btn} aria-label={`Move ${label} down`} disabled={next < 0} onClick={() => c.onChange(placeTeamRailCard(c.lists, card, next))}><ArrowDown className="h-3.5 w-3.5" /></button>
      <button type="button" className={btn} aria-label={`Remove ${label}`} title="Remove from your rail" onClick={() => c.onChange(hideTeamRailCard(c.lists, card))}><X className="h-3.5 w-3.5" /></button>
    </>
  );
}

/** Remove, on a card in the sidebar's In Your Rail list. */
function RemoveButton({ card }: { card: TeamRailCard }) {
  const c = useEdit();
  return <button type="button" className={btn} aria-label={`Remove ${TEAM_RAIL_LABELS[card]}`} title="Remove from your rail" onClick={() => c.onChange(hideTeamRailCard(c.lists, card))}><X className="h-3.5 w-3.5" /></button>;
}

/**
 * The sidebar: In Your Rail (the member's order; cards the league's state holds back, like This Week in the
 * off-season, sit in a short list under it) and Cards to Add (press + to add one at the end, or drag it into place). Dragging a card onto
 * the sidebar outside In Your Rail removes it.
 */
function CardSidebar({ top }: { top: number }) {
  const c = useEdit();
  const { shown, hidden } = c.lists;
  // Cards in the rail that draw now, and the ones the league's state holds back for now (This Week in the off-season).
  const now = shown.filter((x) => c.showing.has(x));
  const later = shown.filter((x) => !c.showing.has(x));
  const over = c.drag?.target?.zone === "hidden";
  const t = c.drag?.target;
  return (
    <EditorSidebar top={top} title="Rail Cards" hint="Drag a card into your rail. Drag one back here to remove it." label="Rail Cards" over={over}
      drop={{ "data-tr-zone": "hidden", "data-tr-index": 0 }}>
      <SidebarHead>In Your Rail ({now.length})</SidebarHead>
      <ul data-tr-zone="rail" data-tr-index={shown.length} className="mb-4 space-y-1.5">
        {now.map((card) => {
          const i = shown.indexOf(card);
          return (
            <li key={card} data-tr-zone="rail" data-tr-index={i} data-tr-card="1" onPointerDown={(e) => c.startDrag(card, e)}
              className={`relative flex cursor-grab touch-none items-start gap-2 rounded-md border bg-background px-2.5 py-2 active:cursor-grabbing ${c.drag?.card === card ? "border-primary opacity-40" : "border-border hover:border-primary/50"}`}>
              {t?.zone === "rail" && t.index === i && c.drag?.card !== card && <span className="absolute -top-[5px] left-0 right-0 h-1 rounded bg-primary" aria-hidden />}
              <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold leading-tight">{TEAM_RAIL_LABELS[card]}</span>
                <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">{TEAM_RAIL_BLURBS[card]}</span>
              </span>
              <RemoveButton card={card} />
            </li>
          );
        })}
        {now.length === 0 && <li className="rounded-md border border-dashed border-border px-3 py-3 text-[12px] text-muted-foreground">Your rail is empty. Add a card below.</li>}
      </ul>
      {later.length > 0 && <>
        <SidebarHead>In Your Rail, Shows Later ({later.length})</SidebarHead>
        <div className="-mt-1 mb-1.5 text-[11px] leading-snug text-muted-foreground">These show when the league gets to them, like This Week during the season.</div>
        <ul className="mb-4 flex flex-wrap gap-1.5">
          {later.map((card) => (
            <li key={card} className="flex items-center gap-1 rounded-full border border-border bg-background py-0.5 pl-2.5 pr-1 text-[12px] font-semibold">
              {TEAM_RAIL_LABELS[card]}
              <button type="button" aria-label={`Remove ${TEAM_RAIL_LABELS[card]}`} title="Remove from your rail" onClick={() => c.onChange(hideTeamRailCard(c.lists, card))}
                className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-muted"><X className="h-3 w-3" /></button>
            </li>
          ))}
        </ul>
      </>}
      <SidebarHead>Cards to Add ({hidden.length})</SidebarHead>
      {hidden.length === 0
        ? <div className="rounded-md border border-dashed border-border px-3 py-3 text-[12px] text-muted-foreground">Every card is in your rail.</div>
        : <ul className="space-y-1.5">
          {hidden.map((card) => (
            <li key={card} onPointerDown={(e) => c.startDrag(card, e)}
              className={`flex cursor-grab touch-none items-start gap-2 rounded-md border bg-background px-2.5 py-2 active:cursor-grabbing ${c.drag?.card === card ? "border-primary opacity-40" : "border-border hover:border-primary/50"}`}>
              <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold leading-tight">{TEAM_RAIL_LABELS[card]}</span>
                <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">{TEAM_RAIL_BLURBS[card]}</span>
              </span>
              <button type="button" aria-label={`Add ${TEAM_RAIL_LABELS[card]}`} title="Add at the end of your rail" onClick={() => c.onChange(placeTeamRailCard(c.lists, card))}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90"><Plus className="h-3.5 w-3.5" strokeWidth={3} aria-hidden /></button>
            </li>
          ))}
        </ul>}
    </EditorSidebar>
  );
}

/** One card in the rail while editing: its bar (drag it anywhere but the buttons) over the card, which draws as it will look but ignores clicks. */
export function RailCardFrame({ card, children }: { card: TeamRailCard; children: ReactNode }) {
  const c = useEdit();
  const i = c.lists.shown.indexOf(card);
  const t = c.drag?.target;
  const mine = c.drag?.card === card;
  const lineBefore = !!t && t.zone === "rail" && t.index === i && !mine;
  // After the card only when the next card in the rail isn't drawn (its own line would show the same place).
  const nextDrawn = i + 1 < c.lists.shown.length && c.showing.has(c.lists.shown[i + 1]);
  const lineAfter = !!t && t.zone === "rail" && t.index === i + 1 && !mine && !nextDrawn;
  return (
    <div data-tr-zone="rail" data-tr-index={i} data-tr-card="1" className="relative mb-4">
      {lineBefore && <div className="absolute -top-[10px] left-0 right-0 h-1 rounded bg-primary" aria-hidden />}
      <div className={`rounded-[11px] border-2 border-dashed ${mine ? "border-primary opacity-35" : "border-primary/40"}`}>
        <div onPointerDown={(e) => c.startDrag(card, e)} title="Drag to move"
          className="flex cursor-grab touch-none items-center gap-1.5 rounded-t-[9px] border-b border-primary/20 bg-primary/[0.07] px-2 py-1.5 active:cursor-grabbing">
          <GripVertical className="h-4 w-4 text-muted-foreground" aria-hidden />
          <span className="mr-auto select-none text-[12px] font-bold">{TEAM_RAIL_LABELS[card]}</span>
          <CardButtons card={card} />
        </div>
        <div className="pointer-events-none select-none [&>*:last-child]:mb-0" {...({ inert: "" } as Record<string, string>)}>{children}</div>
      </div>
      {lineAfter && <div className="absolute -bottom-[10px] left-0 right-0 h-1 rounded bg-primary" aria-hidden />}
    </div>
  );
}
