/**
 * Keeper declarations before the deadline on the Team tab (dynasty build plan 4.4), keeper leagues only. Its own
 * module so the league shell's static import of it does not pull the rollover panel into the shell chunk. Fun primitives only.
 *
 * A dynasty league that keeps every player at a salary runs a release instead: every player starts
 * kept, unchecking one releases him at the deadline, and Save sends the players kept through the same route. Each
 * row shows what keeping him costs (GET /keepers, keeperLedger.playerCostsFor): his salary after the raise or his
 * keeper round.
 *
 * Keeper and Dynasty Values, Phase 2 (surface 10): before the deadline each row also shows his surplus at that salary
 * (keeperOutlook.keeperSheetValue, Frank's Proj $ minus it); in a dynasty release the players worth less than
 * their new salary read Under Water, and Mark Under Water for Release unchecks them. The manager still saves.
 */
import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton, SheetActions, fmtDay } from "./AppShell";
import { Sheet, PickList, errMsg } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";
import { Card, CardHead } from "./DesktopShell";
import { RailPlayer, RailFact, RAIL_ROW } from "./railRows";
import { keeperCutKind, keeperMarkIds, keeperLimitMessage, keeperSheetCanAdd, keeperSheetCounted, keeperSpots, keeperSheetCount, keeperSheetFooter, keeperSheetIntro, keeperSheetTitle, keepersLockedWords, KEEPER_DEADLINE_TIME, KEEPER_SIGNED_NOTE, MARK_UNDER_WATER } from "@shared/hosted/keeperCost";
import { UNDER_WATER, keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { frontOfficeKindOf } from "@shared/hosted/frontOfficeKind";
import { goWithin } from "./SetupChecklist";
import { FRONT_OFFICE_TAB } from "./leagueTabs";
import { KEEPER_VIEWS, PICK_MY_KEEPERS_VIEW } from "./frontOffice/foRoute";
import { writeFoPlace } from "./frontOffice/useFoRoute";

/**
 * Where Declare goes: a keeper league picks its keepers in the Front Office, on Pick My Keepers, with
 * each player's cost and value beside him, so the button opens that view. A dynasty release (and any league without a
 * keeper Front Office) keeps the sheet. Returns true when it went.
 *
 * Two steps, as the Team tab's rail cards open a Front Office view (FrontOfficeTab.showFrontOfficeView): the jump to
 * the tab, then the view written into the link. goWithin carries a tab and a settings place and nothing else, so a
 * `view` handed to it is dropped and the tab opens on League Keepers (the first build of this did exactly that).
 */
export function openPickMyKeepers(ctx: Pick<PanelCtx, "leagueType" | "settings">, release: boolean): boolean {
  if (release || frontOfficeKindOf({ leagueType: ctx.leagueType, settings: ctx.settings }) !== "keeper") return false;
  goWithin(`?tab=${FRONT_OFFICE_TAB}`);
  writeFoPlace(KEEPER_VIEWS, { view: PICK_MY_KEEPERS_VIEW, season: null, team: null });
  return true;
}

/** The Keepers line shows: once this season's keepers are locked (KE6, Dec 4 2026) it says so, and it goes away after the draft. */
const keepersLineOn = (data: any): boolean => !!data?.mode && !data.drafted && (data.mode !== "release" || !!data.open) && (!data.locked || !!keepersLockedWords(data));

/** Whether my Keepers line shows at all, for a bar that holds other lines too. */
export function useKeepersLineOn(ctx: PanelCtx): boolean {
  return keepersLineOn(useKeepers(ctx).data);
}

/** The /keepers read, for a league that runs a keeper cut or a release (keeperCost.keeperCutKind). */
export function useKeepers(ctx: PanelCtx) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/keepers`;
  const cut = keeperCutKind({ kind: ctx.kind, leagueType: ctx.leagueType, settings: ctx.settings });
  const { data } = useQuery<any>({ queryKey: [key], enabled: !!ctx.myFranchiseId && cut != null });
  return { key, data: ctx.myFranchiseId ? data : undefined };
}

/** The players on my roster that carry a keeper's K on the hosted phone's Team tab (keeperCost.keeperMarkIds). */
export function useKeeperMarks(ctx: PanelCtx): Set<string> {
  const { data } = useKeepers(ctx);
  return useMemo(() => keeperMarkIds(data), [data]);
}

/** What the hosted phone's one Keepers line shows: "Keepers", "3 of 10", the deadline, Declare. */
export interface KeepersLineFacts { label: string; /** The whole line, as the desktop prints it: "5 of 10 declared. Deadline Mon, Mar 1, 11:59 PM ET." */ sentence: string; figure: string; meta: string; action: string | null; onAction: () => void }

/** Keeper declarations before the deadline (extra). Team tab, keeper leagues and dynasty releases. `hosted`: the hosted
 *  phone draws the line in its own look from the same read and the same Declare. */
export function KeepersPanel({ ctx, compact = false, hosted }: { ctx: PanelCtx; compact?: boolean; hosted?: (k: KeepersLineFacts) => ReactNode }) {
  const { key, data } = useKeepers(ctx);
  const [open, setOpen] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  if (!keepersLineOn(data)) return null;
  const lockedWords = keepersLockedWords(data);
  const kept = data.players.filter((p: any) => p.keeper);
  const released = data.players.length - kept.length;
  const declare = () => { if (!openPickMyKeepers(ctx, data.mode === "release")) setOpen(true); };
  const sentence = data.mode === "release"
    ? `${released ? `${released} to be released.` : "Every player stays."} Deadline ${fmtDay(data.deadline)}.${data.values?.line ? ` ${data.values.line}` : ""}`
    : lockedWords ? lockedWords.sentence
    : `${keeperSpots(data.players, data.count).used} of ${data.count} declared. ${data.open ? `Deadline ${fmtDay(data.deadline)}, ${KEEPER_DEADLINE_TIME}.` : `Deadline ${fmtDay(data.deadline)} has passed.`}`;
  if (hosted) {
    const release = data.mode === "release";
    const days = typeof data.daysLeft === "number" && data.daysLeft > 0 ? ` · ${data.daysLeft} Day${data.daysLeft === 1 ? "" : "s"} Left` : "";
    return (
      <>
        {hosted({
          label: release ? "Release Players" : "Keepers",
          sentence,
          figure: lockedWords ? lockedWords.figure : release ? `${released} to Release` : `${keeperSpots(data.players, data.count).used} of ${data.count}`,
          meta: lockedWords ? lockedWords.meta : data.open ? `Deadline ${fmtIsoMonthDay(data.deadline)}${days}` : `Deadline ${fmtIsoMonthDay(data.deadline)} Passed`,
          action: data.open ? (release ? "Release" : "Declare") : null,
          onAction: declare,
        })}
        {open && <KeepersSheet ctx={ctx} state={data} queryKey={key} onClose={() => setOpen(false)} />}
      </>
    );
  }
  return (
    <div className={`${pad} py-3 text-[13px]`}>
      <div className="flex items-center justify-between gap-3">
        <span><b>{data.mode === "release" ? "Release Players" : "Keepers"}</b> {sentence}</span>
        {data.open && <SmallButton variant="outline" onClick={declare}>{data.mode === "release" ? "Release" : "Declare"}</SmallButton>}
      </div>
      {open && <KeepersSheet ctx={ctx} state={data} queryKey={key} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The My Team rail's Keepers card: the players you keep and what each
 *  costs, the spots still open, the deadline and how many teams have declared. Before the deadline only; your own team
 *  only (the rail never draws it on a rival's team). A dynasty release keeps everyone it does not release, so it counts
 *  who stays instead of naming them.
 */
export function KeepersRailCard({ ctx }: { ctx: PanelCtx }) {
  const { key, data } = useKeepers(ctx);
  const [open, setOpen] = useState(false);
  // Position and club: the roster the keeper values already read (KeeperValue), where the league has one.
  const priced = keeperOutlookKind({ kind: ctx.kind, leagueType: ctx.leagueType, settings: ctx.settings }) != null;
  const { data: outlook } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/keeper-outlook?team=${encodeURIComponent(ctx.myFranchiseId ?? "")}`], enabled: priced && !!ctx.myFranchiseId && !!data?.open && data.mode !== "release", staleTime: 5 * 60_000 });
  if (!data?.mode || !data.open) return null;
  const release = data.mode === "release";
  const kept: any[] = data.players.filter((p: any) => p.keeper);
  const who = new Map<string, any>((outlook?.team?.rows ?? []).map((r: any) => [r.playerId, r]));
  const spots = keeperSpots(data.players, data.count);
  return (
    <Card>
      <CardHead title={release ? "Release Players" : "Keepers"}
        right={<><span className="text-[12px] text-muted-foreground">{release ? `${kept.length} of ${data.players.length} Stay` : `${spots.used} of ${data.count}`}</span><SmallButton variant="outline" size="xs" onClick={() => { if (!openPickMyKeepers(ctx, release)) setOpen(true); }}>{release ? "Release" : kept.length ? "Change" : "Declare"}</SmallButton></>} />
      {!release && kept.map((p) => { const r = who.get(p.playerId); return <div key={p.playerId} className={RAIL_ROW}><span className="min-w-0 flex-1"><RailPlayer line id={p.playerId} name={p.name} positions={r?.pos} team={r?.mlb} /></span>{p.cost && <b className="whitespace-nowrap tabular-nums">{p.cost}</b>}</div>; })}
      <div className={!release && kept.length ? "border-t border-border/70" : ""}>
        {!release && <RailFact label="Open Keeper Spots" value={spots.open} />}
        <RailFact label="Deadline" value={`${fmtDay(data.deadline)}, ${KEEPER_DEADLINE_TIME}`} />
        {!release && data.teams?.of > 0 && <RailFact label="Teams Declared" value={`${data.teams.declared} of ${data.teams.of}`} />}
        {release && data.values?.underWater > 0 && <RailFact label={UNDER_WATER} value={<span className="text-destructive">{data.values.underWater}</span>} />}
      </div>
      {open && <KeepersSheet ctx={ctx} state={data} queryKey={key} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function KeepersSheet({ ctx, state, queryKey, onClose }: { ctx: PanelCtx; state: any; queryKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const release = state.mode === "release";
  const [sel, setSel] = useState<Set<string>>(new Set(state.players.filter((p: any) => p.keeper).map((p: any) => p.playerId)));
  const [busy, setBusy] = useState(false);
  // A release keeps any number; a keeper count caps the set, and a free Minors keeper uses no spot (keeperSheetCanAdd).
  const toggle = (id: string) => setSel((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else if (keeperSheetCanAdd(state.mode, state.players, n, id, state.count)) n.add(id); else toast({ title: keeperLimitMessage(state.count) }); return n; });
  const save = async () => {
    setBusy(true);
    try { await apiRequest("PUT", `/api/hosted/leagues/${ctx.leagueId}/keepers`, { playerIds: Array.from(sel) }); toast({ title: release ? "Releases saved" : "Keepers declared" }); qc.invalidateQueries({ queryKey: [queryKey] }); onClose(); }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  // Beside each player: his salary after the raise and his surplus at it (Phase 2), else what keeping him costs.
  const items = state.players.map((p: any) => ({ id: p.playerId, label: p.name, sub: p.value ?? p.cost ?? undefined, disabled: !!p.signed, note: p.signed ? KEEPER_SIGNED_NOTE : p.underWater ? UNDER_WATER : undefined, warn: !!p.underWater && !p.signed }));
  const underWater: string[] = release ? state.players.filter((p: any) => p.underWater && !p.signed).map((p: any) => String(p.playerId)) : [];
  const markUnderWater = () => setSel((prev) => { const n = new Set(prev); for (const id of underWater) n.delete(id); return n; });
  return (
    <Sheet title={keeperSheetTitle(state.mode, state.count)} onClose={onClose}>
      {release && <div className="mb-2 text-[12px] text-muted-foreground">{keeperSheetIntro(state.mode, state.deadline)}</div>}
      {state.values?.note && <div className="mb-2 text-[12px] text-muted-foreground">{state.values.note}</div>}
      {underWater.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-[12px]">
          <span className="min-w-0 font-semibold text-destructive">{state.values?.line}</span>
          <SmallButton variant="outline" onClick={markUnderWater} disabled={underWater.every((id) => !sel.has(id))}>{MARK_UNDER_WATER}</SmallButton>
        </div>
      )}
      <PickList label={keeperSheetCount(state.mode, state.mode === "release" ? sel.size : keeperSheetCounted(state.players, sel), state.players.length, state.count)}items={items} selected={sel} onToggle={toggle} empty="No players on your roster" />
      <div className="mt-2 text-[12px] text-muted-foreground">{keeperSheetFooter(state.mode, state.deadline)}</div>
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={save} disabled={busy}>{busy ? "Saving" : release ? "Save Releases" : "Save Keepers"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}
