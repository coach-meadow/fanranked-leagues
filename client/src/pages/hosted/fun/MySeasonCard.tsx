/**
 * The hosted League tab's My Season, the
 * season's record in the head beside the switch.
 *   By Opponent   every team played so far: the record against it and the categories in it, or the points both ways.
 *   Last Six      the last six weeks, newest first; a week opens on the Matchups tab.
 */
import { useState } from "react";
import { opponentRecords, periodLetter, type WeekLetter } from "@shared/hosted/matchupOrder";
import { NO_SCHEDULE_LINE } from "@shared/hosted/seasonSchedule";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { FOCUS, fmtPts, fmtRecord } from "./AppShell";
import { CardHead, DeskTable, type Col } from "./DesktopShell";
import { Segmented, useFramePad } from "./leagueFrame";
import { mySeasonRows, type MySeasonRow } from "./MySeason";
import { TeamRow, TeamTag } from "./teamRows";

type View = "opponent" | "recent";
type D = { matchups: any[]; live?: any; rows: any[]; fname: (id: string) => string; flogo: (id: string) => string | null | undefined; ctx?: { settings?: any } };
interface Props { d: D; myFranchiseId: string; onTeam?: (id: string) => void; onWeek?: (week: number) => void; onAll?: () => void }

const TONE: Record<WeekLetter, string> = { W: "text-primary", L: "text-destructive", T: "text-muted-foreground" };
/** "2-0", or "2-0-1" with a tie in it. */
const short = (r: { w: number; l: number; t: number }) => fmtRecord(r).replace(/-0$/, "");

function ByOpponent({ d, records, onTeam }: Pick<Props, "d" | "onTeam"> & { records: ReturnType<typeof opponentRecords>["opponents"] }) {
  const points = d.ctx?.settings?.scoring?.format === "h2h_points";
  const several = opponentsPerPeriodOf(d.ctx?.settings) > 1;
  const cols: Col[] = [{ key: "team", label: "Opponent" }, { key: "games", label: several ? "Games" : "Weeks", align: "r" }, ...(points ? [{ key: "pf", label: "For", align: "r" as const }, { key: "pa", label: "Against", align: "r" as const }] : [{ key: "cats", label: "Categories", align: "r" as const }])];
  return (
    <DeskTable cols={cols} rows={records.map((r) => ({
      key: r.opponentId,
      cells: {
        team: <TeamTag id={r.opponentId} name={d.fname(r.opponentId)} size={22} logoOf={(id) => d.flogo(id) ?? null} onTeam={onTeam} />,
        games: short(r.games), cats: <b>{fmtRecord(r.categories)}</b>, pf: <b>{fmtPts(r.pointsFor)}</b>, pa: fmtPts(r.pointsAgainst),
      },
    }))} />
  );
}

/** One week: its number, the opponent, the score from the viewer's side and the letter once it is final. */
function WeekRow({ d, r, myFranchiseId, onTeam, onWeek }: Omit<Props, "onAll"> & { r: MySeasonRow }) {
  const round = Number(r.first?.playoffRound ?? 0);
  const label = round ? `Round ${round}` : `Week ${r.w}`;
  const letter = !r.done ? null : r.multi ? r.multi.res : r.m ? periodLetter([r.m], myFranchiseId) : null;
  const score = r.multi ? (r.multi.rec.games > 0 ? fmtRecord(r.multi.rec) : "") : r.s ? (r.s.points ? `${fmtPts(r.s.my)} - ${fmtPts(r.s.th)}` : `${r.s.my}-${r.s.th}-${r.s.ties}`) : "";
  return (
    <TeamRow className={`relative ${onWeek ? "hover:bg-muted/60" : ""}`}>
      {onWeek ? <button type="button" data-no-touch-target aria-label={`Open ${label}`} onClick={() => onWeek(r.w)} className={`w-[56px] shrink-0 text-left font-semibold after:absolute after:inset-0 after:content-[''] ${FOCUS}`}>{label}</button> : <span className="w-[56px] shrink-0 font-semibold">{label}</span>}
      <span className="flex min-w-0 flex-1">
        {r.multi ? <span className="font-semibold">Against {r.multi.games} Opponents</span>
          : r.opp ? <TeamTag id={r.opp} name={d.fname(r.opp)} size={26} logoOf={(id) => d.flogo(id) ?? null} onTeam={onTeam} className="relative z-[1]" />
          : <span className="text-muted-foreground">{round ? "Not in this round" : "Bye"}</span>}
      </span>
      {score && <span className="shrink-0 font-display text-[20px] leading-none tabular-nums text-secondary dark:text-foreground">{score}</span>}
      {letter ? <b className={`w-3.5 shrink-0 text-right ${TONE[letter]}`}>{letter}</b> : r.live || (!r.done && r.m) ? <span className="shrink-0 text-[12px] font-semibold text-primary">Live</span> : <span className="w-3.5 shrink-0" aria-hidden />}
    </TeamRow>
  );
}

export function MySeasonCard({ d, myFranchiseId, onTeam, onWeek, onAll }: Props) {
  const [view, setView] = useState<View>("opponent");
  const pad = useFramePad();
  const { opponents, total } = opponentRecords(d.matchups, myFranchiseId);
  const { rows } = mySeasonRows(d, myFranchiseId);
  const recent = rows.filter((r) => r.done || r.started).slice(-6).reverse();
  const empty = rows.length === 0 ? NO_SCHEDULE_LINE : view === "opponent" ? (opponents.length === 0 ? "No finished weeks yet." : null) : recent.length === 0 ? "No weeks played yet." : null;
  return (
    <>
      <CardHead title="My Season" right={<>
        {rows.length > 0 && <Segmented<View> label="My Season view" items={[{ key: "opponent", label: "By Opponent" }, { key: "recent", label: "Last Six" }]} active={view} onChange={setView} />}
        <b className="text-[13px] tabular-nums text-muted-foreground">{fmtRecord(total)}</b>
      </>} />
      {empty ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{empty}</div>
        : view === "opponent" ? <ByOpponent d={d} records={opponents} onTeam={onTeam} />
        : recent.map((r) => <WeekRow key={r.w} d={d} r={r} myFranchiseId={myFranchiseId} onTeam={onTeam} onWeek={onWeek} />)}
      {view === "recent" && onAll && recent.length < rows.length && <button type="button" onClick={onAll} className={`block py-2.5 text-left text-[12px] font-semibold text-primary hover:underline ${pad}`}>All {rows.length} Weeks <span aria-hidden>›</span></button>}
    </>
  );
}
