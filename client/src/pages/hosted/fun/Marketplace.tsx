import { siteName } from "../../../../../league-site/identity";
/**
 * Join a League, /leagues/market: the one directory of leagues anyone can join. The H1 beside Have a Code?, the format buttons and four filters, then every open league as a table row that
 * sorts by any column and opens to the rest of its setup. Phones and tablets get the same rows as a list. The Open Now
 * strip links here with ?type=. The H1 and the SEO copy are shared with the crawler document in server/index.ts.
 */
import { useCanHost } from "@/hooks/use-can-host";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Header, Footer, LeaguesMenu } from "@/lib/siteFrame";
import { SEO } from "@/lib/siteSeo";
import { RUNS_LEAGUES, SITE_NAME } from "@/lib/siteName";
import { PageH1Text } from "@/lib/siteHeading";
import { EmptyState } from "./AppShell";
import { JoinCodeForm } from "../JoinCodeForm";
import { trackHostCta } from "@/lib/analytics";
import type { MarketRow } from "@/lib/marketLeague";
import {
  type MarketFact, type MarketFilters, type MarketSort, type MarketView, type SortKey,
  DEFAULT_SORT, NO_FILTERS, filtersOfType, formatChoices, marketTable, marketView, nextSort, scoringChoices, typeOfFilters,
} from "@/lib/marketTable";
import { MARKET_PATH, MARKET_URL, MARKET_TITLE, MARKET_DESC, MARKET_H1, MARKET_EMPTY } from "@shared/hosted/marketSeo";

/** The site pool's terms (the Public Leagues page's, Sep 2026), shown whenever the pool or a prize is listed. */
const LEGAL = `No purchase necessary. Open to US residents 18+. Void where prohibited. One entry per person. Prizes, when offered, are fixed amounts paid by ${siteName()} within 30 days of the World Series. Ties break by days played, then best single day.`;
const BUTTON = "inline-flex items-center justify-center whitespace-nowrap rounded-md font-bold";
const GREEN = `${BUTTON} bg-primary text-primary-foreground hover:bg-primary/90`;
const COLUMNS: { key: SortKey; label: string; width: string; center?: boolean }[] = [
  { key: "name", label: "League", width: "w-[22%] xl:w-[24%]" }, { key: "scoring", label: "Scoring", width: "w-[14%]" },
  { key: "teams", label: "Teams", width: "w-[7%]", center: true }, { key: "roster", label: "Roster", width: "w-[7%]", center: true },
  { key: "minors", label: "Minors", width: "w-[7%]", center: true }, { key: "dues", label: "Dues", width: "w-[7%]", center: true },
  { key: "draft", label: "Draft", width: "w-[16%]" }, { key: "seats", label: "Seats", width: "w-[12%] xl:w-[10%]" },
];

/** A clock that moves every half minute, so "In 58 minutes" stays right on an open tab. */
function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

export default function Marketplace() {
  const canHost = useCanHost();
  const { data, isLoading } = useQuery<MarketRow[]>({ queryKey: ["/api/hosted/market"], refetchInterval: 120_000 });
  const all = useMemo(() => data ?? [], [data]);
  const now = useClock();
  const [, navigate] = useLocation();
  const type = new URLSearchParams(useSearch()).get("type");
  const [filters, setFilters] = useState<MarketFilters>(() => ({ ...NO_FILTERS, ...filtersOfType(type) }));
  const [sort, setSort] = useState<MarketSort>(DEFAULT_SORT);
  const [openId, setOpenId] = useState<string | null>(null);

  // A ?type= link followed while the page is open. A pick made here has already moved the filters, so it changes nothing.
  useEffect(() => {
    setFilters((f) => (typeOfFilters(f) === type ? f : { ...f, ...filtersOfType(type) }));
  }, [type]);
  const pick = (change: Partial<MarketFilters>) => {
    const next = { ...filters, ...change };
    setFilters(next);
    const nextType = typeOfFilters(next);
    if (nextType !== type) navigate(nextType ? `${MARKET_PATH}?type=${nextType}` : MARKET_PATH, { replace: true });
  };

  const formats = useMemo(() => formatChoices(all, filters, now), [all, filters, now]);
  const rows = useMemo(() => marketTable(all, filters, sort, now), [all, filters, sort, now]);
  const views = useMemo(() => rows.map((r) => marketView(r, now)), [rows, now]);
  const openCount = views.filter((v) => !v.closed).length;
  const toggle = (id: string) => setOpenId((was) => (was === id ? null : id));

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Indexable since Sep 26 2026: the page for "fantasy baseball leagues to join". */}
      <SEO title={MARKET_TITLE} description={MARKET_DESC} canonicalUrl={MARKET_PATH} ogImage="/api/og/market.png?v=1" jsonLd={[
        { "@context": "https://schema.org", "@type": "WebPage", name: MARKET_TITLE, description: MARKET_DESC, url: MARKET_URL },
      ]} />
      <Header />
      <LeaguesMenu />
      <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 pb-14 pt-5 md:px-6 md:pt-7">
        <div className="flex flex-col gap-[18px] md:flex-row md:items-end md:justify-between md:gap-8">
          <h1 className="font-display text-[40px] leading-none text-secondary dark:text-foreground md:text-[52px]"><PageH1Text>{MARKET_H1}</PageH1Text></h1>
          {/* A private league is joined from its invite, never from this list. */}
          <div className="w-full md:w-[372px] md:shrink-0" data-testid="have-a-code">
            <div className="mb-1.5 text-[13px] font-semibold">Have a Code?</div>
            <JoinCodeForm testId="market-join" tall />
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 items-end gap-3 md:mt-6 md:grid-cols-4 lg:flex lg:flex-wrap" data-testid="market-filters">
          <Pick label="Format" value={filters.format} onChange={(format) => pick({ format })} className="col-span-full lg:hidden" options={formats.map((f) => [f.key, `${f.label} (${f.count})`])} />
          <div role="group" aria-label="Format" className="hidden h-11 w-full divide-x divide-border overflow-hidden rounded-md border border-input lg:flex xl:w-auto">
            {formats.map((f) => {
              const on = filters.format === f.key;
              return (
                <button key={f.key || "all"} type="button" onClick={() => pick({ format: f.key })} aria-pressed={on} data-testid={`format-${f.key || "all"}`}
                  className={`flex-1 whitespace-nowrap px-3 text-[14px] font-semibold ${on ? "bg-secondary text-secondary-foreground" : "bg-background hover:bg-card"}`}>
                  {f.label} <span className={`ml-0.5 font-medium tabular-nums ${on ? "text-secondary-foreground/80" : "text-muted-foreground"}`}>{f.count}</span>
                </button>
              );
            })}
          </div>
          {RUNS_LEAGUES && <Pick label="Run By" value={filters.runBy} onChange={(v) => pick({ runBy: v as MarketFilters["runBy"] })} options={[["", "Anyone"], ["fanranked", SITE_NAME], ["members", "Members"]]} />}
          <Pick label="Scoring" value={filters.scoring} onChange={(scoring) => pick({ scoring })} options={[["", "Any"], ...scoringChoices(all).map((s): [string, string] => [s, s])]} />
          <Pick label="Draft" value={filters.draft} onChange={(v) => pick({ draft: v as MarketFilters["draft"] })} options={[["", "Any"], ["live", "Live"], ["slow", "Slow"], ["none", "No Draft"]]} />
          <Pick label="Starts" value={filters.starts} onChange={(v) => pick({ starts: v as MarketFilters["starts"] })} options={[["", "Any"], ["today", "Today"], ["week", "This Week"], ["set", "Date Set"]]} />
        </div>

        <div className="mt-2 flex items-center justify-between gap-3">
          <b className="text-[15px] tabular-nums" aria-live="polite" data-testid="market-count">{isLoading ? "Loading" : `${openCount} Open ${openCount === 1 ? "League" : "Leagues"}`}</b>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-[13.5px] text-muted-foreground">
            <input type="checkbox" className="h-[18px] w-[18px] accent-primary dark:[color-scheme:dark]" checked={filters.showClosed} onChange={(e) => pick({ showClosed: e.target.checked })} data-testid="market-show-closed" />
            Show Full and Closed
          </label>
        </div>

        {isLoading ? null : all.length === 0 ? (
          <div className="mt-2 rounded-lg border border-border bg-card"><EmptyState title="Nothing Open Right Now" line={MARKET_EMPTY} /></div>
        ) : views.length === 0 ? (
          <div className="border-t-2 border-secondary px-4 py-10 text-center text-[14px] text-muted-foreground" data-testid="market-none-match">
            No league matches.{" "}
            <button type="button" className="min-h-11 font-bold text-primary hover:underline" onClick={() => pick(NO_FILTERS)} data-testid="button-clear-filters">Show Every League</button>
          </div>
        ) : <>
          <LeagueTable views={views} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} openId={openId} onToggle={toggle} />
          <LeagueList views={views} openId={openId} onToggle={toggle} />
        </>}

        {rows.some((r) => r.sitePool || r.promo) && <p className="mt-8 max-w-3xl text-[11px] leading-relaxed text-muted-foreground">{LEGAL}</p>}

        {canHost("dynasty") && <section className="mt-9 flex flex-col gap-5 border-t border-border pt-6 md:flex-row md:items-center md:justify-between">
          <h2 className="font-display text-[28px] leading-none text-secondary dark:text-foreground">Host a League on {SITE_NAME}</h2>
          <Link href="/leagues/new" onClick={() => trackHostCta("market-start-a-league")} className={`${GREEN} h-11 px-[18px] text-[14px]`} data-testid="market-host">Start a League</Link>
        </section>}
      </main>
      <Footer />
    </div>
  );
}

function Pick({ label, value, onChange, options, className = "" }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; className?: string }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-[12.5px] font-semibold text-muted-foreground lg:min-w-[120px] lg:flex-1 ${className}`}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} data-testid={`filter-${label.toLowerCase().replace(" ", "-")}`}
        className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[16px] font-medium text-foreground md:text-[14px]">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

/** A league's facts as label and value lines. */
function Facts({ facts, note, children }: { facts: MarketFact[]; note: string | null; children: ReactNode }) {
  return (
    <div className="text-[13px]">
      {note && <p className="mb-2 text-pretty">{note}</p>}
      <dl className="grid grid-cols-[96px_1fr] gap-x-2 gap-y-1">
        {facts.map((f) => <div key={f.label} className="contents"><dt className="text-muted-foreground">{f.label}</dt><dd className="min-w-0 break-words">{f.value}</dd></div>)}
      </dl>
      {children}
    </div>
  );
}

/** The table, from 1024 px. */
function LeagueTable({ views, sort, onSort, openId, onToggle }: { views: MarketView[]; sort: MarketSort; onSort: (k: SortKey) => void; openId: string | null; onToggle: (id: string) => void }) {
  return (
    <div className="hidden overflow-clip rounded-lg border border-border lg:block" data-testid="market-table">
      <table className="w-full table-fixed border-collapse text-[14px] tabular-nums">
        <thead>
          <tr className="bg-secondary text-left text-[13px] text-secondary-foreground">
            {COLUMNS.map((c) => (
              <th key={c.key} scope="col" aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined} className={`${c.width} ${c.center ? "px-1 text-center" : "px-2.5 first:pl-4"}`}>
                <button type="button" onClick={() => onSort(c.key)} className="h-[42px] whitespace-nowrap font-semibold" data-testid={`sort-${c.key}`}>{c.label}{sort.key === c.key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button>
              </th>
            ))}
            <th scope="col" className="w-[8%]"><span className="sr-only">Join</span></th>
          </tr>
        </thead>
        <tbody>
          {views.map((v) => {
            const open = openId === v.id;
            return (
              <tr key={v.id} className="border-t border-border align-top even:bg-card hover:bg-muted/60" data-testid={`market-row-${v.id}`}>
                <td className="py-3 pl-4 pr-2.5">
                  <button type="button" data-no-touch-target aria-expanded={open} onClick={() => onToggle(v.id)} className="break-words text-left text-[15px] font-bold leading-snug text-secondary hover:underline dark:text-foreground">{v.name}</button>
                  <div className="text-[13px] text-muted-foreground">{v.formatLabel}</div>
                  {open && <div className="mt-2.5"><Facts facts={v.extraFacts} note={v.note}>
                    <Link href={v.viewHref} className="mt-2 inline-block font-bold text-primary hover:underline">View League</Link>
                  </Facts></div>}
                </td>
                <td className="px-2.5 py-3">{v.scoring}{v.categories && <div className="text-[13px] text-muted-foreground">{v.categories} Categories</div>}</td>
                {[v.teams, v.roster, v.minors, v.dues].map((x, i) => <td key={i} className="px-1 py-3 text-center">{x}</td>)}
                <td className="px-2.5 py-3">{v.draft}{v.draftHow && <div className="text-[13px] text-muted-foreground">{v.draftHow}</div>}</td>
                <td className="px-2.5 py-3"><b>{v.seats}</b><div className="text-[13px] text-muted-foreground">{v.taken}</div></td>
                <td className="py-2.5 pr-3.5 text-right">{!v.closed && <Link href={v.room ? v.viewHref : v.joinHref} aria-label={`${v.room ? "View" : "Join"} ${v.name}`} className={`${GREEN} h-9 px-3.5 text-[13px]`}>{v.room ? "View" : "Join"}</Link>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The same leagues as a list, under 1024 px. */
function LeagueList({ views, openId, onToggle }: { views: MarketView[]; openId: string | null; onToggle: (id: string) => void }) {
  return (
    <div className="border-t-2 border-secondary tabular-nums lg:hidden" data-testid="market-list">
      {views.map((v) => {
        const open = openId === v.id;
        return (
          <div key={v.id} className="border-b border-border">
            <button type="button" aria-expanded={open} onClick={() => onToggle(v.id)} className="grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 py-3 text-left text-[13px] text-muted-foreground">
              <b className="min-w-0 break-words text-[16px] leading-snug text-secondary dark:text-foreground">{v.name}</b>
              <b className="whitespace-nowrap text-right text-[15px] text-foreground">{v.seats}</b>
              <span>{v.formatLabel}, {v.scoring}{v.categories && ` (${v.categories})`}</span>
              <span className="text-right">{v.taken}</span>
              <span>Draft: {v.draft}</span>
              <span className="text-right">{v.duesLine}</span>
            </button>
            {open && <div className="pb-4"><Facts facts={v.facts} note={v.note}>
              <div className="mt-3.5 grid grid-cols-2 gap-2.5">
                <Link href={v.viewHref} className={`${BUTTON} h-11 border border-input bg-background text-[14px] hover:bg-card`}>View League</Link>
                {!v.closed && !v.room && <Link href={v.joinHref} className={`${GREEN} h-11 text-[14px]`}>Join League</Link>}
              </div>
            </Facts></div>}
          </div>
        );
      })}
    </div>
  );
}
