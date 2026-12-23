/**
 * My Team by day: the roster table every league that sets lineups draws (the season leagues' Team tab, the phone's
 * team screen and the Playoff Draft's), with its views, periods, lineup moves and totals.
 */
import { CircleCheck, GripVertical, Lock } from "lucide-react";
import { Fragment, useEffect, useState, useRef, type ReactNode } from "react";
import { SalaryBox } from "@/components/ui/salary-box";
import { TeamBadge } from "@/components/ui/team-badge";
import { useRefetchAt } from "@/hooks/use-refetch-at";
import { useToast } from "@/hooks/use-toast";
import { errMsg, errCode } from "@/lib/errMsg";
import { apiRequest } from "@/lib/queryClient";
import { seasonValueRead } from "@shared/baseball/seasonValueRead";
import { VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";
import { catsAfterLead } from "@shared/hosted/categoryOrder";
import { TEAM_LOG_VIEW } from "@shared/hosted/lineupLog";
import { lineupMoveResult, lineupSavedLine, lineupSavedRowNote, type LineupMoveResult, type Seats } from "@shared/hosted/lineupMoveSaved";
import { LINEUP_HIDDEN_NOTE } from "@shared/hosted/lineupVisibility";
import { OFFSEASON_TAG, offseasonPeriodsHidden, teamViewOffseason, type OffseasonLinkTo } from "@shared/hosted/offseasonScreens";
import { hasSlots, slotCount, slotEligible, ineligibleReason, capacityOf, isReserveSlot, isCustomSlotKey, slotLabel, slotCode, type CustomSlot, type RosterSlots, type SlotKey } from "@shared/hosted/rosterSlots";
import type { SeasonValuesChoice } from "@shared/hosted/teamDayRange";
import type { ViewCells } from "@shared/hosted/teamViewCells";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import type { HostedDayView } from "../phone/screens/team/dayModel";
import { ConfirmMoveSheet, KeeperValueView, OptimizeLineupSheet } from "./lazyParts";
import { MoveTray, DropForButton, dropsTomorrow, dropNoteFor, queuedWhen, type AddViaTeam, type DropForControl } from "./AddFromTeam";
import { posList, etToday, Stepper, SmallButton, fmtTime, fmtPts, fmtStat, fmtDayYear, fmtDay } from "./AppShell";
import { BestBallCounted } from "./BestBallCounted";
import { DayTotals, deskStripWidths } from "./DayTotals";
import { DeskStepper } from "./DesktopShell";
import { InjuryTagBadge } from "./InjuryTagBadge";
import { LineupMark, GameLine } from "./LineupMark";
import { OffseasonStateView, type OffseasonViewFacts } from "./OffseasonState";
import { PhoneDayTable, usePhoneBox } from "./PhoneRoster";
import { PlayerName } from "./PlayerCard";
import { fromRosterRow } from "./PlayerMoveCard";
import { ColumnValueInput, type ShownColumn } from "./RosterColumnCells";
import { SeasonValuePicker, useSeasonValueView } from "./SeasonValuePicker";
import { RosterSkeleton } from "./Skeletons";
import { LogSideToggle, TeamLogTable, logPeriodPhrase, logSide, LOG_OUT_PENDING, type LogSide } from "./TeamLog";
import { TeamHead, TeamPeriodRow, isPastSeason, useTeamView } from "./TeamViewBar";
import { TeamViewCell } from "./TeamViewCell";
import { TeamViewSidebar } from "./TeamViewSidebar";
import { TotalInfo } from "./TotalInfo";
import type { AutoStartControl } from "./ViewSettings";
import { invalidateLeague } from "./leagueKeys";
import { useLeagueScoring } from "./leagueScoring";
import { useNameColW } from "./nameCol";
import { fmtProjStat, fmtDollarTenths } from "./numbers";
import { exactKey, moveSeat, dropFromDay } from "./optimistic";
import { useIntent } from "./prefetch";
import { catLabel, orderCats, gameLine, rowStat, lineupText, leadCell, rowLeadCell, LEAD_LABEL, PTS_EMPHASIS, type LeadKey } from "./rosterRow";
import { CantDropShield, DropDash } from "./rowMoveMarks";
import { collapseOpenRows, openLabel, showOpenBench } from "./teamFirst";
import { cellOwnW, deskGrid, stripColumns, ROSTER_COL_W, RANK_COLS, type DeskGrid } from "./teamGrid";
import { phoneRangeGroups, phoneDefaultRange, rangeQuery, rangeCoverParts, valuesQuery } from "./teamRange";
import { columnKeys, isOneDay, leadColumns, logRangeText, offseasonLinkFacts, periodRangeText, statcastShowsPct, viewColumns, PROJ_UNAVAILABLE, KEEPER_VIEW, type ViewColumn } from "./teamViews";
import { SAVED_NOTE, SAVED_ROW } from "./tones";
import { useLiveScores, LiveBadge } from "./useLiveScores";
import { useOptimisticAction } from "./useOptimisticAction";

/** A season's league dollars as the off-season $ column prints them: one decimal, a minus before the sign. */
function fmtSeasonDollars(d: number | null | undefined): string {
  if (d == null || !Number.isFinite(d)) return "-";
  return fmtDollarTenths(d);
}

/** The off-season line on the team page: why a day shows no stats. */
export function offseasonNote(sc: { startsOn: string; endsOn: string; lastScoredOn: string | null; mlbOnly?: boolean }, date: string): string {
  // The lines still show; they are the players' MLB stats and never count for the league.
  if (sc.mlbOnly) return date < sc.startsOn ? `MLB stats only: these don't count for the league. The season starts ${fmtDayYear(sc.startsOn)}.` : `MLB stats only: these don't count for the league. The season ended ${fmtDayYear(sc.lastScoredOn ?? sc.endsOn)}.`;
  if (date < sc.startsOn) return `Stats don't count for the league on this day. The season starts ${fmtDayYear(sc.startsOn)}.`;
  return `Stats don't count for the league on this day. The season ended ${fmtDayYear(sc.lastScoredOn ?? sc.endsOn)}.`;
}

// ── My Team by day ───────────────────────────────────────────────
// Which of my players play on a date, their category line from that day's
// box scores, and hitter / pitcher totals. Steps a day at a time; the
// postseason rounds show once the schedule exists.

/** A stable empty list, so the phone box score memo holds while there is no day (or on desktop). */
const NO_ROWS: any[] = [];

const shiftDay = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const todayIso = () => etToday(); // the league clock (hardening plan 0.7)

const HIT_SLOTS: SlotKey[] = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL"];
const PIT_SLOTS: SlotKey[] = ["SP", "RP", "P"];
/** Reserve spots in display order. */
const RESERVE_ROWS: SlotKey[] = ["IR", "IR60", "NA", "TAXI", "MiLB", "RES"];
/** A custom slot sits with the pitchers when every position it takes is a pitcher spot, else with the hitters. */
const customPitching = (c: CustomSlot) => c.eligible.every((e) => e === "SP" || e === "RP" || e === "P");

export interface DayRow { key: string; slot: SlotKey; player: any | null; open?: number }

/** Lay a group out as slot rows: every starting instance (filled or empty),
 *  then the bench, then IR/MiLB.
 */
function slotRows(players: any[], keys: SlotKey[], slots: RosterSlots | null, reserveOpen: Record<string, number>, active: any | null, custom: CustomSlot[] = [], lineupHidden = false): DayRow[] {
  const rows: DayRow[] = [];
  const seated = new Set<string>();
  if (slots) {
    for (const k of keys) {
      const here = players.filter((p) => p.slot === k);
      // Hide Rosters Until the Deadline: a hidden lineup shows the seats it may and no empty ones, which would read as open.
      for (let i = 0; i < (lineupHidden ? here.length : Math.max(capacityOf(slots, k, custom), here.length)); i++) { const p = here[i] ?? null; if (p) seated.add(p.playerId); rows.push({ key: `${k}-${i}`, slot: k, player: p }); }
    }
  }
  const bench = players.filter((p) => !seated.has(p.playerId) && !isReserveSlot(p.slot));
  // No roster shape (Simple and Medium): every drafted player scores, so the row shows his position, never "BN".
  bench.forEach((p, i) => rows.push({ key: `BN-${i}`, slot: (slots && !p.seatHidden ? "BN" : String(p.positions?.[0] ?? "").toUpperCase()) as SlotKey, player: p }));
  if (showOpenBench(active, players, bench)) rows.push({ key: "BN-open", slot: "BN", player: null });
  for (const k of RESERVE_ROWS) {
    const here = players.filter((p) => p.slot === k);
    here.forEach((p, i) => rows.push({ key: `${k}-${i}`, slot: k, player: p }));
    for (let i = 0; i < (reserveOpen[k] ?? 0); i++) rows.push({ key: `${k}-open-${i}`, slot: k, player: null });
  }
  return rows;
}

/** One slot group (hitters or pitchers): slot rows, drag / tap moves, totals. */
/**
 * Trade builder row control: while a trade is being built from a team page,
 * every roster row on desktop carries a button that puts the player in the deal or takes
 * him out. `has` says whether he is in it; `label` is the verb ("Add" on the partner's
 * roster, "Give" on the viewer's own).
 */
export interface TradeRowControl { has: (playerId: string) => boolean; toggle: (p: any) => void; label: string }

export function DayTable({ title, rows, cats, totals, format, compact, canEdit, moving, onPick, onMove, onDrop, saved, dragging, setDragging, headNote, playsWhen = "play today", trade, dropFor, nextDay = false, effectiveOn = null, custom = [], columns = [], leagueId = "", grid, lead, projected = false, period = null, blank = false, cells = null, cellPct = false, cellTotal = null, cellTotalLabel = "Total", headLine = null, seasonValue = null, valueView = "gross", onValueView, offseason = false, totalInfo = null, noTotal = false, noGames = false, before = [] }: {
  title: string; rows: DayRow[]; cats: string[]; totals: any; format: string; compact: boolean; canEdit: boolean; headNote?: string;
  /** The synced league look: no Total row (it has no counted starters' line). Hosted pages leave it off. */
  noTotal?: boolean;
  /** The synced league look: no game feed, so no row fades for a game it has not got. Hosted pages leave it off. */
  noGames?: boolean;
  /** Columns ahead of the scored line, right after the player, each row's `cells` filling them. */
  before?: readonly ViewColumn[];
  /** The info beside Total where it counts each day's starters from the ledger. */
  totalInfo?: ReactNode;
  /** Team Page Views: the one column grid this table shares with the other table and the totals strip (teamGrid.ts). */
  grid: DeskGrid;
  /** The view's columns ahead of the categories (H/AB or IP; Projections add PA or Starts). */
  lead: LeadKey[];
  /** A projected line: cells print to the tenth, the Total row has no played count. */
  projected?: boolean;
  /** The period's name over the stat columns, in Bebas ("Last 14 Days", "Rest of Season"). */
  period?: string | null;
  /** Frank has no projection to show: the rows keep their lineup controls, the stat columns stay empty. */
  blank?: boolean;
  /** A cell view (Per Game, Z-Scores, Ranks): its columns replace the scored line, each row's server cells fill them. */
  cells?: ViewColumn[] | null;
  /** Statcast's Values + Percentile: each value shows its percentile beside it. */
  cellPct?: boolean;
  /** The cell view's Total row from the server (Z-Scores); none for a cell view without one. */
  cellTotal?: ViewCells | null;
  /** The cell view's Total row label (Schedule: "Starters Playing"). */
  cellTotalLabel?: string;
  /** A cell view's line beside the title in place of the day's play count (Schedule: "60 starter games"). */
  headLine?: string | null;
  /** Offseason Mode (grid.ranks): which season the Rank and $ columns read, from team-day; each row's seasonValue holds his rank and dollars. */
  seasonValue?: { kind: "earned" | "projected"; season: number | null } | null;
  /** Which read of an earned season the Rank and $ columns show (Gross, Rate or Net), and the dropdown under the
   *  season's label that changes it. A projected season is Gross only.
   */
  valueView?: ValueView; onValueView?: (v: ValueView) => void;
  /** Offseason Mode: no row fades for a game it has not got. */
  offseason?: boolean;
  /** The play count's day word (L15): "play today", "play Friday", "played Wednesday". */
  playsWhen?: string;
  /** Commissioner-defined slots and roster columns. */
  custom?: CustomSlot[]; columns?: ShownColumn[]; leagueId?: string;
  moving: any | null; onPick: (p: any | null) => void; onMove: (playerId: string, slot: SlotKey | "auto", displace?: string | null) => void;
  onDrop?: (p: any) => void; dragging: any | null; setDragging: (p: any | null) => void; trade?: TradeRowControl;
  /** Set a Team's Lineup: the rows the last move changed, each with its note ("Saved. Moved up from BN."), tinted green. */
  saved?: ReadonlyMap<string, string>;
  /** Add from the team page: every row offers Drop while a player waits to come in. */
  dropFor?: DropForControl;
  /** The league runs every move at the day boundary, so the minus is orange and never locked. */
  nextDay?: boolean;
  /** Weekly leagues: the day a drop lands while the week is locked ("Mon, Sep 28"); every row reads as locked for the week. */
  effectiveOn?: string | null;
}) {
  const px = compact ? "px-1.5" : "px-2";
  // Stat cells sit closer together than the name and game cells, so the lead H/AB column fits a nine-category league at 1280 without a sideways scroll; 8px of padding keeps 12.86 and 1.500 inside a 42px column.
  const sx = "px-1";
  const pitcher = title === "Pitchers";
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const th = (label: string, right = true, pad = px, key = label) => <th key={key} className={`whitespace-nowrap ${pad} py-1.5 ${right ? "text-right" : "text-left"}`}>{label}</th>;
  const active = moving ?? dragging;
  // A locked player's spot is off limits too: their game has started.
  const okHere = (r: DayRow) => !!active && !active.locked && active.playerId !== r.player?.playerId && !r.player?.locked && slotEligible(active, r.slot, custom);
  // Oct 11 2026 (L11): a tap on a spot that does not light up says why instead of doing nothing.
  const { toast } = useToast();
  // The server says why a locked player's spot is closed (lockSpotNote, from the lock's owner).
  const whyNot = (r: DayRow): string => r.player?.locked ? (r.player.lockSpotNote ?? `${r.player.name}'s game has started, so that spot is locked for today.`)
    : `${ineligibleReason(moving, r.slot, custom) ?? `${moving.name} can't go there`}.`;
  const nPlayers = rows.filter((r) => r.player).length;
  // Usability plan piece 2: open bench, IR and MiLB spots take one line, not one row each.
  const shown = collapseOpenRows(rows);
  // Team Page Views: the column widths come from the grid DayView builds once (teamGrid.ts) for both
  // tables and the totals strip. Names never truncate, so the player column is as wide as the longest name
  // (useNameColW, over both tables), plus the trade button while a deal is built. The Drop control has its own column
  // right after the player, the same place in both tables, so the button never jumps.
  const dropCol = grid.drop;
  // Projected cells print to the tenth; the side with fewer stat columns ends in blank ones, so the columns line up.
  const fmt = projected ? fmtProjStat : fmtStat;
  const points = format === "points";
  const filler = Math.max(0, grid.stats - (blank ? 0 : cells ? columnKeys(cells).length + before.length : lead.length + cats.length + before.length + (points ? 1 : 0)));
  // Wave B: a cell may span two grid columns (Recent Form) or sit centered (a sparkline, a schedule day).
  const cellTd = (c: ViewColumn, pad: string) => `whitespace-nowrap ${pad} ${c.center ? "text-center" : "text-right"} tabular-nums`;
  const fill = (tag: string, cls = "") => Array.from({ length: filler }, (_, i) => (tag === "th" ? <th key={`f${i}`} /> : <td key={`f${i}`} className={cls} />));
  // The day's totals sit right under the last starter, ahead of the bench, IR and minors rows.
  const isBench = (r: DayRow) => r.slot === "BN" || isReserveSlot(r.slot);
  const totalAt = shown.findIndex(isBench);
  // Offseason Mode: a Rank and a $ column where Game sits in season, both following the
  // period: the season it shows earned, or Frank's projection of the next one. A Bebas label names it over the pair.
  const side = pitcher ? "pitchers" : "hitters";
  const valueYear = seasonValue?.season ?? null;
  // The period's label over the stats already names the year, so this one says Earned or Projected,
  // with the Gross, Rate or Net picker beside it on the same line.
  const valueLabel = !seasonValue ? "" : seasonValue.kind === "projected" ? "Projected" : "Earned";
  // An earned season reads Gross, Rate or Net as picked; a projected one is Gross only.
  const read: ValueView = seasonValue?.kind === "earned" ? valueView : "gross";
  const picker = seasonValue?.kind === "earned" && seasonValue.season != null && onValueView ? <SeasonValuePicker view={read} onChange={onValueView} className="h-[18px] pt-0 leading-[18px]" /> : null;
  const readWord = read === "gross" ? "" : ` (${VALUE_VIEW_COPY[read].label}: ${VALUE_VIEW_COPY[read].note.toLowerCase()})`;
  const rankTitle = seasonValue?.kind === "projected" ? `Rank among ${side} by Frank's ${valueYear ?? "next season"} projection, priced in this league's dollars` : `Rank among ${side} by ${valueYear ?? "last season's"} dollars earned in this league${readWord}`;
  const overallTitle = seasonValue?.kind === "projected" ? `Rank among hitters and pitchers together by Frank's ${valueYear ?? "next season"} projection` : `Rank among hitters and pitchers together by ${valueYear ?? "last season's"} dollars earned${readWord}`;
  const dollarTitle = seasonValue?.kind === "projected" ? `Frank's ${valueYear ?? "next season"} dollars in this league` : `Dollars earned in this league in ${valueYear ?? "last season"}${readWord}`;
  const rankHeads = () => [
    <th key="rank-rank" title={rankTitle} className={`${sx} py-1.5 text-center`}>Rank</th>,
    <th key="rank-overall" title={overallTitle} className={`${sx} py-1.5 text-center`}>Overall</th>,
    <th key="rank-dollars" title={dollarTitle} className={`${sx} py-1.5 text-center`}>$</th>,
  ];
  // A cell view's Total row is the server's (Z-Scores adds the starters' z-scores); Per Game and Ranks have none.
  const totalRow = () => noTotal ? null : nPlayers > 0 && !blank && cells ? (cellTotal ? (
              <tr className="border-y-2 border-border bg-card font-bold">
                <td className={`${px} py-1.5`} /><td className="whitespace-nowrap py-1.5 pr-2">{cellTotalLabel}</td>{dropCol && <td />}{grid.game && <td />}{grid.ranks && <><td /><td /><td /></>}
                {/* A column the server's Total row leaves out stays blank (Board totals $ Earned alone). */}
                {cells.map((c) => <td key={c.key} colSpan={c.span} className={`${cellTd(c, sx)} py-1.5`}>{c.key in cellTotal ? <TeamViewCell kind={c.kind} cat={c.key} value={cellTotal[c.key]} digits={c.digits} total /> : null}</td>)}
                {fill("td")}
                {columns.map((c) => <td key={c.id} />)}
              </tr>
  ) : null) : nPlayers > 0 && !blank ? (
              <tr className="border-y-2 border-border bg-card font-bold">
                <td className={`${px} py-1.5`} /><td className="py-1.5 pr-2"><span className="inline-flex items-center gap-1.5">Total{totalInfo}</span></td>{dropCol && <td />}
                <td colSpan={grid.ranks ? RANK_COLS : 1} className={`whitespace-nowrap ${px} py-1.5 text-right text-[11px] font-normal text-muted-foreground`}>{projected ? "" : `${totals?.played ?? 0} played`}</td>
                {points && <td className={`whitespace-nowrap ${sx} py-1.5 text-right tabular-nums ${PTS_EMPHASIS}`}>{fmtPts(totals?.points ?? 0)}</td>}
                {lead.map((k) => <td key={`lead-${k}`} className={`whitespace-nowrap ${sx} py-1.5 text-right tabular-nums`}>{leadCell(k, totals ?? {}, projected)}</td>)}
                {cats.map((c) => <td key={c} className={`whitespace-nowrap ${sx} py-1.5 text-right tabular-nums`}>{fmt(c, totals?.[c])}</td>)}
                {fill("td")}
                {columns.map((c) => <td key={c.id} />)}
              </tr>
  ) : null;
  return (
    <div className={compact ? "" : "px-6 pb-2"}>
      {/* Team Page Views: */}
      <div className={`flex items-baseline justify-between ${compact ? "px-4 pb-1 pt-3" : "pb-1.5 pt-4"}`}>
        <span className={`font-display leading-none ${compact ? "text-[18px]" : "text-[22px]"}`}>{title}</span>
        {/* The day's game count sits beside the play count on the hitters line. */}
        <span className={`${compact ? "text-[11px]" : "text-[11.5px]"} text-muted-foreground`}>{headLine ?? <>{headNote ? `${headNote} · ` : ""}{totals?.playing ?? 0} of {nPlayers} {playsWhen}</>}</span>
      </div>
      <div className="overflow-x-auto">
        <table className={`w-full table-fixed border-collapse ${compact ? "text-[12.5px]" : "text-[13px]"}`} style={{ minWidth: grid.minWidth }}>
          {/* One column per header cell (the old group had one spare that left a blank stripe on the right), the game column fixed so the stats share the rest evenly. */}
          <colgroup>{grid.fixed.map((w, i) => <col key={`x${i}`} style={{ width: w }} />)}{grid.statW.map((w, i) => <col key={i} style={{ ...(w ? { width: w } : {}), ...(grid.ranks && i === 0 ? { borderLeft: "1px solid hsl(var(--border))" } : {}) }} />)}{columns.map((c) => <col key={c.id} style={{ width: ROSTER_COL_W }} />)}</colgroup>
          <thead>
            {/* Team Page Views: the period's name spans the stat columns in Bebas; the labels under it stay Inter 10px bold. */}
            {period && !blank && (
              <tr>
                <th colSpan={grid.ranks ? grid.fixed.length - RANK_COLS : grid.fixed.length} className="bg-background p-0" />
                {grid.ranks && <th colSpan={RANK_COLS} className="whitespace-nowrap border-b-2 border-border bg-background px-1.5 py-0.5 text-center align-top font-display text-[18px] font-normal leading-[1.4] text-foreground"><span className="inline-flex items-center justify-center gap-1.5 align-middle"><span className="leading-[18px]">{valueLabel}</span>{picker}</span></th>}
                <th colSpan={grid.stats} className="whitespace-nowrap border-b-2 border-border bg-background px-1.5 py-0.5 text-center align-top font-display text-[18px] font-normal leading-[1.4] text-foreground">{period}</th>
                {columns.length > 0 && <th colSpan={columns.length} className="bg-background p-0" />}
              </tr>
            )}
            <tr className="border-b border-border/70 bg-card align-bottom text-[10px] font-bold text-muted-foreground">
              <th className={`whitespace-nowrap ${px} py-1.5 text-center`}>Slot</th>{th("Player", false)}{dropCol && <th className="py-1.5"><span className="sr-only">Drop</span></th>}{grid.game && th("Game")}{grid.ranks && rankHeads()}
              {!blank && before.map((c) => th(c.label, true, sx, `before-${c.key}`))}
              {!blank && cells && cells.map((c) => <th key={`cell-${c.key}`} colSpan={c.span} className={`leading-tight ${sx} py-1.5 ${c.center ? "text-center" : "text-right"}`}>{c.label}</th>)}
              {/* A points league's points lead the stat columns. */}
              {!blank && !cells && points && th("Pts", true, sx)}
              {!blank && !cells && lead.map((k) => th(LEAD_LABEL[k], true, sx, `lead-${k}`))}
              {!blank && !cells && cats.map((c) => th(catLabel(c, sctx), true, sx, `cat-${c}`))}
              {fill("th")}
              {columns.map((c) => <th key={c.id} className={`${px} py-1.5 text-left`}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const p = r.player;
              const target = okHere(r);
              const isMoving = !!p && active?.playerId === p.playerId;
              const reserve = isReserveSlot(r.slot);
              const rowCls = `border-b border-border/50 ${reserve || r.slot === "BN" ? "bg-muted" : i % 2 ? "bg-secondary/[0.04]" : "bg-background"} ${target ? "bg-primary/10 ring-1 ring-inset ring-primary/40" : ""} ${isMoving ? "opacity-40" : ""} ${active && !target && !isMoving ? "opacity-40" : ""} transition-colors data-[highlight=true]:bg-primary/15 data-[highlight=true]:shadow-[inset_3px_0_hsl(var(--primary))]`;
              // No game today (or a reserve spot): the name and the stats fade, never the row's buttons.
              // Offseason Mode has no games to miss, so only a reserve spot fades.
              const fade = !isMoving && !!p && (reserve || (!p.game && !offseason && !noGames)) ? "opacity-60" : "";
              // A projected period fades the numbers of a player with no projected line in it, whatever today holds.
              const statFade = projected ? (!isMoving && !!p && (!p.played || reserve) ? "opacity-60" : "") : fade;
              // A hitter left out of the posted lineup while he sits in a starting spot tints the row very gently red; on the bench, nothing.
              const outTint = !!p && !reserve && r.slot !== "BN" && !p.pitcher && lineupText(p) === "Not starting" && !target && !isMoving;
              const drop = () => { if (target && active) { onMove(active.playerId, r.slot, p?.playerId ?? null); onPick(null); setDragging(null); } };
              const savedNote = p ? saved?.get(p.playerId) ?? null : null;
              return (
                <Fragment key={r.key}>{i === totalAt && totalRow()}<tr className={`h-[46px] ${rowCls}`} data-player-row={p?.playerId} data-saved={savedNote ? "" : undefined} style={savedNote ? SAVED_ROW : outTint ? { backgroundColor: "hsl(var(--destructive) / 0.06)" } : undefined}
                  draggable={canEdit && !!p}
                  onDragStart={(e) => { if (!canEdit || !p) return; setDragging(p); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", p.playerId); }}
                  onDragEnd={() => setDragging(null)}
                  onDragOver={(e) => { if (target) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); drop(); }}
                  onClick={() => { if (moving && target) drop(); else if (moving && !isMoving) toast({ title: "Can't move there", description: whyNot(r) }); }}>
                  {/* The slot reads in Bebas Neue, centered in its column. */}
                  <td className={`${px} py-[5px] text-center font-display text-[17px] font-normal leading-none ${r.slot === "BN" ? "text-muted-foreground" : "text-primary"}`}>
                    {target && moving ? <button type="button" className="rounded bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground">{r.slot === "BN" && !p ? "Bench" : "Here"}</button> : isCustomSlotKey(r.slot) ? <span className="block break-words text-[10px] leading-tight" title={slotLabel(r.slot, custom)}>{slotLabel(r.slot, custom)}</span> : slotCode(r.slot)}
                  </td>
                  {p ? (
                    <td className="overflow-hidden whitespace-nowrap pr-1.5 py-[5px]">
                      {/* Grip nub: drag it, or tap it to start a move and
                          tap again to cancel. The Drop button drops. Lock glyph when the
                          player's game has started.
                          */}
                      {/* Grip and minus sit outside the two-line name block so they
                          center on the whole row, not the first line. */}
                      <div className="flex items-center gap-1.5">
                        {canEdit && (p.locked
                          ? <span className="flex h-6 w-4 shrink-0 items-center justify-center" title={p.lockNote ?? (effectiveOn ? "Locked for the week" : "Locked: game started")}><Lock className="h-3.5 w-3.5 text-muted-foreground/70" aria-label={p.lockNote ?? (effectiveOn ? "Locked for the week" : "Locked: game started")} /></span>
                          : <button type="button" onClick={(e) => { e.stopPropagation(); onPick(isMoving ? null : p); }} aria-label={isMoving ? "Cancel move" : `Move ${p.name}`} title={isMoving ? "Cancel" : "Drag, or tap to move"}
                              className={`flex h-7 w-4 shrink-0 cursor-grab items-center justify-center rounded ${isMoving ? "bg-primary text-primary-foreground" : "text-muted-foreground/60 hover:text-foreground"}`}><GripVertical className="h-4 w-4" /></button>)}
                        {trade && (trade.has(p.playerId)
                          ? <button type="button" onClick={(e) => { e.stopPropagation(); trade.toggle(p); }} aria-pressed aria-label={`Take ${p.name} out of the trade`} title="In the trade. Click to take him out."
                              className="flex h-7 w-[52px] shrink-0 items-center justify-center rounded-md border border-primary bg-primary text-[10px] font-bold leading-none text-primary-foreground">Added</button>
                          : <button type="button" onClick={(e) => { e.stopPropagation(); trade.toggle(p); }} aria-pressed={false} aria-label={`${trade.label} ${p.name} in the trade`} title={`${trade.label} ${p.name} to the trade`}
                              className="flex h-7 w-[52px] shrink-0 items-center justify-center rounded-md border border-primary/50 text-[10px] font-bold leading-none text-primary hover:bg-primary/10">{trade.label}</button>)}
                        <div className={`min-w-0 flex-1 ${fade}`}>
                          <div className={`truncate font-semibold ${p.alive === false ? "text-muted-foreground" : "text-primary"}`}>{p.playerId ? <PlayerName id={p.playerId} name={p.name} /> : p.name}{p.alive === false && <span className="ml-1 rounded border border-border px-1 text-[10px] font-bold text-muted-foreground">Out</span>}</div>
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">{p.team && <TeamBadge team={p.team} />}{posList(p.positions).join(", ")}{p.cost?.kind === "salary" ? <SalaryBox amount={p.cost.cell} /> : p.cost ? ` · ${p.cost.label}` : ""}{p.injuryTag ? <InjuryTagBadge tag={p.injuryTag} /> : p.onIl && <span className="inline-flex h-4 shrink-0 items-center justify-center rounded bg-destructive px-1 text-[10px] font-bold leading-none text-white" title="On the injured list" aria-label="On the injured list">IL</span>}{p.prospect && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-orange-500 text-[10px] font-bold leading-none text-white" title="Prospect" aria-label="Prospect">P</span>}{!p.prospect && p.inMinors && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-purple-600 text-[10px] font-bold leading-none text-white" title="In the minors" aria-label="In the minors">M</span>}</div>
                          {savedNote && <div className={SAVED_NOTE}>{savedNote}</div>}
                          {p.pendingNote && <div className="mt-0.5"><span className="inline-block whitespace-normal rounded border border-orange-500/60 px-1 text-[10px] font-bold leading-tight text-orange-700 dark:text-orange-400" title={p.pending === "claim" ? "A claim the waiver run decides" : "A move queued for the day boundary"}>{p.pendingNote}</span></div>}
                        </div>
                      </div>
                    </td>
                  ) : (
                    <td className={`whitespace-nowrap pr-2 py-[5px] text-[12px] text-muted-foreground ${canEdit ? "pl-[22px]" : ""}`}>{r.open ? openLabel(r.slot, r.open) : "Empty"}</td>
                  )}
                  {dropCol && (
                    <td className="py-[5px] pr-1.5">
                      {p && (dropFor ? <DropForButton p={p} control={dropFor} />
                        : !active && onDrop && (p.cantDrop
                          ? <CantDropShield name={p.name} />
                          // A locked player, or any player in a next-day league, still drops, effective after midnight Eastern
                          // (the label and title say so). A small red dash, not a button with two lines.
                          : <DropDash onClick={() => onDrop(p)}
                              ariaLabel={`Drop ${p.name}${effectiveOn ? `, effective ${effectiveOn}` : dropsTomorrow(p, nextDay) ? ", effective tomorrow" : ""}`}
                              title={effectiveOn ? `Drop ${p.name}, effective ${effectiveOn} when the week's lineups reopen` : dropsTomorrow(p, nextDay) ? (p.locked && !nextDay ? `${p.name}'s game has started: drop him effective tomorrow` : `Drop ${p.name}, effective tomorrow`) : `Drop ${p.name}`} />))}
                    </td>
                  )}
                  {grid.game && <td className={`whitespace-nowrap ${px} py-[5px] text-[11px] text-muted-foreground ${fade}`}>
                    {p ? <>
                      {/* The lineup status (batting spot, P for the probable, red X) leads the matchup line; the inning and score sit on a second line so the column stays inside its container. */}
                      <div className="flex justify-end"><GameLine g={p.game} stacked mark={<span className="inline-flex w-4 shrink-0 justify-center">{p.game && !reserve && <LineupMark p={p} />}</span>} /></div>
                    </> : ""}
                  </td>}
                  {grid.ranks && <>
                    <td className={`whitespace-nowrap ${sx} py-[5px] text-center tabular-nums ${fade}`}>{p ? (seasonValueRead(p.seasonValue, read).rank ?? "-") : ""}</td>
                    <td className={`whitespace-nowrap ${sx} py-[5px] text-center tabular-nums text-muted-foreground ${fade}`}>{p ? (seasonValueRead(p.seasonValue, read).overall ?? "-") : ""}</td>
                    <td className={`whitespace-nowrap ${sx} py-[5px] text-center font-semibold tabular-nums ${fade}`}>{p ? fmtSeasonDollars(seasonValueRead(p.seasonValue, read).dollars) : ""}</td>
                  </>}
                  {/* Every hitter shows H/AB, every pitcher IP, ahead of the categories, as the phone line does; Projections add PA or Starts. */}
                  {!blank && before.map((c) => <td key={`before-${c.key}`} className={`${cellTd(c, sx)} py-[5px] ${statFade}`}>{p ? <TeamViewCell kind={c.kind} cat={c.key} value={p.cells?.[c.key]} digits={c.digits} /> : ""}</td>)}
                  {!blank && cells && cells.map((c) => <td key={`cell-${c.key}`} colSpan={c.span} className={`${cellTd(c, c.kind === "sched" ? "px-[3px]" : sx)} py-[5px] ${statFade}`}>{p ? <TeamViewCell kind={c.kind} cat={c.key} value={p.cells?.[c.key]} digits={c.digits} pct={cellPct} /> : ""}</td>)}
                  {!blank && !cells && points && <td className={`whitespace-nowrap ${sx} py-[5px] text-right text-[14px] tabular-nums ${PTS_EMPHASIS} ${statFade}`}>{p?.played ? fmtPts(p.points ?? 0) : p ? "-" : ""}</td>}
                  {!blank && !cells && lead.map((k) => <td key={`lead-${k}`} className={`whitespace-nowrap ${sx} py-[5px] text-right tabular-nums ${statFade}`}>{p ? rowLeadCell(k, p, projected) : ""}</td>)}
                  {!blank && !cells && cats.map((c) => <td key={c} className={`whitespace-nowrap ${sx} py-[5px] text-right tabular-nums ${statFade}`}>{p ? rowStat(c, p, fmt) : ""}</td>)}
                  {fill("td")}
                  {columns.map((c) => <td key={c.id} className={`${px} py-[5px] text-[12px]`}>{p ? <ColumnValueInput leagueId={leagueId} playerId={p.playerId} col={c} value={p.cols?.[c.id]} /> : ""}</td>)}
                </tr></Fragment>
              );
            })}
            {totalAt < 0 && totalRow()}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The views a league without daily lineups has none of. */
/** The views a team's strip leaves out: the Team Log without daily lineups, Keeper Value where the league keeps nobody. */
function hiddenViews(noLog: boolean, keeperValue: boolean): ReadonlySet<string> | undefined {
  const out = [...(noLog ? [TEAM_LOG_VIEW] : []), ...(keeperValue ? [] : [KEEPER_VIEW])];
  return out.length ? new Set(out) : undefined;
}

export function DayView({ leagueId, compact = false, date, onDate, franchiseId, franchises, onFranchise, trade, adding, onAddDone, onAddCancel, tradeAction, onAutoStart, offseason = false, offseasonFacts, onTeamLog, keeperValue = false, hosted: Hosted, commish = null }: { leagueId: string;
  /** Set a Team's Lineup from Commissioner Tools: the team being set. Each move
   *  says Saved in a green line over the lineup, with Undo for the move just made, and marks the rows it moved.
   */
  commish?: { team: string } | null; compact?: boolean; date: string; onDate: (d: string) => void; franchiseId?: string | null; franchises?: { id: string; name: string }[]; onFranchise?: (id: string) => void; trade?: TradeRowControl;
  /** Hosted Leagues on Phones: behind the hosted phone switch only, the Team screen draws the phone body in
   *  the new look from the same values and handlers (pages/hosted/phone/screens/team). Everyone else: today's body.
   */
  hosted?: HostedDayView;
  /** Keeper and Dynasty Values: the league keeps players (keeperOutlook.keeperOutlookKind), so the strip offers Keeper Value. */
  keeperValue?: boolean;
  /** Add from the team page: the player waiting to come in; the roster rows pick who goes. */
  adding?: AddViaTeam | null; onAddDone?: () => void; onAddCancel?: () => void;
  /** Desktop team page: a green Propose trade at the right end of the Start Active Players row. */
  tradeAction?: ReactNode;
  /** Phone Cleaner Layout: Auto-Start Daily lives in View Settings; the day view hands its switch up
   *  (null when the team in view has none to set). Without a taker the switch stays on the page.
   */
  onAutoStart?: (c: AutoStartControl | null) => void;
  /** Offseason Mode (the league's seasonMode): the ranges open on the full season. */
  offseason?: boolean;
  /** The facts a view's Offseason state reads, desktop. */
  offseasonFacts?: OffseasonViewFacts;
  /** The phone's Team Log page, opened from the info beside a Total (the desktop opens its Team Log view instead). */
  onTeamLog?: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  // Stat range: today, the last 7, 14 or 30 days ending on the date, or the
  // season to date. The roster, games and locks stay the date's own; only the lines and totals widen. The phone's
  // dropdown also holds Frank's projected periods ("proj:n7", Team Page Views, Oct 29 2026; teamRange.ts). Offseason
  // Mode opens on the season.
  const [span, setSpan] = useState<string>(() => phoneDefaultRange(offseason));
  // Team Page Views: on desktop the view bar's view and period pick the lines instead (teamViews.ts
  // declares each view and how its periods load), saved per league in this browser.
  // The seasons the league played on Yahoo, from the Team Log's last answer: the Team Log lists each one.
  const [logSeasons, setLogSeasons] = useState<{ leagueId: string; seasons: number[] } | null>(null);
  const tv = useTeamView(leagueId, date, date === todayIso(), offseason, logSeasons?.leagueId === leagueId ? logSeasons.seasons : undefined);
  // Offseason Mode's Rank and $ columns: Gross, Rate or Net, kept per league (SeasonValuePicker).
  const [valueView, setValueView] = useSeasonValueView(leagueId);
  // Offseason Mode's Values on the hosted phone's Team Settings: Earned or Projected apart from the
  // range. Unset, the range decides, as everywhere else.
  const [valuesChoice, setValuesChoice] = useState<SeasonValuesChoice | null>(null);
  const rangeQ = compact ? rangeQuery(span) + valuesQuery(valuesChoice) : tv.view.query(tv.period);
  const dayKey = (dt: string) => `/api/hosted/leagues/${leagueId}/fun/team-day?date=${dt}${rangeQ}${franchiseId ? `&franchiseId=${franchiseId}` : ""}`;
  const key = dayKey(date);
  // Speed pass: the day each arrow leads to starts loading on hover, press or focus.
  const intent = useIntent();
  const stepIntents = { prevIntent: intent(() => dayKey(shiftDay(date, -1))), nextIntent: intent(() => dayKey(shiftDay(date, 1))) };
  // Past Seasons: each past season's read starts as the pointer reaches the menu.
  const pastIntent = intent(() => tv.periods.filter(isPastSeason).map((p) => `/api/hosted/leagues/${leagueId}/fun/team-day?date=${date}${tv.view.query(p)}${franchiseId ? `&franchiseId=${franchiseId}` : ""}`));
  // The last range stays on screen while the next one loads, so switching ranges does not blank the roster.
  const q = useQuery<any>({ queryKey: [key], placeholderData: keepPreviousData });
  // A page left open picks up the next first-pitch lock without the live stream (L10).
  useRefetchAt(q.data?.nextLockAt, () => q.refetch());
  const d = q.data;
  // Live scoring push: today's lines refresh as the ledger moves, without a reload.
  const { connected: live } = useLiveScores(leagueId, date === todayIso() && !!d?.counted);
  const [moving, setMoving] = useState<any | null>(null);
  const [dragging, setDragging] = useState<any | null>(null);
  // Every category, for the cell views (a league's IP category has its own z-score and rank there).
  const sctx = useLeagueScoring();
  const hitAll = orderCats(d?.hitCats ?? [], "H");
  const pitAll = orderCats(d?.pitCats ?? [], "P");
  // The scored line's categories after the lead, each once: the IP lead already shows a pitcher's innings, so a league
  // that scores IP gets one IP column in the tables and the strip, not two.
  const hitCats = catsAfterLead(hitAll, "H");
  const pitCats = catsAfterLead(pitAll, "P");
  const slots: RosterSlots | null = d?.slots ?? null;
  // A finished day is a record: no Start Active Players, no moves and no drops there, since a
  // write from it lands on today's lineup. The phone and desktop both take the server's canEdit (L9).
  const past = date < todayIso();
  const canEdit = !!d?.canEdit && hasSlots(slots) && !past;
  const all = [...(d?.hitters ?? []), ...(d?.pitchers ?? [])];
  const reserveOpen = Object.fromEntries(RESERVE_ROWS.map((k) => [k, Math.max(0, slotCount(slots, k) - all.filter((p) => p.slot === k).length)]));
  const custom: CustomSlot[] = d?.customSlots ?? [];
  const columns: ShownColumn[] = d?.columns ?? [];
  const hitKeys = [...HIT_SLOTS, ...custom.filter((c) => !customPitching(c)).map((c) => c.key)];
  const pitKeys = [...PIT_SLOTS, ...custom.filter(customPitching).map((c) => c.key)];
  // Speed pass: the seat changes on the tap; the request follows. Moves share one queue, so a
  // second tap applies at once and its request waits for the first (hardening plan 1.4 kept, without the wait).
  // A refusal puts the lineup back and says why; the league refetches once the last move lands.
  // The team in view goes with the move, so a commissioner on another team's page moves that team's player.
  // An Undo of several moves sends them one by one: each carries the seats before the first and the move's first player,
  // and only the last (`quiet` false) sets the Saved line, so the line reads the whole undo once.
  const seatMove = useOptimisticAction<{ playerId: string; slot: SlotKey | "auto"; displace: string | null; date: string; key: string; franchiseId: string | null; done: string; before: Seats; undone?: boolean; mover?: string; quiet?: boolean }>({
    scope: `lineup:${leagueId}`,
    run: (v) => apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/roster/slot`, { playerId: v.playerId, slot: v.slot, displace: v.displace, date: v.date, franchiseId: v.franchiseId ?? undefined }),
    patches: (v) => [{ match: exactKey(v.key), patch: (old) => moveSeat(old, v.playerId, v.slot, v.displace) }],
    settle: (c) => invalidateLeague(c, leagueId),
    errorTitle: "Not moved",
    // Oct 11 2026 (L12): the row changing is easy to miss on a long roster, so a landed move says so.
    // Set a Team's Lineup says it in place instead: the green Saved line, once the lineup has been read again.
    onSuccess: (_r, v) => { if (v.quiet) return; if (commishRef.current) setSaved({ franchiseId: v.franchiseId, date: v.date, mover: v.mover ?? v.playerId, before: v.before, at: Date.now(), undone: !!v.undone, result: null }); else toast({ title: v.done }); },
  });
  const commishRef = useRef(commish);
  useEffect(() => { commishRef.current = commish; });
  // The last move's Saved line (Set a Team's Lineup only): the seats before it, and what changed once the lineup is read
  // again after it (shared/hosted/lineupMoveSaved.ts). It belongs to one team and day; another team, day or page drops it.
  const [saved, setSaved] = useState<{ franchiseId: string | null; date: string; mover: string; before: Seats; at: number; undone: boolean; result: LineupMoveResult | null } | null>(null);
  useEffect(() => { setSaved(null); }, [franchiseId, date, !!commish]); // eslint-disable-line react-hooks/exhaustive-deps
  const seatsNow = (): Seats => Object.fromEntries(all.map((p) => [p.playerId, String(p.slot ?? "BN")]));
  useEffect(() => {
    if (!saved || saved.result || q.isPlaceholderData || q.dataUpdatedAt <= saved.at || seatMove.pending) return;
    setSaved({ ...saved, result: lineupMoveResult(saved.before, seatsNow(), saved.mover) });
  }, [saved, q.dataUpdatedAt, q.isPlaceholderData, seatMove.pending]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (id: string | null | undefined) => all.find((p) => p.playerId === id)?.name ?? "Player";
  // The confirmation line for a move: "Swapped A and B", "Benched A", "Activated A", "Moved A to IR".
  const doneText = (playerId: string, slot: SlotKey | "auto", displace: string | null) => displace ? `Swapped ${nameOf(playerId)} and ${nameOf(displace)}`
    : slot === "BN" ? `Benched ${nameOf(playerId)}` : slot === "auto" ? `Activated ${nameOf(playerId)}` : `Moved ${nameOf(playerId)} to ${slotLabel(slot, custom)}`;
  // While the next day or team is still loading, the rows on screen are the last one's: a move on them waits.
  const onMove = (playerId: string, slot: SlotKey | "auto", displace?: string | null) => {
    if (q.isPlaceholderData) return;
    // The last move's Undo is for that move only: a new move takes it away.
    if (saved?.result?.undo) setSaved({ ...saved, result: { ...saved.result, undo: null } });
    seatMove.fire({ playerId, slot, displace: displace ?? null, date, key, franchiseId: franchiseId ?? null, done: doneText(playerId, slot, displace ?? null), before: seatsNow() });
  };
  /** Put the last move back: the same move route and rules, for the team in view, a move at a time. Offered once; a
   *  refused move stops the rest (its own red line says why). */
  const undoLast = async () => {
    const steps = saved?.result?.undo;
    if (!steps?.length || q.isPlaceholderData) return;
    setSaved({ ...saved!, result: { ...saved!.result!, undo: null } });
    const before = seatsNow();
    const mover = saved!.mover;
    for (const [i, u] of steps.entries()) {
      const last = i === steps.length - 1;
      const ok = await seatMove.fireAsync({ playerId: u.playerId, slot: u.slot as SlotKey, displace: u.displace, date, key, franchiseId: franchiseId ?? null, done: doneText(u.playerId, u.slot as SlotKey, u.displace), before, undone: true, mover, quiet: !last });
      if (!ok) return;
    }
  };
  const slotWord = (slot: string) => (isCustomSlotKey(slot) ? slotLabel(slot, custom) : slotCode(slot));
  const savedShown = commish && saved?.result && saved.franchiseId === (franchiseId ?? null) && saved.date === date ? saved.result : null;
  const savedWords = savedShown ? lineupSavedLine({ team: commish!.team, changes: savedShown.changes, name: nameOf, slot: slotWord, day: fmtDay(date), undone: saved!.undone }) : null;
  const savedMarks: ReadonlyMap<string, string> | undefined = savedShown ? new Map(savedShown.changes.map((c, i) => {
    const row = all.find((p) => p.playerId === c.playerId);
    return [c.playerId, lineupSavedRowNote(c, { mover: i === 0, slot: slotWord, noGameToday: date === todayIso() && !!row && !row.game, undone: saved!.undone })];
  })) : undefined;
  const savedEl = savedWords ? (
    <div role="status" data-testid="lineup-saved" className={`${compact ? "mx-4" : "mx-6"} mt-2.5 flex items-start gap-2 rounded-md bg-primary/[0.12] px-3 py-[9px] text-[12.5px] leading-[1.4] text-[#2F6417] dark:text-primary`}>
      <CircleCheck className="mt-px h-[15px] w-[15px] shrink-0" aria-hidden />
      <span className="min-w-0 flex-1"><b className="font-bold">{savedWords.lead}</b> {savedWords.rest}</span>
      {savedShown!.undo && <button type="button" onClick={() => void undoLast()} className="inline-flex shrink-0 items-start font-bold underline">Undo</button>}
    </div>
  ) : null;
  // Drop: confirmation sheet first, then POST; locked players
  // (game started today) have no Drop button at all.
  const [dropping, setDropping] = useState<any | null>(null);
  const rosterMeta = d?.roster ?? { count: all.length, max: all.length, movesOpen: false };
  // Speed pass: a drop that lands today takes the row off at once; one that waits for midnight stays until then.
  const dropMove = useOptimisticAction<{ p: any; tomorrow: boolean; key: string }, any>({
    run: async (v) => { const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/move`, { drop: v.p.playerId, effective: v.tomorrow ? "tomorrow" : "now", franchiseId: franchiseId ?? undefined }); return res.json().catch(() => ({})); },
    patches: (v) => (v.tomorrow ? [] : [{ match: exactKey(v.key), patch: (old) => dropFromDay(old, v.p.playerId) }]),
    settle: (c) => invalidateLeague(c, leagueId),
    errorTitle: "Not dropped",
    // The toast names the day a queued drop lands (the server's joinsOn) and what happens to him then.
    onSuccess: (j, v) => toast(j?.instant
      ? { title: `${v.p.name} drops ${queuedWhen(j.joinsOn)}`, description: `He plays for you until then. ${dropNoteFor(rosterMeta.postDropDays, { effectiveOn: j.joinsOn, deferred: true }) ?? ""}`.trim() }
      : { title: `Dropped ${v.p.name}`, description: dropNoteFor(rosterMeta.postDropDays) ?? undefined }),
    // His game started since the roster loaded: the sheet comes back offering the drop effective tomorrow.
    onError: (e, v) => { if (!v.tomorrow && errCode(e) === "locked") setDropping({ ...v.p, locked: true }); },
    exclusive: true,
  });
  const confirmDrop = async () => {
    // A locked player, or any player in a next-day league, drops after midnight Eastern.
    const tomorrow = dropsTomorrow(dropping, rosterMeta.addEffective === "next_day");
    if (dropMove.fire({ p: dropping, tomorrow, key })) setDropping(null);
  };
  // "15 MLB games today" sits beside the play count on the hitters line; the scoring note is gone.
  // L15: the play count names the day it counts, not always "today".
  const weekday = new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const playsWhen = date === todayIso() ? "play today" : past ? `played ${weekday}` : `play ${weekday}`;
  const gamesLine = !d ? "" : d.games.length === 0 ? `No MLB games ${date === todayIso() ? "today" : `on ${fmtDay(date)}`}` : `${d.games.length} MLB game${d.games.length === 1 ? "" : "s"} ${date === todayIso() ? "today" : `on ${fmtDay(date)}`}`;
  // One name column width for both tables, measured over every player on the day view.
  const sharedNameColW = useNameColW([...(d?.hitters ?? []), ...(d?.pitchers ?? [])], compact, canEdit);
  // Add from the team page: while a player waits to come in, every row offers Drop and the Move Tray at the
  // bottom of the window confirms. The standalone Drop and the trade buttons step aside so the row has one job.
  const [dropPick, setDropPick] = useState<any | null>(null);
  useEffect(() => { setDropPick(null); }, [adding?.add.id]);
  // Next-day leagues run every move at the day boundary, so any player can be dropped.
  const nextDay = rosterMeta.addEffective === "next_day";
  // Weekly leagues: while the week is locked every row is locked and a drop lands on the next week's first day. The
  // server says whether the whole lineup is locked with it (`lineupLocked`): a league that locks player by player keeps
  // its lineup controls, and each row carries its own lock.
  const weekLocked = !!(d?.weekLock?.lineupLocked ?? d?.weekLock?.locked);
  const effectiveOn: string | null = rosterMeta.effectiveOn ? fmtDay(rosterMeta.effectiveOn) : null;
  const dropFor: DropForControl | undefined = adding && canEdit ? { picked: dropPick?.playerId ?? null, pick: (p) => setDropPick((cur: any) => (cur?.playerId === p.playerId ? null : p)), nextDay: adding.effective === "next_day" || nextDay } : undefined;
  const dense = span !== "1";
  // Phone box score columns (Cleaner Layout): measured over each group's rows and its totals, shared by the totals
  // strip and the table. A projected period Frank has no run for has no lines at all, so its totals read as dashes.
  const noLines = !!d?.projected && d?.projAvailable === false;
  const pointsFmt = (d?.format ?? "points") === "points";
  const hitBox = usePhoneBox({ players: compact ? d?.hitters ?? NO_ROWS : NO_ROWS, totals: noLines ? null : d?.totals?.hitters, cats: hitCats, pitcher: false, points: pointsFmt, projected: !!d?.projected });
  const pitBox = usePhoneBox({ players: compact ? d?.pitchers ?? NO_ROWS : NO_ROWS, totals: noLines ? null : d?.totals?.pitchers, cats: pitCats, pitcher: true, points: pointsFmt, projected: !!d?.projected });
  const tableProps = { format: d?.format ?? "points", compact, canEdit, moving, onPick: setMoving, onMove, saved: savedMarks, onDrop: rosterMeta.movesOpen && canEdit && !dropFor ? setDropping : undefined, dragging, setDragging, nameColW: sharedNameColW, dropFor, nextDay, dense, effectiveOn, custom, columns, leagueId, playsWhen };
  // Desktop (Team Page Views, Oct 29 2026): one column grid for the totals strip and both tables (teamGrid.ts), so the
  // columns never stagger; the view says which columns lead (Projections add PA and Starts).
  const deskLead = { H: leadColumns(tv.view, "H", hitAll), P: leadColumns(tv.view, "P", pitAll) };
  const ptsCol = tableProps.format === "points" ? 1 : 0;
  // A cell view (wave A) draws its own columns in the tables; the strip above keeps the period's scored line, so each
  // side gets as many grid columns as the wider of the two.
  const cellCols = { H: viewColumns(tv.view, "H", hitAll, ptsCol === 1, { date, sctx }), P: viewColumns(tv.view, "P", pitAll, ptsCol === 1, { date, sctx }) };
  // Frank has no fresh run (off-season, a stale run): the strip, the numbers and the dates give way to one line.
  const projOff = !!d?.projected && d?.projAvailable === false;
  // In the offseason a stats view shows MLB lines that never count, so the dates, the note, the totals
  // strip and its line under it stay off; the roster and its rows still show.
  const offStats = offseason && !!d?.scoring?.mlbOnly && !d?.projected;
  // Frank's projected views drop the totals strip and its line in the offseason too (their dates stay).
  const offStrip = offStats || (offseason && !!d?.projected);
  // A cell view with the strip off draws only its own columns.
  const cellsOnly = !!cellCols.H && !!cellCols.P && offStrip;
  // Under a cell view the strip's cells sit over the table columns with their keys (a category's total over its column).
  const stripPlace = cellCols.H && cellCols.P && !cellsOnly ? {
    H: stripColumns([...deskLead.H, ...hitCats], columnKeys(cellCols.H), deskLead.H.length),
    P: stripColumns([...deskLead.P, ...pitCats], columnKeys(cellCols.P), deskLead.P.length),
  } : null;
  const sideStats = (side: "H" | "P", cats: string[]) => cellsOnly ? columnKeys(cellCols[side]!).length : stripPlace
    ? Math.max(columnKeys(cellCols[side]!).length, ...stripPlace[side].map((i) => i + 1))
    : Math.max(deskLead[side].length + cats.length, cellCols[side] ? columnKeys(cellCols[side]!).length : deskLead[side].length + cats.length + ptsCol);
  // The stat column under the hitters' H/AB total, where it has one (teamGrid LEAD_STAT_W); none when it sits in the band.
  // A points league's Pts column sits ahead of it, outside a cell view.
  const habAt = (() => { const i = deskLead.H.indexOf("HAB"); return i < 0 ? -1 : stripPlace ? stripPlace.H[i] ?? -1 : i + (cellCols.H ? 0 : ptsCol); })();
  // A cell view's own H/AB column (Splits) is wide too, wherever the strip's total sits.
  const habCell = cellCols.H ? columnKeys(cellCols.H).indexOf("HAB") : -1;
  // Every stat column at least as wide as its widest strip label or total.
  const colMin = cellsOnly ? undefined : deskStripWidths({ totals: noLines ? null : d?.totals, hitCats, pitCats, lead: deskLead, projected: !!d?.projected, place: stripPlace, points: ptsCol === 1 && !cellCols.H, sctx });
  const grid = deskGrid({
    nameColW: sharedNameColW, drop: canEdit && (!!dropFor || !!tableProps.onDrop), trade: !dropFor && !!trade,
    hitterStats: sideStats("H", hitCats), pitcherStats: sideStats("P", pitCats), roster: columns.length, statMinW: tv.view.cells?.minWidth, game: tv.view.cells?.game,
    ranks: offseason, wide: [habAt, habCell], colMin, ownW: cellOwnW(cellCols.H, cellCols.P),
  });
  // The cell view's meta and Total rows, once the response is the view's own (not the last view's, still on screen).
  const cellView = tv.view.cells && d?.view?.key === tv.view.cells.view ? d.view : null;
  // The period's dates beside the control, once its range has loaded; a stats window on a day with no league stats shows none, as the old range line did.
  const deskRange = !d || q.isPlaceholderData || projOff || offStats || (tv.period.range.kind === "stats" && d.scoring?.hasStats === false && !d.scoring?.mlbOnly) ? "" : periodRangeText(tv.period, d.range);
  const deskDates = tv.view.log ? logRangeText(!q.isPlaceholderData ? d?.log : null) : tv.view.dates && !q.isPlaceholderData ? tv.view.dates(deskRange, cellView?.meta) : deskRange;
  const deskTable = { grid, projected: tv.view.projected, period: tv.view.spanLabel?.(tv.period) ?? tv.period.label, blank: projOff, cellPct: statcastShowsPct(tv.view, tv.period), cellTotalLabel: tv.view.cells?.totalLabel, seasonValue: d?.seasonValue ?? null, valueView, onValueView: setValueView, offseason,
    // The starters' Total row is for counting up a live day's stats, so Offseason Mode drops it.
    noTotal: offseason };
  // The Team Log: its own tables from team-day's `log`, once the response is the log's.
  const logView = !compact && !!tv.view.log;
  const log = logView && !q.isPlaceholderData ? d?.log ?? null : null;
  // In Your Lineup or Not in Your Lineup: the rows and Total rows on show.
  const [logWhich, setLogWhich] = useState<LogSide>("in");
  const shownLog = log ? logSide(log, logWhich, d?.totals) : null;
  // Both sides' stat columns (H/AB or IP, the categories, points), so the two tables line up.
  const logStats = Math.max(1 + hitCats.length, 1 + pitCats.length) + ptsCol;
  // Both sides' names, so the column keeps its width when the toggle flips.
  const logNameW = useNameColW([...(d?.log?.hitters ?? []), ...(d?.log?.pitchers ?? []), ...(d?.log?.bench?.hitters ?? []), ...(d?.log?.bench?.pitchers ?? [])], false, false);
  // A league without daily lineups keeps no Team Log: the strip leaves it out, and a saved choice of it falls back to Stats.
  const noLog = d?.teamLog === false;
  useEffect(() => { if (noLog && tv.view.log) tv.setView("stats"); }, [noLog, tv.view.log]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keeper Value only where the league keeps players; a saved choice of it elsewhere falls back to Stats.
  const keeperView = !compact && !!tv.view.keeper && keeperValue;
  useEffect(() => { if (!compact && !keeperValue && tv.view.keeper) tv.setView("stats"); }, [compact, keeperValue, tv.view.keeper]); // eslint-disable-line react-hooks/exhaustive-deps
  const seasonsKey = Array.isArray(d?.logSeasons) ? d.logSeasons.join(",") : null;
  useEffect(() => { if (seasonsKey != null) setLogSeasons({ leagueId, seasons: seasonsKey ? seasonsKey.split(",").map(Number) : [] }); }, [leagueId, seasonsKey]);
  // My Team's views in the offseason: a view with nothing to show (the
  // Team Log with no lineups, Schedule's seven days, Trends' and the other last-days windows, Projections' days ahead,
  // Splits and Statcast on a season not yet played) draws one Offseason state in place of its empty tables: what it will
  // show, the date it starts, and links to views that have something now. offseasonScreens.ts decides; desktop only
  // (the phone's Team Log page draws its own).
  const periodCtx = { date, onToday: date === todayIso(), logSeasons: logSeasons?.leagueId === leagueId ? logSeasons.seasons : undefined };
  const offLinks = !compact && offseason ? offseasonLinkFacts(tv.view, tv.period, periodCtx, offseasonFacts?.seasonStart ?? null) : null;
  const offState = offLinks ? teamViewOffseason({
    view: tv.view.key, range: tv.period.range, date, offseason, seasonStart: offseasonFacts?.seasonStart ?? null,
    statsSeason: offLinks.statsSeason, projSeason: offLinks.projSeason, seasonLabel: offLinks.seasonLabel, history: !!offseasonFacts?.onHistory,
    log: logView && d && !q.isPlaceholderData ? d.log ?? null : undefined, logSeason: offLinks.logSeason, importedFrom: offseasonFacts?.importedFrom ?? null,
    cellSeason: cellView?.meta?.season,
  }) : null;
  // Schedule and Trends hide their period tabs until the season starts (every period would say the same).
  const offPeriodsHidden = !!offState && offseasonPeriodsHidden(tv.view.key, tv.periods.map((p) => p.range), date, offseason);
  const offGo = (to: OffseasonLinkTo) => {
    if (!offLinks) return;
    if (to === "history") offseasonFacts?.onHistory?.();
    else if (to === "season") { if (offLinks.targets.season) tv.setPeriod(offLinks.targets.season); }
    else if (to === "proj") { if (offLinks.targets.proj) tv.goTo("proj", offLinks.targets.proj); }
    else tv.goTo("stats", offLinks.targets.stats);
  };
  // The info beside a Total that counts each day's starters from the ledger: the desktop opens the Team Log view on the
  // same period, the phone its Team Log page.
  const totalInfo = !d?.countedTotals || logView ? null
    : compact ? (onTeamLog ? <TotalInfo compact onTeamLog={onTeamLog} /> : null)
    : <TotalInfo onTeamLog={() => tv.goTo(TEAM_LOG_VIEW, tv.period.key)} />;
  // The player on the move, by tap or by desktop drag: the bench opens one spot for him while he is in the air.
  const active = moving ?? dragging;
  // Hardening plan 4.3: a day ahead keeps its own seat; today can fill its open spots in one tap.
  const ahead = date > todayIso();
  const copyForward = async () => {
    try { await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/copy-forward`, { franchiseId: franchiseId ?? undefined }); toast({ title: "The days ahead follow today's lineup again" }); invalidateLeague(qc, leagueId); }
    catch (e: any) { toast({ title: "Not changed", description: errMsg(e), variant: "destructive" }); }
  };
  // Auto-start: the team's morning fill in a daily-lineup league.
  const [autoBusy, setAutoBusy] = useState(false);
  const toggleAutoStart = async (on: boolean) => {
    setAutoBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/auto-start`, { on, franchiseId: franchiseId ?? undefined });
      toast({ title: on ? "Auto-start is on" : "Auto-start is off", description: on ? "Each morning before the first game, open spots fill and starters without a game sit for bench players who have one." : undefined });
      invalidateLeague(qc, leagueId);
    } catch (e: any) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setAutoBusy(false); }
  };
  // Auto-Start Daily moves into View Settings on the phone: the switch is handed up while this team has one to set.
  const autoStartOffer = compact && canEdit && !weekLocked && !!d?.autoStart;
  const autoStartOnNow = !!d?.autoStart?.on;
  const toggleRef = useRef(toggleAutoStart);
  useEffect(() => { toggleRef.current = toggleAutoStart; });
  useEffect(() => {
    onAutoStart?.(autoStartOffer ? { on: autoStartOnNow, busy: autoBusy, set: (on) => { void toggleRef.current(on); } } : null);
  }, [onAutoStart, autoStartOffer, autoStartOnNow, autoBusy]);
  useEffect(() => () => onAutoStart?.(null), [onAutoStart]);
  // Optimize Lineup: the sheet shows Frank's best lineup for the day and its moves before any is made.
  const [optimizing, setOptimizing] = useState(false);
  const optimizeOffer = canEdit && !weekLocked && !!d?.optimize;
  const startActive = async () => {
    try {
      // The team on screen gets filled (a commissioner can be on another team's page), not whoever is signed in.
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/roster/start-active`, { date, franchiseId: franchiseId ?? undefined });
      const j = await r.json();
      const n = j.seated?.length ?? 0;
      toast({ title: n ? `Seated ${n} player${n === 1 ? "" : "s"}` : "Nothing to fill", description: n ? j.seated.map((s: any) => `${s.name} at ${slotCode(s.slot)}`).join(", ") : "Every open spot is taken, or nobody on the bench plays that day." });
      invalidateLeague(qc, leagueId);
    } catch (e: any) { toast({ title: "Not filled", description: errMsg(e), variant: "destructive" }); }
  };
  // Under the date row on the phone: what the numbers cover, or Frank's note when he has no run.
  const phoneCoverParts = compact && !offStats ? rangeCoverParts(d, span, fmtDay) : null;
  const phoneCover = phoneCoverParts?.line ?? null;
  // Today's notices, sheets and trays, as consts so the hosted phone's Team screen draws the same ones in its own order.
  // The hosted phone draws the cap line itself, so it is kept apart from the notices
  // before it.
  const capLineEl = d?.capLine && !logView ? <div className={`${compact ? "px-4" : "px-6"} pt-1.5 text-[12px] text-muted-foreground`} data-testid="team-cap-line">{d.capLine}</div> : null;
  const noticesBefore = (
    <>
      {/* Scored days only: a dynasty league outside Opening Day to Season Ends shows the roster with no stats. */}
      {d?.scoring && !d.scoring.hasStats && !logView && !offStrip && (
        <div role="status" className={`mx-4 mb-2 mt-1 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px] ${compact ? "" : "sm:mx-6"}`}>
          <span>{offseasonNote(d.scoring, d.range?.to ?? date)}</span>
          {d.scoring.lastScoredOn && <button type="button" onClick={() => { setSpan("1"); onDate(d.scoring.lastScoredOn); }} className="h-7 rounded-md border border-border bg-background px-2 text-[12px] font-semibold">Go to Last Scored Day</button>}
        </div>
      )}
      {/* Weekly leagues: one line says the week is locked and when a move lands. */}
      {d?.weekLock?.locked && d.weekLock.note && (
        <div role="status" className={`mx-4 mb-2 mt-1 rounded-md border border-primary/30 bg-primary/[0.06] px-3 py-2 text-[12px] ${compact ? "" : "sm:mx-6"}`}>
          {d.weekLock.banner
            ? <><b className="text-primary">{d.weekLock.banner.title}</b> {d.weekLock.banner.body}</>
            : <><b className="text-primary">{d.weekLock.unit && d.weekLock.unit !== "week" ? "Period" : "Week"} {d.weekLock.week ?? ""} is locked.</b> {d.weekLock.note}{d.weekLock.reopensOn ? ` Lineups reopen ${fmtDay(d.weekLock.reopensOn)}.` : ""}</>}
        </div>
      )}
      {/* WAIV-2: the server's banner names what locked the team (a guillotine cut, the legality sweep, the commissioner). */}
      {d?.lock && (
        <div role="status" className={`mx-4 mb-2 mt-1 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-[12px] ${compact ? "" : "sm:mx-6"}`}>
          <b className="text-destructive">{d.lock.banner?.title ?? "Team Locked by the Commissioner."}</b> {d.lock.banner?.body ?? `${d.lock.note ? `${d.lock.note}. ` : ""}Lineup changes, adds, drops, claims and trades are paused until it is unlocked.`}{d.canEdit ? " As commissioner you can still make changes." : ""}
        </div>
      )}
    </>
  );
  // Then the team's cap in a salary cap league: the cap sheet's used and room for the season.
  // The Active Roster and the Reserve Roster: the server's lines as they come (shared/hosted/rosterGroups.ts).
  const groups = d?.roster?.groups && !logView ? [d.roster.groups.active, d.roster.groups.reserve, d.roster.groups.total] : null;
  const groupsEl = groups ? <div className={`${compact ? "px-4" : "px-6"} flex flex-wrap gap-x-4 pt-1 text-[12px] text-muted-foreground`} data-testid="team-roster-groups">{groups.map((g: { line: string }) => <span key={g.line}>{g.line}</span>)}</div> : null;
  const noticesTop = <>{savedEl}{noticesBefore}{capLineEl}{groupsEl}</>;
  const noticesMid = (
    <>
      {/* Its own row with real padding. The xs button carries a negative margin for inline
          use, which pulled it up into the totals strip's border; the sm size sits where it is put.
          */}
      {/* Phone Cleaner Layout: Start Active sits in the Hitters header and Auto-Start Daily in View
          Settings, so this row is left only for a day ahead (or Auto-Start where no View Settings takes it).
          */}
      {/* Desktop: the lineup actions and the trade button moved up into TeamHead, so this row is left for a
          day ahead. No games in the offseason, so Auto-Start steps aside there too.
          */}
      {d && !logView && canEdit && !weekLocked && (compact ? (ahead || (!!d.autoStart && !onAutoStart)) : ahead) && (
        <div className={`flex flex-wrap items-center gap-2 ${compact ? "px-4" : "px-6"} pb-2 pt-2.5`}>
          {compact && !offseason && d.autoStart && !onAutoStart && (
            <label className="flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-[12px] font-semibold" title="Each morning before the first game, open spots fill and starters without a game sit for bench players who have one.">
              <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={!!d.autoStart.on} disabled={autoBusy} onChange={(e) => toggleAutoStart(e.target.checked)} />
              Auto-Start Daily
            </label>
          )}
          {canEdit && !weekLocked && ahead && d.planned && <SmallButton variant="outline" onClick={copyForward}>Copy Today Forward</SmallButton>}
          {canEdit && !weekLocked && ahead && <span className="text-[11px] text-muted-foreground">{d.dayWriteNote ?? (d.planned ? "This day has its own lineup. Moves here save for this day only." : "This day follows today's lineup until you move someone here.")}</span>}
        </div>
      )}
      {/* Speed pass: the roster's shape in gray while the first day loads. */}
      {(!d && q.isLoading) || (logView && d && !log) ? <RosterSkeleton compact={compact} /> : null}
      {/* Playoff Draft Simple and Medium only (the server says lineups "all"): a season league with an empty roster before the draft shows nothing here. */}
      {d && !logView && d.lineups === "all" && !hasSlots(slots) && <div className={`${compact ? "px-4" : "px-6"} pb-1 text-[12px] text-muted-foreground`} data-testid="everyone-scores"><b className="text-foreground">Every drafted player scores.</b> This league has no lineups to set, so there is nothing to change.</div>}
      {d?.lineupHidden && !logView && <div className={`${compact ? "px-4" : "px-6"} pb-1 text-[12px] text-muted-foreground`} data-testid="lineup-hidden">{LINEUP_HIDDEN_NOTE}</div>}
      {/* TEAM-11: a best ball league says why its lineup is not set here, on the phone and the desktop. */}
      {d?.bestBallLine && !logView && hasSlots(slots) && <div className={`${compact ? "px-4" : "px-6"} pb-1 text-[12px] text-muted-foreground`} data-testid="best-ball-line">{d.bestBallLine}</div>}
      {/* The Counted Lineup: who best ball counted in the period holding this day, and their points. */}
      {d?.bestBallLine && !logView && hasSlots(slots) && <BestBallCounted leagueId={leagueId} franchiseId={franchiseId ?? null} date={date} compact={compact} />}
    </>
  );
  const dropSheet = (
    <>
      {dropping && <ConfirmMoveSheet leagueId={leagueId} teamId={franchiseId ?? null} drop={fromRosterRow(dropping)} roster={{ count: rosterMeta.count, max: rosterMeta.max }} effective={effectiveOn ? "tomorrow" : dropsTomorrow(dropping, rosterMeta.addEffective === "next_day") ? (dropping.locked && rosterMeta.addEffective !== "next_day" ? "locked" : "tomorrow") : undefined} effectiveOn={effectiveOn}
            dropNote={dropNoteFor(rosterMeta.postDropDays, { effectiveOn: rosterMeta.effectiveOn ?? null, deferred: dropsTomorrow(dropping, rosterMeta.addEffective === "next_day") })} onConfirm={confirmDrop} onClose={() => setDropping(null)} />}
    </>
  );
  const overlays = (
    <>
      {optimizing && optimizeOffer && <OptimizeLineupSheet leagueId={leagueId} date={date} franchiseId={franchiseId ?? null} custom={custom} onClose={() => setOptimizing(false)} />}
      {/* Oct 11 2026 (L11): the move prompt sits pinned over the rows, where the eye is, with a way out. */}
      {moving && canEdit && !adding && (
        <div className="fixed inset-x-0 z-30" style={{ bottom: "calc(var(--fr-ad-footer-h, 0px) + var(--fr-bottom-bar-h, 0px))" }} role="status" aria-live="polite">
          <div className={compact ? "px-3 pb-2" : "mx-auto max-w-[1180px] px-8 pb-3"}>
            <div className="flex items-center justify-between gap-3 rounded-[9px] border border-primary/40 bg-background px-3 py-2 text-[13px] shadow-[0_8px_24px_rgba(15,30,60,0.14)]">
              <span>Moving <b className="text-primary">{moving.name}</b>: tap a highlighted spot.</span>
              <SmallButton variant="outline" onClick={() => setMoving(null)}>Cancel</SmallButton>
            </div>
          </div>
        </div>
      )}
      {/* The Move Tray: pinned to the bottom of the window; it leaves its own height of room under the roster. */}
      {adding && canEdit && d && (
        <MoveTray leagueId={leagueId} dayKey={key} adding={adding} roster={{ count: rosterMeta.count, max: rosterMeta.max }} picked={dropPick} compact={compact}
          onClearPick={() => setDropPick(null)} onDone={() => { setDropPick(null); onAddDone?.(); }} onCancel={() => { setDropPick(null); onAddCancel?.(); }} />
      )}
    </>
  );
  const body = (
    <>
      {/* Team Page Views: on desktop the period control replaces the Stat Range dropdown; the period's
          dates sit at the right of the row. The phone keeps its row below.
          */}
      {/* Team Page Tabs: the view's name with the lineup actions and the trade button at the
          top, then the period as text tabs. The date stepper shows on a one-day period, or once the page is on a day
          other than today, so a span reads its dates instead.
          */}
      {!compact && (
        <>
          <TeamHead title={tv.view.label} trade={tradeAction}
            lineup={d && !logView && canEdit && !weekLocked && !offseason ? {
              optimize: optimizeOffer ? () => setOptimizing(true) : undefined,
              startActive: () => { void startActive(); },
              autoStart: d.autoStart ? { on: !!d.autoStart.on, busy: autoBusy, set: (on) => { void toggleAutoStart(on); } } : undefined,
            } : null} />
          {!offPeriodsHidden && <TeamPeriodRow state={tv} dates={deskDates} live={live && tv.period.range.kind === "stats" ? <LiveBadge /> : null} pastIntent={pastIntent}
            stepper={isOneDay(tv.period.range) || date !== todayIso() ? <><DeskStepper label={fmtDay(date)} onPrev={() => onDate(shiftDay(date, -1))} onNext={() => onDate(shiftDay(date, 1))} {...stepIntents} />
              {date !== todayIso() && <button type="button" data-no-touch-target="" onClick={() => onDate(todayIso())} className="h-9 shrink-0 rounded-md border border-border px-2.5 text-[12px] font-semibold">Today</button>}</> : null} />}
        </>
      )}
      {compact && <div className={`flex flex-wrap items-center gap-2 ${compact ? "px-4 pb-1 pt-2" : "px-6 pb-1 pt-3"}`}>
        {/* The date, Today (only off today) and the range stay on one line on the phone. */}
        <div className={compact ? "flex w-full min-w-0 flex-nowrap items-center gap-1.5" : "contents"}>
        {compact ? <Stepper dense label={fmtDay(date)} onPrev={() => onDate(shiftDay(date, -1))} onNext={() => onDate(shiftDay(date, 1))} {...stepIntents} /> : <DeskStepper label={fmtDay(date)} onPrev={() => onDate(shiftDay(date, -1))} onNext={() => onDate(shiftDay(date, 1))} {...stepIntents} />}
        {date !== todayIso() && <button type="button" data-no-touch-target="" onClick={() => onDate(todayIso())} className="h-9 shrink-0 rounded-md border border-border px-2.5 text-[12px] font-semibold">Today</button>}
        {/* Phone: the one dropdown holds the Stats spans and Frank's projected periods. */}
        <select value={span} onChange={(e) => setSpan(e.target.value)} aria-label="Stat Range" className="h-9 shrink-0 rounded-md border border-border bg-background px-2 text-[12px] font-semibold">
          {phoneRangeGroups(date === todayIso()).map((g) => <optgroup key={g.label} label={g.label}>{g.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>)}
        </select>
        </div>
        {live && <LiveBadge />}
        {phoneCover && <span className="basis-full text-[11px] text-muted-foreground">{phoneCover}</span>}
      </div>}
      {offState ? <OffseasonStateView state={offState} go={offGo} tag={OFFSEASON_TAG} padY={offPeriodsHidden ? 44 : 72} /> : <>
      {noticesTop}
      {/* Day totals at the top of the page: the day's accumulated line before the lineup. */}
      {d && all.length > 0 && compact && !offStrip && <DayTotals totals={noLines ? null : d.totals} hitCats={hitCats} pitCats={pitCats} compact dense={dense} projected={!!d.projected} phone={{ H: hitBox, P: pitBox }} points={pointsFmt} />}
      {/* Desktop (Team Page Views): the strip follows the view's period on the tables' grid, then one line says what the
          cells are. With no fresh Frank run, one plain line stands in for the strip and the numbers. */}
      {d && logView && (
        <div className="px-6 pt-2.5">
          <LogSideToggle value={logWhich} onChange={setLogWhich} className="w-[340px] max-w-full" />
          <div className="pt-2 text-[12px] leading-normal text-muted-foreground">{tv.view.note(tv.period, { regular: !!d.regular, logSource: log?.source, logOut: logWhich === "out" })}</div>
        </div>
      )}
      {d && all.length > 0 && !compact && !logView && (projOff || !offStrip) && (projOff
        ? <div role="status" className="px-6 pt-3.5 text-[12px] text-muted-foreground">{PROJ_UNAVAILABLE}</div>
        : <>
          <DayTotals totals={d.totals} hitCats={hitCats} pitCats={pitCats} compact={false} grid={grid} lead={deskLead} projected={tv.view.projected} place={stripPlace} points={ptsCol === 1 && !cellCols.H} />
          <div className="px-6 pt-1.5 text-[12px] text-muted-foreground">{tv.view.note(tv.period, { regular: !!d.regular, meta: cellView?.meta })}</div>
        </>)}
      {noticesMid}
      {d && log && !shownLog && <div role="status" className="mx-6 mt-3 rounded-md border border-border bg-muted/40 px-3 py-2 text-[12px]">{LOG_OUT_PENDING}</div>}
      {d && log && shownLog && (
        <>
          <TeamLogTable title="Hitters" rows={shownLog.hitters} totals={shownLog.totals.hitters} cats={hitCats} lead={["HAB"]} points={ptsCol === 1} stats={logStats} out={logWhich === "out"}
            nameColW={logNameW} from={log.from} totalNote={`${shownLog.hitters.length} players, every day of ${logPeriodPhrase(tv.period)}`} />
          <TeamLogTable title="Pitchers" rows={shownLog.pitchers} totals={shownLog.totals.pitchers} cats={pitCats} lead={["IP"]} points={ptsCol === 1} stats={logStats} out={logWhich === "out"}
            nameColW={logNameW} from={log.from} totalNote={`${shownLog.pitchers.length} players, every day of ${logPeriodPhrase(tv.period)}`} />
        </>
      )}
      {d && !logView && (
        <>
          {/* Usability plan piece 3: phone rows are two lines; desktop keeps the table. The Cleaner Layout lets
              a stat line too wide for the phone scroll sideways under a pinned name.
              */}
          {compact ? (
            <>
              <PhoneDayTable title="Hitters" rows={slotRows(d.hitters, hitKeys, slots, reserveOpen, active, custom, !!d.lineupHidden)} cats={hitCats} totals={noLines ? null : d.totals?.hitters} slots={slots} box={hitBox} showPlayed={span === "1"} noTotal={offseason} onStartActive={canEdit && !weekLocked ? startActive : undefined} onOptimize={optimizeOffer ? () => setOptimizing(true) : undefined} {...tableProps} offseason={offseason} seasonValue={d.seasonValue ?? null} totalInfo={totalInfo} />
              <PhoneDayTable title="Pitchers" rows={slotRows(d.pitchers, pitKeys, slots, reserveOpen, active, custom, !!d.lineupHidden)} cats={pitCats} totals={noLines ? null : d.totals?.pitchers} slots={slots} box={pitBox} showPlayed={span === "1"} noTotal={offseason} {...tableProps} offseason={offseason} seasonValue={d.seasonValue ?? null} totalInfo={totalInfo} />
            </>
          ) : (
            <>
              <DayTable title="Hitters" rows={slotRows(d.hitters, hitKeys, slots, reserveOpen, active, custom, !!d.lineupHidden)} cats={hitCats} totals={d.totals?.hitters} headNote={gamesLine} {...tableProps} trade={dropFor ? undefined : trade} {...deskTable} lead={deskLead.H} headLine={tv.view.headLine?.("H", cellView?.meta) ?? null} cells={cellCols.H} cellTotal={tv.view.cells?.total ? cellView?.totals?.hitters ?? null : null} totalInfo={totalInfo} />
              <DayTable title="Pitchers" rows={slotRows(d.pitchers, pitKeys, slots, reserveOpen, active, custom, !!d.lineupHidden)} cats={pitCats} totals={d.totals?.pitchers} {...tableProps} trade={dropFor ? undefined : trade} {...deskTable} lead={deskLead.P} headLine={tv.view.headLine?.("P", cellView?.meta) ?? null} cells={cellCols.P} cellTotal={tv.view.cells?.total ? cellView?.totals?.pitchers ?? null : null} totalInfo={totalInfo} />
            </>
          )}
          {/* Phone Cleaner Layout: no help paragraph under the tables; the chips say what moves. */}
          {canEdit && !compact && <div className="px-6 pt-1 text-[11px] text-muted-foreground">Drag a player by the grip onto a spot, or tap the grip and then the spot. Only eligible spots light up; landing on an occupied spot swaps the two. Drop removes a player. {d.lockHelp ?? "A lock means the game has started; that player stays put until tomorrow."}{rosterMeta.movesOpen ? ` Roster: ${rosterMeta.count} of ${rosterMeta.max}. Add free agents from the Players tab.` : ""}</div>}
          {dropSheet}
        </>
      )}
      </>}
      {overlays}
    </>
  );
  if (compact && Hosted) {
    const hitRows = d ? slotRows(d.hitters, hitKeys, slots, reserveOpen, active, custom, !!d.lineupHidden) : [];
    const pitRows = d ? slotRows(d.pitchers, pitKeys, slots, reserveOpen, active, custom, !!d.lineupHidden) : [];
    return (
      <Hosted m={{
        d, leagueId, date, dayLabel: fmtDay(date), isToday: date === todayIso(), onDate, toToday: () => onDate(todayIso()),
        prevDay: () => onDate(shiftDay(date, -1)), nextDay: () => onDate(shiftDay(date, 1)), stepIntents,
        span, setSpan, rangeGroups: phoneRangeGroups(date === todayIso()), live, cover: phoneCover, coverDates: phoneCoverParts?.dates ?? null,
        noticesTop: <>{noticesBefore}{groupsEl}</>, capLine: d?.capLine && !logView ? String(d.capLine) : null, noticesMid: <>{noticesMid}{dropSheet}</>,
        offseason, autoStart: autoStartOffer && !offseason ? { on: autoStartOnNow, busy: autoBusy, set: (on: boolean) => { void toggleAutoStart(on); } } : null,
        seasonValue: d?.seasonValue ?? null, values: { choice: valuesChoice, set: setValuesChoice }, read: { view: valueView, set: setValueView },
        totals: { show: !!d && all.length > 0 && !offStrip, noLines, H: hitBox, P: pitBox },
        tables: d && !logView ? {
          hitters: { rows: hitRows, box: hitBox, totals: noLines ? null : d.totals?.hitters },
          pitchers: { rows: pitRows, box: pitBox, totals: noLines ? null : d.totals?.pitchers },
          slots, canEdit, moving, onPick: setMoving, onMove, onDrop: tableProps.onDrop, dropFor, nextDay, effectiveOn, custom, columns, leagueId,
          showPlayed: span === "1", noTotal: offseason, offseason, seasonValue: d.seasonValue ?? null,
          onStartActive: canEdit && !weekLocked ? startActive : undefined, onOptimize: optimizeOffer ? () => setOptimizing(true) : undefined, totalInfo,
        } : null,
        overlays,
      }} />
    );
  }
  if (compact) return body;
  // Desktop: the views sidebar runs down the left of everything the day view draws.
  return (
    <div className="flex">
      <TeamViewSidebar active={tv.view.key} onChange={tv.setView} hidden={hiddenViews(noLog, keeperValue)} needWidth={keeperView ? undefined : grid.minWidth + 48} />
      {/* Keeper Value: its own table in place of the day view. */}
      <div className="min-w-0 flex-1">{keeperView ? <KeeperValueView leagueId={leagueId} franchiseId={franchiseId ?? null} /> : body}</div>
    </div>
  );
}
