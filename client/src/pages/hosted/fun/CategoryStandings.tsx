/**
 * Category standings (hardening plan 4.4): every team's season total, roto points and rank in every category.
 * One layout everywhere since Oct 5 2026: the Hitting and Pitching band tables the phone has used since Sep 23
 * (option C), with the Totals / Points / Ranks toggle, plus Spread, each category as a line from worst to best with
 * every team placed on it. The desktop's old sideways-scrolling table is gone; the bands fit any width.
 */
import { StandingsSkeleton } from "./Skeletons";
import { useState, type ReactNode } from "react";
import { useUrlParam } from "./tabParam";
import { useQuery } from "@tanstack/react-query";
import { Avatar, FOCUS, LoadError, fmtStat } from "./AppShell";
import { DeskTable, type DeskSort } from "./DesktopShell";
import { MY_ROW, Segmented, useFramePad, useFrameRowPad, useLeagueFrame } from "./leagueFrame";
import { teamInitials } from "./teamInitials";
import { catLabel, orderAllCats } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import { CommishNotes } from "./CommishDecisions";
import { splitCats } from "./CatBoxes";
import { rowKeys } from "./AppShell";
import { isLowerBetter, rotoCategoryRanks, rotoSharedRanks, rotoPointsIn, rotoPointsOver, rotoRankBand, rotoTeamCount } from "@shared/hosted/scoringFormats";
import { fmtInt, fmtRotoPoints, ordinal } from "./numbers";

type D = { matchups: any[]; rows: any[]; fname: (id: string) => string; flogo?: (id: string) => string | null | undefined };
type Mode = "totals" | "points" | "ranks" | "spread";
const MODES: { key: Mode; label: string }[] = [{ key: "totals", label: "Totals" }, { key: "points", label: "Points" }, { key: "ranks", label: "Ranks" }, { key: "spread", label: "Spread" }];

/** The season's category board, one cached read for every card that draws it. */
export const useCategoryStandings = (leagueId: string) => useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/category-standings`], staleTime: 300_000 });

export function CategoryStandings({ leagueId, d, myFranchiseId, playoffTeams, compact = false, onTeam }: { leagueId: string; d: D; myFranchiseId: string | null; playoffTeams: number; compact?: boolean; onTeam?: (id: string) => void }) {
  const q = useCategoryStandings(leagueId);
  const framed = useLeagueFrame() != null && !compact;
  const pad = useFramePad(compact ? "px-4" : "px-6");
  if (q.isLoading) return <StandingsSkeleton pad={pad} rows={d?.rows?.length || 10} />;
  if (q.error) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  const data = q.data;
  if (!data || data.kind !== "roto" || !data.standings?.categories) return null;
  if (framed) return <><CategoryTable standings={data.standings} order={d.rows.map((r: any) => r.franchiseId)} fname={d.fname} flogo={d.flogo} myFranchiseId={myFranchiseId} onTeam={onTeam} /><CommishNotes notes={data.notes} className={`${pad} pb-2`} /></>;
  return <><CategoryStandingsBoard standings={data.standings} order={d.rows.map((r: any) => r.franchiseId)} fname={d.fname} myFranchiseId={myFranchiseId} compact={compact} onTeam={onTeam} /><CommishNotes notes={data.notes} className={`${pad} pb-2`} /></>;
}

/**
 * The board itself from plain props (the synced league look's League tab, Nov 3 2026, hands it a host's season
 * totals ranked by rotoFromValues): the Hitting and Pitching band tables with the Totals / Points / Ranks / Spread
 * toggle. `standings` is the roto board as rotoStandings returns it; `order` the teams in standings order (empty: the
 * board's own points order); `fname` a team's name by id.
 */
export function CategoryStandingsBoard({ standings, order, fname, myFranchiseId, compact = false, onTeam, extraControls, cellText, onCell }: { standings: { categories: Record<string, any[]>; totals?: { franchiseId: string; points: number }[] | null }; order: string[]; fname: (id: string) => string; myFranchiseId: string | null; compact?: boolean; onTeam?: (id: string) => void;
  /** The synced league look: a control row under the Totals / Points / Ranks / Spread tabs (Team Total / Per Player). */
  extraControls?: ReactNode;
  /** The look's text for a cell in place of the board's own (null keeps it); the look prints Per Player totals through it. */
  cellText?: (cat: string, fid: string, mode: Mode) => string | null;
  /** The look: a cell becomes a button that opens the players behind the number. */
  onCell?: (fid: string, cat: string) => void }) {
  const sctx = useLeagueScoring();
  // The phone view toggles between the season totals, the roto points each
  // category pays the team (one point per team for first down to 1, ties split) and the rank itself.
  // L22: the view rides in the link (`?catview=points`), rewritten in place; Totals keeps it bare.
  const [modeParam, setModeParam] = useUrlParam("catview", (v) => v === "points" || v === "ranks" || v === "spread");
  const mode: Mode = (modeParam as Mode | null) ?? "totals";
  const setMode = (m: Mode) => setModeParam(m === "totals" ? null : m, { replace: true });
  // Tap a category label to sort its table by that category, best first; tap again for worst first;
  // a third tap goes back to the table's points order.
  const [sort, setSort] = useState<{ cat: string; dir: "best" | "worst" } | null>(null);
  const tapSort = (c: string) => setSort((cur) => (!cur || cur.cat !== c ? { cat: c, dir: "best" } : cur.dir === "best" ? { cat: c, dir: "worst" } : null));
  // In a League tab side rail (the Category Standings card's Totals view) it takes the frame's padding and leaves its
  // footnotes to the card's "i".
  const framed = useLeagueFrame() != null;
  const pad = useFrameRowPad(compact ? "px-4" : "px-6");
  // The body below reads the board as `data.standings` and names as `d.fname`, as it did when it fetched them.
  const data = { standings };
  const d = { fname };
  const cats: string[] = orderAllCats(Object.keys(data.standings.categories), sctx);
  const totals: { franchiseId: string; points: number }[] = data.standings.totals ?? [];
  // L23: the roto board's ranks, points and team count come from the scoring owner (scoringFormats).
  const rankIn = (framed ? rotoSharedRanks : rotoCategoryRanks)(data.standings.categories, cats);
  const fieldSize = rotoTeamCount(data.standings);
  const teams = order.length ? order : totals.map((t) => t.franchiseId);
  {
    // On the phone the sideways table becomes two band tables, Hitting
    // then Pitching. Each team is a name line with its roto points in those categories, then the nine season totals
    // on a band under it with the labels once in the head (the PhoneRoster recipe, so no name ever truncates). The
    // top three in a category sit on the green tint, the bottom three on navy. Each table sorts by its own points.
    const { hit, pit } = splitCats(cats, sctx);
    const n = teams.length;
    const ptsOf = (fid: string, cs: string[]) => rotoPointsOver(data.standings.categories, fid, cs);
    const pointsOf = (c: string, fid: string) => rotoPointsIn(data.standings.categories, c, fid);
    const note = mode === "points" ? `Points each category pays, ${fieldSize} down to 1` : mode === "ranks" ? "Rank in each category, 1 to " + n : (cs: number) => `Pts = roto points in these ${cs}`;
    const table = (title: string, cs: string[]) => {
      if (!cs.length) return null;
      const grid = { gridTemplateColumns: cs.map(() => "minmax(0,1fr)").join(" ") };
      const byPts = [...teams].map((fid: string) => ({ fid, pts: ptsOf(fid, cs) })).sort((x, y) => y.pts - x.pts || teams.indexOf(x.fid) - teams.indexOf(y.fid));
      const active = sort && cs.includes(sort.cat) ? sort : null;
      const rankOf = (fid: string) => rankIn.get(active!.cat)?.get(fid)?.rank ?? n + 1;
      const rows = active ? [...byPts].sort((x, y) => (active.dir === "best" ? rankOf(x.fid) - rankOf(y.fid) : rankOf(y.fid) - rankOf(x.fid))) : byPts;
      const cell = (c: string, fid: string) => {
        const r = rankIn.get(c)?.get(fid);
        const band = r ? rotoRankBand(r.rank, n) : null;
        const tone = band === "top" ? "bg-primary/10 font-bold text-primary" : band === "bottom" ? `bg-secondary/15 text-secondary ${framed ? "dark:bg-secondary/40 dark:text-[#7FA8E6]" : ""}` : "";
        const text = cellText?.(c, fid, mode) ?? (mode === "points" ? fmtRotoPoints(pointsOf(c, fid)) : mode === "ranks" ? (r ? String(r.rank) : "-") : fmtStat(c, r?.value ?? null));
        if (onCell) return <button key={c} type="button" onClick={(e) => { e.stopPropagation(); onCell(fid, c); }} title={`The players behind ${text}`} className={`rounded px-0 py-0.5 text-center text-[12px] tabular-nums hover:ring-1 hover:ring-border ${FOCUS} ${tone}`}>{text}</button>;
        return <span key={c} className={`rounded px-0 py-0.5 text-center text-[12px] tabular-nums ${tone}`}>{text}</span>;
      };
      return (
        <div>
          <div className={`flex items-baseline justify-between gap-3 ${pad} pb-1 pt-3`}><span className="font-display text-[18px] leading-none">{title}</span>{!framed && <span className="text-right text-[11px] text-muted-foreground">{typeof note === "string" ? note : note(cs.length)}</span>}</div>
          <div className={`grid gap-x-0.5 border-b-2 border-border ${pad} py-1 text-[10px] font-bold text-muted-foreground`} style={grid}>
            {cs.map((c) => {
              const on = active?.cat === c;
              return <button key={c} type="button" onClick={() => tapSort(c)} aria-pressed={on} title={on ? (active!.dir === "best" ? "Best first. Tap for worst first." : "Worst first. Tap to clear.") : `Sort by ${catLabel(c, sctx)}`} className={`rounded py-0.5 text-center ${on ? "bg-secondary text-secondary-foreground" : ""}`}>{catLabel(c, sctx)}{on ? (active!.dir === "best" ? " ▾" : " ▴") : ""}</button>;
            })}
          </div>
          {rows.map(({ fid, pts }, i) => {
            const mine = fid === myFranchiseId;
            return (
              <div key={fid} {...(onTeam ? rowKeys(() => onTeam(fid)) : {})} className={`border-b border-border/70 ${pad} py-1.5 ${onTeam ? "cursor-pointer" : ""} ${mine ? "bg-secondary/[0.07]" : i % 2 ? "bg-card" : ""}`}>{/* My row is a light navy so it does not read as a top-three category */}
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[11px] tabular-nums text-muted-foreground">{i + 1}</span>
                  <span className={`min-w-0 text-[13px] leading-[1.15] [overflow-wrap:anywhere] ${mine ? "font-bold text-primary" : "font-semibold"}`}>{d.fname(fid)}</span>
                  <span className="ml-auto shrink-0 text-[13px] font-bold tabular-nums">{fmtRotoPoints(pts)}</span>
                </div>
                <div className="mt-0.5 grid gap-x-0.5" style={grid}>{cs.map((c) => cell(c, fid))}</div>
              </div>
            );
          })}
        </div>
      );
    };
    const spread = (title: string, cs: string[]) => <CategorySpread title={title} cats={cs} rankIn={rankIn} teams={teams} fname={d.fname} myFranchiseId={myFranchiseId} compact={compact} pad={pad} onTeam={onTeam} />;
    const foot = mode === "spread"
      ? `Each line runs from the worst total in the league (left${compact ? "" : ", number shown"}) to the best (right). Navy is your team with its total above; green dots are the top three. Tap a dot for that team.`
      : mode === "points"
      ? `Each cell is the roto points that category pays the team: ${fieldSize} for first, 1 for last, ties split. The number on the right is the sum.`
      : mode === "ranks"
        ? "Each cell is the team's rank in that category; the number on the right is its roto points in the table."
        : "Season totals under each name; the number on the right is the team's roto points in the table.";
    return (
      <div>
        <div className={`flex gap-1.5 ${pad} pt-2`} role="group" aria-label="Show totals, points, ranks or the spread">
          {MODES.map((m) => <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => setMode(m.key)} className={`rounded-md px-3 py-1 text-[12px] font-bold ${mode === m.key ? "bg-secondary text-secondary-foreground" : "border border-border text-muted-foreground"}`}>{m.label}</button>)}
        </div>
        {extraControls && <div className={`${pad} pt-2`}>{extraControls}</div>}
        {mode === "spread" ? <>{spread("Hitting", hit)}{spread("Pitching", pit)}</> : <>{table("Hitting", hit)}{table("Pitching", pit)}</>}
        {!framed && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{foot}{mode === "spread" ? "" : " Green cells are a top-three category, navy the bottom three. Tap a category to sort by it, best first, then worst first. Each table otherwise sorts by its own roto points."}</div>}
      </div>
    );
  }
}

/**
 * Spread: each category is a line from the worst total (left) to the best (right) with every team placed
 * on it, so the gaps show. Rank 1 is the best whether the category runs high (HR) or low (ERA).
 */
function CategorySpread({ title, cats: cs, rankIn, teams, fname, myFranchiseId, compact = false, pad, onTeam }: { /** null: the caller's own switch names the side */ title: string | null; cats: string[]; rankIn: ReturnType<typeof rotoCategoryRanks>; teams: string[]; fname: (id: string) => string; myFranchiseId: string | null; compact?: boolean; pad: string; onTeam?: (id: string) => void }) {
  const sctx = useLeagueScoring();
  const n = teams.length;
  if (!cs.length) return null;
  return (
    <div>
      {title && <div className={`${pad} pb-1 pt-3 font-display text-[18px] leading-none`}>{title}</div>}
      {cs.map((c) => {
        const m = rankIn.get(c);
        if (!m) return null;
        const entries = teams.map((fid: string) => ({ fid, ...(m.get(fid) ?? { value: null, rank: n }) })).filter((e: any) => e.value != null);
        const best = entries.find((e: any) => e.rank === 1);
        const worst = [...entries].sort((x: any, y: any) => y.rank - x.rank)[0];
        const span = best && worst ? Number(best.value) - Number(worst.value) : 0;
        const at = (v: number) => (span === 0 ? 50 : ((v - Number(worst.value)) / span) * 100);
        const mineE = entries.find((e: any) => e.fid === myFranchiseId);
        return (
          <div key={c} className={`grid items-center gap-3 border-b border-border/70 ${pad} py-2`} style={{ gridTemplateColumns: compact ? "38px minmax(0,1fr)" : "52px 64px minmax(0,1fr) 64px" }}>
            <span className="text-[12px] font-bold">{catLabel(c, sctx)}</span>
            {!compact && <span className="text-right text-[11px] tabular-nums text-muted-foreground">{worst ? fmtStat(c, worst.value) : ""}</span>}
            <div className="relative h-7">
              <div className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 rounded bg-border" />
              {entries.map((e: any) => {
                const mine = e.fid === myFranchiseId;
                return (
                  <button key={e.fid} type="button" data-no-touch-target onClick={onTeam ? () => onTeam(e.fid) : undefined} title={`${fname(e.fid)}: ${fmtStat(c, e.value)} (${e.rank})`} aria-label={`${fname(e.fid)}, ${catLabel(c, sctx)} ${fmtStat(c, e.value)}, rank ${e.rank}`}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background ${mine ? "z-10 h-4 w-4 bg-secondary" : e.rank <= 3 ? "h-3 w-3 bg-primary" : "h-3 w-3 bg-muted-foreground/45"}`}
                    style={{ left: `${at(Number(e.value))}%` }} />
                );
              })}
              {mineE && <span className="pointer-events-none absolute -top-1.5 -translate-x-1/2 whitespace-nowrap text-[10px] font-bold tabular-nums text-secondary" style={{ left: `${compact ? Math.min(92, Math.max(8, at(Number(mineE.value)))) : at(Number(mineE.value))}%` }}>{fmtStat(c, mineE.value)}</span>}
            </div>
            {!compact && <span className="text-[11px] tabular-nums"><b>{best ? fmtStat(c, best.value) : ""}</b></span>}
          </div>
        );
      })}
    </div>
  );
}

/** A cell's shade by the roto points its category pays: green for the most, red for the fewest, none in the middle, where a
 *  tie that splits the field's points lands. */
export function shadeOf(points: number, teams: number): string | undefined {
  const mid = (teams + 1) / 2, over = points - mid;
  if (over === 0 || teams < 2) return undefined;
  const share = Math.min(Math.abs(over) / (mid - 1), 1);
  return over > 0 ? `rgba(63,127,34,${(share * 0.42).toFixed(2)})` : `rgba(180,35,24,${(share * 0.3).toFixed(2)})`;
}

/** A number of a season: whole thousands take their comma. */
export const seasonStat = (c: string, v: number | null) => (v != null && Number.isInteger(v) && v >= 1000 ? fmtInt(v) : fmtStat(c, v));

/**
 * The League tab's Categories view: one table, hitting or pitching, a team to a
 * row under its picture, sorted by the roto points in those categories until a header is pressed (best first, then worst
 * first, then back). Same totals, points, ranks and spread as the board above. `shade` (the Category Standings card,
 * Dec 24 2026): each cell on its shade of green or red, ties sharing a place.
 */
export function CategoryTable({ standings, order, fname, flogo, myFranchiseId, onTeam, shade = false }: { shade?: boolean; standings: { categories: Record<string, any[]>; totals?: { franchiseId: string; points: number }[] | null }; order: string[]; fname: (id: string) => string; flogo?: (id: string) => string | null | undefined; myFranchiseId: string | null; onTeam?: (id: string) => void }) {
  const sctx = useLeagueScoring();
  const pad = useFramePad();
  const [modeParam, setModeParam] = useUrlParam("catview", (v) => v === "points" || v === "ranks" || v === "spread");
  const mode: Mode = (modeParam as Mode | null) ?? "totals";
  const cats = orderAllCats(Object.keys(standings.categories), sctx);
  const { hit, pit } = splitCats(cats, sctx);
  const sides = [{ key: "hit" as const, label: "Hitting", cats: hit }, { key: "pit" as const, label: "Pitching", cats: pit }].filter((x) => x.cats.length > 0);
  const [side, setSide] = useState<"hit" | "pit">("hit");
  const [sort, setSort] = useState<{ cat: string; best: boolean } | null>(null);
  const active = sides.find((x) => x.key === side) ?? sides[0];
  if (!active) return null;
  const cs = active.cats;
  const field = rotoTeamCount(standings);
  const rankIn = (shade ? rotoSharedRanks : rotoCategoryRanks)(standings.categories, cats);
  const teams = order.length ? order : (standings.totals ?? []).map((t) => t.franchiseId);
  const by = sort && cs.includes(sort.cat) ? sort : null;
  const place = (fid: string, c: string) => rankIn.get(c)?.get(fid)?.rank ?? teams.length + 1;
  const rows = teams.map((fid) => ({ fid, pts: rotoPointsOver(standings.categories, fid, cs) })).sort((x, y) => y.pts - x.pts || teams.indexOf(x.fid) - teams.indexOf(y.fid));
  if (by) rows.sort((x, y) => (place(x.fid, by.cat) - place(y.fid, by.cat)) * (by.best ? 1 : -1));
  const press = (key: string) => setSort((cur) => (key === "pts" ? null : cur?.cat !== key ? { cat: key, best: true } : cur.best ? { cat: key, best: false } : null));
  // The arrow says which way the numbers run: a rank, or a category where low is good, runs up from the best.
  const arrow = (): DeskSort => (by ? { key: by.cat, dir: by.best === (mode === "ranks" || (mode === "totals" && isLowerBetter(by.cat, sctx))) ? "asc" : "desc" } : { key: "pts", dir: "desc" });
  const text = (c: string, fid: string) => {
    const at = rankIn.get(c)?.get(fid);
    if (mode === "points") return fmtRotoPoints(rotoPointsIn(standings.categories, c, fid));
    if (mode === "ranks") return at ? (shade ? ordinal(at.rank) : at.rank) : "-";
    return seasonStat(c, at?.value ?? null);
  };
  const cell = (c: string, fid: string) => (shade
    ? <span className="-mx-1.5 -my-[3px] block rounded px-1.5 py-1" style={{ background: rankIn.get(c)?.has(fid) ? shadeOf(rotoPointsIn(standings.categories, c, fid), field) : undefined }}>{text(c, fid)}</span>
    : text(c, fid));
  return (
    <>
      <div className={`flex flex-wrap items-center justify-between gap-2 ${pad} py-2.5`}>
        <Segmented items={sides} active={active.key} onChange={setSide} label="Hitting or Pitching" />
        <Segmented items={MODES} active={mode} onChange={(m) => setModeParam(m === "totals" ? null : m, { replace: true })} label="Totals, points, ranks or the spread" />
      </div>
      {mode === "spread"
        ? <div className="border-t border-border/70"><CategorySpread title={null} cats={cs} rankIn={rankIn} teams={teams} fname={fname} myFranchiseId={myFranchiseId} pad={pad} onTeam={onTeam} /></div>
        : <DeskTable sort={arrow()} onSort={press}
            cols={[{ key: "n", label: "#", noSort: true, width: "44px" }, { key: "team", label: "Team", noSort: true }, { key: "pts", label: "Pts", align: "r" }, ...cs.map((c) => ({ key: c, label: catLabel(c, sctx), align: "r" as const }))]}
            rows={rows.map(({ fid, pts }, i) => ({ key: fid, className: fid === myFranchiseId ? MY_ROW : undefined, cells: {
              n: <span className="font-display text-[20px] leading-none text-primary">{i + 1}</span>,
              team: <button type="button" onClick={() => onTeam?.(fid)} className="flex items-center gap-2.5 text-left font-semibold text-primary"><Avatar text={teamInitials(fname(fid))} src={flogo?.(fid)} size={24} title={fname(fid)} teamId={fid} />{fname(fid)}</button>,
              pts: <b>{fmtRotoPoints(pts)}</b>,
              ...Object.fromEntries(cs.map((c) => [c, cell(c, fid)])),
            } }))} />}
    </>
  );
}
