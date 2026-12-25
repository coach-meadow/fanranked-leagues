/**
 * The top of a trade's report on the desktop: the deal with each player's dollars, and under it
 * one line that shows how far the trade leans. What the dollars count, and what is estimated, sit behind the "i".
 */
import type { ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { tradeVerdict, VALUE_MODE_HINT, VALUE_MODE_LABEL, VALUE_MODES, type Mode, type TradeLine, type TradeStanding } from "@shared/hosted/tradeHistoryWalk";
import { andList } from "@shared/words";
import { buildingQuery } from "./buildingQuery";
import { Card, CardHead } from "./DesktopShell";
import { DeskCircle, DeskSelect, type TeamLogo } from "./historyDesk";
import { Segmented } from "./leagueFrame";
import type { MoveModel } from "./MoveCard";
import { TradeAssetRow } from "./movePieces";
import { fmtDollarTenths, fmtSignedDollarTenths as signed } from "./numbers";
import { tradeHistoryKey } from "./prefetch";
import { fmtTradeDate, NET_CLASS, type TradeCardRow } from "./tradeMove";

/** The league's trades, for the menu in the head, with each traded player's positions and club. League History's read. */
interface TradeList {
  building?: boolean;
  owners?: Record<string, { name: string }>;
  trades?: TradeCardRow[];
  players?: Record<string, { pos: string | null; team: string | null }>;
}
export const useTradeList = (leagueId: string, on: boolean) => useQuery<TradeList>({ queryKey: [tradeHistoryKey(leagueId)], enabled: on, ...buildingQuery }).data;

/** The scale's end, in dollars: the first of these the lead fits. */
const ENDS = [1, 10, 20, 50, 100, 200, 500, 1000];
/** How far a full lead sits from the middle, in percent of the line, so the dot and its figure stay on it. */
const REACH = 46;
/** Where a lead sits on the line, 0 to 100, with the left side's lead to the left. */
export function scaleAt(up: number, right: boolean): number {
  const end = ENDS.find((e) => up <= e) ?? up;
  return 50 + (right ? 1 : -1) * REACH * (up / end);
}

function Scale({ standing, right }: { standing: TradeStanding; right: boolean }) {
  const at = scaleAt(standing.up, right);
  const called = standing.kind === "ahead";
  const fill = called ? "bg-primary" : "bg-[#8793A5]";
  return (
    <div className="relative h-[66px]" role="img" aria-label={standing.up ? `${called ? "Ahead" : "So far"} by ${fmtDollarTenths(standing.up)}` : "Even"}>
      <i className="absolute inset-x-0 top-8 h-1.5 rounded-[3px] bg-[#E1E6EC] dark:bg-muted" />
      <i className="absolute left-1/2 top-6 -ml-px h-[22px] w-0.5 bg-[#8793A5]" />
      <i className={`absolute top-8 h-1.5 ${fill}`} style={{ left: `${Math.min(50, at)}%`, width: `${Math.abs(at - 50)}%` }} />
      <i className={`absolute top-[26px] -ml-[9px] h-[18px] w-[18px] rounded-full border-[3px] border-background ring-1 ${called ? "ring-primary" : "ring-[#8793A5]"} ${fill}`} style={{ left: `${at}%` }} />
      <b className="absolute top-0 -translate-x-1/2 text-[14px] font-semibold tabular-nums" style={{ left: `${at}%` }}>{called ? signed(standing.up) : fmtDollarTenths(standing.up)}</b>
      <span className="absolute left-1/2 top-12 -translate-x-1/2 text-[12px] text-muted-foreground">Even</span>
    </div>
  );
}

export interface TradeReportHeadProps {
  tradeId: string; date: string;
  /** Each side in the deal's order, by the name it had then. */
  sides: { id: string; name: string }[];
  deal: MoveModel; flogo: TeamLogo;
  /** Each side's got and net in the mode. */
  lines: TradeLine[]; standing: TradeStanding;
  /** A side's pace for a full season, while the trade is too early to call. */
  pace: (owner: string) => number | null;
  mode: Mode; onMode: (m: Mode) => void;
  /** The league's trades, once they are in. */
  list: TradeList | undefined; onTrade?: (id: string, mode?: Mode) => void;
  /** What is counted and what is estimated, a paragraph each. */
  notes: readonly ReactNode[];
  children?: ReactNode;
}

export function TradeReportHead(p: TradeReportHeadProps) {
  const { sides, lines, standing, mode } = p;
  const names = andList(sides.map((s) => s.name));
  const lineOf = (id: string) => lines.find((l) => l.owner === id);
  const dealSides = p.deal.sides ?? [];
  const two = dealSides.length === 2;
  const rows = (p.list?.trades ?? []).map((t) => [t.id, `${fmtTradeDate(t.at)}, ${andList(t.sides.map((s) => s.nameThen ?? p.list?.owners?.[s.owner]?.name ?? "A team"))}`] as const);
  const items = rows.some(([id]) => id === p.tradeId) ? rows : [[p.tradeId, `${p.date}, ${names}`] as const, ...rows];
  const aheadName = sides.find((s) => s.id === standing.owner)?.name;
  const got = (id: string) => { const l = lineOf(id), pace = p.pace(id); return <>Got <b className="font-semibold tabular-nums text-foreground">{fmtDollarTenths(l?.received ?? 0)}</b>{pace != null && `, pace ${fmtDollarTenths(pace)}`}</>; };
  const team = (s: { id: string; name: string }) => (
    <span className="flex min-w-0 items-center gap-2.5"><DeskCircle id={s.id} name={s.name} flogo={p.flogo} size={28} /><span className="min-w-0 leading-tight"><span className="block font-semibold [overflow-wrap:anywhere]">{s.name}</span><span className="mt-0.5 block text-[12px] text-muted-foreground">{got(s.id)}</span></span></span>
  );
  return (
    <Card>
      <h1 className="sr-only">Trade Report: {names}</h1>
      <CardHead title="Trade Report" info={<><span>Got is what a side&#39;s players earned since the trade. Net is what it got less what it sent.{standing.kind === "early" ? " Pace is what a side would earn over a full season at this rate." : ""}</span><span>{VALUE_MODE_HINT[mode]}</span>{p.notes.map((n, i) => <span key={i}>{n}</span>)}</>}
        right={p.onTrade && <DeskSelect label="Trade" showLabel value={p.tradeId} onChange={(id) => p.onTrade!(id, mode)} items={items} />} />
      <div className="grid gap-3 px-5 py-4 text-[13px]">
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="flex min-h-10 flex-wrap items-center gap-2 border-b border-border px-4 py-[5px]">
            {sides.map((s, i) => <span key={s.id} className="inline-flex items-center gap-2">{i > 0 && <span className="text-muted-foreground">and</span>}<DeskCircle id={s.id} name={s.name} flogo={p.flogo} size={24} /><span className="font-semibold leading-tight [overflow-wrap:anywhere]">{s.name}</span></span>)}
            <span className="ml-auto text-[12px] text-muted-foreground">{p.date}</span>
          </div>
          <div className={two ? "grid grid-cols-[minmax(0,1fr)_38px_minmax(0,1fr)]" : `grid divide-x divide-border ${dealSides.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
            {dealSides.flatMap((s, i) => [
              i && two ? <span key="swap" className="flex items-center justify-center border-x border-border text-muted-foreground"><ArrowLeftRight className="h-4 w-4" aria-hidden /></span> : null,
              <div key={s.teamId} className="min-w-0 px-4 py-2.5"><div className="text-[12px] text-muted-foreground">{s.teamName} gets</div>{s.assets.length ? s.assets.map((a) => <TradeAssetRow key={a.key} a={a} />) : <div className="py-1 text-muted-foreground">Nothing</div>}</div>,
            ])}
          </div>
        </div>
        <div className="pt-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h2 className="font-display text-[20px] leading-none text-secondary dark:text-foreground">Trade Value</h2>
            <b className={`font-semibold ${standing.kind === "ahead" ? "text-primary" : "text-muted-foreground"}`}>{standing.kind === "early" ? "Too Early to Call" : standing.kind === "even" ? "Even" : `${aheadName ?? "A team"} Up ${fmtDollarTenths(standing.up)}`}</b>
            {standing.note && <span className="text-muted-foreground">{standing.note}</span>}
            <span className="ml-auto"><Segmented label="Value Counted" items={VALUE_MODES.map((k) => ({ key: k, label: VALUE_MODE_LABEL[k] }))} active={mode} onChange={p.onMode} /></span>
          </div>
          {sides.length === 2 ? (
            <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-8">{team(sides[0])}<Scale standing={standing} right={standing.owner === sides[1].id} />{team(sides[1])}</div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-8 gap-y-3 pt-1.5">
              {sides.map((s) => { const net = lineOf(s.id)?.net ?? 0; return <div key={s.id} className="flex items-center justify-between gap-3">{team(s)}<b className={`shrink-0 text-[14px] font-semibold tabular-nums ${standing.kind === "early" ? "" : NET_CLASS[tradeVerdict(net)]}`}>{signed(net)}</b></div>; })}
            </div>
          )}
          {p.children}
        </div>
      </div>
    </Card>
  );
}
