/**
 * My Team's This Week: the two teams and their score on one line, then a box for every
 * category in the color of the team winning it, green for the team in view and navy for the other. The League tab's card
 * (ThisWeekCard) owns the category winners and the two colors. A press opens the matchup.
 */
import { useState, type ReactNode } from "react";
import { FOCUS, fmtRecord, fmtStat } from "./AppShell";
import { splitCats } from "./CatBoxes";
import { Card, CardHead } from "./DesktopShell";
import { KeyMark } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { MatchupSheet } from "./lazyParts";
import { catLabel } from "./rosterRow";
import type { WeekStripData } from "./teamFirst";
import { MINE, THEIRS, TIED, weekCategories } from "./ThisWeekCard";

export function TeamWeekCard({ week: { s, multi, oppName, label }, leagueId, franchiseId, fname, foot }: { /** weekLineFacts for the team in view. */ week: { s: WeekStripData | null; multi: boolean; oppName: string; label: string }; leagueId: string; franchiseId: string; fname: (id: string) => string; /** Under the boxes: the games and starts each side has left. */ foot?: ReactNode }) {
  const sctx = useLeagueScoring();
  const [open, setOpen] = useState(false);
  if (!s) return null;
  const bye = s.state === "bye";
  const lines = multi || bye ? [] : weekCategories(s.matchup, franchiseId);
  const byCat = new Map(lines.map((l) => [l.cat, l]));
  const { hit, pit } = splitCats(lines.map((l) => l.cat), sctx);
  const cols = Math.max(hit.length, pit.length);
  const won = { mine: `${fname(franchiseId)} won`, theirs: `${oppName} won`, tie: "tied" };
  const num = `font-display leading-none tabular-nums ${s.kind === "points" || multi ? "text-[26px]" : "text-[34px]"}`;
  const boxes = (title: string, cats: string[]) => cats.length > 0 && (
    <span className="flex items-center gap-[3px]">
      <span className="w-[26px] shrink-0 text-[11px] leading-none text-muted-foreground">{title}</span>
      <span className="grid min-w-0 flex-1 gap-[3px]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {cats.map((c) => {
          const l = byCat.get(c)!;
          const says = `${catLabel(c, sctx)}: ${fmtStat(c, l.mine)} to ${fmtStat(c, l.theirs)}, ${won[l.winner]}`;
          return <span key={c} title={says} className={`h-[11px] rounded-[2px] ${l.winner === "mine" ? MINE.box : l.winner === "theirs" ? THEIRS.box : TIED}`}><span className="sr-only">{says}</span></span>;
        })}
      </span>
    </span>
  );
  const key = lines.length > 0 && <>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${MINE.box}`}>{fname(franchiseId)}{s.state === "final" ? " Won" : " Ahead"}</KeyMark>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${THEIRS.box}`}>{oppName}{s.state === "final" ? " Won" : " Ahead"}</KeyMark>
    <KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${TIED}`}>Tied</KeyMark>
    <span className="text-muted-foreground">Point at a box for the category and both numbers.</span>
  </>;
  return (
    <Card>
      <CardHead title="This Week" info={key || undefined} right={
        <span className="flex items-baseline gap-3.5 whitespace-nowrap text-[12px]">
          <span className={s.state === "live" ? "font-semibold text-primary" : "text-muted-foreground"}>Week {s.week}{label ? `, ${label}` : ""}</span>
          {!bye && <button type="button" onClick={() => setOpen(true)} className={`font-semibold text-primary hover:underline ${FOCUS}`}>Matchup <span aria-hidden>›</span></button>}
        </span>} />
      {bye ? <div className="flex items-center justify-between gap-3 py-3 text-[13px]"><span className={`font-semibold ${MINE.text}`}>{fname(franchiseId)}</span><span className={`${num} text-muted-foreground`}>Bye</span></div> : (
        <button type="button" onClick={() => setOpen(true)} aria-label={`Open the Week ${s.week} matchup`} className={`flex w-full flex-col gap-[7px] pb-3.5 pt-3 text-left ${FOCUS}`}>
          <span className="grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2.5 pb-[3px] text-[13px] font-semibold leading-tight">
            <span className={`[overflow-wrap:break-word] ${MINE.text}`}>{fname(franchiseId)}</span>
            {multi ? <span className={`${num} ${MINE.text}`}>{s.record && s.record.games > 0 ? fmtRecord(s.record) : "-"}</span>
              : <span className={`flex items-baseline gap-3 ${num}`}><span className={MINE.text}>{s.myScore || "-"}</span><span className={THEIRS.text}>{s.theirScore || "-"}</span></span>}
            <span className={`text-right [overflow-wrap:break-word] ${multi ? "font-normal text-muted-foreground" : THEIRS.text}`}>{multi ? `Against ${oppName}` : oppName}</span>
          </span>
          {lines.length > 0 && <>{boxes("Hit", hit)}{boxes("Pit", pit)}</>}
        </button>
      )}
      {foot}
      {open && <MatchupSheet leagueId={leagueId} matchup={s.matchup} onClose={() => setOpen(false)} />}
    </Card>
  );
}
