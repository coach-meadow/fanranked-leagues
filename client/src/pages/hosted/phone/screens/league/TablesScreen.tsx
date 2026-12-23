/**
 * Spec block `tables` (Power Rankings, Lineup Grades, Schedule Comparison), one screen by `place.leaguePage`:
 *  - Power: one row per team, the power score in Bebas with a to-scale bar, the standings place with its move, the last
 *    three and the window (Contend, Retool, Rebuild in color) under the name.
 *  - Lineup Grades, the same pattern: efficiency in Bebas with a bar, categories lost on the bench (or bench points)
 *    and matchups flipped under the name.
 *  - Schedule Comparison: My Team / Full Matrix as green tabs, Category / Matchup Record as the segmented control, the
 *    three boxes as the app's stat tiles, each schedule a row with a bar to scale.
 * Every number is the server's (GET L/power, L/lineup-grades, L/schedule-compare), as today's PowerTable,
 * LineupGradesTable and ScheduleComparePanel read them; today's screen notes (screenEmptyLine) stand in where they do.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { WINDOW_LABELS } from "@shared/hosted/powerRankings";
import { LINEUP_GRADES_PENDING, lineupGradeColumns, lineupGradesNote } from "@shared/hosted/lineupGrade";
import { allPlayLine } from "@shared/hosted/scheduleCompare";
import { draftHubShows } from "@shared/hosted/draftHub";
import { screenEmptyLine } from "../../../fun/leagueScreens";
import { useLineupGrades } from "../../../fun/LineupGrade";
import { fmtPts } from "../../../fun/AppShell";
import { HostedRoot, Kpis, QuietLine, Seg, ViewTabs } from "../../primitives/HostedKit";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { useLeagueData } from "./reads";
import { barWidth, dots, powerLine } from "./format";
import { firstName, luckText, pct as wltShare, pctText, rec as wltText, tint } from "../../../fun/ScheduleCompare";
import { rowButton } from "./parts";

/** The window word's color (spec wc). */
const WINDOW_TONE: Record<string, string> = { contend: "var(--greenTx)", retool: "var(--warn)", rebuild: "var(--bad)" };

export function TablesScreen({ ctx, today }: HostedScreenProps) {
  const page = ctx.place.leaguePage ?? "power";
  const note = screenEmptyLine(page as any, { hasTeam: !!ctx.myFranchiseId, h2h: ctx.h2h, draftHub: draftHubShows(ctx.meta), preDraft: ctx.meta?.preDraft });
  if (note) return <>{today}</>;
  return (
    <HostedRoot>
      <div className="body" style={{ paddingTop: 0 }}>
        {page === "power" && <PowerRankings ctx={ctx} />}
        {page === "grades" && (ctx.myFranchiseId ? <LineupGrades ctx={ctx} /> : <QuietLine>Lineup Grades are for the teams in the league.</QuietLine>)}
        {page === "schedule" && (ctx.h2h ? <ScheduleCompare ctx={ctx} /> : <QuietLine>Schedule Comparison is for head-to-head leagues.</QuietLine>)}
      </div>
    </HostedRoot>
  );
}

/* ---------- Power Rankings ---------- */

function PowerRankings({ ctx }: { ctx: HostedScreenCtx }) {
  const { data, isLoading } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/power`], staleTime: 5 * 60_000 });
  if (isLoading) return <QuietLine>Loading the power rankings.</QuietLine>;
  const teams: any[] = data?.teams ?? [];
  if (!teams.length) return <QuietLine>Power rankings fill in once the season has scored weeks.</QuietLine>;
  const max = Math.max(...teams.map((t) => Number(t.power) || 0));
  return (
    <>
      <div className="onl" style={{ paddingBottom: 8 }}>Power blends roster value, core, age, picks, record and the last three weeks.</div>
      {teams.map((t) => {
        const w = String(t.window ?? "retool");
        return (
          <div key={t.franchiseId} className={`trow${t.franchiseId === ctx.myFranchiseId ? " me" : ""}`} style={{ gridTemplateColumns: "28px minmax(0,1fr) 110px 44px", cursor: "pointer" }} {...rowButton(() => ctx.openTeam(t.franchiseId))}>
            <span className="trk">{t.projected}</span>
            <div className="tn"><b>{t.name}</b><span>{powerLine(t)}{powerLine(t) ? " · " : ""}<span style={{ color: WINDOW_TONE[w] ?? WINDOW_TONE.retool, fontWeight: 600 }}>{WINDOW_LABELS[w as keyof typeof WINDOW_LABELS] ?? WINDOW_LABELS.retool}</span></span></div>
            <span className="bar2"><i style={{ width: barWidth(Number(t.power) || 0, max) }} /></span>
            <span className="tbig" style={{ fontSize: 20 }}>{t.power}</span>
          </div>
        );
      })}
    </>
  );
}

/* ---------- Lineup Grades ---------- */

function LineupGrades({ ctx }: { ctx: HostedScreenCtx }) {
  const data0 = useLeagueData(ctx);
  const { data, isLoading } = useLineupGrades(ctx.leagueId, ctx.myFranchiseId);
  if (isLoading) return <QuietLine>Loading the lineup grades.</QuietLine>;
  if (!data?.applies) return <QuietLine>Lineup Grades do not apply to this league.</QuietLine>;
  const rows: any[] = [...(data.rows ?? [])].sort((a, b) => a.rank - b.rank);
  if (!rows.some((r) => r.efficiency != null)) return <QuietLine>{LINEUP_GRADES_PENDING}</QuietLine>;
  const points = data.kind === "points";
  const columns = lineupGradeColumns(data.kind, !!data.costs);
  const max = Math.max(...rows.map((r) => Number(r.efficiency) || 0), 1);
  const pct = (e: number | null | undefined) => (e == null ? "-" : `${Math.round(e)}%`);
  return (
    <>
      <div className="onl" style={{ paddingBottom: 8 }}>Each team&apos;s lineups against the best ones it could have set, all season.</div>
      {rows.map((r) => {
        const lost = columns.cost ? `${points ? fmtPts(r.benchPoints ?? 0) : r.catsLost ?? "-"} ${columns.cost.short}` : null;
        const flipped = columns.flipped ? `${r.flipped ?? "-"} ${columns.flipped.short}` : null;
        return (
          <div key={r.franchiseId} className={`trow${r.franchiseId === ctx.myFranchiseId ? " me" : ""}`} style={{ gridTemplateColumns: "28px minmax(0,1fr) 110px 52px", cursor: "pointer" }} {...rowButton(() => ctx.openTeam(r.franchiseId))}>
            <span className="trk">{r.rank}</span>
            <div className="tn"><b>{data0.fname(r.franchiseId)}</b><span>{dots(lost, flipped)}</span></div>
            <span className="bar2"><i style={{ width: barWidth(Number(r.efficiency) || 0, max) }} /></span>
            <span className="tbig" style={{ fontSize: 20 }}>{pct(r.efficiency)}</span>
          </div>
        );
      })}
      <div className="xs" style={{ padding: "10px 12px", lineHeight: 1.5 }}>{lineupGradesNote(data.kind, !!data.costs)}</div>
    </>
  );
}

/* ---------- Schedule Comparison ---------- */

type WLT = { w: number; l: number; t: number };

function ScheduleCompare({ ctx }: { ctx: HostedScreenCtx }) {
  const [season, setSeason] = useState<number | null>(null);
  const [kind, setKind] = useState<"cat" | "mu">("cat");
  const [view, setView] = useState<"me" | "all">("me");
  const base = `/api/hosted/leagues/${ctx.leagueId}/schedule-compare`;
  const q = useQuery<any>({ queryKey: [`${base}${season ? `?season=${season}` : ""}`], staleTime: 5 * 60_000 });
  if (q.isLoading) return <QuietLine>Loading the schedule comparison.</QuietLine>;
  const d = q.data;
  if (!d || !d.applicable) return <QuietLine>Schedule Comparison is for head-to-head leagues.</QuietLine>;
  if (!d.teams?.length || !d.weeks?.length) return <QuietLine>{d.emptyNote || "Schedule Comparison fills in once the first week is final."}</QuietLine>;
  const hasSwitch = !!d.matchupCells;
  const useMu = hasSwitch && kind === "mu";
  const cells: WLT[][] = useMu ? d.matchupCells : d.cells;
  const summary: any[] = useMu ? d.matchupSummary : d.summary;
  const mgr = new Map((ctx.franchises ?? []).map((f: any) => [f.id, f.manager ?? null]));
  const colName = (t: any) => firstName(t.manager ?? (d.source === "imported" ? null : mgr.get(t.id))) || t.name;
  const meIdx = Math.max(0, d.teams.findIndex((t: any) => t.id === ctx.myFranchiseId));
  const me = { t: d.teams[meIdx], s: summary[meIdx], ps: cells[meIdx].map(wltShare) };
  const actualP = me.ps[meIdx];
  const list = d.teams.map((t: any, j: number) => ({ t, j, r: cells[meIdx][j], p: me.ps[j] })).sort((a: any, b: any) => b.p - a.p);
  const weeksLine = `${d.season} regular season, ${d.weeks.length} ${d.weeks.length === 1 ? "week" : "weeks"}${d.source === "imported" ? ", from the league's imported history" : ""}.`;
  const mine = me.t.id === ctx.myFranchiseId;
  return (
    <>
      <ViewTabs items={[{ id: "me", label: "My Team" }, { id: "all", label: "Full Matrix" }]} active={view} onChange={(v) => setView(v as "me" | "all")} />
      {hasSwitch && <div className="pad" style={{ marginTop: 10 }}><Seg items={[{ id: "cat", label: "Category Record" }, { id: "mu", label: "Matchup Record" }]} active={kind} onChange={(k) => setKind(k as "cat" | "mu")} /></div>}
      {d.seasons?.length > 1 && (
        <div className="pad" style={{ marginTop: 10 }}>
          <select className="sel" aria-label="Season" value={d.season ?? ""} onChange={(e) => setSeason(Number(e.target.value))}>{d.seasons.map((s: number) => <option key={s} value={s}>{s} Season</option>)}</select>
        </div>
      )}
      {view === "me" ? (
        <>
          <div className="onl" style={{ paddingTop: 10 }}>{mine ? "Your" : "This team's"} real weekly scores against every manager&apos;s schedule. {weeksLine}{d.note ? ` ${d.note}` : ""}</div>
          <Kpis n={3} items={[{ value: wltText(me.s.actual), label: "Real Record" }, { value: `${me.s.better} / ${me.s.worse}`, label: "Better / Worse" }, { value: luckText(me.s.luck), label: "Luck", tone: me.s.luck >= 0 ? "g" : "r" }]} />
          {me.s.allPlay && <div className="onl" style={{ paddingTop: 0 }}>{allPlayLine(me.s.allPlay)}</div>}
          {list.map(({ t, j, r, p }: any) => {
            const real = j === meIdx;
            return (
              <div key={t.id} className={`trow${real ? " me" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) 96px 64px" }}>
                <div className="tn"><b>{real ? (mine ? "Your Schedule" : "Real Schedule") : `${colName(t)}'s Schedule`}</b>{(real || colName(t) !== t.name) && <span>{t.name}</span>}</div>
                <span className="bar2"><i className={real ? undefined : p > actualP ? "g" : undefined} style={{ width: barWidth(p, 1), ...(real || p > actualP ? {} : { background: "var(--bad)" }) }} /></span>
                <span style={{ textAlign: "right" }}><span className="tbig" style={{ display: "block", fontSize: 18 }}>{wltText(r)}</span><span className="tsub">{pctText(p)}</span></span>
              </div>
            );
          })}
        </>
      ) : (
        <>
          <div className="onl" style={{ paddingTop: 10 }}>Rows are teams, columns are schedules. Swipe for more. The outlined cell is the real record.</div>
          <div style={{ overflowX: "auto", borderTop: "1px solid var(--line)" }}>
            <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 12, fontVariantNumeric: "tabular-nums", minWidth: "100%" }}>
              <thead>
                <tr style={{ background: "var(--bg2)", color: "var(--tx2)" }}>
                  <th style={{ position: "sticky", left: 0, background: "var(--bg2)", textAlign: "left", padding: "8px 12px", fontWeight: 700, minWidth: 118 }}>Team</th>
                  {d.teams.map((t: any) => <th key={t.id} style={{ padding: "8px 6px", fontWeight: 700, whiteSpace: "nowrap" }}>{colName(t)}</th>)}
                  <th style={{ padding: "8px 8px", fontWeight: 700 }}>Luck</th>
                </tr>
              </thead>
              <tbody>
                {d.teams.map((t: any, i: number) => {
                  const ps = cells[i].map(wltShare);
                  const lo = Math.min(...ps), hi = Math.max(...ps);
                  const meRow = t.id === ctx.myFranchiseId;
                  return (
                    <tr key={t.id}>
                      <td style={{ position: "sticky", left: 0, zIndex: 1, background: meRow ? "var(--greenTint)" : "var(--bg)", padding: "6px 12px", fontWeight: meRow ? 700 : 600, borderBottom: "1px solid var(--line2)", minWidth: 118, maxWidth: 118, lineHeight: 1.2 }}>{t.name}</td>
                      {cells[i].map((c, j) => <td key={j} style={{ height: 44, textAlign: "center", padding: "0 4px", borderBottom: "1px solid var(--line2)", background: tint(ps[j], lo, hi), outline: i === j ? "2px solid var(--navy)" : undefined, outlineOffset: -2, fontWeight: i === j ? 700 : 400 }}>{c.w}-{c.l}</td>)}
                      <td style={{ textAlign: "center", padding: "0 8px", borderBottom: "1px solid var(--line2)", background: "var(--bg2)", fontWeight: 700, color: summary[i].luck >= 0 ? "var(--greenTx)" : "var(--bad)" }}>{luckText(summary[i].luck)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="xs" style={{ padding: "10px 12px" }}>Luck: wins above or below each team&apos;s average record across every schedule.</div>
        </>
      )}
    </>
  );
}
