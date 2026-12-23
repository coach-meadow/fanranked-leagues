/**
 * Front Office: Contracts, League Books (spec block `fo-books`, tools/s5.mjs). The views as green tabs in one scrolling
 * row with their full names (Free-Agent Market; Free-Agent Auction joins as its own tab in auction season, drawn by
 * AuctionScreen); the seasons as the segmented control and the sort in a small menu; each team one row (cap room in
 * Bebas, payroll with a to-scale bar against the cap); your contracts in their own card under the list (four, then All
 * N Deals) as standard player rows. Every Contract, the Free-Agent Market, Charts and the Team View are today's phone
 * views under the tabs.
 *
 * Data: GET L/front-office through today's FrontOffice hooks (useFoProps: the place in the link, the views this league
 * offers, Show Frank's Values, which sits in View Settings) and LeagueBooks' phone helpers. No new reads.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { blindAuctionOn } from "@shared/hosted/blindAuction";
import { CONTRACT_VALUE_TOGGLE } from "@shared/hosted/keeperOutlook";
import { posList } from "@shared/hosted/playerPositions";
import type { FoContract, FoTeam, FrontOfficePage } from "@shared/hosted/frontOfficeTypes";
import { FO_VIEW_LABEL, foViewsFor, type FoView } from "../../../fun/frontOffice/foRoute";
import { useFoRoute, writeFoRoute } from "../../../fun/frontOffice/useFoRoute";
import { frontOfficeKey, useFoProps } from "../../../fun/frontOffice/FrontOffice";
import { booksPhoneMetrics, booksPhoneRows, booksRankOf, booksShow, booksTeamContracts, metricFor, type BooksMetric } from "../../../fun/frontOffice/LeagueBooks";
import { EveryContractPhone } from "../../../fun/frontOffice/EveryContract";
import { FreeAgentMarketPhone } from "../../../fun/frontOffice/FreeAgentMarket";
import { FoChartsPhone } from "../../../fun/frontOffice/FoCharts";
import { TeamViewPhone } from "../../../fun/frontOffice/TeamView";
import type { FoProps } from "../../../fun/frontOffice/foParts";
import { barWidth } from "../league/format";
import { sortRows } from "../../../fun/frontOffice/sortRows";
import { firstWithMine } from "../contracts/contractWords";
import { ageText } from "../player/cardModel";
import { HostedPlayerRow, HostedRoot, PlayerList, QuietLine, SectionHead, Seg, ViewTabs, usd } from "../../primitives/HostedKit";
import type { HostedScreenProps } from "../../types";
import { AllButton, MenuButton, TeamBarRow, FoWaiting } from "./FoParts";
import { MenuRow, MenuSheet } from "../../primitives/MenuSheet";
import { booksSortWord, dealText } from "./foWords";
import { useHostedViewSettings } from "../../shell/viewSettingsContext";
import "./fo.css";
import { plural } from "@shared/hosted/ordinal";

const TEAMS_SHOWN = 5;
const TAB_ORDER: readonly FoView[] = ["books", "contracts", "auction", "market", "charts", "team"];
const DEALS_SHOWN = 4;

/** The contract Front Office's views as the tab row (League Books, Every Contract, Free-Agent Auction in auction season,
 *  Free-Agent Market, Charts, Team View); a press writes the view into the link, as today's view buttons do. */
export function ContractTabs({ settings, active }: { settings: any; active: FoView }) {
  // The spec's order: the auction sits beside Every Contract, before the market (FO_CON_AUC).
  const views = sortRows(foViewsFor(blindAuctionOn(settings)), (v) => TAB_ORDER.indexOf(v), 1);
  return <ViewTabs items={views.map((v) => ({ id: v, label: FO_VIEW_LABEL[v] }))} active={active} onChange={(id) => writeFoRoute({ view: id as FoView }, { push: true })} />;
}

export function ContractFoScreen({ ctx }: HostedScreenProps) {
  const [route, setRoute] = useFoRoute();
  useEffect(() => { writeFoRoute({}); }, []);
  const q = useQuery<FrontOfficePage>({ queryKey: [frontOfficeKey(ctx.leagueId)] });
  if (q.isLoading || q.error || !q.data) return <FoWaiting loading={q.isLoading} onRetry={() => { void q.refetch(); }} />;
  return <ContractBody page={q.data} leagueId={ctx.leagueId} settings={ctx.d?.ctx?.settings ?? ctx.league?.settings} route={route} setRoute={setRoute} />;
}

function ContractBody({ page, leagueId, settings, route, setRoute }: { page: FrontOfficePage; leagueId: string; settings: any; route: Parameters<typeof useFoProps>[0]["route"]; setRoute: Parameters<typeof useFoProps>[0]["setRoute"] }) {
  const { fo, view, showValues, setShowValues } = useFoProps({ page, leagueId, route, setRoute, blindAuction: blindAuctionOn(settings) });
  // Show Frank's Values sits in View Settings (spec fo-books Changes), on every view, as today's one switch.
  useHostedViewSettings(page.valuesOn ? <MenuRow label={CONTRACT_VALUE_TOGGLE} on={showValues} onClick={() => setShowValues(!showValues)} testId="fo-values" /> : null);
  if (page.teams.length === 0 || page.seasons.length === 0) return <HostedRoot><QuietLine>The Front Office fills in once the league has teams and a season on the books.</QuietLine></HostedRoot>;
  return (
    <>
      <HostedRoot><ContractTabs settings={settings} active={view} /></HostedRoot>
      {view === "books" && <Books fo={fo} />}
      {view === "contracts" && <EveryContractPhone fo={fo} />}
      {view === "market" && <FreeAgentMarketPhone fo={fo} />}
      {view === "charts" && <FoChartsPhone fo={fo} />}
      {view === "team" && <TeamViewPhone fo={fo} />}
    </>
  );
}

function Books({ fo }: { fo: FoProps }) {
  const { page, f, values, si } = fo;
  const [metricPick, setMetric] = useState<BooksMetric>("room");
  const [menu, setMenu] = useState(false);
  const [all, setAll] = useState(false);
  const [teamPick, setTeam] = useState<string | null>(null);
  const metric = metricFor(metricPick, values);
  const season = page.seasons[si];
  const { metrics } = booksPhoneMetrics(values, page.valuesHead);
  const rows = booksPhoneRows(page.teams, metric, si);
  const shown = all ? rows : firstWithMine(rows.map((t) => ({ teamId: t.franchiseId, t })), page.myFranchiseId, TEAMS_SHOWN).map((x) => x.t);
  const team = page.teams.find((t) => t.franchiseId === (teamPick ?? page.myFranchiseId)) ?? null;
  return (
    <HostedRoot>
      <div className="ctl">
        <div><Seg items={page.seasons.map((s) => ({ id: String(s), label: String(s) }))} active={String(season)} onChange={(id) => fo.setRoute({ season: Number(id) })} /></div>
        <MenuButton onClick={() => setMenu(true)} testId="fo-books-sort">{metrics.find((m) => m.key === metric)?.label ?? "Room"}</MenuButton>
      </div>
      <div className="onl" style={{ paddingBottom: 8 }}>{usd(page.cap, page.capUnit)} cap · sorted by {booksSortWord(metric, page.valuesHead)}</div>
      {shown.map((t) => {
        const b = t.seasons[si];
        return (
          <TeamBarRow key={t.franchiseId} me={t.mine} on={teamPick != null && t.franchiseId === team?.franchiseId} rank={booksRankOf(metric, b)} name={t.name} bar={84}
            sub={b ? `Payroll ${usd(b.used, page.capUnit)} · ${plural(b.players, "Deal")}` : undefined}
            width={b ? barWidth(b.used, b.capTotal) : null} big={<span className={b?.over ? "hp5-bad" : undefined}>{booksShow(f, metric, b)}</span>}
            onClick={() => setTeam(t.franchiseId)} testId={`fo-books-team-${t.franchiseId}`} />
        );
      })}
      {rows.length > TEAMS_SHOWN && <AllButton n={rows.length} word="Teams" open={all} onClick={() => setAll(!all)} />}
      {team ? <Deals fo={fo} team={team} /> : <QuietLine>Tap a team for its deals.</QuietLine>}
      <div style={{ height: 10 }} />
      {menu && <MenuSheet title="Sort By" value={metric} options={metrics.map((m) => ({ value: m.key, label: m.label }))} onPick={(v) => setMetric(v as BooksMetric)} onClose={() => setMenu(false)} />}
    </HostedRoot>
  );
}

/** One team's deals that season in their own card: four, then All N Deals. */
function Deals({ fo, team }: { fo: FoProps; team: FoTeam }) {
  const { page, si } = fo;
  const [all, setAll] = useState(false);
  const season = page.seasons[si];
  const list = booksTeamContracts(team, si);
  const row = (c: FoContract) => (
    <HostedPlayerRow key={c.playerId} name={c.name} playerId={c.playerId} club={c.mlbTeam} pos={posList(c.positions).join(", ")}
      meta={[ageText(c.age), dealText(c, season), c.note]} right={usd(c.seasons[si]?.hit ?? c.salary, page.capUnit)} />
  );
  return (
    <>
      <SectionHead title={`${team.name}: ${plural(list.length, "Deal")}`} meta="Salary" level={3} />
      {list.length === 0 ? <QuietLine>No deals on the books for {season}.</QuietLine> : (
        <PlayerList more={list.length > DEALS_SHOWN ? (all ? "Show Fewer" : `All ${plural(list.length, "Deal")}`) : undefined} onMore={() => setAll(!all)}>
          {(all ? list : list.slice(0, DEALS_SHOWN)).map(row)}
        </PlayerList>
      )}
    </>
  );
}
