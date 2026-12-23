import { siteName } from "../../../../../league-site/identity";
/**
 * My Team (the Settings tab, every league kind): Three headed groups: Identity (image, name, abbreviation, team color),
 * Notifications (All Notifications, then the In App and Push, Email and Push lists, Discord and the folded inbox) and
 * Membership (managers, the league image or exports, Leave League). Every switch saves as it flips. The team image is
 * resized in the browser to a 256px square before upload and shows in every circular badge. The look is myTeamA.css;
 * which switches show, their words and the All Notifications rule come from shared/hosted/notifyDefaults.ts.
 *
 * In the Settings tab (`frame`) My Team draws in the fixed Settings shell beside League Settings: the same panel, a rail of its three groups, the Team Sheet where the League Sheet sits, and a
 * pinned footer with Get Help. Its groups narrow to the shell's content column (settingsShell.css).
 */
import { discordForKind } from "@shared/hosted/discord";
import { isFootballKind } from "@shared/hosted/funRules";
import { errMsg } from "@/lib/errMsg";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { invalidateLeague } from "./leagueKeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { TeamBlock, EmptyState } from "./AppShell";
import { TEAM_NAME_MAX } from "@shared/hosted/names";
import { TEAM_COLOR_SWATCHES, TEAM_COLOR_PICKER_DEFAULT, normalizeTeamColor } from "@shared/hosted/teamColor";
import { CO_MANAGER_COPY } from "@shared/hosted/coManagers";
import { fmtWhenEt } from "@shared/hosted/etTime";
import { EXPORT_DATASETS, EXPORT_LABELS } from "@shared/hosted/csv";
import {
  NOTIFY_TIPS, alertRowsFor, allNotificationsPatch, allNotificationsState, emailRowsFor, pushRows, resolvedPrefs, switchOn,
  type NotifyPrefs,
} from "@shared/hosted/notifyDefaults";
import { headlineCase } from "../phone/screens/h4words";

import { usePushDevice, useSiteEmails } from "./PushSettings";
import { DiscordLinkCard } from "./DiscordLinkCard";
import { INBOX_EMPTY_LINE, useInbox } from "./Inbox";
import { TeamManagersCard } from "./TeamManagers";
import { gamePages } from "@/lib/gamePages";
import { LeaveLeague } from "./LeaveLeague";
import { GetHelpLink, discordInviteOf, hasHelp } from "./GetHelp";
import { downloadExport } from "./ExportsPanel";
import { DownMark, HelpMark, InboxMark, MtCardHead, MtSwitch, MtSwitchRow, TapButton, TapNote, useTap } from "./myTeamParts";
import { SettingsShell, ShellRail } from "./SettingsShell";
import { useSheetDocked } from "./StepFrame";
import { teamColorName, teamSheetGroups, type TeamSheetGroup } from "./teamSheet";
import { teamInitials } from "./teamInitials";


/** Center-crop to a square and downscale to `size` px; returns a PNG (transparent sources) or JPEG blob. */
export async function squareBlob(file: File, size = 256): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Could not read that image")); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2;
    const c = document.createElement("canvas"); c.width = size; c.height = size;
    const ctx = c.getContext("2d")!; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
    const type = file.type === "image/png" || file.type === "image/webp" ? "image/png" : "image/jpeg";
    return await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Could not encode the image"))), type, 0.88));
  } finally { URL.revokeObjectURL(url); }
}

export async function uploadImage(path: string, blob: Blob) {
  const { supabase } = await import("@/lib/supabase");
  const { data } = await supabase.auth.getSession();
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": blob.type, ...(data.session?.access_token ? { Authorization: `Bearer ${data.session.access_token}` } : {}) }, body: blob, credentials: "include" });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error ?? `Upload failed (${res.status})`); }
  return res.json();
}

/** A team abbreviation as typed: capitals and digits only. */
export const cleanAbbrev = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The No Color swatch: white with a red diagonal. */
export const NO_COLOR_SWATCH_BG = "linear-gradient(135deg, #fff 45%, #d33 45%, #d33 55%, #fff 55%)";
const NO_COLOR_SWATCH = NO_COLOR_SWATCH_BG;


/** The line under Save Name (the name rules), behind its (i). */
const NAME_RULES = `Name up to ${TEAM_NAME_MAX} characters; abbreviation 2 to 4 letters, shown on the draft board and tight rows. Both are checked for language that is not allowed on ${siteName()}.`;
const IMAGE_NOTE = "PNG, JPEG or WebP. Cropped to a square.";
const COLOR_NOTE = "Fills the team block on your Team page. Everyone in the league sees it.";
const DEVICE_ROW = { label: "Push on This Device", hint: "Notifications reach this phone or browser even with the site closed." };

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;
type PreviewTeam = { name: string; initials: string; logo: string | null; sub: string; line?: { value: string; sub: string } };

/** A hidden file input and the button that opens it; the picked image is squared and uploaded by `onPick`. */
function ImagePick({ label, onPick, busy }: { label: string; onPick: (f: File) => void; busy: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ""; }} />
      <button type="button" className="btn out" disabled={busy} onClick={() => ref.current?.click()}>{label}</button>
    </>
  );
}

/** The image circle with Change Image (Upload Image when empty), Remove, and the format line. */
function ImageControl({ logo, initials, busy, onPick, onClear }: { logo: string | null; initials: string; busy: boolean; onPick: (f: File) => void; onClear?: () => void }) {
  return (
    <div className="flex items-center gap-3.5">
      <span className="av">{logo ? <img src={logo} alt="" /> : initials}</span>
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-2"><ImagePick label={logo ? "Change Image" : "Upload Image"} onPick={onPick} busy={busy} />{logo && onClear && <button type="button" className="quiet" onClick={onClear}>Remove</button>}</div>
        <div className="qs">{IMAGE_NOTE}</div>
      </div>
    </div>
  );
}

/**
 * Team Color (Team Page Views, Oct 29 2026), the Identity card's right half: a live preview of the team block, the
 * swatches, any color, and No Color. A swatch or No Color saves at once, as the team image does; the color input
 * previews while it moves and saves once it closes. The colors themselves come from shared/hosted/teamColor.ts.
 */
function TeamColorPicker({ leagueId, saved, busy, run, preview }: { leagueId: string; saved: string | null; busy: boolean; run: Run; preview: PreviewTeam }) {
  // The pick in hand (preview, pressed swatch, color input) until the league reloads with it; undefined = the saved color.
  const [draft, setDraft] = useState<string | null | undefined>(undefined);
  const shown = draft !== undefined ? draft : saved;
  const tap = useTap();
  const save = (next: string | null) => {
    if (busy) return;
    if (next === saved) { setDraft(undefined); return; }
    void run(async () => {
      setDraft(next);
      try { await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/team/color`, { color: next }); }
      catch (e) { setDraft(undefined); throw e; }
    }, next ? "Team color saved" : "Team color removed");
  };
  // React's onChange on a color input is the native input event (every move); the native change event is the close.
  const pick = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = pick.current;
    if (!el) return;
    const commit = () => save(normalizeTeamColor(el.value));
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  });
  const inputId = useId();
  const colorName = teamColorName(shown);
  return (
    <div>
      <div className="mb-2.5 flex items-center"><b className="font-semibold">Team Color</b><TapButton tap={tap} label="Team Color" /><span className="qs ml-auto">Saves on tap</span></div>
      <TapNote tap={tap}>{COLOR_NOTE}</TapNote>
      <div className={`overflow-hidden rounded-[9px] ${shown ? "" : "border border-[color:var(--mta-line)]"}`}>
        <TeamBlock flush color={shown} name={preview.name} nameText={preview.name} initials={preview.initials} logo={preview.logo} sub={preview.sub} line={preview.line} />
      </div>
      <div className="swat mt-3" role="group" aria-label="Team color">
        {TEAM_COLOR_SWATCHES.map((s) => (
          <button key={s.name} type="button" aria-pressed={s.hex === shown} aria-label={s.name} title={s.name} onClick={() => save(s.hex)}
            className={s.hex === shown ? "on" : ""} style={{ background: s.hex ?? NO_COLOR_SWATCH }} />
        ))}
      </div>
      <div className="anycol">
        <label htmlFor={inputId}>Any Color</label>
        <span className="pick" style={{ background: shown ?? "#fff" }}>
          <input ref={pick} id={inputId} type="color" value={(shown ?? TEAM_COLOR_PICKER_DEFAULT).toLowerCase()} onChange={(e) => setDraft(normalizeTeamColor(e.target.value))} />
        </span>
        <span className="q font-normal">{colorName}</span>
        <button type="button" className="quiet ml-auto" onClick={() => save(null)}>No Color</button>
      </div>
    </div>
  );
}

/** The name and abbreviation fields, Save Name and the name rules behind their (i). */
function NameFields({ leagueId, team, busy, run }: { leagueId: string; team: { name: string; abbrev: string }; busy: boolean; run: Run }) {
  const [name, setName] = useState(team.name);
  const [abbrev, setAbbrev] = useState(team.abbrev);
  const tap = useTap();
  const unchanged = name.trim() === team.name && abbrev === team.abbrev;
  return (
    <>
      <div className="names">
        <label className="field"><span>Team Name</span><span className="in"><input aria-label="Team name" value={name} maxLength={TEAM_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Team name" /><em>{name.length} of {TEAM_NAME_MAX}</em></span></label>
        <label className="field"><span>Abbreviation</span><span className="in"><input aria-label="Team abbreviation" value={abbrev} maxLength={4} onChange={(e) => setAbbrev(cleanAbbrev(e.target.value))} placeholder="ABBR" /><em>{abbrev.length} of 4</em></span></label>
      </div>
      <div className="mt-2.5 flex items-center gap-1">
        <button type="button" className="btn" disabled={busy || !name.trim() || unchanged} onClick={() => run(() => apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/team`, { name: name.trim(), abbrev }), "Team saved")}>Save Name</button>
        <span className="qs ml-2">Name Rules</span><TapButton tap={tap} label="Name Rules" />
      </div>
      <TapNote tap={tap}>{NAME_RULES}</TapNote>
    </>
  );
}

/** Notifications Inbox, folded behind its button: the button says how many and the newest; open, the list. */
function InboxFold({ leagueId, emptyLine }: { leagueId: string; emptyLine?: string }) {
  const [open, setOpen] = useState(false);
  const q = useInbox(leagueId);
  const items = q.data?.items ?? [];
  const newest = items.reduce<string | null>((t, n) => (!t || new Date(n.at) > new Date(t) ? n.at : t), null);
  const sub = q.isLoading ? "Loading" : items.length === 0 ? "Nothing yet" : `${items.length} notice${items.length === 1 ? "" : "s"}, newest ${new Date(newest!).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}`;
  return { open, button: (
    <button type="button" className="dc inboxbtn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <span className="ico"><InboxMark /></span>
      <span className="tx"><b>Notifications Inbox</b><span className="q">{sub}</span></span>
      <span className={open ? "chev open" : "chev"}><DownMark /></span>
    </button>
  ), list: open ? (
    <div className="card mt-3">
      {items.length === 0 ? <EmptyState title="Nothing Yet" line={emptyLine ?? INBOX_EMPTY_LINE} /> : (
        <div className="inbox">
          {items.map((n) => {
            const body = (<>
              <div className="top"><b>{n.title}</b><span className="when">{fmtWhenEt(n.at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></div>
              <div className="body">{n.body}</div>
            </>);
            // TEAM-10: a notice with nowhere to go reads as plain text, never a dead "#" link.
            return n.url ? <a key={n.id} href={n.url}>{body}</a> : <div key={n.id}>{body}</div>;
          })}
        </div>
      )}
    </div>
  ) : null };
}

/** One quiet-hours field: "Not set" until it has a time (A's look), the browser's time picker once tapped. */
function QuietField({ label, aria, value, save }: { label: string; aria: string; value: string; save: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <label className="field"><span>{label}</span><span className="time">
      <input type={editing || value ? "time" : "text"} placeholder="Not set" aria-label={aria} defaultValue={value}
        onFocus={() => setEditing(true)} onBlur={(e) => { setEditing(false); if (e.target.value !== value) save(e.target.value); }} />
    </span></label>
  );
}

/** The Push list's foot: quiet hours on the league's clock, saved when a field closes. */
function QuietHours({ from, to, save }: { from: string; to: string; save: (patch: Record<string, unknown>) => void }) {
  return (
    <div className="row" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
      <QuietField label="Quiet From (Eastern)" aria="Quiet from" value={from} save={(v) => save({ push: { quietFrom: v } })} />
      <QuietField label="Quiet Until" aria="Quiet until" value={to} save={(v) => save({ push: { quietTo: v } })} />
    </div>
  );
}

/** Push on This Device: this browser's subscription (usePushDevice), or why it cannot have one. */
function DeviceRow({ device }: { device: ReturnType<typeof usePushDevice> }) {
  const why = !device.enabled ? "Push from the website opens once the site's push keys are set."
    : !device.supported ? "This browser cannot receive push. On a phone, add the site to the home screen first."
    : null;
  if (why) return <MtSwitchRow label={DEVICE_ROW.label} hint={why} control={<span className="q">Not Here</span>} />;
  return <MtSwitchRow label={DEVICE_ROW.label} hint={DEVICE_ROW.hint} on={!!device.on} disabled={device.busy} onChange={(v) => { if (!device.busy) void device.flip(v); }} />;
}

/** Flip a nested key in a prefs patch onto the shown prefs (what the switches read while a save is on its way). */
function applyPatch(p: NotifyPrefs, patch: Record<string, any>): NotifyPrefs {
  return { ...p, ...patch, push: { ...p.push, ...(patch.push ?? {}) }, email: { ...p.email, ...(patch.email ?? {}) } } as NotifyPrefs;
}

/** The Managers card's answer (TeamManagers.tsx), for the Team Sheet: the same query, read from the same cache. */
type ManagersSeats = { ready: boolean; max: number; managers: { you: boolean; role: "owner" | "co_manager" }[] };

/** The Team Sheet: one box, a group per My Team group, each row a setting and its answer. */
function TeamSheetBox({ name, line, groups }: { name: string; line: string; groups: TeamSheetGroup[] }) {
  return (
    <div className="tsheet">
      <div className="hd"><div className="shf-d">{name}</div><div className="sub">{line}</div></div>
      {groups.map((g) => (
        <div key={g.title} className="grp"><div className="gh">{g.title}</div>{g.rows.map(([k, v]) => <div key={k} className="kv"><span>{k}</span><b>{v}</b></div>)}</div>
      ))}
    </div>
  );
}

type Meta = { league: { id: string; name: string; logoUrl?: string | null; kind?: string | null; seasonYear?: number }; franchises: { id: string; name: string; logoUrl?: string | null; color?: string | null; abbrev?: string | null }[]; myFranchiseId: string | null; isCommissioner: boolean; isOwner?: boolean; myFranchiseIds?: string[]; notifyPrefs?: Partial<NotifyPrefs> };

/**
 * `prefsOnly`: just the Notifications group (the site pool, where members have no team name, logo or leave).
 * `previewLine`: the team's points line for the Team Color preview, where the page has it (the dynasty standings).
 * `leave`, `exports`, `help`: the Settings tab's Leave League strip, a member's Exports card and Get Help, drawn inside
 * A's groups (Leave League and Exports under Membership, Get Help in the Identity heading).
 */
export function TeamSettings({ meta: m, compact, prefsOnly, previewLine, leave, exports, help, frame }: { meta: any; compact?: boolean; prefsOnly?: boolean; previewLine?: { value: string; sub: string }; leave?: boolean; exports?: boolean; help?: boolean;
  /** The Settings tab: draw in the fixed Settings shell, with the My Team / League Settings switch in its bar (none for a manager). */
  frame?: { seg: ReactNode | null } }) {
  const meta = m as Meta;
  const { toast } = useToast();
  const qc = useQueryClient();
  const mine = meta.franchises.find((f) => f.id === meta.myFranchiseId) ?? null;
  const kind = meta.league?.kind ?? undefined;
  const emails = useSiteEmails();
  const who = { commissioner: !!meta.isCommissioner, email: emails };
  // A save in flight shows at once; the league's reload replaces it (or a failed save drops it).
  const [pending, setPending] = useState<Record<string, any> | null>(null);
  const saved = resolvedPrefs(kind, meta.notifyPrefs);
  const savedKey = JSON.stringify(meta.notifyPrefs ?? null);
  useEffect(() => { setPending(null); }, [savedKey]);
  const prefs = pending ? applyPatch(saved, pending) : saved;
  const [busy, setBusy] = useState(false);
  const refresh = () => invalidateLeague(qc, meta.league.id);
  const run: Run = async (fn, ok) => {
    setBusy(true);
    try { await fn(); refresh(); toast({ title: ok }); }
    catch (e: any) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const savePrefs = (patch: Record<string, any>, ok: string) => {
    setPending((p) => {
      const base = p ?? {};
      return { ...base, ...patch, push: { ...(base.push ?? {}), ...(patch.push ?? {}) }, email: { ...(base.email ?? {}), ...(patch.email ?? {}) } };
    });
    return run(async () => {
      try { await apiRequest("PUT", `/api/hosted/leagues/${meta.league.id}/fun/notify-prefs`, patch); }
      catch (e) { setPending(null); throw e; }
    }, ok);
  };
  const flip = (patch: Record<string, any>, on: boolean) => savePrefs(patch, on ? "Turned on" : "Turned off");
  const all = allNotificationsState(kind, prefs, who);
  const allTap = useTap();
  const device = usePushDevice();
  const alerts = alertRowsFor(kind, undefined, who);
  const email = emailRowsFor(kind, who);
  const push = pushRows(isFootballKind(kind));
  const inbox = InboxFold({ leagueId: meta.league.id, emptyLine: gamePages(kind)?.inboxEmpty });
  // In the shell Get Help moves from the Identity head to the rail and the footer.
  const helpLink = help && !frame && hasHelp(discordInviteOf(meta.league)) ? <GetHelpLink leagueName={meta.league.name} discordUrl={discordInviteOf(meta.league)} look={{ className: "help", icon: <HelpMark /> }} /> : null;
  const [expBusy, setExpBusy] = useState<string | null>(null);
  // The shell's state: the sheet beside the content or behind its strip, the group the rail marks.
  const docked = useSheetDocked();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [groupOn, setGroupOn] = useState("identity");
  const seats = useQuery<ManagersSeats>({ queryKey: [`/api/hosted/leagues/${meta.league.id}/teams/${mine?.id ?? ""}/managers`], enabled: !!frame && !!mine });
  useEffect(() => {
    if (!frame) return;
    // The group whose head has passed under the bar is the one on screen.
    const onScroll = () => {
      let on: string | null = null;
      for (const k of ["identity", "notifications", "membership"]) { const el = document.getElementById(`mt-${k}`); if (el && el.getBoundingClientRect().top <= 160) on = k; }
      if (on) setGroupOn(on);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [!!frame]);

  const identity = mine && !prefsOnly ? (
    <section id="mt-identity">
      <div className={`ghead${helpLink ? " hashelp" : ""}`}><h2 className="h">Identity</h2><span className="q">Everyone in the league sees these.</span>{helpLink}</div>
      <div className="card id">
        <div>
          <ImageControl logo={mine.logoUrl ?? null} initials={teamInitials(mine.name)} busy={busy}
            onPick={(f) => run(async () => uploadImage(`/api/hosted/leagues/${meta.league.id}/fun/team/logo`, await squareBlob(f)), "Team image saved")}
            onClear={() => run(() => apiRequest("DELETE", `/api/hosted/leagues/${meta.league.id}/fun/team/logo`, {}), "Team image removed")} />
          <NameFields key={`${mine.id}:${mine.name}:${mine.abbrev ?? ""}`} leagueId={meta.league.id} team={{ name: mine.name, abbrev: mine.abbrev ?? "" }} busy={busy} run={run} />
        </div>
        <div>
          <TeamColorPicker leagueId={meta.league.id} saved={mine.color ?? null} busy={busy} run={run}
            preview={{ name: mine.name, initials: teamInitials(mine.name), logo: mine.logoUrl ?? null, sub: meta.league.name, line: previewLine }} />
        </div>
      </div>
    </section>
  ) : null;

  const notifications = (
    <section id="mt-notifications">
      <div className={`ghead${!identity && helpLink ? " hashelp" : ""}`}><h2 className="h">Notifications</h2><span className="q">Each switch saves as you flip it.</span>{!identity ? helpLink : null}</div>
      <div className="card all">
        <div className="allrow">
          <div className="h">All Notifications<TapButton tap={allTap} label="All Notifications" /></div>
          <span className="q allsum">{all.label}</span>
          <MtSwitch on={all.allOn} disabled={busy} label="All Notifications" onChange={(next) => savePrefs(allNotificationsPatch(kind, next, who), next ? "All notifications on" : "All notifications off")} />
        </div>
        {allTap.open && <div className="alltip"><TapNote tap={allTap}>{NOTIFY_TIPS.all}</TapNote></div>}
      </div>
      <div className="n3">
        <div className="card">
          <MtCardHead title="In App and Push" note={NOTIFY_TIPS.alerts} right={<span className="q">{all.lists.alerts.label}</span>} />
          {alerts.map((r) => <MtSwitchRow key={r.key} label={r.label} hint={r.hint} on={switchOn(prefs, { list: "alerts", key: r.key })} disabled={busy} onChange={(v) => flip({ [r.key]: v }, v)} />)}
        </div>
        {emails && <div className="card">
          <MtCardHead title="Email" note={NOTIFY_TIPS.email} right={<span className="q">{all.lists.email.label}</span>} />
          {email.map((r) => <MtSwitchRow key={r.key} label={r.label} hint={r.hint} on={switchOn(prefs, { list: "email", key: r.key })} disabled={busy} onChange={(v) => flip({ email: { [r.key]: v } }, v)} />)}
        </div>}
        <div className="card">
          <MtCardHead title="Push" note={NOTIFY_TIPS.push} right={<span className="q">{device.on ? all.lists.push.label : "Off on This Device"}</span>} />
          <DeviceRow device={device} />
          {push.map((r) => <MtSwitchRow key={r.key} label={r.label} hint={r.hint} on={switchOn(prefs, { list: "push", key: r.key })} disabled={busy} onChange={(v) => flip({ push: { [r.key]: v } }, v)} />)}
          <QuietHours key={`${prefs.push.quietFrom}-${prefs.push.quietTo}`} from={prefs.push.quietFrom} to={prefs.push.quietTo} save={(patch) => savePrefs(patch, "Quiet hours saved")} />
        </div>
      </div>
      {!prefsOnly && (
        <>
          <div className="foot">
            {discordForKind(kind) && <DiscordLinkCard frame="a" leagueId={meta.league.id} isCommissioner={meta.isCommissioner} />}
            {inbox.button}
          </div>
          {inbox.list}
        </>
      )}
    </section>
  );

  const managers = mine ? <TeamManagersCard leagueId={meta.league.id} franchiseId={mine.id} compact={compact} look="a" /> : null;
  const leagueImage = meta.isCommissioner ? (
    <div className="card">
      <MtCardHead title="League Image" right={<span className="q">Commissioner</span>} />
      <div className="cardbody">
        <div className="flex items-center gap-3.5">
          <span className="av">{meta.league.logoUrl ? <img src={meta.league.logoUrl} alt="" /> : teamInitials(meta.league.name)}</span>
          <div>
            <ImagePick label={meta.league.logoUrl ? "Change Image" : "Upload Image"} busy={busy} onPick={(f) => run(async () => uploadImage(`/api/hosted/leagues/${meta.league.id}/fun/league/logo`, await squareBlob(f)), "League image saved")} />
            <div className="qs mt-1">{IMAGE_NOTE}</div>
          </div>
        </div>
      </div>
    </div>
  ) : null;
  const exportsCard = exports ? (
    <div className="card">
      <MtCardHead title="Exports" right={<span className="q">CSV Files</span>} />
      <div className="cardbody">
        <div className="exp">
          {EXPORT_DATASETS.map((d) => (
            <button key={d} type="button" disabled={expBusy != null} onClick={() => downloadExport(meta.league.id, meta.league.name, meta.league.seasonYear ?? new Date().getFullYear(), d, setExpBusy, toast)}>
              <span>{expBusy === d ? "Preparing" : headlineCase(EXPORT_LABELS[d])}</span><em>CSV</em>
            </button>
          ))}
        </div>
      </div>
    </div>
  ) : null;
  const leaveCard = leave && mine ? (
    <div className="card mt-4">
      <LeaveLeague look="a" leagueId={meta.league.id} leagueName={meta.league.name} isCommissioner={!!meta.isOwner}
        coCommissioner={!!meta.isCommissioner && !meta.isOwner && (meta.myFranchiseIds?.length ?? 1) <= 1} hasTeam={!!meta.myFranchiseId} compact={compact} />
    </div>
  ) : null;
  const membership = !prefsOnly && (mine || meta.isCommissioner) ? (
    <section id="mt-membership">
      <div className="ghead"><h2 className="h">Membership</h2>{frame ? <span className="q">{meta.isCommissioner ? "Who runs this team, and the league image." : "Who runs this team."}</span> : null}</div>
      {meta.isCommissioner ? <div className="mem">{managers}{leagueImage}</div> : managers}
      {exportsCard && <div className="mt-4">{exportsCard}</div>}
      {leaveCard}
    </section>
  ) : null;

  const content = (
    <div className={compact ? "mta phone" : "mta"}>
      <div className="groups">{identity}{notifications}{membership}</div>
    </div>
  );
  if (!frame) return content;

  // The shell: the rail and the phone's chips go to a group; the rail marks the group on screen.
  const groups = ([identity && ["identity", "Identity"], ["notifications", "Notifications"], membership && ["membership", "Membership"]] as const).filter(Boolean) as (readonly [string, string])[];
  const goGroup = (k: string) => { setGroupOn(k); try { document.getElementById(`mt-${k}`)?.scrollIntoView({ block: "start", behavior: "smooth" }); } catch { /* no document */ } };
  const shellHelp = (cls: string) => <GetHelpLink leagueName={meta.league.name} discordUrl={discordInviteOf(meta.league)} look={{ className: cls, icon: <HelpMark /> }} />;
  const you = seats.data?.ready ? seats.data.managers.find((x) => x.you) : null;
  const sheetGroups = teamSheetGroups({
    team: mine && !prefsOnly ? { name: mine.name, abbrev: mine.abbrev ?? "", color: mine.color ?? null } : null,
    notify: { all: all.label, alerts: all.lists.alerts.label, email: emails ? all.lists.email.label : null, push: device.on ? all.lists.push.label : "Off on This Device" },
    quiet: { from: prefs.push.quietFrom, to: prefs.push.quietTo },
    managers: seats.data?.ready ? { count: seats.data.managers.length, seats: seats.data.max + 1, role: you?.role === "co_manager" ? CO_MANAGER_COPY.coManagerRole : CO_MANAGER_COPY.ownerRole } : null,
  });
  const teamName = mine?.name ?? meta.league.name;
  const sheetLine = mine ? [mine.abbrev, meta.league.name, previewLine?.value].filter(Boolean).join(" · ") : meta.league.name;
  return (
    <SettingsShell compact={!!compact} docked={docked} seg={frame.seg}
      slot={<span className="shf-saves">Each change saves as you make it.</span>}
      phoneSlot={<>
        <div className="shf-pline"><span><b>My Team</b>{mine ? <> · {mine.name}</> : null}</span></div>
        <div className="shf-chips">{groups.map(([k, label]) => <button key={k} type="button" onClick={() => goGroup(k)}>{label}</button>)}</div>
      </>}
      rail={<ShellRail label="My Team Sections" items={groups.map(([k, label], i) => ({ key: k, label, mark: i + 1, on: groupOn === k, onPick: () => goGroup(k) }))} under={shellHelp("shf-help")} />}
      title="My Team" sub="Your team's name, image, color, notifications and managers."
      footer={<><div className="msg">{busy ? "Saving." : "All changes saved."}</div>{shellHelp("shf-btn ghost")}</>}
      sheet={<TeamSheetBox name={teamName} line={sheetLine} groups={sheetGroups} />} sheetLabel="Team Sheet"
      strip={{ title: teamName, text: `${mine?.abbrev ? `${mine.abbrev} · ` : ""}${busy ? "Saving" : "Saved"}` }} sheetOpen={sheetOpen} onSheetOpen={setSheetOpen} backTo="My Team">
      {content}
    </SettingsShell>
  );
}
