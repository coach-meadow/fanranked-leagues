/** Starting a league: the league setup for whoever may, and the page an invited person opens. */
import { lazy, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { SITE_NAME } from "@/lib/siteName";
import { SIGNIN_PATH } from "@/lib/signupFlow";
import { MAY_NOT_START } from "@shared/hosted/siteLeagues";
import { SignInForm } from "../accounts/SignInForm";
import { ask } from "../ask";
import { Page } from "../Page";
import { Problem, StepForm } from "../setup/parts";
import { HOSTING_QUERY, useCanStart } from "./canStart";

const LeagueSetup = lazy(() => import("@/pages/hosted/fun/FunCreate"));

export function StartLeaguePage() {
  const { user } = useAuth();
  const { may, isLoading } = useCanStart();
  if (may) return <LeagueSetup />;
  return (
    <Page title="Start a League" noIndex>
      {isLoading ? <Skeleton className="mt-6 h-40 w-full" /> : <>
        <p className="mt-3 text-muted-foreground">{MAY_NOT_START}</p>
        {!user && <Button asChild className="mt-6"><Link href={`${SIGNIN_PATH}?next=${encodeURIComponent("/leagues/new")}`}>Sign in</Link></Button>}
      </>}
    </Page>
  );
}

/** /leagues/start/:token. A new person makes an account here, and the league setup opens. */
export function StartInvite() {
  const { token = "" } = useParams<{ token: string }>();
  const { user, isLoading } = useAuth();
  const cache = useQueryClient();
  const [, navigate] = useLocation();
  const [making, setMaking] = useState(true);
  // A refusal of the accept that runs right after sign-in, shown at once instead of on the next press.
  const [refused, setRefused] = useState<string | null>(null);
  const path = `/api/site/start/${encodeURIComponent(token)}`;
  const link = useQuery({ queryKey: [path], queryFn: () => ask<{ works: boolean }>("GET", path), retry: false });
  const accept = async () => {
    await ask("POST", path);
    await cache.invalidateQueries({ queryKey: HOSTING_QUERY });
    navigate("/leagues/new", { replace: true });
  };
  if (isLoading || link.isLoading) return <Page title="Run a League" noIndex><Skeleton className="mt-6 h-56 max-w-sm" /></Page>;
  if (!link.data?.works) return <Page title="Run a League" noIndex><p className="mt-3 text-muted-foreground">{link.error?.message ?? "This link has been turned off. Ask for a new one."}</p></Page>;
  return (
    <Page title="Run a League" noIndex>
      <p className="mt-3 text-muted-foreground">You are invited to start your own league on {SITE_NAME} and run it as commissioner.</p>
      <Card className="mt-6 max-w-sm"><CardContent className="pt-6">
        {user ? <><p className="break-words text-sm text-muted-foreground">{user.email}</p>{refused && <Problem>{refused}</Problem>}<StepForm go="Start a league" send={() => { setRefused(null); return accept(); }} /></>
          : <SignInForm from={`/leagues/start/${token}`} making={making} onMaking={setMaking} onSignedIn={() => void accept().catch((e) => setRefused(e instanceof Error ? e.message : "Something went wrong. Try again."))} />}
      </CardContent></Card>
    </Page>
  );
}
