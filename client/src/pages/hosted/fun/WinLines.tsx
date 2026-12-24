/**
 * Win Lines: each category's winning totals from FanRanked leagues
 * like this one, with the team's pace and, head to head, the opponent's. The server (winLines.winLinesView) draws
 * the lines, the paces and the closest call; this only places them on a track.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { isPitcherStat } from "@shared/hosted/scoringFormats";
import { trackPos, winLineStatus, winLineShort, winLinesClearText, winLinesClosest, winLinesFoot, winLinesHalfText, winLinesLead, winLinesLegend, winLinesWeekLine, type WinLineMark, type WinLineTone } from "@shared/hosted/winLines";

import { fmtStat } from "./AppShell";
import { catLabel } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { Card, CardHead } from "./DesktopShell";
import { useFramePad, useLeagueFrame } from "./leagueFrame";

export function useWinLines(leagueId: string, franchiseId: string) {
  return useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/win-lines?franchiseId=${franchiseId}`], staleTime: 60_000 });
}

/** The chip's color for each tone the shared status gives. */
const TONE: Record<WinLineTone, string> = { none: "text-muted-foreground", under: "text-destructive", first: "text-amber-700", clear: "text-primary" };

/** `compact` is the phone's: every line's tick, and today's total running up to the pace. The League tab's draws the
 *  middle line with its number, and the pace. */
function Track({ r, compact = false }: { r: any; compact?: boolean }) {
  // The screen reader's line names a league's own category by its label, never the key.
  const sctx = useLeagueScoring();
  const at = (v: number) => trackPos(v, r.lo, r.hi, r.lowerIsBetter);
  const [a, b, d] = r.lines.map(at);
  const fmt = (v: number) => fmtStat(r.cat, v);
  const y = compact ? "top-1/2" : "top-[19px]";
  const band = `absolute h-1.5 -translate-y-1/2 ${y}`;
  const dot = `absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${y}`;
  return (
    <div className={`relative ${compact ? "h-6" : "h-7"}`} role="img" aria-label={`${catLabel(r.cat, sctx)}: pace ${r.pace == null ? "none" : fmt(r.pace)}, ${r.oppPace == null ? "" : `opponent ${fmt(r.oppPace)}, `}lines ${r.lines.map(fmt).join(", ")}`}>
      <div className={`${band} inset-x-0 rounded bg-muted`} />
      <div className={`${band} bg-primary/20`} style={{ left: `${a}%`, width: `${b - a}%` }} />
      <div className={`${band} bg-primary/35`} style={{ left: `${b}%`, width: `${d - b}%` }} />
      <div className={`${band} rounded-r bg-primary/55`} style={{ left: `${d}%`, right: 0 }} />
      {compact
        ? [a, b, d].map((x, i) => <div key={i} className={`absolute top-1/2 h-3.5 w-px -translate-y-1/2 ${i === 1 ? "bg-foreground" : "bg-foreground/40"}`} style={{ left: `${x}%` }} />)
        : <><div className={`absolute h-3.5 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-secondary dark:bg-foreground ${y}`} style={{ left: `${b}%` }} /><span className="absolute -top-px -translate-x-1/2 text-[10.5px] font-semibold leading-none tabular-nums text-secondary dark:text-foreground" style={{ left: `${b}%` }}>{fmt(r.lines[1])}</span></>}
      {compact && !r.rate && r.now != null && r.pace != null && (<>
        <div className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-primary/60" style={{ left: `${Math.min(at(r.now), at(r.pace))}%`, width: `${Math.abs(at(r.pace) - at(r.now))}%` }} />
        <div className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-primary bg-background" style={{ left: `${at(r.now)}%` }} />
      </>)}
      {r.oppPace != null && <div className={`${dot} h-3 w-3 border-2 border-muted-foreground bg-background`} style={{ left: `${at(r.oppPace)}%` }} />}
      {r.pace != null && <div className={`${dot} ${compact ? "h-3 w-3" : "h-[13px] w-[13px]"} bg-primary ring-2 ring-background`} style={{ left: `${at(r.pace)}%` }} />}
    </div>
  );
}

function Row({ r, shares, roto }: { r: any; shares: number[]; roto: boolean }) {
  const sctx = useLeagueScoring();
  const st = winLineStatus(r, shares, roto, true);
  const value = r.now == null ? "-" : fmtStat(r.cat, r.rate || roto ? r.now : r.pace);
  return (
    <div className="grid grid-cols-[40px_minmax(0,1fr)_72px] items-center gap-3 py-1.5">
      <span className="text-[13px] font-semibold">{catLabel(r.cat, sctx)}</span>
      <Track r={r} compact />
      <span className="text-right leading-tight">
        <b className="text-[13px] tabular-nums">{value}</b>
        <span className={`block text-[11px] font-semibold ${TONE[st.tone]}`}>{st.text}</span>
      </span>
    </div>
  );
}

/** The rows in their two groups, an empty one left out. */
const bySide = (rows: any[], sctx: ReturnType<typeof useLeagueScoring>): [string, any[]][] =>
  ([["Hitting", rows.filter((r) => !isPitcherStat(r.cat, sctx))], ["Pitching", rows.filter((r) => isPitcherStat(r.cat, sctx))]] as [string, any[]][]).filter(([, g]) => g.length > 0);

/** The legend's swatch for each mark. */
const MARK: Record<WinLineMark, string> = {
  line0: "inline-block h-1.5 w-4 rounded bg-primary/20", line1: "inline-block h-1.5 w-4 rounded bg-primary/35", line2: "inline-block h-1.5 w-4 rounded bg-primary/55",
  you: "inline-block h-2.5 w-2.5 rounded-full bg-primary", opponent: "inline-block h-2.5 w-2.5 rounded-full border-2 border-muted-foreground",
};

/** The phone's Win Lines: the lead line, a track per category and the legend. */
export function WinLinesPanel({ leagueId, franchiseId, fname, head }: { leagueId: string; franchiseId: string; fname: (id: string) => string; /** The phone Section head, drawn only when the module draws. */ head?: ReactNode }) {
  const { data } = useWinLines(leagueId, franchiseId);
  const sctx = useLeagueScoring();
  if (!data || data.kind === "none") return null;
  const roto = data.kind === "roto";
  if (!data.rows.length) return <>{head}<div className="border-b border-border px-4 py-3 text-[12px] text-muted-foreground">{data.note}</div></>;
  const opp = data.opponentId ? fname(data.opponentId) : null;
  return (
    <>{head}
    <div className="border-b border-border px-4 py-3 text-[13px]">
      {data.week && <div className="mb-1 text-[12px] text-muted-foreground">{winLinesWeekLine(data.week)}</div>}
      <p className="leading-snug">{winLinesLead(data, (c) => catLabel(c, sctx))}</p>
      <div className="mt-2">
        {bySide(data.rows, sctx).map(([g, rows]) => <div key={g}>{rows.map((r) => <Row key={r.cat} r={r} shares={data.shares} roto={roto} />)}</div>)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        {winLinesLegend(data.kind, data.shares, opp).map((l) => <span key={l.mark} className="inline-flex items-center gap-1.5"><i className={MARK[l.mark]} />{l.label}</span>)}
      </div>
    </div>
    </>
  );
}

/** One category of the League tab's card: its track, the pace (today's total in roto) and the line it clears. */
function HalfRow({ r, shares, roto, pad }: { r: any; shares: number[]; roto: boolean; pad: string }) {
  const sctx = useLeagueScoring();
  const label = catLabel(r.cat, sctx);
  const shown = roto || r.rate ? r.now : r.pace;
  return (
    <div className={`grid grid-cols-[38px_minmax(0,1fr)_46px_66px] items-center gap-2.5 border-b border-border/70 ${pad} py-1.5 last:border-b-0`} title={r.now == null ? undefined : roto || r.rate ? `${label}: ${fmtStat(r.cat, r.now)} so far` : `${label}: ${fmtStat(r.cat, r.now)} so far, pace ${fmtStat(r.cat, r.pace)}`}>
      <b className="font-semibold">{label}</b>
      <Track r={r} />
      <b className="text-right font-semibold tabular-nums">{shown == null ? "-" : fmtStat(r.cat, shown)}</b>
      <span className={`whitespace-nowrap text-right text-[12px] font-semibold ${HALF_TONE[winLineStatus(r, shares, roto, true).tone]}`}>{winLineShort(r, shares, roto)}</span>
    </div>
  );
}
const HALF_TONE: Record<WinLineTone, string> = { none: "text-muted-foreground", under: "text-muted-foreground", first: "text-foreground", clear: "text-primary" };

/**
 * The League tab's Win Lines card: hitting beside pitching, one under the other
 * where the column is narrow. What the marks mean, and how many categories clear the middle line, sit behind the "i".
 */
export function WinLinesCard({ leagueId, franchiseId, fname }: { leagueId: string; franchiseId: string; fname: (id: string) => string }) {
  const { data } = useWinLines(leagueId, franchiseId);
  const sctx = useLeagueScoring();
  const pad = useFramePad();
  // The Open Sheet has no card behind it and is one column wide, so it draws no divider and no fill.
  const open = useLeagueFrame() === "open";
  const half = open ? "px-2" : "px-4";
  if (!data || data.kind === "none") return null;
  const roto = data.kind === "roto";
  if (!data.rows.length) return <Card><CardHead title="Win Lines" /><div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{data.note}</div></Card>;
  const info = (<>
    <b className="font-semibold">{winLinesClearText(data.rows, data.shares, roto)}</b>
    {data.closest && <span>{winLinesClosest(data, (c) => catLabel(c, sctx))}</span>}
    {winLinesLegend(data.kind, data.shares, data.opponentId ? fname(data.opponentId) : null).map((l) => <span key={l.mark} className="inline-flex items-center gap-1.5"><i className={MARK[l.mark]} />{l.label}</span>)}
    <span className="text-muted-foreground">{winLinesFoot(data)}</span>
  </>);
  return (
    <Card>
      <CardHead title="Win Lines" info={info} />
      <div className={`grid text-[13px] ${open ? "" : "gap-px bg-border"}`} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
        {bySide(data.rows, sctx).map(([g, rows]) => (
          <div key={g} className={`min-w-0 ${open ? "" : "bg-background"}`}>
            <div className={`flex justify-between gap-2.5 border-b border-border bg-muted/60 ${half} py-[7px] text-[12px]`}>
              <span className="font-semibold text-secondary dark:text-foreground">{g}</span>
              <span className="text-muted-foreground">{winLinesHalfText(rows, data.shares, roto)}</span>
            </div>
            {rows.map((r) => <HalfRow key={r.cat} r={r} shares={data.shares} roto={roto} pad={half} />)}
          </div>
        ))}
      </div>
    </Card>
  );
}
