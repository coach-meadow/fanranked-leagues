/**
 * The League tab's Standings card: each team's picture at full size, the place in
 * the display face, a green rule under the last playoff spot, and four views behind the head's switch. What the marks and
 * the records mean is behind the "i"; nothing explains itself under the table.
 */
import type { ReactNode } from "react";
import { standingsStarted } from "@shared/hosted/standings";
import { isPointsFormat } from "@shared/hosted/scoringFormats";
import { scheduleScoreLegend } from "@shared/hosted/seasonSchedule";
import { Avatar, fmtPts, fmtRecord, LoadError, RECORD_LEGEND } from "./AppShell";
import { BRACKET_INFO } from "./bracketView";
import { ResultDots, ResultDotsKey, weekResults } from "./CatBoxes";
import { CommishNotes } from "./CommishDecisions";
import { Card, CardHead, DeskTable, ViewTabs, type Col } from "./DesktopShell";
import { CUT_ROW, KeyMark, MY_ROW, useFramePad } from "./leagueFrame";
import { gbText } from "./leagueHooks";
import { BracketPanel, CategoryStandings, MyCategoriesCard, PointsStandings, RotoStandings, SeasonSchedule, WeekPointsCard } from "./lazyParts";
import { pctText } from "./rosterRow";
import { wltText } from "./ScoringExtras";
import { StandingsSkeleton } from "./Skeletons";
import { teamInitials } from "./teamInitials";

export type StandingsView = "standings" | "cats" | "schedule" | "playoffs";

/** What the card reads: the league page's own reads, handed down so nothing is fetched twice. */
export interface LeagueStandingsProps {
  league: any;
  /** useDynasty's read. */ d: any;
  myFranchiseId: string | null;
  isCommissioner: boolean;
  /** divisionView's groups, or null for a league with none. */ divs: { groups: { label: string; rows: any[] }[]; place: Map<string, number>; inField: Set<string>; leader: Map<string, any>; note: ReactNode } | null;
  /** useTeamActivity. */ ta: { moves: (fid: string) => number; waiverLabel: string | null; waiverText: (fid: string) => string; waiverNote: string };
  /** useBenchPoints. */ bench: { ready: boolean; map: Map<string, any> };
  /** usePlayoffOdds: how many teams make the playoffs. */ odds: { ready: boolean; spots: number };
  weekCount: number;
  view: StandingsView;
  onView: (v: StandingsView) => void;
  onTeam: (id: string) => void;
  /** Opens a matchup of the Schedule view. */ onMatchup?: (id: string, week: number) => void;
}

/** Each team's picture and season record for the playoff bracket, from the standings on the page. */
export const bracketTeamOf = (d: any) => (id: string) => {
  const r = d.rows.find((x: any) => x.franchiseId === id);
  return { logo: d.flogo(id), record: r && d.standings?.kind === "h2h" ? fmtRecord(r) : null };
};

/** A team in the first column: its picture, its name and, on the viewer's row, "You". */
export function StandingsTeam({ id, name, logo, mine, size = 40, onTeam }: { id?: string | null; name: string; logo?: string | null; mine: boolean; size?: number; onTeam?: (id: string) => void }) {
  const inner = (
    <span className="flex items-center gap-2.5">
      <Avatar text={teamInitials(name)} src={logo} size={size} title={name} teamId={id ?? undefined} />
      <span className="leading-tight"><span className="font-semibold text-primary">{name}</span>{mine && <span className="block pt-0.5 text-[12px] font-normal text-muted-foreground">You</span>}</span>
    </span>
  );
  return id && onTeam ? <button type="button" onClick={() => onTeam(id)} className="text-left">{inner}</button> : inner;
}

/** A place in the display face: green, or muted for a team outside the field (division standings) and before a game counts. */
export const placeNumber = (n: ReactNode, lit = true) => <span className={`font-display text-[20px] leading-none ${lit ? "text-primary" : "text-muted-foreground"}`}>{n}</span>;

/** What the marks in the table mean, for the "i". */
export function StandingsInfo({ s, cutSpots = 0, divs, bench, ta, views = false }: { /** The desktop card's own views for roto and season points. */ views?: boolean; s: any; /** the table's green rule; none drawn, none explained */ cutSpots?: number; divs: LeagueStandingsProps["divs"]; bench: boolean; ta: LeagueStandingsProps["ta"] }) {
  const h2h = s?.kind === "h2h";
  return (<>
    {cutSpots > 0 && <KeyMark className="h-0.5 w-[18px] bg-primary">Playoff Line, {cutSpots} Teams</KeyMark>}
    {h2h && <ResultDotsKey />}
    {h2h && <span>The newest week is on the right.</span>}
    {divs && <span>{divs.note}</span>}
    {h2h ? <span>{RECORD_LEGEND}{s.tiebreakerLine ? ` ${s.tiebreakerLine}` : ""}{s.median ? " The record includes a game against the league median each week." : ""}</span>
      : s?.kind === "roto" ? <><span>Classic roto: best in a category earns N points, worst earns 1; ties split.</span>{views && <><KeyMark style={{ background: "#1C3155" }}>Hitting Points</KeyMark><KeyMark style={{ background: "var(--brand-ink)" }}>Pitching Points</KeyMark><span>In By Category, green is a top-three spot.</span></>}</> : null}
    {views && (s?.kind === "roto" || s?.kind === "points") && <span>{s.kind === "roto" ? "This Week is the places gained or lost since the standings a week ago." : "Last Week is what a team added in the latest week on record."}</span>}
    {bench && <span>Optimal is the best legal lineup each day; Bench Pts is what it would have added.</span>}
    <span>Moves are adds, drops, claims and trades this season. {ta.waiverNote}</span>
    <CommishNotes notes={s?.notes} />
  </>);
}

function StandingsTable({ d, myFranchiseId, divs, ta, bench, cutSpots, weekCount, pointsFormat, onTeam }: Pick<LeagueStandingsProps, "d" | "myFranchiseId" | "divs" | "ta" | "bench" | "weekCount" | "onTeam"> & { cutSpots: number; pointsFormat: boolean }) {
  const s = d.standings;
  const h2h = s?.kind === "h2h";
  const started = standingsStarted(d.rows);
  const num = (v: ReactNode, cls = "") => <span className={`tabular-nums ${cls}`}>{v}</span>;
  // Division standings: the spot as the bracket would seed it, green when in, and games behind the division leader, with no
  // playoff line (divisionView).
  const row = (r: any, i: number) => {
    const fid = r.franchiseId;
    const mine = fid === myFranchiseId;
    const extra = bench.map.get(fid);
    return {
      key: fid,
      className: `${mine ? MY_ROW : ""} ${cutSpots > 0 && i === cutSpots - 1 ? CUT_ROW : ""}`,
      cells: {
        n: h2h && !started ? placeNumber("-", false) : placeNumber(divs?.place.get(fid) ?? i + 1, !divs || divs.inField.has(fid)),
        team: <StandingsTeam id={fid} name={d.fname(fid)} logo={d.flogo(fid)} mine={mine} size={divs ? 32 : 40} onTeam={onTeam} />,
        rec: <b>{fmtRecord(r)}{r.adjusted ? "*" : ""}</b>,
        pts: <b>{fmtPts(Number(r.points ?? 0))}{r.adjusted ? "*" : ""}</b>,
        pct: pctText(r.pct),
        gb: num(gbText(divs?.leader.get(fid) ?? d.rows[0], r), "text-muted-foreground"),
        med: num(wltText(r.vsMedian)),
        last5: <ResultDots seq={weekResults(d.matchups, fid)} slots={Math.min(5, weekCount || 5)} size={9} />,
        moves: num(ta.moves(fid)),
        wv: num(ta.waiverText(fid)),
        pf: num(fmtPts(Number(r.pointsFor ?? 0))),
        opt: num(fmtPts(Number(extra?.optimal ?? 0))),
        bench: num(fmtPts(Number(extra?.bench ?? 0))),
      },
    };
  };
  const right = (key: string, label: string, width?: string): Col => ({ key, label, align: "r", width });
  const benchCols = bench.ready ? [right("opt", "Optimal"), right("bench", "Bench Pts")] : [];
  const waiver = ta.waiverLabel ? [right("wv", ta.waiverLabel)] : [];
  const cols: Col[] = [
    { key: "n", label: "#", width: "44px" }, { key: "team", label: "Team" },
    ...(h2h
      ? [right("rec", "Record"), right("pct", "Pct"), right("gb", "GB"), ...(s?.median ? [right("med", "vs Median")] : []), right("last5", "Last 5", "92px"), right("moves", "Moves"), ...waiver, ...(pointsFormat ? [right("pf", "PF")] : []), ...benchCols]
      : [right("pts", "Points"), ...benchCols, right("moves", "Moves"), ...waiver]),
  ];
  return divs
    ? <DeskTable cols={cols} sections={divs.groups.map((g) => ({ label: g.label, rows: g.rows.map(row) }))} />
    : <DeskTable cols={cols} rows={d.rows.map(row)} />;
}

export function LeagueStandingsCard({ league, d, myFranchiseId, isCommissioner, divs, ta, bench, odds, weekCount, view, onView, onTeam, onMatchup }: LeagueStandingsProps) {
  const pad = useFramePad();
  const pointsFormat = league.settings?.scoring?.format === "h2h_points";
  // A league that scores by points has no categories to show, week to week or over the season.
  const noCats = isPointsFormat(String(league.settings?.scoring?.format ?? ""));
  const shown: StandingsView = view === "cats" && noCats ? "standings" : view;
  const cutSpots = !divs && d.standings?.kind === "h2h" && odds.ready ? odds.spots : 0;
  const info: Record<StandingsView, ReactNode> = {
    standings: <StandingsInfo s={d.standings} cutSpots={cutSpots} divs={divs} bench={bench.ready} ta={ta} views={!divs} />,
    cats: (<>
      <span>Pts is the team's roto points in these categories: in each one the best team earns a point for every team in the league, the worst earns 1, and ties split.</span>
      <span>Totals are the season's numbers, Points what each category pays and Ranks the place in it. Sort by a category for best first, again for worst first.</span>
      <span>Spread runs each category from the league's worst total on the left to its best on the right. Navy is your team, green the top three.</span>
    </>),
    schedule: <span>{scheduleScoreLegend(league.settings)}</span>,
    playoffs: <span>{BRACKET_INFO}</span>,
  };
  // The leagues with no weekly matchup read their standings in views of their own.
  const kind = divs ? null : d.standings?.kind;
  const own = { leagueId: league.id, d, myFranchiseId, ta, onTeam };
  return (<>
    <Card>
      <CardHead title="Standings" info={info[shown]} right={<ViewTabs<StandingsView> items={[{ key: "standings", label: "Standings" }, ...(!noCats ? [{ key: "cats" as const, label: "Categories" }] : []), { key: "schedule", label: "Schedule" }, { key: "playoffs", label: "Playoffs" }]} active={shown} onChange={onView} />} />
      {shown === "standings" && (d.standingsQ?.isLoading ? <StandingsSkeleton pad={pad} rows={d.ctx.franchises.length || 10} rowH={61} />
        : d.standingsQ?.error ? <LoadError pad={pad} error={d.standingsQ.error} retry={() => d.standingsQ.refetch()} />
        : kind === "roto" ? <RotoStandings {...own} />
        : kind === "points" ? <PointsStandings {...own} bench={bench} />
        : <StandingsTable d={d} myFranchiseId={myFranchiseId} divs={divs} ta={ta} bench={bench} cutSpots={cutSpots} weekCount={weekCount} pointsFormat={pointsFormat} onTeam={onTeam} />)}
      {shown === "cats" && <CategoryStandings leagueId={league.id} d={d} myFranchiseId={myFranchiseId} playoffTeams={Number(league.settings?.playoffs?.teams ?? 0)} onTeam={onTeam} />}
      {shown === "schedule" && <SeasonSchedule d={d} myFranchiseId={myFranchiseId} onTeam={onTeam} onOpen={onMatchup} />}
      {shown === "playoffs" && <BracketPanel league={league} ctx={{ leagueId: league.id, isCommissioner, seasonYear: league.seasonYear }} fname={d.fname} live={d.live} frame="card" team={bracketTeamOf(d)} myFranchiseId={myFranchiseId} />}
    </Card>
    {kind === "roto" && myFranchiseId && <MyCategoriesCard leagueId={league.id} d={d} myFranchiseId={myFranchiseId} />}
    {kind === "points" && <WeekPointsCard leagueId={league.id} d={d} myFranchiseId={myFranchiseId} onTeam={onTeam} />}
  </>);
}
