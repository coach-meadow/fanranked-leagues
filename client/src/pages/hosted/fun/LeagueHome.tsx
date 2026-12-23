/**
 * The desktop League home: Yahoo's league
 * page shape with what FanRanked adds. Left: the week's matchups with record
 * and rank, standings with title odds, the trade market, recent moves, the
 * commissioner's note. Right: the viewer's team snapshot, the best free
 * agents by Player Value, league chat, tonight's MLB games. A key-dates line
 * runs under the league name.
 */
import { CardRowsSkeleton } from "./Skeletons";
import { gamesPollMs } from "./liveScoreKeys";
import { useOpenRows, LinesCaret, LinesTable } from "./MatchupLines";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Plus } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { useToast } from "@/hooks/use-toast";
import { resolveCalendar, keyDates, calendarOptsOf } from "@shared/hosted/calendar";
import { BEST_AVAILABLE_COUNT, BEST_AVAILABLE_POOL, bestByDollars } from "@shared/hosted/bestAvailable";
import { legacyNoteOf } from "@shared/hosted/commishNote";
import { keyDateUses } from "@shared/hosted/leagueType";
import { CARD_TALK_LINES, cardTalkLines, feedFold } from "@shared/hosted/chatCard";
import { useChatChannels } from "./ChatChannels";
import { goWithin } from "./SetupChecklist";
import { Avatar, fmtDay, fmtTime, fmtRecord, fmtPts, fmtIp, fmtStat, etToday, ordinal, SmallButton } from "./AppShell";
import { bandTemplate, catLabel, isDenseBand } from "./rosterRow";
import { catsAfterLead } from "@shared/hosted/categoryOrder";
import { GameLine } from "./LineupMark";
import { TeamBadge } from "@/components/ui/team-badge";
import { PlayerName } from "./PlayerCard";
import { currentMatchupFor } from "./teamFirst";
import { NO_SCHEDULE_LINE, rowsToDraw, trimmedWeekLine } from "@shared/hosted/seasonSchedule";
import { h2hModeOf, opponentsPerPeriodOf, standingsStarted } from "@shared/hosted/standings";
import { bigScore, useMatchupRecap } from "./MatchupDetail";
import { CatBoxes, boxesWidth } from "./CatBoxes";
import { tiesLabel } from "./MatchupHead";
import { categoryTies, matchupOrder } from "@shared/hosted/matchupOrder";
import { weekLeader } from "@shared/hosted/recordBook";
import { isLowerBetter } from "@shared/hosted/scoringFormats";
import { useLeagueScoring } from "./leagueScoring";
import { awardsKey } from "./prefetch";
import { TransactionLedger } from "./TransactionLedger";
import { FilterTabs, type MoveFilter } from "./MoveCard";
import { invalidateLeague } from "./leagueKeys";
import { TeamLine, useTeamMarks } from "@/components/leagues/look/kit";
import { teamInitials } from "./teamInitials";

// gbText and usePlayoffOdds live in ./leagueHooks so the league shells can load this module by tab.
export { gbText, usePlayoffOdds } from "./leagueHooks";

/** The rail module head: Bebas 22 like CardHead, one link on the right. */
const head = (title: string, right?: React.ReactNode, compact = false) => (
  // On the phone the module head is the phone Section (Bebas 20, px-4, top rule).
  compact
    ? <div className="flex items-center justify-between border-t border-border bg-card px-4 pb-2 pt-3"><span className="font-display text-[20px] leading-none">{title}</span>{right}</div>
    : <div className="flex min-h-12 items-center justify-between border-b border-border px-6"><span className="py-3 font-display text-[22px] leading-none">{title}</span>{right}</div>
);
const link = (label: string, onClick: () => void) => <button type="button" onClick={onClick} className="text-[12px] font-semibold text-primary">{label}</button>;

/** "Trade deadline Sep 20 · 11 days", the four nearest dates still ahead. */
export function KeyDatesLine({ league, compact = false }: { league: any; compact?: boolean }) {
  const uses = keyDateUses(league);
  const cal = resolveCalendar(league.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season", calendarOptsOf(uses));
  const list = keyDates(cal, etToday(), uses).filter((k) => !k.past).slice(0, compact ? 3 : 4);
  if (!list.length) return null;
  return (
    <div className={compact ? "flex flex-wrap gap-x-4 gap-y-1 border-b border-border px-4 py-2.5 text-[12px] text-muted-foreground" : "flex flex-wrap gap-x-6 gap-y-1 px-1 pb-3 text-[12px] text-muted-foreground"}>
      {list.map((k) => <span key={k.key}><span className="font-semibold text-foreground">{k.label}</span> {fmtDay(k.date)} <span className="font-semibold text-primary">· {k.daysAway === 0 ? "today" : `${k.daysAway} day${k.daysAway === 1 ? "" : "s"}`}</span></span>)}
    </div>
  );
}

/** A week's matchups with the live results folded in, and whether any is live and whether all are final. */
function weekRows(d: any, week: number) {
  const liveById = new Map<string, any>(((d.live?.week === week ? d.live.matchups : null) ?? []).map((x: any) => [x.id, x]));
  const rows: any[] = d.matchups.filter((m: any) => m.week === week).map((m: any) => { const lv = liveById.get(m.id); return m.status === "final" || !lv?.result ? m : { ...m, result: lv.result, live: true }; });
  return { rows, anyLive: rows.some((m: any) => m.live), allFinal: rows.length > 0 && rows.every((m: any) => m.status === "final") };
}

/** "Final", "In Progress" or "Ahead", the week card's status beside its title. */
const weekStatus = (w: { anyLive: boolean; allFinal: boolean }) => (w.allFinal ? "Final" : w.anyLive ? "In Progress" : "Ahead");

/** Several opponents a period: what stands in for the rows not drawn, the week's game count (with a viewer's own games under it). */
function TrimmedNote({ draw }: { draw: { rows: any[]; total: number; trimmed: boolean } }) {
  const line = trimmedWeekLine(draw);
  return line ? <div className="px-6 py-2 text-[12px] text-muted-foreground">{line}</div> : null;
}

/** The week card's head: "Week 5 Matchups", the week's status and the week stepper. The League home's, and the synced
 *  league look's League tab, which steps the host's weeks. The look adds `sub`, a
 *  muted line beside the title (the week's dates), and `band={false}`, the plain white head of its approved board;
 *  without them the head is the hosted league's.
 */
export function WeekCardHead({ label, status, live, onPrev, onNext, sub, band = true }: { label: string; status: string; live: boolean; onPrev: () => void; onNext: () => void; sub?: React.ReactNode; band?: boolean }) {
  const title = <span className="font-display text-[22px] leading-none">{label} Matchups</span>;
  return (
    <div className={band ? "flex items-center justify-between border-b border-border bg-card px-6 py-2.5" : "flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-6 py-2"}>
      {sub == null ? title : <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">{title}<span className="text-[12px] font-medium tabular-nums text-muted-foreground">{sub}</span></span>}
      <span className="flex items-center gap-3">
        <span className={`text-[11px] ${live ? "font-bold text-primary" : "text-muted-foreground"}`}>{status}</span>
        <span className="inline-flex h-8 items-center rounded-md border border-border"><button type="button" onClick={onPrev} className="flex h-8 w-7 items-center justify-center" aria-label="Previous week"><ChevronRight className="h-4 w-4 rotate-180" /></button><span className="px-1 text-[12px] font-semibold">{label}</span><button type="button" onClick={onNext} className="flex h-8 w-7 items-center justify-center" aria-label="Next week"><ChevronRight className="h-4 w-4" /></button></span>
      </span>
    </div>
  );
}

/** The week's matchups the Yahoo way: name with record and rank, picture, one number a side. Click opens the matchup. */
export function HomeMatchups({ d, week, myFranchiseId, leagueId, onOpen, onPrev, onNext, label, categories = [], pointsFormat = false }: { d: any; week: number; myFranchiseId: string | null; leagueId: string; onOpen: (matchupId: string) => void; onPrev: () => void; onNext: () => void; label: string; categories?: string[]; pointsFormat?: boolean }) {
  const w = weekRows(d, week);
  const awards = useQuery<any>({ queryKey: [awardsKey(leagueId)], staleTime: 10 * 60_000 });
  const lastWeek = (awards.data?.weekly ?? []).filter((x: any) => x.week < week).slice(-1)[0];
  const draw = rowsToDraw(w.rows, myFranchiseId, opponentsPerPeriodOf(d.ctx?.settings));
  return (
    <>
      <WeekCardHead label={label} status={weekStatus(w)} live={w.anyLive} onPrev={onPrev} onNext={onNext} />
      {w.rows.length === 0 && <div className="px-6 py-4 text-[13px] text-muted-foreground">{NO_SCHEDULE_LINE}</div>}
      <TrimmedNote draw={draw} />
      <MatchupRows d={d} rows={draw.rows} leaderRows={draw.trimmed ? w.rows : undefined} myFranchiseId={myFranchiseId} onOpen={onOpen} categories={categories} pointsFormat={pointsFormat} allFinal={w.allFinal}
        after={lastWeek ? <span className="ml-auto text-muted-foreground">Week {lastWeek.week}: {lastWeek.name}, {lastWeek.of != null ? `led ${lastWeek.score} of ${lastWeek.of}` : lastWeek.score}</span> : null} />
    </>
  );
}

/**
 * The season's schedule on the Matchups tab: every week as the League home's week card, its title,
 * dates and status, then its matchups with record and rank, pictures, scores and category boxes, and its Team of the
 * Week. A row opens that matchup on This Week.
 */
export function ScheduleWeeks({ d, myFranchiseId, onOpen, weekLabel, categories = [], pointsFormat = false }: { d: any; myFranchiseId: string | null; onOpen: (matchupId: string, week: number) => void; weekLabel: (week: number) => string; categories?: string[]; pointsFormat?: boolean }) {
  const weeks = Array.from(new Set<number>(d.matchups.map((m: any) => Number(m.week)))).sort((a, b) => a - b);
  if (weeks.length === 0) return <div className="px-6 py-4 text-[13px] text-muted-foreground">{NO_SCHEDULE_LINE}</div>;
  const perPeriod = opponentsPerPeriodOf(d.ctx?.settings);
  return (
    <>
      {weeks.map((week) => {
        const w = weekRows(d, week);
        const first = w.rows[0];
        const draw = rowsToDraw(w.rows, myFranchiseId, perPeriod);
        return (
          <section key={week} aria-label={weekLabel(week)}>
            <div className="flex items-baseline justify-between gap-3 border-y border-border bg-card px-6 py-2.5">
              <span className="font-display text-[22px] leading-none">{weekLabel(week)}</span>
              <span className="text-[11px] text-muted-foreground">
                {first ? `${fmtDay(first.startsOn)} to ${fmtDay(first.endsOn)} · ` : ""}
                <span className={w.anyLive ? "font-bold text-primary" : ""}>{weekStatus(w)}</span>
              </span>
            </div>
            <TrimmedNote draw={draw} />
            <MatchupRows d={d} rows={draw.rows} leaderRows={draw.trimmed ? w.rows : undefined} myFranchiseId={myFranchiseId} onOpen={(id) => onOpen(id, week)} categories={categories} pointsFormat={pointsFormat} allFinal={w.allFinal} />
          </section>
        );
      })}
    </>
  );
}

/** What the Team of the Week did: "Led 8 of 18 categories", or its points. The synced league look's rows and its phone list. */
export const leaderWords = (leader: { n: number; of: number | null }): string => (leader.of != null ? `Led ${leader.n} of ${leader.of} categories` : `${fmtPts(leader.n)} pts`);

/** A matchup's boxes with its tied categories under them ("2 ties", MatchupHead's words), nothing there when none tied. */
function TiedUnder({ result, categories, flip }: { result: any; categories: string[]; flip: boolean }) {
  const ties = categoryTies(result);
  return (
    <span className="flex flex-col items-center gap-0.5">
      <CatBoxes result={result} categories={categories} flip={flip} />
      {ties > 0 && <span className="text-[10.5px] font-semibold tabular-nums text-muted-foreground">{tiesLabel(ties)}</span>}
    </span>
  );
}

/** A matchup's boxes (or its "vs") with a line under them: the synced look's Frank line (MatchupRows `noteOf`). */
function NoteUnder({ note, children }: { note: string; children: React.ReactNode }) {
  return (
    <span className="flex flex-col items-center gap-0.5">
      {children}
      <span className="whitespace-nowrap text-[10.5px] font-semibold tabular-nums text-muted-foreground">{note}</span>
    </span>
  );
}

/**
 * One week's matchup rows (the League home card's body, and each week of the Matchups schedule): name with record and
 * rank, picture, one number a side, the category boxes between, a caret that opens the lines, then the Team of the
 * Week. `after` sits at the end of that line (the League home's last week). Exported for the synced league look's
 * League tab, which hands it the same slice of `d` it reads: `rows` (each team's record, in standings
 * order), `fname`, `flogo` and `standings.kind`.
 */
export function MatchupRows({ d, rows, myFranchiseId, onOpen, categories, pointsFormat, allFinal, after, leaderRows, tieNote = false, noteOf, boxesOf }: { d: any; rows: any[]; /** The whole week when `rows` is only the viewer's games, so Team of the Week still reads the league. */ leaderRows?: any[]; myFranchiseId: string | null; onOpen: (matchupId: string) => void; categories: string[]; pointsFormat: boolean; allFinal: boolean; after?: React.ReactNode;
  /** The synced league look (slice B5, Nov 22 2026): the tied categories ("1 tie") under a matchup's boxes, as its approved board. */ tieNote?: boolean;
  /** The synced league look's Matchups tab (slice M9, Nov 23 2026): a line under a matchup's boxes (or its "vs"), in
   *  place of the tie count, such as Frank's "Projected 10-7-1 · 58%". Null for a matchup draws what it draws without it. */ noteOf?: (matchupId: string) => string | null;
  /** The synced look (slice M11, Nov 23 2026): boxes for a matchup whose result the host did not send (Frank's
   *  projected winners), drawn in place of the grey boxes; the score and the lines stay the host's. */ boxesOf?: (matchupId: string) => unknown }) {
  const sctx = useLeagueScoring();
  // The synced league look (slice A1, Nov 22 2026) marks a team by name and manager, no circle; hosted leagues keep the circle.
  const { marks, managerOf } = useTeamMarks();
  const circles = marks === "avatar";
  // Category leagues show every category as a box between the scores, hitting over pitching,
  // with the labels once above the list. Points leagues keep the plain "vs".
  const useBoxes = !pointsFormat && categories.length > 0;
  // A caret column opens a matchup's lines under it; Expanded opens them all. No Compact / Expanded switch for now; each matchup opens on its own.
  const lines = useOpenRows("compact", myFranchiseId);
  // The 36px columns hold the circles; with no circles they go.
  const ava = circles ? " 36px" : "";
  // A points week with notes (the synced look's Frank lines) widens the "vs" column to hold the line under it.
  const vsW = noteOf ? 150 : 20;
  const grid = useBoxes ? `minmax(0,1fr)${ava} 56px ${boxesWidth(categories, "desk", sctx)}px 56px${ava} minmax(0,1fr) 32px` : `minmax(0,1fr)${ava} 56px ${vsW}px 56px${ava} minmax(0,1fr)`;
  const rankOf = new Map<string, number>(d.rows.map((r: any, i: number) => [r.franchiseId, i + 1]));
  const recOf = new Map<string, any>(d.rows.map((r: any) => [r.franchiseId, r]));
  // Team of the Week: most categories led league-wide, or the top score in points.
  const leader = weekLeader(leaderRows ?? rows, (c) => isLowerBetter(c, sctx));
  const side = (fid: string, right: boolean) => {
    const r = recOf.get(fid);
    const record = r ? `${d.standings?.kind === "h2h" ? fmtRecord(r) : `${fmtPts(Number(r.points ?? 0))} pts`} · ${ordinal(rankOf.get(fid) ?? 0)}` : "";
    if (!circles) {
      return (
        <div className={`min-w-0 ${right ? "text-right" : "text-left"}`}>
          <TeamLine name={<span className={right ? "text-secondary" : "text-primary"}>{d.fname(fid)}</span>} manager={managerOf(fid)} mine={fid === myFranchiseId} sub={record} />
        </div>
      );
    }
    return (
      <div className={`min-w-0 ${right ? "text-right" : "text-left"}`}>
        <div className={`text-[13px] leading-4 [overflow-wrap:anywhere] ${fid === myFranchiseId ? "font-bold" : "font-medium"} ${right ? "text-secondary" : "text-primary"}`}>{d.fname(fid)}</div>{/* right=true is the LEFT column: the leader, navy */}
        <div className="text-[11px] text-muted-foreground">{record}</div>
      </div>
    );
  };
  const num = (m: any, s: "a" | "b", left = s === "a") => <span className={`font-display text-[26px] leading-none tabular-nums ${left ? "text-secondary" : "text-primary"}`}>{m.franchiseB ? bigScore(m.result, s) : ""}</span>;
  return (
    <>
      {rows.map((m: any) => {
        const mine = !!myFranchiseId && (m.franchiseA === myFranchiseId || m.franchiseB === myFranchiseId);
        // The team in the lead reads first (left, navy); the other team on the right in green. The one
        // exception is the viewer's own matchup: the viewer is always on the left and navy, even when trailing. The one rule the phone cards and the ledger use too (shared/hosted/matchupOrder).
        const { flip, left: L, right: R, leftSide: ls, rightSide: rs } = matchupOrder(m, myFranchiseId);
        const canLines = useBoxes && !!R && !!m.result && m.result.kind === "h2h_categories";
        const open = canLines && lines.isOpen(String(m.id), mine);
        const note = noteOf ? noteOf(String(m.id)) : null;
        const boxResult = m.result ?? (boxesOf ? boxesOf(String(m.id)) : null);
        const middle = useBoxes && m.franchiseB
          ? (note ? <NoteUnder note={note}><CatBoxes result={boxResult} categories={categories} flip={flip} /></NoteUnder> : tieNote ? <TiedUnder result={boxResult} categories={categories} flip={flip} /> : <CatBoxes result={boxResult} categories={categories} flip={flip} />)
          : (note && m.franchiseB ? <NoteUnder note={note}><span className="text-center text-[11px] text-muted-foreground">vs</span></NoteUnder> : <span className="text-center text-[11px] text-muted-foreground">{m.franchiseB ? "vs" : ""}</span>);
        return (
          <div key={m.id}>
          <div role="button" tabIndex={0} onClick={() => m.franchiseB && onOpen(m.id)} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && m.franchiseB) { e.preventDefault(); onOpen(m.id); } }}
            className={`grid cursor-pointer items-center gap-2.5 ${open ? "" : "border-b border-border/70"} px-6 py-2.5 hover:bg-primary/[0.05] ${mine ? "bg-primary/[0.08]" : ""}`} style={{ gridTemplateColumns: grid }}>
            {side(L, true)}
            {circles && <Avatar text={teamInitials(d.fname(L))} src={d.flogo(L)} size={36} title={d.fname(L)} teamId={L} />}
            <span className="text-right">{num(m, ls, true)}</span>
            {middle}
            <span className="text-left">{num(m, rs, false)}</span>
            {circles && (R ? <Avatar text={teamInitials(d.fname(R))} src={d.flogo(R)} size={36} title={d.fname(R)} teamId={R} /> : <span />)}
            {R ? side(R, false) : <span className="text-[13px] text-muted-foreground">bye</span>}
            {useBoxes && (canLines ? <LinesCaret open={open} onClick={() => lines.toggle(String(m.id), mine)} /> : <span />)}
          </div>
          {open && <div className="border-b border-border/70"><LinesTable result={m.result} categories={categories} left={{ name: d.fname(L), side: ls }} right={{ name: d.fname(R), side: rs }} /></div>}
          </div>
        );
      })}
      {(leader || after) && (
        <div className="flex items-center gap-2.5 bg-card px-6 py-2 text-[12px]">
          {leader && (circles
            ? <><Avatar text={teamInitials(d.fname(leader.fid))} src={d.flogo(leader.fid)} size={26} title={d.fname(leader.fid)} teamId={leader.fid} /><span><span className="font-bold">Team of the Week</span>{allFinal ? "" : " so far"}: {d.fname(leader.fid)}, {leader.of != null ? `led ${leader.n} of ${leader.of} categories` : `${fmtPts(leader.n)} pts`}</span></>
            : <><span><span className="font-bold">Team of the Week</span>{allFinal ? "" : " so far"}:</span><TeamLine tight name={d.fname(leader.fid)} manager={managerOf(leader.fid)} /><span>{leaderWords(leader)}</span></>)}
          {after}
        </div>
      )}
    </>
  );
}

/** The commissioner's note to the league, and the box to post one. One note per league (PRD bug 4): this is the
 *  same pinned note the strip shows at the top of the other tabs, so the League tab shows it here only. */
export function CommissionerCard({ league, note: noteProp, isCommissioner, myName, compact = false }: { league: any; note?: { body: string; at?: string; byName?: string | null } | null; isCommissioner: boolean; myName: string | null; compact?: boolean }) {
  const px = compact ? "px-4" : "px-6";
  const qc = useQueryClient();
  const { toast } = useToast();
  const note = noteProp ?? legacyNoteOf(league.settings);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const post = async () => {
    setBusy(true);
    try { await apiRequest("PUT", `/api/hosted/leagues/${league.id}/fun/note`, { body: text.trim() }); toast({ title: text.trim() ? "Note posted" : "Note cleared" }); setEditing(false); setText(""); invalidateLeague(qc, league.id); }
    catch (e) { toast({ title: "Not posted", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <>
      {head("Commissioner", isCommissioner && !editing ? link(note ? "Edit note" : "New note", () => { setText(note?.body ?? ""); setEditing(true); }) : undefined, compact)}
      {editing ? (
        <div className={`${px} py-3`}>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} placeholder="A note to every member. Weekly wrap-ups, rule reminders, the dues deadline." className="w-full rounded-md border border-border bg-background px-3 py-2 text-[13px]" />
          <div className="mt-2 flex gap-2"><SmallButton size="xs" disabled={busy} onClick={post}>Post</SmallButton><SmallButton size="xs" variant="outline" onClick={() => setEditing(false)}>Cancel</SmallButton>{note && <SmallButton size="xs" variant="ghost" disabled={busy} onClick={() => { setText(""); void post(); }}>Clear</SmallButton>}</div>
        </div>
      ) : note?.body ? (
        <div className={`${px} py-3`}>
          <div className="whitespace-pre-wrap text-[13px] leading-[19px]">{note.body}</div>
          <div className="mt-1.5 text-[11px] text-muted-foreground">{note.byName ?? "Commissioner"}{note.at ? ` · ${fmtDay(String(note.at).slice(0, 10))}` : ""}</div>
        </div>
      ) : (
        <div className={`${px} py-3 text-[13px] text-muted-foreground`}>{isCommissioner ? "Nothing posted. A note here goes to every member." : `Nothing from the commissioner${myName ? "" : ""} this week.`}</div>
      )}
    </>
  );
}

/** Recent moves with type tabs over the transaction ledger; `onMore` opens the full Transactions page. */
export function RecentMoves({ leagueId, compact = false, limit = 5, onMore }: { leagueId: string; compact?: boolean; limit?: number; onMore?: () => void }) {
  const [filter, setFilter] = useState<MoveFilter>("all");
  return (
    <>
      <FilterTabs value={filter} onChange={setFilter} pad={compact ? "px-4" : "px-6"} />
      <TransactionLedger leagueId={leagueId} compact={compact} limit={limit} filter={filter} onMore={onMore} />
    </>
  );
}

/** The viewer's team at a glance: record and rank, this week's tally, the win chance, moves used. No `onMatchup`
 * drops the Matchup button.
 */
export function MyTeamSnapshot({ d, league, myFranchiseId, onTeam, onMatchup }: { d: any; league: any; myFranchiseId: string | null; onTeam: () => void; onMatchup?: () => void }) {
  const mine = d.rows.find((r: any) => r.franchiseId === myFranchiseId);
  const rank = d.rows.findIndex((r: any) => r.franchiseId === myFranchiseId) + 1;
  const strip = myFranchiseId ? currentMatchupFor(d.matchups, d.live, myFranchiseId, etToday(), h2hModeOf(d.ctx?.settings) === "each_category") : null;
  const legality = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/legality`], enabled: !!myFranchiseId, staleTime: 60_000 });
  const budget = legality.data?.budget;
  const recap = useMatchupRecap(league.id, strip?.matchup ?? { id: "none", status: "scheduled", startsOn: "2999-01-01" });
  const iAmA = strip?.matchup?.franchiseA === myFranchiseId;
  const win = recap.data?.intel ? (iAmA ? recap.data.intel.winA : recap.data.intel.winB) : null;
  if (!myFranchiseId) return <div className="px-6 py-4 text-[13px] text-muted-foreground">Claim a team to see your snapshot here.</div>;
  const name = d.fname(myFranchiseId);
  // Several opponents a period: the week's record stands in for the one score, and "to win" (one game's odds) gives way to the count.
  const multi = !!strip?.record && (strip.games ?? 0) > 1;
  return (
    <>
      <div className="flex items-center gap-3 border-b border-border px-6 py-3">
        <Avatar text={teamInitials(name)} src={d.flogo(myFranchiseId)} size={44} title={name} teamId={myFranchiseId} />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold leading-[17px] [overflow-wrap:anywhere]">{name}</div>
          <div className="mt-0.5 flex items-baseline gap-2"><span className="font-display text-[20px] leading-none tabular-nums text-primary">{mine ? (d.standings?.kind === "h2h" ? fmtRecord(mine) : fmtPts(Number(mine.points ?? 0))) : "-"}</span><span className="text-[12px] text-muted-foreground">{rank && standingsStarted(d.rows) ? `${ordinal(rank)} of ${d.rows.length}` : ""}</span></div>
        </div>
      </div>
      <div className="grid grid-cols-3 border-b border-border px-6 py-2.5 text-center">
        <div><div className="font-display text-[20px] leading-none tabular-nums text-primary">{multi && strip?.record ? (strip.record.games > 0 ? fmtRecord(strip.record) : "-") : strip && strip.state !== "bye" ? (strip.kind === "points" ? strip.myScore || "-" : `${strip.myScore || "0"}–${strip.theirScore || "0"}`) : "-"}</div><div className="text-[11px] text-muted-foreground">this week</div></div>
        {multi ? <div><div className="font-display text-[20px] leading-none tabular-nums">{strip!.games}</div><div className="text-[11px] text-muted-foreground">opponents</div></div> : <div><div className="font-display text-[20px] leading-none tabular-nums">{win != null ? `${win}%` : "-"}</div><div className="text-[11px] text-muted-foreground">to win</div></div>}
        <div><div className="font-display text-[20px] leading-none tabular-nums">{budget && budget.weeklyLimit > 0 ? `${budget.weekUsed}/${budget.weeklyLimit}` : "-"}</div><div className="text-[11px] text-muted-foreground">moves used</div></div>
      </div>
      <div className="flex gap-2 px-6 py-2.5"><SmallButton className="flex-1" onClick={onTeam}>My Team</SmallButton>{onMatchup && <SmallButton className="flex-1" variant="outline" onClick={onMatchup}>Matchup</SmallButton>}</div>
    </>
  );
}

/** The best free agents by Player Value, row for row the iPhone app's Players list. Each group has one header
 *  band of stat labels; each row is the season rank (or $ Value, from the dropdown in the head) as a navy Bebas
 *  number, the name in bold green with the positions beside it, the team badge and the game on the day an add takes
 *  effect under it, a faint green + to add, and the season line on the band's grid underneath.
 */
export function BestAvailable({ leagueId, onAdd, onMore, compact = false }: { leagueId: string; onAdd: (playerId: string) => void; onMore: () => void; /** The phone League home shows three hitters and two pitchers at px-4. */ compact?: boolean }) {
  const px = compact ? "px-4" : "px-6";
  // Rank by default, as the app shows it; a dropdown (not a two-way switch) turns the number to $ Value.
  const [show, setShow] = useState<"rank" | "value">("rank");
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const h = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/available?slot=H&scope=fa&limit=${BEST_AVAILABLE_POOL}`], staleTime: 5 * 60_000 });
  const p = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/available?slot=P&scope=fa&limit=${BEST_AVAILABLE_POOL}`], staleTime: 5 * 60_000 });
  const count = BEST_AVAILABLE_COUNT[compact ? "phone" : "desktop"];
  const hitters = bestByDollars((h.data?.players ?? []) as any[], count.H);
  const pitchers = bestByDollars((p.data?.players ?? []) as any[], count.P);
  const movesOpen = h.data?.roster?.movesOpen;
  const nextDay = h.data?.waivers?.addEffective === "next_day";
  const gameOf = (x: any) => (x.games ? (nextDay ? x.games.tomorrow : x.games.today) : x.next ?? null);
  const group = (label: string, rows: any[], q: any, pitcher: boolean) => {
    // After the H/AB or IP lead, each category once: a league that scores IP shows his innings once, in the lead.
    const cats: string[] = catsAfterLead(((q.data?.slotCats ?? []) as string[]).map(String), pitcher ? "P" : "H");
    const cols = [pitcher ? "IP" : "H/AB", ...cats.map((c) => catLabel(c, sctx))];
    // Past ten columns the line splits in two so nothing scrolls sideways (as before).
    const wrap = cols.length > 10;
    const per = wrap ? Math.ceil(cols.length / 2) : cols.length;
    const chunks = <T,>(xs: T[]): T[][] => (wrap ? [xs.slice(0, per), xs.slice(per)] : [xs]);
    // Past eight columns the season line runs dense, as the card did before: smaller type, the lead and the rate stats a
    // bigger share and a gap between cells, so ".255 .331 .475" never runs together (seen live Nov 28 2026 on SCV's ten).
    const dense = isDenseBand(cols.length, wrap);
    const keys = ["lead", ...cats];
    // The app's line: H/AB (or IP) at the left edge with a little more room, the last stat at the right edge, the rest centered.
    const gridOf = (n: number) => (dense
      ? { gridTemplateColumns: bandTemplate(keys, true, true), columnGap: 2 }
      // Every track starts from zero, so a wide value ("175/626") cannot widen its column in one row and push the rest off
      // the header's grid.
      : { gridTemplateColumns: n >= 3 ? `minmax(0, 1.5fr) repeat(${n - 2}, minmax(0, 1fr)) minmax(0, 1.1fr)` : `repeat(${Math.max(1, n)}, minmax(0, 1fr))`, columnGap: 4 });
    const align = (i: number, n: number) => (i === 0 ? "text-left" : i === n - 1 ? "text-right" : "text-center");
    const line = (x: any): string[] => {
      const y = x.ytd ?? {};
      const lead = pitcher ? (y.IP != null ? fmtIp(y.IP) : "-") : `${Number(y.H ?? 0)}/${Number(y.AB ?? 0)}`;
      return [lead, ...cats.map((c) => (y[c] == null ? "-" : fmtStat(c, y[c])))];
    };
    return (
      <div>
        <div className={`${px} pb-2 pt-3`}><span className="font-display text-[18px] leading-none">{label}</span></div>
        <div className={`border-y border-border bg-card ${px} py-1.5`}>
          {chunks(cols).map((part, k) => (
            <div key={k} className={`grid font-bold text-muted-foreground ${dense ? "text-[10px]" : "text-[11px]"}`} style={gridOf(part.length)}>
              {/* Keyed by the column, never its words: two heads can read the same. */}
              {part.map((c, i) => <span key={chunks(keys)[k][i]} className={align(i, part.length)}>{c}</span>)}
            </div>
          ))}
        </div>
        {rows.map((x) => (
          <div key={x.id} className={`border-b border-border ${px} pb-2 pt-2.5`} data-testid="best-available-row">
            <div className={`grid items-center gap-x-2 ${compact ? "grid-cols-[40px_minmax(0,1fr)_28px]" : "grid-cols-[36px_minmax(0,1fr)_24px]"}`}>
              <span className={`text-center font-display leading-none text-secondary dark:text-foreground ${show === "value" ? (compact ? "text-[19px]" : "text-[17px]") : (compact ? "text-[25px]" : "text-[22px]")}`}>
                {show === "value" ? `$${Number(x.dollars).toFixed(1)}` : x.rank != null ? x.rank : "-"}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className={`whitespace-nowrap font-bold leading-[1.15] text-primary ${compact ? "text-[15px]" : "text-[13.5px]"}`}><PlayerName id={x.id} name={x.name} noTouchTarget /></span>
                  <span className="whitespace-nowrap text-[11.5px] text-muted-foreground">{(x.positions ?? []).slice(0, 3).join(", ")}</span>
                </div>
                <div className={`mt-0.5 flex items-center gap-1.5 text-muted-foreground ${compact ? "text-[12px]" : "text-[11px]"}`}>
                  {x.team && <TeamBadge team={x.team} />}
                  <GameLine g={gameOf(x)} />
                </div>
              </div>
              {movesOpen !== false ? (
                <button type="button" data-no-touch-target onClick={() => onAdd(x.id)} aria-label={`Add ${x.name}`} title="Add"
                  className="relative flex h-7 w-7 items-center justify-center rounded-md text-primary/45 transition-colors before:absolute before:-inset-2 before:content-[''] hover:text-primary">
                  <Plus className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                </button>
              ) : <span />}
            </div>
            <div className="mt-1.5">
              {chunks(line(x)).map((part, k) => (
                <div key={k} className={`grid leading-tight tabular-nums text-foreground ${dense ? (compact ? "text-[12px]" : "text-[11px]") : compact ? "text-[14px]" : "text-[12.5px]"}`} style={gridOf(part.length)}>
                  {part.map((v, j) => <span key={j} className={`${align(j, part.length)} ${v === "-" || v === "0" ? "text-muted-foreground/60" : ""}`}>{v}</span>)}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  };
  return (
    <>
      {head("Best Available", (
        <span className="flex items-center gap-3">
          <select value={show} onChange={(e) => setShow(e.target.value as "rank" | "value")} aria-label="Show rank or value" data-no-touch-target
            className="h-7 rounded-md border border-border bg-background pl-2 pr-6 text-[12px] font-semibold text-foreground">
            <option value="rank">Rank</option>
            <option value="value">$ Value</option>
          </select>
          {link("All Players", onMore)}
        </span>
      ), compact)}
      {h.isLoading && <CardRowsSkeleton pad={px} rows={compact ? 5 : 8} rowH={76} label="Loading the best available players." />}
      {!h.isLoading && hitters.length === 0 && pitchers.length === 0 && <div className={`${px} py-3 text-[13px] text-muted-foreground`}>Player Values fill in once the season's lines are in.</div>}
      {hitters.length > 0 && group("Hitters", hitters, h, false)}
      {pitchers.length > 0 && group("Pitchers", pitchers, p, true)}
    </>
  );
}

/**
 * The League tab's chat card: the last three league messages and a box to add one. In a league with channels the messages are what people said in the main channel, and the feeds' new lines
 * (injured list moves, settings, results, posted by FanRanked) fold into one quiet row under the box that opens the
 * busiest feed. Every other league keeps its one stream's last three lines.
 */
export function ChatPreview({ leagueId, franchiseNames, onOpen }: { leagueId: string; franchiseNames: string[]; onOpen: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const base = `/api/hosted/leagues/${leagueId}/chat`;
  const channels = useChatChannels(leagueId);
  // The Chat tab's own test for a league with channels (ChatTab.tsx): two or more.
  const list = channels.list && channels.list.channels.length >= 2 ? channels.list : null;
  const main = list?.channels.find((c) => c.isMain) ?? null;
  const key = main ? `${base}?channel=${main.id}` : base;
  // Read once the channels are known, so a league with channels never shows its whole stream first.
  const q = useQuery<any>({ queryKey: [key], refetchInterval: 60_000, enabled: !channels.pending });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const lines: any[] = q.data?.messages ?? [];
  const msgs: any[] = main ? cardTalkLines(lines) : lines.slice(-CARD_TALK_LINES);
  const fold = list ? feedFold(list.channels) : null;
  const send = async () => {
    const body = draft.trim(); if (!body) return;
    setBusy(true);
    try { await apiRequest("POST", base, main ? { body, channelId: main.id } : { body }); setDraft(""); qc.invalidateQueries({ queryKey: [key] }); }
    catch (e) { toast({ title: "Not sent", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const ago = (iso: string) => { const m = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
  void franchiseNames;
  return (
    <>
      {head("League Chat", link("Open", onOpen))}
      {msgs.length === 0 && <div className="px-6 py-3 text-[13px] text-muted-foreground" data-testid="chat-card-empty">Nothing said yet. Start it.</div>}
      {msgs.map((m) => (
        <div key={m.id} className="flex gap-2.5 border-b border-border/70 px-6 py-2 text-[13px]" data-testid="chat-card-line">
          <Avatar text={teamInitials(m.displayName ?? "?")} size={28} title={m.displayName ?? ""} />
          <div className="min-w-0 flex-1">
            <div className="flex justify-between gap-2"><span className="text-[12px] font-semibold [overflow-wrap:anywhere]">{m.displayName ?? "A member"}</span><span className="text-[11px] text-muted-foreground">{ago(m.createdAt)}</span></div>
            <div className="leading-[17px] [overflow-wrap:anywhere]">{m.body}</div>
          </div>
        </div>
      ))}
      <form className="flex gap-2 px-6 py-2.5" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder="Say something to the league" className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-[13px]" />
        <SmallButton size="xs" disabled={busy || !draft.trim()} onClick={send}>Send</SmallButton>
      </form>
      {fold && (
        <button type="button" onClick={() => goWithin(`?tab=chat&channel=${encodeURIComponent(fold.openSlug)}`)} data-testid="chat-card-feeds"
          className="flex w-full items-center justify-between gap-2.5 rounded-b-[inherit] border-t border-border/70 bg-card px-6 py-[9px] text-left text-[12px] text-muted-foreground hover:bg-muted/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
          <span className="min-w-0">
            <span className="block font-semibold text-foreground">{fold.title}</span>
            <span className="block text-[11px] leading-[1.3] [overflow-wrap:anywhere]">{fold.line}</span>
          </span>
          <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </button>
      )}
    </>
  );
}

/** Tonight's MLB games from the schedule feed, the live ones first. */
export function TonightInMlb({ leagueId }: { leagueId: string }) {
  const today = etToday();
  // Game-aware (speed build, Oct 3 2026): every minute only while a game is on or about to start.
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/games?date=${today}`], refetchInterval: (query) => gamesPollMs(query.state.data?.games, Date.now()) });
  const games: any[] = q.data?.games ?? [];
  const live = games.filter((g) => g.live).length;
  const order = (g: any) => (g.live ? 0 : g.final ? 2 : 1);
  const sorted = [...games].sort((a, b) => order(a) - order(b) || new Date(a.start ?? 0).getTime() - new Date(b.start ?? 0).getTime());
  return (
    <>
      {head("Tonight in MLB", <span className={`text-[11px] ${live ? "font-bold text-primary" : "text-muted-foreground"}`}>{live ? `${live} live` : games.length ? `${games.length} games` : ""}</span>)}
      {games.length === 0 && (q.isLoading ? <CardRowsSkeleton pad="px-6" rows={6} rowH={31} label="Loading tonight's games." /> : <div className="px-6 py-3 text-[13px] text-muted-foreground">No games today.</div>)}
      {sorted.map((g) => { const sc = (g.live || g.final) && g.score ? g.score : null; return (
        <div key={g.gamePk} className="grid items-center gap-1.5 border-b border-border/70 px-6 py-1.5 text-[12px]" style={{ gridTemplateColumns: "40px 24px 14px 24px 40px minmax(0,1fr)" }}>
          <span><TeamBadge team={g.away} /></span>
          <span className="text-right font-bold tabular-nums">{sc ? sc.away : ""}</span>
          <span className="text-center text-muted-foreground">{sc ? "" : "@"}</span>
          <span className="font-bold tabular-nums">{sc ? sc.home : ""}</span>
          <span><TeamBadge team={g.home} /></span>
          <span className={`text-right ${g.live ? "font-bold text-primary" : "text-muted-foreground"}`}>{g.live ? (g.score?.inning ?? "Live") : g.final ? "Final" : g.start ? fmtTime(g.start) : g.status}</span>
        </div>
      ); })}
    </>
  );
}
