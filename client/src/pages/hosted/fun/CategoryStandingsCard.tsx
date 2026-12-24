/**
 * The League tab's Category Standings card: All Categories,
 * every team's rank in every category on one screen; Totals, one side at a time with the numbers, points, ranks and the
 * spread; Points, each team's hitting and pitching points as a bar; One Team, where one team places in each category.
 * Every place and point is the roto board's own (shared/hosted/scoringFormats). `narrow` is the side rail.
 */
import { useState, type CSSProperties, type ReactNode } from "react";
import { rotoPointsIn, rotoPointsOver, rotoSharedRanks, rotoTeamCount } from "@shared/hosted/scoringFormats";
import { Avatar, FOCUS, LoadError } from "./AppShell";
import { CategoryStandingsBoard, CategoryTable, seasonStat, shadeOf, useCategoryStandings } from "./CategoryStandings";
import { splitCats } from "./CatBoxes";
import { CommishNotes } from "./CommishDecisions";
import { Card, CardHead } from "./DesktopShell";
import { FRAME_TH, KeyMark, MY_ROW, Segmented, useFramePad, useFrameRowPad, useLeagueFrame } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { fmtRotoPoints, ordinal } from "./numbers";
import { catLabel } from "./rosterRow";
import { StandingsSkeleton } from "./Skeletons";
import { useUrlParam } from "./tabParam";
import { teamInitials } from "./teamInitials";

type View = "all" | "totals" | "points" | "team";
const VIEWS: { key: View; label: string }[] = [{ key: "all", label: "All Categories" }, { key: "totals", label: "Totals" }, { key: "points", label: "Points" }, { key: "team", label: "One Team" }];
const PITCH_BAR = "bg-[#5F7AA3]";

interface Board {
  lines: Record<string, any[]>;
  /** The league's categories in order, by side. */ hit: string[]; pit: string[];
  /** Every team in the order of its points over `cats` (ties keep the standings' order), with those points. */ byPoints: (cats: string[]) => { fid: string; pts: number }[];
  ranks: ReturnType<typeof rotoSharedRanks>;
  /** How many teams the points run over. */ field: number;
  fname: (id: string) => string;
  flogo?: (id: string) => string | null | undefined;
  myFranchiseId: string | null;
  onTeam: (id: string) => void;
  narrow: boolean;
}

function TeamName({ b, fid, picture = 0 }: { b: Board; fid: string; picture?: number }) {
  const name = b.fname(fid);
  return (
    <button type="button" onClick={() => b.onTeam(fid)} data-no-touch-target className={`flex min-w-0 items-center gap-2.5 text-left font-semibold leading-tight text-primary ${FOCUS}`}>
      {picture > 0 && <Avatar text={teamInitials(name)} src={b.flogo?.(fid)} size={picture} title={name} teamId={fid} />}
      <span className="min-w-0 [overflow-wrap:break-word]">{name}</span>
    </button>
  );
}

const MY_TINT: CSSProperties = { backgroundImage: "linear-gradient(hsl(var(--primary) / 0.1), hsl(var(--primary) / 0.1))" };

/** Every team's rank in `cats`, a team to a row. In the main column the team stays put when a league scores more than fit. */
function RankGrid({ b, cats }: { b: Board; cats: string[] }) {
  const sctx = useLeagueScoring();
  const frame = useLeagueFrame() ?? "navy";
  const edge = frame === "navy" ? "pl-5" : "pl-2";
  const navy = frame === "navy";
  const stick = (tone: string) => (navy ? `sticky left-0 z-10 ${tone}` : "");
  const th = `border-b py-2 ${navy ? "text-[11px]" : "text-[10px]"} font-bold ${FRAME_TH[frame]}`;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-[13px]">
        <thead><tr>
          <th scope="col" className={`${stick("")} text-left ${edge} pr-2 ${th}`} style={navy ? { backgroundImage: "linear-gradient(hsl(var(--muted) / 0.6), hsl(var(--muted) / 0.6))", backgroundColor: "hsl(var(--background))" } : undefined}>Team</th>
          <th scope="col" className={`pr-2 text-right ${th}`}>Pts</th>
          {cats.map((c, i) => <th key={c} scope="col" className={`${navy ? "px-[3px]" : "px-px"} text-center ${i === cats.length - 1 ? "pr-2" : ""} ${th}`}>{catLabel(c, sctx)}</th>)}
        </tr></thead>
        <tbody>
          {b.byPoints(cats).map(({ fid, pts }, i) => {
            const mine = fid === b.myFranchiseId;
            return (
              <tr key={fid} className={mine ? MY_ROW : i % 2 ? "bg-card" : ""}>
                <td className={`${stick(i % 2 && !mine ? "bg-card" : "bg-background")} min-w-[104px] border-b border-border/70 py-[7px] ${edge} pr-2`} style={mine && navy ? MY_TINT : undefined}><TeamName b={b} fid={fid} /></td>
                <td className="border-b border-border/70 pr-2 text-right font-bold tabular-nums">{fmtRotoPoints(pts)}</td>
                {cats.map((c, k) => {
                  const at = b.ranks.get(c)?.get(fid);
                  return <td key={c} className={`border-b border-border/70 px-px text-center tabular-nums ${k === cats.length - 1 ? "pr-2" : ""}`}><span title={at ? `${catLabel(c, sctx)}: ${seasonStat(c, at.value)}` : undefined} className="block min-w-[20px] rounded-[3px] py-[5px]" style={{ background: at ? shadeOf(rotoPointsIn(b.lines, c, fid), b.field) : undefined }}>{at?.rank ?? "-"}</span></td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** All Categories: one grid in the main column; in a rail, hitting over pitching. */
function AllCategories({ b }: { b: Board }) {
  if (!b.narrow) return <RankGrid b={b} cats={[...b.hit, ...b.pit]} />;
  const side = (title: string, cats: string[]) => cats.length > 0 && <div><div className="px-2 pb-1 pt-3 font-display text-[18px] leading-none">{title}</div><RankGrid b={b} cats={cats} /></div>;
  return <>{side("Hitting", b.hit)}{side("Pitching", b.pit)}</>;
}

function PointsBars({ b }: { b: Board }) {
  const rowPad = useFrameRowPad();
  const rows = b.byPoints([...b.hit, ...b.pit]);
  const most = rows[0]?.pts || 1;
  return <>{rows.map(({ fid, pts }, i) => (
    <div key={fid} className={`flex items-center gap-3 border-b border-border/70 text-[13px] last:border-b-0 ${rowPad} py-[9px] ${fid === b.myFranchiseId ? MY_ROW : ""}`}>
      <span className="w-5 shrink-0 font-display text-[20px] leading-none text-primary">{i + 1}</span>
      <span className={`shrink-0 ${b.narrow ? "w-[116px]" : "w-[176px]"}`}><TeamName b={b} fid={fid} picture={b.narrow ? 0 : 26} /></span>
      <span className="min-w-0 flex-1"><span className="flex gap-0.5" style={{ width: `${(pts / most) * 100}%` }}>
        {([["Hitting", b.hit, "bg-secondary"], ["Pitching", b.pit, PITCH_BAR]] as const).map(([side, cats, tone]) => {
          const part = rotoPointsOver(b.lines, fid, cats);
          return part > 0 && <span key={side} title={`${side}: ${fmtRotoPoints(part)}`} className={`h-[22px] rounded-[3px] text-center text-[11.5px] font-normal leading-[22px] tabular-nums text-white ${tone}`} style={{ flex: `${part} 1 0`, minWidth: "min-content" }}>{fmtRotoPoints(part)}</span>;
        })}
      </span></span>
      <b className="w-11 shrink-0 text-right tabular-nums">{fmtRotoPoints(pts)}</b>
    </div>
  ))}</>;
}

function OneTeam({ b, fid }: { b: Board; fid: string }) {
  const sctx = useLeagueScoring();
  const pad = useFramePad();
  const places = Array.from({ length: b.field }, (_, i) => i + 1);
  const side = (title: string, cats: string[]) => cats.length > 0 && (
    <div className={`${pad} py-3.5`}>
      <div className="mb-1.5 text-[12px] font-semibold text-secondary dark:text-foreground">{title}, {fmtRotoPoints(rotoPointsOver(b.lines, fid, cats))} Points</div>
      {cats.map((c) => {
        const at = b.ranks.get(c)?.get(fid);
        return (
          <div key={c} className="grid grid-cols-[44px_minmax(0,1fr)_52px_36px] items-center gap-2.5 py-[5px] text-[13px]">
            <b className="[overflow-wrap:anywhere]">{catLabel(c, sctx)}</b>
            <span aria-hidden className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${b.field}, minmax(0, 1fr))` }}>{places.map((n) => <i key={n} className={`h-3 rounded-[2px] ${n === at?.rank ? "bg-primary" : "bg-muted-foreground/20"}`} />)}</span>
            <span className="text-right tabular-nums">{seasonStat(c, at?.value ?? null)}</span>
            <b className="text-right tabular-nums">{at ? ordinal(at.rank) : "-"}</b>
          </div>
        );
      })}
    </div>
  );
  return <div className={b.narrow ? "divide-y divide-border" : "grid grid-cols-2 divide-x divide-border"}>{side("Hitting", b.hit)}{side("Pitching", b.pit)}</div>;
}

/** What the marks of the view on screen mean. */
function Info({ view, field }: { view: View; field: number }) {
  const shades = <><KeyMark style={{ background: "rgba(63,127,34,.42)" }}>High in the League</KeyMark><KeyMark style={{ background: "rgba(180,35,24,.3)" }}>Low in the League</KeyMark></>;
  const points = <span>Pts are roto points: each category pays {field} for first down to 1 for last, and ties split.</span>;
  const lines: Record<View, ReactNode> = {
    all: <><span>Each number is the team's rank in that category.</span>{shades}{points}</>,
    totals: <>{shades}{points}<span>Press a category to sort by it, best first, then worst first.</span><span>Spread runs each category from the worst total on the left to the best on the right. The largest dot is your team and green dots are the top three.</span></>,
    points: <><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-secondary">Hitting Points</KeyMark><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${PITCH_BAR}`}>Pitching Points</KeyMark>{points}</>,
    team: <><span>The green box is the team's place, 1st on the left to {ordinal(field)}.</span>{points}</>,
  };
  return <>{lines[view]}</>;
}

export function CategoryStandingsCard({ leagueId, order, fname, flogo, myFranchiseId, onTeam, narrow = false }: { leagueId: string; /** team ids in standings order */ order: string[]; fname: Board["fname"]; flogo?: Board["flogo"]; myFranchiseId: string | null; onTeam: (id: string) => void; narrow?: boolean }) {
  const sctx = useLeagueScoring();
  const pad = useFramePad();
  const navy = useLeagueFrame() === "navy";
  const q = useCategoryStandings(leagueId);
  // The view rides in the link, as the Totals view's own switch does (`catview`).
  const [param, setParam] = useUrlParam("cats", (v) => VIEWS.some((x) => x.key === v && v !== "all"));
  const view = (param as View | null) ?? "all";
  const [picked, setPicked] = useState<string | null>(null);
  const standings = q.data?.kind === "roto" && q.data.standings?.categories ? q.data.standings : null;
  if (!standings) {
    const body = q.isLoading ? <StandingsSkeleton pad={pad} rows={order.length || 10} /> : q.error ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />
      : <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>No category totals yet.</div>;
    return <Card><CardHead title="Category Standings" />{body}</Card>;
  }
  const lines = standings.categories as Record<string, any[]>;
  const { hit, pit } = splitCats(Object.keys(lines), sctx);
  const teams = order.length ? order : ((standings.totals ?? []) as { franchiseId: string }[]).map((t) => t.franchiseId);
  const b: Board = {
    lines, hit, pit, fname, flogo, myFranchiseId, onTeam, narrow,
    ranks: rotoSharedRanks(lines, [...hit, ...pit]), field: rotoTeamCount(standings),
    byPoints: (cats) => teams.map((fid) => ({ fid, pts: rotoPointsOver(lines, fid, cats) })).sort((x, y) => y.pts - x.pts),
  };
  const shownTeam = [picked, myFranchiseId].find((id) => id && teams.includes(id)) ?? teams[0];
  const picker = view === "team" && shownTeam && (
    <select aria-label="Team" value={shownTeam} onChange={(e) => setPicked(e.target.value)}
      className={`h-[31px] max-w-[190px] rounded-[7px] border px-2 text-[12px] font-semibold ${navy && !narrow ? "border-[#50648A] bg-secondary text-white" : "border-border bg-background"}`}>
      {teams.map((id) => <option key={id} value={id}>{fname(id)}</option>)}
    </select>
  );
  const switches = <>{picker}<Segmented items={VIEWS} active={view} onChange={(v) => setParam(v === "all" ? null : v, { replace: true })} /></>;
  return (
    <Card>
      <CardHead title="Category Standings" info={<Info view={view} field={b.field} />} right={narrow ? undefined : switches} />
      {narrow && <div className={`flex flex-wrap-reverse items-center gap-2 ${pad} py-2.5`}>{switches}</div>}
      {view === "all" && <AllCategories b={b} />}
      {view === "totals" && (narrow
        ? <CategoryStandingsBoard standings={standings} order={teams} fname={fname} myFranchiseId={myFranchiseId} compact onTeam={onTeam} />
        : <CategoryTable shade standings={standings} order={teams} fname={fname} flogo={flogo} myFranchiseId={myFranchiseId} onTeam={onTeam} />)}
      {view === "points" && <PointsBars b={b} />}
      {view === "team" && shownTeam && <OneTeam b={b} fid={shownTeam} />}
      <CommishNotes notes={q.data.notes} className={`${pad} py-2`} />
    </Card>
  );
}
