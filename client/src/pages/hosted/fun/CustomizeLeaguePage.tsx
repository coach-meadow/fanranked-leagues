/**
 * Customize Your League Page: a member picks which
 * modules the desktop League tab shows, in which column, and in what order, on the page itself. Edit mode puts a
 * bar on every module (drag it with the mouse, or use its buttons: the other column, the other section, up, down,
 * hide), a Modules sidebar on the left to drag from and back to, and Save and Cancel in a bar at the bottom. Save stores the layout for this member in this league; saving the
 * default clears it. The layout rules (catalog, presets, moves) are in shared/hosted/leaguePage.ts; this file only
 * draws and stores them. The rail ad keeps its place (third) and is never a module.
 */
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { useToast } from "@/hooks/use-toast";
import {
  LEAGUE_PAGE_MODULES, LEAGUE_PAGE_PRESETS, defaultLeaguePage, fitsZone, homeZone, leaguePageModule, moveModule, normalizeLeaguePage, placeOf, presetLayout, sameLeaguePage,
  type LeaguePageLayout, type LeaguePagePreset, type LeaguePageZone,
} from "@shared/hosted/leaguePage";
import { useEditorChrome, beginPointerDrag, DragGhost, EditorSidebar, SidebarHead, EditorBar, EditorBarSpacer } from "./EditorChrome";
import { updateLeagueMeta } from "./leagueKeys";

/** The saved layout, the draft while editing, and the calls that move between them. */
export function useLeaguePage(leagueId: string, saved: unknown) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [stored, setStored] = useState<LeaguePageLayout>(() => normalizeLeaguePage(saved));
  const [draft, setDraft] = useState<LeaguePageLayout | null>(null);
  const [busy, setBusy] = useState(false);
  // A refetch of the league (another tab saved, a reset elsewhere) replaces the stored layout while not editing.
  const savedKey = JSON.stringify(saved ?? null);
  useEffect(() => { if (!draft) setStored(normalizeLeaguePage(saved)); }, [savedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const write = async (layout: LeaguePageLayout | null) => {
    setBusy(true);
    try {
      const res = await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/league-page`, { layout });
      const body = await res.json().catch(() => ({}));
      const next = normalizeLeaguePage(body?.layout ?? null);
      setStored(next);
      setDraft(null);
      updateLeagueMeta(qc, leagueId, (old: any) => (old ? { ...old, leaguePage: body?.layout ?? null } : old));
      toast({ title: "League page saved" });
    } catch (e) {
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return {
    layout: draft ?? stored,
    editing: !!draft,
    busy,
    open: () => setDraft(stored),
    change: (l: LeaguePageLayout) => setDraft(l),
    cancel: () => setDraft(null),
    // Saving the default layout clears the saved one, so modules added later land where the default puts them.
    save: () => (draft ? write(sameLeaguePage(draft, defaultLeaguePage()) ? null : draft) : undefined),
    dirty: !!draft && !sameLeaguePage(draft, stored),
  };
}

type Place = LeaguePageZone | "hidden";

/** The other column in the same section, and the same column in the other section. */
const SIDE: Record<LeaguePageZone, LeaguePageZone | null> = { main: "rail", rail: "main", moreMain: "moreRail", moreRail: "moreMain", wide: null };
const SECTION: Record<LeaguePageZone, LeaguePageZone> = { main: "moreMain", rail: "moreRail", wide: "main", moreMain: "main", moreRail: "rail" };
const sideLabel = (to: LeaguePageZone) => (to === "rail" || to === "moreRail" ? "Move to Side Rail" : "Move to Main Column");
const sectionLabel = (to: LeaguePageZone) => (to === "main" || to === "rail" ? "Move to the Top of the Page" : "Move to More About the League");
/** The short button text; the full move is the button's label and tooltip (the bars fit one line in the 380 rail). */
const sideShort = (to: LeaguePageZone) => (to === "rail" || to === "moreRail" ? "Rail" : "Main");
const sectionShort = (to: LeaguePageZone) => (to === "main" || to === "rail" ? "Top" : "More");
const PLACE_LABEL: Record<LeaguePageZone, string> = { main: "Top, Main Column", rail: "Top, Side Rail", wide: "More, Full Width", moreMain: "More, Main Column", moreRail: "More, Side Rail" };

/** Where a drag would land: a position among the modules a column draws, or back in the sidebar (hidden). */
type Target = { zone: Place; index: number };
type Drag = { id: string; x: number; y: number; target: Target | null };

/** What every module frame and drop target in edit mode shares: the draft, what this league draws, and the drag. */
type EditCtx = { layout: LeaguePageLayout; available: Set<string>; onChange: (l: LeaguePageLayout) => void; drag: Drag | null; startDrag: (id: string, e: ReactPointerEvent) => void };
const Ctx = createContext<EditCtx | null>(null);
function useEdit(): EditCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("League page edit parts belong inside LeaguePageEditor");
  return c;
}

const shownIn = (layout: LeaguePageLayout, available: Set<string>, zone: Place) => (zone === "hidden" ? layout.hidden : layout.zones[zone]).filter((x) => available.has(x));

/** Move a module to a position among the modules this league draws (after it leaves its old place); undrawn modules keep their slots. */
function moveTo(layout: LeaguePageLayout, available: Set<string>, id: string, zone: Place, visibleIndex?: number): LeaguePageLayout {
  const rest = (zone === "hidden" ? layout.hidden : layout.zones[zone]).filter((x) => x !== id);
  const vis = rest.filter((x) => available.has(x));
  const at = visibleIndex == null || visibleIndex >= vis.length ? rest.length : rest.indexOf(vis[Math.max(0, visibleIndex)]);
  return moveModule(layout, id, zone, at);
}

/** A drop on a target: the drop index counts the dragged module in its old place, so a move down its own column lands one higher. */
function dropAt(layout: LeaguePageLayout, available: Set<string>, id: string, t: Target): LeaguePageLayout {
  const from = placeOf(layout, id);
  const own = from.zone === t.zone ? shownIn(layout, available, t.zone).indexOf(id) : -1;
  return moveTo(layout, available, id, t.zone, own >= 0 && own < t.index ? t.index - 1 : t.index);
}

/**
 * The drop target under the pointer. Frames carry data-lp-zone and data-lp-index (the pointer's half picks before or
 * after the module); column ends and the sidebar carry the zone and the index they add at.
 */
function targetAt(x: number, y: number, id: string): Target | null {
  const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-lp-zone]");
  if (!el) return null;
  const zone = el.dataset.lpZone as Place;
  if (zone !== "hidden" && !fitsZone(id, zone)) return null;
  let index = Number(el.dataset.lpIndex ?? 0);
  if (el.dataset.lpFrame) {
    const r = el.getBoundingClientRect();
    if (y > r.top + r.height / 2) index += 1;
  }
  return { zone, index };
}

/**
 * Wraps the League tab while editing: the Modules sidebar on the left, the bar fixed to the bottom of the screen, and
 * the drag every frame shares. Dragging runs on pointer events (not the browser's drag and drop) so the card follows
 * the mouse, the drop line shows exactly where it lands, and the page scrolls near the top and bottom edges.
 */
export function LeaguePageEditor({ layout, available, busy, dirty, onChange, onSave, onCancel, children }: {
  layout: LeaguePageLayout; available: Set<string>; busy: boolean; dirty: boolean;
  onChange: (l: LeaguePageLayout) => void; onSave: () => void; onCancel: () => void; children: ReactNode;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef({ layout, available, onChange });
  live.current = { layout, available, onChange };
  const top = useEditorChrome(onCancel, !!drag, () => setDrag(null));

  const startDrag = (id: string, e: ReactPointerEvent) => beginPointerDrag(e, top,
    (x, y) => setDrag({ id, x, y, target: targetAt(x, y, id) }),
    (x, y) => {
      const t = targetAt(x, y, id);
      setDrag(null);
      if (t) live.current.onChange(dropAt(live.current.layout, live.current.available, id, t));
    });

  const ctx: EditCtx = { layout, available, onChange, drag, startDrag };
  const visible = (l: LeaguePageLayout) => JSON.stringify((Object.keys(l.zones) as LeaguePageZone[]).map((z) => l.zones[z].filter((id) => available.has(id))));
  const preset = LEAGUE_PAGE_PRESETS.find((p) => visible(presetLayout(p.key)) === visible(layout))?.key ?? null;
  return (
    <Ctx.Provider value={ctx}>
      <ModuleSidebar top={top} />
      <EditorBar title="Editing Your League Page" hint="Drag a module by its bar, or from the list on the left." busy={busy} dirty={dirty}
        onReset={() => onChange(defaultLeaguePage())} onCancel={onCancel} onSave={onSave}
        extra={<>
          <span className="mr-1 text-[11px] font-bold opacity-80">Start From</span>
          {LEAGUE_PAGE_PRESETS.map((p) => (
            <button key={p.key} type="button" title={p.blurb} onClick={() => onChange(presetLayout(p.key as LeaguePagePreset))}
              className={`h-8 rounded-md px-2.5 text-[12px] font-semibold ${preset === p.key ? "bg-background text-secondary" : "border border-white/35 hover:bg-white/10"}`}>{p.label}</button>
          ))}
          <span className="mx-2 h-6 w-px bg-white/30" aria-hidden />
        </>} />
      {children}
      <EditorBarSpacer />
      {drag && <DragGhost x={drag.x} y={drag.y} title={leaguePageModule(drag.id)?.title ?? drag.id} where={drag.target ? (drag.target.zone === "hidden" ? "Hide" : PLACE_LABEL[drag.target.zone]) : "No place here"} />}
    </Ctx.Provider>
  );
}

/** Marks a module only the commissioner and co-commissioners see; members never get it on their page. */
function CommishTag() {
  return <span className="ml-1.5 inline-flex h-[18px] items-center rounded bg-secondary px-1.5 align-middle text-[10px] font-bold text-secondary-foreground" title="Only you and your co-commissioners see this module">Commissioners Only</span>;
}

/**
 * The Modules sidebar: every module this league draws, the hidden ones first. Drag one onto the page, or press + to add it at the
 * end of its usual column; drag a module from the page onto the sidebar to hide it.
 */
function ModuleSidebar({ top }: { top: number }) {
  const c = useEdit();
  const hidden = shownIn(c.layout, c.available, "hidden");
  const placed = LEAGUE_PAGE_MODULES.map((m) => m.id).filter((id) => c.available.has(id) && !hidden.includes(id));
  const over = c.drag?.target?.zone === "hidden";
  const item = (id: string, onPage: boolean) => {
    const m = leaguePageModule(id);
    if (!m) return null;
    const where = onPage ? PLACE_LABEL[placeOf(c.layout, id).zone as LeaguePageZone] : null;
    return (
      <li key={id} onPointerDown={(e) => c.startDrag(id, e)}
        className={`group flex cursor-grab touch-none items-start gap-2 rounded-md border bg-background px-2.5 py-2 active:cursor-grabbing ${c.drag?.id === id ? "border-primary opacity-40" : "border-border hover:border-primary/50"}`}>
        <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold leading-tight">{m.title}{m.commissionerOnly && <CommishTag />}</span>
          <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">{where ?? m.blurb}</span>
        </span>
        {!onPage && (
          <button type="button" aria-label={`Add ${m.title}`} title="Add at the end of its usual column" onClick={() => c.onChange(moveTo(c.layout, c.available, id, homeZone(id)))}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90"><Plus className="h-3.5 w-3.5" strokeWidth={3} aria-hidden /></button>
        )}
      </li>
    );
  };
  return (
    <EditorSidebar top={top} title="Modules" hint="Drag onto the page. Drag a module back here to hide it." label="League Page Modules" over={over}
      drop={{ "data-lp-zone": "hidden", "data-lp-index": hidden.length }}>
      <SidebarHead>Not on the Page ({hidden.length})</SidebarHead>
      {hidden.length === 0 ? <div className="mb-3 rounded-md border border-dashed border-border px-3 py-3 text-[12px] text-muted-foreground">Every module this league uses is on the page.</div> : <ul className="mb-4 space-y-1.5">{hidden.map((id) => item(id, false))}</ul>}
      <SidebarHead>On the Page ({placed.length})</SidebarHead>
      <ul className="space-y-1.5">{placed.map((id) => item(id, true))}</ul>
    </EditorSidebar>
  );
}

/** One module in edit mode: its bar (drag it anywhere but the buttons) over the module, which draws as it will look but ignores clicks. */
export function ModuleFrame({ id, zone, children }: { id: string; zone: LeaguePageZone; children: ReactNode }) {
  const c = useEdit();
  const m = leaguePageModule(id);
  const title = m?.title ?? id;
  const list = shownIn(c.layout, c.available, zone);
  const i = list.indexOf(id);
  const side = SIDE[zone];
  const section = SECTION[zone];
  const t = c.drag?.target;
  const lineBefore = !!t && t.zone === zone && t.index === i && c.drag?.id !== id;
  const lineAfter = !!t && t.zone === zone && t.index === i + 1 && i === list.length - 1 && c.drag?.id !== id;
  const set = (l: LeaguePageLayout) => c.onChange(l);
  const btn = "flex h-7 items-center justify-center rounded-md border border-primary/30 bg-background px-2 text-[11px] font-semibold text-foreground hover:bg-muted disabled:opacity-35";
  return (
    <div data-lp-zone={zone} data-lp-index={i} data-lp-frame="1" className="relative mb-4">
      {lineBefore && <div className="absolute -top-[10px] left-0 right-0 h-1 rounded bg-primary" aria-hidden />}
      <div className={`rounded-[11px] border-2 border-dashed ${c.drag?.id === id ? "border-primary opacity-35" : "border-primary/40"}`}>
        <div onPointerDown={(e) => c.startDrag(id, e)} title="Drag to move"
          className="flex cursor-grab touch-none flex-wrap items-center gap-1.5 rounded-t-[9px] border-b border-primary/20 bg-primary/[0.07] px-2 py-1.5 active:cursor-grabbing">
          <GripVertical className="h-4 w-4 text-muted-foreground" aria-hidden />
          <span className="mr-auto select-none text-[12px] font-bold">{title}{m?.commissionerOnly && <CommishTag />}</span>
          {side && fitsZone(id, side) && <button type="button" className={btn} aria-label={`${sideLabel(side)}: ${title}`} title={sideLabel(side)} onClick={() => set(moveTo(c.layout, c.available, id, side))}>{side === "rail" || side === "moreRail" ? <>{sideShort(side)} <span aria-hidden>→</span></> : <><span aria-hidden>←</span> {sideShort(side)}</>}</button>}
          {fitsZone(id, section) && <button type="button" className={btn} aria-label={`${sectionLabel(section)}: ${title}`} title={sectionLabel(section)} onClick={() => set(moveTo(c.layout, c.available, id, section))}>{section === "main" || section === "rail" ? <><span aria-hidden>↑</span> {sectionShort(section)}</> : <><span aria-hidden>↓</span> {sectionShort(section)}</>}</button>}
          <button type="button" className={`${btn} w-7 px-0`} aria-label={`Move ${title} up`} disabled={i <= 0} onClick={() => set(moveTo(c.layout, c.available, id, zone, i - 1))}><ArrowUp className="h-3.5 w-3.5" /></button>
          <button type="button" className={`${btn} w-7 px-0`} aria-label={`Move ${title} down`} disabled={i >= list.length - 1} onClick={() => set(moveTo(c.layout, c.available, id, zone, i + 1))}><ArrowDown className="h-3.5 w-3.5" /></button>
          <button type="button" className={`${btn} w-7 px-0`} aria-label={`Hide ${title}`} title="Hide" onClick={() => set(moveTo(c.layout, c.available, id, "hidden"))}><X className="h-3.5 w-3.5" /></button>
        </div>
        <div className="pointer-events-none select-none [&>*:last-child]:mb-0" {...({ inert: "" } as Record<string, string>)}>{children}</div>
      </div>
      {lineAfter && <div className="absolute -bottom-[10px] left-0 right-0 h-1 rounded bg-primary" aria-hidden />}
    </div>
  );
}

/** The end of a column in edit mode: where a drop adds at the end, and the hint when the column is empty. */
export function ZoneEnd({ zone, label }: { zone: LeaguePageZone; label: string }) {
  const c = useEdit();
  const n = shownIn(c.layout, c.available, zone).length;
  const dragging = !!c.drag;
  const ok = !c.drag || fitsZone(c.drag.id, zone);
  const on = c.drag?.target?.zone === zone && c.drag.target.index >= n;
  if (n > 0 && !dragging) return null;
  return (
    <div data-lp-zone={zone} data-lp-index={n}
      className={`mb-4 flex items-center justify-center rounded-[9px] border-2 border-dashed px-4 text-center text-[12px] ${n === 0 ? "h-24" : "h-14"} ${!ok ? "border-border text-muted-foreground/60" : on ? "border-primary bg-primary/[0.08] font-semibold text-primary" : "border-border text-muted-foreground"}`}>
      {!ok ? `This module has no ${zone === "rail" || zone === "moreRail" ? "rail" : "main"} version.` : n === 0 ? `${label} is empty. Drag a module here.` : "Drop here to put it last."}
    </div>
  );
}
