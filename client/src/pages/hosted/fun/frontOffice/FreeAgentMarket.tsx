/**
 * Front Office, Free-Agent Market on the phone: the league's cap room against Frank's dollars in the free-agent pool, and
 * the best free agents with the price each should go for. The projected price needs a price index (an auction ahead,
 * values on); without one the column and its tile are left out. `marketCols` is what a league's columns can show, for the
 * desktop's too (./contract/MarketDesk).
 */
import { PanelFoot } from "@/components/leagues/look/kit";
import type { FoFreeAgent } from "@shared/hosted/frontOfficeTypes";
import { Cell, GHead, GRow, HC, MiniTile, PhoneHead, Pn, Sub, TryButton, anyOf, playerSub, rowTone, type FoProps } from "./foParts";
import { FO_AUCTION_VIEW, FO_VIEW_LABEL } from "./foRoute";

/** Where the league's auction is blind daily, the way from the market to the auction itself (nominations and bids). */
function AuctionLink({ fo }: { fo: FoProps }) {
  if (!fo.blindAuction) return null;
  return <div className="px-3 pb-2.5"><TryButton state="go" phone data-testid="fo-market-auction" onClick={() => fo.setRoute({ view: FO_AUCTION_VIEW }, { push: true })}>Open the {FO_VIEW_LABEL[FO_AUCTION_VIEW]}</TryButton></div>;
}

/** What the market's columns can show for this league. */
export function marketCols(fo: FoProps) {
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
      <AuctionLink fo={fo} />
      <GHead phone cols={cols}><HC l>#</HC><HC l>Free Agent</HC>{show.now && <HC>{head}</HC>}{show.price && <HC>Price</HC>}</GHead>
      {market.freeAgents.slice(0, 14).map((p, i) => (
        <GRow key={p.playerId} phone cols={cols} tone={rowTone(i)}>
          <Cell l mut>{i + 1}</Cell>
          <Cell l><Pn id={p.playerId} name={p.name} phone /><Sub team={p.mlbTeam}>{faSub(p)}</Sub></Cell>
          {show.now && <Cell>{f.fv(p.values[0])}</Cell>}
          {show.price && <Cell b>{f.usd(p.price)}</Cell>}
        </GRow>
      ))}
      {show.price && <PanelFoot className="px-3.5">Price is {head} times the price index: the league's cap room over the projected dollars in the pool.</PanelFoot>}
    </div>
  );
}
