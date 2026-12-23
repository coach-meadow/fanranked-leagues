import { siteName } from "../../../league-site/identity";
/**
 * /leagues/join/:token: the invitee side of shared league access
 *.
 *
 * Reads GET /api/invites/:token (public preview; viewer flags when signed
 * in), then:
 *   signed out      "Sign in to join" opens the house SignInDialog. Google
 *                   OAuth returns to window.location.href (use-auth.ts), i.e.
 *                   THIS url, and the email code verifies in place, so the
 *                   round-trip needs no ?next= plumbing: the page simply
 *                   refetches the preview once the user resolves.
 *   owner / member  "Open league" (nothing to join).
 *   else            pick a team from the preview's roster list (claimed ones
 *                   disabled) or "That's not my team", then ONE call to
 *                   POST /api/invites/:token/join { teamId } and on to
 *                   /leagues/:id. Pinned invites skip the pick.
 *
 * Both hubs share this page: the league's sport comes from the preview and
 * stamps the theme (useSportTheme + SportDef.themeClass), the wordmark links
 * to that sport's home. No site header: like the war room, this is a focused
 * signed-in-flow surface, and the header's menus are URL-derived (baseball).
 * No ads.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useParams } from "wouter";
import { AlertTriangle, ArrowRight, Check, Loader2, LogIn, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SEO } from "@/lib/siteSeo";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { TeamClaimList, type ClaimableTeam, type TeamChoice } from "@/components/leagues/join/TeamClaimList";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { useSportTheme } from "@/hooks/use-sport-theme";
import { invalidateLeagues } from "@/hooks/queries/leagues";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { SPORTS, type Sport } from "@shared/constants/sports";
import type { InvitePreview, InviteRole, LeagueRole } from "@shared/schema";

/** GET /api/invites/:token wire shape: the preview + roster + viewer flags. */
export interface InvitePreviewResponse extends InvitePreview {
  teams: ClaimableTeam[];
  alreadyMember?: boolean;
  alreadyOwner?: boolean;
  alreadySyncs?: boolean;
  myTeamId?: string | null;
}

interface JoinResponse {
  leagueId: string;
  role: LeagueRole;
  teamId?: string | null;
  alreadySyncs?: boolean;
  alreadyMember?: boolean;
  alreadyOwner?: boolean;
}

type Unavailable = Exclude<InvitePreview["unavailable"], null>;

const PROVIDER_LABEL: Record<string, string> = {
  yahoo: "Yahoo",
  espn: "ESPN",
  fantrax: "Fantrax",
  cbs: "CBS Sports",
  rtsports: "RealTime Sports",
  sleeper: "Sleeper",
  mfl: "MFL",
  fleaflicker: "Fleaflicker",
  nfc: "NFC",
  ottoneu: "Ottoneu",
};

const ROLE_LABEL: Record<InviteRole, string> = {
  member: "a member",
  co_commissioner: "a co-commissioner",
};

const UNAVAILABLE_COPY: Record<Unavailable, string> = {
  expired: "This invite has expired.",
  revoked: "This invite was revoked.",
  used_up: "This invite has been used up.",
  not_found: "This invite link is not valid.",
};

export const invitePreviewUrl = (token: string) => `/api/invites/${encodeURIComponent(token)}`;
export const inviteJoinUrl = (token: string) => `${invitePreviewUrl(token)}/join`;

/** Map a 410 body ("This invite is expired" etc.) back to the preview's enum. */
function unavailableFromMessage(msg: string): Unavailable {
  const m = msg.toLowerCase();
  if (m.includes("revoked")) return "revoked";
  if (m.includes("used up")) return "used_up";
  if (m.includes("expired")) return "expired";
  return "not_found";
}

const isSport = (s: string): s is Sport => s in SPORTS;

// ─── Page ────────────────────────────────────────────────────────────────────

export default function LeagueJoin() {
  const { token = "" } = useParams<{ token: string }>();
  const [, setLocation] = useLocation();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const [signInOpen, setSignInOpen] = useState(false);
  const [teamChoice, setTeamChoice] = useState<TeamChoice>(undefined);
  /** Set from a 410 on join so the dead-link card shows even before the refetch lands. */
  const [deadFromJoin, setDeadFromJoin] = useState<Unavailable | null>(null);

  const previewKey = useMemo(() => [invitePreviewUrl(token)] as const, [token]);
  const {
    data: preview,
    isLoading: previewLoading,
    error: previewError,
    refetch,
  } = useQuery<InvitePreviewResponse>({
    queryKey: previewKey,
    // Wait for the session so the first read already carries the bearer token
    // (Google OAuth return exchanges the code first; use-auth.ts).
    enabled: token.length > 0 && !authLoading,
    retry: false,
    // Viewer flags depend on who is signed in; the effect below refetches on
    // identity change, so the cache must not outlive that.
    staleTime: 0,
  });

  // Identity changed after the first read (email code verified in place, or
  // sign-out): re-read so alreadyMember / alreadyOwner / myTeamId are the
  // new person's. The first resolution is left to `enabled` above.
  const userId = user?.id ?? null;
  const seenUserId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (authLoading || !token) return;
    if (seenUserId.current === undefined) {
      seenUserId.current = userId;
      return;
    }
    if (seenUserId.current !== userId) {
      seenUserId.current = userId;
      void queryClient.invalidateQueries({ queryKey: previewKey });
    }
  }, [userId, authLoading, token, previewKey]);

  const sport: Sport = preview && isSport(preview.sport) ? preview.sport : "baseball";
  useSportTheme(sport);
  const sportDef = SPORTS[sport];
  // "/leagues" itself 301s to the hub; link the hub for the invite's sport.
  const hubHref = `${sportDef.routePrefix}/connections`;

  const join = useMutation({
    mutationFn: async (teamId: string | null): Promise<JoinResponse> => {
      const res = await apiRequest("POST", inviteJoinUrl(token), { teamId });
      return res.json();
    },
    onSuccess: (data) => {
      void invalidateLeagues(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["/api/leagues/memberships"] });
      if (!data.alreadyMember && !data.alreadyOwner) {
        toast({ title: `Welcome to ${preview?.leagueName ?? "the league"}` });
      }
      setLocation(`/leagues/${data.leagueId}`);
    },
    onError: (err) => {
      const status = err instanceof ApiError ? err.status : 0;
      const msg = errMsg(err);
      if (status === 409) {
        // Somebody claimed that team between the preview and the join.
        setTeamChoice(undefined);
        void refetch();
        toast({ title: "That team was just claimed", description: "Pick another team, or join without one.", variant: "destructive" });
        return;
      }
      if (status === 410) {
        setDeadFromJoin(unavailableFromMessage(msg));
        void refetch();
        return;
      }
      if (status === 503) {
        toast({ title: "Sharing is not enabled yet", description: "Try again shortly.", variant: "destructive" });
        return;
      }
      if (status === 401) {
        setSignInOpen(true);
        return;
      }
      toast({ title: "Could not join", description: msg, variant: "destructive" });
    },
  });

  // ── Body ──────────────────────────────────────────────────────────────────

  let body: React.ReactNode;
  const errStatus = previewError instanceof ApiError ? previewError.status : previewError ? -1 : 0;

  if (!token || errStatus === 404) {
    body = (
      <StatusCard
        title="This Invite Link Is Not Valid"
        text="Check the link you were sent, or ask your commissioner for a new one. A league ID from Fantrax, Yahoo or ESPN is not an invite: sync that league in SyncMachine instead."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild><Link href={hubHref} data-testid="join-invalid-sync">Sync a League</Link></Button>
            {sportDef.routePrefix === "" && <Button asChild variant="outline"><Link href="/leagues">Go to my leagues</Link></Button>}
          </div>
        }
        testId="join-invalid"
      />
    );
  } else if (errStatus === 503) {
    body = (
      <StatusCard
        title="Sharing Is Not Enabled Yet"
        text="Try again shortly."
        action={<Button variant="outline" onClick={() => void refetch()}>Try Again</Button>}
        testId="join-not-enabled"
      />
    );
  } else if (errStatus !== 0) {
    body = (
      <StatusCard
        title="Could Not Load This Invite"
        text={errMsg(previewError)}
        action={<Button variant="outline" onClick={() => void refetch()}>Try Again</Button>}
        testId="join-error"
      />
    );
  } else if (previewLoading || !preview) {
    body = <LoadingCard />;
  } else if (preview.unavailable || deadFromJoin) {
    const reason = preview.unavailable ?? deadFromJoin ?? "not_found";
    body = (
      <StatusCard
        title={UNAVAILABLE_COPY[reason]}
        text="Ask your commissioner for a new link."
        action={<Button asChild variant="outline"><Link href={hubHref}>Open SyncMachine</Link></Button>}
        testId={`join-unavailable-${reason}`}
      />
    );
  } else {
    body = (
      <PreviewCard
        preview={preview}
        authLoading={authLoading}
        signedIn={isAuthenticated}
        teamChoice={teamChoice}
        onTeamChoice={setTeamChoice}
        joining={join.isPending}
        onJoin={(teamId) => join.mutate(teamId)}
        onSignIn={() => setSignInOpen(true)}
      />
    );
  }

  const title = preview?.leagueName ? `Join ${preview.leagueName}` : "Join a league";

  return (
    <div className={sportDef.themeClass}>
      <SEO title={`${title} | ${siteName()}`} description={`You were invited to a shared fantasy league on ${siteName()}.`} noIndex />
      <div className="min-h-screen bg-background">
        <header className="border-b border-border bg-card">
          <div className="mx-auto flex max-w-lg items-center justify-between px-4 py-3">
            <Link href={sportDef.homePath} className="leading-tight" title={`${siteName()} home`} data-testid="link-join-home">
              <span className="text-[15px] font-extrabold"><span className="text-primary">Fan</span><span className="text-secondary">Ranked</span></span>
              <span className="block text-[10px] font-semibold text-muted-foreground">SyncMachine</span>
            </Link>
            <Badge variant="outline" className="text-[11px]">{sportDef.label}</Badge>
          </div>
        </header>
        <main className="mx-auto w-full max-w-lg px-4 py-6 md:py-10">{body}</main>
      </div>
      <SignInDialog open={signInOpen} onClose={() => setSignInOpen(false)} join />
    </div>
  );
}

// ─── Cards ───────────────────────────────────────────────────────────────────

function LoadingCard() {
  return (
    <Card data-testid="join-loading">
      <CardHeader className="space-y-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-11 w-full" />
      </CardContent>
    </Card>
  );
}

function StatusCard({ title, text, action, testId }: { title: string; text: string; action?: React.ReactNode; testId: string }) {
  return (
    <Card data-testid={testId}>
      <CardContent className="py-10 text-center">
        <AlertTriangle className="mx-auto mb-4 h-10 w-10 text-warning" />
        <h1 className="mb-2 text-xl font-semibold">{title}</h1>
        <p className="mb-5 text-sm text-muted-foreground">{text}</p>
        {action}
      </CardContent>
    </Card>
  );
}

function PreviewCard({
  preview,
  authLoading,
  signedIn,
  teamChoice,
  onTeamChoice,
  joining,
  onJoin,
  onSignIn,
}: {
  preview: InvitePreviewResponse;
  authLoading: boolean;
  signedIn: boolean;
  teamChoice: TeamChoice;
  onTeamChoice: (next: string | null) => void;
  joining: boolean;
  onJoin: (teamId: string | null) => void;
  onSignIn: () => void;
}) {
  const sport: Sport = isSport(preview.sport) ? preview.sport : "baseball";
  const provider = PROVIDER_LABEL[preview.provider] ?? preview.provider;
  const pinned = Boolean(preview.pinnedTeamId);
  const needsPick = !pinned && preview.teams.length > 0;
  const chosen = teamChoice !== undefined;
  const openHref = `/leagues/${preview.leagueId}`;
  const myTeamName = preview.myTeamId ? preview.teams.find((t) => t.teamId === preview.myTeamId)?.teamName ?? null : null;

  let footer: React.ReactNode;
  if (authLoading) {
    footer = <Skeleton className="h-11 w-full" data-testid="join-auth-loading" />;
  } else if (!signedIn) {
    footer = (
      <div className="space-y-2">
        <Button size="lg" className="w-full gap-2" onClick={onSignIn} data-testid="button-join-signin">
          <LogIn className="h-4 w-4" />
          Sign In to Join
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          Free account. You come straight back here after you sign in.
        </p>
      </div>
    );
  } else if (preview.alreadyOwner) {
    footer = (
      <OpenLeague title="This Is Your League" text="You sync this league, so you already have everything the invite gives." href={openHref} testId="join-already-owner" />
    );
  } else if (preview.alreadyMember) {
    footer = (
      <OpenLeague
        title="You're Already in This League"
        text={myTeamName ? `Your team: ${myTeamName}.` : "You can claim your team from the league page."}
        href={openHref}
        testId="join-already-member"
      />
    );
  } else {
    footer = (
      <div className="space-y-4">
        {needsPick && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Which team is yours?</p>
            <TeamClaimList teams={preview.teams} value={teamChoice} onChange={onTeamChoice} disabled={joining} />
          </div>
        )}
        <Button
          size="lg"
          className="w-full gap-2"
          disabled={joining || (needsPick && !chosen)}
          onClick={() => onJoin(pinned ? null : needsPick ? teamChoice ?? null : null)}
          data-testid="button-join-league"
        >
          {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          Join League
        </Button>
        {needsPick && !chosen && (
          <p className="text-center text-xs text-muted-foreground">Pick your team (or "not my team") to continue.</p>
        )}
      </div>
    );
  }

  return (
    <Card data-testid="join-preview">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary">{SPORTS[sport].label}</Badge>
          <span>{provider}</span>
          <span aria-hidden>·</span>
          <span>{preview.seasonYear} season</span>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" />{preview.teamCount} teams</span>
        </div>
        <CardTitle className="text-2xl leading-tight" data-testid="text-join-league-name">{preview.leagueName}</CardTitle>
        <CardDescription>
          You were invited as {ROLE_LABEL[preview.defaultRole] ?? "a member"}.
          {preview.pinnedTeamName ? ` Your team: ${preview.pinnedTeamName}.` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {preview.alreadySyncs && (
          <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground" data-testid="join-already-syncs">
            You already sync this league yourself. Joining the shared league gives you the commissioner's keeper and cap sheet; your own sync stays as it is.
          </p>
        )}
        {footer}
      </CardContent>
    </Card>
  );
}

function OpenLeague({ title, text, href, testId }: { title: string; text: string; href: string; testId: string }) {
  return (
    <div className="space-y-3" data-testid={testId}>
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{text}</p>
      </div>
      <Button asChild size="lg" className="w-full gap-2">
        <Link href={href}>
          Open league
          <ArrowRight className="h-4 w-4" />
        </Link>
      </Button>
    </div>
  );
}
