/**
 * Spec block `history` (League History): green tabs for Seasons, Drafts, Records, Teams and Trades. Teams: All-Time Standings
 * as rows (manager, seasons and titles under the name, the record in Bebas and the win pct on the right, a tap for the
 * franchise card), so nothing scrolls sideways; then the seasons with the year in Bebas, the champion, the manager and
 * the viewer's finish, and where the season came from as a gray tag. Seasons: the same season rows. Records: one
 * record per row, the holder under it, the mark on the right.
 *
 * Where the hub is stays in the link (fun/useHistoryRoute.ts), as today. The reads are today's (L/history/seasons,
 * L/history/teams, L/records, L/awards; the awards drawn as rows here). An open season (today's SeasonViewer), a
 * franchise card (FranchiseCard) and the trade history (LeagueHistoryTab) are today's, drawn outside the kit's scope.
 */
import "../moves/moves.css";
import "./history.css";
import { useState, type ReactNode } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { podiumSubline } from "@shared/hosted/archivedSeason";
import { liveSeasonText, NO_SEASONS_LINE, recordSeasonPicker, recordsAwards, SEASON_FINISH_NOTE, SEASON_SOURCE_LABEL } from "@shared/hosted/seasonView";
import { franchiseCoverageText, pinFranchise, sortFranchises, type FranchiseSort } from "@shared/hosted/franchiseHistory";
import { recordBookText, type RecordBookResponse, type RecordLine } from "@shared/hosted/recordBook";
import type { HistorySeasonRow } from "@shared/hosted/historyParts";
import { SeasonViewer } from "../../../fun/LeagueHistoryHub";
import { DraftsView, FranchiseCard, LeagueHistoryTab } from "../../../fun/lazyParts";
import { awardRows, teamOfWeekHeading, teamOfWeekScore } from "@shared/hosted/seasonAwards";
import { historyMember, useHistorySeasons, useHistoryTeams, HISTORY_VISITOR_LINE } from "../../../fun/historyQueries";
import { awardsKey, recordsKey } from "../../../fun/prefetch";
import { backInHub, deeperInHub, useHistoryRoute } from "../../../fun/useHistoryRoute";
import { hubViewsFor, routePatchOfFilters, seasonViewRoute, tradeFiltersOf, type HistoryView } from "../../../fun/historyRoute";
import { fmtStat } from "../../../fun/AppShell";
import { catLabel, isPitchCat } from "../../../fun/rosterRow";
import { useLeagueScoring } from "../../../fun/leagueScoring";
import { HostedCard, HostedRoot, QuietLine, SectionHead } from "../../primitives/HostedKit";
import { HostedSheet } from "../../shell/HostedSheet";
import { HostedIcon } from "../../icons";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { MoreRow } from "../h4parts";
import { managerLine, seasonLine, sourceTag, wltLine } from "../h4words";
import { clsx as cx } from "clsx";

const VIEW_LABEL: Record<HistoryView, string> = { seasons: "Seasons", drafts: "Drafts", records: "Records", teams: "Teams", trades: "Trades" };
/** All-Time Standings on the phone read by win pct (the spec's "By Win Pct"); the viewer's row first. */
const PHONE_SORT: FranchiseSort = { key: "pct", dir: "desc" };
const TOP = 5;
const scrollTop = () => { try { window.scrollTo(0, 0); } catch { /* no window */ } };

export function HistoryScreen({ ctx }: HostedScreenProps) {
  const [route, setRoute] = useHistoryRoute();
  const list = useHistorySeasons(ctx.leagueId);
  const member = historyMember(list.error);
  const hub = hubViewsFor(route.view, member);
  const flogo = ctx.d?.flogo ?? (() => null);
  const categories: string[] = Array.isArray(ctx.league?.settings?.scoring?.categories) ? ctx.league.settings.scoring.categories : [];
  const hubProps = { leagueId: ctx.leagueId, myFranchiseId: ctx.myFranchiseId, franchises: ctx.franchises, flogo, categories, compact: true, onTeam: ctx.openTeam, onLeague: () => ctx.setTab("league"), route, setRoute };
  const tabs = (
    <HostedRoot>
      {hub.views.length > 1 && (
        <div className="ptabs" role="tablist" style={{ position: "relative", top: 0 }}>
          {hub.views.map((v) => <button key={v} type="button" role="tab" aria-selected={v === hub.view} className={v === hub.view ? "on" : undefined} onClick={() => { if (v !== route.view) setRoute({ view: v }, { push: true }); }}>{VIEW_LABEL[v]}</button>)}
        </div>
      )}
      {!member && <div className="onl" data-testid="history-visitor-line">{HISTORY_VISITOR_LINE}</div>}
    </HostedRoot>
  );
  // A season open over the list: today's Season Viewer (Final, Standings, Matchups, Draft, Moves, Rosters).
  if (hub.view === "seasons" && route.season != null) {
    return <>{tabs}<div className="bg-background pb-6"><SeasonViewer {...hubProps} season={route.season} seasons={list.data?.seasons ?? []} onAll={() => backInHub(setRoute, "historySeason", { season: null })} /></div></>;
  }
  if (hub.view === "teams" && route.team != null) {
    const onSeason = (season: number) => { setRoute({ view: "seasons", season, part: "final" }, { push: true }); scrollTop(); };
    return (
      <>
        {tabs}
        <div className="bg-background pb-6">
          <FranchiseCard key={route.team} leagueId={ctx.leagueId} teamKey={route.team} myFranchiseId={ctx.myFranchiseId} flogo={flogo} compact onTeam={ctx.openTeam}
            onBack={() => backInHub(setRoute, "historyTeam", { team: null })} onRival={(k) => { setRoute({ team: k }, { push: true, state: deeperInHub("historyTeam") }); scrollTop(); }}
            onSeason={onSeason} onMeeting={(season, week) => { setRoute({ view: "seasons", season, part: "matchups", week }, { push: true }); scrollTop(); }}
            onTrades={(fid) => { setRoute({ view: "trades", team: fid }, { push: true }); scrollTop(); }} />
        </div>
      </>
    );
  }
  if (hub.view === "drafts") {
    return <>{tabs}<div className="pb-6"><DraftsView leagueId={ctx.leagueId} myFranchiseId={ctx.myFranchiseId} compact route={route} setRoute={setRoute} /></div></>;
  }
  if (hub.view === "trades") {
    return <>{tabs}<div className="bg-background pb-6"><LeagueHistoryTab leagueId={ctx.leagueId} compact filters={tradeFiltersOf(route)} onFilters={(patch) => setRoute({ view: "trades", ...routePatchOfFilters(patch) })} /></div></>;
  }
  const openSeason = (season: number) => { setRoute({ view: "seasons", season, part: "final" }, { push: true, state: { historySeason: 1 } }); scrollTop(); };
  return (
    <>
      {tabs}
      {hub.view === "teams" && <TeamsView ctx={ctx} openSeason={openSeason} openCard={(k) => { setRoute({ team: k }, { push: true, state: { historyTeam: 1 } }); scrollTop(); }} allSeasons={() => { setRoute({ view: "seasons" }, { push: true }); scrollTop(); }} />}
      {hub.view === "seasons" && <HostedRoot><div className="body"><SeasonRows ctx={ctx} openSeason={openSeason} live head={false} /></div></HostedRoot>}
      {hub.view === "records" && <RecordsView ctx={ctx} season={route.season} pick={(s) => setRoute({ season: s })} openSeason={(y) => { setRoute(seasonViewRoute(y), { push: true }); scrollTop(); }} />}
    </>
  );
}

/* ---------- Seasons ---------- */

/** One past season (the spec's row): the year in Bebas, the champion, the manager's line and the viewer's finish, the
 *  source as a gray tag. */
function seasonRow(s: HistorySeasonRow, myFid: string | null, onOpen: () => void) {
  const pod = s.podium;
  const tag = s.source && s.source !== "here" ? sourceTag(SEASON_SOURCE_LABEL[s.source]) : null;
  const champ = s.inProgress ? "In Progress" : pod?.championName ?? "No champion";
  const sub = s.inProgress ? "Still in progress when it was imported." : seasonLine({ manager: pod ? podiumSubline(pod) : null, myFinish: s.myFinish });
  const mine = !!pod?.championFranchiseId && pod.championFranchiseId === myFid;
  return (
    <button key={s.season} type="button" className="trow hhi-row" style={{ gridTemplateColumns: "56px minmax(0,1fr) auto" }} onClick={onOpen}>
      <span className="hhi-year">{s.season}</span>
      <span className={cx("tn", mine && "me")}><b>{champ}</b>{sub && <span>{sub}</span>}</span>
      {tag ? <span className="tag">{tag}</span> : <span />}
    </button>
  );
}

/** `limit` + `onAll`: the first seasons only, then a row to the Seasons tab (the Teams view, as the spec draws it). */
function SeasonRows({ ctx, openSeason, live, head, limit, onAll }: { ctx: HostedScreenCtx; openSeason: (y: number) => void; live: boolean; head: boolean; limit?: number; onAll?: () => void }) {
  const list = useHistorySeasons(ctx.leagueId);
  const d = list.data;
  const body = (() => {
    if (list.isLoading) return <HostedCard><QuietLine>Loading the league's seasons.</QuietLine></HostedCard>;
    if (!d) return <HostedCard><QuietLine>The seasons did not load.</QuietLine></HostedCard>;
    if (!d.on) return <HostedCard><QuietLine>Season history starts once the database is updated.</QuietLine></HostedCard>;
    if (!d.live && !d.seasons.length) return <HostedCard><QuietLine>{NO_SEASONS_LINE}</QuietLine></HostedCard>;
    const t = d.live ? liveSeasonText(d.live.state) : null;
    return (
      <>
        <HostedCard>
          {live && d.live && t && (
            <button type="button" className="trow hhi-row" style={{ gridTemplateColumns: "56px minmax(0,1fr) auto" }} onClick={() => ctx.setTab("league")}>
              <span className="hhi-year">{d.live.season}</span>
              <span className="tn"><b>{t.chip}</b><span>{t.note}</span></span>
              <span className="chv"><HostedIcon name="chev" size="s" /></span>
            </button>
          )}
          {(limit ? d.seasons.slice(0, limit) : d.seasons).map((s) => seasonRow(s, ctx.myFranchiseId, () => openSeason(s.season)))}
          {limit != null && onAll && d.seasons.length > limit && <MoreRow onClick={onAll}>{`All ${d.seasons.length} Seasons`}</MoreRow>}
        </HostedCard>
        {/* The Teams view's footnote already says it (franchiseCoverageText). */}
        {limit == null && <div className="onl">{SEASON_FINISH_NOTE}</div>}
      </>
    );
  })();
  return <>{head && <SectionHead title="Seasons" level={3} />}{!head && <div style={{ height: 10 }} />}{body}</>;
}

/* ---------- Teams ---------- */

function TeamsView({ ctx, openSeason, openCard, allSeasons }: { ctx: HostedScreenCtx; openSeason: (y: number) => void; openCard: (key: string) => void; allSeasons: () => void }) {
  const q = useHistoryTeams(ctx.leagueId);
  const [all, setAll] = useState(false);
  const d = q.data;
  let standings: ReactNode;
  if (q.isLoading) standings = <HostedCard><QuietLine>Loading the league's teams.</QuietLine></HostedCard>;
  else if (!d) standings = <HostedCard><QuietLine>The teams did not load.</QuietLine></HostedCard>;
  else if (!d.on || !d.coverage.seasons) standings = <HostedCard><QuietLine>Teams fill in once a season is in the books.</QuietLine></HostedCard>;
  else {
    const teams = pinFranchise(sortFranchises(d.teams, PHONE_SORT), ctx.myFranchiseId);
    const former = sortFranchises(d.former, PHONE_SORT);
    const row = (t: any) => (
      <button key={t.key} type="button" className={cx("trow", "hhi-row", t.franchiseId && t.franchiseId === ctx.myFranchiseId && "me")} style={{ gridTemplateColumns: "minmax(0,1fr) auto auto" }} onClick={() => openCard(t.key)} aria-label={`${t.name}: the franchise card`}>
        <span className="tn"><b>{t.name}</b><span>{managerLine({ seasons: t.seasons, titles: t.titles, best: t.best })}</span></span>
        <span style={{ textAlign: "right" }}>
          <span className="tbig" style={{ fontSize: 19, display: "block" }}>{t.recordSeasons ? wltLine(t.record) : "-"}</span>
          {t.recordSeasons > 0 && <span className="tsub">{t.pct}</span>}
        </span>
        <span className="chv" style={{ color: "var(--tx3)" }}><HostedIcon name="chev" size="s" /></span>
      </button>
    );
    const coverage = franchiseCoverageText(d.coverage);
    standings = (
      <>
        <HostedCard>
          {(all ? teams : teams.slice(0, TOP)).map(row)}
          {teams.length > TOP && <MoreRow onClick={() => setAll(!all)}>{all ? `Top ${TOP}` : `All ${teams.length} Managers`}</MoreRow>}
        </HostedCard>
        <div className="onl" style={{ paddingBottom: 4 }}>Tap a manager for runner-ups, playoffs, best and average finish.{coverage ? ` ${coverage}` : ""}</div>
        {all && former.length > 0 && <><SectionHead title="Former Managers" level={3} /><HostedCard>{former.map(row)}</HostedCard></>}
      </>
    );
  }
  return (
    <HostedRoot>
      <div className="body">
        <SectionHead title="All-Time Standings" meta="By Win Pct" />
        {standings}
        <SeasonRows ctx={ctx} openSeason={openSeason} live={false} head limit={TOP} onAll={allSeasons} />
      </div>
    </HostedRoot>
  );
}

/* ---------- Awards ---------- */

/** The season's awards as phone rows (today's AwardsPanel, from the same read and the awards owner's rows): each award
 *  with its team and basis under it, then Team of the Week as week, team and score. */
function AwardRows({ leagueId, myFranchiseId, season, title }: { leagueId: string; myFranchiseId: string | null; season: number | undefined; title: string }) {
  const q = useQuery<any>({ queryKey: [awardsKey(leagueId, season)], placeholderData: keepPreviousData });
  const data = q.data;
  const head = <SectionHead title={title} level={3} />;
  if (!data) return <>{head}<HostedCard><QuietLine>{q.error ? "The awards did not load." : "Loading the awards."}</QuietLine></HostedCard></>;
  const rows = awardRows(data.awards, data.state);
  const isMine = (name: string | null) => !!myFranchiseId && data.standings?.find((s: any) => s.name === name)?.franchiseId === myFranchiseId;
  const weekly: any[] = data.weekly ?? [];
  return (
    <div className={q.isPlaceholderData ? "hhi-busy" : undefined}>
      {head}
      <HostedCard>
        {rows.length === 0 && <QuietLine>{season == null ? "Awards fill in once the season's first results are final." : `No awards are stored for ${season}.`}</QuietLine>}
        {rows.map(({ label, name, note }) => (
          <div key={label} className={cx("trow", isMine(name) && "me")} style={{ gridTemplateColumns: "minmax(0,1fr)" }}>
            <span className="tn"><b>{label}</b><span>{[name ?? "-", note].filter(Boolean).join(" · ")}</span></span>
          </div>
        ))}
      </HostedCard>
      {weekly.length > 0 && (
        <>
          <SectionHead title="Team of the Week" level={3} meta={teamOfWeekHeading(weekly)} />
          <HostedCard>
            {weekly.map((w) => (
              <div key={w.week} className={cx("trow", w.franchiseId === myFranchiseId && "me")} style={{ gridTemplateColumns: "40px minmax(0,1fr) auto" }}>
                <span className="trk">{w.week}</span>
                <span className="tn"><b>{w.name}</b></span>
                <span className="num">{teamOfWeekScore(w)}</span>
              </div>
            ))}
          </HostedCard>
        </>
      )}
    </div>
  );
}

/* ---------- Records ---------- */

/** A record row: the mark's name, the holder and when under it, the average and median of every value under that
 *  (today's Record Book spread, in words, without the chart), the mark on the right. */
function recordRow(key: string, label: string, holder: string, when: string, value: string, mine: boolean, spread?: { mean: string; median: string } | null) {
  return (
    <div key={key} className={cx("trow", mine && "me")} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
      <span className="tn"><b>{label}</b><span>{[holder, when].filter(Boolean).join(" · ")}</span>{spread && <span className="hhi-spread">Average {spread.mean} · Median {spread.median}</span>}</span>
      <span className="tbig hhi-mark">{value}</span>
    </div>
  );
}

function RecordsView({ ctx, season, pick, openSeason }: { ctx: HostedScreenCtx; season: number | null; pick: (s: number | null) => void; openSeason: (y: number) => void }) {
  const list = useHistorySeasons(ctx.leagueId);
  const [choosing, setChoosing] = useState(false);
  const sctx = useLeagueScoring();
  const picker = list.data ? recordSeasonPicker(list.data, season) : null;
  const q = useQuery<RecordBookResponse>({ queryKey: [recordsKey(ctx.leagueId, picker?.season == null ? { scope: "all" } : { season: picker.season })], placeholderData: keepPreviousData, enabled: !!picker });
  const aw = list.data && picker ? recordsAwards(picker.season, list.data) : null;
  const me = ctx.myFranchiseId;
  const data = q.data;
  const all = data?.scope === "all";
  const when = (s: number | null | undefined, week: number) => (all && s ? `${s}, Week ${week}` : `Week ${week}`);
  const lineRows = (lines: readonly RecordLine[], seasonOnly = false) => lines.map((l) => recordRow(l.key + l.label, l.label, l.name,
    [l.week ? when(l.season, l.week) : seasonOnly && l.season ? String(l.season) : "Season to date", l.detail].filter(Boolean).join(", "), l.value, !!l.franchiseId && l.franchiseId === me,
    l.spread ? { mean: l.spread.meanText, median: l.spread.medianText } : null));
  const best = (rows: any[] | undefined, pitch: boolean, seasonly: boolean) => (rows ?? []).filter((b) => isPitchCat(b.cat, sctx) === pitch).map((b) => recordRow(b.cat, catLabel(b.cat, sctx), b.name,
    seasonly ? String(b.season ?? "") : when(b.season, b.week ?? 0), fmtStat(b.cat, b.value), !!b.franchiseId && b.franchiseId === me,
    b.spread ? { mean: fmtStat(b.cat, b.spread.mean), median: fmtStat(b.cat, b.spread.median) } : null));
  const part = (title: string, rows: ReactNode[]) => (rows.length ? <><SectionHead title={title} level={3} /><HostedCard>{rows}</HostedCard></> : null);
  const text = data ? recordBookText({ scope: data.scope, season: data.season, cover: data.cover, bestWeek: (data.bestWeek ?? []).length > 0, bestSeason: (data.bestSeason ?? []).length > 0, seasonRecords: (data.seasonLines ?? []).length > 0, adjusted: data.adjusted }) : null;
  const nothing = data && !(data.bestWeek ?? []).length && !data.lines.length && !(data.bestSeason ?? []).length && !(data.seasonLines ?? []).length;
  const choice = picker?.choices.find((c) => c.value === picker.value);
  return (
    <>
      <HostedRoot>
        <div className="body">
          <div className="ctl">
            <div className="onl" style={{ padding: 0 }}>{picker?.open != null ? <button type="button" className="link" onClick={() => openSeason(picker.open!)}>See the Full {picker.open} Season</button> : null}</div>
            {picker && <button type="button" className="fbtn" onClick={() => setChoosing(true)} aria-haspopup="dialog">{choice?.label ?? "All Time"} <HostedIcon name="down" size="xs" /></button>}
          </div>
          {(!data || list.isLoading) && <div style={{ paddingTop: 10 }}><HostedCard><QuietLine>{q.error || list.error ? "The Record Book did not load." : "Loading the Record Book."}</QuietLine></HostedCard></div>}
          {nothing && text && <div style={{ paddingTop: 10 }}><HostedCard><QuietLine>{text.empty}</QuietLine></HostedCard></div>}
          {data && (
            <div className={q.isPlaceholderData ? "hhi-busy" : undefined}>
              {part("Matchup Records", lineRows(data.lines))}
              {part("Best Week, Hitting", best(data.bestWeek, false, false))}
              {part("Best Week, Pitching", best(data.bestWeek, true, false))}
              {part("Best Season, Hitting", best(data.bestSeason, false, true))}
              {part("Best Season, Pitching", best(data.bestSeason, true, true))}
              {part("Season Records", lineRows(data.seasonLines ?? [], true))}
              {all && part("Titles", (data.dynasty ?? []).map((t) => recordRow(t.key, t.name, `${t.titles} title${t.titles === 1 ? "" : "s"}`, (t.seasons ?? []).join(", "), String(t.titles), !!t.franchiseId && t.franchiseId === me)))}
              {text?.note && <div className="onl">{text.note}</div>}
            </div>
          )}
          {aw && <AwardRows leagueId={ctx.leagueId} myFranchiseId={me} season={aw.season} title={aw.title} />}
        </div>
      </HostedRoot>
      {choosing && picker && (
        <HostedRoot className="hp-layer">
          <HostedSheet title="Season" onClose={() => setChoosing(false)}>
            <div className="card">
              {picker.choices.map((c) => (
                <button key={c.value} type="button" className="lrow nodot" onClick={() => { pick(c.season); setChoosing(false); }} aria-pressed={c.value === picker.value}>
                  <span style={{ fontWeight: c.value === picker.value ? 700 : 400 }}>{c.label}</span><span className="chv">{c.value === picker.value ? "✓" : ""}</span>
                </button>
              ))}
            </div>
          </HostedSheet>
        </HostedRoot>
      )}
    </>
  );
}
