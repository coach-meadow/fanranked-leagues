/**
 * My Team Settings on the league's desktop page: Identity as a form with its preview and Notifications
 * as two lists in the navy frame; the summary, Membership and, for a commissioner, the league image in the open rail.
 * What it reads and saves is teamSettingsState.ts, the same as the phone's page and the other formats' (TeamSettings.tsx).
 */
import { useState, type ReactNode } from "react";
import { discordForKind } from "@shared/hosted/discord";
import { CO_MANAGER_COPY } from "@shared/hosted/coManagers";
import { EXPORT_DATASETS, EXPORT_LABELS } from "@shared/hosted/csv";
import { TEAM_NAME_MAX } from "@shared/hosted/names";
import { NOTIFY_TIPS, allNotificationsPatch, switchOn, type NotifyRow } from "@shared/hosted/notifyDefaults";
import { titleCase } from "@shared/hosted/titleCase";
import { apiRequest } from "@/lib/queryClient";
import { gamePages } from "@/lib/gamePages";
import { Switch } from "@/components/ui/switch";
import { SmallButton, FOCUS } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { ColorPicks, DESK_INPUT, DESK_LINK, DeskField, ImageRow, TeamCircle } from "./deskForm";
import { DiscordLinkCard } from "./DiscordLinkCard";
import { GetHelpLink, discordInviteOf } from "./GetHelp";
import { InboxDeskSheet, inboxLine, useInbox } from "./Inbox";
import { FrameBand, InfoPop, LeagueFrameProvider } from "./leagueFrame";
import { LeaveLeague } from "./LeaveLeague";
import { TeamManagersCard } from "./TeamManagers";
import { QuietField } from "./TeamSettings";
import { teamInitials } from "./teamInitials";
import { teamSheetGroups } from "./teamSheet";
import { COLOR_NOTE, DEVICE_ROW, NAME_RULES, cleanAbbrev, noPushReason, squareBlob, uploadImage, useTeamColorPick, useTeamSettings, type Run, type TeamSettingsMeta } from "./teamSettingsState";

type Mine = TeamSettingsMeta["franchises"][number];
type TeamLine = { value: string; sub: string };

function IdentityCard({ leagueId, mine, line, busy, run }: { leagueId: string; mine: Mine; line?: TeamLine; busy: boolean; run: Run }) {
  const [name, setName] = useState(mine.name);
  const [abbrev, setAbbrev] = useState(mine.abbrev ?? "");
  const color = useTeamColorPick({ leagueId, saved: mine.color ?? null, busy, run });
  const base = `/api/hosted/leagues/${leagueId}/fun/team`;
  const circle = (size: number) => <TeamCircle size={size} initials={teamInitials(mine.name)} logo={mine.logoUrl ?? null} color={color.shown} />;
  const unchanged = name.trim() === mine.name && abbrev === (mine.abbrev ?? "");
  return (
    <Card>
      <CardHead title="Identity" right={<span className="text-[12px] text-muted-foreground">Everyone in the league sees these</span>} />
      <div className="space-y-3.5 border-b border-border px-5 py-3.5">
        <ImageRow circle={circle(60)} has={!!mine.logoUrl} busy={busy} onPick={(f) => void run(async () => uploadImage(`${base}/logo`, await squareBlob(f)), "Team image saved")} onClear={() => void run(() => apiRequest("DELETE", `${base}/logo`, {}), "Team image removed")} />
        <div className="grid grid-cols-[minmax(0,1fr)_150px] gap-3.5">
          <DeskField label="Team Name" right={`${name.length} of ${TEAM_NAME_MAX}`}><input value={name} maxLength={TEAM_NAME_MAX} onChange={(e) => setName(e.target.value)} className={DESK_INPUT} /></DeskField>
          <DeskField label="Abbreviation" right={`${abbrev.length} of 4`}><input value={abbrev} maxLength={4} onChange={(e) => setAbbrev(cleanAbbrev(e.target.value))} className={DESK_INPUT} /></DeskField>
        </div>
        <div className="flex items-center gap-3.5"><SmallButton disabled={busy || !name.trim() || unchanged} onClick={() => run(() => apiRequest("PUT", base, { name: name.trim(), abbrev }), "Team saved")}>Save name</SmallButton><span className="inline-flex items-center gap-2 text-[12px] font-semibold text-muted-foreground">Name Rules<InfoPop label="Name rules">{NAME_RULES}</InfoPop></span></div>
      </div>
      <div className="space-y-3.5 px-5 py-3.5">
        <div className="flex items-center gap-2 text-[13px]"><b className="font-semibold">Team Color</b><InfoPop label="About team color">{COLOR_NOTE} It saves as you pick it.</InfoPop></div>
        <div className="flex items-center gap-3.5 rounded-lg border border-l-[5px] border-border py-3 pl-3.5 pr-3.5" style={{ borderLeftColor: color.shown ?? "hsl(var(--secondary))" }}>
          {circle(46)}
          <div className="min-w-0"><div className="font-display text-[26px] leading-none text-secondary dark:text-foreground [overflow-wrap:anywhere]">{mine.name}</div>{line && <div className="mt-1 text-[13px] tabular-nums"><b className="font-semibold text-primary">{line.value}</b> <span className="text-muted-foreground">{line.sub}</span></div>}</div>
        </div>
        <ColorPicks shown={color.shown} onPick={color.save} onMove={color.setDraft} pick={color.pick} />
      </div>
    </Card>
  );
}

const Row = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <div className="flex items-center gap-3 border-b border-border/70 px-5 py-1.5 text-[13px]"><span className="flex min-w-0 flex-1 items-center gap-2">{label}{hint && <InfoPop label={`About ${label}`}>{hint}</InfoPop>}</span>{children}</div>
);
const ListHead = ({ title, note, count }: { title: string; note: string; count: string }) => <FrameBand>{title}<InfoPop label={`About ${title}`}>{note}</InfoPop><span className="ml-auto font-normal tabular-nums text-muted-foreground">{count}</span></FrameBand>;

export function TeamSettingsDesk({ meta: m, line, exports, seg }: { meta: unknown; /** The team's record and place. */ line?: TeamLine; /** A member's CSV files; the commissioner's are in League Settings. */ exports: boolean; /** The My Team and League Settings switch; none for a manager. */ seg: ReactNode | null }) {
  const meta = m as TeamSettingsMeta;
  const { league } = meta;
  const { mine, kind, who, emails, prefs, busy, run, savePrefs, flip, all, device, alerts, email, push, seats, expBusy, exportCsv } = useTeamSettings(meta, { readSeats: true });
  const inbox = useInbox(league.id);
  const [inboxOpen, setInboxOpen] = useState(false);
  const inboxEmpty = gamePages(kind)?.inboxEmpty;
  const sw = (list: "alerts" | "email" | "push", r: NotifyRow) => <Switch data-no-touch-target aria-label={r.label} disabled={busy} checked={switchOn(prefs, { list, key: r.key })} onCheckedChange={(v) => void flip(list === "alerts" ? { [r.key]: v } : { [list]: { [r.key]: v } }, v)} />;
  const rows = (list: "alerts" | "email" | "push", from: NotifyRow[]) => from.map((r) => <Row key={r.key} label={r.label} hint={r.hint}>{sw(list, r)}</Row>);
  const noPush = noPushReason(device);
  const pushSays = device.on ? all.lists.push.label : "Off on This Device";
  const you = seats.data?.ready ? seats.data.managers.find((x) => x.you) : null;
  const seatLine = seats.data?.ready ? `${seats.data.managers.length} of ${seats.data.max + 1} seats` : null;
  const summary = teamSheetGroups({
    team: mine ? { name: mine.name, abbrev: mine.abbrev ?? "", color: mine.color ?? null } : null,
    notify: { all: all.label, alerts: all.lists.alerts.label, email: emails ? all.lists.email.label : null, push: pushSays },
    quiet: { from: prefs.push.quietFrom, to: prefs.push.quietTo },
    managers: seats.data?.ready ? { count: seats.data.managers.length, seats: seats.data.max + 1, role: you?.role === "co_manager" ? CO_MANAGER_COPY.coManagerRole : CO_MANAGER_COPY.ownerRole } : null,
  });
  const twoAcross = "grid grid-cols-2 [&>*:nth-child(odd)]:border-r [&>*:nth-child(odd)]:border-r-border";
  return (
    <section id="settings-page" style={{ scrollMarginTop: 65 }}>
      {seg && <div className="shf" style={{ minHeight: 0 }}><div className="shf-bar" style={{ borderBottom: 0, borderRadius: 9 }}>{seg}<div className="shf-slot"><span className="shf-saves">Each change saves as you make it.</span></div></div></div>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_350px]">
        <LeagueFrameProvider value="navy">
          <div className="min-w-0">
            {mine && <IdentityCard key={`${mine.id}:${mine.name}:${mine.abbrev ?? ""}`} leagueId={league.id} mine={mine} line={line} busy={busy} run={run} />}
            <Card>
              <CardHead title="Notifications" info={<><span>{NOTIFY_TIPS.all}</span><span>Each switch saves as you flip it.</span></>} right={<><span className="text-[12px] tabular-nums text-muted-foreground">{all.label}</span><label className="flex items-center gap-2 text-[12px]">All Notifications<Switch data-no-touch-target aria-label="All Notifications" className="data-[state=unchecked]:bg-white/25" disabled={busy} checked={all.allOn} onCheckedChange={(next) => void savePrefs(allNotificationsPatch(kind, next, who), next ? "All notifications on" : "All notifications off")} /></label></>} />
              <div className={emails ? "grid grid-cols-2" : ""}>
                <div className={emails ? "border-r border-border" : ""}><ListHead title="In App and Push" note={NOTIFY_TIPS.alerts} count={all.lists.alerts.label} />{rows("alerts", alerts)}</div>
                {emails && <div><ListHead title="Email" note={NOTIFY_TIPS.email} count={all.lists.email.label} />{rows("email", email)}</div>}
              </div>
              <ListHead title="Push" note={NOTIFY_TIPS.push} count={pushSays} />
              <Row label={DEVICE_ROW.label} hint={noPush ?? DEVICE_ROW.hint}>{noPush ? <span className="py-0.5 text-muted-foreground">Not here</span> : <Switch data-no-touch-target aria-label={DEVICE_ROW.label} checked={!!device.on} disabled={device.busy} onCheckedChange={(v) => { if (!device.busy) void device.flip(v); }} />}</Row>
              <div className={twoAcross}>{rows("push", push)}{push.length % 2 === 1 && <div className="border-b border-border/70" />}</div>
              <div key={`${prefs.push.quietFrom}-${prefs.push.quietTo}`} className="grid grid-cols-2 gap-3 border-b border-border px-5 py-3.5">
                <QuietField desk label="Quiet From (Eastern)" aria="Quiet from" value={prefs.push.quietFrom} save={(v) => void savePrefs({ push: { quietFrom: v } }, "Quiet hours saved")} />
                <QuietField desk label="Quiet Until" aria="Quiet until" value={prefs.push.quietTo} save={(v) => void savePrefs({ push: { quietTo: v } }, "Quiet hours saved")} />
              </div>
              {discordForKind(kind) && <DiscordLinkCard frame="desk" leagueId={league.id} isCommissioner={meta.isCommissioner} />}
              <div className="flex items-center gap-4 px-5 py-2.5 text-[13px]"><b className="w-[136px] shrink-0 font-semibold">Notifications Inbox</b><span className="min-w-0 flex-1 text-muted-foreground">{inbox.isLoading ? "Loading" : inboxLine(inbox.data?.items ?? [])}</span><button type="button" data-no-touch-target className={DESK_LINK} onClick={() => setInboxOpen(true)}>Open</button></div>
            </Card>
          </div>
        </LeagueFrameProvider>
        <LeagueFrameProvider value="open">
          <div className="min-w-0">
            <Card>
              <CardHead title={mine?.name ?? league.name} />
              {mine && <div className="border-b border-border/70 py-2 text-[13px] tabular-nums text-muted-foreground">{[mine.abbrev, line?.value].filter(Boolean).join(", ") || league.name}</div>}
              {summary.map((g) => <div key={g.title}><FrameBand>{g.title}</FrameBand>{g.rows.map(([k, v]) => <div key={k} className="flex items-baseline justify-between gap-3.5 border-b border-border/70 py-2 text-[13px]"><span className="text-muted-foreground">{k}</span><b className="text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{v}</b></div>)}</div>)}
              <div className="py-2.5"><GetHelpLink leagueName={league.name} discordUrl={discordInviteOf(league)} look={{ className: DESK_LINK, icon: null }} /></div>
            </Card>
            {mine && (
              <Card>
                <CardHead title="Membership" info={you?.role === "co_manager" ? CO_MANAGER_COPY.coManagerNote : CO_MANAGER_COPY.note} right={seatLine ? <span className="text-[12px] tabular-nums text-muted-foreground">{seatLine}</span> : undefined} />
                <TeamManagersCard leagueId={league.id} franchiseId={mine.id} look="desk" />
                {exports && <div className="py-3.5"><div className="mb-2 text-[12px] font-semibold text-muted-foreground">Export a CSV File</div><div className="grid grid-cols-2 gap-[7px]">{EXPORT_DATASETS.map((d) => <button key={d} type="button" data-no-touch-target disabled={expBusy != null} onClick={() => exportCsv(d)} className={`rounded-[7px] border border-border bg-background px-2.5 py-2 text-left text-[12px] font-semibold text-primary hover:bg-muted disabled:opacity-60 ${FOCUS}`}>{expBusy === d ? "Preparing" : titleCase(EXPORT_LABELS[d])}</button>)}</div></div>}
                <FrameBand>Leave League</FrameBand>
                <LeaveLeague look="desk" leagueId={league.id} leagueName={league.name} isCommissioner={!!meta.isOwner} coCommissioner={!!meta.isCommissioner && !meta.isOwner && (meta.myFranchiseIds?.length ?? 1) <= 1} hasTeam />
              </Card>
            )}
            {meta.isCommissioner && (
              <Card>
                <CardHead title="League Image" right={<span className="text-[12px] text-muted-foreground">Commissioner</span>} />
                <div className="py-3.5"><ImageRow circle={<TeamCircle size={56} initials={teamInitials(league.name)} logo={league.logoUrl ?? null} color={null} />} has={!!league.logoUrl} busy={busy} onPick={(f) => void run(async () => uploadImage(`/api/hosted/leagues/${league.id}/fun/league/logo`, await squareBlob(f)), "League image saved")} /></div>
              </Card>
            )}
          </div>
        </LeagueFrameProvider>
      </div>
      {inboxOpen && <InboxDeskSheet leagueId={league.id} emptyLine={inboxEmpty} seen={Infinity} onClose={() => setInboxOpen(false)} />}
    </section>
  );
}
