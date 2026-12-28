import { siteName } from "../../../../../league-site/identity";
/**
 * The desktop Players tab for dynasty and Playoff Draft leagues: the approved "A.
 *
 * Views fill the filters; the toolbar shows every filter as a labeled button; the applied line lists what is
 * set as removable pills with the live count. The table fits 1280px without a sideways scroll: fixed columns
 * are sized, stat columns narrow, and the name column takes the rest, never wrapping or truncating.
 *
 * Tablet widths: the desktop board shows from 768px, so the toolbar rows wrap instead of
 * running off the card, with Find any player and the Stats | Schedule | Trends view and Columns keeping to the
 * right; the name column narrows to its longest name; and a board still wider than the card scrolls sideways under
 * a frozen star and name column, with a fade on the right edge while there is more to see.
 *
 * Data: GET /api/hosted/leagues/:id/fun/available, one page at a time. Every
 * filter, the sort and the page go to the server as query params (boardParams); it answers fifty rows, the
 * match count (total) and each level's size (poolCounts). The last page stays on screen, dimmed, while the
 * next loads, and the page after the current one is fetched ahead. The More Filters "Show N players" count
 * is a countOnly request. Ranges, games in the next seven days and the schedule grid light up when the
 * response lists their capability (capabilities: range:l30, range:l14, range:l7, proj, g7, schedule; per-player
 * g7; teamSched7 by club, for the clubs on the page; window7).
 *
 * A synced league's Players tab is this board with a `source` (./boardSource.ts): its
 * own read with the same params and page shape, its own Views and Show choices, and its row action ("Add on Yahoo")
 * in place of the watch star and the hosted Add. A page that ranks a list carries `listCol` (the list's value column,
 * in the Value group), `proLocked` (the one-line Pro row in place of the table) and `empty` (an EmptyState). Without a
 * source none of that is sent or drawn, so the hosted board is unchanged. League look Round 2: a source can
 * also arrange the Stats lens's columns, which is every piece boardSource.ts lists; each stays off without one.
 *
 "the different views on your roster page (statcast/z-score/etc) would be very
 * helpful on the waiver wire as well"): a season league's board (`views`) carries My Team's views sidebar, with My
 * Team's views in its order (teamViews.ts PLAYERS_VIEWS). Stats is this board exactly as it was. Every other view keeps
 * the toolbar, the star and Add, Rank and $ (and Status where it shows), and draws My Team's cells for the page on show
 * in place of the Stats lens (playersViewColumns.tsx, from GET /fun/available-view), over My Team's period tabs. The
 * board still sorts and pages on the server; a view's own columns do not sort. A synced league's board has no views.
 */
import { fmtAge } from "@shared/baseball/playerAge";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { textMeasurer } from "@/lib/textWidth";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { BOARD_CELL, BOARD_GROUP_LABEL, BOARD_GROUP_TH, BOARD_HEAD_INK, BOARD_HEAD_ROW, BOARD_HEAD_SORTED_INK, BOARD_HEAD_TH, BOARD_ROW, BOARD_SORTED_BG, BOARD_TABLE } from "./boardTableStyle";
import { useToast } from "@/hooks/use-toast";
import { TeamBadge } from "@/components/ui/team-badge";
import { PlayerName } from "./PlayerCard";
import { InjuryTagBadge } from "./InjuryTagBadge";
import { ProspectMarks } from "./ProspectMarks";
import { BoardSkeleton } from "./Skeletons";
import { pageSlice, pageLinks, PAGE_SIZE } from "./pager";
import { useDebounced } from "./useDebounced";
import { useScrollEdges } from "@/hooks/use-scroll-edges";
import { catLabel } from "./rosterRow";
import { boardStatColumns, gutterLabel } from "./playersColumns";
import { useLeagueScoring } from "./leagueScoring";
import { STAT_BY_KEY } from "@shared/hosted/statCatalog";
import { usePlayerAdds } from "./usePlayerAdds";
import { posList, fmtInt, fmtPts, fmtStat, fmtMoney, fmtTime, fmtWhenEt, etToday, shiftDay, UP, DOWN, FOCUS, LoadError, EmptyState } from "./AppShell";
import { CardHead, ProNote } from "./DesktopShell";
import { FRAME_CARD, Segmented, useLeagueFrame } from "./leagueFrame";
import { evenStatWidth } from "./leagueStats";
import { FRAME_TABLE_HEAD, FrameCountRow, FramePager, GameLine } from "./playersFrame";
import { sourceViewFilters, type BoardCol, type BoardContext, type BoardSource } from "./boardSource";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ButtonGroup, FilterMenu, ViewsRow, FindPlayer, AppliedLine } from "./PlayersToolbar";
import { MoreFiltersPopover } from "./MoreFiltersPopover";
import { ColumnsMenu } from "./ColumnsMenu";
import {
  defaultFilters, viewsFor, activeView, pillsFor, clearAll, nextSort, VALUE_READ_SORTS, readDefaultSort, sortForRead, modeValue, per600Shown, shownMode, statModeLabel, isRateStat, boardParams, filterKey, searchSort,
  readSavedViews, writeSavedViews, upsertView, readColumnPrefs, writeColumnPrefs, windowLabel, dayHead,
  HIT_POS, PIT_POS, SHOW_ITEMS, LEVEL_ITEMS, RANGE_ITEMS, rangeLabel, type Filters, type ColumnPrefs, type SavedView, type Level, type Show, type Range,
} from "./playersFilters";
import type { AddViaTeam } from "./AddFromTeam";
import { AddPlus } from "./rowMoveMarks";
import { WAIVERS_SET_LINE } from "@shared/hosted/commishOverrides";
import { boardStatus, waiversClearDay } from "@shared/hosted/waivers";
import { VALUE_VIEWS, VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";
import { boardValueRead, seasonValueRead } from "@shared/baseball/seasonValueRead";
import { SeasonValuePicker, useSeasonValueView } from "./SeasonValuePicker";
import { PLAYER_COST_HEAD } from "@shared/hosted/keeperCost";
import { PICKUP_SURPLUS_TIP } from "@shared/hosted/keeperOutlook";
import { addsThisPeriodLabel } from "@shared/hosted/rules";
import type { BoardPool } from "./AvailablePlayers";
import { TeamPeriodRow, STRIP_CARD_STYLE, useTeamView } from "./TeamViewBar";
import { TeamViewSidebar } from "./TeamViewSidebar";
import { viewBarGroups, periodRangeText, statcastShowsPct, PLAYERS_VIEWS, PLAYERS_VIEW_SCOPE, PROJ_UNAVAILABLE } from "./teamViews";
import { framedPeriods } from "./teamViewFrame";
import { drawsViewColumns, playersViewColumns, playersViewQuery, VIEW_GROUP } from "./playersViewColumns";
import { fmtIsoWeekday } from "@shared/hosted/etTime";
import { milbVal } from "./milbLine";
import { usePlayersWatch } from "./usePlayersWatch";

type BoardMode = "stats" | "schedule" | "trends";

/** A held player's status text: "Waivers · Sun", the day he clears. */
const waiversText = (p: any): string => `Waivers · ${waiversClearDay(p.waiversUntil)}`;

// Column widths (px). Stat columns are narrow; the name column takes what is left, never less than its longest name.
const W = { gutterAdd: 96, gutterStar: 44, gutterPlus: 60, next: 80, g7: 46, gp: 44, rank: 52, overall: 60, dollars: 52, rate: 56, net: 52, rost: 52, addsDrops: 64, day: 70, games: 58 };
/** The Status column grows to its longest team name up to this width; longer names wrap. */
const STATUS_MAX_W = 124;
/** The narrowest the name column goes, so the Hitter heading over a page of short names still reads as a column. */
const NAME_MIN_W = 150;
/** The sorts a view keeps (its own columns do not sort): Rank, Overall and $ on any read, points, Status, the name and the star. */
const VIEW_SORTS = new Set([...Object.values(VALUE_READ_SORTS).flatMap((s) => [s.rank, s.overall, s.dollars]), "points", "status", "player", "watch"]);
/** The views sidebar's groups on the Players tab: My Team's, less the roster's own views. */
const PLAYERS_VIEW_GROUPS = viewBarGroups(PLAYERS_VIEWS);
// A rate to three places (AVG, BAA) is 50, a percentage (K% 25.3%) 54, a rate to two (ERA, BB/9) 48, a count 42.
const catW = (c: string) => { const f = STAT_BY_KEY.get(c)?.format; return f === "rate3" ? 50 : f === "pct" ? 54 : f === "rate2" ? 48 : c === "PTS" ? 56 : 42; };

type Col = BoardCol;
/** A source's row that is the reader's own. The frozen cells keep their solid background under it. */
const TINT = "[&>td]:bg-[linear-gradient(hsl(var(--primary)/0.08),hsl(var(--primary)/0.08))]";

function Pager({ page, pages, start, end, total, onPage }: { page: number; pages: number; start: number; end: number; total: number; onPage: (n: number) => void }) {
  if (total === 0) return null;
  const btn = `inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-border px-1.5 text-[12px] font-semibold tabular-nums disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] py-2.5 text-[12px]">
      <span className="tabular-nums text-muted-foreground">{start + 1} to {end} of {total.toLocaleString()}</span>
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-1">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page" className={btn}><ChevronLeft className="h-3.5 w-3.5" /></button>
          {pageLinks(page, pages).map((n, i) => n == null
            ? <span key={`gap${i}`} className="px-1 text-muted-foreground" aria-hidden>·</span>
            : <button key={n} type="button" onClick={() => onPage(n)} aria-current={n === page ? "page" : undefined} className={`${btn} ${n === page ? "border-secondary bg-secondary text-secondary-foreground" : ""}`}>{n}</button>)}
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Next page" className={btn}><ChevronRight className="h-3.5 w-3.5" /></button>
        </nav>
      )}
    </div>
  );
}

export function PlayersDesktop({ leagueId, initialPool, onAddViaTeam, source, views: teamViews = false, offseason = false }: { leagueId: string; initialPool?: BoardPool | null; onAddViaTeam?: (a: AddViaTeam) => void; source?: BoardSource;
  /** A season league's board: My Team's views down the left. Never with a source. */ views?: boolean;
  /** Offseason Mode: a view opens on its full season, as on My Team. */ offseason?: boolean }) {
  const [filters, setFilters] = useState<Filters>(() => (source ? sourceViewFilters(source, source.initialView, "H") : { ...defaultFilters("H"), level: (initialPool ?? "mlb") as Level }));
  useEffect(() => { if (initialPool) setFilters((f) => ({ ...f, level: initialPool as Level })); }, [initialPool]);
  const [q, setQ] = useState("");
  const qd = useDebounced(q.trim(), 250);
  const searching = qd.length > 0;
  const [mode, setMode] = useState<BoardMode>("stats");
  const colDefaults = source?.columnDefaults;
  const [cols, setColsState] = useState<ColumnPrefs>(() => readColumnPrefs(leagueId, false, colDefaults));
  const setCols = (c: ColumnPrefs) => { setColsState(c); writeColumnPrefs(leagueId, c); };
  const [saved, setSaved] = useState<SavedView[]>(() => readSavedViews(leagueId));
  const { toast } = useToast();
  const slot = filters.slot;
  const pitcher = slot === "P";
  // The views: My Team's choice of view and period, kept per league apart from My Team's.
  const viewsOn = teamViews && !source;
  const viewDay = etToday();
  const navy = useLeagueFrame() === "navy";
  const tv = useTeamView(leagueId, viewDay, true, offseason, undefined, PLAYERS_VIEW_SCOPE, navy && !source ? framedPeriods : undefined);
  const viewOn = viewsOn && drawsViewColumns(tv.view);
  // A view draws no stat columns, so a sort on one gives way to the board's own order while it is on.
  const shownSort = filters.sort && (!viewOn || VIEW_SORTS.has(filters.sort.key)) ? filters.sort : null;

  // Server-side pages: the filters, sort, stat mode and page are the request; a search sends only its text.
  const [pageNo, setPageNo] = useState(1);
  const base = source ? source.url : `/api/hosted/leagues/${leagueId}/fun/available?`;
  const statModeWanted = cols.mode;
  // Value's Gross, Rate or Net, kept per league. A synced
  // board has it too: its read sends all three on every row.
  const [valueView, setValueView] = useSeasonValueView(leagueId, "players");
  const pickRead: ValueView = valueView;
  const pageKey = `${filterKey(filters)}|${qd}|${statModeWanted}|${pickRead}`;
  useEffect(() => { setPageNo(1); }, [pageKey]);
  const reqFilters = shownSort ? filters : { ...filters, sort: readDefaultSort(pickRead) };
  const urlFor = (n: number) => base + boardParams(reqFilters, { page: n, pageSize: PAGE_SIZE, mode: statModeWanted, q: qd });
  const url = urlFor(pageNo);
  const av = useQuery<any>({ queryKey: [url], placeholderData: keepPreviousData });
  const data = av.data;
  // Points leagues show fantasy points (the league's own weights) by default over $ Earned. The
  // format arrives with the first page, so the saved choice is re-read once it is known.
  const leagueFormat: string | null = data?.format ?? null;
  const pointsLeague = leagueFormat === "points";
  useEffect(() => { if (leagueFormat) setColsState(readColumnPrefs(leagueId, leagueFormat === "points", colDefaults)); }, [leagueId, leagueFormat, colDefaults]);
  const dynasty = data ? data.kind === "dynasty" : true;
  const caps = useMemo(() => new Set<string>(Array.isArray(data?.capabilities) ? data.capabilities : []), [data?.capabilities]);
  const win7 = windowLabel(data?.window7);
  const stale = av.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity";
  const total: number = Number(data?.total ?? 0);
  // Fetch the next page ahead so paging forward feels instant.
  const qc = useQueryClient();
  useEffect(() => {
    if (!data || av.isPlaceholderData || pageNo * PAGE_SIZE >= total) return;
    void qc.prefetchQuery({ queryKey: [urlFor(pageNo + 1)], staleTime: 60_000 });
  }, [url, data, av.isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps

  const hosted = !source;
  // The league page's Players tab wears the navy frame; every other home of this board draws as before.
  const framed = navy && hosted;
  const { watched, flipWatch } = usePlayersWatch({ leagueId, hosted, base, serverUses: filters.show === "watch" || filters.sort?.key === "watch" });

  const raw: any[] = data?.players ?? [];
  const started = !!data?.latestRound;
  const format: "points" | "roto" = data?.format ?? "points";
  const showPost = started && filters.range === "post";
  const playoffLeague = data?.kind === "playoff_draft";
  // Once the playoffs start, a Playoff Draft opens on its playoff stats (ranked and sorted by playoff
  // points); the regular season stays a click away. Only the first time the board loads.
  const postDefaulted = useRef(false);
  useEffect(() => {
    if (postDefaulted.current || !data) return;
    postDefaulted.current = true;
    if (playoffLeague && started && filters.range === "season") setFilters((f) => ({ ...f, range: "post" }));
  }, [data, playoffLeague, started, filters.range]);
  // The value column is fantasy points: in a points league, and in a Playoff Draft only on its playoff stats (its
  // season view keeps $; the board's points there are playoff points).
  const valuePoints = format === "points" && (!playoffLeague || showPost);
  // A points value is Pts, and a Playoff Draft board carries Gross only, so the read is Gross there.
  // A site that prices nobody ranks by the season's stats, and the board has no $ to show.
  const noDollars = !!data?.noDollars;
  const read: ValueView = boardValueRead(pickRead, { points: valuePoints, playoffDraft: playoffLeague, noDollars });
  const level: Level = searching ? "all" : filters.level;
  const minorsView = dynasty && level === "minors";
  // The lead (H/AB, IP or Lvl) and the league's categories, each key once; playoff points sit in the Value group, so
  // they are not repeated among the stats unless the value is dollars.
  const statCols = boardStatColumns(data?.slotCats ?? [], slot, { minors: minorsView, points: showPost && format === "points" && !valuePoints });
  const statKeys: string[] = statCols.stats;
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const per600 = per600Shown(slot, raw);
  const statMode = shownMode(cols.mode, per600);

  const rawStat = (p: any, c: string): number | null => (showPost ? (c === "PTS" ? p.points : p.cats?.[c] ?? null) : p.ytd?.[c] ?? milbVal(p, c));
  const shownStat = (p: any, c: string): number | null => (c === "PTS" ? rawStat(p, c) : modeValue(p, c, rawStat(p, c), statMode));
  /** The next unplayed game: today's if it has not started, else tomorrow's. A Playoff Draft row carries only `next`. */
  const nextGame = (p: any) => {
    if (!p.games) return p.next ?? null;
    const t = p.games.today;
    if (t && !t.live && !t.final) return t;
    if (p.games.tomorrow) return p.games.tomorrow;
    return !t && p.next && p.next.date > etToday() ? p.next : null;
  };
  // A search spans both sides: only a sort they share applies (searchSort); otherwise the server's match order stands.
  const effSort = searching ? searchSort(shownSort) ?? { key: "", dir: 1 as const } : shownSort ?? readDefaultSort(read) ?? { key: "rank", dir: 1 as const };
  const clickSort = (key: string) => setFilters((f) => ({ ...f, sort: nextSort((f.sort && (!viewOn || VIEW_SORTS.has(f.sort.key)) ? f.sort : null) ?? readDefaultSort(read) ?? { key: "rank", dir: 1 }, key, source?.firstDir?.(key, f.slot)) }));
  const pickValueRead = (v: ValueView) => { setFilters((f) => ({ ...f, sort: sortForRead(f.sort, read, v) })); setValueView(v); };

  const pager = pageSlice(total, Number(data?.page ?? pageNo));
  const topRef = useRef<HTMLDivElement | null>(null);
  const goPage = (n: number) => {
    setPageNo(Math.min(Math.max(1, n), pager.pages));
    const el = topRef.current;
    if (el && typeof window !== "undefined") { const y = el.getBoundingClientRect().top + window.scrollY - 96; if (window.scrollY > y) window.scrollTo({ top: Math.max(0, y) }); }
  };
  const visible = raw;

  const adds = usePlayerAdds({ leagueId, data, list: raw, onAddViaTeam, off: !hosted, onPage: framed });
  const { canAdd, limitReason, claimFor, startAdd, waivers, budget, roster } = adds;

  // ── Toolbar actions ──
  const views = source ? source.views(slot) : viewsFor(slot);
  // A source's view is named on its filters, so a sort or a filter keeps the view (its columns and its underline).
  const active = activeView(filters, saved, views) ?? filters.view ?? null;
  // The streaming views leave a player's age out ("remove age from these views").
  const agesOn = cols.age && !(framed && !searching && !viewOn && (active === "streamers" || active === "probables"));
  const boardCtx: BoardContext = { view: searching ? null : filters.view ?? null, board: data, slot, filters, setFilters };
  const switchSlot = (s: "H" | "P") => {
    // A source's view that has the other side too (Best Adds for You) stays on across the switch; one that has not gives way to the first.
    const same = source && active ? source.views(s).find((v) => v.key === active)?.build(s) : null;
    const first = source ? source.views(s)[0].build(s) : defaultFilters(s);
    setFilters((f) => {
      if (same && same.slot === s) return f.hideDraftees ? { ...same, hideDraftees: true } : same;
      return { ...first, show: f.show, level: f.level, range: f.range, team: f.team };
    });
  };
  const saveView = (name: string) => {
    const next = upsertView(saved, { name, filters });
    setSaved(next);
    if (!writeSavedViews(leagueId, next)) toast({ title: "View kept for this visit only", description: "This browser is not saving site data, so the view goes when the page closes." });
  };
  const deleteView = (name: string) => { const next = saved.filter((v) => v.name !== name); setSaved(next); writeSavedViews(leagueId, next); };
  const pills = searching ? [] : pillsFor(filters, { dynasty, windowLabel: win7, statsSeason: data?.statsSeason ?? null, sctx }, source ? sourceViewFilters(source, filters.view, slot) : undefined);
  const clearFilters = (f: Filters) => (source ? { ...sourceViewFilters(source, f.view, f.slot), sort: f.sort } : clearAll(f));
  // More Filters' "Show N players": a countOnly request for the draft (the server has the whole board cached).
  const countUrl = (f: Filters) => base + boardParams(f, { countOnly: true });
  const poolCounts: Record<string, number> | undefined = data?.poolCounts;
  const fieldTeams: string[] = data?.fieldTeams ?? [];
  const leaguePool: { label: string; short: string | null } | null = data?.leaguePool ?? null;
  const seasonYear = data?.statsSeason ?? new Date().getFullYear();
  const rangeText = filters.range === "season" ? `Season ${seasonYear}` : filters.range === "post" ? "Postseason" : (data?.rangeMeta?.label ?? rangeLabel(filters.range));
  const modeText = statModeLabel(statMode);

  // ── Count line ──
  const noun = SHOW_ITEMS.find((s) => s.key === filters.show)?.noun ?? "players";
  // While a new request is out the old list stays on screen, dimmed; its count would describe the wrong list, so the line says so instead.
  const countText = !data ? "" : av.isPlaceholderData ? (searching ? `Searching for "${qd}"` : "Updating the list") : searching ? `${total.toLocaleString()} ${total === 1 ? "player matches" : "players match"} "${qd}"` : `${total.toLocaleString()} ${noun}`;
  // The limit sentence wraps on a narrow card; the adds count and the waiver run stay on one line each.
  const rightSide = (
    <span className="flex items-center gap-2.5">
      {limitReason ? <span className="font-semibold text-destructive">{limitReason}</span>
        : budget && budget.weeklyLimit > 0 ? <span className="whitespace-nowrap">{addsThisPeriodLabel(budget)} <b className="tabular-nums text-foreground">{budget.weekUsed} of {budget.weeklyLimit}</b></span> : null}
      {(limitReason || (budget && budget.weeklyLimit > 0)) && waivers?.nextRunAt && <span className="text-border" aria-hidden>|</span>}
      {waivers?.nextRunAt && <span className="whitespace-nowrap">Waivers run <b className="text-foreground">{fmtWhenEt(waivers.nextRunAt)}</b></span>}
      {/* Open pickups after the run: while the window is open, free agents are a plain add until it closes. */}
      {waivers?.openPickups?.open && waivers.openPickups.closesAt && <><span className="text-border" aria-hidden>|</span><span className="whitespace-nowrap">Open pickups until <b className="text-foreground">{fmtWhenEt(waivers.openPickups.closesAt)}</b></span></>}
    </span>
  );

  // ── Cells ──
  const effDay = waivers?.effectiveOn ? fmtIsoWeekday(waivers.effectiveOn) : fmtIsoWeekday(shiftDay(etToday(), 1));
  const leagueNextDay = waivers?.addEffective === "next_day" || !!waivers?.effectiveOn;
  // Just a plus, green for a free agent and orange for a player on waivers. When the move lands is in the label and the title.
  const addBtn = (p: any) => {
    if (!canAdd || (p.owner && !p.addable)) return null;
    const claim = claimFor(p);
    const label = gutterLabel(claim);
    const tone = claim ? "claim" : "add";
    const waiverNote = `${claim && p.waiversUntil ? ` (on waivers until ${waiversClearDay(p.waiversUntil)})` : claim ? " (on waivers)" : ""}${p.waiversSet ? `. ${WAIVERS_SET_LINE}` : ""}`;
    if (limitReason) return <AddPlus tone="off" title={limitReason} ariaLabel={`${label} ${p.name}: ${limitReason}`} />;
    if (p.locked && !onAddViaTeam) return <AddPlus tone="off" title="Game started: available again tomorrow" ariaLabel={`${label} ${p.name}: game started, available ${effDay}`} />;
    if (p.locked) return <AddPlus tone={tone} onClick={() => startAdd(p)} title={`${p.name}'s game has started: the ${claim ? "claim" : "add"} runs after midnight Eastern, effective ${effDay}${waiverNote}`} ariaLabel={`${label} ${p.name}, effective ${effDay}`} />;
    const nextDay = !claim && leagueNextDay;
    return <AddPlus tone={tone} onClick={() => startAdd(p)} title={claim ? `Claim ${p.name}${waiverNote}` : nextDay ? `Add ${p.name}, effective ${effDay}` : `Add ${p.name}`} ariaLabel={claim ? `Claim ${p.name}` : nextDay ? `Add ${p.name}, effective ${effDay}` : `Add ${p.name}`} />;
  };
  const starBtn = (p: any) => {
    const on = watched.has(p.id);
    return (
      <button type="button" onClick={() => flipWatch(p)} aria-pressed={on} aria-label={on ? `Stop watching ${p.name}` : `Watch ${p.name}`} title={on ? "On your watch list" : "Add to your watch list"}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${FOCUS} ${on ? "text-amber-500" : "text-muted-foreground/50 hover:text-amber-500"}`}>
        <Star className="h-[18px] w-[18px]" fill={on ? "currentColor" : "none"} />
      </button>
    );
  };
  const marks = (p: any) => (
    <>
      {p.injuryTag ? <InjuryTagBadge tag={p.injuryTag} /> : p.onIl && <span className="inline-flex h-4 shrink-0 items-center justify-center rounded bg-destructive px-1 text-[10px] font-bold leading-none text-white" title="On the injured list" aria-label="On the injured list">IL</span>}
      <ProspectMarks p={p} plain={framed} />
    </>
  );
  const out = (p: any) => started && p.alive === false;
  const nameCell = (p: any) => (
    <div className={`flex flex-col ${framed ? "gap-0.5" : "gap-[3px]"}`}>
      <div className={`whitespace-nowrap ${framed ? "text-[13px]" : "text-[14px]"} font-semibold leading-[18px] ${out(p) ? "text-muted-foreground" : "text-primary"}`}>
        {source?.openPlayer
          ? <button type="button" data-no-touch-target="" onClick={() => source.openPlayer!(p.id)} className="text-left hover:underline">{p.name}</button>
          : <PlayerName id={p.id} name={p.name} className="!max-w-none !overflow-visible" />}
        {out(p) && <span className="ml-1.5 rounded border border-border px-1 text-[10px] font-bold text-muted-foreground">Out</span>}
        {searching && p.kind && <span className={`ml-1.5 text-muted-foreground ${framed ? "text-[11px] font-normal" : "rounded border border-border px-1 align-[1px] text-[10px] font-bold"}`}>{p.kind === "P" ? "Pitcher" : "Hitter"}</span>}
      </div>
      <div className="flex items-center gap-1.5 whitespace-nowrap text-[12px] leading-4 text-muted-foreground">
        {p.team && <TeamBadge team={p.team} club={p.club} />}
        <span>{posList(p.positions ?? []).join(", ")}</span>
        {agesOn && p.age != null && <span className={framed ? "-ml-0.5" : "text-muted-foreground/70"}>· Age {fmtAge(p.age)}</span>}
        {source?.nameExtra?.(p, boardCtx)}
        {marks(p)}
      </div>
    </div>
  );
  /** The opponent the way the phone row and the name cell show a club: v or @, then the team pill. */
  const oppLine = (g: any) => (
    <span className="inline-flex items-center gap-[5px] font-semibold text-foreground">
      <span>{g.home ? "v" : "@"}</span>
      {g.opp ? <TeamBadge team={g.opp} /> : <span>TBD</span>}
    </span>
  );
  const nextCell = (p: any) => {
    const g = nextGame(p);
    if (!g) return <span className="text-muted-foreground/60">None</span>;
    const time = g.start ? fmtTime(g.start) : "";
    const day = g.date && g.date !== etToday() ? fmtIsoWeekday(g.date) : "";
    return (
      <div className="flex flex-col gap-0.5 whitespace-nowrap text-[12px] leading-4">
        {oppLine(g)}
        <span className="text-muted-foreground">{[day, time].filter(Boolean).join(" ") || "Scheduled"}</span>
      </div>
    );
  };
  // Find any player looks across hitters and pitchers; a row from the other side has no line under these columns.
  const otherSide = (p: any) => searching && !!p.kind && p.kind !== slot;
  // The view's answer for the page on show (GET /fun/available-view): the players on this side only. The last answer
  // stays on screen while the next page's loads, but only for the same view and period.
  const viewSig = viewOn ? playersViewQuery(tv.view, tv.period) : "";
  const viewGroupLabel = () => tv.view.spanLabel?.(tv.period) ?? tv.period.label;
  const viewIds = viewOn ? visible.filter((p: any) => !otherSide(p)).map((p: any) => String(p.id)) : [];
  const viewUrl = viewOn && viewIds.length ? `/api/hosted/leagues/${leagueId}/fun/available-view?slot=${slot}&ids=${encodeURIComponent(viewIds.join(","))}${viewSig}` : null;
  const vq = useQuery<any>({ queryKey: [viewUrl], enabled: !!viewUrl, placeholderData: (prev: any, prevQuery: any) => (typeof prevQuery?.queryKey[0] === "string" && prevQuery.queryKey[0].endsWith(viewSig) ? prev : undefined) });
  const viewData = viewUrl ? vq.data ?? null : null;
  const viewStale = vq.isPlaceholderData || vq.isFetching;
  const projOff = viewData?.lines != null && viewData.projAvailable === false;
  // The framed Prospects table gives his level a column of its own, so the lead reads his at bats or innings there.
  const minorsLead = (p: any) => (pitcher ? (statText(p, "IP")) : (() => { const h = milbVal(p, "H") ?? p.ytd?.H, ab = p.hasLine ? p.ytd?.AB : p.milb?.stats?.AB ?? p.ytd?.AB; return ab != null ? `${fmtInt(h ?? 0)}/${fmtInt(ab)}` : "-"; })());
  const leadOf = (p: any) => otherSide(p) ? "-" : framed && minorsView ? minorsLead(p) : (!p.hasLine && p.milb?.level ? <span className="font-semibold" title={`${p.milb.level}: ${p.milb.line}`}>{p.milb.level}</span> : pitcher ? (p.ytd?.IP != null ? fmtStat("IP", p.ytd.IP) : "-") : (p.ytd?.AB != null ? `${fmtInt(p.ytd?.H ?? 0)}/${fmtInt(p.ytd.AB)}` : "-/-"));
  const statText = (p: any, c: string) => {
    if (otherSide(p)) return "-";
    // A projected line can be missing entirely (range=proj: ytd, cats and points null); it reads as a dash and sorts last.
    if (c === "PTS") return p.points == null ? "-" : fmtPts(p.points);
    const v = shownStat(p, c);
    if (v == null) return "-";
    if (statMode !== "totals" && !isRateStat(c) && c !== "IP") return statMode === "perGame" ? v.toFixed(2).replace(/^0(?=\.)/, "") : String(Math.round(v));
    return fmtStat(c, v);
  };
  const statusCell = (p: any) => {
    const s = boardStatus(p);
    // Long team names wrap inside a capped column instead of pushing the stats off the table.
    // A salary league prints the owner's salary under his name.
    if (p.owner) return <span className="block whitespace-normal break-words font-semibold leading-4">{s}{p.salary && <span className="block whitespace-nowrap text-[11px] font-normal text-muted-foreground">{PLAYER_COST_HEAD.salary} {p.salary}</span>}</span>;
    // Waiver Dates: a status the commissioner set says so under it.
    const setBy = p.waiversSet ? <span className="block whitespace-normal text-[11px] leading-4">{WAIVERS_SET_LINE}</span> : null;
    if (s === "W") return <span className="whitespace-nowrap text-muted-foreground" title={`On waivers until ${fmtWhenEt(p.waiversUntil)}${p.waiversSet ? `. ${WAIVERS_SET_LINE}.` : ""}`}>{waiversText(p)}{setBy}</span>;
    return <span className="text-muted-foreground" title={p.waiversSet ? `${WAIVERS_SET_LINE}.` : undefined}>FA{setBy}</span>;
  };
  const pickupCell = (p: any) => (p.pickup && !p.owner
    ? <span className="flex flex-col items-end whitespace-nowrap leading-4"><b className={`font-semibold ${p.pickup.tone === "neg" ? "text-destructive" : "text-primary"}`}>{p.pickup.cell}</b><span className="text-[11px] text-muted-foreground">{p.pickup.sub}</span></span>
    : <span className="text-muted-foreground/60">-</span>);
  const showStatus = searching || filters.show === "team" || filters.show === "all" || filters.show === "watch";
  const measure = useMemo(() => textMeasurer(), []);
  // A measure taken before then is redone.
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => { if (live) setFontsTick((t) => t + 1); });
    return () => { live = false; };
  }, []);
  const statusW = useMemo(() => {
    if (!showStatus) return 0;
    let w = measure("Status", "600", 12);
    for (const p of visible) if (p.owner) w = Math.max(w, measure(String(p.owner), "600", 13)); else if (p.waiversUntil) w = Math.max(w, measure(waiversText(p), "400", 13));
    return Math.min(STATUS_MAX_W, Math.max(64, Math.ceil(w) + 16));
  }, [showStatus, visible.map((p: any) => p.owner ?? p.waiversUntil ?? "").join("|"), fontsTick]); // eslint-disable-line react-hooks/exhaustive-deps
  // The name column's least width: the page's longest name or details line. The table only scrolls sideways once the
  // card is narrower than that plus the fixed columns.
  const nameW = useMemo(() => {
    let w = 0;
    for (const p of visible) {
      const meta = 30 + measure(posList(p.positions ?? []).join(", "), "400", 12) + (agesOn && p.age != null ? measure(`· Age ${fmtAge(p.age)}`, "400", 12) + 6 : 0)
        + (p.injuryTag || p.onIl ? 28 : 0) + (p.prospect || p.inMinors ? 22 : 0) + (source?.nameExtraText ? measure(source.nameExtraText(p, boardCtx), "400", 12) + 6 : 0);
      w = Math.max(w, measure(String(p.name ?? ""), "600", 14) + (out(p) ? 40 : 0) + (searching && p.kind ? 60 : 0), meta);
    }
    return Math.max(NAME_MIN_W, Math.ceil(w) + 16);
  }, [visible.map((p: any) => [p.id, p.name, (p.positions ?? []).join(","), p.age, !!(p.injuryTag || p.onIl), !!(p.prospect || p.inMinors), out(p), p.kind, source?.nameExtraText?.(p, boardCtx)].join(":")).join("|"), agesOn, searching, fontsTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Columns for the chosen view ──
  const g7Tip = win7 ? `Games ${win7}` : "Games in the next seven days";
  // A source's ranked list (Best Adds for You, Streamers, Bat Streamers): its number leads the Value group.
  const listCol: { label: string; tip?: string; note?: string; starts?: boolean } | null = data?.listCol ?? null;
  // Probable Pitchers: on when the view, its sort or the 2+ starts toggle is, on a pitcher board that serves probables
  // (and on a source's list that leads with starts, Streamers).
  const probView = pitcher && !searching && caps.has("probables") && (active === "probables" || !!listCol?.starts || effSort.key === "gs7" || effSort.key === "nextStart" || filters.startsMin > 0);
  const through: string | null = data?.probablesThrough ?? null;
  const winTo: string | null = data?.window7?.to ?? null;
  const probTip = `Announced probable starts ${win7 ?? "in the next seven days"}. ${!through ? "No probable starters are named for this week yet; clubs name them about five days ahead." : winTo && through < winTo ? `Clubs name probable starters about five days ahead, so starts after ${dayHead(through)} are not known yet.` : ""}`.trim();
  const nextStartCell = (p: any) => {
    const st = Array.isArray(p.starts7) ? p.starts7[0] : null;
    if (!st) return <span className="text-muted-foreground/60">None</span>;
    return (
      <div className="flex flex-col gap-0.5 whitespace-nowrap text-[12px] leading-4">
        {oppLine(st)}
        <span className="text-muted-foreground">{st.date === etToday() ? "Today" : dayHead(st.date)}</span>
      </div>
    );
  };
  const startsCell = (p: any) => {
    const list: any[] = Array.isArray(p.starts7) ? p.starts7 : [];
    return (
      <div className="flex flex-col items-end gap-0.5 whitespace-nowrap text-[12px] leading-4">
        <span className={`text-[13.5px] font-semibold ${list.length >= 2 ? "text-foreground" : list.length ? "text-foreground/80" : "text-muted-foreground/60"}`}>{list.length}</span>
        {list.length > 0 && <span className="text-muted-foreground">{list.map((x) => fmtIsoWeekday(x.date)).join(", ")}</span>}
      </div>
    );
  };
  const hasG7 = caps.has("g7");
  const numText = (v: number | null | undefined, f = (x: number) => String(x)) => (v == null ? "-" : f(v));
  const pointsCol: Col = { key: "points", group: "value", label: "Pts", w: 60, sortKey: "points", bold: true, tip: "Fantasy points under this league's scoring", cell: (p) => (p.points != null ? fmtPts(p.points) : "-") };
  // Rank and $ read the value in view (Gross, Rate or Net) and sort on it.
  const readSorts = VALUE_READ_SORTS[read];
  const rankCol: Col = { key: "rank", group: "value", label: "Rank", w: W.rank, sortKey: readSorts.rank, ...(read !== "gross" ? { tip: `Rank by ${VALUE_VIEW_COPY[read].label}` } : {}), cell: (p) => numText(seasonValueRead(p, read).rank) };
  // Overall: his rank among hitters and pitchers together on the same read.
  const overallCol: Col = { key: "overall", group: "value", label: "Overall", w: W.overall, sortKey: readSorts.overall, tip: noDollars ? "Rank among hitters and pitchers together by season stats" : `Rank among hitters and pitchers together by ${VALUE_VIEW_COPY[read].label} dollars`, cell: (p) => numText(seasonValueRead(p, read).overall) };
  const dollarsCol: Col = { key: "dollars", group: "value", label: "$", w: W.dollars, sortKey: readSorts.dollars, bold: true, tip: `${VALUE_VIEW_COPY[read].label}. ${VALUE_VIEW_COPY[read].note}`, cell: (p) => { const d = seasonValueRead(p, read).dollars; return d != null ? fmtMoney(Math.round(d)) : "-"; } };
  /** The value beside Rank: points in a points league, $ where players are priced. */
  const valueCols: Col[] = valuePoints ? [pointsCol] : noDollars ? [] : [dollarsCol];
  /** The Columns menu leaves out what a board with no $ cannot show. */
  const unpriced = noDollars ? (["dollars", "rate", "net"] as const) : [];
  const lvlCol: Col = { key: "lvl", group: "opp", label: "Lvl", w: 48, sortKey: null, left: true, cell: (p) => p.milb?.level ? <span title={`${p.milb.level}: ${p.milb.line}`}>{p.milb.level}</span> : p.hasLine ? "MLB" : "-" };
  // Framed, a starter's announced starts sit in one column: how many, then each with its day and opponent.
  const startsList = (p: any) => {
    const list: any[] = Array.isArray(p.starts7) ? p.starts7 : [];
    if (!list.length) return <span className="text-muted-foreground/60">None</span>;
    return <span className="flex items-center gap-3"><b className="font-semibold">{list.length}</b><span className="flex flex-col gap-0.5 text-[12px] leading-4">{list.map((x, i) => <GameLine key={i} home={x.home} opp={x.opp} day={x.date === etToday() ? "Today" : dayHead(x.date)} />)}</span></span>;
  };
  let columns: Col[] = [];
  if (mode === "stats" && framed && minorsView) columns.push(lvlCol);
  if (mode === "stats" && probView && framed) {
    columns.push({ key: "gs7", group: "opp", label: "Starts This Week", w: 146, sortKey: "gs7", left: true, tip: probTip, cell: startsList });
  } else if (mode === "stats" && probView) {
    // Probable Pitchers: the next announced start and this week's starts lead, then the stats.
    columns.push({ key: "nextStart", group: "opp", label: "Next Start", w: 86, sortKey: "nextStart", left: true, cell: nextStartCell });
    columns.push({ key: "gs7", group: "opp", label: "Starts This Week", w: 118, sortKey: "gs7", tip: probTip, cell: startsCell });
  }
  if (mode === "stats") {
    if (cols.next && !probView) columns.push({ key: "next", group: "opp", label: "Next Game", w: W.next, sortKey: "next", left: true, cell: nextCell });
    if (cols.g7 && hasG7 && !probView && !(framed && minorsView)) columns.push({ key: "g7", group: "opp", label: "G 7d", w: W.g7, sortKey: "g7", tip: g7Tip, bold: !framed, cell: (p) => numText(p.g7) });
    if (cols.gp) columns.push({ key: "G", group: "opp", label: "GP", w: W.gp, sortKey: "G", cell: (p) => numText(p.ytd?.G) });
    if (listCol) columns.push({ key: "list", group: "value", label: listCol.label, w: Math.max(52, Math.ceil(measure(listCol.label, "600", 12)) + 16), sortKey: "list", bold: true, ...(listCol.tip ? { tip: listCol.tip } : {}), cell: (p) => numText(p.listValue) });
    if (cols.rank) columns.push({ ...rankCol, ...(playoffLeague && showPost ? { tip: "Rank by playoff points" } : {}) });
    if (cols.overall && !valuePoints && !playoffLeague && !(framed && minorsView)) columns.push(overallCol);
    if (valuePoints && (cols.points || playoffLeague)) columns.push(pointsCol);
    if (!noDollars && (playoffLeague ? !valuePoints : cols.dollars)) columns.push(dollarsCol);
    if (cols.rate && !noDollars && read !== "rate") columns.push({ key: "rate", group: "value", label: VALUE_VIEW_COPY.rate.head, w: W.rate, sortKey: "rate", tip: VALUE_VIEW_COPY.rate.note, cell: (p) => (p.rate != null ? fmtMoney(Math.round(p.rate)) : "-") });
    if (cols.net && !noDollars && read !== "net") columns.push({ key: "net", group: "value", label: VALUE_VIEW_COPY.net.head, w: W.net, sortKey: "net", tip: VALUE_VIEW_COPY.net.note, cell: (p) => (p.net != null ? fmtMoney(Math.round(p.net)) : "-") });
    // Keeper and Dynasty Values, Phase 2: a free agent's Proj $ against what his pickup signs for, in a salary league.
    if (data?.pickupHead) columns.push({ key: "pickup", group: "value", label: data.pickupHead, w: Math.max(84, Math.ceil(measure(String(data.pickupHead), "600", 12)) + 16), sortKey: null, tip: PICKUP_SURPLUS_TIP, cell: pickupCell });
    if (cols.rost) columns.push({ key: "own", group: "owned", label: "Rost", w: W.rost, sortKey: "own", cell: (p) => (p.rosteredPct != null ? `${p.rosteredPct}%` : "-") });
    if (cols.addsDrops) columns.push({ key: "adds", group: "owned", label: "+/- Wk", w: W.addsDrops, sortKey: "adds", tip: `Adds and drops this week across leagues on ${siteName()}`, cell: (p) => `+${p.addsWeek ?? 0}/-${p.dropsWeek ?? 0}` });
    if (showStatus) columns.push({ key: "status", group: "owned", label: "Status", w: statusW, sortKey: "status", left: true, cell: statusCell });
    // Framed: every stat column one width, sized to the widest header or value on the page.
    const evenW = framed ? evenStatWidth(statKeys.map((c) => (c === "PTS" ? "Pts" : catLabel(c, sctx))), visible.map((p: any) => statKeys.map((c) => statText(p, c))), { px: 12.5, headPx: 11.5, pad: 13, min: 44, measure }) : 0;
    const lead = framed && minorsView ? boardStatColumns([], slot).lead : statCols.lead;
    columns.push({ key: lead.key, group: "stats", label: lead.label, w: framed ? (pitcher ? 52 : 66) : pitcher || minorsView ? 50 : 64, sortKey: lead.sortKey, ctx: true, cell: leadOf });
    for (const c of statKeys) {
      const label = c === "PTS" ? "Pts" : catLabel(c, sctx);
      // A league's own category can carry a long name; its column fits it (the sort arrow and padding included).
      const w = sctx?.custom.has(c) ? Math.max(catW(c), Math.ceil(measure(label, "600", 12)) + 22) : catW(c);
      columns.push({ key: c, group: "stats", label, w: framed ? evenW : w, sortKey: c, cell: (p) => statText(p, c) });
    }
  } else if (mode === "trends") {
    columns = [
      rankCol,
      ...(framed && !valuePoints && !playoffLeague ? [overallCol] : []),
      ...valueCols,
      { key: "own", group: "owned", label: "Rostered", w: 76, sortKey: "own", cell: (p) => (p.rosteredPct != null ? `${p.rosteredPct}%` : "-") },
      { key: "addsWeek", group: "owned", label: "Adds This Week", w: 110, sortKey: "addsWeek", cell: (p) => numText(p.addsWeek ?? 0) },
      { key: "dropsWeek", group: "owned", label: "Drops This Week", w: 116, sortKey: "dropsWeek", cell: (p) => numText(p.dropsWeek ?? 0) },
      { key: "adds", group: "owned", label: "Net", w: 60, sortKey: "adds", bold: true, cell: (p) => { const n = (p.addsWeek ?? 0) - (p.dropsWeek ?? 0); return <span className={n > 0 ? "text-emerald-700 dark:text-emerald-400" : n < 0 ? "text-destructive" : "text-muted-foreground"}>{n > 0 ? `+${n}` : n}</span>; } },
      ...(showStatus ? [{ key: "status", group: "owned" as const, label: "Status", w: statusW, sortKey: "status", left: true, cell: statusCell }] : []),
    ];
  } else {
    const from: string | null = data?.window7?.from ?? null;
    const days = from ? Array.from({ length: 7 }, (_, i) => shiftDay(from, i)) : [];
    columns = [
      rankCol,
      ...valueCols,
      // A source's Stats lens gives up Next Game, so it lives here.
      ...(source?.arrange ? [{ key: "next", group: "opp" as const, label: "Next Game", w: W.next, sortKey: "next", left: true, cell: nextCell }] : []),
      ...days.map((d, i) => ({
        key: `day${i}`, group: "opp" as const, label: dayHead(d), w: framed ? 86 : W.day, center: framed, sortKey: null,
        cell: (p: any) => {
          // The seven-day schedule comes per club (teamSched7, keyed by the player's team); a per-player sched7 is read if sent.
          const week: any[] = data?.teamSched7?.[p.schedTeam ?? p.team] ?? p.sched7 ?? [];
          const s = week.find((x: any) => x?.date === d) ?? week[i];
          if (framed) return s && s.games > 0 ? <GameLine home={s.home} opp={s.opp} games={s.games} /> : <span className="text-muted-foreground">Off</span>;
          return s && s.games > 0
            ? <span className="flex h-[34px] items-center justify-center rounded-md bg-secondary/[0.09] text-[12.5px] font-semibold text-secondary dark:bg-secondary/40 dark:text-foreground">{s.home ? "v" : "@"} {s.opp}{s.games > 1 ? ` (${s.games})` : ""}</span>
            : <span className="flex h-[34px] items-center justify-center rounded-md bg-muted/60 text-[12.5px] font-semibold text-muted-foreground/60">Off</span>;
        },
      })),
      { key: "g7", group: "opp", label: "Games", w: W.games, sortKey: "g7", bold: true, tip: g7Tip, cell: (p) => numText(p.g7) },
    ];
  }
  if (mode === "stats" && source?.arrange) columns = source.arrange(columns, boardCtx);
  if (mode === "stats" && source?.moreColumns) columns = [...columns, ...source.moreColumns(boardCtx)];
  // A view: Rank and the value as the Schedule and Trends lenses keep them, Status where it shows, then the
  // view's own columns. A row the answer has not reached yet shows dashes.
  const viewCols = viewOn ? playersViewColumns({
    view: tv.view, slot, cats: data?.slotCats ?? [], points: pointsLeague, date: viewDay, sctx,
    cellsOf: (p) => (viewData ? viewData.cells?.[p.id] ?? null : undefined), lineOf: (p) => (viewData ? viewData.lines?.[p.id] ?? null : undefined),
    skip: otherSide, measure: (t) => measure(t, "600", 12), pct: statcastShowsPct(tv.view, tv.period), framed,
  }) : [];
  // A view of one narrow column (a points league's Z-Scores) still fits its period's name over it on one line.
  const viewHeadW = viewCols.length ? Math.ceil(measure(viewGroupLabel(), "600", 12)) + 24 : 0;
  const viewColsW = viewCols.reduce((n, c) => n + c.w, 0);
  if (viewCols.length && viewColsW < viewHeadW) viewCols[viewCols.length - 1] = { ...viewCols[viewCols.length - 1], w: viewCols[viewCols.length - 1].w + viewHeadW - viewColsW };
  if (viewOn) {
    columns = [
      rankCol,
      ...valueCols,
      ...(showStatus ? [{ key: "status", group: "owned" as const, label: "Status", w: statusW, sortKey: "status", left: true, cell: statusCell }] : []),
      ...(projOff ? [] : viewCols),
    ];
  }
  // The last column keeps the card's 16px edge.
  if (columns.length) { const l = columns[columns.length - 1]; columns[columns.length - 1] = { ...l, w: l.w + 12, last: true }; }
  const gutterW = source ? W.gutterPlus : canAdd ? (framed ? 84 : W.gutterAdd) : framed ? 52 : W.gutterStar;
  const fixedW = gutterW + columns.reduce((s, c) => s + c.w, 0);
  // nameW already holds 16px of air, so a framed board that is a few pixels short of its card does not scroll for more.
  const nameColW = nameW + (framed ? 0 : 12);
  const minW = fixedW + nameColW;

  // Group header spans, in column order.
  const groups: { key: string; span: number }[] = [];
  for (const c of columns) { const last = groups[groups.length - 1]; if (last && last.key === c.group) last.span++; else groups.push({ key: c.group, span: 1 }); }
  // The picker shows where Value holds a dollar Rank or $ (never Pts).
  const showPicker = !valuePoints && !noDollars && !playoffLeague && columns.some((c) => c.key === "rank" || c.key === "overall" || c.key === "dollars");
  const groupLabel = (g: string): ReactNode => {
    const own = source?.groupLabel?.(g, boardCtx);
    if (own != null) return own;
    if (g === "opp") return mode === "schedule" ? `Next 7 Days${win7 ? ` · ${win7}` : ""}` : "Opportunity";
    if (g === "value") return showPicker ? <span className="inline-flex items-center gap-1.5">Value<SeasonValuePicker view={read} onChange={pickValueRead} /></span> : "Value";
    if (g === "owned") return mode === "trends" && !viewOn ? `Owned in Leagues on ${siteName()}` : "Owned";
    if (g === VIEW_GROUP) return viewGroupLabel();
    return (
      <span className="inline-flex items-center justify-center gap-2.5 whitespace-nowrap">
        {source?.statsHead?.(boardCtx) ?? (minorsView ? `${rangeText}, MLB or Minors` : rangeText)} · {modeText}
        <span role="group" aria-label="Stat mode" className="inline-flex overflow-hidden rounded-md border border-border text-[11px] font-semibold">
          {(["totals", "perGame"] as const).map((k, i) => (
            <button key={k} type="button" aria-pressed={statMode === k} onClick={() => setCols({ ...cols, mode: k })}
              className={`px-[7px] py-px ${i ? "border-l border-border" : ""} ${FOCUS} ${statMode === k ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{k === "totals" ? "Totals" : "Per Game"}</button>
          ))}
        </span>
      </span>
    );
  };
  const headCell = (c: Col) => {
    const sortedCol = c.sortKey != null && effSort.key === c.sortKey;
    const tone = sortedCol ? BOARD_HEAD_SORTED_INK : c.ctx ? "font-medium text-muted-foreground/60" : BOARD_HEAD_INK;
    const inner = (
      <>
        <span className={c.tip ? "underline decoration-muted-foreground/60 decoration-dotted underline-offset-[3px]" : ""}>{c.label}</span>
        {sortedCol ? <span className="text-[9px]" aria-hidden>{effSort.dir === 1 ? UP : DOWN}</span> : null}
      </>
    );
    return (
      <th key={c.key} scope="col" aria-sort={sortedCol ? (effSort.dir === 1 ? "ascending" : "descending") : undefined}
        className={`group relative ${BOARD_HEAD_TH} ${c.last ? "!pr-4" : ""} ${c.left ? "text-left" : c.center ? "text-center" : "text-right"} ${tone} ${sortedCol ? BOARD_SORTED_BG : ""}`}>
        {c.sortKey ? <button type="button" onClick={() => clickSort(c.sortKey!)} className={`inline-flex items-center gap-0.5 ${FOCUS}`}>{inner}</button> : <span className="inline-flex items-center gap-0.5">{inner}</span>}
        {c.tip && <span role="tooltip" className="pointer-events-none invisible absolute bottom-full right-0 z-30 mb-1 w-max max-w-[250px] whitespace-normal rounded-lg bg-foreground px-2.5 py-2 text-left text-[12px] font-normal leading-snug text-background group-focus-within:visible group-hover:visible">{c.tip}</span>}
      </th>
    );
  };
  const nameLabel = searching ? "Player" : pitcher ? "Pitcher" : "Hitter";
  // A board wider than the card (tablet widths, Oct 15 2026) scrolls sideways under the star and name columns, as the
  // phone list does: they stay put on the card's background, a rule marks their edge once the stats have moved, and
  // a fade on the right says there is more to see. Sticky cells and collapsed borders paint unreliably together, so
  // the table separates its borders and each cell draws its own row rule. Scroll padding keeps a keyboard-focused
  // header button clear of the frozen columns and the fade; while the board overflows it sits at minW, so the name
  // column is nameColW wide.
  const [scrollRef, edges] = useScrollEdges<HTMLDivElement>();
  const frozen = "sticky z-[1] bg-background";
  const nameEdge = edges.left ? "after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-border" : "";

  const table = (
    <div ref={topRef} aria-busy={av.isPlaceholderData || undefined} className={stale}>
      <div className="relative">
        <div ref={scrollRef} className="overflow-x-auto" style={{ scrollPaddingLeft: gutterW + nameColW, scrollPaddingRight: 32 }}>
          <table className={`w-full table-fixed ${BOARD_TABLE}`} style={{ minWidth: minW }}>
            <colgroup>
              <col style={{ width: gutterW }} />
              <col />
              {columns.map((c) => <col key={c.key} style={{ width: c.w }} />)}
            </colgroup>
            <thead>
              <tr>
                <th colSpan={2} aria-hidden className={`${frozen} ${nameEdge} left-0 pt-3`} />
                {groups.map((g, i) => (
                  <th key={`${g.key}${i}`} colSpan={g.span} scope="colgroup" className={`${BOARD_GROUP_TH} ${i === groups.length - 1 ? "pr-4" : ""}`}>
                    <span className={BOARD_GROUP_LABEL}>{groupLabel(g.key)}</span>
                  </th>
                ))}
              </tr>
              <tr className={BOARD_HEAD_ROW}>
                <th scope="col" className={`${frozen} left-0 pb-0.5 pl-4 pt-0.5 text-left`}>
                  {hosted && (
                    <button type="button" onClick={() => clickSort("watch")} aria-label="Sort watched players first" title="Sort watched players first" className={`flex h-7 w-7 items-center justify-center rounded-md ${FOCUS} ${effSort.key === "watch" ? "text-secondary" : "text-muted-foreground"}`}>
                      <Star className="h-[18px] w-[18px]" fill={effSort.key === "watch" ? "currentColor" : "none"} />
                    </button>
                  )}
                </th>
                <th scope="col" aria-sort={effSort.key === "player" ? (effSort.dir === 1 ? "ascending" : "descending") : undefined} style={{ left: gutterW }} className={`${frozen} ${nameEdge} pb-2 pt-2 text-left text-[12px] font-semibold ${effSort.key === "player" ? "text-secondary" : "text-foreground/75"}`}>
                  <button type="button" onClick={() => clickSort("player")} className={`inline-flex items-center gap-0.5 ${FOCUS}`}>{nameLabel}{effSort.key === "player" ? <span className="text-[9px]" aria-hidden>{effSort.dir === 1 ? UP : DOWN}</span> : null}</button>
                </th>
                {columns.map(headCell)}
              </tr>
            </thead>
            <tbody>
              {visible.map((p: any) => (
                <tr key={p.id} className={`${BOARD_ROW} ${out(p) ? "opacity-50" : ""}${source?.tint?.(p) ? ` ${TINT}` : ""}`}>
                  <td className={`${frozen} left-0 py-1 pl-4 pr-3`}><div className="flex items-center gap-2">{source ? source.action(p, "desk", data) : <>{starBtn(p)}{addBtn(p)}</>}</div></td>
                  <td style={{ left: gutterW }} className={`${frozen} ${nameEdge} py-1 pr-2`}>{nameCell(p)}</td>
                  {columns.map((c) => {
                    const sortedCol = c.sortKey != null && effSort.key === c.sortKey;
                    return (
                      <td key={c.key} className={`${BOARD_CELL} ${c.last ? "!pr-4" : ""} ${c.left ? "text-left" : c.center ? "text-center" : "text-right"} ${c.ctx ? "text-muted-foreground/70" : "text-foreground"} ${c.bold ? "font-semibold" : ""} ${sortedCol ? "bg-secondary/[0.06] font-semibold text-secondary dark:bg-secondary/30 dark:text-foreground" : ""} ${mode === "schedule" && c.key.startsWith("day") ? "px-1" : ""}${c.group === VIEW_GROUP && viewStale ? " opacity-60 transition-opacity" : ""}`}>
                        {c.cell(p)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {edges.right && <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background" />}
      </div>
      <Pager {...pager} onPage={goPage} />
    </div>
  );

  // A view's own note (My Team's, for a page of players rather than a roster).
  const viewNote = projOff ? PROJ_UNAVAILABLE : tv.view.note(tv.period, { regular: false, meta: viewData?.meta ?? null, pool: true });
  const note = viewOn ? (framed && tv.view.key === "statcast" && !projOff ? "Baseball Savant. A cell's color is his percentile among qualified players: green in the top fifth, red in the bottom fifth, darker further out." : viewNote) : source?.foot?.(boardCtx) ?? (data?.fieldPending
    ? "No MLB team is in the playoff race right now."
    : data?.fieldNote && !showPost ? data.fieldNote
    : showPost ? `Postseason ${format === "roto" ? "category lines" : "points"} under this league's settings. Eliminated players are dimmed.`
    : dynasty
      ? minorsView
        ? `Every prospect ${siteName()} tracks, in site consensus order. The columns show this season's minor-league line at his highest level; a prospect with big-league time shows his MLB line instead.`
        : `Stats in this league's categories. $ is what his line has been worth under this league's scoring (Player Values), and Rank orders that value across all of MLB${filters.show === "fa" || filters.show === "avail" ? ", so gaps are rostered players" : ""}. A player with no rank has no price yet; he sits after the priced players in site consensus order. Rost is the share of leagues on ${siteName()} that roster him.`
      : `Year-to-date MLB stats in this league's categories. Rank is the Player Values rank across the whole playoff field${filters.show === "fa" || filters.show === "avail" ? ", so gaps are rostered players" : ""}.${started ? " Choose Postseason under Stats for October production." : " The league's scoring takes over once October starts."}`);

  const emptyLine = searching ? `No player matches "${qd}".` : data?.fieldPending ? "No teams in the race." : pills.length ? "No player matches these filters." : "Every player in this pool is rostered.";
  const posItems = [{ key: "", label: "All" }, ...(pitcher ? PIT_POS : HIT_POS).map((p) => ({ key: p, label: p }))];
  // A league that draws from one league has no use for AL and NL; its pool is the chip beside Position.
  const teamChoices = leaguePool ? [] : source?.teamChoices ?? [];
  const band = source?.band?.(boardCtx) ?? null;
  // The period's dates beside My Team's period tabs, once the view's answer is in.
  const viewRange = viewData && !vq.isPlaceholderData && !projOff ? periodRangeText(tv.period, viewData.range) : "";
  const viewDates = viewData && !vq.isPlaceholderData && tv.view.dates ? tv.view.dates(viewRange, viewData.meta) : viewRange;

  if (framed) {
    const set = (part: Partial<Filters>) => setFilters((f) => ({ ...f, ...part }));
    const named = searching || viewOn ? null : active;
    const title = viewOn ? "Players" : mode === "schedule" ? "Schedule" : mode === "trends" ? "Trends"
      : named === "streamers" ? "Streamers" : named === "probables" ? "Probable Pitchers" : named === "prospects" ? "Prospects" : "Players";
    // Group names sit over the whole board; a board with a title of its own reads without them, as a view does unless its days span.
    const showGroups = viewOn ? !!tv.view.spanLabel && !projOff : mode === "stats" && !minorsView && !probView && title === "Players";
    const groupText = (g: string) => (g === "opp" ? "Opportunity" : g === "value" ? (showPicker ? `Value, ${VALUE_VIEW_COPY[read].label}` : "Value") : g === "owned" ? "Owned" : g === VIEW_GROUP ? viewGroupLabel() : `${rangeText}, ${modeText}`);
    const infoLines = [note, listCol?.note, data?.categoryNote, canAdd ? "The green plus adds a player now. The orange plus puts in a waiver claim." : null, roster ? `Your roster: ${roster.count} of ${roster.max}.` : null].filter(Boolean) as string[];
    const strong = "font-semibold text-foreground";
    const facts = (
      <>
        {limitReason ? <span className="font-semibold text-destructive">{limitReason}</span>
          : budget && budget.weeklyLimit > 0 ? <span className="whitespace-nowrap"><span className="capitalize">{addsThisPeriodLabel(budget)}</span> <b className={`tabular-nums ${strong}`}>{budget.weekUsed} of {budget.weeklyLimit}</b></span> : null}
        {waivers?.nextRunAt && <span className="whitespace-nowrap">Waivers Run <b className={strong}>{fmtWhenEt(waivers.nextRunAt)}</b></span>}
        {waivers?.openPickups?.open && waivers.openPickups.closesAt && <span className="whitespace-nowrap">Open Pickups Until <b className={strong}>{fmtWhenEt(waivers.openPickups.closesAt)}</b></span>}
      </>
    );
    // The count row holds the Value menu until the filters that are set need the room.
    const valueMenu = showPicker && <FilterMenu<ValueView> end={framed} label="Value" value={read} isSet={false} onChange={pickValueRead} options={VALUE_VIEWS.map((v) => ({ key: v, label: VALUE_VIEW_COPY[v].label }))} />;
    const crowded = pills.length > 1;
    const controls = (
      <>
        {!crowded && valueMenu}
        {mode === "stats" && !viewOn && <Segmented label="Stat mode" items={[{ key: "totals", label: "Totals" }, { key: "perGame", label: "Per Game" }]} active={statMode as "totals" | "perGame"} onChange={(k) => setCols({ ...cols, mode: k })} />}
      </>
    );
    const th = (extra: string) => `whitespace-nowrap border-b border-border py-2 text-[11.5px] font-semibold ${FRAME_TABLE_HEAD} ${extra}`;
    const arrow = (key: string | null) => (key != null && effSort.key === key ? <span className="text-[9px]" aria-hidden>{effSort.dir === 1 ? UP : DOWN}</span> : null);
    const ariaSort = (key: string | null) => (key != null && effSort.key === key ? (effSort.dir === 1 ? "ascending" as const : "descending" as const) : undefined);
    const ink = (key: string | null) => (key != null && effSort.key === key ? "text-secondary dark:text-foreground" : "text-muted-foreground");
    const muted = (c: Col) => c.ctx || c.key === "overall";
    const strongCol = (c: Col) => c.bold || c.key === "rank";
    const align = (c: Col) => (c.left ? "text-left" : c.center ? "text-center" : "text-right");
    // Named columns only: a wide card shares what is left over among them all, so nothing bunches at the right.
    const framedTable = (
      <div ref={topRef} aria-busy={av.isPlaceholderData || undefined} className={stale}>
        <div className="relative">
          <div ref={scrollRef} className="overflow-x-auto" style={{ scrollPaddingLeft: gutterW + nameColW, scrollPaddingRight: 32 }}>
            <table className="w-full table-fixed border-separate border-spacing-0 text-[12.5px]" style={{ minWidth: minW }}>
              <colgroup><col style={{ width: gutterW }} /><col style={columns.length > 4 ? { width: nameColW } : undefined} />{columns.map((c) => <col key={c.key} style={{ width: c.w }} />)}</colgroup>
              <thead>
                {showGroups && (
                  <tr>
                    <th colSpan={2} aria-hidden className={`sticky left-0 z-[2] ${FRAME_TABLE_HEAD}`} />
                    {groups.map((g, i) => <th key={`${g.key}${i}`} colSpan={g.span} scope="colgroup" className={`whitespace-nowrap px-1.5 pt-2 text-center text-[11.5px] font-medium text-muted-foreground ${FRAME_TABLE_HEAD}`}>{groupText(g.key)}</th>)}
                  </tr>
                )}
                <tr>
                  <th scope="col" className={th("sticky left-0 z-[2] !py-1 pl-4 text-left")}>
                    <button type="button" onClick={() => clickSort("watch")} aria-label="Sort watched players first" title="Sort watched players first" className={`flex h-7 w-7 items-center justify-center rounded-md ${FOCUS} ${effSort.key === "watch" ? "text-amber-500" : "text-muted-foreground/50 hover:text-amber-500"}`}>
                      <Star className="h-4 w-4" fill={effSort.key === "watch" ? "currentColor" : "none"} />
                    </button>
                  </th>
                  <th scope="col" aria-sort={ariaSort("player")} style={{ left: gutterW }} className={th(`sticky z-[2] text-left ${nameEdge} ${ink("player")}`)}>
                    <button type="button" onClick={() => clickSort("player")} className={`inline-flex items-center gap-0.5 ${FOCUS}`}>{nameLabel}{arrow("player")}</button>
                  </th>
                  {columns.map((c) => (
                    <th key={c.key} scope="col" aria-sort={ariaSort(c.sortKey)} className={th(`group relative px-1.5 ${c.last ? "!pr-5" : ""} ${align(c)} ${ink(c.sortKey)}`)}>
                      {c.sortKey ? <button type="button" onClick={() => clickSort(c.sortKey!)} className={`inline-flex items-center gap-0.5 ${FOCUS}`}>{c.label}{arrow(c.sortKey)}</button> : <span>{c.label}</span>}
                      {c.tip && <span role="tooltip" className="pointer-events-none invisible absolute right-0 top-full z-30 mt-1 w-max max-w-[250px] whitespace-normal rounded-lg bg-foreground px-2.5 py-2 text-left text-[12px] font-normal leading-snug text-background group-focus-within:visible group-hover:visible">{c.tip}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((p: any) => (
                  <tr key={p.id} className={`h-12 bg-background even:bg-card [&>td]:border-b [&>td]:border-border/70 ${out(p) ? "opacity-50" : ""}`}>
                    <td className="sticky left-0 z-[1] bg-inherit py-1 pl-4 pr-1"><div className="flex items-center gap-1">{starBtn(p)}{addBtn(p)}</div></td>
                    <td style={{ left: gutterW }} className={`sticky z-[1] bg-inherit ${nameEdge} py-1 pr-2`}>{nameCell(p)}</td>
                    {columns.map((c) => (
                      <td key={c.key} className={`whitespace-nowrap px-1.5 py-1 tabular-nums ${c.last ? "!pr-5" : ""} ${align(c)} ${muted(c) ? "text-muted-foreground" : "text-foreground"} ${strongCol(c) ? "font-semibold" : ""} ${c.cellClass?.(p) ?? ""}${c.group === VIEW_GROUP && viewStale ? " opacity-60 transition-opacity" : ""}`}>{c.cell(p)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {edges.right && <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background" />}
        </div>
        <FramePager {...pager} onPage={goPage} />
      </div>
    );
    const modes = ([{ key: "stats", label: "Stats" }, ...(caps.has("schedule") ? [{ key: "schedule", label: "Schedule" }] : []), { key: "trends", label: "Trends" }]) as { key: BoardMode; label: string }[];
    const body = (
      <>
        <ViewsRow views={views} active={searching ? null : active} caps={caps} onPick={(v) => setFilters(v.build(slot))}
          saved={saved.filter((s) => s.filters.slot === slot)} onPickSaved={(s) => setFilters(s.filters)} onDeleteSaved={deleteView} onSave={saveView} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-5 py-2.5">
          <ButtonGroup label="Position" value={filters.pos} onChange={(k) => set({ pos: k })} items={posItems} />
          {leaguePool?.short && <span className="whitespace-nowrap text-[12px] text-muted-foreground" title={`This league draws from ${leaguePool.label}`}>Player Pool <b className={strong}>{leaguePool.short}</b></span>}
          <div className="ml-auto flex items-center gap-3">{crowded && valueMenu}<FindPlayer value={q} onChange={setQ} className="w-[190px]" /></div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-5 py-2.5">
          <FilterMenu<Show> label="Show" value={filters.show} isSet={filters.show !== "avail"} onChange={(k) => set({ show: k })} options={SHOW_ITEMS.map((s) => ({ key: s.key, label: s.label }))} />
          {dynasty && <FilterMenu<Level> label="Level" value={filters.level} isSet={filters.level !== "mlb"} onChange={(k) => set({ level: k })} options={LEVEL_ITEMS.map((l) => ({ key: l.key, label: l.label, count: poolCounts?.[l.key] ?? null }))} />}
          {!viewOn && <FilterMenu<Range> label="Stats" value={filters.range} isSet={filters.range !== "season"} valueLabel={filters.range === "season" ? `Season ${seasonYear}` : undefined} onChange={(k) => set({ range: k })}
            options={RANGE_ITEMS.filter((r) => r.key !== "post" || started).map((r) => ({ key: r.key, label: r.key === "season" ? `Season ${seasonYear}` : r.label, disabled: !!r.cap && !caps.has(r.cap), note: "Coming soon" }))} />}
          <FilterMenu<string> label="MLB Team" value={filters.team} isSet={!!filters.team} valueLabel={filters.team || "Any"} onChange={(k) => set({ team: k })}
            options={[{ key: "", label: "Any" }, ...Array.from(new Set([...(filters.team ? [filters.team] : []), ...fieldTeams])).sort().map((t) => ({ key: t, label: t }))]} />
          <MoreFiltersPopover filters={filters} onApply={setFilters} countUrl={countUrl} caps={caps} windowLabel={win7} statKeys={statKeys.filter((c) => c !== "PTS")} dynasty={dynasty} />
          {!viewOn && (
            <div className="ml-auto flex items-center gap-3">
              <Segmented<BoardMode> label="Board View" items={modes} active={mode} onChange={setMode} />
              <ColumnsMenu prefs={cols} onChange={setCols} pointsLeague={pointsLeague} catLabels={statKeys.map((c) => (c === "PTS" ? "Pts" : catLabel(c, sctx)))} caps={caps} per600={per600} hide={[...(minorsView ? ["g7", "overall"] as const : active === "streamers" || active === "probables" ? ["age"] as const : []), ...unpriced]} />
            </div>
          )}
        </div>
        <FrameCountRow count={countText} pills={pills} onRemove={(p) => setFilters((f) => p.clear(f))} onClearAll={() => setFilters((f) => clearFilters(f))} facts={facts} controls={controls} />
        {viewOn && (
          <div className="[&>div]:mx-0 [&>div]:px-5">
            <h2 className="px-5 pt-3.5 font-display text-[20px] font-normal leading-none text-secondary dark:text-foreground">{tv.view.label}</h2>
            <TeamPeriodRow state={tv} dates={viewDates} />
          </div>
        )}
        {viewOn && projOff && <p className="border-b border-border px-5 py-3 text-[13px] text-muted-foreground">{PROJ_UNAVAILABLE}</p>}
        {av.isError && !data ? <LoadError pad="px-5" error={av.error} retry={() => void av.refetch()} />
          : av.isLoading ? <BoardSkeleton />
          : (
            <>
              {framedTable}
              {data && !av.isPlaceholderData && total === 0 && (
                <div className="flex items-center gap-3 px-5 py-6 text-[13px] text-muted-foreground">
                  <span>{emptyLine}</span>
                  {!searching && pills.length > 0 && <button type="button" onClick={() => setFilters((f) => clearFilters(f))} className={`font-semibold text-primary hover:underline ${FOCUS}`}>Clear All</button>}
                </div>
              )}
              {av.isError && data && <LoadError pad="px-5" error={av.error} retry={() => void av.refetch()} />}
            </>
          )}
        {adds.sheet}
      </>
    );
    // Not the shell's Card: that one hides its overflow, which would cut the menus and stop the icon strip from staying in view.
    return (
      <div data-board="" className={`${FRAME_CARD.navy} !overflow-visible`}>
        <div className="overflow-hidden rounded-t-[8px]">
          <CardHead title={title} info={<>{infoLines.map((l) => <span key={l}>{l}</span>)}</>} right={<Segmented label="Players" items={[{ key: "H", label: "Hitters" }, { key: "P", label: "Pitchers" }]} active={slot} onChange={switchSlot} />} />
        </div>
        {viewsOn ? (
          <div className="flex">
            <TeamViewSidebar groups={PLAYERS_VIEW_GROUPS} active={tv.view.key} onChange={tv.setView} needWidth={minW + 36} collapsedDefault slim />
            <div className="min-w-0 flex-1">{body}</div>
          </div>
        ) : body}
      </div>
    );
  }

  const board = (
    <>
      {source?.head ? <>{source.head}<ViewsRow views={views} active={searching ? null : active} caps={caps} onPick={(v) => setFilters(v.build(slot))}
        saved={saved.filter((s) => s.filters.slot === slot)} onPickSaved={(s) => setFilters(s.filters)} onDeleteSaved={deleteView} onSave={saveView} /></> : <ViewsRow views={views} active={searching ? null : active} caps={caps} onPick={(v) => setFilters(v.build(slot))}
        saved={saved.filter((s) => s.filters.slot === slot)} onPickSaved={(s) => setFilters(s.filters)} onDeleteSaved={deleteView} onSave={saveView} />}
      {/* Both toolbar rows wrap on a narrow card; what sits on the right stays on the right. */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3 px-[18px] pt-3.5">
        <ButtonGroup label="Players" value={slot} onChange={switchSlot} items={[{ key: "H", label: "Hitters" }, { key: "P", label: "Pitchers" }]} />
        <ButtonGroup label="Position" value={filters.pos} onChange={(k) => setFilters((f) => ({ ...f, pos: k }))} items={posItems} />
        {leaguePool?.short && <span className="whitespace-nowrap rounded-full border border-secondary bg-secondary px-2.5 py-1 text-[12px] font-semibold text-secondary-foreground" title={`This league draws from ${leaguePool.label}`}>{leaguePool.short}</span>}
        <div className="ml-auto"><FindPlayer value={q} onChange={setQ} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-3 px-[18px] pb-3.5 pt-3">
        <FilterMenu<Show> label="Show" value={filters.show} isSet={filters.show !== "avail"} onChange={(k) => setFilters((f) => ({ ...f, show: k }))}
          options={SHOW_ITEMS.filter((s) => !source || source.shows.includes(s.key)).map((s) => ({ key: s.key, label: s.label }))} />
        {dynasty && (
          <FilterMenu<Level> label="Level" value={filters.level} isSet={filters.level !== "mlb"} onChange={(k) => setFilters((f) => ({ ...f, level: k }))}
            options={LEVEL_ITEMS.map((l) => ({ key: l.key, label: l.label, count: poolCounts?.[l.key] ?? null }))} />
        )}
        {!viewOn && <FilterMenu<Range> label="Stats" value={filters.range} isSet={filters.range !== "season"} valueLabel={filters.range === "season" ? `Season ${seasonYear}` : undefined} onChange={(k) => setFilters((f) => ({ ...f, range: k }))}
          options={RANGE_ITEMS.filter((r) => r.key !== "post" || started).map((r) => ({ key: r.key, label: r.key === "season" ? `Season ${seasonYear}` : r.label, disabled: !!r.cap && !caps.has(r.cap), note: "Coming soon" }))} />}
        <FilterMenu<string> label="MLB Team" value={filters.team} isSet={!!filters.team} valueLabel={filters.team || "Any"} onChange={(k) => setFilters((f) => ({ ...f, team: k }))}
          options={[{ key: "", label: "Any" }, ...teamChoices, ...Array.from(new Set([...(filters.team && !teamChoices.some((c) => c.key === filters.team) ? [filters.team] : []), ...fieldTeams])).sort().map((t) => ({ key: t, label: t }))]} />
        <MoreFiltersPopover filters={filters} onApply={setFilters} countUrl={countUrl} caps={caps} windowLabel={win7} statKeys={statKeys.filter((c) => c !== "PTS")} dynasty={dynasty} shows={source?.shows} />
        {!viewOn && (
          <div className="ml-auto flex items-center gap-2">
            <ButtonGroup small label="Board View" value={mode} onChange={setMode}
              items={[{ key: "stats", label: "Stats" }, { key: "schedule", label: "Schedule", disabled: !caps.has("schedule"), note: "Coming soon" }, { key: "trends", label: "Trends" }]} />
            <ColumnsMenu prefs={cols} onChange={setCols} pointsLeague={pointsLeague} catLabels={statKeys.map((c) => (c === "PTS" ? "Pts" : catLabel(c, sctx)))} caps={caps} per600={per600} over={colDefaults} hide={[...(source?.hiddenColumns ?? []), ...unpriced]} />
          </div>
        )}
      </div>
      <AppliedLine count={(!av.isPlaceholderData && band?.count) || countText} note={band?.note} pills={pills} onRemove={(p) => setFilters((f) => p.clear(f))} onClearAll={() => setFilters((f) => clearFilters(f))} right={band?.right ?? rightSide} />
      {/* A view's period tabs take the notice's place: a view never shows with a source, and a new child here would move the board's ids. */}
      {viewOn ? <TeamPeriodRow state={tv} dates={viewDates} /> : source?.notice}
      {av.isError && !data ? (
        <LoadError pad="px-[18px]" error={av.error} retry={() => void av.refetch()} />
      ) : av.isLoading ? (
        <BoardSkeleton />
      ) : data?.proLocked ? (
        <ProNote text={data.proLocked} />
      ) : (
        <>
          {table}
          {data && !av.isPlaceholderData && total === 0 && data.empty ? <EmptyState title={data.empty.title} line={data.empty.line} /> : data && !av.isPlaceholderData && total === 0 && (
            <div className="flex items-center gap-3 px-[18px] py-6 text-sm text-muted-foreground">
              <span>{emptyLine}</span>
              {!searching && pills.length > 0 && <button type="button" onClick={() => setFilters((f) => clearFilters(f))} className={`font-semibold text-foreground underline ${FOCUS}`}>Clear All</button>}
            </div>
          )}
          {av.isError && data && <LoadError pad="px-[18px]" error={av.error} retry={() => void av.refetch()} />}
        </>
      )}
      <div className="px-[18px] pb-4 pt-2 text-[11px] text-muted-foreground">{[note, listCol?.note, data?.categoryNote].filter(Boolean).join(" ")}{roster ? ` Your roster: ${roster.count} of ${roster.max}.` : ""}</div>
      {adds.sheet}
    </>
  );
  // The views sidebar is My Team's, down the left of the whole board; the card clips rather than hides its
  // overflow so the sidebar stays in view as the board scrolls (TeamViewBar STRIP_CARD_STYLE).
  return (
    <div className="mb-4 rounded-[9px] border border-border bg-background" style={viewsOn ? STRIP_CARD_STYLE : undefined}>
      {viewsOn ? (
        <div className="flex">
          <TeamViewSidebar groups={PLAYERS_VIEW_GROUPS} active={tv.view.key} onChange={tv.setView} needWidth={minW + 36} />
          <div className="min-w-0 flex-1">{board}</div>
        </div>
      ) : board}
    </div>
  );
}
