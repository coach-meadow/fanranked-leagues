/**
 * Live games rail: broadcast score bugs in the team page rail, in place of
 * Outlook. One strip per MLB game today, the live ones first: the two clubs in their colors,
 * the runs in Bebas, then the inning with its half arrow, the bases and the outs. Games not
 * started show the first pitch time and the probable starters, away over home in club colors on
 * gray; finals sit pale at the bottom
 * with the club colors kept, so a finished game still reads as its two teams.
 * Every strip lays on the same grid, so the club blocks and the runs line up down the card
 * whether a score has one digit or two. The schedule feed refreshes once a minute.
 */
import { Bar } from "./Skeletons";
import { gamesPollMs } from "./liveScoreKeys";
import { useQuery } from "@tanstack/react-query";
import { Card, CardHead } from "./DesktopShell";
import { fmtTime, etToday, Section } from "./AppShell";
import { getTeamColors } from "@/lib/team-colors";
import { useFramePad, useLeagueFrame } from "./leagueFrame";

interface Runners { first: boolean; second: boolean; third: boolean }
interface Score { home: number; away: number; inning: string | null; outs?: number | null; balls?: number | null; strikes?: number | null; runners?: Runners | null }
export interface Game { gamePk: number; home: string; away: string; status: string; start: string | null; live: boolean; final: boolean; score: Score | null; round?: string | null; probable?: { home: string | null; away: string | null } | null }

/** "Bot 7th" -> { half: "bot", num: "7" }; "Mid 9th" / "End 9th" keep their word. */
export function inningParts(inning: string | null | undefined): { half: "top" | "bot" | "mid" | "end" | null; num: string } {
  const m = /^(Top|Bot|Mid|End)\s+(\d+)/i.exec(inning ?? "");
  if (!m) return { half: null, num: inning ?? "" };
  return { half: m[1].toLowerCase() as "top" | "bot" | "mid" | "end", num: m[2] };
}

/** "Final", or "Final 10" when the game went past nine. */
export function finalWord(inning: string | null | undefined): string {
  const n = Number(inningParts(inning).num);
  return n > 9 ? `Final ${n}` : "Final";
}

/** Live first, then games still to come by first pitch, then finals. */
export function orderGames<T extends { live: boolean; final: boolean; start: string | null }>(games: T[]): T[] {
  const rank = (g: T) => (g.live ? 0 : g.final ? 2 : 1);
  return [...games].sort((a, b) => rank(a) - rank(b) || new Date(a.start ?? 0).getTime() - new Date(b.start ?? 0).getTime());
}

const GRID = "48px 34px 48px 34px minmax(0,1fr)";
/** The League tab's strips: wider clubs in Bebas, runs centered. */
const WIDE_GRID = "58px 46px 58px 46px minmax(0,1fr)";

function Bases({ r }: { r: Runners | null | undefined }) {
  const on = "#f2c94c", off = "#3a4d68";
  return (
    <svg width="18" height="18" viewBox="0 0 22 22" aria-hidden="true">
      <rect x="8" y="1" width="6" height="6" transform="rotate(45 11 4)" fill={r?.second ? on : off} />
      <rect x="14" y="8" width="6" height="6" transform="rotate(45 17 11)" fill={r?.first ? on : off} />
      <rect x="2" y="8" width="6" height="6" transform="rotate(45 5 11)" fill={r?.third ? on : off} />
    </svg>
  );
}

function Outs({ n }: { n: number }) {
  return <span className="flex gap-[3px]" aria-label={`${n} out`}>{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: i < n ? "#f2c94c" : "#3a4d68" }} />)}</span>;
}

function Club({ team, wide = false }: { team: string; wide?: boolean }) {
  const c = getTeamColors(team);
  return <span className={`flex h-full items-center justify-center ${wide ? "font-display text-[20px] leading-none" : "text-[13px] font-bold"}`} style={{ backgroundColor: c.bg, color: c.text }}>{team}</span>;
}

/** Speed pass: the score bugs' own 40px strips, gray, while the day's games load. */
export function GamesSkeleton({ n, cls }: { n: number; cls: string }) {
  return <div role="status" aria-busy="true" className={`flex flex-col gap-1.5 ${cls}`}><span className="sr-only">Loading the games.</span>{Array.from({ length: n }, (_, i) => <Bar key={i} h={40} className="rounded-md" />)}</div>;
}

/** The words for a game with no score to show: Final, Live (or the delay), its first pitch, or the schedule's own status. */
function gameState(g: Game): string {
  if (g.final) return "Final";
  if (g.live) return /^Delayed/i.test(g.status) ? g.status : "Live";
  return /^(Scheduled|Pre-Game|Warmup)/i.test(g.status) && g.start ? fmtTime(g.start) : g.status;
}

export function Strip({ g, wide = false }: { g: Game; wide?: boolean }) {
  const sc = (g.live || g.final) && g.score ? g.score : null;
  const runs = (n: number | null | undefined, dim: boolean) => <span className={`flex h-full items-center justify-center font-display text-[24px] leading-none tabular-nums ${dim ? "text-muted-foreground" : wide && g.final ? "text-foreground" : ""}`}>{n ?? ""}</span>;
  const grid = wide ? WIDE_GRID : GRID;
  // On the League tab a final reads its winner in full ink; everywhere else both sides sit pale.
  const lost = (mine: number, theirs: number) => !wide || mine < theirs;
  if (g.live && sc) {
    const inn = inningParts(sc.inning);
    return (
      <div className="grid h-10 overflow-hidden rounded-md bg-secondary text-secondary-foreground" style={{ gridTemplateColumns: grid }}>
        <Club team={g.away} wide={wide} />{runs(sc.away, false)}<Club team={g.home} wide={wide} />{runs(sc.home, false)}
        <span className="flex h-full items-center justify-end gap-2 px-2.5" style={{ background: "#14263f" }} title={sc.inning ?? "In progress"}>
          <span className="flex items-center gap-1 text-[12px] font-bold">
            {inn.half === "top" && <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><polygon points="0,7 8,7 4,1" fill="#8fd17a" /></svg>}
            {inn.half === "bot" && <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><polygon points="0,1 8,1 4,7" fill="#8fd17a" /></svg>}
            {(inn.half === "mid" || inn.half === "end") && <span className={wide ? "text-[12px] capitalize" : "text-[10px] uppercase"} style={{ color: "#c9d3e0" }}>{inn.half}</span>}
            <span>{inn.num || "Live"}</span>
          </span>
          {(inn.half === "top" || inn.half === "bot") && <Bases r={sc.runners} />}
          {(inn.half === "top" || inn.half === "bot") && typeof sc.outs === "number" && <Outs n={sc.outs} />}
        </span>
      </div>
    );
  }
  if (g.final && sc) {
    return (
      <div className="grid h-10 overflow-hidden rounded-md border border-border bg-card text-muted-foreground" style={{ gridTemplateColumns: grid }}>
        <Club team={g.away} wide={wide} />{runs(sc.away, lost(sc.away, sc.home))}<Club team={g.home} wide={wide} />{runs(sc.home, lost(sc.home, sc.away))}
        <span className={`flex h-full items-center justify-end ${wide ? "px-3 text-[12px] font-semibold" : "px-2.5 text-[11px] font-bold"}`}>{wide ? finalWord(sc.inning) : "Final"}</span>
      </div>
    );
  }
  // Pre-game: a two-row bug, away over home, each club in its colors on the gray strip
  // with its probable starter's full name on its own row; first pitch (or the delay) on the right. The club
  // column stays 48px so the colors line up with the live and final strips above it.
  // L7: a live or final game whose score has not come in yet keeps this two-row bug but says
  // Live (or the delay) or Final on the right instead of its first pitch, so the schedule's own status shows.
  const state = gameState(g);
  // L21: the starter's name stays on one line and is never clipped; the name column sizes to it and the
  // state on the right wraps instead.
  const row = (team: string, sp: string | null | undefined) => (
    <div className={`grid items-center ${wide ? "h-7" : "h-6"}`} style={{ gridTemplateColumns: wide ? "58px 1fr" : "48px 1fr" }}>
      <Club team={team} wide={wide} />
      <span className={`whitespace-nowrap ${wide ? "pl-3 text-[13px]" : "pl-2 text-[11.5px]"}`} title={sp ?? "Starter not announced"}><span className={`mr-1 text-muted-foreground ${wide ? "text-[11px]" : "text-[10px]"}`}>SP</span>{sp || <span className="text-muted-foreground">TBD</span>}</span>
    </div>
  );
  return (
    <div className={`grid overflow-hidden rounded-md ${g.final ? "border border-border bg-card text-muted-foreground" : "bg-muted"}`} style={{ gridTemplateColumns: "1fr minmax(56px,auto)" }}>
      <div className="flex flex-col divide-y divide-background">{row(g.away, g.probable?.away)}{row(g.home, g.probable?.home)}</div>
      <span className={`flex h-full items-center justify-end text-right leading-tight ${wide ? "px-3 text-[12px] font-semibold" : "px-2.5 text-[11px] font-bold"} ${g.live ? "text-primary" : ""}`}>{state}</span>
    </div>
  );
}

/** The phone League tab's row: a club at each end, its runs beside it, and the inning, Final or first pitch
 *  between them. A game still to come names its starters under the time.
 */
function PhoneGame({ g }: { g: Game }) {
  const sc = (g.live || g.final) && g.score ? g.score : null;
  const inn = g.live && sc ? inningParts(sc.inning) : null;
  const batting = inn?.half === "top" || inn?.half === "bot";
  const starters = !g.live && !g.final && (g.probable?.away || g.probable?.home) ? [g.probable?.away, g.probable?.home] : null;
  const runs = (mine: number, theirs: number) => <span className={`flex items-center justify-center font-display text-[24px] leading-none tabular-nums ${g.final && mine < theirs ? "text-muted-foreground" : ""}`}>{sc ? mine : ""}</span>;
  return (
    <div className={`grid min-h-10 border-b border-border/70 ${g.live ? "bg-secondary text-secondary-foreground" : ""}`} style={{ gridTemplateColumns: starters ? "58px minmax(0,1fr) 58px" : "58px 42px minmax(0,1fr) 42px 58px" }} data-testid="phone-game">
      <Club team={g.away} wide />
      {!starters && runs(sc?.away ?? 0, sc?.home ?? 0)}
      <span className={`flex items-center justify-center gap-2 px-2 py-1 text-center text-[12px] leading-tight ${g.live ? "font-bold" : "text-muted-foreground"}`}>
        {inn ? <><span className="capitalize">{inn.half ? `${inn.half} ${inn.num}` : inn.num || "Live"}</span>{batting && <Bases r={sc!.runners} />}{batting && typeof sc!.outs === "number" && <Outs n={sc!.outs} />}</>
          : <span>{gameState(g)}{starters && <span className="mt-0.5 block text-foreground">{starters[0] || "TBD"} v {starters[1] || "TBD"}</span>}</span>}
      </span>
      {!starters && runs(sc?.home ?? 0, sc?.away ?? 0)}
      <Club team={g.home} wide />
    </div>
  );
}

export function LiveGamesRail({ leagueId, frame = "card", phone = false, limit, onMore, hideEmpty = false }: { leagueId: string; /** The phone League tab's rows, with the way to every game under them. */ phone?: boolean; /** "phone" draws the Section head and px-4 strips for the phone League home. */ frame?: "card" | "phone"; limit?: number; onMore?: () => void; /** My Team rail: no card at all on a day with no MLB games, so the off-season rail has no empty box. */ hideEmpty?: boolean }) {
  const today = etToday();
  // Game-aware (speed build, Oct 3 2026): every minute only while a game is on or about to start.
  const framed = useLeagueFrame() != null;
  const pad = useFramePad();
  const q = useQuery<{ games: Game[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/games?date=${today}`], refetchInterval: (query) => gamesPollMs(query.state.data?.games, Date.now()) });
  const all = orderGames(q.data?.games ?? []);
  const games = limit ? all.slice(0, limit) : all;
  const live = all.filter((g) => g.live).length;
  const note = live ? `${live} in progress` : all.length ? `${all.length} game${all.length === 1 ? "" : "s"} today` : "";
  if (hideEmpty && all.length === 0) return null;
  if (frame === "phone") {
    return (
      <div>
        <Section label="Live Games" right={<span className="flex items-center gap-3"><span className={`text-[11px] ${live ? "font-bold text-primary" : "text-muted-foreground"}`}>{note}</span>{onMore && all.length > games.length && <button type="button" onClick={onMore} className="text-[12px] font-bold text-primary">All Games &rsaquo;</button>}</span>} />
        {games.length === 0 && (q.isLoading ? <GamesSkeleton n={limit ?? 3} cls="px-4 pb-3 pt-1" /> : <div className="px-4 py-3 text-[13px] text-muted-foreground">No MLB games today.</div>)}
        {games.length > 0 && <div className="flex flex-col gap-1.5 px-4 pb-3 pt-1">{games.map((g) => <Strip key={g.gamePk} g={g} />)}</div>}
      </div>
    );
  }
  if (framed) {
    const n = `${all.length} Game${all.length === 1 ? "" : "s"}`;
    const words = live ? `${live} in Progress` : !all.length ? "" : all.every((g) => g.final) ? `${n}, ${all.length === 1 ? "Final" : "All Final"}` : `${n} Today`;
    return (
      <Card>
        <CardHead title="Live Games" right={<span className={`text-[12px] ${live ? "font-bold text-primary" : "text-muted-foreground"}`}>{words}</span>} />
        {games.length === 0 && (q.isLoading ? <GamesSkeleton n={limit ?? 4} cls={`${pad} py-3`} /> : <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No MLB games today.</div>)}
        {/* One strip a row in the side rail, two or more across where the card is wide. */}
        {phone && games.map((g) => <PhoneGame key={g.gamePk} g={g} />)}
        {phone && onMore && all.length > games.length && <button type="button" onClick={onMore} className="block w-full py-3 text-center text-[12px] font-bold text-primary">All {all.length} Games</button>}
        {!phone && games.length > 0 && <div className={`grid gap-x-4 gap-y-1.5 ${pad} py-3`} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>{games.map((g) => <Strip key={g.gamePk} g={g} wide />)}</div>}
      </Card>
    );
  }
  return (
    <Card>
      <CardHead title="Live Games" pad="px-4" right={<span className={`text-[11px] ${live ? "font-bold text-primary" : "text-muted-foreground"}`}>{note}</span>} />
      {games.length === 0 && (q.isLoading ? <GamesSkeleton n={limit ?? 4} cls="px-3 py-3" /> : <div className="px-4 py-3 text-[13px] text-muted-foreground">No MLB games today.</div>)}
      {games.length > 0 && <div className="flex flex-col gap-1.5 px-3 py-3">{games.map((g) => <Strip key={g.gamePk} g={g} />)}</div>}
    </Card>
  );
}
