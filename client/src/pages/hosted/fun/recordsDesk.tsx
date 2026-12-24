/**
 * League History's Records view on the desktop. In the main column: Best Weeks as worst-to-best
 * bars, the season's best totals the same way, and Matchup Records as a graph of how often each result happened. At the
 * side: the season's awards behind each team's circle, the Team of the Week, and the titles a year at a time. The reads, the words and every number are the ones it uses.
 */
import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { awardRows, teamOfWeekScore, type SeasonAwardsResponse } from "@shared/hosted/seasonAwards";
import { recordBookText, recordRun, recordViews, spreadBars, type RecordBookResponse, type RecordLine, type RecordView, type StatSpread } from "@shared/hosted/recordBook";
import type { recordSeasonPicker, recordsAwards } from "@shared/hosted/seasonView";
import { fmtStat, Loading, LoadError, SeasonBody } from "./AppShell";
import { Card, CardHead, DeskTable } from "./DesktopShell";
import { DeskCircle, DeskLink, DeskSelect, DeskTeam, type TeamLogo } from "./historyDesk";
import { FrameBand, LeagueFrameProvider, MY_ROW, Segmented } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { FullSeasonLink } from "./PastSeasonHome";
import { awardsKey, recordsKey, type IntentProps } from "./prefetch";
import { catLabel, isPitchCat } from "./rosterRow";

interface RecordsDeskProps {
  leagueId: string; myFranchiseId: string | null; flogo: TeamLogo;
  /** The Season menu's choices and what is chosen (seasonView recordSeasonPicker), and whose awards sit beside the book. */
  pick: ReturnType<typeof recordSeasonPicker>; aw: ReturnType<typeof recordsAwards>;
  onSeason: (value: string) => void;
  /** The chosen past season's own page, for See Full Season. */ onFullSeason?: () => void; fullSeasonIntent?: IntentProps;
  /** A past season's week opens that week's matchups; the league's own season has no page in the hub, so its weeks are plain. */ onWeek: (season: number, week: number) => void;
  liveSeason: number | null;
  onTeam: (franchiseId: string) => void;
}

/** One best mark: a week's, or a whole season's. */
type Best = { cat: string; value: number; franchiseId: string | null; name: string; season: number | null; week?: number; spread?: StatSpread };

const RANGE = "grid grid-cols-[52px_48px_minmax(0,1fr)_64px_190px_48px] items-center gap-3 border-b border-border/70 px-5 py-[7px] text-[12.5px] last:border-b-0";
const RANGE_INFO = (span: string) => `Worst ${span} at the left, best at the right. The line is the average ${span}, the dot is the record, and the last number is the average.`;

/** Worst at the left, best at the right: the average is the line, the record the dot at the end. */
function RangeBar({ average, label }: { average: number; label: string }) {
  const at = `${(average * 100).toFixed(1)}%`;
  return (
    <span role="img" aria-label={label} className="relative mr-[7px] block h-2 rounded-[4px] bg-[#E9EDF1] dark:bg-muted">
      <i aria-hidden className="absolute left-0 top-0 h-2 rounded-[4px] bg-[#C9D8BE] dark:bg-primary/40" style={{ width: at }} />
      <i aria-hidden className="absolute -top-1 h-4 w-0.5 bg-secondary dark:bg-foreground" style={{ left: at }} />
      <i aria-hidden className="absolute -right-[7px] -top-[3px] h-3.5 w-3.5 rounded-full border-2 border-background bg-primary" />
    </span>
  );
}

function BestRows({ rows, me, flogo, whenOf, onTeam }: { rows: readonly Best[]; me: string | null; flogo: TeamLogo; whenOf: (b: Best) => ReactNode; onTeam: (fid: string) => void }) {
  const sctx = useLeagueScoring();
  const sides = [["Hitting", rows.filter((b) => !isPitchCat(b.cat, sctx))], ["Pitching", rows.filter((b) => isPitchCat(b.cat, sctx))]] as const;
  return <>{sides.map(([label, list]) => list.length > 0 && (
    <div key={label}>
      <FrameBand>{label}</FrameBand>
      {list.map((b) => {
        const run = b.spread ? recordRun(b.spread, b.value) : null;
        const cat = catLabel(b.cat, sctx), best = fmtStat(b.cat, b.value), mean = b.spread ? fmtStat(b.cat, b.spread.mean) : "";
        const worst = run ? fmtStat(b.cat, run.worst) : "";
        return (
          <div key={b.cat} className={`${RANGE} ${b.franchiseId && b.franchiseId === me ? "bg-primary/[0.06]" : ""}`}>
            <b className="[overflow-wrap:anywhere]">{cat}</b>
            <span className="text-right tabular-nums text-muted-foreground">{worst}</span>
            {run ? <RangeBar average={run.average} label={`${cat}: best ${best}, average ${mean}, worst ${worst}`} /> : <span />}
            <b className="font-display text-[22px] font-normal leading-none tabular-nums text-primary">{best}</b>
            <DeskTeam id={b.franchiseId} name={b.name} flogo={flogo} me={!!b.franchiseId && b.franchiseId === me} sub={whenOf(b)} former={!b.franchiseId} onOpen={b.franchiseId ? () => onTeam(b.franchiseId!) : undefined} />
            <span className="text-right tabular-nums text-muted-foreground">{mean}</span>
          </div>
        );
      })}
    </div>
  ))}</>;
}

const HW = 720, HH = 190, FOOT = 24;

/** How many times each result happened, low to high, with the two records (the lowest and the highest) in green. */
function HowOften({ v }: { v: RecordView }) {
  if (!v.spread) return null;
  const bars = spreadBars(v.spread);
  const top = Math.max(1, ...bars.map((b) => b.n));
  const step = (HW - 20) / bars.length;
  return (
    <div className="px-5 pb-1 pt-4">
      <svg viewBox={`0 0 ${HW} ${HH}`} role="img" aria-label={`${v.label}: how often each result happened, from ${v.spread.minText} to ${v.spread.maxText}`} className="block h-auto w-full">
        {bars.map((b, i) => {
          const x = 10 + i * step, w = Math.min(step - 6, 64), h = (b.n / top) * (HH - 50), mid = x + step / 2;
          return (
            <g key={i}>
              {b.n > 0 && <rect x={mid - w / 2} y={HH - FOOT - h} width={w} height={h} rx={2} className={b.record ? "fill-primary" : "fill-[#9FB0C6] dark:fill-[#64789A]"} />}
              {b.n > 0 && <text x={mid} y={HH - FOOT - h - 6} textAnchor="middle" className={`text-[12px] ${b.record ? "fill-foreground font-bold" : "fill-muted-foreground"}`}>{b.n}</text>}
              <text x={mid} y={HH - 6} textAnchor="middle" className="fill-muted-foreground text-[12px]">{b.from}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** A graph and its records under it; the graphs on a toggle when there is more than one. */
function MarksCard({ title, info, lines, me, flogo, whenOf, onTeam, controls }: { title: string; info: string; lines: readonly RecordLine[]; me: string | null; flogo: TeamLogo; whenOf: (l: RecordLine) => ReactNode; onTeam: (fid: string) => void; controls?: ReactNode }) {
  const views = recordViews(lines);
  const [picked, setPicked] = useState<string | null>(null);
  const v = views.find((x) => x.key === picked) ?? views[0];
  if (!v) return null;
  return (
    <Card>
      <CardHead title={title} info={v.spread ? <span>{info}</span> : undefined} right={<>{views.length > 1 && <Segmented label={title} items={views.map((x) => ({ key: x.key, label: x.label }))} active={v.key} onChange={setPicked} />}{controls}</>} />
      <HowOften v={v} />
      {v.lines.map((l) => {
        const mine = !!l.franchiseId && l.franchiseId === me;
        return (
          <div key={l.key + l.label} className="flex items-center gap-3 border-b border-border/70 px-5 py-2.5 text-[13px] last:border-b-0">
            <b className="w-[104px] shrink-0 font-display text-[22px] font-normal leading-none tabular-nums text-primary">{l.value}</b>
            <span className="min-w-0 flex-1 leading-snug"><b className="font-semibold">{l.label}</b><span className="block text-[12px] text-muted-foreground">{whenOf(l)}</span></span>
            <DeskTeam id={l.franchiseId} name={l.name} flogo={flogo} size={26} me={mine} former={!l.franchiseId} onOpen={l.franchiseId ? () => onTeam(l.franchiseId!) : undefined} />
          </div>
        );
      })}
    </Card>
  );
}

/** The season's awards, then its Team of the Week. */
function AwardsRail({ leagueId, me, flogo, aw, liveSeason, onWeek, onTeam }: { leagueId: string; me: string | null; flogo: TeamLogo; aw: NonNullable<RecordsDeskProps["aw"]> } & Pick<RecordsDeskProps, "liveSeason" | "onWeek" | "onTeam">) {
  const q = useQuery<SeasonAwardsResponse>({ queryKey: [awardsKey(leagueId, aw.season)], placeholderData: keepPreviousData });
  const d = q.data;
  if (!d) return <Card><CardHead title={aw.title} />{q.error ? <LoadError error={q.error} retry={() => q.refetch()} pad="px-0" /> : <Loading pad="px-0" />}</Card>;
  const rows = awardRows(d.awards, d.state);
  const linked = d.season !== liveSeason;
  // Best Record says the record itself, from the season's own standings.
  const noteOf = (r: (typeof rows)[number]) => r.note || (r.key === "bestRecord" ? d.standings.find((s) => (r.franchiseId ? s.franchiseId === r.franchiseId : s.name === r.name))?.line ?? "" : r.key === "mostPoints" ? d.mostPointsText ?? "" : "");
  return (
    <SeasonBody busy={q.isPlaceholderData}>
      <Card>
        <CardHead title={aw.title} />
        {!rows.length && <div className="py-3 text-[13px] text-muted-foreground">{aw.season == null ? "Awards fill in once the season's first results are final." : `No awards are stored for ${aw.season}.`}</div>}
        {rows.map((r) => {
          const mine = !!r.franchiseId && r.franchiseId === me;
          return (
            <div key={r.label} className="flex items-center gap-2.5 border-b border-border/70 py-2.5 text-[13px]">
              <DeskCircle id={r.franchiseId} name={r.name} flogo={flogo} size={32} former={!r.franchiseId} />
              <span className="min-w-0 flex-1 leading-snug">
                <span className="block text-[12px] text-muted-foreground">{r.label}</span>
                {r.franchiseId ? <button type="button" onClick={() => onTeam(r.franchiseId!)} className={`text-left [overflow-wrap:anywhere] hover:underline text-primary ${mine ? "font-bold" : "font-semibold"}`}>{r.name}</button> : <b className="font-semibold [overflow-wrap:anywhere]">{r.name}</b>}
              </span>
              <span className="text-right text-[12px] tabular-nums text-muted-foreground">{noteOf(r)}</span>
            </div>
          );
        })}
      </Card>
      {d.weekly.length > 0 && (
        <Card>
          <CardHead title="Team of the Week" info={<span>{d.weekly.some((w) => w.of != null) ? "The team that led the most categories that week." : "The team with the week's top score."}</span>} />
          <DeskTable titleCaseHeads
            cols={[{ key: "week", label: "Week", width: "74px" }, { key: "team", label: "Team" }, { key: "led", label: d.weekly.some((w) => w.of != null) ? "Led" : "Score", align: "r", width: "80px" }]}
            rows={d.weekly.map((w) => ({
              key: String(w.week), className: `[&>td]:!py-[7px] ${w.franchiseId === me ? MY_ROW : ""}`,
              cells: { week: linked ? <DeskLink onClick={() => onWeek(d.season, w.week)}>{w.week}</DeskLink> : w.week, team: <button type="button" onClick={() => onTeam(w.franchiseId)} className={`whitespace-normal text-left text-primary hover:underline ${w.franchiseId === me ? "font-bold" : "font-semibold"}`}>{w.name}</button>, led: teamOfWeekScore(w) },
            }))} />
        </Card>
      )}
    </SeasonBody>
  );
}

/** Every title, a line per season, newest first. */
function TitlesByYear({ champions, me, flogo, onTeam }: { champions: RecordBookResponse["champions"]; me: string | null; flogo: TeamLogo; onTeam: (fid: string) => void }) {
  if (!champions.length) return null;
  return (
    <Card>
      <CardHead title="Titles" />
      {champions.map((c) => (
        <div key={c.season} className="flex items-center gap-3 border-b border-border/70 py-1.5 text-[13px]">
          <span className="w-[42px] shrink-0 font-display text-[22px] leading-none tabular-nums text-primary">{c.season}</span>
          <DeskTeam id={c.franchiseId} name={c.name} flogo={flogo} me={!!c.franchiseId && c.franchiseId === me} former={!c.franchiseId} onOpen={c.franchiseId ? () => onTeam(c.franchiseId!) : undefined} />
        </div>
      ))}
    </Card>
  );
}

export function RecordsDesk({ leagueId, myFranchiseId: me, flogo, pick, aw, onSeason, onFullSeason, fullSeasonIntent, onWeek, liveSeason, onTeam }: RecordsDeskProps) {
  const season = pick.season;
  const q = useQuery<RecordBookResponse>({ queryKey: [recordsKey(leagueId, season == null ? { scope: "all" } : { season })], placeholderData: keepPreviousData });
  const d = q.data;
  const menu = (
    <span className="inline-flex flex-wrap items-center gap-3.5">
      {onFullSeason && <FullSeasonLink onClick={onFullSeason} intent={fullSeasonIntent} />}
      <DeskSelect label="Season" showLabel value={pick.value} onChange={onSeason} items={pick.choices.map((c) => [c.value, c.label] as const)} />
    </span>
  );
  const main = () => {
    if (!d) return <Card><CardHead title="Best Weeks" right={menu} />{q.error ? <LoadError error={q.error} retry={() => q.refetch()} pad="px-5" /> : <Loading pad="px-5" />}</Card>;
    const seasonLines = d.seasonLines ?? [], bestSeason: Best[] = d.bestSeason ?? [], bestWeek: Best[] = d.bestWeek ?? [];
    const text = recordBookText({ scope: d.scope, season: d.season, cover: d.cover, bestWeek: bestWeek.length > 0, bestSeason: bestSeason.length > 0, seasonRecords: seasonLines.length > 0, adjusted: d.adjusted });
    const all = d.scope === "all";
    // A past season's week is a link to it; All Time spans seasons, so every mark names its year.
    const week = (y: number | null | undefined, w: number) => {
      const words = all && y ? `${y}, Week ${w}` : `Week ${w}`;
      const of = y ?? d.season;
      return of != null && of !== liveSeason ? <DeskLink onClick={() => onWeek(of, w)}>{words}</DeskLink> : words;
    };
    const lineWhen = (l: RecordLine): ReactNode => (l.week ? <>{week(l.season, l.week)}{l.detail ? `, ${l.detail}` : ""}</> : "Season to date");
    const rows = { me, flogo, onTeam };
    // The Season menu sits in the first card's head, whichever that is.
    let first: ReactNode = menu;
    const head = () => { const m = first; first = null; return m; };
    const note = text.note ? <span>{text.note}</span> : null;
    return (
      <SeasonBody busy={q.isPlaceholderData}>
        {bestWeek.length > 0 && <Card><CardHead title="Best Weeks" right={head()} info={<><span>{RANGE_INFO("week")}</span>{note}</>} /><BestRows rows={bestWeek} {...rows} whenOf={(b) => week(b.season, b.week ?? 0)} /></Card>}
        {bestSeason.length > 0 && <Card><CardHead title="Best Seasons" right={head()} info={<><span>{RANGE_INFO("season")}</span>{note}</>} /><BestRows rows={bestSeason} {...rows} whenOf={(b) => String(b.season ?? "")} /></Card>}
        {d.lines.length > 0 && <MarksCard title="Matchup Records" lines={d.lines} {...rows} whenOf={lineWhen} controls={head()} info={`How many times each result happened${all ? "" : d.scope === "current" ? " this season" : ` in ${d.season}`}. The green bars are the records.`} />}
        {seasonLines.length > 0 && <MarksCard title="Season Records" lines={seasonLines} {...rows} whenOf={(l) => (l.season ? String(l.season) : "")} controls={head()} info="How many times each season total happened. The green bars are the lowest and the highest." />}
        {first && <Card><CardHead title="Best Weeks" right={menu} /><div className="px-5 py-3.5 text-[13px] text-muted-foreground">{text.empty}</div></Card>}
      </SeasonBody>
    );
  };
  return (
    <div className="grid gap-x-5 xl:grid-cols-[minmax(0,1fr)_350px] xl:items-start">
      <div className="min-w-0">{main()}</div>
      <LeagueFrameProvider value="open">
        <div className="min-w-0">
          {aw && <AwardsRail leagueId={leagueId} me={me} flogo={flogo} aw={aw} liveSeason={liveSeason} onWeek={onWeek} onTeam={onTeam} />}
          {d && <TitlesByYear champions={d.champions} me={me} flogo={flogo} onTeam={onTeam} />}
        </div>
      </LeagueFrameProvider>
    </div>
  );
}
