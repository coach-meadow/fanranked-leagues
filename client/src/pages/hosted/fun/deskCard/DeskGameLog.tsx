/**
 * The desktop hosted card's Game Log: the season and the range, the league's categories over
 * the games shown as one strip, and the games under their total. The games, sums and columns are the player page's own
 * (shared/baseball/gameLog.ts, components/player/GameLogCard.tsx).
 */
import { useState } from "react";
import { Link } from "wouter";
import { CARD_HIT_COLS, PITCH_COLS, RANGE_TABS, usePlayerGameLogSeasons, type Col } from "@/components/player/GameLogCard";
import { usePlayerGameLog } from "@/hooks/queries/players";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { gameLogRecord, gameLogView, orderedSpan, type DateSpan, type GameLogRange } from "@shared/baseball/gameLog";
import { valueLineCategory } from "@shared/hosted/ledgerLines";
import { shortDate } from "@shared/playerStatsCard";
import { Loading } from "../AppShell";
import { cardStatFacts } from "../cardTabs/statTabParts";
import { FrameTabs } from "../leagueFrame";
import { fmtStat } from "../numbers";
import { catLabel, isPitchCat } from "../rosterRow";
import { CardTable, Figures, LINK, MARK_NOTE, MUTED_LINE, Opp, Sec, type TableRow } from "./parts";

const NO_DATES: DateSpan = { from: null, to: null };
/** At bats, runs, hits: the order the season tables read. */
const HIT_ORDER = ["ab", "runs", "hits"];
const HIT_COLS = [...HIT_ORDER.map((k) => CARD_HIT_COLS.find((c) => c.stat === k)!), ...CARD_HIT_COLS.filter((c) => !HIT_ORDER.includes(c.stat))];
const INPUT = "h-8 rounded-md border border-border bg-background px-2 text-[12.5px] font-medium text-foreground";

export function DeskGameLog({ d, playerId }: { d: any; playerId: string }) {
  const f = cardStatFacts(d, playerId);
  const { seasons, hasLog, pending } = usePlayerGameLogSeasons(f.id, f.pitcher ? "pitcher" : "hitter", true);
  const [range, setRange] = useState<GameLogRange>("last10");
  const [dates, setDates] = useState<DateSpan>(NO_DATES);
  const [picked, setPicked] = useState<number | null>(null);
  const season = picked != null && seasons.includes(picked) ? picked : seasons[0];
  const { data: log, isPending, isError } = usePlayerGameLog(f.id, season, undefined, { enabled: season != null });
  const view = log ? gameLogView(log.rows, log.group, range, dates) : null;
  const pickDate = (end: keyof DateSpan, value: string) => setDates((s) => orderedSpan({ ...s, [end]: value || null }));
  const right = (
    <>
      {seasons.length > 0 && <label className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">Season <select value={season} onChange={(e) => { setPicked(Number(e.target.value)); setDates(NO_DATES); }} data-testid="select-game-log-season" className={INPUT}>{seasons.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>}
      {HAS_PLAYER_PAGES && <Link href={`/player/${f.id}`} className={LINK} data-testid="link-card-full-game-log">Full game log on his page</Link>}
    </>
  );
  const body = () => {
    if (!hasLog) return pending ? <Loading pad="px-0" /> : <div className={MUTED_LINE} data-testid="text-no-games">No MLB games yet.</div>;
    if (isError) return <div className={MUTED_LINE}>Could not load the game log.</div>;
    if (isPending) return <Loading pad="px-0" />;
    if (!log || !view?.season) return <div className={MUTED_LINE} data-testid="text-no-games">{`No MLB games in ${season}.`}</div>;
    const pitching = log.group === "pitching";
    const cols: Col[] = pitching ? PITCH_COLS : HIT_COLS;
    const shown = f.sideCats.filter((c) => isPitchCat(c, f.sctx) === pitching);
    const showDec = pitching && view.games.some(({ game }) => game.decision);
    const cells = (line: Record<string, number | null>) => Object.fromEntries(cols.map((c) => [c.stat, c.stat === "hr" && !pitching && line.hr ? { v: c.cell(line), cls: "font-bold text-primary" } : c.cell(line)]));
    const total: TableRow = { key: "total", tone: "me", testId: "game-log-total", cells: { ...Object.fromEntries(cols.map((c) => [c.stat, c.cell(view.total)])), date: "Total", opp: `${view.games.length} ${view.games.length === 1 ? "game" : "games"}`, wl: pitching ? "" : gameLogRecord(view.games) } };
    return (
      <>
        <FrameTabs items={RANGE_TABS} active={range} onChange={setRange} label="Games shown" />
        {range === "dates" && (
          <div role="group" aria-label="Pick dates" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-1 py-2.5 text-[12px] text-muted-foreground" data-testid="game-log-dates">
            {(["from", "to"] as const).map((k) => <label key={k} className="inline-flex items-center gap-2">{k === "from" ? "From" : "To"} <input type="date" className={INPUT} min={view.season!.first} max={view.season!.last} value={dates[k] ?? ""} onChange={(e) => pickDate(k, e.target.value)} data-testid={`input-game-log-${k}`} /></label>)}
            {view.span && <span aria-live="polite">{shortDate(view.span.from)} to {shortDate(view.span.to)}</span>}
          </div>
        )}
        {shown.length > 0 && <div className="my-3"><Figures small testId="game-log-league-tiles" items={shown.map((c) => ({ label: catLabel(c, f.sctx), value: fmtStat(c, valueLineCategory(view.total, c, pitching ? "P" : "H", f.sctx)) }))} /></div>}
        {view.games.length === 0 ? <div className={MUTED_LINE}>No games in these dates.</div> : (
          <CardTable label="Games" testId="game-log-table"
            cols={[{ key: "date", label: "Date", w: 62 }, { key: "opp", label: "Opp", w: 78, right: false }, ...(!pitching || showDec ? [{ key: "wl", label: pitching ? "Dec" : "W/L", w: 56, right: false }] : []), ...cols.map((c) => ({ key: c.stat, label: c.label, mark: f.leagueStats.has(c.stat) }))]}
            rows={[total, ...view.games.map(({ game: g, line }, i): TableRow => ({ key: `${g.date}-${g.gamePk ?? i}`, cells: { ...cells(line), date: shortDate(g.date), opp: <Opp home={g.home} team={g.opp} />, wl: pitching ? g.decision ?? "" : { v: g.won === true ? "W" : g.won === false ? "L" : "", cls: `font-bold ${g.won ? "text-primary" : "text-destructive"}` } } }))]} />
        )}
      </>
    );
  };
  return <Sec title="Game Log" right={right} testId="card-log-tab" info={<><span>Newest first. The Total row sums the games shown, and the strip is that stretch in the league's own categories.</span>{f.leagueStats.size > 0 && <span>{MARK_NOTE}</span>}</>}>{body()}</Sec>;
}
