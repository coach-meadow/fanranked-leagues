/**
 * The League History hub: one tab for the league's past. Seasons lists every season in the books with its
 * champion and opens each in the Season Viewer (Final, Standings, Matchups, Draft, Moves, Rosters); Drafts holds every
 * finished draft (./DraftsView); Records holds the
 * Record Book, All Time or one season, and that season's awards; Teams holds the All-Time Standings and each
 * franchise's card; Trades holds the trade history. Where the hub is lives in the link (./historyRoute,
 * ./useHistoryRoute), so Back, a reload and a shared link land in the same place. No ad slot anywhere in the hub.
 *
 * The Season Viewer draws the League tab's past-season cards (./PastSeasonHome), which read the same history parts.
 * The other panels come in through ./lazyParts, so opening Seasons never downloads the trade history's code.
 */
import { useEffect, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Section, Segmented, EmptyState, LoadError, SmallButton, Controls, Stepper } from "./AppShell";
import { Card, CardHead, DeskStepper, ViewTabs } from "./DesktopShell";
import { CardRowsSkeleton } from "./Skeletons";
import { inputCls } from "./Sheet";
import { ordinal } from "./numbers";
import { PastPodium, PastStandings, PastMatchups, PastMovesPage, PastBracket, PastDraft, PastRosters, SeasonSelect, FullSeasonLink } from "./PastSeasonHome";
import { DraftsView, RecordBook, AwardsPanel, AllTimeStandings, FranchiseCard, LeagueHistoryTab, SeasonAwardsStrip, SeasonMarks } from "./lazyParts";
import { historyMember, useHistorySeasons, useSeasonSummary, HISTORY_VISITOR_LINE } from "./historyQueries";
import { useIntent, seasonPartKey, type IntentProps } from "./prefetch";
import { PhoneSeasons } from "./phoneLeague/PhoneSeasons";
import { backInHub, deeperInHub, useHistoryRoute, type SetHistoryRoute } from "./useHistoryRoute";
import { hubViewsFor, routePatchOfFilters, seasonViewRoute, tradeFiltersOf, type HistoryRoute, type HistoryView } from "./historyRoute";
import type { MoveFranchise } from "./MoveCard";
import { errStatus } from "@/lib/errMsg";
import { defaultHubSeason, liveSeasonText, missingSeasonViews, NO_SEASONS_LINE, recordSeasonPicker, recordsAwards, seasonGapNote, SEASON_FINISH_NOTE, SEASON_SOURCE_LABEL, SEASON_SOURCE_NOTE, type SeasonTab } from "@shared/hosted/seasonView";
import { importedDraftId } from "@shared/hosted/draftHistory";
import { podiumSubline } from "@shared/hosted/archivedSeason";
import type { HistorySeasonRow, SeasonsListResponse } from "@shared/hosted/historyParts";
import { titleLeaders, type TitleCount } from "@shared/hosted/recordBook";

export interface LeagueHistoryHubProps {
  leagueId: string;
  myFranchiseId: string | null;
  /** The league's teams, for the moves' colors and logos. */
  franchises: MoveFranchise[];
  flogo: (fid: string) => string | null | undefined;
  categories: string[];
  /** The phone layout. */
  compact?: boolean;
  /** A team's name opens that team's page. */
  onTeam?: (fid: string) => void;
  /** The league's own season opens the League tab. */
  onLeague: () => void;
}

export type HubProps = LeagueHistoryHubProps & { route: HistoryRoute; setRoute: SetHistoryRoute };

const VIEW_LABEL: Record<HistoryView, string> = { seasons: "Seasons", drafts: "Drafts", records: "Records", teams: "Teams", trades: "Trades" };
const TAB_LABEL: Record<SeasonTab, string> = { final: "Final", standings: "Standings", matchups: "Matchups", draft: "Draft", moves: "Moves", rosters: "Rosters" };

/** The hub at the place the link names. */
export function LeagueHistoryHub(p: LeagueHistoryHubProps) {
  const [route, setRoute] = useHistoryRoute();
  return <HistoryHubBody {...p} route={route} setRoute={setRoute} />;
}

/** The hub at an explicit place (the tests draw it this way). A view change takes a history entry, so Back returns to
 *  the last view. The server refuses a visitor to a public league the season list (members-only), and the hub then
 *  holds the trade history alone, as the tab did before the hub (hubViewsFor). */
export function HistoryHubBody(p: HubProps) {
  const { route, setRoute, compact = false } = p;
  const list = useHistorySeasons(p.leagueId);
  const member = historyMember(list.error);
  const hub = hubViewsFor(route.view, member);
  const items = hub.views.map((key) => ({ key, label: VIEW_LABEL[key] }));
  const pickView = (view: HistoryView) => { if (view !== route.view) setRoute({ view }, { push: true }); };
  // A filter change puts the link on Trades, which a visitor's link may not name yet.
  const body = hub.view === "seasons" ? <SeasonsView {...p} />
    : hub.view === "drafts" ? <DraftsView leagueId={p.leagueId} myFranchiseId={p.myFranchiseId} compact={compact} route={route} setRoute={setRoute} />
    : hub.view === "records" ? <RecordsView {...p} />
    : hub.view === "teams" ? <TeamsView {...p} />
    : <LeagueHistoryTab leagueId={p.leagueId} compact={compact} filters={tradeFiltersOf(route)} onFilters={(patch) => setRoute({ view: "trades", ...routePatchOfFilters(patch) })} />;
  if (compact) {
    return (
      <div className="pb-6">
        <h1 className="px-4 pt-3 font-display text-[26px] leading-none">League History</h1>
        {items.length > 1 && <Segmented className="mx-4 mb-1 mt-2" items={items} value={hub.view} onChange={pickView} />}
        {!member && <p className="px-4 pt-2 text-[13px] text-muted-foreground" data-testid="history-visitor-line">{HISTORY_VISITOR_LINE}</p>}
        {body}
      </div>
    );
  }
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] leading-none">League History</h1>
        {items.length > 1 && <ViewTabs items={items} active={hub.view} onChange={pickView} />}
      </div>
      {!member && <p className="mb-3 text-[13px] text-muted-foreground" data-testid="history-visitor-line">{HISTORY_VISITOR_LINE}</p>}
      {body}
    </>
  );
}

// ── Seasons ─────────────────────────────────────────────────────────────────

/** A small grey tag: a season's source, or where the league's own season stands. Never uppercase or spaced out. */
const chip = (text: string) => <span className="rounded bg-muted px-1.5 text-[11px] font-semibold">{text}</span>;

/** The league's own season, first in the list: it opens the League tab, where its standings and matchups are. */
export function liveRow(live: NonNullable<SeasonsListResponse["live"]>, onLeague: () => void) {
  const t = liveSeasonText(live.state);
  return (
    <button key="live" type="button" onClick={onLeague} className="flex w-full items-center gap-3 border-b border-border/70 px-4 py-3 text-left">
      <span className="w-[52px] shrink-0 font-display text-[22px] leading-none">{live.season}</span>
      <span className="min-w-0 flex-1">
        {chip(t.chip)}
        <span className="mt-0.5 block text-[12px] text-muted-foreground">{t.note}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** One past season: its champion (the viewer's own in the primary color), the champion's manager and line, the
 *  viewer's finish and where the season came from. */
export function seasonRow(s: HistorySeasonRow, o: { myFranchiseId: string | null; selected: boolean; onOpen: () => void; intent: IntentProps }) {
  const pod = s.podium;
  const mine = !!pod?.championFranchiseId && pod.championFranchiseId === o.myFranchiseId;
  const sub = pod ? podiumSubline(pod) : "";
  const source = s.source && s.source !== "here" ? chip(SEASON_SOURCE_LABEL[s.source]) : null;
  return (
    <button key={s.season} type="button" onClick={o.onOpen} {...o.intent} aria-current={o.selected || undefined} className={`flex w-full items-center gap-3 border-b border-border/70 px-4 py-3 text-left ${o.selected ? "bg-primary/[0.08]" : ""}`}>
      <span className="w-[52px] shrink-0 font-display text-[22px] leading-none tabular-nums">{s.season}</span>
      <span className="min-w-0 flex-1">
        {s.inProgress ? (
          <>
            <span className="flex flex-wrap items-center gap-1.5">{chip("In Progress")}{source}</span>
            <span className="mt-0.5 block text-[12px] text-muted-foreground">Still in progress when it was imported.</span>
          </>
        ) : (
          <>
            <span className={`block text-[14px] font-semibold leading-tight [overflow-wrap:anywhere] ${mine ? "text-primary" : pod?.championName ? "" : "text-muted-foreground"}`}>{pod?.championName ?? "No champion"}</span>
            {sub && <span className="mt-0.5 block text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>}
            {(s.myFinish != null || source) && (
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {s.myFinish != null && <span className="text-[12px] text-muted-foreground">You finished {ordinal(s.myFinish)}</span>}
                {source}
              </span>
            )}
          </>
        )}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** The teams with the most titles, over the desktop list. */
export function titleStrip(titles: readonly TitleCount[], myFranchiseId: string | null) {
  return (
    <div className="mb-4 flex flex-wrap items-baseline gap-x-6 gap-y-2 rounded-[9px] border border-border bg-background px-4 py-3">
      <span className="text-[13px] font-semibold text-muted-foreground">Most Titles</span>
      {titleLeaders(titles, 3).map((t) => (
        <span key={t.key} className="flex items-baseline gap-1.5">
          <span className={`text-[14px] font-semibold [overflow-wrap:anywhere] ${t.franchiseId && t.franchiseId === myFranchiseId ? "text-primary" : ""}`}>{t.name}</span>
          <span className="font-display text-[18px] leading-none tabular-nums">{t.titles}</span>
        </span>
      ))}
    </div>
  );
}

/** Seasons: the list, and the Season Viewer. The phone shows one at a time (a season opens over the list, and Back
 *  returns to it); the desktop shows the list in a rail beside the viewer. */
function SeasonsView(p: HubProps) {
  const { leagueId, myFranchiseId, route, setRoute, compact = false } = p;
  const list = useHistorySeasons(leagueId);
  const intent = useIntent();
  const d = list.data;
  if (compact && route.season != null) return <SeasonViewer {...p} season={route.season} seasons={d?.seasons ?? []} onAll={() => backInHub(setRoute, "historySeason", { season: null })} />;
  if (list.isLoading) return <CardRowsSkeleton pad="px-4" rows={6} label="Loading the league's seasons" />;
  if (!d) return <LoadError error={list.error} retry={() => list.refetch()} />;
  if (!d.on) return <div className="px-4 py-6 text-[13px] text-muted-foreground">Season history starts once the database is updated.</div>;
  if (!d.live && !d.seasons.length) return <EmptyState title="No Seasons Yet" line={NO_SEASONS_LINE} />;
  const shown = compact ? null : route.season ?? defaultHubSeason(d.seasons);
  const open = (season: number) => {
    if (compact) {
      setRoute({ season, part: "final" }, { push: true, state: { historySeason: 1 } });
      try { window.scrollTo(0, 0); } catch { /* no window */ }
    } else {
      setRoute({ season });
    }
  };
  if (compact) return <PhoneSeasons data={d} flogo={p.flogo} teamIds={p.franchises.map((f) => f.id)} onLeague={p.onLeague} onSeason={open} intentOf={(season) => intent(seasonPartKey(leagueId, season, "summary"))} />;
  const rows = (
    <div>
      {d.live && liveRow(d.live, p.onLeague)}
      {d.seasons.map((s) => seasonRow(s, { myFranchiseId, selected: s.season === shown, onOpen: () => open(s.season), intent: intent(seasonPartKey(leagueId, s.season, "summary")) }))}
    </div>
  );
  const note = <div className="px-4 py-2 text-[11px] text-muted-foreground">{SEASON_FINISH_NOTE}</div>;
  return (
    <>
      {d.titles.length > 0 && titleStrip(d.titles, myFranchiseId)}
      <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0"><Card><CardHead title="Seasons" pad="px-4" />{rows}{note}</Card></div>
        <div className="min-w-0">
          {shown != null
            ? <SeasonViewer {...p} season={shown} seasons={d.seasons} onAll={() => setRoute({ season: null })} />
            : <Card><EmptyState title="No Seasons Yet" line={NO_SEASONS_LINE} /></Card>}
        </div>
      </div>
    </>
  );
}

/**
 * One past season, a tab at a time: Final (the podium, the bracket, the Season Awards and Season Marks, where the season
 * came from and what it does not store), Standings, Matchups, Draft, Moves and Rosters, the tabs the season's summary says it holds. Matchups show only for a season
 * played head to head. The stepper
 * walks the list: Previous is the older season, Next the newer one. A tab the season does not hold reads as Final.
 */
export function SeasonViewer(p: HubProps & { season: number; seasons: readonly HistorySeasonRow[]; onAll: () => void }) {
  const { leagueId, season, seasons, myFranchiseId, flogo, categories, franchises, onTeam, route, setRoute, compact = false } = p;
  const q = useSeasonSummary(leagueId, season);
  const intent = useIntent();
  // The summary of this season, not the last one kept on screen while this one loads.
  const fresh = q.data && !q.isPlaceholderData ? q.data : null;
  const tabs: SeasonTab[] = q.data?.tabs ?? ["final"];
  const part: SeasonTab = tabs.includes(route.part) ? route.part : "final";
  useEffect(() => { if (fresh && !fresh.tabs.includes(route.part)) setRoute({ part: "final" }); }, [fresh, route.part, setRoute]);
  const pad = compact ? "px-4" : "px-6";

  if (errStatus(q.error) === 404) {
    const missing = (
      <div className="pb-6">
        <EmptyState title="Season Not Found" line={`No ${season} season is in this league's history.`} />
        <div className="flex justify-center"><SmallButton size="xs" variant="outline" onClick={p.onAll}>All Seasons</SmallButton></div>
      </div>
    );
    return compact ? missing : <Card>{missing}</Card>;
  }

  const idx = seasons.findIndex((s) => s.season === season);
  const older = idx >= 0 ? seasons[idx + 1]?.season ?? null : null;
  const newer = idx > 0 ? seasons[idx - 1].season : null;
  const step = (s: number | null) => (s == null ? undefined : () => setRoute({ season: s, part }));
  // A step on Draft or Rosters lands on that part of the next season, so it fetches that part with the summary.
  const stepIntent = (s: number | null) => (s == null ? undefined : intent([seasonPartKey(leagueId, s, "summary"), part === "draft" || part === "rosters" ? seasonPartKey(leagueId, s, part) : null]));
  const pickPart = (k: SeasonTab) => setRoute({ season, part: k });
  // The Matchups week lives in the link (League History PR 7c). Its stepper replaces the entry, as the tabs do; a week
  // link on Final pushes one, so Back returns to Final; the phone's All Seasons goes back one entry further (deeperInHub).
  // The links sit low on the phone's Final, so the phone starts Matchups at its top, as opening a season does.
  const pickWeek = (week: number) => setRoute({ week });
  const openWeek = (week: number) => {
    setRoute({ part: "matchups", week }, { push: true, state: deeperInHub("historySeason") });
    if (compact) { try { window.scrollTo(0, 0); } catch { /* no window */ } }
  };

  const openDraft = () => {
    setRoute({ view: "drafts", draft: importedDraftId(season) }, { push: true });
    if (compact) { try { window.scrollTo(0, 0); } catch { /* no window */ } }
  };

  const cards = { leagueId, season, myFranchiseId, flogo, categories, compact };
  // Where the season came from, and what it does not store (the summary's h2h decides whether matchups count, D1).
  const footer = fresh ? [fresh.source ? SEASON_SOURCE_NOTE[fresh.source] : null, seasonGapNote(season, fresh.source, missingSeasonViews(fresh))].filter(Boolean).join(" ") : "";
  const finalTab = (
    <>
      <PastPodium leagueId={leagueId} season={season} myFranchiseId={myFranchiseId} flogo={flogo} desktop={!compact} />
      {fresh?.bracket && (
        <>
          {compact ? <Section label="Playoffs" /> : <CardHead title="Playoffs" />}
          <PastBracket bracket={fresh.bracket} format={fresh.standings?.format} myFranchiseId={myFranchiseId} compact={compact} />
        </>
      )}
      {/* The design's Final (League History PR 7c): the awards the podium does not name, then the season's marks. A
          season with no Matchups tab (roto, season points: D1) has no marks, no Top Week and no week links. */}
      {fresh && <SeasonAwardsStrip leagueId={leagueId} season={season} myFranchiseId={myFranchiseId} marks={fresh.tabs.includes("matchups")} compact={compact} onWeek={openWeek} />}
      {fresh?.tabs.includes("matchups") && <SeasonMarks leagueId={leagueId} season={season} myFranchiseId={myFranchiseId} compact={compact} onWeek={openWeek} />}
      {fresh && !fresh.standings?.rows.length && !fresh.podium.first && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No final standings are stored for {season}.</div>}
      {footer && <p className={`border-t border-border/70 ${pad} py-3 text-[12px] text-muted-foreground`}>{footer}</p>}
    </>
  );
  const body: ReactNode = q.error ? <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />
    : part === "standings" ? <PastStandings {...cards} onTeam={onTeam} />
    : part === "matchups" ? <PastMatchups {...cards} week={route.week} onWeek={pickWeek} />
    : part === "moves" ? <PastMovesPage leagueId={leagueId} season={season} myFranchiseId={myFranchiseId} franchises={franchises} compact={compact} />
    : part === "draft" ? <PastDraft leagueId={leagueId} season={season} myFranchiseId={myFranchiseId} compact={compact} onOpen={openDraft} />
    : part === "rosters" ? <PastRosters leagueId={leagueId} season={season} myFranchiseId={myFranchiseId} compact={compact} />
    : finalTab;

  if (compact) {
    return (
      <>
        <div className="px-4 pt-3"><SmallButton size="xs" variant="outline" onClick={p.onAll}>All Seasons</SmallButton></div>
        <Controls>
          <Stepper label={String(season)} onPrev={step(older)} onNext={step(newer)} prevIntent={stepIntent(older)} nextIntent={stepIntent(newer)} />
          {tabs.length > 1 && (
            <select aria-label="Season view" value={part} onChange={(e) => pickPart(e.target.value as SeasonTab)} className={`${inputCls} h-8 w-auto self-center text-[12px]`}>
              {tabs.map((t) => <option key={t} value={t}>{TAB_LABEL[t]}</option>)}
            </select>
          )}
        </Controls>
        {body}
      </>
    );
  }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ViewTabs items={tabs.map((t) => ({ key: t, label: TAB_LABEL[t] }))} active={part} onChange={pickPart} />
        <DeskStepper label={String(season)} onPrev={step(older)} onNext={step(newer)} prevIntent={stepIntent(older)} nextIntent={stepIntent(newer)} />
      </div>
      <Card>{body}</Card>
    </>
  );
}

// ── Records, Teams ──────────────────────────────────────────────────────────

/** Records: the Record Book, All Time or one season (the Season control, in the link), and that season's awards
 *  beside it (under it on the phone). A past season links to its Season Viewer. The season list is the hub's own read. */
function RecordsView(p: HubProps) {
  const { leagueId, myFranchiseId, route, setRoute, compact = false } = p;
  const list = useHistorySeasons(leagueId);
  const intent = useIntent();
  const pad = compact ? "px-4" : "px-6";
  if (list.isLoading) return <CardRowsSkeleton pad={pad} rows={6} label="Loading the Record Book" />;
  if (!list.data) return <LoadError pad={pad} error={list.error} retry={() => list.refetch()} />;
  const pick = recordSeasonPicker(list.data, route.season);
  const aw = recordsAwards(pick.season, list.data);
  // A pick replaces the entry, as the Season Viewer's tabs do; "See full season" pushes, so Back returns here.
  const choose = (v: string) => setRoute({ season: pick.choices.find((c) => c.value === v)?.season ?? null });
  const openSeason = (y: number) => {
    setRoute(seasonViewRoute(y), { push: true });
    if (compact) { try { window.scrollTo(0, 0); } catch { /* no window */ } }
  };
  const open = pick.open;
  const controls = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <SeasonSelect value={pick.value} options={pick.choices} onChange={choose} />
      {open != null && <FullSeasonLink onClick={() => openSeason(open)} intent={intent(seasonPartKey(leagueId, open, "summary"))} />}
    </div>
  );
  if (compact) {
    return (
      <>
        <Controls>{controls}</Controls>
        <RecordBook leagueId={leagueId} myFranchiseId={myFranchiseId} season={pick.season} compact />
        {aw && (
          <>
            <Section label={aw.title} />
            <AwardsPanel leagueId={leagueId} myFranchiseId={myFranchiseId} season={aw.season} compact />
          </>
        )}
      </>
    );
  }
  return (
    <>
      <div className="mb-3">{controls}</div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <div className="min-w-0"><RecordBook leagueId={leagueId} myFranchiseId={myFranchiseId} season={pick.season} /></div>
        {aw && <div className="min-w-0"><Card><CardHead title={aw.title} pad="px-4" /><AwardsPanel leagueId={leagueId} myFranchiseId={myFranchiseId} season={aw.season} compact /></Card></div>}
      </div>
    </>
  );
}

/**
 * Teams: All-Time Standings and each franchise's card, with the way to the Record Book's marks. The phone shows one at a
 * time: a History chevron opens the card as a new entry (a rival's card as one more), and All Managers goes back past
 * them to the list at its scroll (backInHub). The desktop shows the list full width, and an open card beside it in the
 * right column, swapped in place; Close clears it. A year or a meeting opens the Season Viewer as a new entry, so
 * browser Back returns to the card. A team's name opens the Team tab.
 */
function TeamsView(p: HubProps) {
  const { leagueId, myFranchiseId, flogo, onTeam, route, setRoute, compact = false } = p;
  const pad = compact ? "px-4" : "px-6";
  const openCard = (k: string) => (compact ? setRoute({ team: k }, { push: true, state: { historyTeam: 1 } }) : setRoute({ team: k }));
  const openRival = (k: string) => (compact ? setRoute({ team: k }, { push: true, state: deeperInHub("historyTeam") }) : setRoute({ team: k }));
  const back = () => (compact ? backInHub(setRoute, "historyTeam", { team: null }) : setRoute({ team: null }));
  const scrollTop = () => { try { window.scrollTo(0, 0); } catch { /* no window */ } };
  const onSeason = (season: number) => { setRoute({ view: "seasons", season, part: "final" }, { push: true }); scrollTop(); };
  // A meeting opens that week of the season's Matchups (the week in the link, League History PR 7c).
  const onMeeting = (season: number, week: number) => { setRoute({ view: "seasons", season, part: "matchups", week }, { push: true }); scrollTop(); };
  const onTrades = (fid: string) => { setRoute({ view: "trades", team: fid }, { push: true }); scrollTop(); };
  const foot = (
    <div className={`flex flex-wrap items-center justify-between gap-3 border-t border-border/70 ${pad} py-3`}>
      <p className="max-w-prose text-[12px] text-muted-foreground">The Record Book has each team&#39;s best weeks and matchup marks.</p>
      <SmallButton variant="outline" onClick={() => setRoute({ view: "records" }, { push: true })}>Open the Record Book</SmallButton>
    </div>
  );
  const card = route.team != null
    ? <FranchiseCard key={route.team} leagueId={leagueId} teamKey={route.team} myFranchiseId={myFranchiseId} flogo={flogo} compact={compact} onTeam={onTeam}
        onBack={back} onRival={(k) => { openRival(k); if (compact) scrollTop(); }} onSeason={onSeason} onMeeting={onMeeting} onTrades={onTrades} />
    : null;
  if (compact && card) return card;
  const list = <AllTimeStandings leagueId={leagueId} myFranchiseId={myFranchiseId} flogo={flogo} compact={compact} narrow={!compact && card != null} selectedKey={compact ? null : route.team}
    onTeam={onTeam} onCard={(k) => { openCard(k); if (compact) scrollTop(); }} foot={foot} />;
  if (!card) return list;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
      <div className="min-w-0">{list}</div>
      <div className="min-w-0">{card}</div>
    </div>
  );
}
