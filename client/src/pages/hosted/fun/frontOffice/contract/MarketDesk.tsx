/**
 * The Free-Agent Market on the desktop: the league's cap room against Frank's dollars in the
 * pool as two bars with the price index beside them, the best free agents with every column sorting, who can bid beside
 * them, and Add an Auction Target, which tries a signing on the reader's own books. The same what-if is on in Team View.
 * The projected price needs an auction ahead and Frank's values; without them the index, its columns and the targets are
 * left out.
 */
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { priceIndexExample, targetsCost } from "@shared/hosted/foMarketLook";
import type { FoFreeAgent } from "@shared/hosted/frontOfficeTypes";
import { FOCUS } from "../../AppShell";
import { Card, CardHead } from "../../DesktopShell";
import { LeagueFrameProvider } from "../../leagueFrame";
import { FO_AUCTION_VIEW, FO_VIEW_LABEL } from "../foRoute";
import { NAME_GREEN, nextSort, pct, sortRows, yrs, type FoProps, type SortState } from "../foParts";
import { marketCols } from "../FreeAgentMarket";
import { useWhatIf } from "../useWhatIf";
import { toggleTarget } from "../whatIfScenario";
import { BIG, FigureRow, GO_BTN, MoreRow, NAVY_FILL, PALE_FILL, PLAIN_BTN, PlayerTwo, SortBtn, TRACK, ariaSort, figureWidth, listRow, useTdClass, useThClass } from "./parts";

/** The market's own words, behind the "i"; with the values switched off, a line that speaks of Frank's price index stays out. */
export function marketInfo({ page, values }: Pick<FoProps, "page" | "values">): ReactNode {
  return values || page.market.index == null ? <span>{page.market.line}</span> : undefined;
}

export function FreeAgentMarket({ fo }: { fo: FoProps }) {
  const { market } = fo.page;
  const canTry = !!fo.page.myFranchiseId && fo.values && market.index != null && market.freeAgents.some((p) => p.price != null);
  return (
    <div data-testid="fo-market">
      <PriceIndex fo={fo} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <BestFreeAgents fo={fo} />
        <LeagueFrameProvider value="open"><WhoCanBid fo={fo} /></LeagueFrameProvider>
      </div>
      {canTry && <AuctionTarget key={fo.page.myFranchiseId} fo={fo} mineId={fo.page.myFranchiseId!} />}
    </div>
  );
}

function PriceIndex({ fo }: { fo: FoProps }) {
  const { page, f, values } = fo;
  const { market } = page;
  const priced = values && market.index != null && market.indexText != null && market.poolValue != null;
  const most = Math.max(market.room, market.poolValue ?? 0);
  const when = market.whenText ?? market.dateText;
  const bars = [
    { k: "Cap Room to Spend", sub: `${market.openSpots} open roster spots`, v: market.room, fill: "bg-primary" },
    { k: `${page.valuesHead} in the Pool`, sub: "The best free agents for those spots", v: market.poolValue ?? 0, fill: NAVY_FILL },
  ];
  const right = (
    <>
      {when && <span className="text-[12px] text-muted-foreground">{when}</span>}
      {fo.blindAuction && <button type="button" data-no-touch-target data-testid="fo-market-auction" onClick={() => fo.setRoute({ view: FO_AUCTION_VIEW }, { push: true })} className={GO_BTN}>Open the {FO_VIEW_LABEL[FO_AUCTION_VIEW]}</button>}
    </>
  );
  return (
    <Card>
      <CardHead title={priced ? "Auction Price Index" : market.title} info={marketInfo(fo)} right={right} />
      {priced ? (
        <div className="flex flex-wrap items-center gap-x-[30px] gap-y-4 px-5 py-4" data-testid="fo-price-index">
          <div className="min-w-[420px] flex-1">
            {bars.map((b) => (
              <div key={b.k} className="grid grid-cols-[220px_minmax(0,1fr)_auto] items-center gap-4 py-1.5 text-[13px]">
                <span><b className="font-semibold">{b.k}</b><span className="block text-[12px] text-muted-foreground">{b.sub}</span></span>
                <span className={cn("block h-6 overflow-hidden rounded-[3px]", TRACK)}><i className={cn("block h-full", b.fill)} style={{ width: `${pct(b.v, most)}%` }} /></span>
                <b className={cn("min-w-[92px] text-right text-[28px] font-normal", BIG)}>{f.usd(b.v)}</b>
              </div>
            ))}
          </div>
          <div className="border-l border-border pl-[30px] text-center"><b className={cn("block font-display text-[58px] font-normal leading-none", NAME_GREEN)}>{market.indexText}</b><span className="text-[12px] text-muted-foreground">{priceIndexExample(market.index!, page.capUnit)}</span></div>
        </div>
      ) : (
        <FigureRow items={[{ key: "room", value: f.usd(market.room), label: "Cap Room to Spend" }, { key: "spots", value: market.openSpots, label: "Open Roster Spots" }, ...(values && market.poolValue != null ? [{ key: "pool", value: f.usd(market.poolValue), label: `${page.valuesHead} in the Pool` }] : [])]} />
      )}
    </Card>
  );
}

interface FaCol { k: string; label: string; bold?: boolean; get: (p: FoFreeAgent) => number | null | undefined; text: (p: FoFreeAgent) => string }

/** A free agent list whose every column sorts; `end` is a last cell of its own. */
function FreeAgentTable({ fo, rows, cols, first, start, top, rank, mineRow, end }: { fo: FoProps; rows: FoFreeAgent[]; cols: FaCol[]; first: string; start: string; top: number; rank?: boolean; mineRow?: (p: FoFreeAgent) => boolean; end?: { label: string; cell: (p: FoFreeAgent) => ReactNode } }) {
  const [sort, setSort] = useState<SortState<string>>({ key: start, dir: -1 });
  const [all, setAll] = useState(false);
  const th = useThClass(), td = useTdClass();
  // His place in the league's own order, whatever column sorts the list.
  const place = new Map(fo.page.market.freeAgents.map((p, i) => [p.playerId, i + 1]));
  const col = cols.find((c) => c.k === sort.key);
  const list = sort.key === "name" ? sortRows(rows, (p) => p.name, sort.dir) : col ? sortRows(rows, col.get, sort.dir) : rows;
  const width = figureWidth(cols.map((c) => c.label), rows.map((p) => cols.map((c) => c.text(p))), true);
  // With a cell of its own at the end, the figures share the row evenly in place of bunching beside it.
  const wide = end ? `${Math.floor(48 / Math.max(1, cols.length))}%` : width;
  const btn = (k: string, label: string) => <SortBtn k={k} label={label} sort={sort} onSort={(x) => setSort(nextSort(sort, x))} />;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead><tr>
            {rank && <th scope="col" className={cn(th({ first: true, wrap: true }), "w-12")}>#</th>}
            <th scope="col" aria-sort={ariaSort(sort, "name")} className={th({ first: !rank, wrap: true })}>{btn("name", first)}</th>
            {cols.map((c, i) => <th key={c.k} scope="col" aria-sort={ariaSort(sort, c.k)} style={{ width: wide, minWidth: width }} className={th({ right: true, wrap: true, last: !end && i === cols.length - 1 })}>{btn(c.k, c.label)}</th>)}
            {end && <th scope="col" className={th({ right: true, last: true, wrap: true })}>{end.label}</th>}
          </tr></thead>
          <tbody>
            {(all ? list : list.slice(0, top)).map((p, i) => (
              <tr key={p.playerId} className={listRow(i, mineRow?.(p))}>
                {rank && <td className={cn(td({ first: true }), "text-muted-foreground")}>{place.get(p.playerId)}</td>}
                <td className={td({ first: !rank })}><PlayerTwo p={p} /></td>
                {cols.map((c, j) => <td key={c.k} className={cn(td({ right: true, last: !end && j === cols.length - 1 }), "tabular-nums", c.bold && "font-semibold")}>{c.text(p)}</td>)}
                {end && <td className={td({ right: true, last: true })}>{end.cell(p)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreRow all={all} onAll={setAll} count={list.length} top={top} />
    </>
  );
}

function useFaCols(fo: FoProps) {
  const { page, f } = fo;
  const show = marketCols(fo), head = page.valuesHead;
  const now: FaCol[] = show.now ? [{ k: "now", label: `${head} ${page.season}`, get: (p) => p.values[0], text: (p) => f.fv(p.values[0]) }] : [];
  const price: FaCol[] = show.price ? [{ k: "price", label: "Projected Price", bold: true, get: (p) => p.price, text: (p) => f.usd(p.price) }] : [];
  const earned: FaCol[] = show.earned ? [{ k: "earned", label: show.earnedHead, get: (p) => p.earnedLast, text: (p) => f.usd(p.earnedLast) }] : [];
  const later: FaCol[] = show.later.map(([s, j]) => ({ k: `s${s}`, label: `${head} ${s}`, get: (p) => p.values[j], text: (p) => f.fv(p.values[j]) }));
  return { now, price, earned, later };
}

function BestFreeAgents({ fo }: { fo: FoProps }) {
  const { now, price, earned, later } = useFaCols(fo);
  const { market } = fo.page;
  const cols = [...now, ...price, ...earned, ...later];
  return (
    <Card className="!mb-6">
      <CardHead title="Best Free Agents" info={price.length ? <>{marketInfo(fo)}<span>Projected Price is {fo.page.valuesHead} times the price index.</span></> : marketInfo(fo)} />
      <FreeAgentTable fo={fo} rows={market.freeAgents} cols={cols} first="Player" start={now.length ? "now" : ""} top={17} rank />
    </Card>
  );
}

const WHO_CAN_BID = "Spots is a team's open roster spots. Top Bid is its room less the lowest bid for each of its other open spots.";

function WhoCanBid({ fo }: { fo: FoProps }) {
  const { page, f } = fo;
  // The page lists the teams with the most room first; the longest bar is the most room in the league.
  const most = page.teams.reduce((m, t) => Math.max(m, t.seasons[0]?.room ?? 0), 0);
  return (
    <Card>
      <CardHead title="Who Can Bid" info={<><span>{WHO_CAN_BID}</span><span>The dark bar is the top bid (green for your team). The light end is the room held for its other open spots.</span></>} />
      {page.teams.map((t, i) => {
        const room = t.seasons[0]?.room ?? null;
        return (
          <div key={t.franchiseId} className={cn("flex items-start gap-2.5 border-b border-border/70 px-2 py-2.5 text-[13px]", t.mine && "bg-primary/10")} data-testid="fo-bid-row">
            <span className={cn("mt-0.5 w-5 font-display text-[20px] leading-none", NAME_GREEN)}>{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="flex justify-between gap-2"><span className={cn("font-semibold", NAME_GREEN)}>{t.name}</span><b className="font-semibold tabular-nums">{f.usd(room)}</b></span>
              <span className={cn("mb-1 mt-[5px] flex h-[9px] overflow-hidden rounded-[3px]", TRACK)}><i className={cn("block h-full", t.mine ? "bg-primary" : NAVY_FILL)} style={{ width: `${pct(t.topBid, most)}%` }} /><i className={cn("block h-full", PALE_FILL)} style={{ width: `${Math.max(0, pct(room, most) - pct(t.topBid, most))}%` }} /></span>
              <span className="text-[12px] text-muted-foreground">Top Bid {f.usd(t.topBid)} · {t.openSpots === 1 ? "1 spot" : `${t.openSpots} spots`}</span>
            </span>
          </div>
        );
      })}
    </Card>
  );
}

function AuctionTarget({ fo, mineId }: { fo: FoProps; mineId: string }) {
  const { page, f } = fo;
  const wi = useWhatIf(fo.leagueId, mineId, { keep: true });
  const base = page.teams.find((t) => t.franchiseId === mineId);
  const { now, price, later } = useFaCols(fo);
  if (!base) return null;
  const team = wi.answer?.team ?? base;
  const targets = wi.scenario.targets ?? [], cuts = wi.scenario.cuts?.length ?? 0;
  const terms = Array.from({ length: page.maxYears }, (_, i) => i + 1);
  const yearsOf = (id: string) => targets.find((t) => t.playerId === id)?.years ?? null;
  const figs: { k: string; was: string; is: string }[] = [
    { k: "My Cap Room", was: f.usd(base.seasons[0]?.room), is: f.usd(team.seasons[0]?.room) },
    { k: "Open Spots", was: String(base.openSpots), is: String(team.openSpots) },
    { k: "Top Bid", was: f.usd(base.topBid), is: f.usd(team.topBid) },
    ...[1, 2].flatMap((j) => (base.seasons[j] ? [{ k: `${base.seasons[j].season} Room`, was: f.usd(base.seasons[j].room), is: f.usd(team.seasons[j]?.room) }] : [])),
  ];
  const said = [targets.length ? `${targets.length === 1 ? "1 target" : `${targets.length} targets`}, ${f.usd(targetsCost(page.market.freeAgents, targets))}` : null, cuts ? (cuts === 1 ? "1 cut" : `${cuts} cuts`) : null].filter(Boolean).join(" · ");
  return (
    <Card>
      <CardHead title="Add an Auction Target" info={<><span>A target signs a free agent at his projected price. Nothing here is saved.</span><span>Pick a number of years to sign him, and the same button again to take him off. Team View shows the same what-if.</span></>} />
      <div className="flex flex-wrap border-b border-border" data-testid="fo-target-books" aria-live="polite" aria-busy={wi.busy}>
        {figs.map((x, i) => (
          <div key={x.k} className={cn("min-w-[120px] flex-1 px-5 py-[11px]", i > 0 && "border-l border-border")}>
            <span className="block text-[12px] text-muted-foreground">{x.k}</span><b className={cn("text-[28px] font-normal", BIG)}>{x.is}</b><span className="block text-[12px] text-muted-foreground">{x.was !== x.is ? `Was ${x.was}` : "Today's books"}</span>
          </div>
        ))}
        <div className={cn("grid min-w-[150px] flex-1 content-center justify-items-end gap-1 border-l border-border px-5 py-[11px] text-[12px] font-semibold", NAME_GREEN)}><span>{said || "No targets yet"}</span><button type="button" data-no-touch-target disabled={!said || wi.busy} onClick={wi.reset} className={PLAIN_BTN}>Reset</button></div>
      </div>
      <FreeAgentTable fo={fo} rows={page.market.freeAgents.filter((p) => p.price != null)} cols={[...now, ...price, ...later.slice(0, 1)]} first="Free Agent" start={now.length ? "now" : "price"} top={8} mineRow={(p) => yearsOf(p.playerId) != null}
        end={{ label: "Sign For", cell: (p) => (
          <span role="group" aria-label={`Sign ${p.name} for`} className="inline-flex overflow-hidden rounded-[7px] border border-border bg-background">
            {terms.map((y) => { const on = yearsOf(p.playerId) === y; return <button key={y} type="button" data-no-touch-target aria-pressed={on} onClick={() => wi.apply(toggleTarget(wi.scenario, p.playerId, y))} className={cn("whitespace-nowrap px-2.5 py-1.5 text-[12px] font-semibold", FOCUS, y > 1 && "border-l border-border", on ? "bg-primary text-primary-foreground" : "text-foreground/80 hover:bg-muted")}>{yrs(y)}</button>; })}
          </span>
        ) }} />
    </Card>
  );
}
