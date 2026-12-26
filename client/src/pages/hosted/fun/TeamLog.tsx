/**
 * The Team Log: every player who started for
 * the team in the period, with the stats from his days in its starting lineup, his games in the lineup and on the
 * team, % Used, and a calendar of his season, with how he was acquired and let
 * go above it. The rows and the Total come from team-day `view=log`
 * (server/hosted/fun/lineupLog.ts), the Total being the Stats view's. A toggle turns the tables to Not in Your Lineup
 *: each player's stats from the games he played for the team out of its lineup, with their own Total.
 *
 *  - TeamLogTable: a desktop side (the Team tab's Team Log view, DayView), the calendar a popover that opens on hover
 *    and stays open on a click.
 *  - PhoneTeamLog: the phone page, opened from the info beside a Total; the calendar opens under the row.
 */
import { Fragment, useEffect, useRef, useState, type CSSProperties } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { TeamBadge } from "@/components/ui/team-badge";
import { LOG_DAY, TEAM_LOG_VIEW, benchGames, stayText, type LineupLog, type LineupLogRow, type LogDayMark, type LogStay } from "@shared/hosted/lineupLog";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { PlayerName } from "./PlayerCard";
import { FOCUS, Segmented, fmtPts, fmtStat, posList } from "./AppShell";
import { catLabel, leadCell, rowLeadCell, rowStat, LEAD_LABEL, PTS_EMPHASIS, type LeadKey } from "./rosterRow";
import { catsAfterLead } from "@shared/hosted/categoryOrder";
import { useLeagueScoring } from "./leagueScoring";
import { logCalendarMonths, logCalendarMultiYear, logMonthLabel, LOG_DAY_LEGEND, LOG_DAY_TEXT } from "@shared/hosted/teamLogCalendar";
import { logRangeText, offseasonLinkFacts, offseasonPeriod, periodOf, teamLogNote, teamViewOf, type TeamPeriod } from "./teamViews";
import { OffseasonStateView, type OffseasonViewFacts } from "./OffseasonState";
import { OFFSEASON_TAG, teamViewOffseason, type OffseasonLinkTo } from "@shared/hosted/offseasonScreens";

/**
 * A calendar cell by its mark: navy he played in the lineup, gray he played from the bench, faint he did not play,
 * outlined off the team, empty on a day with no league games.
 */
const MARK_CLS: Record<LogDayMark, string> = {
  [LOG_DAY.lineup]: "bg-secondary",
  [LOG_DAY.bench]: "bg-muted-foreground/40",
  [LOG_DAY.idle]: "bg-muted-foreground/[0.13]",
  [LOG_DAY.off]: "border border-border",
  [LOG_DAY.none]: "",
};

/** "28 of 32 games in your lineup (88%)". */
const gamesSummary = (r: LineupLogRow) => `${r.inLineup} of ${r.onTeam} games in your lineup${r.pct != null ? ` (${r.pct}%)` : ""}`;

/** The months of a player's run and the legend; four months to a row on desktop, three on the phone. */
export function LogCalendar({ from, cal, compact = false }: { from: string; cal: string; compact?: boolean }) {
  const size = compact ? 12 : 13;
  const months = logCalendarMonths(from, cal);
  // A run across New Year names each month's year.
  const multiYear = logCalendarMultiYear(months);
  const legend = (mark: LogDayMark, label: string) => (
    <span className="flex items-center gap-1.5"><span aria-hidden className={`shrink-0 rounded-[2px] ${MARK_CLS[mark]}`} style={{ width: size - 2, height: size - 2 }} />{label}</span>
  );
  return (
    <div className={`grid ${compact ? "mt-2.5 grid-cols-3 gap-x-2.5 gap-y-3" : "mt-3 grid-cols-4 gap-3.5"}`}>
      {months.map((m) => (
        <div key={`${m.year}-${m.month}`}>
          <div className="mb-1 text-[11px] font-bold text-foreground/75">{logMonthLabel(m, multiYear, compact)}</div>
          <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(7, ${size}px)` }}>
            {Array.from({ length: m.lead }, (_, i) => <span key={`lead${i}`} aria-hidden />)}
            {m.days.map((d) => <span key={d.iso} title={`${fmtIsoMonthDay(d.iso)}: ${LOG_DAY_TEXT[d.mark]}`} className={`box-border rounded-[2px] ${MARK_CLS[d.mark]}`} style={{ width: size, height: size }} />)}
          </div>
        </div>
      ))}
      <div className={`flex flex-col justify-end ${compact ? "gap-[5px] text-[10.5px]" : "gap-1.5 text-[11px]"} text-foreground/75`}>
        {LOG_DAY_LEGEND.map((l) => <Fragment key={l.mark}>{legend(l.mark, l.label)}</Fragment>)}
      </div>
    </div>
  );
}

/**
 * How he was acquired and let go, a line or two a stay with the team ("Acquired: Trade from Beta, Jun 1", "Let Go:
 * Dropped, Aug 2"; no Let Go while he is still on the team); `year` is the log's season, so a date in another year names it.
 */
export function LogStays({ stays, year, compact = false }: { stays: LogStay[]; year: number; compact?: boolean }) {
  if (stays.length === 0) return null;
  return (
    <dl className={`mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 ${compact ? "text-[11.5px]" : "text-[12px]"}`}>
      {stays.map((s, i) => {
        const t = stayText(s, year);
        const gap = i ? "mt-1.5" : "";
        return (
          <Fragment key={i}>
            <dt className={`font-semibold text-muted-foreground ${gap}`}>Acquired</dt><dd className={gap}>{t.came}</dd>
            {t.left && <><dt className="font-semibold text-muted-foreground">Let Go</dt><dd>{t.left}</dd></>}
          </Fragment>
        );
      })}
    </dl>
  );
}

/** The Team Log's two sides: stats from the days in your lineup (the default), or from the games out of it. */
export type LogSide = "in" | "out";
const LOG_SIDES: { key: LogSide; label: string }[] = [{ key: "in", label: "In Your Lineup" }, { key: "out", label: "Not in Your Lineup" }];

export function LogSideToggle({ value, onChange, className }: { value: LogSide; onChange: (side: LogSide) => void; className?: string }) {
  return <Segmented items={LOG_SIDES} value={value} onChange={onChange} aria-label="Which games" className={className} />;
}

/**
 * One side's rows and Total rows: In Your Lineup is the log's rows and the Stats view's Total (`totals`); Not in Your
 * Lineup its `bench`, null while the season's lines don't have it yet.
 */
export function logSide(log: LineupLog, side: LogSide, totals: { hitters?: Record<string, any>; pitchers?: Record<string, any> } | null | undefined) {
  if (side === "in") return { hitters: log.hitters, pitchers: log.pitchers, totals: { hitters: totals?.hitters, pitchers: totals?.pitchers } };
  if (log.bench) return { hitters: log.bench.hitters, pitchers: log.bench.pitchers, totals: log.bench.totals };
  // A period with no scored days has nothing to wait for.
  return log.days ? null : { hitters: [], pitchers: [], totals: { hitters: undefined, pitchers: undefined } };
}

/** Not in Your Lineup on a Yahoo season whose lines are still being added up again. */
export const LOG_OUT_PENDING = "Not in Your Lineup is still being added up for this season. Check back later today.";

/** Desktop: the calendar icon in a row, its season in a popover that opens on hover and stays open on a click. */
function CalendarPopover({ row, from }: { row: LineupLogRow; from: string }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | null>(null);
  const hold = () => { if (timer.current != null) { window.clearTimeout(timer.current); timer.current = null; } };
  const show = () => { hold(); setOpen(true); };
  const hide = () => { hold(); if (!pinned) timer.current = window.setTimeout(() => setOpen(false), 150); };
  useEffect(() => () => hold(), []);
  const label = `Show the days ${row.name} was in your lineup`;
  return (
    <Popover open={open} onOpenChange={(o) => { if (!o) { hold(); setOpen(false); setPinned(false); } }}>
      <PopoverPrimitive.Anchor asChild>
        <button ref={btn} type="button" aria-expanded={open} aria-label={label} title={label} onMouseEnter={show} onMouseLeave={hide}
          onClick={() => { if (pinned) { setPinned(false); setOpen(false); } else { setPinned(true); show(); } }}
          className={`inline-grid h-7 w-7 place-items-center rounded-md border ${FOCUS} ${open ? "border-secondary bg-secondary text-secondary-foreground" : "border-transparent text-muted-foreground hover:border-border"}`}>
          <CalendarDays aria-hidden className="h-[15px] w-[15px]" />
        </button>
      </PopoverPrimitive.Anchor>
      <PopoverContent align="start" side="bottom" sideOffset={2} className="w-[486px] max-w-[calc(100vw-32px)] rounded-[9px] px-4 pb-4 pt-3.5 shadow-[0_10px_28px_rgba(19,35,57,0.18)]"
        aria-label={`${row.name} in Your Lineup`} onOpenAutoFocus={(e) => e.preventDefault()} onMouseEnter={hold} onMouseLeave={hide}
        onInteractOutside={(e) => { if (btn.current?.contains(e.target as Node)) e.preventDefault(); }}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-display text-[20px] leading-none">{row.name} in Your Lineup</span>
          <span className="whitespace-nowrap text-[12px] font-semibold">{gamesSummary(row)}</span>
        </div>
        <LogStays stays={row.stays} year={Number(from.slice(0, 4))} />
        <LogCalendar from={from} cal={row.cal} />
      </PopoverContent>
    </Popover>
  );
}

/** The phrase after "14 players, every day of": the season, the last 30 days, the 2025 season. */
export function logPeriodPhrase(period: TeamPeriod): string {
  const r = period.range;
  if (r.kind === "past") return `the ${r.season} season`;
  if (r.kind === "stats" && typeof r.span === "number") return `the last ${r.span} days`;
  return "the season";
}

/**
 * The columns after Player and before the stats: Games in Lineup (Games Out of Lineup on Not in Your Lineup), Games
 * on Team, % Used and the calendar; a side with more than seven stat columns takes them narrower and its stats at 40px, so a
 * nine-category league fits beside the views strip and the right rail at 1440.
 */
const FIXED_W = { roomy: [68, 62, 56, 38], tight: [62, 50, 46, 32] };
const LEAD_W = 80;
const STAT_MIN_W = { roomy: 44, tight: 40 };

/** "started for you", or on Not in Your Lineup "played out of your lineup". */
export const sideCount = (out: boolean) => (out ? "played out of your lineup" : "started for you");
export const sideEmpty = (out: boolean) => (out ? "Nobody played for you out of your lineup in this period." : "Nobody started for you in this period.");

/** One desktop side of the Team Log. `stats` is the stat columns both sides share, so the two tables line up. */
export function TeamLogTable({ title, rows, totals, cats, lead, points, stats, nameColW, from, totalNote, out = false }: {
  title: "Hitters" | "Pitchers"; rows: LineupLogRow[]; totals: Record<string, any> | null | undefined; cats: string[]; lead: LeadKey[];
  points: boolean; stats: number; nameColW: number; from: string | null; totalNote: string; out?: boolean;
}) {
  const sx = "px-1";
  const own = lead.length + cats.length + (points ? 1 : 0);
  const filler = Math.max(0, stats - own);
  const fit = stats > 7 ? "tight" : "roomy";
  // The game columns' padding: narrower when tight, so each head breaks onto two lines, not three (SCV, Oct 31 2026).
  const dx = fit === "tight" ? "px-1" : "px-1.5";
  const minWidth = nameColW + FIXED_W[fit].reduce((a, b) => a + b, 0) + LEAD_W + (stats - 1) * STAT_MIN_W[fit];
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  // Keyed by the column, not its words: the IP lead and a league's IP category must never share a key.
  const th = (label: string, cls: string, title?: string, key = label) => <th key={key} scope="col" title={title} className={`py-1.5 align-bottom ${cls}`}>{label}</th>;
  const fill = (tag: "th" | "td") => Array.from({ length: filler }, (_, i) => (tag === "th" ? <th key={`f${i}`} /> : <td key={`f${i}`} />));
  return (
    <div className="px-6 pb-2">
      <div className="flex items-baseline justify-between pb-1.5 pt-4">
        <span className="font-display text-[22px] leading-none">{title}</span>
        <span className="text-[11.5px] text-muted-foreground">{rows.length} {title.toLowerCase()} {sideCount(out)}</span>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-[13px]" style={{ minWidth }}>
          <colgroup>
            <col style={{ width: nameColW }} />
            {FIXED_W[fit].map((w, i) => <col key={`x${i}`} style={{ width: w }} />)}
            {/* The H/AB or IP column gets the room a season total needs; a points league's Pts sits ahead of it. */}
            {Array.from({ length: stats }, (_, i) => <col key={i} style={i === (points ? 1 : 0) ? { width: LEAD_W } : undefined} />)}
          </colgroup>
          <thead>
            <tr className="border-b border-border/70 bg-card text-[10px] font-bold leading-tight text-muted-foreground">
              {th("Player", "px-2 text-left")}
              {/* Not in Your Lineup: the games its stats come from. */}
              {out
                ? th("Games Out of Lineup", `${dx} text-right`, "Games he played for you out of your starting lineup: your bench, injured list or minors")
                : th("Games in Lineup", `${dx} text-right`, "Games he played from your starting lineup")}
              {th("Games on Team", `${dx} text-right`, "Games he played while on your team, your bench included")}
              {th("% Used", `${dx} text-right`, "Games in your lineup out of games on your team")}
              <th scope="col" className="py-1.5"><span className="sr-only">Calendar</span></th>
              {/* A points league's points lead the stat columns. */}
              {points && th("Pts", `${sx} text-right`)}
              {lead.map((k) => th(LEAD_LABEL[k], `${sx} text-right whitespace-nowrap`, undefined, `lead-${k}`))}
              {cats.map((c) => th(catLabel(c, sctx), `${sx} text-right whitespace-nowrap`, undefined, `cat-${c}`))}
              {fill("th")}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.playerId} className={`h-[46px] border-b border-border/50 ${i % 2 ? "bg-secondary/[0.04]" : "bg-background"}`} data-player-row={r.playerId}>
                <td className="whitespace-nowrap px-2 py-[5px]">
                  <div className="font-semibold text-primary">{r.linked === false ? <span className="whitespace-nowrap text-foreground">{r.name}</span> : <PlayerName id={r.playerId} name={r.name} />}</div>
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{r.team && <TeamBadge team={r.team} />}{posList(r.positions).join(", ")}</div>
                </td>
                <td className={`${dx} py-[5px] text-right tabular-nums`}>{out ? benchGames(r) : r.inLineup}</td>
                <td className={`${dx} py-[5px] text-right tabular-nums text-muted-foreground`}>{r.onTeam}</td>
                <td className={`${dx} py-[5px] text-right font-semibold tabular-nums`}>{r.pct != null ? `${r.pct}%` : "-"}</td>
                <td className="py-[5px] text-center">{from && <CalendarPopover row={r} from={from} />}</td>
                {points && <td className={`whitespace-nowrap ${sx} py-[5px] text-right text-[14px] tabular-nums ${PTS_EMPHASIS}`}>{r.played ? fmtPts(r.points ?? 0) : "-"}</td>}
                {lead.map((k) => <td key={`lead-${k}`} className={`whitespace-nowrap ${sx} py-[5px] text-right tabular-nums`}>{rowLeadCell(k, r)}</td>)}
                {cats.map((c) => <td key={c} className={`whitespace-nowrap ${sx} py-[5px] text-right tabular-nums`}>{rowStat(c, r, fmtStat)}</td>)}
                {fill("td")}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr className="border-b border-border/50"><td colSpan={5 + stats} className="px-2 py-3 text-[12px] text-muted-foreground">{sideEmpty(out)}</td></tr>
            )}
            {rows.length > 0 && (
              <tr className="border-y-2 border-border bg-card font-bold">
                <td className="px-2 py-2">Total</td>
                <td colSpan={4} className="px-2 py-2 text-[11px] font-normal text-muted-foreground">{totalNote}</td>
                {points && <td className={`whitespace-nowrap ${sx} py-2 text-right tabular-nums ${PTS_EMPHASIS}`}>{fmtPts(totals?.points ?? 0)}</td>}
                {lead.map((k) => <td key={`lead-${k}`} className={`whitespace-nowrap ${sx} py-2 text-right tabular-nums`}>{leadCell(k, totals ?? {})}</td>)}
                {cats.map((c) => <td key={c} className={`whitespace-nowrap ${sx} py-2 text-right tabular-nums`}>{fmtStat(c, totals?.[c])}</td>)}
                {fill("td")}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Phone ──────────────────────────────────────────────────────────────────

/**
 * The phone's stat grid: the H/AB or IP column wider, the rest even; a wide league scrolls sideways rather than
 * squeezing. `pts`: a points league's Pts leads the line, bold, ahead of the wide column.
 */
const phoneGrid = (n: number, pts: boolean): CSSProperties => ({ gridTemplateColumns: pts ? `minmax(40px, 1fr) minmax(64px, 1.6fr) repeat(${n - 1}, minmax(34px, 1fr))` : `minmax(64px, 1.6fr) repeat(${n}, minmax(34px, 1fr))`, columnGap: 6 });

function PhoneStatRow({ cells, className = "", pts = false, emphasis = false }: { cells: string[]; className?: string; pts?: boolean; /** Bold the Pts cell (not on the label row). */ emphasis?: boolean }) {
  return <div className={`grid tabular-nums ${className}`} style={phoneGrid(cells.length - 1, pts)}>{cells.map((v, i) => <span key={i} className={`whitespace-nowrap ${i === 0 ? "" : "text-right"} ${pts && emphasis && i === 0 ? PTS_EMPHASIS : ""}`}>{v}</span>)}</div>;
}

/** The phone Team Log: the period, the team's totals, then each side's starters. */
export function PhoneTeamLog({ leagueId, franchiseId, date, onToday, offseason = false, offseasonFacts }: { leagueId: string; franchiseId?: string | null; date: string; onToday: boolean; offseason?: boolean;
  /** An offseason period with no lineups draws the Offseason state, as the desktop view. */
  offseasonFacts?: OffseasonViewFacts }) {
  const view = teamViewOf(TEAM_LOG_VIEW);
  // The seasons the league played on Yahoo, from the last answer (team-day `logSeasons`): the select lists each one.
  const [logSeasons, setLogSeasons] = useState<number[] | undefined>(undefined);
  const periods = view.periods({ date, onToday, logSeasons });
  const [key, setKey] = useState<string | null>(null);
  // The season by default, as Offseason Mode opens (the log is mostly read for the season).
  const period = periodOf(periods, key, offseasonPeriod(periods, date) ?? periods.find((p) => p.range.kind === "stats" && p.range.span === "season"));
  const url = `/api/hosted/leagues/${leagueId}/fun/team-day?date=${date}${view.query(period)}${franchiseId ? `&franchiseId=${franchiseId}` : ""}`;
  const q = useQuery<any>({ queryKey: [url], placeholderData: keepPreviousData });
  const d = q.data;
  const log: LineupLog | null = d?.log ?? null;
  const seasonsKey = Array.isArray(d?.logSeasons) ? d.logSeasons.join(",") : null;
  useEffect(() => { if (seasonsKey != null) setLogSeasons(seasonsKey ? seasonsKey.split(",").map(Number) : []); }, [seasonsKey]);
  const [cal, setCal] = useState<string | null>(null);
  const [side, setSide] = useState<LogSide>("in");
  const out = side === "out";
  const shown = log ? logSide(log, side, d?.totals) : null;
  // After the H/AB and IP leads, each category once: a league that scores IP shows his innings once, in the lead.
  const hitCats = catsAfterLead(d?.hitCats ?? [], "H");
  const pitCats = catsAfterLead(d?.pitCats ?? [], "P");
  const sctx = useLeagueScoring();
  const points = (d?.format ?? "points") === "points";
  // A points league's points lead each line.
  const heads = (lead: LeadKey, cats: string[]) => [...(points ? ["Pts"] : []), LEAD_LABEL[lead], ...cats.map((c) => catLabel(c, sctx))];
  const totalCells = (lead: LeadKey, cats: string[], t: Record<string, any> | null | undefined) => [...(points ? [fmtPts(t?.points ?? 0)] : []), leadCell(lead, t ?? {}), ...cats.map((c) => fmtStat(c, t?.[c]))];
  const rowCells = (lead: LeadKey, cats: string[], r: LineupLogRow) => [...(points ? [r.played ? fmtPts(r.points ?? 0) : "-"] : []), rowLeadCell(lead, r), ...cats.map((c) => rowStat(c, r, fmtStat))];
  const sides = [
    { key: "H", title: "Hitters", lead: "HAB" as LeadKey, cats: hitCats, rows: shown?.hitters ?? [], totals: shown?.totals.hitters },
    { key: "P", title: "Pitchers", lead: "IP" as LeadKey, cats: pitCats, rows: shown?.pitchers ?? [], totals: shown?.totals.pitchers },
  ];
  const range = logRangeText(log);
  // Offseason Mode with no lineups to count in the period: the desktop Team Log's Offseason state in place of
  // the totals and the tables. "See 2026 Stats" goes back to the Team tab, which opens on that season.
  const offLinks = offseason ? offseasonLinkFacts(view, period, { date, onToday, logSeasons }, offseasonFacts?.seasonStart ?? null) : null;
  const off = offLinks ? teamViewOffseason({
    view: TEAM_LOG_VIEW, range: period.range, date, offseason, seasonStart: offseasonFacts?.seasonStart ?? null,
    statsSeason: offLinks.statsSeason, projSeason: null, seasonLabel: null, history: !!offseasonFacts?.onHistory,
    log: d && !q.isPlaceholderData ? log : undefined, logSeason: offLinks.logSeason, importedFrom: offseasonFacts?.importedFrom ?? null,
  }) : null;
  // A page with no way back to the Team tab's stats leaves that link out.
  const offState = off && !offseasonFacts?.onStats ? { ...off, links: off.links.filter((l) => l.to !== "stats") } : off;
  const offGo = (to: OffseasonLinkTo) => { if (to === "history") offseasonFacts?.onHistory?.(); else if (to === "stats") offseasonFacts?.onStats?.(); };
  return (
    <div className="pb-6">
      <div className="px-4 pt-3">
        <label htmlFor="team-log-period" className="sr-only">Period</label>
        <select id="team-log-period" value={period.key} onChange={(e) => { setKey(e.target.value); setCal(null); }} className="h-11 w-full rounded-lg border border-border bg-background px-3 text-[14px] font-semibold">
          {periods.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>
        {!offState && <>
        {range && <div className="mt-1.5 text-[11.5px] text-muted-foreground">{range}</div>}
        <LogSideToggle value={side} onChange={(s) => { setSide(s); setCal(null); }} className="mt-2.5" />
        <p className="mt-2 text-[11.5px] leading-normal text-muted-foreground">{teamLogNote({ source: log?.source, out })}</p>
        </>}
      </div>
      {offState && <OffseasonStateView compact state={offState} go={offGo} tag={OFFSEASON_TAG} />}
      {!d && q.isLoading && <div className="px-4 pt-4 text-[12px] text-muted-foreground">Loading the Team Log.</div>}
      {!offState && d && log && log.days === 0 && <div role="status" className="mx-4 mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px]">No scored days in this period.</div>}
      {!offState && d && log && log.days > 0 && !shown && <div role="status" className="mx-4 mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px]">{LOG_OUT_PENDING}</div>}
      {!offState && d && log && log.days > 0 && shown && (
        <>
          {/* The team's totals: the Total rows on the Stats view. */}
          <div className="mt-3 overflow-x-auto border-b border-border px-4 pb-2.5 pt-1">
            {sides.map((s, i) => (
              <div key={s.key} className={i ? "mt-2" : ""}>
                <PhoneStatRow pts={points} cells={heads(s.lead, s.cats)} className="border-b-2 border-border pb-0.5 text-[10px] font-bold text-muted-foreground" />
                <PhoneStatRow pts={points} emphasis cells={totalCells(s.lead, s.cats, s.totals)} className={`py-1 text-[12px] font-semibold ${i ? "" : "border-b border-border"}`} />
              </div>
            ))}
          </div>
          {sides.map((s) => (
            <section key={s.key} aria-label={s.title}>
              <div className="flex items-baseline justify-between px-4 pb-1 pt-3.5">
                <span className="font-display text-[18px] leading-none">{s.title}</span>
                <span className="text-[11px] text-muted-foreground">{s.rows.length} {sideCount(out)}</span>
              </div>
              <div className="overflow-x-auto">
                <PhoneStatRow pts={points} cells={heads(s.lead, s.cats)} className="border-b border-border px-4 pb-[3px] text-[10px] font-bold text-muted-foreground" />
                {s.rows.map((r, i) => {
                  const open = cal === `${s.key}:${r.playerId}`;
                  return (
                    <div key={r.playerId} className={`border-b border-border/60 px-4 pb-2.5 pt-2 ${i % 2 ? "bg-secondary/[0.04]" : "bg-background"}`}>
                      <div className="sticky left-4 flex w-[calc(100vw-32px)] items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <div className={`whitespace-nowrap text-[14px] font-semibold ${r.linked === false ? "" : "text-primary"}`}>{r.linked === false ? r.name : <PlayerName id={r.playerId} name={r.name} />}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
                            {r.team && <TeamBadge team={r.team} />}<span>{posList(r.positions).join(", ")}</span><span aria-hidden>·</span>
                            <span className="font-semibold text-foreground">{out ? `${benchGames(r)} of ${r.onTeam} games out of your lineup` : `${r.inLineup} of ${r.onTeam} games`} · {r.pct != null ? `${r.pct}%` : "-"} used</span>
                          </div>
                        </div>
                        <button type="button" aria-expanded={open} aria-label={`Show the days ${r.name} was in your lineup`} onClick={() => setCal(open ? null : `${s.key}:${r.playerId}`)}
                          className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg border ${FOCUS} ${open ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-muted-foreground"}`}>
                          <CalendarDays aria-hidden className="h-[17px] w-[17px]" />
                        </button>
                      </div>
                      <PhoneStatRow pts={points} emphasis cells={rowCells(s.lead, s.cats, r)} className="mt-1 text-[12px]" />
                      {open && log.from && (
                        <div className="sticky left-4 mt-2.5 w-[calc(100vw-32px)] rounded-[9px] border border-border bg-background p-3">
                          <div className="text-[12px] font-semibold">{r.name}: {gamesSummary(r)}</div>
                          <LogStays stays={r.stays} year={Number(log.from.slice(0, 4))} compact />
                          <LogCalendar from={log.from} cal={r.cal} compact />
                        </div>
                      )}
                    </div>
                  );
                })}
                {s.rows.length === 0 && <div className="px-4 py-3 text-[12px] text-muted-foreground">{sideEmpty(out)}</div>}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
