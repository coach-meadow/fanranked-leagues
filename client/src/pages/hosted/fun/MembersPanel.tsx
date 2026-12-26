import { siteName } from "../../../../../league-site/identity";
/** Commissioner tools: co-commissioners, unassign (keep seat), remove, hand the league to another manager, and the team count while the league
 *  is still being set up (on-ramp PRD, Sep 24 2026). Phone + desktop. */
import { useEffect, useId, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { errMsg } from "@/lib/errMsg";
import { invalidateLeague } from "./leagueKeys";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { FOCUS, SmallButton, fmtDay } from "./AppShell";
import { inputCls } from "./Sheet";
import { InfoTip } from "./InfoTip";
import { TEAM_COUNT_LOCK_NOTE } from "@shared/hosted/settingsHelp";
import { teamCountRange } from "@shared/hosted/setup";
import { InfoPop, useFramePad } from "./leagueFrame";
import { usePopover } from "./usePopover";
import { timeAgo } from "@/components/player/shared";
import { trackInviteSent } from "@/lib/analytics";
import { claimLinkFor } from "@/lib/leagueInvite";
import { activityOf, memberHealth, seatActions, teamInitials, keepersSetOf, keeperChipOf, type Activity, type MemberHealth, type SeatActionKey } from "@shared/hosted/membersRows";
import { KEEPER_DEADLINE_TIME } from "@shared/hosted/keeperCost";
import { STEP_DOWN_CONFIRM, STEPPED_DOWN_LINE, TEAMLESS_CO_COPY } from "@shared/hosted/commissioners";
import { coManagersLine } from "@shared/hosted/coManagers";
import { claimShareText, type PreviousManager } from "@shared/hosted/join";
import { useChampionRing } from "./reigningChampion";
import { useSiteEmails } from "./PushSettings";

interface F {
  id: string; name: string; userId: string | null; manager?: string | null; logoUrl?: string | null;
  /** From the server's seat rule: a joiner can take this team, or it is a public room's house team (E7), which Frank drafts and nobody takes. */
  open?: boolean; house?: boolean;
  /** Commissioners only: when the manager was last on FanRanked, the seat's claim token, and keepers declared. */
  lastActiveAt?: string | null; claimToken?: string | null; keepersKept?: number;
  /** Keeper leagues: the team's list was saved this season, and it holds players (an open team's keepers are the commissioner's to save). */
  keepersSaved?: boolean; holdsPlayers?: boolean;
  /** Commissioners only, an open team: its manager on the host the league came from. */
  previousManager?: PreviousManager | null;
}

/** meta.keeperStatus (commissioners, keeper leagues): keepers per team and the deadline. */
export interface KeeperStatus { count: number; deadline: string; open: boolean }

/**
 * Who is in the league, by manager: a read-only list for every member. The manager's name
 * leads; the team name follows when it differs. An unclaimed seat reads "Open seat".
 */
export function MembersList({ franchises, myFranchiseId, compact = false }: { franchises: { id: string; name: string; userId: string | null; manager?: string | null; coManagers?: string[] | null }[]; myFranchiseId?: string | null; compact?: boolean }) {
  const claimed = franchises.filter((f) => f.userId);
  const open = franchises.length - claimed.length;
  return (
    <div className={compact ? "px-4 pb-3" : ""}>
      {claimed.map((f) => {
        const manager = f.manager ?? f.name;
        const team = f.manager && f.name !== f.manager ? f.name : null;
        return (
          <div key={f.id} className={`flex items-center justify-between gap-3 border-b border-border/60 py-2 text-[13px] last:border-0 ${f.id === myFranchiseId ? "font-bold text-primary" : ""}`}>
            <span className="min-w-0 leading-tight [overflow-wrap:anywhere] font-semibold">{manager}{coManagersLine(f.coManagers) && <span className="block text-[11px] font-normal text-muted-foreground">{coManagersLine(f.coManagers)}</span>}</span>
            {team && <span className="shrink-0 text-[12px] text-muted-foreground">{team}</span>}
          </div>
        );
      })}
      {open > 0 && <div className="py-2 text-[12px] text-muted-foreground">{open} open {open === 1 ? "team" : "teams"}</div>}
      {claimed.length === 0 && open === 0 && <div className="py-2 text-[12px] text-muted-foreground">Nobody yet.</div>}
    </div>
  );
}

/**
 * The seat actions a commissioner takes on a member, shared by MembersPanel (phone) and the desktop MembersTable
 *: the same routes, the same confirm prompts and toasts.
 */
export function useSeatActions(leagueId: string, kind: string) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const refresh = () => invalidateLeague(qc, leagueId);
  const act = async (label: string, fn: () => Promise<any>) => {
    try { await fn(); toast({ title: label }); refresh(); } catch (e: any) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
  };
  const unassign = (f: F) => window.confirm(`Open ${f.name}? Its manager loses the team. The team keeps its name and roster and can be claimed again.`) && act("Team opened", () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/franchises/${f.id}/unassign`, {}));
  const remove = (f: F) => window.confirm(kind === "long_ball" ? `Remove ${f.name}? For draft leagues this opens the team.` : `Remove ${f.name}? The team stays and opens for a new manager.`) && act("Removed", () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/franchises/${f.id}/remove`, {}));
  const co = (f: F, on: boolean) => act(on ? "Co-commissioner added" : "Co-commissioner removed", () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/co-commissioner`, { franchiseId: f.id, on }));
  const stepDown = () => window.confirm(STEP_DOWN_CONFIRM) && act(STEPPED_DOWN_LINE, () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/co-commissioner/step-down`, {}));
  const transfer = (f: F) => window.confirm(`Make ${f.name} the commissioner? You stay in the league as a co-commissioner.`) && act(`${f.name} is the commissioner`, () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/transfer-commissioner`, { userId: f.userId }));
  return { act, unassign, remove, co, stepDown, transfer };
}

/**
 * Sends an open seat's claim link: the phone's share sheet, else the clipboard (the Members rows' Send Link), with the
 * words the invite sheet shows (claimShareText).
 */
export function useSendClaimLink(leagueName?: string | null) {
  const { toast } = useToast();
  return async (f: { name: string; claimToken?: string | null }) => {
    if (!f.claimToken) return;
    const url = claimLinkFor(f.claimToken);
    const words = claimShareText(leagueName, f.name);
    trackInviteSent("claim");
    if ((navigator as any).share) { try { await (navigator as any).share({ title: f.name, text: words, url }); return; } catch { /* dismissed: copy instead */ } }
    try { await navigator.clipboard.writeText(`${words}\n${url}`); toast({ title: `Claim link for ${f.name} copied` }); } catch { toast({ title: "Could not copy", description: url }); }
  };
}

/** A co-commissioner who owns no team here, by name. */
export interface TeamlessCo { userId: string; name: string }

/** The member switches' lines (League Emails Off, Multiple Teams per Manager). */
export const LEAGUE_EMAILS_OFF_HINT = `No one in the league gets an email from ${siteName()} about it, including draft reminders and your own messages. The inbox, phone alerts and Discord still work.`;
export const MULTI_TEAM_HINT = "Let one person run more than one team. They switch teams at the top of the league. Trades between their own teams are not allowed, and they get one vote on trade reviews.";

/** The league owner removes a co-commissioner who owns no team here. */
export function useRemoveTeamlessCo(leagueId: string, kind: string) {
  const { act } = useSeatActions(leagueId, kind);
  return (userId: string) => act(TEAMLESS_CO_COPY.removed, () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/co-commissioner`, { userId, on: false }));
}

/** The league-wide member switches: League Emails Off and Multiple Teams per Manager (PATCH L/settings membership). */
export function useMembershipSettings(leagueId: string, kind: string) {
  const { act } = useSeatActions(leagueId, kind);
  const toggleEmailOff = (off: boolean) => act(off ? "League emails off for everyone" : "League emails back on", () => apiRequest("PATCH", `/api/hosted/leagues/${leagueId}/settings`, { membership: { emailOff: off } }));
  const toggleMulti = (on: boolean) => act(on ? "Managers can run more than one team" : "One team per manager", () => apiRequest("PATCH", `/api/hosted/leagues/${leagueId}/settings`, { membership: { multiTeam: on } }));
  return { toggleEmailOff, toggleMulti };
}

/**
 * Co-commissioners who own no team here: no seat row carries them, so they are listed under the seats, and
 * the league owner removes them. Nothing when there are none.
 */
export function TeamlessCoCommissioners({ leagueId, kind, rows, isOwner, pad = "px-4", desk = false }: { leagueId: string; kind: string; rows?: TeamlessCo[] | null; isOwner: boolean; pad?: string; /** The desktop card: the note sits behind the info button. */ desk?: boolean }) {
  const removeCo = useRemoveTeamlessCo(leagueId, kind);
  if (!rows?.length) return null;
  return (
    <div className={`border-b border-border/70 ${pad} py-2.5 ${desk ? "text-[13px]" : "text-sm"}`}>
      <div className="font-semibold">{TEAMLESS_CO_COPY.heading}{desk && <span className="ml-1.5 inline-block align-middle"><InfoPop label="Who this lists">{TEAMLESS_CO_COPY.note}</InfoPop></span>}</div>
      {!desk && <div className="text-[11px] text-muted-foreground">{TEAMLESS_CO_COPY.note}</div>}
      {rows.map((r) => (
        <div key={r.userId} className="mt-2 flex items-center justify-between gap-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span>
          {isOwner && <SmallButton variant="outline" onClick={() => removeCo(r.userId)}>{TEAMLESS_CO_COPY.remove}</SmallButton>}
        </div>
      ))}
    </div>
  );
}

/** Everyone running a team, as [user id, the name of a team they run]: who an open team can be handed to. */
export const seatedManagers = (franchises: readonly { userId: string | null; name: string }[]): [string, string][] =>
  Array.from(new Map(franchises.filter((f) => f.userId).map((f) => [f.userId as string, f.name] as [string, string])).entries());

/** Multiple teams per manager: seat an existing member on an open team. */
export function AssignSeat({ leagueId, kind, f, managers }: { leagueId: string; kind: string; f: { id: string; name: string }; managers: [string, string][] }) {
  const { act } = useSeatActions(leagueId, kind);
  const [to, setTo] = useState("");
  return (
    <div className="flex items-center gap-2">
      <select value={to} onChange={(e) => setTo(e.target.value)} className={`${inputCls} h-8 min-w-0 flex-1`} aria-label={`Assign ${f.name} to a manager`}>
        <option value="">Choose Manager</option>
        {managers.map(([u, name]) => <option key={u} value={u}>{name}</option>)}
      </select>
      <SmallButton variant="outline" onClick={() => act(`${f.name} assigned`, () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/franchises/${f.id}/assign`, { userId: to }))} disabled={!to}>Assign</SmallButton>
    </div>
  );
}

/**
 * The league-wide member settings under the seats: the team count while the league is in setup, League Emails Off and
 * Multiple Teams per Manager. `desk`: the desktop card, which keeps each explanation behind an "i".
 */
export function MembersSettings({ leagueId, kind, state, teamCount, teams, teamRange, emailOff, multiTeam, desk = false }: { leagueId: string; kind: string; state?: string; teamCount: number | null; teams: number; teamRange?: { min: number; max: number }; emailOff?: boolean; multiTeam?: boolean; desk?: boolean }) {
  const { act } = useSeatActions(leagueId, kind);
  const draftKind = kind === "dynasty" || kind === "long_ball" || kind === "playoff_draft";
  const canResize = draftKind && teamCount != null && (state === "setup" || state === "predraft");
  const [count, setCount] = useState(String(teamCount ?? teams));
  const countRange = teamRange ?? teamCountRange(kind);
  const saveCount = () => act("Teams saved", () => apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/team-count`, { teamCount: Number(count) }));
  // The Multiple Teams per Manager row is a label for its checkbox (W028), so the (i) inside only opens its tip.
  const multiId = useId();
  const { toggleEmailOff, toggleMulti } = useMembershipSettings(leagueId, kind);
  const emails = useSiteEmails();
  const framePad = useFramePad();
  const pad = desk ? framePad : "px-4";
  const size = desk ? "text-[13px]" : "text-sm";
  const hint = (text: string) => (desk ? <span className="ml-1.5 inline-block align-middle"><InfoPop label="What this setting does">{text}</InfoPop></span> : <span className="block text-[11px] text-muted-foreground">{text}</span>);
  return (
    <>
      {canResize && (
        <div className={`flex flex-wrap items-center gap-2 border-b border-border/70 ${pad} py-2.5 ${size}`}>
          <span className="min-w-0 flex-1"><span className="font-semibold">Teams</span>{hint(`${TEAM_COUNT_LOCK_NOTE} Teams with a manager stay.`)}</span>
          <input type="number" inputMode="numeric" min={countRange.min} max={countRange.max} value={count} onChange={(e) => setCount(e.target.value)} className={`${inputCls} !w-20`} aria-label="Team count" />
          <SmallButton variant="outline" onClick={saveCount} disabled={Number(count) === teamCount}>Save</SmallButton>
        </div>
      )}
      {emails && emailOff !== undefined && (
        <label className={`flex items-center gap-2 border-b border-border/70 ${pad} py-2.5 ${size}`}>
          <span className="min-w-0 flex-1"><span className="font-semibold">League Emails Off</span>{hint(LEAGUE_EMAILS_OFF_HINT)}</span>
          <input type="checkbox" checked={emailOff} onChange={(e) => toggleEmailOff(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" aria-label="League Emails Off" />
        </label>
      )}
      {multiTeam !== undefined && (
        <label htmlFor={multiId} className={`flex items-center gap-2 border-b border-border/70 ${pad} py-2.5 ${size}`}>
          <span className="min-w-0 flex-1"><span className="font-semibold">Multiple Teams per Manager</span>{!desk && <InfoTip k="multiTeamManagers" />}{hint(MULTI_TEAM_HINT)}</span>
          <input id={multiId} type="checkbox" checked={!!multiTeam} onChange={(e) => toggleMulti(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" aria-label="Multiple Teams per Manager" />
        </label>
      )}
    </>
  );
}

export function MembersPanel({ leagueId, leagueName, kind, franchises, commissionerUserId, coCommissioners, isOwner, compact = false, state, teamCount, userId, multiTeam, settingsOnly = false, discordEnabled = true, keeperStatus = null, emailOff, teamRange, teamlessCo, multiSwitchElsewhere = false }: { /** The hosted phone draws Multiple Teams per Manager as its own switch; the open seats to assign still show here. */ multiSwitchElsewhere?: boolean; leagueId: string; /** The words Send Link shares say the league's name (claimShareText). */ leagueName?: string; kind: string; franchises: F[]; commissionerUserId?: string; coCommissioners: string[]; isOwner: boolean; /** meta.teamlessCoCommissioners: co-commissioners who own no team here, listed under the seats. */ teamlessCo?: TeamlessCo[] | null; compact?: boolean; /** With `teamCount`, shows the team count control while the league is in setup. */ state?: string; teamCount?: number; /** The viewer, so a co-commissioner can step down from their own row. */ userId?: string | null; /** Multiple teams per manager: passing it shows the setting and the assign control. */ multiTeam?: boolean; /** Desktop: the MembersTable lists the rows, so this renders only the settings and, with multiple teams on, the open seats to assign. */ settingsOnly?: boolean; /** meta.league.discord.enabled; false skips the Discord status query. Callers that leave it out keep the old behaviour (the server answers enabled: false). */ discordEnabled?: boolean; keeperStatus?: KeeperStatus | null; /** League Emails Off (settings.membership.emailOff); passing it shows the switch. */ emailOff?: boolean; /** The team counts the league may pick; its kind's range when left out. */ teamRange?: { min: number; max: number } }) {
  // Discord: the commissioner sees who has linked and taken a seat in the league server.
  const discordQ = useQuery<{ enabled: boolean; members: { franchiseId: string; linked: boolean; inServer: boolean | null }[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/discord/members`], enabled: isOwner && discordEnabled && !settingsOnly, staleTime: 60_000 });
  const discordByFid = new Map<string, { linked: boolean; inServer: boolean | null }>((discordQ.data?.enabled ? discordQ.data.members : []).map((x: { franchiseId: string; linked: boolean; inServer: boolean | null }) => [x.franchiseId, x]));
  // Multiple teams per manager: the setting, and seating an existing member on an open team.
  const managers = seatedManagers(franchises);
  const sendLink = useSendClaimLink(leagueName);
  const health = memberHealth(franchises, !!keeperStatus);
  return (
    <div className={compact ? "" : "px-2"}>
      {/* League Health on top, then one card per seat with the team,
          the manager and status, when they were last on and whether keepers are in; the actions sit behind the menu.
          */}
      {!settingsOnly && <HealthBar h={health} keeperStatus={keeperStatus} keepers={keepersSetOf(franchises)} />}
      <div className={settingsOnly ? "" : "grid gap-2 px-3 py-2.5"}>
      {franchises.filter((f) => !settingsOnly || (multiTeam && f.open && managers.length > 0)).map((f) => {
        const isCo = !!f.userId && coCommissioners.includes(f.userId);
        const isCommish = !!f.userId && f.userId === commissionerUserId;
        const dc = discordByFid.get(f.id);
        const seen = !f.userId ? null : f.lastActiveAt ? `Active ${timeAgo(f.lastActiveAt)}` : f.lastActiveAt === null ? "Not active yet" : null;
        // KE1: an open team that holds players shows its keeper chip too; the commissioner saves for it.
        const keeperChip = keeperStatus && (f.userId || f.holdsPlayers) ? keeperChipOf(f) : null;
        return (
          <div key={f.id} className={`relative rounded-xl border px-3 py-2.5 text-sm ${f.userId ? "border-border bg-card" : "border-dashed border-border bg-muted/30"}`}>
            <div className="flex items-center gap-2.5">
              <SeatAvatar f={f} commish={isCommish} activity={f.userId && f.lastActiveAt !== undefined ? activityOf(f.lastActiveAt) : null} />
              <div className="min-w-0 flex-1">
                <div className={`break-words font-semibold ${f.userId ? "" : "text-muted-foreground"}`}>{f.name}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-muted-foreground">
                  {f.userId ? (
                    <>
                      {f.manager && <span className="text-foreground">{f.manager}</span>}
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${isCommish || isCo ? "bg-secondary text-secondary-foreground" : "bg-muted text-muted-foreground"}`}>{isCommish ? "Commissioner" : isCo ? "Co-Commissioner" : "Manager"}</span>
                      {dc && <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${dc.inServer ? "bg-primary/10 text-primary" : dc.linked ? "bg-amber-100 text-amber-800" : "bg-muted text-muted-foreground"}`}>{dc.inServer ? "In Discord" : dc.linked ? "Linked, Not in Server" : "No Discord"}</span>}
                    </>
                  ) : f.house ? <span>The computer drafts this team</span>
                    : <span data-testid="member-open-line">Open team{f.previousManager && <> · <span className="text-foreground">{f.previousManager.name}</span> on {f.previousManager.host}</>}</span>}
                </div>
                {(f.userId ? (seen || keeperStatus) : keeperChip) && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                    {f.userId && seen && <span>{seen}</span>}
                    {keeperChip && <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${keeperChip.set ? "bg-primary/10 text-primary" : "bg-amber-100 text-amber-800"}`}>{keeperChip.label}</span>}
                  </div>
                )}
              </div>
              {f.userId && !isCommish && <div className="relative shrink-0 self-start"><SeatMenu you={f.userId === userId} f={f} leagueId={leagueId} kind={kind} isOwner={isOwner} commissionerUserId={commissionerUserId ?? null} coCommissioners={coCommissioners} /></div>}
              {f.open && f.claimToken && !settingsOnly && <button type="button" onClick={() => sendLink(f)} className={`shrink-0 rounded-full border border-border bg-card px-3 py-1.5 text-[12px] font-bold text-primary ${FOCUS}`}>Send Link</button>}
            </div>
            {multiTeam && f.open && managers.length > 0 && <div className="mt-2"><AssignSeat leagueId={leagueId} kind={kind} f={f} managers={managers} /></div>}
          </div>
        );
      })}
      </div>
      {!settingsOnly && <TeamlessCoCommissioners leagueId={leagueId} kind={kind} rows={teamlessCo} isOwner={isOwner} />}
      <MembersSettings leagueId={leagueId} kind={kind} state={state} teamCount={teamCount ?? null} teams={franchises.length} teamRange={teamRange} emailOff={settingsOnly ? undefined : emailOff} multiTeam={multiSwitchElsewhere ? undefined : multiTeam} />
    </div>
  );
}

/**
 * The commissioner's menu on a claimed seat: the MembersPanel actions, same routes and confirm prompts. Permissions
 * come from ids (the league's commissioner and co-commissioner lists), never the chip labels. Shared by the desktop MembersTable and the phone
 * MembersPanel rows. The menu sits in the row's trailing cell so it moves with the row; it flips above near the bottom of the window and closes on scroll.
 */
export function SeatMenu({ you, f, leagueId, kind, isOwner, commissionerUserId, coCommissioners, float = false }: { /** The menu sits on the window, so a card or table that clips its corners never cuts it (it closes on scroll either way). */ float?: boolean; you: boolean; f: F; leagueId: string; kind: string; isOwner: boolean; commissionerUserId: string | null; coCommissioners: string[] }) {
  const pop = usePopover();
  const [up, setUp] = useState(false);
  const [at, setAt] = useState<CSSProperties>();
  const { unassign, remove, co, stepDown, transfer } = useSeatActions(leagueId, kind);
  const { open: isOpen, close } = pop;
  useEffect(() => {
    if (!isOpen) return;
    const shut = () => close(false);
    window.addEventListener("scroll", shut, { capture: true, passive: true });
    window.addEventListener("resize", shut);
    return () => { window.removeEventListener("scroll", shut, { capture: true }); window.removeEventListener("resize", shut); };
  }, [isOpen, close]);
  if (!f.userId || f.userId === commissionerUserId) return null; // Nothing to do to the commissioner's own seat here.
  const isCo = coCommissioners.includes(f.userId);
  const seat = { id: f.id, name: f.name, userId: f.userId };
  const runs: Record<SeatActionKey, () => unknown> = { makeCommissioner: () => transfer(seat), coCommissioner: () => co(seat, !isCo), stepDown: () => stepDown(), openTeam: () => unassign(seat), remove: () => remove(seat) };
  // Which actions, in which order: the shared rule the app's Members screen reads too.
  const items = seatActions({ seatUserId: f.userId, viewerUserId: you ? f.userId : null, commissionerUserId, coCommissioners, isOwner }).map((a) => ({ ...a, run: runs[a.key] }));
  const toggle = () => {
    const el = pop.triggerRef.current;
    if (el && !isOpen) {
      // Flip above when the menu would pass the window's bottom or the members card's bottom.
      const card = float ? null : el.closest("[data-members-card]")?.getBoundingClientRect();
      const floor = Math.min(window.innerHeight, card ? card.bottom : Infinity);
      const r = el.getBoundingClientRect();
      const above = r.bottom + 4 + items.length * 34 + 16 > floor;
      setUp(above);
      if (float) setAt({ right: document.documentElement.clientWidth - r.right, ...(above ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
    }
    pop.toggle();
  };
  return (
    <>
      <button ref={pop.triggerRef} type="button" onClick={toggle} aria-label="Manage team" aria-haspopup="menu" aria-expanded={isOpen} className={`flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted ${FOCUS}`}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
      </button>
      {isOpen && (
        <div ref={pop.panelRef} role="menu" tabIndex={-1} aria-label={`Manage ${f.name}`} style={float ? at : undefined} className={`${float ? "fixed text-left font-normal" : `absolute right-0 ${up ? "bottom-full mb-1" : "top-full mt-1"}`} z-50 w-56 rounded-lg border border-border bg-background p-1 text-[13px] shadow-lg outline-none`}>
          {items.map((it, i) => (
            <button key={it.label} type="button" role="menuitem" data-autofocus={i === 0 ? true : undefined} onClick={() => { close(false); it.run(); }}
              className={`block w-full rounded-[5px] px-2.5 py-[7px] text-left hover:bg-muted ${FOCUS} ${it.danger ? "text-destructive" : "text-foreground"} ${it.rule ? "mt-1 border-t border-border/60" : ""}`}>
              {it.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const DOT: Record<Activity, string> = { week: "bg-primary", month: "bg-amber-500", older: "bg-muted-foreground/40", never: "bg-muted-foreground/40" };

/** The team logo or initials, with a dot for how recently the manager was on (green this week, gold this month, grey longer). */
function SeatAvatar({ f, commish, activity }: { f: F; commish: boolean; activity: Activity | null }) {
  // The reigning champion's circle wears the gold ring (reigningChampion.ts).
  const ring = useChampionRing(f.id, 36);
  if (!f.userId) return <span aria-hidden className="h-9 w-9 shrink-0 rounded-full border-[1.5px] border-dashed border-muted-foreground/40" />;
  return (
    <span className="relative h-9 w-9 shrink-0" title={ring ? "Reigning Champion" : undefined}>
      {f.logoUrl
        ? <img src={f.logoUrl} alt="" className={`h-9 w-9 rounded-full object-cover${ring ? ` ${ring}` : ""}`} />
        : <span aria-hidden className={`flex h-9 w-9 items-center justify-center rounded-full text-[11px] font-bold ${ring ? `${ring} ` : ""}${commish ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"}`}>{teamInitials(f.name)}</span>}
      {activity && <span aria-hidden className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${DOT[activity]}`} />}
    </span>
  );
}

/** League Health: seats claimed, split by who was on this week, plus how many teams have keepers in. */
function HealthBar({ h, keeperStatus, keepers }: { h: MemberHealth; keeperStatus: KeeperStatus | null; keepers: { set: number; of: number } }) {
  const pct = (n: number) => (h.total > 0 ? `${(n / h.total) * 100}%` : "0%");
  return (
    <div className="border-b border-border/70 px-4 py-3 text-sm">
      <div className="flex items-baseline justify-between gap-2"><span className="font-semibold">{h.claimed} of {h.total} Teams Claimed</span><span className="text-[12px] tabular-nums text-muted-foreground">{h.total > 0 ? Math.round((h.claimed / h.total) * 100) : 0}%</span></div>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${h.active} active this week, ${h.quiet} quiet, ${h.open} open`}>
        <span className="h-full bg-primary" style={{ width: pct(h.active) }} />
        <span className="h-full bg-amber-500" style={{ width: pct(h.quiet) }} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-primary" />Active This Week <b className="tabular-nums text-foreground">{h.active}</b></span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-500" />Quiet <b className="tabular-nums text-foreground">{h.quiet}</b></span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm border border-border bg-muted" />Open <b className="tabular-nums text-foreground">{h.open}</b></span>
      </div>
      {keeperStatus && h.keepersSet != null && (
        <div className="mt-2 text-[12px] text-muted-foreground"><b className="text-foreground">Keepers:</b> {keepers.set} of {keepers.of} {keepers.of === 1 ? "team" : "teams"} set, {keeperStatus.count} each, due {fmtDay(keeperStatus.deadline)}, {KEEPER_DEADLINE_TIME}</div>
      )}
    </div>
  );
}
