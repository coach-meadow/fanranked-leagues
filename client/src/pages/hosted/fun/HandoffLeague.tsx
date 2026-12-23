/**
 * /leagues/handoff/:token: the page a league's new commissioner opens. FanRanked set the league up;
 * this person signs in, says which team is theirs and takes it over. The read is GET /api/hosted/handoff/:token and the
 * write POST to the same address (server/hosted/leagueHandoff.ts); every word is shared/hosted/leagueHandoff.ts.
 *
 * One column on a phone and on a desktop: the league, the team to pick, an optional new name, one button.
 *
 * Signed out, the team is picked first and the button signs in (Google, Apple or an email code, nothing else: no Pick
 * Your Plan or First Steps for a new account), and back here signed in the take-over finishes by itself and lands in
 * the league.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { TEAM_NAME_MAX } from "@shared/hosted/names";
import { HANDOFF_PAGE_COPY, type HandoffPreview, type HandoffTaken } from "@shared/hosted/leagueHandoff";
import { Header, Footer } from "@/lib/siteFrame";
import { useSignInThen } from "@/hooks/use-sign-in-then";
import { HANDOFF_AFTER_SIGN_IN, handoffReturnStep, type HandoffPress } from "./joinAfterSignIn";
import { BigButton } from "./AppShell";
import { forgetLeagueCache } from "./forgetLeagueCache";

const fieldCls = "h-10 w-full rounded-lg border border-border bg-background px-3 text-sm";
const labelCls = "text-[12px] font-bold text-muted-foreground";

export default function HandoffLeague() {
  const { token = "" } = useParams<{ token: string }>();
  const [, navigate] = useLocation();
  const { user, isLoading } = useAuth();
  const { toast } = useToast();
  const { data, error, refetch } = useQuery<HandoffPreview>({ queryKey: [`/api/hosted/handoff/${token}`], retry: false });
  const [pick, setPick] = useState("");
  const [teamName, setTeamName] = useState("");
  const [busy, setBusy] = useState(false);
  const onReturn = useRef<(press: HandoffPress) => void>(() => {});
  const afterSignIn = useSignInThen<HandoffPress>(HANDOFF_AFTER_SIGN_IN, (press) => onReturn.current(press), !!data, true);
  const userId = user?.id ?? null;
  // The page says whether the reader already has a team here, so it reads again once they are signed in.
  useEffect(() => { if (userId) void refetch(); }, [userId, refetch]);

  const frame = (body: React.ReactNode) => (
    <div className="flex min-h-screen flex-col bg-card text-[13px]">
      <Header />
      <div className="mx-auto my-6 w-full max-w-[560px] px-3 sm:my-10">
        <div className="rounded-[9px] border border-border bg-background p-5 sm:p-6">{body}</div>
      </div>
      <Footer />
      {afterSignIn.dialog}
    </div>
  );

  if (error) {
    return frame(
      <div className="py-6 text-center text-sm text-muted-foreground">
        <div className="font-display text-[24px] text-foreground">That Link Is Not Valid</div>
        <div className="mt-1">{HANDOFF_PAGE_COPY.gone}</div>
        <Link href="/leagues" className="mt-4 inline-block text-[13px] font-bold text-primary">Go to Leagues</Link>
      </div>,
    );
  }
  if (!data) return frame(<div className="py-10 text-center text-sm text-muted-foreground">Loading the league</div>);

  const { league, teams, yours, sender } = data;
  const signedOut = !user && !isLoading;
  const chosenId = pick || teams[0]?.id || "";
  /** `press`: the one made before signing in, with the team picked then (the server keeps a team they already run here). */
  const take = async (press?: HandoffPress) => {
    setBusy(true);
    try {
      const franchiseId = press ? press.franchiseId ?? undefined : yours ? undefined : chosenId;
      const out: HandoffTaken = await (await apiRequest("POST", `/api/hosted/handoff/${token}`, { franchiseId, teamName: teamName.trim() || undefined })).json();
      forgetLeagueCache({ id: out.leagueId, number: out.leagueNumber });
      toast({ title: `${league.name} is yours`, description: `You are the commissioner, and you run ${out.teamName}.` });
      navigate(`/leagues/fun/${out.leagueNumber ?? out.leagueId}`);
    } catch (e) {
      toast({ title: "Could not take over the league", description: errMsg(e), variant: "destructive" });
      void refetch();
    } finally { setBusy(false); }
  };
  onReturn.current = (press) => { if (handoffReturnStep(press, { token, sender: !!sender }) === "take") void take(press); };
  const teamPicker = (
    <div className="grid gap-1.5">
      <label className={labelCls} htmlFor="handoff-team">{HANDOFF_PAGE_COPY.pick}</label>
      <select id="handoff-team" value={chosenId} onChange={(e) => setPick(e.target.value)} className={fieldCls}>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.players ? ` (${t.players} player${t.players === 1 ? "" : "s"})` : ""}</option>)}
      </select>
      <div className="text-[12px] text-muted-foreground">{HANDOFF_PAGE_COPY.pickHint}</div>
    </div>
  );

  return frame(
    <div className="grid gap-4">
      <div>
        <div className="text-[12px] font-bold text-primary">{HANDOFF_PAGE_COPY.eyebrow}</div>
        <h1 className="mt-1 font-display text-[30px] leading-none text-foreground">{league.name}</h1>
        <div className="mt-1.5 text-[13px] text-muted-foreground">{league.teamCount} teams · {league.seasonYear} season</div>
      </div>
      <p className="text-[14px] leading-snug text-foreground">{HANDOFF_PAGE_COPY.lead}</p>
      {sender ? (
        <div className="rounded-lg border border-border bg-card px-3 py-2.5 text-[13px]">{HANDOFF_PAGE_COPY.sender}</div>
      ) : signedOut ? (
        <>
          {teamPicker}
          <BigButton onClick={() => afterSignIn.ask({ token, franchiseId: chosenId || null })} disabled={!chosenId}>{HANDOFF_PAGE_COPY.signIn}</BigButton>
        </>
      ) : (
        <>
          {yours ? (
            <div className="rounded-lg border border-border bg-card px-3 py-2.5 text-[13px]">{HANDOFF_PAGE_COPY.keep(yours.name)}</div>
          ) : teamPicker}
          <div className="grid gap-1.5">
            <label className={labelCls} htmlFor="handoff-name">{HANDOFF_PAGE_COPY.name}</label>
            <input id="handoff-name" value={teamName} maxLength={TEAM_NAME_MAX} onChange={(e) => setTeamName(e.target.value)} placeholder="Team name" className={fieldCls} />
            <div className="text-[12px] text-muted-foreground">{HANDOFF_PAGE_COPY.nameHint}</div>
          </div>
          <BigButton onClick={() => void take()} disabled={busy || isLoading || (!yours && !chosenId)}>{busy ? "Taking over" : HANDOFF_PAGE_COPY.take}</BigButton>
        </>
      )}
      <div className="text-[12px] text-muted-foreground">Free. No card, nothing to install. The link works once.</div>
    </div>,
  );
}
