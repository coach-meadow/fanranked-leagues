/**
 * Transaction log (dynasty build plan 1.4): every add, drop, waiver claim,
 * trade and commissioner edit in a league, with its state, plus the votes
 * and commissioner actions a trade under review needs. Same component on
 * phone and desktop for every league kind. Rows render as In and Out cards
 *: Added beside Dropped, or what each side of a
 * trade gets.
 */
import { useMemo, useState } from "react";

import { errMsg } from "@/lib/errMsg";
import { invalidateLeague } from "./leagueKeys";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, fmtMoney } from "./AppShell";
import { ledgerFootnote, txStatusLabel, TX_KIND_LABELS, reviewModeName, type TxKind, type ReviewMode } from "@shared/hosted/transactions";
import { lostClaimText } from "@shared/hosted/claimHistory";
import { ledgerMoveKind } from "@shared/hosted/historyMoves";
import { amountAssetText, moneyAssetWord } from "@shared/hosted/trades";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { AnalyzeButton, useOpenTradeReport } from "./tradeReportNav";
import { TradeReasonSheet } from "./TradeReasonSheet";
import { REASON_COPY, REVERSE_COPY, resolveToast } from "./tradeCopy";
import { MoveList, MovesPage, matchesFilter, posText, teamLooks, type MoveAsset, type MoveFilter, type MoveKind, type MoveModel, type MoveSide } from "./MoveCard";

/** The move's verb and its color: Add green, Claim orange, Trade blue, Drop red. */
export function verbOf(t: any): { label: string; cls: string } {
  const p = t.payload ?? {};
  const k = String(t.kind ?? "");
  if (k === "trade") return { label: "Trade", cls: "bg-[#2F6BBF]/10 text-[#2F6BBF] dark:bg-[#7FA8E6]/15 dark:text-[#7FA8E6]" };
  if (k === "waiver") return { label: "Claim", cls: "bg-warning/15 text-warning" };
  if (k === "drop" || (k === "add_drop" && !p.add)) return { label: "Drop", cls: "bg-destructive/10 text-destructive" };
  if (k === "add" || k === "add_drop") return { label: "Add", cls: "bg-success/10 text-success" };
  if (k === "commissioner") return { label: "Commish", cls: "bg-muted text-muted-foreground" };
  return { label: TX_KIND_LABELS[k as TxKind] ?? k, cls: "bg-muted text-muted-foreground" };
}

export interface Lookups { players: Record<string, { positions: string[]; team: string }>; picks: Record<string, { season: number; round: number; originalFranchiseId: string }> }

/** A ledger row as a card: who added and dropped whom, or what each side of a trade gets. */
export function toMove(t: any, fname: (id: string) => string, lk: Lookups, myFid: string | null): MoveModel {
  const p = t.payload ?? {};
  const names = p.names ?? {};
  const player = (id: string | null | undefined, note?: string | null, how?: string, bid?: string): MoveAsset | null => {
    if (!id) return null;
    const x = lk.players[id];
    return { key: id, kind: "player", playerId: id, name: names[id] ?? "A player", pos: x ? posText(x.positions) : null, mlb: x?.team || null, note: note ?? null, ...(how ? { how } : {}), ...(bid ? { bid } : {}) };
  };
  const status = t.status === "executed" ? null
    : { text: txStatusLabel(t.kind, t.status, t.review?.reason), dead: ["rejected", "expired", "reversed"].includes(t.status) };
  const base = { key: String(t.id), at: t.executedAt ?? t.createdAt ?? null, status };
  if (t.kind === "trade") {
    const assets: any[] = p.assets ?? [];
    const sides: MoveSide[] = ((t.involved ?? []) as string[]).map((f) => ({
      teamId: f,
      teamName: fname(f),
      assets: assets.filter((a) => a.to === f).map((a, i): MoveAsset => {
        if (a.kind === "player") return player(a.playerId) ?? { key: `p${i}`, kind: "player", name: "A player" };
        if (a.kind === "pick") {
          const k = a.pickId ? lk.picks[a.pickId] : undefined;
          if (!k) return { key: a.pickId ?? `k${i}`, kind: "pick", name: "A draft pick" };
          return { key: a.pickId, kind: "pick", round: k.round, name: `${k.season} Round ${k.round} Pick` };
        }
        const what = moneyAssetWord(String(a.kind ?? ""));
        return { key: `${a.kind}${i}`, kind: "money", name: a.kind === "adds" ? amountAssetText(a) : `${fmtMoney(a.amount)} ${what}` };
      }),
    }));
    return { ...base, kind: "trade", sides, added: [], dropped: [], mine: !!myFid && sides.some((s) => s.teamId === myFid) };
  }
  const fid: string | null = p.franchiseId ?? t.franchiseId ?? null;
  // A move a co-manager made names them (the server's `actedBy`, Nov 16 2026).
  const team = { teamId: fid, teamName: fid ? `${fname(fid)}${t.actedBy ? ` (by ${t.actedBy})` : ""}` : null, mine: !!myFid && fid === myFid };
  if (t.kind === "waiver") {
    // A pending claim has won nothing yet; its status chip says where it stands.
    const add = player(p.playerId, t.status === "executed" ? `Won off Waivers${p.bid ? ` for ${fmtMoney(Number(p.bid))}` : ""}` : null, t.status === "executed" ? `waivers${p.bid ? ` ${fmtMoney(Number(p.bid))}` : ""}` : p.bid ? `bid ${fmtMoney(Number(p.bid))}` : undefined, p.bid ? fmtMoney(Number(p.bid)) : undefined);
    const drop = player(p.dropPlayerId);
    const lost = t.status === "rejected" ? lostClaimText(t.review?.reason, p.bid) : null;
    return { ...base, ...team, kind: "claim", ...(lost ? { lost } : {}), added: add ? [add] : [], dropped: drop ? [drop] : [] };
  }
  const commish = t.kind === "commissioner";
  // Retroactive moves name the date they count from.
  const since = commish && p.effectiveDate ? `, effective ${fmtIsoMonthDay(p.effectiveDate)}` : "";
  const add = player(p.add, commish ? `Placed by the commissioner${since}` : "From Free Agents", commish ? `placed by the commissioner${since}` : "free agents");
  const drop = player(p.drop, commish ? (p.toFranchiseId ? `Moved to ${fname(p.toFranchiseId)} by the commissioner${since}` : `Removed by the commissioner${since}`) : null, commish ? (p.toFranchiseId ? `moved to ${fname(p.toFranchiseId)} by the commissioner${since}` : `removed by the commissioner${since}`) : undefined);
  const kind: MoveKind = ledgerMoveKind(t);
  return { ...base, ...team, kind, added: add ? [add] : [], dropped: drop ? [drop] : [] };
}

/** The league's ledger as cards, with the vote and commissioner buttons wired. `max` asks the route for more rows (the
 *  full page); the home card reads the default 100. */
export function useLedgerMoves(leagueId: string, max?: number) {
  const qc = useQueryClient();
  const { toast } = useToolToast();
  const base = `/api/hosted/leagues/${leagueId}/transactions`;
  // Speed pass: opening the full list keeps the home card's moves on screen until the longer list lands.
  const { data, isLoading } = useQuery<any>({ queryKey: [max ? `${base}?limit=${max}` : base], placeholderData: keepPreviousData });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // The commissioner's veto needs a reason (T4, Oct 10 2026): it opens a sheet with a box for it.
  const [vetoId, setVetoId] = useState<string | null>(null);
  // A trade's Reverse says why too (TRADE-5); the league chat carries the reason.
  const [reverseId, setReverseId] = useState<string | null>(null);
  const look = useMemo(() => teamLooks(data?.franchises ?? []), [data?.franchises]);
  const act = async (id: string, path: string, body: any, label: string, done?: (r: any) => string) => {
    setBusy(id);
    try {
      const res = await apiRequest("POST", `${base}/${id}/${path}`, body);
      toast({ title: done ? done(await res.json().catch(() => null)) : label });
      invalidateLeague(qc, leagueId);
      return true;
    } catch (e) { toast({ title: `${label} failed`, description: errMsg(e), variant: "destructive" }); return false; }
    finally { setBusy(null); }
  };
  const fmap = new Map<string, string>((data?.franchises ?? []).map((f: any) => [f.id, f.name]));
  const fname = (id: string) => fmap.get(id) ?? "A team";
  const lk: Lookups = { players: data?.players ?? {}, picks: data?.picks ?? {} };
  const myFid: string | null = data?.myFranchiseId ?? null;
  // Trade history: an executed trade opens its report, in a shell that shows reports.
  const canReport = !!useOpenTradeReport();
  const moves: MoveModel[] = (data?.transactions ?? []).map((t: any) => {
    const analyze = canReport && t.kind === "trade" && t.status === "executed" && t.tradeId ? <AnalyzeButton tradeId={t.tradeId} /> : null;
    const m = toMove(t, fname, lk, myFid);
    const r = t.review ?? {};
    m.footnote = ledgerFootnote(t.status, r);
    m.waiting = !!(t.canResolve || t.canVeto);
    if (t.canVote || t.canResolve || t.canVeto || t.canReverse || analyze) m.actions = (
      <>
        {analyze}
        {t.canVote && (
          <>
            <SmallButton variant={r.myVote === "approve" ? "primary" : "outline"} disabled={busy === t.id} onClick={() => act(t.id, "vote", { vote: "approve" }, "Vote recorded")}>Approve</SmallButton>
            <SmallButton variant={r.myVote === "veto" ? "primary" : "outline"} disabled={busy === t.id} onClick={() => act(t.id, "vote", { vote: "veto" }, "Vote recorded")}>Veto</SmallButton>
          </>
        )}
        {t.canResolve && <SmallButton disabled={busy === t.id} onClick={() => act(t.id, "resolve", { action: "approve" }, "Approve", (r) => resolveToast(r, false))}>Approve</SmallButton>}
        {t.canVeto && <SmallButton variant="outline" disabled={busy === t.id} onClick={() => setVetoId(t.id)}>Veto</SmallButton>}
        {t.canReverse && t.kind === "trade" && <SmallButton variant="outline" disabled={busy === t.id} onClick={() => setReverseId(t.id)}>Reverse</SmallButton>}
        {t.canReverse && t.kind !== "trade" && (
          confirmId === t.id
            ? <><SmallButton disabled={busy === t.id} onClick={() => { setConfirmId(null); act(t.id, "reverse", {}, "Transaction reversed"); }}>Confirm Reverse</SmallButton><SmallButton variant="outline" onClick={() => setConfirmId(null)}>Keep</SmallButton></>
            : <SmallButton variant="outline" disabled={busy === t.id} onClick={() => setConfirmId(t.id)}>Reverse</SmallButton>
        )}
      </>
    );
    return m;
  });
  const policy = data?.policy;
  const review = policy && policy.mode !== "none"
    ? `${reviewModeName({ mode: policy.mode as ReviewMode, windowHours: policy.windowHours })}${policy.mode === "vote" ? `, ${policy.votesToVeto} vote${policy.votesToVeto === 1 ? "" : "s"} to veto, ${policy.windowHours}-hour review window` : ""}` : null;
  const policyLine = review ? <div className="px-0.5 pt-2 text-[11px] text-muted-foreground">Trade review: {review}.</div> : undefined;
  const vetoSheet = vetoId ? <TradeReasonSheet {...REASON_COPY.veto} onConfirm={(reason) => act(vetoId, "resolve", { action: "veto", reason }, REASON_COPY.veto.done).then((ok) => { if (ok) setVetoId(null); })} onClose={() => setVetoId(null)} />
    : reverseId ? <TradeReasonSheet {...REVERSE_COPY} onConfirm={(reason) => act(reverseId, "reverse", { reason }, REVERSE_COPY.done).then((ok) => { if (ok) setReverseId(null); })} onClose={() => setReverseId(null)} /> : null;
  return { data, isLoading, moves, look, review, policyLine, vetoSheet, ledgerOff: !!data && data.ledger === false };
}

/** The newest moves as cards (the Recent Moves card). `filter` keeps one kind; `onMore` puts an All Moves link under
 *  the list when there are more than `limit`. `waiting` keeps the trades waiting on the viewer's Approve or Veto: Review
 *  Trades under its Commissioner Tools row (Round 2, Dec 13 2026), where the last ten moves are Reverse a Move. */
export function TransactionLedger({ leagueId, compact = false, limit = 60, filter = "all", onMore, waiting = false }: { leagueId: string; compact?: boolean; limit?: number; filter?: MoveFilter; onMore?: () => void; waiting?: boolean }) {
  const { isLoading, moves, look, policyLine, vetoSheet, ledgerOff } = useLedgerMoves(leagueId);
  const pad = compact ? "px-4" : "px-6";
  if (isLoading) return <div className={`${pad} py-4 text-sm text-muted-foreground`}>Loading transactions.</div>;
  if (ledgerOff) return <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>The transaction log starts once the league database is updated. Adds, drops and trades still work.</div>;
  const all = moves.filter((m) => matchesFilter(m, filter) && (!waiting || m.waiting));
  if (!all.length) return <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{waiting ? "No trades are waiting on you." : moves.length ? "No moves of that kind yet." : "No transactions yet. Adds, drops, waiver claims and trades show here."}</div>;
  return (
    <>
    {vetoSheet}
    <MoveList
      moves={all.slice(0, limit)}
      compact={compact}
      look={look}
      head={policyLine}
      foot={onMore ? <button type="button" onClick={onMore} className="self-end pt-1 text-[12px] font-semibold text-primary hover:underline">All Moves <span aria-hidden>›</span></button> : undefined}
    />
    </>
  );
}

/** Every move in the league, 25 a page, by type and by team. The desktop's page is ./MovesDesk. */
export function LedgerMovesPage({ leagueId, compact = false }: { leagueId: string; compact?: boolean }) {
  const { isLoading, moves, look, policyLine, vetoSheet, ledgerOff } = useLedgerMoves(leagueId, 300);
  if (ledgerOff) return <div className={`${compact ? "px-4" : "px-6"} py-4 text-[13px] text-muted-foreground`}>The transaction log starts once the league database is updated. Adds, drops and trades still work.</div>;
  return <>{vetoSheet}<MovesPage moves={moves} look={look} compact={compact} loading={isLoading} head={policyLine} empty="No transactions yet. Adds, drops, waiver claims and trades show here." /></>;
}
