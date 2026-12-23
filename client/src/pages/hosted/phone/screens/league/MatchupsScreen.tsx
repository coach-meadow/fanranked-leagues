/**
 * Spec block `matchups` (Matchups and Matchup Detail). Matchups keeps today's page exactly, only the
 * phone feel changes. So this is today's Matchups tab (fun/DynastyLeague.tsx, the `matchups` tab: Segmented, Stepper,
 * MatchupsRows on PhoneMatchupCard, MySeason / SeasonSchedule, BracketPanel frame="phone") and today's matchup screen
 * (fun/MatchupDetail.tsx CatsMatchup and BoxPhone) drawn in the spec's markup: the same cards in the same order, the
 * same colors (navy the left team won the category, green the right team, gray tied), the same footer links.
 *
 * The rules are today's shared helpers: matchupOrder (who reads left), sideTotals and categoryTies (the score and the
 * ties), finalStatusLabel, drawsCategoryLines, periodRecord, the recap's perCategory winners, useMatchupDay. A points
 * matchup keeps today's PointsMatchup screen (the `today` node), drawn outside the kit's scope.
 */
import { useState, type ReactNode } from "react";
import type { StatLine } from "@shared/hosted/scoringFormats";
import { derivedStat, scoringContext } from "@shared/hosted/scoringFormats";
import { matchupOrder, sideTotals, categoryTies, periodRecord } from "@shared/hosted/matchupOrder";
import { drawsCategoryLines } from "@shared/hosted/matchupPayload";
import { opponentsPerPeriodOf, h2hModeOf } from "@shared/hosted/standings";
import { finalStatusLabel } from "@shared/hosted/commishOverrides";
import { playoffRoundName, sideWon, scoreText } from "@shared/hosted/bracket";
import { bracketGroups, bracketIntro, bracketPlaceLine, bracketStatusLine } from "../../../fun/bracketView";
import { dayCategoryRows, dayGamesLine } from "@shared/hosted/teamDayTotals";
import { NO_SCHEDULE_LINE } from "@shared/hosted/seasonSchedule";
import { useQuery } from "@tanstack/react-query";
import { etToday, fmtDay, fmtPts, fmtRecord, fmtStat, posList } from "../../../fun/AppShell";
import { playoffRoundLabel } from "../../../fun/numbers";
import { useIntent, matchupRecapKey } from "../../../fun/prefetch";
import { useOpenRows } from "../../../fun/MatchupLines";
import { tieText } from "../../../fun/MatchupHead";
import { bigScore } from "../../../fun/leagueHooks";
import { LiveAgo } from "../../../fun/LeagueStrip";
import { LiveBadge } from "../../../fun/useLiveScores";
import { useMatchupRecap, boxCols, withIp, played, splitRows, leadOf } from "../../../fun/MatchupDetail";
import { MatchupExtras } from "../../../fun/ScoringExtras";
import { useMatchupDay, LineupRows, SubBar, DayWait, dayCells } from "../../../fun/PointsMatchup";
import { catDayLine, catLabel } from "../../../fun/rosterRow";
import { sideOutcome } from "@shared/hosted/bracket";
import { PlayerOverrideMark, usePlayerCard } from "../../../fun/PlayerCard";
import { MySeason } from "../../../fun/MySeason";
import { SeasonSchedule } from "../../../fun/SeasonSchedule";
import { NoScheduleCardView, noScheduleCardFor } from "../../../fun/OffseasonState";
import { BuildScheduleButton } from "../../../fun/SchedulePanel";
import { scheduleFact } from "../../../fun/leagueHooks";
import { useLeagueScoring } from "../../../fun/leagueScoring";
import { ClubChip, ColHead, HostedRoot, QuietLine, SectionHead } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import { useHostedBar } from "../../shell/barContext";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { useLeagueData, withLive, type LeagueData } from "./reads";
import { CatGrid, CatTables, MuHead, MuLegend, NvSeg, catRowsOf, rowButton, type MuSide } from "./parts";
import { weekDatesLine } from "./format";

const categoriesOf = (league: any): string[] => (Array.isArray(league?.settings?.scoring?.categories) ? league.settings.scoring.categories : []);

/** "All 14 MLB games final", or "LIVE · 3 of 14 MLB games in progress" (fun/LeagueStrip.tsx part="top"), in season only. */
export function liveLineText(meta: any): { text: string; live: boolean; at: string | null } | null {
  const live = meta?.live;
  if (meta?.league?.state !== "in_season") return null;
  if (meta?.liveNow) return { text: `LIVE${live ? ` · ${live.inProgress} of ${live.total} MLB game${live.total === 1 ? "" : "s"} in progress` : " · scores refresh every minute"}`, live: true, at: live?.updatedAt ?? null };
  if (live && live.total > 0 && live.final === live.total && live.updatedAt) return { text: live.total === 1 ? "The 1 MLB game is final" : `All ${live.total} MLB games final`, live: false, at: live.updatedAt };
  return null;
}

/** The games line (spec .onl over the Matchups tab; `xs` on the League home beside the season picker). */
export function LiveLine({ meta, xs = false }: { meta: any; xs?: boolean }) {
  const l = liveLineText(meta);
  if (!l) return xs ? <span /> : null;
  const body = <>{l.text} <LiveAgo at={l.at} /></>;
  if (xs) return <span className="xs" style={l.live ? { color: "var(--greenTx)", fontWeight: 600 } : undefined}>{body}</span>;
  return <div className="onl" style={{ padding: "8px 12px 4px", fontWeight: 600, ...(l.live ? { color: "var(--greenTx)" } : {}) }}>{body}</div>;
}

/** "Playoff Round 2" once the week belongs to the bracket, else "Week 5" (DynastyLeague weekLabel). */
export const weekLabelOf = (matchups: any[], week: number): string => {
  const r = matchups.find((m: any) => m.week === week && m.playoffRound);
  return r ? playoffRoundLabel(r.playoffRound) : `Week ${week}`;
};

/** The "rec · place" line under a team in a matchup head (DynastyLeague recordLineOf). */
export const recLineOf = (data: LeagueData) => (fid: string | null | undefined): string | null => {
  if (!fid) return null;
  const rec = data.recordOf(fid);
  return rec ? `${rec} · ${data.placeOf(fid) ?? ""}` : null;
};

export function MatchupsScreen({ ctx, today }: HostedScreenProps) {
  if (ctx.matchup) return <MatchupScreen ctx={ctx} today={today} />;
  return <MatchupsTab ctx={ctx} />;
}

/* ---------- The Matchups tab ---------- */

function MatchupsTab({ ctx }: { ctx: HostedScreenCtx }) {
  useHostedBar({ title: ctx.league?.name ?? "Matchups", sub: "" });
  const data = useLeagueData(ctx);
  const weeks = ctx.weeks?.length ? ctx.weeks : (Array.from(new Set(data.matchups.map((m: any) => m.week))).sort((a: any, b: any) => a - b) as number[]);
  const week = ctx.week ?? weeks[0] ?? 1;
  const dLike = useScheduleD(ctx, data);
  // No schedule yet: the website's one card, with the dates up to the
  // season's start and the commissioner's Build Schedule; no tabs, no week stepper, no playoffs. Outside the kit's
  // scope, as Schedule's views are (its button reset would strip the card's buttons).
  if (scheduleFact(data.matchupsQ) === 0) return <NoScheduleCardView compact card={noScheduleCardFor(ctx.meta)} build={<BuildScheduleButton ctx={ctx.d.ctx} rows={data.matchups} />} />;
  return (
    <>
      <HostedRoot>
        <div>
          <LiveLine meta={ctx.meta} />
          <div className="pad" style={{ marginTop: 6 }}>
            <NvSeg items={[{ id: "week", label: "This Week" }, { id: "schedule", label: "Schedule" }]} active={ctx.matchView} onChange={(v) => ctx.setMatchView(v as "week" | "schedule")} />
          </div>
          {ctx.matchView === "week" && (<>
            <div className="pad" style={{ marginTop: 10 }}>
              <div className="wkst">
                <button type="button" className="ib" aria-label="Previous week" disabled={week <= (weeks[0] ?? week)} onClick={() => ctx.setWeek(Math.max(weeks[0] ?? 1, week - 1))}>‹</button>
                <b>{weekLabelOf(data.matchups, week)}</b>
                <button type="button" className="ib" aria-label="Next week" disabled={week >= (weeks[weeks.length - 1] ?? week)} onClick={() => ctx.setWeek(Math.min(weeks[weeks.length - 1] ?? week, week + 1))}>›</button>
              </div>
            </div>
            <WeekCards ctx={ctx} data={data} week={week} />
          </>)}
        </div>
      </HostedRoot>
      {/* Schedule keeps today's views (MySeason from the viewer's side, the whole season without a team), outside the
          kit's scope (CODEMAP section 4: the kit's button reset breaks today's components). */}
      {ctx.matchView === "schedule" && (ctx.myFranchiseId
        ? <MySeason d={dLike} myFranchiseId={ctx.myFranchiseId} onTeam={ctx.openTeam} onWeek={(w) => { ctx.setWeek(w); ctx.setMatchView("week"); }} />
        : <SeasonSchedule d={dLike} myFranchiseId={null} compact onTeam={ctx.openTeam} />)}
      <HostedRoot><Playoffs ctx={ctx} data={data} /></HostedRoot>
    </>
  );
}

/** The shape today's schedule views read from useDynasty (matchups, live, rows, fname, flogo, ctx.settings). */
export function useScheduleD(ctx: HostedScreenCtx, data: LeagueData) {
  const flogo = (fid: string) => (ctx.franchises ?? []).find((f: any) => f.id === fid)?.logoUrl ?? null;
  return { matchups: data.matchups, live: data.live, rows: data.rows, fname: data.fname, flogo, ctx: { settings: ctx.league?.settings } };
}

/** Every matchup of the week as its own card (MatchupsRows), the viewer's first on the green tint, then the dates. */
export function WeekCards({ ctx, data, week, only }: { ctx: HostedScreenCtx; data: LeagueData; week: number; only?: "mine" }) {
  const sctx = useLeagueScoring();
  const intent = useIntent();
  const myId = ctx.myFranchiseId ?? null;
  const lines = useOpenRows("compact", myId);
  const categories = categoriesOf(ctx.league);
  const settings = ctx.league?.settings;
  const catLeague = categories.length > 0 && settings?.scoring?.format !== "h2h_points";
  const recLine = recLineOf(data);
  const rows = data.matchups.filter((m: any) => m.week === week && (only !== "mine" || (!!myId && (m.franchiseA === myId || m.franchiseB === myId)))).map((m: any) => withLive(data.live, m));
  if (data.matchupsQ.isLoading) return <div className="stack"><div className="card"><QuietLine>Loading the matchups.</QuietLine></div></div>;
  if (data.matchupsQ.error) return <div className="stack"><div className="card"><QuietLine>The matchups did not load. <button type="button" className="link" onClick={() => data.matchupsQ.refetch()}>Try Again</button></QuietLine></div></div>;
  if (!rows.length) return only ? null : <div className="stack"><div className="card"><QuietLine>No schedule yet. The commissioner builds the schedule when the season is set up.</QuietLine></div></div>;
  const isMine = (m: any) => !!myId && (m.franchiseA === myId || m.franchiseB === myId);
  const ordered = [...rows].sort((a: any, b: any) => Number(isMine(b)) - Number(isMine(a)));
  // "Your Week: 4-2-1 Against 7 Opponents" in a league playing several opponents a period (DynastyLeague PeriodRecordLine).
  const faced = myId && opponentsPerPeriodOf(settings) > 1 ? rows.filter((m: any) => m.franchiseB && isMine(m)).length : 0;
  const rec = faced >= 2 ? periodRecord(rows, myId!, h2hModeOf(settings) === "each_category") : null;
  const first = rows[0];
  return (
    <>
      {rec && <div className="onl" style={{ padding: "10px 12px 0" }}><b>Your Week:</b> {rec.games > 0 ? `${fmtRecord(rec)} Against ${faced} Opponents` : `${faced} Opponents`}</div>}
      {ordered.map((m: any) => {
        const mine = isMine(m);
        const draws = drawsCategoryLines(m.result, opponentsPerPeriodOf(settings));
        const { flip, left, right, leftSide, rightSide } = matchupOrder(m, myId);
        const r = m.result;
        const tot = sideTotals(r);
        const pts = r?.kind === "h2h_points";
        const score = (s: "a" | "b") => (r && r.kind !== "bye" && tot ? (pts ? fmtPts(tot[s]) : String(tot[s])) : "");
        // Today's live badge in place of "Live" while the feed is connected (DynastyLeague MatchupsRows).
        const status = m.status === "final" ? finalStatusLabel(r) : m.live ? (ctx.d?.liveConnected ? <LiveBadge /> : "Live") : r ? "In progress" : "Preview";
        const canLines = catLeague && !!m.franchiseB && draws;
        const open = canLines && lines.isOpen(String(m.id), mine);
        const L: MuSide = { teamId: left, name: data.fname(left), line: recLine(left), logo: (ctx.franchises ?? []).find((f: any) => f.id === left)?.logoUrl ?? null };
        const R: MuSide | null = right ? { teamId: right, name: data.fname(right), line: recLine(right), logo: (ctx.franchises ?? []).find((f: any) => f.id === right)?.logoUrl ?? null } : null;
        const openIt = right ? () => ctx.openMatchup(m) : undefined;
        void flip;
        return (
          <div key={m.id} className="stack" style={{ marginBottom: 12 }}>
            <div className={`card mcard${mine ? " me" : ""}`} {...rowButton(openIt)} {...(openIt ? intent(() => matchupRecapKey(ctx.leagueId, m, etToday())) : {})} style={{ cursor: openIt ? "pointer" : undefined }}>
              <MuHead left={L} right={R} leftScore={score(leftSide)} rightScore={R ? score(rightSide) : ""} status={<>{status}{tieText(categoryTies(r))}</>} />
              {R && catLeague && draws && !open && <CatGrid categories={categories} result={r} leftSide={leftSide} sctx={sctx} />}
              {R && catLeague && draws && !open && <MuLegend left={L.name} right={R.name} />}
              {open && R && <div onClick={(e) => e.stopPropagation()}><CatTables rows={catRowsOf(r)} categories={categories} leftSide={leftSide} leftName={L.name} rightName={R.name} sctx={sctx} /></div>}
              {R && (
                <div className="cardf" onClick={(e) => e.stopPropagation()} style={{ gridTemplateColumns: canLines ? "1fr 1fr" : "1fr" }}>
                  <button type="button" onClick={() => ctx.openMatchup(m)}>{m.status === "final" ? "Recap" : m.live ? "Full Matchup" : "Preview"} ›</button>
                  {canLines && (
                    <button type="button" aria-expanded={open} onClick={() => lines.toggle(String(m.id), mine)}>
                      {open ? "Hide Totals" : "Category Totals"} <HostedIcon name="down" size="s" style={open ? { transform: "rotate(180deg)" } : undefined} />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {!only && first && <div className="xs" style={{ padding: "2px 12px 12px" }}>{weekDatesLine(first.startsOn, first.endsOn, fmtDay)}.</div>}
    </>
  );
}

/** The bracket (fun/PlayoffBracket.tsx, frame="phone"): rounds with their dates, the seeded pairs, scores, the champion. */
function Playoffs({ ctx, data: league }: { ctx: HostedScreenCtx; data: LeagueData }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/playoffs`] });
  if (!data) return null;
  const rounds: any[] = data.rounds ?? [];
  if (!data.configured && rounds.length === 0) return null;
  const teams = Number(data.config?.teams ?? 0);
  const seeds: Record<string, number> = data.seeds ?? {};
  const fname = league.fname;
  // Today's bracket words and groups (fun/bracketView.ts, the same PlayoffBracket.tsx prints).
  const intro = bracketIntro(data, fmtDay);
  const placeLine = bracketPlaceLine(data, fname);
  const pair = (m: any) => {
    const side = (s: "a" | "b") => {
      const fid = s === "a" ? m.franchiseA : m.franchiseB;
      const won = sideWon(m.result, s);
      return <span><i>{fid && seeds[fid] ? seeds[fid] : ""}</i><b style={won ? { color: "var(--greenTx)" } : undefined}>{fid ? fname(fid) : "Bye"}</b>{m.result && <em style={{ marginLeft: "auto", fontStyle: "normal", fontSize: 13, fontWeight: won ? 700 : 400 }}>{scoreText(m.result, s)}</em>}</span>;
    };
    return (
      <button key={m.id} type="button" className="poff" onClick={() => m.franchiseB && ctx.openMatchup(m)}>
        {side("a")}{side("b")}
        <span className="xs">{bracketStatusLine(m, fmtDay)}</span>
      </button>
    );
  };
  return (
    <div className="body" style={{ paddingTop: 0 }}>
      <div className="band" style={{ padding: "10px 12px", background: "var(--bg2)" }}><span className="h2">Playoffs</span></div>
      {intro && <div className="xs" style={{ padding: "10px 12px", lineHeight: 1.5 }}>{intro}</div>}
      {data.champion && (
        <div className="onl" style={{ padding: "10px 12px" }}><b>Champion: {fname(data.champion)}</b> · {ctx.league?.seasonYear}{data.consolationChampion ? ` · Consolation: ${fname(data.consolationChampion)}` : ""}{placeLine ? ` · ${placeLine}` : ""}</div>
      )}
      {rounds.map((r: any) => {
        const ms: any[] = (r.matchups ?? []).map((m: any) => withLive(league.live, m));
        const f = ms[0];
        return (
          <div key={r.round}>
            <div className="sh" style={{ borderBottom: "1px solid var(--line)" }}><span className="h3">{playoffRoundName(r.round, teams)}</span><span className="m2">{f ? `${fmtDay(f.startsOn)} to ${fmtDay(f.endsOn)}` : ""}</span></div>
            {bracketGroups(ms).map((g) => (
              <div key={g.key}>
                {g.label && <div className="cutl" style={{ fontWeight: 700 }}>{g.label}</div>}
                {g.matchups.map(pair)}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/* ---------- The matchup screen ---------- */

function MatchupScreen({ ctx, today }: { ctx: HostedScreenCtx; today: ReactNode }) {
  const matchup = ctx.matchup;
  useHostedBar({ title: `Week ${matchup.week}`, sub: "" });
  const data = useLeagueData(ctx);
  const q = useMatchupRecap(ctx.leagueId, matchup);
  const d = q.data;
  if (q.isLoading || !d) return <HostedRoot><div className="body"><QuietLine>Loading the matchup.</QuietLine></div></HostedRoot>;
  if (!q.started && !d.result) return <HostedRoot><div className="body"><QuietLine>{d.line ?? "Not started."}</QuietLine></div></HostedRoot>;
  const r = d.result;
  // A points matchup and anything but a two-team category matchup keep today's screen (PointsMatchup, ScoreHead).
  if (r?.kind !== "h2h_categories" || !d.a || !d.b) return <>{today}</>;
  return <CatsMatchupScreen ctx={ctx} data={data} q={q} />;
}

function CatsMatchupScreen({ ctx, data, q }: { ctx: HostedScreenCtx; data: LeagueData; q: ReturnType<typeof useMatchupRecap> }) {
  const matchup = ctx.matchup;
  const d = q.data;
  const r = d.result;
  const viewerId = ctx.myFranchiseId;
  const cats: string[] = d.cats ?? [];
  const sctx = scoringContext(d.scoring ?? {});
  // On the phone the viewer reads first, in navy; without a viewer in the matchup, the leader does (MatchupDetail).
  const mine = !!viewerId && (matchup.franchiseA === viewerId || matchup.franchiseB === viewerId);
  const aScore = Number(r.wins ?? 0), bScore = Number(r.losses ?? 0);
  const flip = !!matchup.franchiseB && (mine ? matchup.franchiseB === viewerId : bScore > aScore);
  const first: "a" | "b" = flip ? "b" : "a", second: "a" | "b" = flip ? "a" : "b";
  const day = useMatchupDay(ctx.leagueId, matchup, first, false);
  const recLine = recLineOf(data);
  const sideOf = (k: "a" | "b") => (k === "a" ? d.a : d.b);
  const idOf = (k: "a" | "b"): string | null => (k === "a" ? matchup.franchiseA : matchup.franchiseB) ?? null;
  const team = (k: "a" | "b"): MuSide => { const s = sideOf(k); const id = idOf(k); return { teamId: id, name: String(s?.name ?? ""), logo: s?.logo ?? null, line: recLine(id), onClick: id ? () => ctx.openTeam(id) : undefined }; };
  const L = team(first), R = team(second);
  const liveNow = q.connected && !q.done;
  const status = q.done ? finalStatusLabel(r) : liveNow ? <LiveBadge /> : q.started ? "Live" : "Preview";
  void sideOutcome;
  const weekRows = catRowsOf(r);
  const ctrl = day.control(undefined, false);
  // The day's board from each team's day totals (shared/hosted/teamDayTotals), as today's CatsMatchup reads it.
  const ready = day.mode === "day" && !!day.dayA && !!day.dayB;
  const ofSide = (k: "a" | "b") => (k === first ? day.dayA : day.dayB);
  const dayRows = ready ? dayCategoryRows(cats, ofSide("a")?.totals, ofSide("b")?.totals, sctx) : [];
  const lineOf = (t: any, pitcher: boolean) => (p: any) => catDayLine(p, (pitcher ? t?.pitCats : t?.hitCats) ?? [], fmtStat, sctx);
  const cells = (t: any, pitcher: boolean) => dayCells(t, pitcher, lineOf(t, pitcher));
  const extras = <MatchupExtras result={r} optimal={d.optimal} aName={d.a?.name ?? "Team A"} bName={d.b?.name ?? null} pad="px-4" playoff={!!d.matchup?.playoffRound} />;
  return (
    <>
      <HostedRoot>
        {/* No .body here: its bottom padding would sit on top of Box Score's head (the last root carries it). */}
        <div>
          <MuHead left={L} right={R} leftScore={bigScore(r, first)} rightScore={bigScore(r, second)} status={<>{status}{tieText(Number(r?.ties ?? 0))}</>} />
          <div className="pad" style={{ margin: "4px 0 6px" }}>
            <NvSeg items={[{ id: "week", label: "Week" }, { id: "day", label: "Day" }]} active={day.mode} onChange={(v) => ctrl.setMode(v as "week" | "day")} style={{ width: 140 }} />
          </div>
          {day.mode === "day" && (
            <div className="pad" style={{ marginBottom: 6 }}>
              <div className="wkst">
                <button type="button" className="ib" aria-label="Previous day" disabled={!ctrl.onPrev} onClick={ctrl.onPrev}>‹</button>
                <b>{ctrl.label}</b>
                <button type="button" className="ib" aria-label="Next day" disabled={!ctrl.onNext} onClick={ctrl.onNext}>›</button>
              </div>
            </div>
          )}
          {day.mode === "week" && <CatTables rows={weekRows} categories={cats} leftSide={first} leftName={L.name} rightName={R.name} sctx={sctx} />}
          {ready && <CatTables rows={dayRows} categories={cats} leftSide={first} leftName={L.name} rightName={R.name} sctx={sctx} />}
          {ready && (
            <div className="mdt" style={{ paddingTop: 0 }}>
              <div className="mdt-r" style={{ gridTemplateColumns: "1fr 110px 1fr" }}>
                <span className="tk" style={{ justifyContent: "flex-start" }}>{dayGamesLine(day.dayA?.totals?.games)}</span>
                <span style={{ color: "var(--tx2)", fontSize: 11.5 }}>Games Today</span>
                <span className="tk g" style={{ justifyContent: "flex-end" }}>{dayGamesLine(day.dayB?.totals?.games)}</span>
              </div>
            </div>
          )}
        </div>
      </HostedRoot>
      {/* Today's league median, optimal lineup and innings minimum notes, and the Day view's two lineups, outside the kit. */}
      {day.mode === "week" && extras}
      {day.mode === "day" && (ready ? (
        <div className="mt-2">
          <div className="grid items-center px-3 pb-1 text-[11.5px] font-bold" style={{ gridTemplateColumns: "1fr 1fr" }}><span className="text-secondary">{L.name}</span><span className="text-right text-primary">{R.name}</span></div>
          <SubBar title="Hitters" />
          <LineupRows first={cells(day.dayA, false)} second={cells(day.dayB, false)} day desk={false} vals={false} />
          <SubBar title="Pitchers" />
          <LineupRows first={cells(day.dayA, true)} second={cells(day.dayB, true)} day desk={false} vals={false} />
        </div>
      ) : <DayWait failed={day.failed} />)}
      {day.mode === "week" && d.a?.box && d.b?.box && <HostedRoot><BoxScore d={d} cats={cats} first={first} sctx={sctx} /></HostedRoot>}
    </>
  );
}

/** The spec's stat columns: the lead column (H/AB or IP) wider, the counting stats, the ratios a little wider. */
const RATIO = new Set(["AVG", "OBP", "SLG", "OPS", "ERA", "WHIP", "K9", "K/9"]);
const boxGrid = (keys: string[], pitcher: boolean, lead: boolean) => keys.map((k, i) => (i === 0 && lead ? (pitcher ? "1.1fr" : "1.25fr") : RATIO.has(k.toUpperCase()) ? (pitcher ? "1.05fr" : "1fr") : pitcher ? ".8fr" : ".78fr")).join(" ");

/** Box Score (MatchupDetail BoxPhone): one team at a time behind the two names, Hitters then Pitchers. */
function BoxScore({ d, cats, first, sctx }: { d: any; cats: string[]; first: "a" | "b"; sctx: any }) {
  const [side, setSide] = useState<"a" | "b">(first);
  const second: "a" | "b" = first === "a" ? "b" : "a";
  const nameOf = (k: "a" | "b") => (k === "a" ? d.a?.name ?? "A" : d.b?.name ?? "B");
  const box = (side === "a" ? d.a : d.b)?.box;
  if (!box) return null;
  return (
    <div className="body" style={{ paddingTop: 0 }}>
      <SectionHead title="Box Score" />
      <div className="pad" style={{ marginBottom: 8 }}>
        <NvSeg items={[{ id: first, label: nameOf(first) }, { id: second, label: nameOf(second) }]} active={side} onChange={(v) => setSide(v as "a" | "b")} />
      </div>
      <BoxTable key={`h${side}`} title="Hitters" cols={boxCols(cats, false, sctx)} rows={box.hitters ?? []} total={box.hitTotal} pitcher={false} sctx={sctx} />
      <BoxTable key={`p${side}`} title="Pitchers" cols={boxCols(cats, true, sctx)} rows={(box.pitchers ?? []).map((p: any) => ({ ...p, line: withIp(p.line) }))} total={withIp(box.pitTotal ?? {})} pitcher sctx={sctx} />
    </div>
  );
}

function BoxTable({ title, cols, rows, total, pitcher, sctx }: { title: string; cols: string[]; rows: any[]; total: StatLine; pitcher: boolean; sctx: any }) {
  const [open, setOpen] = useState(false);
  const openCard = usePlayerCard();
  const { top, rest } = splitRows(rows, pitcher);
  const labels = [pitcher ? "IP" : "H/AB", ...cols.map((c) => catLabel(c, sctx))];
  const keys = [pitcher ? "IP" : "AB", ...cols];
  // Past ten columns the head and every line wrap into two rows (BoxPhoneTable).
  const wrap = labels.length > 10;
  const per = wrap ? Math.ceil(labels.length / 2) : labels.length;
  const chunks = <T,>(xs: T[]): T[][] => (wrap ? [xs.slice(0, per), xs.slice(per)] : [xs]);
  const grids = chunks(keys).map((k, i) => boxGrid(k, pitcher, i === 0));
  const cell = (c: string, line: StatLine) => fmtStat(c, derivedStat(c, line, sctx) ?? 0);
  const lineOf = (p: any) => (played(p.line) ? [leadOf(p.line, pitcher), ...cols.map((c) => cell(c, p.line))] : [pitcher ? "-" : "-/-", ...cols.map(() => "-")]);
  const stat = (vals: string[], cls: string) => chunks(vals).map((part, k) => (
    <div key={k} className={cls} style={{ gridTemplateColumns: grids[k] ?? grids[0] }}>{part.map((v, i) => <span key={i}>{v}</span>)}</div>
  ));
  const row = (p: any) => {
    const did = played(p.line);
    const pos = posList(p.positions).slice(0, 3).join(", ") || (pitcher ? "P" : "");
    return (
      <div key={p.playerId} className="bxr" style={did ? undefined : { opacity: 0.6 }}>
        <span className="bxn">
          <b {...(openCard && p.playerId ? { role: "button", tabIndex: 0, onClick: () => openCard(p.playerId, p.name), style: { cursor: "pointer" } } : {})}>{p.name}</b>
          {/* Today's commissioner override mark after the name (BoxPhoneTable's PlayerName). */}
          {p.playerId && <PlayerOverrideMark id={p.playerId} />}
          {p.team && <ClubChip team={p.team} />}
          <span>{pos}{did ? "" : " · Did Not Play"}</span>
        </span>
        {stat(lineOf(p), "pr-c")}
      </div>
    );
  };
  return (
    <>
      <SectionHead title={title} meta={`${top.length} of ${rows.length} played`} />
      {chunks(labels).map((part, k) => <ColHead key={k} cols={grids[k] ?? grids[0]} heads={part} />)}
      {top.map(row)}
      {top.length === 0 && <QuietLine>Nobody has contributed yet.</QuietLine>}
      {rows.length > 0 && (
        <div className="bxt">
          <div className="bxt-h"><b>Total</b><span>{top.length} played</span></div>
          {stat([leadOf(total, pitcher), ...cols.map((c) => cell(c, total))], "pr-c cc")}
        </div>
      )}
      {open && rest.map(row)}
      {rest.length > 0 && <button type="button" className="bxm" onClick={() => setOpen((v) => !v)}>{open ? "Hide" : "Show"} {rest.length} Who Did Not Play</button>}
    </>
  );
}

/** A quiet line for a league without matchups (roto, season points), where the tab is not offered but a link lands. */
export const NoMatchups = () => <HostedRoot><div className="body"><QuietLine>{NO_SCHEDULE_LINE}</QuietLine></div></HostedRoot>;
