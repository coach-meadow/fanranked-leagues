/**
 * Front Office, Free-Agent Market: the league's cap room against Frank's dollars in the free-agent pool. The
 * sentence over it, the best free agents with the price each should go for, and who can bid, with every team's room
 * drawn to one scale. The projected price needs a price index (an auction ahead, values on); without one the column
 * and its tile are left out.
 */
import { cn } from "@/lib/utils";
import { PanelFoot, PanelNote } from "@/components/leagues/look/kit";
import type { FoFreeAgent } from "@shared/hosted/frontOfficeTypes";
import { Cell, FILL, GHead, GRow, HC, MiniTile, PhoneHead, Pn, Sub, SubHead, TeamName, Tools, TryButton, anyOf, pct, playerSub, rowTone, type FoProps } from "./foParts";
import { FO_AUCTION_VIEW, FO_VIEW_LABEL } from "./foRoute";

/** Where the league's auction is blind daily, the way from the market to the auction itself (nominations and bids). */
function AuctionLink({ fo, phone }: { fo: FoProps; phone?: boolean }) {
  if (!fo.blindAuction) return null;
  const button = <TryButton state="go" phone={phone} data-testid="fo-market-auction" onClick={() => fo.setRoute({ view: FO_AUCTION_VIEW }, { push: true })}>Open the {FO_VIEW_LABEL[FO_AUCTION_VIEW]}</TryButton>;
  return phone ? <div className="px-3 pb-2.5">{button}</div> : <Tools>{button}<span className="text-[12px] text-muted-foreground">Nominate a free agent and place your blind bids there.</span></Tools>;
}

/** What the market's columns can show for this league. */
function marketCols(fo: FoProps) {
  const { page, values } = fo;
  const fas = page.market.freeAgents;
  return {
    /** Frank's dollars this season: off with his values, and where he has none for any free agent yet. */
    now: values && anyOf(fas, (p) => p.values[0]),
    price: values && page.market.index != null && anyOf(fas, (p) => p.price),
    earned: anyOf(fas, (p) => p.earnedLast),
    /** The two seasons after this one, each only when Frank has a figure for it: [season, its place in `values`]. */
    later: values ? page.seasons.slice(1, 3).map((s, j) => [s, j + 1] as const).filter(([, j]) => anyOf(fas, (p) => p.values[j])) : [],
    earnedHead: page.leagueLast ? `${page.leagueLast.season} Earned` : "Earned Last Season",
  };
}

const faSub = (p: FoFreeAgent) => playerSub({ positions: p.positions, age: p.age });

export function FreeAgentMarket({ fo }: { fo: FoProps }) {
  const { page, f } = fo;
  const { market } = page;
  const show = marketCols(fo);
  const head = page.valuesHead;
  const count = (show.now ? 1 : 0) + (show.price ? 1 : 0) + (show.earned ? 1 : 0) + show.later.length;
  const colsFa = `30px minmax(160px,1.6fr)${count ? ` repeat(${count},minmax(64px,0.8fr))` : ""}`;
  const colsBid = "minmax(124px,1.3fr) minmax(60px,1fr) 66px 44px 70px";
  // The page lists the teams with the most room first; the longest bar is the most room in the league.
  const most = page.teams.reduce((m, t) => Math.max(m, t.seasons[0]?.room ?? 0), 0);
  return (
    <div data-testid="fo-market">
      <PanelNote>{market.line}</PanelNote>
      <AuctionLink fo={fo} />
      <div className="flex flex-wrap">
        <div className="min-w-0 flex-[1_1_480px] border-r border-border">
          <SubHead>Best Free Agents</SubHead>
          <GHead cols={colsFa}>
            <HC l>#</HC><HC l>Player</HC>
            {show.now && <HC>{head} {page.season}</HC>}
            {show.price && <HC sorted>Projected Price</HC>}
            {show.earned && <HC>{show.earnedHead}</HC>}
            {show.later.map(([s]) => <HC key={s}>{head} {s}</HC>)}
          </GHead>
          {market.freeAgents.map((p, i) => (
            <GRow key={p.playerId} cols={colsFa} tone={rowTone(i)}>
              <Cell l mut>{i + 1}</Cell>
              <Cell l><Pn id={p.playerId} name={p.name} /><Sub team={p.mlbTeam}>{faSub(p)}</Sub></Cell>
              {show.now && <Cell>{f.fv(p.values[0])}</Cell>}
              {show.price && <Cell sorted>{f.usd(p.price)}</Cell>}
              {show.earned && <Cell>{f.usd(p.earnedLast)}</Cell>}
              {show.later.map(([s, j]) => <Cell key={s}>{f.fv(p.values[j])}</Cell>)}
            </GRow>
          ))}
        </div>
        <div className="min-w-0 flex-[0_1_450px]">
          <SubHead>Who Can Bid</SubHead>
          <GHead cols={colsBid}><HC l>Team</HC><HC l>Room, to Scale</HC><HC>Room</HC><HC>Spots</HC><HC>Top Bid</HC></GHead>
          {page.teams.map((t, i) => (
            <GRow key={t.franchiseId} cols={colsBid} tone={rowTone(i, t.mine)}>
              <Cell l><TeamName mine={t.mine}>{t.name}</TeamName></Cell>
              <Cell l><span className="flex h-[18px] overflow-hidden rounded-[3px] border border-transparent bg-[#eef1f4] dark:bg-muted"><span className={cn("block h-full", FILL.val)} style={{ width: `${pct(t.seasons[0]?.room, most)}%` }} /></span></Cell>
              <Cell b>{f.usd(t.seasons[0]?.room)}</Cell>
              <Cell>{t.openSpots}</Cell>
              <Cell>{f.usd(t.topBid)}</Cell>
            </GRow>
          ))}
          <PanelFoot>Spots is a team's open roster spots. Top Bid is its room less the lowest bid for each of its other open spots.{show.price ? ` Projected Price is ${head} times the price index.` : ""}</PanelFoot>
        </div>
      </div>
    </div>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function FreeAgentMarketPhone({ fo }: { fo: FoProps }) {
  const { page, f, values } = fo;
  const { market } = page;
  const show = marketCols(fo);
  const head = page.valuesHead;
  const tiles = [
    { v: f.usd0(market.room), k: "League Cap Room" },
    ...(values && market.poolValue != null ? [{ v: f.usd(market.poolValue), k: `${head} in the Pool` }] : [{ v: String(market.openSpots), k: "Open Roster Spots" }]),
    ...(values && market.indexText != null ? [{ v: market.indexText, k: "Price Index" }] : []),
  ];
  const cols = `24px minmax(0,1fr)${show.now ? " 58px" : ""}${show.price ? " 66px" : ""}`;
  return (
    <div data-testid="fo-market">
      <PhoneHead>{[market.title, market.dateText].filter(Boolean).join(", ")}</PhoneHead>
      <div className="grid gap-1.5 px-3 py-2.5" style={{ gridTemplateColumns: `repeat(${tiles.length},minmax(0,1fr))` }}>
        {tiles.map((t) => <MiniTile key={t.k} value={t.v} label={t.k} />)}
      </div>
      <AuctionLink fo={fo} phone />
      <GHead phone cols={cols}><HC l>#</HC><HC l>Free Agent</HC>{show.now && <HC>{head}</HC>}{show.price && <HC>Price</HC>}</GHead>
      {market.freeAgents.slice(0, 14).map((p, i) => (
        <GRow key={p.playerId} phone cols={cols} tone={rowTone(i)}>
          <Cell l mut>{i + 1}</Cell>
          <Cell l><Pn id={p.playerId} name={p.name} phone /><Sub team={p.mlbTeam}>{faSub(p)}</Sub></Cell>
          {show.now && <Cell>{f.fv(p.values[0])}</Cell>}
          {show.price && <Cell b>{f.usd(p.price)}</Cell>}
        </GRow>
      ))}
      {show.price && <PanelFoot className="px-3.5">Price is {head} times the price index: the league's cap room over Frank's dollars in the pool.</PanelFoot>}
    </div>
  );
}
