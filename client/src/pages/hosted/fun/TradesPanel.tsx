import { siteName } from "../../../../../league-site/identity";
/**
 * The Trade Market: Open N,
 * History and My Team, the deadline, Find a Trade, For Other Teams and Propose Trade, then each trade as a table row on
 * desktop (Status, With, You Get, You Send, When, Answer or Open) or a card on the phone, and cash owed between teams.
 * Every answer, vote and comment happens on the trade page the row opens. Every league kind uses it.
 */
import "./tradeFlowStyles";
import { resolveEnforcement } from "@shared/hosted/capEnforcement";
import { amountAssetText, MONEY_ASSET_WORD, tradeEntryBlock, tradeWindowMessage, type TradeDealAsset, type TradeDollars } from "@shared/hosted/trades";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { useState, useEffect, useRef } from "react";
import { useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { TeamBadge } from "@/components/ui/team-badge";
import { SalaryBox } from "@/components/ui/salary-box";
import { takePending } from "./pending";
import { tradeFromUrl } from "./tabParam";
import { fmtDay, Loading, LoadError, fmtMoney, ordinal } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { errMsg, when } from "./Sheet";
import { useFramePad } from "./leagueFrame";
import { RowBand } from "./teamRows";
import { TradeFinderSheet } from "./TradeFinderSheet";
import { TradeTable, type TradeInit } from "./TradeTable";
import { tableInit } from "./tradeInit";
import { staleOffer } from "./tradeCopy";
import { useTradeDeal } from "./TradeDeal";
import { PlayerLine, StatusChip, TeamAva, sidesOf } from "./TradeDealCard";
import { TradePage, type TradeStart } from "./TradePage";
import { OfferBand, OffersFrame } from "./TradeOfferBands";
import { cardHeading, factsFromList, marketClock, tradeView, waitsOnViewer } from "@shared/hosted/tradeFlowView";
import { marketColumnTitles, type RowMoveKey } from "@shared/hosted/tradeFlowPage";

export interface PanelCtx { leagueId: string; seasonYear: number; isCommissioner: boolean; myFranchiseId: string | null; franchises: { id: string; name: string; logoUrl?: string | null; /** Who runs the team, null while nobody does. */ manager?: string | null }[]; settings: any; leagueName?: string; discord?: any; api?: any; marketplace?: any; orphans?: any; owners?: { id: string; name: string; userId?: string | null }[]; visibility?: string | null; sandbox?: any; sandboxes?: any; renewal?: any; kind?: string; leagueType?: string | null; state?: string; /** The league row's updatedAt as loaded. */ updatedAt?: string | null }


/** Why this manager cannot start a trade now (TRADE-1, TRADE-10): tradeEntry.ts, a module without the trade flow's styles. */
export { useTradeEntryBlock } from "./tradeEntry";

type TradesPanelProps = { ctx: PanelCtx; compact?: boolean; /** On the desktop League tab: Side by Side bands. "card" is the Trade Offers module with its own head; true sits inside the Trade Block card, whose head has the deadline and Propose Trade. */ embedded?: boolean | "card"; onTeam?: (franchiseId: string) => void };

/** A best ball league never trades (TRADE-1): one closed line, and no trades query. The gate is its own component so the body's hooks always run in the same order. */
export function TradesPanel(props: TradesPanelProps) {
  if (bestBallLeagueOn(props.ctx.settings)) return <div className={`${props.compact ? "px-4" : "px-6"} py-3 text-[13px] text-muted-foreground`}>{BEST_BALL_MOVES_CLOSED}</div>;
  return <TradesPanelBody {...props} />;
}

/**
 * The trades list's reads, sheets' state and moves (moved here unchanged from TradesPanelBody, Dec 2 2026), so today's
 * panel and the hosted phone's Trades screen (pages/hosted/phone/screens/trades) answer, vote, propose and open the trade
 * page through the same code. TradesPanelLayers draws the sheets that state opens.
 */
export function useTradesPanel(ctx: PanelCtx) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = `/api/hosted/leagues/${ctx.leagueId}/trades`;
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [key] });
  const cash = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/cash`] });
  const picks = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/picks/values`], staleTime: 5 * 60_000 });
  // Trade engine plan 2.1: every proposal, counter and edit opens the trade table.
  const [propose, setPropose] = useState<TradeInit | null>(null);
  // Hardening plan 4.1: the player card hands a "trade for" over; the proposal opens on the owner with that player asked for.
  // Commissioner Tools' Trade for Other Teams lands here (openTradeForOthers): the For Other Teams table opens.
  // The table Commissioner Tools opened, closed by Back (its entry already gone, so no sheet entry is on top): one Back
  // goes on to where the row was, not to the Trade Market the table opened over. Its close button stays.
  const fromTools = useRef(false);
  const closePropose = () => {
    setPropose(null);
    if (!fromTools.current) return;
    fromTools.current = false;
    // After the sheet has put the window back (Sheet.tsx restores it twice, up to 60ms on), so Commissioner Tools'
    // own restore is the last word.
    try { if (!window.history.state?.sheet) window.setTimeout(() => window.history.back(), 120); } catch { /* no history */ }
  };
  useEffect(() => { if (takePending("tradeForOthers") && ctx.isCommissioner) { fromTools.current = true; setPropose(tableInit({ me: ctx.myFranchiseId, commissioner: true })); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const open = () => { const pend: any = takePending("trade"); if (Array.isArray(pend?.assets) && pend.assets.length) setPropose(tableInit({ me: ctx.myFranchiseId, assets: pend.assets })); else if (pend?.partner) setPropose(tableInit({ me: ctx.myFranchiseId, partner: pend.partner, give: Array.isArray(pend.give) ? pend.give : [], get: pend.playerId ? [pend.playerId] : [] })); }; open(); globalThis.addEventListener("fr:open-trades", open); return () => globalThis.removeEventListener("fr:open-trades", open); }, [ctx.myFranchiseId]);
  const [finder, setFinder] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Trade engine plan 3.1: a row opens the trade page; ?trade=<id> opens it on arrival (every notification links here).
  const [page, setPage] = useState<string | null>(null);
  // Read again whenever the link changes, so an inbox tap on an open league page opens its trade too.
  const search = useSearch();
  useEffect(() => { const id = tradeFromUrl(search); if (id) setPage(id); }, [search]);
  // A row's Accept, Counter, Decline or Withdraw opens the page with that move started; its Vote and Review open the page.
  const [start, setStart] = useState<TradeStart | null>(null);
  const openPage = (id: string, move?: RowMoveKey) => { setStart(move && move !== "vote" && move !== "review" ? move : null); setPage(id); };
  const closePage = () => { setPage(null); setStart(null); try { const u = new URL(window.location.href); if (u.searchParams.has("trade")) { u.searchParams.delete("trade"); window.history.replaceState({}, "", u.toString()); } } catch { /* no window */ } };
  // Hardening plan 5.4: open offers, the history, or just my team.
  const [scope, setScope] = useState<"open" | "done" | "mine">("open");
  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? (id === "system" ? `${siteName()}` : "A team");
  const pickLabel = new Map<string, string>(((picks.data?.picks ?? []) as any[]).map((p) => [p.id, p.label]));
  const act = async (id: string, path: string, body: any, label: string) => {
    setBusy(id);
    try {
      await apiRequest("POST", path, body);
      toast({ title: label });
      invalidateLeague(qc, ctx.leagueId);
      return true;
    } catch (e) { toast({ title: `${label} failed`, description: errMsg(e), variant: "destructive" }); if (staleOffer(e)) invalidateLeague(qc, ctx.leagueId); return false; }
    finally { setBusy(null); }
  };
  const seasonTag = (a: any) => a.season && a.season !== ctx.seasonYear ? ` ${a.season}` : "";
  const condWord = (a: any) => { const c = a.condition; if (!c) return ""; return c.kind === "finish" ? ` (round ${c.toRound} if the original team finishes ${ordinal(c.place)} or worse)` : c.kind === "protect" ? ` (top-${c.top} protected)` : ` (round ${c.toRound} if ${data?.playersById?.[c.playerId]?.name ?? "the player"} reaches ${c.innings ? `${c.innings} innings` : `${c.games} games`})`; };
  const assetLabel = (a: any) => a.kind === "swap" ? `swap rights: ${pickLabel.get(a.pickId) ?? data?.picksById?.[a.pickId] ?? "a pick"} for ${pickLabel.get(a.otherPickId) ?? data?.picksById?.[a.otherPickId] ?? "a pick"}` : a.kind === "player" ? (data?.playersById?.[a.playerId]?.name ?? a.playerId) : a.kind === "drop" ? `drops ${data?.playersById?.[a.playerId]?.name ?? a.playerId}` : a.kind === "faab" ? `${fmtMoney(a.amount)} ${MONEY_ASSET_WORD.faab}${seasonTag(a)}` : a.kind === "cap_space" ? `${fmtMoney(a.amount)} ${resolveEnforcement(ctx.settings).capLoans && !seasonTag(a) ? "cap loan" : MONEY_ASSET_WORD.cap_space}${seasonTag(a)}` : a.kind === "adds" ? `${amountAssetText(a)}${seasonTag(a)}` : a.kind === "cash" ? `${fmtMoney(a.amount)} ${MONEY_ASSET_WORD.cash}` : `${pickLabel.get(a.pickId) ?? data?.picksById?.[a.pickId] ?? "a draft pick"} pick${condWord(a)}`;
  const tradeWindow = data?.window;
  // TRADE-1, TRADE-10: a closed window or a locked team says so instead of opening the builder.
  const entryBlock = tradeEntryBlock({ settings: ctx.settings, franchiseId: ctx.myFranchiseId, window: tradeWindow });
  const startTrade = (open: () => void) => { if (entryBlock) toast({ title: "No trades right now", description: entryBlock }); else open(); };
  const all: any[] = data?.trades ?? [];
  const isOpen = (t: any) => t.status === "offered" || t.status === "accepted";
  const involves = (t: any) => !!ctx.myFranchiseId && ((t.payload?.assets ?? []) as any[]).some((a) => a.from === ctx.myFranchiseId || a.to === ctx.myFranchiseId);
  const trades: any[] = scope === "open" ? all.filter(isOpen) : scope === "done" ? all.filter((t) => !isOpen(t)) : all.filter(involves);
  return { qc, toast, key, data, isLoading, error, refetch, cash, picks, propose, setPropose, closePropose, finder, setFinder, busy, setBusy, page, start, openPage, closePage, scope, setScope, fname, pickLabel, act, seasonTag, condWord, assetLabel, tradeWindow, entryBlock, startTrade, all, isOpen, involves, trades };
}
export type TradesPanelState = ReturnType<typeof useTradesPanel>;

/** One move on a trade, as a sheet or the trade page asks for it. */
export type TradeCardAct = { key: string; label: string; variant: "primary" | "outline" | "ghost"; run: () => unknown };

/**
 * A trade as the Trade Market lists it: its state from
 * tradeView.ts (the one mapping from a trade to the words the flow shows), the chip, the When clock (red only in its
 * last 12 hours), who it is with, the viewer's get and send, and Answer when it waits on the viewer. Every move lives on
 * the trade page; the row only opens it.
 */
export function marketRow(ctx: PanelCtx, s: Pick<TradesPanelState, "fname">, t: any, nowMs: number) {
  const facts = factsFromList(t);
  const view = tradeView(facts, { me: ctx.myFranchiseId, name: s.fname, settings: ctx.settings, nowMs });
  return { facts, view, chip: view.listChip, clock: marketClock(facts, view.state, nowMs), phoneClock: marketClock(facts, view.state, nowMs, true), answer: waitsOnViewer(view.state), heading: cardHeading(view, s.fname) };
}

/** An asset by its name in the list, until the deal loads (or if it cannot). */
const plainAsset = (a: any, s: Pick<TradesPanelState, "assetLabel">): TradeDealAsset => ({ kind: a.kind === "player" || a.kind === "drop" ? a.kind : "pick", from: a.from, to: a.to, label: s.assetLabel(a), playerId: a.playerId, team: null } as any);

/** A row's side to show under You Get / You Send: the viewer's, else the deal's first team's. */
export function rowSide(ctx: PanelCtx, deal: TradeDollars | undefined, assets: any[], s: Pick<TradesPanelState, "fname" | "assetLabel">) {
  const me = ctx.myFranchiseId;
  if (deal?.teams?.length) {
    const side = deal.teams.find((x) => x.franchiseId === me) ?? sidesOf(deal, me)[0];
    return { side: side.franchiseId, gets: side.gets, sends: side.sends };
  }
  const side = me && assets.some((a) => a.from === me || a.to === me) ? me : (assets[0]?.to ?? null);
  const plain = (a: any) => plainAsset(a, s);
  return { side, gets: assets.filter((a) => a.kind !== "drop" && a.to === side).map(plain), sends: assets.filter((a) => a.kind !== "drop" && a.from === side).map(plain) };
}

/** A cell's players: name, club badge, salary chip. */
function AssetCell({ list }: { list: TradeDealAsset[] }) {
  if (!list.length) return <span className="tx-psub">Nothing</span>;
  return <>{list.map((a, i) => <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}><span className="tx-pname" style={{ fontSize: 13 }}>{a.label}</span>{a.team && <TeamBadge team={a.team} />}{a.contract && <SalaryBox amount={fmtMoney(a.contract.salary)} />}</div>)}</>;
}

/** One trade as a desktop Trade Market row. */
export function MarketRow({ ctx, s, t, nowMs }: { ctx: PanelCtx; s: TradesPanelState; t: any; nowMs: number }) {
  const deal = useTradeDeal(ctx.leagueId, t.id);
  const r = marketRow(ctx, s, t, nowMs);
  const cols = rowSide(ctx, deal.data, t.payload?.assets ?? [], s);
  const outside = !r.view.party && cols.side ? `${s.fname(cols.side)}: ` : null;
  const team = r.view.others.length === 1 ? ctx.franchises.find((f) => f.id === r.view.others[0]) : null;
  return (
    <tr data-testid="market-row">
      <td><StatusChip {...r.chip} /></td>
      <td className="is-left"><div style={{ display: "flex", alignItems: "center", gap: 8 }}>{team && <TeamAva team={team} name={team.name} />}<b>{r.view.others.map(s.fname).join(" and ")}</b></div></td>
      <td className="is-left">{outside && <span className="tx-psub">{outside}gets </span>}<AssetCell list={cols.gets} /></td>
      <td className="is-left">{outside && <span className="tx-psub">{outside}sends </span>}<AssetCell list={cols.sends} /></td>
      <td className={`is-left${r.clock.red ? " tx-clock-red" : ""}`} style={{ fontSize: 12 }}>{r.clock.text}</td>
      <td><button type="button" className={`tx-btn tx-btn-sm${r.answer ? "" : " tx-btn-ghost"}`} onClick={() => s.openPage(t.id)}>{r.answer ? "Answer" : "Open"}</button></td>
    </tr>
  );
}

/** One trade as a phone Trade Market card (P-List). */
export function MarketCard({ ctx, s, t, nowMs }: { ctx: PanelCtx; s: TradesPanelState; t: any; nowMs: number }) {
  const deal = useTradeDeal(ctx.leagueId, t.id);
  const r = marketRow(ctx, s, t, nowMs);
  const cols = rowSide(ctx, deal.data, t.payload?.assets ?? [], s);
  const team = r.view.others.length === 1 ? ctx.franchises.find((f) => f.id === r.view.others[0]) : null;
  const heads = marketColumnTitles(r.view.party, s.fname(cols.side ?? ""));
  const strip = (a: TradeDealAsset): TradeDealAsset => ({ ...a, contract: a.contract ? { salary: a.contract.salary } : a.contract });
  return (
    <div className="ph-card" data-testid="market-card">
      <div className="ph-cardtop"><StatusChip {...r.chip} /><span className={`ph-clock${r.phoneClock.red ? " tx-clock-red" : ""}`}>{r.phoneClock.text}</span></div>
      <div className="ph-cardteam">{team && <TeamAva team={team} name={team.name} />}<b>{r.heading}</b></div>
      <div className="ph-cols">
        <div className="ph-col"><div className="tx-label">{heads.gets}</div>{cols.gets.length ? cols.gets.map((a, i) => <PlayerLine key={i} a={strip(a)} small />) : <div className="tx-psub">Nothing</div>}</div>
        <div className="ph-col"><div className="tx-label">{heads.sends}</div>{cols.sends.length ? cols.sends.map((a, i) => <PlayerLine key={i} a={strip(a)} small />) : <div className="tx-psub">Nothing</div>}</div>
      </div>
      <div style={{ padding: "10px 12px 12px" }}><button type="button" className={r.answer ? "tx-bigbtn" : "tx-bigbtn tx-bigbtn-outline"} onClick={() => s.openPage(t.id)}>{r.answer ? "Answer" : "Open"}</button></div>
    </div>
  );
}

/** The Open count on the segment ("Open 3"). */
const openWord = (n: number) => (n > 0 ? `Open ${n}` : "Open");

function TradesPanelBody({ ctx, compact = false, embedded = false, onTeam }: TradesPanelProps) {
  const s = useTradesPanel(ctx);
  const { isLoading, error, refetch, cash, setPropose, setFinder, busy, scope, setScope, fname, act, tradeWindow, startTrade, trades, all, isOpen } = s;
  // The clock words read one moment per mount (the list refetches, and remounts, as trades change).
  const [nowMs] = useState(() => Date.now());
  const pad = useFramePad();
  const closed = !!tradeWindow && !tradeWindow.open;
  const deadline = tradeWindow ? (tradeWindow.open ? `Trade deadline ${fmtDay(tradeWindow.deadline)}` : tradeWindowMessage(tradeWindow)) : "";
  const empty = scope === "open" ? "No open offers." : scope === "done" ? "No trade history yet." : "Your team has no trades yet.";
  const seg = [{ key: "open" as const, label: openWord(all.filter(isOpen).length) }, { key: "done" as const, label: "History" }, { key: "mine" as const, label: "My Team" }];
  const cashOwed = (cash.data?.lines ?? []).length > 0 && (
    <div style={embedded ? undefined : { padding: compact ? "8px 12px" : "8px 20px" }}>
      {embedded ? <RowBand>Cash Owed</RowBand> : <div className="tx-label">Cash Owed</div>}
      {(cash.data.lines as any[]).map((l) => (
        <div key={`${l.tradeId}:${l.index}:${l.from}`} className={`flex min-h-9 items-center justify-between text-sm ${embedded ? pad : ""}`}>
          <span className={l.settled ? "text-muted-foreground line-through" : ""}>{fname(l.from)} owes {fname(l.to)} ${l.amount}<span className="ml-1 text-[11px] text-muted-foreground">{when(l.at, { month: "short", day: "numeric" })}</span></span>
          {ctx.isCommissioner && <button type="button" className="text-[11px] underline" disabled={busy === l.tradeId} onClick={() => act(l.tradeId, `/api/hosted/leagues/${ctx.leagueId}/cash/settle`, { tradeId: l.tradeId, index: l.index, settled: !l.settled, back: !!l.back }, l.settled ? "Marked unpaid" : "Marked paid")}>{l.settled ? "Mark Unpaid" : "Mark Paid"}</button>}
        </div>
      ))}
    </div>
  );
  if (embedded) {
    return (
      <OffersFrame card={embedded === "card"} views={seg} view={scope} onView={setScope} onFind={ctx.myFranchiseId ? () => startTrade(() => setFinder(true)) : undefined}
        onOthers={ctx.isCommissioner ? () => setPropose(tableInit({ me: ctx.myFranchiseId, commissioner: true })) : undefined}
        layers={<TradesPanelLayers ctx={ctx} s={s} />}>
        {isLoading && <Loading pad={pad} />}
        {error && <LoadError pad={pad} error={error} retry={() => refetch()} />}
        {!isLoading && !error && trades.length === 0 && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{empty}</div>}
        {trades.map((t) => { const { facts, view, clock } = marketRow(ctx, s, t, nowMs); return <OfferBand key={t.id} ctx={ctx} trade={t} facts={facts} view={view} clock={clock} fname={fname} plain={(a) => plainAsset(a, s)} onTeam={onTeam} onOpen={(move) => s.openPage(t.id, move)} />; })}
        {cashOwed}
      </OffersFrame>
    );
  }
  if (compact) {
    return (
      <div className="txf tx-phone">
        <div style={{ padding: "10px 12px 2px", display: "flex", flexDirection: "column", gap: 8 }}>
          {ctx.myFranchiseId && <button type="button" className="tx-bigbtn" disabled={closed} onClick={() => startTrade(() => setPropose(tableInit({ me: ctx.myFranchiseId })))}>Propose Trade</button>}
          {(ctx.myFranchiseId || ctx.isCommissioner) && (
            <div style={{ display: "grid", gridTemplateColumns: ctx.myFranchiseId && ctx.isCommissioner ? "1fr 1fr" : "1fr", gap: 8 }}>
              {ctx.myFranchiseId && <button type="button" className="tx-bigbtn tx-bigbtn-outline" style={{ minHeight: 44 }} onClick={() => startTrade(() => setFinder(true))}>Find a Trade</button>}
              {ctx.isCommissioner && <button type="button" className="tx-bigbtn tx-bigbtn-outline" style={{ minHeight: 44 }} onClick={() => setPropose(tableInit({ me: ctx.myFranchiseId, commissioner: true }))}>For Other Teams</button>}
            </div>
          )}
          <div className="tx-segfull" role="group" aria-label="Which trades">{seg.map((it) => <button key={it.key} type="button" aria-pressed={scope === it.key} className={`tx-segfull-item${scope === it.key ? " is-active" : ""}`} onClick={() => setScope(it.key)}>{it.label}</button>)}</div>
          {deadline && <div className={`tx-deadline${closed ? " is-closed" : ""}`}>{deadline}</div>}
        </div>
        {isLoading && <Loading pad="px-4" />}
        {error && <LoadError pad="px-4" error={error} retry={() => refetch()} />}
        {!isLoading && !error && trades.length === 0 && <div className="tx-move-note" style={{ padding: "12px 16px" }}>{empty}</div>}
        {trades.map((t) => <MarketCard key={t.id} ctx={ctx} s={s} t={t} nowMs={nowMs} />)}
        {cashOwed}
        <TradesPanelLayers ctx={ctx} s={s} />
      </div>
    );
  }
  return (
    <div className="txf">
      <div className="tx-toolbar">
        <div className="tx-seg" role="group" aria-label="Which trades">{seg.map((it) => <button key={it.key} type="button" aria-pressed={scope === it.key} className={`tx-seg-item${scope === it.key ? " is-active" : ""}`} onClick={() => setScope(it.key)}>{it.label}</button>)}</div>
        {deadline && <span className={`tx-deadline${closed ? " is-closed" : ""}`}>{deadline}</span>}
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          {ctx.myFranchiseId && <button type="button" className="tx-btn tx-btn-ghost" onClick={() => startTrade(() => setFinder(true))}>Find a Trade</button>}
          {ctx.isCommissioner && <button type="button" className="tx-btn tx-btn-ghost" onClick={() => setPropose(tableInit({ me: ctx.myFranchiseId, commissioner: true }))}>For Other Teams</button>}
          {ctx.myFranchiseId && <button type="button" className="tx-btn" disabled={closed} onClick={() => startTrade(() => setPropose(tableInit({ me: ctx.myFranchiseId })))}>Propose Trade</button>}
        </span>
      </div>
      {isLoading && <Loading pad="px-6" />}
      {error && <LoadError pad="px-6" error={error} retry={() => refetch()} />}
      {!isLoading && !error && trades.length === 0 && <div className="tx-move-note" style={{ padding: "12px 20px" }}>{empty}</div>}
      {trades.length > 0 && (
        <table className="tx-t" data-testid="trade-market">
          <thead><tr><th scope="col" style={{ width: "17%" }}>Status</th><th scope="col" className="is-left" style={{ width: "15%" }}>With</th><th scope="col" className="is-left" style={{ width: "20%" }}>You Get</th><th scope="col" className="is-left" style={{ width: "20%" }}>You Send</th><th scope="col" className="is-left" style={{ width: "16%" }}>When</th><th scope="col" style={{ width: "12%" }}><span className="sr-only">Open</span></th></tr></thead>
          <tbody>{trades.map((t) => <MarketRow key={t.id} ctx={ctx} s={s} t={t} nowMs={nowMs} />)}</tbody>
        </table>
      )}
      {cashOwed}
      <TradesPanelLayers ctx={ctx} s={s} />
    </div>
  );
}

/** The sheets the trades list opens: Find a Trade, the trade page (every answer, vote and comment lives there) and the trade table. */
export function TradesPanelLayers({ ctx, s }: { ctx: PanelCtx; s: TradesPanelState }) {
  const { picks, propose, setPropose, closePropose, finder, setFinder, page, start, openPage, closePage } = s;
  return (
    <>
      {finder && <TradeFinderSheet ctx={ctx} onClose={() => setFinder(false)} onPick={(partner, give, get, assets) => { setFinder(false); setPropose(assets?.length ? tableInit({ me: ctx.myFranchiseId, assets: assets as any }) : tableInit({ me: ctx.myFranchiseId, partner, give, get })); }} />}
      {page && <TradePage key={page} ctx={ctx} tradeId={page} start={start} onClose={closePage} onOpenTrade={(id) => openPage(id)} />}
      {propose && <TradeTable ctx={ctx} init={propose} picks={picks.data?.picks ?? []} onClose={closePropose} />}
    </>
  );
}
