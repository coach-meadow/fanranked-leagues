/**
 * What the desktop Matchups tab's screens share: the page's facts, the tabs, the week stepper
 * for a card's head, and the two teams either side of the score. Display only.
 */
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { categoryTies, matchupOrder } from "@shared/hosted/matchupOrder";
import { sideOutcome } from "@shared/hosted/bracket";
import { Avatar, FOCUS, fmtDay, fmtPts, fmtRecord, ordinal, type StepIntent } from "../AppShell";
import { FrameTabs, useLeagueFrame } from "../leagueFrame";
import { bigScore } from "../leagueHooks";
import { tiesLabel } from "../MatchupHead";
import { teamInitials } from "../teamInitials";

export type MatchupsView = "week" | "schedule" | "playoffs";

/** The page's facts, handed down by the league page. */
export interface MatchupsPage {
  /** useDynasty's read: matchups, live, rows (standings order), standings, fname, flogo, ctx. */ d: any;
  league: any; isCommissioner: boolean; me: string | null; cats: string[]; points: boolean; /** One win a week (h2hMode most_categories). */ oneWin: boolean;
  onTeam: (id: string) => void; weekLabel: (week: number) => string;
  /** "Your Week: 4-2 Against 7 Opponents", where a period has several. */ periodLine: (rows: any[]) => ReactNode;
  weeks: number[]; week: number; setWeek: (week: number) => void; weekIntent: (week: number) => StepIntent;
  /** The matchup in view (the link's `matchup`), and how to change it. */ picked: string | null; setPicked: (id: string | null) => void; openMatchup: (id: string, week: number) => void;
  view: MatchupsView; setView: (v: MatchupsView) => void; /** The league plays a bracket. */ playoffs: boolean;
}

export const spanText = (m: any) => (m?.startsOn && m?.endsOn ? `${fmtDay(String(m.startsOn).slice(0, 10))} to ${fmtDay(String(m.endsOn).slice(0, 10))}` : "");

/** "239-127-30, 1st" (or "812.5 pts, 3rd") for a team. */
export function recordText(d: any): (id: string) => string {
  const at = new Map<string, number>(d.rows.map((r: any, i: number) => [r.franchiseId, i]));
  return (id) => {
    const i = at.get(id);
    if (i == null) return "";
    const r = d.rows[i];
    return `${d.standings?.kind === "h2h" ? fmtRecord(r) : `${fmtPts(Number(r.points ?? 0))} pts`}, ${ordinal(i + 1)}`;
  };
}

export function PageTabs({ p }: { p: MatchupsPage }) {
  const items: { key: MatchupsView; label: string }[] = [{ key: "week", label: "This Week" }, { key: "schedule", label: "Schedule" }, ...(p.playoffs ? [{ key: "playoffs" as const, label: "Playoffs" }] : [])];
  return <FrameTabs label="Matchups View" items={items} active={p.view} onChange={p.setView} />;
}

/** A small bordered stepper; in a navy head it takes the head's light colors. */
export function MiniStepper({ label, onPrev, onNext, prevIntent, nextIntent, inHead = false }: { label: string; onPrev?: () => void; onNext?: () => void; prevIntent?: StepIntent; nextIntent?: StepIntent; inHead?: boolean }) {
  const frame = useLeagueFrame();
  const navy = inHead && frame === "navy";
  const btn = `flex h-[30px] w-7 items-center justify-center disabled:cursor-default disabled:opacity-35 ${FOCUS}`;
  return (
    <span className={`inline-flex items-center overflow-hidden rounded-[7px] border text-[12px] font-semibold ${navy ? "border-[#50648A] text-white" : "border-border bg-background"}`}>
      <button type="button" aria-label="Previous" disabled={!onPrev} onClick={onPrev} {...(onPrev ? prevIntent : {})} className={btn}><ChevronLeft className="h-4 w-4" /></button>
      <span className="min-w-[62px] whitespace-nowrap px-2 text-center">{label}</span>
      <button type="button" aria-label="Next" disabled={!onNext} onClick={onNext} {...(onNext ? nextIntent : {})} className={btn}><ChevronRight className="h-4 w-4" /></button>
    </span>
  );
}

/** The week stepper and the week's dates, at the right of This Week's head. */
export function WeekSteps({ p, matchup }: { p: MatchupsPage; matchup: any }) {
  const at = p.weeks.indexOf(p.week);
  const to = (w: number | undefined) => (w == null ? undefined : () => p.setWeek(w));
  const prev = at > 0 ? p.weeks[at - 1] : undefined, next = at >= 0 ? p.weeks[at + 1] : undefined;
  return (
    <span className="flex items-center gap-3">
      <span className="text-[12px] text-muted-foreground">{spanText(matchup)}</span>
      <MiniStepper inHead label={p.weekLabel(p.week)} onPrev={to(prev)} onNext={to(next)} prevIntent={prev != null ? p.weekIntent(prev) : undefined} nextIntent={next != null ? p.weekIntent(next) : undefined} />
    </span>
  );
}

const OUTCOME = { win: ["Win", "text-primary"], loss: ["Loss", "text-destructive"], tie: ["Tie", "text-muted-foreground"] } as const;

/**
 * Both teams either side of the score: the viewer, else the leader, on the left. A one-win league says Win, Loss or Tie
 * after each record. `onSide` makes a team's block open that side (the points screen's box score); otherwise its name
 * opens the team.
 */
export function VsHead({ p, m, result = m.result, status, under, onSide, small = false }: { p: MatchupsPage; m: any; result?: any; status?: ReactNode; under?: ReactNode; onSide?: (side: "a" | "b") => void; small?: boolean }) {
  const o = matchupOrder({ ...m, result }, p.me);
  const rec = recordText(p.d);
  const ties = categoryTies(result);
  const team = (id: string, side: "a" | "b", right: boolean) => {
    const name = p.d.fname(id);
    const out = p.oneWin ? sideOutcome(result, side) : null;
    const nameCls = `block font-semibold leading-tight [overflow-wrap:anywhere] ${small ? "text-[14.5px]" : "text-[16px]"} ${id === p.me || small ? "font-bold text-foreground" : "text-primary"}`;
    const body = (
      <span className={`flex min-w-0 items-center gap-3 ${right ? "flex-row-reverse text-right" : "text-left"}`}>
        <Avatar text={teamInitials(name)} src={p.d.flogo(id)} size={small ? 34 : 46} textSize={small ? 11 : 14} title={name} teamId={id} />
        <span className="min-w-0">
          {onSide ? <span className={nameCls}>{name}</span> : <button type="button" data-no-touch-target onClick={() => p.onTeam(id)} className={`${nameCls} ${right ? "w-full text-right" : "text-left"} hover:underline ${FOCUS}`}>{name}</button>}
          <span className="block pt-0.5 text-[12px] tabular-nums text-muted-foreground">{rec(id)}{out && <>, <b className={OUTCOME[out][1]}>{OUTCOME[out][0]}</b></>}</span>
          {onSide && <span className="block pt-0.5 text-[12px] font-semibold text-primary">Box Score</span>}
        </span>
      </span>
    );
    return onSide ? <button type="button" data-no-touch-target onClick={() => onSide(side)} className={`min-w-0 rounded-md ${right ? "justify-self-end" : "justify-self-start"} ${FOCUS}`}>{body}</button> : body;
  };
  const num = (side: "a" | "b") => <span className={sideOutcome(result, side) === "loss" ? "text-muted-foreground/70" : "text-secondary dark:text-foreground"}>{result ? bigScore(result, side) : "-"}</span>;
  return (
    <div className={`grid items-center border-b border-border ${small ? "gap-3 px-5 py-3.5" : "gap-5 px-6 py-4"}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto minmax(0,1fr)" }}>
      {team(o.left, o.leftSide, false)}
      {o.right ? (
        <span className="text-center">
          <span className={`block whitespace-nowrap font-display leading-none tabular-nums ${small ? "text-[40px]" : "text-[48px]"}`}>{num(o.leftSide)}<span className="text-muted-foreground/70"> - </span>{num(o.rightSide)}</span>
          {under}
          {(status || ties > 0) && <span className="mt-0.5 flex items-center justify-center gap-1 text-[12px] text-muted-foreground">{status}{status && ties > 0 ? ", " : ""}{tiesLabel(ties)}</span>}
        </span>
      ) : <span className="text-[13px] text-muted-foreground">Bye</span>}
      {o.right ? team(o.right, o.rightSide, true) : <span />}
    </div>
  );
}
