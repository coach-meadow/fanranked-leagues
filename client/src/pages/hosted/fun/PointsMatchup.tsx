/**
 * The H2H points matchup screen, phone and desktop.
 *
 * The head is the shared MatchupHead with the day's points under the score ("+37.5 Sun +35.5"). One control
 * line under it: Week | Day on the left, the date and its arrows on the right. Then the two lineups side by side, slot
 * by slot, either side of a gray position band, and the summary table (Hitters, Pitchers, then Optimal and Left on
 * Bench for the week, or the day's Total). Tapping a team in the head opens that team's box score, sorted by points.
 *
 * Every number here comes from the server (AGENTS.md invariant 3): the recap's per-row `pts` and per-side
 * `hitPts` / `pitPts`, team-day's per-player `points` and starters-only totals (`starterPoints`). The pairing and
 * the leader of each slot come from shared/hosted/pointsMatchup.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { derivedStat, type StatLine } from "@shared/hosted/scoringFormats";
import { isNonScoringSlot } from "@shared/hosted/rosterSlots";
import { pairBySlot, leadSide, matchupDays, pointsMedianRow, type Lead, type MedianCell } from "@shared/hosted/pointsMatchup";
import { fmtIsoMonthDay, fmtIsoWeekday } from "@shared/hosted/etTime";
import { TeamBadge } from "@/components/ui/team-badge";
import { PlayerName } from "./PlayerCard";
import { fmtPts, fmtIp, fmtTime, etToday, posList, fmtDay } from "./AppShell";
import { wholeWeekLine, boxLine, hitterLine, pitcherLine, shortGameText, noLineText } from "./rosterRow";
import { teamDayKey } from "./prefetch";
import { evenStatWidth } from "./leagueStats";
import { MatchupHead, MatchupHeadDesk } from "./MatchupHead";

type Side = "a" | "b";
type HeadProps = Omit<React.ComponentProps<typeof MatchupHead>, "screen" | "under" | "tapBlock" | "onTeam">;

/** A lineup cell: the player and the points he scored for the week or the day (null = did not play). */
interface Cell { playerId: string; name: string; team: string | null; positions: string[]; slot: string; pts: number | null; game?: string; line: string }

/** "24", "16.5", "-1": a lineup cell's points. */
const shortPts = (n: number) => fmtPts(n).replace(/\.0$/, "");
/** "+37.5", "-2.0", "±0.0": a day's points under the score. */
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "-" : "±"}${fmtPts(Math.abs(n))}`;
/** Two-way players carry a " DH" on the hitter side; the row already says where he played. */
const plain = (name: string) => String(name ?? "").replace(/ DH$/, "");
const slotLabel = (s: string | null | undefined) => (!s ? "-" : s === "bench" ? "BN" : s);
const posText = (positions: any) => posList(positions).slice(0, 3).join(", ");

/** A recap box row's week line ("6-22, 3 HR, 3 RBI, 5 R" / "14.0 IP, 1 ER, 10 K, W"). */
const weekLine = (line: StatLine, pitcher: boolean, whole = false) => {
  const l = line ?? {};
  if (whole) return wholeWeekLine({ ...l, ...(pitcher ? { IP: derivedStat("IP", l) ?? 0 } : {}) } as any, pitcher);
  return pitcher ? pitcherLine({ ...l, IP: derivedStat("IP", l) ?? 0 } as any) : hitterLine(l as any);
};

/** The week: the contributed rows, each under the slot he scored from (the server's scoredSlot). */
export function weekCells(side: any, pitcher: boolean, /** The desktop screen: every count of the week ("2 SV"), none left off. */ whole = false): Cell[] {
  const rows: any[] = (pitcher ? side?.box?.pitchers : side?.box?.hitters) ?? [];
  return rows.filter((p) => p.contributed).map((p) => ({ playerId: p.playerId, name: plain(p.name), team: p.team ?? null, positions: p.positions ?? [], slot: slotLabel(p.scoredSlot ?? p.slot), pts: Number(p.pts ?? 0), line: weekLine(p.line, pitcher, whole) }));
}

/** The day: the rows that count, each with his game and his line; `lineOf` writes a played row's line (the points
 *  screen's counting line by default, the categories screen's category line). */
export function dayCells(day: any, pitcher: boolean, lineOf: (p: any) => string = boxLine): Cell[] {
  const rows: any[] = (pitcher ? day?.pitchers : day?.hitters) ?? [];
  return rows.filter((p) => !isNonScoringSlot(p.slot)).map((p) => ({
    playerId: p.playerId, name: plain(p.name), team: p.team ?? null, positions: p.positions ?? [], slot: slotLabel(p.slot),
    pts: p.played && p.points != null ? Number(p.points) : null,
    game: shortGameText(p.game, fmtTime),
    // L3: "Did not play" only once his game is over; before it, "Not started" under the game time.
    line: p.played ? lineOf(p) : noLineText(p.game, pitcher, fmtTime),
  }));
}

/** Week | Day, then the date with its arrows (left out when there is neither a label nor an arrow). */
export function ControlLine({ mode, setMode, label, onPrev, onNext, desk }: { mode: "week" | "day"; setMode: (m: "week" | "day") => void; label: string; onPrev?: () => void; onNext?: () => void; desk: boolean }) {
  const arrow = (text: string, on: (() => void) | undefined, aria: string) => (
    <button type="button" data-no-touch-target aria-label={aria} disabled={!on} onClick={on} className="h-[30px] w-[30px] rounded-md text-[22px] leading-none text-secondary enabled:hover:bg-secondary/10 disabled:cursor-default disabled:text-muted-foreground/40">{text}</button>
  );
  return (
    <div className={`grid items-center gap-2.5 ${desk ? "justify-start px-5 pb-2 pt-1" : "px-3 pb-0.5 pt-2"}`} style={{ gridTemplateColumns: desk ? "auto 260px" : "auto minmax(0,1fr)" }}>
      <div className="grid grid-cols-2 gap-[2px] rounded-[7px] border border-border p-[2px]" role="group">
        {(["week", "day"] as const).map((m) => (
          <button key={m} type="button" data-no-touch-target aria-pressed={mode === m} onClick={() => setMode(m)} className={`rounded-[5px] px-3 py-1 text-[11.5px] font-bold ${mode === m ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`}>{m === "week" ? "Week" : "Day"}</button>
        ))}
      </div>
      {(label || onPrev || onNext) && (
        <div className="grid items-center" style={{ gridTemplateColumns: "30px minmax(0,1fr) 30px" }}>
          {arrow("‹", onPrev, "Earlier")}
          <span className="whitespace-nowrap text-center text-[13px] font-bold text-secondary">{label}</span>
          {arrow("›", onNext, "Later")}
        </div>
      )}
    </div>
  );
}

/** The day's points under the score: first team navy, the day's short name, second team green. */
export function DayPoints({ a, b, day, desk }: { a: number | null | undefined; b: number | null | undefined; day: string | null; desk: boolean }) {
  if (!day || a == null || b == null) return null;
  return (
    <div className={`grid w-full items-baseline gap-2 font-extrabold tabular-nums ${desk ? "text-[14px]" : "text-[12px]"}`} style={{ gridTemplateColumns: "1fr auto 1fr" }}>
      <span className="text-right text-secondary">{signed(a)}</span>
      <span className="text-[10.5px] font-semibold text-muted-foreground">{fmtIsoWeekday(day)}</span>
      <span className="text-left text-primary">{signed(b)}</span>
    </div>
  );
}

/** A phone lineup cell's name size: 13px, stepping down for a long name so it stays on one line in its half. */
const phoneNameSize = (name: string) => (name.length > 20 ? "text-[10.5px]" : name.length > 16 ? "text-[11.5px]" : "text-[13px]");

export const SubBar = ({ title }: { title: string }) => <div className="border-y border-border bg-card px-3 py-[5px] text-[11.5px] font-bold text-muted-foreground">{title}</div>;

/** The two lineups side by side, slot by slot, either side of the gray position band. `vals={false}` (the categories
 *  screen) leaves out the points columns. */
export function LineupRows({ first, second, day, desk, vals = true }: { first: Cell[]; second: Cell[]; day: boolean; desk: boolean; vals?: boolean }) {
  const pairs = pairBySlot(first, second, (c) => c.pts);
  const val = (c: Cell | null, lead: Lead, side: Side) => {
    if (!c || c.pts == null) return <div className={`grid place-items-center font-medium text-muted-foreground/40 ${desk ? "text-[17px]" : "text-[16px]"}`}>-</div>;
    const on = lead === side;
    return <div className={`grid place-items-center tabular-nums ${desk ? "text-[17px]" : "text-[16px]"} ${on ? `font-extrabold ${side === "a" ? "text-secondary" : "text-primary"}` : "font-bold text-muted-foreground"}`}>{shortPts(c.pts)}</div>;
  };
  const badge = (c: Cell) => (c.team ? <TeamBadge team={c.team} /> : null);
  const cell = (c: Cell | null, side: Side) => {
    const right = side === "b";
    if (!c) return <div className={`flex min-w-0 flex-col justify-center ${desk ? "text-[12px]" : "text-[11.5px]"} ${right ? (desk ? "items-end pr-5 text-right" : "items-end pl-0.5 pr-2.5 text-right") : desk ? "pl-5" : "pl-2.5 pr-0.5"} text-muted-foreground${desk ? "" : "/50"}`}>No starter</div>;
    // L21: the full name on one line, never "A. Rutschman"; on the phone a long name steps down a size.
    const name = <PlayerName id={c.playerId} name={c.name} noTouchTarget />;
    if (desk) {
      return (
        <div className={`flex min-w-0 flex-col justify-center py-2 ${right ? "items-end pr-5 text-right" : "pl-5"}`}>
          <div className={`flex items-center gap-1.5 whitespace-nowrap ${right ? "flex-row-reverse" : ""}`}>
            <span className="text-[13px] font-semibold text-primary">{name}</span>{badge(c)}{day && <span className="text-[11px] text-muted-foreground">{c.game}</span>}
          </div>
          <div className="text-[12px] text-muted-foreground">{c.line}</div>
        </div>
      );
    }
    return (
      <div className={`flex min-w-0 flex-col justify-center gap-px py-[7px] ${right ? "items-end pl-0.5 pr-2.5 text-right" : "pl-2.5 pr-0.5"}`}>
        <div className={`flex items-center gap-[5px] whitespace-nowrap ${right ? "flex-row-reverse" : ""}`}>
          <span className={`${phoneNameSize(c.name)} font-bold`}>{name}</span>
        </div>
        {day ? (<>
          <div className={`flex items-center gap-[5px] whitespace-nowrap text-[11px] text-muted-foreground ${right ? "flex-row-reverse" : ""}`}>{badge(c)}<span>{c.game}</span></div>
          <div className="text-[11px] text-foreground/80">{c.line}</div>
        </>) : (
          <div className={`flex items-center gap-[5px] whitespace-nowrap text-[11px] text-muted-foreground ${right ? "flex-row-reverse" : ""}`}>{badge(c)}<span>{posText(c.positions)}</span></div>
        )}
      </div>
    );
  };
  const cols = !vals ? `minmax(0,1fr) ${desk ? 48 : 36}px minmax(0,1fr)` : desk ? "minmax(0,1fr) 58px 48px 58px minmax(0,1fr)" : "minmax(0,1fr) 40px 36px 40px minmax(0,1fr)";
  return (
    <>
      {pairs.map((r, i) => (
        <div key={`${r.slot}-${i}`} className={`grid items-stretch border-b border-border ${desk ? "min-h-[46px]" : "min-h-[58px]"}`} style={{ gridTemplateColumns: cols }}>
          {cell(r.a, "a")}
          {vals && val(r.a, r.lead, "a")}
          <div className={`grid place-items-center font-extrabold text-secondary ${desk ? "bg-muted/60 text-[12px] dark:text-foreground" : "bg-secondary/10 text-[11px]"}`}>{r.slot}</div>
          {vals && val(r.b, r.lead, "b")}
          {cell(r.b, "b")}
        </div>
      ))}
    </>
  );
}

/** The mirrored summary: team names over the columns, a label in the middle, each team's points on its side. */
const MEDIAN_WORD: Record<MedianCell["outcome"], string> = { win: "Win", loss: "Loss", tie: "Tie" };

/** One side's game against the league median: "Win +66.2", the word in the side's color on a win, muted on a loss. */
export function MedianCellText({ cell, side }: { cell: MedianCell | null; side: Side }) {
  if (!cell) return <span>-</span>;
  const tone = cell.outcome === "win" ? (side === "a" ? "text-secondary" : "text-primary") : cell.outcome === "loss" ? "text-muted-foreground" : "text-foreground";
  return <span><b className={`font-extrabold ${tone}`}>{MEDIAN_WORD[cell.outcome]}</b> {signed(cell.margin)}</span>;
}

function Summary({ firstName, secondName, rows, desk, median }: { firstName: string; secondName: string; rows: SummaryRow[]; desk: boolean; /** Week, median-game leagues: the last row, each side's game against the league median (left side first). */ median?: { value: number; a: MedianCell | null; b: MedianCell | null } | null }) {
  return (
    <div className={`tabular-nums ${desk ? "" : "mx-3 mt-3.5"}`}>
      <div className="grid items-center border-b-2 border-border text-[11px] font-bold" style={{ gridTemplateColumns: "1fr 110px 1fr" }}>
        <span className="px-2 py-[3px] text-left text-secondary">{firstName}</span><span /><span className="px-2 py-[3px] text-right text-primary">{secondName}</span>
      </div>
      {rows.map((r) => {
        const lead = r.shade ? leadSide(r.a, r.b) : null;
        return (
          <div key={r.label} className={`grid items-center border-b border-border ${r.sep ? "border-t-2" : ""}`} style={{ gridTemplateColumns: "1fr 110px 1fr" }}>
            <span className={`px-2 py-1.5 text-left text-[13px] ${lead === "a" ? "bg-secondary/10 font-extrabold text-secondary" : ""}`}>{r.a == null ? "-" : fmtPts(r.a)}</span>
            <span className="px-2 py-1.5 text-center text-[12px] font-semibold text-muted-foreground">{r.label}</span>
            <span className={`px-2 py-1.5 text-right text-[13px] ${lead === "b" ? "bg-primary/10 font-extrabold text-primary" : ""}`}>{r.b == null ? "-" : fmtPts(r.b)}</span>
          </div>
        );
      })}
      {median && (
        <div className="grid items-center border-b border-t-2 border-border text-[12.5px] text-muted-foreground" style={{ gridTemplateColumns: "1fr 110px 1fr" }}>
          <span className="px-2 py-1.5 text-left"><MedianCellText cell={median.a} side="a" /></span>
          <span className="px-2 py-1.5 text-center text-[12px] font-semibold">vs Median <span className="font-bold text-foreground">{fmtPts(median.value)}</span></span>
          <span className="px-2 py-1.5 text-right"><MedianCellText cell={median.b} side="b" /></span>
        </div>
      )}
    </div>
  );
}

const HIT_COLS: [string, string][] = [["R", "R"], ["HR", "HR"], ["RBI", "RBI"], ["SB", "SB"], ["BB", "BB"]];
const PIT_COLS: [string, string][] = [["W", "W"], ["K_P", "K"], ["SV", "SV"], ["ER", "ER"]];
const lead = (line: StatLine, pitcher: boolean) => (pitcher ? fmtIp(derivedStat("IP", line ?? {}) ?? 0) : `${Number(line?.H ?? 0)}/${Number(line?.AB ?? 0)}`);
const cellsOf = (line: StatLine, pitcher: boolean) => [lead(line, pitcher), ...(pitcher ? PIT_COLS : HIT_COLS).map(([k]) => String(Number(line?.[k] ?? 0)))];

/** One team's box score, sorted by points: phone rows or a desktop table. */
export function TeamBox({ side, desk }: { side: any; desk: boolean }) {
  const [open, setOpen] = useState<{ h: boolean; p: boolean }>({ h: false, p: false });
  const block = (pitcher: boolean) => {
    const rows: any[] = (pitcher ? side.box.pitchers : side.box.hitters) ?? [];
    const byPts = (x: any, y: any) => Number(y.pts ?? 0) - Number(x.pts ?? 0);
    const used = rows.filter((p) => p.contributed).sort(byPts), rest = rows.filter((p) => !p.contributed).sort(byPts);
    const isOpen = pitcher ? open.p : open.h;
    const shown = isOpen ? [...used, ...rest] : used;
    const heads = [pitcher ? "IP" : "H/AB", ...(pitcher ? PIT_COLS : HIT_COLS).map(([, l]) => l)];
    const total: StatLine = (pitcher ? side.box.pitTotal : side.box.hitTotal) ?? {};
    const totalPts = Number(pitcher ? side.box.pitPts : side.box.hitPts) || 0;
    const title = pitcher ? "Pitchers" : "Hitters";
    // The starts and innings caps' use this matchup, the server's words: "Counted: 8 of 10 starts".
    const played = `${used.length} of ${rows.length} played${pitcher && side.box.capLine ? ` · ${side.box.capLine}` : ""}`;
    const toggle = rest.length > 0 && (
      <button type="button" onClick={() => setOpen((o) => (pitcher ? { ...o, p: !o.p } : { ...o, h: !o.h }))} className={desk ? "ml-2 text-[12px] font-semibold text-primary" : "block w-full p-3 text-center text-[12.5px] font-semibold text-primary"}>
        {isOpen ? "Hide" : "Show"} {rest.length} Who Did Not Play
      </button>
    );
    const nameLine = (p: any) => (<>
      <span className="whitespace-nowrap text-[13px] font-bold"><PlayerName id={p.playerId} name={plain(p.name)} noTouchTarget /></span>
      {p.team && <TeamBadge team={p.team} />}
      <span className="text-[10.5px] text-muted-foreground">{posText(p.positions)}</span>
    </>);
    if (desk) {
      const w = evenStatWidth(["Pts", ...heads], [...shown, { line: total, pts: totalPts }].map((p) => [fmtPts(Number(p.pts ?? 0)), ...cellsOf(p.line, pitcher)]), { min: 62 });
      return (
        <table key={title} className="w-full table-fixed border-collapse text-[13px] tabular-nums">
          <colgroup><col />{["Pts", ...heads].map((h) => <col key={h} style={{ width: w }} />)}</colgroup>
          <thead>
            <tr className="border-b border-border bg-muted/60 text-[12px] font-bold text-muted-foreground">
              <th className="py-2 pl-5 pr-2 text-left">{title} <span className="font-semibold">{played}</span></th>
              <th className="bg-secondary/10 px-2 py-2 text-right">Pts</th>
              {heads.map((h) => <th key={h} className="whitespace-nowrap px-2 py-2 text-right">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.playerId} className={`border-b border-border ${p.contributed ? "" : "text-muted-foreground"}`}>
                <td className="py-[7px] pl-5 pr-2 text-left">
                  <div className="whitespace-nowrap text-[13px] font-semibold text-primary"><PlayerName id={p.playerId} name={plain(p.name)} noTouchTarget /></div>
                  <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">{p.team && <TeamBadge team={p.team} />}<span>{posText(p.positions)}</span></div>
                  {p.capNote && <div className="text-[11.5px] text-muted-foreground">{p.capNote}</div>}
                </td>
                <td className="bg-secondary/10 px-2 py-[7px] text-right font-extrabold text-secondary">{fmtPts(Number(p.pts ?? 0))}</td>
                {cellsOf(p.line, pitcher).map((v, i) => <td key={i} className="whitespace-nowrap px-2 py-[7px] text-right">{v}</td>)}
              </tr>
            ))}
            <tr className="border-b border-border bg-card font-extrabold">
              <td className="py-[7px] pl-5 pr-2 text-left">Total{toggle}</td>
              <td className="px-2 py-[7px] text-right">{fmtPts(totalPts)}</td>
              {cellsOf(total, pitcher).map((v, i) => <td key={i} className="px-2 py-[7px] text-right">{v}</td>)}
            </tr>
          </tbody>
        </table>
      );
    }
    const grid = { gridTemplateColumns: `${pitcher ? 34 : 44}px repeat(${heads.length - 1}, minmax(0,1fr))` };
    const vals = (line: StatLine) => cellsOf(line, pitcher).map((v, i) => <span key={i} className={i === 0 ? "text-left" : "text-right"}>{v}</span>);
    return (
      <div key={title}>
        <div className="flex items-baseline justify-between px-3 pb-1 pt-3"><span className="font-display text-[18px] leading-none text-secondary">{title}</span><span className="text-[11.5px] text-muted-foreground">{played}</span></div>
        <div className="grid gap-[5px] border-b-2 border-border px-3 pb-1 pt-0.5 text-[10.5px] font-bold text-muted-foreground" style={grid}>{heads.map((h, i) => <span key={h} className={i === 0 ? "text-left" : "text-right"}>{h}</span>)}</div>
        {shown.map((p) => (
          <div key={p.playerId} className={`border-b border-border px-3 pb-[5px] pt-1.5 ${p.contributed ? "" : "opacity-60"}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              {nameLine(p)}
              <span className="ml-auto rounded-[5px] bg-secondary/10 px-1.5 text-[13px] font-extrabold text-secondary tabular-nums">{fmtPts(Number(p.pts ?? 0))}</span>
            </div>
            <div className="mt-[3px] grid gap-[5px] text-[12px] tabular-nums" style={grid}>{vals(p.line)}</div>
            {p.capNote && <div className="mt-[3px] text-[11px] text-muted-foreground">{p.capNote}</div>}
          </div>
        ))}
        <div className="border-b border-border bg-card px-3 pb-[5px] pt-1.5 font-extrabold">
          <div className="flex items-center"><span className="text-[13px]">Total</span><span className="ml-auto rounded-[5px] bg-secondary/10 px-1.5 text-[13px] text-secondary tabular-nums">{fmtPts(totalPts)}</span></div>
          <div className="mt-[3px] grid gap-[5px] text-[12px] tabular-nums" style={grid}>{vals(total)}</div>
        </div>
        {toggle}
      </div>
    );
  };
  return <>{block(false)}{block(true)}</>;
}

export interface PointsWeekNav { onPrev?: () => void; onNext?: () => void }

/**
 * The Week | Day state both matchup screens share (points, and categories since Oct 11 2026): the matchup's started
 * days, the day on view (the latest by default), and each team's team-day for it, the first side's then the second's.
 * `weekToo` loads the latest day while Week is on (the points head shows its points); else the day loads on Day.
 */
export function useMatchupDay(leagueId: string, matchup: any, first: Side, weekToo = true) {
  const second: Side = first === "a" ? "b" : "a";
  const days = matchupDays(String(matchup.startsOn ?? "").slice(0, 10), String(matchup.endsOn ?? "").slice(0, 10), etToday());
  const lastIdx = days.length - 1;
  const [mode, setMode] = useState<"week" | "day">("week");
  const [dayIdx, setDayIdx] = useState<number | null>(null);
  const idx = Math.min(dayIdx ?? lastIdx, lastIdx);
  // Week shows the latest scored day under the score; Day shows the day on view.
  const date = days.length ? days[mode === "day" ? idx : lastIdx] : null;
  const fidOf = (k: Side): string | null => (k === "a" ? matchup.franchiseA : matchup.franchiseB) ?? null;
  const on = !!date && (weekToo || mode === "day");
  const qa = useQuery<any>({ queryKey: [date ? teamDayKey(leagueId, date, fidOf(first)) : "none"], enabled: on && !!fidOf(first) });
  const qb = useQuery<any>({ queryKey: [date ? teamDayKey(leagueId, date, fidOf(second)) : "none"], enabled: on && !!fidOf(second) });
  /** The week's week-of-points label: "Aug 3 to Aug 9". */
  const weekLabel = matchup.startsOn && matchup.endsOn ? `${fmtIsoMonthDay(String(matchup.startsOn).slice(0, 10))} to ${fmtIsoMonthDay(String(matchup.endsOn).slice(0, 10))}` : "";
  /** The control line's props: the week's dates and the week stepper on Week, the day and its arrows on Day. */
  const control = (weekNav?: PointsWeekNav, showWeek = true) => ({
    mode, setMode,
    label: mode === "week" ? (showWeek ? weekLabel : "") : date ? fmtDay(date) : "",
    onPrev: mode === "week" ? weekNav?.onPrev : idx > 0 ? () => setDayIdx(idx - 1) : undefined,
    onNext: mode === "week" ? weekNav?.onNext : idx < lastIdx ? () => setDayIdx(idx + 1) : undefined,
  });
  return { mode, date, dayA: qa.data, dayB: qb.data, failed: qa.isError || qb.isError, control };
}

/** The day's lineups are loading, or did not load. */
export const DayWait = ({ failed }: { failed: boolean }) => <div className="px-3 py-4 text-[12px] text-muted-foreground">{failed ? "The day did not load." : "Loading the day."}</div>;

export interface SummaryRow { label: string; a: number | null | undefined; b: number | null | undefined; shade: boolean; sep?: boolean }

/** Where the points came from: the week's hitters, pitchers, optimal lineup and bench, or the day's, with the first
 *  side's number first, and a median-game league's row. */
export function pointsSummary(d: any, first: Side, { mode, dayA, dayB }: { mode: "week" | "day"; dayA: any; dayB: any }): { rows: SummaryRow[]; median: { value: number; a: MedianCell | null; b: MedianCell | null } | null } {
  const second: Side = first === "a" ? "b" : "a";
  const A = first === "a" ? d.a : d.b, B = first === "a" ? d.b : d.a;
  const opt = d.optimal;
  const rows: SummaryRow[] = mode === "week"
    ? [
      { label: "Hitters", a: A?.box?.hitPts, b: B?.box?.hitPts, shade: true },
      { label: "Pitchers", a: A?.box?.pitPts, b: B?.box?.pitPts, shade: true },
      ...(opt?.[first] && opt?.[second] ? [
        { label: "Optimal", a: opt[first].optimal, b: opt[second].optimal, shade: false, sep: true },
        { label: "Left on Bench", a: opt[first].bench, b: opt[second].bench, shade: false },
      ] : []),
    ]
    : [
      { label: "Hitters", a: dayA?.totals?.hitters?.starterPoints, b: dayB?.totals?.hitters?.starterPoints, shade: true },
      { label: "Pitchers", a: dayA?.totals?.pitchers?.starterPoints, b: dayB?.totals?.pitchers?.starterPoints, shade: true },
      { label: "Total", a: dayA?.totals?.starterPoints, b: dayB?.totals?.starterPoints, shade: true, sep: true },
    ];
  // median-game leagues end the week summary with each side's game against the league median.
  const med = mode === "week" ? pointsMedianRow(d.result?.median) : null;
  const medianRow = med ? { value: med.value, a: first === "a" ? med.a : med.b, b: first === "a" ? med.b : med.a } : null;
  return { rows, median: medianRow };
}

export function PointsMatchup({ leagueId, d, matchup, compact, first, head, weekNav, side }: {
  leagueId: string;
  /** The recap. */
  d: any;
  matchup: any;
  compact: boolean;
  /** The side on the left (the viewer, or the leader, on the phone; side A on desktop). */
  first: Side;
  /** The head's teams, scores and status, built by MatchupDetail. */
  head: HeadProps;
  /** Desktop: the week stepper, in the control line. */
  weekNav?: PointsWeekNav;
  /** Desktop: under the summary in the side column (the week's matchups). */
  side?: ReactNode;
}) {
  const second: Side = first === "a" ? "b" : "a";
  const desk = !compact;
  const day = useMatchupDay(leagueId, matchup, first);
  const { mode, date, dayA, dayB } = day;
  const [view, setView] = useState<Side | null>(null);
  const sideOf = (k: Side) => (k === "a" ? d.a : d.b);
  const A = sideOf(first), B = sideOf(second);
  const aName = String(A?.name ?? "Team"), bName = String(B?.name ?? "Team");

  const under = <DayPoints a={dayA?.totals?.starterPoints} b={dayB?.totals?.starterPoints} day={date} desk={desk} />;
  const onTeam = { left: () => setView(first), right: () => setView(second) };
  const headEl = desk
    ? <MatchupHeadDesk {...head} under={under} boxLink onTeam={onTeam} />
    : <MatchupHead {...head} screen tapBlock under={under} onTeam={onTeam} />;

  if (view) {
    const s = sideOf(view);
    return (
      <div>
        {headEl}
        <button type="button" onClick={() => setView(null)} className={`block w-full text-left font-bold text-primary ${desk ? "border-b border-border px-6 pb-2 pt-2.5 text-[13px]" : "px-3.5 pt-2.5 text-[13px]"}`}>‹ Back to Matchup</button>
        <div className={desk ? "px-5 pb-4 pt-2" : ""}>
          <div className={`flex items-baseline gap-2.5 ${desk ? "my-2 justify-start" : "justify-between px-3.5 pb-1.5 pt-4"}`}>
            <span className={`font-display leading-none text-secondary ${desk ? "text-[19px]" : "text-[20px]"}`}>{s?.name} Box Score</span>
            <span className="text-[12px] text-muted-foreground">Sorted by points</span>
          </div>
          {s?.box && <TeamBox side={s} desk={desk} />}
        </div>
      </div>
    );
  }

  const ctrl = <ControlLine desk={desk} {...day.control(weekNav)} />;
  const lineups = mode === "week" ? (<>
    <SubBar title="Hitters" />
    <LineupRows first={weekCells(A, false)} second={weekCells(B, false)} day={false} desk={desk} />
    <SubBar title="Pitchers" />
    <LineupRows first={weekCells(A, true)} second={weekCells(B, true)} day={false} desk={desk} />
  </>) : (dayA && dayB ? (<>
    <SubBar title="Hitters" />
    <LineupRows first={dayCells(dayA, false)} second={dayCells(dayB, false)} day desk={desk} />
    <SubBar title="Pitchers" />
    <LineupRows first={dayCells(dayA, true)} second={dayCells(dayB, true)} day desk={desk} />
  </>) : <DayWait failed={day.failed} />);
  const { rows: summaryRows, median: medianRow } = pointsSummary(d, first, day);
  const summary = <Summary firstName={aName} secondName={bName} rows={summaryRows} desk={desk} median={medianRow} />;

  if (desk) {
    return (
      <div>
        {headEl}
        {ctrl}
        <div className="grid gap-6 px-5 pb-[18px]" style={{ gridTemplateColumns: "minmax(0,1fr) 320px" }}>
          <div className="min-w-0">{lineups}</div>
          <div className="min-w-0">
            <div className="mb-1.5 mt-0.5 font-display text-[19px] leading-none text-secondary">{mode === "week" ? "Where the Points Came From" : `${date ? fmtDay(date) : ""} Points`}</div>
            {summary}
            {side}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div>
      {headEl}
      {ctrl}
      <div className="mt-2">{lineups}</div>
      {summary}
      <div className="px-3 pt-2.5 text-center text-[11.5px] text-muted-foreground">Tap a team at the top for its box score.</div>
    </div>
  );
}
