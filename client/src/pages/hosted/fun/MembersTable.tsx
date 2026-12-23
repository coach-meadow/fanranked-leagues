/**
 * Members table: the desktop League tab's Members card for every member of a fun
 * league. One row per seat: #, Team, Manager, Role, Draft, and a trailing column that holds the commissioner's
 * seat menu (or an Invite link on an open seat). The phone keeps MembersList and MembersPanel.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { Card, CardHead, DeskButton } from "./DesktopShell";
import { InviteSheet } from "./InviteSheet";
import { SeatMenu, TeamlessCoCommissioners, type TeamlessCo } from "./MembersPanel";
import { Sheet } from "./Sheet";
import { EmailLeagueForm } from "./EmailLeagueForm";
import { FOCUS } from "./AppShell";
import { buildMemberRows, distinctManagers, seatsLine, sortNote, type MemberFranchise, type MemberRow } from "@shared/hosted/membersRows";
import { coManagersLine } from "@shared/hosted/coManagers";
import { useChampionRing } from "./reigningChampion";
import { useSiteEmails } from "./PushSettings";

type TableFranchise = MemberFranchise & { claimToken?: string | null };
type DiscordMember = { franchiseId: string; linked: boolean; inServer: boolean | null };

const GRID = { gridTemplateColumns: "36px minmax(0,2.2fr) minmax(0,1.6fr) minmax(0,1.2fr) minmax(0,0.9fr) 40px" };
const GRID_NO_DRAFT = { gridTemplateColumns: "36px minmax(0,2.2fr) minmax(0,1.6fr) minmax(0,1.2fr) 40px" };

export function MembersTable({ leagueId, kind, leagueName, inviteCode, franchises, draftOrder, commissionerUserId, coCommissioners, isCommissioner, isOwner, myFranchiseIds, onOpenTeam, canInvite = true, draftKind = true, bare = false, discordEnabled = false, teamlessCo, children }: {
  leagueId: string;
  kind: string;
  leagueName: string;
  inviteCode: string;
  franchises: TableFranchise[];
  /** meta.draft.draftOrder: franchise ids in pick order once a draft is scheduled. */
  draftOrder?: string[] | null;
  commissionerUserId?: string | null;
  coCommissioners?: string[] | null;
  isCommissioner: boolean;
  /** The league's owner: only they hand the league over or name co-commissioners (as in MembersPanel). */
  isOwner: boolean;
  myFranchiseIds: (string | null | undefined)[];
  /** Opens a team's page, the way the standings names do. Plain text when absent. */
  onOpenTeam?: (franchiseId: string) => void;
  /** False once every seat is claimed (the header Invite button hides). */
  canInvite?: boolean;
  /** Draft leagues show seats and the Draft column; pick pools (One and Done, October Box) count members and drop it. */
  draftKind?: boolean;
  /** Inside another card (One and Done's Standings card view tab): no card and no title, the count and buttons as a strip. */
  bare?: boolean;
  /** meta.league.discord.enabled: the owner sees each member's Discord status in the Manager cell. */
  discordEnabled?: boolean;
  /** meta.teamlessCoCommissioners: co-commissioners who own no team here, listed under the table. */
  teamlessCo?: TeamlessCo[] | null;
  /** Commissioner settings that sit under the table (multiple teams per manager). */
  children?: ReactNode;
}) {
  const [invite, setInvite] = useState(false);
  const [email, setEmail] = useState(false);
  const messageTitle = useSiteEmails() ? "Email the League" : "Message the League";
  // Draft leagues fall back to seat order (their seat rows predate the managers and no claim time is stored);
  // pick pools make the row when a member joins, so created_at is the join date there.
  const rows = buildMemberRows({ franchises, draftOrder: draftKind ? draftOrder : null, commissionerUserId, coCommissioners, myFranchiseIds, fallback: draftKind ? "seat" : "join" });
  const byId = new Map(franchises.map((f) => [f.id, f] as [string, TableFranchise]));
  const managers = distinctManagers(franchises);
  const count = draftKind ? seatsLine(franchises) : `${managers} ${managers === 1 ? "member" : "members"}`;
  // Discord: the owner sees who has linked and joined the league server.
  const showDiscord = isOwner && discordEnabled;
  const discordQ = useQuery<{ enabled: boolean; members: DiscordMember[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/discord/members`], enabled: showDiscord, staleTime: 60_000 });
  const discordByFid = new Map<string, DiscordMember>((showDiscord && discordQ.data?.enabled ? discordQ.data.members : []).map((x) => [x.franchiseId, x] as [string, DiscordMember]));
  const grid = draftKind ? GRID : GRID_NO_DRAFT;
  const buttons = (
    <div className="flex shrink-0 gap-2">
      {canInvite && <DeskButton variant="ghost" h={32} onClick={() => setInvite(true)}>Invite</DeskButton>}
      {isCommissioner && <DeskButton variant="ghost" h={32} onClick={() => setEmail(true)}>{messageTitle}</DeskButton>}
    </div>
  );
  const countEl = <span className="font-sans text-[13px] font-normal tabular-nums text-muted-foreground">{count}</span>;

  const body = (
    <div data-members-card>
      {bare
        ? <div className="flex min-h-12 items-center justify-between gap-4 border-b border-border px-6 py-2">{countEl}{buttons}</div>
        : <CardHead title={<span className="flex items-baseline gap-3">Members{countEl}</span>} right={buttons} />}
      <div role="table" aria-label="Members">
        <div role="row" className="grid items-center gap-2.5 border-b border-border bg-muted/40 px-6 py-2 text-[11px] font-bold text-muted-foreground" style={grid}>
          <span role="columnheader">#</span><span role="columnheader">Team</span><span role="columnheader">Manager</span><span role="columnheader">Role</span>{draftKind && <span role="columnheader">Draft</span>}<span role="columnheader" aria-label="Actions" />
        </div>
        {rows.map((r) => (
          <div key={r.id} role="row" className={`grid min-h-[46px] items-center gap-2.5 border-b border-border/60 px-6 py-2 text-[13px] ${r.open ? "bg-muted/20" : ""}`} style={grid}>
            <span role="cell" className="tabular-nums text-muted-foreground">{r.n}</span>
            <span role="cell" className="flex min-w-0 items-center gap-2.5">
              <Avatar r={r} />
              {!r.open && onOpenTeam
                ? <button type="button" onClick={() => onOpenTeam(r.id)} className={`min-w-0 break-words text-left font-bold text-foreground hover:text-primary hover:underline ${FOCUS}`}>{r.team}</button>
                : <span className={`min-w-0 break-words font-bold ${r.open ? "text-muted-foreground" : "text-foreground"}`}>{r.team}</span>}
            </span>
            <span role="cell" className={`min-w-0 break-words ${r.open ? "text-muted-foreground" : "text-foreground"}`}>
              {r.open ? "Waiting for a manager" : r.manager ?? ""}
              {!r.open && <DiscordChip dc={discordByFid.get(r.id)} />}
              {coManagersLine(r.coManagers) && <div className="text-[11px] text-muted-foreground">{coManagersLine(r.coManagers)}</div>}
            </span>
            <span role="cell" className="flex flex-wrap items-center gap-1">
              {r.role && <span className="whitespace-nowrap rounded bg-secondary px-[7px] py-[3px] text-[10px] font-bold text-secondary-foreground">{r.role}</span>}
              {r.you && <span className="rounded bg-primary/10 px-[7px] py-[3px] text-[10px] font-bold text-primary">You</span>}
            </span>
            {draftKind && <span role="cell" className="tabular-nums text-muted-foreground">{r.pick ?? ""}</span>}
            <span role="cell" className="relative flex justify-end">
              {r.open
                ? <button type="button" onClick={() => setInvite(true)} aria-label="Send the invite link" className={`text-[12px] font-bold text-primary hover:underline ${FOCUS}`}>Invite</button>
                : isCommissioner && <SeatMenu you={r.you} f={byId.get(r.id) as TableFranchise} leagueId={leagueId} kind={kind} isOwner={isOwner} commissionerUserId={commissionerUserId ?? null} coCommissioners={coCommissioners ?? []} />}
            </span>
          </div>
        ))}
      </div>
      {rows.length === 0 && <div className="px-6 pt-3 text-[13px] text-muted-foreground">Nobody yet.</div>}
      {isCommissioner && <TeamlessCoCommissioners leagueId={leagueId} kind={kind} rows={teamlessCo} isOwner={isOwner} pad="px-6" />}
      {children}
      <div className="px-6 pb-4 pt-3 text-[12px] text-muted-foreground">{sortNote(draftKind)}</div>
      {invite && <InviteSheet leagueName={leagueName} code={inviteCode} teams={draftKind ? franchises.map((f) => ({ id: f.id, name: f.name, open: !f.userId, claimToken: f.claimToken ?? null })) : undefined} onClose={() => setInvite(false)} />}
      {email && (
        <Sheet title={messageTitle} onClose={() => setEmail(false)}>
          <div className="mb-3 text-[12px] text-muted-foreground">Goes to every member's inbox and into league chat. Five per day.</div>
          <EmailLeagueForm leagueId={leagueId} members={managers} onSent={() => setEmail(false)} />
        </Sheet>
      )}
    </div>
  );
  // The seat menu opens inside its row, so the card must not clip it.
  return bare ? body : <Card className="!overflow-visible">{body}</Card>;
}

/** The team's circle; the reigning champion's wears the gold ring (reigningChampion.ts). */
function Avatar({ r }: { r: MemberRow }) {
  const ring = useChampionRing(r.open ? null : r.id, 28);
  const title = ring ? "Reigning Champion" : undefined;
  if (r.open) return <span aria-hidden className="h-7 w-7 shrink-0 rounded-full border border-dashed border-muted-foreground/40 bg-background" />;
  if (r.logoUrl) return <img src={r.logoUrl} alt="" title={title} className={`h-7 w-7 shrink-0 rounded-full object-cover${ring ? ` ${ring}` : ""}`} />;
  return <span aria-hidden title={title} className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${ring ? `${ring} ` : ""}${r.role === "Commissioner" ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground"}`}>{r.initials}</span>;
}

/** The owner's view of a member's Discord status: a small muted chip after the manager's name. */
function DiscordChip({ dc }: { dc?: DiscordMember }) {
  if (!dc) return null;
  return <span className={`ml-2 inline-block whitespace-nowrap rounded px-1.5 py-0.5 align-middle text-[10px] font-bold ${dc.inServer ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>{dc.inServer ? "In Discord" : dc.linked ? "Linked, Not in Server" : "No Discord"}</span>;
}
