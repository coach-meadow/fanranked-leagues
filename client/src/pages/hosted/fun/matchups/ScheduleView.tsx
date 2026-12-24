/**
 * The Matchups tab's schedule: every week in a list down the left with the
 * viewer's opponent and score, and the picked week beside it. A category league compares the two teams number to number
 * with an arrow to the winner; a points league shows the stats behind each side and every score of the week split into
 * hitters and pitchers. The splits come from each matchup's own box score, read when its week is picked.
 */
import { useQueries } from "@tanstack/react-query";
import { derivedStat, type StatLine } from "@shared/hosted/scoringFormats";
import { categoriesWon, isTeamGame, matchupOrder, periodLetter, periodRecord, weekLetter } from "@shared/hosted/matchupOrder";
import { weekScores } from "@shared/hosted/pointsMatchup";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { rowsToDraw } from "@shared/hosted/seasonSchedule";
import { opponentsPerPeriodOf } from "@shared/hosted/standings";
import { FOCUS, etToday, fmtPts, fmtRecord, fmtStat } from "../AppShell";
import { splitCats } from "../CatBoxes";
import { Card, CardHead } from "../DesktopShell";
import { FrameBand, KeyMark } from "../leagueFrame";
import { bigScore } from "../leagueHooks";
import { useLeagueScoring } from "../leagueScoring";
import { MatchupRows, TrimmedNote, weekRows, weekStatus } from "../LeagueHome";
import { leadOf, withIp } from "../MatchupDetail";
import { fmtCatValue } from "../numbers";
import { matchupRecapKey } from "../prefetch";
import { catLabel } from "../rosterRow";
import { teamInitials } from "../teamInitials";
import { PageTabs, VsHead, spanText, type MatchupsPage } from "./parts";

type Side = "a" | "b";
const TONE = { W: "text-primary", L: "text-destructive", T: "text-muted-foreground" } as const;

export function ScheduleView({ p }: { p: MatchupsPage }) {
  return (
    <Card>
      <CardHead title="Schedule" />
      <PageTabs p={p} />
      <div className="grid" style={{ gridTemplateColumns: "288px minmax(0,1fr)" }}>
        <div className="border-r border-border" role="group" aria-label="Weeks">{p.weeks.map((w) => <WeekButton key={w} p={p} week={w} />)}</div>
        <div className="min-w-0"><PickedWeek p={p} /></div>
      </div>
    </Card>
  );
}

/** A week in the list: the viewer's opponent, then the score from the viewer's side, or the day it starts. */
function WeekButton({ p, week }: { p: MatchupsPage; week: number }) {
  const { rows } = weekRows(p.d, week);
  const games = rows.filter((m: any) => isTeamGame(m, p.me));
  const m = games[0] ?? rows[0];
  const on = week === p.week;
  const starts = m?.startsOn ? fmtIsoMonthDay(String(m.startsOn).slice(0, 10)) : "";
  let name = "", score = starts, tone: string = TONE.T;
  if (games.length > 1) {
    const rec = periodRecord(games, p.me!, !p.oneWin && !p.points), letter = periodLetter(games, p.me!);
    name = `${games.length} Opponents`;
    if (rec.games > 0) { score = fmtRecord(rec); tone = letter ? TONE[letter] : TONE.T; }
  } else if (games.length === 1) {
    const o = matchupOrder(m, p.me);
    name = o.right ? p.d.fname(o.right) : "Bye";
    if (o.right && m.result) { score = `${bigScore(m.result, o.leftSide)}-${bigScore(m.result, o.rightSide)}`; tone = TONE[weekLetter(m.result, o.leftSide)]; }
  }
  return (
    <button type="button" data-no-touch-target aria-pressed={on} onClick={() => p.setWeek(week)} {...p.weekIntent(week)}
      className={`grid w-full items-center gap-2 border-b border-border/70 py-2 pl-5 pr-3.5 text-left text-[12.5px] ${FOCUS} ${on ? "bg-primary/10 shadow-[inset_3px_0_hsl(var(--primary))]" : "hover:bg-muted/50"}`} style={{ gridTemplateColumns: "56px minmax(0,1fr) auto" }}>
      <b className="whitespace-nowrap">{rows.some((x: any) => x.playoffRound) ? "Playoff" : p.weekLabel(week)}</b>
      <span className="leading-tight [overflow-wrap:anywhere]">{name}</span>
      <b className={`whitespace-nowrap tabular-nums ${tone}`}>{score}</b>
    </button>
  );
}

function PickedWeek({ p }: { p: MatchupsPage }) {
  const w = weekRows(p.d, p.week);
  const perPeriod = opponentsPerPeriodOf(p.league.settings);
  const draw = rowsToDraw(w.rows, p.me, perPeriod);
  // With one opponent the viewer's own matchup leads; with several, they all read as rows.
  const own = perPeriod <= 1 || w.rows.some((m: any) => m.playoffRound) ? w.rows.find((m: any) => isTeamGame(m, p.me)) ?? null : null;
  const others = draw.rows.filter((m: any) => m !== own);
  const started = w.rows.filter((m: any) => m.franchiseB && m.result);
  // One read a matchup, the same one This Week opens, only for the picked week and only in a points league.
  const splitRows = p.points && !draw.trimmed ? started : [];
  const recaps = useQueries({ queries: splitRows.map((m: any) => ({ queryKey: [matchupRecapKey(p.league.id, m, etToday())], staleTime: 60_000 })) });
  const recapOf = (m: any): any => recaps[splitRows.indexOf(m)]?.data ?? null;
  const span = spanText(w.rows[0]);
  return (
    <>
      <FrameBand className="justify-between border-t-0">
        <span>{p.weekLabel(p.week)}</span>
        <span className="flex items-center gap-3 font-normal text-muted-foreground"><span>{span}{span ? ", " : ""}{weekStatus(w)}</span>{own?.franchiseB && <button type="button" data-no-touch-target onClick={() => p.openMatchup(own.id, p.week)} className={`font-semibold text-primary ${FOCUS}`}>Open Matchup</button>}</span>
      </FrameBand>
      {p.periodLine(w.rows)}
      {own && <VsHead p={p} m={own} small />}
      {own?.result?.perCategory && <CatCompare p={p} m={own} />}
      {own && p.points && <PointsCompare p={p} m={own} recap={recapOf(own)} />}
      {others.length > 0 && own && <FrameBand>Other Matchups</FrameBand>}
      <TrimmedNote draw={draw} />
      <MatchupRows d={p.d} rows={others} leaderRows={w.rows} myFranchiseId={p.me} onOpen={(id) => p.openMatchup(id, p.week)} categories={p.cats} pointsFormat={p.points} allFinal={w.allFinal} />
      {splitRows.length > 0 && <EveryScore p={p} rows={splitRows} recapOf={recapOf} />}
    </>
  );
}

/** Each category's two numbers beside each other, an arrow to the winner, and how many each team won in the heads. */
function CatCompare({ p, m }: { p: MatchupsPage; m: any }) {
  const sctx = useLeagueScoring();
  const o = matchupOrder(m, p.me);
  const per: { cat: string; a: number | null; b: number | null; winner: string }[] = m.result.perCategory;
  const byCat = new Map(per.map((c) => [String(c.cat), c]));
  const { hit, pit } = splitCats(per.map((c) => String(c.cat)), sctx);
  const grid = { gridTemplateColumns: "minmax(0,1fr) 74px 34px 74px" };
  const half = (label: string, cats: string[]) => cats.length > 0 && (
    <div key={label} className="min-w-0">
      <div className="grid h-[33px] items-center border-b border-border bg-muted/60 px-5 text-[13px] font-semibold text-secondary dark:text-foreground" style={grid}>
        <span>{label}</span>
        <span className="text-center">{teamInitials(p.d.fname(o.left))} {categoriesWon(per, cats, o.leftSide)}</span><span />
        <span className="text-center">{teamInitials(p.d.fname(o.right!))} {categoriesWon(per, cats, o.rightSide)}</span>
      </div>
      {cats.map((c) => {
        const r = byCat.get(c)!;
        const l = r.winner === o.leftSide, g = r.winner === o.rightSide;
        return (
          <div key={c} className="grid h-[33px] items-center border-b border-border/60 px-5 text-[13.5px] tabular-nums text-muted-foreground" style={grid}>
            <span className="font-semibold text-secondary dark:text-foreground">{catLabel(c, sctx)}</span>
            <span className={`text-center ${l ? "font-bold text-secondary dark:text-foreground" : ""}`}>{fmtCatValue(r[o.leftSide], c)}</span>
            <span aria-label={l ? `${p.d.fname(o.left)} won` : g ? `${p.d.fname(o.right!)} won` : "Tied"} className={`text-center text-[11px] ${l ? "text-secondary dark:text-foreground" : g ? "text-primary" : ""}`}>{l ? "◀" : g ? "▶" : "="}</span>
            <span className={`text-center ${g ? "font-bold text-primary" : ""}`}>{fmtCatValue(r[o.rightSide], c)}</span>
          </div>
        );
      })}
    </div>
  );
  return <div className="grid grid-cols-2 [&>div+div]:border-l [&>div+div]:border-border">{half("Hitting", hit)}{half("Pitching", pit)}</div>;
}

const HIT: [string, string][] = [["R", "R"], ["HR", "HR"], ["RBI", "RBI"], ["SB", "SB"], ["AVG", "AVG"]];
const PIT: [string, string][] = [["W", "W"], ["K_P", "K"], ["SV", "SV"], ["QS", "QS"], ["ERA", "ERA"]];

/** A points matchup's two halves: each side's hitter and pitcher points, then the stats behind them. */
function PointsCompare({ p, m, recap }: { p: MatchupsPage; m: any; recap: any }) {
  const o = matchupOrder(m, p.me);
  const L = recap?.[o.leftSide]?.box, R = recap?.[o.rightSide]?.box;
  if (!L || !R) return null;
  const grid = { gridTemplateColumns: "1fr 90px 1fr" };
  const half = (label: string, pitcher: boolean) => {
    const pts = [L, R].map((b) => Number(pitcher ? b.pitPts : b.hitPts) || 0);
    const line = (b: any): StatLine => (pitcher ? withIp(b.pitTotal ?? {}) : b.hitTotal ?? {});
    const rows: [string, string, string][] = [[pitcher ? "IP" : "H/AB", leadOf(line(L), pitcher), leadOf(line(R), pitcher)], ...(pitcher ? PIT : HIT).map(([k, name]): [string, string, string] => [name, fmtStat(k, derivedStat(k, line(L)) ?? 0), fmtStat(k, derivedStat(k, line(R)) ?? 0)])];
    const head = (k: 0 | 1) => (pts[k] > pts[1 - k] ? "text-secondary dark:text-foreground" : "text-muted-foreground");
    return (
      <div key={label} className="min-w-0 tabular-nums">
        <div className="grid h-[31px] items-center border-b border-border bg-muted/60 px-5 text-[13px] font-bold" style={grid}><span className={head(0)}>{fmtPts(pts[0])}</span><span className="text-center font-semibold text-secondary dark:text-foreground">{label}</span><span className={`text-right ${head(1)}`}>{fmtPts(pts[1])}</span></div>
        {rows.map(([name, a, b]) => <div key={name} className="grid h-[31px] items-center border-b border-border/60 px-5 text-[13px]" style={grid}><span>{a}</span><span className="text-center text-[12.5px] font-semibold text-secondary dark:text-foreground">{name}</span><span className="text-right">{b}</span></div>)}
      </div>
    );
  };
  return <div className="grid grid-cols-2 [&>div+div]:border-l [&>div+div]:border-border">{half("Hitters", false)}{half("Pitchers", true)}</div>;
}

/** Every score of the week, best first, each one bar split into hitters and pitchers with both numbers printed. */
function EveryScore({ p, rows, recapOf }: { p: MatchupsPage; rows: any[]; recapOf: (m: any) => any }) {
  const list = weekScores(rows, (m: any, side: Side) => { const b = recapOf(m)?.[side]?.box; return b?.hitPts != null && b?.pitPts != null ? { hit: Number(b.hitPts), pit: Number(b.pitPts) } : null; });
  const split = list.some((r) => r.hit != null);
  const seg = "flex h-full items-center justify-center overflow-hidden whitespace-nowrap text-[11.5px] font-semibold";
  return (
    <>
      <FrameBand className="justify-between border-t"><span>Every Score, {p.weekLabel(p.week)}</span>{split && <span className="flex gap-3.5 font-normal"><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-secondary">Hitters</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-primary">Pitchers</KeyMark></span>}</FrameBand>
      <div className="py-1">
        {list.map((r, i) => (
          <div key={`${r.franchiseId}-${i}`} className={`grid items-center gap-2.5 px-5 py-[5px] text-[13px] ${r.franchiseId === p.me ? "bg-primary/10" : ""}`} style={{ gridTemplateColumns: "22px 130px minmax(0,1fr) 50px" }}>
            <span className="font-display text-[20px] leading-none tabular-nums text-primary">{i + 1}</span>
            <button type="button" data-no-touch-target onClick={() => p.onTeam(r.franchiseId)} className={`text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere] ${FOCUS}`}>{p.d.fname(r.franchiseId)}</button>
            <span className="flex h-[22px] overflow-hidden rounded-[4px]" style={{ width: `${r.share * 100}%` }}>
              {r.hit != null && r.pit != null
                ? <><i className={`${seg} bg-secondary not-italic text-secondary-foreground`} style={{ width: `${r.hitShare * 100}%` }}>{r.hitShare > 0.08 ? fmtPts(r.hit) : ""}</i><i className={`${seg} flex-1 bg-primary not-italic text-primary-foreground`}>{r.hitShare < 0.92 ? fmtPts(r.pit) : ""}</i></>
                : <i className={`${seg} w-full bg-muted-foreground/30`} />}
            </span>
            <b className="text-right tabular-nums">{fmtPts(r.total)}</b>
          </div>
        ))}
      </div>
    </>
  );
}
