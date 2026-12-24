/**
 * Contend or rebuild and power rankings (dynasty build plan 6.4). The
 * Team tab shows the viewed team's window with the numbers behind it; the
 * League tab lists every team by projected finish: PowerCard on the desktop, PowerTable on the phone.
 */
import { useQuery } from "@tanstack/react-query";
import { WINDOW_LABELS } from "@shared/hosted/powerRankings";
import { ordinal, fmtMove, Loading, LoadError } from "./AppShell";
import { Card, CardHead, DeskTable } from "./DesktopShell";
import { MY_ROW, useFramePad } from "./leagueFrame";
import { RankNum, TeamTag, type TeamLinks } from "./teamRows";

/** The window word and its color, the one look for Contend, Retool and Rebuild (the synced league look's Team Grade card and League tab read it too, Nov 3 2026). */
export const WINDOW: Record<string, { label: string; cls: string }> = { contend: { label: WINDOW_LABELS.contend, cls: "text-primary" }, retool: { label: WINDOW_LABELS.retool, cls: "text-amber-700" }, rebuild: { label: WINDOW_LABELS.rebuild, cls: "text-destructive" } };

export function WindowCard({ leagueId, franchiseId, compact = false }: { leagueId: string; franchiseId: string; compact?: boolean }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/power`], staleTime: 5 * 60_000 });
  const pad = compact ? "px-4" : "px-6";
  const t = data?.teams?.find((x: any) => x.franchiseId === franchiseId);
  if (!t) return null;
  const w = WINDOW[t.window] ?? WINDOW.retool;
  return (
    <div className={`border-b border-border ${pad} py-3 text-[13px]`}>
      <div className="flex items-baseline justify-between gap-3"><span className={`font-display text-[22px] leading-none ${w.cls}`}>{w.label}</span><span className="text-[12px] text-muted-foreground">Projected {ordinal(t.projected)} · power {t.power}</span></div>
      {/* The one-word call and the numbers, no written advice ("should push now"). */}
      <div className={`mt-2 grid grid-cols-3 gap-2 text-[12px] ${compact ? "" : "sm:grid-cols-6"}`}>
        <Stat label="Roster Value" v={t.rosterValue} /><Stat label="Core (Top 10)" v={t.coreValue} /><Stat label="Picks" v={t.pickValue} />
        <Stat label="25 and Under" v={`${Math.round(t.youthShare * 100)}%`} /><Stat label="30 and Over" v={`${Math.round(t.vetShare * 100)}%`} /><Stat label="Avg Age" v={t.avgAge ?? "-"} />
      </div>
    </div>
  );
}

const Stat = ({ label, v }: { label: string; v: any }) => <div><div className="text-[10px] font-bold text-muted-foreground">{label}</div><div className="tabular-nums font-semibold">{v}</div></div>;

/** The last three weeks' record, "2-1". */
export const formText = (form: string) => (form ? form.replace(/ last \d+$/, "") : "-");

/** The desktop card. `narrow`: a side rail, which has no room for the form and the roster's value. */
export function PowerCard({ leagueId, myFranchiseId, logoOf, onTeam, narrow = false }: TeamLinks & { leagueId: string; myFranchiseId: string | null; narrow?: boolean }) {
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/power`], staleTime: 5 * 60_000 });
  const pad = useFramePad();
  const gap = (move: number | null) => (move == null ? "-" : move === 0 ? <span className="text-muted-foreground">=</span> : <span className={`font-semibold ${move > 0 ? "text-primary" : "text-destructive"}`}>{fmtMove(move)}</span>);
  const cols = [
    { key: "n", label: "#", width: "44px" }, { key: "team", label: "Team" }, { key: "power", label: "Power", align: "r" as const },
    ...(narrow ? [] : [{ key: "form", label: "Last 3", align: "r" as const }]),
    { key: "place", label: "Standing", align: "r" as const }, { key: "gap", label: "Gap", align: "r" as const },
    ...(narrow ? [] : [{ key: "roster", label: "Roster Value", align: "r" as const }]),
  ];
  return (
    <Card>
      <CardHead title="Power Rankings" info={data ? <><span><b>Gap:</b> how many places the power rank runs ahead of the standings ({fmtMove(1).slice(0, 1)}) or behind them ({fmtMove(-1).slice(0, 1)}).</span><span>{data.basis}</span></> : undefined} />
      {isLoading ? <Loading pad={pad} /> : error ? <LoadError pad={pad} error={error} retry={() => refetch()} /> : (
        <DeskTable cols={cols} titleCaseHeads rows={(data?.teams ?? []).map((t: any) => ({
          key: t.franchiseId, className: t.franchiseId === myFranchiseId ? MY_ROW : "",
          cells: {
            n: <RankNum n={t.projected} />, team: <TeamTag id={t.franchiseId} name={t.name} size={28} logoOf={logoOf} onTeam={onTeam} />,
            power: <b className="font-bold">{Number(t.power).toFixed(1)}</b>, form: formText(String(t.form ?? "")), place: t.place != null ? ordinal(t.place) : "-", gap: gap(t.move ?? null), roster: Number(t.rosterValue).toFixed(1),
          },
        }))} />
      )}
    </Card>
  );
}

/** The phone's rankings. */
export function PowerTable({ leagueId, myFranchiseId }: { leagueId: string; myFranchiseId: string | null }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/power`], staleTime: 5 * 60_000 });
  const pad = "px-4";
  if (!data) return null;
  // Oct 5 2026: the last-three form is its own column so the team name wraps instead of clipping it.
  const cols = "24px minmax(0,1fr) 36px 46px 52px 58px";
  return (
    <div>
      <div className={`grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: cols }}>
        <span>#</span><span>Team</span><span className="text-right">Last 3</span><span className="text-right">Power</span><span className="text-right">Now</span><span className="text-right">Window</span>
      </div>
      {data.teams.map((t: any, i: number) => { const w = WINDOW[t.window] ?? WINDOW.retool; const move = t.move ?? 0; return (
        <div key={t.franchiseId} className={`grid items-center border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
          <span className="tabular-nums text-muted-foreground">{t.projected}</span>
          <span className={`min-w-0 leading-tight [overflow-wrap:anywhere] ${t.franchiseId === myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{t.name}</span>
          <span className="text-right tabular-nums text-muted-foreground">{formText(String(t.form ?? ""))}</span>
          <span className="text-right tabular-nums font-bold">{t.power}</span>
          <span className="text-right tabular-nums text-muted-foreground">{t.place != null ? `${t.place}${move ? ` ${fmtMove(move)}` : ""}` : "-"}</span>
          <span className={`text-right text-[11px] font-bold ${w.cls}`}>{w.label}</span>
        </div>
      ); })}
      <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{data.basis}</div>
    </div>
  );
}
