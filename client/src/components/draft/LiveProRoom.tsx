/**
 * Draft Room Pro Table: the live Playoff Draft room as a stat table.
 *
 *   ProClockBar   one navy bar for the clock, the pick, who is up next and your next pick
 *   ProPool       Hitters or Pitchers, a stat table sorted by
 *                 projected playoff points (the rank is the projected-points rank in a points league): the club's next
 *                 series with the other side's probable starters, expected games, projected points, points per
 *                 game, then the season line (Season, Last 14 or Projected). MLB Only is on by default; minor
 *                 leaguers stay draftable with their Prospect tag. A phone gets one row per player.
 *   ProTeamCard   your picks with their projected points, your total against the league average
 *   ExposureCard  the clubs you hold and how many games each is expected to play
 *
 * A row opens the player card (room/RoomPlayerCard.tsx, the card every live room shares; the Pro Table's form is the
 * league player card in draft mode, DraftPlayerCard #2328, warmed when the room mounts).
 *
 * The numbers come from GET /api/hosted/drafts/:id/pool-stats (server/hosted/fun/draftRoomStats.ts), loaded
 * after the pool so the room draws first. Without them the room keeps its plain list.
 */
import { Fragment, memo, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { SlidersHorizontal, Search, Star } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TeamBadge } from "@/components/ui/team-badge";
import { DraftStatusTags } from "@/components/draft/DraftStatusTags";
import { useIsMobile } from "@/hooks/use-mobile";
import { roundOf, slotInRound, teamOnClock } from "@shared/mockDraft/order";
import { positionsOf, type DraftState, type PoolPlayer } from "@shared/mockDraft/types";
import { leagueOf } from "@shared/constants/mlbLeagueOf";
import { PhoneBandHeader, PhonePlayerRow } from "@/pages/hosted/fun/phoneRow";
import { UP, DOWN, HIT } from "@/pages/hosted/fun/AppShell";
import { clockSleepsLine } from "@shared/hosted/funDraftClock";
import { statusFilterDefaults } from "@shared/hosted/draftPoolFilter";

// ── Data ─────────────────────────────────────────────────────────────────────

export interface ClubRow {
  g: number; gm: number; reach: Record<"WC" | "DS" | "LCS" | "WS", number>; out: boolean; bye: boolean;
  next: { opp: string | null; round: string | null; date: string | null; home: boolean } | null;
  oppStarters: string[];
}
export interface ProStats {
  supported: true;
  asOf: string;
  pointsLeague: boolean;
  clubs: Record<string, ClubRow>;
  players: Record<string, (number | null)[]>;
  cols: { H: string[]; P: string[] };
}

/** The room's stats, fetched once the pool is in; null until then or when the league kind has none. */
export function useProStats(draftId: string | null | undefined): ProStats | null {
  const q = useQuery<any>({
    queryKey: [`/api/hosted/drafts/${draftId}/pool-stats`],
    enabled: !!draftId,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
  return q.data?.supported ? (q.data as ProStats) : null;
}

/** "loading" until the room's stats answer, "ok" with them, "none" when the kind has none or the load failed. */
export function useProStatsState(draftId: string | null | undefined): "loading" | "ok" | "none" {
  const q = useQuery<any>({ queryKey: [`/api/hosted/drafts/${draftId}/pool-stats`], enabled: !!draftId, staleTime: 5 * 60_000, refetchInterval: 5 * 60_000, retry: 1 });
  if (q.isError || (q.data && !q.data.supported)) return "none";
  return q.data ? "ok" : "loading";
}

// ── Clock sleeps (#2334): the draft's overnight window, in its own time zone (shared/hosted/funDraftClock.ts) ──
export { clockSleepsLine, sleepingUntil, zoneShort } from "@shared/hosted/funDraftClock";

export interface PlayerStats {
  /** Points per game played (hitters) or per appearance (pitchers); see perPlayed. */
  pitcher: boolean; ppg: number | null; share: number; proj: number | null;
  g: number; season: (number | null)[]; g14: number; l14: (number | null)[];
}
/**
 * Points per game he plays (Pts/G) or per appearance (Pts/App). The server's ppg is per TEAM game, so a starter
 * who takes one turn in five read about a fifth of his real per-start points.
 * Dividing by his share of team games turns it back into per game played; projected points are unchanged.
 */
export function perPlayed(perTeamGame: number | null, share: number): number | null {
  if (perTeamGame == null || !(share > 0)) return perTeamGame;
  return Math.round((perTeamGame / share) * 100) / 100;
}
export function statsFor(s: ProStats, id: string): PlayerStats | null {
  const r = s.players[id];
  if (!r) return null;
  const share = Number(r[2] ?? 0);
  return { pitcher: r[0] === 1, ppg: perPlayed(r[1], share), share, proj: r[3], g: Number(r[4] ?? 0), season: r.slice(5, 11), g14: Number(r[11] ?? 0), l14: r.slice(12, 18) };
}

/** How this room opens its Hide IL chip: the rule every draft room reads. */
const HIDE_IL_DEFAULT = statusFilterDefaults({ live: true, showProspects: false }).hideIl;
const PITCHER_POS = new Set(["P", "SP", "RP"]);
export const isPitcherPlayer = (p: PoolPlayer, st: PlayerStats | null): boolean =>
  st ? st.pitcher : positionsOf(p).length > 0 && positionsOf(p).every((x) => PITCHER_POS.has(String(x).toUpperCase()));

const RATE3 = new Set(["AVG", "OBP", "SLG", "OPS"]);
const RATE2 = new Set(["ERA", "WHIP"]);
function fmt(key: string, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "-";
  if (RATE3.has(key)) return v.toFixed(3).replace(/^0\./, ".");
  if (RATE2.has(key)) return v.toFixed(2);
  if (key === "K9" || key === "IP") return v.toFixed(1);
  return String(Math.round(v));
}
const COL_LABEL: Record<string, string> = { K9: "K/9" };
const fmtPts = (v: number | null | undefined) => (v == null ? "-" : v.toFixed(1));

type Range = "season" | "l14" | "proj";
/** The six stat cells for a range. Projected: the season rate carried over his share of the club's expected games. */
export function rangeCells(st: PlayerStats | null, club: ClubRow | undefined, cols: string[], range: Range): (number | null)[] {
  if (!st) return cols.map(() => null);
  if (range === "l14") return st.l14;
  if (range === "season") return st.season;
  const games = st.share * (club?.g ?? 0);
  return cols.map((k, i) => {
    const v = st.season[i];
    if (v == null || RATE3.has(k) || RATE2.has(k) || k === "K9") return v;
    return st.g > 0 ? Math.round((v / st.g) * games * 10) / 10 : null;
  });
}

// ── Side-by-side bands ────────────────────────────

export type Trend = "up" | "down" | null;
export interface BandRow {
  /** Playoff Projection: games he plays, points, points per game, then HR R RBI SB (hitter) or IP K W SV (pitcher). */
  proj: (number | null)[];
  /** 2026 Season: games, then AVG HR SB OPS (hitter) or ERA WHIP K/9 SV (pitcher). */
  season: (number | null)[];
  /** Last 14 Days: OPS (hitter) or ERA (pitcher), and whether it runs hotter or colder than his season. */
  l14: number | null; trend: Trend;
}
/** The three bands for one player. Projected counting stats are his season rate over his share of the club's expected
 *  games (rangeCells "proj"); projected K = K/9 times projected IP / 9. Pure. */
export function bandRow(st: PlayerStats | null, club: ClubRow | undefined, pitcher: boolean, cols: { H: string[]; P: string[] }): BandRow {
  if (!st) return { proj: [null, null, null, null, null, null, null], season: [null, null, null, null, null], l14: null, trend: null };
  const games = club && !club.out ? st.share * club.g : 0;
  const c = pitcher ? cols.P : cols.H;
  const at = (k: string) => c.indexOf(k);
  const pj = rangeCells(st, club, c, "proj");
  const pick = (arr: (number | null)[], k: string) => (at(k) >= 0 ? arr[at(k)] ?? null : null);
  if (pitcher) {
    const ip = pick(pj, "IP"), k9 = pick(st.season, "K9");
    const k = ip != null && k9 != null ? Math.round((k9 * ip) / 9 * 10) / 10 : null;
    const l14 = st.g14 > 0 ? pick(st.l14, "ERA") : null, era = pick(st.season, "ERA");
    const trend: Trend = l14 == null || era == null ? null : l14 <= era - 0.5 ? "up" : l14 >= era + 0.5 ? "down" : null;
    return { proj: [games, st.proj, st.ppg, ip, k, pick(pj, "W"), pick(pj, "SV")], season: [st.g, era, pick(st.season, "WHIP"), k9, pick(st.season, "SV")], l14, trend };
  }
  const l14 = st.g14 > 0 ? pick(st.l14, "OPS") : null, ops = pick(st.season, "OPS");
  const trend: Trend = l14 == null || ops == null ? null : l14 >= ops + 0.03 ? "up" : l14 <= ops - 0.03 ? "down" : null;
  return { proj: [games, st.proj, st.ppg, pick(pj, "HR"), pick(pj, "R"), pick(pj, "RBI"), pick(pj, "SB")], season: [st.g, pick(st.season, "AVG"), pick(st.season, "HR"), pick(st.season, "SB"), ops], l14, trend };
}

/** Column labels per band: hitter over pitcher in the mixed list, one side when the list is Hitters or Pitchers. */
export const BAND_LABELS = {
  proj: { H: ["G", "Pts", "Pts/G", "HR", "R", "RBI", "SB"], P: ["G", "Pts", "Pts/App", "IP", "K", "W", "SV"] },
  season: { H: ["G", "AVG", "HR", "SB", "OPS"], P: ["G", "ERA", "WHIP", "K/9", "SV"] },
  l14: { H: "OPS", P: "ERA" },
} as const;

// ── Clock bar ────────────────────────────────────────────────────────────────

const pad2 = (n: number) => String(n).padStart(2, "0");
function clockText(s: number): string { return `${Math.floor(s / 60)}:${pad2(s % 60)}`; }

/** The next pick after `from` that belongs to `team`, or null. */
export function nextPickOf(state: DraftState, team: number, from: number): number | null {
  const total = state.config.teams * state.config.rounds;
  for (let o = from; o <= total; o++) if (teamOnClock(o, state.config.teams, state.config.order) === team) return o;
  return null;
}

/** How far off the viewer's next pick is, from the picks their teams own now
 *  (traded picks follow the current owner), read under "Your Next Pick": "On the clock", "3.05 (up first)", "3.05 (next
 *  pick)", "3.05 (in 6 picks)", "Your picks are done". Null for a finished draft or a spectator (no picks list). Pure.
 */
export function turnLine(myPicks: readonly number[] | null | undefined, overall: number, status: string | undefined, complete: boolean, teams: number): string | null {
  if (!myPicks || complete || status === "complete") return null;
  let next: number | null = null;
  for (const o of myPicks) if (o >= overall && (next == null || o < next)) next = o;
  if (next == null) return "Your picks are done";
  const n = next - overall;
  if (n === 0 && status === "active") return "On the clock";
  const label = `${roundOf(next, teams)}.${pad2(slotInRound(next, teams))}`;
  if (n === 0) return `${label} (up first)`;
  if (n === 1) return `${label} (next pick)`;
  return `${label} (in ${n} picks)`;
}

export function ProClockBar({ state, overall, status, onClockNow, secondsLeft, onClockTeam, teamName, myTeam, onPickForMe, pickBusy, sleep, turn, autoDraft, onAutoDraftChange }: {
  /** Auto-draft: my picks go in two seconds after I'm up. */
  autoDraft?: boolean; onAutoDraftChange?: (on: boolean) => void;
  state: DraftState; overall: number; status?: string; onClockNow: boolean; secondsLeft: number | null; onClockTeam: string;
  teamName: (teamIndex: number) => string; myTeam: number | undefined;
  onPickForMe: () => void; pickBusy: boolean;
  /** The draft's clock-sleeps window (#2334); null ends mean none. */
  sleep?: { start: number | null; end: number | null; timezone: string | null } | null;
  /** turnLine for the viewer's team (desktop, always shown); absent for a spectator. */
  turn?: string | null;
}) {
  const now = Date.now();
  // Phone: no "#17 of 84"; the pinned bar under the list carries the overall pick, and the line stays one row at 360.
  const phone = useIsMobile();
  const sleeping = clockSleepsLine(now, status, sleep);
  const teams = state.config.teams, total = teams * state.config.rounds;
  const r = roundOf(overall, teams), s = slotInRound(overall, teams);
  const upNext: string[] = [];
  // A skipped pick on its last clock sits behind picks already made, so the board's next picks are not up next.
  for (let o = overall + 1; state.clockOverall == null && o <= Math.min(total, overall + 3); o++) {
    const t = teamOnClock(o, teams, state.config.order);
    upNext.push(`${t === myTeam ? "You" : teamName(t)} (${roundOf(o, teams)}.${pad2(slotInRound(o, teams))})`);
  }
  const mine = myTeam != null ? nextPickOf(state, myTeam, onClockNow ? overall + 1 : overall) : null;
  const headline = status === "complete" || state.complete ? "Draft complete"
    : status === "scheduled" ? "Draft not started" : status === "paused" ? "Paused" : onClockNow ? "You're on the Clock" : `${onClockTeam} is picking`;
  const showClock = status === "active" && secondsLeft != null && !sleeping;
  return (
    <div className="mb-1 flex flex-wrap items-stretch gap-x-5 gap-y-2 rounded-md bg-secondary px-3 py-2.5 text-secondary-foreground max-sm:flex-nowrap max-sm:gap-x-3" role={onClockNow ? "alert" : undefined} data-testid="pro-clock-bar">
      <div className="flex min-w-0 items-center gap-3">
        <span className={`flex min-w-[76px] items-center justify-center rounded-md px-2.5 py-1 font-display text-[30px] leading-none tabular-nums ${onClockNow ? "bg-primary text-primary-foreground" : "bg-white/10"} ${showClock && secondsLeft! <= 10 ? "text-red-200" : ""}`} data-testid="badge-timer">
          {showClock ? clockText(secondsLeft!) : "-"}
        </span>
        <span className="flex flex-col">
          <span className="text-[16px] font-bold leading-tight" data-testid="pro-clock-headline">{headline}</span>
          {sleeping && <span className="text-[12.5px] font-semibold" data-testid="pro-clock-sleeps">{sleeping}</span>}
          {!state.complete && <span className="text-[12px] tabular-nums opacity-80">{phone ? <>Round {r}, Pick {s}</> : <>Round {r}, Pick {s} · #{overall} of {total}</>}{mine != null ? <span className="sm:hidden"> · Next: {roundOf(mine, teams)}.{pad2(slotInRound(mine, teams))}</span> : null}</span>}
        </span>
      </div>
      {!state.complete && upNext.length > 0 && (
        <div className="hidden flex-col justify-center border-white/15 sm:flex sm:border-l sm:pl-5">
          <span className="text-[11px] font-semibold opacity-70">Up Next</span>
          <span className="text-[13px] font-semibold">{upNext.join(", ")}</span>
        </div>
      )}
      {turn && (
        <div className="hidden flex-col justify-center border-white/15 sm:flex sm:border-l sm:pl-5" data-testid="pro-turn">
          <span className="text-[11px] font-semibold opacity-70">Your Next Pick</span>
          <span className="whitespace-nowrap text-[15px] font-bold tabular-nums">{turn}</span>
        </div>
      )}
      {turn === undefined && mine != null && !state.complete && (
        <div className="hidden flex-col justify-center border-white/15 sm:flex sm:border-l sm:pl-5">
          <span className="text-[11px] font-semibold opacity-70">Your Next Pick</span>
          <span className="text-[13px] font-semibold tabular-nums">{roundOf(mine, teams)}.{pad2(slotInRound(mine, teams))}{mine > overall ? `, ${mine - overall} pick${mine - overall === 1 ? "" : "s"} from now` : ""}</span>
        </div>
      )}
      <span className="flex-1" />
      {/* Phone: how many picks until your turn, at a glance. */}
      {phone && !onClockNow && mine != null && !state.complete && status !== "complete" && (
        <div className="flex min-w-[64px] flex-col items-center justify-center rounded-md bg-white/10 px-2 py-1 text-center sm:hidden" data-testid="pro-picks-until">
          {mine - overall <= 0
            ? <><span className="font-display text-[22px] leading-none">Up</span><span className="text-[10.5px] font-semibold opacity-80">first</span></>
            : <><span className="font-display text-[26px] leading-none tabular-nums">{mine - overall}</span><span className="text-[10.5px] font-semibold opacity-80">{mine - overall === 1 ? "pick to you" : "picks to you"}</span></>}
        </div>
      )}
      {/* On a phone the queue card holds the auto-pick switch and the bottom bar the pick; the bar stays short. */}
      <div className="hidden flex-wrap items-center gap-3 sm:flex">
        {onAutoDraftChange && status !== "complete" && (
          <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold" title="Your picks go in 2 seconds after you're up, from your queue and then the best available.">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={!!autoDraft} onChange={(e) => onAutoDraftChange(e.target.checked)} data-testid="pro-auto-draft" />
            Auto-Draft My Picks
          </label>
        )}
        {status === "active" && (
          <Button size="sm" variant="outline" className="border-white/40 bg-transparent text-secondary-foreground hover:bg-white/10 hover:text-secondary-foreground" disabled={!onClockNow || pickBusy} onClick={onPickForMe} data-testid="button-pick-for-me">
            Pick for Me
          </Button>
        )}
      </div>
    </div>
  );
}

// ── Pages ──────────

/** Rows per page in a desktop draft room list. */
export const DRAFT_PAGE_SIZE = 25;

/** The page actually shown (clamped to the list) and its row range. Pure. */
export function pageWindow(total: number, page: number, size: number = DRAFT_PAGE_SIZE): { page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { page: p, pages, from: p * size, to: Math.min(total, (p + 1) * size) };
}

/** A page number that goes back to the first page whenever `key` (the list's search, filters and sort) changes. */
export function usePageFor(key: string): [number, (page: number) => void] {
  const [at, setAt] = useState({ key, page: 0 });
  return [at.key === key ? at.page : 0, (page: number) => setAt({ key, page })];
}

/** Prev / Next under a paged list: "26-50 of 340" and "Page 2 of 14". Hidden when one page holds it all. */
export function ListPager({ total, page, onPage, testId = "draft-pager" }: { total: number; page: number; onPage: (page: number) => void; testId?: string }) {
  const w = pageWindow(total, page);
  if (w.pages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5" data-testid={testId}>
      <Button size="sm" variant="outline" className="h-7 px-2.5 text-[12px]" disabled={w.page === 0} onClick={() => onPage(w.page - 1)} data-testid={`${testId}-prev`}>Prev</Button>
      <span className="text-[12px] tabular-nums text-muted-foreground">
        {w.from + 1}-{w.to} of {total.toLocaleString()} <span className="mx-1 text-muted-foreground/50" aria-hidden>·</span> Page {w.page + 1} of {w.pages}
      </span>
      <Button size="sm" variant="outline" className="h-7 px-2.5 text-[12px]" disabled={w.page >= w.pages - 1} onClick={() => onPage(w.page + 1)} data-testid={`${testId}-next`}>Next</Button>
    </div>
  );
}

// ── Pool ─────────────────────────────────────────────────────────────────────

const HIT_POS = ["ALL", "C", "1B", "2B", "3B", "SS", "OF", "DH"];
const PIT_POS = ["ALL", "SP", "RP"];
const OF_SET = new Set(["OF", "LF", "CF", "RF"]);
// Band columns sort as "pj:<i>" (Playoff Projection), "se:<i>" (2026 Season) and "l14".
type SortKey = "proj" | "rank" | "ppg" | "g" | number | `pj:${number}` | `se:${number}` | "l14";

/** The phone Draft button in the Players tab's Add button spot: 44 wide, an outline, gray when it is not your pick. */
// Your turn: a full green button. Not your turn: the outlined gray look, same size.
const PHONE_DRAFT_BTN = "h-10 w-11 shrink-0 rounded-lg border-[1.5px] border-primary bg-primary px-0 text-[12.5px] font-bold text-primary-foreground shadow-none hover:bg-primary/90 disabled:border-border disabled:bg-background disabled:text-muted-foreground/60 disabled:opacity-100";

/** A name for the phone row: the two-way hitter record's " DH" tail goes; the tab already says hitter or pitcher. */
const phoneName = (name: string) => name.replace(/\s+DH$/, "");

// Memoized: the room re-renders every second for the clock, and the table only changes with the pool, the queue
// and whether the Draft buttons are live. The room passes stable callbacks so the tick skips it.
export const ProPool = memo(function ProPool({ state, stats, sport, queued, onToggleQueue, draftButton, onOpen, minorsHidden = 0, onNeedMinors, onShowBoard }: {
  state: DraftState; stats: ProStats; sport: "baseball" | "football";
  /** Minor leaguers the server left out (MLB Only), and the call that loads them. */
  minorsHidden?: number; onNeedMinors?: () => void;
  /** Phone: open the draft board (the view switch row is hidden while the Pro Table is up). */
  onShowBoard?: () => void;
  queued: readonly string[]; onToggleQueue: (id: string) => void;
  draftButton: (id: string, cls?: string, noTouchTarget?: boolean) => ReactNode; onOpen: (p: PoolPlayer) => void;
}) {
  const isMobile = useIsMobile();
  // Hitters and pitchers in one list by default; the filters narrow it. Phone
  // and desktop share this filter state and its logic; only the controls differ (a sheet vs a toolbar).
  const [view, setViewState] = useState<"A" | "H" | "P">("A");
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [pos, setPos] = useState("ALL");
  // Team: the clubs in this draft's pool, which is the playoff field.
  const [team, setTeam] = useState("ALL");
  // Defaults: MLB Only on; Hide IL off, as in every room.
  const [mlbOnly, setMlbOnly] = useState(true);
  const [hideIl, setHideIl] = useState(HIDE_IL_DEFAULT);
  const [range, setRange] = useState<Range>("season");
  const defaultSort = { key: (stats.pointsLeague ? "proj" : "rank") as SortKey, dir: (stats.pointsLeague ? -1 : 1) as 1 | -1 };
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(defaultSort);
  // A stat column means a different stat for hitters and pitchers, so the mixed list sorts by rank, points or games.
  // In the mixed list a stat column means a different stat for hitters and pitchers: only the shared ones stay sorted.
  const sharedKey = (k: SortKey) => k === "proj" || k === "rank" || k === "ppg" || k === "g" || k === "pj:0" || k === "pj:1" || k === "pj:2" || k === "se:0";
  const setView = (v: "A" | "H" | "P") => { setViewState(v); setPos("ALL"); if (v === "A" && !sharedKey(sort.key)) setSort(defaultSort); };
  const resetFilters = () => { setView("A"); setPos("ALL"); setTeam("ALL"); setMlbOnly(true); setHideIl(true); setRange("season"); };
  const [limit, setLimit] = useState(100);
  const cols = view === "P" ? stats.cols.P : stats.cols.H;

  const available = useMemo(() => {
    const byId = new Map(state.pool.map((p) => [p.id, p]));
    return state.available.map((id) => byId.get(id)).filter((p): p is PoolPlayer => !!p);
  }, [state.available, state.pool]);
  const minors = useMemo(() => minorsHidden + available.filter((p) => p.prospect).length, [available, minorsHidden]);
  // Rank = projected points: in a points league every player's rank is his place by projected playoff
  // points across the whole pool, drafted players included so a rank never moves; ties go to the board rank. Roto keeps
  // the board rank.
  const projRank = useMemo(() => {
    if (!stats.pointsLeague) return null;
    const ranked = state.pool.map((p) => ({ id: p.id, v: statsFor(stats, p.id)?.proj ?? null, adp: p.adp ?? 1e9 }))
      .filter((x) => x.v != null).sort((a, b) => b.v! - a.v! || a.adp - b.adp);
    return new Map(ranked.map((x, i) => [x.id, i + 1]));
  }, [state.pool, stats]);
  const rankOf = (p: PoolPlayer): number | null => (projRank ? projRank.get(p.id) ?? null : p.adp ?? null);
  // The minor leaguers load the first time someone looks past MLB Only: turning it off, or a search.
  const needMinors = () => { if (minorsHidden > 0) onNeedMinors?.(); };

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = available
      .map((p) => { const st = statsFor(stats, p.id); return { p, st, club: p.team ? stats.clubs[p.team] : undefined, pitcher: isPitcherPlayer(p, st) }; })
      .filter((r) => (q ? r.p.name.toLowerCase().includes(q) : view === "A" || (view === "P") === r.pitcher))
      .filter((r) => q || !mlbOnly || !r.p.prospect)
      .filter((r) => !hideIl || !r.p.onIl)
      .filter((r) => q || pos === "ALL" || positionsOf(r.p).some((x) => { const u = String(x).toUpperCase(); return pos === "OF" ? OF_SET.has(u) : u === pos; }))
      .filter((r) => q || team === "ALL" || r.p.team === team);
    const val = (r: (typeof out)[number]): number | null => {
      if (sort.key === "rank") return rankOf(r.p);
      if (sort.key === "proj") return r.st?.proj ?? null;
      if (sort.key === "ppg") return r.st?.ppg ?? null;
      if (sort.key === "g") return r.club?.g ?? null;
      if (typeof sort.key === "string") {
        const b = bandRow(r.st, r.club, r.pitcher, stats.cols);
        if (sort.key === "l14") return b.l14;
        const [band, i] = sort.key.split(":");
        return (band === "pj" ? b.proj : b.season)[Number(i)] ?? null;
      }
      return rangeCells(r.st, r.club, cols, range)[sort.key] ?? null;
    };
    return out.sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null && vb == null) return (a.p.adp ?? 1e9) - (b.p.adp ?? 1e9);
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va - vb) * sort.dir || (a.p.adp ?? 1e9) - (b.p.adp ?? 1e9);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available, stats, view, search, mlbOnly, hideIl, pos, team, sort, range, cols, projRank]);

  // ERA and WHIP read best low, so a first click on them sorts up; every other stat sorts down first.
  const lowFirst = (key: SortKey) => key === "rank" || (view === "P" && (key === "se:1" || key === "se:2" || key === "l14"));
  const setSortKey = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: lowFirst(key) ? 1 : -1 }));
  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === -1 ? " ▼" : " ▲") : "");
  // Desktop: 25 rows a page with Prev / Next; any change to the search, filters or sort goes back to page 1.
  // The phone keeps its Show More list.
  const [page, setPage] = usePageFor([view, search, pos, team, mlbOnly, hideIl, sort.key, sort.dir, range].join("|"));
  const win = pageWindow(rows.length, page);
  const shown = isMobile ? rows.slice(0, limit) : rows.slice(win.from, win.to);
  const tableRef = useRef<HTMLDivElement | null>(null);
  const goPage = (p: number) => {
    setPage(p);
    // The pager sits under the table: bring the new page's first row back into view.
    const top = tableRef.current?.getBoundingClientRect().top;
    if (top != null && top < 0) tableRef.current?.scrollIntoView({ block: "start" });
  };
  const qset = new Set(queued);
  const ppgLabel = view === "P" ? "Pts/App" : "Pts/G";
  // The filter choices, shared by the phone sheet and the desktop toolbar.
  const posList = view === "H" ? HIT_POS : view === "P" ? PIT_POS : [...HIT_POS, ...PIT_POS.filter((x) => x !== "ALL")];
  const teams = useMemo(() => Array.from(new Set(state.pool.map((p) => p.team).filter((t): t is string => !!t && !!stats.clubs[t]))).sort(), [state.pool, stats]);
  const active = (view !== "A" ? 1 : 0) + (pos !== "ALL" ? 1 : 0) + (team !== "ALL" ? 1 : 0) + (!mlbOnly ? 1 : 0) + (hideIl !== HIDE_IL_DEFAULT ? 1 : 0) + (range !== "season" ? 1 : 0);
  const flipMlbOnly = () => { if (mlbOnly) needMinors(); setMlbOnly((v) => !v); };

  const toolbar = (
    <Card className="p-2 sm:p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex shrink-0 overflow-hidden rounded-md border border-input" role="group" aria-label="Players">
          {([["A", "All"], ["H", "Hitters"], ["P", "Pitchers"]] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`h-8 px-3 text-[13px] font-semibold ${view === k ? "bg-secondary text-secondary-foreground" : "bg-background text-muted-foreground"}`} data-testid={`pro-mode-${k}`}>
              {l}
            </button>
          ))}
        </div>
        <label className="flex h-8 min-w-[120px] flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-[13px] sm:flex-none">
          <Search className="h-3.5 w-3.5 text-muted-foreground" />
          <input value={search} onChange={(e) => { setSearch(e.target.value); if (e.target.value.trim().length >= 2) needMinors(); }} placeholder="Search players" className="min-w-0 flex-1 bg-transparent outline-none sm:w-48 sm:flex-none" data-testid="input-draft-search" />
        </label>
        {teams.length > 0 && (
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team" className="h-8 rounded-md border border-input bg-background px-1.5 text-[13px]" data-testid="select-draft-team">
            <option value="ALL">All Teams</option>
            {teams.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <div className="flex flex-wrap gap-1">
          {posList.map((x) => (
            <Button key={x} size="sm" variant={pos === x ? "default" : "outline"} className="h-7 shrink-0 px-2 text-[12px]" onClick={() => setPos(x)} data-testid={`chip-draft-pos-${x}`}>{x === "ALL" ? "All" : x}</Button>
          ))}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant={mlbOnly ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={mlbOnly} onClick={flipMlbOnly} title={minors > 0 ? `${minors.toLocaleString()} minor leaguer${minors === 1 ? "" : "s"} hidden. They stay draftable with a Prospect tag.` : undefined} data-testid="chip-mlb-only">MLB Only</Button>
        <Button size="sm" variant={hideIl ? "default" : "outline"} className="h-7 px-2 text-[12px]" aria-pressed={hideIl} onClick={() => setHideIl((v) => !v)} data-testid="chip-draft-hide-il">Hide IL</Button>
        {mlbOnly && minors > 0 && <span className="text-[12px] text-muted-foreground">{minors.toLocaleString()} minor leaguer{minors === 1 ? "" : "s"} hidden. They stay draftable with a Prospect tag.</span>}
        {active > 0 && <button type="button" className="text-[12px] font-semibold text-primary" onClick={resetFilters} data-testid="pro-filter-reset">Reset</button>}
      </div>
    </Card>
  );

  const star = (id: string, name: string) => (
    <button type="button" onClick={(e) => { e.stopPropagation(); onToggleQueue(id); }} title={qset.has(id) ? "Remove from queue" : "Add to queue"} aria-label={qset.has(id) ? `Remove ${name} from queue` : `Queue ${name}`}
      className={qset.has(id) ? "text-primary" : "text-muted-foreground/50 hover:text-primary"} data-testid={`button-queue-${id}`}>
      <Star className="h-4 w-4" fill={qset.has(id) ? "currentColor" : "none"} />
    </button>
  );
  const more = rows.length > limit && (
    <div className="border-t border-border p-2 text-center">
      <Button size="sm" variant="outline" onClick={() => setLimit((n) => n + 100)} data-testid="pro-show-more">Show {Math.min(100, rows.length - limit)} more of {rows.length.toLocaleString()}</Button>
    </div>
  );
  const empty = rows.length === 0 && <p className="p-4 text-[13px] text-muted-foreground">No players match. {mlbOnly ? "Turn off MLB Only to see minor leaguers." : ""}</p>;

  if (isMobile) {
    // Phone: the
    // league Players tab's strip and row (./phoneRow), full bleed like that page. The Draft button takes the Add
    // button's place, projected points take the $ value's, and the series takes the next game's.
    // Mixed list: every row shows its own six stats under their own labels,
    // hitters' batting line and pitchers' pitching line. Hitters or Pitchers alone keep the shared, sortable band.
    const bandCols = [{ label: "Exp G", key: "g" }, ...cols.map((k, i) => ({ label: COL_LABEL[k] ?? k, key: String(i) }))];
    const bandSortKey = typeof sort.key === "number" ? String(sort.key) : sort.key;
    const labelsH = ["Exp G", ...stats.cols.H.map((k) => COL_LABEL[k] ?? k)];
    const labelsP = ["Exp G", ...stats.cols.P.map((k) => COL_LABEL[k] ?? k)];
    const phoneStar = (p: PoolPlayer) => {
      const on = qset.has(p.id);
      return (
        <button type="button" data-no-touch-target="" onClick={(e) => { e.stopPropagation(); onToggleQueue(p.id); }} aria-pressed={on} aria-label={on ? `Remove ${p.name} from queue` : `Queue ${p.name}`} title={on ? "Remove from queue" : "Add to queue"}
          className={`${HIT} flex h-[18px] w-[18px] shrink-0 items-center justify-center ${on ? "text-primary" : "text-muted-foreground/60 hover:text-primary"}`} data-testid={`button-queue-${p.id}`}>
          <Star className="h-[18px] w-[18px]" fill={on ? "currentColor" : "none"} />
        </button>
      );
    };
    const pill = (on: boolean) => `h-9 rounded-full border px-3.5 text-[13px] font-semibold ${on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-foreground"}`;
    const toggleRow = (label: string, hint: string, on: boolean, flip: () => void, testId: string) => (
      <label className="flex items-center justify-between gap-3 py-2">
        <span className="min-w-0"><span className="block text-[14px] font-semibold">{label}</span><span className="block text-[12px] text-muted-foreground">{hint}</span></span>
        <input type="checkbox" role="switch" checked={on} onChange={flip} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" data-testid={testId} />
      </label>
    );
    return (
      <div className="-mx-4">
        <div className="flex gap-2 px-4 pb-2 pt-1">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-[14px]">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input value={search} onChange={(e) => { setSearch(e.target.value); if (e.target.value.trim().length >= 2) needMinors(); }} placeholder="Search players" className="min-w-0 flex-1 bg-transparent outline-none" data-testid="input-draft-search" />
          </label>
          <button type="button" onClick={() => setFilterOpen(true)} className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border px-3 text-[14px] font-semibold ${active ? "border-secondary bg-secondary text-secondary-foreground" : "border-input bg-background"}`} data-testid="pro-filter">
            <SlidersHorizontal className="h-4 w-4" />Filter{active ? ` (${active})` : ""}
          </button>
        </div>
        {filterOpen && (
          <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45" onClick={() => setFilterOpen(false)} data-testid="pro-filter-sheet">
            <div role="dialog" aria-modal="true" aria-label="Filter players" onClick={(e) => e.stopPropagation()}
              className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border border-border bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted" aria-hidden />
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-[24px] leading-none">Filter</h2>
                {active > 0 && <button type="button" className="text-[13px] font-semibold text-primary" onClick={resetFilters}>Reset</button>}
              </div>
              <div className="mt-3 text-[12px] font-bold text-muted-foreground">Players</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {([["A", "All"], ["H", "Hitters"], ["P", "Pitchers"]] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={view === k} className={pill(view === k)} onClick={() => setView(k)} data-testid={`pro-mode-${k}`}>{l}</button>
                ))}
              </div>
              <div className="mt-3 text-[12px] font-bold text-muted-foreground">Position</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {posList.map((x) => (
                  <button key={x} type="button" aria-pressed={pos === x} className={pill(pos === x)} onClick={() => setPos(x)} data-testid={`chip-draft-pos-${x}`}>{x === "ALL" ? "All" : x}</button>
                ))}
              </div>
              {teams.length > 0 && (
                <>
                  <div className="mt-3 text-[12px] font-bold text-muted-foreground">Team</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button type="button" aria-pressed={team === "ALL"} className={pill(team === "ALL")} onClick={() => setTeam("ALL")} data-testid="chip-draft-team-ALL">All</button>
                    {teams.map((t) => (
                      <button key={t} type="button" aria-pressed={team === t} onClick={() => setTeam(t)} data-testid={`chip-draft-team-${t}`}
                        className={`inline-flex h-9 items-center rounded-full border-2 px-2 ${team === t ? "border-secondary bg-secondary/10" : "border-border bg-background"}`}>
                        <TeamBadge team={t} sport={sport} />
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="mt-2 divide-y divide-border">
                {toggleRow("MLB Only", minors > 0 ? `${minors.toLocaleString()} minor leaguer${minors === 1 ? "" : "s"} hidden. They stay draftable with a Prospect tag.` : "Minor leaguers stay draftable with a Prospect tag.", mlbOnly, flipMlbOnly, "chip-mlb-only")}
                {toggleRow("Hide IL", "Leave out players on the injured list.", hideIl, () => setHideIl((v) => !v), "chip-draft-hide-il")}
              </div>
              <>
                  <div className="mt-2 text-[12px] font-bold text-muted-foreground">Stats</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {([["season", "Season"], ["l14", "Last 14"], ["proj", "Projected"]] as const).map(([k, l]) => (
                      <button key={k} type="button" aria-pressed={range === k} className={pill(range === k)} onClick={() => setRange(k)} data-testid={`pro-range-${k}`}>{l}</button>
                    ))}
                  </div>
                </>
              <Button className="mt-4 h-12 w-full text-[16px] font-bold" onClick={() => setFilterOpen(false)} data-testid="pro-filter-done">Show {rows.length.toLocaleString()} Players</Button>
            </div>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-2 px-4 pb-1.5 text-[11px] text-muted-foreground">
          <span className="tabular-nums">{rows.length.toLocaleString()} available</span>
          {mlbOnly && minors > 0 && !search && <span className="tabular-nums">{minors.toLocaleString()} minor leaguer{minors === 1 ? "" : "s"} hidden</span>}
        </div>
        {/* The pinned "on the clock" bar sits over the bottom of the list: room for it under the last row. */}
        <div className="pb-20" data-testid="pro-phone-list">
          {view !== "A" && <PhoneBandHeader cols={bandCols} sortKey={bandSortKey} sortArrow={sort.dir === -1 ? DOWN : UP} onSort={(k) => setSortKey(k === "g" ? "g" : Number(k))} />}
          {shown.map(({ p, st, club, pitcher }, i) => {
            const rowCols = view === "A" ? (pitcher ? stats.cols.P : stats.cols.H) : cols;
            const cells = rangeCells(st, club, rowCols, range);
            return (
              <PhonePlayerRow key={p.id} zebra={i % 2 === 1} highlight={qset.has(p.id)} onOpen={() => onOpen(p)} testId={`pro-row-${p.id}`} metaOneLine
                star={phoneStar(p)}
                action={<span onClick={(e) => e.stopPropagation()} className="shrink-0">{draftButton(p.id, PHONE_DRAFT_BTN, true)}</span>}
                name={view === "A" ? p.name : phoneName(p.name)}
                meta={<>
                  {p.team && <TeamBadge team={p.team} sport={sport} />}
                  <span className="whitespace-nowrap">{positionsOf(p).join(", ")}{p.posOverride ? ", Override" : ""}</span>
                  <DraftStatusTags p={p} compact />
                </>}
                right={
                  <button type="button" data-no-touch-target="" onClick={(e) => { e.stopPropagation(); setSortKey(stats.pointsLeague ? "proj" : "rank"); }} aria-label={stats.pointsLeague ? "Sort by projected points" : "Sort by rank"} className={`${HIT} shrink-0 text-right leading-[1.15] tabular-nums`}>
                    <span className="block text-[12px] text-muted-foreground">#{rankOf(p) ?? "-"}</span>
                    {stats.pointsLeague && <span className="block text-[15px] font-bold text-foreground">{fmtPts(st?.proj)}</span>}
                  </button>
                }
                cellLabels={view === "A" ? (pitcher ? labelsP : labelsH) : undefined}
                cells={[club && !club.out ? club.g.toFixed(1) : "-", ...rowCols.map((k, j) => fmt(k, cells[j]))]} />
            );
          })}
          {empty}{more}
        </div>
      </div>
    );
  }

  // B, Side-by-Side Bands: Playoff Projection, 2026 Season and Last 14 Days as three tinted bands,
  // each row filling them with its own line (batting for hitters, pitching for pitchers). An 8px gap between bands is a
  // background-colored left border on each band's first cell.
  const PJ = "bg-primary/[0.05]", SE = "bg-muted/50", LF = "bg-orange-500/[0.06]";
  const GAP = "border-l-8 border-l-background";
  // Tight cells so all three bands fit beside the rail.
  const th = "px-1.5 py-1.5 text-[11px] font-semibold text-muted-foreground";
  // Mixed list: the hitter stat over the pitcher stat, stacked, so a column is as narrow as its numbers.
  const stack = (h: string, pt: string): ReactNode => (h === pt ? h : <span className="inline-flex flex-col items-end leading-tight"><span>{h}</span><span className="font-normal opacity-70">{pt}</span></span>);
  const label = (band: "proj" | "season", i: number): ReactNode => view === "A"
    ? stack(BAND_LABELS[band].H[i], BAND_LABELS[band].P[i])
    : BAND_LABELS[band][view][i];
  const bandTh = (key: SortKey, text: ReactNode, cls: string) => {
    const sortable = view !== "A" || sharedKey(key);
    return (
      <th key={String(key)} className={`${th} whitespace-nowrap text-right ${cls}`} aria-sort={sort.key === key ? (sort.dir === -1 ? "descending" : "ascending") : "none"}>
        {sortable
          ? <button type="button" onClick={() => setSortKey(key)} className={`whitespace-nowrap hover:text-foreground ${sort.key === key ? "text-foreground" : ""}`}><span className="inline-flex items-end">{text}{arrow(key)}</span></button>
          : text}
      </th>
    );
  };
  const cellFmt = (band: "proj" | "season", i: number, v: number | null, pitcher: boolean): string => {
    if (v == null || !Number.isFinite(v)) return "-";
    if (band === "proj") return i === 2 ? v.toFixed(2) : v.toFixed(1);
    if (i === 0) return String(Math.round(v));
    if (pitcher) return i === 3 ? v.toFixed(1) : i === 4 ? String(Math.round(v)) : v.toFixed(2);
    return i === 1 || i === 4 ? v.toFixed(3).replace(/^0\./, ".") : String(Math.round(v));
  };
  const l14Fmt = (v: number | null, pitcher: boolean) => (v == null ? "-" : pitcher ? v.toFixed(2) : v.toFixed(3).replace(/^0\./, "."));
  const projCols = stats.pointsLeague ? [0, 1, 2, 3, 4, 5, 6] : [0, 3, 4, 5, 6];
  return (
    <div className="space-y-2.5">
      {toolbar}
      <Card ref={tableRef} className="scroll-mt-56 overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" data-testid="pro-table">
            <thead>
              <tr className="text-left text-[12px] font-bold">
                <th colSpan={3} />
                <th colSpan={projCols.length} className="rounded-t-md bg-primary/10 px-2 py-1.5 text-primary" data-testid="band-proj">Playoff Projection</th>
                <th colSpan={5} className={`rounded-t-md bg-muted px-2 py-1.5 text-muted-foreground ${GAP}`} data-testid="band-season">2026 Season</th>
                <th className={`rounded-t-md bg-orange-500/10 px-2 py-1.5 text-orange-800 dark:text-orange-300 ${GAP}`} data-testid="band-l14">Last 14</th>
                <th />
              </tr>
              <tr className="border-b-2 border-secondary text-left">
                <th className="w-8 px-2" />
                {bandTh("rank", "#", "w-10")}
                <th className={th}>Player</th>
                {projCols.map((i, j) => bandTh(i === 1 ? "proj" : i === 2 ? "ppg" : (`pj:${i}` as SortKey), label("proj", i), `${PJ} ${i === 1 ? "text-foreground" : ""} ${j === 0 ? "" : ""}`))}
                {[0, 1, 2, 3, 4].map((i) => bandTh(`se:${i}` as SortKey, label("season", i), `${SE} ${i === 0 ? GAP : ""}`))}
                {bandTh("l14", view === "A" ? stack(BAND_LABELS.l14.H, BAND_LABELS.l14.P) : BAND_LABELS.l14[view], `${LF} ${GAP}`)}
                <th className="px-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map(({ p, st, club, pitcher }) => {
                const bd = bandRow(st, club, pitcher, stats.cols);
                const ws = club && !club.out ? Math.round((club.reach?.WS ?? 0) * 100) : 0;
                return (
                  <tr key={p.id} className={`cursor-pointer border-b border-border/70 tabular-nums hover:bg-muted/30 ${qset.has(p.id) ? "bg-primary/[0.03]" : ""}`} onClick={() => onOpen(p)} data-testid={`pro-row-${p.id}`}>
                    <td className="px-2 py-1.5">{star(p.id, p.name)}</td>
                    <td className="px-2 py-1.5 text-right text-[12px] text-muted-foreground">{rankOf(p) ?? "-"}</td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="whitespace-nowrap text-[14px] font-semibold">{p.name}</span>
                        <DraftStatusTags p={p} />
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                        {p.team && <TeamBadge team={p.team} sport={sport} />}
                        <span className="whitespace-nowrap">{positionsOf(p).join(", ")}{p.posOverride ? ", Override" : ""}</span>
                        {club && <span className="whitespace-nowrap" title="Chance his club wins the World Series">{club.out ? "Eliminated" : `WS ${ws}%`}</span>}
                      </div>
                    </td>
                    {projCols.map((i) => (
                      <td key={`pj${i}`} className={`${PJ} px-1.5 py-1.5 text-right ${i === 1 ? "text-[14.5px] font-bold text-foreground" : "text-[13px] text-foreground/80"}`}>{cellFmt("proj", i, bd.proj[i], pitcher)}</td>
                    ))}
                    {bd.season.map((v, i) => (
                      <td key={`se${i}`} className={`${SE} ${i === 0 ? GAP : ""} px-1.5 py-1.5 text-right text-[13px] text-foreground/80`}>{cellFmt("season", i, v, pitcher)}</td>
                    ))}
                    <td className={`${LF} ${GAP} whitespace-nowrap px-1.5 py-1.5 text-right text-[13px]`}>
                      <span className="font-semibold">{l14Fmt(bd.l14, pitcher)}</span>
                      {bd.trend && (
                        <span className={`ml-1.5 text-[11px] font-bold ${bd.trend === "up" ? "text-orange-700 dark:text-orange-300" : "text-sky-700 dark:text-sky-300"}`} title={bd.trend === "up" ? "Hotter than his season" : "Colder than his season"}>
                          {bd.trend === "up" ? "▲" : "▼"}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>{draftButton(p.id)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {empty}
        <ListPager total={rows.length} page={win.page} onPage={goPage} testId="pro-pager" />
      </Card>
      <p className="text-[11px] text-muted-foreground">
        Playoff Projection: points per game under this league's scoring (the season, with the last 14 days counted as a quarter), times the share of games he plays, times his club's expected playoff games with each round's multiplier; G is the games he is expected to play, and HR, R, RBI and SB (IP, K, W and SV for pitchers) are his season rate over those games. Expected games and WS odds come from series odds built on each club's run differential. Last 14 Days: ▲ hotter than his season (OPS up .030 or ERA down half a run), ▼ colder.
      </p>
    </div>
  );
});

// ── Rail cards ───────────────────────────────────────────────────────────────

// Rail cards are memoized for the same reason as ProPool: their props hold still between clock ticks.
export const ProTeamCard = memo(function ProTeamCard({ state, stats, myTeam, sport }: { state: DraftState; stats: ProStats; myTeam: number | undefined; sport: "baseball" | "football" }) {
  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool]);
  const teams = state.config.teams;
  const totals = Array.from({ length: teams }, () => 0);
  for (const pk of state.picks) totals[pk.teamIndex] = (totals[pk.teamIndex] ?? 0) + (statsFor(stats, pk.playerId)?.proj ?? 0);
  const mine = myTeam != null ? state.picks.filter((pk) => pk.teamIndex === myTeam) : [];
  const myTotal = myTeam != null ? totals[myTeam] : 0;
  const avg = totals.reduce((a, b) => a + b, 0) / Math.max(1, teams);
  const place = myTeam != null ? totals.filter((t) => t > myTotal).length + 1 : null;
  const hitters = mine.filter((pk) => { const p = byId.get(pk.playerId); return p && !isPitcherPlayer(p, statsFor(stats, pk.playerId)); }).length;
  const max = Math.max(myTotal, avg, 1) * 1.15;
  return (
    <Card className="p-3" data-testid="pro-team-card">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[14px] font-bold">Your Team</h2>
        <span className="text-[11.5px] text-muted-foreground">{mine.length} of {state.config.rounds}</span>
      </div>
      {stats.pointsLeague && (
        <div className="mt-1.5">
          <div className="flex items-baseline gap-1.5"><span className="font-display text-[30px] leading-none tabular-nums">{myTotal.toFixed(1)}</span><span className="text-[12px] text-muted-foreground">projected points</span></div>
          <div className="relative mt-1.5 h-2 rounded-full bg-muted">
            <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${(myTotal / max) * 100}%` }} />
            <span className="absolute -top-1 h-4 w-0.5 bg-secondary" style={{ left: `${(avg / max) * 100}%` }} title="League average" />
          </div>
          <p className="mt-1 text-[11.5px] text-muted-foreground">League average {avg.toFixed(1)}.{place && state.picks.length ? ` You are ${place} of ${teams}.` : ""}</p>
        </div>
      )}
      {mine.length === 0 ? <p className="mt-2 text-[12px] text-muted-foreground">Your picks land here. Every player you draft scores.</p> : (
        <ol className="mt-2 space-y-1">
          {mine.map((pk) => {
            const p = byId.get(pk.playerId);
            if (!p) return null;
            return (
              <li key={pk.overall} className="flex items-center gap-1.5 text-[12.5px]">
                <span className="w-8 shrink-0 tabular-nums text-[11px] text-muted-foreground">{pk.round}.{pad2(pk.slotInRound)}</span>
                <span className="whitespace-nowrap font-medium">{p.name}</span>
                <DraftStatusTags p={p} compact />
                <span className="flex-1" />
                {p.team && <TeamBadge team={p.team} sport={sport} />}
                {stats.pointsLeague && <span className="w-10 text-right font-semibold tabular-nums">{fmtPts(statsFor(stats, p.id)?.proj)}</span>}
              </li>
            );
          })}
        </ol>
      )}
      {mine.length > 0 && <p className="mt-2 text-[11.5px] text-muted-foreground">Hitters {hitters} · Pitchers {mine.length - hitters}</p>}
    </Card>
  );
});

/** Exposure rows split into American League, National League and (only when needed) Other, each keeping the
 *  incoming order, with its player count. Uses the shared AL/NL map (mlbLeagueOf.ts). Pure. */
export function exposureGroups<R extends { t: string; n: number }>(rows: readonly R[]): { key: "al" | "nl" | "other"; label: string; players: number; rows: R[] }[] {
  const groups = [
    { key: "al" as const, label: "American League", players: 0, rows: [] as R[] },
    { key: "nl" as const, label: "National League", players: 0, rows: [] as R[] },
    { key: "other" as const, label: "Other", players: 0, rows: [] as R[] },
  ];
  for (const r of rows) {
    const lg = leagueOf(r.t);
    const g = groups[lg === "AL" ? 0 : lg === "NL" ? 1 : 2];
    g.rows.push(r);
    g.players += r.n;
  }
  return groups.filter((g) => g.rows.length > 0);
}

export const ExposureCard = memo(function ExposureCard({ state, stats, myTeam, sport }: { state: DraftState; stats: ProStats; myTeam: number | undefined; sport: "baseball" | "football" }) {
  const byId = useMemo(() => new Map(state.pool.map((p) => [p.id, p])), [state.pool]);
  if (myTeam == null) return null;
  const counts = new Map<string, number>();
  for (const pk of state.picks) {
    if (pk.teamIndex !== myTeam) continue;
    const t = byId.get(pk.playerId)?.team;
    if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const rows = Array.from(counts.entries()).map(([t, n]) => ({ t, n, club: stats.clubs[t] })).sort((a, b) => (b.club?.g ?? 0) - (a.club?.g ?? 0));
  // Before your first pick the card still stands.
  if (rows.length === 0) return (
    <Card className="p-3" data-testid="pro-exposure">
      <div className="flex items-baseline justify-between gap-2"><h2 className="text-[14px] font-bold">Your Exposure</h2><span className="text-[11.5px] text-muted-foreground">Expected Games Left</span></div>
      <p className="mt-2 text-[12px] text-muted-foreground">Once you draft, each club you hold shows here with how many games it is expected to play.</p>
    </Card>
  );
  const wc = rows.filter((r) => r.club && !r.club.bye && !r.club.out).reduce((a, r) => a + r.n, 0);
  return (
    <Card className="p-3" data-testid="pro-exposure">
      <div className="flex items-baseline justify-between gap-2"><h2 className="text-[14px] font-bold">Your Exposure</h2><span className="text-[11.5px] text-muted-foreground">Expected Games Left</span></div>
      {/* American League, then National League, each in the order above; "Other" only for a
          club the league map does not know.
          */}
      {exposureGroups(rows).map((g) => (
        <div key={g.label} className="mt-2" data-testid={`pro-exposure-${g.key}`}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-[11.5px] font-semibold text-muted-foreground">
            <span>{g.label}</span>
            <span className="tabular-nums">{g.players} player{g.players === 1 ? "" : "s"}</span>
          </div>
          <div className="space-y-1.5">
            {g.rows.map(({ t, n, club }) => (
              <div key={t} className="flex items-center gap-2 text-[12.5px]">
                <TeamBadge team={t} sport={sport} />
                <span className="relative h-2 flex-1 rounded-full bg-muted"><span className="absolute inset-y-0 left-0 rounded-full bg-secondary" style={{ width: `${Math.min(100, ((club?.g ?? 0) / 8) * 100)}%` }} /></span>
                <span className="w-12 text-right tabular-nums">{club ? `${club.g.toFixed(1)} G` : "Out"}</span>
                <span className="w-16 text-right text-muted-foreground">{n} player{n === 1 ? "" : "s"}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      {wc > 0 && <p className="mt-2 text-[11.5px] text-muted-foreground">{wc === 1 ? "1 of your players is on a Wild Card club: he plays this week, and a series loss ends his October." : `${wc} of your players are on Wild Card clubs: they play this week, and a series loss ends their October.`}</p>}
    </Card>
  );
});
