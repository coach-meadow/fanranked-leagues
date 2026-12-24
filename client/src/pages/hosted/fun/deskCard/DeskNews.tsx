/**
 * The desktop hosted card's News: the year as dots by kind, the filter, then
 * everything on him in one table, anything current on top. The feed, its words and its filters come from
 * shared/news/playerFeed.ts.
 */
import { useState } from "react";
import { FEED_FILTERS, FEED_PAGE, feedChips, feedView, type PlayerFeedFilter, type PlayerFeedItem, type PlayerFeedKind } from "@shared/news/playerFeed";
import { Loading, LoadError, SmallButton } from "../AppShell";
import { ItemLink, Steps } from "../cardTabs/NewsTab";
import { usePlayerNewsFeed } from "../cardTabs/newsParts";
import { Segmented } from "../leagueFrame";
import { AXIS, CardTable, KIND_TONE, KindWord, LINK, MUTED_LINE, Sec } from "./parts";

export function DeskNews({ playerId }: { playerId: string }) {
  const q = usePlayerNewsFeed(playerId);
  const [filter, setFilter] = useState<PlayerFeedFilter>("all");
  const [shown, setShown] = useState(FEED_PAGE);
  if (q.isLoading) return <Loading pad="px-0" />;
  if (q.error || !q.data) return <LoadError pad="px-0" error={q.error ?? new Error("His news did not load.")} retry={() => q.refetch()} />;
  const items = q.data.items;
  const view = feedView(items, filter, shown);
  const picked = FEED_FILTERS.find((f) => f.key === filter);
  const rows = [...view.pinned, ...view.months.flatMap((m) => m.items)];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="card-news">
      {items.length > 0 && <Timeline items={items} filter={filter} />}
      <div><Segmented label="Filter the news" items={feedChips(items)} active={filter} onChange={(k) => { setFilter(k); setShown(FEED_PAGE); }} /></div>
      <Sec title={filter === "all" || !picked ? "All News" : picked.label}>
        {view.empty ? <div className={MUTED_LINE} data-testid="card-news-empty">{view.empty}</div> : (
          <CardTable label="News on him" cols={[{ key: "date", label: "Date", w: "8%", right: false }, { key: "kind", label: "Kind", w: "11%", right: false }, { key: "what", label: "What Happened", w: "81%", right: false }]}
            rows={rows.map((x) => ({ key: x.id, testId: "news-item", cells: {
              date: { v: x.pinned ? <>{x.dateText}<span className="block text-[12px] font-semibold text-primary">Now</span></> : x.dateText, cls: "whitespace-nowrap text-[12.5px]" },
              kind: { v: <KindWord kind={x.kind}>{x.tag}</KindWord>, cls: "" },
              what: <What x={x} />,
            } }))} />
        )}
        {view.older && <div className="pt-3.5 text-center"><SmallButton variant="outline" onClick={() => setShown((n) => n + FEED_PAGE)}>Show older</SmallButton></div>}
      </Sec>
    </div>
  );
}

function What({ x }: { x: PlayerFeedItem }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-semibold leading-[1.4]">{x.linkText ? x.title : <ItemLink item={x} className="hover:text-primary hover:underline">{x.title}</ItemLink>}</span>
      {(x.sub || x.linkText) && <span className="text-[12px] leading-[1.45] text-muted-foreground">{x.sub}{x.linkText && <>{x.sub ? " " : ""}<ItemLink item={x} className={LINK}>{x.linkText}</ItemLink></>}</span>}
      {x.steps.length > 0 && <Steps item={x} />}
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The newest item's year, a line of dots for each kind that has one in it. */
function Timeline({ items, filter }: { items: readonly PlayerFeedItem[]; filter: PlayerFeedFilter }) {
  const year = items.reduce((y, x) => (x.date > y ? x.date : y), "").slice(0, 4);
  const mine = items.filter((x) => x.date.startsWith(year));
  const kinds = FEED_FILTERS.filter((f): f is { key: PlayerFeedKind; label: string } => f.key !== "all" && mine.some((x) => x.kind === f.key));
  const W = 1078, left = 134, step = 34, H = kinds.length * step + 34;
  const start = Date.UTC(Number(year), 0, 1), span = Date.UTC(Number(year) + 1, 0, 1) - start;
  const x = (t: number) => left + ((W - left - 20) * (t - start)) / span;
  return (
    <Sec title={`${year} by Date`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`News in ${year} by date`} className="mt-3 block w-full" style={{ ...AXIS, fontSize: 12 }} data-testid="card-news-timeline">
        {kinds.map((k, i) => {
          const y = 14 + i * step, on = filter === "all" || filter === k.key;
          return (
            <g key={k.key}>
              <text x={0} y={y + 4} fontWeight={filter === k.key ? 600 : 400} className={filter === k.key ? "fill-foreground" : "fill-muted-foreground"}>{k.label}</text>
              <line x1={left} x2={W - 10} y1={y} y2={y} className="stroke-border" />
              {mine.filter((n) => n.kind === k.key).map((n) => <circle key={n.id} cx={x(Date.parse(`${n.date}T00:00:00Z`))} cy={y} r={6} className={on ? KIND_TONE[k.key].fill : "fill-border"} stroke="hsl(var(--background))" strokeWidth={2}><title>{`${n.dateText}: ${n.title}`}</title></circle>)}
            </g>
          );
        })}
        {MONTHS.map((m, i) => <text key={m} x={x(Date.UTC(Number(year), i, 1))} y={H - 6} className="fill-muted-foreground">{m}</text>)}
      </svg>
    </Sec>
  );
}
