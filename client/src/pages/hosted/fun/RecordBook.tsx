/**
 * Record Book and Awards: the best single-week mark in
 * every scored category, hitting then pitching, the best full-season totals (All Time), the matchup records, Season
 * Records (All Time) and the titles with their seasons. All Time, or one season (League History PR 8b: the caller
 * names it). Awards: a season's champion, runner-up, best record, most points and a team of the week. League tab and
 * the League History hub, fun primitives.
 *
 * Oct 16 2026: each record shows how far it stands out. A line of every week's value (every season's, for a
 * season record) with the average and the median beside it; the server sends each record's spread (recordBook's
 * StatSpread), this file only draws it. The tables use the league look kit, and on desktop each part is its own card.
 */
import type { ReactNode } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Section, Loading, LoadError, SeasonBody, fmtStat } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { catLabel, isPitchCat } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { Dash, KTable, PanelFoot, Td, TeamTd, Th, Tr } from "@/components/leagues/look/kit";
import { cn } from "@/lib/utils";
import { awardRows, teamOfWeekHeading, teamOfWeekScore } from "@shared/hosted/seasonAwards";
import { awardsKey, recordsKey } from "./prefetch";
import { useSeasonAwards, useSeasonRecords } from "./historyQueries";
import { recordBookText, type RecordBookResponse, type RecordLine, type StatSpread, type TitleCount } from "@shared/hosted/recordBook";
import { seasonMarks, seasonStrip, type SeasonStripItem } from "@shared/hosted/seasonView";

/** Team names and labels wrap rather than clip. */
const WRAP = "leading-tight [overflow-wrap:anywhere]";

/** The viewer's own team reads bold in the primary color. */
const mineCls = (id: string | null | undefined, myFranchiseId: string | null) => (id && id === myFranchiseId ? "font-bold text-primary" : "font-semibold");

/** What the spread line, its rules and its dot are; once per Record Book, and under a Matchup Records table drawn on
 *  its own. */
export const SPREAD_LEGEND = "Each line is every week's value, low to high. Dashed: the average. Dotted: the median. The dot is the record.";

/** The spread chart's drawing box: a fixed ratio, so the curve, the dashes and the dot never stretch. */
const SW = 240, SH = 36, BASE = SH - 3, PEAK = 4;

/** A smooth path through the points (Catmull-Rom as cubic Béziers), each control point held inside the band so the
 *  curve never dips under the baseline or over the top. */
function smoothPath(pts: readonly (readonly [number, number])[]): string {
  const clampY = (y: number) => Math.min(BASE, Math.max(PEAK - 2, y));
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, clampY(p1[1] + (p2[1] - p0[1]) / 6)];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, clampY(p2[1] - (p3[1] - p1[1]) / 6)];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/**
 * A record's spread: every value of its kind as a smooth curve over a baseline, low to high, the average a dashed
 * rule, the median a dotted rule and the record a dot on the baseline, with the lowest and highest values under the
 * ends. Geometry only; the slices, the average and the median are the server's (StatSpread).
 */
export function SpreadLine({ spread, at, label, low, high, className }: { spread: StatSpread; at: number; label: string; low: string; high: string; className?: string }) {
  const k = spread.bins.length;
  const span = spread.hi - spread.lo;
  const x = (v: number) => (span > 0 ? Math.min(1, Math.max(0, (v - spread.lo) / span)) * SW : SW / 2);
  const top = Math.max(1, ...spread.bins);
  const pts = spread.bins.map((c, i) => [((i + 0.5) / k) * SW, BASE - (c / top) * (BASE - PEAK)] as const);
  const curve = smoothPath([[0, BASE], ...pts, [SW, BASE]]);
  const rule = (v: number, dash: string, cls: string) => <line x1={x(v)} x2={x(v)} y1={PEAK - 2} y2={BASE} className={cls} strokeWidth={1.25} strokeDasharray={dash} />;
  const dot = Math.min(SW - 5, Math.max(5, x(at)));
  return (
    <div role="img" aria-label={label} className={cn("w-full max-w-[260px]", className)}>
      <svg viewBox={`0 0 ${SW} ${SH}`} className="block h-auto w-full overflow-visible" aria-hidden>
        <path d={`${curve} Z`} className="fill-primary/[0.12]" />
        <path d={curve} className="fill-none stroke-primary/70" strokeWidth={1.5} strokeLinejoin="round" />
        <line x1={0} x2={SW} y1={BASE} y2={BASE} className="stroke-border" strokeWidth={1} />
        {rule(spread.mean, "4 3", "stroke-foreground/55")}
        {rule(spread.median, "1.5 2.5", "stroke-foreground/80")}
        <circle cx={dot} cy={BASE} r={4.5} className="fill-primary stroke-background" strokeWidth={2} />
      </svg>
      <div className="mt-0.5 flex justify-between gap-2 text-[10.5px] leading-none tabular-nums text-muted-foreground" aria-hidden>
        <span>{low}</span>
        <span>{high}</span>
      </div>
    </div>
  );
}

/** One record as the Record Book's lists draw it: a Best Week or Best Season category, or a matchup line. */
interface RecordRow {
  key: string;
  label: string;
  value: string;
  franchiseId: string | null;
  name: string;
  /** The week, the season or the span, under the team; with its link where it has one. */
  when: ReactNode;
  /** The spread with its words: the average, the median, and the lowest and highest values under the line's ends. */
  spread: { spread: StatSpread; at: number; mean: string; median: string; low: string; high: string } | null;
}

interface ListOpts {
  myFranchiseId: string | null; compact: boolean;
  /** The first column's head ("Category", "Record"), the value's ("Best", "Mark") and the line's ("Every Week",
   *  "Every Season"). */
  head: string; valueHead: string; lineHead: string;
}

/** The spread line's words for a screen reader. */
const spreadLabel = (r: RecordRow) => (r.spread ? `${r.label}: ${r.value}. Average ${r.spread.mean}, median ${r.spread.median}, over ${r.spread.spread.n.toLocaleString()} values.` : r.label);

/**
 * A list of records. Desktop: a table, each record's value in the display face, its team with the when under it, the
 * spread line, the average and the median, the viewer's rows pale green. Phone: one block per record, the line full
 * width with the average and median under it. A table with no spread at all leaves out the line's three columns.
 */
function recordList(rows: readonly RecordRow[], o: ListOpts) {
  const anySpread = rows.some((r) => r.spread);
  if (o.compact) {
    return (
      <div>
        {rows.map((r) => {
          const mine = r.franchiseId != null && r.franchiseId === o.myFranchiseId;
          return (
            <div key={r.key} className={cn("border-b border-border/70 px-4 py-2.5", mine && "bg-primary/[0.06]")}>
              <div className="flex items-baseline justify-between gap-3">
                <span className={`text-[13px] font-semibold ${WRAP}`}>{r.label}</span>
                <span className="whitespace-nowrap font-display text-[22px] leading-none tabular-nums">{r.value}</span>
              </div>
              <div className="mt-0.5 text-[12px] leading-snug">
                <span className={`${WRAP} ${mineCls(r.franchiseId, o.myFranchiseId)}`}>{r.name}</span>
                {r.when ? <span className="text-muted-foreground"> {r.when}</span> : null}
              </div>
              {r.spread && (
                <>
                  <SpreadLine spread={r.spread.spread} at={r.spread.at} low={r.spread.low} high={r.spread.high} label={spreadLabel(r)} className="mt-2 max-w-none" />
                  <div className="mt-1 flex flex-wrap gap-x-4 text-[11.5px] tabular-nums text-muted-foreground">
                    <span>Average {r.spread.mean}</span>
                    <span>Median {r.spread.median}</span>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <KTable>
      <thead>
        <tr>
          <Th align="l">{o.head}</Th>
          <Th>{o.valueHead}</Th>
          <Th align="l">Team</Th>
          {anySpread && <><Th align="l">{o.lineHead}</Th><Th>Average</Th><Th>Median</Th></>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const mine = r.franchiseId != null && r.franchiseId === o.myFranchiseId;
          return (
            <Tr key={r.key} mine={mine}>
              <Td align="l" bold wrap className={WRAP}>{r.label}</Td>
              <Td className="font-display text-[20px] leading-none">{r.value}</Td>
              <TeamTd mine={mine} className="py-1.5">
                {r.name}
                {r.when ? <span className="block text-[11.5px] font-normal text-muted-foreground">{r.when}</span> : null}
              </TeamTd>
              {anySpread && (
                <>
                  <Td align="l" className="w-[260px] min-w-[180px] py-2">{r.spread ? <SpreadLine spread={r.spread.spread} at={r.spread.at} low={r.spread.low} high={r.spread.high} label={spreadLabel(r)} /> : <Dash />}</Td>
                  <Td muted>{r.spread ? r.spread.mean : <Dash />}</Td>
                  <Td muted>{r.spread ? r.spread.median : <Dash />}</Td>
                </>
              )}
            </Tr>
          );
        })}
      </tbody>
    </KTable>
  );
}

/** A part of the book: under its Section on the phone, its own card with a CardHead on desktop. */
function part(title: string, body: ReactNode, compact: boolean) {
  if (compact) return <><Section label={title} />{body}</>;
  return <Card><CardHead title={title} />{body}</Card>;
}

/** Every team with a title: how many and in which seasons (titleCounts), the viewer's own team marked. The Record
 *  Book's Titles table, and the League History hub's Teams view. */
export function TitlesTable({ titles, myFranchiseId }: { titles: readonly TitleCount[]; myFranchiseId: string | null; compact?: boolean }) {
  return (
    <KTable>
      <thead><tr><Th align="l">Team</Th><Th>Titles</Th><Th>Seasons</Th></tr></thead>
      <tbody>{titles.map((t) => {
        const mine = t.franchiseId != null && t.franchiseId === myFranchiseId;
        return (
          <Tr key={t.key} mine={mine}>
            <TeamTd mine={mine}>{t.name}</TeamTd>
            <Td className="font-display text-[20px] leading-none">{t.titles}</Td>
            <Td muted wrap>{(t.seasons ?? []).join(", ")}</Td>
          </Tr>
        );
      })}</tbody>
    </KTable>
  );
}

/** A week's words as a link to that week (League History PR 7c: Final's Top Week and Season Marks open the season's
 *  Matchups on it). */
function weekButton(text: string, week: number, onWeek: (week: number) => void) {
  return <button type="button" onClick={() => onWeek(week)} className="font-semibold text-primary hover:underline">{text}</button>;
}

/** Matchup lines as record rows: each line's mark, team and when (with its detail), and its spread. `when` words a
 *  line's week (and its season, where the lines span seasons); with `onWeek` the week is a link. A line with no week
 *  reads `whenSeason(season)` (Season Records, League History PR 8b), else "Season to date". */
function matchupRows(lines: readonly RecordLine[], when: (season: number | null | undefined, week: number) => string, onWeek?: (week: number) => void, whenSeason?: (season: number | null | undefined) => string): RecordRow[] {
  return lines.map((l) => {
    const week = l.week ? (onWeek ? weekButton(when(l.season, l.week), l.week, onWeek) : when(l.season, l.week)) : null;
    const whenNode: ReactNode = week ? <>{week}{l.detail ? `, ${l.detail}` : ""}</> : whenSeason ? whenSeason(l.season) : "Season to date";
    return {
      key: l.key + l.label, label: l.label, value: l.value, franchiseId: l.franchiseId, name: l.name, when: whenNode,
      spread: l.spread ? { spread: l.spread, at: l.spread.at, mean: l.spread.meanText, median: l.spread.medianText, low: l.spread.minText, high: l.spread.maxText } : null,
    };
  });
}

/** The Matchup Records table: each record line's mark, team, when and spread, the viewer's own team marked. `when`
 *  words a line's week (and its season, where the lines span seasons). With `onWeek`, a line's when is a link to its
 *  week. With `whenSeason`, a line with no week reads `whenSeason(season)` (Season Records, League History PR 8b);
 *  without it, such a line reads "Season to date". Drawn on its own (`legend`, the default), it says what the line is;
 *  the Record Book says that once for the whole book. */
export function MatchupRecordsTable({ lines, myFranchiseId, compact = false, when, onWeek, whenSeason, legend = true }: { lines: readonly RecordLine[]; myFranchiseId: string | null; compact?: boolean; when: (season: number | null | undefined, week: number) => string; onWeek?: (week: number) => void; whenSeason?: (season: number | null | undefined) => string; legend?: boolean }) {
  const rows = matchupRows(lines, when, onWeek, whenSeason);
  return <>{recordList(rows, { myFranchiseId, compact, head: "Record", valueHead: "Mark", lineHead: "Every Week" })}{legend && rows.some((r) => r.spread) && <PanelFoot><span>{SPREAD_LEGEND}</span></PanelFoot>}</>;
}

/** A best-mark row: a Best Week or Best Season line. */
type BestRow = { cat: string; value: number; franchiseId: string | null; name: string; season: number | null; week?: number; spread?: StatSpread };

/** The Record Book: All Time (`season` null, the default) or one season's book, from GET /records. A season switch
 *  keeps the last book on screen, dimmed, until the new one lands. The heads, the footnote and the empty line follow
 *  the book's own scope (recordBookText). On desktop each part is its own card, so the caller adds none. */
export function RecordBook({ leagueId, myFranchiseId, season = null, compact = false }: {
  leagueId: string; myFranchiseId: string | null;
  /** null: All Time. A year: that season's book (the league's own year is its book so far). */
  season?: number | null;
  compact?: boolean;
}) {
  const q = useQuery<RecordBookResponse>({ queryKey: [recordsKey(leagueId, season == null ? { scope: "all" } : { season })], placeholderData: keepPreviousData });
  return <RecordBookView q={q} myFranchiseId={myFranchiseId} compact={compact} />;
}

/** The Record Book from a book the caller read. */
export function RecordBookView({ q, myFranchiseId, compact = false }: {
  q: { data: RecordBookResponse | undefined; error: unknown; isPlaceholderData: boolean; refetch: () => unknown };
  myFranchiseId: string | null;
  compact?: boolean;
}) {
  const sctx = useLeagueScoring();
  const pad = compact ? "px-4" : "px-6";
  const data = q.data;
  if (!data) {
    const wait = q.error ? <LoadError error={q.error} retry={() => q.refetch()} pad={pad} /> : <Loading pad={pad} />;
    return compact ? wait : <Card><CardHead title="Record Book" />{wait}</Card>;
  }
  const best: BestRow[] = data.bestWeek ?? [];
  const bestSeason: BestRow[] = data.bestSeason ?? [];
  const seasonLines = data.seasonLines ?? [];
  const hitting = (rows: BestRow[]) => rows.filter((b) => !isPitchCat(b.cat, sctx));
  const pitching = (rows: BestRow[]) => rows.filter((b) => isPitchCat(b.cat, sctx));
  const all = data.scope === "all";
  // All Time spans seasons, so every mark names its year.
  const when = (season: number | null | undefined, week: number) => (all && season ? `${season}, Week ${week}` : `Week ${week}`);
  const bestRows = (rows: BestRow[], whenOf: (b: BestRow) => string): RecordRow[] => rows.map((b) => ({
    key: b.cat, label: catLabel(b.cat, sctx), value: fmtStat(b.cat, b.value), franchiseId: b.franchiseId, name: b.name, when: whenOf(b),
    spread: b.spread ? { spread: b.spread, at: b.value, mean: fmtStat(b.cat, b.spread.mean), median: fmtStat(b.cat, b.spread.median), low: fmtStat(b.cat, b.spread.min), high: fmtStat(b.cat, b.spread.max) } : null,
  }));
  const weekWhen = (b: BestRow) => when(b.season, b.week ?? 0);
  const seasonWhen = (b: BestRow) => String(b.season ?? "");
  const bestPart = (title: string, rows: RecordRow[], lineHead: string) => (rows.length > 0 ? part(title, recordList(rows, { myFranchiseId, compact, head: "Category", valueHead: "Best", lineHead }), compact) : null);
  const text = recordBookText({ scope: data.scope, season: data.season, cover: data.cover, bestWeek: best.length > 0, bestSeason: bestSeason.length > 0, seasonRecords: seasonLines.length > 0, adjusted: data.adjusted });
  const nothing = best.length === 0 && data.lines.length === 0 && bestSeason.length === 0 && seasonLines.length === 0;
  // One legend for the whole book, beside its footnote, when any record draws a spread line.
  const spreads = [...best, ...bestSeason].some((b) => b.spread) || [...data.lines, ...seasonLines].some((l) => l.spread);
  const notes = [spreads ? SPREAD_LEGEND : null, text.note].filter(Boolean);
  const note = notes.length > 0 ? <div className={`${pad} space-y-1 py-2.5 text-[11.5px] leading-snug text-muted-foreground`}>{notes.map((n) => <p key={n}>{n}</p>)}</div> : null;
  return (
    <SeasonBody busy={q.isPlaceholderData}>
      <div className={compact ? undefined : "space-y-4"}>
        {nothing && (compact ? <div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{text.empty}</div> : <Card><CardHead title="Record Book" /><div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{text.empty}</div></Card>)}
        {bestPart("Best Week, Hitting", bestRows(hitting(best), weekWhen), "Every Week")}
        {bestPart("Best Week, Pitching", bestRows(pitching(best), weekWhen), "Every Week")}
        {bestPart("Best Season, Hitting", bestRows(hitting(bestSeason), seasonWhen), "Every Season")}
        {bestPart("Best Season, Pitching", bestRows(pitching(bestSeason), seasonWhen), "Every Season")}
        {data.lines.length > 0 && part("Matchup Records", <MatchupRecordsTable lines={data.lines} myFranchiseId={myFranchiseId} compact={compact} when={when} legend={false} />, compact)}
        {seasonLines.length > 0 && part("Season Records", <MatchupRecordsTable lines={seasonLines} myFranchiseId={myFranchiseId} compact={compact} when={when} whenSeason={(s) => (s ? String(s) : "")} legend={false} />, compact)}
        {all && data.dynasty?.length > 0 && part("Titles", <TitlesTable titles={data.dynasty} myFranchiseId={myFranchiseId} compact={compact} />, compact)}
        {note && (compact ? note : <Card>{note}</Card>)}
      </div>
    </SeasonBody>
  );
}

/** A season's awards and its team of the week, from GET /awards. `season` names a past season (League History PR 8b);
 *  undefined is the league's own (the League tab's read). A season switch keeps the last awards on screen, dimmed. */
export function AwardsPanel({ leagueId, myFranchiseId, season, compact = false }: {
  leagueId: string; myFranchiseId: string | null;
  /** A past season; undefined is the league's own (the League tab's read). */
  season?: number;
  compact?: boolean;
}) {
  const q = useQuery<any>({ queryKey: [awardsKey(leagueId, season)], placeholderData: keepPreviousData });
  const pad = compact ? "px-4" : "px-6";
  const data = q.data;
  if (!data) return q.error ? <LoadError error={q.error} retry={() => q.refetch()} pad={pad} /> : <Loading pad={pad} />;
  // The server's state says whether the title is decided (seasonAwards, Oct 14 2026); the rows and their words are the
  // awards owner's (awardRows).
  const rows = awardRows(data.awards, data.state);
  const isMine = (name: string | null) => data.standings?.find((s: any) => s.name === name)?.franchiseId === myFranchiseId;
  return (
    <SeasonBody busy={q.isPlaceholderData}>
      {rows.length === 0 && <div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{season == null ? "Awards fill in once the season's first results are final." : `No awards are stored for ${season}.`}</div>}
      {rows.length > 0 && (
        <KTable>
          <thead><tr><Th align="l">Award</Th><Th align="l">Team</Th>{!compact && <Th>Basis</Th>}</tr></thead>
          <tbody>{rows.map(({ label, name, note }) => (
            <Tr key={label} mine={isMine(name)}>
              <Td align="l" muted>{label}</Td>
              <TeamTd mine={isMine(name)}>{name}{compact && note ? <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{note}</span> : null}</TeamTd>
              {!compact && <Td muted>{note || <Dash />}</Td>}
            </Tr>
          ))}</tbody>
        </KTable>
      )}
      {data.weekly?.length > 0 && (
        <>
          <div className={`border-t border-border ${pad} pb-2 pt-3 font-display text-[18px] leading-none`}>Team of the Week</div>
          <KTable>
            {/* A categories league's Team of the Week led the league in the most categories. */}
            <thead><tr><Th align="l">Week</Th><Th align="l">Team</Th><Th>{teamOfWeekHeading(data.weekly)}</Th></tr></thead>
            <tbody>{data.weekly.map((w: any) => (
              <Tr key={w.week} mine={w.franchiseId === myFranchiseId}>
                <Td align="l" muted>Week {w.week}</Td>
                <TeamTd mine={w.franchiseId === myFranchiseId}>{w.name}</TeamTd>
                <Td bold>{teamOfWeekScore(w)}</Td>
              </Tr>
            ))}</tbody>
          </KTable>
        </>
      )}
    </SeasonBody>
  );
}

// ── A past season's Final (League History PR 7c) ───────────────────────────

interface SeasonPartProps { leagueId: string; season: number; myFranchiseId: string | null; compact?: boolean; onWeek?: (week: number) => void }

/** Top Week's value and week, under its team; the week a link with `onWeek`. */
function topWeekLine(item: SeasonStripItem, onWeek: ((week: number) => void) | undefined, cls: string) {
  if (item.key !== "topWeek" || item.week == null) return null;
  const week = `Week ${item.week}`;
  return <span className={`block ${cls} text-muted-foreground`}>{item.value ? `${item.value}, ` : ""}{onWeek ? weekButton(week, item.week, onWeek) : week}</span>;
}

/** Final's Season Awards: Best Record, Most Points, Toilet Bowl Loser and Top Week (seasonStrip), the viewer's own team
 *  marked. Top Week reads the season's record book, so it waits for that read only when the season has matchups
 *  (`marks`). Nothing shows until every read it needs has landed, so the strip never grows after it shows, and nothing
 *  when there is no item or a read failed. */
export function SeasonAwardsStrip({ leagueId, season, myFranchiseId, marks, compact = false, onWeek }: SeasonPartProps & { marks: boolean }) {
  const aq = useSeasonAwards(leagueId, season);
  const rq = useSeasonRecords(leagueId, season, { enabled: marks });
  if (!aq.data || (marks && !rq.data)) return null;
  const items = seasonStrip(awardRows(aq.data.awards, aq.data.state), marks && rq.data ? rq.data.lines : []);
  return <SeasonAwardsStripView items={items} myFranchiseId={myFranchiseId} compact={compact} onWeek={onWeek} />;
}

/** Final's Season Awards strip from items the caller built (seasonStrip: here from the season's reads, or a synced
 *  league's from its season read). Nothing with no item. */
export function SeasonAwardsStripView({ items, myFranchiseId, compact = false, onWeek }: { items: readonly SeasonStripItem[]; myFranchiseId: string | null; compact?: boolean; onWeek?: (week: number) => void }) {
  if (!items.length) return null;
  if (compact) {
    return (
      <>
        <Section label="Season Awards" />
        {items.map((i) => (
          <div key={i.key} className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-2">
            <span className="text-[13px] text-muted-foreground">{i.label}</span>
            <span className="min-w-0 text-right">
              <span className={`block text-[13px] ${WRAP} ${mineCls(i.franchiseId, myFranchiseId)}`}>{i.name}</span>
              {topWeekLine(i, onWeek, "text-[12px]")}
            </span>
          </div>
        ))}
      </>
    );
  }
  return (
    <>
      <CardHead title="Season Awards" />
      <div className="flex flex-wrap gap-x-8 gap-y-2 px-6 py-3">
        {items.map((i) => (
          <div key={i.key} className="min-w-0">
            <span className="block text-[12px] text-muted-foreground">{i.label}</span>
            <span className={`block text-[14px] ${WRAP} ${mineCls(i.franchiseId, myFranchiseId)}`}>{i.name}</span>
            {topWeekLine(i, onWeek, "text-[12px]")}
          </div>
        ))}
      </div>
    </>
  );
}

/** Final's Season Marks: the season's biggest win and longest win streak (seasonMarks), as the Record Book's Matchup
 *  Records table draws them. Nothing while the read loads, when it failed, or when the season has neither mark. */
export function SeasonMarks({ leagueId, season, myFranchiseId, compact = false, onWeek }: SeasonPartProps) {
  const { data } = useSeasonRecords(leagueId, season);
  if (!data) return null;
  const lines = seasonMarks(data.lines);
  if (!lines.length) return null;
  return (
    <>
      {compact ? <Section label="Season Marks" /> : <CardHead title="Season Marks" />}
      <MatchupRecordsTable lines={lines} myFranchiseId={myFranchiseId} compact={compact} when={(_, week) => `Week ${week}`} onWeek={onWeek} />
    </>
  );
}

export { Section };
