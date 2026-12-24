/**
 * Baseball player page Game Log tab: the season as a navy dropdown in
 * the title row, Last 10 / Last 30 / Season / Dates as tabs (Dates opens a From / To pair of date inputs), and the
 * game table newest first with a Total row on top that sums whatever is shown. Hitters carry AVG / OBP / SLG on every
 * row (each game's own); pitchers carry ERA / WHIP the same way. The table scrolls sideways with the date column
 * pinned. Display only: the rows come from GET /api/players/:id/game-log (server/lib/playerGameLog.ts), every sum
 * and rate from shared/baseball/gameLog.ts; the IL note from /il-status.
 */
import { useState, type ReactNode } from "react";
import { type GameLogEntry, type PlayerIlStatus } from "@shared/baseball/playerPage";
import { gameLogRecord, gameLogView, orderedSpan, type DateSpan, type GameLogGroup, type GameLogRange, type GameLogView } from "@shared/baseball/gameLog";
import { fmt, shortDate } from "@shared/playerStatsCard";
import { useQuery } from "@tanstack/react-query";
import { playerKeys, usePlayerGameLog } from "@/hooks/queries/players";
import { FOCUS } from "@/lib/focusRing";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { PageCard, SectionTitle } from "./shared";
import { CardTabs, LEAGUE_COL_MARK, NavySelect, SideScroll } from "./cardControls";
import { seasonsOf, type PlayerStatsPayload } from "./playerStats";

type Kind = "hitter" | "pitcher";

export const RANGE_TABS: { key: GameLogRange; label: string }[] = [
  { key: "last10", label: "Last 10" },
  { key: "last30", label: "Last 30" },
  { key: "season", label: "Season" },
  { key: "dates", label: "Dates" },
];

const NO_DATES: DateSpan = { from: null, to: null };

/**
 * The seasons his Game Log can show (his MLB stat seasons, newest first) and
 * the newest season's log. Before his first MLB season lands in the stats
 * rows, a current-season log with games still counts. `hasLog` false = the
 * tab is hidden (prospects without MLB games).
 */
export function usePlayerGameLogSeasons(playerId: string | undefined, kind: Kind, enabled: boolean) {
  // Same key as usePlayerStats (the Stats tab and header read it too).
  const { data: stats, isPending: statsPending } = useQuery<PlayerStatsPayload>({
    queryKey: playerKeys.stats(playerId),
    enabled: enabled && !!playerId,
  });
  const statSeasons = seasonsOf(stats, kind)
    .map((s) => Number(s.season))
    .filter((s) => Number.isInteger(s));
  const thisYear = new Date().getFullYear();
  const latestSeason = statSeasons[0] ?? thisYear;
  const latest = usePlayerGameLog(playerId, latestSeason, undefined, { enabled: enabled && !!playerId && !statsPending });
  const seasons = statSeasons.length ? statSeasons : latest.data?.rows.length ? [thisYear] : [];
  // `pending`: still reading, so an empty list does not yet mean he has no games (the player card's tab waits on it).
  return { seasons, latest: latest.data, hasLog: seasons.length > 0, pending: enabled && !!playerId && (statsPending || latest.isPending) };
}

/** "Jul 31 vs DET" / "Jul 31 @ DET". */
export function gameLabel(g: Pick<GameLogEntry, "date" | "home" | "opp">): string {
  return `${shortDate(g.date)} ${g.home ? "vs" : "@"} ${g.opp ?? "-"}`;
}

function ilNote(il: PlayerIlStatus | undefined): string | null {
  if (!il?.onIl) return null;
  const list = il.list ? `the ${il.list} IL` : "the IL";
  return il.since ? `(on ${list} since ${shortDate(il.since)})` : `(on ${list})`;
}

/** A line of the table: one game alone, or the Total row (the server's keys plus the derived rates). */
type Line = Record<string, number | null>;

export interface Col {
  label: string;
  cell: (t: Line) => string;
  /** The value line field the column shows (shared/hosted/ledgerLines.ts categoryLineField), so the player card can mark
   *  the league's categories. */
  stat: string;
  /** AVG / OBP / SLG, ERA / WHIP: a little more room each side. */
  rate?: boolean;
}
const count = (label: string, key: string, stat = key): Col => ({ label, stat, cell: (t) => fmt.i(t[key]) });
/** Triples, on the player card's table only. */
const TRIPLES = count("3B", "triples");
const HIT_COLS: Col[] = [
  count("AB", "ab"),
  count("H", "hits"),
  count("2B", "doubles"),
  count("HR", "hr"),
  count("R", "runs"),
  count("RBI", "rbi"),
  count("BB", "bb"),
  count("SO", "so"),
  count("SB", "sb"),
  { label: "AVG", stat: "avg", cell: (t) => fmt.a3(t.avg), rate: true },
  { label: "OBP", stat: "obp", cell: (t) => fmt.a3(t.obp), rate: true },
  { label: "SLG", stat: "slg", cell: (t) => fmt.a3(t.slg), rate: true },
];
export const PITCH_COLS: Col[] = [
  { label: "IP", stat: "ip", cell: (t) => fmt.ip(t.ip) },
  count("H", "h"),
  count("ER", "er"),
  count("BB", "bb"),
  count("SO", "so"),
  // Home runs allowed: the value line calls them hra (a pitcher's HR_P).
  count("HR", "hr", "hra"),
  { label: "ERA", stat: "era", cell: (t) => fmt.f2(t.era), rate: true },
  { label: "WHIP", stat: "whip", cell: (t) => fmt.f2(t.whip), rate: true },
];
/** The card's hitter columns: the page's with triples after doubles. */
export const CARD_HIT_COLS: Col[] = HIT_COLS.flatMap((c) => (c.stat === "doubles" ? [c, TRIPLES] : [c]));

const cellCls = "h-[25px] px-[5px] text-center border-b border-border whitespace-nowrap";
const rateCls = "px-[7px]";
/** The date column stays put while the rest scrolls under it. */
const stickyCls = "sticky left-0 z-[1] bg-card pl-3.5 font-bold shadow-[1px_0_0_hsl(var(--border))]";
/** Row tints laid over the card color, so the pinned date cell stays opaque. */
const HR_TINT = "bg-card bg-[linear-gradient(hsl(var(--primary)/0.06),hsl(var(--primary)/0.06))]";
const TOTAL_TINT = "bg-card bg-[linear-gradient(hsl(var(--primary)/0.1),hsl(var(--primary)/0.1))]";

/** The table's look: the player page's, or the player card's (W/L and 3B for a hitter, the Total row's games and record). */
type LogVariant = "page" | "card";

function GameTable({ view, pitching, variant, marked }: { view: GameLogView<GameLogEntry>; pitching: boolean; variant: LogVariant; marked?: ReadonlySet<string> }) {
  const card = variant === "card";
  const cols = pitching ? PITCH_COLS : card ? CARD_HIT_COLS : HIT_COLS;
  const showDec = pitching && view.games.some(({ game }) => game.decision);
  const showResult = card && !pitching;
  const width = 2 + (showDec ? 1 : 0) + (showResult ? 1 : 0) + cols.length;
  const last = (i: number) => (i === cols.length - 1 ? "pr-3.5" : "");
  const statCells = (t: Line, tint?: string) =>
    cols.map((c, i) => (
      <td key={c.label} className={cn(cellCls, c.rate && rateCls, last(i), tint)}>
        {c.cell(t)}
      </td>
    ));
  return (
    <SideScroll label="Games, scrolls sideways">
        <table className="min-w-full border-collapse text-[12.5px] leading-none tabular-nums" data-testid="game-log-table">
          <thead>
            <tr className="text-[11.5px] font-semibold text-muted-foreground">
              <th scope="col" className={cn(cellCls, stickyCls, "font-semibold")}>
                Date
              </th>
              <th scope="col" className={cellCls}>
                Opp
              </th>
              {showDec && (
                <th scope="col" className={cellCls}>
                  Dec
                </th>
              )}
              {showResult && (
                <th scope="col" className={cellCls}>
                  W/L
                </th>
              )}
              {cols.map((c, i) => (
                <th key={c.label} scope="col" className={cn(cellCls, c.rate && rateCls, last(i), marked?.has(c.stat) && LEAGUE_COL_MARK)}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="text-foreground">
            {view.games.length === 0 ? (
              <tr>
                <td colSpan={width} className="px-3.5 py-3.5 text-left text-muted-foreground">
                  No games in these dates.
                </td>
              </tr>
            ) : (
              <>
                <tr className="font-extrabold" data-testid="game-log-total">
                  <th scope="row" className={cn(cellCls, stickyCls, TOTAL_TINT, "font-extrabold")}>
                    Total
                  </th>
                  <td className={cn(cellCls, TOTAL_TINT)}>{card ? `${view.games.length} ${view.games.length === 1 ? "game" : "games"}` : null}</td>
                  {showDec && <td className={cn(cellCls, TOTAL_TINT)} />}
                  {showResult && <td className={cn(cellCls, TOTAL_TINT)}>{gameLogRecord(view.games)}</td>}
                  {statCells(view.total, TOTAL_TINT)}
                </tr>
                {view.games.map(({ game: g, line }, i) => {
                  const tint = !pitching && g.stats.hr ? HR_TINT : undefined;
                  return (
                    <tr key={`${g.date}-${g.gamePk ?? i}`}>
                      <th scope="row" className={cn(cellCls, stickyCls, tint)}>
                        {shortDate(g.date)}
                      </th>
                      <td className={cn(cellCls, tint)}>
                        {g.home ? "" : "@ "}
                        {g.opp ?? "-"}
                      </td>
                      {showDec && <td className={cn(cellCls, "font-semibold", tint)}>{g.decision ?? ""}</td>}
                      {showResult && (
                        <td className={cn(cellCls, "font-semibold", g.won === true ? "text-primary" : g.won === false && "text-destructive", tint)}>
                          {g.won === true ? "W" : g.won === false ? "L" : ""}
                        </td>
                      )}
                      {statCells(line, tint)}
                    </tr>
                  );
                })}
              </>
            )}
          </tbody>
        </table>
    </SideScroll>
  );
}

const fieldCls = "flex min-w-0 flex-col gap-1 text-[11px] font-semibold leading-tight text-muted-foreground";
const inputCls = cn("h-10 min-w-0 rounded-md border border-input bg-background px-2 text-[13px] font-medium text-foreground", FOCUS);

export function GameLogCard({
  playerId,
  seasons,
  il,
  variant = "page",
  leagueStats,
  summary,
}: {
  playerId: string;
  /** Seasons with MLB games, newest first (usePlayerGameLogSeasons). */
  seasons: number[];
  il: PlayerIlStatus | undefined;
  /** "card": the player card's table. */
  variant?: LogVariant;
  /** The player card: the value line fields that are the league's categories, their heads marked. */
  leagueStats?: ReadonlySet<string>;
  /** The player card: drawn between the games line and the table, from the Total row of the games shown. */
  summary?: (total: Record<string, number | null>, group: GameLogGroup) => ReactNode;
}) {
  const [range, setRange] = useState<GameLogRange>("last10");
  const [dates, setDates] = useState<DateSpan>(NO_DATES);
  const [pickedSeason, setPickedSeason] = useState<number | null>(null);
  const season = pickedSeason != null && seasons.includes(pickedSeason) ? pickedSeason : seasons[0];
  const { data: log, isPending, isError } = usePlayerGameLog(playerId, season, undefined, { enabled: season != null });

  const view = log ? gameLogView(log.rows, log.group, range, dates) : null;
  const note = season === seasons[0] ? ilNote(il) : null;
  const pickSeason = (s: number) => {
    setPickedSeason(s);
    setDates(NO_DATES);
  };
  // Dates picked backwards swap, in the inputs too.
  const pickDate = (end: keyof DateSpan, value: string) => setDates((d) => orderedSpan({ ...d, [end]: value || null }));

  const seasonPicker =
    seasons.length > 0 && season != null ? (
      <NavySelect
        options={seasons.map((s) => ({ key: String(s), label: String(s) }))}
        value={String(season)}
        onChange={(v) => pickSeason(Number(v))}
        label="Season"
        testId="select-game-log-season"
      />
    ) : undefined;

  return (
    <PageCard testId="card-game-log">
      <SectionTitle right={seasonPicker}>Game Log</SectionTitle>
      {isPending && season != null ? (
        <Skeleton className="h-40" />
      ) : isError ? (
        <p className="text-sm text-muted-foreground">Could not load the game log.</p>
      ) : !log || !view?.season ? (
        <p className="text-sm text-muted-foreground" data-testid="text-no-games">
          No MLB games in {season}.
        </p>
      ) : (
        <>
          <CardTabs items={RANGE_TABS} active={range} onChange={setRange} label="Games shown" testId="game-log-range" />
          {range === "dates" && (
            <div role="group" aria-label="Pick dates" className="mt-2.5 grid grid-cols-2 gap-2.5 rounded-md border border-border bg-muted/50 p-3" data-testid="game-log-dates">
              <label className={fieldCls}>
                <span>From</span>
                <input
                  type="date"
                  className={inputCls}
                  min={view.season.first}
                  max={view.season.last}
                  value={dates.from ?? ""}
                  onChange={(e) => pickDate("from", e.target.value)}
                  data-testid="input-game-log-from"
                />
              </label>
              <label className={fieldCls}>
                <span>To</span>
                <input
                  type="date"
                  className={inputCls}
                  min={view.season.first}
                  max={view.season.last}
                  value={dates.to ?? ""}
                  onChange={(e) => pickDate("to", e.target.value)}
                  data-testid="input-game-log-to"
                />
              </label>
            </div>
          )}
          <p className="mb-2 mt-2.5 text-[12.5px] leading-snug text-muted-foreground tabular-nums" aria-live="polite" data-testid="game-log-sub">
            {view.games.length} {view.games.length === 1 ? "game" : "games"} ·{" "}
            {view.span ? `${shortDate(view.span.from)} to ${shortDate(view.span.to)}` : `last game ${shortDate(view.season.last)}`}
            {note && <> {note}</>}
          </p>
          {summary?.(view.total, log.group)}
          <GameTable view={view} pitching={log.group === "pitching"} variant={variant} marked={leagueStats} />
        </>
      )}
    </PageCard>
  );
}
