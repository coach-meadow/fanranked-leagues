/**
 * The League tab's This Week card: the viewer's team, its score and the categories it is winning in one
 * green, the opponent's in one navy. The week, the score and each category's winner are the matchup's own
 * (weekLineFacts); a press on the score or a category opens the matchup, and a name opens the team.
 */
import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { NO_SCHEDULE_LINE } from "@shared/hosted/seasonSchedule";
import { Avatar, FOCUS, fmtRecord, fmtStat } from "./AppShell";
import { splitCats } from "./CatBoxes";
import { Card, CardHead } from "./DesktopShell";
import { KeyMark, useFramePad } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { MatchupSheet } from "./lazyParts";
import { catLabel } from "./rosterRow";
import type { WeekStripData } from "./teamFirst";
import { teamInitials } from "./teamInitials";

/** One color a side, for its name, its score and its categories. The opponent's navy is lighter on a dark page. */
export const MINE = { text: "text-primary", box: "bg-primary" };
export const THEIRS = { text: "text-secondary dark:text-[#7FA8E6]", box: "bg-secondary dark:bg-[#7FA8E6]" };
export const TIED = "bg-muted-foreground/30";
/** Categories to a line before it wraps. */
const PER_LINE = 10;

type Line = { cat: string; mine: number | null; theirs: number | null; winner: "mine" | "theirs" | "tie" };

/** The matchup's categories from the viewer's side, each with the winner the result names. */
export function weekCategories(matchup: { franchiseA: string; result?: any }, fid: string): Line[] {
  const iAmA = matchup.franchiseA === fid;
  return (matchup.result?.perCategory ?? []).map((p: any) => ({
    cat: String(p.cat), mine: iAmA ? p.a : p.b, theirs: iAmA ? p.b : p.a,
    winner: p.winner === "a" || p.winner === "b" ? ((p.winner === "a") === iAmA ? "mine" : "theirs") : "tie",
  }));
}

export interface ThisWeekProps {
  /** weekLineFacts for the viewer's team. */
  week: { s: WeekStripData | null; multi: boolean; oppName: string; label: string };
  loading: boolean;
  leagueId: string;
  myFranchiseId: string;
  fname: (id: string) => string;
  flogo?: (id: string) => string | null | undefined;
  onTeam: (id: string) => void;
}

export function ThisWeekCard({ week: { s, multi, oppName, label }, loading, leagueId, myFranchiseId, fname, flogo, onTeam }: ThisWeekProps) {
  const sctx = useLeagueScoring();
  const pad = useFramePad("px-4");
  const [open, setOpen] = useState(false);
  if (!s) return <Card><CardHead title="This Week" />{!loading && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{NO_SCHEDULE_LINE}</div>}</Card>;

  const lines = multi ? [] : weekCategories(s.matchup, myFranchiseId);
  const byCat = new Map(lines.map((l) => [l.cat, l]));
  const { hit, pit } = splitCats(lines.map((l) => l.cat), sctx);
  const perLine = Math.min(PER_LINE, Math.max(hit.length, pit.length));
  const side = (id: string, tone: string) => (
    <button type="button" onClick={() => onTeam(id)} className={`flex min-w-0 flex-col items-center gap-[5px] text-center text-[13px] font-semibold leading-tight ${tone} ${FOCUS}`}>
      <Avatar text={teamInitials(fname(id))} src={flogo?.(id)} size={40} title={fname(id)} teamId={id} />
      <span className="max-w-full [overflow-wrap:break-word]">{fname(id)}</span>
    </button>
  );
  const big = `font-display leading-none tabular-nums ${s.kind === "points" || multi ? "text-[32px]" : "text-[46px]"}`;
  const muted = "text-[13px] text-muted-foreground";
  let score: ReactNode;
  if (multi && s.record) score = <span className={`${big} ${MINE.text}`}>{s.record.games > 0 ? fmtRecord(s.record) : "-"}</span>;
  else if (s.myScore) score = <><span className={`${big} ${MINE.text}`}>{s.myScore}</span><span className={muted}>to</span><span className={`${big} ${THEIRS.text}`}>{s.theirScore}</span></>;
  else score = <span className={muted}>vs</span>;
  const won = { mine: `${fname(myFranchiseId)} won`, theirs: `${oppName} won`, tie: "tied" };
  const strip = (title: string, cats: string[]) => cats.length > 0 && (
    <span className="flex items-end gap-[3px]">
      <span className="w-7 shrink-0 text-[12px] leading-none text-muted-foreground">{title}</span>
      <span className="grid min-w-0 flex-1 gap-x-[3px] gap-y-1.5" style={{ gridTemplateColumns: `repeat(${perLine}, minmax(0, 1fr))` }}>
        {cats.map((c) => {
          const l = byCat.get(c)!;
          const says = `${catLabel(c, sctx)}: ${fmtStat(c, l.mine)} to ${fmtStat(c, l.theirs)}, ${won[l.winner]}`;
          return (
            <span key={c} title={says} className="flex min-w-0 flex-col justify-end text-center text-[10px] leading-[14px] text-muted-foreground">
              <span aria-hidden>{catLabel(c, sctx)}</span><span className="sr-only">{says}</span>
              <span aria-hidden className={`mt-0.5 block h-[13px] rounded-[2px] ${l.winner === "mine" ? MINE.box : l.winner === "theirs" ? THEIRS.box : TIED}`} />
            </span>
          );
        })}
      </span>
    </span>
  );
  const key = lines.length > 0 && <>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${MINE.box}`}>{s.state === "final" ? "You Won" : "You Lead"}</KeyMark>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${THEIRS.box}`}>{s.state === "final" ? "They Won" : "They Lead"}</KeyMark>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${TIED}`}>Tied</KeyMark>
  </>;

  if (s.state === "bye") return (
    <Card>
      <CardHead title="This Week" right={<span className={muted}>Week {s.week}</span>} />
      <div className={`flex items-center justify-between gap-3 ${pad} py-3.5`}>{side(myFranchiseId, MINE.text)}<span className={`${big} text-muted-foreground`}>Bye</span></div>
    </Card>
  );
  return (
    <Card>
      <CardHead title="This Week" info={key || undefined}
        right={<button type="button" onClick={() => setOpen(true)} className={`inline-flex items-center gap-0.5 text-[13px] ${s.state === "live" ? "font-semibold text-primary" : "text-muted-foreground"} hover:underline ${FOCUS}`}>Week {s.week}, {label}<ChevronRight aria-hidden className="h-4 w-4" /></button>} />
      <div className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 ${pad} py-3.5`}>
        {side(myFranchiseId, MINE.text)}
        <button type="button" onClick={() => setOpen(true)} aria-label={`Open the Week ${s.week} matchup`} className={`flex items-baseline gap-2 whitespace-nowrap ${FOCUS}`}>{score}</button>
        {multi ? <span className={`text-center ${muted}`}>Against {oppName}</span> : side(s.opponentId ?? "", THEIRS.text)}
      </div>
      {lines.length > 0 && <button type="button" onClick={() => setOpen(true)} className={`flex w-full flex-col gap-2 ${pad} pb-3 text-left ${FOCUS}`}>{strip("Hit", hit)}{strip("Pit", pit)}</button>}
      {open && <MatchupSheet leagueId={leagueId} matchup={s.matchup} onClose={() => setOpen(false)} />}
    </Card>
  );
}
