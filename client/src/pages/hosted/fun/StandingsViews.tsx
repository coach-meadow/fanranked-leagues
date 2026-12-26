/**
 * The Standings card's own views in the leagues with no weekly matchup. Roto opens on a clean table,
 * with each category's points, hitting beside pitching and the last four weeks a click away, and My Categories under it.
 * Season points has its table and the race behind the leader, and Points by Week under it. The weeks come from the
 * standings kept each night (shared/hosted/rankTrend.ts): a league with none kept has no view, column or card that needs
 * them. Every roto point from the category board's owner.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { pointsBehind, RANK_TREND_MIN_DAYS, weekRace, type StandingsTrend, type WeekRace } from "@shared/hosted/rankTrend";
import { rotoPointsIn, rotoPointsOver, rotoRankBand, rotoSharedRanks, rotoTeamCount } from "@shared/hosted/scoringFormats";
import { FOCUS, fmtPts, LoadError } from "./AppShell";
import { splitCats } from "./CatBoxes";
import { seasonStat, useCategoryStandings } from "./CategoryStandings";
import { Card, CardHead, DeskTable, type Col, type DeskSort } from "./DesktopShell";
import { KeyMark, MY_ROW, Segmented } from "./leagueFrame";
import type { LeagueStandingsProps } from "./LeagueStandingsCard";
import { useLeagueScoring } from "./leagueScoring";
import { evenStatWidth } from "./leagueStats";
import { TeamMark } from "./leagueTeamParts";
import { DOWN, fmtInt, fmtRotoPoints, ordinal, UP } from "./numbers";
import { catLabel, orderAllCats } from "./rosterRow";
import { StandingsSkeleton } from "./Skeletons";
import { useUrlParam } from "./tabParam";
import { RankNum } from "./teamRows";

type Props = Pick<LeagueStandingsProps, "d" | "myFranchiseId" | "ta" | "onTeam"> & { leagueId: string };
const NAVY = "#1C3155", GREEN = "var(--brand-ink)", TRACK = "#E7EBF1", OTHERS = "#B4BECB";
const WEEKS = ["#1C3155", "#46608C", "#7F93B5"];

function useWeekRace(leagueId: string): { race: WeekRace; ready: boolean; loading: boolean } {
  const q = useQuery<StandingsTrend>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/trend`] });
  const race = weekRace(q.data);
  return { race, ready: race.dates.length >= RANK_TREND_MIN_DAYS, loading: q.isLoading };
}

const Switcher = <T extends string>({ items, active, onChange }: { items: { key: T; label: string }[]; active: T; onChange: (k: T) => void }) => (
  <div className="border-b border-border px-5 py-2.5"><Segmented items={items} active={active} onChange={onChange} label="Standings view" /></div>
);
const Note = ({ children }: { children: ReactNode }) => <p className="px-5 py-3.5 text-[13px] text-muted-foreground">{children}</p>;
const Moved = ({ n }: { n: number | null | undefined }) => (n ? <b className={n > 0 ? "text-primary" : "text-[#B42318] dark:text-red-400"}>{n > 0 ? UP : DOWN} {Math.abs(n)}</b> : <span className="font-normal text-muted-foreground">-</span>);
/** A table's number columns, all one width; the last also holds the card's side padding. */
const evenCols = (cols: { key: string; label: string }[]): Col[] => { const w = cols.length > 6 ? 78 : 84; return cols.map((c, i) => ({ ...c, align: "r", width: `${i === cols.length - 1 ? w + 10 : w}px` })); };
const right = (key: string, label: string) => ({ key, label });

/** One bar made of parts, each `n` of the longest bar's `top`. A part too short for its number leaves it off. */
function PartBar({ parts, top, words }: { parts: { n: number; color: string; text: string }[]; top: number; words: string }) {
  return (
    <span role="img" aria-label={words} title={words} className="flex h-[22px] w-full overflow-hidden rounded" style={{ background: TRACK }}>
      {parts.map((p, i) => <i key={i} className="flex h-full items-center justify-center overflow-hidden not-italic text-[12px] font-semibold tabular-nums text-white" style={{ width: `${(100 * Math.max(0, p.n)) / top}%`, background: p.color }}>{p.n / top > 0.06 ? p.text : ""}</i>)}
    </span>
  );
}

// ── Roto ────────────────────────────────────────────────────────────────────

type RotoView = "table" | "cats" | "sides" | "weeks";
const ROTO_VIEWS: { key: RotoView; label: string }[] = [{ key: "table", label: "Table" }, { key: "cats", label: "By Category" }, { key: "sides", label: "Hitting and Pitching" }, { key: "weeks", label: "Last Four Weeks" }];

/** The league's category board in standings order, or null until it lands. */
function useRotoBoard({ leagueId, d }: Pick<Props, "leagueId" | "d">) {
  const sctx = useLeagueScoring();
  const q = useCategoryStandings(leagueId);
  const st = q.data?.kind === "roto" && q.data.standings?.categories ? q.data.standings : null;
  if (!st) return { q, board: null };
  const lines: Record<string, any[]> = st.categories;
  const cats = orderAllCats(Object.keys(lines), sctx);
  return { q, board: { lines, cats, ...splitCats(cats, sctx), ranks: rotoSharedRanks(lines, cats), field: rotoTeamCount(st), sctx, order: d.rows.map((r: any) => r.franchiseId as string) as string[] } };
}

export function RotoStandings({ leagueId, d, myFranchiseId, ta, onTeam }: Props) {
  const [param, setParam] = useUrlParam("standview", (v) => ROTO_VIEWS.some((x) => x.key === v && v !== "table"));
  const setView = (v: RotoView) => setParam(v === "table" ? null : v, { replace: true });
  const { q, board } = useRotoBoard({ leagueId, d });
  const { race, ready, loading } = useWeekRace(leagueId);
  // The last four weeks only where the nightly standings hold them; a link to them opens the table instead.
  const view = param === "weeks" && !ready && !loading ? "table" : (param as RotoView | null) ?? "table";
  const pointsOf = (r: any) => Number(r.points ?? 0);
  const team = (fid: string, size = 30) => <TeamMark id={fid} name={d.fname(fid)} logo={d.flogo(fid)} size={size} onTeam={onTeam} />;
  const mine = (fid: string) => (fid === myFranchiseId ? MY_ROW : undefined);
  const waiver = ta.waiverLabel ? [right("wv", ta.waiverLabel)] : [];
  const wait = q.isLoading ? <StandingsSkeleton pad="px-5" rows={d.rows.length || 10} /> : q.error ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} /> : <Note>Category points fill in once the season's games count.</Note>;
  const side = (fid: string, cs: string[]) => rotoPointsOver(board!.lines, fid, cs);
  return (
    <>
      <Switcher items={ROTO_VIEWS.filter((v) => v.key !== "weeks" || ready)} active={view} onChange={setView} />
      {view === "table" && (
        <DeskTable cols={[{ key: "n", label: "#", width: "48px" }, { key: "team", label: "Team" }, ...evenCols([right("pts", "Points"), ...(board ? [right("hit", "Hitting"), right("pit", "Pitching")] : []), ...(ready ? [right("week", "This Week")] : []), right("moves", "Moves"), ...waiver])]}
          rows={d.rows.map((r: any, i: number) => { const fid = r.franchiseId; return { key: fid, className: mine(fid), cells: {
            n: <RankNum n={i + 1} />, team: team(fid), pts: <b>{fmtPts(pointsOf(r))}{r.adjusted ? "*" : ""}</b>,
            hit: board ? fmtRotoPoints(side(fid, board.hit)) : "", pit: board ? fmtRotoPoints(side(fid, board.pit)) : "",
            week: <Moved n={race.moved[fid]} />, moves: ta.moves(fid), wv: ta.waiverText(fid),
          } }; })} />
      )}
      {view === "cats" && (board ? <ByCategory board={board} rows={d.rows} myFranchiseId={myFranchiseId} team={(fid) => team(fid, 28)} ta={ta} /> : wait)}
      {view === "sides" && (board ? d.rows.map((r: any, i: number) => {
        const fid = r.franchiseId, h = side(fid, board.hit), p = side(fid, board.pit);
        // A little track past the leader's bar, so his reads as a total and not as full.
        const top = Math.max(1, ...d.rows.map(pointsOf)) * 1.06;
        return (
          <div key={fid} className={`flex items-center gap-2.5 border-b border-border/70 px-5 py-[9px] text-[13px] last:border-b-0 ${fid === myFranchiseId ? MY_ROW : i % 2 ? "bg-card" : ""}`}>
            <span className="w-6 shrink-0"><RankNum n={i + 1} /></span>
            <span className="w-[176px] shrink-0">{team(fid, 28)}</span>
            <span className="min-w-0 flex-1"><PartBar top={top} words={`Hitting ${fmtRotoPoints(h)}, pitching ${fmtRotoPoints(p)}`} parts={[{ n: h, color: NAVY, text: fmtRotoPoints(h) }, { n: p, color: GREEN, text: fmtRotoPoints(p) }]} /></span>
            <b className="w-11 shrink-0 text-right text-[15px] tabular-nums">{fmtPts(pointsOf(r))}</b>
            {ta.waiverLabel && <span className="w-12 shrink-0 text-right text-[12px] font-normal tabular-nums text-muted-foreground">{ta.waiverText(fid)}</span>}
          </div>
        );
      }) : wait)}
      {view === "weeks" && (!ready ? <StandingsSkeleton pad="px-5" rows={8} />
        : <LineRace label="Points" dates={race.dates} teams={d.rows.map((r: any) => ({ id: r.franchiseId, name: d.fname(r.franchiseId), values: race.totals[r.franchiseId] ?? [] }))} me={myFranchiseId} fmt={fmtRotoPoints} />)}
    </>
  );
}

function ByCategory({ board, rows, myFranchiseId, team, ta }: { board: NonNullable<ReturnType<typeof useRotoBoard>["board"]>; rows: any[]; myFranchiseId: string | null; team: (fid: string) => ReactNode; ta: Props["ta"] }) {
  const { cats, lines, ranks, field, sctx } = board;
  const [sort, setSort] = useState<DeskSort>({ key: "pts", dir: "desc" });
  const onSort = (key: string) => setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" }));
  const value = (r: any) => (sort.key === "pts" ? Number(r.points ?? 0) : rotoPointsIn(lines, sort.key, r.franchiseId));
  const place = new Map(rows.map((r, i) => [r.franchiseId, i + 1]));
  const sorted = [...rows].sort((a, b) => (sort.dir === "desc" ? value(b) - value(a) : value(a) - value(b)) || place.get(a.franchiseId)! - place.get(b.franchiseId)!);
  const text = (fid: string) => cats.map((c) => fmtRotoPoints(rotoPointsIn(lines, c, fid)));
  const w = evenStatWidth(cats.map((c) => catLabel(c, sctx)), rows.map((r) => text(r.franchiseId)), { pad: 10, min: 38, headPx: 12 });
  const head = (key: string, label: string, cls = "", width?: number) => <th key={key} style={width ? { width } : undefined} aria-sort={sort.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined} className={`whitespace-nowrap border-b border-border py-2 text-right text-[12px] font-bold ${cls}`}><button type="button" onClick={() => onSort(key)} className={`font-bold ${FOCUS} ${sort.key === key ? "text-foreground" : ""}`}>{label}{sort.key === key ? <span className="text-[11px]">{sort.dir === "asc" ? "▴" : "▾"}</span> : null}</button></th>;
  // Moves and FAAB are on the Table view too, so they give way where the card is too narrow for every category.
  const extra = "hidden @4xl:table-cell";
  const plain = "whitespace-nowrap border-b border-border py-2 text-[12px] font-bold";
  const td = "border-b border-border/70 py-2 text-right tabular-nums";
  return (
    <div className="overflow-x-auto @container">
      <table className="w-full border-collapse text-[13px]">
        <thead><tr className="bg-muted/60 text-muted-foreground">
          <th className={`${plain} w-[42px] pl-5 text-left`}>#</th><th className={`${plain} text-left`}>Team</th>{head("pts", "Points", "w-[62px] pr-1.5")}
          {cats.map((c, i) => head(c, catLabel(c, sctx), i === cats.length - 1 ? "pr-4 @4xl:pr-1.5" : "pr-1.5", i === cats.length - 1 ? w + 10 : w))}
          <th className={`${plain} ${extra} w-[64px] pr-1.5 text-right`}>Moves</th>{ta.waiverLabel && <th className={`${plain} ${extra} w-[76px] pr-5 text-right`}>{ta.waiverLabel}</th>}
        </tr></thead>
        <tbody>
          {sorted.map((r, i) => {
            const fid = r.franchiseId, cells = text(fid);
            return (
              <tr key={fid} className={`${i % 2 ? "bg-card" : ""} ${fid === myFranchiseId ? MY_ROW : ""}`}>
                <td className={`${td} pl-5 !text-left`}><RankNum n={place.get(fid)} /></td>
                <td className={`${td} !text-left`}>{team(fid)}</td>
                <td className={`${td} pr-1.5`}><b>{fmtPts(Number(r.points ?? 0))}</b></td>
                {cats.map((c, k) => { const at = ranks.get(c)?.get(fid)?.rank; const top = at != null && rotoRankBand(at, field) === "top"; return <td key={c} className={`${td} ${k === cats.length - 1 ? "pr-4 @4xl:pr-1.5" : "pr-1.5"} ${top ? "font-bold text-primary" : ""}`}>{cells[k]}</td>; })}
                <td className={`${td} ${extra} pr-1.5`}>{ta.moves(fid)}</td>{ta.waiverLabel && <td className={`${td} ${extra} pr-5`}>{ta.waiverText(fid)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** My Categories: every team as a dot on each category's line, the best at the right, the viewer's larger and green. */
export function MyCategoriesCard({ leagueId, d, myFranchiseId }: Pick<Props, "leagueId" | "d"> & { myFranchiseId: string }) {
  const { board } = useRotoBoard({ leagueId, d });
  if (!board || !board.cats.length) return null;
  const { lines, ranks, sctx, hit, pit } = board;
  const row = (c: string) => {
    const at = ranks.get(c)!;
    const all = (lines[c] ?? []).filter((l) => l.value != null).map((l) => ({ fid: l.franchiseId as string, value: Number(l.value), points: Number(l.points) }));
    const me = at.get(myFranchiseId);
    if (!all.length) return null;
    // The most roto points is the best total, whichever way the category runs.
    const best = all.reduce((a, b) => (b.points > a.points ? b : a)).value, worst = all.reduce((a, b) => (b.points < a.points ? b : a)).value;
    const x = (v: number) => 4 + 92 * (best === worst ? 0.5 : (v - worst) / (best - worst));
    const words = (l: { fid: string; value: number }) => `${d.fname(l.fid)} ${seasonStat(c, l.value)}`;
    return (
      <div key={c} className="flex items-center gap-2.5 border-b border-border/70 px-5 py-[9px] text-[13px] last:border-b-0">
        <b className="w-12 shrink-0">{catLabel(c, sctx)}</b>
        <span className="relative block h-[26px] min-w-0 flex-1">
          <i aria-hidden className="absolute left-[4%] right-[4%] top-3 h-0.5 bg-border" />
          {all.map((l) => { const mine = l.fid === myFranchiseId; return <i key={l.fid} role="img" aria-label={words(l)} title={words(l)} className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${mine ? "z-10 h-[18px] w-[18px] border-2 border-background" : "h-3.5 w-3.5"}`} style={{ left: `${x(l.value)}%`, top: 13, background: mine ? GREEN : OTHERS }} />; })}
        </span>
        <b className="w-12 shrink-0 text-right tabular-nums">{seasonStat(c, me?.value ?? null)}</b>
        <span className="w-8 shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{me ? ordinal(me.rank) : "-"}</span>
      </div>
    );
  };
  return (
    <Card>
      <CardHead title="My Categories" info={<><KeyMark className="h-3 w-3 rounded-full" style={{ background: GREEN }}>You</KeyMark><KeyMark className="h-3 w-3 rounded-full" style={{ background: OTHERS }}>Every other team. Hover a dot for its name.</KeyMark><span>The best total in each category is on the right.</span></>} right={<span className="text-[12px] text-muted-foreground">{d.fname(myFranchiseId)}</span>} />
      <div className="grid lg:grid-cols-2">
        {[hit, pit].filter((cs) => cs.length).map((cs, i) => <div key={i} className={i ? "border-t border-border lg:border-l lg:border-t-0" : ""}>{cs.map(row)}</div>)}
      </div>
    </Card>
  );
}

// ── Season points ───────────────────────────────────────────────────────────

type PointsView = "table" | "chart";
export function PointsStandings({ leagueId, d, myFranchiseId, ta, bench, onTeam }: Props & Pick<LeagueStandingsProps, "bench">) {
  const [param, setParam] = useUrlParam("standview", (v) => v === "chart");
  const { race, ready, loading } = useWeekRace(leagueId);
  const view: PointsView = param === "chart" && (ready || loading) ? "chart" : "table";
  const behind = pointsBehind(d.rows.map((r: any) => Number(r.points ?? 0)));
  // No column of zeros where nobody's best lineup is on record.
  const benched = bench.ready && d.rows.some((r: any) => Number(bench.map.get(r.franchiseId)?.optimal ?? 0) > 0);
  return (
    <>
      {ready && <Switcher<PointsView> items={[{ key: "table", label: "Table" }, { key: "chart", label: "Chart" }]} active={view} onChange={(v) => setParam(v === "table" ? null : v, { replace: true })} />}
      {view === "table" ? (
        <DeskTable cols={[{ key: "n", label: "#", width: "48px" }, { key: "team", label: "Team" }, ...evenCols([right("pts", "Points"), right("behind", "Behind"), ...(ready ? [right("last", "Last Week")] : []), ...(benched ? [right("opt", "Optimal"), right("bench", "Bench Pts")] : []), right("moves", "Moves"), ...(ta.waiverLabel ? [right("wv", ta.waiverLabel)] : [])])]}
          rows={d.rows.map((r: any, i: number) => { const fid = r.franchiseId, pts = Number(r.points ?? 0), extra = bench.map.get(fid), last = race.weeks[fid]?.at(-1); return { key: fid, className: fid === myFranchiseId ? MY_ROW : undefined, cells: {
            n: <RankNum n={i + 1} />, team: <TeamMark id={fid} name={d.fname(fid)} logo={d.flogo(fid)} size={30} onTeam={onTeam} />,
            pts: <b>{fmtPts(pts)}{r.adjusted ? "*" : ""}</b>, behind: behind[i] > 0 ? fmtPts(behind[i]) : "-", last: last == null ? "-" : fmtPts(last),
            opt: fmtPts(Number(extra?.optimal ?? 0)), bench: fmtPts(Number(extra?.bench ?? 0)), moves: ta.moves(fid), wv: ta.waiverText(fid),
          } }; })} />
      ) : !ready ? <StandingsSkeleton pad="px-5" rows={8} />
        : <LineRace label="Points behind the leader" dates={race.dates} teams={d.rows.map((r: any) => ({ id: r.franchiseId, name: d.fname(r.franchiseId), values: race.behind[r.franchiseId] ?? [] }))} me={myFranchiseId} fmt={(n) => (n === 0 ? "First" : fmtInt(Math.round(n)))} />}
    </>
  );
}

/** Points by Week: one bar a team made of its last three weeks, the most first. Nothing until a week is on record. */
export function WeekPointsCard({ leagueId, d, myFranchiseId, onTeam }: Pick<Props, "leagueId" | "d" | "myFranchiseId" | "onTeam">) {
  const { race, ready } = useWeekRace(leagueId);
  if (!ready) return null;
  const rows = d.rows.map((r: any) => ({ fid: r.franchiseId as string, total: race.added[r.franchiseId] ?? 0 })).sort((a: any, b: any) => b.total - a.total);
  const top = Math.max(1, rows[0]?.total ?? 0);
  const names = race.dates.slice(1).map((day) => `Week to ${fmtIsoMonthDay(day)}`);
  return (
    <Card>
      <CardHead title="Points by Week" info={<>{names.map((n, i) => <KeyMark key={n} style={{ background: WEEKS[i] }}>{n}</KeyMark>)}</>} />
      {rows.map(({ fid, total }: { fid: string; total: number }, i: number) => (
        <div key={fid} className={`flex items-center gap-2.5 border-b border-border/70 px-5 py-[9px] text-[13px] last:border-b-0 ${fid === myFranchiseId ? MY_ROW : i % 2 ? "bg-card" : ""}`}>
          <span className="w-6 shrink-0"><RankNum n={i + 1} /></span>
          <button type="button" data-no-touch-target onClick={() => onTeam(fid)} className={`w-[150px] shrink-0 text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere] hover:underline ${FOCUS}`}>{d.fname(fid)}</button>
          <span className="min-w-0 flex-1"><PartBar top={top} words={(race.weeks[fid] ?? []).map((v, k) => `${names[k]} ${v == null ? "-" : fmtPts(v)}`).join(", ")} parts={(race.weeks[fid] ?? []).map((v, k) => ({ n: v ?? 0, color: WEEKS[k], text: fmtInt(Math.round(v ?? 0)) }))} /></span>
          <b className="w-16 shrink-0 text-right tabular-nums">{fmtPts(total)}</b>
        </div>
      ))}
    </Card>
  );
}

// ── The line chart ──────────────────────────────────────────────────────────

/** Round numbers for the scale: four or five lines that hold every value. */
export function gridLines(lo: number, hi: number): number[] {
  const raw = Math.max(1, hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(v === 0 ? 0 : v);
  return out;
}

const H = 380, LEFT = 60, NAMES = 190, GAP = 17;
/** Every team's line by week, the followed team in green with its numbers; a click on a line or a name follows it. */
function LineRace({ teams, dates, me, fmt, label }: { teams: { id: string; name: string; values: (number | null)[] }[]; dates: string[]; me: string | null; fmt: (n: number) => string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(1130);
  // Drawn at the card's own width, so the type keeps its size in a narrow column.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { if (el.clientWidth > 0) setW(el.clientWidth); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const shown = teams.filter((t) => t.values.some((v) => v != null));
  const [picked, setPicked] = useState<string | null>(null);
  const on = picked ?? (shown.some((t) => t.id === me) ? me : shown[0]?.id ?? null);
  const all = shown.flatMap((t) => t.values.filter((v): v is number => v != null));
  const lines = gridLines(Math.min(...all), Math.max(...all));
  const lo = Math.min(lines[0], ...all), hi = Math.max(lines[lines.length - 1], ...all);
  const x = (i: number) => LEFT + 30 + ((w - LEFT - NAMES - 30) * i) / Math.max(1, dates.length - 1);
  const y = (v: number) => 24 + (H - 60) * (1 - (v - lo) / Math.max(1e-9, hi - lo));
  const last = (t: { values: (number | null)[] }) => [...t.values].reverse().find((v): v is number => v != null)!;
  // Names keep a line's height apart, as near their own line's end as that allows.
  const ends = shown.map((t) => ({ t, y: y(last(t)) })).sort((a, b) => a.y - b.y);
  for (let q = 0; q < 80; q++) for (let j = 1; j < ends.length; j++) { const d = GAP - (ends[j].y - ends[j - 1].y); if (d > 0) { ends[j].y += d / 2; ends[j - 1].y -= d / 2; } }
  const over = Math.max(0, (ends[ends.length - 1]?.y ?? 0) - (H - 10)) || Math.min(0, (ends[0]?.y ?? 12) - 12);
  const pick = (id: string) => ({ onClick: () => setPicked(id), className: "cursor-pointer" });
  return (
    <div className="px-5 py-3.5"><div ref={box}>
      <svg width="100%" height={H} viewBox={`0 0 ${w} ${H}`} role="group" aria-label={`${label} at the end of each week`} className="block text-[12px]">
        {lines.map((g) => <g key={g}><line x1={LEFT} x2={w - NAMES} y1={y(g)} y2={y(g)} className="stroke-border/70" /><text x={LEFT - 8} y={y(g) + 4} textAnchor="end" className="fill-muted-foreground">{fmt(g)}</text></g>)}
        {dates.map((day, i) => <text key={day} x={x(i)} y={H - 4} textAnchor="middle" className="fill-muted-foreground">{fmtIsoMonthDay(day)}</text>)}
        {[...shown].sort((a, b) => Number(a.id === on) - Number(b.id === on)).map((t) => {
          const hot = t.id === on, color = hot ? GREEN : OTHERS;
          const pts = t.values.flatMap((v, i) => (v == null ? [] : [{ v, i }]));
          const path = pts.map((p) => `${x(p.i)},${y(p.v)}`).join(" ");
          return (
            <g key={t.id} {...pick(t.id)}>
              <title>{t.name}</title>
              <polyline points={path} fill="none" stroke="transparent" strokeWidth={14} />
              <polyline points={path} fill="none" stroke={color} strokeWidth={hot ? 3 : 1.75} />
              {pts.map((p) => <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={hot ? 6 : 4} fill={color} strokeWidth={2} className="stroke-background" />)}
              {hot && pts.slice(0, -1).map((p) => <text key={p.i} x={x(p.i)} y={y(p.v) - 11} textAnchor="middle" strokeWidth={4} paintOrder="stroke" className="fill-foreground stroke-background font-bold">{fmt(p.v)}</text>)}
            </g>
          );
        })}
        {ends.map(({ t, y: at }) => (
          <g key={t.id} role="button" tabIndex={0} aria-pressed={t.id === on} aria-label={`Follow ${t.name}`} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPicked(t.id); } }} {...pick(t.id)}>
            <text x={w - NAMES + 14} y={at - over + 4} className={t.id === on ? "fill-foreground font-bold" : "fill-muted-foreground"}>{t.name}{t.id === on ? `, ${fmt(last(t))}` : ""}</text>
          </g>
        ))}
      </svg>
    </div></div>
  );
}
