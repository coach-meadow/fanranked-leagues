/**
 * League dues on the shell (dynasty build plan 5.5): who has paid, the
 * pot, and the payout split by the final order. The commissioner opens a
 * season, sets what each team owes, marks teams paid, takes part payments,
 * waives, refunds (a record only) and undoes a mark; a manager pays by card
 * when the league has a payout account. The prize board sits underneath.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { duesRemindLine } from "@shared/hosted/duesCollection";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton, Section, fmtMoney } from "./AppShell";
import { Field, inputCls, smallInputCls, errMsg } from "./Sheet";
import { PrizesPanel } from "./PrizesPanel";
import type { PanelCtx } from "./TradesPanel";
import { goWithin } from "./SetupChecklist";
import { DUES_STATUS_WORD, duesHeldTag, duesOwed, duesPaidLine, duesStatusLabel, howToPayLine, payButtonLabel, type DuesCollection } from "@shared/hosted/duesCollection";
import { PAYOUTS_HEADING, PAYOUTS_LABEL, payoutPotLine } from "@shared/hosted/payouts";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";

export const SETTINGS_MONEY = "?tab=settings&settings=league&group=money";

const statusTone = (s: string) => s === "paid" ? "font-bold text-primary" : s === "pending" ? "text-amber-700" : "text-muted-foreground";

/** Pay by Card: today's checkout route, then off to the card page; a league without card payments says so. */
export async function startDuesCheckout(leagueId: string, toast: ReturnType<typeof useToast>["toast"], setBusy: (b: boolean) => void) {
  setBusy(true);
  try { const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/dues/checkout`, {}); const j = await r.json(); if (j.url) window.location.href = j.url; }
  catch { toast({ title: "Card payments are not set up", description: "Pay the commissioner directly; they mark you paid here.", variant: "destructive" }); }
  finally { setBusy(false); }
}

/** The dues reads and the commissioner's moves on them, shared by the phone's panel below and the desktop's DuesCard. */
export function useDues(ctx: PanelCtx) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/dues`;
  const payKey = `/api/hosted/leagues/${ctx.leagueId}/dues/payouts`;
  const { data, error, refetch } = useQuery<any>({ queryKey: [key] });
  const { data: pay } = useQuery<any>({ queryKey: [payKey] });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  // Inline edits: a team's own amount, and a part payment being entered.
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [part, setPart] = useState<{ franchiseId: string; value: string } | null>(null);
  const fname = (id: string | null) => ctx.franchises.find((f) => f.id === id)?.name ?? "Team";
  const refresh = () => {
    for (const k of [key, payKey, `/api/hosted/leagues/${ctx.leagueId}/prizes`]) qc.invalidateQueries({ queryKey: [k] });
  };
  const run = async (fn: () => Promise<any>, fail: string, ok?: (j: any) => string | null) => {
    setBusy(true);
    try { const r = await fn(); const j = await r.json().catch(() => ({})); const msg = ok?.(j); if (msg) toast({ title: msg }); refresh(); return true; }
    catch (e) { toast({ title: fail, description: errMsg(e), variant: "destructive" }); return false; }
    finally { setBusy(false); }
  };
  const open = () => run(() => apiRequest("POST", `${key}/open`, { amount: Number(amount) }), "Could not open dues", () => `Dues open for ${ctx.seasonYear}`);
  const markPaid = (franchiseId: string) => run(() => apiRequest("POST", `${key}/mark-paid`, { franchiseId }), "Not marked");
  const setStatus = (franchiseId: string, status: "waived" | "refunded" | "pending") => run(() => apiRequest("POST", `${key}/status`, { franchiseId, status }), "Not changed");
  const saveAmount = async (franchiseId: string) => {
    const v = edit[franchiseId];
    if (v == null) return;
    const ok = await run(() => apiRequest("POST", `${key}/amounts`, { amounts: { [franchiseId]: v.trim() === "" ? "" : Number(v) } }), "Amount not saved");
    if (ok) setEdit((e) => { const n = { ...e }; delete n[franchiseId]; return n; });
  };
  const recordPart = async () => {
    if (!part) return;
    const ok = await run(() => apiRequest("POST", `${key}/payment`, { franchiseId: part.franchiseId, amount: Number(part.value) }), "Payment not recorded", (j) => j.complete ? `${fname(part.franchiseId)} is paid in full` : `${fmtMoney(j.total)} of ${fmtMoney(j.of)} recorded`);
    if (ok) setPart(null);
  };
  const remind = () => run(() => apiRequest("POST", `${key}/remind`, {}), "Reminders not sent", (j) => duesRemindLine({ sent: Number(j.sent) || 0, skipped: Number(j.skipped) || 0 }));
  const checkout = () => startDuesCheckout(ctx.leagueId, toast, setBusy);
  return { data, error, refetch, pay, amount, setAmount, busy, edit, setEdit, part, setPart, fname, open, markPaid, setStatus, saveAmount, recordPart, remind, checkout };
}

/** The phone's Dues screen; the desktop League tab draws DuesCard. */
export function DuesPanel({ ctx }: { ctx: PanelCtx }) {
  const { data, pay, amount, setAmount, busy, edit, setEdit, part, setPart, fname, open, markPaid, setStatus, saveAmount, recordPart, remind, checkout } = useDues(ctx);
  const pad = "px-4";
  if (!data) return null;
  const rows: any[] = data.rows ?? [];
  // Who collects: the commissioner on this page, or the treasury partner behind a link.
  const collection: DuesCollection | null = data.collection ?? null;
  const partner = collection?.mode === "partner";
  const held = collection ? duesHeldTag(collection) : null;
  const mine = rows.find((r) => r.franchiseId === ctx.myFranchiseId);
  const anyDue = rows.some((r) => r.status === "pending");
  const mineLine = !mine ? "" : mine.status === "paid" ? " · yours: paid" : mine.status === "pending" ? ` · yours: ${fmtMoney(duesOwed(mine))} due` : ` · yours: ${DUES_STATUS_WORD[mine.status] ?? mine.status}`;
  return (
    <div>
      {rows.length === 0 ? (
        <div className={`${pad} py-3 text-[13px]`}>
          <div className="text-muted-foreground">No dues opened for {ctx.seasonYear}.</div>
          {ctx.isCommissioner && <>
            <div className="mt-2 flex items-end gap-2"><Field label={SETTINGS_HELP.duesPerTeam.label} help="duesPerTeam" hint="Teams with a Team Amount keep it."><input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} /></Field><BigButton onClick={open} disabled={busy || !(Number(amount) > 0)}>Open Dues</BigButton></div>
          </>}
        </div>
      ) : (
        <>
          <div className={`${pad} flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[13px]`}>
            <span><b>{duesPaidLine(data)}</b> · {fmtMoney(data.collected)} of {fmtMoney(data.expected ?? data.collected)} collected{mineLine}</span>
            {/* A partner league pays on the partner's page. Otherwise the card button needs the league's payout account
                (the dues GET says so); without one the member pays the commissioner. */}
            {mine && mine.status === "pending" && !(Number(mine.paidAmount) > 0) && (partner && collection
              ? (collection.partnerUrl
                ? <><a href={collection.partnerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-md bg-primary px-2.5 py-1 text-[12px] font-semibold text-primary-foreground">{payButtonLabel(collection)}</a><span className="text-muted-foreground">{held} until payout.</span></>
                : <span className="text-muted-foreground">{howToPayLine(collection)}</span>)
              : data.cardPayments ? <SmallButton onClick={checkout} disabled={busy}>Pay by Card</SmallButton> : <span className="text-muted-foreground">Pay the commissioner directly.</span>)}
            {ctx.isCommissioner && anyDue && <SmallButton variant="outline" onClick={remind} disabled={busy}>Remind Unpaid Teams</SmallButton>}
          </div>
          {ctx.isCommissioner && partner && collection && !collection.partnerUrl && (
            <div className={`${pad} pb-2 text-[12px]`}>
              <button type="button" onClick={() => goWithin(SETTINGS_MONEY)} className="font-bold text-primary">Add Your {collection.partnerName} Link</button>
              <span className="text-muted-foreground"> so managers can pay there.</span>
            </div>
          )}
          {rows.map((r, i) => {
            const partPaid = r.status === "pending" && Number(r.paidAmount) > 0;
            const editing = edit[r.franchiseId];
            const canEdit = ctx.isCommissioner && (r.status === "pending" || r.status === "waived");
            return (
              <div key={r.id} className={`border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className={r.franchiseId === ctx.myFranchiseId ? "font-bold text-primary" : "font-semibold"}>{fname(r.franchiseId)}</span>
                  <span className="flex flex-wrap items-center justify-end gap-2">
                    {canEdit ? (
                      <input type="number" min={0} aria-label={`Team Amount for ${fname(r.franchiseId)}`} className={`${smallInputCls} w-20 text-right tabular-nums`} value={editing ?? String(Number(r.amount))} onChange={(e) => setEdit((x) => ({ ...x, [r.franchiseId]: e.target.value }))} onBlur={() => saveAmount(r.franchiseId)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
                    ) : <span className="tabular-nums text-muted-foreground">{fmtMoney(r.amount)}</span>}
                    {partPaid && <span className="tabular-nums text-muted-foreground">{fmtMoney(r.paidAmount)} in</span>}
                    <span className={statusTone(r.status)}>{duesStatusLabel(r.status, r.method)}</span>
                    {ctx.isCommissioner && r.status === "pending" && <>
                      <SmallButton variant="outline" size="xs" onClick={() => markPaid(r.franchiseId)} disabled={busy}>Mark Paid</SmallButton>
                      <SmallButton variant="outline" size="xs" onClick={() => setPart({ franchiseId: r.franchiseId, value: "" })} disabled={busy}>Part Payment</SmallButton>
                      <SmallButton variant="ghost" size="xs" onClick={() => setStatus(r.franchiseId, "waived")} disabled={busy}>Waive</SmallButton>
                    </>}
                    {ctx.isCommissioner && r.status === "paid" && <>
                      <SmallButton variant="outline" size="xs" onClick={() => setStatus(r.franchiseId, "refunded")} disabled={busy}>Refund</SmallButton>
                      <SmallButton variant="ghost" size="xs" onClick={() => setStatus(r.franchiseId, "pending")} disabled={busy}>Undo</SmallButton>
                    </>}
                    {ctx.isCommissioner && (r.status === "waived" || r.status === "refunded") && <SmallButton variant="ghost" size="xs" onClick={() => setStatus(r.franchiseId, "pending")} disabled={busy}>Undo</SmallButton>}
                  </span>
                </div>
                {part && part.franchiseId === r.franchiseId && (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                    <span className="text-[12px] text-muted-foreground">Amount Received</span>
                    <input type="number" min={0} autoFocus aria-label="Amount received" className={`${smallInputCls} w-24 text-right tabular-nums`} value={part.value} onChange={(e) => setPart({ franchiseId: r.franchiseId, value: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") recordPart(); }} />
                    <SmallButton size="xs" onClick={recordPart} disabled={busy || !(Number(part?.value) > 0)}>Record</SmallButton>
                    <SmallButton variant="ghost" size="xs" onClick={() => setPart(null)}>Cancel</SmallButton>
                  </div>
                )}
              </div>
            );
          })}
          {ctx.isCommissioner && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>Change a team's amount in its box; blank goes back to the league amount. Refunds and waivers are records only; no money moves.{partner && collection ? ` Mark a team paid once ${collection.partnerName} shows its payment.` : ""}</div>}
        </>
      )}
      {pay && pay.rules?.length > 0 && (
        <>
          <Section label={PAYOUTS_HEADING} />
          <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>{payoutPotLine(pay, held)}</div>
          {pay.lines.map((l: any) => (
            <div key={l.label} className={`flex items-center justify-between gap-3 border-b border-border/70 ${pad} py-1.5 text-[13px]`}><span><span className="mr-2 tabular-nums text-muted-foreground">{l.label}</span>{l.name ?? "open"}</span><span className="tabular-nums"><b>{fmtMoney(l.amount)}</b> <span className="text-muted-foreground">({l.pct}%)</span></span></div>
          ))}
          {ctx.isCommissioner && partner && collection?.partnerUrl && (
            <div className={`${pad} flex flex-wrap items-center gap-2 py-2 text-[12px]`}>
              <a href={collection.partnerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-md bg-primary px-2.5 py-1 text-[12px] font-semibold text-primary-foreground">Pay winners on {collection.partnerName}</a>
              <span className="text-muted-foreground">Enter these amounts on {collection.partnerName}. Members approve the payout there.</span>
            </div>
          )}
          {ctx.isCommissioner && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>Change {PAYOUTS_LABEL} under Settings &gt; Money &gt; Dues and Payouts.</div>}
        </>
      )}
      <PrizesPanel ctx={ctx} compact />
    </div>
  );
}
