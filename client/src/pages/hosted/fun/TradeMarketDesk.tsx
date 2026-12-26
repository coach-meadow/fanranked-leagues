/**
 * The Trade Market page on desktop: one navy-barred card with On the Table (every trade as a
 * row, its state in plain words) and the Trade Block. The League tab's own modules, the phone and the special formats
 * keep TradesPanel and TradeBlockPanel.
 */
import { useState, type ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { fmtMoney } from "@shared/hosted/money";
import { posList } from "@shared/hosted/playerPositions";
import { tradeWindowMessage, type TradeDealAsset } from "@shared/hosted/trades";
import { Avatar, fmtDay, Loading, LoadError, SmallButton } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { FrameBand, FrameTabs, Segmented } from "./leagueFrame";
import { PlayerName } from "./PlayerCard";
import { when } from "./Sheet";
import { TradeBlockDesk } from "./TradeBlockDesk";
import { teamInitials, useTradeDeal } from "./TradeDeal";
import { HEAD_BTN, SELECT_CLS } from "./tradeDesk";
import { tableInit } from "./tradeInit";
import { marketRow, rowSide, TradesPanelLayers, useTradesPanel, type PanelCtx, type TradesPanelState } from "./TradesPanel";

export type TradeMarketView = "table" | "block";
interface MarketProps { ctx: PanelCtx; view: TradeMarketView; onView: (v: TradeMarketView) => void; onTeam?: (franchiseId: string) => void }

export function TradeMarketPage(props: MarketProps) {
  if (bestBallLeagueOn(props.ctx.settings)) return <Card><CardHead title="Trade Market" /><div className="px-5 py-3 text-[13px] text-muted-foreground">{BEST_BALL_MOVES_CLOSED}</div></Card>;
  return <TradeMarketBody {...props} />;
}

const VIEWS: { key: TradeMarketView; label: string }[] = [{ key: "table", label: "On the Table" }, { key: "block", label: "Trade Block" }];

function TradeMarketBody({ ctx, view, onView, onTeam }: MarketProps) {
  const s = useTradesPanel(ctx);
  const [team, setTeam] = useState("all");
  const { tradeWindow, startTrade, setPropose, setFinder, scope, setScope, all, isOpen } = s;
  const closed = !!tradeWindow && !tradeWindow.open;
  const openCount = all.filter(isOpen).length;
  const propose = (partner?: string, get?: string) => startTrade(() => setPropose(tableInit({ me: ctx.myFranchiseId, ...(partner ? { partner } : {}), ...(get ? { get: [get] } : {}) })));
  return (
    <Card>
      <CardHead title="Trade Market" right={<>
        {tradeWindow?.open && <span className="text-[13px] text-muted-foreground">Trade Deadline {fmtDay(tradeWindow.deadline)}</span>}
        {ctx.myFranchiseId && <button type="button" className={HEAD_BTN} onClick={() => startTrade(() => setFinder(true))}>Find a Trade</button>}
        {ctx.isCommissioner && <button type="button" className={HEAD_BTN} onClick={() => setPropose(tableInit({ me: ctx.myFranchiseId, commissioner: true }))}>For Other Teams</button>}
        {ctx.myFranchiseId && <SmallButton disabled={closed} onClick={() => propose()}>Propose Trade</SmallButton>}
      </>} />
      <FrameTabs label="Trade Market" items={VIEWS} active={view} onChange={onView} right={view === "table"
        ? <Segmented label="Which trades" items={[{ key: "open", label: openCount ? `Open ${openCount}` : "Open" }, { key: "done", label: "History" }, { key: "mine", label: "My Team" }]} active={scope} onChange={setScope} />
        : <label className="flex items-center gap-2 text-[12px] text-muted-foreground">Team
          <select value={team} onChange={(e) => setTeam(e.target.value)} className={SELECT_CLS}>
            <option value="all">All Teams</option>
            {ctx.franchises.filter((f) => f.id !== ctx.myFranchiseId).sort((a, b) => a.name.localeCompare(b.name)).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>} />
      {closed && <div className="border-b border-border px-5 py-2.5 text-[13px] font-semibold text-destructive">{tradeWindowMessage(tradeWindow)}</div>}
      {view === "table" ? <OnTheTable ctx={ctx} s={s} onTeam={onTeam} /> : <TradeBlockDesk ctx={ctx} team={team} onTeam={onTeam} onPropose={ctx.myFranchiseId ? propose : undefined} />}
      <TradesPanelLayers ctx={ctx} s={s} />
    </Card>
  );
}

const TH = "whitespace-nowrap px-2.5 text-left font-semibold first:pl-5 last:pr-5";
const TD = "px-2.5 py-2.5 first:pl-5 last:pr-5";
const EMPTY = { open: "No open offers.", done: "No trade history yet.", mine: "Your team has no trades yet." };

function OnTheTable({ ctx, s, onTeam }: { ctx: PanelCtx; s: TradesPanelState; onTeam?: (id: string) => void }) {
  // The clock words read one moment per mount (the list refetches as trades change).
  const [nowMs] = useState(() => Date.now());
  const { isLoading, error, refetch, trades, scope, cash, fname, act, busy } = s;
  const lines: any[] = cash.data?.lines ?? [];
  return (
    <>
      {isLoading && <Loading pad="px-5" />}
      {error && <LoadError pad="px-5" error={error} retry={() => refetch()} />}
      {!isLoading && !error && trades.length === 0 && <div className="px-5 py-4 text-[13px] text-muted-foreground">{EMPTY[scope]}</div>}
      {trades.length > 0 && (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[860px] table-fixed border-collapse text-[13px]" data-testid="trade-market">
            <thead><tr className="h-[33px] border-b border-border bg-muted/60 text-[12px] text-muted-foreground"><th scope="col" className={`${TH} w-[17%]`}>Status</th><th scope="col" className={`${TH} w-[17%]`}>With</th><th scope="col" className={`${TH} w-[20%]`}>You Get</th><th scope="col" className={`${TH} w-[20%]`}>You Send</th><th scope="col" className={TH}>When</th><th scope="col" className={`${TH} w-[112px]`}><span className="sr-only">Open</span></th></tr></thead>
            <tbody>{trades.map((t) => <Row key={t.id} ctx={ctx} s={s} t={t} nowMs={nowMs} onTeam={onTeam} />)}</tbody>
          </table>
        </div>
      )}
      {lines.length > 0 && <FrameBand>Cash Owed</FrameBand>}
      {lines.map((l) => (
        <div key={`${l.tradeId}:${l.index}:${l.from}`} className="flex min-h-9 items-center justify-between border-b border-border/60 px-5 text-[13px] last:border-b-0">
          <span className={l.settled ? "text-muted-foreground line-through" : ""}>{fname(l.from)} owes {fname(l.to)} ${l.amount} <span className="text-[12px] text-muted-foreground">{when(l.at, { month: "short", day: "numeric" })}</span></span>
          {ctx.isCommissioner && <button type="button" className="text-[12px] font-semibold text-primary hover:underline" disabled={busy === l.tradeId} onClick={() => act(l.tradeId, `/api/hosted/leagues/${ctx.leagueId}/cash/settle`, { tradeId: l.tradeId, index: l.index, settled: !l.settled, back: !!l.back }, l.settled ? "Marked unpaid" : "Marked paid")}>{l.settled ? "Mark Unpaid" : "Mark Paid"}</button>}
        </div>
      ))}
    </>
  );
}

function Assets({ list, lead }: { list: TradeDealAsset[]; lead: ReactNode }) {
  return (
    <div className="grid gap-1">
      {lead && <span className="text-[12px] text-muted-foreground">{lead}</span>}
      {list.length === 0 && <span className="text-muted-foreground">Nothing</span>}
      {list.map((a, i) => (
        <span key={i} className="inline-flex flex-wrap items-center gap-x-1.5">
          <span className={`whitespace-nowrap font-semibold ${a.playerId ? "text-primary" : ""}`}>{a.playerId ? <PlayerName id={a.playerId} name={a.label} noTouchTarget /> : a.label}</span>
          {a.team && <TeamBadge team={a.team} />}
          <span className="text-[12px] text-muted-foreground">{[posList(a.positions ?? []).join(", "), a.contract ? fmtMoney(a.contract.salary) : ""].filter(Boolean).join(" · ")}</span>
        </span>
      ))}
    </div>
  );
}

function Row({ ctx, s, t, nowMs, onTeam }: { ctx: PanelCtx; s: TradesPanelState; t: any; nowMs: number; onTeam?: (id: string) => void }) {
  const deal = useTradeDeal(ctx.leagueId, t.id);
  const r = marketRow(ctx, s, t, nowMs);
  const cols = rowSide(ctx, deal.data, t.payload?.assets ?? [], s);
  const outside = !r.view.party && cols.side ? s.fname(cols.side) : null;
  return (
    <tr className="border-b border-border/70 align-middle last:border-b-0 even:bg-card" data-testid="market-row">
      <td className={`${TD} font-semibold ${r.answer ? "text-primary" : "text-secondary dark:text-foreground"}`}>{r.chip.word}</td>
      <td className={TD}>
        <div className="grid gap-1">
          {r.view.others.map((id) => (
            <span key={id} className="flex items-center gap-2.5">
              <Avatar text={teamInitials(s.fname(id))} src={ctx.franchises.find((f) => f.id === id)?.logoUrl} size={26} textSize={11} />
              {onTeam ? <button type="button" onClick={() => onTeam(id)} data-no-touch-target className="min-w-0 text-left font-semibold text-primary hover:underline">{s.fname(id)}</button> : <b className="font-semibold">{s.fname(id)}</b>}
            </span>
          ))}
        </div>
      </td>
      <td className={TD}><Assets list={cols.gets} lead={outside && `${outside} get`} /></td>
      <td className={TD}><Assets list={cols.sends} lead={outside && `${outside} send`} /></td>
      <td className={`${TD} ${r.clock.red ? "font-semibold text-destructive" : ""}`}>{r.clock.text}</td>
      <td className={`${TD} text-right`}><SmallButton variant={r.answer ? "primary" : "outline"} onClick={() => s.openPage(t.id)}>{r.answer ? "Answer" : "Open"}</SmallButton></td>
    </tr>
  );
}
