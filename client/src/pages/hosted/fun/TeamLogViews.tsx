/**
 * The Team Log on the desktop Team tab: Table is each
 * player's stats with his games in the lineup and on the team; Day by Day a strip of his days; Who Did It each player's
 * part of the team's total in one stat. The rows, the Total and the marks are team-day's `log`; every calendar icon and
 * strip opens his season (LogCalendarPop). TeamLog.tsx draws the synced league look's and the phone's.
 */
import { useState, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { LOG_DAY, benchGames, logShares, type LineupLogRow, type LogDayMark } from "@shared/hosted/lineupLog";
import { LOG_DAY_LEGEND, LOG_DAY_TEXT, logAxis } from "@shared/hosted/teamLogCalendar";
import { fmtPts, fmtStat, posList } from "./AppShell";
import { KeyMark, Segmented } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { LOG_MARK, LogCalendarPop, type LogSeason } from "./LogCalendarPop";
import { PlayerName } from "./PlayerCard";
import { FAINT, LeadText, STAT_TD, TUNED_HEAD, TUNED_ROW, TUNED_TABLE, TUNED_TOTAL, TunedSection, dashOnce, isBlankStat } from "./RosterTable";
import { LEAD_LABEL, PTS_EMPHASIS, catDayLine, catLabel, isRateCat, leadCell, rowLeadCell, rowStat, type LeadKey } from "./rosterRow";
import { sideCount, sideEmpty, type LogSide } from "./TeamLog";

type View = "table" | "days" | "share";
const VIEWS: { key: View; label: string }[] = [{ key: "table", label: "Table" }, { key: "days", label: "Day by Day" }, { key: "share", label: "Who Did It" }];
/** The picked view stays picked, as the views beside it do. */
const VIEW_KEY = "fanranked-team-log-view";
const SIDES: { key: LogSide; label: string }[] = [{ key: "in", label: "In Your Lineup" }, { key: "out", label: "Not in Your Lineup" }];

export interface LogTeamSide { title: "Hitters" | "Pitchers"; rows: LineupLogRow[]; totals: Record<string, any> | null | undefined; cats: string[]; lead: LeadKey }
interface ViewProps { sides: LogTeamSide[]; out: boolean; points: boolean; season: LogSeason; /** The first day shown. */ from: string }

const Who = ({ r }: { r: LineupLogRow }) => (
  <span className="block min-w-0 leading-tight">
    <span className="block whitespace-nowrap font-semibold text-primary">{r.linked === false ? <span className="text-foreground">{r.name}</span> : <PlayerName id={r.playerId} name={r.name} />}</span>
    <span className="mt-0.5 flex items-center gap-[5px] text-[11.5px] text-muted-foreground">{r.team && <TeamBadge team={r.team} />}{posList(r.positions).join(", ")}</span>
  </span>
);
const Icon = ({ r, season }: { r: LineupLogRow; season: LogSeason }) => (
  <LogCalendarPop row={r} season={season} className={(open) => `inline-grid h-7 w-7 shrink-0 place-items-center rounded-md ${open ? "bg-secondary text-secondary-foreground" : "text-[#7D8CA5] hover:bg-secondary hover:text-secondary-foreground"}`}><CalendarDays aria-hidden className="h-4 w-4" /></LogCalendarPop>
);
const Empty = ({ out }: { out: boolean }) => <div className="px-4 py-3 text-[12.5px] text-muted-foreground">{sideEmpty(out)}</div>;

function LogTable({ side, stats, nameW, out, points, season }: Omit<ViewProps, "sides" | "from"> & { side: LogTeamSide; /** The stat columns the wider side has, so the two tables line up. */ stats: number; nameW: number }) {
  const sctx = useLeagueScoring();
  const { title, rows, totals, cats, lead } = side;
  const spare = Math.max(0, stats - cats.length - 1 - (points ? 1 : 0));
  const fill = Array.from({ length: spare }, (_, i) => <td key={`x${i}`} />);
  const stat = (key: string, text: string, first = false) => <td key={key} className={`${STAT_TD} ${isBlankStat(text) ? FAINT : ""}`}>{first ? <LeadText>{dashOnce(text)}</LeadText> : text}</td>;
  return (
    <>
      <TunedSection title={title} note={`${rows.length} ${sideCount(out)}`} />
      {rows.length === 0 ? <Empty out={out} /> : (
        <div className="overflow-x-auto">
          <table className={TUNED_TABLE} style={{ minWidth: nameW + 214 + stats * 46 }}>
            <colgroup><col style={{ width: nameW }} /><col style={{ width: 58 }} /><col style={{ width: 60 }} /><col style={{ width: 62 }} />{Array.from({ length: stats }, (_, i) => <col key={i} style={i === (points ? 1 : 0) ? { width: 70 } : undefined} />)}<col style={{ width: 10 }} /></colgroup>
            <thead><tr className={TUNED_HEAD}>
              <th className="pl-4 text-left">Player</th>
              <th className={STAT_TD} title={out ? "Games he played for you out of your starting lineup: your bench, injured list or minors" : "Games he played from your starting lineup"}>{out ? "Out of It" : "In Lineup"}</th>
              <th className={STAT_TD} title="Games he played while on your team, your bench included">On Team</th>
              <th className="whitespace-nowrap pr-3.5 text-right" title="Games in your lineup out of games on your team">% Used</th>
              {points && <th className={STAT_TD}>Pts</th>}
              <th className={STAT_TD}><LeadText>{LEAD_LABEL[lead]}</LeadText></th>
              {cats.map((c) => <th key={c} className={STAT_TD}>{catLabel(c, sctx)}</th>)}{fill}<th />
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.playerId} data-player-row={r.playerId} className={`h-[43px] ${TUNED_ROW}`}>
                  <td className="py-1 pl-4"><span className="flex items-center justify-between gap-1"><Who r={r} /><Icon r={r} season={season} /></span></td>
                  <td className={STAT_TD}>{out ? benchGames(r) : r.inLineup}</td>
                  <td className={`${STAT_TD} text-muted-foreground`}>{r.onTeam}</td>
                  <td className="pr-3.5 text-right font-semibold">{r.pct != null ? `${r.pct}%` : "-"}</td>
                  {points && <td className={`${STAT_TD} ${PTS_EMPHASIS}`}>{r.played ? fmtPts(r.points ?? 0) : "-"}</td>}
                  {stat("lead", rowLeadCell(lead, r), true)}
                  {cats.map((c) => stat(c, rowStat(c, r, fmtStat)))}{fill}<td />
                </tr>
              ))}
              <tr className={TUNED_TOTAL}>
                <td className="pl-4">Total</td><td /><td /><td />
                {points && <td className={`${STAT_TD} ${PTS_EMPHASIS}`}>{fmtPts(totals?.points ?? 0)}</td>}
                <td className={STAT_TD}><LeadText>{leadCell(lead, totals ?? {})}</LeadText></td>
                {cats.map((c) => <td key={c} className={STAT_TD}>{fmtStat(c, totals?.[c])}</td>)}{fill}<td />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const DAYS_GRID = { gridTemplateColumns: "160px minmax(120px,1fr) 52px 52px 312px" };

function LogDaysView({ sides, out, season, from }: ViewProps) {
  const sctx = useLeagueScoring();
  const marks = new Set(sides.flatMap((s) => s.rows.map((r) => r.cal)).join(""));
  return (
    <>
      <div className="flex flex-wrap gap-x-[18px] gap-y-1 px-4 pt-3.5 text-[12px]">{LOG_DAY_LEGEND.filter((l) => marks.has(l.mark)).map((l) => <KeyMark key={l.mark} className={`h-[11px] w-[11px] rounded-[2px] ${LOG_MARK[l.mark]}`}>{l.label}</KeyMark>)}</div>
      {sides.map((s) => {
        const length = Math.max(0, ...s.rows.map((r) => r.cal.length));
        return (
          <div key={s.title}>
            <TunedSection title={s.title} note={`${s.rows.length} ${sideCount(out)}`} />
            {s.rows.length === 0 ? <Empty out={out} /> : (
              <div className="overflow-x-auto"><div className="min-w-[800px] text-[12.5px]">
                <div className={`grid items-center gap-x-2.5 px-4 ${TUNED_HEAD}`} style={DAYS_GRID}>
                  <span>Player</span>
                  <span aria-hidden className="relative h-4">{logAxis(from, length).map((t) => <span key={t.at} className="absolute whitespace-nowrap font-medium" style={{ left: `${t.at * 100}%` }}>{t.label}</span>)}</span>
                  <span className="whitespace-nowrap text-right">{out ? "Out of It" : "In Lineup"}</span><span className="whitespace-nowrap text-right">On Team</span><span>Stats</span>
                </div>
                {s.rows.map((r) => (
                  <div key={r.playerId} className={`grid min-h-11 items-center gap-x-2.5 px-4 ${TUNED_ROW}`} style={DAYS_GRID}>
                    <Who r={r} />
                    <LogCalendarPop row={r} season={season} className={(open) => `flex h-5 w-full gap-px rounded-[3px] ring-primary ring-offset-2 ring-offset-background hover:ring-[1.5px] ${open ? "ring-[1.5px]" : ""}`}>
                      {r.cal.split("").map((m, i) => <i key={i} aria-hidden title={LOG_DAY_TEXT[m as LogDayMark]} className={`h-full min-w-0 flex-1 rounded-[1px] ${m === LOG_DAY.none ? "" : LOG_MARK[m as LogDayMark]}`} />)}
                    </LogCalendarPop>
                    <b className="text-right font-semibold tabular-nums">{out ? benchGames(r) : r.inLineup}</b>
                    <span className="text-right tabular-nums text-muted-foreground">{r.onTeam}</span>
                    <span className="leading-snug tabular-nums text-muted-foreground">{catDayLine(r, s.cats.filter((c) => !isRateCat(c) || c === "ERA"), fmtStat, sctx) || "-"}</span>
                  </div>
                ))}
              </div></div>
            )}
          </div>
        );
      })}
    </>
  );
}

const PTS = "pts";
/** Points run longer ("1,204.5") than any count, so the number column has two widths. */
const shareGrid = (points: boolean) => ({ gridTemplateColumns: `142px minmax(0,1fr) ${points ? 54 : 38}px 36px 28px` });

function ShareSide({ side, points, out, season }: { side: LogTeamSide; points: boolean; out: boolean; season: LogSeason }) {
  const sctx = useLeagueScoring();
  const cats = side.cats.filter((c) => !isRateCat(c));
  const items = [...(points ? [{ key: PTS, label: "Pts" }] : []), ...cats.map((c) => ({ key: c, label: catLabel(c, sctx) }))];
  const first = items.find((i) => i.key === PTS || i.label === (side.title === "Hitters" ? "HR" : "K")) ?? items[0];
  const [picked, setPicked] = useState<string | null>(null);
  const cat = items.some((i) => i.key === picked) ? picked! : first?.key;
  const amount = (r: LineupLogRow) => Number((cat === PTS ? r.points : r.stats?.[cat ?? ""]) ?? 0);
  const total = Number((cat === PTS ? side.totals?.points : side.totals?.[cat ?? ""]) ?? 0);
  const grid = shareGrid(cat === PTS);
  const show = (v: number) => (cat === PTS ? fmtPts(v) : fmtStat(cat ?? "", v));
  return (
    <div className="min-w-0">
      <div className="flex min-h-[50px] flex-wrap items-center justify-between gap-2 border-b border-border py-2 pl-4 pr-3">
        <span className="font-display text-[21px] leading-none text-secondary dark:text-foreground">{side.title}</span>
        {items.length > 1 && (items.length <= 7 ? <Segmented items={items} active={cat!} onChange={setPicked} label={`${side.title}: which stat`} />
          : <select value={cat} onChange={(e) => setPicked(e.target.value)} aria-label={`${side.title}: which stat`} className="h-8 rounded-md border border-border bg-background px-2 text-[12px] font-semibold">{items.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</select>)}
      </div>
      {side.rows.length === 0 || !cat ? <Empty out={out} /> : (
        <div className="text-[13px]">
          <div className="grid min-h-[34px] items-center gap-2 border-b border-[#EBEEF2] bg-[#EEF5EA] pl-4 pr-2.5 font-semibold dark:border-border/50 dark:bg-primary/15" style={grid}><span>Team</span><span /><span className="text-right tabular-nums">{show(total)}</span><span /><span /></div>
          {logShares(side.rows, total, amount).map(({ row, value, share, bar }) => (
            <div key={row.playerId} className={`grid min-h-11 items-center gap-2 pl-4 pr-2.5 ${TUNED_ROW}`} style={grid}>
              <Who r={row} />
              <span aria-hidden className="h-[9px] overflow-hidden rounded-[2px] bg-muted"><i className="block h-full rounded-[2px] bg-[#1C3155] dark:bg-[#5E7FB8]" style={{ width: `${bar * 100}%` }} /></span>
              <b className="text-right font-semibold tabular-nums">{show(value)}</b>
              <span className="text-right tabular-nums text-muted-foreground">{share != null ? `${share}%` : "-"}</span>
              <Icon r={row} season={season} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TeamLogViews({ which, onWhich, nameW, pending, ...p }: ViewProps & { which: LogSide; onWhich: (s: LogSide) => void; nameW: number; /** In place of the rows while this side is still being added up. */ pending?: ReactNode }) {
  const [view, setViewState] = useState<View>(() => { try { return VIEWS.find((v) => v.key === localStorage.getItem(VIEW_KEY))?.key ?? "table"; } catch { return "table"; } });
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* a private window keeps it for the page */ } };
  const stats = Math.max(...p.sides.map((s) => s.cats.length + 1 + (p.points ? 1 : 0)));
  return (
    <div className="pb-2" data-testid="team-log">
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 pt-3">
        <Segmented items={VIEWS} active={view} onChange={setView} label="Team Log view" />
        <Segmented items={SIDES} active={which} onChange={onWhich} label="Which games" />
      </div>
      {pending ?? (view === "table" ? p.sides.map((s) => <LogTable key={s.title} side={s} stats={stats} nameW={Math.max(180, nameW)} out={p.out} points={p.points} season={p.season} />)
        : view === "days" ? <LogDaysView {...p} />
        : <div className="mt-2.5 grid grid-cols-2 divide-x divide-border border-t border-border">{p.sides.map((s) => <ShareSide key={s.title} side={s} points={p.points} out={p.out} season={p.season} />)}</div>)}
    </div>
  );
}
