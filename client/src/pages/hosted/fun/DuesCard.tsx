/**
 * The desktop League tab's Dues card: the money
 * in against the money owed, a row per team with its manager, Due in red ahead of Paid in green, then the payouts and
 * the prize board. The commissioner marks a team paid on its row; Edit opens the team's amount, a part payment, waive,
 * refund and undo. The reads and moves are DuesPanel's useDues, which the phone's Dues screen uses too.
 */
import { useState } from "react";
import { duesDueFirst, duesHeldTag, duesPaidLine, duesStatusLabel, duesTag, howToPayLine, payButtonLabel, type DuesCollection } from "@shared/hosted/duesCollection";
import { PAYOUTS_HEADING, PAYOUTS_LABEL, payoutPotLine } from "@shared/hosted/payouts";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { FOCUS, LoadError, SmallButton, fmtMoney } from "./AppShell";
import { CardHead } from "./DesktopShell";
import { Field, inputCls, smallInputCls } from "./Sheet";
import { SETTINGS_MONEY, useDues } from "./DuesPanel";
import { PrizesPanel } from "./PrizesPanel";
import { goWithin } from "./SetupChecklist";
import { CardRowsSkeleton } from "./Skeletons";
import { MY_ROW, useFramePad, useLeagueFrame } from "./leagueFrame";
import { CardBand, TeamMark } from "./leagueTeamParts";
import type { PanelCtx } from "./TradesPanel";

const PAID = "text-primary", DUE = "text-[#B42318] dark:text-[#F97066]";
const toneOf = (status: string) => (status === "paid" ? PAID : status === "pending" ? DUE : "text-muted-foreground");

export function DuesCard({ ctx, teams, onTeam }: { ctx: PanelCtx; /** The league's teams with who runs each (the league read's franchises). */ teams: readonly { id: string; name: string; manager?: string | null; logoUrl?: string | null }[]; onTeam?: (fid: string) => void }) {
  const { data, error, refetch, pay, amount, setAmount, busy, edit, setEdit, part, setPart, fname, open, markPaid, setStatus, saveAmount, recordPart, remind, checkout } = useDues(ctx);
  const [editing, setEditing] = useState<string | null>(null);
  const pad = useFramePad();
  // The side rail's rows run flush; the viewer's own row keeps its tint clear of the words.
  const minePad = useLeagueFrame() === "open" ? "px-2" : pad;
  if (!data) return <><CardHead title="Dues" />{error ? <LoadError error={error} retry={() => void refetch()} pad={pad} /> : <CardRowsSkeleton pad={pad} label="Loading the dues" />}</>;
  const logo = (id: string | null) => teams.find((t) => t.id === id)?.logoUrl ?? null;
  const rows: any[] = duesDueFirst((data.rows ?? []).map((r: any) => ({ ...r, name: fname(r.franchiseId) })));
  // Who collects: the commissioner on this page, or the treasury partner behind a link.
  const collection: DuesCollection | null = data.collection ?? null;
  const partner = collection?.mode === "partner" ? collection : null;
  const held = collection ? duesHeldTag(collection) : null;
  const mine = rows.find((r) => r.franchiseId === ctx.myFranchiseId);
  const expected = Number(data.expected ?? data.collected);
  const boss = ctx.isCommissioner;
  const btn = (label: string, onClick: () => unknown, variant: "outline" | "ghost" = "outline") => <SmallButton variant={variant} size="xs" onClick={onClick} disabled={busy}>{label}</SmallButton>;
  const link = "inline-flex items-center rounded-md bg-primary px-2.5 py-1 text-[12px] font-semibold text-primary-foreground";
  const muted = "text-[12px] text-muted-foreground";
  const payouts = pay?.rules?.length > 0;

  /** The commissioner's less common moves on one team, under its row. */
  const moves = (r: any) => (
    <div className="mt-2 flex flex-wrap items-center gap-2 pb-1 text-[12px]">
      {(r.status === "pending" || r.status === "waived") && <label className="inline-flex items-center gap-1.5 text-muted-foreground">Team Amount
        <input type="number" min={0} aria-label={`Team Amount for ${r.name}`} className={`${smallInputCls} w-20 text-right tabular-nums text-foreground`} value={edit[r.franchiseId] ?? String(Number(r.amount))} onChange={(e) => setEdit((x) => ({ ...x, [r.franchiseId]: e.target.value }))} onBlur={() => saveAmount(r.franchiseId)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} /></label>}
      {r.status === "pending" && <>{btn("Part Payment", () => setPart({ franchiseId: r.franchiseId, value: "" }))}{btn("Waive", () => setStatus(r.franchiseId, "waived"), "ghost")}</>}
      {r.status === "paid" && btn("Refund", () => setStatus(r.franchiseId, "refunded"))}
      {r.status !== "pending" && btn("Undo", () => setStatus(r.franchiseId, "pending"), "ghost")}
      {part?.franchiseId === r.franchiseId && (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">Amount Received</span>
          <input type="number" min={0} autoFocus aria-label="Amount received" className={`${smallInputCls} w-24 text-right tabular-nums`} value={part?.value ?? ""} onChange={(e) => setPart({ franchiseId: r.franchiseId, value: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") recordPart(); }} />
          <SmallButton size="xs" onClick={recordPart} disabled={busy || !(Number(part?.value) > 0)}>Record</SmallButton>
          <SmallButton variant="ghost" size="xs" onClick={() => setPart(null)}>Cancel</SmallButton>
        </span>
      )}
    </div>
  );
  const row = (r: any) => {
    const isMine = r.franchiseId === ctx.myFranchiseId;
    const tag = duesTag(r);
    const some = r.status === "pending" && Number(r.paidAmount) > 0;
    return (
      <div key={r.id} className={`border-b border-border/70 py-[7px] text-[13px] ${isMine ? `${MY_ROW} ${minePad}` : pad}`}>
        <div className="flex items-center gap-2.5">
          <div className="min-w-0 flex-1"><TeamMark id={r.franchiseId} name={r.name} logo={logo(r.franchiseId)} sub={teams.find((t) => t.id === r.franchiseId)?.manager} onTeam={onTeam} /></div>
          <span className="shrink-0 text-right tabular-nums" title={duesStatusLabel(r.status, r.method)}>
            <b className={`font-semibold ${toneOf(r.status)}`}>{tag.word}{tag.dollars != null && ` ${fmtMoney(tag.dollars)}`}</b>
            {some && <span className="block text-[12px] font-normal text-muted-foreground">{fmtMoney(r.paidAmount)} in</span>}
          </span>
          {boss && r.status === "pending" && btn("Mark Paid", () => markPaid(r.franchiseId))}
          {boss && <button type="button" data-no-touch-target="" aria-expanded={editing === r.franchiseId} aria-label={`Edit dues for ${r.name}`} onClick={() => { setPart(null); setEditing(editing === r.franchiseId ? null : r.franchiseId); }} className={`shrink-0 text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{editing === r.franchiseId ? "Done" : "Edit"}</button>}
        </div>
        {boss && editing === r.franchiseId && moves(r)}
      </div>
    );
  };

  return (
    <div data-testid="dues-card">
      <CardHead title="Dues"
        info={boss || payouts ? <>
          {boss && <span>Edit changes a team's amount; blank goes back to the league amount. Refunds and waivers are records only; no money moves.{partner ? ` Mark a team paid once ${partner.partnerName} shows its payment.` : ""}</span>}
          {payouts && <span>{payoutPotLine(pay, held)}</span>}
          {payouts && boss && <span>Change {PAYOUTS_LABEL} under Settings &gt; Money &gt; Dues and Payouts.</span>}
        </> : undefined}
        right={boss && rows.some((r) => r.status === "pending") ? <button type="button" onClick={remind} disabled={busy} className={`text-[12px] font-semibold text-primary hover:underline disabled:opacity-50 ${FOCUS}`}>Remind Unpaid Teams</button> : undefined} />
      {rows.length === 0 ? (
        <div className={`${pad} py-3 text-[13px]`}>
          <div className="text-muted-foreground">No dues opened for {ctx.seasonYear}.</div>
          {boss && <div className="mt-2 flex items-end gap-2"><Field label={SETTINGS_HELP.duesPerTeam.label} help="duesPerTeam" hint="Teams with a Team Amount keep it."><input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} /></Field><SmallButton onClick={open} disabled={busy || !(Number(amount) > 0)}>Open Dues</SmallButton></div>}
        </div>
      ) : (
        <>
          <div className={`${pad} border-b border-border py-3.5`}>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <span><span className="font-display text-[34px] leading-none text-secondary dark:text-foreground">{fmtMoney(data.collected)}</span> <span className={muted}>of {fmtMoney(expected)}</span></span>
              <span className={`${muted} tabular-nums`}>{duesPaidLine(data)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full bg-primary" style={{ width: `${expected > 0 ? Math.min(100, (Number(data.collected) / expected) * 100) : 0}%` }} /></div>
            {/* A partner league pays on the partner's page. Otherwise the card button needs the league's payout account
                (the dues GET says so); without one the member pays the commissioner. */}
            {mine?.status === "pending" && !(Number(mine.paidAmount) > 0) && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[12px]">
                {partner
                  ? (partner.partnerUrl ? <><a href={partner.partnerUrl} target="_blank" rel="noopener noreferrer" className={link}>{payButtonLabel(partner)}</a><span className="text-muted-foreground">{held} until payout.</span></> : <span className="text-muted-foreground">{howToPayLine(partner)}</span>)
                  : data.cardPayments ? <SmallButton onClick={checkout} disabled={busy}>Pay by Card</SmallButton> : <span className="text-muted-foreground">Pay the commissioner directly.</span>}
              </div>
            )}
            {boss && partner && !partner.partnerUrl && (
              <div className="mt-2 text-[12px]">
                <button type="button" onClick={() => goWithin(SETTINGS_MONEY)} className="font-semibold text-primary hover:underline">Add Your {partner.partnerName} Link</button>
                <span className="text-muted-foreground"> so managers can pay there.</span>
              </div>
            )}
          </div>
          {rows.map(row)}
        </>
      )}
      {payouts && (
        <>
          <CardBand label={PAYOUTS_HEADING} />
          {pay.lines.map((l: any) => (
            <div key={l.label} className={`flex items-center gap-2.5 border-b border-border/70 ${pad} py-[7px] text-[13px]`}>
              <b className="min-w-7 shrink-0 font-semibold">{l.label}</b>
              <span className="min-w-0 flex-1">{l.franchiseId ? <TeamMark id={l.franchiseId} name={l.name ?? fname(l.franchiseId)} logo={logo(l.franchiseId)} size={22} onTeam={onTeam} /> : <span className="text-muted-foreground">Open</span>}</span>
              <span className={`${muted} tabular-nums`}>{l.pct}%</span>
              <b className="min-w-12 text-right font-semibold tabular-nums">{fmtMoney(l.amount)}</b>
            </div>
          ))}
          {boss && partner?.partnerUrl && (
            <div className={`${pad} flex flex-wrap items-center gap-2 py-2 text-[12px]`}>
              <a href={partner.partnerUrl} target="_blank" rel="noopener noreferrer" className={link}>Pay winners on {partner.partnerName}</a>
              <span className="text-muted-foreground">Enter these amounts on {partner.partnerName}. Members approve the payout there.</span>
            </div>
          )}
        </>
      )}
      <PrizesPanel ctx={ctx} />
    </div>
  );
}
