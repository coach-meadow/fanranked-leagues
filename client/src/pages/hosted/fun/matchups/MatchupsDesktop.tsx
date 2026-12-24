/**
 * The desktop Matchups tab, in the Navy Bar and Open Sheet frames: This Week, Schedule and
 * Playoffs. The league page owns the week, the matchup in the link and the view; this draws them. The phone's Matchups
 * tab is its own (DynastyPhone).
 */
import { useQuery } from "@tanstack/react-query";
import { LoadError } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";
import { LeagueFrameProvider } from "../leagueFrame";
import type { BracketTeamLook } from "../BracketTree";
import { BracketPanel } from "../PlayoffBracket";
import { LedgerSkeleton } from "../Skeletons";
import { PlayoffsView } from "./PlayoffsView";
import { ScheduleView } from "./ScheduleView";
import { WeekView } from "./WeekView";
import { PageTabs, type MatchupsPage } from "./parts";

export { NoScheduleSteps } from "./NoScheduleSteps";

export function MatchupsDesktop({ team, ...page }: Omit<MatchupsPage, "playoffs"> & { /** A team's picture and record in the bracket. */ team: BracketTeamLook }) {
  const { d, league, me } = page;
  // The bracket's own read, shared with it: whether there is one to draw, and the dates.
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/playoffs`] });
  const playoffs = !!data && (!!data.configured || (data.rounds ?? []).length > 0);
  if (d.matchupsQ?.isLoading || d.matchupsQ?.error) {
    return (
      <LeagueFrameProvider value="navy"><Card><CardHead title="Matchups" />
        {d.matchupsQ.error ? <LoadError pad="px-5" error={d.matchupsQ.error} retry={() => d.matchupsQ.refetch()} /> : <LedgerSkeleton rows={Math.max(1, Math.ceil(d.ctx.franchises.length / 2))} />}
      </Card></LeagueFrameProvider>
    );
  }
  const p: MatchupsPage = { ...page, playoffs, view: page.view === "playoffs" && !playoffs ? "week" : page.view };
  const bracket = playoffs ? <BracketPanel league={league} ctx={{ leagueId: league.id, isCommissioner: p.isCommissioner, seasonYear: league.seasonYear }} fname={d.fname} live={d.live} frame="desktop" team={team} myFranchiseId={me} toChampion tabs={p.view === "playoffs" ? <PageTabs p={p} /> : undefined} /> : null;
  return (
    <LeagueFrameProvider value="navy">
      {p.view === "schedule" ? <ScheduleView p={p} /> : p.view === "playoffs" ? <PlayoffsView p={p} data={data} bracket={bracket} /> : <WeekView p={p} bracket={bracket} />}
    </LeagueFrameProvider>
  );
}
