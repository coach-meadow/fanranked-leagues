/**
 * /leagues/draft/:id dispatcher (dynasty build plan 2.7c): every draft runs
 * on the app shell. Fun kinds get the Mock Draft Machine room in live mode
 *; dynasty drafts and every auction use the fun draft room. Oct 31 2026: a full-season league's startup
 * and rookie drafts use the Mock Draft Machine room too (seasonDraftInLiveRoom), offline ones included since Dec 15 2026;
 * auctions, supplemental and reserve drafts keep the classic room. Nov 2 2026 (draft room overhaul #14): the classic room is retired for snake
 * drafts; ?room=classic opens it only for a site admin (classicRoomFor).
 * The old shadcn dynasty room is gone.
 */
import { useRef, useState } from "react";
import { Link, Redirect, useLocation, useParams, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useLeagueViewAsSeed } from "@/hooks/use-league-view-as-seed";
import { lazyPart, PartSkeleton } from "./fun/lazyPart";
import { LeagueWayOut } from "./LeagueWayOut";
import { Shell, TitleBar, BigButton } from "./fun/AppShell";
import { useAuth } from "@/hooks/use-auth";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { errMsg, errStatus } from "@/lib/errMsg";
import { useIsMobile } from "@/hooks/use-mobile";
import { RoomClosedScreen, roomClosedFrom, type RoomClosedInfo } from "./fun/RoomClosed";
import { clockOffset } from "./fun/draftTab";
import { draftRoomPathFor, isFootballKind, leaguePathFor } from "@shared/hosted/funRules";
import { draftRoomKind } from "@shared/hosted/draftMath";
import { getQueryFn } from "@/lib/queryClient";

/** The admin check, null when signed out (the same query the view-as seed reads, use-league-view-as-seed.ts). */
const adminCheckQueryFn = getQueryFn<{ isAdmin: boolean } | null>({ on401: "returnNull" });

// Speed build: each room loads by draft type. The fun room (dynasty drafts and auctions) and the live
// Mock Draft Machine room (the fun kinds, with the mock engine, odds and trade table behind it) used to ship together
// in this page's chunk for every draft; now a draft loads only its own room, behind a page-sized placeholder.
const FunDraftRoom = lazyPart(() => import("./fun/FunDraftRoom"), "default", "page");
const LiveMockDraft = lazyPart(() => import("./fun/LiveMockDraft"), "default", "page");

type MyLeague = { id: string; number?: string | number | null; kind?: string | null; status?: { draftId?: string | null } | null };

/** The league behind a draft, from the member's league list (its latest draft id). Pure. */
export function leagueForDraft(draftId: string, leagues: MyLeague[] | null | undefined): MyLeague | null {
  return (leagues ?? []).find((x) => x.status?.draftId === draftId) ?? null;
}

/** The closed room's way back (WP10 10.11): a dynasty league's League tab (its draft lives there), every other
 *  kind's Draft tab, else the leagues home. Pure. */
export function leagueHrefForDraft(draftId: string, leagues: MyLeague[] | null | undefined): string {
  const l = leagueForDraft(draftId, leagues);
  if (!l) return "/leagues";
  const tab = !l.kind || l.kind === "dynasty" ? "league" : "draft";
  return `${leaguePathFor(l)}?tab=${tab}`;
}

/** ?room=classic: the link asks for the classic room (FunDraftRoom), whatever room the draft would use. Pure. */
export function classicRoomAsked(search: string): boolean {
  try { return new URLSearchParams(search).get("room") === "classic"; } catch { return false; }
}

/**
 * Whether a full-season snake draft opens in the classic room (draft room overhaul #14, Nov 2 2026): the classic room is
 * retired for these drafts, so only a site admin's ?room=classic still opens it (a way back if the live room ever fails
 * a league). Everyone else gets the live room whatever the link says. Pure.
 */
export function classicRoomFor(search: string, isAdmin: boolean): boolean {
  return isAdmin && classicRoomAsked(search);
}

/** The league a ?viewAs= link names (its UUID, the key the room's draft requests resolve to). */
function leagueParam(): string | null {
  if (typeof window === "undefined") return null;
  try { return new URLSearchParams(window.location.search).get("league"); } catch { return null; }
}

/**
 * Where a draft's room belongs when the page was opened somewhere else, or null when it is on its own path (AD1): a
 * football draft opened on /leagues/draft/:id moves to /football/draft/:id, which is ad-free. Pure.
 */
export function roomRedirectFor(location: string, search: string, kind: string | null | undefined, draftId: string): string | null {
  const path = draftRoomPathFor({ kind }, draftId);
  return location === path ? null : `${path}${search ? `?${search}` : ""}`;
}

export default function DraftRoom() {
  const { id } = useParams<{ id: string }>();
  const [location] = useLocation();
  const search = useSearch();
  // Subscribes this page to the session store, so a sign-in here refetches the draft (lib/authSession.ts).
  useAuth();
  // Google or an email code: the phone shell has no site header, so this dialog is the only way to the email path.
  const [signInOpen, setSignInOpen] = useState(false);
  // Admin draft room: the admin directory links here with ?viewAs=commissioner&league=<uuid> (view-as
  // on for that league before the first draft request) or ?viewAs=off (a plain spectator). Seeded during render,
  // announced after mount, the same way the league page does it. Admins only: the probe waits for the check.
  const viewAsReady = useLeagueViewAsSeed(leagueParam() ?? `draft:${id}`);
  const probe = useQuery<{ league?: { kind: string | null } | null; auction?: unknown | null; draft?: { mode?: string | null; type?: string | null } | null }>({ queryKey: [`/api/hosted/drafts/${id}`], enabled: viewAsReady });
  // Sep 27 2026: a fun-kind room opens one hour before the draft (423 draft_room_closed until then).
  // A refetch clears the error while it runs (no data yet), so hold the last closed answer through the
  // re-probe: the screen stays up and its timers are not restarted.
  const held = useRef<RoomClosedInfo | null>(null);
  const fresh = probe.error ? roomClosedFrom(probe.error) : null;
  if (fresh) held.current = fresh;
  else if (probe.data || probe.error) held.current = null;
  const closed = fresh ?? (!probe.data && !probe.error ? held.current : null);
  // A 404 (a cancelled or replaced draft) asks too, so its page can offer the way back to the league (DRAFT-14).
  const gone = errStatus(probe.error) === 404;
  const mine = useQuery<{ leagues: MyLeague[] }>({ queryKey: ["/api/hosted/leagues?sport=all"], enabled: !!closed || gone });
  // The countdown runs on the server clock: the 423's nowMs when it has one, else the league meta's draft.nowMs
  // (keyed by the league id, apart from the league page's own cache, so that page never reads this copy).
  const league = closed ? leagueForDraft(id!, mine.data?.leagues) : null;
  const meta = useQuery<{ draft?: { nowMs?: number | null } | null }>({ queryKey: [`/api/hosted/leagues/${league?.id}/fun`], enabled: !!league && closed?.serverNowMs == null });
  const offsetMs = closed?.serverNowMs != null ? clockOffset(closed.serverNowMs, probe.errorUpdatedAt) : clockOffset(meta.data?.draft?.nowMs, meta.dataUpdatedAt);
  const isMobile = useIsMobile();
  // ?room=classic (draft room overhaul #14): only a site admin's link still opens a snake draft in the classic room.
  const classicAsked = classicRoomAsked(search);
  const admin = useQuery<{ isAdmin: boolean } | null>({ queryKey: ["/api/admin/check"], queryFn: adminCheckQueryFn, enabled: classicAsked, retry: false });
  if (closed) {
    const back = leagueHrefForDraft(id!, mine.data?.leagues);
    return <Shell desktop={!isMobile}><TitleBar title="Draft" backHref={back} right={null} />
      <RoomClosedScreen info={closed} leagueHref={back} offsetMs={offsetMs} onProbe={() => { void probe.refetch(); }} />
    </Shell>;
  }
  if (probe.error) {
    // Sep 27 2026: a signed-out reader used to get a blank white page here. Same words as the league page.
    const status = errStatus(probe.error);
    // The league this draft was in, when the member's list or the link (?league=) says so.
    const listed = gone ? leagueForDraft(id!, mine.data?.leagues) : null;
    const linked = gone ? leagueParam() : null;
    const leagueOfGone = listed ? leagueHrefForDraft(id!, mine.data?.leagues) : linked ? leaguePathFor({ id: linked }) : null;
    return <Shell><TitleBar title="Draft" /><div className="px-4 py-10 text-center text-sm text-muted-foreground">
      {status === 401 ? <div className="flex flex-col items-center gap-3"><span>Sign in to open this draft.</span><BigButton onClick={() => setSignInOpen(true)}>Sign In</BigButton><SignInDialog open={signInOpen} onClose={() => setSignInOpen(false)} /></div>
        : status === 403 ? <><div>You are not a member of this league. Ask the commissioner for an invite link.</div><LeagueWayOut /></>
        : status === 404 ? <><div>That draft is not here. Check the link.</div><LeagueWayOut>{leagueOfGone && <Link href={leagueOfGone} className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-3.5 text-[13.5px] font-semibold text-primary-foreground">Back to the league</Link>}</LeagueWayOut></>
        : errMsg(probe.error)}
    </div></Shell>;
  }
  // DRAFT-14: the page skeleton while the probe runs, not a blank page.
  if (!probe.data) return <div className="min-h-screen bg-background"><PartSkeleton size="page" /></div>;
  const moved = isFootballKind(probe.data.league?.kind) ? roomRedirectFor(location, search, probe.data.league?.kind, id!) : null;
  if (moved) return <Redirect to={moved} replace />;
  const room = draftRoomKind(probe.data.league?.kind, probe.data.draft, !!probe.data.auction);
  if (room === "live") return <LiveMockDraft id={id!} outside={isFootballKind(probe.data.league?.kind)} />;
  if (room === "season_live") {
    // An admin's ?room=classic waits for the admin check, so the page never flashes the live room first.
    if (classicAsked && admin.isLoading) return <div className="min-h-screen bg-background"><PartSkeleton size="page" /></div>;
    if (!classicRoomFor(search, admin.data?.isAdmin === true)) return <LiveMockDraft id={id!} season />;
  }
  return <FunDraftRoom id={id!} />;
}
