/** The league site's app: FanRanked's league pages at the same addresses, and nothing else (client/src/App.tsx). */
import { lazy, Suspense } from "react";
import { HelmetProvider } from "react-helmet-async";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Redirect, Route, Switch, useLocation, useSearch } from "wouter";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { queryClient } from "@/lib/queryClient";
import { SIGNIN_PATH, SIGNUP_PATH } from "@/lib/signupFlow";
import { LEAGUES_LANDING_PATH, MY_LEAGUES_PATH } from "@shared/hosted/leagueLinks";
import { ResetPassword, SignIn } from "./accounts/pages";
import { HEALTH_PATH, LEAGUES_PATH, MEMBERS_PATH, SOURCES_PATH } from "./admin/siteAdmin";
import { Landing, NotFound } from "./pages";
import type { SetupView } from "@shared/hosted/siteSetup";
import { useAuth } from "@/hooks/use-auth";
import { ask } from "./ask";
import { SITE } from "./siteFacts";
import { HAS_RULES_PAGE } from "./siteFrame";
import { ValuesCredit } from "./ValuesCredit";

const Setup = lazy(() => import("./setup/Setup"));
const Sources = lazy(() => import("./setup/Sources"));
const SiteHealthPage = lazy(() => import("./admin/pages").then((m) => ({ default: m.SiteHealthPage })));
const MembersPage = lazy(() => import("./admin/pages").then((m) => ({ default: m.MembersPage })));
const AllLeaguesPage = lazy(() => import("./admin/pages").then((m) => ({ default: m.AllLeaguesPage })));
const LeaguesIndex = lazy(() => import("@/pages/hosted/LeaguesIndex"));
const StartLeaguePage = lazy(() => import("./hosts/StartPages").then((m) => ({ default: m.StartLeaguePage })));
const StartInvite = lazy(() => import("./hosts/StartPages").then((m) => ({ default: m.StartInvite })));
const Marketplace = lazy(() => import("@/pages/hosted/fun/Marketplace"));
const PublicLeague = lazy(() => import("@/pages/hosted/fun/PublicLeague"));
const Rules = lazy(() => import("@/pages/hosted/fun/rules"));
const JoinLeague = lazy(() => import("@/pages/hosted/fun/JoinLeague"));
const ClaimTeam = lazy(() => import("@/pages/hosted/fun/JoinLeague").then((m) => ({ default: m.ClaimLanding })));
const HandoffLeague = lazy(() => import("@/pages/hosted/fun/HandoffLeague"));
const CoManageInvite = lazy(() => import("@/pages/hosted/fun/TeamManagers").then((m) => ({ default: m.CoManageInvite })));
const League = lazy(() => import("@/pages/hosted/fun/FunLeague"));
const DraftRoom = lazy(() => import("@/pages/hosted/DraftRoom"));
const DraftTvBoard = lazy(() => import("@/pages/hosted/DraftTvBoard"));

/** /leagues/l/:id, the address in old emails and shared links. */
function OldLeagueLink({ id }: { id: string }) {
  const search = useSearch();
  return <Redirect to={`/leagues/fun/${id}${search ? `?${search}` : ""}`} replace />;
}

/** Until setup is done, the front door takes whoever is setting the site up there. Members go to their leagues. */
function Home() {
  const { user, isLoading } = useAuth();
  const setup = useQuery({ queryKey: ["/api/setup", user?.id ?? null], queryFn: () => ask<SetupView>("GET", "/api/setup"), enabled: SITE.setup && !isLoading });
  if (SITE.setup && setup.isPending) return <Loading />;
  const theirs = setup.data && !setup.data.finished && (!setup.data.owned || setup.data.you === "admin");
  return <Redirect to={theirs ? "/setup" : MY_LEAGUES_PATH} replace />;
}

/** Not where setup happens: it shows no player values, and is there before the site can say whose they are. */
function Credit() {
  const [location] = useLocation();
  return SITE.setup && (location === "/" || location.startsWith("/setup")) ? null : <ValuesCredit />;
}

const Loading = () => <div className="container mx-auto max-w-3xl px-4 py-10" aria-busy="true"><Skeleton className="h-8 w-2/3" /><Skeleton className="mt-5 h-40 w-full" /></div>;

function Pages() {
  const [location] = useLocation();
  return (
    <ErrorBoundary resetKey={location}>
      <Suspense fallback={<Loading />}>
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/setup" component={Setup} />
          <Route path={SOURCES_PATH} component={Sources} />
          <Route path={MY_LEAGUES_PATH} component={LeaguesIndex} />
          <Route path={LEAGUES_LANDING_PATH} component={Landing} />
          <Route path="/leagues/new" component={StartLeaguePage} />
          <Route path="/leagues/start/:token" component={StartInvite} />
          <Route path="/leagues/market" component={Marketplace} />
          <Route path="/leagues/public/:id" component={PublicLeague} />
          {HAS_RULES_PAGE && <Route path="/leagues/rules/:kind?" component={Rules} />}
          <Route path="/leagues/join/:token" component={JoinLeague} />
          <Route path="/leagues/claim/:token" component={ClaimTeam} />
          <Route path="/leagues/handoff/:token" component={HandoffLeague} />
          <Route path="/leagues/co-manage/:code" component={CoManageInvite} />
          <Route path="/leagues/fun/:id" component={League} />
          <Route path="/leagues/l/:id">{(p) => <OldLeagueLink id={p.id} />}</Route>
          <Route path="/leagues/draft/:id" component={DraftRoom} />
          <Route path="/draft-tv/:id" component={DraftTvBoard} />
          <Route path={SIGNIN_PATH} component={SignIn} />
          <Route path={SIGNUP_PATH} component={SignIn} />
          <Route path={HEALTH_PATH} component={SiteHealthPage} />
          <Route path={LEAGUES_PATH} component={AllLeaguesPage} />
          <Route path={MEMBERS_PATH} component={MembersPage} />
          <Route path="/reset/:token" component={ResetPassword} />
          <Route component={NotFound} />
        </Switch>
      </Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <HelmetProvider>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <Toaster />
            <Pages />
            <Credit />
          </TooltipProvider>
        </QueryClientProvider>
      </HelmetProvider>
    </ErrorBoundary>
  );
}
