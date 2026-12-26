/**
 * The hosted League tab's Schedule Comparison: every team's record under every other team's schedule, from GET /schedule-compare.
 *   Heat Grid       each team's record with each schedule, shaded from its own average: green better, red worse.
 *   Best to Worst   each team's win share across every schedule on one line, the real one the large dot.
 *   Luck Bars       wins above or below each team's average schedule.
 * A league that counts each category also picks the Category or the Matchup Record. What the marks mean is behind the
 * head's "i". The phone's and the synced leagues' versions are ScheduleCompare.tsx.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Avatar } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { FRAME_CELL, FRAME_TH, KeyMark, MY_ROW, Segmented, useFramePad, useLeagueFrame } from "./leagueFrame";
import { CardRowsSkeleton } from "./Skeletons";
import { EMPTY, LUCK_LINE, columnNames, luckText, pct, pctText, rec, weeksText, type Franchise, type ScheduleData } from "./ScheduleCompare";
import { TeamRow, TeamTag, type TeamLinks } from "./teamRows";
import { teamInitials } from "./teamInitials";
import { ALL_PLAY_EXPLAINER } from "@shared/hosted/scheduleCompare";

type View = "heat" | "range" | "luck";
type Kind = "cat" | "mu";
const VIEWS: { key: View; label: string }[] = [{ key: "heat", label: "Heat Grid" }, { key: "range", label: "Best to Worst" }, { key: "luck", label: "Luck Bars" }];
const KINDS: { key: Kind; label: string }[] = [{ key: "cat", label: "Category Record" }, { key: "mu", label: "Matchup Record" }];

type Row = { t: ScheduleData["teams"][number]; i: number; ps: number[]; min: number; max: number; mean: number; s: ScheduleData["summary"][number]; mine: boolean; /** Opens the team; a former team of a past season has no page. */ open?: (id: string) => void };
type ViewProps = Pick<TeamLinks, "logoOf"> & { d: ScheduleData; cells: ScheduleData["cells"]; rows: Row[]; nameOf: (t: ScheduleData["teams"][number]) => string; /** The phone: Best to Worst puts the line under the name, at full width. */ phone?: boolean };

const BETTER = "rgba(63,127,34,.5)", WORSE = "rgba(180,35,24,.38)";
/** A cell's shade: how far the schedule sits from the team's own average, full strength at `full`. */
function shade(gap: number, full: number): string | undefined {
  if (full < 1e-9 || Math.abs(gap) < 1e-9) return undefined;
  const a = Math.min(Math.abs(gap) / full, 1);
  return gap > 0 ? `rgba(63,127,34,${(a * 0.5).toFixed(2)})` : `rgba(180,35,24,${(a * 0.38).toFixed(2)})`;
}
const luckTone = (v: number) => (Math.round(v * 10) === 0 ? "text-muted-foreground" : v > 0 ? "text-primary" : "text-destructive");
/** The viewer's sticky cell: MY_ROW's tint made opaque, so the grid slides under it. */
const MY_STICKY = "bg-[color-mix(in_srgb,hsl(var(--primary))_10%,hsl(var(--background)))]";

/** The navy frame's head tint (FRAME_TH) made opaque, the same way. */
const HEAD_STICKY = "!bg-[color-mix(in_srgb,hsl(var(--muted))_60%,hsl(var(--background)))]";

function HeatGrid({ d, cells, rows, nameOf, logoOf }: ViewProps) {
  const frame = useLeagueFrame() ?? "navy";
  // The far edge of the color scale: most of the way to the widest swing in the grid, so one freak schedule does not
  // wash out the rest.
  const full = 0.75 * Math.max(0, ...rows.flatMap((r) => r.ps.map((p) => Math.abs(p - r.mean))));
  const th = `border-b py-2 text-[12px] font-bold ${FRAME_TH[frame]}`;
  return (
    // `relative` keeps the headers' screen-reader names inside the scroller: without it 16 teams widened the whole page.
    <div className="relative overflow-x-auto" data-testid="schedule-heat">
      <table className="w-full border-separate border-spacing-0 text-[13px] tabular-nums">
        <thead>
          <tr>
            <th scope="col" className={`sticky left-0 z-[2] pr-2 text-left ${FRAME_CELL[frame].first} ${th} ${frame === "navy" ? HEAD_STICKY : "bg-background"}`}>Team</th>
            {d.teams.map((t) => (
              <th key={t.id} scope="col" title={`${t.name}'s schedule`} className={`px-1 ${th}`}>
                <span className="inline-flex align-middle"><Avatar text={teamInitials(t.name)} src={logoOf?.(t.id) ?? null} size={24} textSize={9} /></span>
                <span className="sr-only">{nameOf(t)}</span>
              </th>
            ))}
            <th scope="col" className={`pl-2 text-right ${FRAME_CELL[frame].last} ${th}`}>Luck</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ t, i, ps, mean, s, mine, open }, k) => {
            const line = k < rows.length - 1 ? "border-b border-border/70" : "";
            return (
              <tr key={t.id} className={mine ? MY_ROW : k % 2 ? "bg-card" : ""}>
                <th scope="row" className={`sticky left-0 z-[1] min-w-[150px] pr-2 text-left font-normal ${FRAME_CELL[frame].first} ${line} ${mine ? MY_STICKY : k % 2 ? "bg-card" : "bg-background"}`}><TeamTag id={t.id} name={t.name} size={24} logoOf={logoOf} onTeam={open} /></th>
                {cells[i].map((c, j) => (
                  <td key={d.teams[j].id} className={`p-px py-1 ${line}`}>
                    <div title={`${t.name} with ${d.teams[j].name}'s schedule`} style={{ background: shade(ps[j] - mean, full) }}
                      className={`whitespace-nowrap rounded px-[3px] py-1.5 text-center leading-[1.3] ${i === j ? "font-bold ring-2 ring-inset ring-secondary dark:ring-foreground" : "font-normal"}`}>
                      <span className="block text-[11.5px] tracking-[-0.2px]">{rec(c)}</span>
                      <span className="block text-[11px] font-normal">{pctText(ps[j])}</span>
                    </div>
                  </td>
                ))}
                <td className={`pl-2 text-right font-bold ${FRAME_CELL[frame].last} ${line} ${luckTone(s.luck)}`}>{luckText(s.luck)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const DOT = "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full";
/** Every team's win share on one scale: the span from its worst schedule to its best, and where the real one put it. */
function BestToWorst({ d, rows, logoOf, phone = false }: ViewProps) {
  const lo = Math.min(0.5, ...rows.map((r) => r.min)), hi = Math.max(0.5, ...rows.map((r) => r.max));
  const room = Math.max(0.01, (hi - lo) * 0.08);
  const at = (p: number) => `${((p - lo + room) / (hi - lo + 2 * room)) * 100}%`;
  const sorted = [...rows].sort((a, b) => b.ps[b.i] - a.ps[a.i]);
  // The phone: the name, the real win share and the luck on one line, the track across the row under it.
  if (phone) {
    return (
      <div data-testid="schedule-range">
        {sorted.map(({ t, i, ps, min, max, s, mine, open }) => (
          <TeamRow key={t.id} mine={mine}>
            <Avatar text={teamInitials(t.name)} src={logoOf?.(t.id) ?? null} size={30} title={t.name} teamId={t.id} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                {open ? <button type="button" data-no-touch-target onClick={() => open(t.id)} className="min-w-0 text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere]">{t.name}</button> : <span className="min-w-0 font-semibold leading-tight text-primary [overflow-wrap:anywhere]">{t.name}</span>}
                <span className="shrink-0 tabular-nums"><b className="font-bold">{pctText(ps[i])}</b><span className={`inline-block w-[46px] text-right ${luckTone(s.luck)}`}>{luckText(s.luck)}</span></span>
              </div>
              <div className="relative mx-2 mt-1 h-[18px]" role="img" aria-label={`${pctText(ps[i])} with the real schedule, ${pctText(min)} to ${pctText(max)} across every schedule`}>
                <i aria-hidden className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[#C6D0DE] dark:bg-[#3A4A63]" style={{ left: at(min), width: `calc(${at(max)} - ${at(min)})` }} />
                <i aria-hidden className={`${DOT} h-[15px] w-[15px] border-2 border-background ${s.luck >= 0 ? "bg-primary" : "bg-destructive"}`} style={{ left: at(ps[i]) }} />
              </div>
            </div>
          </TeamRow>
        ))}
      </div>
    );
  }
  return (
    <div className="@container" data-testid="schedule-range">
      {sorted.map(({ t, i, ps, min, max, s, mine, open }) => (
        <TeamRow key={t.id} mine={mine}>
          <TeamTag id={t.id} name={t.name} logoOf={logoOf} onTeam={open} className="w-[130px] shrink-0 @xl:w-[166px]" />
          <div className="relative h-[22px] min-w-0 flex-1" role="img" aria-label={`${pctText(ps[i])} with the real schedule, ${pctText(min)} to ${pctText(max)} across every schedule`}>
            <i aria-hidden className="absolute -bottom-[9px] -top-[9px] w-px bg-border" style={{ left: at(0.5) }} />
            <i aria-hidden className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[#C6D0DE] dark:bg-[#3A4A63]" style={{ left: at(min), width: `calc(${at(max)} - ${at(min)})` }} />
            {ps.map((p, j) => j !== i && <i key={d.teams[j].id} title={`${d.teams[j].name}'s schedule: ${pctText(p)}`} className={`${DOT} h-1.5 w-1.5 bg-[#7B8DA8]`} style={{ left: at(p) }} />)}
            <i title={`Real record: ${pctText(ps[i])}`} className={`${DOT} h-4 w-4 border-2 border-background ${s.luck >= 0 ? "bg-primary" : "bg-destructive"}`} style={{ left: at(ps[i]) }} />
          </div>
          <span className="hidden w-[140px] shrink-0 text-right font-normal tabular-nums text-muted-foreground @2xl:block">{pctText(min)} to {pctText(max)}</span>
          <b className="font-bold w-[52px] shrink-0 text-right tabular-nums">{pctText(ps[i])}</b>
        </TeamRow>
      ))}
    </div>
  );
}

function LuckBars({ rows, logoOf }: ViewProps) {
  const most = Math.max(1, ...rows.map((r) => Math.abs(r.s.luck)));
  return (
    <div className="@container" data-testid="schedule-luck">
      {[...rows].sort((a, b) => b.s.luck - a.s.luck).map(({ t, s, mine, open }) => {
        const w = `${(Math.abs(s.luck) / most) * 100}%`;
        return (
          <TeamRow key={t.id} mine={mine}>
            <TeamTag id={t.id} name={t.name} logoOf={logoOf} onTeam={open} className="w-[130px] shrink-0 @xl:w-[166px]" />
            <div aria-hidden className="grid min-w-0 flex-1 grid-cols-2">
              <div className="flex justify-end border-r border-[#A9B8D0] dark:border-[#5B6675]">{s.luck < 0 && <i className="h-4 rounded-l-[3px] bg-destructive opacity-80" style={{ width: w }} />}</div>
              <div>{s.luck > 0 && <i className="block h-4 rounded-r-[3px] bg-primary" style={{ width: w }} />}</div>
            </div>
            <b className={`font-bold w-[52px] shrink-0 text-right tabular-nums ${luckTone(s.luck)}`}>{luckText(s.luck)}</b>
            <span className="hidden w-[96px] shrink-0 text-right tabular-nums @xl:block">{rec(s.actual)}</span>
            {s.allPlay && <span title={`All-Play ${rec(s.allPlay.record)}, luck ${luckText(s.allPlay.luck)}`} className="hidden w-[130px] shrink-0 text-right font-normal tabular-nums text-muted-foreground @2xl:block">All-Play {pctText(s.allPlay.pct)}</span>}
          </TeamRow>
        );
      })}
    </div>
  );
}

const DRAW = { heat: HeatGrid, range: BestToWorst, luck: LuckBars };

/** What the view's marks mean. */
const KEYS: Record<View, ReactNode> = {
  heat: <><KeyMark style={{ background: BETTER }}>Better Schedule for That Team</KeyMark><KeyMark style={{ background: WORSE }}>Worse</KeyMark><KeyMark className="h-3 w-3 rounded-[2px] ring-2 ring-inset ring-secondary dark:ring-foreground">Real Record</KeyMark><span>Across: whose schedule. Down: whose scores.</span></>,
  range: <><KeyMark className="h-[13px] w-[13px] rounded-full bg-primary">Real Record, Lucky</KeyMark><KeyMark className="h-[13px] w-[13px] rounded-full bg-destructive">Real Record, Unlucky</KeyMark><KeyMark className="h-[7px] w-[7px] rounded-full bg-[#7B8DA8]">With Another Team's Schedule</KeyMark><span>Gray line: 50%.</span></>,
  luck: null,
};
const PHONE_RANGE_KEY = <><KeyMark className="h-[13px] w-[13px] rounded-full bg-primary">Real Record, Lucky Schedule</KeyMark><KeyMark className="h-[13px] w-[13px] rounded-full bg-destructive">Real Record, Unlucky Schedule</KeyMark><KeyMark className="h-1.5 w-[18px] rounded-full bg-[#C6D0DE]">Worst to Best With Another Team's Schedule</KeyMark><span>The number on the right is wins gained or lost to the schedule.</span></>;

export function ScheduleCompareCard({ leagueId, myFranchiseId, franchises = [], logoOf, onTeam, phone = false }: TeamLinks & { /** The phone's screen opens on Best to Worst. */ phone?: boolean; leagueId: string; myFranchiseId: string | null; franchises?: Franchise[] }) {
  const [season, setSeason] = useState<number | null>(null);
  const [view, setView] = useState<View>(phone ? "range" : "heat");
  const [kind, setKind] = useState<Kind>("cat");
  const pad = useFramePad();
  const navy = useLeagueFrame() === "navy";
  const q = useQuery<ScheduleData>({ queryKey: [`/api/hosted/leagues/${leagueId}/schedule-compare${season ? `?season=${season}` : ""}`], staleTime: 5 * 60_000, placeholderData: (prev) => prev });
  const d = q.data;
  if (q.isLoading) return <Card><CardHead title="Schedule Comparison" /><CardRowsSkeleton pad={pad} rows={8} rowH={45} label="Loading Schedule Comparison." /></Card>;
  if (!d || !d.applicable) return null;
  if (!d.teams.length || !d.weeks.length) return <Card><CardHead title="Schedule Comparison" /><div className={`${pad} py-6 text-[13px] text-muted-foreground`}>{d.emptyNote || EMPTY}</div></Card>;

  const matchup = kind === "mu" && !!d.matchupCells && !!d.matchupSummary;
  const cells = matchup ? d.matchupCells! : d.cells;
  const summary = matchup ? d.matchupSummary! : d.summary;
  const here = new Set(franchises.map((f) => f.id));
  const rows: Row[] = d.teams.map((t, i) => {
    const ps = cells[i].map(pct);
    return { t, i, ps, min: Math.min(...ps), max: Math.max(...ps), mean: ps.reduce((a, p) => a + p, 0) / ps.length, s: summary[i], mine: t.id === myFranchiseId, open: here.has(t.id) ? onTeam : undefined };
  });
  const Draw = DRAW[view];
  return (
    <Card>
      <CardHead title="Schedule Comparison"
        info={<>{phone ? PHONE_RANGE_KEY : KEYS[view]}<span>Each team's weekly scores played against another team's schedule. When that schedule faces the team itself, it plays that team instead.</span><span>Luck: {LUCK_LINE.toLowerCase()}</span>{view === "luck" && summary.some((s) => s.allPlay) && <span>{ALL_PLAY_EXPLAINER}</span>}<span>{weeksText(d)}{d.note ? ` ${d.note}` : ""}</span></>}
        right={<>
          {d.matchupCells && <Segmented items={KINDS} active={kind} onChange={setKind} label="Record" />}
          {d.seasons.length > 1 && (
            <select aria-label="Season" value={season ?? d.season ?? ""} onChange={(e) => setSeason(Number(e.target.value))}
              className={`h-[31px] rounded-[7px] border px-2 text-[12px] font-semibold ${navy ? "border-[#50648A] bg-secondary text-white" : "border-border bg-background"}`}>
              {d.seasons.map((s) => <option key={s} value={s}>{s} Season</option>)}
            </select>
          )}
          {!phone && <Segmented items={VIEWS} active={view} onChange={setView} />}
        </>} />
      <Draw d={d} cells={cells} rows={rows} nameOf={columnNames(d, franchises)} logoOf={logoOf} phone={phone} />
    </Card>
  );
}
