/**
 * /leagues/join/:token and /leagues/claim/:token — the invite an invited manager
 * sees. Who is asking, the
 * commissioner's note, the seat this link is for, the dated steps, the rules as
 * tiles, every seat in the room, and one button that never leaves the screen.
 *
 * Phone: one column with the button pinned to the bottom. Desktop: an 880 wide
 * two-column card, the league on the left and a sticky join rail on the right.
 *
 * A join token that is not a hosted invite code falls through to the synced-
 * league sharing page, which shares the /leagues/join URL (PRD bug 1), when it
 * has a synced token's shape; any other unknown code reads as a hosted link that
 * is not valid (ACQ-7). A
 * postseason One and Done invite keeps the countdown page until first pitch;
 * the site pool keeps it after first pitch too, live.
 */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { entriesClosed } from "./poolEntries";
import { invalidateLeague, registerLeagueAlias } from "./leagueKeys";
import { errMsg } from "@/lib/errMsg";
import { gamePages, preloadGames } from "@/lib/gamePages";
import { Link, useLocation, useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { TEAM_NAME_MAX } from "@shared/hosted/names";
import { useIsMobile } from "@/hooks/use-mobile";
import { Footer, HAS_LEAGUE_SYNC, Header } from "@/lib/siteFrame";
import { Shell, TitleBar, BigButton, Avatar, Section, fmtMoney } from "./AppShell";
import { RulesBody } from "./rules";
import { trackPoolJoin, trackInviteOpen, trackSeatClaimed } from "@/lib/analytics";
import { CheckCircle2 } from "lucide-react";
import { addOnRules, kindInfo, isFunKind, isFootballKind } from "@shared/hosted/funRules";
import { SCORING_VALUE_LABEL } from "@shared/hosted/setup";
import { useSignInThen } from "@/hooks/use-sign-in-then";
import { JOIN_AFTER_SIGN_IN, joinPress, joinReturnStep, leaguePathAfterJoin, type JoinPress } from "./joinAfterSignIn";
import { ROOM_WHEN_FULL } from "@shared/hosted/publicRooms";
import { canChooseTeam, hasRealName, inviteSeatLine, inviteTeamList, joinTeamChoice, mustChooseTeam, offersTeamChoice, wrongTeamHint, type PreviousManager } from "@shared/hosted/join";
import { InviteTeamList } from "./InviteTeamList";
import { RoomPage } from "./RoomPage";
import { TrophyIcon } from "./TrophyIcon";
import { CONTEST_JOIN } from "@/lib/siteContest";
import { SITE_NAME } from "@/lib/siteName";
import { SAMPLES_PATH } from "@/lib/siteSamples";
import { isSyncedInviteToken } from "@/lib/inviteToken";
import { JoinCodeForm, JoinCodePopover } from "../JoinCodeForm";
import { InviteRules } from "./InviteRules";
import { JoinDesk } from "./JoinDesk";
import { useHostedPhoneLook } from "../phone/useHostedPhoneLook";
import { joinRuleRows, lineupTile } from "../outside/joinRows";
import { teamInitials } from "./teamInitials";

// The phone view (Hosted Leagues on Phones, slice H6), loaded only for an admin with the hosted phone switch on: none of
// its code or styles reach anyone else, and the site's first load carries none of its file names.
const JoinPhone = lazy(() => import("../outside/JoinPhone").then((m) => ({ default: m.JoinPhone })));
const JoinPhoneState = lazy(() => import("../outside/JoinPhone").then((m) => ({ default: m.JoinPhoneState })));
const JoinInvalidPhone = lazy(() => import("../outside/JoinPhone").then((m) => ({ default: m.JoinInvalidPhone })));
/** The phone view while its code loads: the blank page the switch shows while it decides, not today's page. */
const phoneView = (node: ReactNode) => <Suspense fallback={<div className="min-h-[100dvh]" aria-busy="true" />}>{node}</Suspense>;

const SharingJoin = lazy(() => import("@/pages/LeagueJoin"));

const KIND_LABEL: Record<string, string> = { long_ball: "Long Ball", one_and_done: "One and Done", october_box: "October Box Pool", playoff_draft: "Playoff Draft", fb_playoff_draft: "Football Playoff Draft", dynasty: "Dynasty" };
const KIND_RULE: Record<string, string> = { long_ball: "1 Pt per Foot of HR", one_and_done: "1 Hitter + 1 Pitcher a Day", october_box: "One Player per Box", playoff_draft: "Draft Playoff Players; Points or Roto", dynasty: "Full Dynasty League" };
const SCORING_LABEL: Record<string, string> = SCORING_VALUE_LABEL;

export const fmtDay = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) : "");
export const fmtWhenEt = (iso: string) => `${new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`;
const placeholder = (n: string | null | undefined) => !hasRealName(n);

type Seat = { id: string; name: string; logoUrl: string | null; rosterCount: number; keepers: number; taken: boolean; claimToken?: string; /** An open team's manager on the host the league came from. */ manager?: string | null };
type Step = { key: string; title: string; detail: string; at: string | null };
type Rule = { label: string; value: string; detail: string };
/** The preview's seat answer (shared/hosted/join.ts seatAnswer): whether this link seats a new manager now, and why not. */
type Joinable = { ok: boolean; reason: string | null; message: string | null };

/** The button's state when the server would refuse the seat (JOIN-4): never a live Join button the tap then refuses. */
const REFUSAL_LABEL: Record<string, string> = { full: "League Is Full", draft_under_way: "Draft in Progress", draft_has_run: "The Draft Has Run", entries_closed: "Entries Are Closed", league_closed: "League Is Closed" };

/** /leagues/claim/:token renders the same page pinned to that franchise and claims on the button. */
export function ClaimLanding() { return <JoinLeague claim />; }

export default function JoinLeague({ claim = false }: { claim?: boolean; params?: unknown }) {
  const { token: code = "" } = useParams<{ token: string }>();
  const [, navigate] = useLocation();
  const isMobile = useIsMobile();
  useEffect(() => preloadGames("Gate"), []);
  // Hosted Leagues on Phones (slice H6): an admin with the hosted phone switch on, below 768px, gets the approved phone
  // page, with no anchor ad over its sticky button; everyone else today's page.
  const look = useHostedPhoneLook();
  const { user, isLoading } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [teamName, setTeamName] = useState("");
  const [busy, setBusy] = useState(false);
  const linkTeam = new URLSearchParams(window.location.search).get("team") ?? "";
  const [pick, setPick] = useState(linkTeam);
  const previewKey = claim ? `/api/hosted/claim/${code}` : `/api/hosted/join/${code}${linkTeam ? `?team=${encodeURIComponent(linkTeam)}` : ""}`;
  const { data, error } = useQuery<any>({ queryKey: [previewKey] });
  const openedLeagueId = data?.league?.id ?? null;
  // One press, signed out, lands the visitor in the league. Join or Take <team> opens the sign-in alone (Google, Apple or an
  // email code; the phone shell has no site header, so this is its only way to the email path), a new account skips
  // Pick Your Plan and First Steps, and back here signed in the press finishes by itself (joinAfterSignIn.ts).
  const onReturn = useRef<(press: JoinPress) => void>(() => {});
  const afterSignIn = useSignInThen<JoinPress>(JOIN_AFTER_SIGN_IN, (press) => onReturn.current(press), !!data, true);
  const signInDialog = afterSignIn.dialog;
  useEffect(() => { if (openedLeagueId) trackInviteOpen(claim ? "claim" : "join", String(openedLeagueId)); }, [openedLeagueId, claim]);

  if (error) {
    // Only a synced-league token goes to the sharing page; a mistyped or stale hosted code stays here (ACQ-7).
    if (HAS_LEAGUE_SYNC && !claim && (error as any)?.status === 404 && isSyncedInviteToken(code)) return <Suspense fallback={null}><SharingJoin /></Suspense>;
    if (look.on) return phoneView(<JoinInvalidPhone />);
    return (
      <Shell desktop={!isMobile}>
        <TitleBar title="Invitation" right={null} />
        <div className="px-4 py-10 text-center text-sm text-muted-foreground">
          <div className="font-display text-[24px] text-foreground">That Link Is Not Valid</div>
          <div className="mt-1">Links stop working when the commissioner makes a new one. Ask them for a fresh link.</div>
          <div className="mx-auto mt-4 max-w-[360px] text-left"><JoinCodeForm testId="invalid-join" /></div>
          <Link href="/leagues" className="mt-4 inline-block text-[13px] font-bold text-primary">Go to Leagues</Link>
        </div>
      </Shell>
    );
  }
  if (!data) return look.on ? phoneView(<JoinPhoneState />) : look.pending ? <div className="min-h-[100dvh]" aria-busy="true" /> : <Shell desktop={!isMobile}><TitleBar title="Invitation" right={null} /></Shell>;

  const { league, members, claimed, cap, openJoin, mine, commissioner, note, draft, dues, pinnedTeam, pinnedProblem, steps, rules } = data;
  const openTeams: Seat[] = data.openTeams ?? [];
  const pinned: Seat | null = pinnedTeam && !pinnedProblem ? pinnedTeam : null;
  // Open teams that already hold players (a league brought over from another host) are each somebody's roster, so
  // none is chosen for the joiner and the button waits for a choice (shared/hosted/join.ts mustChooseTeam; the server
  // refuses the same join). A fresh league's empty teams are all alike: the first is taken, as before.
  const chooseFirst = !pinned && !!data.draftKind && mustChooseTeam(openTeams);
  const chosenId = pinned?.id ?? joinTeamChoice(openTeams, pick);
  const chosen: Seat | null = pinned ?? openTeams.find((t) => t.id === chosenId) ?? null;
  const owesTeam = chooseFirst && !chosen;
  // Only ask which team when the open seats differ: a named team or one with a roster. Blank
  // seats in a fresh draft league are all the same, so the first one is taken for you and you just name it.
  const seatChoice = offersTeamChoice(openTeams);
  const full = claimed >= cap;
  // Why this link seats nobody now, by the server's own rule, or entries that locked while the page sat open.
  const joinable: Joinable = data.joinable ?? { ok: true, reason: null, message: null };
  const refusal: string | null = !joinable.ok ? joinable.reason : entriesClosed(data.entries) ? "entries_closed" : null;
  // The list of every team in place of the dropdown and Who's In. Its open
  // rows are choosable only where the invite link may seat this reader on one (canChooseTeam): never in a league that
  // fills by claim link (#4464), on a claim link or a link pinned to a team, or once the link seats nobody.
  const choosing = !!data.draftKind && !data.room && canChooseTeam({ claim, openJoin: !!openJoin, mine: !!mine, pinned: !!pinned, refused: !!refusal || full, openTeams });
  const seatsLeft = Math.max(0, cap - claimed);
  const isDyn = league.kind === "dynasty";
  const signedOut = !user && !isLoading;
  const needsName = !league.sitePool && !pinned && (!data.draftKind || openTeams.length === 0 || (chosen && placeholder(chosen.name)));
  const canJoin = !mine && !refusal && (pinned || (openJoin && !pinnedProblem) || (openJoin && pinnedProblem && openTeams.length > 0)) && !full;
  // The team the list marks as the reader's: the link's team, else the one chosen while the link can seat them.
  const listChosen = pinned?.id ?? (!mine && canJoin && chosen && (!signedOut || seatChoice) ? chosen.id : null);
  const list = data.draftKind && !data.room ? inviteTeamList(members, { choosing, chosenId: listChosen }) : null;
  const previousOf = (id: string): PreviousManager | null => members.find((m: any) => m.id === id)?.previousManager ?? null;
  // A season league's desktop page draws in the league's navy frame; every other format keeps its own look.
  const desk = !isMobile && isDyn && !!list;
  const leaguePage = league.path ?? `/leagues/fun/${league.number ?? league.id}`;

  /** `press`: the one made before signing in, with the team and name chosen then; otherwise what is on the page now. */
  const join = async (press?: JoinPress) => {
    const name = press ? press.teamName : teamName.trim();
    const franchiseId = press ? press.franchiseId : chosenId || null;
    setBusy(true);
    try {
      const res = claim
        ? await apiRequest("POST", `/api/hosted/claim/${code}`, name ? { teamName: name } : {})
        : await apiRequest("POST", `/api/hosted/join/${code}`, { teamName: name, franchiseId: franchiseId || undefined });
      const out = await res.json();
      qc.invalidateQueries({ queryKey: ["/api/hosted/leagues"] });
      // A reader who came from the league page's Join This League prompt holds that page's read-only copy: refetch it
      // with the new seat, under the league's id and its number (the page's own key), so the prompt does not linger.
      if (out.leagueId) { registerLeagueAlias(String(out.leagueId), out.leagueNumber); void invalidateLeague(qc, String(out.leagueId)); }
      if (!out.already && !claim) trackPoolJoin({ leagueId: String(out.leagueId ?? league.id), leagueKind: String(league.kind ?? ""), mode: String(league.mode ?? ""), leagueName: league.name });
      if (!out.already) trackSeatClaimed(claim ? "claim" : "join", String(out.leagueId ?? league.id));
      toast({ title: out.already ? "You're already in" : "You're in", description: league.name });
      navigate(leaguePathAfterJoin(league, out));
    } catch (e: any) {
      toast({ title: "Could not join", description: errMsg(e), variant: "destructive" });
      // The page reads the league again, so its button says why (the league filled, the draft began). Nothing retries.
      void qc.invalidateQueries({ queryKey: [previewKey] });
    } finally {
      setBusy(false);
    }
  };

  // A postseason One and Done invite lands on the countdown page until first pitch.
  // The site pool keeps it after first pitch, live: late joiners still see the prize and the join button.
  const beforeFirstPitch = !!data.gate && Date.now() < Date.parse(data.gate.firstPitchAt);
  // The invite token is in the path, so it survives either sign-in: Google returns here by way of /welcome, which a
  // join press passes straight through, and the email code verifies in place. The press is acted on once, for this
  // link only; a refusal the page shows by then stays on screen (joinAfterSignIn.ts joinReturnStep).
  const signIn = () => afterSignIn.ask(joinPress(code, claim, chosenId, teamName));
  onReturn.current = (press) => {
    // A press made before a team was chosen, where one must be, finishes nothing: the page asks for the choice.
    const step = joinReturnStep(press, { code, claim, mine: !!mine, canJoin: !!canJoin && (!claim || !!pinned) && !(chooseFirst && !press.franchiseId) });
    if (step === "open") navigate(leaguePage);
    else if (step === "join") void join(press);
  };
  const Gate = gamePages(league.kind)?.Gate;
  if (Gate && data.gate && openJoin && (beforeFirstPitch || league.sitePool)) {
    const meta: any = {
      league: { ...league, inviteCode: code },
      franchises: members.filter((m: any) => m.claimed).map((m: any) => ({ id: m.id, name: m.name, userId: "member", joinedAt: m.joinedAt ?? null, logoUrl: m.logoUrl ?? null, pointsCache: "0" })),
      myFranchiseId: mine ?? null, isCommissioner: false, gate: data.gate, membership: { maxMembers: cap }, entries: data.entries ?? null,
    };
    return (
      <>
        <Gate meta={meta} compact={isMobile} live={!beforeFirstPitch} join={{
          signedIn: !!user, authLoading: isLoading, onLogin: signIn, onJoin: () => void join(), busy, full,
          mine: !!mine, onOpen: () => navigate(leaguePage), teamName, setTeamName,
        }} />
        {signInDialog}
      </>
    );
  }

  // ── Blocks shared by the phone column and the desktop card ────────────────
  const subLine = [isDyn ? league.typeLabel : KIND_LABEL[league.kind] ?? league.kind, data.draftKind ? `${league.teamCount ?? cap} teams` : null, isFootballKind(league.kind) ? `${league.seasonYear}-${String(league.seasonYear + 1).slice(2)} NFL Playoffs` : league.mode === "postseason" ? `October ${league.seasonYear}` : `${league.seasonYear} season`, !isMobile && isDyn && league.scoring ? SCORING_LABEL[league.scoring] : null].filter(Boolean).join(" · ");
  const gpOn = data.grandPrize?.on === true;
  const draftChip = !data.draftKind ? null : draft?.status === "complete" ? "Draft Complete" : draft?.status === "active" ? "Draft in Progress" : draft?.startFailed ? "Draft Needs a New Time" : draft?.at ? `Drafts ${fmtWhenEt(draft.at)}` : "Draft Not Scheduled";
  const hero = (
    <div className={isMobile ? "px-4 pb-3 pt-1" : "flex items-start gap-4 px-6 pb-4 pt-5"}>
      {!isMobile && <Avatar text={teamInitials(league.name)} src={league.logoUrl} size={72} title={league.name} />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground"><Avatar text={teamInitials(commissioner.name)} src={commissioner.logoUrl} size={28} /><span><b className="text-foreground">{commissioner.name}</b> invited you to</span></div>
        <div className={`mt-2 flex items-center gap-3 ${isMobile ? "" : "mt-1"}`}>
          {isMobile && <Avatar text={teamInitials(league.name)} src={league.logoUrl} size={56} title={league.name} />}
          <div className="min-w-0">
            <div className={`font-display leading-[0.95] ${isMobile ? "text-[34px]" : "text-[44px]"}`}>{league.name}</div>
            <div className="mt-1 text-[13px] text-muted-foreground">{subLine}</div>
            {/* The Grand Prize line: plain text, sent only to whom it shows (admins until launch). */}
            {gpOn && <Link href={CONTEST_JOIN.path} className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-amber-800 no-underline hover:underline dark:text-amber-300" data-testid="join-grand-prize"><TrophyIcon size={13} />{data.grandPrize.line}</Link>}
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <Chip tone="green">{dues ? `${fmtMoney(dues.amount)} Dues${dues.held ? ` · ${dues.held}` : ""}` : "Free to Play"}</Chip>
          {draftChip && <Chip tone="navy">{draftChip}</Chip>}
          {data.draftKind && <Chip tone={full ? "gray" : seatsLeft <= 3 ? "amber" : "gray"}>{full ? "League Is Full" : `${seatsLeft} Team${seatsLeft === 1 ? "" : "s"} Open`}</Chip>}
        </div>
        {/* LIFE-9: a scheduled start that failed waits on the commissioner; a league with dated steps says it there. */}
        {draft?.startFailed && !steps?.length && <div className="mt-2 text-[12px] text-muted-foreground" data-testid="join-draft-failed">Draft needs a new time from the commissioner.</div>}
      </div>
    </div>
  );
  const noteBlock = note?.body ? (
    <div className={isMobile ? "px-4 pb-3" : "px-6 pb-4"}>
      <div className="rounded-r-lg border-l-[3px] border-secondary bg-card px-3 py-2 text-[13px]">"{note.body}"<div className="mt-1 text-[12px] text-muted-foreground">{note.byName ?? commissioner.name}, commissioner{note.at ? ` · ${fmtDay(note.at)}` : ""}</div></div>
    </div>
  ) : null;
  // The team the reader would take, with whose it was on the old host and its roster.
  const teamCard = (t: Seat) => desk ? (
    <div className="flex items-center gap-3.5" data-testid="join-your-team">
      <Avatar text={teamInitials(t.name)} src={t.logoUrl} size={52} />
      <div className="min-w-0"><b className="block font-display text-[28px] font-normal leading-none text-secondary dark:text-foreground [overflow-wrap:anywhere]">{t.name}</b><div className="mt-1 text-[12px] text-muted-foreground">{inviteSeatLine({ previousManager: previousOf(t.id), rosterCount: t.rosterCount, keepers: t.keepers })}</div></div>
    </div>
  ) : (
    <div className="flex items-center gap-2.5" data-testid="join-your-team">
      <Avatar text={teamInitials(t.name)} src={t.logoUrl} size={44} muted />
      <div className="min-w-0"><b className="[overflow-wrap:anywhere]">{t.name}</b><div className="text-[12px] text-muted-foreground">{inviteSeatLine({ previousManager: previousOf(t.id), rosterCount: t.rosterCount, keepers: t.keepers })}</div></div>
    </div>
  );
  const keepLine = (t: Seat) => `You keep the name${t.rosterCount > 0 ? " and the roster" : ""}. Rename any time from Settings.`;
  const seatBlock = (
    <div className="grid gap-2 text-[13px]">
      {mine ? (
        <>
          <div>You are in as <b>{members.find((m: any) => m.id === mine)?.name ?? "your team"}</b>.</div>
          {/* A wrong pick from the list of open teams: how to change it (not for the commissioner's own team). */}
          {data.draftKind && !members.find((m: any) => m.id === mine)?.isCommissioner && <div className="text-[12px] text-muted-foreground" data-testid="join-wrong-team">{wrongTeamHint({ openJoin: !!openJoin && !refusal, otherOpenTeams: openTeams.length, commissioner: commissioner.firstName })}</div>}
        </>
      ) : pinnedProblem === "taken" ? (
        <div className="text-destructive">{pinnedTeam?.name ?? "That team"} already has a manager.{choosing ? " Pick another open team." : ` Ask ${commissioner.firstName} for a different link.`}</div>
      ) : pinnedProblem === "unknown" ? (
        <div className="text-destructive">The team in your link is not in this league any more.{choosing ? " Pick another open team." : ""}</div>
      ) : pinned ? teamCard(pinned) : null}
      {!mine && ((!pinned && !openJoin) || refusal === "claim_only") && <div className="text-muted-foreground">This league fills by personal link. Ask {commissioner.firstName} for yours.</div>}
      {/* Choosing from the list: the team chosen, or the ask to choose one (the phone shows the list itself instead). */}
      {choosing && !isMobile && (chosen ? <>{teamCard(chosen)}<div className="text-[12px] text-muted-foreground">{keepLine(chosen)} Not yours? Choose another team from the list.</div></> : <div className="text-muted-foreground" data-testid="join-choose-team">Choose your team from the list.</div>)}
      {!mine && !choosing && (pinned || openJoin) && chosen && !placeholder(chosen.name) && !pinned && <div className="text-[12px] text-muted-foreground">You keep the name {chosen.name}. Rename any time from Settings.</div>}
      {pinned && !refusal && <div className="text-[12px] text-muted-foreground">{keepLine(pinned)}</div>}
      {!mine && (pinned || openJoin) && league.sitePool && <div className="text-[12px] text-muted-foreground">You play as your {SITE_NAME} username, with your profile picture.</div>}
      {!mine && (pinned || openJoin) && needsName && !signedOut && (
        <>
          <label className="text-[11px] font-bold text-muted-foreground" htmlFor="join-name">Your Team Name</label>
          <input id="join-name" value={teamName} maxLength={TEAM_NAME_MAX} onChange={(e) => setTeamName(e.target.value)} placeholder="Team name" className="h-10 rounded-lg border border-border bg-background px-3 text-sm" />
        </>
      )}
    </div>
  );
  const stateLabel = full ? REFUSAL_LABEL.full : refusal ? REFUSAL_LABEL[refusal] ?? null : null;
  // The one action, as words and a press, so the phone page and today's page draw the same button.
  const cta: { label: string; run?: () => void; off?: boolean } | null = mine ? { label: "Open League", run: () => navigate(leaguePage) }
    : stateLabel ? { label: stateLabel, off: true }
    : !canJoin ? null
    : owesTeam ? { label: "Choose Your Team", off: true }
    : signedOut ? { label: "Sign In to Join", run: signIn }
    : { label: busy ? "Joining" : pinned ? `Take ${pinned.name}` : chosen && !placeholder(chosen.name) ? `Join as ${chosen.name}` : "Join League", run: () => void join(), off: busy };
  const button = cta ? <BigButton onClick={cta.run} disabled={cta.off}>{cta.label}</BigButton> : null;
  const refusalFine: Record<string, string> = {
    draft_under_way: `Ask ${commissioner.firstName} to pause the draft to add a team.`,
    draft_has_run: `Ask ${commissioner.firstName} for a claim link if a team is still open.`,
    entries_closed: joinable.message ?? "Entries are closed.",
    league_closed: "This league's season is over.",
  };
  const fine = mine ? null : full ? `Ask ${commissioner.firstName} for a seat if one opens.` : refusal && refusalFine[refusal] ? refusalFine[refusal] : !canJoin ? null : owesTeam ? (isMobile ? "Choose your team above, then join." : null) : league.sitePool ? "Free. Takes a minute. Today's games are still open to pick." : isMobile && choosing && chosen ? `You take ${chosen.name}, name and roster kept.` : signedOut ? "Free. Takes a minute. You land on your team." : pinned ? "The link is for this seat only." : "You can rename from Settings.";
  const stepsBlock = steps?.length ? (
    <ol className="grid">
      {steps.map((s: Step, i: number) => (
        <li key={s.key} className="relative grid grid-cols-[26px_1fr] gap-2.5 py-1.5">
          {i < steps.length - 1 && <span className="absolute bottom-[-6px] left-[10px] top-[28px] w-[2px] bg-border" aria-hidden />}
          <span className={`z-[1] flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 text-[11px] font-extrabold ${i === 0 ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground"}`}>{i + 1}</span>
          <div><div className="text-[13px] font-bold">{s.title}</div><div className="text-[12px] text-muted-foreground">{s.detail}</div></div>
        </li>
      ))}
    </ol>
  ) : null;
  const tiles: Rule[] = isDyn || rules?.length ? rules ?? [] : [
    { label: "Scoring", value: addOnRules(league.kind)?.scoringTile?.(league.game) ?? KIND_RULE[league.kind] ?? "", detail: "" },
    { label: "Format", value: kindInfo(league.kind)?.draftKind ? "Snake Draft" : league.kind === "october_box" ? "One Pick per Box" : "Daily Picks", detail: "" },
    { label: "Entry", value: dues ? fmtMoney(dues.amount) : "Free", detail: dues?.note ?? "" },
  ];
  const tilesBlock = (
    <div className={`grid gap-2 ${isMobile ? "grid-cols-2" : "grid-cols-3"}`}>
      {tiles.map((t) => (
        <div key={t.label} className={`rounded-lg border border-border px-2.5 py-2 ${t.label === "Keepers per Team" ? "col-span-full" : ""}`}>
          <div className="text-[11px] text-muted-foreground">{t.label}</div>
          <div className="mt-0.5 text-[13px] font-bold leading-tight">{t.value}</div>
          {t.detail && <div className="mt-0.5 text-[12px] text-muted-foreground">{t.detail}</div>}
        </div>
      ))}
    </div>
  );
  // A league's rules as League Setup draws them, the tiles only for the fun kinds.
  const rulesBlock = data.ruleSections?.length ? <InviteRules sections={data.ruleSections} /> : tilesBlock;
  const seatsIn = members.filter((m: any) => m.claimed);
  const showOpen = data.draftKind && cap <= 60;
  const roomBlock = (
    <div className={`grid gap-2 ${isMobile ? "grid-cols-4" : "grid-cols-6"}`}>
      {seatsIn.slice(0, showOpen ? 60 : 24).map((m: any) => {
        const you = m.isMine;
        return (
          <div key={m.id} className={`flex min-h-[74px] flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center ${you ? "border-2 border-primary bg-primary/5" : "border-border"}`}>
            <Avatar text={teamInitials(m.name)} src={m.logoUrl} size={28} />
            <div className="text-[11px] font-semibold leading-[1.15] [overflow-wrap:anywhere]">{m.name}</div>
            {m.isCommissioner ? <div className="text-[11px] font-bold text-muted-foreground">Commish</div> : you ? <div className="text-[11px] font-bold text-primary">You</div> : null}
          </div>
        );
      })}
      {showOpen && members.filter((m: any) => !m.claimed).map((m: any) => {
        const yours = pinned?.id === m.id || (!pinned && !mine && chosen?.id === m.id && (!signedOut || seatChoice));
        return (
          <div key={m.id} className={`flex min-h-[74px] flex-col items-center gap-1 rounded-lg border px-1.5 py-2 text-center ${yours ? "border-2 border-primary bg-primary/5" : "border-dashed border-border text-muted-foreground"}`}>
            <Avatar text={yours ? teamInitials(m.name) : "+"} src={yours ? m.logoUrl : null} size={28} muted />
            <div className="text-[11px] font-medium leading-[1.15] [overflow-wrap:anywhere]">{yours ? m.name : "Open Team"}</div>
            {yours && <div className="text-[11px] font-bold text-primary">Your Seat</div>}
          </div>
        );
      })}
      {!showOpen && seatsIn.length > 24 && <div className="col-span-full text-[12px] text-muted-foreground">and {seatsIn.length - 24} more</div>}
    </div>
  );
  const trust = (
    <div className="flex items-start gap-2 text-[12px] text-muted-foreground"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /><span>{dues ? `${dues.trustLine ?? `Dues go to ${commissioner.firstName}, not ${SITE_NAME}.`} ` : "Free. "}No card, nothing to install. {league.siteHosted ? `${SITE_NAME} hosts and runs this league.` : <>{SITE_NAME} hosts the league; {commissioner.firstName} runs it.</>}{league.sitePool ? null : <>{!mine && !league.siteHosted ? ` Questions go to ${commissioner.firstName} from the league chat once you are in.` : ""}{SAMPLES_PATH && <> <Link href={SAMPLES_PATH} className="font-bold text-primary">See what a running league looks like.</Link></>}</>}</span></div>
  );
  const funRules = !isDyn && isFunKind(league.kind) ? (
    <><Section label={`How ${KIND_LABEL[league.kind]} Works`} /><RulesBody kind={league.kind} game={league.game} mode={league.mode} compact /></>
  ) : null;
  const seatTitle = list || mine || !seatChoice ? "Your Team" : "Your Seat";
  // The team list and its count, as the phone and the desktop draw it. Choosing a row is the old dropdown's pick.
  const listCount = list ? <span className="text-xs text-muted-foreground">{list.count}</span> : null;
  const listBody = (phone: boolean) => list ? <InviteTeamList list={list} phone={phone} onChoose={setPick} /> : null;
  // A link that seats nobody is never a dead end (ACQ-8, JOIN-15): other open leagues, or another code.
  const elseBtn = "inline-flex h-10 items-center justify-center rounded-md border border-border bg-background px-3 text-[13px] font-semibold text-foreground no-underline hover:bg-card";
  const elsewhere = !mine && !canJoin ? (
    <div className="mt-2 grid grid-cols-2 gap-2" data-testid="join-elsewhere">
      <Link href="/leagues/market" className={elseBtn} data-testid="link-browse-open-leagues">Browse Open Leagues</Link>
      <JoinCodePopover testId="join-elsewhere" align="center"><button type="button" className={elseBtn} data-testid="button-join-with-code">Join With Code</button></JoinCodePopover>
    </div>
  ) : null;
  // A league in the Open says entry is free under the button.
  const actionFine = gpOn && canJoin ? CONTEST_JOIN.fine : fine;
  const action = button || elsewhere ? <>{button}{actionFine && <div className="mt-1.5 text-center text-[11px] text-muted-foreground">{actionFine}</div>}{elsewhere}</> : null;
  const inCount = <span className="text-xs text-muted-foreground">{league.sitePool ? `${claimed} in` : `${claimed} of ${cap}`}</span>;

  // A Best Ball 40 room's invite is the room's own page, on the site's layout.
  if (data.room && !claim) {
    return (
      <RoomPage league={league} room={data.room} claimed={claimed} cap={cap} full={full} mine={!!mine}
        draftLine={draft?.at || draft?.status === "active" || draft?.status === "complete" ? draftChip : ROOM_WHEN_FULL}
        seat={seatBlock} button={button || elsewhere ? <>{button}{elsewhere}</> : null} fine={fine} steps={steps ?? []} trust={trust} dialog={signInDialog}
        seats={members.map((m: any) => ({ id: m.id, name: m.name, initials: teamInitials(m.name), logoUrl: m.logoUrl ?? null, taken: !!m.claimed, mine: !!m.isMine }))} />
    );
  }

  if (isMobile && look.on) {
    // The spec's tiles: free or the dues, seats left, and the league's lineup rule (or where its draft stands).
    const lineup = lineupTile(data.ruleSections);
    const phoneTiles = [
      dues ? { value: fmtMoney(dues.amount), label: "Dues" } : { value: "Free", label: "To Play" },
      ...(data.draftKind ? [full ? { value: "Full", label: "No Seats Left" } : { value: String(seatsLeft), label: seatsLeft === 1 ? "Seat Left" : "Seats Left" }] : []),
      ...(lineup ? [{ value: lineup.value, label: "Lineups" }] : []),
    ];
    // The draft chip as words in the line under the name ("draft complete", "drafts Fri, Mar 20, 7:00 PM ET").
    const draftWords = !draftChip ? null : draftChip.startsWith("Drafts ") ? `drafts ${draftChip.slice(7)}` : draftChip.toLowerCase();
    // Choosing from the list: the list is the seat, and Who's In gives way to it.
    const showSeat = !choosing && !!(pinned || pinnedProblem || mine || (openJoin && data.draftKind && (!signedOut || seatChoice)) || (!openJoin && !mine));
    const openSeats = showOpen ? members.filter((m: any) => !m.claimed) : [];
    const yoursId = pinned?.id ?? (!mine && chosen && (!signedOut || seatChoice || openSeats.length > 0) ? chosen.id : null);
    return phoneView(
      <JoinPhone
        inviter={commissioner.name} leagueName={league.name} subLine={[subLine, draftWords].filter(Boolean).join(" · ")}
        grandPrize={gpOn ? <Link href={CONTEST_JOIN.path} className="link" style={{ display: "inline-flex", alignItems: "center", gap: 5, marginTop: 4, color: "var(--warn)" }} data-testid="join-grand-prize"><TrophyIcon size={13} />{data.grandPrize.line}</Link> : null}
        tiles={phoneTiles}
        note={note?.body ? { body: note.body, by: `${note.byName ?? commissioner.name}, commissioner${note.at ? ` · ${fmtDay(note.at)}` : ""}` } : null}
        seat={choosing && list ? { title: list.title, meta: list.count, body: <>{listBody(true)}<div className="mt-2">{seatBlock}</div></> } : showSeat ? { title: seatTitle, meta: pinned ? pinned.name : null, body: seatBlock } : null}
        teamList={list && !choosing ? { title: list.title, meta: list.count, body: listBody(true) } : null} hideWho={!!list}
        steps={steps ?? []}
        discord={data.discord ? <>The league talks in <b>{data.discord.guildName ?? "its Discord server"}</b>: every trade, waiver and draft pick posts there. <a href={data.discord.inviteUrl} target="_blank" rel="noopener" className="link">Join the server</a>, then connect your Discord under My Team to take your seat.</> : null}
        rules={joinRuleRows(data.ruleSections, tiles, lineup?.key ?? null)}
        funRules={funRules ? <div style={{ margin: "8px 10px 0" }}>{funRules}</div> : null}
        taken={seatsIn} open={openSeats} yoursId={yoursId}
        countLine={league.sitePool ? `${claimed} in` : `${claimed} of ${cap}`} total={showOpen ? members.length : seatsIn.length}
        trust={<>{dues ? `${dues.trustLine ?? `Dues go to ${commissioner.firstName}, not ${SITE_NAME}.`} ` : ""}{league.siteHosted ? `${SITE_NAME} hosts and runs this league.` : <>{SITE_NAME} hosts the league; {commissioner.firstName} runs it.</>}</>} sampleLink={!league.sitePool}
        cta={cta} fine={actionFine}
        elsewhere={elsewhere ? <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: cta ? 8 : 0 }} data-testid="join-elsewhere"><Link href="/leagues/market" className="btn out" data-testid="link-browse-open-leagues">Browse Open Leagues</Link><JoinCodePopover testId="join-elsewhere" align="center"><button type="button" className="btn out" data-testid="button-join-with-code">Join With Code</button></JoinCodePopover></div> : null}
        dialog={signInDialog}
      />
    );
  }

  if (isMobile) {
    return (
      <Shell desktop={false} footer>
        <TitleBar title="Invitation" right={null} />
        {hero}
        {noteBlock}
        {/* Choosing from the list: the list is the seat section. */}
        {choosing && list ? (
          <><Section label={list.title} right={listCount} /><div className="px-4 pb-3.5 pt-2.5">{listBody(true)}<div className="mt-2">{seatBlock}</div></div></>
        ) : (pinned || pinnedProblem || mine || (openJoin && data.draftKind && (!signedOut || seatChoice)) || (!openJoin && !mine)) && (
          <><Section label={seatTitle} right={pinned ? <span className="text-xs text-muted-foreground">{pinned.name}</span> : null} /><div className="px-4 py-2.5">{seatBlock}</div></>
        )}
        {stepsBlock && <><Section label="What Happens Next" /><div className="px-4 py-2">{stepsBlock}</div></>}
        {data.discord && <><Section label="League Discord" /><div className="px-4 py-2.5 text-[13px]">The league talks in <b>{data.discord.guildName ?? "its Discord server"}</b>: every trade, waiver and draft pick posts there. <a href={data.discord.inviteUrl} target="_blank" rel="noopener" className="font-semibold text-primary underline">Join the server</a>, then connect your Discord under My Team to take your seat.</div></>}
        <Section label="The League" />
        <div className="px-4 py-2.5">{rulesBlock}</div>
        {funRules}
        {list ? !choosing && <><Section label={list.title} right={listCount} /><div className="px-4 py-2.5">{listBody(true)}</div></>
          : <><Section label="Who's In" right={inCount} /><div className="px-4 py-2.5">{roomBlock}</div></>}
        <div className="border-t border-border px-4 py-3">{trust}</div>
        {action && <div className="sticky bottom-0 z-10 border-t border-border bg-background px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-2.5">{action}</div>}
        {signInDialog}
      </Shell>
    );
  }

  if (desk && list) {
    return (
      <div className="flex min-h-screen flex-col bg-card text-[13px]">
        <Header />
        <main className="mx-auto my-8 w-full max-w-[1176px] flex-1 px-4 xl:px-0">
          <JoinDesk
            inviter={commissioner.name} league={{ name: league.name, logoUrl: league.logoUrl ?? null }} sub={subLine}
            facts={[dues ? `${fmtMoney(dues.amount)} Dues${dues.held ? `, ${dues.held}` : ""}` : "Free to Play", draftChip, full ? "League Is Full" : `${seatsLeft} Team${seatsLeft === 1 ? "" : "s"} Open`].filter((f): f is string => !!f)}
            prize={gpOn ? <Link href={CONTEST_JOIN.path} className="mt-1 inline-flex items-center gap-1.5 text-[13px] font-semibold text-amber-800 no-underline hover:underline dark:text-amber-300" data-testid="join-grand-prize"><TrophyIcon size={13} />{data.grandPrize.line}</Link> : null}
            notice={draft?.startFailed && !steps?.length ? <div className="mt-1 text-[12px] text-muted-foreground" data-testid="join-draft-failed">Draft needs a new time from the commissioner.</div> : null}
            note={note?.body ? { title: `Note from ${note.byName ?? commissioner.name}`, body: note.body, when: note.at ? fmtDay(note.at) : "" } : null}
            list={list} logoOf={(id) => members.find((m: any) => m.id === id)?.logoUrl ?? null} onChoose={setPick}
            seatTitle={seatTitle} seat={seatBlock} action={action} steps={stepsBlock}
            discord={data.discord ? <>The league talks in <b>{data.discord.guildName ?? "its Discord server"}</b>. <a href={data.discord.inviteUrl} target="_blank" rel="noopener" className="font-semibold text-primary underline">Join the server</a>, then connect your Discord under My Team to take your seat.</> : null}
            trust={trust} rules={data.ruleSections?.length ? data.ruleSections : null} tiles={tilesBlock}
          />
        </main>
        <Footer />
        {signInDialog}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-card text-[13px]">
      <Header />
      <div className="mx-auto my-8 grid w-full max-w-[920px] overflow-hidden rounded-[9px] border border-border bg-background md:grid-cols-[1fr_340px]">
        <div className="min-w-0 md:border-r md:border-border">
          {hero}
          {noteBlock}
          {/* Every team in one list, where the Who's In grid was, ahead of the rules. */}
          {list && <><DeskSection label={list.title} right={listCount} /><div className="px-6 pb-4 pt-3">{listBody(false)}</div></>}
          <DeskSection label="The League" />
          <div className="px-6 py-3">{rulesBlock}</div>
          {funRules}
          {!list && <><DeskSection label="Who's In" right={inCount} /><div className="px-6 py-3">{roomBlock}</div></>}
        </div>
        <div className="bg-card p-4">
          <div className="sticky top-4 rounded-[9px] border border-border bg-background p-4">
            <div className="font-display text-[20px] leading-none">{seatTitle}</div>
            <div className="mt-2">{seatBlock}</div>
            {action && <div className="mt-3">{action}</div>}
            {stepsBlock && <><div className="mt-5 font-display text-[20px] leading-none">What Happens Next</div><div className="mt-1">{stepsBlock}</div></>}
            {data.discord && <div className="mt-5"><div className="font-display text-[20px] leading-none">League Discord</div><div className="mt-1 text-[13px]">The league talks in <b>{data.discord.guildName ?? "its Discord server"}</b>. <a href={data.discord.inviteUrl} target="_blank" rel="noopener" className="font-semibold text-primary underline">Join the server</a>, then connect your Discord under My Team to take your seat.</div></div>}
            <div className="mt-4">{trust}</div>
          </div>
        </div>
      </div>
      <Footer />
      {signInDialog}
    </div>
  );
}

function DeskSection({ label, right }: { label: string; right?: ReactNode }) {
  return <div className="flex items-center justify-between border-t border-border bg-card px-6 pb-2 pt-3"><span className="font-display text-[20px] leading-none">{label}</span>{right}</div>;
}

function Chip({ tone, children }: { tone: "green" | "navy" | "amber" | "gray"; children: ReactNode }) {
  const cls = tone === "green" ? "bg-primary/10 text-primary" : tone === "navy" ? "bg-secondary/10 text-secondary" : tone === "amber" ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground";
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[12px] font-semibold ${cls}`}>{children}</span>;
}
