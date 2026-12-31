import { siteName } from "../../../../league-site/identity";
/**
 * The signed-in /leagues home: My
 * Leagues first, one card per team with the number that matters today in big
 * type (this week's score, your place, today's pick), a status chip, a gold
 * banner on a league you won, and two buttons. One column on a phone, three
 * across on desktop, every card in a row the same height. Join
 * With Code and Host a League sit in the header row on desktop and under
 * the cards on a phone. Then leagues the member runs without a team on their
 * own line, then Open Now: the leagues to join today, a
 * column each for Best Ball Rooms, Run by FanRanked and Member Leagues. The
 * Leagues menu above the page is LeaguesIndex's (LeaguesMenu).
 *
 * Oct 2 2026, later: a
 * Leagues sub-menu, a top banner ad, then a main column and a right rail.
 * Main: the title, the pool, the member's leagues as Yahoo-style matchup
 * rows grouped under a green Playoff Leagues strip and a navy Regular
 * Season Leagues strip, then the FanRanked article feed. Rail: On a phone the rail stacks under the feed.
 *
 * Oct 2 2026: the site's One and Done pool sits above
 * My Leagues as its own section, a special the site runs, and leaves the
 * member's cards. League cards carry a colored header: green for playoff
 * leagues, navy for regular season ones, with the title banner under it.
 * Under the leagues, Around FanRanked: the latest articles, the trade
 * calculator, the rankings, league sync and the tool list, all the site's
 * own cards. Ads: a small banner under the pool and one rectangle in Around
 * FanRanked (client/index.html slotRoute waits for them on /leagues).
 * Data: GET /api/hosted/leagues/home (server/hosted/leagueHome.ts) and
 * GET /api/hosted/market for the public rooms. Each member can hide a league
 * from their own list; the league itself is untouched. A member with synced leagues and no hosted team
 * gets one line pointing there.
 */
import { useCanHost } from "@/hooks/use-can-host";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { KeyRound, Plus } from "lucide-react";
import { POSTSEASON_2026, datesThatMatter } from "@shared/hosted/leaguesSeo";
import { JoinCodePopover } from "./JoinCodeForm";
import { type MarketRow, tzAbbr } from "@/lib/marketLeague";
import { OpenNow } from "@/components/leagues/MarketCards";
import { baseballLeagues, useLeagues } from "@/hooks/queries/leagues";
import { HAS_LEAGUE_SYNC, SyncMachinePointer } from "@/lib/siteFrame";
import { MoreToolsCard, TradeCalcCard } from "@/lib/siteRail";
import { preloadGames, useSiteLeagues } from "@/lib/gamePages";
import { ogUrl } from "@/lib/ogFocal";
import { KIND_LABEL, TONE_DOT } from "@/components/player/PlayerNewsBrief";
import { FocalImg } from "@/components/FocalImg";
import { responsiveImg } from "@/lib/responsiveImage";
import { getPlayerUrl } from "@/lib/player-utils";
import { RaptiveAdSlot } from "@/lib/siteAds";
import { TeamBadge } from "@/components/ui/team-badge";
import { LeagueRow, FORMAT_LABEL, dayTime, deadline, initials, plural, runsWithoutTeam, titleCase, useMinuteClock, type LeagueHomeCard } from "@/components/leagues/LeagueHomeRow";
import { FUN_KINDS } from "@shared/hosted/funRules";
import { HAS_ARTICLES, HAS_PLAYER_PAGES } from "@/lib/sitePages";

/** Public leagues FanRanked runs; admins only, and never mixed into their own list. */
interface SiteHostedRow { id: string; number: number | null; name: string; kind: string; href: string; draftAt: string | null; claimed: number; teamCount: number; inviteCode: string }
interface HomeResponse { cards: LeagueHomeCard[]; now: string; siteHosted?: SiteHostedRow[] }

/** The order format groups appear in. */
const FORMAT_ORDER = ["dynasty", "playoff_draft", "one_and_done", "october_box", "long_ball"];
const FORMAT_STORAGE_KEY = "fr.leagues.format";

const readStoredFormat = () => { try { return localStorage.getItem(FORMAT_STORAGE_KEY) ?? "all"; } catch { return "all"; } };
const storeFormat = (v: string) => { try { localStorage.setItem(FORMAT_STORAGE_KEY, v); } catch { /* private window */ } };

export function LeaguesHome() {
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [showHidden, setShowHidden] = useState(false);
  const [showFinished, setShowFinished] = useState(false);
  const [picked, setPicked] = useState<string>(readStoredFormat);
  const { data, isLoading } = useQuery<HomeResponse>({ queryKey: ["/api/hosted/leagues/home"], refetchInterval: 5 * 60_000 });
  const syncedQ = useLeagues<{ provider: string; sport?: string | null }[]>({ select: baseballLeagues, staleTime: 60_000, enabled: HAS_LEAGUE_SYNC });
  const market = useQuery<MarketRow[]>({ queryKey: ["/api/hosted/market"], refetchInterval: 120_000 });
  const hide = useMutation({
    mutationFn: async ({ id, hidden }: { id: string; hidden: boolean }) => { await apiRequest("POST", `/api/hosted/leagues/${id}/hide`, { hidden }); },
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: ["/api/hosted/leagues/home"] }); toast({ title: v.hidden ? "League hidden" : "League back on your list", description: v.hidden ? "It is still yours. Hidden brings it back." : undefined }); },
    onError: () => toast({ title: "Could not update the league", variant: "destructive" }),
  });
  const now = useMinuteClock();
  // A league the site runs itself (the One and Done pool) has its own section; it never sits among the member's leagues.
  const siteLeagues = useSiteLeagues();
  useEffect(() => preloadGames("siteLeague"), []);

  const cards = data?.cards ?? [];
  const mine = cards.filter((c) => !runsWithoutTeam(c) && !siteLeagues.some((s) => s.id === c.id));
  const running = cards.filter((c) => runsWithoutTeam(c) && !c.hidden && !c.finished);
  const hiddenCount = mine.filter((c) => c.hidden).length;
  // Finished leagues (closed 30+ days) fold behind a link at the bottom of the list; hidden ones behind the toggle up top.
  const finishedCount = mine.filter((c) => c.finished && !c.hidden).length;
  const visible = mine.filter((c) => (showHidden || !c.hidden) && (showFinished || !c.finished));

  // Formats on the list, in the site's order; unknown kinds go last so nothing disappears.
  const formats = useMemo(() => {
    const kinds = Array.from(new Set(visible.map((c) => c.kind)));
    return [...FORMAT_ORDER.filter((k) => kinds.includes(k)), ...kinds.filter((k) => !FORMAT_ORDER.includes(k))];
  }, [visible]);
  // Format chips only when there is enough to filter.
  const showChips = formats.length > 1 && visible.length > 4;
  const format = showChips && formats.includes(picked) ? picked : "all";
  const pickFormat = (k: string) => { setPicked(k); storeFormat(k); };
  const shown = format === "all" ? formats : [format];

  const marketRows = market.data ?? [];
  const myLeagueIds = useMemo(() => new Set(cards.filter((c) => c.franchiseId).map((c) => c.id)), [cards]);

  if (isLoading) return <div className="container mx-auto max-w-6xl px-4 py-8"><Skeleton className="h-10 w-72" /><Skeleton className="mt-6 h-48 w-full" /><Skeleton className="mt-6 h-32 w-full" /><div className="mt-6 grid gap-3 md:grid-cols-3"><Skeleton className="h-36" /><Skeleton className="h-36" /><Skeleton className="h-36" /></div></div>;

  const hostedRows = (data?.siteHosted ?? []).slice().sort((a, b) => (a.draftAt ? Date.parse(a.draftAt) : Infinity) - (b.draftAt ? Date.parse(b.draftAt) : Infinity));
  const hostedNext = hostedRows.find((r) => r.draftAt && Date.parse(r.draftAt) > now.getTime());
  const runningNext = running.filter((c) => c.next).sort((a, b) => Date.parse(a.next!.at) - Date.parse(b.next!.at))[0];

  const playoff = visible.filter((c) => shown.includes(c.kind) && c.mode === "postseason");
  const season = visible.filter((c) => shown.includes(c.kind) && c.mode !== "postseason");
  const rowOf = (c: LeagueHomeCard) => <LeagueRow key={c.key ?? c.id} c={c} now={now} onHide={(hidden) => hide.mutate({ id: c.id, hidden })} />;

  return (
    <div data-testid="leagues-home">
      <div className="container mx-auto max-w-[1200px] px-4 pb-12 pt-4 md:pt-5">
        <RaptiveAdSlot id="leagues-top" format="small-banner" className="mb-5 flex justify-center [&>div]:w-full [&>div]:max-w-[728px]" />

        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
          <div className="flex min-w-0 flex-col gap-6">
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
              <div className="flex items-baseline gap-3">
                <h2 className="font-display text-[34px] leading-none md:text-[44px]">Fantasy Baseball <span className="text-primary">Leagues</span> {now.getFullYear()}</h2>
                {hiddenCount > 0 && (
                  <button type="button" onClick={() => setShowHidden((v) => !v)} className="text-[13px] font-semibold text-primary hover:underline" data-testid="button-toggle-hidden">
                    {showHidden ? "Hide Hidden Leagues" : `Hidden (${hiddenCount})`}
                  </button>
                )}
              </div>
              <div className="hidden md:block"><JoinCreateButtons navigate={navigate} /></div>
            </div>

            {visible.length === 0 && hiddenCount === 0 && <SyncMachinePointer synced={syncedQ.data} />}

            {/* The pool's own band (it draws nothing when there is nothing to show, e.g. a non-member after entries close). */}
            {siteLeagues.map(({ id, Card }) => <Card key={id} />)}

            {/* My Teams and Leagues */}
            <section className="flex flex-col gap-4" data-testid="my-teams-and-leagues">
              {showChips && (
                <div className="flex flex-wrap gap-1.5" data-testid="format-chips">
                  {[["all", "All"], ...formats.map((k) => [k, FORMAT_LABEL[k] ?? k])].map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => pickFormat(k)}
                      aria-pressed={format === k}
                      className={`h-8 rounded-md border px-2.5 text-[12.5px] font-semibold ${format === k ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-foreground hover:bg-card"}`}
                      data-testid={`chip-format-${k}`}
                    >{label}</button>
                  ))}
                </div>
              )}
              {visible.length === 0 ? (
                <div className="rounded-lg border border-border bg-background px-4 py-4 text-[14px] text-muted-foreground" data-testid="my-leagues-empty">
                  {hiddenCount > 0 || finishedCount > 0 ? "Every league on your list is hidden or finished." : "No teams yet. Take a seat in a draft below, join a league, or create your own."}
                </div>
              ) : (
                <>
                  {playoff.length > 0 && <LeagueGroup title="Playoff Leagues" head={HEAD_PLAYOFF} testId="group-playoff">{playoff.map(rowOf)}</LeagueGroup>}
                  {season.length > 0 && <LeagueGroup title="Regular Season Leagues" head={HEAD_SEASON} testId="group-season">{season.map(rowOf)}</LeagueGroup>}
                  {finishedCount > 0 && (
                    <button type="button" onClick={() => setShowFinished((v) => !v)} className="self-start text-[13px] font-semibold text-primary hover:underline" data-testid="button-toggle-finished">
                      {showFinished ? "Hide Finished Leagues" : `Show Finished Leagues (${finishedCount})`}
                    </button>
                  )}
                </>
              )}
              <div className="md:hidden"><JoinCreateButtons navigate={navigate} /></div>

              {/* Leagues run without a team, then FanRanked's own public leagues (admins). Never inside the groups above. */}
              {running.length > 0 && (
                <ManageLine
                  testId="running-line"
                  title={`You run ${plural(running.length, "league")} with no team of your own`}
                  sub={runningNext ? `Next: ${titleCase(runningNext.next!.label)} ${dayTime(runningNext.next!.at, now)}` : null}
                  items={running.map((c) => ({ key: c.key ?? c.id, name: c.name, sub: deadline(c, now).text, onOpen: () => navigate(c.href) }))}
                />
              )}
              {hostedRows.length > 0 && (
                <ManageLine
                  testId="site-hosted-line"
                  title={`${siteName()} hosts ${plural(hostedRows.length, "public league")}`}
                  sub={hostedNext ? `Next draft ${dayTime(hostedNext.draftAt!, now)} ${tzAbbr(new Date(hostedNext.draftAt!))}. ${hostedRows.reduce((n, r) => n + r.claimed, 0)} of ${hostedRows.reduce((n, r) => n + r.teamCount, 0)} seats joined.` : null}
                  items={hostedRows.map((r) => ({ key: r.id, name: r.name, sub: `${r.claimed} of ${r.teamCount}${r.draftAt ? ` · ${dayTime(r.draftAt, now)}` : ""}`, onOpen: () => navigate(r.href) }))}
                />
              )}
            </section>

            {/* Phone rectangle above Open Now; after it, few members scrolled far enough to see it. */}
            <RaptiveAdSlot id="leagues-rect-phone" format="rectangle" mobileOnly className="flex justify-center lg:hidden [&>div]:w-full [&>div]:max-w-[300px]" />

            {/* Open Now: the leagues to join today by kind, in place of the Instant Draft and Best Ball Rooms cards. */}
            <OpenNow rows={marketRows} now={now} exclude={myLeagueIds} />

            {HAS_ARTICLES && <ArticleFeed />}

            {/* A second phone rectangle, after the articles. */}
            <RaptiveAdSlot id="leagues-rect-phone-2" format="rectangle" mobileOnly className="flex justify-center lg:hidden [&>div]:w-full [&>div]:max-w-[300px]" />

            {/* Phone: the rail stacks under the feed. */}
            <div className="flex flex-col gap-6 lg:hidden">
              <PlayerNewsPanel />
              <TradeCalcCard />
              <MoreToolsCard />
            </div>
          </div>

          <aside className="hidden flex-col gap-8 lg:flex" data-testid="leagues-rail">
            <TradeCalcCard />
            {/* A rectangle in the first screen; the sticky ad stays at the foot of the rail. */}
            <RaptiveAdSlot id="leagues-rail-top" format="rectangle" desktopOnly minHeight={250} className="[&>div]:w-full [&>div]:text-center" />
            <MoreToolsCard />
            <PlayerNewsPanel />
            <RaptiveAdSlot id="leagues-rail" format="sticky-sidebar" desktopOnly />
          </aside>
        </div>

        {/* Reference: the playoff heading for members, at the bottom. It was the landing's H1 until the landing moved
            to the full-season leagues; it stays here for the October leagues this page lists.
            */}
        {FUN_KINDS.length > 0 && <section className="mt-10 grid gap-6 border-t border-border pt-6 md:grid-cols-[1.4fr_1fr] md:gap-8">
          <div>
            <h1 className="font-display text-[24px] leading-none md:text-[26px]">Playoff Fantasy Baseball Leagues for the {POSTSEASON_2026.year} MLB Postseason</h1>
            <p className="mt-2 max-w-2xl text-[14px] text-muted-foreground">Only postseason games count. Points multiply as the rounds go on, and a player stops scoring when his team goes home. {siteName()} scores every game from the official box score overnight. Playing and hosting are free.</p>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] font-semibold">
              <Link href="/leagues/rules" className="text-primary hover:underline">How Each Format Works</Link>
                            <Link href="/leagues/market" className="text-primary hover:underline">Join a League</Link>
            </div>
          </div>
          <div className="rounded-lg border border-border p-4 text-[13px]">
            <div className="mb-1.5 font-display text-[20px] leading-none">Dates That Matter</div>
            {/* One dates table (shared/hosted/calendar.ts POSTSEASON_DATES, WP10 10.17); never typed here. */}
            <div className="grid grid-cols-[76px_1fr] gap-y-1">
              {datesThatMatter(now.getFullYear()).map((x) => (
                <Fragment key={x.date}><span className="tabular-nums text-muted-foreground">{shortDay(x.date)}</span><span>{x.what}</span></Fragment>
              ))}
            </div>
          </div>
        </section>}
      </div>
    </div>
  );
}

/** A green or navy strip over a group of leagues; each league sits in its own card under it so they never run together. */
function LeagueGroup({ title, head, testId, children }: { title: string; head: string; testId: string; children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border" data-testid={testId}>
      <div className={`px-4 py-2.5 text-[14px] font-bold text-white ${head}`}>{title}</div>
      <div className="flex flex-col gap-2.5 bg-muted/50 p-2.5">{children}</div>
    </div>
  );
}


interface FeedPost { slug: string; title: string; description: string; date: string; author?: string; ogVersion?: number; ogCardFocal?: { x: number; y: number } | null }
const shortDay = (ymd: string) => { const d = new Date(`${ymd}T12:00:00Z`); return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); };

/** The article feed under the leagues (Yahoo's Fantasy News): picture, headline, summary, author and date. */
function ArticleFeed() {
  const { data: posts = [], isLoading } = useQuery<FeedPost[]>({ queryKey: ["/api/blog?sport=baseball"] });
  const list = posts.slice(0, 5);
  if (isLoading) return <div className="flex flex-col gap-4"><Skeleton className="h-7 w-56" />{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 w-full" />)}</div>;
  if (list.length === 0) return null;
  return (
    <section data-testid="article-feed">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[22px] font-extrabold md:text-[24px]">{siteName()} Articles</h2>
        <Link href="/blog" className="text-[13px] font-bold text-primary hover:underline">All Articles</Link>
      </div>
      {list.map((p) => (
        <Link key={p.slug} href={`/blog/${p.slug}`} className="group grid grid-cols-[112px_minmax(0,1fr)] gap-3 border-b border-border py-4 md:grid-cols-[270px_minmax(0,1fr)] md:gap-6" data-testid={`feed-${p.slug}`}>
          <span className="relative block aspect-[1200/630] overflow-hidden rounded bg-muted">
            <FocalImg {...responsiveImg(ogUrl(p), "(min-width: 768px) 270px, 112px")} width={1200} height={630} loading="lazy" decoding="async" alt="" focal={p.ogCardFocal ?? null} className="absolute inset-0 h-full w-full object-cover" />
          </span>
          <span className="flex min-w-0 flex-col gap-1.5 md:gap-2">
            <span className="text-[14px] font-bold leading-snug group-hover:text-primary md:text-[20px]">{p.title}</span>
            <span className="hidden text-[14.5px] leading-normal text-muted-foreground md:block">{p.description}</span>
            <span className="text-[12px] text-muted-foreground md:text-[13px]">{p.author && <b className="font-semibold text-foreground">{p.author}</b>}{p.author ? " · " : ""}{shortDay(p.date)}</span>
          </span>
        </Link>
      ))}
    </section>
  );
}

interface HomeNewsItem { id: string; kind: string; headline: string; body: string | null; url: string | null; tone: string; eventDate: string; player: { id: string; name: string; team: string | null; positions: string[] }; leagues: string[] }

/** Player News: the newest player_news updates for the players on the member's teams, or across MLB. */
function PlayerNewsPanel() {
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const { data, isLoading } = useQuery<{ items: HomeNewsItem[] }>({ queryKey: [`/api/hosted/leagues/home/news?scope=${scope}`], staleTime: 5 * 60_000 });
  const items = (data?.items ?? []).slice(0, 8);
  const seg = (k: "mine" | "all", label: string) => (
    <button type="button" aria-pressed={scope === k} onClick={() => setScope(k)} className={`px-2.5 py-1 ${scope === k ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground"}`} data-testid={`news-scope-${k}`}>{label}</button>
  );
  return (
    <section data-testid="player-news-panel">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[22px] font-extrabold md:text-[24px]">Player News</h2>
        <span className="inline-flex overflow-hidden rounded-md border border-border text-[12px] font-semibold">{seg("mine", "My Players")}{seg("all", "All MLB")}</span>
      </div>
      <p className="mt-0.5 text-[12px] text-muted-foreground">{scope === "mine" ? "IL moves, call-ups, probables and big game lines for players on your teams" : "The newest IL moves, call-ups, probables and big game lines across MLB"}</p>
      {isLoading ? (
        <div className="mt-3 flex flex-col gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : items.length === 0 ? (
        <p className="mt-3 text-[13px] text-muted-foreground" data-testid="player-news-empty">{scope === "mine" ? "No recent news for the players on your teams." : "No recent player news."}</p>
      ) : (
        <ul className="mt-1">
          {items.map((it) => (
            <li key={it.id} className="flex gap-2.5 border-b border-border py-2.5" data-testid="player-news-row">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-[12px] font-bold text-muted-foreground" aria-hidden="true">{initials(it.player.name)}</span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[14.5px] font-bold leading-tight">
                  {HAS_PLAYER_PAGES ? <Link href={getPlayerUrl({ id: it.player.id, name: it.player.name })} className="hover:text-primary">{it.player.name}</Link> : it.player.name}{" "}
                  {it.player.team && <TeamBadge team={it.player.team} className="ml-0.5 align-[2px]" />}{" "}
                  <span className="text-[12px] font-medium text-muted-foreground">{it.player.positions.join(",")}</span>
                </span>
                <span className="flex items-start gap-1.5 text-[13px] leading-snug">
                  <span className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${TONE_DOT[it.tone] ?? TONE_DOT.neutral}`} aria-hidden="true" />
                  {it.url ? <a href={it.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{it.headline}</a> : <span>{it.headline}</span>}
                </span>
                <span className="text-[11.5px] text-muted-foreground">{[shortDay(it.eventDate), KIND_LABEL[it.kind] ?? "Update", it.leagues.join(", ")].filter(Boolean).join(" · ")}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Join With Code and Host a League: one row of buttons (header on desktop, under the cards on a phone). */
function JoinCreateButtons({ navigate }: { navigate: (to: string) => void }) {
  const canHost = useCanHost();
  const btn = "inline-flex h-10 min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap md:gap-2 rounded-md border border-border bg-background px-3.5 text-[13.5px] font-semibold text-foreground hover:bg-card";
  return (
    // Join a League is the Leagues menu's tab now; these two are the page's own actions.
    <div className="grid grid-cols-2 gap-2 md:flex md:gap-2.5" data-testid="join-create">
      <JoinCodePopover testId="private-join">
        <button type="button" className={btn} data-testid="button-join-code"><KeyRound className="h-4 w-4 shrink-0" /><span className="md:hidden">Join Code</span><span className="hidden md:inline">Join With Code</span></button>
      </JoinCodePopover>
      {canHost("dynasty") && <button type="button" className={btn} onClick={() => navigate("/leagues/new")} data-testid="button-start-fun-league"><Plus className="h-4 w-4 shrink-0" />Host a League</button>}
    </div>
  );
}

/** Header colors: green for playoff leagues, navy for regular season ones. The green is a
 *  shade darker than the brand green so white text on it reads.
 */
const HEAD_PLAYOFF = "bg-[color:var(--brand-ink)]";
const HEAD_SEASON = "bg-secondary";

/** One short line under My Teams and Leagues, with Manage opening the league (or a list of them). */
function ManageLine({ title, sub, items, testId }: { title: string; sub: string | null; items: { key: string; name: string; sub: string; onOpen: () => void }[]; testId: string }) {
  const manage = <Button size="sm" variant="outline" className="h-8 shrink-0 font-bold" onClick={items.length === 1 ? items[0].onOpen : undefined} data-testid={`button-${testId}`}>Manage</Button>;
  return (
    <div className="mt-2.5 flex items-center justify-between gap-3 rounded-xl bg-secondary/10 px-4 py-2.5 dark:bg-secondary/25" data-testid={testId}>
      <div className="min-w-0 text-[13px] leading-snug">
        <b>{title}</b>{sub && <span className="text-muted-foreground">. {sub}</span>}
      </div>
      {items.length === 1 ? manage : (
        <Popover>
          <PopoverTrigger asChild>{manage}</PopoverTrigger>
          <PopoverContent align="end" className="w-[min(92vw,340px)] p-1.5">
            {items.map((it) => (
              <button key={it.key} type="button" onClick={it.onOpen} className="block w-full rounded-md px-2.5 py-2 text-left hover:bg-card" data-testid={`manage-item-${it.key}`}>
                <div className="break-words text-[13px] font-semibold">{it.name}</div>
                <div className="text-[12px] tabular-nums text-muted-foreground">{it.sub}</div>
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
