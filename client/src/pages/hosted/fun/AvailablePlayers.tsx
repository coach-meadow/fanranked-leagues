import { siteName } from "../../../../../league-site/identity";
/**
 * Available-players boards: who is free in THIS league, with the
 * stats its settings score. Long Ball: unrostered HR hitters priced by the
 * standings' floor + multiplier math. Playoff Draft: one slot at a time
 * (hitters by default, pitchers on toggle), YEAR-TO-DATE MLB stats by
 * default — real numbers, never projections — shown in the league's own
 * categories with every column sortable, plus Team / Pos / G / Next-game
 * columns, search, position and team filters. No avatars.
 *
 * Row density is a Long Ball choice: comfortable or compact, one
 * remembered choice per browser. The dynasty and playoff board
 * is architected like the roster day table instead, so a free agent reads the
 * way a rostered player does: the add control where the slot sits, the
 * two-line player block (name; team, positions, IL / P / M marks), the rank,
 * the game as a stacked GameLine, then H/AB or IP and the league's categories.
 * Phone (compact prop) and desktop variants; data from
 * GET /api/hosted/leagues/:id/fun/available.
 */
import { BoardSkeleton } from "./Skeletons";
import { useState, useEffect, useRef } from "react";
import { pageLinks, pageSlice, PAGE_SIZE } from "./pager";
import { boardParams, defaultFilters, filterKey, readDefaultSort, SOURCE_RANK_SORTS, type Filters, type Range } from "./playersFilters";
import type { ValueView } from "@shared/baseball/valueViews";
import { boardValueRead } from "@shared/baseball/seasonValueRead";
import { PlayerName } from "./PlayerCard";
import { useDebounced } from "./useDebounced";
import { catLabel, orderCats, orderAllCats } from "./rosterRow";
import { Link } from "wouter";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Rows2, Rows3, Search, Lock, ChevronLeft, ChevronRight, Star } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { posList, Controls, ColHead, RosterRow, SelectBox, Segmented, fmtInt, fmtPts, fmtTime, primaryPos, fmtMoney, UP, DOWN, fmtStat, HIT, etToday, shiftDay, EmptyState, ProRow } from "./AppShell";
import { boardStatColumns, gutterLabel } from "./playersColumns";
import { useLeagueScoring } from "./leagueScoring";
import { Card, DeskControls, DeskTable } from "./DesktopShell";
import { usePlayerAdds } from "./usePlayerAdds";
import { PlayersDesktop } from "./PlayersDesktop";
import { StreamsPanel } from "./StreamsPanel";
import type { AddViaTeam } from "./AddFromTeam";
import { AddPlus, CompactPlus } from "./rowMoveMarks";
import { InjuryTagBadge } from "./InjuryTagBadge";
import { ProspectMarks } from "./ProspectMarks";
import { chipCls, Chip, ChipSelect, PhoneBandHeader, PhoneFourHead, PhoneFourRow, PhonePlayerRow } from "./phoneRow";
import { Sheet } from "./Sheet";
import { pickedColumns, readColumns, writeColumns } from "./playersColumns";
import { useNameColW as useRowNameW } from "./PlayerTable";
import { ADDS_CLOSED_MESSAGE } from "@shared/hosted/seasonMode";
import { BEST_BALL_MOVES_CLOSED } from "@shared/hosted/bestBallLeague";
import { WAIVERS_SET_LINE } from "@shared/hosted/commishOverrides";
import { waiversClearDay } from "@shared/hosted/waivers";
import { longBallUnitWords } from "@shared/hosted/longBallUnit";
import { usePlayerRows } from "./viewPrefs";
import { sourceViewFilters, type BoardContext, type BoardSource } from "./boardSource";
import { PLAYER_COST_HEAD } from "@shared/hosted/keeperCost";
import { PICKUP_SURPLUS_HEAD } from "@shared/hosted/keeperOutlook";
import { fmtAge } from "@shared/baseball/playerAge";
import { fmtIsoWeekday } from "@shared/hosted/etTime";
import { milbVal } from "./milbLine";
import { usePlayersWatch } from "./usePlayersWatch";

const HIT_POS = ["C", "1B", "2B", "3B", "SS", "OF", "DH"];
const PIT_POS = ["SP", "RP"];

// Column grid: every column after the name is the SAME width, and
// an empty gutter sits left of the name. That gutter is reserved for the
// add-player control once free-agent adds land (league settings decide
// eligibility); until then it is just space.
const ADD_W = 44;
const DESK_COL_W = 72;
const PHONE_COL_W = 62;
const PHONE_NAME_W = 148;

// ── Row density ──────────────────────────────────────────────────────────────

export type Density = "comfortable" | "compact";
const DENSITY_KEY = "fr_fun_players_density";

/** One preference shared by every fun-league players board in this browser. */
function useDensity(): [Density, (d: Density) => void] {
  const [density, setDensity] = useState<Density>(() => {
    try { return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable"; } catch { return "comfortable"; }
  });
  const set = (d: Density) => {
    setDensity(d);
    try { localStorage.setItem(DENSITY_KEY, d); } catch { /* storage blocked */ }
  };
  return [density, set];
}

function DensityToggle({ value, onChange, small = false }: { value: Density; onChange: (d: Density) => void; small?: boolean }) {
  const opts: { key: Density; label: string; Icon: typeof Rows2 }[] = [
    { key: "comfortable", label: "Comfortable Rows", Icon: Rows2 },
    { key: "compact", label: "Compact Rows", Icon: Rows3 },
  ];
  return (
    <div role="group" aria-label="Row density" className={`flex shrink-0 items-center rounded-md border border-border p-[3px] ${small ? "h-8" : "h-10"}`}>
      {opts.map(({ key, label, Icon }) => (
        <button key={key} type="button" title={label} aria-label={label} aria-pressed={value === key} onClick={() => onChange(key)}
          className={`flex h-full items-center rounded px-2 ${value === key ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`}>
          <Icon className="h-4 w-4" />
        </button>
      ))}
    </div>
  );
}

/** Phone strip under the filters: count on the left, density toggle on the right. */
function CountBar({ count, density, onDensity, onColumns }: { count: number; density: Density; onDensity: (d: Density) => void; onColumns?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 px-4 pb-1.5">
      <span className="min-w-0 text-[11px] text-muted-foreground">{count ? `${count} available` : ""}</span>
      <span className="flex shrink-0 items-center gap-2">
        {onColumns && <button type="button" onClick={onColumns} className="h-8 rounded-md border border-border px-2.5 text-[12px] font-semibold">Columns</button>}
        <DensityToggle value={density} onChange={onDensity} small />
      </span>
    </div>
  );
}

/** Player cell. Compact: name, team and positions on one line. Stacked
 *  (comfortable): name on top, team badge + positions underneath — the
 *  original layout, minus the initials avatar. */
/** "62% · +3/-1 wk": the share of in-season FanRanked leagues that roster him, and this week's adds and drops (hardening plan 4.6). */
const ownText = (p: any): string | undefined => (p?.rosteredPct != null && (p.rosteredPct > 0 || p.addsWeek || p.dropsWeek) ? `${p.rosteredPct}% · +${p.addsWeek ?? 0}/-${p.dropsWeek ?? 0} wk` : undefined);

export function NameCell({ id, name, team, positions, href, tag, stacked = false, extra }: { id?: string; name: string; team?: string; positions?: string[]; href?: string; tag?: string; stacked?: boolean; extra?: string }) {
  const nm = id ? <PlayerName id={id} name={name} /> : href ? <Link href={href}>{name}</Link> : name;
  if (stacked) {
    return (
      <div className="min-w-0">
        <div className="whitespace-nowrap text-[13px] font-semibold text-primary">
          {nm}{tag && <span className="ml-1 text-[10px] font-bold text-muted-foreground">{tag}</span>}
        </div>
        <div className="mt-px flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          {team && <TeamBadge team={team} />}<span className="shrink-0">{positions?.length ? positions.join(", ") : ""}</span>{extra && <span className="min-w-0">· {extra}</span>}
        </div>
      </div>
    );
  }
  return (
    // AGENTS.md: a player name stays on one line and never truncates; the team, positions and tags wrap under it instead.
    <div className="flex flex-wrap items-baseline gap-x-1.5">
      <span className="whitespace-nowrap font-semibold text-primary">{nm}</span>
      <span className="shrink-0 text-[11px] text-muted-foreground">{team}{positions?.length ? ` · ${positions.join("/")}` : ""}</span>
      {tag && <span className="shrink-0 text-[10px] font-bold text-muted-foreground">{tag}</span>}
      {extra && <span className="shrink-0 text-[10px] text-muted-foreground">{extra}</span>}
    </div>
  );
}

const searchBox = (q: string, setQ: (v: string) => void, placeholder: string) => (
  <div className="flex h-10 min-w-[140px] flex-1 items-center gap-2 rounded-md border border-border px-3">
    <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className="w-full bg-transparent text-sm outline-none" />
  </div>
);

const selectCls = "h-10 rounded-md border border-border bg-background px-2.5 text-sm font-semibold";

// ── Pages ───────────────────────────────────────────────────────
// The board shows fifty players a page with the count and page links under
// the table, the way the Yahoo player table pages, instead of growing as the
// reader scrolls.
function Pager({ page, pages, start, end, total, onPage, pad }: { page: number; pages: number; start: number; end: number; total: number; onPage: (n: number) => void; pad: string }) {
  if (total === 0) return null;
  const btn = "inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-border px-1.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 ${pad} py-2 text-[12px]`}>
      <span className="text-muted-foreground">{start + 1}–{end} of {total}</span>
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-1">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page" className={btn}><ChevronLeft className="h-3.5 w-3.5" /></button>
          {pageLinks(page, pages).map((n, i) => n == null
            ? <span key={`gap${i}`} className="px-1 text-muted-foreground">…</span>
            : <button key={n} type="button" onClick={() => onPage(n)} aria-current={n === page ? "page" : undefined} className={`${btn} ${n === page ? "border-secondary bg-secondary text-secondary-foreground" : ""}`}>{n}</button>)}
          <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Next page" className={btn}><ChevronRight className="h-3.5 w-3.5" /></button>
        </nav>
      )}
    </div>
  );
}

// ── Phone chip row ─────────────────────────────
// The phone chips (chipCls, Chip, ChipSelect) live in ./phoneRow, shared with the live draft room.

// ── Long Ball ────────────────────────────────────────────────────────────────

const LB_SORTS = [
  { key: "feet", label: "Feet" },
  { key: "hr", label: "HR" },
  { key: "longest", label: "Longest" },
  { key: "last7Feet", label: "7 Days" },
] as const;
/** A sort's label; the scored-total sort reads in the server's unit (Feet or Points). */
const lbSortLabel = (s: typeof LB_SORTS[number], unit: ReturnType<typeof longBallUnitWords>) => (s.key === "feet" ? unit.title : s.label);

export function LongBallAvailable({ leagueId, state, compact = false }: { leagueId: string; state: string; compact?: boolean }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<typeof LB_SORTS[number]["key"]>("feet");
  const [density, setDensity] = useDensity();
  const stacked = density === "comfortable";
  const av = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/available?sort=${sort}&q=${encodeURIComponent(q)}`] });
  const players: any[] = av.data?.players ?? [];
  const sortIdx = Math.max(0, LB_SORTS.findIndex((s) => s.key === sort));
  // Scored totals (the Feet and Last 7 columns) read in the server's unit; Longest and Avg ft are raw distances.
  const unit = longBallUnitWords(av.data?.unit);
  const note = (
    <>
      Year-to-date {unit.word}, scored under this league&apos;s settings{av.data?.hrFloorFt > 0 ? `: home runs under ${av.data.hrFloorFt} ft score 0` : ""}{av.data?.mode === "postseason" ? ", with playoff round multipliers applied" : ""}.
      {state === "in_season" ? " Rosters are set at the draft." : ""}
    </>
  );
  const empty = q ? "No available hitter matches that search." : "Every hitter with a home run is rostered. Distances land a few hours after each game.";

  if (compact) {
    const phoneCols = ["HR", unit.abbr, "Long", "7d"];
    const phoneVals = (p: any) => [p.hr, fmtInt(p.feet), fmtInt(p.longest), fmtInt(p.last7Feet)];
    return (
      <>
        <Controls>
          {searchBox(q, setQ, "Search hitters")}
          <SelectBox label={lbSortLabel(LB_SORTS[sortIdx], unit)} onClick={() => setSort(LB_SORTS[(sortIdx + 1) % LB_SORTS.length].key)} />
        </Controls>
        <CountBar count={players.length} density={density} onDensity={setDensity} />
        {stacked ? (
          <>
            <ColHead cols={phoneCols} />
            {players.map((p: any, i: number) => (
              <RosterRow key={p.id} pos={primaryPos(p.positions)} name={p.name} team={p.team}
                sub={`${posList(p.positions).join(", ")}${p.il ? ` · ${p.il}` : ""} · Available`}
                vals={phoneVals(p)} boldIdx={sortIdx} zebra={i % 2 === 1} dim={!!p.il} />
            ))}
          </>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px]" style={{ minWidth: ADD_W + PHONE_NAME_W + phoneCols.length * PHONE_COL_W }}>
              <colgroup>
                <col style={{ width: ADD_W }} />
                <col style={{ width: PHONE_NAME_W }} />
                {phoneCols.map((c) => <col key={c} />)}
              </colgroup>
              <thead>
                <tr className="border-b border-border/70 bg-card text-[10px] font-bold text-muted-foreground">
                  <th aria-hidden />
                  <th className="pr-1.5 py-1.5 text-left">Hitter</th>
                  {phoneCols.map((c) => <th key={c} className="whitespace-nowrap px-1.5 py-1.5 text-right">{c}</th>)}
                </tr>
              </thead>
              <tbody>
                {players.map((p: any, i: number) => (
                  <tr key={p.id} className={`border-b border-border/50 ${i % 2 ? "bg-card" : ""} ${p.il ? "opacity-50" : ""}`}>
                    <td className="py-[5px]" />
                    <td className="pr-1.5 py-[5px]"><NameCell id={p.id} name={p.name} team={p.team} positions={p.positions} tag={p.il ?? undefined} extra={ownText(p)} /></td>
                    {phoneVals(p).map((v, j) => (
                      <td key={j} className={`whitespace-nowrap px-1.5 py-[5px] text-right tabular-nums ${j === sortIdx ? "font-bold text-primary" : ""}`}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {av.data && players.length === 0 && <div className="px-4 py-6 text-sm text-muted-foreground">{empty}</div>}
        <div className="px-4 pb-5 pt-2 text-[11px] text-muted-foreground">{note}</div>
      </>
    );
  }
  return (
    <Card>
      <DeskControls>
        {searchBox(q, setQ, "Search hitters")}
        <select value={sort} onChange={(e) => setSort(e.target.value as any)} className={selectCls}>
          {LB_SORTS.map((s) => <option key={s.key} value={s.key}>{lbSortLabel(s, unit)}</option>)}
        </select>
        <div className="ml-auto"><DensityToggle value={density} onChange={setDensity} /></div>
      </DeskControls>
      <div className="h-3" />
      <DeskTable groups={[{ label: "", span: 2 }, { label: "Season", span: 4 }, { label: "Recent", span: 1 }]}
        cols={[{ key: "add", label: "", width: `${ADD_W}px` }, { key: "player", label: "Hitter" }, { key: "feet", label: unit.title, align: "r", sep: true, width: `${DESK_COL_W}px` }, { key: "hr", label: "HR", align: "r", width: `${DESK_COL_W}px` }, { key: "long", label: "Longest", align: "r", width: `${DESK_COL_W}px` }, { key: "avg", label: "Avg ft", align: "r", width: `${DESK_COL_W}px` }, { key: "l7", label: "Last 7", align: "r", sep: true, width: `${DESK_COL_W}px` }]}
        rows={players.map((p: any) => ({
          key: p.id, dim: !!p.il, className: `${stacked ? "" : "[&>td]:py-[5px]"} [&>td:first-child]:px-0 [&>td:nth-child(2)]:pl-0`,
          cells: {
            add: "",
            player: <NameCell id={p.id} name={p.name} team={p.team} positions={p.positions} tag={p.il ?? undefined} stacked={stacked} />,
            feet: <b>{fmtInt(p.feet)}</b>, hr: p.hr, long: fmtInt(p.longest), avg: p.avgFt != null ? fmtInt(p.avgFt) : "-",
            l7: <span className={p.last7Feet > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>{p.last7Feet > 0 ? `+${fmtInt(p.last7Feet)}` : "0"}</span>,
          },
        }))}
        footer={av.data && players.length === 0 ? empty : undefined} />
      <div className="px-6 pb-4 pt-2 text-[11px] text-muted-foreground">{note}</div>
    </Card>
  );
}

// ── Playoff Draft ────────────────────────────────────────────────────────────

// Column order: the league's categories always display in this
// sequence, whichever subset the settings score. Anything not listed (a
// category added later) trails in settings order.
export { orderCats, orderAllCats };

const ASC_FIRST = new Set(["ERA", "WHIP", "L"]);
export { catLabel, fmtStat };

const fmtShort = (d: string) => `${fmtIsoWeekday(d)} ${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** Dynasty pools: MLB is the default board; Minors is every prospect FanRanked tracks; IL is today's injured list; Everyone is the whole universe. */
export type BoardPool = "mlb" | "minors" | "il" | "all";
const POOL_ITEMS: { key: BoardPool; label: string }[] = [{ key: "mlb", label: "MLB" }, { key: "minors", label: "Minors" }, { key: "il", label: "IL" }, { key: "all", label: "Everyone" }];
/** Add from the team page: when the shell passes this, Add and Claim go to My Team to pick the drop instead of opening the sheet. */
export function PlayoffAvailable(props: { leagueId: string; compact?: boolean; initialPool?: BoardPool | null; onAddViaTeam?: (a: AddViaTeam) => void; source?: BoardSource;
  /** Desktop, a season league: My Team's views down the left of the board (PlayersDesktop, Dec 10 2026). */ views?: boolean; offseason?: boolean }) {
  // Desktop: the approved "A. Toolbar and Views" board lives in PlayersDesktop; the phone list stays here.
  // `source`: a synced league's board, the same list over its own read.
  const { views, offseason, ...rest } = props;
  return props.compact ? <PlayersPhone {...rest} /> : <PlayersDesktop {...rest} views={views} offseason={offseason} />;
}

/**
 * The phone Players board's state and reads (moved here unchanged from AvailablePlayers.tsx PlayersPhone, Dec 2 2026), so
 * today's phone list and the hosted phone's Players screen (pages/hosted/phone/screens/players) run the same filters,
 * pages, watch list and adds. Every rule stays where it was: the server's board, usePlayerAdds, the filters module.
 */
/** A row's lead cell: H/AB, IP, or a prospect's level (`level` is its title: the level and his minor-league line). */
export type PlayerLead = { text: string; level?: string };
/** A row's +: add (green), claim (orange), off (a limit says no), locked (his game started); with its title and label. */
export type PlayerAddState = { kind: "add" | "claim" | "off" | "locked"; title: string; ariaLabel: string };

export function usePlayersBoard({ leagueId, initialPool, onAddViaTeam, source, read: readAsked = "gross", range: rangeAsked = "season" }: {
  leagueId: string; initialPool?: BoardPool | null; onAddViaTeam?: (a: AddViaTeam) => void; source?: BoardSource;
  /** The hosted phone look's Players Settings: the value read the rank and $ follow, and the stats range.
   *  Left out (today's phone list), the board reads Gross over the season, the same request as before.
   */
  read?: ValueView; range?: Exclude<Range, "post">;
}) {
  const hosted = !source;
  // A source's views take the Show chip (Default, Best Adds for You, Streamers, ...); the view the board opens on names its slot and level.
  const [viewKey, setViewKey] = useState<string | null>(source?.initialView ?? null);
  const [slot, setSlot] = useState<"H" | "P">(() => (source ? sourceViewFilters(source, source.initialView, "H").slot : "H"));
  const [rowsView] = usePlayerRows();
  const [pool, setPool] = useState<BoardPool>(() => (source ? sourceViewFilters(source, source.initialView, "H").level : initialPool ?? "mlb"));
  useEffect(() => { if (initialPool) setPool(initialPool); }, [initialPool]);
  const [q, setQ] = useState("");
  const qd = useDebounced(q, 250);
  // Phone: the search field shows when its chip is on or a query is typed.
  const [searchOpen, setSearchOpen] = useState(false);
  const [pos, setPos] = useState("");
  const [team, setTeam] = useState("");
  const [view, setView] = useState<"ytd" | "post">("ytd");
  // Scope: available players, or the whole playoff universe with owners. "fa" is
  // Available, free agents plus players on waivers, and its chip says so. On Pitchers the Streams chip became Probable Pitchers (starters by announced starts this week);
  // on Hitters it reads Streamers and keeps the need-weighted streaming list (StreamsPanel), which ranks by games.
  const [scope, setScope] = useState<"fa" | "all" | "watch" | "streams" | "probables">("fa");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const { toast } = useToast();
  // Speed pass: a new search, filter, scope or pool keeps the last list on screen, dimmed, until the next lands.
  // Server-side pages: the phone asks for fifty rows at a time with the same params as the desktop.
  const probables = scope === "probables" && slot === "P";
  const sv = source ? sourceViewFilters(source, viewKey, slot) : null;
  // A source's phone (league look Round 2): Filters and Columns open sheets, and Hide Draftees sits in Filters.
  const fourNumbers = source?.phone ?? null;
  const [sheetOpen, setSheetOpen] = useState<"filters" | "columns" | null>(null);
  const [hideDraftees, setHideDraftees] = useState(false);
  const [, setPickTick] = useState(0);
  const filters: Filters = sv
    ? { ...sv, level: pool, pos: pos || sv.pos, team: team || sv.team, sort: sort ?? sv.sort, ...(hideDraftees ? { hideDraftees: true } : {}) }
    : { ...defaultFilters(slot), range: view === "post" ? "post" : rangeAsked, show: scope === "all" || scope === "streams" ? "all" : scope === "watch" ? "watch" : "avail", level: pool, pos: probables && !pos ? "SP" : pos, team, sort: sort ?? (probables ? { key: "gs7", dir: -1 } : readDefaultSort(readAsked)) };
  const [pageNo, setPageNo] = useState(1);
  const base = source ? source.url : `/api/hosted/leagues/${leagueId}/fun/available?`;
  const pageKey = `${filterKey(filters)}|${qd}`;
  useEffect(() => { setPageNo(1); }, [pageKey]);
  const urlFor = (n: number) => base + boardParams(filters, { page: n, pageSize: PAGE_SIZE, q: qd });
  const url = urlFor(pageNo);
  const av = useQuery<any>({ queryKey: [url], placeholderData: keepPreviousData, enabled: scope !== "streams" });
  const read: ValueView = boardValueRead(readAsked, { points: av.data?.format === "points", playoffDraft: av.data?.kind === "playoff_draft", noDollars: !!av.data?.noDollars });
  const qc = useQueryClient();
  const total: number = Number(av.data?.total ?? 0);
  useEffect(() => {
    if (!av.data || av.isPlaceholderData || pageNo * PAGE_SIZE >= total) return;
    void qc.prefetchQuery({ queryKey: [urlFor(pageNo + 1)], staleTime: 60_000 });
  }, [url, av.data, av.isPlaceholderData]); // eslint-disable-line react-hooks/exhaustive-deps
  const stale = av.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity";
  const dynasty = av.data?.kind === "dynasty" || !av.data;
  const { watched, flipWatch } = usePlayersWatch({ leagueId, hosted, base, serverUses: scope === "watch" || sort?.key === "watch" });
  // Playoff readiness A3: Streams is a dynasty scope (the server refuses it elsewhere); playoff leagues get the three others.
  const canProbables = (av.data?.capabilities ?? []).includes("probables");
  const scopeItems = [{ key: "fa", label: "Available" }, { key: "all", label: "All Players" }, { key: "watch", label: "Watching" },
    ...(slot === "P" ? (canProbables || dynasty ? [{ key: "probables", label: "Probable Pitchers" }] : []) : dynasty ? [{ key: "streams", label: "Streamers" }] : [])] as { key: "fa" | "all" | "watch" | "streams" | "probables"; label: string }[];
  // The pool chips are a dynasty thing; a playoff league's field is its own pool.
  // Each chip carries its pool's size for this slot and scope.
  const poolCounts: Record<string, number> | undefined = av.data?.poolCounts;
  const poolItems = dynasty && scope !== "streams" ? POOL_ITEMS.map((it) => ({ ...it, label: poolCounts?.[it.key] != null ? `${it.label} ${poolCounts[it.key].toLocaleString()}` : it.label })) : [];
  const minorsView = dynasty && pool === "minors";
  const players: any[] = av.data?.players ?? [];
  const format: "points" | "roto" = av.data?.format ?? "points";
  const slotCats: string[] = orderCats(av.data?.slotCats ?? [], slot);
  const started = !!av.data?.latestRound;
  const showPost = started && view === "post";
  const playoffLeague = av.data?.kind === "playoff_draft";
  // Once the playoffs start, a Playoff Draft opens on its playoff stats, ranked and sorted by playoff points.
  const postDefaulted = useRef(false);
  useEffect(() => {
    if (postDefaulted.current || !av.data) return;
    postDefaulted.current = true;
    if (playoffLeague && started && view === "ytd") setView("post");
  }, [av.data, playoffLeague, started, view]);
  const fieldTeams: string[] = av.data?.fieldTeams ?? [];
  // Player pool: a locked chip that says which clubs the league draws from. A fact, not a filter.
  const leaguePool: { mode: string; label: string; short: string | null; teams: string[] | null } | null = av.data?.leaguePool ?? null;
  const posOptions = slot === "H" ? HIT_POS : PIT_POS;
  const switchSlot = (s: "H" | "P") => {
    setSlot(s); setPos(""); setSort(null); setScope((sc) => (sc === "streams" && s === "P" ? "probables" : sc === "probables" && s === "H" ? "streams" : sc));
    // A source's view that is one side only (Streamers, Bat Streamers) gives way to the first view on the other side.
    if (source && viewKey && sourceViewFilters(source, viewKey, s).slot !== s) setViewKey(null);
  };
  const pickView = (k: string) => {
    if (!source) return;
    const b = sourceViewFilters(source, k, slot);
    setViewKey(k); setSlot(b.slot); setPool(b.level); setPos(""); setTeam(""); setSort(null);
  };
  const sourceViews = source ? source.views(slot) : [];
  // A source's ranked list (Best Adds for You, Streamers, Bat Streamers): its number and words, sent with the page.
  const listCol: { label: string; note?: string; starts?: boolean } | null = av.data?.listCol ?? null;
  const showStarts = probables || !!listCol?.starts;
  const availScope = source ? filters.show === "avail" : scope === "fa";

  // Every column sortable: stat columns come from the league's own
  // categories for this slot; Team / Pos / G / Next always present.
  // A prospect with no MLB line shows his minor-league line in the same columns; the lead cell names the level.
  const statVal = (p: any, c: string): number | null =>
    showPost ? (c === "PTS" ? p.points : p.cats?.[c] ?? null) : p.ytd?.[c] ?? milbVal(p, c);
  // Every category the league scores, on the phone too, the way the roster's stat line does.
  const shownCats = slotCats;
  // A Playoff Draft's season view keeps $ (its board's points are playoff points); its playoff view leads with them.
  const ptsValue = format === "points" && (!playoffLeague || showPost);
  // After the lead (H/AB, IP or a prospect's level), each category once, as the desktop board: a league that scores IP
  // shows a pitcher's innings in the lead only, so the IP head and the IP column never share a key.
  const statKeys: string[] = boardStatColumns(shownCats, slot, { minors: minorsView, points: showPost && format === "points" && !ptsValue }).stats;
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const clickSort = (key: string) => {
    const textCol = key === "player" || key === "next" || key === "status";
    const rankCol = key === "rank" || key === "watch" || SOURCE_RANK_SORTS.has(key);
    const defDir: 1 | -1 = textCol || rankCol ? 1 : ASC_FIRST.has(key) ? 1 : -1;
    setSort((s) => (s?.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: defDir }));
  };
  const sorted = players;

  // Fifty a page; a new search, filter, scope or sort starts at page one.
  const pager = pageSlice(total, Number(av.data?.page ?? pageNo));
  const topRef = useRef<HTMLDivElement | null>(null);
  const goPage = (n: number) => {
    setPageNo(Math.min(Math.max(1, n), pager.pages));
    const el = topRef.current;
    if (el && typeof window !== "undefined") { const y = el.getBoundingClientRect().top + window.scrollY - 96; if (window.scrollY > y) window.scrollTo({ top: Math.max(0, y) }); }
  };
  const note = av.data?.fieldPending
    ? "No MLB team is in the playoff race right now."
    : av.data?.fieldNote && !showPost
      ? av.data.fieldNote
    : showPost
      ? `Postseason ${format === "roto" ? "category lines" : "points"} under this league's settings. Eliminated players are dimmed.`
      : av.data?.kind === "dynasty"
        ? minorsView
          ? `Every prospect ${siteName()} tracks, in site consensus order. The columns show this season's minor-league line at his highest level; a prospect with big-league time shows his MLB line instead. Player Values price a player once he has 30 PA or 10 IP in the majors.`
          : `Year-to-date ${av.data?.statsSeason ?? new Date().getFullYear()} MLB stats in this league's categories. $ (Gross) is what his accumulated line has been worth under this league's scoring, and a player can never cost more than the roster slot he filled while he played. $ Rate is the same line paced to a full season (650 PA, 180 IP for a starter, 65 for a reliever) and priced like a full-time player, shown from 200 PA or 40 IP. $ Net adds a replacement-level player for the playing time he missed. # ranks accumulated production across all of MLB${availScope ? ", so gaps are rostered players" : ""}. A player with no # has no price yet (under 30 PA or 10 IP this season, or out all year); he sits after the priced players in site consensus order.`
        : `${av.data ? `Year-to-date ${new Date().getFullYear()} MLB stats in this league's categories. # is the Player Values rank across the whole playoff field${scope === "fa" ? ", so gaps are rostered players" : ""}.` : ""}${started ? " Switch to Postseason for October production." : " The league's scoring takes over once October starts."}`;
  const empty = av.isLoading ? "Loading the player pool." : qd ? `No player matches "${qd}".` : pos || team ? "No available player matches those filters." : av.data?.fieldPending ? "No teams in the race." : av.data?.kind === "dynasty" ? (pool === "il" ? "Nobody on the injured list is unrostered." : pool === "minors" ? "Every prospect is rostered." : "Every player in the pool is rostered.") : "Every player on the field is rostered.";

  const { roster, limitReason, budgetLine, claimFor, canAdd, startAdd, sheet } = usePlayerAdds({ leagueId, data: av.data, list: sorted, onAddViaTeam, off: !hosted });
  // Phone: the roster's phone row, a column band over rows of name block plus
  // game line, and the stat line under each on the roster's column weights.
  const pitcher = slot === "P";
  const visible = sorted;
  const statCell = (p: any, c: string) => (c === "PTS" ? fmtPts(p.points) : fmtStat(c, statVal(p, c)));
  const leadKey = pitcher ? "IP" : "AB";
  // Phone: one tight row per player. Star, a 44 by 40 Add button, the name on one line over
  // team, every position and the next game, then # and $ at the right; under it the stat line on the band's grid.
  const bandCols = [minorsView ? "Lvl" : pitcher ? "IP" : "H/AB", ...statKeys.map((c) => (c === "PTS" ? "Pts" : catLabel(c, sctx)))];
  const bandKeys = [leadKey, ...statKeys];
  // Past eleven cells the band wraps into two rows; the lead cell is 50px (phoneBand in ./phoneRow).
  // The next unplayed game: today's if it has not started, else tomorrow's.
  const nextGame = (p: any) => {
    const t = p.games?.today;
    if (t && !t.live && !t.final) return t;
    if (p.games?.tomorrow) return p.games.tomorrow;
    return !t && p.next && p.next.date > etToday() ? p.next : null;
  };
  const clock = (iso: string | null | undefined) => (iso ? fmtTime(iso).replace(/\s?[AP]M$/i, "") : "");
  // The weekday a next-day add lands on, for the orange button's second line.
  const effDay = fmtIsoWeekday(shiftDay(etToday(), 1));
  // The rows' shared reads: today's phone list and the hosted phone's Players screen both draw from these,
  // so the two never drift. The lead cell: H/AB or IP from the MLB line; for a prospect without one, his minor-league
  // level (the columns then carry that line).
  const leadFor = (p: any): PlayerLead => (!p.hasLine && p.milb?.level ? { text: p.milb.level, level: `${p.milb.level}: ${p.milb.line}` } : pitcher ? { text: p.ytd?.IP != null ? fmtStat("IP", p.ytd.IP) : "-" } : { text: p.ytd?.AB != null ? `${fmtInt(p.ytd?.H ?? 0)}/${fmtInt(p.ytd.AB)}` : "-/-" });
  // The +: green for a free agent and orange for a player on waivers. When the move lands and the day a held player clears waivers
  // are in the label and the title. Gray when a limit says no; a lock when his game started and the add
  // cannot wait. Null: no + (another team's player, or no adds here).
  const addFor = (p: any): PlayerAddState | null => {
    if (p.owner && !p.addable) return null;
    if (!canAdd) return null;
    const claim = claimFor(p);
    const label = gutterLabel(claim);
    const kind = claim ? "claim" : "add";
    const waiverNote = `${claim && p.waiversUntil ? ` (on waivers until ${waiversClearDay(p.waiversUntil)})` : claim ? " (on waivers)" : ""}${p.waiversSet ? `. ${WAIVERS_SET_LINE}` : ""}`;
    if (limitReason) return { kind: "off", title: limitReason, ariaLabel: `${label} ${p.name}: ${limitReason}` };
    if (p.locked && onAddViaTeam) return { kind, title: `${p.name}'s game has started: the ${claim ? "claim" : "add"} runs after midnight Eastern, effective ${effDay}${waiverNote}`, ariaLabel: `${label} ${p.name}, effective ${effDay}` };
    if (p.locked) return { kind: "locked", title: "Game started: available again tomorrow", ariaLabel: "Locked" };
    return { kind, title: claim ? `Claim ${p.name}${waiverNote}` : `Add ${p.name}`, ariaLabel: claim ? `Claim ${p.name}${waiverNote}` : `Add ${p.name}` };
  };
  // The count line: how many, and the adds limit or budget. The off-season and best ball notes are facts, not errors
  // (gray and short); other limits are red.
  const countWords = players.length ? (qd ? `${total.toLocaleString()} ${total === 1 ? "player matches" : "players match"} "${qd}"` : `${total.toLocaleString()} ${availScope ? "Available" : total === 1 ? "player" : "players"}`) : "";
  const limitLine: { text: string; red: boolean } | null = limitReason || budgetLine
    ? { text: limitReason === ADDS_CLOSED_MESSAGE ? "Adds closed in the off-season" : limitReason === BEST_BALL_MOVES_CLOSED ? "Best ball: draft and hold, no adds" : limitReason ?? budgetLine ?? "", red: !!limitReason && limitReason !== ADDS_CLOSED_MESSAGE && limitReason !== BEST_BALL_MOVES_CLOSED }
    : null;
  // Probable Pitchers: clubs name starters about five days ahead, so the week's later days fill in as it goes.
  const probThrough: string | null = av.data?.probablesThrough ?? null;
  const probNote = showStarts && av.data?.window7 ? `Announced starts ${fmtShort(av.data.window7.from)} to ${fmtShort(av.data.window7.to)}. ${!probThrough ? "No probable starters are named for this week yet; clubs name them about five days ahead." : probThrough < av.data.window7.to ? `Clubs name probable starters about five days ahead, so starts after ${fmtShort(probThrough)} are not known yet.` : ""}`.trim() : null;
  return { read, range: rangeAsked, hosted, viewKey, setViewKey, slot, setSlot, rowsView, pool, setPool, q, setQ, qd, searchOpen, setSearchOpen, pos, setPos, team, setTeam, view, setView, scope, setScope, sort, setSort, toast, probables, sv, fourNumbers, sheetOpen, setSheetOpen, hideDraftees, setHideDraftees, setPickTick, filters, pageNo, setPageNo, base, pageKey, urlFor, url, av, qc, total, stale, dynasty, watched, flipWatch, canProbables, scopeItems, poolCounts, poolItems, minorsView, players, format, slotCats, started, showPost, playoffLeague, postDefaulted, fieldTeams, leaguePool, posOptions, switchSlot, pickView, sourceViews, listCol, showStarts, availScope, statVal, shownCats, ptsValue, statKeys, sctx, clickSort, sorted, pager, topRef, goPage, note, empty, roster, limitReason, budgetLine, claimFor, canAdd, startAdd, sheet, pitcher, visible, statCell, leadKey, bandCols, bandKeys, nextGame, clock, effDay, probThrough, probNote, leadFor, addFor, countWords, limitLine };
}

function PlayersPhone({ leagueId, compact = true, initialPool, onAddViaTeam, source }: { leagueId: string; compact?: boolean; initialPool?: BoardPool | null; onAddViaTeam?: (a: AddViaTeam) => void; source?: BoardSource }) {
  const { hosted, viewKey, slot, rowsView, pool, setPool, q, setQ, qd, searchOpen, setSearchOpen, pos, setPos, team, setTeam, view, setView, scope, setScope, sort, sv, fourNumbers, sheetOpen, setSheetOpen, setHideDraftees, setPickTick, filters, av, total, stale, watched, flipWatch, scopeItems, poolItems, minorsView, players, slotCats, started, fieldTeams, leaguePool, posOptions, switchSlot, pickView, sourceViews, listCol, showStarts, availScope, ptsValue, statKeys, sctx, clickSort, pager, topRef, goPage, note, empty, roster, limitReason, budgetLine, claimFor, canAdd, startAdd, sheet, pitcher, visible, statCell, bandCols, bandKeys, nextGame, clock, probNote, leadFor, addFor, countWords, limitLine } = usePlayersBoard({ leagueId, initialPool, onAddViaTeam, source });
  const swipeHead = useRef<HTMLDivElement>(null);

  // The lead cell: H/AB or IP from the MLB line; for a prospect without one, his minor-league level (the columns then carry that line).
  const leadOf = (p: any) => { const l = leadFor(p); return l.level ? <span className="font-semibold text-muted-foreground" title={l.level}>{l.text}</span> : l.text; };
  const outTag = (p: any) => (started && !p.alive ? <span className="ml-1 rounded border border-border px-1 text-[10px] font-bold text-muted-foreground">Out</span> : null);
  // Just a plus, green for a free agent and orange for a player on waivers, on the same 44 by 40 target.
  // When the move lands and the
  // day a held player clears waivers are in the label and the title.
  const phoneAddBtn = (p: any) => {
    const a = addFor(p);
    if (!a) return null;
    if (a.kind === "locked") return <span className="flex h-10 w-11 shrink-0 items-center justify-center text-muted-foreground/60" title={a.title} aria-label={a.ariaLabel}><Lock className="h-4 w-4" /></span>;
    if (a.kind === "off") return <AddPlus phone tone="off" title={a.title} ariaLabel={a.ariaLabel} />;
    return <AddPlus phone tone={a.kind} onClick={() => startAdd(p)} title={a.title} ariaLabel={a.ariaLabel} />;
  };
  const phoneStar = (p: any) => {
    const on = watched.has(p.id);
    return (
      <button type="button" data-no-touch-target="" onClick={() => flipWatch(p)} aria-pressed={on} aria-label={on ? `Stop watching ${p.name}` : `Watch ${p.name}`} title={on ? "On your favorites list" : "Add to favorites"}
        className={`${HIT} flex h-[18px] w-[18px] shrink-0 items-center justify-center ${on ? "text-amber-500" : "text-muted-foreground/60 hover:text-amber-500"}`}>
        <Star className="h-[18px] w-[18px]" fill={on ? "currentColor" : "none"} />
      </button>
    );
  };
  // The row's own marks: injury or IL tag, prospect, minors. No lock glyph here; the Add button says when a move lands.
  const phoneMarks = (p: any) => (
    <>
      {p.injuryTag ? <InjuryTagBadge tag={p.injuryTag} /> : p.onIl && <span className="inline-flex h-4 shrink-0 items-center justify-center rounded bg-destructive px-1 text-[10px] font-bold leading-none text-white" title="On the injured list" aria-label="On the injured list">IL</span>}
      <ProspectMarks p={p} />
    </>
  );
  // Compact rows: one 38px row a player. The star or +, the full name
  // and the team badge stay put on the left; value, rank, H/AB or IP and every category slide under a header that
  // slides with them and stays pinned to the top.
  const swipeCols = `180px 40px 38px ${pitcher ? "44px" : "66px"} repeat(${statKeys.length}, 46px)`;
  const frozen = "sticky left-0 z-[1] flex h-full items-center gap-1.5 bg-background pl-2 shadow-[1px_0_0_hsl(var(--border))]";
  const zebraSolid = "bg-[linear-gradient(hsl(var(--muted)/0.4),hsl(var(--muted)/0.4))]";
  const headBtn = (key: string, label: string, align = "text-center") => (
    <button key={key} type="button" data-no-touch-target="" onClick={() => clickSort(key)} className={`h-[28px] ${align} ${sort?.key === key || (key === "rank" && !sort) ? "bg-primary/10 text-foreground" : ""}`}>{label}</button>
  );
  const compactList = (
    <div ref={topRef} aria-busy={av.isPlaceholderData || undefined} className={stale}>
      <div className="sticky top-0 z-10 overflow-hidden border-y border-border/70 bg-muted" ref={swipeHead}>
        <div className="grid h-[28px] w-max min-w-full items-center text-[10.5px] font-bold text-muted-foreground tabular-nums" style={{ gridTemplateColumns: swipeCols }}>
          <span className={`${frozen} !bg-muted`}>{pitcher ? "Pitcher" : "Hitter"}</span>
          {ptsValue ? headBtn("points", "Pts", "pr-2 text-right") : av.data?.noDollars ? headBtn("overall", "Ovr", "pr-2 text-right") : headBtn("rank", "$", "pr-2 text-right")}
          <span className="text-center">#</span>
          <span className="text-center">{minorsView ? "Lvl" : pitcher ? "IP" : "H/AB"}</span>
          {statKeys.map((c) => headBtn(c, c === "PTS" ? "Pts" : catLabel(c, sctx)))}
        </div>
      </div>
      <div className="no-scrollbar overflow-x-auto" onScroll={(e) => { if (swipeHead.current) swipeHead.current.scrollLeft = e.currentTarget.scrollLeft; }}>
        {visible.map((p: any, i: number) => {
          // A small + stands in for the Add or Claim button when a move can be made now; otherwise the star.
          const canMove = canAdd && !limitReason && !p.locked && !(p.owner && !p.addable);
          const other = qd && p.kind && p.kind !== slot;
          const odd = i % 2 === 1;
          return (
            <div key={p.id} className={`grid h-[38px] w-max min-w-full items-center border-b border-border/60 text-[12px] tabular-nums ${odd ? "bg-muted/40" : ""} ${started && !p.alive ? "opacity-50" : ""}`} style={{ gridTemplateColumns: swipeCols }}>
              <span className={`${frozen} ${odd ? zebraSolid : ""}`}>
                {source ? source.action(p, "compact", av.data) : canMove ? (
                  <CompactPlus claim={claimFor(p)} onClick={() => startAdd(p)} ariaLabel={`${claimFor(p) ? "Claim" : "Add"} ${p.name}`} title={claimFor(p) ? `Claim ${p.name}` : `Add ${p.name}`} />
                ) : phoneStar(p)}
                <span className="whitespace-nowrap text-[12.5px] font-semibold"><PlayerName id={p.id} name={p.name} className={`${HIT} text-primary !max-w-none !overflow-visible`} noTouchTarget /></span>
                {p.team && <TeamBadge team={p.team} club={p.club} />}
              </span>
              <span className="pr-2 text-right font-bold">{ptsValue ? (p.points != null ? fmtPts(p.points) : "-") : av.data?.noDollars ? p.overallRank ?? "-" : p.dollars != null ? fmtMoney(Math.round(p.dollars)) : "-"}</span>
              <span className="text-center text-muted-foreground">{p.rank ?? "-"}</span>
              <span className="text-center">{other ? "" : leadOf(p)}</span>
              {statKeys.map((c) => <span key={c} className="text-center">{other ? "" : statCell(p, c)}</span>)}
            </div>
          );
        })}
      </div>
      <Pager {...pager} onPage={goPage} pad="px-4" />
    </div>
  );
  const phoneList = rowsView === "compact" ? compactList : (
    <div ref={topRef} aria-busy={av.isPlaceholderData || undefined} className={stale}>
      <PhoneBandHeader cols={bandCols.map((c, i) => ({ label: c, key: bandKeys[i] }))} sortKey={sort?.key} sortArrow={sort?.dir === 1 ? UP : DOWN} onSort={clickSort} />
      {visible.map((p: any, i: number) => {
        const g = nextGame(p);
        return (
          <PhonePlayerRow key={p.id} zebra={i % 2 === 1} dim={started && !p.alive}
            star={hosted ? phoneStar(p) : null}
            action={source ? source.action(p, "phone", av.data) : p.owner && !p.addable ? null : phoneAddBtn(p)}
            name={<><PlayerName id={p.id} name={p.name} className={`${HIT} !max-w-none !overflow-visible`} noTouchTarget />{outTag(p)}{qd && p.kind && <span className="ml-1.5 rounded border border-border px-1 align-[2px] text-[10px] font-bold text-muted-foreground">{p.kind === "P" ? "Pitcher" : "Hitter"}</span>}</>}
            meta={<>
              {p.team && <TeamBadge team={p.team} club={p.club} />}
              <span className="whitespace-nowrap">{posList(p.positions).join(", ")}</span>
              {phoneMarks(p)}
              {p.owner && <span className="whitespace-nowrap font-semibold">· {p.owner}</span>}
              {p.owner && p.salary && <span className="whitespace-nowrap">· {PLAYER_COST_HEAD.salary} {p.salary}</span>}
              {!p.owner && p.pickup && <span className="whitespace-nowrap">· {PICKUP_SURPLUS_HEAD} <b className={`font-semibold ${p.pickup.tone === "neg" ? "text-destructive" : "text-primary"}`}>{p.pickup.cell}</b> {p.pickup.sub}</span>}
              {listCol && p.listValue != null && <span className="whitespace-nowrap"><span className="text-muted-foreground/60" aria-hidden>· </span>{listCol.label} <b className="font-semibold text-foreground tabular-nums">{p.listValue}</b></span>}
              {showStarts ? (
                <span className="whitespace-nowrap">
                  <span className="text-muted-foreground/60" aria-hidden>· </span>
                  {p.starts7?.length ? <><b className="font-semibold text-foreground tabular-nums">{p.starts7.length}</b> {p.starts7.length === 1 ? "start" : "starts"}: {p.starts7.map((x: any) => `${fmtIsoWeekday(x.date)} ${x.home ? "v" : "@"} ${x.opp ?? "TBD"}`).join(", ")}</> : "No start announced"}
                </span>
              ) : g && (
                <span className="inline-flex items-center gap-[5px] whitespace-nowrap">
                  <span className="text-muted-foreground/60" aria-hidden>·</span>
                  <span>{g.home ? "v" : "@"}</span>
                  {g.opp && <TeamBadge team={g.opp} />}
                  <span>{fmtIsoWeekday(g.date)}{g.start ? ` ${clock(g.start)}` : ""}</span>
                </span>
              )}
            </>}
            right={
              <button type="button" data-no-touch-target="" onClick={() => clickSort("rank")} aria-label="Sort by rank" title={p.rate != null ? `$${Math.round(p.rate)} at his 162-game pace` : undefined} className={`${HIT} shrink-0 text-right leading-[1.15] tabular-nums`}>
                <span className={`block text-[12px] ${sort?.key === "rank" ? "font-bold text-foreground" : "text-muted-foreground"}`}>#{p.rank ?? "-"}</span>
                {ptsValue ? (p.points != null && <span className="block text-[15px] font-bold text-foreground">{fmtPts(p.points)} <span className="text-[11px] font-semibold text-muted-foreground">pts</span></span>) : p.dollars != null && <span className="block text-[15px] font-bold text-foreground">{fmtMoney(Math.round(p.dollars))}</span>}
              </button>
            }
            // A search looks at both sides: a row from the other side has no line under this band.
            cells={qd && p.kind && p.kind !== slot ? null : [leadOf(p), ...statKeys.map((c) => statCell(p, c))]} />
        );
      })}
      <Pager {...pager} onPage={goPage} pad="px-4" />
    </div>
  );
  // A source's phone: a name and four sortable numbers (the Columns sheet offers the rest).
  const boardCtx: BoardContext = { view: qd ? null : filters.view ?? null, board: av.data, slot, filters, setFilters: (update) => setHideDraftees(!!update(filters).hideDraftees) };
  const offered = fourNumbers?.columns(boardCtx, slotCats) ?? null;
  const shownKeys = offered ? pickedColumns(offered.all.map((c) => c.key), offered.first, readColumns(slot)) : [];
  const shown = offered ? shownKeys.map((k) => offered.all.find((c) => c.key === k)!) : [];
  const sortedKey = (sort ?? sv?.sort)?.key;
  const sortedArrow = (sort ?? sv?.sort)?.dir === 1 ? UP : DOWN;
  const fourNameW = useRowNameW(visible.map((p: any) => p.name), 14, 150);
  const togglePick = (key: string) => {
    const next = shownKeys.includes(key) ? shownKeys.filter((k) => k !== key) : [...shownKeys, key].slice(-4);
    if (next.length) { writeColumns(slot, next); setPickTick((t) => t + 1); }
  };
  const fourList = !fourNumbers ? null : (
    <div ref={topRef} aria-busy={av.isPlaceholderData || undefined} className={`overflow-x-auto ${stale}`}>
      <PhoneFourHead label={viewKey === "prospects" ? "Prospect" : pitcher ? "Pitcher" : "Hitter"} cols={shown} nameW={fourNameW + 36} sortKey={sortedKey} sortArrow={sortedArrow} onSort={clickSort} />
      {visible.map((p: any) => (
        <PhoneFourRow key={p.id} nameW={fourNameW + 36} tint={!!source?.tint?.(p)}
          action={source?.action(p, "compact", av.data)}
          name={<PlayerName id={p.id} name={p.name} className={`${HIT} !max-w-none !overflow-visible`} noTouchTarget />}
          sub={<>
            {p.team && <TeamBadge team={p.team} club={p.club} />}
            <span className="whitespace-nowrap">{posList(p.positions).join(", ")}</span>
            {p.age != null && <span className="whitespace-nowrap">· {fmtAge(p.age)}</span>}
            {phoneMarks(p)}
            {fourNumbers.sub?.(p, boardCtx)}
          </>}
          cells={shown.map((c) => ({ key: c.key, on: !!c.sortKey && c.sortKey === sortedKey, value: c.cell(p) }))} />
      ))}
      <Pager {...pager} onPage={goPage} pad="px-4" />
    </div>
  );
  const table = fourList ?? (scope === "streams" ? <StreamsPanel leagueId={leagueId} slot={slot} compact={compact} /> : phoneList);
  const band = source?.band?.(boardCtx) ?? null;

  // The hosted tool row's chips; on a four-number phone they sit in the Filters sheet.
  const toolChips = (
    <>
      {!fourNumbers && <Chip active={searchOpen || !!q} onClick={() => { if (searchOpen && q) setQ(""); setSearchOpen((v) => !v); }} label="Search players"><Search className="h-3.5 w-3.5" /></Chip>}
      {source
        ? <ChipSelect label="Show" bare allLabel={null} value={viewKey ?? sourceViews[0]?.key ?? ""} options={sourceViews.map((v) => ({ value: v.key, label: v.label }))} onChange={pickView} />
        : <ChipSelect label="Show" bare allLabel={null} value={scope} options={scopeItems.map((it) => ({ value: it.key, label: it.label }))} onChange={(v) => setScope(v as typeof scope)} />}
      <ChipSelect label="Pos" value={pos} options={posOptions.map((p) => ({ value: p, label: p }))} onChange={setPos} />
      {leaguePool && <span className={`${chipCls(true)} cursor-default`} title={`This league draws from ${leaguePool.label === "AL only" ? "the American League" : leaguePool.label === "NL only" ? "the National League" : `${leaguePool.teams?.length ?? 0} clubs`}`} aria-label={`Player pool: ${leaguePool.label}`}><Lock className="h-3 w-3" />{leaguePool.short}</span>}
      {poolItems.length > 0 && <ChipSelect label="Pool" bare allLabel={null} value={pool} options={poolItems.map((it) => ({ value: it.key, label: it.label }))} onChange={(v) => setPool(v as BoardPool)} />}
      <ChipSelect label="Team" value={team} options={[...(leaguePool ? [] : source?.teamChoices ?? []).map((c) => ({ value: c.key, label: c.label })), ...fieldTeams.map((t) => ({ value: t, label: t }))]} onChange={setTeam} />
    </>
  );

  return (
    <>
      {/* Slim Stack: one tool
          row (Hitters or Pitchers, what to show, position, search, then pool and team past the edge) and one count line.
          */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 pb-1.5 pt-2" role="group" aria-label="Filters">
        <span className="inline-flex h-8 shrink-0 rounded-full border border-border p-[2px]" role="group" aria-label="Player type">
          {([["H", "Hitters"], ["P", "Pitchers"]] as const).map(([k, l]) => (
            <button key={k} type="button" data-no-touch-target="" aria-pressed={slot === k} onClick={() => switchSlot(k)} className={`h-full rounded-full px-2.5 text-[12px] font-semibold ${slot === k ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`}>{l}</button>
          ))}
        </span>
        {fourNumbers ? (
          <span className="ml-auto flex shrink-0 gap-1.5">
            <Chip onClick={() => setSheetOpen("filters")} label="Filters" />
            <Chip onClick={() => setSheetOpen("columns")} label="Columns" />
          </span>
        ) : toolChips}
      </div>
      {!fourNumbers && (searchOpen || !!q) && <div className="flex gap-2 px-4 pb-2">{searchBox(q, setQ, "Find any player")}</div>}
      {started && (
        <div className="px-4 pb-1"><Segmented className="mx-4 mb-1 mt-2" items={[{ key: "ytd", label: "Year to Date" }, { key: "post", label: "Postseason" }]} value={view} onChange={setView as any} /></div>
      )}
      {fourNumbers && players.length > 0 && <div className="px-4 pb-1.5 text-[11.5px] text-muted-foreground"><b className="font-semibold text-foreground">{band?.count ?? `${total.toLocaleString()} ${availScope ? "Available" : total === 1 ? "player" : "players"}`}</b>{band?.note ? ` ${band.note}` : ""}</div>}
      {!fourNumbers && (players.length > 0 || limitReason || budgetLine) && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 pb-1.5 text-[11.5px] text-muted-foreground">
          <span className="whitespace-nowrap tabular-nums">{countWords}</span>
          {/* The off-season and best ball notes are facts, not errors: gray and short. Other limits stay red. Both wrap, never cut. */}
          {limitLine && <span className={`text-right ${limitLine.red ? "font-semibold text-destructive" : ""}`}>{limitLine.text}</span>}
        </div>
      )}
      {probNote && <div className="px-4 pb-1.5 text-[11px] text-muted-foreground">{probNote}</div>}
      {source?.notice}
      {av.isLoading && <div aria-hidden className="h-[22px]" />}
      {av.data?.proLocked ? <ProRow text={av.data.proLocked} /> : table}
      {av.isLoading && <BoardSkeleton compact />}
      {av.data && !av.data.proLocked && scope !== "streams" && players.length === 0 && (av.data.empty ? <EmptyState title={av.data.empty.title} line={av.data.empty.line} /> : <div className="px-4 py-6 text-sm text-muted-foreground">{empty}</div>)}
      <div className="px-4 pb-5 pt-2 text-[11px] text-muted-foreground">{[source?.foot?.(boardCtx) ?? note, listCol?.note, av.data?.categoryNote].filter(Boolean).join(" ")}{roster ? ` Your roster: ${roster.count} of ${roster.max}.` : ""}</div>
      {sheet}
      {sheetOpen === "filters" && (
        <Sheet title="Filters" onClose={() => setSheetOpen(null)}>
          <div className="flex flex-col gap-3 pb-2">
            {searchBox(q, setQ, "Find any player")}
            <div className="flex flex-wrap gap-1.5">{toolChips}</div>
            {band?.right}
          </div>
        </Sheet>
      )}
      {sheetOpen === "columns" && offered && (
        <Sheet title="Columns" onClose={() => setSheetOpen(null)}>
          <div className="flex flex-col gap-1 pb-2">
            <span className="text-[12px] text-muted-foreground">Pick up to four.</span>
            {offered.all.map((c) => (
              <label key={c.key} className="flex min-h-10 items-center gap-2 text-[14px]">
                <input type="checkbox" checked={shownKeys.includes(c.key)} onChange={() => togglePick(c.key)} className="accent-secondary" />{c.label}
              </label>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}
