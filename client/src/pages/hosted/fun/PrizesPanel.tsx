/**
 * Prize board: every prize the league pays beyond the
 * standings split, its dollars, and who wins or leads it. The commissioner
 * edits the list, picks side-prize winners and marks prizes paid (a record
 * only; no money moves).
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { prizePaidNote } from "@shared/hosted/duesCollection";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, Section, fmtMoney } from "./AppShell";
import { smallInputCls, errMsg } from "./Sheet";
import { InfoTip } from "./InfoTip";
import { useFramePad } from "./leagueFrame";
import { CardBand } from "./leagueTeamParts";
import type { PanelCtx } from "./TradesPanel";
import { PRIZE_KIND_LABELS, maxPrizePlace, prizeWinnerLine, prizesPotLine, type PrizeKind } from "@shared/hosted/prizes";

type Kind = PrizeKind;
const KIND_LABELS: Record<Kind, string> = PRIZE_KIND_LABELS;
interface Draft { id: string; name: string; kind: Kind; money: string; unit: "$" | "%"; place: string; week: string; stat: string; winnerFranchiseId?: string | null }

const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const toDraft = (p: any): Draft => ({ id: p.id, name: p.name, kind: p.kind, money: p.amount != null ? String(p.amount) : p.pct != null ? String(p.pct) : "", unit: p.amount != null ? "$" : "%", place: p.place != null ? String(p.place) : "", week: p.week != null ? String(p.week) : "", stat: p.stat ?? "", winnerFranchiseId: p.winnerFranchiseId ?? null });
const fromDraft = (d: Draft) => ({
  id: d.id, name: d.name.trim(), kind: d.kind,
  amount: d.unit === "$" && d.money !== "" ? Number(d.money) : null,
  pct: d.unit === "%" && d.money !== "" ? Number(d.money) : null,
  place: d.kind === "standings" && d.place !== "" ? Number(d.place) : null,
  week: d.kind === "weekly_high" && d.week !== "" ? Number(d.week) : null,
  stat: d.kind === "season_stat" ? d.stat || null : null,
  winnerFranchiseId: d.kind === "side" ? d.winnerFranchiseId ?? null : null,
});

export function PrizesPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/prizes`;
  const { data } = useQuery<any>({ queryKey: [key] });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const framePad = useFramePad();
  const pad = compact ? "px-4" : framePad;
  /** The part's own head: the phone's Bebas section, the desktop card's band. */
  const head = (right?: ReactNode) => (compact ? <Section label="Prizes" right={right} /> : <CardBand label="Prizes" right={right} />);
  // Standings places reach the league's team count (leagues run up to 64 teams).
  const maxPlace = maxPrizePlace(ctx.franchises.length || null);
  const refresh = () => qc.invalidateQueries({ queryKey: [key] });
  const call = async (method: string, url: string, body: any, fail: string) => {
    setBusy(true);
    try { await apiRequest(method, url, body); refresh(); return true; }
    catch (e) { toast({ title: fail, description: errMsg(e), variant: "destructive" }); return false; }
    finally { setBusy(false); }
  };
  if (!data) return null;
  const prizes: any[] = data.prizes ?? [];
  if (prizes.length === 0 && !ctx.isCommissioner) return null;
  const cats: string[] = data.categories ?? [];
  const save = async () => { if (drafts && (await call("PUT", key, { prizes: drafts.map(fromDraft) }, "Prizes not saved"))) setDrafts(null); };
  const set = (i: number, patch: Partial<Draft>) => setDrafts((ds) => ds!.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  if (drafts) {
    return (
      <>
        {head()}
        <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>A prize pays a fixed amount or a percent of the collected pot. Percents across prizes cannot pass 100.<InfoTip k="prizes" /></div>
        {drafts.map((d, i) => (
          <div key={d.id} className={`flex flex-wrap items-center gap-2 border-b border-border/70 ${pad} py-2 text-[13px]`}>
            <input aria-label="Prize Name" placeholder="Prize name" maxLength={60} className={`${smallInputCls} min-w-[140px] flex-1`} value={d.name} onChange={(e) => set(i, { name: e.target.value })} />
            <select aria-label="Prize Kind" className={smallInputCls} value={d.kind} onChange={(e) => set(i, { kind: e.target.value as Kind })}>
              {(Object.keys(KIND_LABELS) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select>
            {d.kind === "standings" && <input type="number" min={1} max={maxPlace} aria-label="Place" placeholder="Place" className={`${smallInputCls} w-16`} value={d.place} onChange={(e) => set(i, { place: e.target.value })} />}
            {d.kind === "weekly_high" && <input type="number" min={1} max={30} aria-label="Week" placeholder="Best week" className={`${smallInputCls} w-24`} value={d.week} onChange={(e) => set(i, { week: e.target.value })} />}
            {d.kind === "season_stat" && (
              <select aria-label="Category" className={smallInputCls} value={d.stat} onChange={(e) => set(i, { stat: e.target.value })}>
                <option value="">Category</option>
                {cats.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
            <span className="flex items-center gap-1">
              <input type="number" min={0} aria-label="Prize Amount" className={`${smallInputCls} w-20 text-right tabular-nums`} value={d.money} onChange={(e) => set(i, { money: e.target.value })} />
              <select aria-label="Amount Unit" className={smallInputCls} value={d.unit} onChange={(e) => set(i, { unit: e.target.value as "$" | "%" })}><option value="$">$</option><option value="%">% of pot</option></select>
            </span>
            <SmallButton variant="ghost" size="xs" onClick={() => setDrafts((ds) => ds!.filter((_, j) => j !== i))}>Remove</SmallButton>
          </div>
        ))}
        <div className={`${pad} flex flex-wrap gap-2 py-2`}>
          <SmallButton variant="outline" onClick={() => setDrafts((ds) => [...ds!, { id: newId(), name: "", kind: "weekly_high", money: "", unit: "$", place: "", week: "", stat: "" }])} disabled={drafts.length >= 30}>Add Prize</SmallButton>
          <SmallButton onClick={save} disabled={busy || drafts.some((d) => !d.name.trim() || d.money === "")}>Save Prizes</SmallButton>
          <SmallButton variant="ghost" onClick={() => setDrafts(null)}>Cancel</SmallButton>
        </div>
      </>
    );
  }

  return (
    <>
      {head(ctx.isCommissioner ? <SmallButton variant="ghost" size="xs" onClick={() => setDrafts(prizes.map(toDraft))}>{prizes.length ? "Edit" : "Add Prizes"}</SmallButton> : undefined)}
      {prizes.length === 0 ? (
        <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>No prizes yet. Add weekly high scores, category leaders or side bets beside the payouts.</div>
      ) : (
        <>
          <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>{prizesPotLine(data)}</div>
          {prizes.map((p: any, i: number) => (
            <div key={p.id} className={`border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-semibold">{p.name} <span className="font-normal text-muted-foreground">{KIND_LABELS[p.kind as Kind] ?? p.kind}</span></span>
                <span className="tabular-nums"><b>{fmtMoney(p.amountDue)}</b>{p.amount == null && p.pct != null && <span className="text-muted-foreground"> ({p.pct}%)</span>}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
                <span>
                  {p.kind === "side" && ctx.isCommissioner ? (
                    <select aria-label={`Winner of ${p.name}`} className={smallInputCls} value={p.winnerFranchiseId ?? ""} disabled={busy} onChange={(e) => call("POST", `${key}/${p.id}/winner`, { franchiseId: e.target.value || null }, "Winner not saved")}>
                      <option value="">Pick a winner</option>
                      {ctx.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                  ) : (
                    <span className={p.status === "won" ? "font-bold text-primary" : ""}>{prizeWinnerLine(p)}</span>
                  )}
                  <span className="ml-2 text-muted-foreground">{p.detail}</span>
                </span>
                {ctx.isCommissioner ? (
                  <label className="flex items-center gap-1.5 text-muted-foreground"><input type="checkbox" checked={!!p.paid} disabled={busy} onChange={(e) => call("POST", `${key}/${p.id}/paid`, { paid: e.target.checked }, "Not changed")} className="h-4 w-4 accent-[hsl(var(--primary))]" />Paid</label>
                ) : p.paid ? <span className="font-bold text-primary">Paid</span> : null}
              </div>
            </div>
          ))}
          {ctx.isCommissioner && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{prizePaidNote(data.collection)}</div>}
        </>
      )}
    </>
  );
}
