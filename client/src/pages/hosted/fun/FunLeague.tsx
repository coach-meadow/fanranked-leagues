/**
 * /leagues/fun/:id — the app-shell league page for fun formats. Routes by
 * league.kind to the season shell, or to a side game's pages (lib/gamePages.ts).
 * Data comes from /api/hosted/leagues/:id/fun/* (server/routes/hostedFun.routes.ts).
 */
import { Fragment, useEffect, useState } from "react";
import { ReigningChampionContext } from "./reigningChampion";
import { useAuth } from "@/hooks/use-auth";
import { gamePages } from "@/lib/gamePages";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { errStatus, errMsg } from "@/lib/errMsg";
import { registerLeagueAlias } from "./leagueKeys";
import { getSampleMode, setSampleMode } from "@/lib/sampleMode";
import { useLocation, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Monitor, Smartphone } from "lucide-react";
import { useLiveRefetch } from "./LeagueStrip";

import { useChatUnread } from "./useChatUnread";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLeagueViewMode, LeagueViewModeContext, type LeagueViewMode } from "@/hooks/use-league-view-mode";
// Speed pass: each league format, and each tab off the home screen, loads from its own chunk; see ./lazyParts.
import { DynastyDesktop, DynastyPhone, MembersList, MembersPanel, RulesBody, WelcomeSheet } from "./lazyParts";
import { useWelcomeParam } from "./useWelcomeParam";
import { LeagueWayOut } from "../LeagueWayOut";
import type { DraftMeta, PollMeta } from "./DraftPanel";
import { JoinPrompt, SignedOutJoin } from "./JoinPrompt";
import { SampleStrip, SampleClockClear, sampleLeagueTitle, sampleLeagueDesc } from "@/lib/siteSamples";
import { TeamSwitcher } from "./TeamSwitcher";
import { SEO } from "@/lib/siteSeo";
import { trackSampleOpen } from "@/lib/analytics";
import { multiTeamProp } from "./multiTeam";
import { aliasLeagueViewAs } from "@/lib/leagueViewAs";
import { useLeagueViewAsSeed } from "@/hooks/use-league-view-as-seed";
import { registerLeaguesSw } from "./pwa";
import { EmptyState, Shell, TitleBar } from "./AppShell";
import { DeskPage } from "./DesktopShell";
import { CardRowsSkeleton } from "./Skeletons";
import { NoAdsContext } from "@/lib/siteAds";
import { DemoLeagueFrame, demoDayOf } from "@/lib/siteDemo";
import { useHostedPhoneLook } from "../phone/useHostedPhoneLook";
import { lazyPart } from "./lazyPart";

/** A postseason One and Done league is gated until the field is set (server/hosted/fun/oadGate.ts). */
export interface OadGate { open: boolean; opensAt: string; firstPitchAt: string; firstPitchKnown: boolean; wildCardDate: string; fieldSetDate: string }

/** Hosted Leagues on Phones: the new phone shell, its own chunk, drawn only behind the hosted phone switch. */
const HostedPhoneLeague = lazyPart(() => import("../phone/HostedPhoneLeague"), "HostedPhoneLeague", "page");

/** The league kinds the season shell draws (Dynasty, Keeper, Redraft, contract and cap leagues): the ones the hosted
 *  phone screens rebuild. Long Ball, One and Done, the Box Pool and the Playoff Draft keep today's phone pages. */
const seasonShellKind = (kind: string | null | undefined) => !kind || kind === "dynasty";

export interface Meta {
  /** A postseason One and Done league is gated until the field is set. */
  gate?: OadGate | null;
  membership?: { maxMembers?: number | null } | null;
  league: { id: string; name: string; kind: string; mode: string; seasonYear: number; state: string; inviteCode: string; visibility: string; game: any; /** The season shell's settings; a demo league's carry settings.demo (server/hosted/demo). */ settings?: unknown };
  /** Sample league: a visitor standing in a seat, nothing writable. */
  viewer?: boolean;
  /** The reigning champion's team, ringed in gold on the league's screens. */
  reigningChampion?: string | null;
  /** `typeName`: the league type by name when it is not the type the league is saved as (a league on contracts: Contract), for the page title. */
  sample?: { today: string | null; nowMs: number | null; slug: string | null; typeName?: string } | null;
  franchises: { id: string; name: string; userId: string | null; logoUrl?: string | null; color?: string | null; pointsCache: string }[];
  myFranchiseId: string | null;
  /** Nov 28 2026: the invite link for a signed-in reader with no team in a public league that takes a new manager now (server joinPathFor); null otherwise. */
  joinPath?: string | null;
  /** Multiple teams per manager: every team the caller runs here. */
  myFranchiseIds?: string[];
  multiTeam?: boolean;
  isCommissioner: boolean;
  poll?: PollMeta | null;
  note?: { body: string; at: string; by: string } | null;
  history?: any[];
  liveNow?: boolean;
  myVote?: number | null;
  draft?: DraftMeta | null;
  /** Long Ball: the rounds the draft form starts at, from the server (L-D1). */
  defaultDraftRounds?: number | null;
  autoPick?: boolean;
  autoPickDays?: { used: number; limit: number } | null;
  coCommissioners?: string[];
  isOwner?: boolean;
  commissionerUserId?: string;
}

export default function FunLeague({ idOverride }: { idOverride?: string; params?: unknown } = {}) {
  const params = useParams<{ id: string }>();
  const id = idOverride ?? params.id;
  const [, navigate] = useLocation();
  // Admin league view-as: ?viewAs= seeds the mode before the first league request, so the
  // meta already carries the header. Admins only: the request waits for the admin check.
  const viewAsReady = useLeagueViewAsSeed(id);
  const { data, error } = useQuery<Meta>({ queryKey: [`/api/hosted/leagues/${id}/fun`], enabled: viewAsReady });
  // Phone users can opt into the desktop layout (viewport meta swap, so the
  // page zooms out and they pan around it).
  // The override is applied here too, not just via the meta, so the pick is
  // deterministic on the very first render instead of waiting for a relayout.
  const viewMode = useLeagueViewMode({ layoutWidth: 1280 });
  const autoMobile = useIsMobile();
  const isMobile = viewMode.mode === "desktop" ? false : autoMobile;
  // Hosted Leagues on Phones: admins only, below 768px, with the hosted switch on (?look=phone). Everyone
  // else gets today's DynastyPhone unchanged. Asked before the league loads, so the answer is in when it lands.
  const hostedLook = useHostedPhoneLook(seasonShellKind(data?.league?.kind));
  const hostedPhone = isMobile && hostedLook.on && seasonShellKind(data?.league?.kind);
  // Subscribes this page to the session store, so a sign-in here refetches the league (lib/authSession.ts).
  useAuth();
  // Google or an email code: the phone shell has no site header, so this dialog is the only way to the email path.
  const [signInOpen, setSignInOpen] = useState(false);
  // The meta is fetched under the URL id (the seven-digit number after the redirect); panels key by the
  // internal id. Register the alias so one invalidation reaches both (hardening plan 0.6).
  if (data?.league?.id) { registerLeagueAlias(data.league.id, id); registerLeagueAlias(data.league.id, (data.league as any).number); aliasLeagueViewAs(id, [data.league.id, (data.league as any).number]); }
  useLiveRefetch(data?.league?.id, data?.liveNow);
  // Readable URLs: once the league loads, show its seven-digit number in the address bar.
  const number = (data?.league as any)?.number as number | null | undefined;
  // A sample keeps its slug URL (/leagues/sample/dynasty), which is also its canonical.
  const sampleSlug = data?.sample?.slug ?? null;
  useEffect(() => { if (sampleSlug && data?.viewer) trackSampleOpen(sampleSlug); }, [sampleSlug, data?.viewer]);
  useEffect(() => { if (number && String(number) !== id && !(sampleSlug && sampleSlug === id)) navigate(`/leagues/fun/${number}${window.location.search}`, { replace: true }); }, [number, id, navigate, sampleSlug]);
  useEffect(() => { registerLeaguesSw(); }, []);
  // Most hosted leagues are the dynasty kind (keeper and redraft too): fetch that chunk beside the league call instead of after it.
  // A full page load already has it from the early loader (per recorded kind); this covers in-app navigation, and skips it
  // when the cached meta already names another kind.
  useEffect(() => { const k = data?.league?.kind; if (!k || k === "dynasty") DynastyPhone.preload().catch(() => { /* retried on render */ }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) {
    // Hardening plan 1.4: a signed-out reader gets a way in; a stranger and a bad link get plain words.
    const status = errStatus(error);
    const body = <div className="px-4 py-10 text-center text-sm text-muted-foreground">
      {status === 401 ? <><SignedOutJoin id={id} onSignIn={() => setSignInOpen(true)} /><SignInDialog open={signInOpen} onClose={() => setSignInOpen(false)} /></>
        : status === 403 ? <><div>You are not a member of this league. Ask the commissioner for an invite link.</div><LeagueWayOut /></>
        : status === 404 ? <><div>That league is not here. Check the link.</div><LeagueWayOut /></>
        : errMsg(error)}
    </div>;
    // The shell that matches the viewport, so the message and the footer are not squeezed into the phone width on desktop.
    return isMobile ? <Shell><TitleBar title="League" />{body}</Shell> : <DeskPage><div className="mx-auto w-full max-w-[1240px] px-6 py-8">{body}</div></DeskPage>;
  }
  // First load: the shell that matches the viewport, no footer yet. The phone shell on a desktop
  // window squeezed the site footer into 448px for a moment before the league painted.
  // An admin with the hosted switch on holds the skeleton until the admin check answers, instead of flashing today's page.
  if (!data || (isMobile && hostedLook.pending && seasonShellKind(data.league?.kind))) return firstLoad(isMobile);
  // Sample league: arm sample mode before anything under this renders, so every
  // child's "today" is the frozen day and every request carries the seat. The first meta call names no
  // seat; the server answers with the team a viewer stands in (server/hosted/leagueViewer.ts viewerSeat, the
  // league's first team), and that seat rides on every request from here.
  // The commissioner reads the frozen day too, with no seat on the URL and writes left on.
  if (data.sample && (data.viewer || data.isCommissioner)) {
    const mode = getSampleMode();
    if (!mode || !mode.ids.includes(data.league.id)) {
      const ids = [id, data.league.id, String((data.league as any).number ?? "")].filter(Boolean);
      const as = data.viewer ? data.myFranchiseId ?? null : null;
      setSampleMode({ ids, as, today: data.sample.today, nowMs: data.sample.nowMs, ...(data.viewer ? {} : { commissioner: true }) });
    }
  }
  // A real league never runs on a sample's clock, however the page was reached (a full page load skips the clear on leave).
  // A demo league runs on its own day instead (DemoLeagueFrame sets it from the league's demo status).
  const demoDay = demoDayOf(data.league);
  if (!data.sample && !demoDay && getSampleMode()) setSampleMode(null);
  // Before the field is set, a postseason One and Done league shows the countdown page; the commissioner can still open the league with ?preview=1.
  const preview = new URLSearchParams(window.location.search).get("preview") === "1";
  const Gate = gamePages(data.league.kind)?.Gate;
  const view = Gate && data.gate && !data.gate.open && !(preview && data.isCommissioner)
    ? <Gate key={data.league.id} meta={data} compact={isMobile} />
    : leagueView(data, isMobile, hostedPhone, id);
  if (!view) return <Shell><TitleBar title={data.league.name} /><EmptyState title="This League Format Is Not Available" line="Open the leagues page and pick another league." /><div className="px-4 pb-8"><LeagueWayOut /></div></Shell>;
  // The view/desktop toggle sits under the whole page (below the phone
  // shell's sticky tab bar, so it only shows once you scroll to the end).
  // Sample leagues carry no ads: every slot under this renders nothing.
  return (
    <NoAdsContext.Provider value={!!data.sample}>
      {data.sample?.slug && <SEO title={sampleLeagueTitle(data.league.name, data.league.kind === "dynasty" ? (data.sample.typeName?.toLowerCase() ?? (data.league as any).leagueType ?? "dynasty") : data.league.kind.replace(/_/g, " "))} description={sampleLeagueDesc(data.league.name, `${data.league.kind === "dynasty" ? `${data.sample.typeName?.toLowerCase() ?? (data.league as any).leagueType ?? "dynasty"} league` : data.league.kind.replace(/_/g, " ")}, ${(data as any).franchises?.length ?? ""} teams`)} canonicalUrl={`/leagues/sample/${data.sample.slug}`} />}
      {/* The hosted phone shell draws its own one-row strip at its top (HostedPhoneLeague). */}
      {data.viewer && data.sample && !hostedPhone && <SampleStrip meta={data} urlId={id} desktop={!isMobile} />}
      {!data.viewer && data.sample && <SampleClockClear leagueId={data.league.id} />}
      {!data.viewer && (data.myFranchiseIds?.length ?? 0) > 1 && <TeamSwitcher meta={data} urlId={id} desktop={!isMobile} />}
      <JoinPrompt path={data.joinPath} desktop={!isMobile} />
      {/* Multiple teams per manager: switching teams remounts the page so no screen keeps the other team's state.
          A demo league gets the demo bar above it and runs on the league's day; any other league passes through.
          */}
      <DemoLeagueFrame league={data.league} urlId={id} desktop={!isMobile} fallback={firstLoad(isMobile)}>
        <LeagueViewModeContext.Provider value={viewMode}><ReigningChampionContext.Provider value={data.reigningChampion ?? null}><Fragment key={data.viewer ? "viewer" : data.myFranchiseId ?? "none"}>{view}</Fragment></ReigningChampionContext.Provider></LeagueViewModeContext.Provider>
      </DemoLeagueFrame>
      {/* JOIN-11: the season shell opens its own welcome sheet; every other format's opens here, phone and desktop. */}
      {data.league.kind && data.league.kind !== "dynasty" && <FunWelcome meta={data} />}
      {/* The hosted phone shell has no footer under the league: Switch to Desktop View is in its More sheet's footer. */}
      {viewMode.canToggle && !hostedPhone && <ViewModeToggle mode={viewMode.mode} setMode={viewMode.setMode} desktop={!isMobile} />}
    </NoAdsContext.Provider>
  );
}

/** The league's first-load skeleton in the shell that matches the viewport (a demo league holds it until its day is known). */
function firstLoad(isMobile: boolean) {
  return isMobile
    ? <Shell footer={false}><TitleBar title="League" /><CardRowsSkeleton rows={6} label="Loading the league." /></Shell>
    : <DeskPage footer={false}><div className="mx-auto w-full max-w-[1240px] px-6 py-8"><CardRowsSkeleton pad="px-0" rows={6} rowH={56} label="Loading the league." /></div></DeskPage>;
}

function leagueView(data: Meta, isMobile: boolean, hostedPhone = false, urlId = "") {
  const k = data.league.kind;
  const id = data.league.id;
  const game = gamePages(k);
  if (game) return isMobile ? <game.Phone key={id} meta={data} /> : <game.Desktop key={id} meta={data} />;
  if (!k || k === "dynasty") return isMobile ? (hostedPhone ? <HostedPhoneLeague key={id} meta={data} urlId={urlId} /> : <DynastyPhone key={id} meta={data} />) : <DynastyDesktop key={id} meta={data} />;
  return null;
}

/** ?welcome=1 after a join (JOIN-11): Long Ball, the Box Pool, One and Done and the Playoff Draft open the welcome sheet
 *  once, as the season shell does; closing it drops the flag from the link. */
function FunWelcome({ meta }: { meta: Meta }) {
  const [welcome, closeWelcome] = useWelcomeParam(!!meta.myFranchiseId);
  return welcome ? <WelcomeSheet meta={meta} onClose={closeWelcome} /> : null;
}

/** Phone-only footer: "Switch to desktop view" / "Switch to mobile view". Styled to sit flush under whichever shell is showing. */
function ViewModeToggle({ mode, setMode, desktop }: { mode: LeagueViewMode; setMode: (m: LeagueViewMode) => void; desktop: boolean }) {
  const onDesktop = mode === "desktop";
  return (
    <div className={desktop ? "bg-card" : "bg-background"}>
      <div className={`mx-auto flex w-full flex-col items-center gap-1.5 border-t border-border px-4 pb-8 pt-4 text-[13px] ${desktop ? "max-w-[1240px]" : "max-w-md"}`}>
        <button
          type="button"
          data-testid="button-toggle-view-mode"
          onClick={() => { setMode(onDesktop ? "auto" : "desktop"); window.scrollTo({ top: 0 }); }}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 font-semibold text-foreground can-hover:bg-muted"
        >
          {onDesktop ? <Smartphone className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
          {onDesktop ? "Switch to mobile view" : "Switch to desktop view"}
        </button>
        <p className="text-center text-[11px] text-muted-foreground">
          {onDesktop ? "Pinch to zoom and drag to scroll around the full layout." : "Shows the full desktop layout on your phone. Pinch to zoom."}
        </p>
      </div>
    </div>
  );
}
