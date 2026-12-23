/**
 * Win Lines: each category's winning totals from FanRanked leagues
 * like this one, with the team's pace and, head to head, the opponent's. The server (winLines.winLinesView) draws
 * the lines, the paces and the closest call; this only places them on a track.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { isPitcherStat } from "@shared/hosted/scoringFormats";
import { trackPos, winLineStatus, winLinesFoot, winLinesLead, winLinesLegend, winLinesWeekLine, type WinLineMark, type WinLineTone } from "@shared/hosted/winLines";

import { fmtStat } from "./AppShell";
import { catLabel } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";

export function useWinLines(leagueId: string, franchiseId: string) {
  return useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/win-lines?franchiseId=${franchiseId}`], staleTime: 60_000 });
}

/** The chip's color for each tone the shared status gives. */
const TONE: Record<WinLineTone, string> = { none: "text-muted-foreground", under: "text-destructive", first: "text-amber-700", clear: "text-primary" };

function Track({ r, compact }: { r: any; compact: boolean }) {
  // The screen reader's line names a league's own category by its label, never the key.
  const sctx = useLeagueScoring();
  const at = (v: number) => trackPos(v, r.lo, r.hi, r.lowerIsBetter);
  const [a, b, d] = r.lines.map(at);
  const fmt = (v: number) => fmtStat(r.cat, v);
  return (
    <div className={`relative ${compact ? "h-6" : "h-8"}`} role="img" aria-label={`${catLabel(r.cat, sctx)}: pace ${r.pace == null ? "none" : fmt(r.pace)}, lines ${r.lines.map(fmt).join(", ")}`}>
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded bg-muted" />
      <div className="absolute top-1/2 h-1.5 -translate-y-1/2 bg-primary/20" style={{ left: `${a}%`, width: `${b - a}%` }} />
      <div className="absolute top-1/2 h-1.5 -translate-y-1/2 bg-primary/35" style={{ left: `${b}%`, width: `${d - b}%` }} />
      <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-r bg-primary/55" style={{ left: `${d}%`, right: 0 }} />
      {[a, b, d].map((x, i) => <div key={i} className={`absolute top-1/2 h-3.5 w-px -translate-y-1/2 ${i === 1 ? "bg-foreground" : "bg-foreground/40"}`} style={{ left: `${x}%` }} />)}
      {!compact && r.lines.map((v: number, i: number) => <span key={i} className={`absolute top-0 -translate-x-1/2 text-[9px] tabular-nums leading-none ${i === 1 ? "font-bold text-foreground" : "text-muted-foreground"}`} style={{ left: `${[a, b, d][i]}%` }}>{fmt(v)}</span>)}
      {!r.rate && r.now != null && r.pace != null && (<>
        <div className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-primary/60" style={{ left: `${Math.min(at(r.now), at(r.pace))}%`, width: `${Math.abs(at(r.pace) - at(r.now))}%` }} />
        <div className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-primary bg-background" style={{ left: `${at(r.now)}%` }} />
      </>)}
      {r.oppPace != null && <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-muted-foreground bg-background" style={{ left: `${at(r.oppPace)}%` }} />}
      {r.pace != null && <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-background" style={{ left: `${at(r.pace)}%` }} />}
    </div>
  );
}

function Row({ r, shares, roto, compact }: { r: any; shares: number[]; roto: boolean; compact: boolean }) {
  const sctx = useLeagueScoring();
  const st = winLineStatus(r, shares, roto, compact);
  const value = r.now == null ? "-" : r.rate || roto ? fmtStat(r.cat, r.now) : compact ? fmtStat(r.cat, r.pace) : null;
  return (
    <div className={`grid items-center gap-3 py-1.5 ${compact ? "grid-cols-[40px_minmax(0,1fr)_72px]" : "grid-cols-[52px_minmax(0,1fr)_150px]"}`}>
      <span className="text-[13px] font-semibold">{catLabel(r.cat, sctx)}</span>
      <Track r={r} compact={compact} />
      <span className="text-right leading-tight">
        <b className="text-[13px] tabular-nums">{value ?? <>{fmtStat(r.cat, r.now)} <span className="font-medium text-muted-foreground">· Pace {fmtStat(r.cat, r.pace)}</span></>}</b>
        <span className={`block text-[11px] font-semibold ${TONE[st.tone]}`}>{st.text}</span>
      </span>
    </div>
  );
}

/** The legend's swatch for each mark. */
const MARK: Record<WinLineMark, string> = {
  line0: "inline-block h-1.5 w-4 rounded bg-primary/20", line1: "inline-block h-1.5 w-4 rounded bg-primary/35", line2: "inline-block h-1.5 w-4 rounded bg-primary/55",
  you: "inline-block h-2.5 w-2.5 rounded-full bg-primary", opponent: "inline-block h-2.5 w-2.5 rounded-full border-2 border-muted-foreground",
};

/** The Win Lines module: the lead line, a track per category, the legend and how it works. */
export function WinLinesPanel({ leagueId, franchiseId, fname, compact = false, head }: { leagueId: string; franchiseId: string; fname: (id: string) => string; compact?: boolean; /** The phone Section head, drawn only when the module draws. */ head?: ReactNode }) {
  const { data } = useWinLines(leagueId, franchiseId);
  const sctx = useLeagueScoring();
  const pad = compact ? "px-4" : "px-6";
  if (!data || data.kind === "none") return null;
  const roto = data.kind === "roto";
  if (!data.rows.length) return <>{head}<div className={`border-b border-border ${pad} py-3 text-[12px] text-muted-foreground`}>{data.note}</div></>;
  const name = (c: string) => catLabel(c, sctx);
  const groups: [string, any[]][] = [["Hitting", data.rows.filter((r: any) => !isPitcherStat(r.cat, sctx))], ["Pitching", data.rows.filter((r: any) => isPitcherStat(r.cat, sctx))]];
  const opp = data.opponentId ? fname(data.opponentId) : null;
  return (
    <>{head}
    <div className={`border-b border-border ${pad} py-3 text-[13px]`}>
      {data.week && <div className="mb-1 text-[12px] text-muted-foreground">{winLinesWeekLine(data.week)}</div>}
      <p className="leading-snug">{winLinesLead(data, name)}</p>
      <div className="mt-2">
        {groups.filter(([, rows]) => rows.length).map(([g, rows]) => (
          <div key={g}>
            {!compact && <div className="mt-2 text-[11px] font-bold text-muted-foreground">{g}</div>}
            {rows.map((r) => <Row key={r.cat} r={r} shares={data.shares} roto={roto} compact={compact} />)}
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        {winLinesLegend(data.kind, data.shares, opp).map((l) => <span key={l.mark} className="inline-flex items-center gap-1.5"><i className={MARK[l.mark]} />{l.label}</span>)}
      </div>
      {!compact && (
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          {winLinesFoot(data)}
        </p>
      )}
    </div>
    </>
  );
}
