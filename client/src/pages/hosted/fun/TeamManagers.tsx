import { siteName } from "../../../../../league-site/identity";
/**
 * Co-managers on the website. `TeamManagersCard`: the Managers card in Team Settings, who runs the team
 * and the owner's (or commissioner's) invite link, remove and hand over, a co-manager's Leave. `CoManageInvite`: the
 * page a co-manager link opens (/leagues/co-manage/:code). Every rule and flag comes from the server
 * (server/hosted/coManagers.ts); this file only shows them. The words are shared/hosted/coManagers.ts.
 */
import { useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CO_MANAGER_COPY } from "@shared/hosted/coManagers";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { BigButton, Section, Shell, SmallButton, TitleBar } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { MtCardHead } from "./myTeamParts";

interface ManagerRow { userId: string; name: string; role: "owner" | "co_manager"; you: boolean; canRemove: boolean; canMakeOwner: boolean }
interface ManagersView {
  ready: boolean; franchiseId: string; teamName: string; max: number; managers: ManagerRow[];
  isOwner: boolean; isCoManager: boolean; canEdit: boolean; canLeave: boolean; full: boolean;
  invite: { code: string; path: string } | null;
}

/** The Managers card for the caller's team. Hidden until co-managers are turned on (migration 0133). */
export function TeamManagersCard({ leagueId, franchiseId, compact, look }: { leagueId: string; franchiseId: string; compact?: boolean; /** "a": My Team A's Managers card (myTeamA.css). */ look?: "a" | /** The desktop My Team Settings rail: the rows alone, under the page's own head. */ "desk" }) {
  const url = `/api/hosted/leagues/${leagueId}/teams/${franchiseId}/managers`;
  const { data } = useQuery<ManagersView>({ queryKey: [url] });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!data?.ready) return null;
  const run = async (method: string, path: string, ok: string) => {
    setBusy(true);
    try {
      await apiRequest(method, path, {});
      await qc.invalidateQueries({ queryKey: [url] });
      invalidateLeague(qc, leagueId);
      toast({ title: ok });
    } catch (e) {
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
    } finally { setBusy(false); }
  };
  const link = data.invite ? `${window.location.origin}${data.invite.path}` : null;
  const copyLink = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); toast({ title: "Link copied" }); }
    catch { toast({ title: "Copy the link from the box" }); }
  };
  /** What the reader may do to a manager, each asked first. */
  const actionsOf = (x: ManagerRow) => {
    const path = `${url}/${encodeURIComponent(x.userId)}`;
    const act = (label: string, ask: string, method: string, to: string, ok: string) => ({ label, onClick: () => { if (window.confirm(ask)) void run(method, to, ok); } });
    return [
      ...(x.canMakeOwner ? [act(CO_MANAGER_COPY.handOverButton, CO_MANAGER_COPY.handOverConfirm, "POST", `${path}/owner`, `${x.name} now owns the team`)] : []),
      ...(x.canRemove ? [act(CO_MANAGER_COPY.removeButton, `Remove ${x.name} as a co-manager?`, "DELETE", path, "Co-manager removed")] : []),
      ...(x.you && data.canLeave ? [act(CO_MANAGER_COPY.leaveButton, CO_MANAGER_COPY.leaveConfirm, "DELETE", path, "You left the team")] : []),
    ];
  };
  const newLink = (ok: string) => run("POST", `${url}/invite`, ok);
  const stopLink = () => run("DELETE", `${url}/invite`, "Link turned off");
  const pad = compact ? "px-4" : "px-6";
  if (look === "desk") {
    const quiet = "text-[12px] font-semibold text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50";
    return (
      <div data-testid="team-managers-card">
        {data.managers.map((x) => (
          <div key={x.userId} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/70 py-2.5 text-[13px]">
            <b className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{x.name}{x.you && <span className="font-normal text-muted-foreground"> (you)</span>}</b>
            <span className="text-muted-foreground">{x.role === "owner" ? CO_MANAGER_COPY.ownerRole : CO_MANAGER_COPY.coManagerRole}</span>
            {actionsOf(x).map((a) => <SmallButton key={a.label} variant="outline" size="xs" disabled={busy} onClick={a.onClick}>{a.label}</SmallButton>)}
          </div>
        ))}
        {data.canEdit && (
          <div className="border-b border-border/70 py-2.5">
            {data.full ? <div className="text-[12px] text-muted-foreground">{CO_MANAGER_COPY.fullNote}</div> : link ? (
              <>
                <div className="flex gap-2"><input readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-[12px]" aria-label="Co-manager link" /><SmallButton variant="navy" disabled={busy} onClick={copyLink}>Copy link</SmallButton></div>
                <div className="mt-1.5 text-[12px] leading-snug text-muted-foreground">{CO_MANAGER_COPY.inviteHelp}</div>
                <div className="mt-2 flex gap-4"><button type="button" data-no-touch-target className={quiet} disabled={busy} onClick={() => newLink("New link made")}>{CO_MANAGER_COPY.newLinkButton}</button><button type="button" data-no-touch-target className={quiet} disabled={busy} onClick={stopLink}>{CO_MANAGER_COPY.stopLinkButton}</button></div>
              </>
            ) : <SmallButton variant="outline" disabled={busy} onClick={() => newLink("Link made")}>{CO_MANAGER_COPY.inviteButton}</SmallButton>}
          </div>
        )}
      </div>
    );
  }
  if (look === "a") {
    return (
      <div className="card" data-testid="team-managers-card">
        <MtCardHead title={CO_MANAGER_COPY.heading} note={data.isCoManager ? CO_MANAGER_COPY.coManagerNote : CO_MANAGER_COPY.note} right={<span className="q">{data.managers.length} of {data.max + 1} Seats</span>} />
        {data.managers.map((x) => (
          <div key={x.userId} className="row">
            <div className="l"><b>{x.name}</b>&nbsp;<span className="q">{x.you ? "(you) · " : "· "}{x.role === "owner" ? CO_MANAGER_COPY.ownerRole : CO_MANAGER_COPY.coManagerRole}</span></div>
            <span className="mgr"><span className="acts">
              {actionsOf(x).map((a) => <button key={a.label} type="button" className="btn out" disabled={busy} onClick={a.onClick}>{a.label}</button>)}
            </span></span>
          </div>
        ))}
        {data.canEdit && (data.full ? (
          <div className="mgrlink"><span className="qs">{CO_MANAGER_COPY.fullNote}</span></div>
        ) : link ? (
          <div className="mgrlink">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Co-manager link" />
              <button type="button" className="btn" disabled={busy} onClick={copyLink}>Copy Link</button>
            </div>
            <span className="qs">{CO_MANAGER_COPY.inviteHelp}</span>
            <div className="flex gap-3">
              <button type="button" className="quiet" disabled={busy} onClick={() => newLink("New link made")}>{CO_MANAGER_COPY.newLinkButton}</button>
              <button type="button" className="quiet" disabled={busy} onClick={stopLink}>{CO_MANAGER_COPY.stopLinkButton}</button>
            </div>
          </div>
        ) : (
          <div className="mgrlink"><div><button type="button" className="btn" disabled={busy} onClick={() => newLink("Link made")}>{CO_MANAGER_COPY.inviteButton}</button></div></div>
        ))}
      </div>
    );
  }
  return (
    <div>
      <Section label={CO_MANAGER_COPY.heading} />
      <div className={`${pad} pt-2`}>
        <div className="text-[11px] text-muted-foreground">{data.isCoManager ? CO_MANAGER_COPY.coManagerNote : CO_MANAGER_COPY.note}</div>
        <div className="mt-2 flex flex-col">
          {data.managers.map((x) => (
            <div key={x.userId} className="flex min-h-[44px] items-center justify-between gap-3 border-b border-border/70 py-2 text-[13px] last:border-0">
              <span className="min-w-0 break-words">
                <b>{x.name}</b>{x.you && <span className="text-muted-foreground"> (you)</span>}
                <div className="text-[11px] text-muted-foreground">{x.role === "owner" ? CO_MANAGER_COPY.ownerRole : CO_MANAGER_COPY.coManagerRole}</div>
              </span>
              <span className="flex shrink-0 gap-2">
                {actionsOf(x).map((a) => <SmallButton key={a.label} variant="outline" size="xs" disabled={busy} onClick={a.onClick}>{a.label}</SmallButton>)}
              </span>
            </div>
          ))}
        </div>
        {data.canEdit && (data.full ? (
          <div className="mt-2 text-[11px] text-muted-foreground">{CO_MANAGER_COPY.fullNote}</div>
        ) : link ? (
          <div className="mt-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-[12px]" aria-label="Co-manager link" />
              <SmallButton disabled={busy} onClick={copyLink}>Copy Link</SmallButton>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">{CO_MANAGER_COPY.inviteHelp}</div>
            <div className="mt-2 flex gap-3">
              <SmallButton variant="ghost" size="xs" disabled={busy} onClick={() => newLink("New link made")}>{CO_MANAGER_COPY.newLinkButton}</SmallButton>
              <SmallButton variant="ghost" size="xs" disabled={busy} onClick={stopLink}>{CO_MANAGER_COPY.stopLinkButton}</SmallButton>
            </div>
          </div>
        ) : (
          <div className="mt-3"><SmallButton disabled={busy} onClick={() => newLink("Link made")}>{CO_MANAGER_COPY.inviteButton}</SmallButton></div>
        ))}
      </div>
    </div>
  );
}

interface InvitePreview { leagueId: string; leagueNumber: number | null; leagueName: string; franchiseId: string; teamName: string; ownerName: string | null; already: boolean; refusal: { code: string; message: string } | null }

/** /leagues/co-manage/:code: who is asking, and Join as Co-Manager for the signed-in person. */
export function CoManageInvite() {
  const { code = "" } = useParams<{ code: string }>();
  const [, navigate] = useLocation();
  const isMobile = useIsMobile();
  const { user, isLoading } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [signInOpen, setSignInOpen] = useState(false);
  const { data, error } = useQuery<InvitePreview>({ queryKey: [`/api/hosted/co-manage/${code}`], enabled: !!user });
  const leaguePath = (d: { leagueNumber: number | null; leagueId: string }) => `/leagues/fun/${d.leagueNumber ?? d.leagueId}`;
  const accept = async () => {
    try {
      const res = await apiRequest("POST", `/api/hosted/co-manage/${code}/accept`, {});
      const out = await res.json();
      qc.invalidateQueries({ queryKey: ["/api/hosted/leagues"] });
      toast({ title: out.already ? "You already co-manage this team" : `You now co-manage ${out.teamName}` });
      navigate(leaguePath(out));
    } catch (e) {
      toast({ title: "Could not join", description: errMsg(e), variant: "destructive" });
    }
  };
  const body = (() => {
    if (!user) {
      if (isLoading) return null;
      return (
        <div className="px-4 py-10 text-center text-sm">
          <div className="font-display text-[24px]">{CO_MANAGER_COPY.acceptTitle}</div>
          <div className="mt-1 text-muted-foreground">Sign in to {siteName()} to see this invitation.</div>
          <div className="mx-auto mt-4 max-w-[320px]"><BigButton onClick={() => setSignInOpen(true)}>Sign In</BigButton></div>
        </div>
      );
    }
    if (error) {
      return (
        <div className="px-4 py-10 text-center text-sm text-muted-foreground">
          <div className="font-display text-[24px] text-foreground">That Link Is Not Valid</div>
          <div className="mt-1">{errMsg(error)}</div>
          <Link href="/leagues" className="mt-4 inline-block text-[13px] font-bold text-primary">Go to Leagues</Link>
        </div>
      );
    }
    if (!data) return null;
    return (
      <div className="px-4 py-10 text-center text-sm">
        <div className="font-display text-[24px]">{CO_MANAGER_COPY.acceptTitle}</div>
        <div className="mt-2">{data.ownerName ? `${data.ownerName} invited you to co-manage ` : "You are invited to co-manage "}<b>{data.teamName}</b> in <b>{data.leagueName}</b>.</div>
        <div className="mx-auto mt-2 max-w-[420px] text-[12px] text-muted-foreground">{CO_MANAGER_COPY.coManagerNote}</div>
        <div className="mx-auto mt-5 max-w-[320px]">
          {data.already ? <BigButton onClick={() => navigate(leaguePath(data))}>Open the League</BigButton>
            : data.refusal ? <div className="text-[13px] text-destructive">{data.refusal.message}</div>
            : <BigButton onClick={accept}>{CO_MANAGER_COPY.acceptButton}</BigButton>}
        </div>
      </div>
    );
  })();
  return (
    <Shell desktop={!isMobile}>
      <TitleBar title="Invitation" right={null} />
      {body}
      {/* An invitation into a league: a new account skips Pick Your Plan and First Steps and comes straight back. */}
      <SignInDialog open={signInOpen} onClose={() => setSignInOpen(false)} join />
    </Shell>
  );
}
