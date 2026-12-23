/**
 * The desktop My Team side rail. The cards come from
 * teamRailCards (shared/hosted/teamRail.ts) for the league's state and the team in view; this file maps each id to
 * its panel. Every card takes the team in view, and a card with nothing to show draws nothing, so the next one
 * moves up instead of leaving an empty box. This Week's board is drawn by the page (it lives with the matchup sheet)
 * and comes in as a node; the rail adds the card and, while the week is live, the games and starts each side has left.
 */
import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { teamRailCards, teamNewsDays, applyTeamRailPrefs, normalizeTeamRailPrefs } from "@shared/hosted/teamRail";
import { SlidersHorizontal } from "lucide-react";
import { hostedFormatOf, keyDateUses } from "@shared/hosted/leagueType";
import { resolveCalendar, phaseOn, PHASE_LABELS } from "@shared/hosted/calendar";
import { Card, CardHead } from "./DesktopShell";
import { etToday } from "./AppShell";
import { KeyDatesList } from "./KeyDates";
import { TeamPicksCard } from "./PicksBoard";
import { TeamNewsCard } from "./NewsFeed";
import { TeamFarmCard } from "./ProspectsPanel";
import { TeamBlockCard } from "./TradeBlockPanel";
import { TrophyRailCard } from "./TrophyCase";
import { TargetsPanel } from "./TargetsPanel";
import { BestKeepsCard, DraftHub, SalaryCommittedCard } from "./lazyParts";
import { KeepersRailCard } from "./KeepersPanel";
import { LiveGamesRail } from "./LiveGames";
import { DiscordLinkCard } from "./DiscordLinkCard";
import { RosterValueCard, LineupCheckCard, ProbablesCard, WaiversRailCard, MatchupLeftLine, RivalryCard, ViewingBar } from "./TeamRailCards";
import { useTeamRailEdit, TeamRailEditor, RailCardFrame } from "./CustomizeTeamRail";
import type { PanelCtx } from "./TradesPanel";
import { draftPending } from "@shared/hosted/preDraft";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { keeperCutKind } from "@shared/hosted/keeperCost";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";

export interface TeamRailProps {
  meta: any;
  /** The team in view (d.viewFid). */
  franchiseId: string;
  myFranchiseId: string | null;
  isCommissioner: boolean;
  /** This Week's board, drawn by the page; only passed when the team in view has a matchup. */
  thisWeek: ReactNode | null;
  /** The matchup This Week shows (currentMatchupFor): its window bounds Probable Starts, and a live one adds the games-left line. */
  matchup?: { state: string; matchup: { id: string; franchiseA: string; franchiseB: string | null; endsOn: string } } | null;
  ctx: PanelCtx;
  tradesOpen: boolean;
  onOffer?: (partner: string, playerId: string) => void;
  onPlayers?: () => void;
  onDynasty?: () => void;
  /** Where the Draft Picks card's link goes when it is not the Keeper or Dynasty tab (a league whose Front Office holds the picks). */
  onPicks?: () => void;
  /** Back to the signed-in manager's own team (the Viewing bar on a rival's team). */
  onMine?: () => void;
  /** The member can save their own rail (signed in, not a sample or a commissioner viewing as someone). */
  canCustomize?: boolean;
  /** The team in view is waiting on a draft with nobody on it (usePreDraft). */
  rosterEmpty?: boolean;
}

/** A draft that is coming or under way (shared/hosted/preDraft.ts). Unlike the League page's Draft module this never
 *  shows to a commissioner just for being one. */
const draftPendingOf = (meta: any): boolean => draftPending(meta.league?.state, meta.drafts);

/** Next Up: the league calendar's next dates with days away, the phase on the right; what each date means shows on hover. */
function NextUpCard({ league }: { league: any }) {
  const mode = league.mode === "postseason" ? "postseason" : "season";
  const phase = phaseOn(resolveCalendar(league.calendar, Number(league.seasonYear), mode), etToday());
  return (
    <Card>
      <CardHead title="Next Up" pad="px-4" right={<span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold">{PHASE_LABELS[phase]}</span>} />
      <div className="pb-2.5"><KeyDatesList calendar={league.calendar} seasonYear={Number(league.seasonYear)} mode={mode} uses={keyDateUses(league)} compact head={false} limit={3} helpOnHover /></div>
    </Card>
  );
}

/** Category Targets in a card, only once the targets read has category numbers (TargetsPanel shares the cached read). */
function TargetsRailCard({ leagueId, franchiseId }: { leagueId: string; franchiseId: string }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/targets?franchiseId=${franchiseId}`], staleTime: 5 * 60_000 });
  if (data?.kind !== "roto") return null;
  return <Card><CardHead title="Category Targets" pad="px-4" /><TargetsPanel leagueId={leagueId} franchiseId={franchiseId} compact lead={false} /></Card>;
}

export function TeamRail({ meta, franchiseId, myFranchiseId, isCommissioner, thisWeek, matchup, ctx, tradesOpen, onOffer, onPlayers, onDynasty, onPicks, onMine, canCustomize, rosterEmpty = false }: TeamRailProps) {
  const { league, franchises } = meta;
  const edit = useTeamRailEdit(league.id, normalizeTeamRailPrefs(meta.teamRail));
  const format = hostedFormatOf(league);
  const scoring = String(league.settings?.scoring?.format ?? "");
  const seasonMode: "season" | "offseason" | null = league.seasonMode?.mode ?? null;
  const viewingOwn = !!myFranchiseId && franchiseId === myFranchiseId;
  // Switching to another team ends an edit; the draft is this member's own rail.
  useEffect(() => { if (!viewingOwn) edit.cancel(); }, [viewingOwn]); // eslint-disable-line react-hooks/exhaustive-deps
  const outlookKind = keeperOutlookKind(league);
  const forState = teamRailCards({
    seasonMode,
    hasMatchup: !!thisWeek,
    viewingOwn,
    hasTeam: !!myFranchiseId,
    categories: !!scoring && !scoring.includes("points"),
    keepsPlayers: format === "dynasty" || format === "keeper",
    draftPending: draftPendingOf(meta),
    bestBall: format === "best_ball",
    // A keeper count, or a dynasty league's release deadline (keeperCost.keeperCutKind, Nov 3 2026).
    keeperLeague: keeperCutKind(league) != null,
    rosterEmpty,
    // Keeper values: a league whose keepers cost a salary or a pick. Not a contract league:
    // contracts decide who stays there, so "if you keep all 25" and Best Keeps say nothing true; the Decision Window does.
    keeperCosts: !contractModeOn(league.settings) && (outlookKind === "salary" || outlookKind === "pick"),
  });
  const cards = applyTeamRailPrefs(forState, edit.prefs);
  const fname = (id: string) => (franchises as { id: string; name: string }[]).find((f) => f.id === id)?.name ?? "A team";
  const live = matchup?.state === "live" ? matchup.matchup : null;
  const draw = (id: (typeof cards)[number]): ReactNode => {
    switch (id) {
      case "thisWeek": return <Card><CardHead title="This Week" pad="px-4" />{thisWeek}{live && <MatchupLeftLine leagueId={league.id} matchup={live} franchiseId={franchiseId} fname={fname} />}</Card>;
      case "keepers": return <KeepersRailCard ctx={ctx} />;
      case "bestKeeps": return <BestKeepsCard leagueId={league.id} franchiseId={franchiseId} onDesk={onDynasty} />;
      case "salaryCommitted": return <SalaryCommittedCard leagueId={league.id} franchiseId={franchiseId} />;
      case "lineupCheck": return <LineupCheckCard leagueId={league.id} />;
      case "probables": return <ProbablesCard leagueId={league.id} franchiseId={franchiseId} to={matchup?.matchup.endsOn ?? null} />;
      case "waivers": return <WaiversRailCard leagueId={league.id} franchiseId={franchiseId} />;
      case "rivalry": return <RivalryCard leagueId={league.id} franchiseId={franchiseId} name={fname(franchiseId)} />;
      case "rosterValue": return <RosterValueCard leagueId={league.id} franchiseId={franchiseId} />;
      case "nextUp": return <NextUpCard league={league} />;
      case "draftPrep": return <Card><CardHead title="Draft" pad="px-4" /><DraftHub meta={meta} compact propose={false} /></Card>;
      case "tradeBlock": return <TeamBlockCard leagueId={league.id} franchiseId={franchiseId} mine={viewingOwn} onOffer={myFranchiseId ? onOffer : undefined} tradesOpen={tradesOpen} />;
      case "categoryTargets": return <TargetsRailCard leagueId={league.id} franchiseId={franchiseId} />;
      case "picks": return <TeamPicksCard leagueId={league.id} franchises={franchises} franchiseId={franchiseId} onMore={onPicks ?? onDynasty} />;
      case "news": return <TeamNewsCard leagueId={league.id} franchiseId={franchiseId} days={teamNewsDays(seasonMode)} />;
      case "farm": return <TeamFarmCard leagueId={league.id} franchiseId={franchiseId} onBoard={onPlayers} />;
      case "trophies": return <TrophyRailCard leagueId={league.id} franchiseId={franchiseId} />;
      case "liveGames": return <LiveGamesRail leagueId={league.id} hideEmpty />;
      case "discord": return <DiscordLinkCard frame="rail" leagueId={league.id} isCommissioner={isCommissioner} />;
    }
  };
  return (
    <>
      {!viewingOwn && myFranchiseId && <ViewingBar name={fname(franchiseId)} onMine={onMine} />}
      {edit.draft ? (
        <TeamRailEditor lists={edit.draft} showing={new Set(forState)} busy={edit.busy} dirty={edit.dirty} onChange={edit.change} onSave={edit.save} onCancel={edit.cancel}>
          {cards.map((id) => <RailCardFrame key={id} card={id}>{draw(id)}</RailCardFrame>)}
        </TeamRailEditor>
      ) : cards.map((id) => <div key={id}>{draw(id)}</div>)}
      {canCustomize && viewingOwn && !edit.editing && (
        <button type="button" onClick={edit.open} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-[12px] font-semibold hover:bg-muted"><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />Customize Rail</button>
      )}
    </>
  );
}
