import { siteName } from "../../../../../../../league-site/identity";
/**
 * Spec block `settings` (Settings, and the commissioner's League Settings): green tabs for My Team, Notifications and
 * League. My Team: the name fields with their limits inside them, the team image, the color swatches, the managers,
 * the alert switches and one full-width Save at the end of the form. Notifications: email and push as the same
 * switches, quiet hours, one Save, then the inbox and the Discord link. League: the commissioner's editor (today's
 * League Settings in the setup wizard's frame, with the league's bottom bar hidden while it is open), or for a member
 * the rules at a glance, Leave League and Exports.
 *
 * Every change goes through today's routes unchanged: PUT L/fun/team ({ name, abbrev }), PUT L/fun/team/color, POST and
 * DELETE L/fun/team/logo, PUT L/fun/notify-prefs (alert keys, `email` and `push` patches), the push subscription
 * (usePushDevice), POST L/fun/league/logo. Today's parts the kit does not draw (the managers' editor, the inbox, the
 * Discord link, Leave League, Exports, League Settings) sit outside the kit's scope (CODEMAP section 4).
 */
import "./settings.css";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { TEAM_NAME_MAX } from "@shared/hosted/names";
import { TEAM_COLOR_SWATCHES, TEAM_COLOR_PICKER_DEFAULT, normalizeTeamColor } from "@shared/hosted/teamColor";
import { DEFAULT_PREFS, DEFAULT_PUSH, NOTIFY_NOTES, alertRowsFor, defaultPrefsFor, emailNoteFor, emailRowsFor, pushRows } from "@shared/hosted/notifyDefaults";
import { CO_MANAGER_COPY } from "@shared/hosted/coManagers";
import { discordForKind } from "@shared/hosted/discord";
import { isFootballKind } from "@shared/hosted/funRules";
import { ruleBook } from "@shared/hosted/rulesBook";
import { invalidateLeague } from "../../../fun/leagueKeys";
import { etToday } from "../../../fun/AppShell";
import { NO_COLOR_SWATCH_BG, cleanAbbrev, squareBlob, uploadImage } from "../../../fun/TeamSettings";
import { TeamManagersCard } from "../../../fun/TeamManagers";
import { usePushDevice, useSiteEmails } from "../../../fun/PushSettings";
import { InboxPanel } from "../../../fun/Inbox";
import { DiscordLinkCard } from "../../../fun/DiscordLinkCard";
import { gamePages } from "@/lib/gamePages";
import { GetHelpSheet, discordInviteOf, hasHelp } from "../../../fun/GetHelp";
import { LeaveLeague } from "../../../fun/lazyParts";
import { EXPORTS_NOTE, downloadExport } from "../../../fun/ExportsPanel";
import { EXPORT_DATASETS, EXPORT_LABELS } from "@shared/hosted/csv";
import { SettingsTab } from "../../../fun/DynastyLeague";
import { HostedCard, HostedRoot, QuietLine, SectionHead, ViewTabs } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { headlineCase, managerRows } from "../h4words";
import { SwitchRow } from "../h4parts";
import { clsx as cx } from "clsx";
import { teamInitials } from "../../../fun/teamInitials";

const TABS = [{ id: "team", label: "My Team" }, { id: "notify", label: "Notifications" }, { id: "league", label: "League" }];

/** Saves through today's routes, then reloads the league and says so (TeamSettings' run). */
function useRun(leagueId: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); invalidateLeague(qc, leagueId); toast({ title: ok }); return true; }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); return false; }
    finally { setBusy(false); }
  };
  return { busy, run };
}

/** An image row (Team Image, League Image): the picture or the initials, Remove where it can, Upload or Change. */
function ImageRow({ src, fallback, title, busy, onPick, onClear }: { src: string | null; fallback: string; title: string; busy: boolean; onPick: (f: File) => void; onClear?: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="fl">
      <span className="hse-img">
        <span className="hse-av">{src ? <img src={src} alt="" /> : fallback}</span>
        <span><b>{src ? title : "No Image Yet"}</b><span className="d">Cropped to a square</span></span>
      </span>
      <span className="hse-img-acts">
        {src && onClear && <button type="button" className="link hse-quiet" disabled={busy} onClick={onClear}>Remove</button>}
        <button type="button" className="btn out sm" disabled={busy} onClick={() => file.current?.click()}>{src ? "Change" : "Upload"}</button>
      </span>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }} />
    </div>
  );
}

export function SettingsScreen({ ctx }: HostedScreenProps) {
  const [tab, setTab] = useState(() => { try { return new URLSearchParams(window.location.search).get("settings") === "league" && ctx.isCommissioner ? "league" : "team"; } catch { return "team"; } });
  const mine = (ctx.franchises ?? []).find((f: any) => f.id === ctx.myFranchiseId) ?? null;
  return (
    <>
      <HostedRoot><ViewTabs items={TABS} active={tab} onChange={setTab} /></HostedRoot>
      {tab === "team" && (mine ? <TeamTab ctx={ctx} mine={mine} /> : <NoTeam />)}
      {/* A seat holder without a team (a co-commissioner) sets email and push as today (notify-prefs takes any seat). */}
      {tab === "notify" && <NotifyTab ctx={ctx} />}
      {tab === "league" && (ctx.isCommissioner ? <CommishEditor ctx={ctx} /> : <MemberLeague ctx={ctx} />)}
    </>
  );
}

function NoTeam() {
  return <HostedRoot><div className="body" style={{ paddingTop: 10 }}><HostedCard><QuietLine>Team and alert settings are for managers with a team in this league.</QuietLine></HostedCard></div></HostedRoot>;
}

/* ---------- My Team ---------- */

function TeamTab({ ctx, mine }: { ctx: HostedScreenCtx; mine: any }) {
  const leagueId = ctx.leagueId;
  const L = `/api/hosted/leagues/${leagueId}`;
  const { busy, run } = useRun(leagueId);
  const [help, setHelp] = useState(false);
  const [editManagers, setEditManagers] = useState(false);
  const [name, setName] = useState(mine.name ?? "");
  const [abbrev, setAbbrev] = useState(mine.abbrev ?? "");
  const kind: string | undefined = ctx.league?.kind;
  const prefs = ctx.meta?.notifyPrefs ?? DEFAULT_PREFS;
  const alerts = alertRowsFor(kind, undefined, { commissioner: !!ctx.isCommissioner, email: useSiteEmails() });
  const savedAlert = (k: string) => prefs[k] ?? (DEFAULT_PREFS as any)[k];
  const [staged, setStaged] = useState<Record<string, boolean>>({});
  const alertOn = (k: string) => staged[k] ?? savedAlert(k);
  // The color saves at once, as today; the pick shows until the league reloads with it.
  const [color, setColor] = useState<string | null | undefined>(undefined);
  const shownColor = color !== undefined ? color : mine.color ?? null;
  const managersUrl = `${L}/teams/${mine.id}/managers`;
  const managers = useQuery<any>({ queryKey: [managersUrl] });
  const nameChanged = name.trim() !== (mine.name ?? "") || abbrev !== (mine.abbrev ?? "");
  const alertPatch = Object.fromEntries(Object.entries(staged).filter(([k, v]) => v !== savedAlert(k)));
  const dirty = (nameChanged && !!name.trim()) || Object.keys(alertPatch).length > 0;
  const save = async () => {
    if (nameChanged && name.trim()) { const ok = await run(() => apiRequest("PUT", `${L}/fun/team`, { name: name.trim(), abbrev }), "Team saved"); if (!ok) return; }
    if (Object.keys(alertPatch).length) { const ok = await run(() => apiRequest("PUT", `${L}/fun/notify-prefs`, alertPatch), "Notifications saved"); if (ok) setStaged({}); }
  };
  const saveColor = (next: string | null) => {
    if (busy || next === (mine.color ?? null)) { setColor(undefined); return; }
    setColor(next);
    void run(() => apiRequest("PUT", `${L}/fun/team/color`, { color: next }), next ? "Team color saved" : "Team color removed").then((ok) => { if (!ok) setColor(undefined); });
  };
  const any = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = any.current;
    if (!el) return;
    const commit = () => saveColor(normalizeTeamColor(el.value));
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  });
  const m = managers.data;
  const rows = m?.ready ? managerRows(m, !!ctx.meta?.sample) : [];
  return (
    <>
      <HostedRoot>
        <div className="body">
          <SectionHead title="Team Name" level={3} meta={hasHelp(discordInviteOf(ctx.league)) ? <button type="button" className="link" onClick={() => setHelp(true)}>Get Help</button> : undefined} />
          <div className="pad" style={{ display: "grid", gap: 8 }}>
            <label className="fin hse-fin"><input value={name} maxLength={TEAM_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Team name" aria-label="Team name" /><em>{name.length} of {TEAM_NAME_MAX}</em></label>
            <label className="fin hse-fin"><input value={abbrev} maxLength={4} onChange={(e) => setAbbrev(cleanAbbrev(e.target.value))} placeholder="ABBR" aria-label="Team abbreviation" /><em>{abbrev.length} of 4</em></label>
          </div>
          <div className="onl">Checked for language that is not allowed on {siteName()}.</div>

          <SectionHead title="Team Color" level={3} meta="Everyone in the League Sees It" />
          <div className="swat" role="group" aria-label="Team color">
            {TEAM_COLOR_SWATCHES.map((s) => (
              <button key={s.name} type="button" className={cx("hse-sw", s.hex === shownColor && "on")} aria-pressed={s.hex === shownColor} aria-label={s.name} title={s.name}
                style={{ background: s.hex ?? NO_COLOR_SWATCH_BG }} onClick={() => saveColor(s.hex)} />
            ))}
          </div>
          <label className="onl hse-any">Any Color <input ref={any} type="color" value={(shownColor ?? TEAM_COLOR_PICKER_DEFAULT).toLowerCase()} onChange={(e) => setColor(normalizeTeamColor(e.target.value))} aria-label="Any color" /></label>

          <SectionHead title="Team Image" level={3} meta="PNG, JPEG or WebP" />
          <HostedCard>
            <ImageRow src={mine.logoUrl ?? null} fallback={teamInitials(mine.name)} title="Your Team Image" busy={busy}
              onPick={(f) => void run(async () => uploadImage(`${L}/fun/team/logo`, await squareBlob(f)), "Team image saved")}
              onClear={() => void run(() => apiRequest("DELETE", `${L}/fun/team/logo`, {}), "Team image removed")} />
          </HostedCard>
          {ctx.isCommissioner && (
            <>
              <SectionHead title="League Image" level={3} meta="Commissioner" />
              <HostedCard>
                <ImageRow src={ctx.league?.logoUrl ?? null} fallback={teamInitials(ctx.league?.name ?? "")} title="The League Image" busy={busy}
                  onPick={(f) => void run(async () => uploadImage(`${L}/fun/league/logo`, await squareBlob(f)), "League image saved")} />
              </HostedCard>
            </>
          )}

          {m?.ready && !editManagers && (
            <>
              <SectionHead title={CO_MANAGER_COPY.heading} level={3} meta={`Up to ${m.max} Co-Managers`} />
              <HostedCard>
                {rows.map((r) => <div key={r.key} className="fl"><span><b>{r.name}</b><span className="d">{r.line}</span></span><span /></div>)}
                {(m.canEdit || m.canLeave || m.managers.some((x: any) => x.canRemove || x.canMakeOwner)) && (
                  <button type="button" className="fl" onClick={() => setEditManagers(true)}><span className="link" style={{ fontSize: 14 }}>{m.canEdit && !m.full ? "Add a Co-Manager" : "Manage Co-Managers"}</span><span /></button>
                )}
              </HostedCard>
            </>
          )}
        </div>
      </HostedRoot>
      {editManagers && (
        <>
          <div className="bg-background pb-2"><TeamManagersCard leagueId={leagueId} franchiseId={mine.id} compact /></div>
          <HostedRoot><div className="pad" style={{ paddingTop: 8 }}><button type="button" className="btn out full" onClick={() => setEditManagers(false)}>Done</button></div></HostedRoot>
        </>
      )}
      <HostedRoot>
        <div className="body">
          <SectionHead title="Notifications" level={3} meta="Inbox and Push" />
          <HostedCard>
            {alerts.map((a) => <SwitchRow key={a.key} label={a.label} hint={a.hint} on={alertOn(a.key)} disabled={busy} onChange={(v) => setStaged((s) => ({ ...s, [a.key]: v }))} />)}
          </HostedCard>
          <div className="onl">{NOTIFY_NOTES.alerts}</div>
          <div className="pad" style={{ marginTop: 12 }}>
            <button type="button" className={cx("btn", "full", !dirty && "gray")} disabled={!dirty || busy} onClick={() => void save()}>{busy ? "Saving" : "Save"}</button>
          </div>
        </div>
      </HostedRoot>
      <div className="bg-background pb-6">
        <LeaveLeague leagueId={leagueId} leagueName={ctx.league?.name} isCommissioner={!!ctx.meta?.isOwner} coCommissioner={!!ctx.isCommissioner && !ctx.meta?.isOwner && (ctx.meta?.myFranchiseIds?.length ?? 1) <= 1} hasTeam compact />
      </div>
      {help && <GetHelpSheet leagueName={ctx.league?.name} discordUrl={discordInviteOf(ctx.league)} onClose={() => setHelp(false)} />}
    </>
  );
}

/* ---------- Notifications ---------- */

function NotifyTab({ ctx }: { ctx: HostedScreenCtx }) {
  const leagueId = ctx.leagueId;
  const kind: string | undefined = ctx.league?.kind;
  const { busy, run } = useRun(leagueId);
  const device = usePushDevice();
  const emails = useSiteEmails();
  // A member who has saved nothing reads the league kind's defaults (a full-season league emails trades and the draft).
  const defaults = defaultPrefsFor(kind);
  const prefs = ctx.meta?.notifyPrefs ?? defaults;
  const savedEmail: Record<string, boolean> = useMemo(() => ({ ...defaults.email, ...(prefs.email ?? {}) }), [defaults.email, prefs.email]);
  const savedPush: Record<string, any> = useMemo(() => ({ ...DEFAULT_PUSH, ...(prefs.push ?? {}) }), [prefs.push]);
  const [email, setEmail] = useState<Record<string, boolean>>({});
  const [push, setPush] = useState<Record<string, any>>({});
  const emailOn = (k: string) => email[k] ?? savedEmail[k] === true;
  const pushOn = (k: string) => (push[k] ?? savedPush[k]) !== false;
  const emailPatch = Object.fromEntries(Object.entries(email).filter(([k, v]) => v !== (savedEmail[k] === true)));
  const pushPatch = Object.fromEntries(Object.entries(push).filter(([k, v]) => v !== savedPush[k]));
  const dirty = Object.keys(emailPatch).length > 0 || Object.keys(pushPatch).length > 0;
  const save = async () => {
    const body: Record<string, unknown> = {};
    if (Object.keys(emailPatch).length) body.email = emailPatch;
    if (Object.keys(pushPatch).length) body.push = pushPatch;
    if (await run(() => apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/notify-prefs`, body), "Notifications saved")) { setEmail({}); setPush({}); }
  };
  let pushBody: ReactNode;
  if (!device.enabled) pushBody = <QuietLine>Push notifications open once the site&apos;s push keys are set. Email carries on until then.</QuietLine>;
  else if (!device.supported) pushBody = <QuietLine>This browser cannot receive push. On a phone, add the site to the home screen first.</QuietLine>;
  else {
    pushBody = (
      <>
        <SwitchRow label="Push on This Device" hint="Notifications reach this phone or browser even with the site closed." on={!!device.on} disabled={device.busy} onChange={(v) => void device.flip(v)} />
        {pushRows(isFootballKind(kind)).map((r) => <SwitchRow key={r.key} label={headlineCase(r.label)} hint={r.hint} on={pushOn(r.key)} onChange={(v) => setPush((p) => ({ ...p, [r.key]: v }))} />)}
        <div className="fl hse-quiet-hours">
          <label><b>Quiet From</b><span className="d">Eastern</span><input type="time" className="fin hse-time" value={push.quietFrom ?? savedPush.quietFrom ?? ""} onChange={(e) => setPush((p) => ({ ...p, quietFrom: e.target.value }))} /></label>
          <label><b>Quiet Until</b><span className="d">Eastern</span><input type="time" className="fin hse-time" value={push.quietTo ?? savedPush.quietTo ?? ""} onChange={(e) => setPush((p) => ({ ...p, quietTo: e.target.value }))} /></label>
        </div>
      </>
    );
  }
  return (
    <>
      <HostedRoot>
        <div className="body">
          {emails && <>
          <SectionHead title="Email" level={3} />
          <HostedCard>{emailRowsFor(kind, { commissioner: !!ctx.isCommissioner }).map((r) => <SwitchRow key={r.key} label={r.label} hint={r.hint} on={emailOn(r.key)} onChange={(v) => setEmail((e) => ({ ...e, [r.key]: v }))} />)}</HostedCard>
          <div className="onl">{emailNoteFor(kind)}</div>
          </>}
          <SectionHead title="Push" level={3} />
          <HostedCard>{pushBody}</HostedCard>
          {device.enabled && device.supported && <div className="onl">{NOTIFY_NOTES.push}</div>}
          <div className="pad" style={{ marginTop: 12 }}>
            <button type="button" className={cx("btn", "full", !dirty && "gray")} disabled={!dirty || busy} onClick={() => void save()}>{busy ? "Saving" : "Save"}</button>
          </div>
          <SectionHead title="Notifications Inbox" level={3} />
        </div>
      </HostedRoot>
      <div className="bg-background pb-6">
        <InboxPanel leagueId={leagueId} compact emptyLine={gamePages(kind)?.inboxEmpty} />
        {discordForKind(kind) && <div className="px-4 pt-3"><DiscordLinkCard leagueId={leagueId} isCommissioner={ctx.isCommissioner} /></div>}
      </div>
    </>
  );
}

/* ---------- League ---------- */

/** The commissioner's editor: today's League Settings (the setup wizard's frame, its steps and the League Sheet), and
 *  the Discord setup steps when the link names one. The league's bottom bar hides while it shows (settings.css:
 *  .h4-editor). The league image stays on My Team, where today's Team Settings has it. */
function CommishEditor({ ctx }: { ctx: HostedScreenCtx }) {
  return (
    <div className="h4-editor bg-background pb-8">
      <SettingsTab meta={ctx.meta} d={ctx.d} compact fixedPage="league" />
    </div>
  );
}

/** Exports for a member, as rows (today's ExportsPanel downloads, Title Case labels, a 44px row each). The commissioner's
 *  read API token stays in today's panel, in the League Settings editor. Drawn inside the League tab's kit body. */
function MemberExports({ ctx }: { ctx: HostedScreenCtx }) {
  const [busy, setBusy] = useState<string | null>(null);
  const { toast } = useToast();
  return (
    <>
        <SectionHead title="Exports" level={3} meta="Download as CSV" />
        <HostedCard>
          {EXPORT_DATASETS.map((d) => (
            <button key={d} type="button" className="lrow nodot" disabled={busy != null} onClick={() => void downloadExport(ctx.leagueId, ctx.league?.name ?? "League", ctx.league?.seasonYear, d, setBusy, toast)}>
              <span>{busy === d ? "Preparing" : headlineCase(EXPORT_LABELS[d])}</span>
              <span className="hse-csv">CSV</span>
            </button>
          ))}
        </HostedCard>
        <div className="onl">{EXPORTS_NOTE}</div>
    </>
  );
}

/** A member's League tab: the league at a glance from the rule book, the way to the full rules, Leave League and the
 *  exports. */
function MemberLeague({ ctx }: { ctx: HostedScreenCtx }) {
  const book = ruleBook({ league: ctx.league, franchises: ctx.franchises, isCommissioner: false, today: etToday() });
  return (
    <>
      <HostedRoot>
        <div className="body">
          <SectionHead title="League Settings" level={3} meta="Set by the Commissioner" />
          <HostedCard>
            {book.league.rows.map((r, i) => <div key={`${r.label}${i}`} className="rr"><span>{r.label}</span><span>{r.plain ?? r.short}</span></div>)}
            <button type="button" className="lrow nodot" onClick={() => ctx.setTab("rules")}>
              <span>All Rules<span className="d">Key dates, scoring, rosters, moves and the constitution</span></span>
              <span className="chv"><HostedIcon name="chev" size="s" /></span>
            </button>
          </HostedCard>
          {!ctx.myFranchiseId && <div className="onl">You are viewing this league without a team.</div>}
          <MemberExports ctx={ctx} />
        </div>
      </HostedRoot>
      {!ctx.myFranchiseId && <div className="bg-background pb-6"><LeaveLeague leagueId={ctx.leagueId} leagueName={ctx.league?.name} isCommissioner={false} hasTeam={false} compact /></div>}
    </>
  );
}
