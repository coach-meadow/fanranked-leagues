/**
 * Season rollover on the dynasty shell (dynasty build plan 4.4). Keeper declarations live in ./KeepersPanel; the
 * league's past seasons in the League History hub (./LeagueHistoryHub). Fun primitives only.
 */
import { useState } from "react";
import { trackLeagueRolledOver } from "@/lib/analytics";
import { invalidateLeague } from "./leagueKeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton, Section, SheetActions, LoadError } from "./AppShell";
import { Sheet, Field, inputCls, errMsg } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";
import { SubHead } from "./SettingsGroups";
import { PARTNER_URL_MAX, TREASURY_PARTNER_NAME, type DuesCollection } from "@shared/hosted/duesCollection";
import { settingsHref } from "@shared/hosted/whatsNew";
import { goWithin } from "./SetupChecklist";
import { openLeagueView } from "./tabParam";
import { keeperCutKind, KEEPER_CUT_DRAFTED, keeperCutWords, keeperCutLockedLine, KEEPER_CUT_UNDO_CONFIRM } from "@shared/hosted/keeperCost";
import { ROLLOVER_UNDO_CONFIRM, ROLLOVER_SHEET_COPY, ROLLOVER_WARNINGS_COPY, rolloverAwardsLine, rolloverButton, rolloverConfirmPrompt, rolloverDoneLines, rolloverDuesField, rolloverEarlyLine, rolloverLeavingLine, rolloverPicksLine, rolloverSummary } from "@shared/hosted/rolloverCopy";

/**
 * Commissioner: lock the keeper declarations and release the rest (onboarding gap 3, Sep 24 2026). Settings > Offseason.
 * A dynasty salary league that keeps everyone locks its salaries and releases the players its teams released instead.
 */
export function KeeperCutTool({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/keepers/cut`;
  // A keeper count declares keepers; a dynasty salary league that keeps everyone releases instead.
  const kind = keeperCutKind({ kind: ctx.kind ?? "dynasty", leagueType: ctx.leagueType, settings: ctx.settings });
  const { data } = useQuery<any>({ queryKey: [key], enabled: ctx.isCommissioner && kind != null });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [busy, setBusy] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  if (!ctx.isCommissioner || !data || !data.applies) return null;
  const done = data.cutSeason === ctx.seasonYear;
  const releases = data.kind === "releases";
  const words = keeperCutWords(data, ctx.seasonYear);
  // A league that drafted before its deadline has nothing to lock this season: the row says so, with no button.
  if (data.drafted) return <div className={`${pad} py-3 text-[13px]`}><SubHead>{words.title}</SubHead><div className="text-muted-foreground">{KEEPER_CUT_DRAFTED}</div></div>;
  const run = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", key, {}); const j = await r.json();
      toast({ title: keeperCutLockedLine(data.kind, j) });
      setConfirm(false); qc.invalidateQueries({ queryKey: [key] }); invalidateLeague(qc, ctx.leagueId);
    } catch (e) { toast({ title: "Not locked", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  // Undo Keeper Cut: the server says whether this season's cut can be undone (until the draft starts).
  const undo = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `${key}/undo`, {}); const j = await r.json();
      toast({ title: "Keeper cut undone", description: j.note });
      setUndoing(false); qc.invalidateQueries({ queryKey: [key] }); invalidateLeague(qc, ctx.leagueId);
    } catch (e) { toast({ title: "Not undone", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className={`${pad} py-3 text-[13px]`}>
      <SubHead hint={words.line}>{words.title}</SubHead>
      {!done && (confirm
        ? <div className="flex flex-wrap items-center gap-2"><span>{words.confirmLine}</span><SmallButton onClick={run} disabled={busy}>{busy ? "Locking" : releases ? "Yes, Lock Salaries" : "Yes, Lock Keepers"}</SmallButton><SmallButton variant="outline" onClick={() => setConfirm(false)}>Not Yet</SmallButton></div>
        : <SmallButton variant="outline" onClick={() => setConfirm(true)}>{releases ? "Lock Salaries…" : "Lock Keepers…"}</SmallButton>)}
      {done && data.undo?.allowed && (undoing
        ? <div className="flex flex-wrap items-center gap-2"><span>{KEEPER_CUT_UNDO_CONFIRM}</span><SmallButton onClick={undo} disabled={busy}>{busy ? "Undoing" : "Yes, Undo the Cut"}</SmallButton><SmallButton variant="outline" onClick={() => setUndoing(false)}>Not Yet</SmallButton></div>
        : <SmallButton variant="outline" onClick={() => setUndoing(true)}>Undo Keeper Cut…</SmallButton>)}
      {done && !data.undo?.allowed && data.undo?.reason && <div className="text-[12px] text-muted-foreground">{data.undo.reason}</div>}
    </div>
  );
}

/** Commissioner: what the rollover does, then one confirm. Lives on the Settings tab. */
export function RolloverPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/rollover`;
  const { data, error, refetch } = useQuery<any>({ queryKey: [key], enabled: ctx.isCommissioner });
  const [open, setOpen] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  if (!ctx.isCommissioner) return null;
  if (!data && error) return <LoadError error={error} retry={() => void refetch()} pad={pad} />;
  if (!data) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading the season.</div>;
  const can = data.state === "in_season" || data.state === "offseason";
  return (
    <div>
      <div className={`${pad} py-3 text-[13px]`}>
        <div className="font-semibold">{data.season} season{can ? "" : ` (${String(data.state).replace("_", " ")})`}</div>
        <div className="mt-1 text-muted-foreground">{rolloverSummary(data)}</div>
        <div className="mt-2">{compact ? <BigButton onClick={() => setOpen(true)} disabled={!can || !data.archiveOn}>Roll Over to {data.nextSeason}</BigButton> : <SmallButton onClick={() => setOpen(true)} disabled={!can || !data.archiveOn}>Roll Over to {data.nextSeason}</SmallButton>}</div>
        {data.undo && <RolloverUndo ctx={ctx} undo={data.undo} queryKey={key} />}
      </div>
      {open && <RolloverSheet ctx={ctx} preview={data} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Undo Rollover (every league, Nov 16 2026): for 48 hours after the rollover, back to its backup with one confirm. */
function RolloverUndo({ ctx, undo, queryKey }: { ctx: PanelCtx; undo: { allowed: boolean; reason: string | null; season: number | null }; queryKey: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  if (undo.season == null) return null;
  if (!undo.allowed) return undo.reason ? <div className="mt-2 text-[12px] text-muted-foreground">{undo.reason}</div> : null;
  const run = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/rollover/undo`, {}); const j = await r.json();
      toast({ title: "Rollover undone", description: j.note });
      setConfirm(false); qc.invalidateQueries({ queryKey: [queryKey] }); invalidateLeague(qc, ctx.leagueId);
    } catch (e) { toast({ title: "Not undone", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-2">
      {confirm
        ? <div className="flex flex-wrap items-center gap-2"><span>{ROLLOVER_UNDO_CONFIRM}</span><SmallButton onClick={run} disabled={busy}>{busy ? "Undoing" : "Yes, Undo the Rollover"}</SmallButton><SmallButton variant="outline" onClick={() => setConfirm(false)}>Not Yet</SmallButton></div>
        : <SmallButton variant="outline" onClick={() => setConfirm(true)}>Undo Rollover…</SmallButton>}
    </div>
  );
}

function RolloverSheet({ ctx, preview, onClose }: { ctx: PanelCtx; preview: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [dues, setDues] = useState(preview.duesAmount != null ? String(preview.duesAmount) : "");
  // Who collects. A treasury partner league usually renews there too, so the link is asked again.
  const collection: DuesCollection | null = preview.duesCollection ?? null;
  const partner = collection?.mode === "partner";
  const [partnerUrl, setPartnerUrl] = useState<string>(collection?.partnerUrl ?? "");
  const [busy, setBusy] = useState(false);
  // WP7 7.2: a rollover that finished with warnings stays open so the commissioner reads what did not run.
  const [warnings, setWarnings] = useState<string[] | null>(null);
  // COMM-5: a season that is not over asks a second time, by typing the league name (like Delete), before it sends force.
  const early: string | null = preview.earlyReason ?? null;
  const leagueName = ctx.leagueName ?? "";
  const [typed, setTyped] = useState("");
  const confirmed = !early || (leagueName !== "" && typed.trim() === leagueName);
  const run = async () => {
    setBusy(true);
    try {
      // A changed partner link is saved first, so a bad link stops here before the season moves.
      if (partner && partnerUrl.trim() !== (collection?.partnerUrl ?? "")) {
        await apiRequest("PATCH", `/api/hosted/leagues/${ctx.leagueId}/settings`, { dues: { ...(ctx.settings?.dues ?? {}), collect: "partner", partnerUrl: partnerUrl.trim() } });
      }
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/rollover`, { duesAmount: dues.trim() === "" ? null : Number(dues), ...(early ? { force: true } : {}) });
      const j = await r.json();
      trackLeagueRolledOver(String(ctx.leagueId));
      const list: string[] = Array.isArray(j.warnings) ? j.warnings : [];
      const done = rolloverDoneLines({ nextSeason: j.nextSeason, released: j.released, picksCreated: j.picksCreated, duesOpened: j.duesOpened, warnings: list });
      toast({ title: done.title, description: done.line });
      invalidateLeague(qc, ctx.leagueId);
      if (list.length) setWarnings(list); else onClose();
    } catch (e) { toast({ title: "Rollover failed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  if (warnings) {
    // COMM-6: each step that did not finish names where it is run by hand.
    const go = (to: () => void) => { onClose(); to(); };
    const fixFor = (w: string) => w.startsWith("Future picks")
      ? <> Run it again: <button type="button" onClick={() => go(() => goWithin(settingsHref("offseason", "futurePicks")))} className="font-bold text-primary hover:underline">Settings › Offseason › Future Draft Picks, Generate Picks</button>.</>
      : w.startsWith("Next season's dues")
        ? <> Open them by hand: <button type="button" onClick={() => go(() => openLeagueView("dues"))} className="font-bold text-primary hover:underline">the Dues box, Open Dues</button>.</>
        : null;
    return (
      <Sheet title={ROLLOVER_WARNINGS_COPY.title(preview.nextSeason)} onClose={onClose}>
        <div className="text-[13px]">{ROLLOVER_WARNINGS_COPY.intro}</div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px]">
          {warnings.map((w) => <li key={w}>{w}{fixFor(w)}</li>)}
        </ul>
        <SheetActions>
          <BigButton onClick={onClose}>Done</BigButton>
        </SheetActions>
      </Sheet>
    );
  }
  return (
    <Sheet title={ROLLOVER_SHEET_COPY.title(preview.nextSeason)} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <SubHead className="mb-1">{ROLLOVER_SHEET_COPY.standings}</SubHead>
          <div className="max-h-44 overflow-y-auto rounded-md border border-border text-[13px]">
            {preview.standings.map((s: any) => <div key={s.franchiseId} className="flex justify-between border-b border-border/70 px-2.5 py-1.5 last:border-0"><span><span className="mr-1.5 tabular-nums text-muted-foreground">{s.rank}</span>{s.name}</span><span className="tabular-nums text-muted-foreground">{s.line}</span></div>)}
          </div>
          <div className="mt-1 text-[12px] text-muted-foreground">{rolloverAwardsLine(preview.awards)}</div>
        </div>
        <div>
          <SubHead className="mb-1">{ROLLOVER_SHEET_COPY.leaving}</SubHead>
          <div className="max-h-44 overflow-y-auto rounded-md border border-border text-[13px]">
            <div className="px-2.5 py-1.5 text-muted-foreground">{rolloverLeavingLine(preview)}</div>
            {/* A contract league: every contract that runs out, by team. */}
            {preview.contracts?.expiring?.map((c: any) => <div key={`${c.teamId}:${c.playerId}`} className="flex justify-between gap-2 border-t border-border/70 px-2.5 py-1.5"><span>{c.name} <span className="text-muted-foreground">{c.teamName}</span></span><span className="whitespace-nowrap tabular-nums text-muted-foreground">{c.term}</span></div>)}
          </div>
        </div>
        <Field label={rolloverDuesField(preview.nextSeason, partner).label} hint={rolloverDuesField(preview.nextSeason, partner).hint}><input type="number" min={0} value={dues} onChange={(e) => setDues(e.target.value)} className={inputCls} /></Field>
        {partner && (
          <Field label={`${TREASURY_PARTNER_NAME} Link for ${preview.nextSeason}`} hint={`Renew the league on ${TREASURY_PARTNER_NAME}, then paste its page here so managers can pay.`}><input type="url" inputMode="url" value={partnerUrl} maxLength={PARTNER_URL_MAX} onChange={(e) => setPartnerUrl(e.target.value)} className={inputCls} placeholder="https://" /></Field>
        )}
        <div className="text-[12px] text-muted-foreground sm:pt-6">{rolloverPicksLine(preview)}</div>
      </div>
      {early && (
        <div className="mt-3 rounded-md border border-destructive/50 px-3 py-2 text-[13px]" data-testid="rollover-early">
          <div>{rolloverEarlyLine(early)}</div>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={rolloverConfirmPrompt(leagueName)} aria-label="League name to confirm" className={`${inputCls} mt-2`} />
        </div>
      )}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={run} disabled={busy || !confirmed}>{busy ? "Rolling Over" : rolloverButton(preview.nextSeason, !!early)}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

export { Section };
