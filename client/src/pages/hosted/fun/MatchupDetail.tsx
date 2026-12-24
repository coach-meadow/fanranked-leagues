/**
 * The matchup detail: the score
 * with both names and one big number a side, the categories across in two
 * bands, then the box score, every active player on both rosters with the
 * week's line. Desktop shows the two teams side by side under the list; the
 * phone shows one team at a time behind a toggle, each player as the
 * two-line row the roster uses.
 */
import { MatchupDetailSkeleton } from "./Skeletons";
import { useMemo, useState, type ReactNode } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { derivedStat, scoringContext, type ScoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import { PlayerName } from "./PlayerCard";
import { catLabel, isPitchCat, bandTemplate, catDayLine } from "./rosterRow";
import { catsAfterLead } from "@shared/hosted/categoryOrder";
import { CatBands } from "./MatchupSheet";
import { MatchupExtras } from "./ScoringExtras";
import { etToday, fmtStat, fmtIp, Segmented, Avatar, posList, HIT } from "./AppShell";

import { TeamBadge } from "@/components/ui/team-badge";
import { useLiveScores, LiveBadge } from "./useLiveScores";
import { liveInterval } from "./liveScoreKeys";
import { MatchupHead, MatchupHeadDesk } from "./MatchupHead";
import { sideOutcome } from "@shared/hosted/bracket";
import { PointsMatchup, useMatchupDay, ControlLine, LineupRows, SubBar, DayWait, dayCells, type PointsWeekNav } from "./PointsMatchup";
import { dayCategoryRows, dayGamesLine } from "@shared/hosted/teamDayTotals";
import { finalStatusLabel } from "@shared/hosted/commishOverrides";
import { teamInitials } from "./teamInitials";

export function useMatchupRecap(leagueId: string, matchup: any) {
  const done = matchup.status === "final";
  const today = etToday();
  const started = done || (!!matchup.startsOn && String(matchup.startsOn).slice(0, 10) <= today);
  // Rotisserie and season-points leagues have no matchup; the snapshot passes a placeholder id and nothing is fetched.
  // Live scoring push: the stream refetches the recap when the ledger moves; polling drops to a fallback.
  const { connected } = useLiveScores(leagueId, !!matchup.id && matchup.id !== "none" && started && !done);
  // Speed pass: stepping weeks or picking another matchup keeps the last one on screen until the next lands.
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/matchups/${matchup.id}/${started ? "recap" : "preview"}`], placeholderData: keepPreviousData, enabled: !!matchup.id && matchup.id !== "none", refetchInterval: started && !done ? liveInterval(connected, 60_000) : false });
  return { ...q, started, done, connected };
}

// bigScore lives in ./leagueHooks so the league shells can load this module by tab.
import { bigScore } from "./leagueHooks";
export { bigScore };

export function ScoreHead({ d, week, compact, onTeam, flip = false, recLine }: { d: any; week: number; compact: boolean; onTeam?: (id: string) => void; /** side B first (the viewer, or the leader) */ flip?: boolean; recLine?: (fid: string) => string | null }) {
  const r = d.result;
  if (compact) {
    // The phone head is two matching rows, the first team navy and the second green, avatar, name
    // (two lines at most), record and place, then the score and win chance in a fixed column. No repeated week line.
    const row = (side: any, id: string | null, sc: "a" | "b", tone: "secondary" | "primary", win: number | null) => {
      const nm = side?.name ?? "Bye";
      const line = id && recLine ? recLine(id) : null;
      return (
        <div className="grid items-center gap-2.5 py-2" style={{ gridTemplateColumns: "36px minmax(0,1fr) 76px" }}>
          <Avatar text={teamInitials(nm)} src={side?.logo} size={36} title={nm} teamId={id} />
          <div className="min-w-0">
            <div className={`text-[15px] font-bold leading-[1.15] [overflow-wrap:anywhere] ${tone === "secondary" ? "text-secondary" : "text-primary"}`}>{onTeam && id ? <button type="button" className="text-left" onClick={() => onTeam(id)}>{nm}</button> : nm}</div>
            {line && <div className="mt-0.5 text-[11px] text-muted-foreground">{line}</div>}
          </div>
          <div className="text-right">
            <div className={`font-display text-[30px] leading-none tabular-nums ${tone === "secondary" ? "text-secondary" : "text-primary"}`}>{bigScore(r, sc)}</div>
            {win != null && <div className="text-[11px] text-muted-foreground">{win}% to win</div>}
          </div>
        </div>
      );
    };
    const firstSide = flip ? d.b : d.a, secondSide = flip ? d.a : d.b;
    const firstId = flip ? d.matchup?.franchiseB ?? null : d.matchup?.franchiseA ?? null;
    const secondId = flip ? d.matchup?.franchiseA ?? null : d.matchup?.franchiseB ?? null;
    return (
      <div className="px-4 pt-1">
        {row(firstSide, firstId, flip ? "b" : "a", "secondary", d.intel ? (flip ? d.intel.winB : d.intel.winA) : null)}
        <div className="border-t border-border/70" />
        {secondSide ? row(secondSide, secondId, flip ? "a" : "b", "primary", d.intel ? (flip ? d.intel.winA : d.intel.winB) : null) : <div className="py-2 text-[13px] text-muted-foreground">Bye</div>}
      </div>
    );
  }
  const lead = !r || r.kind === "bye" ? null : r.kind === "h2h_points" ? (Number(r.a) > Number(r.b) ? "a" : Number(r.b) > Number(r.a) ? "b" : null) : (Number(r.wins ?? 0) > Number(r.losses ?? 0) ? "a" : Number(r.losses ?? 0) > Number(r.wins ?? 0) ? "b" : null);
  const name = (side: any, id: string | null, cls: string) => onTeam && id ? <button type="button" className={`text-left ${cls}`} onClick={() => onTeam(id)}>{side?.name ?? "Bye"}</button> : <span className={cls}>{side?.name ?? "Bye"}</span>;
  const pad = compact ? "px-4" : "px-6";
  return (
    <div>
      <div className={`flex items-center gap-2 ${pad} pt-3`}>
        <span className="font-display text-[18px] leading-none">Week {week}</span>
        <span className={`text-[11px] ${d.live ? "font-bold text-primary" : "text-muted-foreground"}`}>{d.live ? "Live" : "Final"}</span>
      </div>
      {/* Each team's picture beside its name, the initials when a team has none. */}
      <div className={`grid grid-cols-[minmax(0,1fr)_24px_minmax(0,1fr)] items-center gap-2 ${pad} pb-3 pt-2`}>
        <div className="flex min-w-0 items-start justify-end gap-3">
          <div className="min-w-0 text-right">
            <div className="text-[14px] font-bold leading-[18px] [overflow-wrap:anywhere]">{name(d.a, d.matchup?.franchiseA ?? null, "font-bold")}</div>
            <div className={`mt-1 font-display text-[40px] leading-none tabular-nums ${lead === "a" ? "text-primary" : "opacity-55"}`}>{bigScore(r, "a")}</div>
            {d.intel && <div className="text-[12px] text-muted-foreground">{d.intel.winA}% to win</div>}
          </div>
          <Avatar text={teamInitials(d.a?.name)} src={d.a?.logo} size={compact ? 40 : 56} title={d.a?.name} teamId={d.matchup?.franchiseA ?? null} />
        </div>
        <div />
        <div className="flex min-w-0 items-start gap-3">
          <Avatar text={teamInitials(d.b?.name ?? "Bye")} src={d.b?.logo} size={compact ? 40 : 56} title={d.b?.name ?? "Bye"} teamId={d.matchup?.franchiseB ?? null} />
          <div className="min-w-0 text-left">
            <div className="text-[14px] font-medium leading-[18px] [overflow-wrap:anywhere]">{name(d.b, d.matchup?.franchiseB ?? null, "font-medium")}</div>
            <div className={`mt-1 font-display text-[40px] leading-none tabular-nums ${lead === "b" ? "text-primary" : "opacity-55"}`}>{bigScore(r, "b")}</div>
            {d.intel && <div className="text-[12px] text-muted-foreground">{d.intel.winB}% to win</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Every category the box score shows, in the site's order; the lead column (H/AB or IP) comes first. */
export function boxCols(cats: string[], pitcher: boolean, sctx?: ScoringContext | null): string[] {
  // A custom category (#2230) sits with the side its definition names.
  // The IP lead already shows a pitcher's innings, so a league's IP category is not a second IP column (catsAfterLead).
  const own = cats.filter((c) => isPitchCat(c, sctx) === pitcher);
  return catsAfterLead(own, pitcher ? "P" : "H");
}
export const withIp = (line: StatLine): StatLine => ({ ...line, IP: derivedStat("IP", line) ?? 0 });
/** Contributed = any stat other than zero; a seated starter whose games are still ahead has a line of zeros and has not contributed yet. */
export const played = (line: StatLine) => Object.values(line ?? {}).some((v) => Number(v ?? 0) !== 0);
/** Contributors first, most at-bats (or innings) to least; the rest, who have not contributed, wait behind an expander. */
export function splitRows(rows: any[], pitcher: boolean): { top: any[]; rest: any[] } {
  const size = (p: any) => pitcher ? Number(derivedStat("IP", p.line) ?? 0) : Number(p.line?.AB ?? 0);
  const top = rows.filter((p) => played(p.line)).sort((x, y) => size(y) - size(x) || String(x.name).localeCompare(String(y.name)));
  const rest = rows.filter((p) => !played(p.line)).sort((x, y) => String(x.name).localeCompare(String(y.name)));
  return { top, rest };
}
/** Hits for at-bats, or innings, shown whatever the league's categories are. */
export const leadOf = (line: StatLine, pitcher: boolean) => pitcher ? fmtIp(derivedStat("IP", line) ?? 0) : `${Number(line?.H ?? 0)}/${Number(line?.AB ?? 0)}`;

/** Positions the roster way: DH only when it is all a player has, three at most. */
export const posText = (positions: any) => { const list: string[] = Array.isArray(positions) ? positions.map(String) : []; const noDh = list.filter((x) => x.toUpperCase() !== "DH"); return (noDh.length ? noDh : list).slice(0, 3).join(", "); };

/**
 * The player column is as wide as the longest name in the table, measured in
 * the name's font: names never truncate. The stat columns are
 * fixed, so a narrow card scrolls the table sideways instead of squeezing it.
 */
function useBoxNameW(rows: any[]): number {
  const key = rows.map((r) => r.name).join("|");
  return useMemo(() => {
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = document.createElement("canvas").getContext("2d"); } catch { ctx = null; }
    const measure = (t: string) => { if (ctx) { ctx.font = "600 12.5px Inter, system-ui, sans-serif"; return ctx.measureText(t).width; } return t.length * 7.2; };
    let w = 0;
    for (const r of rows) w = Math.max(w, measure(String(r.name ?? "")));
    return Math.max(150, Math.ceil(w) + 18);
  }, [key]);
}

function BoxTable({ title, cols, rows, total, pitcher, sctx }: { title: string; cols: string[]; rows: any[]; total: StatLine; pitcher: boolean; sctx?: ScoringContext | null }) {
  const [open, setOpen] = useState(false);
  const { top, rest } = splitRows(rows, pitcher);
  const shown = open ? [...top, ...rest] : top;
  const nameW = useBoxNameW(rows);
  const widths = cols.map((c) => (["AVG", "OBP", "SLG", "ERA", "WHIP", "K9", "K/9", "OPS"].includes(c.toUpperCase()) ? 44 : 30));
  const grid = { gridTemplateColumns: `${nameW}px 44px ${widths.map((w) => `${w}px`).join(" ")}` };
  // Name on top, team and positions under it, the roster's two-line cell; the table scrolls sideways when the card is narrower than its columns.
  const minW = nameW + 44 + widths.reduce((a, b) => a + b, 0) + 16;
  const val = (c: string, line: StatLine, isTotal = false) => {
    if (!isTotal && !played(line)) return <span className="text-muted-foreground">-</span>;
    const v = derivedStat(c, line, sctx);
    const zero = v == null || v === 0;
    return <span className={zero && !isTotal ? "text-muted-foreground" : ""}>{fmtStat(c, v ?? 0)}</span>;
  };
  const row = (p: any, i: number) => (
    <div key={p.playerId} className={`grid items-center px-2 py-[3px] text-[12.5px] ${i % 2 ? "bg-card" : ""} ${played(p.line) ? "" : "text-muted-foreground"}`} style={grid}>
      <span className="min-w-0 whitespace-nowrap">
        <span className="block whitespace-nowrap font-semibold leading-[17px]"><PlayerName id={p.playerId} name={p.name} /></span>
        <span className="flex items-center gap-1.5 text-[11px] leading-[15px] text-muted-foreground">{p.team && <TeamBadge team={p.team} />}<span>{posText(p.positions) || (pitcher ? "P" : "")}</span></span>
      </span>
      <span className="text-right tabular-nums">{played(p.line) ? leadOf(p.line, pitcher) : "-"}</span>
      {cols.map((c) => <span key={c} className="text-right tabular-nums">{val(c, p.line)}</span>)}
    </div>
  );
  return (
    <div className="overflow-x-auto">
    <div style={{ minWidth: minW }}>
      <div className="grid border-b border-border px-2 pb-1 pt-1.5 text-[10px] font-bold text-muted-foreground" style={grid}><span>{title}</span><span className="text-right">{pitcher ? "IP" : "H/AB"}</span>{cols.map((c) => <span key={c} className="text-right">{catLabel(c, sctx)}</span>)}</div>
      {shown.map(row)}
      {top.length === 0 && <div className="px-2 py-2 text-[12px] text-muted-foreground">Nobody has contributed yet.</div>}
      {rest.length > 0 && <button type="button" onClick={() => setOpen((v) => !v)} className="w-full px-2 py-1.5 text-left text-[11px] font-semibold text-primary">{open ? "Hide" : "Show"} {rest.length} Who Did Not Play</button>}
      <div className="grid border-t-2 border-border px-2 py-1 text-[12.5px] font-bold" style={grid}><span>Total</span><span className="text-right tabular-nums">{leadOf(total, pitcher)}</span>{cols.map((c) => <span key={c} className="text-right tabular-nums">{val(c, total, true)}</span>)}</div>
    </div>
    </div>
  );
}

function BoxSide({ side, cats, sctx, tone }: { side: any; cats: string[]; sctx?: ScoringContext | null; /** the head's color for this team: navy left, green right */ tone?: "left" | "right" }) {
  const box = side?.box;
  if (!box) return null;
  return (
    <div className="min-w-0">
      <div className={`px-2 pb-0.5 pt-2 font-bold ${tone ? `text-[14px] font-extrabold ${tone === "left" ? "text-secondary" : "text-primary"}` : "text-[13px]"}`}>{side.name}</div>
      <BoxTable title="Hitters" cols={boxCols(cats, false, sctx)} rows={box.hitters} total={box.hitTotal} pitcher={false} sctx={sctx} />
      <div className="h-2.5" />
      <BoxTable title="Pitchers" cols={boxCols(cats, true, sctx)} rows={box.pitchers.map((p: any) => ({ ...p, line: withIp(p.line) }))} total={withIp(box.pitTotal)} pitcher sctx={sctx} />
    </div>
  );
}

/**
 * Phone: one team at a time, in the team page's own shape. Each
 * section is the Bebas title with the played count, the column band on the
 * roster's grid (bandTemplate), then a row per player: the slot box, the
 * name over team and positions, and the week's line centered under it on
 * the same grid. The totals strip sits under the contributors, ahead of the
 * players who have not contributed, the way the day totals sit ahead of the
 * bench. Past ten columns the band and every line wrap into two rows.
 */
function BoxPhoneTable({ title, cols, rows, total, pitcher, sctx }: { title: string; cols: string[]; rows: any[]; total: StatLine; pitcher: boolean; sctx?: ScoringContext | null }) {
  const [open, setOpen] = useState(false);
  const { top, rest } = splitRows(rows, pitcher);
  const labels = [pitcher ? "IP" : "H/AB", ...cols.map((c) => catLabel(c, sctx))];
  const keys = [pitcher ? "IP" : "AB", ...cols];
  const wrap = labels.length > 10;
  const per = wrap ? Math.ceil(labels.length / 2) : labels.length;
  const chunks = <T,>(xs: T[]): T[][] => (wrap ? [xs.slice(0, per), xs.slice(per)] : [xs]);
  const gridFor = (k: number) => ({ gridTemplateColumns: bandTemplate(chunks(keys)[k] ?? [], k === 0) });
  const cell = (c: string, line: StatLine) => { const v = derivedStat(c, line, sctx); return fmtStat(c, v ?? 0); };
  const line = (p: any) => (played(p.line) ? [leadOf(p.line, pitcher), ...cols.map((c) => cell(c, p.line))] : [pitcher ? "-" : "-/-", ...cols.map(() => "-")]);
  const statLine = (vals: string[], tone: string) => (
    <div>
      {chunks(vals).map((part, k) => (
        <div key={k} className={`grid text-[12.5px] leading-tight tabular-nums ${tone}`} style={gridFor(k)}>
          {part.map((v, i) => <span key={i} className="text-center">{v}</span>)}
        </div>
      ))}
    </div>
  );
  const totalBlock = rows.length > 0 ? (
    <div className="border-y-2 border-border bg-card px-4 py-2">
      <div className="flex items-baseline justify-between text-[11px]"><span className="font-bold">Total</span><span className="text-muted-foreground">{top.length} played</span></div>
      <div className="mt-0.5">{statLine([leadOf(total, pitcher), ...cols.map((c) => cell(c, total))], "font-bold")}</div>
    </div>
  ) : null;
  // No slot box; the name, team badge and positions share one line (wrapping only
  // when they must), the week's line under it.
  const row = (p: any, i: number) => {
    const did = played(p.line);
    return (
      <div key={p.playerId} className={`border-b border-border/60 ${i % 2 ? "bg-secondary/[0.04]" : "bg-background"} ${did ? "" : "opacity-60"}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0 px-4 pb-0.5 pt-1.5">
          <span className="whitespace-nowrap text-[13px] font-bold leading-[1.15]"><PlayerName id={p.playerId} name={p.name} className={HIT} noTouchTarget /></span>
          {p.team && <TeamBadge team={p.team} />}
          <span className="text-[10.5px] leading-[1.15] text-muted-foreground">{posList(p.positions).slice(0, 3).join(", ") || (pitcher ? "P" : "")}</span>
          {!did && <span className="ml-auto pl-1 text-[11px] text-muted-foreground">Did not play</span>}
        </div>
        <div className="px-4 pb-1">{statLine(line(p), did ? "text-foreground" : "text-muted-foreground/70")}</div>
      </div>
    );
  };
  return (
    <div>
      <div className="flex items-baseline justify-between px-4 pb-1 pt-3">
        <span className="font-display text-[18px] leading-none">{title}</span>
        <span className="text-[11px] text-muted-foreground">{top.length} of {rows.length} played</span>
      </div>
      <div className="border-b border-border/70 bg-card px-4 py-1">
        {chunks(labels).map((part, k) => (
          <div key={k} className="grid text-[10px] font-bold text-muted-foreground" style={gridFor(k)}>
            {part.map((c) => <span key={c} className="text-center">{c}</span>)}
          </div>
        ))}
      </div>
      {top.map(row)}
      {top.length === 0 && <div className="px-4 py-2 text-[12px] text-muted-foreground">Nobody has contributed yet.</div>}
      {totalBlock}
      {open && rest.map((p, i) => row(p, top.length + i))}
      {rest.length > 0 && <button type="button" onClick={() => setOpen((v) => !v)} className="w-full px-4 py-2 text-left text-[12px] font-semibold text-primary">{open ? "Hide" : "Show"} {rest.length} Who Did Not Play</button>}
    </div>
  );
}

function BoxPhone({ d, cats, flip = false, mine = false, sctx }: { d: any; cats: string[]; flip?: boolean; /** the first side is the viewer's team */ mine?: boolean; sctx?: ScoringContext | null }) {
  const [side, setSide] = useState<"a" | "b">(flip ? "b" : "a");
  const s = side === "a" ? d.a : d.b;
  const box = s?.box;
  if (!box) return null;
  // A Bebas head, and the pills carry the two team names, the first side first.
  void mine;
  const firstKey: "a" | "b" = flip ? "b" : "a", secondKey: "a" | "b" = flip ? "a" : "b";
  const nameOf = (k: "a" | "b") => (k === "a" ? d.a?.name ?? "A" : d.b?.name ?? "B");
  return (
    <div>
      <div className="px-3.5 pb-1.5 pt-4 font-display text-[20px] leading-none text-secondary">Box Score</div>
      <Segmented dense className="mx-4 mb-1" items={[{ key: firstKey, label: nameOf(firstKey) }, { key: secondKey, label: nameOf(secondKey) }]} value={side} onChange={setSide as any} />
      <BoxPhoneTable title="Hitters" cols={boxCols(cats, false, sctx)} rows={box.hitters} total={box.hitTotal} pitcher={false} sctx={sctx} />
      <BoxPhoneTable title="Pitchers" cols={boxCols(cats, true, sctx)} rows={box.pitchers.map((p: any) => ({ ...p, line: withIp(p.line) }))} total={withIp(box.pitTotal)} pitcher sctx={sctx} />
    </div>
  );
}

export interface CatRow { cat: string; a: any; b: any; lead: "a" | "b" | null }
/** The week's category rows: the result's own, or while it runs the swings and the rest of the board. */
export function matchupCatRows(d: any): CatRow[] {
  const r = d.result;
  return r?.kind === "h2h_categories" && r.perCategory ? r.perCategory.map((c: any) => ({ cat: c.cat, a: c.a, b: c.b, lead: c.winner === "a" || c.winner === "b" ? c.winner : null }))
    : [...(d.swings ?? []).map((e: any) => ({ cat: e.cat, a: e.a, b: e.b, lead: e.winner === "a" || e.winner === "b" ? e.winner : null })), ...((d.intel?.swing ?? []) as any[]).filter((s) => !(d.swings ?? []).some((e: any) => e.cat === s.cat)).map((s) => ({ cat: s.cat, a: s.a, b: s.b, lead: null }))];
}

export function MatchupDetail({ leagueId, matchup, compact, onTeam, cats: catsProp, viewerId = null, recLine, oneWin = false, weekNav, deskSide }: { leagueId: string; matchup: any; compact: boolean; onTeam?: (id: string) => void; cats?: string[]; viewerId?: string | null; recLine?: (fid: string) => string | null; /** h2hMode most_categories: the head shows a Win, Loss or Tie pill a side */ oneWin?: boolean; /** Desktop points matchup: the week stepper, in the control line. */ weekNav?: PointsWeekNav; /** Desktop points matchup: the side column under the summary (the week's matchups). */ deskSide?: ReactNode }) {
  const q = useMatchupRecap(leagueId, matchup);
  const d = q.data;
  const pad = compact ? "px-4" : "px-6";
  // Speed pass: while another matchup loads, the last one stays up, dimmed.
  const stale = q.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity";
  if (q.isLoading || !d) return <MatchupDetailSkeleton pad={pad} cats={(catsProp ?? []).length || 10} />;
  if (!q.started && !d.result) return <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{d.line ?? "Not started."}</div>;
  const cats: string[] = catsProp ?? d.cats ?? [];
  // League scoring (custom categories, lowest-wins keys) so each player's cells evaluate like the matchup does.
  const sctx = scoringContext(d.scoring ?? {});
  const r = d.result;
  const rows = matchupCatRows(d);
  // On the phone the viewer reads first, in navy; without a viewer in the matchup, the leader does.
  const mine = !!viewerId && (matchup.franchiseA === viewerId || matchup.franchiseB === viewerId);
  const aScore = r ? (r.kind === "h2h_points" ? Number(r.a) : Number(r.wins ?? 0)) : 0;
  const bScore = r ? (r.kind === "h2h_points" ? Number(r.b) : Number(r.losses ?? 0)) : 0;
  const flip = compact && !!matchup.franchiseB && (mine ? matchup.franchiseB === viewerId : bScore > aScore);
  // A category matchup opens on the card's head (phone) or the wide head
  // (desktop), the category summary right under it, then the box score. Points matchups keep their head for now.
  const catHead = r?.kind === "h2h_categories";
  const extras = <MatchupExtras result={r} optimal={d.optimal} aName={d.a?.name ?? "Team A"} bName={d.b?.name ?? null} pad={pad} playoff={!!d.matchup?.playoffRound} />;
  const firstKey: "a" | "b" = flip ? "b" : "a", secondKey: "a" | "b" = flip ? "a" : "b";
  const headProps = () => {
    const sideOf = (k: "a" | "b") => (k === "a" ? d.a : d.b);
    const idOf = (k: "a" | "b"): string | null => (k === "a" ? matchup.franchiseA : matchup.franchiseB) ?? null;
    const team = (k: "a" | "b") => { const sd = sideOf(k); const id = idOf(k); return sd ? { name: String(sd.name ?? ""), logo: sd.logo ?? null, line: id && recLine ? recLine(id) : null } : null; };
    const left = team(firstKey)!, right = team(secondKey);
    const open = (k: "a" | "b") => { const id = idOf(k); return onTeam && id ? () => onTeam(id) : undefined; };
    const liveNow = q.connected && !q.done;
    const props = {
      left, right,
      leftScore: bigScore(r, firstKey), rightScore: right ? bigScore(r, secondKey) : "",
      status: q.done ? finalStatusLabel(r) : liveNow ? "" : q.started ? "Live" : "Preview",
      ties: Number(r?.ties ?? 0),
      live: liveNow ? <LiveBadge /> : undefined,
      outcomes: { left: sideOutcome(r, firstKey), right: sideOutcome(r, secondKey) },
      pills: oneWin,
      onTeam: { left: open(firstKey), right: open(secondKey) },
    };
    return props;
  };
  const head = () => { const props = headProps(); return compact ? <MatchupHead screen {...props} /> : <MatchupHeadDesk {...props} />; };
  // A points matchup has its own screen, phone and desktop.
  if (r?.kind === "h2h_points" && d.a?.box && d.b?.box) {
    const { onTeam: _open, ...props } = headProps();
    void _open;
    return (
      <div className={stale} aria-busy={q.isPlaceholderData || undefined}>
        <PointsMatchup leagueId={leagueId} d={d} matchup={matchup} compact={compact} first={firstKey} head={props} weekNav={weekNav} side={deskSide} />
        {r.adjusted && <MatchupExtras result={{ adjusted: r.adjusted }} optimal={null} aName={d.a?.name ?? "Team A"} bName={d.b?.name ?? null} pad={pad} />}
      </div>
    );
  }
  const box = d.b?.box && d.a?.box ? (compact ? <BoxPhone d={d} cats={cats} flip={flip} mine={mine} sctx={sctx} /> : (
    <div className="mt-3 border-t border-border px-6 pb-5 pt-2">
      {catHead
        ? <div className="px-2 pb-1.5 pt-2 font-display text-[19px] leading-none text-secondary">Box Score</div>
        : <div className="px-2 pb-0.5 pt-1 text-[11px] font-bold text-muted-foreground">Box Score, This Week</div>}
      <div className="grid grid-cols-2 items-start gap-5"><BoxSide side={d.a} cats={cats} sctx={sctx} tone={catHead ? "left" : undefined} /><BoxSide side={d.b} cats={cats} sctx={sctx} tone={catHead ? "right" : undefined} /></div>
    </div>
  )) : null;
  // L2: a category matchup with two teams gets the points screen's Week | Day control.
  if (catHead && d.a && d.b) {
    return (
      <div className={stale} aria-busy={q.isPlaceholderData || undefined}>
        <CatsMatchup leagueId={leagueId} d={d} matchup={matchup} compact={compact} first={firstKey} head={head()} weekRows={rows} cats={cats} sctx={sctx} flip={flip} extras={extras} box={box} />
      </div>
    );
  }
  return (
    <div className={stale} aria-busy={q.isPlaceholderData || undefined}>
      {catHead ? (<>
        {head()}
        {rows.length > 0 && <CatBands screen aName={d.a?.name ?? "Bye"} bName={d.b?.name ?? "Bye"} rows={rows} flip={flip} sctx={sctx} />}
        {extras}
      </>) : (<>
      {q.connected && !compact && <div className={`${pad} flex justify-end pt-2`}><LiveBadge /></div>}
      <ScoreHead d={d} week={matchup.week} compact={compact} onTeam={onTeam} flip={flip} recLine={recLine} />
      {/* Sep 26 2026: the league median game, optimal lineup and bench points, the weekly innings minimum. */}
      {extras}
      {rows.length > 0 && <div className={pad}><CatBands aName={d.a.name} bName={d.b?.name ?? "Bye"} rows={rows} flip={flip} sctx={sctx} /></div>}
      </>)}
      {box}
    </div>
  );
}

/**
 * The categories matchup screen (L2, Oct 11 2026): the head, then the points screen's control line (Week | Day and
 * the date). Week is the category board and the week's box score, as before. Day is the day's category board (each
 * team's day totals from team-day, the winner of each by shared/hosted/teamDayTotals), the games each team's
 * starters have left that day, then the two lineups slot by slot, each player's game and his category line.
 */
function CatsMatchup({ leagueId, d, matchup, compact, first, head, weekRows, cats, sctx, flip, extras, box }: { leagueId: string; d: any; matchup: any; compact: boolean; first: "a" | "b"; head: ReactNode; weekRows: { cat: string; a: any; b: any; lead: "a" | "b" | null }[]; cats: string[]; sctx: ScoringContext; flip: boolean; extras: ReactNode; box: ReactNode }) {
  const desk = !compact;
  const day = useMatchupDay(leagueId, matchup, first, false);
  // The page around it steps the weeks, so Week leaves the dates and arrows out here.
  const ctrl = <ControlLine desk={desk} {...day.control(undefined, false)} />;
  const aName = d.a?.name ?? "Team", bName = d.b?.name ?? "Team";
  if (day.mode === "week") {
    return (<>
      {head}
      {ctrl}
      {weekRows.length > 0 && <CatBands screen aName={aName} bName={bName} rows={weekRows} flip={flip} sctx={sctx} />}
      {extras}
      {box}
    </>);
  }
  const { dayA, dayB } = day;
  const ready = !!dayA && !!dayB;
  // team-day answers per team: dayA is the first side's, dayB the second's.
  const ofSide = (k: "a" | "b") => (k === first ? dayA : dayB);
  const dayRows = ready ? dayCategoryRows(cats, ofSide("a")?.totals, ofSide("b")?.totals, sctx) : [];
  const lineOf = (t: any, pitcher: boolean) => (p: any) => catDayLine(p, (pitcher ? t?.pitCats : t?.hitCats) ?? [], fmtStat, sctx);
  const cells = (t: any, pitcher: boolean) => dayCells(t, pitcher, lineOf(t, pitcher));
  const firstName = first === "a" ? aName : bName, secondName = first === "a" ? bName : aName;
  const games = (
    <div className={`grid items-center border-b border-border text-[12.5px] tabular-nums ${desk ? "mx-6 mt-2" : "mx-3 mt-2"}`} style={{ gridTemplateColumns: "1fr 110px 1fr" }}>
      <span className="px-2 py-1.5 text-left font-bold text-secondary">{dayGamesLine(dayA?.totals?.games)}</span>
      <span className="px-2 py-1.5 text-center text-[12px] font-semibold text-muted-foreground">Games Today</span>
      <span className="px-2 py-1.5 text-right font-bold text-primary">{dayGamesLine(dayB?.totals?.games)}</span>
    </div>
  );
  return (<>
    {head}
    {ctrl}
    {ready ? (<>
      <CatBands screen aName={aName} bName={bName} rows={dayRows} flip={flip} sctx={sctx} />
      {games}
      <div className={`${desk ? "px-5 pb-4" : ""} mt-2`}>
        <div className={`grid items-center pb-1 text-[11.5px] font-bold ${desk ? "" : "px-3"}`} style={{ gridTemplateColumns: "1fr 1fr" }}><span className="text-secondary">{firstName}</span><span className="text-right text-primary">{secondName}</span></div>
        <SubBar title="Hitters" />
        <LineupRows first={cells(dayA, false)} second={cells(dayB, false)} day desk={desk} vals={false} />
        <SubBar title="Pitchers" />
        <LineupRows first={cells(dayA, true)} second={cells(dayB, true)} day desk={desk} vals={false} />
      </div>
    </>) : <DayWait failed={day.failed} />}
  </>);
}
