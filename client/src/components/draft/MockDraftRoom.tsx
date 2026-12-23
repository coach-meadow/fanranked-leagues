import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { useMsLeft } from "@/components/draft/clock";
import { afterOddsTitle, atPickLabel, IMPACT_SCAN, impactText, impactTitle, nextOddsTitle, oddsText } from "@shared/mockDraft/impactView";
import { Link } from "wouter";
import { getPlayerUrl } from "@/lib/player-utils";
import {
  ArrowLeftRight, ChevronLeft, GripVertical, History, Keyboard, LayoutGrid, ListOrdered, Pause, Play, RotateCcw, SkipForward, Sparkles, Star,
  User, Users, Volume2, VolumeX, X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PosChip, POS_CHIP } from "@/components/draft/PosChip";
import { POS_TICKER } from "@/components/draft/PosChip";
import { TeamBadge } from "@/components/ui/team-badge";
import { DraftStatusTags, passesStatusFilter } from "@/components/draft/DraftStatusTags";
import { statusFilterDefaults } from "@shared/hosted/draftPoolFilter";
import { orderWaitingBoardNote } from "@shared/hosted/draftOrderView";
import { AGE_LIMITS, ageChipLabel, dynastyMeta, HORIZON_CHIP_LABEL, isDynastyPool, passesDynastyFilter, rankCell, type AgeLimit } from "@/lib/mockDraft/dynastyView";
import { hasHorizon, horizonRanks, HORIZONS, type Horizon } from "@shared/mockDraft/horizon";
import { getTeamColors } from "@/lib/team-colors";
import {
  LastOfTierChip, OnClockTierCard, RunAlertStrip, TierBandRow, tierBorderClass, tierEndingText, useRoomTiers,
} from "@/components/draft/DraftTiers";
import type { RunAlert, TierIndex } from "@shared/mockDraft/tiers";
import { playOnClockClick, type PacedReveal } from "@/components/draft/usePacedReveal";
import { REVEAL_MS, REVEAL_SPEEDS, SPEED_LABEL } from "@/lib/mockDraft/reveal";
import { rememberSent, serverQueueNews, type ServerQueue } from "@/components/draft/room/liveQueueSync";
import {
  confirmAccepted, firstLegalQueued, keyIntent, moveHighlight, reorder,
} from "@/lib/mockDraft/roomKeys";
import { currentOverall, currentTeam, isUserOnClock, isUserPick, ownerOf, teamRoster, userControls } from "@shared/mockDraft/engine";
import { tradeCapReached } from "@shared/mockDraft/trades";
import { leagueTeamName, teamName, teamLabel as teamTendency } from "@shared/mockDraft/bots";
import { pickNote } from "@shared/mockDraft/pickNotes";
import { biggestNeeds, needsMeter, runningGrade, STRATEGY_MIN_PICKS, userOverallsSoFar, userRoster, type NeedsMeter, type RunningGrade } from "@shared/mockDraft/needs";
import { BASEBALL_DEFAULT_STRATEGY, BASEBALL_STRATEGIES, pickForMeChoice, strategyChoose } from "@shared/mockDraft/strategy";
import { nextUserOveralls, survivalTable, takeShares, withLeagueBoardSpread } from "@shared/mockDraft/odds";
import { betweenPicks, boardPickPlan, boardPlanCandidates, pickPlan, whoTakes } from "@shared/mockDraft/pickPlan";
import { gradingField } from "@shared/mockDraft/grades";
import { eligibleFor, pickLabel, runChipText } from "@shared/mockDraft/tiers";
import { BASEBALL_ROOM_CHIPS, roomTierView } from "@shared/mockDraft/roomTiers";
import {
  atRiskText, oddsPct, oddsTargets, positionOutlook, queueHeadline, safeText, sortByOdds, topByPosition,
  type Outlook,
} from "@/lib/mockDraft/oddsView";
import { useProAccess } from "@/hooks/use-subscription";
import { useFooterInsetWanted } from "@/components/ads/footerInsetWanted";
import { RaptiveAdSlot, useAdSlotRescan, useGoProCheckout, useShowAds } from "@/lib/siteAds";
import { OddsChip } from "@/components/draft/OddsChip";
import {
  BandRevealButtons, canOpenTrades, CommandCenterBody, CommandCenterPhoneHeader, draftStartKey, filledBeforeImpactLine, FollowBar, FREE_TRADE_CAP,
  LIVE_DRAFT_FREE, PhoneTools, PickClockSelect, planTargets, PopOutButton, PositionLegend, PracticeBar, PracticeImpactView, PracticeRail, StrategySelect,
  TradeModal, tradesUsedLabel, usePracticeTools,
  type BoardTarget, type CommandCenterRoom, type FollowPlan, type PickFeedNote, type PracticeControls, type PracticeImpact, type PracticeRailTab,
} from "@/lib/siteMockDraft";
import { PanelHead } from "@/components/draft/room/PanelCard";
import { ROOM_AD_PREFIX } from "@/components/draft/room/roomAds";
import { shortName } from "@/components/draft/room/shortName";
import { useRoomPanels, useRoomView } from "@/lib/mockDraft/roomPanels";
import { reportMockDraftEvent } from "@/lib/activityBeacon";
import type { MockProjections } from "@/lib/mockDraft/useMockProjections";
import { formatGain, impactCandidates, impactLabels, type PickImpactRow } from "@shared/mockDraft/pickImpact";
import { roomImpactBaseline, roomImpactModel, roomImpactTable } from "@shared/mockDraft/formatImpact";
import { lineupWithMinors, moveSeat, rosterEligibility, seatTakes } from "@shared/mockDraft/roster";
import { ArrowDown, ArrowUp, ArrowUpDown, Lock } from "lucide-react";
import { lastName } from "@/lib/mockDraft/oddsView";
import { useHeightBelow, useRoomPhone, useWidthBelow } from "@/components/draft/room/useRoomPhone";
import { statsFor } from "@/components/draft/LiveProRoom";
import { AutoDraftMark, InTheRoomCard, useAutoDraftSeats } from "@/components/draft/InTheRoomCard";
import { MyTeamPicks, MyTeamSlots, NeedsNote, QueueList, QueueSwitches, RailCard, RailTabBar, RoomPhoneTabs, SeatRows, TeamTabs, WatchingNote, type PhoneRoomTab, type QueueRow, type RailTab } from "@/components/draft/room/RoomRail";
import { queueStatLine, slotCells, slotRows, type SlotRow } from "@/components/draft/room/railTabs";
import { PhoneRoundBoard } from "@/components/draft/room/PhoneRoundBoard";
import { RAIL_GAP, useRailFit } from "@/components/draft/room/useRailFit";
import { useGripReorder } from "@/components/draft/room/useGripReorder";
import { LIVE_TOAST_MS, MOCK_MAX_TOASTS, MOCK_TOAST_MS, toastClass, toastPlace, toastSpot, type ToastSpot } from "@/components/draft/room/toastPlace";
import { roundOf, slotInRound, teamOnClock } from "@shared/mockDraft/order";
import { draftSport, filledBeforeDraft, positionsOf, type DraftState, type PoolPlayer, type SlotCounts, type TradeOffer } from "@shared/mockDraft/types";
import { SPORTS, type Sport } from "@shared/constants/sports";
import { clockSleepsLine, ExposureCard, ListPager, ProClockBar, ProPool, ProTeamCard, pageWindow, turnLine, usePageFor, useProStats } from "@/components/draft/LiveProRoom";
import { RoomPlayerCard } from "@/components/draft/room/RoomPlayerCard";
import { SET_CLS } from "@/pages/hosted/fun/PlayersToolbar";
import { THIN_SCROLL } from "@/components/draft/room/roomScroll";
import { DRAFT_GRAY_CLS, PHONE_DRAFT_CLS, RankByMenu, RoomSearch, ROW_DRAFT_CLS, PhoneStatsHead, StatsPager, StatsRowsPhone, StatsSectionHead, StatsTableDesktop, StatsToolbar, type FilterToggle, type StatsRow, type ToolColumns } from "@/components/draft/room/LiveStatsTable";
import { ADP_SORT, boardAdpBook, DOLLAR_SORT, fmtDollars, isRankOrder, kindChips, leftByTier, marketAdpBook, columnHeaders, nextPhoneSort, nextStatSort, orderByRanks, passesKind, phoneSide, phoneSort, phoneStatColumns, RANK_SORT, sortStatRows, splitSections, statSortKey, statSortSide, boardPlaceMap, pageYourPickLines, type PlayerKind, type StatSort } from "@shared/mockDraft/statsTable";
import { RoomMenuSheet, type RoomMenuInfo } from "@/components/draft/room/RoomMenuSheet";
import { PickHistory } from "@/components/draft/room/PickHistory";
import type { PickTimesSource } from "@/components/draft/room/PickClockCard";
import { useImpactRows, useLeagueImpact } from "@/components/draft/room/useLeagueImpact";
import { cardImpact as playerCardImpact, categoryMeter } from "@/components/draft/room/impactView";
import { LeagueCategoryMeter } from "@/components/draft/room/LeagueCategoryMeter";
import { LeagueDraftBoard, type BoardTrade } from "@/components/draft/room/LeagueDraftBoard";
import type { OutsideRoomView } from "@shared/hosted/outsideRules";
import { outsideMock, type MockRoomSetup } from "@shared/mockDraft/outsideMock";
import type { LeagueRoomHookup } from "@shared/mockDraft/leagueImpact";
import { useRoomStats } from "@/components/draft/room/useRoomStats";
import { usePhoneShowStats } from "@/components/draft/room/usePhoneShowStats";
import type { RoomRankBy } from "@/components/draft/room/rankBy";
import { SKIP_AT_ZERO, StatusBand } from "@/components/draft/room/StatusBand";
import { BestOptions } from "@/components/draft/room/BestOptions";
import { bandMode, nextPickNote } from "@/components/draft/room/bandState";
import { useTurnAlerts } from "@/components/draft/room/useTurnAlerts";
import { TurnAlertsButton, TurnAlertsOffer } from "@/components/draft/room/TurnAlertsMenu";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { bestOptions, marketAdpOf } from "@shared/mockDraft/bestOptions";

/**
 * The live draft room — a draft-day terminal in the mold of the big rooms
 * (pick ticker across the top, players/board view toggle, a queue, dense
 * tables), shared by the redraft simulator, the rookie/startup mocks, and
 * the baseball simulator. Sport comes from state.config.sport (absent =
 * football): baseball swaps the position chips/filters, drops the Bye
 * column, shows multi-position eligibility, and links /player/<slug>.
 *
 * `state` is the DISPLAY state from usePacedReveal (CPU picks arrive one at
 * a time); `reveal` carries the cadence controls. Picking is allowed only
 * once the reveal has finished (`reveal.onClock`).
 */

/** Team name for the badge, toasts and lists: "You", the bot's curated name
 *  (bots.ts), or "Team N" for drafts saved before names existed. */
function teamLabel(state: DraftState, teamIndex: number): string {
  return teamName(state, teamIndex);
}

/** The next `n` CPU teams to pick from `fromOverall` (inclusive), before
 *  the human is up again. Names the "picking next" list / pill tooltip. */
function upNextNames(state: DraftState, fromOverall: number, n = 3): { names: string[]; backToBack: boolean } {
  const { teams, rounds } = state.config;
  const total = teams * rounds;
  const names: string[] = [];
  let backToBack = false;
  for (let o = fromOverall; o <= total && names.length < n; o++) {
    // Owner-aware: a traded pick belongs to the team that holds it now.
    const t = ownerOf(state, o);
    const mine = userControls(state, o);
    if (mine) {
      // The snake turn: your next pick follows this one with no CPU between.
      backToBack = o === fromOverall && !state.keepers?.[o];
      break;
    }
    if (state.keepers?.[o]) continue;
    names.push(teamName(state, t));
  }
  return { names, backToBack };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

// ---------------------------------------------------------------------------
// Pick ticker — the strip every draft room leads with.

// Memoized: a live room re-renders every second for its clock; the ticker only moves per pick. The Live
// Draft room leads with it too.
export const PickTicker = memo(function PickTicker({ state, flipOverall, runs, nowLabel = "ON THE CLOCK", live = false, posTint = false, steady = false }: { state: DraftState; flipOverall: number | null; runs: RunAlert[]; nowLabel?: string; live?: boolean; posTint?: boolean; /** The fixed-height Command Center: the strip keeps one height all draft. */ steady?: boolean }) {
  const { teams, rounds, order } = state.config;
  const sport = draftSport(state.config);
  const total = teams * rounds;
  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool]);
  const byOverall = useMemo(() => new Map(state.picks.map((pk) => [pk.overall, pk])), [state.picks]);
  const nowOverall = currentOverall(state);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const currentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const c = containerRef.current;
    const cell = currentRef.current;
    if (!c || !cell) return;
    // Phone: centering the current pick cut the previous card in half. When the strip is too
    // narrow for a card on each side, the previous pick sits whole at the left edge with the current one beside it.
    const prev = cell.previousElementSibling as HTMLElement | null;
    const box = c.getBoundingClientRect();
    const at = (el: HTMLElement) => c.scrollLeft + el.getBoundingClientRect().left - box.left;
    const narrow = c.clientWidth < cell.clientWidth * 3 + 24;
    const left = narrow && prev ? at(prev) : at(cell) - c.clientWidth / 2 + cell.clientWidth / 2;
    c.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }, [state.picks.length]);

  // Render a window around the action, not all 300 cells (startup drafts).
  const from = Math.max(1, nowOverall - teams * 2);
  const to = Math.min(total, nowOverall + teams * 2);
  const cells = [];
  for (let overall = from; overall <= to; overall++) {
    // The OWNER makes the pick: a traded pick (or a rookie pick the human
    // owns off their slot) shows the owner with a swap glyph and names the
    // draft-slot team it came via.
    const slotTeam = teamOnClock(overall, teams, order);
    const teamIdx = ownerOf(state, overall);
    const mine = userControls(state, overall);
    const via = teamIdx !== slotTeam ? teamName(state, slotTeam) : null;
    const pk = byOverall.get(overall);
    // A keeper the draft has not reached yet shows in his slot ahead of time.
    const keeperId = !pk ? state.keepers?.[overall] : undefined;
    const p = pk ? byId.get(pk.playerId) : keeperId ? byId.get(keeperId) : undefined;
    const isNow = overall === nowOverall && !state.complete;
    // The ticker cell wears the club's colors the same way the board tile
    // does. The on-the-clock cell has no player yet, so it keeps the primary
    // fill and never competes with a club color; "yours" survives as a ring,
    // since the tinted fill it used to rely on is now the club's.
    // Command Center room: cards tinted by POSITION, not club.
    const tint = posTint && !isNow && p ? POS_TICKER[p.position] ?? "bg-white/10" : null;
    const teamColors = !tint && !isNow && p?.team ? getTeamColors(p.team, sport) : null;
    // The "yours" ring can't be the primary orange here — it vanishes on the
    // orange and red clubs. A club's own contrast color is legible against
    // its fill by construction, so derive the ring from that.
    const cellStyle: CSSProperties | undefined = teamColors
      ? {
          backgroundColor: teamColors.bg,
          color: teamColors.text,
          ...(mine ? { ["--tw-ring-color" as string]: teamColors.text } : {}),
        }
      : undefined;
    cells.push(
      <div
        key={overall}
        ref={isNow ? currentRef : undefined}
        className={`flex ${live ? "min-w-[118px]" : "w-[118px] max-md:w-auto max-md:min-w-[118px]"} shrink-0 flex-col gap-0.5 rounded-md px-2 py-1.5 ${
          isNow
            ? "bg-primary text-primary-foreground shadow-md"
            : tint
              ? `${tint} text-white shadow-sm${mine ? " ring-2 ring-inset ring-white" : ""}`
            : teamColors
              ? mine ? "shadow-sm ring-2 ring-inset" : "shadow-sm"
              : mine
                ? "bg-primary/15 ring-1 ring-inset ring-primary/40"
                : "bg-white/5"
        }${flipOverall === overall && p ? " fr-pick-flip" : ""}`}
        style={cellStyle}
        title={[p?.team ? `${p.name} · ${p.team}` : null, via ? `via ${via}` : null].filter(Boolean).join(" · ") || undefined}
        data-testid={`ticker-cell-${overall}`}
        data-via={via ? slotTeam + 1 : undefined}
      >
        {/* Opacity sits on the spans, not the row: dimming the whole row would
            take "YOU" down with it, and that marker has to stay loud. */}
        {/* 11px on a phone (mobile pass, Nov 28 2026: 9px was too small to read); a phone's card grows to fit it. */}
        <div className="flex items-baseline justify-between tabular-nums text-[9px] max-md:gap-1.5 max-md:text-[11px]">
          {/* Position moves into this line: a colored dot can't read against a
              saturated club fill, and the abbreviation is unambiguous. */}
          <span className={isNow ? "text-primary-foreground/80" : teamColors || tint ? "opacity-75" : "text-white/50"}>
            {roundOf(overall, teams)}.{pad2(slotInRound(overall, teams))}{p && !tint ? ` · ${p.position}` : ""}
          </span>
          <span className={
            mine
              ? isNow ? "font-bold" : teamColors || tint ? "font-bold" : "font-bold text-primary"
              : isNow ? "text-primary-foreground/80" : teamColors ? "opacity-75" : "text-white/50"
          }>
            {via && <span aria-hidden="true">{"\u21c4 "}</span>}{mine ? "YOU" : `T${teamIdx + 1}`}
          </span>
        </div>
        {p ? (
          <div className="flex items-center gap-1">
            {!teamColors && !tint && (
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${POS_CHIP[p.position]?.split(" ")[0] ?? "bg-white/30"}`} />
            )}
            <span className={`${live || tint ? "whitespace-nowrap" : "truncate"} text-[11px] font-semibold leading-tight ${isNow || teamColors || tint ? "" : "text-white/90"}`}>{shortName(p.name)}</span>
          </div>
        ) : (
          <span className={`text-[11px] font-bold leading-tight ${isNow ? "motion-safe:animate-pulse" : "text-white/25"}`}>
            {isNow ? nowLabel : "-"}
          </span>
        )}
        {p && tint && (
          <div className="tabular-nums text-[10px] leading-tight text-white/90 max-md:text-[11px]" data-testid={`ticker-pos-${overall}`}><b className="font-extrabold">{p.position}</b>{p.team ? ` ${p.team}` : ""}</div>
        )}
        {/* A card with nobody on it yet keeps the position line's height, so the strip does not grow at pick 1. */}
        {steady && !p && <div className="text-[10px] leading-tight max-md:text-[11px]" aria-hidden="true">{"\u00a0"}</div>}
      </div>,
    );
  }

  return (
    <div className={`${live ? "max-md:relative " : ""}rounded-lg bg-secondary p-1.5 dark:bg-card dark:ring-1 dark:ring-border`} data-tour="ticker">
      <div ref={containerRef} className="flex gap-1.5 overflow-x-auto scroll-smooth [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        {cells}
      </div>
      {/* Phone: the strip fades at the right edge so a card cut mid-way reads as "scrolls on". */}
      {live && <span aria-hidden className="pointer-events-none absolute inset-y-1.5 right-1.5 w-8 rounded-r-md bg-gradient-to-l from-secondary to-transparent md:hidden dark:from-card" />}
      {/* Positional-run chips ("SP run: 5 of the last 6 picks") ride under
          the strip so the room's mood is visible from the clock. */}
      {steady ? <div className="min-h-[21px]"><RunAlertStrip state={state} runs={runs} /></div> : <RunAlertStrip state={state} runs={runs} />}
    </div>
  );
});

/**
 * Text that changes pick by pick, held to the width of its widest wording (`sizes`), so whatever sits after it never
 * slides. The other
 * wordings sit unseen in the same grid cell; nothing is clipped.
 */
function SteadyText({ sizes, children }: { sizes: readonly string[]; children: ReactNode }) {
  return (
    <span className="inline-grid">
      {sizes.map((s) => <span key={s} aria-hidden="true" className="invisible col-start-1 row-start-1 whitespace-nowrap">{s}</span>)}
      <span className="col-start-1 row-start-1 whitespace-nowrap">{children}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Draft board: every pick, teams × rounds, in each player's real-team colors,
// or tinted by position with the PosChip colors when `posTint` is on.

const DraftBoard = memo(function DraftBoard({ state, flipOverall, tierIndex, live = false, posTint = false, autoSeats }: { state: DraftState; flipOverall: number | null; tierIndex: TierIndex; live?: boolean; posTint?: boolean; /** Seats on Auto-Draft: a green loop under the name. */ autoSeats?: ReadonlySet<number> }) {
  // Live rooms keep every name whole on one line (the board scrolls sideways inside its card instead).
  const fit = live ? "whitespace-nowrap" : "truncate";
  const capFit = live ? "whitespace-nowrap" : "max-w-[120px] truncate";
  const { teams, rounds, order, userTeams } = state.config;
  // Abbreviations collide across leagues (KC, BAL, MIA), so the palette has
  // to be told which sport's map to read.
  const sport = draftSport(state.config);
  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool]);
  const byOverall = useMemo(() => new Map(state.picks.map((pk) => [pk.overall, pk])), [state.picks]);
  const nowOverall = currentOverall(state);

  return (
    <Card className="overflow-hidden p-0">
      {posTint && (
        <div className="flex justify-end border-b border-border px-2 py-1.5">
          <PositionLegend sport={sport} />
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 border-b border-r border-border bg-background px-1.5 py-1 text-left tabular-nums text-[9px] uppercase text-muted-foreground">Rd</th>
              {Array.from({ length: teams }, (_, t) => {
                // Curated bot name + tendency label (bots.ts). The cell is
                // capped so a long name truncates instead of widening the
                // column; the title carries the full text.
                const name = teamName(state, t);
                const tendency = teamTendency(state, t);
                return (
                  <th
                    key={t}
                    className={`min-w-[92px] border-b border-border px-1 py-1 text-center align-top ${userTeams.includes(t) ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}
                    title={tendency ? `${name} · ${tendency}` : name}
                    data-testid={`board-head-${t}`}
                  >
                    <div className={`mx-auto ${capFit} text-[10px] font-bold uppercase leading-tight tracking-wide`}>{name}</div>
                    {tendency && (
                      <div className={`mx-auto ${capFit} text-[8px] font-medium normal-case leading-tight tracking-normal opacity-80`} data-testid={`board-tendency-${t}`}>{tendency}</div>
                    )}
                    {autoSeats?.has(t) && <div className="mt-0.5 flex justify-center" data-testid={`board-auto-${t}`}><AutoDraftMark size={14} /></div>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rounds }, (_, r) => {
              const round = r + 1;
              return (
                <tr key={round}>
                  <td className="sticky left-0 z-10 border-b border-r border-border bg-background px-1.5 py-0.5 tabular-nums text-[10px] text-muted-foreground">{round}</td>
                  {Array.from({ length: teams }, (_, t) => {
                    // Which overall pick lands in this (round, team) cell?
                    let overall = -1;
                    for (let s = 1; s <= teams; s++) {
                      const o = (round - 1) * teams + s;
                      if (teamOnClock(o, teams, order) === t) {
                        overall = o;
                        break;
                      }
                    }
                    const pk = byOverall.get(overall);
                    // A keeper the draft has not reached yet shows in his slot from the start (live keeper leagues).
                    const keeperId = !pk ? state.keepers?.[overall] : undefined;
                    const p = pk ? byId.get(pk.playerId) : keeperId ? byId.get(keeperId) : undefined;
                    const isNow = overall === nowOverall && !state.complete;
                    // Traded pick: the cell stays in the draft-slot column and
                    // wears a swap glyph plus the owner's name.
                    const owner = ownerOf(state, overall);
                    const swapped = owner !== t;
                    const ownerText = swapped ? teamName(state, owner) : null;
                    return (
                      <td key={t} className={`border-b border-border/40 p-0.5 ${userTeams.includes(t) ? "bg-primary/5" : ""}`} data-owner={swapped ? owner : undefined}>
                        {p ? (
                          // Real-team colors, same palette the TeamBadge uses
                          // everywhere else on the site. Position still reads
                          // off the second line, so nothing is lost by not
                          // colouring by position here. Teamless entries
                          // (traded future picks, unsigned FAs) keep the old
                          // position chip.
                          (() => {
                            const colors = !posTint && p.team ? getTeamColors(p.team, sport) : null;
                            // Tier color on the left edge: a run of one hue down
                            // a column is a positional run you can see after
                            // the fact. Position-tinted cards carry no side
                            // border; the tint is the run.
                            const tier = tierIndex.byPlayer.get(p.id)?.tier ?? null;
                            return (
                              <div
                                className={`rounded px-1 py-0.5 text-center ${posTint ? "" : tierBorderClass(tier)} ${colors ? "" : POS_CHIP[p.position] ?? "bg-muted text-muted-foreground"}${flipOverall === overall ? " fr-pick-flip" : ""}`}
                                style={colors ? { backgroundColor: colors.bg, color: colors.text } : undefined}
                                title={`${p.team ? `${p.name} · ${p.team}` : p.name}${tier != null ? ` · ${p.position} T${tier}` : ""}${ownerText ? ` · picked by ${ownerText} (via ${teamName(state, t)})` : ""}`}
                                data-tier={tier ?? undefined}
                              >
                                <div className={`${fit} text-[10px] font-bold leading-tight`}>{swapped && <span aria-hidden="true">{"\u21c4 "}</span>}{shortName(p.name)}</div>
                                {/* 70% was tuned against the old 15%-tint
                                    chips; on a fully saturated team colour the
                                    8px line washes out, so lift it. */}
                                {posTint ? (
                                  // Position in bold plus the club ("**SS** CIN"), as on the baseball board.
                                  <div className={`${fit} tabular-nums text-[9px] leading-tight opacity-80`} data-testid={`board-pos-${overall}`}>
                                    <b className="font-extrabold">{p.position}</b>{p.team ? ` ${p.team}` : ""}{ownerText ? ` · ${ownerText}` : ""}
                                  </div>
                                ) : (
                                  <div className={`tabular-nums text-[8px] uppercase leading-tight ${colors ? "opacity-85" : "opacity-70"}`}>
                                    {p.position} · {roundOf(overall, teams)}.{pad2(slotInRound(overall, teams))}{ownerText ? ` · ${ownerText}` : ""}
                                  </div>
                                )}
                                {(p.onIl || p.prospect) && <div className="mt-0.5 flex justify-center"><DraftStatusTags p={p} compact /></div>}
                              </div>
                            );
                          })()
                        ) : (
                          <div
                            className={`rounded px-1 py-1 text-center tabular-nums text-[9px] ${isNow ? "motion-safe:animate-pulse bg-primary/20 font-bold text-primary" : swapped ? "text-muted-foreground/70" : "text-muted-foreground/40"}`}
                            title={ownerText ? `${round}.${pad2(slotInRound(overall, teams))} now belongs to ${ownerText} (via ${teamName(state, t)})` : undefined}
                          >
                            {swapped && <span aria-hidden="true">{"\u21c4 "}</span>}{isNow ? "CLOCK" : `${round}.${pad2(slotInRound(overall, teams))}`}
                            {ownerText ? <span className={`block ${fit} text-[8px] font-semibold`}>{ownerText}</span> : null}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
});

// ---------------------------------------------------------------------------

// DH omitted on purpose: a DH-only bat still shows under All (shared/mockDraft/roomTiers.ts, which the app's pool reads too).
// LF, CF and RF after OF: a chip shows only when a pool player carries it, which only a league with those
// spots sends (server/hosted/eligibility.ts withLeagueOutfield; a mock pool folds them into OF).
const BASEBALL_FILTER_POS = BASEBALL_ROOM_CHIPS.flatMap((p) => (p === "OF" ? ["OF", "LF", "CF", "RF"] : [p]));
const BASEBALL_ROSTER_POS = SPORTS.baseball.rosterPositions;

/** Baseball's draft-room tables (MockRoomSetup). */
const BASEBALL_ROOM: MockRoomSetup = {
  strategies: BASEBALL_STRATEGIES,
  strategyStorageKey: "fr-mock-strategy-baseball",
  defaultStrategy: BASEBALL_DEFAULT_STRATEGY,
  filterPos: BASEBALL_FILTER_POS,
  rosterPos: BASEBALL_ROSTER_POS,
  tour: [
    { target: "ticker", title: "The Ticker", body: "Every pick lands here as it happens. Your picks are marked YOU. Watch for a run on arms or a run on bats before your turn." },
    { target: "queue", title: "Your Queue", body: "Star hitters and pitchers to line them up. Drag to reorder. When the clock runs out, the room drafts from the top of your queue." },
    { target: "timer", title: "The Clock", body: "Set a pick clock for draft-day practice. It starts once the picks ahead of you have come in." },
    { target: "board", title: "The Board", body: "The full draft board, every team and every round, in club colors. Flip to it any time; your queue keeps working." },
  ],
};

const roomSetup = (sport: Sport): MockRoomSetup => (sport === "baseball" ? BASEBALL_ROOM : outsideMock().room);

/** Layout effect on the client (so a keydown that follows a re-render reads
 *  the committed values), plain effect under server rendering. */
const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const TOUR_STORAGE_KEY = "fr_mock_tour_done";
const AUTO_QUEUE_STORAGE_KEY = "fr_mock_autoqueue";

const LIVE_TIME_UP = "Time is up. Auto-picking...";
/** Skip the Pick When the Clock Expires (DC2): at 0:00 the server skips the pick on the clock and the draft moves on. */
const LIVE_TIME_UP_SKIP = "Time is up. Skipping this pick...";
/** The queue's "Up next" line in a draft that skips a missed pick (DC2): the clock takes nobody, so nobody "is the pick". */
const MISS_SKIPS_LINE = "If your clock runs out, the draft moves on, and you can make that pick any time.";
const NO_RUNS: RunAlert[] = [];
const NO_IDS: readonly string[] = [];
/** Live rooms on a phone: every control is at least 44px tall and wide. */
export const LIVE_TAP = "max-md:[&_button:not([data-no-touch-target])]:min-h-[44px] max-md:[&_button:not([data-no-touch-target])]:min-w-[44px] max-md:[&_select]:min-h-[44px] max-md:[&_input:not([type=checkbox])]:min-h-[44px] max-md:[&_label]:min-h-[44px] max-md:[&_a]:min-h-[44px] max-md:[&_a]:inline-flex max-md:[&_a]:items-center";

const SHORTCUTS: readonly [string, string][] = [
  ["/", "Focus the player search"],
  ["Up / Down", "Move the highlight through the player list"],
  ["Enter", "Draft the highlighted player (press twice; the second press confirms)"],
  ["Q", "Queue or unqueue the highlighted player"],
  ["Space", "Skip to my pick"],
  ["Esc", "Pause or resume the reveal; also cancels a confirm and leaves the search box"],
  ["?", "This sheet"],
];

/** Where the room's pick clock reads from: a fixed count (tests), or a deadline counted down in whole seconds. */
type RoomClock = { fixed?: number | null; deadlineMs?: number | null; round?: "floor" | "ceil" };

/**
 * The pick clock in whole seconds (null when none runs), ticking on its own so only the readout re-renders. A live
 * room floors (the server's count, the way the room always showed it); the mock rounds up, so it opens on the full clock.
 */
function ClockSeconds({ clock, children }: { clock: RoomClock; children: (secs: number | null) => ReactNode }) {
  const ms = useMsLeft(clock.fixed !== undefined ? null : clock.deadlineMs);
  const secs = clock.fixed !== undefined ? clock.fixed : ms == null ? null : Math.max(0, clock.round === "ceil" ? Math.ceil(ms / 1000) : Math.floor(ms / 1000));
  return <>{children(secs)}</>;
}

/** Live hosted draft (LiveMockDraft): what the server says about the draft and the caller. */
/** The room's views: the phone's tabs, the desktop's Pick History, and the practice room's Pick Impact. */
type RoomView = PhoneRoomTab | "history" | "impact";

export interface LiveRoom {
  /** A fixed clock in whole seconds (tests). A live room passes deadlineMs instead and the clock counts itself down. */
  secondsLeft?: number | null;
  /**
   * The pick deadline on this device's clock (server skew already applied), null when no clock runs. Only the clock
   * readouts tick each second (speed build, Oct 3 2026); the room itself renders when the draft changes.
   */
  deadlineMs?: number | null;
  title?: string;
  /** Shown right under the title line (LiveMockDraft's complete banner and grades), so the title stays on top. */
  banner?: ReactNode;
  /** Hosted draft status: scheduled, active, paused or complete. */
  status?: string;
  /** The server says one of the caller's teams is on the clock. */
  myTurn?: boolean;
  /** A pick is in flight: every Draft button holds until it answers. */
  busy?: boolean;
  /** Simple setup (no roster slots): every drafted player scores, so position slots and position-run advice
   *  do not apply; the rail shows a plain team list instead. */
  simple?: boolean;
  /** One pool column the league kind carries (the Playoff Draft's next series), by player id. */
  extra?: { label: string; byId: Record<string, string> } | null;
  /** A league whose game is not baseball: the parts of the room that are its own. The room only lays them out. */
  outside?: OutsideRoomView | null;
  /** Commissioner during another team's turn: the team on the clock. Draft buttons stay live and each pick asks
   *  "Draft X for Team?" in the page before it goes in as a force pick. */
  forTeam?: string | null;
  /** Skip the Pick When the Clock Expires: the owed pick the Draft buttons fill, for the team named by forTeam. */
  owedPick?: { overall: number; label: string } | null;
  /** Skip the Pick When the Clock Expires (DC2): the pick on the clock is skipped at 0:00 rather than autopicked (the
   *  draft skips, it is the pick's first clock, and its team has a manager and is not on auto-draft). */
  skipsAtZero?: boolean;
  /** An offline draft: no clock runs and nothing is ever auto-picked, so no line says what 0:00 does. */
  noClock?: boolean;
  /** Your keepers before the draft seats them: My Team lists them as Kept from the start. */
  kept?: readonly PoolPlayer[];
  /** The players already on a team, off the draft's board: All Players lists them, dimmed, `place` (a half rank) among
   *  the board. Their own rank is none, so Rk reads "-".
   */
  rostered?: readonly { player: PoolPlayer; place: number | null }[];
  /** The league's Minors spots and which of your players qualify for them: My Team seats those there first. */
  minors?: { seats: number; eligible: ReadonlySet<string> };
  /** Skip the Pick When the Clock Expires for the viewer's own picks (the draft skips and their team is not on
   *  auto-draft): the queue's lines say a missed clock moves on rather than taking the queue. On the clock, skipsAtZero
   *  says it for the pick in hand. */
  skipsOnExpiry?: boolean;
  /** Pick for Me (DC10): whether the server takes this player for the team on the clock, by the league's pick rule.
   *  Absent: the board's own roster legality decides. */
  pickAllowed?: (playerId: string) => boolean;
  /** Auto-draft: picks go in two seconds after you come on the clock. "missed": the clock ran out. */
  autoDraft?: "chosen" | "missed" | null;
  onAutoDraftChange?: (on: boolean) => void;
  /** "Auto-Pick From My Queue" (the draft's instantPick, Sep 26 2026): the top queued player is drafted the moment the
   *  pick comes up. The live room's one queue switch; absent for a spectator. */
  instantPick?: boolean;
  onInstantPickChange?: (on: boolean) => void;
  /** Full-season drafts: prospects are shown from the start; a Playoff Draft room hides them. */
  showProspects?: boolean;
  /** Pro Table: the hosted draft and league, for the room's stats and the league player profile. */
  draftId?: string | null;
  leagueId?: string | null;
  myFranchiseId?: string | null;
  /** Minor leaguers the server left out of the pool (MLB Only), and the call that loads them. */
  minorsHidden?: number;
  onNeedMinors?: () => void;
  /** Clock sleeps window (#2334): minutes of the day in the draft's zone; null ends mean none. */
  sleep?: { start: number | null; end: number | null; timezone: string | null } | null;
  /** Every overall the viewer's teams own now (traded picks by their current owner), for "N picks until your
   *  turn" in the header. Absent for a spectator. Keep the array stable between picks. */
  myPicks?: readonly number[];
  /** A scheduled draft whose random order still waits for its draw (draftOrderView orderWaitingLine): the line to
   *  show. Until the draw the order is the seat order, so the room names no team up first, no next pick of yours and
   *  no board. Null or absent once an order is set.
   */
  orderWaiting?: string | null;
  /** Full-season league rooms: the player table with stats (room/LiveStatsTable.tsx) in place of
   *  the plain list, its columns from the league's scoring (settings.scoring). Absent: the plain list. `impact`
   *  (draft room overhaul wave 3): where the draft's Pick Impact and odds read true and its two-way rule
   *  (shared/mockDraft/leagueImpact.ts leagueRoomHookup); absent, the table has no Impact or odds column.
   */
  /** `noValue`: no value rank or dollars anywhere in the room.
   */
  statsTable?: { scoring: unknown; impact?: LeagueRoomHookup | null; noValue?: boolean } | null;
  /** Room Chat: the live page's chat panel, shown at the bottom of the desktop rail. A season room (the
   *  stats table's rooms) docks it under My Team and Queue down to the viewport's edge on a desktop, and shows it as the
   *  phone's Chat tab, so the page hands in the docked panel or the phone view to match.
   */
  chat?: ReactNode;
  /** Season rooms: the chat's unread count, for the phone's Chat tab badge. */
  chatUnread?: number;
  /** Season rooms: the manager's Rank By (room/rankBy.ts), which ranking their own Rk column and list read. */
  rankBy?: RoomRankBy | null;
  /**
   * Full-season league rooms (draft room overhaul, Nov 1 2026, boards Main, YourTurn and PhoneTurn): the status band
   * with the ticker inside it, and Best Options on your turn, in place of the title line, the next-pick strip, the
   * green up bar and the separate ticker (the page's app bar carries the title and the sound switch). `clockSeconds`
   * is the draft's pick clock, for the drain bar.
   * Absent: the room as before.
   */
  statusBand?: { clockSeconds: number | null } | null;
  /** Before the start, in a room with the status band: the pre-draft card (when it starts, the countdown, the order),
   *  shown right under the band so the band stays the room's first line. */
  preDraft?: ReactNode;
  /** The phone's room menu (room/RoomMenuSheet.tsx), behind the ⋮ on its status strip; absent on a desktop. */
  roomMenu?: RoomMenuInfo | null;
  /**
   * Full-season league rooms once the draft is complete (board "Desktop: Draft Complete + Recap", Nov 1 2026): the
   * page's recap (room/LeagueRecap.tsx), shown in place of the status band and above the Players and Draft Board views
   * (on a phone, above the Players and Board tabs). Absent, or before the draft is complete: the room as before.
   */
  recap?: ReactNode;
  /** Filled by the room with what the page's buttons can do to it (View Full Board in the app bar and the recap). */
  viewRef?: MutableRefObject<RoomViewHandle | null>;
  /** Full-season league rooms (draft room overhaul #12): the Draft Board's Trade action, the open picks the viewer can
   *  offer and the page's handler (room/LeagueDraftBoard.tsx BoardTrade). Absent: the board offers no trades. */
  pickTrade?: BoardTrade | null;
  /** Keeper and Dynasty Values, Phase 3: the page's keeper panel (Your Keepers on the Board, and why a keeper
   *  moved), shown over the Draft Board, and the picks whose keeper moved, which their cells say. Absent: neither.
   */
  keepers?: ReactNode;
  keeperMoves?: { picks: ReadonlySet<number>; label: string } | null;
  /** Full-season league rooms once the draft starts: the draft whose pick times Pick History reads, for
   *  its Pick Clock card and each pick's time. Absent: Pick History without them.
   */
  pickTimes?: PickTimesSource | null;
  /** The Mock Draft Machine in this room: the mock's own draft, bots, clock and reveal in the
   *  room every hosted draft uses, with its draft tools laid over it while they are on. Absent: a hosted draft.
   */
  practice?: PracticeRoom | null;
}

/** The Mock Draft Machine's side of the league room (LiveRoom.practice). */
export interface PracticeRoom {
  /** Draft Tools on: the Pick Impact rail tab and the Impact and odds columns. Off: the exact league room. */
  tools: boolean;
  onTools: (on: boolean) => void;
  /** The tools stay as `tools` says, with no switch. */
  fixed?: boolean;
  /** The app bar's pill: the mock's shape, "Redraft · 12 Teams · Roto 5x5". */
  pill: string;
  /** Where the app bar's back link goes (the Mock Draft Machine's landing page). */
  backHref: string;
}

/** What a live room's page can ask of it. */
export interface RoomViewHandle {
  /** Switch to the Draft Board view and bring it to the top of the window. */
  showBoard: () => void;
}

/**
 * Live Draft mode (draft assistant Phase 1): the Mock Draft Machine room
 * following a REAL draft in the user's Yahoo or Fantrax league. The picks
 * come from the provider (the page replays them onto the state), so nobody
 * drafts here: no clock, no Pick for Me, no trades, no restart. The room's
 * tools (odds, Pick Impact, tiers, runs) read the state as in any mock.
 * The one action is marking a pick the feed could not match: while
 * `marking` is set, the Draft buttons read "Mark" and name that pick's player.
 */
export interface FollowRoom {
  /** The league's name, in place of MOCK DRAFT MACHINE. */
  title: string;
  /** The status line under the command bar (sentence case). */
  status: string;
  /** Picks the feed could not match, by overall, with the provider's name. */
  unresolved: readonly { overall: number; name: string }[];
  /** The pick being marked now, or null. */
  marking: number | null;
  onStartMark: (overall: number) => void;
  onCancelMark: () => void;
  onMark: (playerId: string) => void;
  /** Leave the room; absent where the room is a tab with nothing to leave to (LeagueDraftTab). */
  onStop?: () => void;
  /** The room sits inside a league page: Pop Out opens this address, and the side panels stack so the list keeps its
   *  width beside the league rail. */
  embeddedIn?: { popOutHref: string };
  /** "Yahoo" or "Fantrax", for the live bar. */
  site?: string;
  /** When the feed last answered (ms), for "Updated 4s ago". */
  updatedAt?: number | null;
  /** The real draft is underway on the site. */
  live?: boolean;
  /** Dynasty boards: the member's Rank By (room/useRankBy.ts useFollowRankBy), which ranking their list and Rk read. */
  rankBy?: RoomRankBy | null;
}

/** Candidates the plan weighs: the top Pick Impact gains plus the queue. */
const PLAN_CANDIDATES = 6;

/** How many picks come before each of your next two (0 for the pick you are on the clock for). */
function planPicksAway(state: DraftState): number[] {
  const now = currentOverall(state);
  const picks = isUserOnClock(state) ? [now, ...nextUserOveralls(state, 1)] : nextUserOveralls(state, 2);
  return picks.map((o) => o - now);
}

/** Live rooms have no reveal to skip or pause. */
const LIVE_SHORTCUTS: readonly [string, string][] = SHORTCUTS
  .filter(([k]) => k !== "Space")
  .map(([k, what]) => (k === "Esc" ? [k, "Cancel a confirm; also leaves the search box"] : [k, what]));

/** A season room's phone tabs, during the draft and once it is done: RoomRail.tsx's APP_TABS and DONE_TABS, which the
 *  bottom bar draws (RoomPhoneTabs). The room draws only a view the bar has a tab for. */
const SEASON_PHONE_TABS: readonly RoomView[] = ["players", "queue", "team", "chat"];
const SEASON_PHONE_DONE_TABS: readonly RoomView[] = ["players", "board", "team", "chat"];

/** The Command Center's phone tabs. */
export type PhoneTab = "players" | "board" | "team" | "queue" | "cats";

/** What the landing page's tour sets on the preview room (DraftRoom `previewTour`). Each field absent = the room's own. */
export interface PreviewTourState {
  /** Index into the room's Pick Impact candidates (wraps): the row previewed in the meter and My Team. */
  select?: number;
  /** The queue shown in place of the room's own. */
  queue?: readonly string[];
  /** Desktop: Command Center or Board. */
  view?: "cc" | "board";
  /** Phone: the open tab. */
  phoneTab?: PhoneTab;
}

interface RoomToast { id: number; text: string; note: string | null; keeper: boolean; gone: boolean; trade?: boolean }

/** From this window width the Command Center's My Team, Queue and Picks stand beside Pick Impact, not under it. */
const CC_RAIL_MIN = 1440;
/** Rows in the practice room's Pick Impact view: the best gains, plus anyone queued. */
const PRACTICE_IMPACT_ROWS = 25;
/** The practice room's third ad, under My Team, only in a window this tall: shorter, it would crowd the
 *  Queue and the lineup, so the slot is left out.
 */
const ROOM_TEAM_AD_MIN_HEIGHT = 1100;
/** The rectangle needs its 336px column, which the room has from this width (under it the meter shares a 290px column). */
const ROOM_RECT_MIN = 1200;

export function DraftRoom({ state, reveal, onPick, onRestart, onPoppedOut, onUndoLast, onTrade, attribution = null, initialView = "players", initialRail, initialQueue, liveMode, onQueueChange, commandCenter, follow, outside = null, preview = false, previewTour, rankBy: mockRankBy = null }: {
  state: DraftState;
  /** Cadence controls from usePacedReveal; `state` is its displayState. */
  reveal: PacedReveal;
  onPick: (playerId: string) => void;
  onRestart: () => void;
  /** Live hosted-league mode: the server owns the clock, so the
   *  local pick timer, expiry autopick, restart, pop-out and trades are all
   *  off; the badge shows the server countdown instead. `title` replaces the
   *  MOCK DRAFT MACHINE header with the league's name.
   */
  liveMode?: LiveRoom;
  /** Live mode: mirror queue edits to the server (autopick source there). */
  onQueueChange?: (ids: string[]) => void;
  /** Called after the draft pops out to its own window — the page should
   *  drop its copy of the draft (the popup owns it via localStorage now). */
  onPoppedOut?: () => void;
  /** Rewind to just before your most recent pick (Pro) — pages pass it only
   *  when the user is Pro and has a pick to undo. */
  onUndoLast?: () => void;
  /** Pick trades with the CPU (item 5): apply an accepted offer at the
   *  displayed pick (useMockTrades). Returns the toast line, or null when the
   *  offer no longer applies. Absent = no Trade button. */
  onTrade?: (offer: TradeOffer) => string | null;
  attribution?: { source: string; url: string } | null;
  /** Dynasty mocks: the member's Rank By (room/useRankBy.ts useFollowRankBy), which ranking their list
   *  and Rk read. The bots keep drafting off the page's board.
   */
  rankBy?: RoomRankBy | null;
  /** A solo mock of such a game, laid out as its live room is (LiveRoom.outside); absent in every other mock. */
  outside?: OutsideRoomView | null;
  /** Which view opens first (the board view for tests and deep links). A phone tab (My Team, Queue, Chat) opens that
   *  tab where the room has phone tabs and reads as Players everywhere else. */
  initialView?: RoomView;
  /** The season rail's open tab to start on; absent, My Team (the Queue when you come up with players in it). */
  initialRail?: RailTab;
  /** Player ids pre-loaded into the queue (tests, restored sessions). */
  initialQueue?: readonly string[];
  /** Baseball mock: the Command Center layout, fed by Frank
   *  projection lines (useMockProjections). Absent = today's room. Never set
   *  for another sport or live hosted rooms.
   */
  commandCenter?: MockProjections;
  /** Live Draft mode: follow a real draft (FollowRoom). Never set with liveMode. */
  follow?: FollowRoom;
  /** The landing page's look at the room (/mock-draft-simulator): a sample draft shown inert, so the room sends
   *  no start event, runs no pick clock, binds no keyboard shortcuts and skips the first-run tour. Every real
   *  room leaves it off and is unchanged. */
  preview?: boolean;
  /** The landing page's guided tour (landing/RoomTour.tsx) steering the preview room: which Pick Impact candidate
   *  is previewed, the queue shown, and the view or phone tab open. Read only with `preview`; every real room
   *  leaves it unset and keeps its own state. */
  previewTour?: PreviewTourState;
}) {
  const sport = draftSport(state.config);
  // The Mock Draft Machine in the league room: a mock in every way but its layout (LiveRoom.practice).
  const practice = liveMode?.practice ?? null;
  // Admin Mock Drafts card: a mock room counts as a started draft (sent once
  // per draft). Hosted live rooms and Live Draft follow are not mocks.
  const startKey = (liveMode && !practice) || follow || preview || state.complete ? null : draftStartKey(state.config);
  // Who is on Auto-Draft, by seat, from the In the Room poll (one query, shared): the green loop on the band, the strip and the board.
  const autoSeats = useAutoDraftSeats(liveMode?.draftId, !!liveMode?.draftId);
  useEffect(() => {
    if (startKey) void reportMockDraftEvent("started", startKey);
  }, [startKey]);
  const [search, setSearch] = useState("");
  const [posFilter, setPosFilter] = useState("ALL");
  // The stats table's All / Hitters / Pitchers (every other room keeps "all").
  const [kind, setKind] = useState<PlayerKind>("all");
  // Hide IL / Hide Prospects: off by default, shown only when the pool tags anyone.
  // Live rooms open with both on; the mock keeps them off.
  const [hideIl, setHideIl] = useState(() => statusFilterDefaults({ live: !!liveMode && !practice, showProspects: !!liveMode?.showProspects }).hideIl);
  // Show Drafted: drafted players stay in the list, grayed out, in their tier spot.
  const [showDrafted, setShowDrafted] = useState(false);
  const [hideProspects, setHideProspects] = useState(() => statusFilterDefaults({ live: !!liveMode && !practice, showProspects: !!liveMode?.showProspects }).hideProspects);
  // Baseball dynasty pools (Mock Draft Machine Phase 2): Prospects Only and an
  // age chip. Only shown when the pool carries ages.
  const [onlyProspects, setOnlyProspects] = useState(false);
  const [maxAge, setMaxAge] = useState<AgeLimit>(null);
  // Value horizon sort (dynasty pools): null = board order with tier bands.
  const [horizon, setHorizon] = useState<Horizon | null>(null);
  // Live hosted rooms keep player names on one line, whole (no ellipsis); the mock simulator keeps its truncation.
  const nameFit = liveMode ? "whitespace-nowrap" : "truncate";
  // Phone Pro Table: Players, Queue, My Team and Board are tabs; the desktop keeps Players and Board.
  // A season room's phone adds Chat (PhoneRoomTab).
  const [view, setView] = useState<RoomView>(initialView);
  // The Draft Board asked for by the page (the commissioner's Trade Picks, View Full Board, a link that opens on the board):
  // a season phone shows it even while the draft runs, when its bottom tabs have no Board.
  const [boardAsked, setBoardAsked] = useState(initialView === "board");
  const [ownQueue, setQueue] = useState<string[]>(() => (initialQueue ? [...initialQueue] : []));
  const steer = preview ? previewTour : undefined;
  const tourQueue = steer?.queue;
  const queue = useMemo(() => (tourQueue ? [...tourQueue] : ownQueue), [tourQueue, ownQueue]);
  const searchRef = useRef<HTMLInputElement | null>(null);

  // Optional pick clock — draft-day realism practice. Expiry autopicks, like
  // every real room. Preference sticks across drafts via localStorage.
  const [timerSetting, setTimerSetting] = useState<number>(() => {
    try { return Number(localStorage.getItem("fr-mock-timer") ?? 0) || 0; } catch { return 0; }
  });
  // The mock clock's deadline while a pick is on it (null otherwise). Its readouts tick on their own (ClockSeconds).
  const [mockDeadline, setMockDeadline] = useState<number | null>(null);
  const setTimer = (n: number) => {
    setTimerSetting(n);
    try { localStorage.setItem("fr-mock-timer", String(n)); } catch { /* ignore */ }
  };

  // "Auto-pick from my queue when the clock runs out": on by default (that is
  // what a queue is for); off falls back to the strategy assist every time.
  const [autoQueue, setAutoQueueState] = useState<boolean>(() => {
    try { return localStorage.getItem(AUTO_QUEUE_STORAGE_KEY) !== "0"; } catch { return true; }
  });
  const setAutoQueue = (on: boolean) => {
    setAutoQueueState(on);
    try { localStorage.setItem(AUTO_QUEUE_STORAGE_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  };

  // Assist strategy — "Pick for me" follows it (and the recap will tell you
  // which strategy your draft resembled either way). Sport has its own
  // strategy table AND its own sticky preference key.
  const { strategies, strategyStorageKey, defaultStrategy, tour } = roomSetup(sport);
  const [strategy, setStrategy] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(strategyStorageKey) ?? "";
      return stored in strategies ? stored : defaultStrategy;
    } catch { return defaultStrategy; }
  });
  const pickStrategy = (k: string) => {
    setStrategy(k);
    try { localStorage.setItem(strategyStorageKey, k); } catch { /* ignore */ }
  };

  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool]);
  const availableSet = useMemo(() => new Set(state.available), [state.available]);
  const overall = currentOverall(state);
  const round = roundOf(overall, state.config.teams);
  const slot = slotInRound(overall, state.config.teams);
  const onClock = currentTeam(state);
  const userTeam = state.config.userTeams[0];
  // Picking waits for the reveal: the display state can already show the
  // human's slot while CPU picks are still landing.
  // Live: the server decides whose turn it is (the local engine would call seat 1 "on the clock" before the
  // draft starts, and while it is paused).
  const onClockNow = liveMode && !practice
    ? liveMode.status === "active" && !!liveMode.myTurn && !reveal.revealing
    : reveal.onClock && isUserOnClock(state);
  const { revealing, remaining, paused, upIn } = reveal;
  // Live header: picks until your turn. Moves with picks and status, not with the clock tick.
  // The random order still to be drawn: every "your next pick" below reads no picks, as a spectator's does.
  const orderWaiting = liveMode?.status === "scheduled" ? liveMode.orderWaiting ?? null : null;
  const myPicksSet = orderWaiting ? undefined : liveMode?.myPicks;
  const turn = useMemo(
    () => (liveMode ? turnLine(myPicksSet, overall, liveMode.status, state.complete, state.config.teams) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [myPicksSet, overall, liveMode?.status, state.complete, !!liveMode, state.config.teams],
  );

  // Picking is gated on the display state, so a click during the reveal
  // never reaches the page.
  const pickBusy = !!liveMode?.busy;
  // Commissioner force pick (live): the Draft buttons work for the team on the clock, behind an in-page confirm.
  const forTeam = liveMode?.status === "active" && !onClockNow && !reveal.revealing ? liveMode.forTeam ?? null : null;
  // Following a real draft, the only "pick" is marking who an unmatched pick was.
  const marking = follow?.marking ?? null;
  const canDraft = follow ? marking != null : onClockNow || !!forTeam;
  const draftLabel = follow ? "Mark" : "Draft";
  // Live picks always confirm: Draft opens a sheet from the bottom naming the player, and only
  // its button makes the pick. A commissioner's pick for the team on the clock goes through the same sheet.
  const [pickAsk, setPickAsk] = useState<string | null>(null);
  useEffect(() => { if (!canDraft) setPickAsk(null); }, [canDraft, state.picks.length]);
  // Live, a manager with picks: the turn alerts (room/useTurnAlerts.ts): the sound button's click or the hidden tab's
  // chime, a vibrate, the opt-in desktop notification, and a light tap when you're up next. Once per pick, never on first
  // paint. The tab title flash lives in useDraftRoom.
  useTurnAlerts(liveMode?.myPicks && !practice ? {
    overall, onClock: onClockNow, revealing: reveal.revealing, autoDraft: !!liveMode.autoDraft,
    onDeck: bandMode({ status: liveMode.status, onClockNow, complete: state.complete, overall, myPicks: liveMode.myPicks }) === "onDeck",
    pick: pickLabel(state, overall), league: liveMode.title ?? "", draftId: liveMode.draftId ?? null,
  } : null, reveal.soundOn);
  // Following a real draft: a click when you come on the clock, if the sound toggle is on. Not on first paint.
  const wasLiveUp = useRef<boolean | null>(null);
  useEffect(() => {
    if (!follow) return;
    if (wasLiveUp.current === false && onClockNow && reveal.soundOn) playOnClockClick();
    wasLiveUp.current = onClockNow;
  }, [follow, onClockNow, reveal.soundOn]);
  // Stable across clock ticks: the live page hands in a fresh liveMode object and onPick every second, and the
  // Draft buttons (and the memoized Pro Table) key on this callback.
  const isLive = !!liveMode;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const onMark = follow?.onMark;
  const isFollow = !!follow;
  // The practice room picks the mock's way: at once, no confirm sheet.
  const isPractice = !!practice;
  const pick = useCallback((playerId: string) => {
    if (isFollow) { if (marking != null) onMark?.(playerId); return; }
    if (pickBusy) return;
    if (!availableSet.has(playerId)) return; // a drafted row shown by Show Drafted
    if (isLive && !isPractice) { if (canDraft) setPickAsk(playerId); return; }
    if (!onClockNow) return;
    onPickRef.current(playerId);
  }, [isLive, isPractice, canDraft, onClockNow, pickBusy, isFollow, marking, onMark, availableSet]);

  const assistPick = () => {
    if (!onClockNow || pickBusy || follow) return;
    // Live: the best available on the league's own board (the pool's rank rides in adp), sent as a real pick.
    if (liveMode && !practice) {
      // The same order as the autopick: the top of your queue, else the best by projected points
      // (the board rank where there are no projections). Only a player the server takes for your team: the first legal queued player, else the first legal best available.
      const choice = pickForMeChoice(state, liveQueue, bestAvailable.map((p) => p.id), liveMode.pickAllowed);
      if (choice) onPick(choice);
      return;
    }
    onPick(strategyChoose(state, strategy));
  };

  // Queue self-cleans as players get drafted around you.
  const liveQueue = useMemo(() => queue.filter((id) => availableSet.has(id)), [queue, availableSet]);
  // Live mode: keep the server's queue in step with edits here (it feeds the
  // server-side autopick). Signature-guarded so refetches never loop PUTs.
  // DC1: only the manager's own edits are saved. A queued player drafted by someone else is not one: the
  // server's autopick passes over him anyway, and saving the room's copy then wrote it over a newer queue.
  const queueSig = liveQueue.join(",");
  const lastSentQueue = useRef(queueSig);
  const queueEdited = useRef(false);
  const sentQueues = useRef<string[]>([]);
  useEffect(() => {
    if (lastSentQueue.current === queueSig) return;
    lastSentQueue.current = queueSig;
    if (!onQueueChange || !queueEdited.current) return;
    queueEdited.current = false;
    sentQueues.current = rememberSent(sentQueues.current, liveQueue);
    onQueueChange(liveQueue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueSig]);
  // DC1: the server's queue for the team the room acts as. When it changes from outside the room (another team to act
  // for, or a save from the app or another tab that came in with a fresh read of the draft, which the stream's
  // queue_saved asks for at once) the room shows it; the room's own saves coming back change nothing (the adopting
  // effect sits under the queue's drag, below, so it can wait for a drag to end).
  const serverQueue: ServerQueue = { owner: liveMode?.myFranchiseId ?? null, queue: initialQueue ?? [] };
  const seenServerQueue = useRef<ServerQueue>(serverQueue);
  const latestServerQueue = useRef<ServerQueue>(serverQueue);
  latestServerQueue.current = serverQueue;
  const serverQueueKey = `${serverQueue.owner ?? ""}:${serverQueue.queue.join(",")}`;
  // An edit made on top of the server's queue as it stands is the newest word: it is saved, so that copy is not taken
  // over it afterwards (a copy that came in during a drag waits for the drag, then gives way to the drag's own edit).
  const editQueue = useCallback((fn: (prev: string[]) => string[]) => {
    queueEdited.current = true;
    const latest = latestServerQueue.current;
    if (seenServerQueue.current.owner === latest.owner) seenServerQueue.current = { owner: latest.owner, queue: [...latest.queue] };
    setQueue(fn);
  }, []);
  const toggleQueue = useCallback((id: string) =>
    editQueue((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])), [editQueue]);

  // Clock expiry: from the queue when asked and someone usable is there,
  // else the strategy assist. Read through a ref so the interval callback
  // sees the current queue, not the one from when the clock started.
  const timeoutPickRef = useRef<() => void>(() => {});
  useIsoLayoutEffect(() => {
    timeoutPickRef.current = () => {
      if (!onClockNow || follow) return;
      if (autoQueue) {
        const fromQueue = firstLegalQueued(state, liveQueue);
        if (fromQueue) { onPick(fromQueue); return; }
      }
      onPick(strategyChoose(state, strategy));
    };
  });

  const overallNow = currentOverall(state);
  // Live rooms run on the server's clock; a followed draft runs on the provider's.
  const liveRoom = (!!liveMode && !practice) || isFollow;
  useEffect(() => {
    if (liveRoom) { setMockDeadline(null); return; }
    if (!timerSetting || !onClockNow || preview) {
      setMockDeadline(null);
      return;
    }
    // Expiry at the same moment the old once-a-second countdown reached zero, from one timeout instead of a
    // state tick that re-rendered the whole room every second.
    setMockDeadline(Date.now() + timerSetting * 1000);
    const t = setTimeout(() => {
      setMockDeadline(null);
      timeoutPickRef.current();
    }, timerSetting * 1000);
    return () => clearTimeout(t);
  }, [overallNow, timerSetting, onClockNow, liveRoom, preview]);

  // The clock badge shows the server countdown in live mode; slow drafts run
  // hours per pick, so format up accordingly.
  const clock: RoomClock = liveMode && !practice
    ? (liveMode.deadlineMs !== undefined ? { deadlineMs: liveMode.deadlineMs, round: "floor" } : { fixed: liveMode.secondsLeft ?? null })
    : { deadlineMs: mockDeadline, round: "ceil" };
  const fmtClockBadge = (s: number) =>
    s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}:${pad2(s % 60)}`;
  // Live, at 0:00 the server is making the autopick: say so until the next event lands.
  // A draft that skips a first clock (DC2) says the pick is skipped, for every team's clock.
  const clockText = (s: number) => (!!liveMode && !practice && liveMode.status === "active" && s === 0 ? (liveMode.skipsAtZero ? LIVE_TIME_UP_SKIP : LIVE_TIME_UP) : fmtClockBadge(s));

  // Position chips derived from the pool, so startup drafts (which include
  // rookie PICK assets) and rookie drafts show the right filters.
  // Baseball counts every eligibility, not just the primary position.
  const posChips = useMemo(() => {
    const present = new Set(state.pool.flatMap((p) => positionsOf(p)));
    const all = roomSetup(sport).filterPos;
    return ["ALL", ...all.filter((p) => present.has(p))];
  }, [state.pool, sport]);

  // Tier breaks, run alerts and last-of-tier flags (spec §3). The players
  // list runs in tier order (blend of ADP + consensus) so the bands are
  // contiguous; untiered players (no signal) trail the list.
  const tiers = useRoomTiers(state, posFilter);
  const liveSimple = !!liveMode?.simple;
  const noValue = !!liveMode?.statsTable?.noValue;
  const liveExtra = liveMode?.extra ?? null;
  const outsideRoom = liveMode?.outside ?? outside ?? null;
  // Pro Table: once the room's stats load, the live Playoff Draft room
  // shows the stat table, the navy clock bar and the projection cards. Until then (or for a kind without
  // stats) it keeps the plain list.
  // Another game's room reads every column from its own pool body, never the baseball room stats.
  const proStats = useProStats(outsideRoom ? null : liveMode?.draftId ?? null);
  const isPhone = useRoomPhone(!!liveMode?.statusBand);
  const phonePro = !!liveMode && !!proStats && isPhone;
  // Best available in a live room: projected points in a Pro points league (the room's rank), else the board rank.
  const bestAvailable = useMemo(() => {
    const list = state.available.map((id) => byId.get(id)).filter((p): p is PoolPlayer => !!p);
    if (proStats?.pointsLeague) {
      const v = (p: PoolPlayer) => statsFor(proStats, p.id)?.proj ?? -1;
      return list.sort((a, b) => v(b) - v(a) || (a.adp ?? 1e9) - (b.adp ?? 1e9));
    }
    return list.sort((a, b) => (a.adp ?? 1e9) - (b.adp ?? 1e9));
  }, [state.available, byId, proStats]);
  const pro = !!liveMode && !!proStats;
  // Full-season league rooms: the stats table, its numbers loaded once per room (useRoomStats).
  const statsOn = !!liveMode?.statsTable && sport === "baseball" && !outsideRoom && !pro;
  const [profileOf, setProfileOf] = useState<{ id: string; name: string; open: boolean } | null>(null);
  // A league's room reads its "2027 $" in the league's own settings (the league card's value) by its draft id.
  const roomStats = useRoomStats(statsOn ? { config: state.config, scoring: liveMode!.statsTable!.scoring, draftId: liveMode?.draftId ?? null } : null, !!profileOf);
  // Season rooms (draft room overhaul, Nov 1 2026; boards Main, YourTurn, PhoneTurn and PhoneChat): the rail is one
  // My Team | Queue card over Room Chat, held to the viewport's height; a phone gets bottom tabs (room/RoomRail.tsx).
  const tabsRail = statsOn;
  const phoneTabs = tabsRail && isPhone;
  // A desktop's running draft is three panels (Option B); a finished one keeps the list and rail under its recap.
  const threeUp = tabsRail && !isPhone && !(liveMode && state.complete);
  // The three panels fill the window, before the start too (the pre-draft card is one line under the band).
  const threeFits = threeUp;
  useFooterInsetWanted(phoneTabs);
  // On the desktop a phone-only tab reads as Players. A season phone draws the view only when its bottom bar has that tab
  // (a desktop view kept from a wider window, Pick History or the Draft Board during the draft, reads as Players), except
  // the board the page asked for (boardAsked), which shows with a way back.
  const phoneTabSet = (!!liveMode && state.complete ? SEASON_PHONE_DONE_TABS : SEASON_PHONE_TABS).map((t) => (t === "chat" && practice ? "tools" : t));
  const shownView = phoneTabs
    ? (phoneTabSet.includes(view) || (view === "board" && boardAsked) ? view : "players")
    : (phonePro && view !== "chat") || (view !== "team" && view !== "queue" && view !== "chat") ? view : "players";
  // The phone's Show Stats: off, the list is All and shows no numbers, as before; on, it is one side at
  // a time (Hitters | Pitchers, All reading as Hitters) with each row's line under it.
  const [phoneStatsPick, setPhoneStats] = usePhoneShowStats();
  const phoneStats = phoneTabs && phoneStatsPick;
  const kindNow: PlayerKind = phoneTabs ? (phoneStats ? phoneSide(kind) : "all") : kind;
  // The player card (room/RoomPlayerCard.tsx): the last player opened, kept after closing so the sheet slides away
  // with his card on it.
  const dynastyPool = useMemo(() => isDynastyPool(state.pool), [state.pool]);
  // No ADP for the season yet: the pool is priced off Frank (shared/mockDraft/frankBoard.ts).
  const frankBoard = state.config.adpSource === "frank";
  // Pools built with server-computed horizon values (shared/mockDraft/horizon.ts
  // ranks them); the pool never changes mid-draft.
  const horizonPool = useMemo(() => dynastyPool && hasHorizon(state.pool), [dynastyPool, state.pool]);
  const horizonRank = useMemo(
    () => (horizonPool && horizon ? horizonRanks(state.pool, horizon) : null),
    [horizonPool, horizon, state.pool],
  );
  const rostered = liveMode?.rostered;
  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const shows = (p: PoolPlayer) => passesStatusFilter(p, hideIl, hideProspects)
      && passesDynastyFilter(p, onlyProspects, maxAge) && (!statsOn || passesKind(p, kindNow)) && (!q || p.name.toLowerCase().includes(q));
    let list = tiers.list.filter((t) => (t.available || showDrafted) && shows(t.player));
    // All Players also lists the players already on a team, off the draft's board, each in his place
    // among the board by the consensus (its half rank), dimmed as a drafted row is.
    if (showDrafted && rostered?.length) {
      const extra = rostered.filter((r) => (posFilter === "ALL" || eligibleFor(r.player, posFilter, sport === "baseball" ? "any" : "primary")) && shows(r.player))
        .sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity));
      if (extra.length) {
        const merged: typeof list = [];
        let k = 0;
        for (const t of list) {
          while (k < extra.length && (extra[k].place ?? Infinity) < (t.player.adp ?? Infinity)) merged.push({ player: extra[k++].player, blend: null, tier: null, available: false });
          merged.push(t);
        }
        for (; k < extra.length; k++) merged.push({ player: extra[k].player, blend: null, tier: null, available: false });
        list = merged;
      }
    }
    if (horizonRank) list.sort((a, b) => (horizonRank.get(a.player.id) ?? 1e9) - (horizonRank.get(b.player.id) ?? 1e9));
    // Live rooms page the whole list, 25 at a time (below); the mock keeps its first 80 available players
    // (drafted rows shown by Show Drafted ride along and don't count against the 80).
    let left = isLive ? Infinity : 80;
    const kept = [];
    for (const t of list) {
      if (left <= 0) break;
      if (t.available) left--;
      kept.push({ ...t.player, tier: t.tier, taken: !t.available });
    }
    return kept;
  }, [tiers.list, search, hideIl, hideProspects, onlyProspects, maxAge, horizonRank, isLive, showDrafted, statsOn, kindNow, rostered, posFilter, sport]);
  const visibleAvailable = useMemo(() => visibleRows.filter((p) => !p.taken), [visibleRows]);
  // The stats table's Your Pick lines: each player's place among everyone still on the board, in the list's own order, by
  // no filter (a position chip's tiers list only that position, so the whole board's tiers are read for it).
  const boardPlaces = useMemo(() => {
    if (!statsOn) return null;
    const ids = (posFilter === "ALL" ? tiers.list : roomTierView(state, "ALL", sport)).filter((t) => t.available).map((t) => t.player.id);
    if (horizonRank) ids.sort((a, b) => (horizonRank.get(a) ?? 1e9) - (horizonRank.get(b) ?? 1e9));
    return boardPlaceMap(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statsOn, posFilter, tiers.list, state.pool, state.available, sport, horizonRank]);
  const hasIl = useMemo(() => state.pool.some((p) => p.onIl), [state.pool]);
  const hasProspects = useMemo(() => state.pool.some((p) => p.prospect), [state.pool]);

  // "Will he be there?" survival odds while you are on the clock (spec §2,
  // shared/mockDraft/odds.ts: deterministic, RNG-free). Free: your queue.
  // Pro: every visible row + the safe/at-risk outlook. One board pass per
  // pick for P(next) (visible rows only, memoized on the display state);
  // P(next+1) lands a tick later off the render path and feeds the hover
  // titles.
  // A followed real draft (Live Draft) unlocks every prediction while Live Draft is free.
  const isPro = useProAccess() || (!!follow && LIVE_DRAFT_FREE);
  const { start: startCheckout, busy: checkoutBusy } = useGoProCheckout("mock_odds", "inline");
  // At the snake turn a "next" pick with no CPU pick before it is trivially
  // 100%, so the targets skip it (oddsTargets).
  // Live rooms skip the survival odds: they model CPU drafters, not the league's managers.
  // Command Center: odds show while the bots pick too.
  // Every scoring format: standard 5x5 reads pickImpact.ts,
  // the rest formatImpact.ts. Dynasty pools too; players Frank does not
  // project show "·" in the impact cells.
  const cc = !!commandCenter && sport === "baseball" && !liveMode;
  // A followed first-year or supplemental draft (every roster filled before it, types.ts filledBeforeDraft) has no
  // Pick Impact: the draft's picks alone make no lineup. Its Pick Plan follows the board instead.
  const boardPlan = isFollow && filledBeforeDraft(state.config);
  const noImpactLine = boardPlan
    ? filledBeforeImpactLine(state.config.draftKind)
    : commandCenter?.loading ? "Loading Frank projections." : "Frank projections are not available for this board yet.";
  // Position-colored ticker and board: the Command Center room, and every mock and live room of
  // another sport. Live baseball rooms keep club colors.
  const posColors = cc || (sport !== "baseball" && (!liveMode || !!outsideRoom));
  const nextTwo = useMemo(() => ((onClockNow || cc) && !liveMode ? oddsTargets(state) : []), [state, onClockNow, cc, liveMode]);
  const oddsOn = (onClockNow || cc) && nextTwo.length > 0;
  // Pick Impact (shared/mockDraft/pickImpact.ts): what each candidate does to
  // your projected category ranks, roto points and finish.
  const ccBook = cc ? commandCenter!.book : null;
  const ccDollars = cc ? commandCenter!.dollars : null;
  const ccModel = useMemo(
    () => (ccBook && ccDollars && !boardPlan ? roomImpactModel(ccBook, ccDollars, state.config) : null),
    // The model depends on the league shape and scoring only, not on picks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ccBook, ccDollars, boardPlan, state.config.teams, state.config.slots, state.config.scoring],
  );
  const impactBase = useMemo(() => (ccModel ? roomImpactBaseline(state, ccModel) : null), [ccModel, state]);
  const impactTable = useMemo(() => {
    if (!impactBase || !ccModel) return new Map<string, PickImpactRow>();
    const ids = new Set<string>(state.available.slice(0, IMPACT_SCAN));
    for (const p of visibleAvailable) ids.add(p.id);
    for (const id of liveQueue) ids.add(id);
    return roomImpactTable(impactBase, ccModel, Array.from(ids));
  }, [impactBase, ccModel, state.available, visibleAvailable, liveQueue]);
  const ccLabels = impactLabels(impactBase?.before.metric ?? "roto");
  const ccCandidates = useMemo(
    () => (impactBase ? impactCandidates(impactTable, state.available, liveQueue, 3) : []),
    [impactBase, impactTable, state.available, liveQueue],
  );
  const [ccSel, setCcSel] = useState<string | null>(null);
  const tourSelected = steer?.select != null && ccCandidates.length ? ccCandidates[steer.select % ccCandidates.length] : null;
  const selectedId = tourSelected ?? (ccSel && impactTable.has(ccSel) && availableSet.has(ccSel) ? ccSel : ccCandidates[0] ?? null);
  const [panels, togglePanel] = useRoomPanels(undefined, !preview);
  // Command Center / Board switch (header control and the B key), remembered per browser.
  const [ownCcView, setCcView] = useRoomView(initialView === "board" ? "board" : undefined);
  const ccView = steer?.view ?? ownCcView;
  // Phone: Players / Board / My Team / Queue / Cats tabs.
  const [ownPhoneTab, setPhoneTab] = useState<PhoneTab>(initialView === "board" ? "board" : "players");
  const phoneTab = steer?.phoneTab ?? ownPhoneTab;
  // The user's next picks on the board carry a target: the k-th Pick Impact
  // candidate at the k-th pick, with the odds he is still there.
  const boardShown = cc && (ccView === "board" || !panels.drawer || phoneTab === "board");
  const boardTargets = useMemo<BoardTarget[]>(() => {
    if (!boardShown || state.complete || ccCandidates.length === 0) return [];
    return nextUserOveralls(state, 3).slice(0, ccCandidates.length).map((overall, i) => {
      const id = ccCandidates[i];
      let odds: number | null = null;
      // Free: odds at the next pick only (approved plan); Pro: every target.
      if (isPro || i === 0) {
        try { odds = survivalTable(state, [id], overall).get(id) ?? null; } catch { odds = null; }
      }
      return { overall, playerId: id, odds };
    });
  }, [boardShown, state, ccCandidates, isPro]);
  const outlookTop = useMemo(() => (oddsOn && isPro ? topByPosition(state) : null), [state, oddsOn, isPro]);
  const oddsIds = useMemo(() => {
    if (!oddsOn) return [] as string[];
    const ids = new Set<string>(liveQueue);
    for (const id of ccCandidates) ids.add(id);
    if (isPro) {
      for (const p of visibleAvailable) ids.add(p.id);
      if (outlookTop) for (const list of outlookTop.values()) for (const p of list) ids.add(p.id);
    }
    return Array.from(ids);
  }, [oddsOn, isPro, liveQueue, visibleAvailable, outlookTop, ccCandidates]);
  const oddsNext = useMemo(() => {
    if (!oddsOn || oddsIds.length === 0) return null;
    try { return survivalTable(state, oddsIds, nextTwo[0]); } catch { return null; }
  }, [state, oddsOn, oddsIds, nextTwo]);
  const [oddsNext2, setOddsNext2] = useState<{ ids: readonly string[]; target: number; table: Map<string, number> } | null>(null);
  useEffect(() => {
    if (!oddsOn || oddsIds.length === 0 || nextTwo.length < 2) return;
    const target = nextTwo[1];
    const t = setTimeout(() => {
      try { setOddsNext2({ ids: oddsIds, target, table: survivalTable(state, oddsIds, target) }); } catch { /* keep the last table */ }
    }, 0);
    return () => clearTimeout(t);
  }, [state, oddsOn, oddsIds, nextTwo]);
  const next2For = (id: string): number | null =>
    oddsOn && oddsNext2 && oddsNext2.ids === oddsIds ? oddsNext2.table.get(id) ?? null : null;
  const oddsTitle = (id: string): string | undefined => {
    const p1 = oddsNext?.get(id);
    if (p1 == null) return undefined;
    const p2 = next2For(id);
    const a = `${oddsPct(p1)}% chance he is still there at your next pick (${pickLabel(state, nextTwo[0])})`;
    return p2 != null ? `${a}. At the pick after that (${pickLabel(state, oddsNext2!.target)}): ${oddsPct(p2)}%.` : `${a}.`;
  };
  const outlook: Outlook | null = useMemo(
    () => (outlookTop && oddsNext ? positionOutlook(outlookTop, oddsNext) : null),
    [outlookTop, oddsNext],
  );
  const queueLine = oddsOn && oddsNext ? queueHeadline(state, liveQueue, oddsNext, nextTwo[0]) : null;
  // Live Draft: Your Pick Plan, Between Your Picks and Who Takes Him, from the
  // Mock Draft Machine's odds (with the league's own managers when the room has their profiles). After paint, like
  // the second odds table: one board pass per candidate.
  // A board plan reads what is left on the board, best first (pickPlan.ts boardPlanCandidates / boardPickPlan), from
  // the players the draft is graded against: a first-year draft plans on first-year players (grades.ts gradingField).
  const boardOrder = useMemo(() => {
    if (!boardPlan) return [];
    const field = gradingField(state);
    return state.available.map((id) => byId.get(id))
      .filter((p): p is PoolPlayer => !!p && p.position !== "PICK" && p.adp != null && (!field || field.has(p.id)))
      .sort((a, b) => a.adp! - b.adp! || a.id.localeCompare(b.id)).map((p) => p.id);
  }, [boardPlan, state, byId]);
  const boardPlace = useMemo(() => new Map(boardOrder.map((id, i) => [id, i + 1])), [boardOrder]);
  const planIds = useMemo(
    () => (!isFollow || state.complete ? []
      : boardPlan ? boardPlanCandidates(boardOrder, liveQueue, planPicksAway(state))
      : impactBase ? impactCandidates(impactTable, state.available, liveQueue, PLAN_CANDIDATES) : []),
    [isFollow, boardPlan, boardOrder, impactBase, impactTable, state, liveQueue],
  );
  const planKey = planIds.join(",");
  const [followPlan, setFollowPlan] = useState<FollowPlan | null>(null);
  useEffect(() => {
    if (!isFollow || state.complete || planIds.length === 0) { setFollowPlan(null); return; }
    const t = setTimeout(() => {
      try {
        const onClock = isUserOnClock(state);
        const picks = onClock ? [currentOverall(state), ...nextUserOveralls(state, 1)] : nextUserOveralls(state, 2);
        const tables = picks.map((o, k) => (onClock && k === 0 ? null : survivalTable(state, planIds, o)));
        const oddsOf = (id: string) => tables.map((tb) => (tb ? tb.get(id) ?? 0 : 1));
        // A board plan takes the best player likely to be there at each pick; an impact plan, the most expected gain.
        const plan = boardPlan
          ? boardPickPlan(planIds.map((id) => ({ playerId: id, odds: oddsOf(id) })), picks)
          : pickPlan(planIds.map((id) => ({ playerId: id, gain: impactTable.get(id)?.pointsGain ?? 0, odds: oddsOf(id) })), picks);
        const target = picks.find((o, k) => !(onClock && k === 0)) ?? null;
        const between = target != null ? betweenPicks(planIds.map((id) => ({ playerId: id, shares: takeShares(state, id, target).shares }))) : [];
        let who: FollowPlan["who"] = null;
        if (target != null && selectedId && availableSet.has(selectedId)) {
          const ts = takeShares(state, selectedId, target);
          who = { playerId: selectedId, ...whoTakes(ts.shares, ts.survival) };
        }
        setFollowPlan({ plan, target, between, who });
      } catch { /* keep the last plan */ }
    }, 0);
    return () => clearTimeout(t);
    // planKey stands in for planIds, which changes identity with the impact table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFollow, state, planKey, selectedId]);
  // Pro Table queue odds: the chance each queued player is still there at your next pick, with
  // the other managers drafting down the league's board. Free, and shown while you wait as well.
  const proOddsTarget = useMemo(() => (pro && !orderWaiting && liveQueue.length && (liveMode?.status === "active" || liveMode?.status === "scheduled") ? oddsTargets(state)[0] ?? null : null), [pro, orderWaiting, liveQueue.length, liveMode?.status, state]);
  const proQueueOdds = useMemo(() => {
    if (proOddsTarget == null) return null;
    // The league board spread (odds.ts withLeagueBoardSpread): every manager drafts down the league's board.
    try { return survivalTable(withLeagueBoardSpread(state), liveQueue, proOddsTarget); } catch { return null; }
  }, [state, liveQueue, proOddsTarget]);

  // Sort by odds (Pro, on the clock). Off the clock, or when the odds are
  // hidden, the list is back in tier order.
  const [oddsSort, setOddsSort] = useState<"asc" | "desc" | null>(null);
  const oddsSortOn = isPro && oddsOn && oddsNext != null && oddsSort != null;
  const available = useMemo(
    () => (oddsSortOn ? sortByOdds(visibleRows, oddsNext!, oddsSort!) : visibleRows),
    [visibleRows, oddsSortOn, oddsNext, oddsSort],
  );
  // The stats table's header sort: Rk is the room's own order above; a stat
  // column orders the list by its value (statsTable.ts sortStatRows). Every other room reads `available` as is.
  const [statSort, setStatSort] = useState<StatSort>(RANK_SORT);
  const statsCols = roomStats?.columns ?? null;
  const statsBook = roomStats?.book ?? null;
  // The phone's list always reads at bats and innings first, then the categories in the site's order, and sorts by them;
  // the queue and the desktop keep the league's own columns.
  const listCols = useMemo(() => (statsCols && isPhone ? phoneStatColumns(statsCols) : statsCols), [statsCols, isPhone]);
  // The phone sorts only by a label it shows (Show Stats on, the side on screen); anything else reads as the rank there.
  const sortNow: StatSort = phoneTabs ? (phoneStats && listCols ? phoneSort(listCols, kindNow, statSort) : RANK_SORT) : statSort;
  // Season league rooms (draft room overhaul wave 3, boards Main, YourTurn and PhoneTurn): Pick Impact under the
  // league's scoring and the odds he is still there at your next pick, worked out once per pick (room/useLeagueImpact.ts).
  const impactHookup = statsOn ? liveMode?.statsTable?.impact ?? null : null;
  // The room has no Pick Impact tab and no Impact or odds column; the numbers still feed the Best Options cards, the Category Meter and the player card.
  const leagueImpact = useLeagueImpact(impactHookup ? {
    state, projections: roomStats?.projections, scoring: liveMode!.statsTable!.scoring, hookup: impactHookup, isPro,
    orderWaiting: !!orderWaiting, withAfter: !!practice,
  } : null);
  const oddsNextTable = leagueImpact?.odds?.nextTable ?? null;
  // The Category Meter (roadmap #10): where your team stands in each category, read from the Pick Impact baseline itself.
  const impactNow = leagueImpact?.impact?.base ?? null;
  const meter = useMemo(() => (impactNow ? categoryMeter(impactNow.before) : null), [impactNow]);
  // The market's ADP, where the draft's pool carries it (the ADP column and the phone rows' value).
  // The practice room's Rk is a plain rank and its ADP column the board's own ADP.
  // A dynasty mock's pool carries its board's rank in `adp`, not an ADP (types.ts PoolPlayer.adp), so it shows none.
  const adpBook = useMemo(() => (statsOn ? (practice ? (state.config.mode === "redraft" ? boardAdpBook(state.pool) : null) : marketAdpBook(state.pool)) : null), [statsOn, practice, state.pool, state.config.mode]);
  const rowSortValues = useMemo(() => {
    if (sortNow.key === ADP_SORT) return adpBook;
    return sortNow.key === DOLLAR_SORT ? roomStats?.value?.byId ?? roomStats?.dollars ?? null : null;
  }, [sortNow.key, adpBook, roomStats?.value?.byId, roomStats?.dollars]);
  // Rank By: this manager's ranking orders the list and fills Rk. The odds and horizon sorts outrank it. Tiers and the Your
  // Pick lines read the league's board, so they stand down while another ranking shows.
  // The filter bar's menu: Live Draft's or a dynasty mock's. A season room's sits in its stats toolbar instead.
  const listRankBy = follow?.rankBy ?? mockRankBy;
  const rankBy = liveMode?.rankBy ?? listRankBy;
  const myRanks = !oddsSortOn && !horizonRank ? rankBy?.ranks ?? null : null;
  const ranked = useMemo(() => (myRanks ? orderByRanks(available, myRanks) : available), [available, myRanks]);
  // A player already on a team has a half place on a Rank By board (between the board's players), never a rank to show.
  const shownRanks = useMemo(() => (myRanks ? new Map(Array.from(myRanks).filter(([, n]) => Number.isInteger(n))) : null), [myRanks]);
  const listed = useMemo(
    () => (listCols && statsBook && !isRankOrder(sortNow) ? sortStatRows(ranked, listCols, statsBook, kindNow, sortNow, posFilter, rowSortValues) : ranked),
    [ranked, listCols, statsBook, kindNow, sortNow, posFilter, rowSortValues],
  );
  // Live plain list: 25 rows a page with Prev / Next; a new search, filter or sort goes back to
  // page 1. The table and the keyboard highlight work on the page; the mock shows its whole list.
  // The stats table's All, split: a Hitters table over a Pitchers table, each with its own pager
  // (both back to page 1 together); the room's list (keyboard) is the Hitters page, then the Pitchers page. A phone's
  // All is always one list (Option B).
  // The three panels' All is always one list: Split there means a side at a time, not two tables.
  const allLayout = threeUp ? "one" : roomStats?.layout ?? "split";
  const sections = useMemo(
    () => (statsOn && !isPhone && kindNow === "all" && allLayout === "split" ? splitSections(listed, posFilter) : null),
    [statsOn, isPhone, kindNow, allLayout, listed, posFilter],
  );
  // A new Stats source or value view re-sorts a stat column's list, so it goes back to page 1 too.
  const pageKey = [search, posFilter, hideIl, hideProspects, onlyProspects, maxAge, horizon, oddsSort, showDrafted, kindNow, allLayout, sortNow.key, sortNow.dir, rankBy?.value, roomStats?.source, roomStats?.value?.view].join("|");
  const [listPage, setListPage] = usePageFor(pageKey);
  const [pitchPage, setPitchPage] = usePageFor(pageKey);
  const listWin = pageWindow(sections ? sections.hitters.length : listed.length, listPage);
  const pitchWin = pageWindow(sections ? sections.pitchers.length : 0, pitchPage);
  const listRows = useMemo(
    () => (!isLive ? listed
      : sections ? [...sections.hitters.slice(listWin.from, listWin.to), ...sections.pitchers.slice(pitchWin.from, pitchWin.to)]
      : listed.slice(listWin.from, listWin.to)),
    [listed, isLive, sections, listWin.from, listWin.to, pitchWin.from, pitchWin.to],
  );
  // The Command Center's rows: tiers belong to the room's board, so their bands stand down while another ranking orders
  // the list, as the stats table's do.
  const ccRows = useMemo(() => (myRanks ? listRows.map((p) => ({ ...p, tier: null })) : listRows), [listRows, myRanks]);
  const rankByLabel = rankBy?.options.find((o) => o.key === rankBy.value)?.label ?? "";
  // Stats table: each tier's players left (per section in All split).
  const statsLeft = useMemo(() => (statsOn ? leftByTier(visibleAvailable) : new Map<number, number>()), [statsOn, visibleAvailable]);
  const statsSections = useMemo(
    () => sections && (["hitters", "pitchers"] as const).map((k) => ({ kind: k, rows: sections[k], left: sections[k].filter((p) => !p.taken).length, tiers: leftByTier(sections[k]) })),
    [sections],
  );
  // Full-season league rooms: the status band's state, and Best Options (queue #1 or the top player who fits, the top
  // player for an open starting slot; Best Value where the pool carries market ADP). They hold their place all draft, so
  // nothing moves when you come up (Option B): your own team's options while you wait, gray.
  // The practice room's drain bar runs on the mock's own pick clock.
  const liveBand = liveMode?.statusBand ?? null;
  const practiceBand = useMemo(() => ({ clockSeconds: timerSetting || null }), [timerSetting]);
  const band = liveBand ? (practice ? practiceBand : liveBand) : null;
  const bandNow = band ? bandMode({ status: liveMode!.status, onClockNow, complete: state.complete, overall, myPicks: liveMode!.myPicks }) : null;
  const bestOpts = useMemo(
    () => (band && !state.complete && (onClockNow || userTeam != null)
      ? bestOptions({ state, teamIndex: onClockNow ? currentTeam(state) : userTeam!, queue: liveQueue, tiers: tiers.index, adpOf: marketAdpOf(state.pool) })
      : []),
    [band, onClockNow, userTeam, state, liveQueue, tiers.index],
  );
  // Pick Impact for the one place the room still shows a player's: the open player card. The table has no Impact column
  // and the Best Options cards and queue read none, so the list's page is not worked out each render.
  const leagueRows = useImpactRows(leagueImpact, profileOf ? [profileOf.id] : NO_IDS);

  // -------------------------------------------------------------------------
  // Reveal side effects: toasts, the "Gone" flash on queued players, flip.

  const [toasts, setToasts] = useState<RoomToast[]>([]);
  const toastSeq = useRef(0);
  // Each toast owns its expiry timer; they are only swept on unmount (the
  // reveal effect below re-runs per pick and must not cancel older toasts).
  const toastTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of Array.from(toastTimers.current)) clearTimeout(t); }, []);
  // The sticky header (ticker and bars) and the player list's column: a live desktop room's toast sits under the one at
  // the other's right edge, so it never covers the rail; the season rail sticks under the header too (useRailFit).
  const headRef = useRef<HTMLDivElement | null>(null);
  const mainColRef = useRef<HTMLDivElement | null>(null);
  const [shownSpot, setToastSpot] = useState<ToastSpot | null>(null);
  const addToast = useCallback((toast: Omit<RoomToast, "id">) => {
    const id = ++toastSeq.current;
    // Live: the newest pick replaces the last (one at a time). The mock keeps its stack of three.
    setToasts((prev) => (isLive ? [{ id, ...toast }] : [{ id, ...toast }, ...prev].slice(0, MOCK_MAX_TOASTS)));
    if (isLive && !isPhone && typeof window !== "undefined") {
      const col = mainColRef.current?.getBoundingClientRect();
      setToastSpot(toastSpot(headRef.current?.getBoundingClientRect().bottom ?? null, col && col.width > 0 ? col.right : null, window.innerWidth));
    }
    const timers = toastTimers.current;
    const t = setTimeout(() => {
      timers.delete(t);
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, isLive ? LIVE_TOAST_MS : MOCK_TOAST_MS);
    timers.add(t);
  }, [isLive, isPhone]);
  const [goneIds, setGoneIds] = useState<string[]>([]);
  // What each revealed pick was (a reach, the last of a tier, one of your queued players), for the Picks list.
  const [feedNotes, setFeedNotes] = useState<ReadonlyMap<number, PickFeedNote>>(() => new Map());
  // Latest queue / gone lists for the reveal effects below (assigned in an
  // effect declared first, so the later effects read the current values).
  const goneRef = useRef<string[]>([]);
  const queueRef = useRef(queue);
  useIsoLayoutEffect(() => {
    goneRef.current = goneIds;
    queueRef.current = queue;
  });

  useEffect(() => {
    const pk = reveal.lastRevealed;
    if (!pk) return;
    const p = byId.get(pk.playerId);
    if (!p) return;
    const keeper = !!state.keepers?.[pk.overall];
    const gone = queueRef.current.includes(pk.playerId);
    const where = p.team ? `${p.position}, ${p.team}` : p.position;
    const text = `${teamLabel(state, pk.teamIndex)} · R${pk.round}.${pad2(pk.slotInRound)} · ${p.name} (${where})`;
    // One-line note for a notable CPU pick (reach, tier-ender, first at the
    // position, run continuation); the display state holds this pick and
    // every pick before it, which is what pickNote reads.
    let note: string | null = null;
    try { note = pickNote(state, pk); } catch { note = null; }
    addToast({ text, note, keeper, gone });
    if (note || gone) setFeedNotes((prev) => new Map(prev).set(pk.overall, { note, gone }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal.seq]);

  // A queued player who just got taken stays in the queue for one reveal
  // with a "Gone" chip, then drops. Anyone flagged on the previous reveal is
  // purged first, so each player gets exactly one reveal of the flash.
  useEffect(() => {
    const previouslyGone = goneRef.current;
    const nowGone = queueRef.current.filter((id) => !availableSet.has(id) && !previouslyGone.includes(id));
    if (previouslyGone.length) setQueue((prev) => prev.filter((id) => !previouslyGone.includes(id)));
    setGoneIds(nowGone);
    if (nowGone.length === 0) return;
    const t = setTimeout(() => {
      setQueue((prev) => prev.filter((id) => !nowGone.includes(id)));
      setGoneIds((prev) => prev.filter((id) => !nowGone.includes(id)));
    }, Math.max(REVEAL_MS[reveal.speed], 1200));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableSet]);

  const flipOverall = reveal.lastRevealed?.overall ?? null;

  // -------------------------------------------------------------------------
  // Keyboard: highlight, Enter-to-draft with a confirm bar, Q, Space, ?, Esc.

  const [hl, setHl] = useState(-1);
  const hlIdx = hl >= 0 && hl < listRows.length ? hl : -1;
  const hlPlayer = hlIdx >= 0 ? listRows[hlIdx] : null;
  // The Mock Draft Machine's tools: Pick Impact and the odds at your next two picks for the
  // players on the page, and the rail's Pick Impact for the player you point at (else the best available). Every number
  // comes from useLeagueImpact, the league room's own pipeline; the room only lays them out.
  const toolsOn = !!practice?.tools && !!leagueImpact;
  // A row picked in the Pick Impact view leads the rail while that view is open, as the Command Center's selection did.
  const [impactPick, setImpactPick] = useState<string | null>(null);
  const impactPicked = toolsOn && view === "impact" && impactPick && availableSet.has(impactPick) ? byId.get(impactPick) ?? null : null;
  const toolFocus = toolsOn ? (impactPicked ?? (hlPlayer && !hlPlayer.taken ? hlPlayer : bestAvailable[0] ?? null)) : null;
  const toolKey = toolsOn ? `${listRows.filter((p) => !p.taken).map((p) => p.id).join(",")}|${toolFocus?.id ?? ""}` : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const toolIds = useMemo(() => (toolKey ? toolKey.replace("|", ",").split(",").filter(Boolean) : NO_IDS), [toolKey]);
  const toolRows = useImpactRows(toolsOn ? leagueImpact : null, toolIds);
  const toolOdds = toolsOn ? leagueImpact!.odds : null;
  const afterLocked = !!toolOdds && toolOdds.after != null && !leagueImpact!.access.oddsAfter;
  const toolCols: ToolColumns | null = toolsOn ? {
    group: "Draft Tools",
    heads: [
      ...(leagueImpact!.impact ? [{ label: "Impact", title: impactTitle(leagueImpact!.impact.metric), testId: "tool-impact" }] : []),
      ...(toolOdds ? [{ label: atPickLabel(leagueImpact!.board, toolOdds.next), title: nextOddsTitle(leagueImpact!.board, toolOdds.next), testId: "tool-odds-next" }] : []),
      ...(toolOdds?.after != null && !afterLocked ? [{ label: atPickLabel(leagueImpact!.board, toolOdds.after), title: afterOddsTitle(leagueImpact!.board, toolOdds.after), testId: "tool-odds-after" }] : []),
    ],
    cells: (p) => (p.taken ? [] : [
      ...(leagueImpact!.impact ? [impactText(toolRows.get(p.id))] : []),
      ...(toolOdds ? [oddsText(toolOdds.nextTable?.get(p.id))] : []),
      ...(toolOdds?.after != null && !afterLocked ? [oddsText(toolOdds.afterTable?.get(p.id))] : []),
    ]),
  } : null;
  const toolImpact: PracticeImpact | null = toolFocus ? {
    player: toolFocus,
    row: toolRows.get(toolFocus.id) ?? null,
    odds: [
      ...(toolOdds ? [{ label: atPickLabel(leagueImpact!.board, toolOdds.next), p: toolOdds.nextTable?.get(toolFocus.id), locked: false }] : []),
      ...(toolOdds?.after != null ? [{ label: atPickLabel(leagueImpact!.board, toolOdds.after), p: toolOdds.afterTable?.get(toolFocus.id), locked: afterLocked }] : []),
    ],
  } : null;
  // The practice room's Pick Impact view: the best gains over
  // the top of the board and your queue, ranked by gain. Worked out only while the view is open.
  const impactOpen = toolsOn && view === "impact";
  const impactIds = useMemo(() => (impactOpen ? Array.from(new Set([...state.available.slice(0, IMPACT_SCAN), ...liveQueue])) : NO_IDS), [impactOpen, state.available, liveQueue]);
  const impactViewRows = useImpactRows(impactOpen ? leagueImpact : null, impactIds);
  const impactViewList = useMemo(
    () => impactCandidates(impactViewRows, state.available, liveQueue, PRACTICE_IMPACT_ROWS).map((id) => impactViewRows.get(id)).filter((r): r is PickImpactRow => !!r),
    [impactViewRows, state.available, liveQueue],
  );
  const [practiceTab, setPracticeTab] = useState<PracticeRailTab>("player");
  const practiceTools = usePracticeTools(toolsOn ? leagueImpact : null, toolFocus?.id ?? null);
  // The plan on the board and the strip: the player at each of your picks.
  const boardPlanTargets = useMemo(() => (toolsOn ? planTargets(practiceTools?.plan ?? null, state) : null), [toolsOn, practiceTools?.plan, state]);
  const [armed, setArmed] = useState<{ id: string; at: number } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Pick trades with the CPU (item 5). Opening the modal pauses a running
  // reveal so the pick lists hold still; closing resumes it if we paused it.
  const [tradeOpen, setTradeOpen] = useState(false);
  const pausedForTrade = useRef(false);
  const openTrade = () => {
    if (revealing && !paused) {
      reveal.pause();
      pausedForTrade.current = true;
    }
    setTradeOpen(true);
  };
  const onTradeOpenChange = (open: boolean) => {
    setTradeOpen(open);
    if (!open && pausedForTrade.current) {
      pausedForTrade.current = false;
      reveal.resume();
    }
  };
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Phone Command Center: the one box that scrolls (the page does not).
  const phoneScrollRef = useRef<HTMLDivElement | null>(null);

  // A confirm that sits unanswered disarms itself. Moving the highlight makes
  // it moot: the bar and the second Enter both check the armed id against
  // the highlighted row.
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 8000);
    return () => clearTimeout(t);
  }, [armed]);

  const scrollRowIntoView = (idx: number) => {
    const row = rootRef.current?.querySelector<HTMLElement>(`[data-testid="row-available-${idx + 1}"]`);
    row?.scrollIntoView({ block: "nearest" });
  };

  const latest = useRef({ available: listRows, hlIdx, armed, onClockNow, revealing, helpOpen, sheetOpen, tradeOpen, cardOpen: false });
  const toggleCcViewRef = useRef<(() => void) | null>(null);
  const liveRef = useRef(!!liveMode);
  liveRef.current = !!liveMode;
  // The Pro Table has its own list and search; the plain list's keyboard picks would reach rows it never shows.
  const proRef = useRef(pro);
  proRef.current = pro;
  useIsoLayoutEffect(() => {
    latest.current = { available: listRows, hlIdx, armed, onClockNow, revealing, helpOpen, sheetOpen, tradeOpen, cardOpen: !!profileOf?.open };
    toggleCcViewRef.current = cc ? () => setCcView(ccView === "board" ? "cc" : "board") : null;
  });
  useEffect(() => {
    if (typeof window === "undefined" || preview) return;
    const onKey = (e: KeyboardEvent) => {
      // A dialog or sheet that already consumed the key (Radix closes on
      // Escape and prevents default) must not also pause the reveal.
      if (e.defaultPrevented || proRef.current) return;
      // The player card holds the keys while it is open (its own Escape closes it): Q or Enter never reaches the list behind.
      if (latest.current.cardOpen) return;
      const target = e.target as HTMLElement | null;
      const action = keyIntent({
        key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
        targetTag: target?.tagName?.toLowerCase(), editable: !!target?.isContentEditable,
      });
      if (!action) return;
      const cur = latest.current;
      switch (action) {
        case "search":
          e.preventDefault();
          searchRef.current?.focus();
          searchRef.current?.select();
          return;
        case "up":
        case "down": {
          if (cur.available.length === 0) return;
          e.preventDefault();
          const next = moveHighlight(cur.hlIdx, action === "up" ? -1 : 1, cur.available.length);
          setHl(next);
          scrollRowIntoView(next);
          return;
        }
        case "confirm": {
          const p = cur.hlIdx >= 0 ? cur.available[cur.hlIdx] : null;
          if (!p || p.taken || !cur.onClockNow) return;
          e.preventDefault();
          if (cur.armed && cur.armed.id === p.id && confirmAccepted(cur.armed.at, Date.now())) {
            setArmed(null);
            pick(p.id);
          } else {
            setArmed({ id: p.id, at: Date.now() });
          }
          return;
        }
        case "queue": {
          const p = cur.hlIdx >= 0 ? cur.available[cur.hlIdx] : null;
          if (!p || p.taken) return;
          e.preventDefault();
          toggleQueue(p.id);
          return;
        }
        case "skip":
          if (!cur.revealing) return;
          e.preventDefault();
          reveal.skip();
          return;
        case "help":
          e.preventDefault();
          setHelpOpen((v) => !v);
          return;
        case "view":
          if (!toggleCcViewRef.current) return;
          e.preventDefault();
          toggleCcViewRef.current();
          return;
        case "escape":
          if (target && target.tagName?.toLowerCase() === "input") { target.blur(); return; }
          if (cur.helpOpen) { setHelpOpen(false); return; }
          if (cur.tradeOpen) { onTradeOpenChange(false); return; }
          if (cur.armed) { setArmed(null); return; }
          if (cur.sheetOpen) { setSheetOpen(false); return; }
          if (cur.revealing && !liveRef.current) reveal.togglePause();
          return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal.skip, reveal.togglePause, pick]);

  // -------------------------------------------------------------------------
  // Queue drag-to-reorder (room/useGripReorder.ts): pointer events on the
  // grip, the reorder lands on pointerup.

  const queueListRef = useRef<HTMLDivElement | null>(null);
  const { drag, grip } = useGripReorder(queueListRef, (from, to) => moveQueueRow(from, to));
  // DC1: take the server's queue when it is news (liveQueueSync.ts), but never in the middle of a drag: the row in the
  // manager's hand stays put, and the copy waits until the drag ends.
  const dragging = drag != null;
  useEffect(() => {
    if (!liveMode || dragging) return;
    const news = serverQueueNews(seenServerQueue.current, serverQueue, sentQueues.current);
    if (seenServerQueue.current.owner !== serverQueue.owner) sentQueues.current = [];
    seenServerQueue.current = { owner: serverQueue.owner, queue: [...serverQueue.queue] };
    if (news !== "adopt") return;
    queueEdited.current = false;
    lastSentQueue.current = serverQueue.queue.filter((id) => availableSet.has(id)).join(",");
    setQueue([...serverQueue.queue]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverQueueKey, dragging]);
  const moveQueueRow = (from: number, to: number) => editQueue((prev) => {
    const rows = queueRowsFrom(prev, availableSet, goneRef.current);
    const reordered = reorder(rows, from, to);
    // Anything else in the raw queue (already purged from view) trails.
    return [...reordered, ...prev.filter((id) => !rows.includes(id))];
  });

  const { start: startTradeCheckout, busy: tradeCheckoutBusy } = useGoProCheckout("mock_trades", "inline");
  // Trade button: on your turn and while you wait, as long as you have a
  // pick to offer. Free drafts cap at three trades; at the cap the button
  // reads "3 of 3 trades used" and the modal is the Go Pro card.
  const tradesOn = !!onTrade && canOpenTrades(state);
  const tradeCapped = !isPro && tradeCapReached(state, FREE_TRADE_CAP);
  const tradeButtonLabel = tradeCapped ? tradesUsedLabel(state) : "Trade";

  const recent = state.picks.slice(-8).reverse();
  // Traded-pick drafts: "your roster" is the picks YOU control, which can
  // span draft slots; otherwise it's your team column. Either way your keepers
  // are on it from the first pick (needs.ts userRoster). A room with no seat of yours has no roster.
  const kept = liveMode?.kept;
  const roster = userTeam == null ? [] : [...(kept ?? []), ...userRoster(state)];

  const rosterRows = useMemo(() => {
    const groups: Record<string, PoolPlayer[]> = {};
    for (const p of roster) groups[p.position] = [...(groups[p.position] ?? []), p];
    const allPos = roomSetup(sport).rosterPos;
    const order2 = allPos.filter((pos) => state.pool.some((p) => p.position === pos));
    return order2.map((pos) => ({ pos, players: groups[pos] ?? [] }));
  }, [roster, state.pool, sport]);

  /** "2B/SS": every position he is eligible at. */
  const posText = (p: PoolPlayer) => positionsOf(p).join("/");

  // Live needs meter + running grade + provisional strategy (spec §8), off
  // the display state so they move as each pick lands. Free for everyone.
  const live = useMemo(() => {
    const overalls = userOverallsSoFar(state);
    return { meter: needsMeter(state, roster), grade: runningGrade(state, overalls), picksMade: overalls.length };
    // roster derives from state; the display state changes identity per pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  // Who picks next: from the pick on the clock while the bots run, from the
  // pick after yours once you are up.
  const upNextInfo = upNextNames(state, onClockNow ? overall + 1 : overall);
  const upNext = upNextInfo.names;
  const backToBack = onClockNow && upNextInfo.backToBack;

  // Queue rows as displayed: live players plus the ones flashing "Gone".
  const queueRows = useMemo(() => queueRowsFrom(queue, availableSet, goneIds), [queue, availableSet, goneIds]);

  // Season rail (boards Main and YourTurn): My Team seat by seat from the roster owner's lineup, in the needs meter's
  // slot order; the Biggest Needs line; the queue rows with a short stat line from the stats table's source.
  // The league's Minors spots: your minors-eligible players sit there first, listed after the bench.
  const minorsLive = liveMode?.minors;
  const minorsFor = useCallback((list: readonly PoolPlayer[]) => (minorsLive && minorsLive.seats > 0 ? { seats: minorsLive.seats, eligible: list.map((p) => minorsLive.eligible.has(p.id)) } : null), [minorsLive]);
  const minorsOrder = useMemo(() => (minorsLive && minorsLive.seats > 0 ? [{ slot: "MiLB", total: minorsLive.seats }] : []), [minorsLive]);
  // Seats the manager moved his own players to in My Team, by player id; kept on this device for a
  // league's draft. The roster owner holds a move while the player can sit there (roster.ts baseballLineup pins).
  const pinsKey = liveMode?.draftId ? `fr-room-seats:${liveMode.draftId}:${liveMode.myFranchiseId ?? ""}` : null;
  const [seatPins, setSeatPins] = useState<Record<string, string>>(() => {
    if (!pinsKey) return {};
    try { return JSON.parse(localStorage.getItem(pinsKey) ?? "{}") as Record<string, string>; } catch { return {}; }
  });
  const savePins = useCallback((next: Record<string, string>) => {
    setSeatPins(next);
    if (pinsKey) try { localStorage.setItem(pinsKey, JSON.stringify(next)); } catch { /* ignore */ }
  }, [pinsKey]);
  const pinsFor = useCallback((list: readonly PoolPlayer[]) => list.map((p) => seatPins[p.id] ?? null), [seatPins]);
  // The player picked up to move (his id), until a seat is tapped.
  const [movingId, setMovingId] = useState<string | null>(null);
  const railCells = useMemo(() => {
    if (!tabsRail || liveSimple) return [];
    const seated = roster.filter((p) => p.position !== "PICK");
    const seats = lineupWithMinors(rosterEligibility(seated), state.config.slots as SlotCounts, minorsFor(seated), pinsFor(seated));
    const bench = live.meter.bench ? [{ slot: "BN", total: live.meter.bench.total }] : [];
    return slotCells(seats, seated, [...live.meter.starters.map((s) => ({ slot: s.slot, total: s.total })), ...bench, ...minorsOrder]);
    // roster derives from state, as in `live` above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabsRail, liveSimple, state, live, kept, minorsFor, minorsOrder, pinsFor]);
  const railNeeds = tabsRail && !liveSimple ? biggestNeeds(live.meter) : [];
  // My Team can look at any team (Option B): each seat of the lineup of whoever is picked.
  const [lookTeam, setLookTeam] = useState<number | null>(null);
  const shownTeam = lookTeam ?? userTeam ?? 0;
  // My Team's "2 (19)": the round he was taken in, then the overall pick.
  const pickOfPlayer = useMemo(() => {
    const by = new Map<string, string>(state.picks.map((p) => [p.playerId, `${p.round} (${p.overall})`]));
    for (const p of kept ?? []) by.set(p.id, "Kept");
    return (id: string) => by.get(id) ?? null;
  }, [state.picks, kept]);
  const seatLayout = useMemo(() => {
    if ((!threeUp && !(phoneTabs && view === "team")) || liveSimple) return null;
    const mine = userTeam != null && shownTeam === userTeam;
    const seated = (mine ? roster : teamRoster(state, shownTeam)).filter((p) => p.position !== "PICK");
    const minors = mine ? minorsFor(seated) : null;
    const pins = mine ? pinsFor(seated) : [];
    const seats = lineupWithMinors(rosterEligibility(seated), state.config.slots as SlotCounts, minors, pins);
    const bench = live.meter.bench ? [{ slot: "BN", total: live.meter.bench.total }] : [];
    const rows = slotRows(seats, seated, [...live.meter.starters.map((m) => ({ slot: m.slot, total: m.total })), ...bench, ...(mine ? minorsOrder : [])]);
    return { rows, seats, seated, mine, minors, pins };
    // roster derives from state, as in `live` above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threeUp, phoneTabs, view, liveSimple, shownTeam, userTeam, state, live, kept, minorsFor, minorsOrder, pinsFor]);
  const seatRows = useMemo(() => seatLayout?.rows ?? [], [seatLayout]);
  // Move a player: tap him, then tap a seat he can take; the player sitting there takes his old seat.
  const seatMove = useMemo(() => {
    if (!seatLayout?.mine || !seatLayout.seated.length) return undefined;
    const { seats, seated, minors, pins } = seatLayout;
    const idx = (id: string | undefined) => (id ? seated.findIndex((p) => p.id === id) : -1);
    const mover = idx(movingId ?? undefined);
    const canTake = (row: SlotRow) => mover !== -1 && row.player?.id !== movingId && seatTakes(row.slot, positionsOf(seated[mover]), !!minors?.eligible[mover]);
    const onRow = (row: SlotRow) => {
      if (mover === -1 || row.player?.id === movingId) { setMovingId(mover === -1 && row.player ? row.player.id : null); return; }
      if (!canTake(row)) { setMovingId(row.player?.id ?? null); return; }
      const next = moveSeat(seats, rosterEligibility(seated), pins, mover, row.slot, idx(row.player?.id), minors?.eligible ?? []);
      const byId: Record<string, string> = {};
      seated.forEach((p, i) => { if (next[i]) byId[p.id] = next[i]!; });
      savePins(byId);
      setMovingId(null);
    };
    return { movingId: mover === -1 ? null : movingId, canTake, onRow };
  }, [seatLayout, movingId, savePins]);
  const railQueue = useMemo<QueueRow[]>(() => (tabsRail ? queueRows.map((id) => {
    const p = byId.get(id)!;
    const usd = noValue ? undefined : roomStats?.dollars?.get(id);
    return {
      id, name: shortName(p.name), fullName: p.name, position: p.position, gone: !availableSet.has(id), line: statsCols && statsBook ? queueStatLine(statsCols, statsBook, p) : null,
      team: p.team || null, club: p.club ?? null, phoneLine: [positionsOf(p).join("/"), usd != null ? fmtDollars(usd) : null].filter(Boolean).join(" · "),
    };
  }) : []), [tabsRail, queueRows, byId, availableSet, statsCols, statsBook, roomStats?.dollars, noValue]);
  // On the clock the Queue is open (the YourTurn board) when there is someone in it to draft: from the start, and each
  // time the clock comes around.
  const [railTab, setRailTab] = useState<RailTab>(() => initialRail ?? (onClockNow && liveQueue.length > 0 ? "queue" : "team"));
  const wasUpForRail = useRef(onClockNow);
  useEffect(() => {
    if (tabsRail && onClockNow && !wasUpForRail.current && liveQueue.length > 0) setRailTab("queue");
    wasUpForRail.current = onClockNow;
  }, [tabsRail, onClockNow, liveQueue.length]);
  const railRef = useRef<HTMLElement | null>(null);
  const phoneChatRef = useRef<HTMLDivElement | null>(null);
  const phoneListRef = useRef<HTMLDivElement | null>(null);
  // The phone tabs' scroll by tab (pickPhoneTab), and the one to put back once the new tab has painted.
  const tabScroll = useRef<Partial<Record<RoomView, number>>>({});
  const pendingTabScroll = useRef<number | null>(null);
  useIsoLayoutEffect(() => {
    if (pendingTabScroll.current == null) return;
    window.scrollTo({ top: pendingTabScroll.current });
    pendingTabScroll.current = null;
  }, [view]);
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  // The three panels: the Best Options strip, the rails on a view that takes the whole width.
  const [bestOn, setBestOn] = useState(true);
  const [panelsOn, setPanelsOn] = useState(false);
  // The Draft Tools' columns take the room the Value rank had, up to a wide screen.
  const wideBar = !useWidthBelow(1700, !!practice);
  // Under 1400px the bar's last labels go too (Pick for Me keeps its icon, Draft Tools says Tools), so Off and Restart
  // stay on a 1280 screen.
  const midBar = !useWidthBelow(1400, !!practice);
  const valueNarrow = useWidthBelow(toolsOn ? 1700 : 1400, threeUp);
  // The Command Center's right rail runs the room's whole height from 1440px wide (ccBody).
  const ccTooNarrow = useWidthBelow(CC_RAIL_MIN, cc && !isPhone);
  // The fixed view ends above the footer ad (roomShell.ts), so the ad's height is measured while the room is up.
  useFooterInsetWanted((cc || !!practice) && !isPhone && !preview);
  // The room's ads (ROOM_AD_PREFIX): for a viewer who gets ads, in the desktop Command Center or the practice room of a
  // real mock. Never a league's own draft room.
  const showAds = useShowAds();
  const roomAds = (cc || (!!practice && threeUp)) && !isPhone && !preview && !follow?.embeddedIn && showAds;
  const rectTooNarrow = useWidthBelow(ROOM_RECT_MIN, roomAds);
  const roomRect = roomAds && !rectTooNarrow;
  const teamAdTooShort = useHeightBelow(ROOM_TEAM_AD_MIN_HEIGHT, !!practice && roomAds);
  const teamAd = !!practice && roomAds && !teamAdTooShort;
  // See useAdSlotRescan.
  useAdSlotRescan(roomAds ? (practice ? (view === "players" ? "draft" : view) : ccView === "board" ? "board" : "draft") : null, ROOM_AD_PREFIX);
  useRailFit(railRef, headRef, tabsRail && !isPhone && !threeUp ? "sticky" : null);
  useRailFit(phoneChatRef, null, phoneTabs && shownView === "chat" ? "page" : null);
  // The phone's stat bar sticks under the status strip, however tall the strip is.
  useRailFit(phoneListRef, headRef, phoneTabs && shownView === "players" ? "sticky" : null);

  // -------------------------------------------------------------------------
  // First-run tour: four tooltips, once per browser, per-sport copy.

  const [tourStep, setTourStep] = useState<number | null>(null);
  useEffect(() => {
    if (liveMode || follow || preview) return; // the tour teaches the mock (pick clock, practice); a live or followed room skips it
    try {
      if (localStorage.getItem(TOUR_STORAGE_KEY) === "1") return;
    } catch { return; }
    const t = setTimeout(() => setTourStep(0), 600);
    return () => clearTimeout(t);
  }, []);
  const endTour = () => {
    setTourStep(null);
    try { localStorage.setItem(TOUR_STORAGE_KEY, "1"); } catch { /* ignore */ }
  };

  // -------------------------------------------------------------------------

  const statusPill = (() => {
    if (pro) return null; // the navy clock bar says it
    // The mock: one width and one box whatever it says, so the buttons beside it stay put as the count runs down.
    const sizes = [`You're up in ${state.config.teams * 2}`, `${state.config.teams * state.config.rounds} picks left`];
    const held = (text: ReactNode) => (liveMode ? text : <SteadyText sizes={sizes}>{text}</SteadyText>);
    if (onClockNow) {
      return (
        <span className={`inline-flex items-center rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground motion-safe:animate-pulse${liveMode ? "" : " justify-center border border-transparent tabular-nums"}`} data-testid="pill-up">
          {held("You're up")}
        </span>
      );
    }
    if (revealing) {
      const label = upIn != null ? `You're up in ${upIn}` : `${remaining} picks left`;
      return (
        <span
          className={`inline-flex items-center${liveMode ? "" : " justify-center"} rounded-full border border-primary/50 bg-primary/10 px-2.5 py-0.5 tabular-nums text-[11px] font-bold text-primary ${upIn === 1 ? "motion-safe:animate-pulse" : ""}`}
          title={upNext.length ? `Picking next: ${upNext.join(", ")}` : undefined}
          data-testid="pill-up"
        >
          {held(<>{label}{paused ? " · paused" : ""}</>)}
        </span>
      );
    }
    return null;
  })();

  const revealBar = (
    <div className="mb-1 flex min-h-6 flex-wrap items-center gap-1.5 px-0.5" data-testid="reveal-bar">
      {statusPill}
      {revealing && !liveMode && (
        <>
          <Button size="sm" variant="default" className="h-6 px-2 text-[11px]" onClick={reveal.skip} title="Apply the remaining picks now (Space)" data-testid="button-skip-reveal">
            <SkipForward className="mr-1 h-3 w-3" /> Skip to my pick
          </Button>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={reveal.togglePause} title={paused ? "Resume the reveal (Esc)" : "Pause the reveal (Esc)"} data-testid="button-pause-reveal">
            {paused ? <Play className="mr-1 h-3 w-3" /> : <Pause className="mr-1 h-3 w-3" />}
            <SteadyText sizes={["Resume", "Pause"]}>{paused ? "Resume" : "Pause"}</SteadyText>
          </Button>
        </>
      )}
      {/* The Command Center's bar shares the title's line: on your own pick the two buttons leave, and their place is
          kept so the speed and sound controls after them do not jump back.
          */}
      {!revealing && cc && !isPhone && (
        <span className="invisible inline-flex items-center gap-1.5" aria-hidden="true" data-testid="reveal-buttons-place">
          <Button size="sm" variant="default" className="h-6 px-2 text-[11px]" disabled tabIndex={-1}><SkipForward className="mr-1 h-3 w-3" /> Skip to my pick</Button>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled tabIndex={-1}><Pause className="mr-1 h-3 w-3" /><SteadyText sizes={["Resume", "Pause"]}>Pause</SteadyText></Button>
        </span>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {!liveMode && <div className="inline-flex overflow-hidden rounded-md border border-input" role="group" aria-label="Reveal speed" data-testid="speed-control">
          {REVEAL_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => reveal.setSpeed(s)}
              aria-pressed={reveal.speed === s}
              className={`h-6 px-2 text-[11px] font-semibold ${reveal.speed === s ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"}`}
              title={s === "instant" ? "Show every CPU pick at once" : s === "1x" ? "One CPU pick every 1.6 seconds" : "One CPU pick every 0.9 seconds"}
              data-testid={`speed-${s}`}
            >
              {SPEED_LABEL[s]}
            </button>
          ))}
        </div>}
        <button
          type="button"
          onClick={() => reveal.setSoundOn(!reveal.soundOn)}
          aria-pressed={reveal.soundOn}
          className={`inline-flex h-6 w-6 items-center justify-center rounded-md border border-input ${reveal.soundOn ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}
          title={reveal.soundOn ? "Sound on: a click when you are on the clock" : "Sound off"}
          data-testid="button-sound"
        >
          {reveal.soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          <span className="sr-only">{reveal.soundOn ? "Sound on" : "Sound off"}</span>
        </button>
        {liveMode?.myPicks && !practice && <TurnAlertsButton size="bar" phone={isPhone} />}
        {!pro && <button
          type="button"
          onClick={() => setHelpOpen(true)}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-input text-muted-foreground hover:text-foreground"
          title="Keyboard shortcuts (?)"
          data-testid="button-shortcuts"
        >
          <Keyboard className="h-3.5 w-3.5" />
          <span className="sr-only">Keyboard shortcuts</span>
        </button>}
      </div>
    </div>
  );

  // Commissioner pick: during another team's turn the commissioner's Draft buttons are outlined, not
  // the solid green of your own turn, so a pick for someone else never reads as yours.
  const COMMISH = " !border !border-primary !bg-background !text-primary !shadow-none hover:!bg-primary/10";
  const liveDone = !!liveMode && state.complete;
  // A missed clock in a draft that skips the pick (DC2) takes nobody: the pick in hand (skipsAtZero), else your next one.
  const missSkips = !!liveMode && (onClockNow ? !!liveMode.skipsAtZero : !!liveMode.skipsOnExpiry);
  const draftButtonFor = (id: string, extraClass = "h-6 px-2.5 text-[12px]", testId = `button-draft-${id}`, noTouchTarget = false) => liveDone ? null : (
    <Button size="sm" className={`${extraClass}${forTeam ? COMMISH : ""}`} title={forTeam ? `${liveMode?.owedPick ? "Owed" : "Commissioner"} pick for ${forTeam}` : undefined} disabled={!canDraft || pickBusy || (!forTeam && !!outsideRoom?.reasons[id])} onClick={() => pick(id)} data-testid={testId} data-no-touch-target={noTouchTarget ? "" : undefined}>
      {draftLabel}
    </Button>
  );
  // The Pro Table's props hold still between clock ticks, so the memoized table skips the once-a-second render.
  const proDraftButton = useCallback((id: string, cls?: string, noTouchTarget?: boolean) => (
    <Button size="sm" className={cls ?? "h-6 px-2.5 text-[12px]"} disabled={!canDraft || pickBusy} onClick={() => pick(id)} data-testid={`button-draft-${id}`} data-no-touch-target={noTouchTarget ? "" : undefined}>
      Draft
    </Button>
  ), [canDraft, pickBusy, pick]);
  const openProfile = useCallback((p: PoolPlayer) => setProfileOf({ id: p.id, name: p.name, open: true }), []);
  const openPlayer = useCallback((id: string) => { const p = byId.get(id); if (p) openProfile(p); }, [byId, openProfile]);
  const closeProfile = useCallback(() => setProfileOf((c) => (c ? { ...c, open: false } : c)), []);
  const showBoard = useCallback(() => { setView("board"); setBoardAsked(true); }, []);
  // The page's View Full Board (season rooms, Draft Complete): the Draft Board view, scrolled up under the recap.
  const boardTopRef = useRef<HTMLDivElement | null>(null);
  const viewRef = liveMode?.viewRef;
  useEffect(() => {
    if (!viewRef) return;
    viewRef.current = {
      showBoard: () => {
        setView("board");
        setBoardAsked(true);
        requestAnimationFrame(() => (boardTopRef.current ? boardTopRef.current.scrollIntoView({ behavior: "smooth", block: "start" }) : window.scrollTo({ top: 0 })));
      },
    };
    return () => { viewRef.current = null; };
  }, [viewRef]);
  const recap = liveDone ? liveMode?.recap ?? null : null;

  const filtersBar = (
    <Card className="p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={searchRef}
          placeholder={liveMode ? "Search players" : "Search players…"}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-48 rounded-md border border-input bg-background px-2.5 text-[13px]"
          data-testid="input-draft-search"
        />
        {posChips.map((pos) => (
          <Button key={pos} size="sm" variant={posFilter === pos ? "default" : "outline"} className="h-7 px-2 text-[12px]"
            onClick={() => setPosFilter(pos)} data-testid={`chip-draft-pos-${pos}`}>
            {pos === "ALL" ? "All" : pos}
          </Button>
        ))}
        <Button size="sm" variant={showDrafted ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={showDrafted}
          onClick={() => setShowDrafted((v) => !v)} data-testid="chip-draft-show-drafted">
          Show Drafted
        </Button>
        {hasIl && (
          <Button size="sm" variant={hideIl ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={hideIl}
            onClick={() => setHideIl((v) => !v)} data-testid="chip-draft-hide-il">
            Hide IL
          </Button>
        )}
        {hasProspects && (
          <Button size="sm" variant={hideProspects ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={hideProspects}
            onClick={() => setHideProspects((v) => !v)} data-testid="chip-draft-hide-prospects">
            Hide Prospects
          </Button>
        )}
        {dynastyPool && (
          <>
            <Button size="sm" variant={onlyProspects ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={onlyProspects}
              onClick={() => setOnlyProspects((v) => !v)} data-testid="chip-draft-only-prospects">
              Prospects Only
            </Button>
            {AGE_LIMITS.map((limit) => (
              <Button key={limit} size="sm" variant={maxAge === limit ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={maxAge === limit}
                onClick={() => setMaxAge((v) => (v === limit ? null : limit))} data-testid={`chip-draft-age-${limit}`}>
                {ageChipLabel(limit)}
              </Button>
            ))}
            {horizonPool && HORIZONS.map((h) => (
              <Button key={h} size="sm" variant={horizon === h ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={horizon === h}
                title="Sort by dynasty value over this many seasons. Click again for board order."
                onClick={() => setHorizon((v) => (v === h ? null : h))} data-testid={`chip-draft-horizon-${h}`}>
                {HORIZON_CHIP_LABEL[h]}
              </Button>
            ))}
          </>
        )}
        {listRankBy && <RankByMenu rank={listRankBy} tall={isPhone} />}
      </div>
    </Card>
  );
  // Full-season league rooms: the stats table (boards Main, YourTurn and PhoneTurn). The room's own filters ride in
  // its toolbar as chips; the table, its pager and the keyboard highlight read the same rows as the plain list.
  // Hide IL and Hide Prospects start as statusFilterDefaults says (Hide IL off everywhere, DR9): the phone's "Sort and
  // Filters (n)" counts only a toggle moved off its default, so each says what its default is.
  const statusDefaults = statusFilterDefaults({ live: !!liveMode && !practice, showProspects: !!liveMode?.showProspects });
  const statsToggles = (): FilterToggle[] => [
    { key: "drafted", label: "Show Drafted", on: showDrafted, onToggle: () => setShowDrafted((v) => !v), testId: "chip-draft-show-drafted" },
    ...(hasIl ? [{ key: "il", label: "Hide IL", on: hideIl, onToggle: () => setHideIl((v) => !v), testId: "chip-draft-hide-il", defaultOn: statusDefaults.hideIl }] : []),
    ...(hasProspects ? [{ key: "prospects", label: "Hide Prospects", on: hideProspects, onToggle: () => setHideProspects((v) => !v), testId: "chip-draft-hide-prospects", defaultOn: statusDefaults.hideProspects }] : []),
    ...(dynastyPool ? [
      { key: "only", label: "Prospects Only", on: onlyProspects, onToggle: () => setOnlyProspects((v) => !v), testId: "chip-draft-only-prospects" },
      ...AGE_LIMITS.map((limit) => ({ key: `age-${limit}`, label: ageChipLabel(limit), on: maxAge === limit, onToggle: () => setMaxAge((v) => (v === limit ? null : limit)), testId: `chip-draft-age-${limit}`, group: "Age", groupNone: "Any Age" })),
      ...(horizonPool ? HORIZONS.map((h) => ({ key: `h-${h}`, label: HORIZON_CHIP_LABEL[h], on: horizon === h, onToggle: () => setHorizon((v) => (v === h ? null : h)), title: "Sort by dynasty value over this many seasons. Click again for board order.", testId: `chip-draft-horizon-${h}`, group: "Value", groupNone: "Board Order" })) : []),
    ] : []),
  ];
  const pickKind = (k: PlayerKind) => {
    setKind(k);
    if (!kindChips(posChips, k).includes(posFilter)) setPosFilter("ALL");
  };
  // The Draft column never goes away: between your picks the button stays where it is, gray, so the table
  // holds still. It used to swap with Queue, the words were different widths, and every row jumped. A spectator has no
  // Draft button to hold; the star beside it is the row's queue.
  const draftColumn = userTeam != null || !!liveMode?.forTeam;
  const statsAction = (p: StatsRow): ReactNode => (draftColumn ? draftButtonFor(p.id, ROW_DRAFT_CLS) : null);
  // Full-season league rooms: the status band with the ticker inside it (boards Main, YourTurn and PhoneTurn), and the
  // Best Options cards on your turn. Their Draft buttons go through the room's own pick confirm.
  const statusBand = () => {
    const slotTeam = teamOnClock(overall, state.config.teams, state.config.order);
    const from = onClockNow && ownerOf(state, overall) !== slotTeam ? teamName(state, slotTeam) : null;
    // A pick that skips at 0:00 (DC2) takes nobody then: the band says the draft moves on instead of naming a player.
    const skips = !!liveMode!.skipsAtZero;
    // A missed clock always takes the first legal queued player, so the band names him whenever there is one.
    const noClock = !!liveMode?.noClock;
    const autoId = onClockNow && !skips && !noClock ? firstLegalQueued(state, liveQueue) : null;
    // A phone's draft has no Board tab, so the strip's open picks the viewer can trade start one, as the round board's do.
    const trade = isPhone && !liveDone ? liveMode?.pickTrade ?? null : null;
    const stripTrade = trade ? { canTrade: (o: number) => trade.picks.has(o), onTrade: trade.onTrade } : null;
    const auto = autoId && byId.get(autoId) ? { name: byId.get(autoId)!.name, queueNo: liveQueue.indexOf(autoId) + 1 } : null;
    const turnId = autoId ?? liveQueue[0] ?? bestAvailable[0]?.id ?? null;
    const turnP = turnId ? byId.get(turnId) ?? null : null;
    return (
      <StatusBand state={state} targets={boardPlanTargets} mode={bandNow!} phone={isPhone} onClockTeam={teamLabel(state, onClock)} onClockAuto={autoSeats.has(onClock)} autoSeats={autoSeats} orderWaiting={orderWaiting}
        clock={(render: (secs: number | null) => ReactNode) => <ClockSeconds clock={clock}>{render}</ClockSeconds>} clockText={clockText} clockSeconds={band!.clockSeconds}
        sleepLine={() => clockSleepsLine(Date.now(), liveMode?.status, liveMode?.sleep)}
        next={nextPickNote(state, myPicksSet, overall, bandNow!)} run={!liveSimple && tiers.runs[0] ? runChipText(state, tiers.runs[0]) : null}
        from={from} autoPick={auto} skipsAtZero={skips} pickBusy={pickBusy} flipOverall={flipOverall}
        onMenu={liveMode?.roomMenu ? () => setRoomMenuOpen(true) : undefined} backHref={liveMode?.roomMenu?.backHref ?? null}
        noClock={noClock}
        turnPick={turnP ? { name: lastName(turnP.name), full: turnP.name, why: noClock ? null : skips ? SKIP_AT_ZERO : auto ? `At 0:00 we take him, Queue #${auto.queueNo}` : "At 0:00 we take the top player" } : null}
        onTurnPick={() => { if (turnId) pick(turnId); }} onOpenPlayer={openPlayer} pickTrade={stripTrade}
        actions={practice && !isPhone && revealing ? <BandRevealButtons reveal={reveal} /> : undefined} />
    );
  };
  const bestOptionsCards = () => (band && bestOpts.length > 0 ? (
    <BestOptions options={bestOpts} byId={byId} phone={isPhone} disabled={!onClockNow || pickBusy} onDraft={pick} onOpen={openProfile} />
  ) : null);
  // The phone's Sort By (Settings sheet) and the gray line over its labels: Rank, or one category of either side.
  const phoneSortLabel = (): string => {
    if (!listCols || isRankOrder(sortNow)) return "Rank";
    const side = statSortSide(sortNow.key);
    return (side ? (side === "hitting" ? listCols.hitting : listCols.pitching) : []).find((c) => side && statSortKey(side, c) === sortNow.key)?.label ?? "Rank";
  };
  const phoneSortedBy = (): string => `Sorted by ${isRankOrder(sortNow) ? rankBy?.options.find((o) => o.key === rankBy.value)?.label ?? "Rank" : phoneSortLabel()}`;
  // Picking a category in Sort By turns the stats on and shows its side (a pitching stat shows Pitchers), best first.
  const pickPhoneSort = (key: string) => {
    if (!listCols || key === "rank") { setStatSort(RANK_SORT); return; }
    const side = statSortSide(key);
    if (side) pickKind(side === "pitching" ? "pitchers" : "hitters");
    if (!phoneStatsPick) setPhoneStats(true);
    setStatSort(nextPhoneSort(RANK_SORT, key, listCols));
    setHl(-1);
  };
  const phoneSortMenu = () => (phoneTabs && listCols ? {
    value: isRankOrder(sortNow) ? "rank" : sortNow.key, label: phoneSortLabel(), onPick: pickPhoneSort,
    groups: [
      { label: "Hitting", items: listCols.hitting.map((c) => ({ key: statSortKey("hitting", c), label: c.label })) },
      { label: "Pitching", items: listCols.pitching.map((c) => ({ key: statSortKey("pitching", c), label: c.label })) },
    ],
  } : null);
  // Show Stats on shows one side: a position from the other side (SP while Hitters opens) goes back to the whole side.
  const togglePhoneStats = () => {
    if (!phoneStatsPick && !kindChips(posChips, phoneSide(kind)).includes(posFilter)) setPosFilter("ALL");
    setPhoneStats(!phoneStatsPick);
  };
  // Reset: the Players List and the filters back to where a room starts (Show Stats stays as the manager set it).
  const resetPhoneSettings = () => {
    setShowDrafted(false); setHideIl(statusDefaults.hideIl); setHideProspects(statusDefaults.hideProspects);
    setOnlyProspects(false); setMaxAge(null); setHorizon(null); setStatSort(RANK_SORT); setPosFilter("ALL");
    if (rankBy && rankBy.value !== "league") rankBy.onChange("league");
    if (roomStats && roomStats.source !== "projections") roomStats.setSource("projections");
  };
  const statsList = () => {
    const rs = roomStats!;
    const toolbar = (
      <StatsToolbar phone={isPhone} panels={threeUp} search={search} onSearch={setSearch} searchRef={searchRef} kind={kindNow} onKind={pickKind}
        layout={rs.layout} onLayout={rs.setLayout}
        chips={kindChips(posChips, kindNow).filter((c) => c !== "ALL")} pos={posFilter} onPos={setPosFilter} toggles={statsToggles()}
        options={rs.options} source={rs.source} onSource={rs.setSource} loading={rs.loading} count={listed.length} rank={rankBy}
        onMore={liveMode?.roomMenu ? () => setRoomMenuOpen(true) : undefined} sides={phoneStats} />
    );
    const rankOf = shownRanks ? (p: StatsRow) => shownRanks.get(p.id) ?? null : undefined;
    const onSort = (key: string) => { setStatSort((cur) => nextStatSort(cur, key, listCols ?? rs.columns)); setHl(-1); };
    const common = { kind: kindNow, pos: posFilter, cols: rs.columns, book: rs.book, statsLabel: rs.label, sort: sortNow, onSort, showTiers: !practice && !oddsSortOn && !horizonRank && !myRanks, adp: adpBook, onOpen: openProfile, rankOf };
    const onPage = (set: (pg: number) => void) => (pg: number) => { set(pg); setHl(-1); };
    // All split: each section (a side with players in it) is its page of the room's list, its own pager and tiers.
    const hitN = listWin.to - listWin.from;
    const parts = statsSections?.filter((sec) => sec.rows.length > 0).map((sec, i) => {
      const hit = sec.kind === "hitters";
      return {
        ...sec, first: hit ? 0 : hitN, page: hit ? listRows.slice(0, hitN) : listRows.slice(hitN),
        // The second section opens with a rule under the first one's pager.
        attrs: { "aria-label": hit ? "Hitters" : "Pitchers", className: i > 0 ? "border-t border-border" : undefined, "data-testid": `stats-section-${sec.kind}` },
        pager: <StatsPager total={sec.rows.length} win={hit ? listWin : pitchWin} onPage={onPage(hit ? setListPage : setPitchPage)} testId={`draft-pager-${sec.kind}`} />,
      };
    }) ?? null;
    const pager = <StatsPager total={listed.length} win={listWin} onPage={onPage(setListPage)} />;
    const emptyNote = <p className="px-4 py-6 text-[13px] text-muted-foreground md:px-5" data-testid="stats-empty">No players to show.</p>;
    const empty = parts && parts.length === 0 && emptyNote;
    // The Value columns follow the Stats source (useRoomStats). The rank beside the dollars needs the width: a panel under
    // 1400px keeps the dollars alone.
    const dollars = noValue ? null : rs.value ? { label: rs.value.label, byId: rs.value.byId, ranks: valueNarrow || isPhone ? null : rs.value.ranks, view: rs.value.view, onView: rs.value.setView }
      : rs.dollarLabel && rs.dollars ? { label: rs.dollarLabel, byId: rs.dollars } : null;
    // Your next picks as lines in a list in rank order, each above the first player who should still be there. A row's
    // place is on the whole board (boardPlaces), so a filtered list (a side, a position, a search) puts each line where
    // the board does. The page's first row can hold one when the row before it sits on the page before.
    const nextPicks = (myPicksSet ?? []).filter((o) => o > overall).map((o) => ({ away: o - overall, label: `Your Pick ${pickLabel(state, o)}` }));
    // Phone and the three panels: one list, its page listWin (no split sections).
    const lines = isRankOrder(sortNow) && (!myRanks || (!!practice && rankBy?.value === "adp")) && boardPlaces ? pageYourPickLines(boardPlaces, listed, listWin, nextPicks) : new Map<number, string>();
    if (isPhone) {
      return (
        <div ref={phoneListRef} className="-mx-4 bg-background" data-testid="stats-list">
          {toolbar}
          {/* The app's list has no Best Options row: the players start right under the positions. */}
          {phoneStats && listCols && (
            <PhoneStatsHead source={rs.label} sortedBy={phoneSortedBy()} heads={columnHeaders(listCols, kindNow)} sort={sortNow}
              onSort={(key) => { setStatSort((cur) => nextPhoneSort(phoneSort(listCols, kindNow, cur), key, listCols)); setHl(-1); }} />
          )}
          <StatsRowsPhone rows={listRows} sort={sortNow} onOpen={openProfile} rankOf={rankOf}
            queued={new Set(liveQueue)} onToggleQueue={toggleQueue} action={(p) => (draftColumn ? draftButtonFor(p.id, PHONE_DRAFT_CLS) : null)} done={liveDone} adp={adpBook} lines={lines}
            stats={phoneStats && listCols ? { cols: listCols, book: rs.book, kind: kindNow, pos: posFilter } : null} />
          {pager}
        </div>
      );
    }
    const deskTable = { ...common, highlight: hlIdx, onRow: setHl, queued: new Set(liveQueue), onToggleQueue: toggleQueue, action: statsAction, done: liveDone };
    if (threeUp) {
      return (
        <div className="flex min-h-0 flex-1 flex-col" data-testid="stats-list">
          {bestOn && bestOptionsCards()}
          {confirmBar}
          {toolbar}
          <div className={`min-h-0 flex-1 overflow-auto border-t border-border ${THIN_SCROLL}`} data-testid="stats-scroll">
            {/* All is One List here (allLayout), so the panel never holds the two split tables. */}
            <StatsTableDesktop {...deskTable} panel dollars={dollars} lines={lines} rows={listRows} leftByTier={statsLeft} tools={toolCols} />
            {listRows.length === 0 && emptyNote}
            {pager}
          </div>
        </div>
      );
    }
    return (
      <>
        {bestOptionsCards()}
        {confirmBar}
        <Card className="overflow-hidden border-secondary/80 bg-background" data-testid="stats-list">
          {toolbar}
          {parts ? (
            <>
              {parts.map((sec) => (
                <section key={sec.kind} {...sec.attrs}>
                  <StatsSectionHead kind={sec.kind} left={sec.left} />
                  <StatsTableDesktop {...deskTable} kind={sec.kind} rows={sec.page} first={sec.first} leftByTier={sec.tiers} />
                  {sec.pager}
                </section>
              ))}
              {empty}
            </>
          ) : (
            <>
              <StatsTableDesktop {...deskTable} rows={listRows} leftByTier={statsLeft} />
              {listRows.length === 0 && emptyNote}
              {pager}
            </>
          )}
        </Card>
      </>
    );
  };
  // The desktop Command Center lists every pick under the Queue (PickFeed), so only a trade's confirmation floats.
  const ccDesk = cc && !isPhone;
  const ccRail = ccDesk && !ccTooNarrow && !follow?.embeddedIn;
  // How far down the board the room's tables can reach: every pick of the draft, and the 80 players the list shows.
  const listReach = state.config.teams * state.config.rounds + 80;
  const toastWhere = toastPlace({ live: isLive, phone: isPhone, phoneTabs, phonePro, feedShowsIt: (threeUp || ccDesk) && !toasts.some((t) => t.trade) });
  const railToasts = ccDesk && toastWhere !== "screen-reader" ? toasts.filter((t) => t.trade) : toasts;
  const confirmBar = armed && hlPlayer && armed.id === hlPlayer.id && (
      <div className="flex items-center gap-2 rounded-md border border-primary/60 bg-primary/10 px-2.5 py-1.5 text-[12px]" role="alert" data-testid="confirm-bar">
        <span>Draft <strong>{hlPlayer.name}</strong>? Press Enter again to confirm, Esc to cancel.</span>
        <Button size="sm" className="ml-auto h-6 px-2.5 text-[12px]" onClick={() => { setArmed(null); pick(hlPlayer.id); }} data-testid="button-confirm-draft">
          Confirm
        </Button>
      </div>
    );
  const queueCard = (ccMode: boolean) => (
    // Command Center: a flex card whose body scrolls inside it when the fixed view runs short.
    <Card className={`p-3${phonePro && shownView === "team" ? " hidden" : ""}${ccMode ? ` flex min-h-0 flex-col${panels.queue ? " shrink-0" : " max-h-[45%]"}` : ""}`} data-tour="queue">
      {ccMode ? (
        <PanelHead title="Queue" sub={panels.queue ? `${liveQueue.length} Players` : `${nextTwo[0] ? `At ${nextTwo[0]}` : "Odds"} / ${ccLabels.gain}`} collapsed={panels.queue} onToggle={() => togglePanel("queue")} testId="cc-queue" />
      ) : (
      <h2 className="mb-1.5 flex items-center gap-1.5 text-[13px] font-bold">
        <Star className="h-3.5 w-3.5 text-primary" fill="currentColor" /> Queue ({liveQueue.length})
        {/* Pro Table phone: no sound row up top, so the turn alerts bell sits here. */}
        {phonePro && liveMode?.myPicks && <span className="ml-auto sm:hidden"><TurnAlertsButton size="phone" phone /></span>}
      </h2>
      )}
      {!(ccMode && panels.queue) && <QueueBodyBox scroll={ccMode}>
      {liveMode && !liveDone && liveQueue[0] && byId.get(liveQueue[0]) && (
        // Who goes in next: the top of the queue still on the board is the auto-pick.
        <p className={`mb-2 rounded-md bg-primary/10 px-2.5 py-1.5 ${phonePro ? "text-[13px]" : "text-[12px]"}`} data-testid="queue-next-up">
          <span className="font-semibold">Up next: {byId.get(liveQueue[0])!.name}.</span>{" "}
          {/* A missed clock always takes the queue first, unless the draft skips the pick at 0:00. */}{!liveMode.noClock && <span className="text-muted-foreground">{missSkips ? MISS_SKIPS_LINE : "If your clock runs out, he is the pick."}</span>}
        </p>
      )}
      {!ccMode && queueLine && (
        <p className="mb-1.5 text-[11px] text-muted-foreground" data-testid="queue-odds-line">{queueLine}</p>
      )}
      {!queueLine && proQueueOdds && proOddsTarget != null && (
        <p className="mb-1.5 text-[11px] text-muted-foreground" data-testid="queue-odds-line">Chance each is still there at your next pick, {pickLabel(state, proOddsTarget)}</p>
      )}
      {queueRows.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{liveMode && !missSkips ? "Star players to line them up. The queue drops anyone who gets taken, and auto-pick drafts from the top of it when your clock runs out." : "Star players to line them up. The queue drops anyone who gets taken."}</p>
      ) : (
        <div className="space-y-1" ref={queueListRef}>
          {queueRows.map((id, i) => {
            const p = byId.get(id)!;
            const gone = !availableSet.has(id);
            const dragging = drag?.from === i;
            const dropHere = drag && drag.over === i && drag.from !== i;
            return (
              <div
                key={id}
                data-queue-row
                // Wraps to a second line in a narrow panel rather than squeezing the name.
                className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded ${phonePro ? "min-h-11 text-[14px]" : "text-[12px]"} ${
                  gone ? "bg-destructive/10 text-destructive line-through" : ""
                }${dragging ? " opacity-50" : ""}${dropHere ? (drag!.from > i ? " border-t-2 border-primary" : " border-b-2 border-primary") : ""}`}
                data-testid={`queue-row-${id}`}
              >
                <button
                  type="button"
                  className="shrink-0 cursor-grab touch-none text-muted-foreground/50 hover:text-foreground active:cursor-grabbing"
                  title="Drag to reorder"
                  aria-label={`Reorder ${p.name}`}
                  {...grip(i)}
                  data-testid={`queue-grip-${id}`}
                >
                  <GripVertical className={phonePro ? "h-5 w-5" : "h-3.5 w-3.5"} />
                </button>
                <span className="w-4 shrink-0 tabular-nums text-[10px] text-muted-foreground">{i + 1}</span>
                <PosChip pos={p.position} />
                {/* The whole name on one line, never truncated (AGENTS.md); the last-of-tier chip stays one inline chip. */}
                <span className="whitespace-nowrap font-medium">{shortName(p.name)}</span>
                <DraftStatusTags p={p} compact />
                {onClockNow && !liveSimple && tiers.lastOfTierIds.has(id) && <span className="shrink-0 whitespace-nowrap"><LastOfTierChip flag={tiers.lastOf(id)!} /></span>}
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  {gone && (
                    <span className="rounded bg-destructive/15 px-1 text-[10px] font-bold no-underline" data-testid={`gone-${id}`}>Gone</span>
                  )}
                  {!gone && oddsOn && oddsNext?.has(id) && (
                    <OddsChip p={oddsNext.get(id)!} title={oddsTitle(id)} testId={`odds-${id}`} />
                  )}
                  {ccMode && !gone && (
                    <b className="w-7 text-right tabular-nums text-[12px]" data-testid={`queue-pts-${id}`}>{impactTable.has(id) ? formatGain(impactTable.get(id)!.pointsGain) : "·"}</b>
                  )}
                  {!gone && !oddsOn && proQueueOdds?.has(id) && (
                    <OddsChip p={proQueueOdds.get(id)!} title={`${oddsPct(proQueueOdds.get(id)!)}% chance he is still there at ${pickLabel(state, proOddsTarget!)}`} testId={`odds-${id}`} />
                  )}
                  {!gone && draftButtonFor(id, phonePro ? "h-9 px-3 text-[13px] disabled:border disabled:border-border disabled:bg-background disabled:text-muted-foreground disabled:opacity-100" : "h-5 px-1.5 text-[10px]", `button-queue-draft-${id}`)}
                  <button onClick={() => toggleQueue(id)} className="text-muted-foreground/50 hover:text-destructive" aria-label={`Remove ${p.name} from queue`}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {/* The practice mock's own clock: an expiry takes the queue only with this box on. */}
      {!follow && !liveMode && <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
        <input
          type="checkbox"
          className="h-3.5 w-3.5 accent-primary"
          checked={autoQueue}
          onChange={(e) => setAutoQueue(e.target.checked)}
          data-testid="toggle-auto-queue"
        />
        Auto-pick from my queue when the clock runs out
      </label>}
      {/* A live draft: a missed clock always takes the queue first, so the one switch is whether the
          pick goes in the moment you are up (the draft's instantPick).
          */}
      {liveMode?.onInstantPickChange && liveMode.status !== "complete" && (
        <label className={`mt-2 flex cursor-pointer items-start gap-1.5 ${phonePro ? "text-[13px]" : "text-[11px]"} text-muted-foreground`}>
          <input type="checkbox" className="mt-px h-3.5 w-3.5 shrink-0 accent-primary" checked={!!liveMode.instantPick} onChange={(e) => liveMode.onInstantPickChange!(e.target.checked)} data-testid="toggle-instant-pick" />
          <span>
            <span className="font-semibold text-foreground">Auto-Pick From My Queue</span>
            <span className="block" data-testid="instant-pick-help">Drafts your top available queued player the moment you are up.</span>
          </span>
        </label>
      )}
      {liveMode?.onAutoDraftChange && !liveDone && (
        <label className={`mt-1.5 flex cursor-pointer items-center gap-1.5 ${phonePro ? "text-[13px]" : "text-[11px]"} text-muted-foreground`}>
          <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={!!liveMode.autoDraft} onChange={(e) => liveMode.onAutoDraftChange!(e.target.checked)} data-testid="toggle-auto-draft" />
          Auto-draft my picks: 2 seconds after I'm up, no waiting for the clock
        </label>
      )}
      </QueueBodyBox>}
    </Card>
  );

  // -------------------------------------------------------------------------
  // Season rooms (boards Main, YourTurn, PhoneTurn and PhoneChat): the rail's My Team | Queue card over the docked Room
  // Chat on a desktop; bottom tabs on a phone, the same card in its My Team and Queue tabs.
  const railDraft = (id: string): ReactNode => (draftColumn ? draftButtonFor(id,
    `h-[30px] w-[56px] rounded-[7px] px-0 text-[12px] font-bold${forTeam ? "" : " border-[#2D7A22] bg-[#2D7A22] text-white hover:bg-[#1F5C17] dark:border-primary dark:bg-primary dark:text-primary-foreground"} ${DRAFT_GRAY_CLS}`,
    `button-queue-draft-${id}`) : null);
  const queueList = (phone: boolean) => (
    <QueueList rows={railQueue} listRef={queueListRef} draftButton={phone ? (id) => (draftColumn ? draftButtonFor(id, PHONE_DRAFT_CLS, `button-queue-draft-${id}`) : null) : railDraft} onRemove={toggleQueue} phone={phone} onOpen={openPlayer}
      onMoveUp={(i) => moveQueueRow(i, i - 1)} onMoveDown={(i) => moveQueueRow(i, i + 1)}
      empty="Star a player to add him to your queue." />
  );
  const autoDraftSwitch = liveMode?.onAutoDraftChange && !liveDone ? { on: !!liveMode.autoDraft, onChange: liveMode.onAutoDraftChange } : null;
  const instantSwitch = liveMode?.onInstantPickChange && liveMode.status !== "complete" ? { on: !!liveMode.instantPick, onChange: liveMode.onInstantPickChange } : null;
  // One queue switch: in a live room Auto-Pick From My Queue is the pick-when-I'm-up
  // switch, and nothing else; a missed clock taking from the queue is the engine's default. The practice mock keeps its
  // own clock's switch.
  const queueSwitch = liveMode && !practice ? instantSwitch : { on: autoQueue, onChange: setAutoQueue };
  const railCard = (which: RailTab) => {
    if (userTeam == null) return <WatchingNote />;
    const picksOf = state.config.userPicks?.length ?? state.config.rounds;
    const note = which === "queue" ? <NeedsNote needs={railNeeds} />
      : which === "cats" ? meter?.note
      : liveSimple ? `${roster.length} of ${picksOf} Picks` : `${live.meter.startersFilled} of ${live.meter.startersTotal} Filled`;
    const strategy = live.picksMade >= STRATEGY_MIN_PICKS ? live.grade.strategyLine : null;
    return (
      <RailCard testId={`rail-${which}`} tight={which === "queue"} className="min-[960px]:max-h-[60%]">
        <RailTabBar tab={which} onTab={setRailTab} queueCount={liveQueue.length} note={note} cats={!!meter} />
        <div className="min-h-0 overflow-y-auto" role="tabpanel">
          {which === "cats" && meter ? <LeagueCategoryMeter meter={meter} />
            : which === "team"
            ? (liveSimple ? <MyTeamPicks players={roster} /> : <MyTeamSlots cells={railCells} needs={railNeeds} strategy={strategy} />)
            : (<>
              {queueList(false)}
              <QueueSwitches autopick={queueSwitch} autoDraft={autoDraftSwitch} instant={null} />
            </>)}
        </div>
      </RailCard>
    );
  };
  // The league room's Draft Board: position tint, the club as its team pill, Highlight, Cell
  // Color and Fit to Screen (room/LeagueDraftBoard.tsx). The on-the-clock cell ticks with the room's clock.
  const seasonBoard = () => (
    <>
      {liveMode?.keepers}
      {orderWaiting ? (
        <p className="rounded-lg border border-border bg-card px-4 py-5 text-[14px] text-muted-foreground max-md:mx-0 max-md:mt-3" data-testid="board-order-waiting">{orderWaitingBoardNote(orderWaiting)}</p>
      ) : isPhone && !liveDone ? (
        <PhoneRoundBoard state={state} trade={liveMode?.pickTrade ?? null} onOpenPlayer={openPlayer} targets={boardPlanTargets}
          nowLabel={liveMode?.status === "scheduled" ? "Up First" : liveMode?.status === "paused" ? "Paused" : "On the Clock"} />
      ) : <LeagueDraftBoard fitFirst={threeUp} targets={boardPlanTargets} state={state} flipOverall={flipOverall} phone={isPhone} trade={liveMode?.pickTrade ?? null} onOpenPlayer={openPlayer} keeperMoves={liveMode?.keeperMoves ?? null}
        nowLabel={liveMode?.status === "scheduled" ? "Up First" : liveMode?.status === "paused" ? "Paused" : "On the Clock"}
        clockLeft={liveMode?.status === "active" ? <ClockSeconds clock={clock}>{(secs) => (secs != null ? `${clockText(secs)} left` : null)}</ClockSeconds> : undefined} />}
    </>
  );
  // Desktop: the list (or the board) and the 372px rail, which sticks under the room's header at the viewport's
  // height so the chat composer sits on the bottom edge (useRailFit). The column keeps the page's bottom room.
  const seasonDesk = () => (
    <div className="grid items-start gap-5 min-[960px]:grid-cols-[minmax(0,1fr)_372px]" data-testid="season-room">
      <div ref={mainColRef} className="min-w-0 space-y-2.5 min-[960px]:pb-9">
        {shownView === "board" ? seasonBoard() : statsList()}
      </div>
      <aside ref={railRef} aria-label="Your draft and room chat" style={{ top: `calc(var(--rail-head, 0px) + ${RAIL_GAP}px)` }}
        className="flex min-w-0 flex-col gap-3.5 max-[959px]:pb-9 min-[960px]:sticky min-[960px]:h-[calc(100vh-var(--rail-top,0px))]" data-testid="room-rail">
        {railCard(railTab === "cats" && !meter ? "team" : railTab)}
        {liveMode?.chat}
      </aside>
    </div>
  );
  // Each tab keeps its place: leaving one saves the window's scroll, coming back puts it back (a tab never visited, or a
  // tap on the open one, starts at the top). The scroll lands after the tab's body has painted (the layout effect).
  const pickPhoneTab = (t: PhoneRoomTab) => {
    const from = shownView;
    tabScroll.current[from] = window.scrollY;
    pendingTabScroll.current = t === from ? 0 : tabScroll.current[t] ?? 0;
    setBoardAsked(false);
    setView(t);
    if (t === view) { window.scrollTo({ top: 0 }); pendingTabScroll.current = null; }
  };
  // The team picker over the lineup: any team's seats (Option B).
  const teamPicker = (cls: string) => (
    <select aria-label="Look at a Team" value={shownTeam} onChange={(e) => setLookTeam(Number(e.target.value))} className={`w-full rounded-lg border border-border bg-background px-2 font-semibold ${cls}`} data-testid="team-picker">
      {Array.from({ length: state.config.teams }, (_, i) => <option key={i} value={i}>{`${leagueTeamName(state.config, i) ?? teamName(state, i)}${i === userTeam ? " (You)" : ""}`}</option>)}
    </select>
  );
  // Option B's left rail: the Queue over My Team | Categories.
  const leftRail = () => {
    const cats = railTab === "cats" && !!meter;
    const card = "flex min-h-0 flex-col rounded-[10px] border border-[#E2E6EA] bg-white dark:border-border dark:bg-card";
    return (
      <aside aria-label="Queue and team" className="flex min-h-0 flex-col gap-2.5 border-r border-[#E2E6EA] bg-[#F7F9FB] p-2.5 dark:border-border dark:bg-background" data-testid="room-rail">
        {userTeam == null ? <WatchingNote /> : (
          <>
            {/* The Queue is as tall as its list, up to half the rail, so an empty queue gives its room to the lineup;
                its three switches sit together under the list. */}
            <section className={`${card} max-h-[50%] flex-none`} data-testid="rail-queue">
              <div className="flex flex-none items-center justify-between gap-2 px-[11px] pb-[7px] pt-[9px]">
                <h2 className="m-0 font-display text-[20px] font-normal leading-none text-[#16264A] dark:text-foreground">Queue</h2>
                <span className="text-[12px] tabular-nums text-muted-foreground" data-testid="queue-count">{liveQueue.length} {liveQueue.length === 1 ? "Player" : "Players"}</span>
              </div>
              <div className={`min-h-0 flex-[0_1_auto] overflow-y-auto overflow-x-hidden ${THIN_SCROLL}`}>{queueList(false)}</div>
              <div className="flex-none"><QueueSwitches autopick={queueSwitch} autoDraft={autoDraftSwitch} instant={null} /></div>
            </section>
            <section className={`${card} flex-1`} data-testid="rail-team">
              <TeamTabs dense tab={cats ? "cats" : "team"} onTab={setRailTab} cats={!!meter}
                note={cats ? meter?.note : liveSimple ? `${roster.length} ${roster.length === 1 ? "Pick" : "Picks"}` : `${seatRows.filter((r) => r.player).length} of ${seatRows.length}`} />
              {cats ? <div className={`min-h-0 flex-1 overflow-y-auto px-1.5 ${THIN_SCROLL}`}><LeagueCategoryMeter meter={meter!} /></div>
                : liveSimple ? <div className="min-h-0 flex-1 overflow-y-auto px-[11px]"><MyTeamPicks players={roster} /></div> : (
                  <>
                    <div className="flex-none px-[11px] pb-2">{teamPicker("h-8 text-[12.5px]")}</div>
                    <div className={`min-h-0 flex-1 overflow-y-auto ${THIN_SCROLL}`}><SeatRows rows={seatRows} dense pickOf={pickOfPlayer} move={seatMove} /></div>
                  </>
                )}
            </section>
            {teamAd && <RaptiveAdSlot id={`${ROOM_AD_PREFIX}-team`} format="rectangle" className="flex-none [&>div]:mx-auto" />}
          </>
        )}
      </aside>
    );
  };
  // Option B: the Queue and team on the left, the views in the middle, the picks and chat on the right. The Draft Board
  // takes the whole width, with Show Panels to bring the rails back.
  const seasonPanels = () => {
    const tab = view === "board" ? "board" : view === "history" ? "history" : view === "impact" && toolsOn ? "impact" : "players";
    const fills = tab === "board";
    const rails = !fills || panelsOn;
    const tabs: { key: RoomView; label: string }[] = [
      { key: "players", label: "Players" }, ...(practice && toolsOn ? [{ key: "impact" as const, label: "Pick Impact" }] : []),
      { key: "board", label: "Draft Board" }, { key: "history", label: "Pick History" },
    ];
    // The practice room's ads: the Command Center's banner over the panels and its rectangle at the foot of the rail.
    const topAd = practice && roomAds && (
      <RaptiveAdSlot id={`${ROOM_AD_PREFIX}-top`} format="small-banner" desktopOnly className="flex flex-none justify-center px-3 pt-2 [&>div]:w-full [&>div]:max-w-[970px]" />
    );
    const railAd = practice && roomRect ? <RaptiveAdSlot id={`${ROOM_AD_PREFIX}-meter`} format="rectangle" className="flex-none border-t border-[#E2E6EA] px-2.5 py-2 dark:border-border [&>div]:mx-auto [&>div]:max-w-[336px]" /> : null;
    const wideRail = toolsOn || !!railAd;
    // The Pick Impact table needs the width (seventeen columns): the Queue and My Team step aside while it is open, the
    // Draft Tools rail stays to show the row you pick.
    const impactWide = tab === "impact";
    // The room's switches read like its filters: a navy outline and wash when on. Green stays with Draft and your picks.
    const toggle = (on: boolean) => `inline-flex h-[34px] flex-none items-center whitespace-nowrap rounded-lg border px-3 text-[13px] font-semibold ${on ? `${SET_CLS} text-foreground` : "border-border bg-background text-muted-foreground hover:text-foreground"}`;
    return (
      <>
      {topAd}
      <div className={`grid min-h-0 ${threeFits ? "flex-1" : "h-[calc(100vh-136px)]"} ${!rails ? "grid-cols-[minmax(0,1fr)]" : impactWide ? "grid-cols-[minmax(0,1fr)_320px] min-[1361px]:grid-cols-[minmax(0,1fr)_356px]" : wideRail ? "grid-cols-[316px_minmax(0,1fr)_320px] min-[1361px]:grid-cols-[336px_minmax(0,1fr)_356px]" : "grid-cols-[316px_minmax(0,1fr)_264px] min-[1361px]:grid-cols-[336px_minmax(0,1fr)_288px]"}`} data-testid="season-room">
        {rails && !impactWide && leftRail()}
        <div ref={mainColRef} className="flex min-h-0 min-w-0 flex-col">
          {/* The open view wears the navy of every other tab and switch in the room (the rails' tabs, the table's
              toggles), so one color says "selected". The search rides here on Players, where the row has room. */}
          <div className="flex flex-none items-center gap-2 px-3 pb-2 pt-2">
            <div role="tablist" aria-label="Room views" className="flex flex-none items-center gap-1">
              {tabs.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setView(t.key)}
                  className={`h-[34px] whitespace-nowrap rounded-lg px-3 text-[13px] font-bold ${tab === t.key ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:bg-[#F2F5F8] hover:text-foreground dark:hover:bg-muted"}`}
                  data-testid={`view-${t.key}`}>{t.label}</button>
              ))}
            </div>
            <span className="min-w-0 flex-1" />
            {tab === "players" && <RoomSearch search={search} onSearch={setSearch} searchRef={searchRef} />}
            {fills ? <button type="button" onClick={() => setPanelsOn(!panelsOn)} aria-pressed={panelsOn} className={toggle(panelsOn)} data-testid="toggle-panels">{panelsOn ? "Hide Panels" : "Show Panels"}</button>
              : tab === "players" && bestOpts.length > 0 ? <button type="button" onClick={() => setBestOn(!bestOn)} aria-pressed={bestOn} className={toggle(bestOn)} data-testid="toggle-best">Best Options</button> : null}
          </div>
          {tab === "players" ? statsList()
            : tab === "impact" ? <PracticeImpactView impact={leagueImpact} rows={impactViewList} byId={byId} focusId={toolFocus?.id ?? null} onSelect={setImpactPick} afterLocked={afterLocked}
                onUnlock={() => startCheckout("year")} onDraft={pick} canDraft={onClockNow && !pickBusy} reach={listReach} />
            : tab === "history" ? <PickHistory state={state} byId={byId} dollars={noValue ? undefined : roomStats?.dollars} dollarLabel={noValue ? null : roomStats?.dollarLabel ?? null} onOpen={openProfile} pickTimes={liveMode?.pickTimes ?? null} />
            : <div className={`min-h-0 flex-1 overflow-auto px-3 pb-3 ${THIN_SCROLL}`}>{seasonBoard()}</div>}
        </div>
        {rails && <aside aria-label={practice ? "Pick Impact and picks" : "Picks and chat"} className="flex min-h-0 flex-col border-l border-[#E2E6EA] dark:border-border" data-testid="room-feed">
          {practice ? practiceRail(railAd) : liveMode?.chat}
        </aside>}
      </div>
      </>
    );
  };
  const practiceRail = (ad?: ReactNode) => (
    <PracticeRail tab={toolsOn ? practiceTab : "picks"} onTab={setPracticeTab} tools={toolsOn} state={state} byId={byId} impact={toolImpact} data={practiceTools}
      onDraft={pick} canDraft={onClockNow && !pickBusy} onGoPro={() => startCheckout("year")} ad={ad} />
  );
  // The phone's Queue tab: Auto-Pick on top (Option B), the list, then the room's other two switches.
  const phoneQueue = () => (userTeam == null ? <div className="pt-3"><WatchingNote /></div> : (
    <div className="-mx-4 bg-background" data-testid="rail-queue">
      {queueSwitch && <div className="py-1.5"><QueueSwitches autopick={queueSwitch} autoDraft={null} instant={null} phone /></div>}
      {queueList(true)}
      {autoDraftSwitch && <div className="border-t border-[#EEF1F4] py-1.5 dark:border-border"><QueueSwitches autopick={null} autoDraft={autoDraftSwitch} instant={null} phone /></div>}
    </div>
  ));
  // The phone's My Team tab: any team's lineup, or your Category Meter.
  const phoneTeam = () => {
    if (userTeam == null) return <div className="pt-3"><WatchingNote /></div>;
    const cats = railTab === "cats" && !!meter;
    const picksOf = state.config.userPicks?.length ?? state.config.rounds;
    const filled = seatRows.filter((r) => r.player).length;
    return (
      <div className="-mx-4 bg-background" data-testid="rail-team">
        <TeamTabs tab={cats ? "cats" : "team"} onTab={setRailTab} cats={!!meter} note={cats ? meter?.note : liveSimple ? `${roster.length} of ${picksOf} Picks` : `${filled} of ${seatRows.length} Filled`} />
        {cats ? <div className="px-2.5"><LeagueCategoryMeter meter={meter!} /></div> : liveSimple ? <div className="px-3"><MyTeamPicks players={roster} /></div> : (
          <>
            <div className="px-2.5 pb-2">{teamPicker("h-11 text-[15px]")}</div>
            <SeatRows rows={seatRows} pickOf={pickOfPlayer} move={seatMove} />
          </>
        )}
      </div>
    );
  };
  // Phone: one tab at a time over the fixed bottom bar; Players starts right under the status strip.
  // The tabs' body: shownView, which reads as Players for a view the bottom bar has no tab for. From 768px up the phone
  // layout keeps a readable column (720px, centered) so a name and its Draft button are not a screen apart; the status
  // band and strip above it still run edge to edge.
  // The Chat tab's box runs from its own top on the page (under the measured sticky head) to the tab bar. The old 320px
  // floor put the composer under the bar whenever the head was tall (a 375x667 phone).
  const seasonPhone = () => (
    <>
      <div className="mx-auto w-full max-w-[720px]" data-testid="phone-room-body">
      {shownView === "players" ? statsList() : shownView === "team" ? phoneTeam() : shownView === "queue" ? phoneQueue() : <div className={shownView === "board" && !liveDone ? undefined : "pt-3"}>{shownView === "board" ? (
        <>
          {/* The board the page asked for while the draft runs (Trade Picks): the bottom bar has no Board tab, so a way back. */}
          {!liveDone && (
            <button type="button" onClick={() => pickPhoneTab("players")} className="mt-3 flex h-11 w-full items-center justify-center gap-1 rounded-lg border border-border bg-background text-[14px] font-semibold text-foreground" data-testid="board-back-players">
              <ChevronLeft className="h-4 w-4" aria-hidden />Back to Players
            </button>
          )}
          {seasonBoard()}
        </>
      )
        : shownView === "tools" && controls ? <PhoneTools controls={controls} rail={practiceRail()} />
        : shownView === "chat" ? (
          <div ref={phoneChatRef} className="-mx-4 h-[max(200px,calc(100dvh-var(--rail-top,0px)-58px-env(safe-area-inset-bottom)-var(--fr-ad-footer-h,0px)))] border-t border-[#E3E7EE] dark:border-border" data-testid="room-phone-chat">
            {liveMode?.chat}
          </div>
        )
        : null}</div>}
      </div>
      {roomMenuOpen && liveMode?.roomMenu && (
        <RoomMenuSheet info={liveMode.roomMenu} sound={{ on: reveal.soundOn, onToggle: () => reveal.setSoundOn(!reveal.soundOn) }} alerts={!!liveMode.myPicks?.length}
          stats={roomStats ? { options: roomStats.options, source: roomStats.source, onSource: roomStats.setSource, loading: roomStats.loading } : null}
          rank={rankBy} toggles={statsToggles()}
          show={phoneTabs && roomStats ? { on: phoneStatsPick, onToggle: togglePhoneStats } : null}
          sort={phoneSortMenu()} onReset={resetPhoneSettings} onClose={() => setRoomMenuOpen(false)} />
      )}
      <div aria-hidden className="h-[calc(58px+env(safe-area-inset-bottom)+var(--fr-ad-footer-h,0px))]" />
      <RoomPhoneTabs tab={shownView === "history" || shownView === "impact" ? "players" : shownView} onTab={pickPhoneTab} queueCount={liveQueue.length} unread={liveMode?.chatUnread ?? 0} done={liveDone} last={practice ? "tools" : "chat"} />
    </>
  );

  // Every wording the mock's "picking" badge can take (SteadyText).
  const pickingSizes = liveMode ? [] : ["YOU'RE ON THE CLOCK", ...Array.from(new Set(Array.from({ length: state.config.teams }, (_, t) => `${teamLabel(state, t)} picking…`)))];
  // Command bar (the Pro Table's navy bar carries it on a phone; the phone Command Center scrolls it with the tab).
  const commandBar = (
    <div className={`mb-2 flex flex-wrap items-center justify-between gap-2${pro ? " max-sm:hidden" : ""}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 className="font-display text-[24px] leading-[0.95] text-secondary sm:text-[28px]">{(liveMode?.title ?? follow?.title ?? "MOCK DRAFT MACHINE").toUpperCase()}</h1>
        {!pro && <Badge variant="outline" className="tabular-nums text-[11px]">
          {liveMode && state.complete
            ? `${state.picks.length} of ${state.config.teams * state.config.rounds} picks`
            : liveMode ? <>R{round} · {round}.{pad2(slot)} · #{overall}/{state.config.teams * state.config.rounds}</>
            // The mock: as wide as the last pick's line from pick 1, so the badges after it hold still.
            : <SteadyText sizes={[`R${state.config.rounds} · ${state.config.rounds}.${pad2(state.config.teams)} · #${state.config.teams * state.config.rounds}/${state.config.teams * state.config.rounds}`]}>R{round} · {round}.{pad2(slot)} · #{overall}/{state.config.teams * state.config.rounds}</SteadyText>}
        </Badge>}
        {!pro && <Badge className={`font-bold ${onClockNow ? "motion-safe:animate-pulse bg-primary text-primary-foreground hover:bg-primary" : ""}`}
          variant={onClockNow ? "default" : "outline"}>
          {liveMode
            ? <span className="whitespace-nowrap">{onClockNow ? "YOU'RE ON THE CLOCK" : liveMode.status === "scheduled" ? "Not started" : liveMode.status === "paused" ? "Paused" : state.complete ? "Draft complete" : `${teamLabel(state, onClock)} is picking`}</span>
            // The mock: as wide as the longest team name in the room, so the name changing each pick moves nothing.
            : <SteadyText sizes={pickingSizes}>{onClockNow ? "YOU'RE ON THE CLOCK" : `${teamLabel(state, onClock)} picking…`}</SteadyText>}
        </Badge>}
        {!pro && <ClockSeconds clock={clock}>{(secs) => secs != null && (
          <Badge variant="outline" className={`tabular-nums text-[13px] ${secs <= 10 ? "border-destructive text-destructive" : ""}`} data-testid="badge-timer">
            {clockText(secs)}
          </Badge>
        )}</ClockSeconds>}
        {/* Desktop Command Center: the reveal controls share the title line, giving the fixed view a row back. */}
        {cc && !isPhone && <div className="[&>div]:mb-0">{revealBar}</div>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {cc && !isPhone && (
          <div className="inline-flex overflow-hidden rounded-md border border-input" role="group" aria-label="Room view" title="Press B to switch" data-testid="cc-view-switch">
            {(["cc", "board"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={ccView === v} onClick={() => setCcView(v)}
                className={`inline-flex h-8 items-center gap-1 px-2.5 text-[12px] font-semibold ${ccView === v ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:text-foreground"}`}
                data-testid={`cc-view-${v}`} data-tour={v === "board" ? "board" : undefined}>
                {v === "cc" ? <ListOrdered className="h-3.5 w-3.5" /> : <LayoutGrid className="h-3.5 w-3.5" />}
                {v === "cc" ? "Command Center" : "Board"}
              </button>
            ))}
          </div>
        )}
        {!liveMode && !follow && (
          <PickClockSelect value={timerSetting} onChange={setTimer}
            className="h-8 rounded-md border border-input bg-background px-1.5 text-[12px]"
            title="Pick clock (expiry autopicks)" data-testid="select-timer" data-tour="timer" />
        )}
        {!liveMode && !outside && <PopOutButton onPoppedOut={onPoppedOut} href={follow?.embeddedIn?.popOutHref} />}
        {onUndoLast && (
          <Button size="sm" variant="outline" onClick={onUndoLast} title="Rewind to just before your last pick" data-testid="button-undo-last">
            <History className="mr-1 h-3.5 w-3.5" /> Undo my last
          </Button>
        )}
        {!liveMode && !follow && (
          <StrategySelect value={strategy} options={strategies} onChange={pickStrategy}
            className="h-8 rounded-md border border-input bg-background px-1.5 text-[12px]"
            title={strategies[strategy].blurb} data-testid="select-strategy" />
        )}
        {tradesOn && (
          <Button size="sm" variant="outline" onClick={openTrade} title={tradeCapped ? "Free drafts get three pick trades. Go Pro for unlimited trades and counter offers." : "Trade picks with a CPU team"} data-testid="button-trade">
            {tradeCapped ? <Lock className="mr-1 h-3.5 w-3.5 text-primary" /> : <ArrowLeftRight className="mr-1 h-3.5 w-3.5" />} {tradeButtonLabel}
          </Button>
        )}
        {!pro && !follow && (!liveMode || liveMode.status === "active") && (
          <Button size="sm" variant="outline" onClick={assistPick} disabled={!onClockNow || pickBusy} data-testid="button-pick-for-me">
            <Sparkles className="mr-1 h-3.5 w-3.5" /> Pick for Me
          </Button>
        )}
        {!liveMode && !follow && (
          <Button size="sm" variant="outline" onClick={onRestart} data-testid="button-restart-draft">
            <RotateCcw className="mr-1 h-3.5 w-3.5" /> Restart
          </Button>
        )}
        {follow?.onStop && (
          <Button size="sm" variant="outline" onClick={follow.onStop} data-testid="button-stop-following">
            <X className="mr-1 h-3.5 w-3.5" /> Stop Following
          </Button>
        )}
      </div>
    </div>
  );

  // What the Command Center's layouts draw from (components/draft/mock/).
  const ccRoom: CommandCenterRoom | null = commandCenter && cc ? {
    state, byId, sport, follow, preview, attribution, commandCenter, isPro,
    overall, round, onClock, onClockNow, revealing, upIn, canDraft, pickBusy, draftLabel, pick, assistPick, draftButtonFor,
    panels, togglePanel, ccView, setCcView, phoneTab, setPhoneTab, phoneScrollRef, ccRail, roomAds, roomRect,
    impactTable, impactBase, ccCandidates, selectedId, setCcSel, ccLabels, noImpactLine,
    odds: {
      next: oddsOn ? oddsNext : null,
      after: oddsOn && oddsNext2 && oddsNext2.ids === oddsIds ? oddsNext2.table : null,
      nextLabel: nextTwo[0] ? `At ${nextTwo[0]}` : null,
      afterLabel: nextTwo[1] ? `At ${nextTwo[1]}` : null,
      afterLocked: !isPro,
      onUnlock: () => startCheckout("year"),
    },
    nextTwo, boardTargets, boardPlan, boardPlace, followPlan,
    ccRows, shownRanks: shownRanks ?? tiers.overallRank, listOrder: myRanks ? `${rankByLabel} Order` : "Tier Order", availableCount: visibleAvailable.length,
    hlIdx, setHl, listReach, dynastyPool, frankBoard, roster, liveQueue, toggleQueue, feedNotes, flipOverall,
    commandBar, filtersBar, confirmBar, queueCard: () => queueCard(true),
  } : null;
  // The Mock Draft Machine's controls (LiveRoom.practice), drawn by its app bar and its phone Tools tab.
  const controls: PracticeControls | null = practice && {
    practice, state, round, overall, reveal, timerSetting, setTimer, strategy, strategies, pickStrategy, assistPick,
    canPick: onClockNow && !pickBusy,
    trade: tradesOn ? { open: openTrade, capped: tradeCapped, label: tradeButtonLabel } : null,
    onUndoLast,
  };

  // Auto-draft on: say so plainly, with the way out, on every screen size. A season phone's sticky head
  // holds only the band and the strip, so this notice scrolls with the page there instead of sticking under them.
  const notesScroll = !!band && isPhone;
  const autoDraftNote = liveMode?.autoDraft && liveMode.onAutoDraftChange && liveMode.status !== "complete" && !state.complete ? (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] ${threeUp ? "border-b px-4 py-1.5" : `${band ? "mt-2 " : ""}mb-1 rounded-md border px-3 py-2`} ${liveMode.autoDraft === "missed" ? "border-amber-500/50 bg-amber-500/10" : "border-primary/40 bg-primary/10"}`} role="status" data-testid="auto-draft-banner">
      <span className="min-w-0 flex-1">
        <span className="font-semibold">{liveMode.autoDraft === "missed" ? "Your clock ran out, so auto-draft is on." : "Auto-draft is on."}</span>{" "}
        Your picks go in 2 seconds after you're up, from your queue and then the best available.{liveMode.autoDraft === "missed" ? " Make a pick yourself or turn it off to get your full clock back." : ""}
      </span>
      <Button size="sm" variant="outline" className={`${threeUp ? "h-7" : "h-8"} bg-background`} onClick={() => liveMode.onAutoDraftChange!(false)} data-testid="auto-draft-off">Turn Off</Button>
    </div>
  ) : null;

  return (
    // The Command Center fills the page's fixed view (roomShell.ts); other rooms flow with the page.
    <div ref={rootRef} className={cc || threeFits ? "flex min-h-0 flex-1 flex-col" : "contents"}>
      {/* Screen readers hear the clock change without watching the pill. */}
      <div role="status" aria-live="assertive" className="sr-only" data-testid="live-region">
        {onClockNow ? "You are on the clock" : ""}
      </div>

      {controls && <PracticeBar controls={controls} phone={isPhone} wideBar={wideBar} midBar={midBar} onHelp={() => setHelpOpen(true)} onRestart={onRestart} onPoppedOut={onPoppedOut} />}
      {!(cc && isPhone) && !band && commandBar}
      {!band && liveMode?.banner}
      {follow && <FollowBar follow={follow} state={state} phone={cc && isPhone} />}

      {/* Pick ticker — sticky so the clock stays visible while scrolling. The
          reveal controls ride above it. */}
      {/* Live rooms: a solid bar. A backdrop blur over the scrolling table (with the pulsing on-the-clock cell
          inside it) made the compositor redo the blur every frame. */}
      <div ref={headRef} className={recap ? undefined : band ? threeUp ? "flex-none" : `sticky top-0 z-30 ${isPhone ? "-mx-4 px-4" : "mb-5"} bg-background` : `sticky top-0 z-30 ${cc && !isPhone ? "mb-2" : "mb-3"} -mx-1 px-1 py-1 ${isLive ? "bg-background" : "bg-background/95 backdrop-blur-sm"}`}>
        {band && !recap && statusBand()}
        {threeUp && liveMode?.preDraft}
        {pro && (
          // Pro Table: one navy bar carries the clock, the pick, who is up next and your next pick.
          <ClockSeconds clock={clock}>{(secs) => (
            <ProClockBar state={state} overall={overall} status={liveMode?.status} onClockNow={onClockNow} secondsLeft={secs}
              onClockTeam={teamLabel(state, onClock)} teamName={(i) => teamLabel(state, i)} myTeam={userTeam}
              onPickForMe={assistPick} pickBusy={pickBusy} sleep={liveMode?.sleep ?? null} turn={turn}
              autoDraft={!!liveMode?.autoDraft} onAutoDraftChange={liveMode?.onAutoDraftChange} />
          )}</ClockSeconds>
        )}
        {!notesScroll && autoDraftNote}
        {/* Plain live list, desktop: how far off your turn is, pinned with the ticker (the up bar says it on the clock). */}
        {liveMode && !pro && !band && !onClockNow && turn && (
          <div className="mb-1 hidden items-baseline gap-2 rounded-md border border-border bg-card px-3 py-1.5 sm:flex" data-testid="live-turn">
            <span className="text-[11px] font-semibold text-muted-foreground">Your Next Pick</span>
            <span className="whitespace-nowrap text-[14px] font-bold tabular-nums">{turn}</span>
          </div>
        )}
        {liveMode && onClockNow && !pro && !band && (
          // Live: the one bar nobody can miss, pinned with the ticker on every screen size.
          <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md bg-primary px-3 py-2 text-primary-foreground" role="alert" data-testid="live-up-bar">
            <span className="text-[15px] font-bold">You're on the Clock</span>
            <ClockSeconds clock={clock}>{(secs) => secs != null && <span className="tabular-nums text-[15px] font-bold">{clockText(secs)}</span>}</ClockSeconds>
            <span className="tabular-nums text-[12px] opacity-85">Pick {round}.{pad2(slot)}, #{overall} overall</span>
          </div>
        )}
        {/* Pro Table on a phone: the sound switch row gives its height back to the player list. */}
        {pro ? <div className="max-sm:hidden">{revealBar}</div> : (cc && !isPhone) || band ? null : revealBar}
        {band ? null : ccRoom && isPhone ? <CommandCenterPhoneHeader room={ccRoom} /> : <PickTicker state={state} flipOverall={flipOverall} runs={liveSimple ? NO_RUNS : tiers.runs} nowLabel={liveMode?.status === "scheduled" ? "UP FIRST" : liveMode?.status === "paused" ? "PAUSED" : undefined} live={!!liveMode} posTint={posColors} steady={ccDesk} />}
      </div>
      {notesScroll && autoDraftNote}
      {/* A phone's pre-draft card scrolls away with the list; the band above it stays. */}
      {band && !threeUp && liveMode?.preDraft && <div className="pt-3">{liveMode.preDraft}</div>}
      {/* Turn alerts: the one-time desktop notification offer, while you wait for a pick. */}
      {liveMode && !practice && <div className={threeUp ? "flex-none" : "contents"}><TurnAlertsOffer strip={threeUp} draftId={liveMode.draftId ?? null} phone={isPhone} hasPicks={!!liveMode.myPicks?.length} status={liveMode.status} complete={state.complete} onClock={onClockNow} /></div>}
      {/* The recap replaces the status band once the draft is done; on a phone it heads the Players and Board tabs. */}
      {recap && (!phoneTabs || shownView === "players" || shownView === "board") && recap}
      {recap && <div ref={boardTopRef} className="scroll-mt-2" aria-hidden />}
      {band && liveMode?.banner}

      {/* View toggle (desktop; the phone Pro Table uses the bottom bar; the Command Center uses its header switch) */}
      {!cc && !threeUp && <div className={`mb-2 flex items-center gap-1.5${phonePro || phoneTabs ? " hidden" : ""}`}>
        <Button size="sm" variant={view === "players" ? "default" : "outline"} className="h-7 px-2.5 text-[12px]"
          onClick={() => setView("players")} data-testid="view-players">
          <ListOrdered className="mr-1 h-3.5 w-3.5" /> Players
        </Button>
        <Button size="sm" variant={view === "board" ? "default" : "outline"} className="h-7 px-2.5 text-[12px]"
          onClick={() => setView("board")} data-testid="view-board" data-tour="board">
          <LayoutGrid className="mr-1 h-3.5 w-3.5" /> Draft Board
        </Button>
      </div>}

      {ccRoom ? <CommandCenterBody room={ccRoom} phone={isPhone} /> : tabsRail ? (isPhone ? seasonPhone() : threeUp ? seasonPanels() : seasonDesk()) : shownView === "board" ? (
        <DraftBoard state={state} flipOverall={flipOverall} tierIndex={tiers.index} live={!!liveMode} posTint={posColors} autoSeats={autoSeats} />
      ) : (
        <div className="grid items-start gap-[18px] min-[960px]:grid-cols-[1fr_310px]">
          <div ref={mainColRef} className={`min-w-0 space-y-2.5${phonePro && shownView !== "players" ? " hidden" : ""}`}>
            {pro ? (
              <ProPool state={state} stats={proStats!} sport={sport} queued={liveQueue} onToggleQueue={toggleQueue}
                minorsHidden={liveMode?.minorsHidden ?? 0} onNeedMinors={liveMode?.onNeedMinors} onShowBoard={showBoard}
                draftButton={proDraftButton} onOpen={openProfile} />
            ) : statsOn ? statsList() : (<>
            {filtersBar}

            {confirmBar}

            <Card className="overflow-hidden p-0">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-[9px] font-semibold text-muted-foreground">
                      <th className="w-8 px-2 py-1.5" />
                      <th className="px-2 py-1.5">Player</th>
                      <th className={liveMode ? "hidden px-1.5 py-1.5 sm:table-cell" : "px-1.5 py-1.5"}>Pos</th>
                      <th className="hidden px-1.5 py-1.5 sm:table-cell">Team</th>
                      {sport !== "baseball" && !outsideRoom && <th className="hidden px-1.5 py-1.5 text-right sm:table-cell">Bye</th>}
                      {outsideRoom ? outsideRoom.columns.map((c) => (
                        <th key={c.key} className="hidden whitespace-nowrap px-1.5 py-1.5 text-right sm:table-cell" title={c.title}>{c.label}</th>
                      )) : liveMode ? (
                        <>
                          <th className="hidden px-1.5 py-1.5 text-right sm:table-cell" title="Order on this league's draft board">Rank</th>
                          {liveExtra && <th className="hidden whitespace-nowrap px-1.5 py-1.5 sm:table-cell">{liveExtra.label}</th>}
                        </>
                      ) : (
                        <>
                          <th className="px-1.5 py-1.5 text-right">ADP</th>
                          <th className="px-1.5 py-1.5 text-right">Experts</th>
                        </>
                      )}
                      {oddsOn && (
                        <th className="px-1.5 py-1.5 text-right" data-testid="odds-head">
                          {isPro ? (
                            <button
                              type="button"
                              onClick={() => setOddsSort((v) => (v === null ? "desc" : v === "desc" ? "asc" : null))}
                              className="inline-flex items-center gap-0.5 hover:text-foreground"
                              title={`Chance he is still there at your next pick (${pickLabel(state, nextTwo[0])}). Click to sort; hover a row for the pick after.`}
                              aria-sort={oddsSort === "desc" ? "descending" : oddsSort === "asc" ? "ascending" : "none"}
                              data-testid="odds-sort"
                            >
                              There at {pickLabel(state, nextTwo[0])}?
                              {oddsSort === "desc" ? <ArrowDown className="h-3 w-3" /> : oddsSort === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowUpDown className="h-3 w-3 opacity-50" />}
                            </button>
                          ) : (
                            <button
                              type="button"
                              data-promo="go_pro:mock_odds"
                              onClick={() => startCheckout("year")}
                              disabled={checkoutBusy}
                              className="inline-flex items-center gap-1 text-primary hover:underline"
                              title={`Pro: the chance each player is still there at your next pick (${pickLabel(state, nextTwo[0])}). Your queue shows it free.`}
                              data-testid="odds-head-lock"
                            >
                              <Lock className="h-3 w-3" /> There at {pickLabel(state, nextTwo[0])}?
                            </button>
                          )}
                        </th>
                      )}
                      <th className="px-2 py-1.5 text-right" />
                    </tr>
                  </thead>
                  <tbody>
                    {listRows.map((p, i) => {
                      const queued = liveQueue.includes(p.id);
                      const highlighted = i === hlIdx;
                      const band = !oddsSortOn && !horizonRank && p.tier != null && (i === 0 || listRows[i - 1].tier !== p.tier);
                      const lastFlag = onClockNow && !liveSimple ? tiers.lastOf(p.id) : null;
                      return (
                        <Fragment key={p.id}>
                        {band && <TierBandRow tier={p.tier!} colSpan={outsideRoom ? 5 + outsideRoom.columns.length : liveMode ? 6 + (liveExtra ? 1 : 0) : (sport !== "baseball" ? 8 : 7) + (oddsOn ? 1 : 0)} />}
                        <tr
                          className={`${i % 2 === 1 ? "bg-muted/25" : ""} ${queued ? "bg-primary/5" : ""}${highlighted ? " bg-primary/10 ring-1 ring-inset ring-primary" : ""}${outsideRoom?.reasons[p.id] ? " text-muted-foreground" : ""}${p.taken ? " text-muted-foreground opacity-50" : ""}`}
                          data-taken={p.taken ? "true" : undefined}
                          aria-selected={highlighted || undefined}
                          onClick={() => setHl(i)}
                          data-testid={`row-available-${i + 1}`}
                        >
                          <td className="px-2 py-1">
                            {!p.taken && (
                              <button onClick={(e) => { e.stopPropagation(); toggleQueue(p.id); }} title={queued ? "Remove from queue" : "Add to queue"}
                                className={queued ? "text-primary" : "text-muted-foreground/40 hover:text-primary"}
                                data-testid={`button-queue-${p.id}`}>
                                <Star className="h-3.5 w-3.5" fill={queued ? "currentColor" : "none"} />
                              </button>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2 py-1 text-[13px] font-medium">
                            {!HAS_PLAYER_PAGES || p.id.startsWith("ffc:") || p.id.startsWith("pick:") ? p.name : (
                              <Link href={getPlayerUrl({ id: p.id, name: p.name, sport })} className="hover:text-primary">{p.name}</Link>
                            )}
                            {(p.onIl || p.prospect) && <span className="ml-1.5"><DraftStatusTags p={p} /></span>}
                            {dynastyPool && dynastyMeta(p) && (
                              <div className={`text-[11px] font-normal text-muted-foreground${liveMode ? " max-sm:hidden" : ""}`} data-testid={`dynasty-meta-${p.id}`}>{dynastyMeta(p)}</div>
                            )}
                            {/* Live on a phone: position, team, rank and age ride under the name, so the row fits 390 px
                                with the Draft button whole; the desktop keeps their columns.
                                */}
                            {liveMode && (
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 whitespace-normal text-[11px] font-normal text-muted-foreground sm:hidden" data-testid={`phone-line-${p.id}`}>
                                <PosChip pos={p.position} />
                                {positionsOf(p).length > 1 && <span>{posText(p)}</span>}
                                {p.team && <span>{p.team}</span>}
                                {!outsideRoom && p.adp != null && <span>Rank {p.adp}</span>}
                                {dynastyPool && dynastyMeta(p) && <span>{dynastyMeta(p)}</span>}
                                {lastFlag && <LastOfTierChip flag={lastFlag} />}
                              </div>
                            )}
                            {/* Live on a phone: the league column rides under the name instead of its own column. */}
                            {liveExtra?.byId[p.id] && <div className="text-[11px] font-normal text-muted-foreground sm:hidden">{liveExtra.byId[p.id]}</div>}
                            {outsideRoom?.reasons[p.id] && <div className="whitespace-normal text-[11px] font-normal text-muted-foreground" data-testid={`illegal-${p.id}`}>{outsideRoom.reasons[p.id]}</div>}
                          </td>
                          <td className={`whitespace-nowrap px-1.5 py-1${liveMode ? " max-sm:hidden" : ""}`}>
                            <PosChip pos={p.position} />
                            {positionsOf(p).length > 1 && (
                              <span className={liveMode ? "ml-1 hidden text-[10px] text-muted-foreground sm:inline" : "ml-1 text-[10px] text-muted-foreground"}>{posText(p)}</span>
                            )}
                            {lastFlag && <span className="ml-1"><LastOfTierChip flag={lastFlag} /></span>}
                          </td>
                          <td className="hidden px-1.5 py-1 sm:table-cell">{p.team ? <TeamBadge team={p.team} sport={sport} /> : <span className="text-[10px] text-muted-foreground">-</span>}</td>
                          {sport !== "baseball" && !outsideRoom && (
                            <td className="hidden px-1.5 py-1 text-right tabular-nums text-[10px] text-muted-foreground sm:table-cell">{p.bye ?? "-"}</td>
                          )}
                          {outsideRoom ? outsideRoom.columns.map((c) => (
                            <td key={c.key} className="hidden whitespace-nowrap px-1.5 py-1 text-right tabular-nums text-[11px] sm:table-cell" data-testid={`cell-${c.key}-${p.id}`}>{c.byId[p.id] ?? ""}</td>
                          )) : liveMode ? (
                            <>
                              <td className="hidden px-1.5 py-1 text-right tabular-nums text-[11px] sm:table-cell">{p.adp != null ? p.adp : ""}</td>
                              {liveExtra && <td className="hidden whitespace-nowrap px-1.5 py-1 text-[11px] text-muted-foreground sm:table-cell" data-testid={`extra-${p.id}`}>{liveExtra.byId[p.id] ?? ""}</td>}
                            </>
                          ) : (
                            <>
                              <td className="px-1.5 py-1 text-right tabular-nums text-[11px]">{p.adp?.toFixed(1) ?? "-"}</td>
                              <td className="px-1.5 py-1 text-right tabular-nums text-[11px] text-muted-foreground">
                                {p.consensusRank != null ? `#${p.consensusRank}` : p.marketRank != null ? `#${p.marketRank}` : "-"}
                              </td>
                            </>
                          )}
                          {oddsOn && (
                            <td className="px-1.5 py-1 text-right" data-testid={`odds-cell-${p.id}`}>
                              {isPro && oddsNext?.has(p.id) && <OddsChip p={oddsNext.get(p.id)!} title={oddsTitle(p.id)} testId={`odds-${p.id}`} />}
                            </td>
                          )}
                          <td className="px-2 py-1 text-right">
                            {p.taken ? <span className="text-[11px] font-semibold" data-testid={`taken-${p.id}`}>{p.takenLabel ?? "Drafted"}</span> : draftButtonFor(p.id)}
                          </td>
                        </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {isLive && <ListPager total={available.length} page={listWin.page} onPage={(p) => { setListPage(p); setHl(-1); }} />}
            </Card>
            </>)}
            {attribution && (
              <p className="text-[10px] text-muted-foreground">
                ADP data from{" "}
                <a href={attribution.url} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
                  {attribution.source}
                </a>
                . Experts = consensus.
              </p>
            )}
          </div>

          <aside className={`min-w-0 space-y-2.5${phonePro && shownView === "players" ? " hidden" : ""}`}>
            {/* Your draft so far: needs meter, running grade, strategy read,
                and who picks after you. */}
            {outsideRoom?.limits && <TeamLimitsCard limits={outsideRoom.limits} />}
            {pro
              ? (phonePro && shownView === "queue" ? null : <><ProTeamCard state={state} stats={proStats!} myTeam={userTeam} sport={sport} /><ExposureCard state={state} stats={proStats!} myTeam={userTeam} sport={sport} /></>)
              : liveSimple
              ? <LiveTeamCard state={state} roster={roster} rounds={state.config.rounds} upNext={onClockNow ? upNext : []} backToBack={backToBack} />
              : <LiveMeterCard meter={live.meter} grade={live.grade} picksMade={live.picksMade} upNext={onClockNow ? upNext : []} backToBack={backToBack} />}
            {/* Live, desktop: every team and whether its manager has the room open (its own 15 s poll). */}
            {liveMode?.draftId && <InTheRoomCard draftId={liveMode.draftId} />}
            {/* On the clock: tiers about to close and any positional run. */}
            {onClockNow && !liveSimple && <OnClockTierCard state={state} endings={tiers.endings} runs={tiers.runs} />}
            {/* On the clock: can you wait? Pro reads the outlook, Free sees
                the lock (the queue's own odds stay free). */}
            {oddsOn && (isPro
              ? outlook && <OutlookCard outlook={outlook} nextLabel={pickLabel(state, nextTwo[0])} />
              : <OutlookLockedCard onUnlock={() => startCheckout("year")} busy={checkoutBusy} />)}
            {queueCard(false)}

            {!liveSimple && <Card className="p-3">
              <h2 className="mb-1.5 text-[13px] font-bold">Your roster ({roster.length}/{state.config.userPicks?.length ?? state.config.rounds})</h2>
              <div className="space-y-1">
                {rosterRows.map(({ pos, players }) => (
                  <div key={pos} className="flex items-start gap-1.5">
                    <span className="mt-0.5 w-8 shrink-0"><PosChip pos={pos} /></span>
                    <span className="min-w-0 text-[12px] leading-[17px]">
                      {players.length === 0
                        ? <span className="text-muted-foreground">-</span>
                        : players.map((p) => shortName(p.name)).join(", ")}
                    </span>
                  </div>
                ))}
              </div>
            </Card>}

            <Card className={`p-3${phonePro ? " hidden" : ""}`}>
              <h2 className="mb-1.5 text-[13px] font-bold">Recent Picks</h2>
              <div className="space-y-0.5">
                {recent.length === 0 && <p className="text-[12px] text-muted-foreground">You're on the board first.</p>}
                {recent.map((pk) => {
                  const p = byId.get(pk.playerId)!;
                  const mine = isUserPick(state, pk);
                  const keeper = !!state.keepers?.[pk.overall];
                  const viaTeam = teamOnClock(pk.overall, state.config.teams, state.config.order);
                  const via = pk.teamIndex !== viaTeam;
                  return (
                    <div key={pk.overall} className={`flex items-center gap-1.5 text-[12px] ${mine ? "font-bold" : ""}${liveMode ? " flex-wrap" : ""}`}>
                      <span className="w-10 shrink-0 tabular-nums text-[10px] text-muted-foreground">
                        {pk.round}.{pad2(pk.slotInRound)}
                      </span>
                      <PosChip pos={p.position} />
                      <span className={nameFit}>{shortName(p.name)}</span>
                      <DraftStatusTags p={p} compact />
                      {keeper && <span className="shrink-0 rounded bg-warning/15 px-1 text-[9px] font-bold text-warning">Keeper</span>}
                      <span className={liveMode ? "ml-auto shrink-0 whitespace-nowrap text-[10px] text-muted-foreground" : "ml-auto max-w-[110px] shrink-0 truncate text-[10px] text-muted-foreground"} title={via ? `${teamLabel(state, pk.teamIndex)} (via ${teamName(state, viaTeam)})` : teamLabel(state, pk.teamIndex)}>{via ? "\u21c4 " : ""}{teamLabel(state, pk.teamIndex)}</span>
                    </div>
                  );
                })}
              </div>
            </Card>
            {liveMode?.chat}
          </aside>
        </div>
      )}

      {/* Room-local toast rail: one line per revealed pick, newest on top,
          max 3, floating at the bottom right (above the mobile bar). Live rooms (draft room overhaul, Nov 1 2026):
          one toast at a time that never covers the rail or the phone's bars: on a desktop under the sticky header at
          the player list's right edge; on a phone above the bottom tabs (and the pick bar) or the mobile bar. */}
      {toasts.length > 0 && (
        <div className={toastClass(toastWhere, phonePro)} style={toastWhere === "under-header" ? { top: shownSpot?.top ?? 8, right: shownSpot?.right ?? 12 } : undefined}
          aria-live="polite" data-testid="toast-rail" data-place={toastWhere}>
          {railToasts.map((t) => (
            <div key={t.id} className="fr-toast-in rounded-md border border-border bg-background/95 px-2.5 py-1.5 text-[11px] shadow-md backdrop-blur-sm">
              <div className="flex items-center gap-1.5">
                {t.trade && <ArrowLeftRight className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />}
                <span className={`min-w-0 ${liveMode ? "break-words" : "truncate"}${t.trade ? " font-semibold" : ""}`} data-testid={t.trade ? "toast-trade" : undefined}>{t.text}</span>
                {t.keeper && <span className="shrink-0 rounded bg-warning/15 px-1 text-[10px] font-bold text-warning">Keeper</span>}
                {t.gone && <span className="shrink-0 rounded bg-destructive/15 px-1 text-[10px] font-bold text-destructive">Gone</span>}
              </div>
              {t.note && <div className={`${liveMode ? "break-words" : "truncate"} text-[10px] italic text-muted-foreground`} data-testid="toast-note">{t.note}</div>}
            </div>
          ))}
        </div>
      )}

      {/* Mobile: sticky bottom bar (inside the room, under 768px) with the
          on-clock panel as a bottom sheet. */}
      <div className={(liveMode && state.complete) || cc || statsOn ? "hidden" : `sticky ${phonePro ? "bottom-[calc(64px+env(safe-area-inset-bottom))]" : "bottom-0"} z-30 -mx-1 mt-3 px-1 pb-1 md:hidden`} data-testid="mobile-bar">
        <div className="flex items-center gap-2 rounded-lg border border-border bg-background/95 px-3 py-2 shadow-lg backdrop-blur-sm">
          <div className="min-w-0 flex-1">
            <div className="tabular-nums text-[10px] text-muted-foreground">
              Pick {round}.{pad2(slot)} · #{overall}
            </div>
            <div className={`${liveMode ? "break-words" : "truncate"} text-[13px] font-bold ${onClockNow ? "text-primary motion-safe:animate-pulse" : ""}`} data-testid="mobile-bar-status">
              {onClockNow
                ? "You're on the clock"
                : revealing
                  ? upIn != null ? `You're up in ${upIn}` : `${remaining} picks left`
                  : state.complete ? "Draft complete"
                    : liveMode?.status === "scheduled" ? "Not started" : liveMode?.status === "paused" ? "Paused"
                    : `${teamLabel(state, onClock)} picking`}
            </div>
          </div>
          {revealing && !liveMode && (
            <Button size="sm" variant="outline" className="h-8 px-2.5 text-[12px]" onClick={reveal.skip} data-testid="mobile-skip">
              <SkipForward className="mr-1 h-3.5 w-3.5" /> Skip
            </Button>
          )}
          {tradesOn && (
            <Button size="sm" variant="outline" className="h-8 px-2.5 text-[12px]" onClick={openTrade} title={tradeButtonLabel} aria-label={tradeButtonLabel} data-testid="mobile-trade">
              {tradeCapped ? <Lock className="h-3.5 w-3.5 text-primary" /> : <ArrowLeftRight className="h-3.5 w-3.5" />}
            </Button>
          )}
          {/* Live room: not your pick reads as a gray outline, not a washed-out green block. */}
          <Button size="sm" className={`${liveMode ? "h-auto min-h-8 max-w-[48%] whitespace-normal py-1 text-left leading-tight" : "h-8"} px-3 text-[12px]${liveMode ? " disabled:border disabled:border-border disabled:bg-background disabled:text-muted-foreground disabled:opacity-100" : ""}${forTeam ? COMMISH : ""}`} disabled={!canDraft} onClick={() => setSheetOpen(true)} data-testid="mobile-draft">
            {forTeam ? `Pick for ${forTeam}` : "Draft"}
          </Button>
        </div>
      </div>

      {phonePro && (
        <>
          {/* Room under the fixed bar, so the last row and the pick bar clear it. */}
          <div aria-hidden className="h-[calc(64px+env(safe-area-inset-bottom))]" />
          {/* Phone bottom bar: the room's sections one thumb away. */}
          <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-2 pb-[env(safe-area-inset-bottom)] pt-1.5 backdrop-blur-sm" role="tablist" aria-label="Draft room" data-testid="pro-phone-tabs">
            <div className="mx-auto grid max-w-md grid-cols-4 gap-1">
              {([["players", "Players", Users], ["queue", "Queue", Star], ["team", "My Team", User], ["board", "Board", LayoutGrid]] as const).map(([k, l, Icon]) => {
                const on = view === k;
                return (
                  <button key={k} type="button" role="tab" aria-selected={on} onClick={() => { setView(k); window.scrollTo({ top: 0 }); }}
                    className={`relative flex h-[54px] flex-col items-center justify-center gap-0.5 rounded-2xl text-[12px] font-semibold ${on ? "bg-primary/10 text-primary" : "text-muted-foreground"}`} data-testid={`pro-tab-${k}`}>
                    <Icon className="h-6 w-6" strokeWidth={on ? 2.25 : 1.75} />
                    {l}
                    {k === "queue" && liveQueue.length > 0 && (
                      <span className="absolute right-[22%] top-1 min-w-[18px] rounded-full bg-primary px-1 text-center text-[11px] font-bold leading-[18px] text-primary-foreground tabular-nums">{liveQueue.length}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        </>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className={`max-h-[80vh] overflow-y-auto rounded-t-xl p-4${liveMode ? ` ${LIVE_TAP}` : ""}`}>
          <SheetHeader className="mb-2 text-left">
            <SheetTitle className="text-[15px]">
              {onClockNow ? "You're on the clock" : `${teamLabel(state, onClock)} picking`}
              <ClockSeconds clock={clock}>{(secs) => secs != null && (
                <span className={`ml-2 tabular-nums text-[13px] ${secs <= 10 ? "text-destructive" : "text-muted-foreground"}`}>{clockText(secs)}</span>
              )}</ClockSeconds>
            </SheetTitle>
            <SheetDescription className="text-[12px]">
              Pick {round}.{pad2(slot)}, #{overall} overall. Draft from your queue or the best available.
            </SheetDescription>
          </SheetHeader>
          <p className="mb-2 text-[12px] text-muted-foreground" data-testid="sheet-live-line">
            {liveSimple ? `Your team: ${roster.length} of ${state.config.rounds}` : liveSummaryText(live.meter, live.grade, live.picksMade)}
          </p>
          {queueLine && <p className="mb-2 text-[12px] text-muted-foreground" data-testid="sheet-queue-odds-line">{queueLine}</p>}
          {onClockNow && !liveSimple && tiers.endings.length > 0 && (
            <p className="mb-2 text-[12px]" data-testid="sheet-tier-ending">
              <span className="font-semibold">Tier ending:</span> {tierEndingText(tiers.endings)}
            </p>
          )}
          {liveQueue.length > 0 && (
            <div className="mb-3">
              <div className="mb-1 text-[12px] font-semibold text-muted-foreground">Your Queue</div>
              <div className="space-y-1">
                {liveQueue.map((id) => {
                  const p = byId.get(id)!;
                  return (
                    <div key={id} className="flex items-center gap-1.5 text-[13px]">
                      <PosChip pos={p.position} />
                      <span className={`${nameFit} font-medium`}>{p.name}</span>
                      <DraftStatusTags p={p} compact />
                      {oddsOn && oddsNext?.has(id) && <OddsChip p={oddsNext.get(id)!} title={oddsTitle(id)} testId={`sheet-odds-${id}`} />}
                      <span className="ml-auto">
                        <Button size="sm" className="h-7 px-3 text-[12px]" disabled={!canDraft || pickBusy} onClick={() => { setSheetOpen(false); pick(id); }} data-testid={`sheet-queue-draft-${id}`}>Draft</Button>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="mb-1 text-[12px] font-semibold text-muted-foreground">Best Available</div>
          <div className="space-y-1">
            {(liveMode ? bestAvailable : available).slice(0, 12).map((p) => (
              <div key={p.id} className="flex items-center gap-1.5 text-[13px]">
                <PosChip pos={p.position} />
                <span className={`${nameFit} font-medium`}>{p.name}</span>
                <DraftStatusTags p={p} compact />
                {dynastyPool && p.age != null && <span className="text-[11px] text-muted-foreground">{dynastyMeta(p)}</span>}
                <span className="tabular-nums text-[11px] text-muted-foreground">{liveMode ? (proStats?.pointsLeague ? `${(statsFor(proStats, p.id)?.proj ?? 0).toFixed(1)} pts` : p.adp != null ? `#${p.adp}` : "") : dynastyPool ? `FR ${rankCell(p.frRank)}` : p.adp?.toFixed(1) ?? ""}</span>
                <span className="ml-auto">
                  <Button size="sm" className="h-7 px-3 text-[12px]" disabled={!canDraft || pickBusy} onClick={() => { setSheetOpen(false); pick(p.id); }} data-testid={`sheet-draft-${p.id}`}>Draft</Button>
                </span>
              </div>
            ))}
          </div>
          <Button variant="outline" className="mt-3 w-full" disabled={!onClockNow || pickBusy} onClick={() => { setSheetOpen(false); assistPick(); }} data-testid="sheet-pick-for-me">
            <Sparkles className="mr-1 h-3.5 w-3.5" /> Pick for Me
          </Button>
        </SheetContent>
      </Sheet>

      {tradesOn && onTrade && (
        <TradeModal
          open={tradeOpen}
          onOpenChange={onTradeOpenChange}
          state={state}
          isPro={isPro}
          onPropose={onTrade}
          onAccepted={(text: string) => addToast({ text, note: null, keeper: false, gone: false, trade: true })}
          onGoPro={() => startTradeCheckout("year")}
          goProBusy={tradeCheckoutBusy}
        />
      )}

      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Shortcuts work whenever the search box is not focused.</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            {(liveMode ? LIVE_SHORTCUTS : SHORTCUTS).map(([k, what]) => (
              <div key={k} className="contents">
                <dt><kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px]">{k}</kbd></dt>
                <dd className="text-muted-foreground">{what}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>

      {tourStep != null && tour[tourStep] && (
        <TourTip
          step={tour[tourStep]}
          index={tourStep}
          count={tour.length}
          rootRef={rootRef}
          onNext={() => (tourStep + 1 < tour.length ? setTourStep(tourStep + 1) : endTour())}
          onSkip={endTour}
        />
      )}

      {liveMode && ((pro && liveMode.leagueId) || statsOn) && (
        // The player card (room/RoomPlayerCard.tsx), Queue and Draft through the room's own queue and pick confirm. A room
        // inside a league opens the league's own player card in draft mode; a room with no league gets the sheet with its stats.
        <RoomPlayerCard player={profileOf ? byId.get(profileOf.id) ?? null : null} open={!!profileOf?.open} onClose={closeProfile}
          actions={{
            queued: !!profileOf && queue.includes(profileOf.id), canDraft: !!profileOf && canDraft && availableSet.has(profileOf.id), busy: pickBusy,
            onQueue: (id, on) => { if (on !== queue.includes(id)) toggleQueue(id); }, onDraft: (id) => { closeProfile(); pick(id); },
          }}
          {...(liveMode.leagueId ? { profile: { leagueId: liveMode.leagueId, myFranchiseId: liveMode.myFranchiseId ?? null } } : {
            sheet: {
              phone: isPhone, state, forTeam, canQueue: userTeam != null && !liveDone,
              stats: roomStats?.sources ? { cols: roomStats.columns, sources: roomStats.sources } : null,
              dollars: !noValue && profileOf && roomStats?.dollarLabel && roomStats.dollars?.has(profileOf.id) ? { label: roomStats.dollarLabel, value: fmtDollars(roomStats.dollars.get(profileOf.id)) } : null,
              impact: profileOf && leagueImpact ? playerCardImpact(leagueRows.get(profileOf.id),
                leagueImpact.odds ? { state: leagueImpact.board, overall: leagueImpact.odds.next, p: oddsNextTable?.get(profileOf.id) } : null) : null,
            },
          })} />
      )}

      {liveMode && pickAsk && byId.get(pickAsk) && (() => {
        const p = byId.get(pickAsk)!;
        const yes = () => { setPickAsk(null); onPick(p.id); };
        return (
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 sm:items-center sm:p-4" onClick={() => setPickAsk(null)} data-testid="pick-confirm">
            <div role="dialog" aria-modal="true" aria-label={`Draft ${p.name}`} onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-2xl border border-border bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl sm:rounded-2xl sm:pb-4">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted sm:hidden" aria-hidden />
              <div className="text-[12px] font-semibold text-muted-foreground">Pick {liveMode.owedPick?.label ?? `${round}.${pad2(slot)}`}, #{liveMode.owedPick?.overall ?? overall} overall{forTeam ? `, for ${forTeam}` : ""}</div>
              <div className="mt-1 font-display text-[26px] leading-tight">Draft {p.name}?</div>
              <div className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">{p.team && <TeamBadge team={p.team} club={p.club} />}{(p.positions?.length ? p.positions : [p.position]).join(", ")}{forTeam && !liveMode.owedPick ? ". The pick goes in as a commissioner pick." : ""}</div>
              <div className="mt-4 flex flex-col gap-2">
                <Button className="h-12 w-full text-[16px] font-bold" disabled={pickBusy} onClick={yes} data-testid="button-pick-yes">{forTeam ? `Draft for ${forTeam}` : `Draft ${p.name}`}</Button>
                <Button variant="outline" className="h-11 w-full text-[15px]" onClick={() => setPickAsk(null)} data-testid="button-pick-no">Cancel</Button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Survival odds chips + the on-clock outlook card (spec §2, item 2b).

function OutlookCard({ outlook, nextLabel }: { outlook: Outlook; nextLabel: string }) {
  const safe = safeText(outlook);
  const risk = atRiskText(outlook);
  return (
    <Card className="p-3" data-testid="odds-outlook-card">
      <h2 className="mb-1 text-[13px] font-bold">Can you wait until {nextLabel}?</h2>
      {safe && (
        <p className="text-[12px]" data-testid="outlook-safe">
          <span className="font-semibold text-success">Safe to wait on:</span> {safe}.
        </p>
      )}
      {risk && (
        <p className={`text-[12px] ${safe ? "mt-1" : ""}`} data-testid="outlook-risk">
          <span className="font-semibold text-destructive">At risk:</span> {risk}.
        </p>
      )}
      {!safe && !risk && (
        <p className="text-[12px] text-muted-foreground" data-testid="outlook-none">No position stands out either way. Your queue and the list carry the odds per player.</p>
      )}
    </Card>
  );
}

function OutlookLockedCard({ onUnlock, busy }: { onUnlock: () => void; busy: boolean }) {
  return (
    <Card className="p-3" data-promo="go_pro:mock_odds" data-testid="odds-outlook-locked">
      <button
        type="button"
        onClick={onUnlock}
        disabled={busy}
        className="flex w-full items-start gap-1.5 text-left text-[11px] text-muted-foreground hover:text-foreground"
        data-testid="button-outlook-unlock"
      >
        <Lock className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
        <span>
          <strong className="text-foreground">Can you wait?</strong> Pro reads which positions are safe to wait on and which are about to dry up, with the odds on every player in the list. Your queue shows its odds free.
        </span>
      </button>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Live meter: starters filled per slot group, bench, running grade and the
// strategy the recap classifier would name so far (spec §8, live part).

function slotChipClass(filled: number, total: number): string {
  if (filled >= total) return "bg-success/15 text-success";
  if (filled > 0) return "bg-muted text-foreground";
  return "bg-muted/60 text-muted-foreground";
}

/** One line for the mobile sheet: "Starters 5/9 · Bench 1/6 · Grade B+ · Looks like Ace Anchor so far". */
function liveSummaryText(meter: NeedsMeter, grade: RunningGrade, picksMade: number): string {
  const parts: string[] = [];
  if (meter.startersTotal > 0) parts.push(`Starters ${meter.startersFilled}/${meter.startersTotal}`);
  else parts.push(`${picksMade} pick${picksMade === 1 ? "" : "s"} made`);
  if (meter.bench) parts.push(`Bench ${meter.bench.filled}/${meter.bench.total}`);
  parts.push(grade.letter ? `Grade ${grade.letter}` : "No grade yet");
  parts.push(grade.strategyLine);
  return parts.join(" · ");
}

function LiveMeterCard({ meter, grade, picksMade, upNext, backToBack }: {
  meter: NeedsMeter; grade: RunningGrade; picksMade: number; upNext: string[]; backToBack: boolean;
}) {
  return (
    <Card className="p-3" data-testid="live-meter-card">
      <div className="mb-1.5 flex items-center gap-2">
        <h2 className="text-[13px] font-bold">Your Draft So Far</h2>
        <span
          className={`ml-auto inline-flex items-center rounded px-1.5 py-0.5 tabular-nums text-[12px] font-bold ${grade.letter ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}
          title={grade.letter
            ? `Running grade on your ${grade.gradedPicks} graded pick${grade.gradedPicks === 1 ? "" : "s"}: value against ADP and the expert consensus, early rounds weighted heaviest. The recap grade also counts open starting spots.`
            : "Your running grade shows after your first pick"}
          data-testid="running-grade"
        >
          {grade.letter ?? "-"}
        </span>
      </div>
      {meter.startersTotal > 0 ? (
        <div className="flex flex-wrap gap-1" data-testid="needs-meter" aria-label={`Starters ${meter.startersFilled} of ${meter.startersTotal} filled`}>
          {meter.starters.map((s) => (
            <span key={s.slot} className={`rounded px-1.5 py-0.5 tabular-nums text-[10px] font-semibold ${slotChipClass(s.filled, s.total)}`} title={`${s.slot}: ${s.filled} of ${s.total} starting spot${s.total === 1 ? "" : "s"} filled`} data-testid={`slot-${s.slot}`}>
              {s.slot} {s.filled}/{s.total}
            </span>
          ))}
          {meter.bench && (
            <span className={`rounded px-1.5 py-0.5 tabular-nums text-[10px] font-semibold ${slotChipClass(meter.bench.filled, meter.bench.total)}`} title={`Bench: ${meter.bench.filled} of ${meter.bench.total} seats used`} data-testid="slot-BN">
              Bench {meter.bench.filled}/{meter.bench.total}
            </span>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground" data-testid="needs-meter">{picksMade} pick{picksMade === 1 ? "" : "s"} made</p>
      )}
      <p className="mt-1.5 text-[11px] text-muted-foreground" data-testid="strategy-line">{grade.strategyLine}</p>
      {upNext.length > 0 && (
        <p className="mt-1 truncate text-[11px] text-muted-foreground" title={upNext.join(", ")} data-testid="up-next">
          <span className="font-semibold text-foreground">After you:</span> {upNext.join(", ")}
        </p>
      )}
      {backToBack && (
        <p className="mt-1 text-[11px] text-muted-foreground" data-testid="up-next">
          <span className="font-semibold text-foreground">After you:</span> you again (the snake turns here)
        </p>
      )}
    </Card>
  );
}

/** Simple-setup live rooms: every drafted player scores, so the rail lists the team in pick
 *  order instead of position slots, a grade or a strategy read.
 */
/** The viewer's team against its game's limits: by position, the clubs held, and its points so far. */
function TeamLimitsCard({ limits }: { limits: OutsideRoomView["limits"] & {} }) {
  return (
    <Card className="p-3" data-testid="team-limits-card">
      <div className="flex items-baseline justify-between gap-2">
        <div className="font-display text-[16px] leading-none">Your Limits</div>
        {limits.points && <div className="text-[12px] text-muted-foreground"><b className="text-foreground">{limits.points}</b> {limits.pointsLabel}</div>}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {limits.positions.map((c) => <span key={c} className="rounded-md border border-border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums">{c}</span>)}
      </div>
      {limits.teams.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {limits.teams.map((c) => <span key={c} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold tabular-nums">{c}</span>)}
        </div>
      )}
    </Card>
  );
}

function LiveTeamCard({ state, roster, rounds, upNext, backToBack }: {
  state: DraftState; roster: PoolPlayer[]; rounds: number; upNext: string[]; backToBack: boolean;
}) {
  const sport = draftSport(state.config);
  return (
    <Card className="p-3" data-testid="live-team-card">
      <h2 className="mb-1.5 text-[13px] font-bold">Your Team ({roster.length} of {rounds})</h2>
      {roster.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">Your picks land here. Every player you draft scores.</p>
      ) : (
        <ol className="space-y-1">
          {roster.map((p, i) => (
            <li key={p.id} className="flex items-center gap-1.5 text-[12px]">
              <span className="w-4 shrink-0 tabular-nums text-[10px] text-muted-foreground">{i + 1}</span>
              <span className="whitespace-nowrap font-medium">{p.name}</span>
              <DraftStatusTags p={p} compact />
              {p.team && <span className="ml-auto shrink-0"><TeamBadge team={p.team} sport={sport} /></span>}
            </li>
          ))}
        </ol>
      )}
      {upNext.length > 0 && (
        <p className="mt-1.5 text-[11px] text-muted-foreground" data-testid="up-next">
          <span className="font-semibold text-foreground">After you:</span> {upNext.join(", ")}
        </p>
      )}
      {backToBack && (
        <p className="mt-1.5 text-[11px] text-muted-foreground" data-testid="up-next">
          <span className="font-semibold text-foreground">After you:</span> you again (the snake turns here)
        </p>
      )}
    </Card>
  );
}

/** Queue rows as the panel shows them: still-available players plus the
 *  ones flashing "Gone" for one reveal, in queue order. */

/** The queue card's body: a box that scrolls inside the Command Center's fixed view, bare elsewhere. */
function QueueBodyBox({ scroll, children }: { scroll: boolean; children: ReactNode }) {
  return scroll ? <div className="min-h-0 overflow-y-auto">{children}</div> : <>{children}</>;
}

function queueRowsFrom(queue: readonly string[], availableSet: Set<string>, gone: readonly string[]): string[] {
  return queue.filter((id) => availableSet.has(id) || gone.includes(id));
}

// ---------------------------------------------------------------------------
// First-run tour tooltip: measures its target inside the room and floats a
// card under it (above it when there is no space). Purely client-side.

function TourTip({ step, index, count, rootRef, onNext, onSkip }: {
  step: MockRoomSetup["tour"][number];
  index: number;
  count: number;
  rootRef: RefObject<HTMLDivElement | null>;
  onNext: () => void;
  onSkip: () => void;
}) {
  const [pos, setPos] = useState<{ top: number; left: number; ring: { top: number; left: number; width: number; height: number } } | null>(null);

  useEffect(() => {
    const measure = () => {
      const el = rootRef.current?.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
      if (!el) { setPos(null); return; }
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const cardW = Math.min(300, vw - 16);
      const below = r.bottom + 8 + 150 < vh;
      setPos({
        top: below ? r.bottom + 8 : Math.max(8, r.top - 8 - 150),
        left: Math.max(8, Math.min(r.left, vw - cardW - 8)),
        ring: { top: r.top - 4, left: r.left - 4, width: r.width + 8, height: r.height + 8 },
      });
    };
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    el?.scrollIntoView({ block: "center", behavior: "auto" });
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step.target, rootRef]);

  if (!pos) return null;
  return (
    <>
      <div
        className="pointer-events-none fixed z-40 rounded-md ring-2 ring-primary ring-offset-2 ring-offset-background"
        style={{ top: pos.ring.top, left: pos.ring.left, width: pos.ring.width, height: pos.ring.height }}
        aria-hidden
      />
      <div
        className="fixed z-50 w-[300px] max-w-[calc(100vw-16px)] rounded-lg border border-border bg-background p-3 shadow-xl"
        style={{ top: pos.top, left: pos.left }}
        role="dialog"
        aria-label={`Tour step ${index + 1} of ${count}: ${step.title}`}
        data-testid={`tour-step-${step.target}`}
      >
        <div className="mb-1 flex items-center justify-between">
          {/* Bebas Neue, the panel headings' face; Bebas runs small, so a size up from the panels. */}
          <span className="font-display text-[22px] font-normal leading-none tracking-[0.01em] text-secondary dark:text-foreground" data-testid="tour-title">{step.title}</span>
          <span className="tabular-nums text-[10px] text-muted-foreground">{index + 1} / {count}</span>
        </div>
        <p className="text-[12px] leading-relaxed text-muted-foreground">{step.body}</p>
        <div className="mt-2 flex items-center justify-end gap-1.5">
          <Button size="sm" variant="ghost" className="h-7 px-2 text-[12px]" onClick={onSkip} data-testid="tour-skip">Skip Tour</Button>
          <Button size="sm" className="h-7 px-3 text-[12px]" onClick={onNext} data-testid="tour-next">{index + 1 < count ? "Next" : "Done"}</Button>
        </div>
      </div>
    </>
  );
}
