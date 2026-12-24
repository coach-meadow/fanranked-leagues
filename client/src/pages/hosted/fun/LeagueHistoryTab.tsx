/**
 * League History: the league's most notable trades and each team's lifetime trade balance, from the
 * same numbers as the trade report.
 * Most Notable Trades ranks whole trades by the winner's edge and draws each as the transaction log's trade card, every asset with
 * what it earned in the chosen mode. Analyze opens the report.
 * Picks: a pick whose draft is still to come reads Pending (it counts nothing, and its trade is not
 * judged won or lost yet); the commissioner sees a Fix beside any guessed pick.
 * The League History hub holds the filters in the link and puts this list under its Trades view, so the
 * filters come in as props and the page title is the hub's.
 * History Tools: the Team Log and Picks Need a Look moved to Settings. The Value Counted bar keeps one
 * line on each when there is something to say, with a link there for the commissioner.
 * Formatting pass: one Value Counted bar holds every filter;
 * each card's side reads what it got and its net; the balance shows the mode's net only and fits the phone; Every
 * Trade lists the rest newest first, with the trades too early to call marked in place.
 * Team filter (League History PR 9c): one team filter, in the link (`team`), narrows Most Notable Trades and Every
 * Trade to that team's trades; the Lifetime Trade Balance keeps every team. The Franchise Card's "See them in Trades"
 * opens it, and "Show every team" clears it.
 */
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { buildingQuery, showLoadError } from "./buildingQuery";
import { tradeHistoryKey } from "./prefetch";
import { LoadError, SmallButton } from "./AppShell";
import { CardRowsSkeleton } from "./Skeletons";
import { AnalyzeButton, ValueCounted } from "./tradeReportNav";
import { MoveCard, teamLooks } from "./MoveCard";
import { Box, CardStack } from "./historyParts";
import { PicksNeedALookLine } from "./PickFixSheet";
import { TeamLogStatusLine } from "./TeamLogPanel";
import { Card } from "./DesktopShell";
import type { TeamLogo } from "./historyDesk";
import { TradesDesk, type DeskTrade } from "./tradesDesk";
import { NET_CLASS, tradeMove, type TradeAsset, type TradeCardRow } from "./tradeMove";
import { fmtSignedDollarTenths as signed } from "./numbers";
import { Checkbox } from "@/components/ui/checkbox";
import { kThTight } from "@/components/leagues/look/kit";
import { IMPORT_PAST_SEASONS_HREF } from "@shared/hosted/whatsNew";
import { SettingsLink } from "./SetupChecklist";
import { tradeHistoryView, tradeVerdict, type TradeHistoryFilters, type TradeLine } from "@shared/hosted/tradeHistoryWalk";

type Accuracy = "exact" | "estimated";
interface TradeRow extends TradeCardRow { season: number; source: string; pending?: number; accuracy?: Accuracy; accuracyNoPicks?: Accuracy; sides: { owner: string; nameThen: string | null; gets: string[]; assets?: TradeAsset[] }[]; team: TradeLine[]; total: TradeLine[] }
interface Summary {
  building?: boolean; refreshing?: boolean; message?: string;
  today: string; budgetText: string; seasons: number[];
  owners: Record<string, { name: string; franchiseId: string | null; logoUrl: string | null }>;
  trades: TradeRow[]; unmatched: number; gaps: number; myFranchiseId: string | null; isCommissioner?: boolean; ownSettings?: boolean;
  /** Each traded player's positions and club today; absent on an answer read before Dec 24 2026. */
  players?: Record<string, { pos: string | null; team: string | null }>;
}

const NOTABLE_STEP = 5;
const EVERY_STEP = 10;

function ShowMore({ left, step, onMore }: { left: number; step: number; onMore: () => void }) {
  if (left <= 0) return null;
  return <button type="button" onClick={onMore} className="self-center rounded-md border border-border bg-background px-3 py-1.5 text-[13px] font-semibold hover:bg-muted">Show {Math.min(step, left)} More</button>;
}

const selectCls = "h-8 max-w-full rounded-md border border-border bg-background px-2 text-[13px] font-semibold";

/** `filters` are the value mode, the season, whether picks are left out and the team; `onFilters` gets each change on
 *  its own. */
export function LeagueHistoryTab({ leagueId, compact = false, flogo, filters, onFilters }: { leagueId: string; compact?: boolean; /** The desktop's team pictures; without it, the pictures the trades came with. */ flogo?: TeamLogo; filters: TradeHistoryFilters; onFilters: (patch: Partial<TradeHistoryFilters>) => void }) {
  const q = useQuery<Summary>({ queryKey: [tradeHistoryKey(leagueId)], ...buildingQuery });
  const [shown, setShown] = useState(NOTABLE_STEP);
  const [everyShown, setEveryShown] = useState(EVERY_STEP);
  const pad = compact ? "px-4" : "px-5";
  const d = q.data;
  const { mode, noPicks } = filters;
  // A season the list does not hold (an old link, a season with no trades priced) reads as every season.
  const season = filters.season !== "all" && d?.seasons?.includes(Number(filters.season)) ? filters.season : "all";
  // A team the list does not hold (an old link, a team that left) reads as every team, the same way.
  const team = filters.team && d?.owners?.[filters.team] ? filters.team : null;
  const view = useMemo(() => {
    if (!d || d.building) return null;
    const name = (o: string) => d.owners[o]?.name ?? "A team";
    return { ...tradeHistoryView(d.trades, { mode, season, noPicks, team }), name };
  }, [d, mode, season, noPicks, team]);
  // A new team starts both lists at their first page.
  const pickTeam = (t: string | null) => { setShown(NOTABLE_STEP); setEveryShown(EVERY_STEP); onFilters({ team: t }); };

  const shell = (body: ReactNode) => (compact ? <>{body}</> : <Card>{body}</Card>);
  if (q.isLoading) return shell(<CardRowsSkeleton pad={pad} rows={8} rowH={56} label="Loading the league's trade history" />);
  if (showLoadError(q)) return shell(<LoadError pad={pad} error={q.error} retry={() => q.refetch()} />);
  if (!d) return null;
  if (d.building) return shell(
    <div className={`${pad} py-6`}>
      <div className="font-display text-[22px] leading-none">Working on It</div>
      <p className="mt-1 max-w-prose text-[13px] text-muted-foreground">{d.message ?? "Pricing the league's history."} This page fills in by itself.</p>
    </div>
  );
  // The commissioner can bring the old host's seasons over, so the empty state links to the import.
  if (!view || !d.trades.length) return shell(<div className={`${pad} py-6 text-[13px] text-muted-foreground`}>No trades yet. Once the league makes one, or imports its past seasons, every trade shows here with what it earned each side.{d.isCommissioner ? <> <SettingsLink href={IMPORT_PAST_SEASONS_HREF}>Import Past Seasons</SettingsLink></> : null}</div>);

  const mine = d.myFranchiseId;
  const look = teamLooks(Object.entries(d.owners).map(([id, o]) => ({ id, name: o.name, logoUrl: o.logoUrl })));
  // While on Their Roster is exact or partly estimated per trade. Only the cards that differ from most trades in view
  // carry a tag; when most are estimated the bar says so once.
  const accuracyOf = (t: TradeRow): Accuracy | null => (mode !== "team" ? null : (noPicks ? t.accuracyNoPicks ?? t.accuracy : t.accuracy) ?? null);
  const kinds = view.trades.map(accuracyOf).filter(Boolean);
  const usual: Accuracy = kinds.filter((k) => k === "estimated").length > kinds.length / 2 ? "estimated" : "exact";
  const toMove = (x: (typeof view.all)[number]) => {
    const kind = accuracyOf(x.t);
    return tradeMove(x, {
      mode, noPicks, nameOf: view.name, mine, leagueId, isCommissioner: d.isCommissioner,
      accuracy: kind && kind !== usual ? kind : null, players: compact ? undefined : d.players,
      actions: <AnalyzeButton tradeId={x.t.id} mode={mode} className="max-sm:h-11 max-sm:px-3" />,
    });
  };

  // The team filter's choices: the league's teams by name, the viewer's first.
  const teams = Object.entries(d.owners).map(([id, o]) => ({ id, name: o.name })).sort((a, b) => (a.id === mine ? -1 : b.id === mine ? 1 : a.name.localeCompare(b.name)));
  const every = view.all;
  const count = `${view.trades.length} trade${view.trades.length === 1 ? "" : "s"}${season === "all" ? "" : ` in ${season}`}`;
  // Why Most Notable is empty: every trade in view is too early to call, came out about even, or both.
  const emptyNotable = !view.trades.length ? "No trades in this view."
    : view.trades.every((t) => t.early) ? "No trade here is old enough to judge yet. Every Trade below lists them."
    : view.trades.some((t) => t.early) ? "No trade here has a winner yet: each is too early to call or came out about even."
    : "Every trade here came out about even.";

  const partly = mode === "team" && kinds.length > 0 && usual === "estimated"
    ? `${kinds.every((k) => k === "estimated") ? "Every trade here is" : "Most trades here are"} partly estimated, mostly seasons without a Team Log, which count days on the roster rather than days started. Each trade's report says why${kinds.some((k) => k === "exact") ? "; the exact ones are tagged" : ""}.` : null;
  const picksNote = noPicks ? "Only the players in each deal count, and trades of picks alone are hidden." : null;
  const dollarsNote = `Dollars are this league's auction dollars, ${d.budgetText}. ${d.ownSettings ? "Each imported season is priced from its real stats with that season's own categories and team count; seasons played here use today's settings" : "Seasons are priced with today's league settings from each season's real stats"}${d.unmatched ? `. ${d.unmatched} traded player${d.unmatched === 1 ? "" : "s"} could not be matched to MLB stats and count $0` : ""}.`;
  const more = { notable: () => setShown((n) => n + NOTABLE_STEP), every: () => setEveryShown((n) => n + EVERY_STEP) };

  if (!compact) {
    const desk = (x: (typeof every)[number]): DeskTrade => { const kind = accuracyOf(x.t); return { x, m: toMove(x), accuracy: kind && kind !== usual ? kind : null }; };
    return (
      <TradesDesk leagueId={leagueId} mine={mine} flogo={flogo ?? ((id) => d.owners[id]?.logoUrl)} isCommissioner={!!d.isCommissioner} filters={filters} onFilters={onFilters}
        season={season} team={team} onTeam={pickTeam} seasons={d.seasons} teams={teams} nameOf={view.name} count={count}
        notable={{ rows: view.notable.slice(0, shown).map(desk), left: view.notable.length - shown, step: NOTABLE_STEP, onMore: more.notable, empty: emptyNotable }}
        every={{ rows: every.slice(0, everyShown).map(desk), left: every.length - everyShown, step: EVERY_STEP, onMore: more.every }}
        balances={view.balances} notes={[picksNote, partly, dollarsNote].filter((n): n is string => !!n)} refreshing={!!d.refreshing} />
    );
  }

  const filterBar = (
    <div>
      <ValueCounted value={mode} onChange={(m) => onFilters({ mode: m })} compact>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/70 pt-3">
          <label className="flex items-center gap-2 text-[13px]">
            <span className="font-semibold text-muted-foreground">Season</span>
            <select value={season} onChange={(e) => onFilters({ season: e.target.value })} className={selectCls}>
              <option value="all">All Seasons</option>
              {d.seasons.map((s) => <option key={s} value={String(s)}>{s}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-[13px]">
            <span className="font-semibold text-muted-foreground">Team</span>
            <select value={team ?? "all"} onChange={(e) => pickTeam(e.target.value === "all" ? null : e.target.value)} className={`${selectCls} max-w-[240px]`}>
              <option value="all">All Teams</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.id === mine ? " (You)" : ""}</option>)}
            </select>
          </label>
          <label className="flex min-h-8 cursor-pointer items-center gap-2 text-[13px] font-semibold text-muted-foreground">
            <Checkbox checked={noPicks} onCheckedChange={(v) => onFilters({ noPicks: v === true })} />
            Leave Out Draft Picks
          </label>
          <span className="ml-auto text-[12px] font-semibold tabular-nums text-muted-foreground">{count}</span>
        </div>
        {picksNote && <p className="mt-2 text-[12px] text-muted-foreground">{picksNote}</p>}
        {partly && <p className="mt-2 text-[12px] text-muted-foreground">{partly}</p>}
        {d.refreshing && <p className="mt-2 text-[12px] font-semibold text-muted-foreground" role="status">Updating with the latest moves. This page refreshes by itself.</p>}
        <TeamLogStatusLine leagueId={leagueId} />
        {d.isCommissioner && <PicksNeedALookLine leagueId={leagueId} />}
      </ValueCounted>
    </div>
  );

  const cell = "border-b border-border/70 py-2";
  return (
    <div className="pb-6">
      {filterBar}
      {team && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
          <span className="text-[13px] font-semibold [overflow-wrap:anywhere]">Trades with {view.name(team)}.</span>
          <SmallButton variant="outline" size="xs" onClick={() => pickTeam(null)}>Show Every Team</SmallButton>
        </div>
      )}
      <Box compact title="Most Notable Trades" sub="The most one-sided trades first. Each side shows what it got and its net: what it got less what it sent.">
        <CardStack compact more={<ShowMore left={view.notable.length - shown} step={NOTABLE_STEP} onMore={more.notable} />}>
          {view.notable.slice(0, shown).map((x) => <MoveCard key={x.t.id} m={toMove(x)} compact look={look} />)}
          {!view.notable.length && <div className="py-1 text-[13px] text-muted-foreground">{emptyNotable}</div>}
        </CardStack>
      </Box>
      <Box compact title={season === "all" ? "Lifetime Trade Balance" : `${season} Trade Balance`} sub={`Each team's nets added up over every trade it made${season === "all" ? "" : ` in ${season}`}${noPicks ? ", players only" : ""}.${mode === "team" ? " Each player counts once, in the trade that brought him to the team." : ""} Won and lost count trades old enough to judge; a trade with a pick still to be drafted waits for that draft.`}>
        <table className="w-full border-collapse text-[13px] tabular-nums">
          <thead><tr>
            <th className={`${kThTight} text-left pl-4`}>Team</th>
            <th className={`${kThTight} text-right`}>Trades</th>
            <th className={`${kThTight} text-right`}>Won</th>
            <th className={`${kThTight} text-right`}>Lost</th>
            <th className={`${kThTight} text-right pr-4`}>Net Value</th>
          </tr></thead>
          <tbody>
            {view.balances.map((b) => {
              const net = Math.round((mode === "team" ? b.team : b.total) * 10) / 10;
              return (
                <tr key={b.owner} className={b.owner === mine ? "bg-primary/[0.08]" : ""}>
                  <td className={`${cell} text-left leading-tight ${b.owner === mine ? "font-bold text-primary" : "font-semibold"} [overflow-wrap:anywhere] pl-4 pr-1`}>{view.name(b.owner)}</td>
                  <td className={`${cell} px-2 text-right`}>{b.trades}</td>
                  <td className={`${cell} px-2 text-right`}>{b.won}</td>
                  <td className={`${cell} px-2 text-right`}>{b.lost}</td>
                  <td className={`${cell} whitespace-nowrap text-right font-bold pl-2 pr-4 ${NET_CLASS[tradeVerdict(net)]}`}>{signed(net)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Box>
      <Box compact title="Every Trade" sub="Newest first. Trades with under six weeks of games since are too early to call; open one to see each side's pace.">
        <CardStack compact more={<ShowMore left={every.length - everyShown} step={EVERY_STEP} onMore={more.every} />}>
          {every.slice(0, everyShown).map((x) => <MoveCard key={x.t.id} m={toMove(x)} compact look={look} />)}
          {!every.length && <div className="py-1 text-[13px] text-muted-foreground">No trades in this view.</div>}
        </CardStack>
      </Box>
      <p className="px-4 pb-4 pt-1 text-[12px] text-muted-foreground">{dollarsNote}</p>
    </div>
  );
}
