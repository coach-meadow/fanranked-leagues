/**
 * The Front Office of a keeper league: one tab in place of the Keeper tab, for
 * every league that keeps a set number of players, whatever keeping costs. Seven views: League Keepers (who every team is
 * keeping), Pick My Keepers, Every Player, the Draft Pool (the draft of everyone thrown back), Draft Picks, Charts, and the Team View (the statement, where the team stands, and Pick
 * Your Keepers, where a manager ticks and saves his keepers). The dates and the tiles sit over the card on the desktop;
 * the phone lays the views out as a grid of buttons inside the league's phone shell.
 *
 * The server does all the math and decides what the page is (GET /api/hosted/leagues/:id/front-office/keepers,
 * shared/hosted/foKeeperTypes.ts): `shape` says what keeping costs here, how the league drafts, whether a cap prints
 * room and whether Frank has dollars for these rosters, and each view builds its columns from it. The view, the season
 * and the team live in the link (../foRoute).
 */
import { useCallback, useEffect, useMemo } from "react";
import { Empty, Panel } from "@/components/leagues/look/kit";
import type { KeeperFrontOffice as KeeperPage } from "@shared/hosted/foKeeperTypes";
import type { PanelCtx } from "../../TradesPanel";
import { KEEPER_VIEWS, KEEPER_VIEW_LABEL, foPlaceFor, type FoPlace, type KeeperView } from "../foRoute";
import { useFoPlace, writeFoPlace, type SetFoPlace, usePutRight } from "../useFoRoute";
import { GridButton, Head, TextTabs, FO_FRAME, FoWaitingCard } from "../foParts";
import { Dates, Tiles, kdFmt } from "../kdParts";
import { FoDraftPicks } from "../FoDraftPicks";
import { useRankBy } from "../RankBy";
import { hostedFoUrl, useFoEndpoints, useFoPage } from "../foEndpoints";
import type { KfoProps } from "./kfoProps";
import { LeagueKeepers, LeagueKeepersPhone } from "./LeagueKeepers";
import { EveryPlayer, EveryPlayerPhone } from "./EveryPlayer";
import { DraftPool, DraftPoolPhone } from "./DraftPool";
import { KeeperCharts, KeeperChartsPhone } from "./KeeperCharts";
import { KeeperTeamView, KeeperTeamViewPhone, PickMyKeepers, PickMyKeepersPhone } from "./KeeperTeamView";
import { useLeagueFrame } from "../../leagueFrame";
import { SalaryKeepersDesk } from "./salary/SalaryKeepersDesk";
import { KeeperDesk } from "./desk/KeeperDesk";

/** The page's query key (the default query function fetches the URL). */
export const keeperFrontOfficeKey = (leagueId: string) => hostedFoUrl(leagueId, "keeper");

const OWN_CARDS: readonly KeeperView[] = ["mine", "picks", "charts", "team"];

/** The views this league's page offers: Charts needs something to chart (a cost, or Frank's dollars), and Draft Picks
 *  needs a picks store (`picks` is false where the endpoints have none). */
export const keeperViewsFor = (page: Pick<KeeperPage, "shape"> & { myFranchiseId?: string | null }, picks = true, mine = true): readonly KeeperView[] => {
  const charted = page.shape.cost === "none" && !page.shape.values ? KEEPER_VIEWS.filter((v) => v !== "charts") : KEEPER_VIEWS;
  // Pick My Keepers is the reader's own team: a reader with no team here has none, and a synced league's look keeps its own views.
  const views = mine && page.myFranchiseId ? charted : charted.filter((v) => v !== "mine");
  return picks ? views : views.filter((v) => v !== "picks");
};

/** The keeper Front Office at the place the link names. */
export function KeeperFrontOffice({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const [place, setPlace] = useFoPlace(KEEPER_VIEWS);
  // Arriving from another tab (or an old ?tab=dynasty link) can leave that tab's `view` in the link: it is rewritten
  // once to say what this tab shows.
  useEffect(() => { writeFoPlace(KEEPER_VIEWS, {}); }, []);
  const logos = useMemo(() => new Map((ctx.franchises ?? []).map((x) => [x.id, x.logoUrl ?? null] as const)), [ctx.franchises]);
  return <KeeperFrontOfficeBody leagueId={ctx.leagueId} compact={compact} place={place} setPlace={setPlace} logos={logos} />;
}

/** The keeper Front Office at an explicit place (the tests draw it this way). */
export function KeeperFrontOfficeBody({ leagueId, compact = false, place, setPlace, logos }: { leagueId: string; compact?: boolean; place: FoPlace<KeeperView>; setPlace: SetFoPlace<KeeperView>; /** Each team's picture by its id, for the framed desktop. */ logos?: Logos }) {
  const ep = useFoEndpoints();
  const { data, isLoading, error, refetch } = useFoPage<KeeperPage>(leagueId, "keeper");
  if (isLoading || error || !data) return <FoWaitingCard loading={isLoading} title={ep.title} what={ep.failWhat} compact={compact} onRetry={() => { void refetch(); }} />;
  return <KeeperPageView page={data} leagueId={leagueId} compact={compact} place={place} setPlace={setPlace} logos={logos} />;
}

/**
 * The views' shared props at the place the link names, the views this league offers (labelled) and the way to pick one;
 * a link that names a season the page does not show, a team not in the league or a view this league does not have is
 * put right, so a copied link says what shows. The hosted phone screen (pages/hosted/phone/screens/frontOffice) builds
 * its own here. `fo` is null while the league has no teams.
 */
export function useKfoProps({ page, leagueId, place, setPlace }: { page: KeeperPage; leagueId: string; place: FoPlace<KeeperView>; setPlace: SetFoPlace<KeeperView> }) {
  const ep = useFoEndpoints();
  const rk = useRankBy(page.metrics);
  const extra = ep.extra ?? null;
  // A provider's extra view (the synced league's Commissioner view) follows the Front Office's own.
  const own = keeperViewsFor(page, ep.picks, !ep.bare);
  const views: readonly KeeperView[] = extra ? [...own, extra.key as KeeperView] : own;
  const at = foPlaceFor(place, views, page.seasons, page.teams.map((t) => t.franchiseId));
  usePutRight(at, place, setPlace);
  const fo: KfoProps | null = page.teams.length === 0 ? null : {
    page, leagueId, pageKey: ep.pageUrl(leagueId, "keeper"), setPlace, rk,
    ...(ep.ageText ? { ageLabel: ep.ageText } : {}),
    f: kdFmt(page.unit),
    si: at.season == null ? 0 : Math.max(0, page.seasons.indexOf(at.season)),
    teamId: at.team ?? page.myFranchiseId ?? page.teams[0]?.franchiseId ?? "",
  };
  const items = views.map((key) => ({ key, label: extra && key === extra.key ? extra.label : KEEPER_VIEW_LABEL[key] }));
  const pick = (v: KeeperView) => setPlace({ view: v }, { push: true });
  return { fo, views, items, extra, view: at.view, pick };
}

type Logos = ReadonlyMap<string, string | null>;

function KeeperPageView({ page, leagueId, compact, place, setPlace, logos }: { page: KeeperPage; leagueId: string; compact: boolean; place: FoPlace<KeeperView>; setPlace: SetFoPlace<KeeperView>; logos?: Logos }) {
  const ep = useFoEndpoints();
  const framed = !!useLeagueFrame() && !compact;
  const logoOf = useCallback((id: string) => logos?.get(id) ?? null, [logos]);
  const { fo, items, extra, view, pick } = useKfoProps({ page, leagueId, place, setPlace });
  if (!fo) return <div className={FO_FRAME} data-testid="front-office"><Empty>The Front Office fills in once the league has teams.</Empty></div>;
  const isExtra = !!extra && view === extra.key;
  // Where keepers cost a draft pick the board prints Round Value on each pick and tags the picks the keepers use.
  const picks = (phone: boolean) => <FoDraftPicks leagueId={leagueId} teams={page.teams} myFranchiseId={page.myFranchiseId} isCommissioner={page.isCommissioner} roundValues={page.shape.cost === "pick"} phone={phone} />;

  if (compact) {
    return (
      <div className={FO_FRAME} data-testid="front-office" data-fo-kind="keeper">
        <Dates dates={page.dates} phone />
        <div role="tablist" aria-label="Front Office views" className="mt-2.5 grid grid-cols-3 gap-1.5 border-y border-border bg-background px-3 py-2.5">
          {items.map((v) => <GridButton key={v.key} role="tab" aria-selected={v.key === view} on={v.key === view} onClick={() => pick(v.key)} data-testid={`fo-view-${v.key}`}>{v.label}</GridButton>)}
        </div>
        {view === "keepers" && <LeagueKeepersPhone fo={fo} />}
        {view === "mine" && <PickMyKeepersPhone fo={fo} />}
        {view === "players" && <EveryPlayerPhone fo={fo} />}
        {view === "pool" && <DraftPoolPhone fo={fo} />}
        {view === "picks" && picks(true)}
        {view === "charts" && <KeeperChartsPhone fo={fo} />}
        {view === "team" && <KeeperTeamViewPhone fo={fo} />}
        {isExtra && extra.render(true)}
      </div>
    );
  }
  // Where keeping costs a salary, League Keepers on the desktop league page is a page of its own cards.
  if (framed && page.shape.cost === "salary" && view === "keepers") return <SalaryKeepersDesk fo={fo} items={items} view={view} pick={pick} logoOf={logoOf} />;
  // The league page on the desktop draws in the navy frame; the hosted Front Office has no extra views.
  if (framed && !isExtra) return <KeeperDesk fo={{ ...fo, logoOf }} items={items} view={view} pick={pick} />;
  const ownCard = OWN_CARDS.includes(view) || isExtra;
  return (
    <div className={`mx-auto max-w-[1280px] ${FO_FRAME}`} data-testid="front-office" data-fo-kind="keeper">
      <Dates dates={page.dates} />
      <Tiles tiles={page.tiles} />
      <Panel className="mt-3.5">
        <Head title={ep.title} bare={ownCard}><TextTabs items={items} active={view} onChange={pick} label="Front Office views" /></Head>
        {view === "keepers" && <LeagueKeepers fo={fo} />}
        {view === "players" && <EveryPlayer fo={fo} />}
        {view === "pool" && <DraftPool fo={fo} />}
      </Panel>
      {view === "mine" && <PickMyKeepers fo={fo} />}
      {view === "picks" && <div className="mt-3.5">{picks(false)}</div>}
      {view === "charts" && <div className="mt-3.5"><KeeperCharts fo={fo} /></div>}
      {view === "team" && <div className="mt-3.5"><KeeperTeamView fo={fo} /></div>}
      {isExtra && <div className="mt-3.5">{extra.render(false)}</div>}
    </div>
  );
}
