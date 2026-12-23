/**
 * Matchup preview and recap sheet (dynasty build plan 5.5). Tap a matchup
 * row: before the week it previews records, the season series and the
 * category edges; once scored it recaps the result, the swing categories
 * and each side's top performers.
 */
import { MatchupDetailSkeleton } from "./Skeletons";
import { useQuery } from "@tanstack/react-query";

import { catLabel, orderAllCats, isPitchCat } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { etToday, fmtRecord, ordinal, fmtStat, fmtDay } from "./AppShell";
import { Sheet } from "./Sheet";
import { MatchupDetail } from "./MatchupDetail";
import { initials } from "./MatchupHead";
import { useLiveScores, LiveBadge } from "./useLiveScores";
import { liveInterval } from "./liveScoreKeys";

export function MatchupSheet({ leagueId, matchup, onClose, onTeam, viewerId = null, recLine }: { leagueId: string; matchup: any; onClose: () => void; onTeam?: (id: string) => void; /** the viewer's franchise: listed first, in navy */ viewerId?: string | null; /** "25-22-7 · 6th" for a franchise, from the standings the caller has */ recLine?: (fid: string) => string | null }) {
  const done = matchup.status === "final";
  // A week that has started reads the live recap (SCV acceptance, Sep 3): the running
  // tally, category by category, and each side's stars. Preview is for weeks ahead.
  const today = etToday();
  const started = done || (!!matchup.startsOn && String(matchup.startsOn).slice(0, 10) <= today);
  const { connected } = useLiveScores(leagueId, started && !done);
  const { data, isLoading } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/matchups/${matchup.id}/${started ? "recap" : "preview"}`], refetchInterval: started && !done ? liveInterval(connected, 60_000) : false });
  // One head. The week, a status chip and the dates on the title line; nothing repeats below it.
  const state = done ? "Final" : started ? "Live" : "Preview";
  const title = (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span>Week {matchup.week}</span>
      <span className={`inline-flex h-5 items-center rounded px-1.5 font-sans text-[11px] font-semibold tracking-normal ${started && !done ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{connected && started && !done ? <LiveBadge /> : state}</span>
      {matchup.startsOn && matchup.endsOn && <span className="font-sans text-[11px] font-normal tracking-normal text-muted-foreground">{fmtDay(matchup.startsOn)} to {fmtDay(matchup.endsOn)}</span>}
    </span>
  );
  return (
    <Sheet title={title} onClose={onClose} wide>
      {/* A started week shows the shared detail (score, categories across, box score); a week ahead keeps the preview. */}
      {isLoading || !data ? <div className="-mx-5"><MatchupDetailSkeleton /></div> : started || data.result ? <div className="-mx-5"><MatchupDetail leagueId={leagueId} matchup={matchup} compact onTeam={onTeam} viewerId={viewerId} recLine={recLine} /></div> : <Preview d={data} matchup={matchup} onTeam={onTeam} />}
    </Sheet>
  );
}

const rec = (r: any) => (r ? `${fmtRecord(r)}${r.rank ? ` · ${ordinal(r.rank)}` : ""}` : "");

/**
 * Categories across: one column per category, side A's row over
 * side B's, the leading cell green. Hitting and pitching are two bands so
 * every column has room, in the site's order with the ratio stats last. On a
 * phone the names come off the rows and sit once above the bands, so nine
 * columns fit without a sideways scroll.
 */
export function CatBands({ rows, aName, bName, title, flip = false, sctx: sctxProp, screen = false }: { rows: { cat: string; a: any; b: any; lead: "a" | "b" | null }[]; aName: string; bName: string; title?: string; /** side B is the first row (the viewer, or the leader) */ flip?: boolean; /** the league's scoring context when the payload carries it; else the league shell's */ sctx?: ScoringContext | null; /** the matchup screen: phone rows carry team initials, no hint line; desktop names in team colors */ screen?: boolean }) {
  const shellSctx = useLeagueScoring();
  const sctx = sctxProp ?? shellSctx;
  const byCat = new Map(rows.map((r) => [r.cat, r]));
  const ordered = orderAllCats(rows.map((r) => r.cat), sctx).map((c) => byCat.get(c)!).filter(Boolean);
  const bands = [{ label: "Hitting", cats: ordered.filter((r) => !isPitchCat(r.cat, sctx)) }, { label: "Pitching", cats: ordered.filter((r) => isPitchCat(r.cat, sctx)) }].filter((x) => x.cats.length > 0);
  // The first row's wins tint navy, the second row's green (the two team colors, no red).
  const first: "a" | "b" = flip ? "b" : "a";
  const cell = (r: { cat: string; a: any; b: any; lead: "a" | "b" | null }, side: "a" | "b") => (
    <span key={r.cat} className={`min-w-0 overflow-hidden py-1.5 text-center tabular-nums ${r.lead === side ? (side === first ? "bg-secondary/10 font-bold text-secondary" : "bg-primary/10 font-bold text-primary") : r.lead ? "text-muted-foreground" : ""}`}>{fmtVal(r.cat, side === "a" ? r.a : r.b)}</span>
  );
  const tied = ordered.filter((r) => !r.lead).length;
  // On the phone each block is a small label, the category labels, then a row a
  // team led by a 26px column of the team's initials (first navy, second green); no heading and no hint line.
  const second: "a" | "b" = first === "a" ? "b" : "a";
  const tagOf = (side: "a" | "b") => initials(side === "a" ? aName : bName);
  const screenCell = (r: { cat: string; a: any; b: any; lead: "a" | "b" | null }, side: "a" | "b") => (
    <span key={r.cat} className={`min-w-0 overflow-hidden py-1.5 text-center tabular-nums ${r.lead === side ? (side === first ? "bg-secondary/10 font-extrabold text-secondary" : "bg-primary/10 font-extrabold text-primary") : ""}`}>{fmtVal(r.cat, side === "a" ? r.a : r.b)}</span>
  );
  const screenBand = (label: string, cats: typeof ordered, i: number) => {
    const cols = { gridTemplateColumns: `26px repeat(${cats.length}, minmax(0, 1fr))` };
    const teamRow = (side: "a" | "b") => (
      <div className="grid items-center border-b border-border text-[12px]" style={cols}>
        <span className={`text-[10.5px] font-extrabold ${side === first ? "text-secondary" : "text-primary"}`}>{tagOf(side)}</span>
        {cats.map((r) => screenCell(r, side))}
      </div>
    );
    return (
      <div key={label} className={`px-3 pb-1.5 ${i === 0 ? "pt-2.5" : "pt-1"}`}>
        {bands.length > 1 && <div className="pb-0.5 text-[11px] font-bold text-muted-foreground">{label}</div>}
        <div className="grid border-b-2 border-border text-[10.5px] font-bold text-muted-foreground" style={cols}><span />{cats.map((r) => <span key={r.cat} className="min-w-0 overflow-hidden py-[3px] text-center">{catLabel(r.cat, sctx)}</span>)}</div>
        {teamRow(first)}
        {teamRow(second)}
      </div>
    );
  };
  const band = (label: string, cats: typeof ordered) => {
    const cols = { gridTemplateColumns: `repeat(${cats.length}, minmax(0, 1fr))` };
    const colsNamed = { gridTemplateColumns: `minmax(0, 2.6fr) repeat(${cats.length}, minmax(0, 1fr))` };
    return (
      <div key={label} className="mt-2">
        {bands.length > 1 && <div className="mb-0.5 text-[11px] font-semibold text-muted-foreground">{label}</div>}
        {/* Phone: no name column; the legend above the bands says which row is whose. */}
        <div className="overflow-hidden sm:hidden">
          <div className="grid border-b-2 border-border pb-1 text-[10px] font-bold text-muted-foreground" style={cols}>{cats.map((r) => <span key={r.cat} className="min-w-0 overflow-hidden text-center">{catLabel(r.cat, sctx)}</span>)}</div>
          <div className="grid border-b border-border/70 text-[12px]" style={cols}>{cats.map((r) => cell(r, first))}</div>
          <div className="grid border-b border-border/70 text-[12px]" style={cols}>{cats.map((r) => cell(r, first === "a" ? "b" : "a"))}</div>
        </div>
        <div className="hidden sm:block">
          <div className="grid border-b-2 border-border pb-1 text-[10px] font-bold text-muted-foreground" style={colsNamed}><span /> {cats.map((r) => <span key={r.cat} className="text-center">{catLabel(r.cat, sctx)}</span>)}</div>
          <div className="grid items-center border-b border-border/70 text-[13px]" style={colsNamed}><span className={`pr-2 font-semibold leading-tight [overflow-wrap:anywhere] ${screen ? "font-bold text-secondary" : ""}`}>{aName}</span>{cats.map((r) => cell(r, "a"))}</div>
          <div className="grid items-center border-b border-border/70 text-[13px]" style={colsNamed}><span className={`pr-2 leading-tight [overflow-wrap:anywhere] ${screen ? "font-bold text-primary" : ""}`}>{bName}</span>{cats.map((r) => cell(r, "b"))}</div>
        </div>
      </div>
    );
  };
  if (screen) {
    return (
      <>
        <div className="sm:hidden">{bands.map((x, i) => screenBand(x.label, x.cats, i))}</div>
        <div className="mt-3 hidden px-6 sm:block">{bands.map((x) => band(x.label, x.cats))}</div>
      </>
    );
  }
  return (
    <div className="mt-3">
      {title && <div className="mb-1 text-[11px] font-bold text-muted-foreground">{title}</div>}
      {bands.map((x) => band(x.label, x.cats))}
      <div className="pt-1.5 text-[11px] text-muted-foreground sm:hidden">The winner of each category is tinted in that team's color.{tied ? ` ${tied} tied.` : ""}</div>
    </div>
  );
}

function Preview({ d, matchup, onTeam }: { d: any; matchup?: any; onTeam?: (id: string) => void }) {
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <div className="min-w-0"><div className="font-display text-[22px] leading-none [overflow-wrap:anywhere]">{onTeam && matchup?.franchiseA ? <button type="button" className="text-left" onClick={() => onTeam(matchup.franchiseA)}>{d.a.name}</button> : d.a.name}</div><div className="text-[12px] text-muted-foreground">{rec(d.a.record)}</div></div>
        <div className="text-[11px] font-bold text-muted-foreground">vs</div>
        <div className="min-w-0 text-right"><div className="font-display text-[22px] leading-none [overflow-wrap:anywhere]">{onTeam && matchup?.franchiseB ? <button type="button" className="text-left" onClick={() => onTeam(matchup.franchiseB)}>{d.b?.name ?? "Bye"}</button> : (d.b?.name ?? "Bye")}</div><div className="text-[12px] text-muted-foreground">{rec(d.b?.record)}</div></div>
      </div>
      <div className="mt-3 text-[13px]">{d.line}</div>
      {d.edges?.length > 0 && <CatBands title="Season Edges by Category" aName={d.a.name} bName={d.b?.name ?? "Bye"} rows={d.edges.map((e: any) => ({ cat: e.cat, a: e.a, b: e.b, lead: e.favored === "a" || e.favored === "b" ? e.favored : null }))} />}
    </div>
  );
}

const fmtVal = fmtStat;
