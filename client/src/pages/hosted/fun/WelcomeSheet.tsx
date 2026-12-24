import { siteName } from "../../../../../league-site/identity";
/**
 * Welcome sheet: the first thing a manager sees
 * after joining or claiming a team. Name the team, add a logo, pick what to be
 * told about, see when the draft is, done. Every field is also on the Settings
 * tab; this just puts them in front of the person once.
 *
 * Oct 27 2026: a navy head, the team name at full width
 * with the logo beside it, and for a public room its draft box (seats and clock
 * from `roomWelcome`) and the alerts a best ball draft has.
 */
import { useRef, useState, type ReactNode } from "react";
import { Camera, X } from "lucide-react";
import { trackWelcomeDone } from "@/lib/analytics";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { SwitchRow } from "@/components/ui/switch-row";
import { invalidateLeague } from "./leagueKeys";
import { TEAM_NAME_MAX, NAME_MIN } from "@shared/hosted/names";
import type { RoomWelcome } from "@shared/hosted/publicRooms";
import { BigButton, SmallButton, fmtMoney } from "./AppShell";
import { Sheet, inputCls } from "./Sheet";
import { cleanAbbrev, squareBlob, uploadImage } from "./teamSettingsState";
import { ColorPicks, DESK_INPUT, DeskField, ImageRow, TeamCircle } from "./deskForm";
import { FrameSheet } from "./FrameSheet";
import { FrameBand, InfoPop } from "./leagueFrame";
import { Switch } from "@/components/ui/switch";
import { titleCase } from "@shared/hosted/titleCase";
import { draftLine } from "./DraftPanel";
import { DEFAULT_PREFS } from "@shared/hosted/notifyDefaults";
import { bestBallLeagueOn } from "@shared/hosted/bestBallLeague";
import { lineupStep, lineupStepCadence } from "@shared/hosted/join";
import { isPickKind } from "@shared/hosted/funRules";
import { leagueTabFacts } from "./leagueTabs";
import { teamInitials } from "./teamInitials";
import { useSiteEmails } from "./PushSettings";

/** The room's seats as one bar per seat, the filled ones green. */
function SeatBar({ filled, seats }: { filled: number; seats: number }) {
  return (
    <div aria-hidden="true" className="mt-2.5 grid gap-1" style={{ gridTemplateColumns: `repeat(${seats}, minmax(0, 1fr))` }}>
      {Array.from({ length: seats }, (_, i) => <div key={i} className={`h-[7px] rounded ${i < filled ? "bg-primary" : "bg-border"}`} />)}
    </div>
  );
}

export function WelcomeSheet({ meta, onClose, onTeam, desk = false }: { /** The season league's desktop page: your team on the left, your next step and notifications on the right. */ desk?: boolean;  meta: any; onClose: () => void; onTeam?: () => void }) {
  const { league, franchises, myFranchiseId } = meta;
  const room: RoomWelcome | null = meta.roomWelcome ?? null;
  const mine = (franchises ?? []).find((f: any) => f.id === myFranchiseId) ?? null;
  const qc = useQueryClient();
  const { toast } = useToast();
  const prefs = meta.notifyPrefs ?? {};
  const emails = useSiteEmails();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string>(mine?.name ?? "");
  const [abbrev, setAbbrev] = useState<string>(mine?.abbrev ?? "");
  const [color, setColor] = useState<string | null>(mine?.color ?? null);
  // The draft reminder used to ride on League Email: a member who turned that off sees it off (notifyPrefs.prefsOf).
  const [draftReminder, setDraftReminder] = useState<boolean>(prefs.draftReminder ?? (prefs.leagueEmail === false ? false : DEFAULT_PREFS.draftReminder));
  const [lineupAlerts, setLineupAlerts] = useState(prefs.lineupAlerts !== false);
  const [ilAlerts, setIlAlerts] = useState(prefs.ilAlerts !== false);
  // A room's draft: the email when it fills and gets its start (the Draft Room email group), and the slow draft's
  // "You're on the clock" email. Both start on here, so saving the sheet is the member's choice to get them.
  const [draftSet, setDraftSet] = useState(true);
  const [clockEmail, setClockEmail] = useState<boolean>(prefs.slowClockEmail !== false);
  const [busy, setBusy] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const pickLogo = async (f: File) => {
    setLogoBusy(true);
    try { await uploadImage(`/api/hosted/leagues/${league.id}/fun/team/logo`, await squareBlob(f)); invalidateLeague(qc, league.id); toast({ title: "Team image saved" }); }
    catch (e) { toast({ title: "Image not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setLogoBusy(false); }
  };
  // Discord: the OAuth round trip comes back to this page; the league's card picks it up from there.
  const connectDiscord = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", "/api/discord/link/start", { returnTo: window.location.pathname + window.location.search });
      window.location.assign((await r.json()).url);
    } catch (e) { toast({ title: "Could not start", description: errMsg(e), variant: "destructive" }); setBusy(false); }
  };
  const roomAlerts = !!room?.alerts;
  const done = async () => {
    setBusy(true);
    try {
      if (mine && name.trim().length >= NAME_MIN && (name.trim() !== mine.name || abbrev !== (mine.abbrev ?? ""))) await apiRequest("PUT", `/api/hosted/leagues/${league.id}/fun/team`, { name: name.trim(), abbrev });
      if (mine && color !== (mine.color ?? null)) await apiRequest("PUT", `/api/hosted/leagues/${league.id}/fun/team/color`, { color });
      const prefPatch = room
        ? (roomAlerts ? { draftReminder, email: { draft: draftSet }, ...(room.slowDraft ? { slowClockEmail: clockEmail } : {}) } : null)
        : { draftReminder, lineupAlerts, ilAlerts };
      if (prefPatch) await apiRequest("PUT", `/api/hosted/leagues/${league.id}/fun/notify-prefs`, prefPatch);
      invalidateLeague(qc, league.id);
      trackWelcomeDone(String(league.id));
      toast({ title: `Welcome to ${league.name}` });
      onClose();
      onTeam?.();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const preseason = league.state === "setup" || league.state === "predraft";
  // The dated steps the invite page listed (the same read, so it is usually cached): the keeper step and, with no draft
  // on the calendar yet, the draft step. Dec 4 2026: a manager's one task before the draft is to declare keepers by
  // the deadline, and the first screen inside the league said only "Draft not scheduled yet."
  const { data: invite } = useQuery<{ steps?: { key: string; title: string; detail: string }[] }>({ queryKey: [`/api/hosted/join/${league.inviteCode}`], enabled: !room && preseason && !!league.inviteCode && !!mine, staleTime: 60_000 });
  const keeperStep = (invite?.steps ?? []).find((s) => s.key === "keepers") ?? null;
  const draftStep = !meta.draft?.draftId ? (invite?.steps ?? []).find((s) => s.key === "draft") ?? null : null;
  // One and Done and the Box Pool have no draft (JOIN-11: their joiners see this sheet too), so no draft line or reminder.
  const noDraft = !room && isPickKind(league.kind);
  const lead = room
    ? "Your seat is saved. Set up your team now, or come back to it any time from Settings."
    : preseason ? "The league is still being set up. Here is your seat; the rest fills in as the commissioner finishes." : "Here is your seat. Everything here is on the Settings tab too.";
  const { data: dues } = useQuery<{ rows?: { franchiseId: string; status: string }[] }>({ queryKey: [`/api/hosted/leagues/${league.id}/dues`], enabled: desk && !room && !!meta.dues && !!mine, retry: false });
  if (desk && !room) {
    const paid = dues?.rows?.some((r) => r.franchiseId === mine?.id && r.status === "paid") ?? false;
    const lineup = lineupStep(lineupStepCadence(league.settings));
    const lineupWords = [lineup.title, lineup.detail] as const;
    // With the season on, the next step is the lineup, unless the league sets every team's best one for it.
    const playing = league.state === "in_season" && !bestBallLeagueOn(league.settings);
    const draftWords = draftStep ? draftStep.detail : draftLine(meta.draft, league.state, league.kind);
    const guild = league.discord?.guild?.status === "connected" ? league.discord.guild : null;
    const link = "shrink-0 text-[12px] font-semibold text-primary hover:underline disabled:opacity-50";
    const step = (title: string, line: ReactNode, act?: ReactNode, testId?: string) => <div data-testid={testId} className="flex items-center gap-3.5 border-b border-border/70 px-5 py-2.5 text-[13px]"><div className="min-w-0 flex-1"><b className="font-semibold">{title}</b><div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{line}</div></div>{act}</div>;
    const sw = (label: string, hint: string, on: boolean, set: (v: boolean) => void) => <div className="flex items-center gap-3 border-b border-border/70 px-5 py-2 text-[13px] last:border-b-0"><span className="flex min-w-0 flex-1 items-center gap-2">{label}<InfoPop label={`About ${label}`}>{hint}</InfoPop></span><Switch data-no-touch-target aria-label={label} checked={on} onCheckedChange={set} /></div>;
    return (
      <FrameSheet title={`Welcome to ${league.name}`} onClose={onClose} wide="xl">
        <div className={mine ? "grid grid-cols-2" : ""}>
          {mine && (
            <div className="border-r border-border">
              <FrameBand>Your Team</FrameBand>
              <div className="space-y-3.5 px-5 py-3.5">
                <ImageRow circle={<TeamCircle size={52} initials={teamInitials(name || mine.name)} logo={mine.logoUrl ?? null} color={color} />} has={!!mine.logoUrl} busy={logoBusy} onPick={(f) => void pickLogo(f)} />
                <div>
                  <div className="grid grid-cols-[minmax(0,1fr)_130px] gap-3">
                    <DeskField label="Team Name"><input value={name} maxLength={TEAM_NAME_MAX} onChange={(e) => setName(e.target.value)} className={DESK_INPUT} /></DeskField>
                    <DeskField label="Abbreviation"><input value={abbrev} maxLength={4} onChange={(e) => setAbbrev(cleanAbbrev(e.target.value))} className={DESK_INPUT} /></DeskField>
                  </div>
                  <div className="mt-1.5 text-[12px] text-muted-foreground">2 to 4 letters, shown on the draft board.</div>
                </div>
                <div><div className="mb-2 text-[12px] font-semibold text-muted-foreground">Team Color</div><ColorPicks shown={color} onPick={setColor} onMove={setColor} /></div>
              </div>
            </div>
          )}
          <div className="min-w-0">
            <FrameBand>Your Next Step</FrameBand>
            {keeperStep && step(titleCase(keeperStep.title), `${keeperStep.detail}${leagueTabFacts(league).frontOfficeHome ? " Declare them on the Front Office tab." : ""}`, undefined, "welcome-next-step")}
            {!noDraft && playing && step(...lineupWords, onTeam ? <button type="button" data-no-touch-target className={link} disabled={busy} onClick={() => void done()}>Go</button> : undefined)}
            {!noDraft && !playing && step(draftStep ? titleCase(draftStep.title) : "Your Draft", `${draftWords}${preseason && meta.draft?.draftAt ? " You get a reminder one hour before it starts." : ""}`)}
            {meta.dues && step("League Dues", `${fmtMoney(meta.dues.amount)} per team${meta.dues.held ? `, ${meta.dues.held.charAt(0).toLowerCase()}${meta.dues.held.slice(1)}` : ""}.${paid ? "" : ` ${meta.dues.howToPay ?? ""}`}`, paid ? <b className="shrink-0 font-semibold">Paid</b> : meta.dues.partnerUrl ? <a href={meta.dues.partnerUrl} target="_blank" rel="noopener noreferrer" className={link}>{meta.dues.payLabel}</a> : undefined)}
            {guild && step("League Discord", <>The league talks in {guild.guildName ?? "its server"}. Connect your Discord and {siteName()} seats you there.{guild.inviteUrl && <> <a href={guild.inviteUrl} target="_blank" rel="noopener" className="font-semibold text-primary hover:underline">Just open the server</a></>}</>, <button type="button" data-no-touch-target className={link} disabled={busy} onClick={() => void connectDiscord()}>Connect</button>)}
            <FrameBand>Notifications</FrameBand>
            {!noDraft && sw("Draft Starts in 1 Hour", `${emails ? "An email" : "An alert"} one hour before the draft, with a link to the draft room.`, draftReminder, setDraftReminder)}
            {sw("Lineup Check Before Lock", "When a starter is hurt, idle, or a spot is open.", lineupAlerts, setLineupAlerts)}
            {sw("Injured List Alerts", "When one of your players lands on the IL.", ilAlerts, setIlAlerts)}
          </div>
        </div>
        <div className="flex items-center gap-4 border-t border-border px-5 py-3.5">
          <SmallButton variant="outline" onClick={onClose}>Later</SmallButton>
          <SmallButton className="ml-auto" onClick={done} disabled={busy}>{busy ? "Saving" : onTeam ? "Save and go to My Team" : "Done"}</SmallButton>
        </div>
      </FrameSheet>
    );
  }
  const head = (
    <div className="relative bg-secondary px-5 pb-6 pt-5 text-secondary-foreground sm:px-7">
      <button type="button" data-sheet-close onClick={onClose} className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-md border border-white/25" aria-label="Close"><X className="h-4 w-4" /></button>
      <h2 className="pr-10 font-display text-[34px] leading-[0.95] sm:text-[40px]">Welcome to {league.name}</h2>
      <p className="mt-2 text-[13px] leading-normal text-secondary-foreground/80 sm:text-[14px]">{lead}</p>
    </div>
  );
  return (
    <Sheet title={`Welcome to ${league.name}`} onClose={onClose} head={head} wide="lg">
      <div className="sm:px-2">
        {mine && (
          <section>
            <h3 className="mb-3 text-[13px] font-bold">Your Team</h3>
            <div className="grid grid-cols-[72px_minmax(0,1fr)] items-start gap-4 sm:grid-cols-[88px_minmax(0,1fr)] sm:gap-5">
              <div className="flex flex-col items-center gap-2">
                <div className="relative h-16 w-16 sm:h-20 sm:w-20">
                  <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-secondary text-[21px] font-bold text-secondary-foreground sm:text-[26px]">
                    {mine.logoUrl ? <img src={mine.logoUrl} alt="" className="h-full w-full object-cover" /> : teamInitials(name || mine.name)}
                  </div>
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={logoBusy} aria-label="Upload team image" data-no-touch-target className="absolute -bottom-0.5 -right-0.5 flex h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground disabled:opacity-50"><Camera className="h-3.5 w-3.5" aria-hidden="true" /></button>
                </div>
                <button type="button" onClick={() => fileRef.current?.click()} disabled={logoBusy} className="text-[12px] font-semibold text-primary disabled:opacity-50">{logoBusy ? "Uploading" : mine.logoUrl ? "Change Image" : "Add Image"}</button>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pickLogo(f); e.target.value = ""; }} />
              </div>
              <div className="grid min-w-0 gap-3.5">
                <label className="grid gap-1.5">
                  <span className="text-[13px] font-semibold">Team Name</span>
                  <input value={name} maxLength={TEAM_NAME_MAX} onChange={(e) => setName(e.target.value)} className={`${inputCls} h-11 text-base sm:text-[15px]`} />
                </label>
                <div className="grid grid-cols-[96px_minmax(0,1fr)] items-end gap-3">
                  <label className="grid gap-1.5">
                    <span className="text-[13px] font-semibold">Abbreviation</span>
                    <input value={abbrev} maxLength={4} onChange={(e) => setAbbrev(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} className={`${inputCls} h-11 text-base font-semibold uppercase tracking-wide sm:text-[15px]`} placeholder="ABBR" />
                  </label>
                  <p className="mb-3 text-[12px] leading-snug text-muted-foreground">2 to 4 letters, shown on the draft board.</p>
                </div>
              </div>
            </div>
          </section>
        )}

        {keeperStep && <section className={mine ? "mt-5 border-t border-border pt-5" : ""} data-testid="welcome-next-step">
          <h3 className="mb-3 text-[13px] font-bold">Your Next Step</h3>
          <div className="rounded-xl bg-muted px-4 py-3.5 text-[13px] leading-normal"><b>{keeperStep.title}.</b> {keeperStep.detail}{leagueTabFacts(league).frontOfficeHome ? " Declare them on the Front Office tab." : ""}</div>
        </section>}

        {!noDraft && <section className={mine || keeperStep ? "mt-5 border-t border-border pt-5" : ""}>
          <h3 className="mb-3 text-[13px] font-bold">Your Draft</h3>
          {room ? (
            <div className="rounded-xl bg-muted px-4 py-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-sm font-bold">{room.status}</span>
                <span className="text-[13px] font-semibold text-primary">{room.seatsText}</span>
              </div>
              <SeatBar filled={room.filled} seats={room.seats} />
              <p className="mt-2.5 text-[13px] leading-normal text-foreground/80">{room.line}</p>
            </div>
          ) : (
            <div className="rounded-xl bg-muted px-4 py-3.5 text-[13px] leading-normal">{draftStep ? `${draftStep.title}. ${draftStep.detail}` : draftLine(meta.draft, league.state, league.kind)}{preseason && meta.draft?.draftAt ? " You get a reminder one hour before it starts." : ""}</div>
          )}
        </section>}

        {league.discord?.guild && league.discord.guild.status === "connected" && (
          <div className="mt-3 rounded-md border border-border px-3 py-2 text-[13px]">
            <span className="font-semibold">Discord.</span> The league talks in <b>{league.discord.guild.guildName ?? "its server"}</b>. Connect your Discord and {siteName()} seats you there, with trades, waivers and the draft as DMs.
            <div className="mt-2 flex flex-wrap gap-2">
              <BigButton onClick={connectDiscord} disabled={busy}>Connect Discord</BigButton>
              {league.discord.guild.inviteUrl && <a href={league.discord.guild.inviteUrl} target="_blank" rel="noopener" className="inline-flex items-center text-[13px] font-semibold text-primary underline">Just open the server</a>}
            </div>
          </div>
        )}
        {meta.dues && (
          <div className="mt-3 rounded-md border border-border px-3 py-2 text-[13px]">
            <span className="font-semibold">League Dues.</span> {fmtMoney(meta.dues.amount)} per team{meta.dues.held ? `, ${meta.dues.held.charAt(0).toLowerCase()}${meta.dues.held.slice(1)}` : ""}. {meta.dues.howToPay}
            {meta.dues.partnerUrl && (
              <div className="mt-2 flex flex-wrap gap-2">
                <a href={meta.dues.partnerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-[13px] font-semibold text-primary-foreground">{meta.dues.payLabel}</a>
                <span className="self-center text-[12px] text-muted-foreground">Or later, from the Dues box on the League tab.</span>
              </div>
            )}
          </div>
        )}

        {room ? roomAlerts && (
          <section className="mt-5 border-t border-border pt-4">
            <h3 className="text-[13px] font-bold">Let Me Know When</h3>
            {emails && <SwitchRow label="The Draft Is Set" hint="An email when the room fills and the draft gets its start time." checked={draftSet} onChange={setDraftSet} />}
            <SwitchRow label="The Draft Starts in 1 Hour" hint={`${emails ? "An email" : "An alert"} with a link straight to the draft room.`} checked={draftReminder} onChange={setDraftReminder} last={!room.slowDraft || !emails} />
            {room.slowDraft && emails && <SwitchRow label="I'm on the Clock" hint="An email when it's your pick in the slow draft." checked={clockEmail} onChange={setClockEmail} last />}
          </section>
        ) : (
          <section className="mt-5 border-t border-border pt-4">
            <h3 className="text-[13px] font-bold">Notifications</h3>
            {!noDraft && <SwitchRow label="Draft Starts in 1 Hour" hint={`${emails ? "An email" : "An alert"} one hour before the draft, with a link to the draft room.`} checked={draftReminder} onChange={setDraftReminder} />}
            <SwitchRow label="Lineup Check Before Lock" hint="When a starter is hurt, idle, or a spot is open." checked={lineupAlerts} onChange={setLineupAlerts} />
            <SwitchRow label="Injured List Alerts" hint="When one of your players lands on the IL." checked={ilAlerts} onChange={setIlAlerts} last />
          </section>
        )}
      </div>
      <div className="-mx-5 mt-4 grid grid-cols-[1fr_1.6fr] gap-2.5 border-t border-border px-5 pt-4 sm:px-7">
        <BigButton variant="outline" onClick={onClose}>Later</BigButton>
        <BigButton onClick={done} disabled={busy}>{busy ? "Saving" : onTeam ? "Save and Go to My Team" : "Done"}</BigButton>
      </div>
    </Sheet>
  );
}
