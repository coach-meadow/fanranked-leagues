/**
 * Spec block `standings` (Standings, Categories, Schedule): green underline tabs; one row per team (rank in Bebas, the
 * team over its manager, moves and FAAB, the record in Bebas over pct, games back and the last five) with the playoff
 * line as a labeled divider; Categories as Totals / Points / Ranks, Hitting and Pitching on the navy band, roto points
 * in Bebas, four headline totals under each name (a tap opens all of them, each with its rank); Schedule as one row a
 * week from the viewer's side.
 *
 * The numbers are today's: the standings read (rows, records, tiebreakers, divisions), gbText, weekResults, the playoff
 * odds' spots for the line, useTeamActivity for moves and FAAB, the roto board helpers (rotoCategoryRanks,
 * rotoPointsOver, rotoPointsIn), MySeason's rows (mySeasonRows). A points league shows the standings alone, as today.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { divisionStandings, playoffsUnderWay, type DivisionsConfig } from "@shared/hosted/standings";
import { weekResults } from "@shared/hosted/matchupOrder";
import { rotoCategoryRanks, rotoPointsIn, rotoPointsOver } from "@shared/hosted/scoringFormats";
import { NO_SCHEDULE_LINE } from "@shared/hosted/seasonSchedule";
import { etToday, fmtPts, fmtRecord, fmtStat, ordinal } from "../../../fun/AppShell";
import { fmtRotoPoints } from "../../../fun/numbers";
import { gbText, usePlayoffOdds } from "../../../fun/leagueHooks";
import { useTeamActivity } from "../../../fun/useTeamActivity";
import { wltText } from "../../../fun/ScoringExtras";
import { useUrlParam } from "../../../fun/tabParam";
import { catLabel, orderAllCats } from "../../../fun/rosterRow";
import { splitCats } from "../../../fun/CatBoxes";
import { useLeagueScoring } from "../../../fun/leagueScoring";
import { mySeasonRows } from "../../../fun/MySeason";
import { SeasonSchedule } from "../../../fun/SeasonSchedule";
import { playoffRoundLabel } from "../../../fun/numbers";
import { HostedRoot, NavyBand, QuietLine, Seg, SectionHead, ViewTabs } from "../../primitives/HostedKit";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { useLeagueData, type LeagueData } from "./reads";
import { useScheduleD } from "./MatchupsScreen";
import { L5, StandRow, rowButton } from "./parts";
import { dots, headlineCats, movesText, pctGbText, tieBreakLine } from "./format";

export function StandingsScreen({ ctx }: HostedScreenProps) {
  const data = useLeagueData(ctx);
  const pointsFormat = ctx.league?.settings?.scoring?.format === "h2h_points";
  const view = pointsFormat ? "standings" : ctx.standView;
  const dLike = useScheduleD(ctx, data);
  const noTeamSchedule = view === "schedule" && !ctx.myFranchiseId;
  return (
    <>
      <HostedRoot>
        <div className="body" style={{ paddingTop: 0 }}>
          {!pointsFormat && (
            <ViewTabs items={[{ id: "standings", label: "Standings" }, { id: "cats", label: "Categories" }, { id: "schedule", label: "Schedule" }]} active={view} onChange={ctx.setStandView} />
          )}
          {view === "standings" && <StandingsTable ctx={ctx} data={data} head />}
          {view === "cats" && <CategoriesView ctx={ctx} data={data} />}
          {view === "schedule" && ctx.myFranchiseId && <ScheduleView ctx={ctx} data={data} />}
        </div>
      </HostedRoot>
      {/* Without a team there is no side to read the weeks from: today's whole-season schedule, outside the kit's scope. */}
      {noTeamSchedule && <SeasonSchedule d={dLike} myFranchiseId={null} compact onTeam={ctx.openTeam} />}
    </>
  );
}

/** The divisions view of an h2h league's standings (DynastyLeague divisionView), or null. */
function divisionsOf(ctx: HostedScreenCtx, data: LeagueData) {
  const divisions = data.standings?.divisions as DivisionsConfig | null;
  if (!divisions || data.standings?.kind !== "h2h") return null;
  const playoffs = ctx.league?.settings?.playoffs;
  return divisionStandings(data.rows, divisions, { playoffTeams: Number(playoffs?.teams ?? 0), winnersFirst: !!playoffs?.divisionWinnersFirst, started: playoffsUnderWay(data.matchups, etToday()) });
}

/** The standings rows (spec stRow), the whole league or its top `limit` (the League home). */
export function StandingsTable({ ctx, data, head = false, limit }: { ctx: HostedScreenCtx; data: LeagueData; head?: boolean; limit?: number }) {
  const odds = usePlayoffOdds(ctx.leagueId);
  const ta = useTeamActivity(ctx.leagueId);
  const s = data.standings;
  const h2h = s?.kind === "h2h";
  const pointsFormat = ctx.league?.settings?.scoring?.format === "h2h_points";
  const median = h2h && !!s?.median;
  const divs = divisionsOf(ctx, data);
  const rank = divs?.place ?? new Map(data.rows.map((r: any, i: number) => [r.franchiseId, i + 1]));
  const slots = Math.min(5, new Set(data.matchups.map((m: any) => m.week)).size || 5);
  if (data.standingsQ.isLoading) return <div className="stack"><div className="card"><QuietLine>Loading the standings.</QuietLine></div></div>;
  if (data.standingsQ.error) return <QuietLine>The standings did not load. <button type="button" className="link" onClick={() => data.standingsQ.refetch()}>Try Again</button></QuietLine>;
  if (!data.rows.length) return <QuietLine>Nothing scored yet. Standings fill in as weeks finalize.</QuietLine>;
  const leaderOf = (r: any) => divs?.leader.get(r.franchiseId) ?? data.rows[0];
  const star = (r: any) => (r.adjusted ? "*" : "");
  // "$100 FAAB", "$12 Cap Room", "Waiver 3": the claim order or money left (useTeamActivity), beside the moves.
  const waiver = (fid: string) => (!ta.waiverLabel ? null : ta.waiverLabel === "Waiver" ? `Waiver ${ta.waiverText(fid)}` : `${ta.waiverText(fid)} ${ta.waiverLabel}`);
  const spots = !divs && h2h && odds.ready && odds.spots > 0 ? odds.spots : 0;
  const row = (r: any) => {
    const fid = r.franchiseId;
    const k = rank.get(fid) ?? 0;
    const sub = dots(data.manager(fid), ta.ready ? movesText(ta.moves(fid)) : null, ta.ready ? waiver(fid) : null);
    const small = h2h ? (
      <>{dots(pctGbText(r.pct, gbText(leaderOf(r), r)), pointsFormat ? `PF ${fmtPts(Number(r.pointsFor ?? 0))}` : null, median ? `vs Median ${wltText(r.vsMedian)}` : null)}{!data.matchupsQ.isLoading && <L5 seq={weekResults(data.matchups, fid)} slots={slots} />}</>
    ) : "Pts";
    return (
      <StandRow key={fid} rank={k} name={data.fname(fid)} sub={sub} me={fid === ctx.myFranchiseId}
        big={`${h2h ? fmtRecord(r) : fmtPts(Number(r.points ?? 0))}${star(r)}`} small={small}
        cut={spots > 0 && k === spots && (!limit || k < limit)} cutLabel={`Playoff Line, ${spots} Teams`} onClick={() => ctx.openTeam(fid)} />
    );
  };
  const tieLine = h2h && s?.tiebreakers?.length ? tieBreakLine(s.tiebreakers) : h2h ? null : "Classic roto: best in a category earns N points, worst earns 1; ties split.";
  const notes: string[] = s?.notes ?? [];
  const body: ReactNode = divs && !limit
    ? divs.groups.map((g) => <div key={g.label}><div className="cutl" style={{ fontWeight: 700, color: "var(--tx)" }}>{g.label}</div>{g.rows.map(row)}</div>)
    : (limit ? data.rows.slice(0, limit) : data.rows).map(row);
  if (limit) return <div className="stack"><div className="card">{body}</div></div>;
  return (
    <>
      {head && <div className="th" style={{ gridTemplateColumns: "28px minmax(0,1fr) auto", padding: "6px 12px" }}><span>#</span><span>Team</span><span className="tr">{h2h ? "Record · Pct · GB · Last 5" : "Roto Points"}</span></div>}
      {body}
      {(tieLine || divs || notes.length > 0) && (
        <div className="xs" style={{ padding: "10px 12px", lineHeight: 1.5 }}>
          {divs && <span style={{ display: "block" }}>{divs.note}</span>}
          {tieLine}
          {notes.map((n) => <span key={n} style={{ display: "block" }}>* {n}</span>)}
        </div>
      )}
    </>
  );
}

type CatMode = "totals" | "points" | "ranks";

/** Categories (spec catBody; today's CategoryStandings board): Totals / Points / Ranks, then Hitting or Pitching. */
function CategoriesView({ ctx, data }: { ctx: HostedScreenCtx; data: LeagueData }) {
  const sctx = useLeagueScoring();
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/fun/category-standings`], staleTime: 300_000 });
  // The view rides in the link as today's does (?catview=points), rewritten in place; Totals keeps it bare.
  const [modeParam, setModeParam] = useUrlParam("catview", (v) => v === "points" || v === "ranks");
  const mode: CatMode = (modeParam as CatMode | null) ?? "totals";
  const [band, setBand] = useState<"hit" | "pit">("hit");
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <QuietLine>Loading the categories.</QuietLine>;
  if (q.error) return <QuietLine>The categories did not load. <button type="button" className="link" onClick={() => q.refetch()}>Try Again</button></QuietLine>;
  const board = q.data?.kind === "roto" ? q.data.standings : null;
  if (!board?.categories) return <QuietLine>No category totals yet.</QuietLine>;
  const cats: string[] = orderAllCats(Object.keys(board.categories), sctx);
  const { hit, pit } = splitCats(cats, sctx);
  const cs = band === "hit" ? hit : pit;
  const rankIn = rotoCategoryRanks(board.categories, cats);
  const order = data.rows.map((r: any) => r.franchiseId);
  const teams: string[] = order.length ? order : (board.totals ?? []).map((t: any) => t.franchiseId);
  const rows = teams.map((fid) => ({ fid, pts: rotoPointsOver(board.categories, fid, cs) })).sort((x, y) => y.pts - x.pts || teams.indexOf(x.fid) - teams.indexOf(y.fid));
  const shown = headlineCats(cs, band === "pit");
  const word = (c: string, fid: string) => {
    const r = rankIn.get(c)?.get(fid);
    const v = mode === "points" ? fmtRotoPoints(rotoPointsIn(board.categories, c, fid)) : mode === "ranks" ? (r ? ordinal(r.rank) : "-") : fmtStat(c, r?.value ?? null);
    return `${v} ${catLabel(c, sctx)}`;
  };
  return (
    <>
      <div className="pad" style={{ marginTop: 10 }}>
        <Seg items={[{ id: "totals", label: "Totals" }, { id: "points", label: "Points" }, { id: "ranks", label: "Ranks" }]} active={mode} onChange={(m) => setModeParam(m === "totals" ? null : m, { replace: true })} />
      </div>
      <NavyBand items={[{ id: "hit", label: "Hitting" }, { id: "pit", label: "Pitching" }]} active={band} onChange={(b) => { setBand(b as "hit" | "pit"); setOpen(null); }} />
      {rows.map(({ fid, pts }, i) => (
        <div key={fid}>
          <div className={`trow${fid === ctx.myFranchiseId ? " me" : ""}`} style={{ gridTemplateColumns: "28px minmax(0,1fr) auto", cursor: "pointer" }} aria-expanded={open === fid} {...rowButton(() => setOpen(open === fid ? null : fid))}>
            <span className="trk">{i + 1}</span>
            <div className="tn"><b>{data.fname(fid)}</b><span>{shown.map((c) => word(c, fid)).join(" · ")}</span></div>
            <span className="tbig">{fmtRotoPoints(pts)}</span>
          </div>
          {open === fid && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: "6px 10px", padding: "8px 12px 10px 48px", borderBottom: "1px solid var(--line2)", background: "var(--bg2)", fontSize: 12 }}>
              {cs.map((c) => { const r = rankIn.get(c)?.get(fid); return <span key={c}><b style={{ color: "var(--tx2)", fontWeight: 600 }}>{catLabel(c, sctx)}</b> {fmtStat(c, r?.value ?? null)} <span style={{ color: "var(--tx2)" }}>· {r ? ordinal(r.rank) : "-"}</span></span>; })}
            </div>
          )}
        </div>
      ))}
      <div className="xs" style={{ padding: "10px 12px", lineHeight: 1.5 }}>
        Right: roto points in these {cs.length === 9 ? "nine" : cs.length}. Tap a team for all {cs.length === 9 ? "nine" : cs.length} categories, each with its rank.
        {(q.data?.notes ?? []).map((n: string) => <span key={n} style={{ display: "block" }}>* {n}</span>)}
      </div>
    </>
  );
}

/** Schedule (spec: one row per week, the opponent and the result), the viewer's side (fun/MySeason.tsx mySeasonRows). */
function ScheduleView({ ctx, data }: { ctx: HostedScreenCtx; data: LeagueData }) {
  const { rows, wins, losses, ties, rankOf } = mySeasonRows({ matchups: data.matchups, live: data.live, rows: data.rows }, ctx.myFranchiseId!);
  if (data.matchupsQ.isLoading) return <QuietLine>Loading the schedule.</QuietLine>;
  if (!rows.length) return <QuietLine>{NO_SCHEDULE_LINE}</QuietLine>;
  const liveRow = rows.find((r) => r.live);
  const day = (iso?: string | null) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");
  return (
    <>
      <SectionHead title="My Season" meta={`${wins}-${losses}-${ties}${liveRow ? ` · Week ${liveRow.w} Live` : ""}`} />
      {rows.map(({ w, first, m, opp, s, done, res, started, live, multi }) => {
        const round = first?.playoffRound ? Number(first.playoffRound) : 0;
        const label = round ? `P${round}` : `W${w}`;
        const state = done ? "Final" : live ? "In Progress" : "Upcoming";
        const resWord = res === "W" ? "Won" : res === "L" ? "Lost" : res === "T" ? "Tied" : null;
        if (multi && m) {
          return (
            <div key={w} className={`trow${live ? " me" : ""}`} style={{ gridTemplateColumns: "44px minmax(0,1fr) auto" }}>
              <span className="trk">{label}</span>
              <div className="tn"><b>Against {multi.games} Opponents</b><span>{dots(day(m.startsOn), state)}</span></div>
              <span style={{ textAlign: "right" }}><span className="tbig" style={{ display: "block" }}>{multi.rec.games > 0 ? fmtRecord(multi.rec) : "-"}</span>{multi.res && <span className="tsub">{multi.res === "W" ? "Won" : multi.res === "L" ? "Lost" : "Tied"}</span>}</span>
            </div>
          );
        }
        if (!m || !opp) {
          return (
            <div key={w} className="trow" style={{ gridTemplateColumns: "44px minmax(0,1fr) auto" }}>
              <span className="trk">{label}</span>
              <div className="tn"><b>{round ? playoffRoundLabel(round) : "Bye"}</b><span>{first ? `${day(first.startsOn)} to ${day(first.endsOn)}` : ""}</span></div>
              <span className="tsub">{round ? (started ? "Not in This Round" : "If You Qualify") : "Bye"}</span>
            </div>
          );
        }
        const score = s ? (s.points ? `${fmtPts(s.my)} to ${fmtPts(s.th)}` : `${s.my}-${s.th}-${s.ties}`) : "";
        return (
          <div key={w} className={`trow${live ? " me" : ""}`} style={{ gridTemplateColumns: "44px minmax(0,1fr) auto", cursor: "pointer" }} {...rowButton(() => ctx.openMatchup(m))}>
            <span className="trk">{label}</span>
            <div className="tn"><b>{data.fname(opp)}</b><span>{dots(rankOf.has(opp) ? ordinal(rankOf.get(opp)!) : null, day(m.startsOn), state)}</span></div>
            <span style={{ textAlign: "right" }}><span className="tbig" style={{ display: "block" }}>{score || "-"}</span>{resWord && <span className="tsub" style={{ color: res === "W" ? "var(--greenTx)" : res === "L" ? "var(--bad)" : undefined, fontWeight: 600 }}>{resWord}</span>}</span>
          </div>
        );
      })}
      <div className="xs" style={{ padding: "10px 12px" }}>Scores read from your side. Tap a week for its matchup.</div>
    </>
  );
}
