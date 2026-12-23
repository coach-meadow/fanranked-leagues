/**
 * Shared strip under the tabs of every fun-league page (phone + desktop): Also exports the live-refetch hook.
 */
import { TopProgress } from "./TopProgress";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getSampleMode } from "@/lib/sampleMode";
import { invalidateLeague } from "./leagueKeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Section, fmtMove, SmallButton } from "./AppShell";
import { RANK_TREND_MIN_DAYS, rankTrendRows } from "@shared/hosted/rankTrend";
import { ChevronDown, Settings, X } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { activityBadge, type ActivityPlayer, type ActivityView } from "@shared/hosted/activityView";

export type NoteMeta = { body: string; at: string; by: string } | null;
export type HistoryEntry = { seasonYear: number; closedAt: string; standings: { rank: number; name: string; total: number | null }[] };

/**
 * Today's MLB games line: live with how many are in progress, or
 * all final, or nothing. The words only; LeagueStrip and the hosted phone's Players screen draw it in their own look.
 */
export type LiveGamesLine = { kind: "live"; detail: string; at: string | null | undefined } | { kind: "final"; text: string; at: string };
export function liveGamesLine(meta: { liveNow?: boolean; live?: LiveMeta }, leagueState: string | null | undefined): LiveGamesLine | null {
  if (leagueState !== "in_season") return null;
  const live = meta.live;
  if (meta.liveNow) return { kind: "live", detail: live ? `${live.inProgress} of ${live.total} MLB game${live.total === 1 ? "" : "s"} in progress` : "scores refresh every minute", at: live?.updatedAt };
  if (live && live.total > 0 && live.final === live.total && live.updatedAt) return { kind: "final", text: live.total === 1 ? "The 1 MLB game is final" : `All ${live.total} MLB games final`, at: live.updatedAt };
  return null;
}

/** Refetch every fun-league query for this league every 60s while games are in progress. */
export function useLiveRefetch(leagueId: string | undefined, liveNow: boolean | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!leagueId || !liveNow) return;
    const t = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return; // usability plan piece 7: no refetch while the tab is hidden
      invalidateLeague(qc, leagueId, "/fun");
    }, 60_000);
    return () => clearInterval(t);
  }, [qc, leagueId, liveNow]);
}

export function Countdown({ at, prefix = "locks in" }: { at: string | null | undefined; prefix?: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  if (!at) return null;
  const ms = new Date(at).getTime() - now;
  if (ms <= 0) return <span>locked</span>;
  const m = Math.floor(ms / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  const txt = d >= 1 ? `${d}d ${h % 24}h` : h >= 1 ? `${h}h ${m % 60}m` : `${m}m`;
  return <span className={ms < 3_600_000 ? "font-bold text-amber-600" : undefined}>{prefix} {txt}</span>;
}

/**
 * A void pick's label: "No Game" when the game is off for good (an "if necessary" playoff game a
 * series no longer needs), "Postponed" for a rainout or a move. Never "cancelled": a team knocked out is not that.
 */
export const voidPickLabel = (p: { voidWhy?: string | null }) => (p.voidWhy === "no_game" ? "No Game" : "Postponed");
/** The line under a void pick: why, and that the player is still unused. */
export const voidPickLine = (p: { voidWhy?: string | null; player?: { name?: string | null; team?: string | null } | null }) =>
  `${p.voidWhy === "no_game" ? `No game for ${p.player?.team ?? "his team"}` : "Game postponed"}. ${p.player?.name ?? "He"} is still unused. No points, no penalty.`;

/** Status label for a daily pick, including the postponed / voided case. */
export function pickStatusLabel(p: { status: string; lockAt?: string | null; voidWhy?: string | null } | null | undefined): React.ReactNode {
  if (!p) return "no pick";
  if (p.status === "pending") return <Countdown at={p.lockAt} />;
  if (p.status === "void") return <span className="text-amber-600">{p.voidWhy === "no_game" ? "no game" : "postponed"} · player still unused</span>;
  if (p.status === "locked") return "locked · in play";
  return p.status;
}

export const fmtWhen = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

export type LiveMeta = { date: string; inProgress: number; final: number; total: number; updatedAt: string | null } | null;

/** "updated 3m ago" from the box-score feed's last refresh. */
export function LiveAgo({ at }: { at: string | null | undefined }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  // Inside a sample league the feed's last refresh is on the wall clock and the page is frozen; the line would read as days.
  if (!at || getSampleMode()) return null;
  const m = Math.max(0, Math.floor((now - new Date(at).getTime()) / 60_000));
  return <span className="font-normal text-muted-foreground">· updated {m < 1 ? "just now" : `${m}m ago`}</span>;
}

export function LeagueStrip({ meta, tab, desktop, part = "all", hideNote = false, collapsed = false }: { /** The League tab draws the note in its own card. */ hideNote?: boolean; /** Phone Players tab: the note folds to one row that opens in place. */ collapsed?: boolean; meta: { league: { id: string; state: string }; isCommissioner: boolean; note?: NoteMeta; history?: HistoryEntry[]; liveNow?: boolean; live?: LiveMeta }; tab: string; desktop?: boolean; part?: "all" | "top" | "feeds" }) {
  const { league } = meta;
  const pad = desktop ? "px-6" : "px-4";
  const wrap = desktop ? "mt-4 rounded-lg border border-border bg-background" : "";
  const [noteDismissed, dismissNote] = useNoteDismissal(league.id, meta.note);
  const showNote = part !== "feeds" && !hideNote && !!meta.note?.body && !noteDismissed;
  const games = liveGamesLine(meta, league.state);
  return (
    <>
      {/* Speed pass: every league screen draws the strip, so the loading bar lives here. */}
      {part !== "feeds" && <TopProgress />}
      {showNote && collapsed && !desktop && <CollapsedNote body={meta.note!.body} onDismiss={dismissNote} />}
      {showNote && !(collapsed && !desktop) && (
        <div className={`${desktop ? "mb-3 rounded-lg border border-secondary/40 bg-secondary/5 py-3 pl-6 pr-10" : "mx-4 mt-2.5 rounded-md border border-secondary/40 bg-secondary/5 py-2 pl-3 pr-9"} relative text-[13px]`}>
          <DismissNoteButton onClick={dismissNote} className={desktop ? "right-2 top-2" : "right-1 top-1"} />
          <div className="mb-0.5 font-display text-[18px] tracking-wide text-secondary">Commissioner's Note</div>
          <div className="whitespace-pre-wrap">{meta.note!.body}</div>
        </div>
      )}
      {part !== "feeds" && (meta as any).nudge && (
        <div className={`${desktop ? "mb-3 rounded-lg px-5 py-2.5" : "mx-4 mt-2.5 rounded-md px-3 py-2"} flex items-center justify-between gap-3 border border-amber-500/50 bg-amber-500/10 text-[13px]`}>
          <span><b>{(meta as any).nudge.missing.length === 2 ? "No picks yet today." : (meta as any).nudge.missing[0] === "P" ? "No pitcher yet today." : "No hitter yet today."}</b> <span className="text-muted-foreground">First pitch <Countdown at={(meta as any).nudge.lockAt} prefix="in" />.</span></span>
          {(meta as any).onPick && <SmallButton size="xs" variant="ghost" onClick={(meta as any).onPick}>Pick Now</SmallButton>}
        </div>
      )}
      {part !== "feeds" && games?.kind === "live" && (
        <div className={`${desktop ? "mb-3 px-1" : "mx-4 mt-2"} flex items-center gap-1.5 text-[11px] font-bold text-primary`}><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-primary" />LIVE · {games.detail} <LiveAgo at={games.at} /></div>
      )}
      {/* Team Page Views: the phone Team tab drops the all-final line; its rows say where each game stands. */}
      {part !== "feeds" && games?.kind === "final" && (desktop || tab !== "team") && (
        <div className={`${desktop ? "mb-3 px-1" : "mx-4 mt-2"} text-[11px] font-bold text-muted-foreground`}>{games.text} <LiveAgo at={games.at} /></div>
      )}
      {/* On the phone a postseason league's League tab is the standings and the members;
          */}
      {part !== "top" && tab === "league" && !(!desktop && (league as any).mode === "postseason") && (
        <div className={wrap}>
          {(meta.history ?? []).length > 0 && (
            <>
              <Section label="Champions" />
              <div className={`${pad} pb-2 text-[13px]`}>
                {(meta.history ?? []).slice().reverse().map((h) => (
                  <div key={h.seasonYear} className="flex items-center justify-between border-b border-border/60 py-1.5 last:border-0"><span><b>{h.seasonYear}</b> · {h.standings[0]?.name ?? "No winner"}</span><span className="tabular-nums text-muted-foreground">{h.standings[0]?.total ?? ""}</span></div>
                ))}
              </div>
            </>
          )}
          <Trend leagueId={league.id} franchises={(meta as any).franchises ?? []} mine={(meta as any).myFranchiseId ?? null} pad={pad} />
          <ActivityFeed leagueId={league.id} pad={pad} />
          <Corrections leagueId={league.id} pad={pad} />
          {meta.isCommissioner && <AuditTrail leagueId={league.id} pad={pad} />}
        </div>
      )}
    </>
  );
}

/** A member can close the pinned note. Remembered per league in this browser and keyed to the note's
 *  post time, so the next note the commissioner posts shows again.
 */
function useNoteDismissal(leagueId: string, note: NoteMeta | undefined): [boolean, () => void] {
  const key = `fr:commishNoteDismissed:${leagueId}`;
  const stamp = note ? note.at || note.body : "";
  const [dismissedStamp, setDismissedStamp] = useState<string | null>(() => {
    try { return localStorage.getItem(key); } catch { return null; }
  });
  const dismiss = () => {
    setDismissedStamp(stamp);
    try { localStorage.setItem(key, stamp); } catch { /* private window: closes for this visit only */ }
  };
  return [!!stamp && dismissedStamp === stamp, dismiss];
}

function DismissNoteButton({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  return (
    <button type="button" data-no-touch-target="" onClick={onClick} aria-label="Dismiss commissioner's note" title="Dismiss" className={`absolute flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-secondary/10 hover:text-foreground ${className}`}>
      <X className="h-4 w-4" aria-hidden />
    </button>
  );
}

/** The commissioner's note as one 36px row; a tap opens the full note inline and a second tap folds it. */
function CollapsedNote({ body, onDismiss }: { body: string; onDismiss: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative mx-4 mt-2.5 rounded-md border border-secondary/40 bg-secondary/5 text-[13px]">
      <DismissNoteButton onClick={onDismiss} className="right-1 top-1" />
      <button type="button" data-no-touch-target="" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex h-9 w-full items-center gap-2 pl-3 pr-9 text-left">
        <span className="shrink-0 font-display text-[15px] tracking-wide text-secondary">Commissioner's Note</span>
        <span className="min-w-0 flex-1 text-muted-foreground">{open ? "Tap to close" : "Tap to read"}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && <div className="whitespace-pre-wrap pb-2 pl-3 pr-9">{body}</div>}
    </div>
  );
}

// Activity card version A: player news, team news and league housekeeping each get their own look,
// and pages are cut by height so the card stays about the same size whatever the rows hold.
const ACTIVITY_MIN_H = 300;
const ACTIVITY_MAX_H = 340;
type ActivityFeedItem = { at: string; kind: string; text: string; view?: ActivityView };

function ActivityPlayerLine({ p }: { p: ActivityPlayer }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="font-semibold">{p.name}</span>
      {p.mlbTeam && <TeamBadge team={p.mlbTeam} />}
      {p.pos && <span className="text-[11px] text-muted-foreground">{p.pos}</span>}
    </span>
  );
}

function ActivityRow({ it }: { it: ActivityFeedItem }) {
  const v = it.view ?? { type: "plain" as const, text: it.text };
  const when = <span className="w-14 shrink-0 pt-px tabular-nums text-[11px] text-muted-foreground">{fmtWhen(it.at)}</span>;
  const team = (name?: string | null) => name ? <span className="max-w-[38%] shrink-0 text-right text-[13px] font-semibold leading-tight">{name}</span> : null;
  if (v.type === "il") {
    return (
      <div className="flex gap-2.5 border-b border-border/60 py-2 last:border-0">
        {when}
        <div className="min-w-0 flex-1">
          <ActivityPlayerLine p={v.player} />
          <div className="mt-1"><span className="rounded bg-primary/10 px-1.5 py-px text-[11px] font-semibold text-primary">{activityBadge(v)}</span></div>
        </div>
        {team(v.team)}
      </div>
    );
  }
  if (v.type === "move") {
    return (
      <div className="flex gap-2.5 border-b border-border/60 py-2 last:border-0">
        {when}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5"><span className="rounded bg-sky-500/10 px-1.5 py-px text-[11px] font-semibold text-sky-700 dark:text-sky-300">{activityBadge(v)}</span>{v.byCommissioner && <span className="text-[11px] text-muted-foreground">by the commissioner</span>}</div>
          <div className="mt-1 flex flex-col gap-0.5 text-[13px]">
            {v.adds.map((p, i) => <span key={`a${i}`} className="flex flex-wrap items-center gap-1.5"><b className="font-semibold text-primary">Added</b><ActivityPlayerLine p={p} /></span>)}
            {v.drops.map((p, i) => <span key={`d${i}`} className="flex flex-wrap items-center gap-1.5"><b className="font-semibold text-red-600 dark:text-red-400">Dropped</b><ActivityPlayerLine p={p} /></span>)}
          </div>
          {v.note && <div className="mt-0.5 text-[11px] text-muted-foreground">{v.note}</div>}
        </div>
        {team(v.team)}
      </div>
    );
  }
  if (v.type === "team") {
    return (
      <div className="flex gap-2.5 border-b border-border/60 py-1.5 text-[13px] last:border-0">
        {when}
        <span><b className="font-semibold">{v.team}</b> <span className={v.rest.startsWith("joined") ? "" : "text-muted-foreground"}>{v.rest}</span></span>
      </div>
    );
  }
  if (v.type === "league") {
    return (
      <div className="flex items-center gap-2.5 border-b border-border/60 py-1 text-[12px] text-muted-foreground last:border-0">
        {when}
        <Settings className="h-3 w-3 shrink-0" aria-hidden />
        <span>{v.text}</span>
      </div>
    );
  }
  return (
    <div className="flex gap-2.5 border-b border-border/60 py-1.5 text-[13px] last:border-0">
      {when}
      <span className={it.kind === "bomb" ? "font-semibold" : ""}>{v.text}</span>
    </div>
  );
}

function ActivityFeed({ leagueId, pad }: { leagueId: string; pad: string }) {
  const q = useQuery<{ items: ActivityFeedItem[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/activity`] });
  const items = q.data?.items ?? [];
  // Each page starts where the last one ended; Newer pops back.
  const [starts, setStarts] = useState<number[]>([0]);
  const start = starts[starts.length - 1];
  // null = measure: render every remaining row in the capped box, then keep the ones that fit.
  const [fit, setFit] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setFit(null); }, [start, items.length]);
  useEffect(() => {
    const onResize = () => setFit(null);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useLayoutEffect(() => {
    if (fit !== null || !listRef.current) return;
    const rows = Array.from(listRef.current.children) as HTMLElement[];
    let n = 0;
    for (const r of rows) { if (r.offsetTop + r.offsetHeight > ACTIVITY_MAX_H) break; n++; }
    setFit(Math.max(1, n));
  }, [fit, start, items]);
  const shown = items.slice(start, fit === null ? items.length : start + fit);
  const end = start + shown.length;
  return (
    <div id="league-activity">
      <Section label="Activity" />
      <div className={pad}>
        <div ref={listRef} className="relative overflow-hidden" style={{ minHeight: items.length ? ACTIVITY_MIN_H : undefined, maxHeight: ACTIVITY_MAX_H }}>
          {shown.map((it, i) => <ActivityRow key={start + i} it={it} />)}
        </div>
        {items.length === 0 && <div className="py-3 text-xs text-muted-foreground">Nothing has happened yet. Roster moves, trades and joins land here.</div>}
      </div>
      {items.length > 0 && (starts.length > 1 || end < items.length) && (
        <div className={`${pad} flex items-center justify-between gap-2 border-t border-border/60 py-1.5`}>
          <SmallButton size="xs" variant="ghost" disabled={starts.length <= 1} onClick={() => setStarts(starts.slice(0, -1))}>Newer</SmallButton>
          <span className="text-[12px] tabular-nums text-muted-foreground">{start + 1} to {end} of {items.length}</span>
          <SmallButton size="xs" variant="ghost" disabled={end >= items.length} onClick={() => setStarts([...starts, end])}>Older</SmallButton>
        </div>
      )}
    </div>
  );
}

function Corrections({ leagueId, pad }: { leagueId: string; pad: string }) {
  const q = useQuery<{ rows: { gameDate: string; playerName: string; stat: string; from: number; to: number }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/corrections`] });
  const rows = q.data?.rows ?? [];
  const [open, setOpen] = useState(false);
  return (
    <>
      <Section label="Scoring Corrections" right={<SmallButton size="xs" variant="ghost" onClick={() => setOpen(!open)}>{open ? "Hide" : rows.length ? `${rows.length} in 3 weeks` : "None"}</SmallButton>} />
      {open && (
        <div className={`${pad} pb-3 text-[13px]`}>
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2 border-b border-border/60 py-1.5 last:border-0">
              <span className="w-14 shrink-0 text-[11px] tabular-nums text-muted-foreground">{r.gameDate.slice(5)}</span>
              <span className="min-w-0 flex-1 leading-tight [overflow-wrap:anywhere]">{r.playerName} <span className="text-muted-foreground">{r.stat}</span></span>
              <span className="tabular-nums"><span className="text-muted-foreground line-through">{r.from}</span> → <b>{r.to}</b></span>
            </div>
          ))}
          {rows.length === 0 && <div className="py-2 text-xs text-muted-foreground">No stat corrections for this league's players in the last three weeks. MLB corrections apply automatically and land here when they do.</div>}
        </div>
      )}
    </>
  );
}

function AuditTrail({ leagueId, pad }: { leagueId: string; pad: string }) {
  const q = useQuery<{ rows: { at: string; actor: string; action: string; text: string }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/audit`] });
  const rows = (q.data?.rows ?? []).filter((r) => r.action !== "settings_before");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Section label="Commissioner Log" right={<SmallButton size="xs" variant="ghost" onClick={() => setOpen(!open)}>{open ? "Hide" : `${rows.length} action${rows.length === 1 ? "" : "s"}`}</SmallButton>} />
      {open && (
        <div className={`${pad} pb-3 text-[13px]`}>
          {rows.map((r, i) => (
            <div key={i} className="flex gap-2.5 border-b border-border/60 py-1.5 last:border-0">
              <span className="w-14 shrink-0 text-[11px] tabular-nums text-muted-foreground">{fmtWhen(r.at)}</span>
              <span className="min-w-0 flex-1">{r.text} <span className="text-muted-foreground">· {r.actor}</span></span>
            </div>
          ))}
          {rows.length === 0 && <div className="py-2 text-xs text-muted-foreground">No commissioner actions yet.</div>}
        </div>
      )}
    </>
  );
}

export function Spark({ ranks, n }: { ranks: (number | null)[]; n: number }) {
  const pts = ranks.map((r, i) => (r == null ? null : [i, r] as [number, number])).filter(Boolean) as [number, number][];
  if (pts.length < 2) return <svg width="72" height="18" />;
  const w = 72, h = 18, maxI = Math.max(1, ranks.length - 1), maxR = Math.max(2, n);
  const x = (i: number) => (i / maxI) * (w - 2) + 1;
  const y = (r: number) => ((r - 1) / (maxR - 1)) * (h - 4) + 2;
  const d = pts.map(([i, r], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(r).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-primary" />
      <circle cx={x(last[0])} cy={y(last[1])} r="1.8" className="fill-primary" />
    </svg>
  );
}

function Trend({ leagueId, franchises, mine, pad }: { leagueId: string; franchises: { id: string; name: string }[]; mine: string | null; pad: string }) {
  const q = useQuery<{ dates: string[]; series: Record<string, (number | null)[]> }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/trend`] });
  const dates = q.data?.dates ?? [];
  const series = q.data?.series ?? {};
  const [open, setOpen] = useState(false);
  if (dates.length < RANK_TREND_MIN_DAYS) return null;
  const n = franchises.length;
  const rows = rankTrendRows(franchises, series);
  const shown = open ? rows : rows.slice(0, 6);
  return (
    <>
      <Section label={`Rank trend · ${dates.length} days`} right={rows.length > 6 ? <SmallButton size="xs" variant="ghost" onClick={() => setOpen(!open)}>{open ? "Top 6" : `All ${rows.length}`}</SmallButton> : undefined} />
      <div className={`${pad} pb-2`}>
        {shown.map((r) => (
          <div key={r.id} className="flex items-center gap-2.5 border-b border-border/60 py-1.5 text-[13px] last:border-0">
            <span className="w-5 tabular-nums text-muted-foreground">{r.last ?? "-"}</span>
            <span className={`min-w-0 flex-1 leading-tight [overflow-wrap:anywhere] ${r.id === mine ? "font-bold text-primary" : "font-semibold"}`}>{r.name}</span>
            <Spark ranks={r.ranks} n={n} />
            <span className={`w-9 text-right text-[11px] font-bold tabular-nums ${r.delta == null || r.delta === 0 ? "text-muted-foreground" : r.delta > 0 ? "text-primary" : "text-red-600"}`}>{r.delta == null ? "" : fmtMove(r.delta, "=")}</span>
          </div>
        ))}
      </div>
    </>
  );
}
