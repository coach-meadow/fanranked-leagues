import { siteName } from "../../../../league-site/identity";
/**
 * /leagues: My Leagues (LeaguesHome) for anyone in a league, October ones included. Everyone else,
 * visitors and members with no league, goes on to the leagues landing (LEAGUES_LANDING_PATH, LeaguesHost.tsx), which
 * the home page's league links also open. The claim landing (/leagues/claim/:token) is the invite page
 * (fun/JoinLeague).
 */
import { lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { Redirect, useSearch } from "wouter";
import { Header, Footer, LeaguesMenu } from "@/lib/siteFrame";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { SEO } from "@/lib/siteSeo";
import { leaguesPageFor, type LeagueHomeCard } from "@/components/leagues/LeagueHomeRow";
import { LEAGUES_DESC, LEAGUES_LANDING_PATH } from "@shared/hosted/leaguesSeo";
import { LeaguesHome } from "./LeaguesHome";
import { useDiscordLinkResult } from "./fun/useDiscordLinkResult";
import { useHostedPhoneLook } from "./phone/useHostedPhoneLook";

// The phone view (Hosted Leagues on Phones, slice H6), loaded only for an admin with the hosted phone switch on: none of
// its code or styles reach anyone else, and the site's first load carries none of its file names.
const HubPhone = lazy(() => import("./outside/HubPhone").then((m) => ({ default: m.HubPhone })));

export default function LeaguesIndex() {
  const { user, isLoading: authLoading } = useAuth();
  const search = useSearch();
  // The same request as LeaguesHome, so the home renders from the cache. Asked again on every visit: a league
  // joined, created or left since the last one can change which page this is.
  const home = useQuery<{ cards: LeagueHomeCard[]; siteHosted?: unknown[] }>({ queryKey: ["/api/hosted/leagues/home"], enabled: !!user, refetchInterval: 5 * 60_000, refetchOnMount: "always" });
  // A Discord link that could not be read (expired, or opened in another browser) lands here.
  useDiscordLinkResult();
  // Hosted Leagues on Phones (slice H6): an admin with the hosted phone switch on, below 768px, gets the hub's bar and
  // four tabs over My Leagues; everyone else today's page.
  const look = useHostedPhoneLook();
  // An admin's FanRanked-hosted leagues count too: LeaguesHome is where they run them.
  const count = home.data ? home.data.cards.length + (home.data.siteHosted?.length ?? 0) : undefined;
  // An empty list cached before this visit can predate a league joined or created since, so only this visit's answer
  // sends a member to the landing.
  const leagues = count !== undefined && (count > 0 || home.isFetchedAfterMount) ? count : undefined;
  const page = leaguesPageFor({ authLoading, signedIn: !!user, leagues, failed: home.isError });
  // The query string (campaign tags) goes along.
  if (page === "landing") return <Redirect to={search ? `${LEAGUES_LANDING_PATH}?${search}` : LEAGUES_LANDING_PATH} replace />;

  const body = page === "home" ? <LeaguesHome />
    // Until sign-in and the member's leagues arrive it is not known which page they get.
    : <div className="container mx-auto max-w-6xl px-4 py-10" aria-busy="true"><Skeleton className="h-6 w-56" /><Skeleton className="mt-5 h-16 w-full max-w-xl" /><Skeleton className="mt-5 h-24 w-full max-w-xl" /></div>;
  const seo = <SEO title={`My Leagues | ${siteName()}`} description={LEAGUES_DESC} canonicalUrl="/leagues" robots="noindex, follow" />;
  // While the admin check for the switch is in flight: nothing for a moment rather than today's page, then the swap.
  if (look.pending) return <>{seo}<div className="min-h-[100dvh]" aria-busy="true" /></>;
  if (look.on) {
    return (
      <>
        {seo}
        {/* My Leagues itself is not redrawn by the spec: */}
        <Suspense fallback={<div className="min-h-[100dvh]" aria-busy="true" />}><HubPhone plain={<main className="hpo-canvas min-h-[calc(100dvh-100px)] pb-6">{body}</main>} /></Suspense>
      </>
    );
  }
  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* A member's own page, never indexed; crawlers are sent on to the landing (server/index.ts). */}
      <SEO title={`My Leagues | ${siteName()}`} description={LEAGUES_DESC} canonicalUrl="/leagues" robots="noindex, follow" />
      <Header />
      <LeaguesMenu />
      <main className="flex-1">
        {page === "home" ? <LeaguesHome />
          // Until sign-in and the member's leagues arrive it is not known which page they get.
          : <div className="container mx-auto max-w-6xl px-4 py-10" aria-busy="true"><Skeleton className="h-6 w-56" /><Skeleton className="mt-5 h-16 w-full max-w-xl" /><Skeleton className="mt-5 h-24 w-full max-w-xl" /></div>}
      </main>
      <Footer />
    </div>
  );
}
