/**
 * League History's Trades view on the desktop: one slim bar of filters, Most Notable Trades and
 * Every Trade as cards with one frame per trade, and the Lifetime Trade Balance as a small table at the side. What the
 * dollars count sits behind the "i"s. ./LeagueHistoryTab reads the trades and draws the phone.
 */
import type { ReactNode } from "react";
import { ArrowLeftRight } from "lucide-react";
import { Link } from "wouter";
import { TeamBadge } from "@/components/ui/team-badge";
import { Checkbox } from "@/components/ui/checkbox";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { balanceNet, tradeVerdict, VALUE_MODE_HINT, VALUE_MODE_LABEL, VALUE_MODES, type Mode, type NotableTrade, type TradeBalance, type TradeHistoryFilters } from "@shared/hosted/tradeHistoryWalk";
import { FOCUS } from "./AppShell";
import { Card, CardHead, DeskTable } from "./DesktopShell";
import { DeskCircle, DeskLink, DeskSelect, type TeamLogo } from "./historyDesk";
import { InfoPop, LeagueFrameProvider, MY_ROW, Segmented } from "./leagueFrame";
import type { MoveAsset, MoveModel, MoveSide } from "./MoveCard";
import { fmtDollarTenths, fmtSignedDollarTenths as signed } from "./numbers";
import { PicksNeedALookLine } from "./PickFixSheet";
import { usePlayerCard } from "./PlayerCard";
import { TeamLogStatusLine } from "./TeamLogPanel";
import { NET_CLASS, type TradeCardRow } from "./tradeMove";

/** A trade with its lines in the mode, what its card says (tradeMove), and how sure its dollars are when that differs
 *  from most trades in view. */
export interface DeskTrade { x: NotableTrade<TradeCardRow>; m: MoveModel; accuracy: "exact" | "estimated" | null }

export interface TradesDeskProps {
  leagueId: string; mine: string | null; flogo: TeamLogo; isCommissioner: boolean;
  filters: TradeHistoryFilters; onFilters: (patch: Partial<TradeHistoryFilters>) => void;
  /** The season and team in force, once checked against what the league has. */ season: string; team: string | null; onTeam: (team: string | null) => void;
  seasons: readonly number[]; teams: readonly { id: string; name: string }[]; nameOf: (id: string) => string;
  /** "6 trades in 2026". */ count: string;
  notable: { rows: DeskTrade[]; left: number; step: number; onMore: () => void; empty: string };
  every: { rows: DeskTrade[]; left: number; step: number; onMore: () => void };
  balances: readonly TradeBalance[];
  /** What the dollars are, and what is estimated: the bar's "i". */ notes: readonly string[];
  refreshing: boolean;
}

/** One thing a side got: a player's name opens his card. */
function Asset({ a }: { a: MoveAsset }) {
  const openCard = usePlayerCard();
  const cls = "whitespace-nowrap font-semibold";
  const link = `${cls} text-left text-primary hover:underline ${FOCUS}`;
  const name = !a.playerId ? <span className={a.kind === "player" ? cls : "font-semibold"}>{a.name}</span>
    : openCard ? <button type="button" onClick={() => openCard(a.playerId!, a.name)} className={link}>{a.name}</button>
    : HAS_PLAYER_PAGES ? <Link href={`/player/${a.playerId}`} className={link}>{a.name}</Link>
    : <span className={cls}>{a.name}</span>;
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
      <span className="min-w-0 leading-snug"><span className="inline-flex flex-wrap items-center gap-x-1.5">{name}{a.pos && <span className="text-[12px] text-muted-foreground">{a.pos}</span>}{a.mlb && <TeamBadge team={a.mlb} size={{ fontSize: 11 }} />}</span>{a.note && <span className="block text-[11.5px] text-muted-foreground">{a.note}</span>}</span>
      {a.value != null && <span className="shrink-0 font-semibold tabular-nums">{a.value}</span>}
    </div>
  );
}

function Side({ s, x, flogo, wide }: { s: MoveSide; x: DeskTrade["x"]; flogo: TeamLogo; wide: boolean }) {
  const line = x.lines.find((l) => l.owner === s.teamId);
  return (
    <div className="min-w-0 px-3.5 py-2.5">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
        <DeskCircle id={s.teamId} name={s.teamName} flogo={flogo} size={24} />
        <span className="min-w-[7rem] flex-1 [overflow-wrap:anywhere]"><b className="font-semibold">{s.teamName}</b> gets</span>
        {line && <span className={`whitespace-nowrap tabular-nums text-muted-foreground ${wide ? "" : "w-full"}`}>Got {fmtDollarTenths(line.received)}, net <b className={`font-semibold ${x.t.early ? "text-foreground" : NET_CLASS[tradeVerdict(line.net)]}`}>{signed(line.net)}</b></span>}
      </div>
      {s.assets.length ? s.assets.map((a) => <Asset key={a.key} a={a} />) : <div className="py-1 text-[12px] text-muted-foreground">Nothing</div>}
    </div>
  );
}

/** One trade in its own frame: the day, who came out ahead and Analyze over what each team got. */
function TradeBox({ t, flogo }: { t: DeskTrade; flogo: TeamLogo }) {
  const { x, m } = t;
  const sides = m.sides ?? [];
  const two = sides.length === 2;
  const tags = [m.mine ? "Your Trade" : "", t.accuracy === "exact" ? "Exact" : t.accuracy === "estimated" ? "Estimated" : ""].filter(Boolean);
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-b border-border bg-muted/50 px-3.5 py-[7px] text-[12px]">
        <span className="whitespace-nowrap text-muted-foreground">{m.when}</span>
        <span className={`min-w-0 [overflow-wrap:anywhere] ${x.t.early ? "text-muted-foreground" : ""}`}>{m.footnote}</span>
        <span className="ml-auto inline-flex items-center gap-3">{tags.map((w) => <span key={w} className={w === "Your Trade" ? "font-semibold text-primary" : "text-muted-foreground"}>{w}</span>)}{m.actions}</span>
      </div>
      <div className={two ? "grid grid-cols-[minmax(0,1fr)_28px_minmax(0,1fr)]" : `grid divide-border/70 ${sides.length === 3 ? "grid-cols-3 divide-x" : "grid-cols-2"}`}>
        {sides.flatMap((s, i) => [
          i && two ? <span key="swap" className="flex items-center justify-center text-muted-foreground"><ArrowLeftRight className="h-4 w-4" aria-hidden /></span> : null,
          <Side key={s.teamId} s={s} x={x} flogo={flogo} wide={two} />,
        ])}
      </div>
    </div>
  );
}

function TradeList({ title, info, right, rows, left, step, onMore, empty, flogo }: { title: string; info: ReactNode; right?: ReactNode; rows: readonly DeskTrade[]; left: number; step: number; onMore: () => void; empty: string; flogo: TeamLogo }) {
  return (
    <Card>
      <CardHead title={title} info={info} right={right} />
      <div className="grid gap-2.5 px-5 py-3.5">
        {rows.map((t) => <TradeBox key={t.m.key} t={t} flogo={flogo} />)}
        {!rows.length && <div className="text-[13px] text-muted-foreground">{empty}</div>}
        {left > 0 && <div className="text-[12.5px]"><DeskLink onClick={onMore}>Show {Math.min(step, left)} more trades</DeskLink></div>}
      </div>
    </Card>
  );
}

function Balance({ rows, mode, noPicks, season, mine, nameOf, onTeam }: { rows: readonly TradeBalance[]; mode: Mode; noPicks: boolean; season: string; mine: string | null } & Pick<TradesDeskProps, "nameOf" | "onTeam">) {
  const all = season === "all";
  return (
    <Card>
      <CardHead title={all ? "Lifetime Trade Balance" : `${season} Trade Balance`} info={<>
        <span>{`Each team's nets added up over every trade it made${all ? "" : ` in ${season}`}${noPicks ? ", players only" : ""}.${mode === "team" ? " Each player counts once, in the trade that brought him to the team." : ""}`}</span>
        <span>Won and lost count trades old enough to judge; one with a pick still to be drafted waits for that draft.</span>
      </>} />
      {!rows.length ? <div className="py-3 text-[13px] text-muted-foreground">No trades in this view.</div> : (
        <DeskTable
          cols={[{ key: "team", label: "Team" }, { key: "trades", label: "Trades", align: "r" }, { key: "won", label: "Won", align: "r" }, { key: "lost", label: "Lost", align: "r" }, { key: "net", label: "Net", align: "r" }]}
          rows={rows.map((b) => {
            const net = balanceNet(b, mode);
            return {
              key: b.owner, className: `[&>td]:!py-2 [&>td]:!px-1.5 [&>td:first-child]:!pl-0 [&>td:last-child]:!pr-0 ${b.owner === mine ? MY_ROW : ""}`,
              cells: {
                team: <button type="button" title="Show this team's trades" onClick={() => onTeam(b.owner)} className={`whitespace-normal text-left leading-tight text-primary hover:underline [overflow-wrap:anywhere] ${b.owner === mine ? "font-bold" : "font-semibold"} ${FOCUS}`}>{nameOf(b.owner)}</button>,
                trades: b.trades, won: b.won, lost: b.lost, net: <b className={`font-semibold ${NET_CLASS[tradeVerdict(net)]}`}>{signed(net)}</b>,
              },
            };
          })} />
      )}
    </Card>
  );
}

export function TradesDesk(p: TradesDeskProps) {
  const { mode, noPicks } = p.filters;
  const pickTeam = (v: string) => p.onTeam(v === "all" ? null : v);
  return (
    <>
      <Card>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2.5 text-[12.5px]">
          <DeskSelect label="Season" showLabel value={p.season} onChange={(season) => p.onFilters({ season })} items={[["all", "All Seasons"] as const, ...p.seasons.map((s) => [String(s), String(s)] as const)]} />
          <DeskSelect label="Team" showLabel value={p.team ?? "all"} onChange={pickTeam} items={[["all", "All Teams"] as const, ...p.teams.map((t) => [t.id, `${t.name}${t.id === p.mine ? " (You)" : ""}`] as const)]} />
          <label className="inline-flex cursor-pointer items-center gap-2"><Checkbox checked={noPicks} onCheckedChange={(v) => p.onFilters({ noPicks: v === true })} />Leave Out Draft Picks</label>
          {p.team && <DeskLink onClick={() => p.onTeam(null)}>Show Every Team</DeskLink>}
          <span className="ml-auto inline-flex items-center gap-2">Value
            <Segmented label="Value Counted" items={VALUE_MODES.map((k) => ({ key: k, label: VALUE_MODE_LABEL[k] }))} active={mode} onChange={(m) => p.onFilters({ mode: m })} />
            <InfoPop label="What the value counts"><span>{VALUE_MODE_HINT[mode]}</span>{p.notes.map((n) => <span key={n}>{n}</span>)}</InfoPop>
          </span>
          <b className="font-semibold tabular-nums">{p.count}</b>
        </div>
        {/* Only what needs someone's eye: a refresh under way, a Team Log problem, a pick to answer. */}
        <div className="px-5 pb-2.5 empty:hidden">
          {p.refreshing && <p className="text-[12px] font-semibold text-muted-foreground" role="status">Updating with the latest moves. This page refreshes by itself.</p>}
          <TeamLogStatusLine leagueId={p.leagueId} />
          {p.isCommissioner && <PicksNeedALookLine leagueId={p.leagueId} />}
        </div>
      </Card>
      <div className="grid gap-x-5 xl:grid-cols-[minmax(0,1fr)_330px] xl:items-start">
        <div className="min-w-0">
          <TradeList title="Most Notable Trades" flogo={p.flogo} {...p.notable} info={<span>The most one-sided trades first. Net is what a side got less what it sent.</span>} />
          <TradeList title="Every Trade" flogo={p.flogo} {...p.every} empty="No trades in this view." right={<span className="text-[12.5px]">Newest first</span>}
            info={<span>Trades with under six weeks of games since are too early to call; open one to see each side&#39;s pace.</span>} />
        </div>
        <LeagueFrameProvider value="open">
          <div className="min-w-0"><Balance rows={p.balances} mode={mode} noPicks={noPicks} season={p.season} mine={p.mine} nameOf={p.nameOf} onTeam={p.onTeam} /></div>
        </LeagueFrameProvider>
      </div>
    </>
  );
}
