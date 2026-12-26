/**
 * The player card's News tab: filter chips with counts, anything current pinned on top, then everything we hold
 * on him month by month, newest first, a colored tag on each item, and Show Older for the rest. The feed, its words,
 * its groups and every empty line come from shared/news/playerFeed.ts (the server merges the sources); this draws.
 * One body for the desktop card, the draft room's card, a synced league's card and the phone card.
 */
import { useState } from "react";
import { Link } from "wouter";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_DOT } from "@/components/player/PlayerNewsBrief";
import { SOURCE_LINK_REL } from "@shared/rankings/sourceCredit";
import { FEED_PAGE, feedChips, feedView, type PlayerFeedFilter, type PlayerFeedItem, type PlayerFeedKind } from "@shared/news/playerFeed";
import { usePlayerNewsFeed } from "./newsParts";
import { StatTabBoundary } from "./statTabParts";

/** Rankings purple, articles green, game lines blue, staff notes orange, moves red. */
const TAG_TONE: Record<PlayerFeedKind, { bg: string; fg: string }> = {
  game: { bg: "#EAF0FB", fg: "#1D4ED8" },
  article: { bg: "var(--brand-wash)", fg: "var(--brand-ink)" },
  rank: { bg: "#F3ECFB", fg: "#6D28D9" },
  staff: { bg: "#FFF4E5", fg: "#9A4A00" },
  move: { bg: "#FCE6E6", fg: "#B42318" },
};

function Tag({ item }: { item: PlayerFeedItem }) {
  const tone = TAG_TONE[item.kind];
  return <span className="inline-block whitespace-nowrap rounded-full px-[7px] py-0.5 text-[10.5px] font-bold" style={{ background: tone.bg, color: tone.fg }}>{item.tag}</span>;
}

/** A link to where the item reads in full: a new tab off FanRanked (a board's own page, MLB's), in place on it. */
export function ItemLink({ item, className, children }: { item: PlayerFeedItem; className: string; children: React.ReactNode }) {
  if (!item.url) return <>{children}</>;
  if (item.external) return <a href={item.url} target="_blank" rel={SOURCE_LINK_REL} className={className}>{children}</a>;
  return <Link href={item.url} className={className}>{children}</Link>;
}

/** An injury's moves, closed until asked for. */
export function Steps({ item }: { item: PlayerFeedItem }) {
  const [open, setOpen] = useState(item.pinned);
  return (
    <div className="flex flex-col gap-1">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-1 self-start text-[12px] font-semibold text-primary">
        {open ? "Hide the moves" : `Show ${item.steps.length} ${item.steps.length === 1 ? "move" : "moves"}`}
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <ul className="grid grid-cols-[auto_7px_minmax(0,1fr)] gap-x-2 divide-y divide-border rounded-md border border-border bg-background px-2.5">
          {item.steps.map((step, n) => (
            <li key={n} className="col-span-3 grid items-baseline py-[5px] text-[12px] leading-[18px] [grid-template-columns:subgrid]">
              <span className="whitespace-nowrap tabular-nums text-muted-foreground">{step.date}</span>
              <span className={cn("h-[7px] w-[7px] self-center rounded-full", TONE_DOT[step.tone] ?? TONE_DOT.neutral)} aria-hidden />
              <span>{step.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FeedRow({ item }: { item: PlayerFeedItem }) {
  return (
    <div className="grid grid-cols-[58px_minmax(0,1fr)] gap-3 border-b border-[#EEF1F5] py-2.5 last:border-b-0" data-testid="news-item" data-kind={item.kind}>
      <div className="text-[12px] font-semibold text-muted-foreground">{item.dateText}</div>
      <div className="flex min-w-0 flex-col gap-1">
        <div><Tag item={item} /></div>
        <div className="text-[13.5px] font-semibold leading-[1.4]">
          {item.linkText ? item.title : <ItemLink item={item} className="hover:underline">{item.title}</ItemLink>}
        </div>
        {(item.sub || item.linkText) && (
          <div className="text-[12px] leading-[1.45] text-muted-foreground">
            {item.sub}
            {item.linkText && <>{item.sub ? " " : ""}<ItemLink item={item} className="font-semibold text-foreground hover:underline">{item.linkText}</ItemLink>.</>}
          </div>
        )}
        {item.steps.length > 0 && <Steps item={item} />}
      </div>
    </div>
  );
}

function Group({ label, items }: { label: string; items: PlayerFeedItem[] }) {
  return (
    <div className="flex flex-col">
      <div className="border-b-2 border-secondary py-1.5 font-display text-[18px] leading-none text-muted-foreground">{label}</div>
      {items.map((x) => <FeedRow key={x.id} item={x} />)}
    </div>
  );
}

function NewsBody({ playerId }: { playerId: string }) {
  const q = usePlayerNewsFeed(playerId);
  const [filter, setFilter] = useState<PlayerFeedFilter>("all");
  const [shown, setShown] = useState(FEED_PAGE);
  if (q.isError) {
    return <p className="text-[13px] text-muted-foreground">His news did not load. <button type="button" onClick={() => q.refetch()} className="font-semibold text-primary">Try again</button></p>;
  }
  if (!q.data) return <p className="text-[13px] text-muted-foreground">Loading his news</p>;
  const items = q.data.items;
  const view = feedView(items, filter, shown);
  return (
    <div className="flex flex-col gap-[18px]" data-testid="card-news">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter the news">
        {feedChips(items).map((c) => (
          <button key={c.key} type="button" aria-pressed={filter === c.key} onClick={() => { setFilter(c.key); setShown(FEED_PAGE); }}
            className={cn("h-[30px] whitespace-nowrap rounded-full px-3 text-[12px] font-semibold", filter === c.key ? "bg-secondary text-secondary-foreground" : "bg-muted text-secondary")}>
            {c.label}
          </button>
        ))}
      </div>
      {view.empty && <div className="rounded-xl border border-dashed border-[#C3C9D6] p-4 text-[13px] text-muted-foreground" data-testid="card-news-empty">{view.empty}</div>}
      {view.pinned.length > 0 && <Group label="Now" items={view.pinned} />}
      {view.months.map((m) => <Group key={m.key} label={m.label} items={m.items} />)}
      {view.older && (
        <div className="flex justify-center">
          <button type="button" onClick={() => setShown((n) => n + FEED_PAGE)} className="min-h-10 rounded-full border border-border bg-card px-[18px] py-2 text-[12.5px] font-semibold text-secondary" data-testid="card-news-older">{view.older}</button>
        </div>
      )}
    </div>
  );
}

/** The News tab's body, inside its own error boundary so a crash here never closes the card. */
export function NewsTab({ playerId }: { playerId: string }) {
  return <StatTabBoundary><NewsBody playerId={playerId} /></StatTabBoundary>;
}
