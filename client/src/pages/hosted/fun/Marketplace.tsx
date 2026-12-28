import { siteName } from "../../../../../league-site/identity";
/**
 * Join a League, /leagues/market: the one directory of leagues anyone can
 * join. It took in the Public Leagues page (/leagues/pool, which now redirects here) and Find a League. The Leagues
 * menu, the H1, a Have a Code? box, then four tiles that split the list by who runs each league (every league, Best
 * Ball Rooms, Run by FanRanked, Member Leagues; ?type= keeps the pick in the URL), the format, draft and start
 * filters, and one card per league in a section per kind. The H1 and the SEO copy are shared with the crawler
 * document in server/index.ts.
 */
import { useCanHost } from "@/hooks/use-can-host";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Header, Footer, LeaguesMenu } from "@/lib/siteFrame";
import { SEO } from "@/lib/siteSeo";
import { RUNS_LEAGUES, SITE_NAME } from "@/lib/siteName";
import { PageH1Text } from "@/lib/siteHeading";
import { MarketCard } from "@/components/leagues/MarketCards";
import { hostedFormatLabel } from "@shared/hosted/leagueType";
import { EmptyState } from "./AppShell";
import { JoinCodeForm } from "../JoinCodeForm";
import { trackHostCta } from "@/lib/analytics";
import { type MarketRow, type LeagueGroup, LEAGUE_GROUPS, draftKind, groupFromParam, groupParam, hasOpening, leagueGroupOf, marketFormat, sortMarket } from "@/lib/marketLeague";
import { MARKET_PATH, MARKET_URL, MARKET_TITLE, MARKET_DESC, MARKET_H1, MARKET_LEDE, MARKET_EMPTY } from "@shared/hosted/marketSeo";

/** Filter order for formats (hostedFormatOf's); only formats on the page show. */
const FORMAT_ORDER = ["playoff_draft", "october_box", "one_and_done", "long_ball", "best_ball", "dynasty", "keeper", "redraft", "guillotine"];
type DraftFilter = "all" | "live" | "slow" | "none";
type StartFilter = "any" | "today" | "week";
const DRAFT_OPTS: [DraftFilter, string][] = [["all", "Any"], ["live", "Live"], ["slow", "Slow"], ["none", "No Draft"]];
const START_OPTS: [StartFilter, string][] = [["any", "Any"], ["today", "Today"], ["week", "This Week"]];
/** The site pool's terms (the Public Leagues page's, Sep 2026), shown whenever the pool or a prize is listed. */
const LEGAL = `No purchase necessary. Open to US residents 18+. Void where prohibited. One entry per person. Prizes, when offered, are fixed amounts paid by ${siteName()} within 30 days of the World Series. Ties break by days played, then best single day.`;
/** Each section's line under its heading. */
const GROUP_LEDE: Record<LeagueGroup, string> = {
  rooms: "Twelve teams, a 40-round draft, and your best lineup set for you. Free. A room drafts once it fills.",
  fanranked: `Leagues ${SITE_NAME} hosts and scores. Free to join.`,
  members: "Leagues other managers host and opened to the public. Their commissioner runs the league.",
};

/** A clock that moves every half minute, so "Drafts in 58 minutes" stays right on an open tab. */
function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  return now;
}

export default function Marketplace() {
  const canHost = useCanHost();
  const { data, isLoading } = useQuery<MarketRow[]>({ queryKey: ["/api/hosted/market"], refetchInterval: 120_000 });
  const now = useClock();
  const search = useSearch();
  const [, navigate] = useLocation();
  const group = groupFromParam(new URLSearchParams(search).get("type"));
  const pickGroup = (g: LeagueGroup | null) => navigate(g ? `${MARKET_PATH}?type=${groupParam(g)}` : MARKET_PATH, { replace: true });
  const [fmt, setFmt] = useState("all");
  const [draft, setDraft] = useState<DraftFilter>("all");
  const [starts, setStarts] = useState<StartFilter>("any");

  // Leagues with a way in first, then the soonest draft (sortMarket).
  const all = useMemo(() => {
    const sorted = sortMarket(data ?? []);
    return [...sorted.filter((r) => hasOpening(r, now.getTime())), ...sorted.filter((r) => !hasOpening(r, now.getTime()))];
  }, [data, now]);
  const formats = useMemo(() => {
    const kinds = Array.from(new Set(all.map(marketFormat)));
    return [...FORMAT_ORDER.filter((k) => kinds.includes(k)), ...kinds.filter((k) => !FORMAT_ORDER.includes(k))];
  }, [all]);
  const rows = all.filter((r) => {
    if (fmt !== "all" && marketFormat(r) !== fmt) return false;
    if (draft !== "all") { const k = draftKind(r); if (draft === "none" ? k !== "none" : k !== draft) return false; }
    if (starts !== "any") {
      if (!r.draftAt) return false;
      const at = new Date(r.draftAt);
      if (starts === "today" && at.toDateString() !== now.toDateString()) return false;
      if (starts === "week" && at.getTime() - now.getTime() > 7 * 86_400_000) return false;
    }
    return true;
  });
  // Rooms nearest to full first, so the next room to draft fills.
  const inGroup = (g: LeagueGroup) => { const own = rows.filter((r) => leagueGroupOf(r) === g); return g === "rooms" ? [...own].sort((a, b) => Number(hasOpening(b, now.getTime())) - Number(hasOpening(a, now.getTime())) || b.members - a.members) : own; };
  const sections = LEAGUE_GROUPS.filter((g) => (group ? g.key === group : true) && inGroup(g.key).length > 0);
  const shownRows = sections.flatMap((g) => inGroup(g.key));
  const clearFilters = () => { setFmt("all"); setDraft("all"); setStarts("any"); };
  const formatOpts: [string, string][] = [["all", "All"], ...formats.map((k) => [k, hostedFormatLabel(k)] as [string, string])];

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Indexable since Sep 26 2026: the page for "fantasy baseball leagues to join". */}
      <SEO title={MARKET_TITLE} description={MARKET_DESC} canonicalUrl={MARKET_PATH} ogImage="/api/og/market.png?v=1" jsonLd={[
        { "@context": "https://schema.org", "@type": "WebPage", name: MARKET_TITLE, description: MARKET_DESC, url: MARKET_URL },
      ]} />
      <Header />
      <LeaguesMenu />
      <main className="container mx-auto max-w-6xl flex-1 px-4 pb-14 pt-6">
        <h1 className="font-display text-[40px] leading-none text-secondary dark:text-foreground md:text-[52px]"><PageH1Text>{MARKET_H1}</PageH1Text></h1>
        <p className="mt-2 max-w-3xl text-pretty text-[14px] leading-relaxed text-muted-foreground md:text-[15px]">{MARKET_LEDE}</p>

        {/* Have a Code? A private league is joined from its invite, never from this list. */}
        <div className="mt-5 flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4" data-testid="have-a-code">
          <div className="text-[13px] leading-snug"><b>Have a Code?</b> <span className="text-muted-foreground">A friend's league is private. Paste the code or invite link.</span></div>
          <div className="w-full md:w-[360px] md:shrink-0"><JoinCodeForm testId="market-join" /></div>
        </div>

        {/* Who runs it: the main split. */}
        {RUNS_LEAGUES && <div role="group" aria-label="Show leagues by who runs them" className="mt-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4" data-testid="market-groups">
          {[{ key: null, label: "All Open Leagues", line: "Every league you can join" }, ...LEAGUE_GROUPS].map((g) => {
            const on = group === g.key;
            const n = all.filter((r) => hasOpening(r, now.getTime()) && (!g.key || leagueGroupOf(r) === g.key)).length;
            return (
              <button key={g.key ?? "all"} type="button" onClick={() => pickGroup(g.key)} aria-pressed={on} data-testid={`tile-group-${g.key ?? "all"}`}
                className={`flex flex-col gap-0.5 rounded-xl px-3.5 py-3 text-left ${on ? "border-2 border-secondary bg-secondary/10 dark:border-foreground/70" : "border border-border bg-background hover:bg-card"}`}>
                <span className="font-display text-[28px] leading-none text-secondary tabular-nums dark:text-foreground">{isLoading ? "-" : n}</span>
                <span className="text-[15px] font-bold leading-tight">{g.label}</span>
                <span className="text-[12.5px] leading-snug text-muted-foreground">{g.line}</span>
              </button>
            );
          })}
        </div>}

        <div className="mt-4 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:gap-x-6" data-testid="market-chips">
          {formats.length > 1 && <ChipRow label="Format" value={fmt} onChange={setFmt} options={formatOpts} />}
          <ChipRow label="Draft" value={draft} onChange={(v) => setDraft(v as DraftFilter)} options={DRAFT_OPTS} />
          <ChipRow label="Starts" value={starts} onChange={(v) => setStarts(v as StartFilter)} options={START_OPTS} />
        </div>

        {isLoading ? (
          <div className="mt-6 rounded-xl border border-border px-4 py-6 text-[13px] text-muted-foreground">Loading.</div>
        ) : all.length === 0 ? (
          <div className="mt-6 overflow-hidden rounded-xl border border-border bg-card"><EmptyState title="Nothing Open Right Now" line={MARKET_EMPTY} /></div>
        ) : sections.length === 0 ? (
          <div className="mt-6 rounded-xl border border-border px-4 py-5 text-[14px] text-muted-foreground" data-testid="market-none-match">
            No league matches.{" "}
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => { clearFilters(); pickGroup(null); }} data-testid="button-clear-filters">Show Every League</button>
          </div>
        ) : (
          sections.map((g) => (
            <section key={g.key} className="mt-8" data-testid={`market-section-${g.key}`}>
              <h2 className="font-display text-[28px] leading-none text-secondary dark:text-foreground md:text-[32px]">{g.label}</h2>
              <p className="mt-1.5 text-[13.5px] text-muted-foreground">{GROUP_LEDE[g.key]}</p>
              <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {inGroup(g.key).map((r) => <MarketCard key={r.id} r={r} now={now} />)}
              </div>
            </section>
          ))
        )}

        {shownRows.some((r) => r.sitePool || r.promo) && <p className="mt-8 max-w-3xl text-[11px] leading-relaxed text-muted-foreground">{LEGAL}</p>}

        {canHost("dynasty") && <section className="mt-10">
          <div className="flex flex-col gap-3 rounded-[9px] border border-border bg-card p-5 md:flex-row md:items-center md:justify-between">
            <div><div className="font-display text-[22px] leading-none">Host a League on {SITE_NAME}</div><div className="mt-1 text-[13px] text-muted-foreground">Every format is open today, free to host and free to play. Set it up in a few minutes and your friends join with one link.</div></div>
            <Link href="/leagues/new" onClick={() => trackHostCta("market-start-a-league")} className="inline-flex h-11 shrink-0 items-center rounded-md bg-primary px-5 text-[14px] font-bold text-primary-foreground hover:bg-primary/90" data-testid="market-host">Start a League</Link>
          </div>
        </section>}
      </main>
      <Footer />
    </div>
  );
}

function ChipRow({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    // One line per filter: the chips scroll sideways instead of wrapping.
    <div className="flex min-w-0 items-center gap-1.5" role="group" aria-label={label}>
      <span className="w-[52px] shrink-0 text-[12px] font-semibold text-muted-foreground lg:w-auto">{label}</span>
      <div className="-mr-4 flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pr-4 [scrollbar-width:none] lg:mr-0 lg:pr-0 [&::-webkit-scrollbar]:hidden">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={`h-8 shrink-0 whitespace-nowrap rounded-md border px-2.5 text-[12.5px] font-semibold ${value === v ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-foreground hover:bg-card"}`}
          data-testid={`chip-${label.toLowerCase()}-${v}`}
        >{l}</button>
      ))}
      </div>
    </div>
  );
}
