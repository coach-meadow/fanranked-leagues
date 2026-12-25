/**
 * The Front Office: a contract league's financials, every team, for the seasons on the books. One tab
 * with five views: League Books, Every Contract and the Free-Agent Market, Charts
 * and the Team View. A league whose Free-Agent Auction is blind daily
 * (contract rules v2, rule 13) has a sixth, the Free-Agent Auction, beside the market: its own read, in its own chunk.
 * The desktop's head card holds the views and six figures, and each view's cards (./contract) sit under it; the phone
 * lays the views out as a grid of buttons inside the league's phone shell.
 *
 * The server does all the math (GET /api/hosted/leagues/:id/front-office, shared/hosted/frontOfficeTypes.ts); the
 * views print its fields. Where the league hides Frank's values, or this manager switched them off for himself (the
 * Cap Sheet's own switch, kept per browser), every Frank column, metric and marker is left out. The view, the season
 * and the team live in the link (./foRoute).
 */
import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Empty } from "@/components/leagues/look/kit";
import { CONTRACT_VALUE_TOGGLE } from "@shared/hosted/keeperOutlook";
import { blindAuctionOn } from "@shared/hosted/blindAuction";
import type { FrontOfficePage } from "@shared/hosted/frontOfficeTypes";
import type { PanelCtx } from "../TradesPanel";
import { useFrankValuesToggle } from "../ContractBooks";
import { lazyPart } from "../lazyPart";
import { FO_VIEW_LABEL, foRouteFor, foViewsFor, type FoRoute, type FoView } from "./foRoute";
import { useFoRoute, writeFoRoute, type SetFoRoute, usePutRight } from "./useFoRoute";
import { GridButton, TextTabs, deals, foFmt, type FoProps, FO_FRAME, FoWaitingCard } from "./foParts";
import { LeagueBooksPhone } from "./LeagueBooks";
import { EveryContractPhone } from "./EveryContract";
import { FreeAgentMarketPhone } from "./FreeAgentMarket";
import { FoChartsPhone } from "./FoCharts";
import { TeamView, TeamViewPhone } from "./TeamView";
import { LeagueBooks } from "./contract/BooksDesk";
import { DeskWaiting, FigureRow, FoLogosProvider } from "./contract/parts";
import { Card, CardHead } from "../DesktopShell";

/** The page's query key (the default query function fetches the URL). */
export const frontOfficeKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/front-office`;

// League Books opens the tab; the other desktop views, and the blind daily Free-Agent Auction, load when they are picked.
const EveryContract = lazyPart(() => import("./contract/ContractsDesk"), "EveryContract", "panel");
const FreeAgentMarket = lazyPart(() => import("./contract/MarketDesk"), "FreeAgentMarket", "panel");
const FoCharts = lazyPart(() => import("./contract/ChartsDesk"), "FoCharts", "panel");
const AuctionDesk = lazyPart(() => import("./contract/AuctionDesk"), "AuctionDesk", "panel");
const BlindAuctionPhone = lazyPart(() => import("./BlindAuction"), "BlindAuctionPhone", "panel");

/** The Front Office at the place the link names. */
export function FrontOffice({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const [route, setRoute] = useFoRoute();
  // Arriving from another tab can leave that tab's `view` in the link (a League screen): the link is rewritten once to
  // say what this tab shows.
  useEffect(() => { writeFoRoute({}); }, []);
  const logos = useMemo(() => new Map((ctx.franchises ?? []).map((t) => [t.id, t.logoUrl])), [ctx.franchises]);
  return <FoLogosProvider value={logos}><FrontOfficeBody leagueId={ctx.leagueId} compact={compact} route={route} setRoute={setRoute} blindAuction={blindAuctionOn(ctx.settings)} /></FoLogosProvider>;
}

/** The Front Office at an explicit place (the tests draw it this way). */
export function FrontOfficeBody({ leagueId, compact = false, route, setRoute, blindAuction = false }: { leagueId: string; compact?: boolean; route: FoRoute; setRoute: SetFoRoute; /** The league's Free-Agent Auction is blind daily, so the page offers that view. */ blindAuction?: boolean }) {
  const { data, isLoading, error, refetch } = useQuery<FrontOfficePage>({ queryKey: [frontOfficeKey(leagueId)] });
  const retry = () => { void refetch(); };
  if (isLoading || error || !data) return compact
    ? <FoWaitingCard loading={isLoading} title="Front Office" what="The Front Office" compact onRetry={retry} />
    : <div className={`mx-auto max-w-[1280px] ${FO_FRAME}`} data-testid="front-office"><DeskWaiting loading={isLoading} title="Front Office" what="The Front Office" onRetry={retry} /></div>;
  return <FrontOfficePageView page={data} leagueId={leagueId} compact={compact} route={route} setRoute={setRoute} blindAuction={blindAuction} />;
}

/**
 * The views' shared props at the place the link names, the views this league offers and the way to pick one; a link
 * that names a season off the books, a team not in the league or a view this league does not have is put right, so a
 * copied link says what shows. The hosted phone screens (pages/hosted/phone/screens/frontOffice) build theirs here too.
 */
export function useFoProps({ page, leagueId, route, setRoute, blindAuction }: { page: FrontOfficePage; leagueId: string; route: FoRoute; setRoute: SetFoRoute; blindAuction: boolean }) {
  const [showValues, setShowValues] = useFrankValuesToggle();
  const views = foViewsFor(blindAuction);
  const at = foRouteFor(route, page.seasons, page.teams.map((t) => t.franchiseId), views);
  usePutRight(at, route, setRoute);
  const fo: FoProps = {
    page, leagueId, setRoute, blindAuction,
    values: page.valuesOn && showValues,
    f: foFmt(page.capUnit),
    si: at.season == null ? 0 : Math.max(0, page.seasons.indexOf(at.season)),
    teamId: at.team ?? page.myFranchiseId ?? page.teams[0]?.franchiseId ?? "",
  };
  const pick = (v: FoView) => setRoute({ view: v }, { push: true });
  return { fo, views, view: at.view, pick, showValues, setShowValues };
}

function FrontOfficePageView({ page, leagueId, compact, route, setRoute, blindAuction }: { page: FrontOfficePage; leagueId: string; compact: boolean; route: FoRoute; setRoute: SetFoRoute; blindAuction: boolean }) {
  const { fo, views, view, pick, showValues, setShowValues } = useFoProps({ page, leagueId, route, setRoute, blindAuction });
  const VIEW_ITEMS = views.map((key) => ({ key, label: FO_VIEW_LABEL[key] }));
  const valuesSwitch = page.valuesOn && (
    <label className={`inline-flex items-center gap-1.5 text-[12px] text-muted-foreground ${compact ? "px-3.5 py-3" : "mt-3"}`}>
      <input type="checkbox" checked={showValues} onChange={(e) => setShowValues(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" /> {CONTRACT_VALUE_TOGGLE}
    </label>
  );
  if (page.teams.length === 0 || page.seasons.length === 0) return <div className={FO_FRAME} data-testid="front-office"><Empty>The Front Office fills in once the league has teams and a season on the books.</Empty></div>;

  if (compact) {
    return (
      <div className={FO_FRAME} data-testid="front-office">
        <div role="tablist" aria-label="Front Office views" className="grid grid-cols-6 gap-1.5 border-b border-border bg-background px-3 py-2.5">
          {/* Three to a row: five views leave two for the second row, which split it. */}
          {VIEW_ITEMS.map((v, i) => <GridButton key={v.key} role="tab" aria-selected={v.key === view} on={v.key === view} onClick={() => pick(v.key)} data-testid={`fo-view-${v.key}`} className={i < 3 || VIEW_ITEMS.length % 3 === 0 ? "col-span-2" : "col-span-3"}>{v.label}</GridButton>)}
        </div>
        {view === "books" && <LeagueBooksPhone fo={fo} />}
        {view === "contracts" && <EveryContractPhone fo={fo} />}
        {view === "market" && <FreeAgentMarketPhone fo={fo} />}
        {view === "auction" && <BlindAuctionPhone leagueId={leagueId} />}
        {view === "charts" && <FoChartsPhone fo={fo} />}
        {view === "team" && <TeamViewPhone fo={fo} />}
        {valuesSwitch}
      </div>
    );
  }
  // The head card holds the title, the views and the league's figures; each view is a card or several under it.
  return (
    <div className={`mx-auto max-w-[1280px] ${FO_FRAME}`} data-testid="front-office">
      <Card>
        <CardHead title="Front Office" right={<TextTabs items={VIEW_ITEMS} active={view} onChange={pick} label="Front Office views" />} />
        <Figures fo={fo} />
      </Card>
      {view === "books" && <LeagueBooks fo={fo} />}
      {view === "contracts" && <EveryContract fo={fo} />}
      {view === "market" && <FreeAgentMarket fo={fo} />}
      {view === "auction" && <AuctionDesk fo={fo} />}
      {view === "charts" && <FoCharts fo={fo} />}
      {view === "team" && <TeamView fo={fo} />}
      {valuesSwitch}
    </div>
  );
}

/** The six figures under the title: the league this season at a glance. One the league does not have (Frank's values off,
 *  no auction ahead) is left out. */
function Figures({ fo }: { fo: FoProps }) {
  const { page, f, values } = fo;
  const now = page.league[0];
  const { market } = page;
  if (!now) return null;
  const onBooks = page.deadTeams === 0 ? "On no team's books" : page.deadTeams === 1 ? "On 1 team's books" : `On ${page.deadTeams} teams' books`;
  return (
    <FigureRow testId="fo-tiles" items={[
      { key: "pay", value: f.usd0(now.used), label: `${page.season} Payroll`, sub: `Of ${f.usd(now.capTotal)} in cap` },
      { key: "room", value: f.usd0(now.room), label: "Open Cap Room", sub: now.avgRoom != null ? `Average ${f.usd0(now.avgRoom)} a team` : undefined },
      { key: "dead", value: f.usd(page.deadThisSeason), label: "Dead and Retained Money", sub: onBooks },
      ...(values && now.value != null ? [{ key: "val", value: f.usd0(now.value), label: `${page.valuesHead} Under Contract`, sub: `${deals(now.players)} cover ${page.season}` }] : []),
      { key: "end", value: now.ending, label: `Deals Ending After ${page.season}`, sub: `${f.usd(now.endingSalary)} in salary comes off` },
      ...(values && market.indexText != null && market.poolValue != null ? [{ key: "index", value: market.indexText, label: "Auction Price Index", sub: `${f.usd0(market.room)} room, ${f.usd0(market.poolValue)} pool` }] : []),
    ]} />
  );
}
