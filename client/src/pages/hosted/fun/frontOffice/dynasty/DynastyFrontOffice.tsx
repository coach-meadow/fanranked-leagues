/**
 * The Front Office of a dynasty league: every roster as assets. One tab with five
 * views: League Assets and Every Player inside the Front Office card, Draft Picks, Charts and the Team View as cards
 * of their own under it. The dates lead the page and the tiles sit over the card on the desktop; the phone lays the
 * views out as a grid of buttons inside the league's phone shell. It took the place of the Dynasty Management tab, so
 * Rank By lives here now, and Draft Picks is that tab's own picks board.
 *
 * The server does all the math (GET /api/hosted/leagues/:id/front-office/dynasty, shared/hosted/foDynastyTypes.ts);
 * the views print its fields. The page is built from the league's own rules (its `shape`): a league without salaries,
 * Minors spots, picks, a last season or Frank's dollars shows none of their columns, tiles or charts. The view, the
 * season and the team live in the link (../foRoute).
 */
import { useEffect, useMemo } from "react";
import { Empty, LoadFail, LoadingRows, Panel } from "@/components/leagues/look/kit";
import type { DynastyFrontOffice as DynastyPage } from "@shared/hosted/foDynastyTypes";
import { Card, CardHead } from "../../DesktopShell";
import { useLeagueFrame } from "../../leagueFrame";
import type { PanelCtx } from "../../TradesPanel";
import { DYNASTY_VIEWS, DYNASTY_VIEW_LABEL, foPlaceFor, type DynastyView, type FoPlace } from "../foRoute";
import { useFoPlace, writeFoPlace, type SetFoPlace, usePutRight } from "../useFoRoute";
import { GridButton, Head, TextTabs, FO_FRAME, FoWaitingCard } from "../foParts";
import { Dates, FigureStrip, Tiles, kdFmt } from "../kdParts";
import { FoDraftPicks } from "../FoDraftPicks";
import { useRankBy } from "../RankBy";
import { hostedFoUrl, useFoEndpoints, useFoPage } from "../foEndpoints";
import { Notes, type DfoProps } from "./dfoParts";
import { LeagueAssets, LeagueAssetsPhone } from "./LeagueAssets";
import { DfoPlayers, DfoPlayersPhone } from "./DfoPlayers";
import { DfoCharts, DfoChartsPhone } from "./DfoCharts";
import { DeskFrontOffice } from "./desk/DeskFrontOffice";
import { DfoTeamView, DfoTeamViewPhone } from "./DfoTeamView";

/** The page's query key (the default query function fetches the URL). */
export const dynastyFrontOfficeKey = (leagueId: string) => hostedFoUrl(leagueId, "dynasty");

/** Charts and the Team View are pages of several cards, and Draft Picks is the picks board's own card, so they sit
 *  under the Front Office card, not inside it. */
const OWN_CARDS: readonly DynastyView[] = ["picks", "charts", "team"];
const PHONE_DATES = 2;

type LogoOf = (franchiseId: string) => string | null;
const noLogo: LogoOf = () => null;

/** The views this league's page offers: the charts are all Frank's dollars, so a league without them has none, and Draft
 *  Picks needs a picks store (`picks` is false where the endpoints have none). */
export const dynastyViewsFor = (page: Pick<DynastyPage, "shape">, picks = true): readonly DynastyView[] => {
  const views = page.shape.values ? DYNASTY_VIEWS : DYNASTY_VIEWS.filter((v) => v !== "charts");
  return picks ? views : views.filter((v) => v !== "picks");
};

/** The dynasty Front Office at the place the link names. */
export function DynastyFrontOffice({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const [place, setPlace] = useFoPlace(DYNASTY_VIEWS);
  // Arriving from another tab can leave that tab's `view` in the link (a League screen): the link is rewritten once to
  // say what this tab shows.
  useEffect(() => { writeFoPlace(DYNASTY_VIEWS, {}); }, []);
  return <DynastyFrontOfficeBody leagueId={ctx.leagueId} compact={compact} place={place} setPlace={setPlace} logoOf={(id) => ctx.franchises.find((f) => f.id === id)?.logoUrl ?? null} />;
}

/** The dynasty Front Office at an explicit place (the tests draw it this way). */
export function DynastyFrontOfficeBody({ leagueId, compact = false, place, setPlace, logoOf = noLogo }: { leagueId: string; compact?: boolean; place: FoPlace<DynastyView>; setPlace: SetFoPlace<DynastyView>; /** A team's picture, for the framed desktop. */ logoOf?: LogoOf }) {
  const ep = useFoEndpoints();
  const framed = useLeagueFrame() != null && !compact;
  const { data, isLoading, error, refetch } = useFoPage<DynastyPage>(leagueId, "dynasty");
  if (framed && (isLoading || error || !data)) return <div className={`mx-auto max-w-[1280px] ${FO_FRAME}`} data-testid="front-office"><Card><CardHead title={ep.title} />{isLoading ? <LoadingRows rows={8} tall /> : <LoadFail what={ep.failWhat} onRetry={() => { void refetch(); }} />}</Card></div>;
  if (isLoading || error || !data) return <FoWaitingCard loading={isLoading} title={ep.title} what={ep.failWhat} compact={compact} onRetry={() => { void refetch(); }} />;
  return <DynastyPageView page={data} leagueId={leagueId} compact={compact} place={place} setPlace={setPlace} logoOf={logoOf} framed={framed} />;
}

/**
 * The views' shared props at the place the link names, the views this league offers (labelled) and the way to pick one;
 * a link that names a season off the page, a team not in the league or a view this league does not have is put right,
 * so a copied link says what shows. The hosted phone screen (pages/hosted/phone/screens/frontOffice) builds its own here.
 * `fo` is null while the league has no teams.
 */
export function useDfoProps({ page, leagueId, place, setPlace }: { page: DynastyPage; leagueId: string; place: FoPlace<DynastyView>; setPlace: SetFoPlace<DynastyView> }) {
  const ep = useFoEndpoints();
  const rk = useRankBy(page.metrics);
  const extra = ep.extra ?? null;
  // A provider's extra view (the synced league's Commissioner view) follows the Front Office's own.
  const views: readonly DynastyView[] = extra ? [...dynastyViewsFor(page, ep.picks), extra.key as DynastyView] : dynastyViewsFor(page, ep.picks);
  const items = useMemo(() => views.map((key) => ({ key, label: extra && key === extra.key ? extra.label : DYNASTY_VIEW_LABEL[key] })), [views, extra]);
  const at = foPlaceFor(place, views, page.seasons, page.teams.map((t) => t.franchiseId));
  usePutRight(at, place, setPlace);
  const fo: DfoProps | null = page.teams.length === 0 ? null : {
    page, leagueId, setPlace, rk,
    f: kdFmt(page.unit),
    si: at.season == null ? 0 : Math.max(0, page.seasons.indexOf(at.season)),
    teamId: at.team ?? page.myFranchiseId ?? page.teams[0].franchiseId,
    ...(ep.bare ? { bare: true } : {}),
  };
  const pick = (v: DynastyView) => setPlace({ view: v }, { push: true });
  return { fo, items, extra, view: at.view, pick };
}

function DynastyPageView({ page, leagueId, compact, place, setPlace, logoOf, framed }: { page: DynastyPage; leagueId: string; compact: boolean; place: FoPlace<DynastyView>; setPlace: SetFoPlace<DynastyView>; logoOf: LogoOf; framed: boolean }) {
  const ep = useFoEndpoints();
  const { fo, items, extra, view, pick } = useDfoProps({ page, leagueId, place, setPlace });
  if (!fo) return <div className={FO_FRAME} data-testid="front-office"><Empty>The Front Office fills in once the league has teams.</Empty></div>;
  const isExtra = !!extra && view === extra.key;
  // No league that keeps every player charges a draft pick for a keeper (keeperCost.playerCostKind), so the board
  // carries no Round Value here, as it carried none on the Dynasty tab.
  const picks = (phone: boolean) => <FoDraftPicks leagueId={leagueId} teams={page.teams} myFranchiseId={page.myFranchiseId} isCommissioner={page.isCommissioner} phone={phone} />;

  if (compact) {
    return (
      <div className={FO_FRAME} data-testid="front-office">
        <Dates dates={page.dates.slice(0, PHONE_DATES)} phone />
        {!ep.bare && <Notes notes={page.notes} phone />}
        <div role="tablist" aria-label="Front Office views" className="grid grid-cols-6 gap-1.5 border-b border-border bg-background px-3 py-2.5">
          {/* Three to a row: five views leave two for the second row, which split it. */}
          {items.map((v, i) => <GridButton key={v.key} role="tab" aria-selected={v.key === view} on={v.key === view} onClick={() => pick(v.key)} data-testid={`fo-view-${v.key}`} className={i < 3 || items.length % 3 === 0 ? "col-span-2" : items.length % 3 === 1 ? "col-span-6" : "col-span-3"}>{v.label}</GridButton>)}
        </div>
        {view === "assets" && <LeagueAssetsPhone fo={fo} />}
        {view === "players" && <DfoPlayersPhone fo={fo} />}
        {view === "picks" && picks(true)}
        {view === "charts" && <DfoChartsPhone fo={fo} />}
        {view === "team" && <DfoTeamViewPhone fo={fo} />}
        {isExtra && extra.render(true)}
      </div>
    );
  }
  if (framed && !isExtra) {
    return (
      <div className={`mx-auto max-w-[1280px] ${FO_FRAME}`} data-testid="front-office">
        <Dates dates={page.dates} />
        {!ep.bare && <Notes notes={page.notes} />}
        <FigureStrip tiles={page.tiles} />
        <div className="mt-4"><DeskFrontOffice view={view} fo={{ ...fo, title: ep.title, logoOf, nav: <TextTabs items={items} active={view} onChange={pick} label="Front Office views" /> }} /></div>
      </div>
    );
  }
  const own = OWN_CARDS.includes(view) || isExtra;
  return (
    <div className={`mx-auto max-w-[1280px] ${FO_FRAME}`} data-testid="front-office">
      <Dates dates={page.dates} />
      {!ep.bare && <Notes notes={page.notes} />}
      {framed ? <FigureStrip tiles={page.tiles} /> : <Tiles tiles={page.tiles} />}
      <Panel className="mt-3.5">
        <Head title={ep.title} bare={own}><TextTabs items={items} active={view} onChange={pick} label="Front Office views" /></Head>
        {view === "assets" && <LeagueAssets fo={fo} />}
        {view === "players" && <DfoPlayers fo={fo} />}
      </Panel>
      {view === "picks" && <div className="mt-3.5">{picks(false)}</div>}
      {view === "charts" && <div className="mt-3.5"><DfoCharts fo={fo} /></div>}
      {view === "team" && <div className="mt-3.5"><DfoTeamView fo={fo} /></div>}
      {isExtra && <div className="mt-3.5">{extra.render(false)}</div>}
    </div>
  );
}
