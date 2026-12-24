/**
 * A past season's Final on the desktop: the podium and the bracket in the main column, the Season
 * Awards and the Season Marks in the side rail. The podium, the bracket and every award come from the season's own reads
 * (./historyQueries); the League tab keeps its podium (./PastSeasonHome).
 */
import type { CSSProperties, ReactNode } from "react";
import { standingValueText } from "@shared/hosted/archivedSeason";
import { playedBracketTree, type PlayedMatchup, type TreeRound } from "@shared/hosted/bracketTree";
import type { SeasonSummaryResponse } from "@shared/hosted/historyParts";
import type { HistoryStandingRow } from "@shared/hosted/historyShapes";
import { bracketLabelText, bracketNote, playedRoundText, winnerUnknownLine, type BracketGame, type BracketJson, type BracketRound } from "@shared/hosted/playoffBracket";
import { awardRows, mostPointsWords } from "@shared/hosted/seasonAwards";
import { missingSeasonViews, seasonAwardItems, seasonGapNote, SEASON_SOURCE_NOTE } from "@shared/hosted/seasonView";
import { plural } from "@shared/words";
import { SeasonBody } from "./AppShell";
import { Half, bend, HALF } from "./BracketTree";
import { CommishNotes } from "./CommishDecisions";
import { Card, CardHead } from "./DesktopShell";
import { DeskCircle } from "./historyDesk";
import { TeamName } from "./seasonDesk";
import { useSeasonAwards, useSeasonRecords } from "./historyQueries";
import { LeagueFrameProvider } from "./leagueFrame";
import { fmtCatValue } from "./numbers";

export interface SeasonFinalProps {
  leagueId: string;
  season: number;
  /** The season's summary; `busy` while it is still the last season's. */
  summary: SeasonSummaryResponse;
  busy: boolean;
  myFranchiseId: string | null;
  flogo: (fid: string) => string | null | undefined;
  onTeam?: (fid: string) => void;
  onWeek: (week: number) => void;
}

/** Where the season came from, without the period, for a head. */
export const sourceText = (s: SeasonSummaryResponse) => (s.source ? SEASON_SOURCE_NOTE[s.source].replace(/\.$/, "") : null);

const LINE = "text-[13px] text-muted-foreground";

export function SeasonFinal(p: SeasonFinalProps) {
  const { summary: s, season } = p;
  // The rail reads the season on screen: the last season's teams never stand beside this one's awards.
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="min-w-0"><SeasonBody busy={p.busy}>
        <Podium {...p} />
        {s.bracket && <Card><CardHead title={`${s.season} Playoffs`} info={<span>{bracketNote(s.bracket, s.standings?.format)}</span>} right={<span className="text-[12px] text-muted-foreground">{fieldText(s.bracket, s.standings?.rows.length ?? 0)}</span>} /><SeasonBracket {...p} bracket={s.bracket} /></Card>}
      </SeasonBody></div>
      <div className="min-w-0"><LeagueFrameProvider value="open">{!p.busy && s.season === season && <SeasonRail {...p} />}</LeagueFrameProvider></div>
    </div>
  );
}

const fieldText = (b: BracketJson, teams: number) => (teams > b.teams ? `${b.teams} of ${teams} teams` : plural(b.teams, "team"));

/** Each place's number, circle and name, second and third a step smaller than the champion between them. */
const PLACE = {
  1: { num: "text-[44px] text-[#A77F0A] dark:text-[#D9B23C]", face: 96, name: "text-[17px]" },
  2: { num: "text-[30px] text-[#5C6B85] dark:text-[#A9B4C3]", face: 72, name: "text-[14px]" },
  3: { num: "text-[30px] text-[#9A5A25] dark:text-[#CF8A52]", face: 60, name: "text-[14px]" },
} as const;

function Podium({ summary: s, myFranchiseId, flogo, onTeam }: SeasonFinalProps) {
  const rows = s.standings?.rows ?? [];
  const at = (k: string | null) => (k ? rows.find((r) => r.teamKey === k) ?? null : null);
  const points = s.standings?.format === "points";
  const gap = seasonGapNote(s.season, s.source, missingSeasonViews(s));
  const place = (r: HistoryStandingRow | null, n: 1 | 2 | 3) => (r ? (
    <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
      <span className={`font-display leading-none ${PLACE[n].num}`}>{n}</span>
      <DeskCircle id={r.franchiseId ?? null} former={!r.franchiseId} name={r.name} flogo={flogo} size={PLACE[n].face} />
      <TeamName id={r.franchiseId} name={r.name} onTeam={onTeam} className={PLACE[n].name} />
      <span className="text-[12px] text-muted-foreground">{[r.manager, r.franchiseId && r.franchiseId === myFranchiseId ? "You" : null].filter(Boolean).join(", ")}</span>
      <b className="text-[13px] tabular-nums">{standingValueText(r, points, (v) => `${fmtCatValue(v)} pts`)}</b>
    </div>
  ) : <div />);
  const first = at(s.podium.first);
  const unknown = s.standings?.winnerUnknown;
  return (
    <Card>
      <CardHead title={`${s.season} Final`} info={gap ? <span>{gap}</span> : undefined} right={<span className="text-[12px] text-muted-foreground">{sourceText(s)}</span>} />
      {first ? <div className="grid grid-cols-[1fr_1.2fr_1fr] items-end p-5">{place(at(s.podium.second), 2)}{place(first, 1)}{place(at(s.podium.third), 3)}</div>
        : <p className={`px-5 py-4 ${LINE}`}>{unknown ? winnerUnknownLine(s.season, unknown.finalists) : rows.length ? `No champion is named for ${s.season}.` : `No final standings are stored for ${s.season}.`}</p>}
      {!!s.notes?.length && <div className="px-5 pb-3"><CommishNotes notes={s.notes} /></div>}
    </Card>
  );
}

// ── The bracket ─────────────────────────────────────────────────────────────

const LABEL = "text-[12px] text-muted-foreground";
/** The champion's column, and the straight line that leads to it. */
const CHAMP = 120;

/** A past season's bracket: a column a round with a line from every game to the next, and the champion at the end. Place
 *  games and consolation games sit under it. */
export function SeasonBracket({ bracket, myFranchiseId, flogo, onTeam }: Pick<SeasonFinalProps, "myFranchiseId" | "flogo" | "onTeam"> & { bracket: BracketJson }) {
  const tree = playedBracketTree(bracket);
  const lastRound = bracket.rounds[bracket.rounds.length - 1];
  const champ = bracket.champion ? lastRound?.games.flatMap((g) => [g.a, g.b]).find((t) => t.teamKey === bracket.champion) ?? null : null;
  const roomy = tree.length <= 2;
  const side = (t: BracketGame["a"], tie: boolean, second: boolean) => {
    const mine = !!t.franchiseId && t.franchiseId === myFranchiseId;
    return (
      <div className={`flex min-h-[39px] items-center px-2.5 py-[7px] ${roomy ? "gap-2.5" : "gap-2"} ${second ? "border-t border-border/60" : ""} ${t.won ? "bg-primary/10" : ""}`}>
        <span className="w-3 shrink-0 text-center text-[13px] tabular-nums text-muted-foreground">{t.seed ?? ""}</span>
        <DeskCircle id={t.franchiseId ?? null} former={!t.franchiseId} name={t.name} flogo={flogo} size={24} />
        <span className="min-w-0 flex-1 text-[13px]"><TeamName id={t.franchiseId} name={t.name} onTeam={onTeam} className={mine ? "font-bold" : ""} /></span>
        <span className={`shrink-0 font-display text-[22px] leading-none tabular-nums ${t.won ? "text-primary" : tie ? "" : "text-muted-foreground"}`}>{t.score}</span>
      </div>
    );
  };
  const box = (g: BracketGame) => <div className="overflow-hidden rounded-lg border border-border bg-background">{side(g.a, g.tie, false)}{side(g.b, g.tie, true)}</div>;
  const byeBox = (key: string) => {
    const b = bracket.rounds.flatMap((r) => r.byes).find((x) => x.teamKey === key);
    return <div className="flex min-h-[39px] items-center gap-2 rounded-lg border border-dashed border-border px-2.5 py-[7px] text-[13px]"><span className="w-3 shrink-0 text-center tabular-nums text-muted-foreground">{b?.seed ?? ""}</span><span className="min-w-0 flex-1 font-semibold leading-tight [overflow-wrap:anywhere]">{b?.name}</span><span className="text-muted-foreground">Bye</span></div>;
  };
  // A game with the games that feed it on its left, as the live bracket draws them (./BracketTree).
  const stack = (rounds: TreeRound<PlayedMatchup>[], r: number, picks: number[], joins: boolean): ReactNode => (
    <div className="flex flex-col">
      {picks.map((k, i) => {
        const g = rounds[r].games[k];
        return (
          <div key={k} className="flex flex-1 items-center justify-end">
            {r > 0 && g.feeders.length > 0 && <>{stack(rounds, r - 1, g.feeders, true)}<Half trunk={null} soft /></>}
            <div className="my-2 w-[var(--round)] shrink-0" data-round={rounds[r].round}>
              <div className={`mb-[5px] ${LABEL}`}>{g.game?.game ? playedRoundText(bracket.rounds[r]) : `${playedRoundText(bracket.rounds[r]).split(",")[0]} Bye`}</div>
              {g.game?.game ? box(g.game.game) : g.game ? byeBox(g.game.franchiseA) : null}
              {/* The label's own height again, so the lines meet the box in its middle. */}
              <div aria-hidden className="h-[23px]" />
            </div>
            {joins && <Half trunk={bend(i, picks.length)} soft />}
          </div>
        );
      })}
    </div>
  );
  const gaps = Math.max(0, tree.length - 1) * HALF * 2 + (champ ? CHAMP + HALF * 2 : 0);
  // A place game reads by its place; a consolation game by its round.
  const place = bracket.rounds.flatMap((r) => r.games.filter((g) => g.kind !== "bracket").map((g) => ({ g, r })));
  const cons = bracket.rounds.flatMap((r) => r.consolation.map((g) => ({ g, r })));
  const small = (list: { g: BracketGame; r: Pick<BracketRound, "label" | "weeks"> }[], titled: boolean) => (
    <div className="grid grid-cols-2 gap-x-9 gap-y-3">
      {list.map(({ g, r }, i) => <div key={i} className="min-w-0"><div className={`mb-[5px] ${LABEL}`}>{titled && g.label ? `${bracketLabelText(g.label)}, Week ${g.week}` : playedRoundText({ label: "Consolation", weeks: r.weeks })}</div>{box(g)}</div>)}
    </div>
  );
  return (
    <div className="px-5 py-3">
      {tree.length > 0 && (
        <div className="overflow-x-auto [container-type:inline-size]">
          <div className="flex w-max items-center" style={{ "--round": `clamp(${roomy ? 220 : 168}px, calc((100cqw - ${gaps}px) / ${tree.length}), 420px)` } as CSSProperties}>
            {stack(tree, tree.length - 1, tree[tree.length - 1].games.map((_, k) => k), !!champ)}
            {champ && (
              <><Half trunk={null} soft /><div className="flex shrink-0 flex-col items-center gap-1.5 text-center" style={{ width: CHAMP }}>
                <DeskCircle id={champ.franchiseId ?? null} former={!champ.franchiseId} name={champ.name} flogo={flogo} size={64} />
                <span className={LABEL}>Champion</span>
                <span className="text-[13px]"><TeamName id={champ.franchiseId} name={champ.name} onTeam={onTeam} /></span>
              </div></>
            )}
          </div>
        </div>
      )}
      {place.length > 0 && <div className="mt-3 border-t border-border/70 pt-3">{small(place, true)}</div>}
      {cons.length > 0 && (
        <details className="mt-3 border-t border-border/70 pt-3">
          <summary className="cursor-pointer text-[12px] font-semibold text-muted-foreground">Consolation Games ({cons.length})</summary>
          <div className="mt-2.5">{small(cons, false)}</div>
        </details>
      )}
    </div>
  );
}

// ── The rail ────────────────────────────────────────────────────────────────

function SeasonRail({ leagueId, season, summary: s, flogo, onTeam, onWeek }: SeasonFinalProps) {
  // A season with no matchups (roto, season points) has no Top Week, no marks and no record book to read.
  const marked = s.tabs.includes("matchups");
  const aq = useSeasonAwards(leagueId, season);
  const rq = useSeasonRecords(leagueId, season, { enabled: marked });
  const lines = marked ? rq.data?.lines ?? [] : [];
  const points = s.standings?.format === "points";
  const h2hPoints = s.standings?.format === "h2h_points";
  // Both reads first, so the list never grows after it shows; a record book that failed leaves the awards their own.
  const items = aq.data && (!marked || rq.data || rq.isError)
    ? seasonAwardItems(awardRows(aq.data.awards, aq.data.state), lines, s.standings?.rows ?? [], (r) => standingValueText(r, points, (v) => `${fmtCatValue(v)} pts`), (r) => (points || h2hPoints ? (r.pointsFor != null ? `${fmtCatValue(r.pointsFor)} pts` : null) : aq.data?.mostPointsText ?? mostPointsWords(s.standings?.format, r.pointsFor) ?? null))
    : [];
  const week = (n: number, text: string) => <button type="button" onClick={() => onWeek(n)} className="font-semibold text-primary hover:underline">{text}</button>;
  return (
    <>
      {items.length > 0 && (
        <Card>
          <CardHead title="Season Awards" />
          {items.map((i) => (
            <div key={i.key} className="flex items-center gap-2.5 border-b border-border/70 py-2.5 text-[13px]">
              <DeskCircle id={i.franchiseId ?? null} former={!i.franchiseId} name={i.name} flogo={flogo} size={34} />
              <span className="min-w-0 flex-1 leading-tight"><b className="mb-0.5 block">{i.label}</b><TeamName id={i.franchiseId} name={i.name} onTeam={onTeam} /></span>
              {(i.value || i.week != null) && <span className="shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{i.value}{i.week != null && <>{i.value ? ", " : ""}{week(i.week, `Week ${i.week}`)}</>}</span>}
            </div>
          ))}
        </Card>
      )}
      {lines.length > 0 && (
        <Card>
          <CardHead title="Season Marks" />
          {lines.map((l) => (
            <div key={l.key + l.label} className="flex items-center gap-3 border-b border-border/70 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1 leading-tight">
                <span className="mb-1 block text-[12px] text-muted-foreground">{l.label}</span>
                <TeamName id={l.franchiseId} name={l.name} onTeam={onTeam} />{l.detail && <span className="text-[12px] text-muted-foreground"> {l.detail}</span>}
              </span>
              <span className="shrink-0 text-right"><span className="block font-display text-[22px] leading-none tabular-nums">{l.value}</span>{l.week != null && <span className="mt-1 block text-[12px]"><button type="button" onClick={() => onWeek(l.week!)} className="font-semibold text-primary hover:underline">Week {l.week} <span aria-hidden>›</span></button></span>}</span>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
