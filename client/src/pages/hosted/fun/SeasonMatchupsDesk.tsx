import { siteName } from "../../../../../league-site/identity";
/**
 * A past season's Matchups on the desktop: the week's games in rows, the leader on the left in navy
 * with the categories each team won between the scores, and every category behind the row's arrow. The week lives in the
 * link (./LeagueHistoryHub). The phone keeps PastMatchups.
 */
import { useMemo } from "react";
import { ChevronDown } from "lucide-react";
import { standingValueText } from "@shared/hosted/archivedSeason";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import type { HistoryGame, HistoryStandingRow } from "@shared/hosted/historyShapes";
import { leftSide } from "@shared/hosted/matchupOrder";
import { FOCUS, LoadError, SeasonBody } from "./AppShell";
import { CatBoxes } from "./CatBoxes";
import { Card, CardHead } from "./DesktopShell";
import { DeskCircle } from "./historyDesk";
import { LineStepper, TeamName } from "./seasonDesk";
import { useSeasonMatchups, useSeasonSummary } from "./historyQueries";
import { FRAME_CELL, FRAME_TH, KeyMark } from "./leagueFrame";
import { useLeagueScoring } from "./leagueScoring";
import { evenStatWidth } from "./leagueStats";
import { useOpenRows } from "./MatchupLines";
import { fmtCatValue, historyWeekStage, ordinal } from "./numbers";
import { catLabel, orderAllCats } from "./rosterRow";
import type { SeasonFinalProps } from "./SeasonFinal";

type Side = "a" | "b";
type Team = HistoryGame["a"];

/** Every category in one game, a row a team, the winner of each in green. */
function GameLines({ result, cats, left, right }: { result: Extract<HistoryGame["result"], { kind: "h2h_categories" }>; cats: string[]; left: { name: string; side: Side }; right: { name: string; side: Side } }) {
  const sctx = useLeagueScoring();
  const by = new Map(result.perCategory.map((c) => [String(c.cat), c]));
  const shown = cats.filter((c) => by.has(c));
  const text = (c: string, s: Side) => fmtCatValue(by.get(c)![s], c);
  const w = evenStatWidth(shown.map((c) => catLabel(c, sctx)), [left, right].map((t) => shown.map((c) => text(c, t.side))), { pad: 14, min: 40 });
  const cell = (last: boolean) => `whitespace-nowrap border-b border-border/70 py-2 text-right text-[13px] tabular-nums ${last ? "pr-5 pl-1.5" : "px-1.5"}`;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr>
          <th className={`${FRAME_CELL.navy.first} ${FRAME_TH.navy} border-b py-2 pr-2.5 text-left text-[12px] font-bold`}>Team</th>
          {shown.map((c, i) => <th key={c} style={{ width: w }} className={`${FRAME_TH.navy} whitespace-nowrap border-b py-2 text-right text-[12px] font-bold ${i === shown.length - 1 ? "pl-1.5 pr-5" : "px-1.5"}`}>{catLabel(c, sctx)}</th>)}
        </tr></thead>
        <tbody>{[left, right].map((t) => (
          <tr key={t.side}>
            <td className={`${FRAME_CELL.navy.first} border-b border-border/70 py-2 pr-2.5 text-[13px] font-semibold text-primary`}>{t.name}</td>
            {shown.map((c, i) => <td key={c} className={`${cell(i === shown.length - 1)} ${by.get(c)!.winner === t.side ? "font-bold text-primary" : ""}`}>{text(c, t.side)}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function SeasonMatchupsDesk({ leagueId, season, myFranchiseId, flogo, categories, onTeam, week, onWeek }: Pick<SeasonFinalProps, "leagueId" | "season" | "myFranchiseId" | "flogo" | "onTeam" | "onWeek"> & { categories: string[]; /** Null, or a week the season lacks, shows the last. */ week: number | null }) {
  const sctx = useLeagueScoring();
  const sq = useSeasonSummary(leagueId, season);
  const q = useSeasonMatchups(leagueId, season);
  const lines = useOpenRows("compact", myFranchiseId);
  const m = q.data?.matchups ?? null;
  const weeks = m?.weeks ?? [];
  const w = weeks.find((x) => x.week === week) ?? weeks[weeks.length - 1] ?? null;
  const at = w ? weeks.indexOf(w) : -1;
  const rowOf = useMemo(() => new Map<string, HistoryStandingRow>((sq.data?.standings?.rows ?? []).map((r) => [r.teamKey, r])), [sq.data]);
  const cats = orderAllCats((m?.categories?.length ? m.categories : categories).map(String), sctx);
  const boxed = m?.format === "h2h_categories" && cats.length > 0;
  const stage = w ? historyWeekStage(w) : null;
  const when = w?.start && w.end ? `${fmtIsoMonthDay(w.start)} to ${fmtIsoMonthDay(w.end)}` : null;
  const busy = sq.isPlaceholderData || q.isPlaceholderData;
  const line = (words: string) => <p className="px-5 py-4 text-[13px] text-muted-foreground">{words}</p>;

  const sub = (t: Team) => { const r = rowOf.get(t.teamKey); return r ? [standingValueText(r, false, fmtCatValue), r.rank ? ordinal(r.rank) : null].filter(Boolean).join(" · ") : t.manager ?? ""; };
  const name = (t: Team, right: boolean) => (
    <div className={`min-w-0 ${right ? "text-right" : ""}`}>
      <span className="text-[13px]"><TeamName id={t.franchiseId} name={t.name} onTeam={onTeam} className={right ? "text-right" : ""} /></span>
      <span className="mt-0.5 block text-[12px] text-muted-foreground">{sub(t)}</span>
    </div>
  );
  const score = (g: HistoryGame, s: Side, left: boolean) => {
    const r = g.result;
    const v = r.kind === "h2h_points" ? fmtCatValue(s === "a" ? r.a : r.b) : r.kind === "bye" ? "" : String(s === "a" ? r.wins : r.losses);
    return <span className={`font-display text-[28px] leading-none tabular-nums ${left ? "text-right text-secondary dark:text-foreground" : "text-primary"}`}>{v}</span>;
  };
  const grid = boxed ? "minmax(0,1fr) 34px 34px 260px 34px 34px minmax(0,1fr) 30px" : "minmax(0,1fr) 34px 84px 40px 84px 34px minmax(0,1fr)";
  const info = (
    <>
      {boxed && <><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-secondary">The team on the left won it</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-primary">The team on the right won it</KeyMark><KeyMark className="h-[11px] w-[11px] rounded-[2px] bg-muted-foreground/30">Tied</KeyMark><span>The arrow opens every category.</span></>}
      <span>{q.data?.fromArchive ? `Played on ${siteName()}. Team names as they were at the end of the season.` : "From the league's imported seasons. Team names as they were that year; a team linked to a current franchise carries its logo."}</span>
    </>
  );
  return (
    <Card>
      <CardHead title={`${season} Matchups`} info={w ? info : undefined} right={w ? <>
        <span className="text-[12px] text-muted-foreground">{[stage, when].filter(Boolean).join(" · ")}</span>
        <LineStepper navy unit="week" label={`Week ${w.week}`} onPrev={at > 0 ? () => onWeek(weeks[at - 1].week) : undefined} onNext={at < weeks.length - 1 ? () => onWeek(weeks[at + 1].week) : undefined} />
      </> : undefined} />
      {q.isLoading ? line(`Loading ${season}.`) : q.isError ? <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} /> : !w ? line(`No matchups are stored for ${season}.`) : (
        <SeasonBody busy={busy}>
          {w.games.map((g, i) => {
            const mine = !!myFranchiseId && (g.a.franchiseId === myFranchiseId || g.b?.franchiseId === myFranchiseId);
            // The one order rule every matchup uses (shared/hosted/matchupOrder).
            const flip = !!g.b && leftSide(g.result, myFranchiseId, g.a.franchiseId, g.b.franchiseId) === "b";
            const L = flip ? g.b! : g.a, R = flip ? g.a : g.b;
            const ls: Side = flip ? "b" : "a", rs: Side = flip ? "a" : "b";
            const id = `${season}-${w.week}-${i}`;
            const result = boxed && R && g.result.kind === "h2h_categories" ? g.result : null;
            // The viewer's own game opens with its categories showing, so for it a click closes them.
            const open = !!result && lines.isOpen(id, mine) !== mine;
            return (
              <div key={id}>
                <div className={`grid items-center gap-2.5 px-5 py-[11px] ${open ? "" : "border-b border-border/70"} ${mine ? "bg-primary/10" : ""}`} style={{ gridTemplateColumns: grid }}>
                  {name(L, true)}
                  <DeskCircle id={L.franchiseId ?? null} former={!L.franchiseId} name={L.name} flogo={flogo} size={34} />
                  {score(g, ls, true)}
                  {result ? <CatBoxes result={result} categories={cats} flip={flip} size="wide" fill /> : <span className="text-center text-[12px] text-muted-foreground">{R ? "vs" : ""}</span>}
                  {R ? score(g, rs, false) : <span />}
                  {R ? <DeskCircle id={R.franchiseId ?? null} former={!R.franchiseId} name={R.name} flogo={flogo} size={34} /> : <span />}
                  {R ? name(R, false) : <span className="text-[13px] text-muted-foreground">Bye</span>}
                  {boxed && (result ? (
                    <button type="button" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} every category, ${L.name} and ${R!.name}`} onClick={() => lines.toggle(id, mine)} className={`flex h-7 w-7 items-center justify-center rounded-md border border-border bg-background text-foreground ${FOCUS}`}><ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} /></button>
                  ) : <span />)}
                </div>
                {open && result && <GameLines result={result} cats={cats} left={{ name: L.name, side: ls }} right={{ name: R!.name, side: rs }} />}
              </div>
            );
          })}
        </SeasonBody>
      )}
    </Card>
  );
}
