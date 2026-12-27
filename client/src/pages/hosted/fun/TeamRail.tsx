/**
 * The desktop My Team side rail. The cards come from
 * teamRailCards (shared/hosted/teamRail.ts) for the league's state and the team in view; this file maps each id to
 * its panel. Every card takes the team in view, and a card with nothing to show draws nothing, so the next one
 * moves up instead of leaving an empty box. This Week's card is drawn by the page (it holds
 * the matchup); while the week is live the rail hands it the games and starts each side has left.
 */
import { useEffect, useState, type ReactNode } from "react";
import { teamRailCards, teamNewsDays, applyTeamRailPrefs, normalizeTeamRailPrefs } from "@shared/hosted/teamRail";
import { SlidersHorizontal } from "lucide-react";
import { hostedFormatOf, keyDateUses } from "@shared/hosted/leagueType";
import { calendarOptsOf, daysLeftText, keyDates, resolveCalendar, phaseOn, PHASE_LABELS } from "@shared/hosted/calendar";
import { Card, CardHead } from "./DesktopShell";
import { FOCUS, etToday, fmtDayYear } from "./AppShell";
import { KeyDateName } from "./KeyDates";
import { RAIL_LINE, RAIL_LINK } from "./railRows";
import { TeamPicksCard } from "./PicksBoard";
import { TeamNewsCard } from "./NewsFeed";
import { TeamFarmCard } from "./ProspectsPanel";
import { TeamBlockCard } from "./TradeBlockPanel";
import { TrophyRailCard } from "./TrophyCase";
import { TeamTargetsCard } from "./TeamTargetsCard";
import { BestKeepsCard, DraftHub, RosterSpotsCard, SalaryCommittedCard, TeamDraftHeadRight } from "./lazyParts";
import { KeepersRailCard } from "./KeepersPanel";
import { TeamLiveGames } from "./TeamLiveGames";
import { DiscordLinkCard } from "./DiscordLinkCard";
import { RosterValueCard, LineupCheckCard, ProbablesCard, WaiversRailCard, MatchupLeftLine, RivalryCard } from "./TeamRailCards";
import { useTeamRailEdit, TeamRailEditor } from "./CustomizeTeamRail";
import { PointsWeekCard } from "./PointsWeekCard";
import { NextUpTimeline } from "./NextUpTimeline";
import type { PanelCtx } from "./TradesPanel";
import type { SeasonMeeting } from "@shared/hosted/rivalry";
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
  /** This Week's card, drawn by the page with the rail's games-left line under it; only passed when the team in view has a matchup. */
  thisWeek: ((foot: ReactNode) => ReactNode) | null;
  /** The matchup This Week shows (currentMatchupFor): its window bounds Probable Starts, and a live one adds the games-left line. */
  matchup?: { state: string; matchup: { id: string; franchiseA: string; franchiseB: string | null; endsOn: string; week: number } } | null;
  ctx: PanelCtx;
  tradesOpen: boolean;
  onOffer?: (partner: string, playerId: string) => void;
  onPlayers?: () => void;
  onDynasty?: () => void;
  /** Where the Draft Picks card's link goes when it is not the Keeper or Dynasty tab (a league whose Front Office holds the picks). */
  onPicks?: () => void;
  /** Open every team's trade block. */
  onFullBlock?: () => void;
  /** This season's finished meetings with the team in view (the Rivalry card). */
  meetings?: SeasonMeeting[];
  /** The member can save their own rail (signed in, not a sample or a commissioner viewing as someone). */
  canCustomize?: boolean;
  /** The team in view is waiting on a draft with nobody on it (usePreDraft). */
  rosterEmpty?: boolean;
}

/** A draft that is coming or under way (shared/hosted/preDraft.ts). Unlike the League page's Draft module this never
 *  shows to a commissioner just for being one. */
const draftPendingOf = (meta: any): boolean => draftPending(meta.league?.state, meta.drafts);

/** Next Up: every date ahead on the league calendar with its count of days, the phase on the right; what a date means shows on hover. */
function NextUpCard({ league }: { league: any }) {
  const [showPast, setShowPast] = useState(false);
  const mode = league.mode === "postseason" ? "postseason" : "season";
  const uses = keyDateUses(league);
  const today = etToday();
  const cal = resolveCalendar(league.calendar, Number(league.seasonYear), mode, calendarOptsOf(uses));
  const all = keyDates(cal, today, uses);
  const past = all.filter((k) => k.past).length;
  return (
    <Card>
      <CardHead title="Next Up" right={<span className="text-[12px] text-muted-foreground">{PHASE_LABELS[phaseOn(cal, today)]}</span>} />
      {all.filter((k) => showPast || !k.past).map((k) => (
        <div key={k.key} className={`flex items-center justify-between gap-3 py-[9px] text-[13px] ${RAIL_LINE} ${k.past ? "opacity-60" : ""}`}>
          <KeyDateName k={k} />
          <span className="shrink-0 text-right tabular-nums">{fmtDayYear(k.date)}<span className={`mt-0.5 block text-[12px] ${k.past ? "text-muted-foreground" : "font-semibold text-primary"}`}>{daysLeftText(k.daysAway)}</span></span>
        </div>
      ))}
      {past > 0 && <button type="button" onClick={() => setShowPast(!showPast)} className={`pt-2 ${RAIL_LINK} ${FOCUS}`}>{showPast ? "Hide Past Dates" : `Show ${past} Past Date${past === 1 ? "" : "s"}`}</button>}
    </Card>
  );
}

export function TeamRail({ meta, franchiseId, myFranchiseId, isCommissioner, thisWeek, matchup, ctx, tradesOpen, onOffer, onPlayers, onDynasty, onPicks, onFullBlock, meetings, canCustomize, rosterEmpty = false }: TeamRailProps) {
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
  // A line per fact before the first draft, a row per draft after it.
  const draftLook = rosterEmpty ? "facts" as const : "rows" as const;
  const cards = applyTeamRailPrefs(forState, edit.prefs);
  const fname = (id: string) => (franchises as { id: string; name: string }[]).find((f) => f.id === id)?.name ?? "A team";
  const live = matchup?.state === "live" ? matchup.matchup : null;
  const draw = (id: (typeof cards)[number]): ReactNode => {
    switch (id) {
      case "thisWeek": {
        const foot = live && <MatchupLeftLine leagueId={league.id} matchup={live} franchiseId={franchiseId} fname={fname} />;
        // A points league lists the whole week.
        return matchup && scoring.includes("points") ? <PointsWeekCard leagueId={league.id} franchiseId={franchiseId} matchup={matchup.matchup} fname={fname}>{foot}</PointsWeekCard> : thisWeek?.(foot);
      }
      case "keepers": return <KeepersRailCard ctx={ctx} />;
      case "bestKeeps": return <BestKeepsCard leagueId={league.id} franchiseId={franchiseId} onDesk={onDynasty} />;
      case "salaryCommitted": return <SalaryCommittedCard leagueId={league.id} franchiseId={franchiseId} />;
      case "rosterSpots": return <RosterSpotsCard leagueId={league.id} franchiseId={franchiseId} settings={league.settings} own={viewingOwn} onPlayers={onPlayers} />;
      case "lineupCheck": return <LineupCheckCard leagueId={league.id} franchiseId={franchiseId} onPlayers={onPlayers} />;
      case "probables": return <ProbablesCard leagueId={league.id} franchiseId={franchiseId} to={matchup?.matchup.endsOn ?? null} />;
      case "waivers": return <WaiversRailCard leagueId={league.id} franchiseId={franchiseId} />;
      case "rivalry": return <RivalryCard leagueId={league.id} franchiseId={franchiseId} name={fname(franchiseId)} meetings={meetings} />;
      case "rosterValue": return <RosterValueCard leagueId={league.id} franchiseId={franchiseId} />;
      case "nextUp": return rosterEmpty || seasonMode === "offseason" ? <NextUpTimeline league={league} beforeDraft={rosterEmpty} /> : <NextUpCard league={league} />;
      case "draftPrep": return <Card><CardHead title="Draft" right={<TeamDraftHeadRight meta={meta} team={draftLook} />} /><DraftHub meta={meta} compact propose={false} team={draftLook} /></Card>;
      case "tradeBlock": return <TeamBlockCard leagueId={league.id} franchiseId={franchiseId} mine={viewingOwn} onOffer={myFranchiseId ? onOffer : undefined} onFull={onFullBlock} tradesOpen={tradesOpen} />;
      case "categoryTargets": return <TeamTargetsCard leagueId={league.id} franchiseId={franchiseId} fname={fname} />;
      case "picks": return <TeamPicksCard leagueId={league.id} franchises={franchises} franchiseId={franchiseId} onMore={onPicks ?? onDynasty} />;
      case "news": return <TeamNewsCard leagueId={league.id} franchiseId={franchiseId} days={teamNewsDays(seasonMode)} />;
      case "farm": return <TeamFarmCard leagueId={league.id} franchiseId={franchiseId} onBoard={onPlayers} />;
      case "trophies": return <TrophyRailCard leagueId={league.id} franchiseId={franchiseId} />;
      case "liveGames": return <TeamLiveGames leagueId={league.id} franchiseId={franchiseId} />;
      case "discord": return <DiscordLinkCard frame="rail" leagueId={league.id} isCommissioner={isCommissioner} />;
    }
  };
  return (
    <>
      {cards.map((id) => <div key={id}>{draw(id)}</div>)}
      {edit.draft && <TeamRailEditor lists={edit.draft} showing={new Set(forState)} busy={edit.busy} dirty={edit.dirty} onChange={edit.change} onSave={edit.save} onCancel={edit.cancel} />}
      {canCustomize && viewingOwn && (
        <button type="button" onClick={edit.open} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-[12px] font-semibold hover:bg-muted"><SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />Customize Rail</button>
      )}
    </>
  );
}
