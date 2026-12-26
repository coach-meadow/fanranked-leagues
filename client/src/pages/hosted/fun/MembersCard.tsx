/**
 * The desktop League tab's Members card: a row per team with its picture and who runs
 * it. Every member reads that much. The commissioner's version adds what the server sends a commissioner alone (when each
 * manager was last on, keepers in, an open team's claim link and its manager on the old host) and every seat action the
 * phone's MembersPanel has. The other formats' League tab keeps MembersTable; the phone keeps MembersList and MembersPanel.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { timeAgo } from "@/components/player/shared";
import { coManagersLine } from "@shared/hosted/coManagers";
import { KEEPER_DEADLINE_TIME } from "@shared/hosted/keeperCost";
import { buildMemberRows, keeperChipOf, keepersSetOf, seatsLine, seatsTitle } from "@shared/hosted/membersRows";
import { EMAIL_NOT_SHOWN, SHOW_EMAIL_HINT, SHOW_EMAIL_LABEL, type MemberEmailsPayload } from "@shared/hosted/memberEmail";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, fmtDay } from "./AppShell";
import { CardHead, DeskTable, type Col, type DeskRow, type DeskSort } from "./DesktopShell";
import { AssignSeat, MembersSettings, SeatMenu, TeamlessCoCommissioners, seatedManagers, useSendClaimLink } from "./MembersPanel";
import { InfoPop, MY_ROW, useFramePad, useLeagueFrame } from "./leagueFrame";
import { TeamMark } from "./leagueTeamParts";
import { RankNum } from "./teamRows";
import type { seasonSeatProps } from "./seatProps";

type Seats = ReturnType<typeof seasonSeatProps>;
const emailsKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/fun/member-emails`;

/** The member's own switch for this league: their email shows to its other members, and to nobody else. */
function ShowMyEmail({ leagueId, on, pad }: { leagueId: string; on: boolean; pad: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (show: boolean) => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/show-email`, { show });
      await qc.invalidateQueries({ queryKey: [emailsKey(leagueId)] });
      toast({ title: show ? "Your league can see your email" : "Your email is hidden" });
    } catch { toast({ title: "Your choice did not save", variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className={`flex items-center gap-2 border-b border-border/70 ${pad} py-2.5 text-[13px]`}>
      <label className="inline-flex items-center gap-2 font-semibold"><input type="checkbox" checked={on} disabled={busy} onChange={(e) => save(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" />{SHOW_EMAIL_LABEL}</label>
      <InfoPop label="Who sees your email">{SHOW_EMAIL_HINT}</InfoPop>
    </div>
  );
}

type DiscordMember = { franchiseId: string; linked: boolean; inServer: boolean | null };

/** Each team's season beside who runs it: the Members screen's own columns. */
export interface MemberSeason {
  /** The standings' order, first place first. */ order: string[];
  /** Null before a game counts, where nobody has a place. */ place: (fid: string) => number | null;
  /** The record, or season points in a league with none. */ recordLabel: string; record: (fid: string) => string;
  /** The Last 5 dots; none in a league with no matchups. */ last5?: (fid: string) => ReactNode;
  moves: (fid: string) => number;
  waiver: { label: string; text: (fid: string) => string; value: (fid: string) => number | null } | null;
}

export function MembersCard({ seats, isCommissioner, myFranchiseIds, readsEmails = false, onTeam, season, back, phone = false }: { /** The phone's screen: a row per team, who runs it and their email under its name. */ phone?: boolean; /** The full screen: the season's columns, and the way back in the head. */ season?: MemberSeason; back?: ReactNode; seats: Seats; isCommissioner: boolean; myFranchiseIds: (string | null | undefined)[]; /** A signed-in person with a seat here asks for the emails members chose to show; the sample league and visitors never do. */ readsEmails?: boolean; onTeam?: (fid: string) => void }) {
  const { leagueId, kind, isOwner, commissionerUserId, coCommissioners, keeperStatus, multiTeam } = seats;
  const franchises: any[] = seats.franchises ?? [];
  const pad = useFramePad();
  const narrow = useLeagueFrame() === "open";
  const sendLink = useSendClaimLink(seats.leagueName);
  // Discord: the league's owner sees who has linked and joined the league server.
  const dq = useQuery<{ enabled: boolean; members: DiscordMember[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/discord/members`], enabled: isOwner, staleTime: 60_000 });
  const discord = new Map((dq.data?.enabled ? dq.data.members : []).map((x) => [x.franchiseId, x] as [string, DiscordMember]));
  // The server answers with only the emails this reader may have; until it does, and for anyone it refuses, no column.
  const eq = useQuery<MemberEmailsPayload>({ queryKey: [emailsKey(leagueId)], enabled: readsEmails, staleTime: 60_000 });
  const mail = readsEmails && eq.data?.canShow ? eq.data : null;
  const byId = new Map(franchises.map((f) => [f.id, f] as [string, any]));
  const managers = seatedManagers(franchises);
  const keepers = keepersSetOf(franchises);
  const open = (f: any) => (f.house ? "The computer drafts this team" : <>Open{f.previousManager && <span className="mt-0.5 block text-[12px] font-normal text-muted-foreground">{f.previousManager.name} on {f.previousManager.host}</span>}</>);
  const inDiscord = (id: string) => { const x = discord.get(id); return x && (x.inServer ? "In Discord" : x.linked ? "Linked, Not in Server" : "No Discord"); };

  const [sort, setSort] = useState<DeskSort>({ key: "n", dir: "asc" });
  const onSort = (key: string) => setSort((x) => (x.key === key ? { key, dir: x.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "n" ? "asc" : "desc" }));

  const members = buildMemberRows({ franchises, commissionerUserId, coCommissioners, myFranchiseIds });
  if (season) {
    const at = new Map(season.order.map((id, i) => [id, i] as const));
    const spot = (id: string) => at.get(id) ?? season.order.length;
    const figure = (id: string) => (sort.key === "moves" ? season.moves(id) : sort.key === "waiver" ? season.waiver?.value(id) ?? null : spot(id));
    // A team with no figure stays last either way; ties keep the standings' order.
    members.sort((a, b) => {
      const x = figure(a.id), y = figure(b.id);
      if (x == null || y == null) return x === y ? spot(a.id) - spot(b.id) : x == null ? 1 : -1;
      return (sort.dir === "asc" ? x - y : y - x) || spot(a.id) - spot(b.id);
    });
  }
  const rows: DeskRow[] = members.map((r) => {
    const f = byId.get(r.id);
    const under = [season ? null : r.role, coManagersLine(r.coManagers), inDiscord(r.id)].filter(Boolean);
    const chip = keeperStatus && (f.userId || f.holdsPlayers) ? keeperChipOf(f) : null;
    // A long address breaks at its @ first.
    const shown = (mail?.emails[r.id] ?? []).map((e) => { const [name, ...host] = e.split("@"); return <a key={e} href={`mailto:${e}`} className="block whitespace-normal font-normal leading-tight text-primary [overflow-wrap:anywhere] hover:underline">{name}<wbr />@{host.join("@")}</a>; });
    const manager = (
      <span className={`block whitespace-normal leading-tight [overflow-wrap:anywhere] ${!r.open ? "" : season ? "font-semibold text-[#B42318] dark:text-red-400" : "text-muted-foreground"}`} data-testid={r.open ? "member-open-line" : undefined}>
        {r.open ? open(f) : r.manager || (season ? "-" : "")}
        {under.map((t, i) => <span key={i} className="mt-0.5 block text-[12px] font-normal text-muted-foreground">{t}</span>)}
        {(narrow || season) && shown.length > 0 && <span className="mt-0.5 block text-[12px]">{shown}</span>}
      </span>
    );
    return {
      key: r.id, className: r.you ? MY_ROW : "",
      cells: {
        ...(season ? {
          n: <RankNum n={season.place(r.id) ?? "-"} />, role: r.role ?? "-", record: <b className="tabular-nums">{season.record(r.id)}</b>,
          last5: season.last5?.(r.id), moves: season.moves(r.id), waiver: season.waiver?.text(r.id) ?? "",
        } : {}),
        team: <TeamMark sub={phone ? <>{manager}{isCommissioner && chip && <span className="mt-0.5 block">{chip.label}</span>}</> : undefined} id={r.id} name={f.name} logo={f.logoUrl} size={phone ? 36 : season ? 30 : narrow ? 26 : 32} muted={r.open && !season} onTeam={onTeam} />,
        manager,
        email: shown.length ? shown : r.open ? "" : <span className="font-normal text-muted-foreground">{EMAIL_NOT_SHOWN}</span>,
        keepers: chip ? <span className={`whitespace-normal ${chip.set ? "" : "text-muted-foreground"}`}>{chip.label}</span> : "",
        active: (
          <span className="flex items-center justify-end gap-1.5">
            {f.open && f.claimToken ? <SmallButton variant="outline" size="xs" onClick={() => sendLink(f)}>Send Link</SmallButton>
              : f.userId && <span className="whitespace-normal">{f.lastActiveAt ? timeAgo(f.lastActiveAt) : "Not Yet"}</span>}
            {season ? null : f.userId && f.userId !== commissionerUserId ? <SeatMenu float you={f.userId === seats.userId} f={f} leagueId={leagueId} kind={kind} isOwner={isOwner} commissionerUserId={commissionerUserId ?? null} coCommissioners={coCommissioners} />
              : f.userId && <span aria-hidden className="w-7 shrink-0" />}
          </span>
        ),
        menu: season && f.userId && f.userId !== commissionerUserId ? <SeatMenu float you={f.userId === seats.userId} f={f} leagueId={leagueId} kind={kind} isOwner={isOwner} commissionerUserId={commissionerUserId ?? null} coCommissioners={coCommissioners} /> : "",
      },
      after: isCommissioner && multiTeam && f.open && managers.length > 0
        ? <div className={`${pad} border-b border-border/70 pb-2.5 pt-1`}><div className="max-w-[360px]"><AssignSeat leagueId={leagueId} kind={kind} f={f} managers={managers} /></div></div> : undefined,
    };
  });
  const cols: Col[] = [
    ...(season ? [{ key: "n", label: "#", width: "56px" }] : []),
    { key: "team", label: "Team", noSort: true }, { key: "manager", label: "Manager", noSort: true },
    ...(season ? [{ key: "role", label: "Role", noSort: true }, { key: "record", label: season.recordLabel, align: "r" as const, noSort: true },
      ...(season.last5 ? [{ key: "last5", label: "Last 5", align: "r" as const, noSort: true, width: "104px" }] : []),
      { key: "moves", label: "Moves", align: "r" as const }, ...(season.waiver ? [{ key: "waiver", label: season.waiver.label, align: "r" as const }] : [])] : []),
    // The side rail has no room for a third column: an email shows under its manager there.
    ...(mail && !narrow && !season ? [{ key: "email", label: "Email" }] : []),
    ...(isCommissioner && keeperStatus ? [{ key: "keepers", label: "Keepers", noSort: true }] : []),
    ...(isCommissioner ? [{ key: "active", label: "Last Active", align: "r" as const, noSort: true }, ...(season && rows.some((r) => r.cells.menu) ? [{ key: "menu", label: "", align: "r" as const, noSort: true, width: "52px" }] : [])] : []),
  ];
  const note = (body: ReactNode) => <p className={`${pad} border-b border-border/70 py-2.5 text-[12px] text-muted-foreground last:border-b-0`}>{body}</p>;
  return (
    <div data-testid="members-card">
      <CardHead title="Members" right={<><span className="text-[12px] tabular-nums text-muted-foreground">{season ? seatsTitle(franchises) : seatsLine(franchises)}</span>{back}</>} />
      {rows.length === 0 ? note("Nobody yet.") : phone ? rows.map((r) => (
        <div key={r.key}>
          <div className={`flex items-center gap-2.5 border-b border-border/70 py-2.5 text-[13px] ${r.className ? `${r.className} px-2` : ""}`} data-testid="phone-member-row">
            <div className="min-w-0 flex-1">{r.cells.team}</div>
            {isCommissioner && <div className="shrink-0 text-[12px] font-normal tabular-nums text-muted-foreground">{r.cells.active}</div>}
          </div>
          {r.after}
        </div>
      )) : season ? <div className="[&_td]:!bg-transparent"><DeskTable titleCaseHeads cols={cols} rows={rows} sort={sort} onSort={onSort} /></div>
        : <DeskTable titleCaseHeads cols={cols} rows={rows} />}
      {mail && mail.showing != null && <ShowMyEmail leagueId={leagueId} on={mail.showing} pad={pad} />}
      {isCommissioner && <>
        {keeperStatus && note(<><b className="font-semibold text-foreground">Keepers</b> {keepers.set} of {keepers.of} {keepers.of === 1 ? "team" : "teams"} set, {keeperStatus.count} each, due {fmtDay(keeperStatus.deadline)}, {KEEPER_DEADLINE_TIME}</>)}
        <TeamlessCoCommissioners desk leagueId={leagueId} kind={kind} rows={seats.teamlessCo} isOwner={isOwner} pad={pad} />
        <MembersSettings desk leagueId={leagueId} kind={kind} state={seats.state} teamCount={seats.teamCount} teams={franchises.length} teamRange={seats.teamRange} emailOff={seats.emailOff} multiTeam={multiTeam} />
      </>}
    </div>
  );
}
