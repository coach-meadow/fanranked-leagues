import { siteName } from "../../../../../league-site/identity";
/**
 * Connect a Discord Server: the
 * commissioner's five steps from League Settings, Messages. Pick the server, match its channels, match its members to
 * teams, choose whether past messages come in, then review and connect. Steps 2 to 4 only read; nothing changes in
 * Discord or on FanRanked until the last step's button.
 *
 * The step and the picked server live in the link (`?discordSetup=<step>&guild=<id>`), so Back works and the trip out
 * to Discord's add-app screen lands back on the Channels step. The choices made so far are kept for this browser
 * tab, so that trip does not lose them either.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  SETUP_GUILD_PARAM, SETUP_PARAM, SETUP_STEPS, SETUP_STEP_LABELS, UNSEEN_NOTE, importLine, isSetupStep, matchHowText,
  type HistoryChoice, type HistoryOption, type ImportView, type MemberMatchRow, type SetupChannelRow, type SetupStep, type SetupUse,
} from "@shared/hosted/discordSetup";
import { FOCUS, SmallButton, BigButton } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { Select, errMsg } from "./Sheet";
import { goWithin } from "./SetupChecklist";
import { useUrlParam } from "./tabParam";

type Connectable = { linked: boolean; guilds: { id: string; name: string; botIn: boolean; installUrl: string; owner?: boolean }[]; templateUrl: string | null };
type ChannelsData = { guildId: string; guildName: string; connected: boolean; channels: SetupChannelRow[]; uses: { key: string; label: string }[]; adds: string[]; addsLine: string };
type AddsData = { adds: string[]; addsLine: string; problem: string | null };
type MembersData = { members: MemberMatchRow[]; partial: boolean; ready: boolean; teams: { id: string; name: string }[] };
type HistoryData = { options: HistoryOption[]; seasonStart: string };
export type SetupSummary = {
  serverName: string; mirrored: string[]; notMirrored: string[]; added: string[];
  matched: number; teams: number; matchingReady: boolean; history: HistoryChoice; historyLine: string; import: ImportView | null;
};

type Choice = { mirror: boolean; use: SetupUse };
type Saved = { guildId: string | null; choices: Record<string, Choice>; matches: Record<string, string>; history: HistoryChoice };
const EMPTY: Saved = { guildId: null, choices: {}, matches: {}, history: "none" };

const storeKey = (leagueId: string) => `fr-discord-setup:${leagueId}`;
function readSaved(leagueId: string): Saved {
  try { const raw = window.sessionStorage.getItem(storeKey(leagueId)); return raw ? { ...EMPTY, ...JSON.parse(raw) } : EMPTY; } catch { return EMPTY; }
}
function writeSaved(leagueId: string, s: Saved | null): void {
  try { if (s) window.sessionStorage.setItem(storeKey(leagueId), JSON.stringify(s)); else window.sessionStorage.removeItem(storeKey(leagueId)); } catch { /* private window */ }
}

/** What a feed channel's row says when FanRanked matched it by name. */
const MATCHED_NOTE: Partial<Record<SetupUse, string>> = { updates: "Matched by name to league updates.", trades: "Matched by name to trade updates.", waivers: "Matched by name to waiver updates.", injuries: "Matched by name to injury updates." };
const RETURN_RESULT: Record<string, string> = { server_denied: "You closed the Discord screen before adding the app.", server_failed: `Discord added the app, but ${siteName()} could not read the server. Pick it again.` };

/** An on/off switch drawn as a small track, never a pill. */
function Switch({ on, onChange, disabled, label, compact }: { on: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string; compact: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className={`inline-flex items-center gap-2 text-[12px] font-bold disabled:cursor-default disabled:opacity-55 ${compact ? "min-h-11" : "min-h-9"} ${FOCUS}`}>
      <span aria-hidden="true" className={`relative inline-block h-5 w-9 shrink-0 rounded ${on ? "bg-primary" : "bg-muted-foreground/40"}`}><span className={`absolute top-0.5 h-4 w-4 rounded-[3px] bg-white ${on ? "left-[18px]" : "left-0.5"}`} /></span>
      <span>{on ? "On" : "Off"}</span>
    </button>
  );
}

function StepHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h3 className="font-display text-[26px] leading-tight text-foreground">{title}</h3>
      <p className="mb-3.5 mt-1 max-w-[720px] text-[13px] text-foreground/80">{children}</p>
    </>
  );
}

const Note = ({ children }: { children: ReactNode }) => <div className="mt-2.5 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{children}</div>;

export function DiscordSetup({ leagueId, leagueName, compact = false, connectedGuildId = null, start }: {
  leagueId: string; leagueName: string; compact?: boolean;
  /** The server this league is connected to now, when the flow was opened to change it. */ connectedGuildId?: string | null;
  /** Where to open when the link names nothing (a render with no address bar): a step, a picked server, a finished connect. */
  start?: { step?: SetupStep; guildId?: string; summary?: SetupSummary };
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [stepParam, setStep] = useUrlParam(SETUP_PARAM, isSetupStep);
  const step = stepParam as SetupStep | null;
  const [guildParam, setGuildParam] = useUrlParam(SETUP_GUILD_PARAM, (v) => /^\d{5,32}$/.test(v));
  const [saved, setSavedState] = useState<Saved>(() => readSaved(leagueId));
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<SetupSummary | null>(start?.summary ?? null);
  const setSaved = (patch: Partial<Saved>) => setSavedState((cur) => { const next = { ...cur, ...patch }; writeSaved(leagueId, next); return next; });
  const guildId = guildParam ?? saved.guildId ?? start?.guildId ?? connectedGuildId ?? null;
  const at: SetupStep = step ?? start?.step ?? "server";
  const base = `/api/hosted/leagues/${leagueId}/fun/discord`;

  // Back from Discord's add-app screen: the server it was added to is the one picked. A refusal says so once.
  useEffect(() => {
    if (guildParam && guildParam !== saved.guildId) setSaved({ guildId: guildParam, choices: {}, matches: {} });
    try {
      const u = new URL(window.location.href);
      const r = u.searchParams.get("discord");
      if (r && RETURN_RESULT[r]) {
        u.searchParams.delete("discord");
        window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
        toast({ title: "Server not added", description: RETURN_RESULT[r], variant: "destructive" });
      }
    } catch { /* no window */ }
  }, [guildParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const guilds = useQuery<Connectable>({ queryKey: [`${base}/guilds?setup=1`], enabled: at === "server", staleTime: 15_000 });
  const channels = useQuery<ChannelsData>({ queryKey: [`${base}/setup/channels?guildId=${guildId}`], enabled: !!guildId && at !== "server", staleTime: 60_000 });
  const rows = channels.data?.channels ?? [];
  // A locked row (age-restricted, or private with FanRanked not in it) is off whatever an earlier visit chose.
  const choiceOf = (r: SetupChannelRow): Choice => { const c = saved.choices[r.id] ?? { mirror: r.mirror, use: r.use }; return r.locked ? { ...c, mirror: false } : c; };
  const sent = useMemo(() => rows.map((r) => ({ id: r.id, ...choiceOf(r) })), [rows, saved.choices]); // eslint-disable-line react-hooks/exhaustive-deps
  const mirrorIds = sent.filter((c) => c.mirror).map((c) => c.id);
  const addsKey = JSON.stringify(sent);
  const adds = useQuery<AddsData>({
    queryKey: [`${base}/setup/adds`, guildId, addsKey],
    queryFn: async () => (await apiRequest("POST", `${base}/setup/adds`, { guildId, channels: sent })).json(),
    enabled: !!guildId && rows.length > 0 && (at === "channels" || at === "review"), staleTime: 60_000, placeholderData: (prev) => prev,
  });
  const members = useQuery<MembersData>({ queryKey: [`${base}/setup/members?guildId=${guildId}&channels=${mirrorIds.slice(0, 30).join(",")}`], enabled: !!guildId && (at === "managers" || at === "review"), staleTime: 60_000 });
  const history = useQuery<HistoryData>({ queryKey: [`${base}/setup/history`], enabled: at === "history" || at === "review", staleTime: 600_000 });
  const progress = useQuery<{ import: ImportView | null; line: string }>({ queryKey: [`${base}/setup/import`], enabled: !!summary && summary.history !== "none", refetchInterval: 5_000 });

  // The server's own name for a row never changes; the row list does when a server is picked.
  useEffect(() => { if (at === "server") return; if (!guildId) setStep("server", { replace: true }); }, [at, guildId]); // eslint-disable-line react-hooks/exhaustive-deps

  const memberRows = members.data?.members ?? [];
  const teamOf = (m: MemberMatchRow): string => (m.how === "link" ? m.team : saved.matches[m.id] ?? m.team);
  const howOf = (m: MemberMatchRow): MemberMatchRow["how"] => (m.how === "link" ? "link" : saved.matches[m.id] !== undefined && saved.matches[m.id] !== m.team ? "commissioner" : m.how);
  const teamIds = new Set((members.data?.teams ?? []).map((t) => t.id));
  const matchedTeams = new Set(memberRows.map(teamOf).filter((t) => teamIds.has(t))).size;
  const matchText = `${matchedTeams} of ${members.data?.teams.length ?? 0} teams matched.`;
  const memberPayload = () => memberRows.map((m) => ({ id: m.id, team: teamOf(m), how: howOf(m), username: m.username, nickname: m.nickname }));

  const exit = () => { writeSaved(leagueId, null); goWithin("?tab=settings&settings=league&group=messages"); };
  const go = (to: SetupStep) => { setStep(to); try { window.scrollTo({ top: 0 }); } catch { /* no window */ } };
  const idx = SETUP_STEPS.indexOf(at);
  const picked = guilds.data?.guilds.find((g) => g.id === guildId) ?? null;
  const reconnecting = !!connectedGuildId && connectedGuildId === guildId;

  const next = async () => {
    if (at === "server") {
      if (!picked) return;
      setSaved({ guildId: picked.id });
      if (picked.botIn) { setGuildParam(picked.id, { replace: true }); go("channels"); }
      else window.location.assign(picked.installUrl);
      return;
    }
    if (at === "channels" && adds.data?.problem) { toast({ title: "Check the channels", description: adds.data.problem, variant: "destructive" }); return; }
    if (at !== "review") { go(SETUP_STEPS[idx + 1]); return; }
    setBusy(true);
    try {
      const r = await apiRequest("POST", `${base}/setup/connect`, { guildId, channels: sent, members: memberPayload(), history: saved.history });
      const j = await r.json();
      setSummary(j.summary as SetupSummary);
      writeSaved(leagueId, null);
      invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Not connected", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const saveMatches = async () => {
    setBusy(true);
    try { await apiRequest("PUT", `${base}/setup/members`, { members: memberPayload() }); toast({ title: "Matches saved" }); members.refetch(); }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const linkMe = async () => {
    try {
      const r = await apiRequest("POST", "/api/discord/link/start", { returnTo: window.location.pathname + window.location.search });
      window.location.assign((await r.json()).url);
    } catch (e) { toast({ title: "Could not start", description: errMsg(e), variant: "destructive" }); }
  };

  const pad = compact ? "px-3.5" : "px-6";
  const done = !!summary;
  const Btn = compact ? BigButton : SmallButton;
  const nextLabel = at === "review" ? (reconnecting ? "Save Changes" : "Connect Server") : at === "server" && picked && !picked.botIn ? `Add ${siteName()} to This Server` : "Next";
  const nextOff = busy || (at === "server" && !picked) || (at === "channels" && (!channels.data || !!channels.error)) || (at === "review" && (!channels.data || !adds.data));
  const serverName = summary?.serverName ?? channels.data?.guildName ?? picked?.name ?? "";
  const onNames = sent.filter((c) => c.mirror).map((c) => `#${rows.find((r) => r.id === c.id)?.name ?? ""}`);
  const offNames = sent.filter((c) => !c.mirror).map((c) => `#${rows.find((r) => r.id === c.id)?.name ?? ""}`);
  const historyLabel = history.data?.options.find((o) => o.id === saved.history)?.label ?? "Do Not Import";
  const rowGrid = compact ? "grid grid-cols-2 gap-x-2.5 gap-y-1.5 px-3 py-2.5" : "grid items-center gap-2.5 px-3 py-2";
  const sumRows: [string, ReactNode][] = done ? [
    ["Server", summary!.serverName],
    ["Channels Mirrored", `${summary!.mirrored.length}: ${summary!.mirrored.map((s) => `#${s}`).join(", ")}`],
    ["Left in Discord Only", summary!.notMirrored.length ? summary!.notMirrored.map((s) => `#${s}`).join(", ") : "None"],
    [`Channels ${siteName()} Adds`, summary!.added.length ? summary!.added.map((s) => `#${s}`).join(", ") : "None"],
    ["Managers", summary!.matchingReady ? `${summary!.matched} of ${summary!.teams} teams matched.` : "Matching opens once the update is applied."],
    ["Past Messages", summary!.history === "none" ? summary!.historyLine : progress.data ? importLine(progress.data.import) : summary!.historyLine],
  ] : [
    ["Server", serverName],
    ["Channels Mirrored", `${onNames.length}: ${onNames.join(", ")}`],
    ["Left in Discord Only", offNames.length ? offNames.join(", ") : "None"],
    [`Channels ${siteName()} Adds`, adds.data ? (adds.data.adds.length ? adds.data.adds.map((s) => `#${s}`).join(", ") : "None") : "Checking."],
    ["Managers", members.data ? (members.data.ready ? matchText : "Matching opens once the update is applied.") : "Checking."],
    ["Past Messages", saved.history === "none" ? "None. Mirroring starts today." : `${historyLabel}. Counted as it imports.`],
  ];

  return (
    <div className={compact ? "pb-4" : "mx-6 my-4"} data-testid="discord-setup">
      <div className={`${compact ? "px-3.5 pt-3" : "pb-3"}`}>
        <h2 className="font-display text-[30px] leading-[1.1] text-foreground">Connect a Discord Server</h2>
        <div className="mt-1 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{leagueName}</div>
      </div>
      <div className={compact ? "" : "overflow-hidden rounded-lg border border-border bg-background"}>
        <ol className={`flex flex-wrap gap-1.5 ${compact ? "px-3.5 pt-3" : "px-6 pt-4"}`} aria-label="Steps">
          {SETUP_STEPS.map((s, i) => (
            <li key={s} aria-current={s === at && !done ? "step" : undefined} className={`flex-1 border-t-[3px] pt-1.5 font-semibold ${compact ? "min-w-[60px] text-[11px]" : "min-w-[120px] text-[12px]"} ${done || i < idx ? "border-primary text-foreground/80" : i === idx ? "border-secondary font-bold text-foreground" : "border-border text-muted-foreground"}`}>
              {i + 1}. {SETUP_STEP_LABELS[s]}
            </li>
          ))}
        </ol>

        <div className={`${pad} pb-1.5 pt-4`}>
          {at === "server" && !done && (
            <>
              <StepHead title="Pick Your League's Server">These are the Discord servers you manage. {siteName()} asks Discord for permission to read and post in the one you pick, then mirrors it with your league chat.</StepHead>
              {guilds.isLoading ? <Note>Looking up your servers.</Note> : guilds.isError ? <div className="text-[12px] text-destructive">{errMsg(guilds.error)}</div> : !guilds.data?.linked ? (
                <div className="flex flex-col items-start gap-2">
                  <div className="text-[13px]">First connect your own Discord account, so {siteName()} can see which servers you manage.</div>
                  <Btn onClick={linkMe}>Connect My Discord</Btn>
                </div>
              ) : (
                <>
                  {guilds.data.guilds.map((g) => (
                    <div key={g.id} className={`mb-2 flex flex-wrap items-center justify-between gap-3 rounded-md border px-3.5 py-3 ${g.id === guildId ? "border-secondary bg-secondary/5" : "border-border"}`}>
                      <div className="min-w-0">
                        <div className="text-[14px] font-bold [overflow-wrap:anywhere]">{g.name}</div>
                        <div className="text-[12px] text-muted-foreground">{g.owner ? "You are the owner" : "You can manage it"} · {g.botIn ? `${siteName()} is already in this server` : `${siteName()} is not in this server yet`}</div>
                      </div>
                      <SmallButton variant={g.id === guildId ? "primary" : "outline"} onClick={() => { setSaved(g.id === saved.guildId ? { guildId: g.id } : { guildId: g.id, choices: {}, matches: {} }); setGuildParam(g.id, { replace: true }); }} className={compact ? "min-h-11" : ""}>{g.id === guildId ? "Selected" : "Use This Server"}</SmallButton>
                    </div>
                  ))}
                  {guilds.data.guilds.length === 0 && <Note>You do not manage any Discord servers yet.</Note>}
                  <Note>
                    No server yet?{" "}
                    {guilds.data.templateUrl ? <a href={guilds.data.templateUrl} target="_blank" rel="noreferrer" className={`font-semibold text-primary ${FOCUS}`}>Start a new league server in Discord</a> : "Start a new league server in Discord"}
                    {" "}with every channel ready, then come back and pick it.{" "}
                    <button type="button" onClick={() => guilds.refetch()} className={`font-semibold text-primary ${FOCUS}`}>Refresh</button>
                  </Note>
                </>
              )}
            </>
          )}

          {at === "channels" && !done && (
            <>
              <StepHead title="Match the Channels">Every channel you leave on shows in {siteName()} chat under the same name, with the same messages, both ways. {siteName()} matched what it could by name. Private channels start off.</StepHead>
              {channels.isLoading ? <Note>Reading the server's channels.</Note> : channels.isError ? <div className="text-[12px] text-destructive">{errMsg(channels.error)}</div> : (
                <div className="overflow-hidden rounded-md border border-border">
                  {!compact && <div className="grid grid-cols-[minmax(0,1.3fr)_90px_minmax(0,1.6fr)] items-center gap-2.5 border-b border-border bg-card px-3 py-2 text-[11px] font-bold text-muted-foreground"><span>Discord Channel</span><span>Mirror</span><span>Use For</span></div>}
                  {rows.length === 0 && <div className="px-3 py-3 text-[13px] text-muted-foreground">This server has no text channels of its own yet. {siteName()} adds the ones it needs.</div>}
                  {rows.map((r) => {
                    const c = choiceOf(r);
                    const note = r.ageRestricted ? "Age-restricted. This channel cannot be mirrored." : r.unseen ? UNSEEN_NOTE : r.isPrivate ? `Private in Discord. On ${siteName()} only commissioners would see it.` : !channels.data?.connected && c.mirror && c.use === r.use ? MATCHED_NOTE[r.use] ?? null : null;
                    const set = (patch: Partial<Choice>) => setSaved({ choices: { ...saved.choices, [r.id]: { ...c, ...patch } } });
                    return (
                      <div key={r.id} className={`${rowGrid} border-b border-border/60 text-[13px] last:border-b-0 ${compact ? "" : "grid-cols-[minmax(0,1.3fr)_90px_minmax(0,1.6fr)]"}`}>
                        <div className="min-w-0">
                          <b className="inline-flex items-center gap-1 [overflow-wrap:anywhere]">{r.isPrivate ? <Lock className="h-3 w-3 shrink-0" aria-hidden="true" /> : "#"} {r.name}</b>
                          {note && <div className="text-[12px] text-muted-foreground">{note}</div>}
                          {r.unseen && <div><button type="button" onClick={() => channels.refetch()} disabled={channels.isFetching} className={`text-[12px] font-semibold text-primary ${FOCUS}`}>{channels.isFetching ? "Checking" : "Check again"}</button></div>}
                        </div>
                        <div className={compact ? "justify-self-end" : ""}><Switch on={c.mirror} disabled={r.locked} compact={compact} label={`Mirror #${r.name}`} onChange={(mirror) => set({ mirror })} /></div>
                        <div className={compact ? "col-span-2" : ""}>
                          {c.mirror ? (
                            <Select aria-label={`Use #${r.name} for`} value={r.isPrivate ? "talk" : c.use} disabled={r.isPrivate} onChange={(v) => set({ use: v as SetupUse })} className={compact ? "h-11" : "h-9 text-[13px]"}>
                              {(channels.data?.uses ?? []).map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
                            </Select>
                          ) : <span className="text-[12px] text-muted-foreground">Not mirrored. Stays in Discord only.</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {adds.data?.problem && <div className="mt-2.5 text-[12px] font-semibold text-destructive">{adds.data.problem}</div>}
              <Note>{adds.data?.addsLine ?? channels.data?.addsLine ?? ""}</Note>
              <div className="mt-1 text-[12px] text-muted-foreground">Voice channels are not mirrored. A channel made later in Discord shows up in {siteName()} by itself.</div>
            </>
          )}

          {at === "managers" && !done && (
            <>
              <StepHead title="Match Managers to Teams">A matched member's Discord messages show under their team name on {siteName()}. Anyone you leave unmatched shows under their Discord name until you or they match it.</StepHead>
              {members.isLoading ? <Note>Reading the server's members.</Note> : members.isError ? <div className="text-[12px] text-destructive">{errMsg(members.error)}</div> : (
                <>
                  {!members.data?.ready && <div className="mb-2.5 rounded-md border border-border bg-card px-3 py-2 text-[12px]">Matching opens once the update is applied. Members who link their own Discord account already show under their team.</div>}
                  <div className="overflow-hidden rounded-md border border-border">
                    {!compact && <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)] items-center gap-2.5 border-b border-border bg-card px-3 py-2 text-[11px] font-bold text-muted-foreground"><span>Discord Member</span><span>Team</span><span>How It Was Matched</span></div>}
                    {memberRows.length === 0 && <div className="px-3 py-3 text-[13px] text-muted-foreground">No members to show yet.</div>}
                    {memberRows.map((m) => (
                      <div key={m.id} className={`${rowGrid} border-b border-border/60 text-[13px] last:border-b-0 ${compact ? "" : "grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)]"}`}>
                        <div className={`min-w-0 ${compact ? "col-span-2" : ""}`}><b className="[overflow-wrap:anywhere]">{m.username}</b><div className="text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{m.nickname ? `Nickname: ${m.nickname}` : "No nickname"}</div></div>
                        <div className={compact ? "col-span-2" : ""}>
                          <Select aria-label={`Team for ${m.username}`} value={teamOf(m)} disabled={m.how === "link" || !members.data?.ready} onChange={(v) => setSaved({ matches: { ...saved.matches, [m.id]: v } })} className={compact ? "h-11" : "h-9 text-[13px]"}>
                            <option value="">Pick a Team</option>
                            {(members.data?.teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            <option value="none">Not in the League</option>
                          </Select>
                        </div>
                        <div className={`text-[12px] text-muted-foreground ${compact ? "col-span-2" : ""}`}>{matchHowText({ team: teamOf(m), how: howOf(m) })}</div>
                      </div>
                    ))}
                  </div>
                  {members.data?.partial && <Note>Discord did not list every member of this server, so this shows the managers who linked Discord and anyone who wrote recently. The rest can be matched later, as they speak.</Note>}
                  <Note><b className="text-foreground">{matchText}</b> A matched member gets the Managers role in Discord, so an @everyone in league chat reaches them. Matching does not hand over a team: each manager still claims theirs with the league's invite.</Note>
                </>
              )}
            </>
          )}

          {at === "history" && !done && (
            <>
              <StepHead title="Bring in Past Messages?">Your call. Mirroring starts from today either way.</StepHead>
              {(history.data?.options ?? []).map((o) => {
                const on = o.id === saved.history;
                return (
                  <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => setSaved({ history: o.id })} className={`mb-2 flex w-full items-start gap-3 rounded-md border px-3.5 py-3 text-left ${on ? "border-secondary bg-secondary/5" : "border-border bg-background"} ${FOCUS}`}>
                    <span aria-hidden="true" className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-secondary" : "border-muted-foreground"}`}>{on && <span className="h-2 w-2 rounded-full bg-secondary" />}</span>
                    <span className="min-w-0 flex-1"><b className="block text-[14px]">{o.label}</b><span className="text-[12px] text-muted-foreground">{o.desc}</span></span>
                    {o.id !== "none" && <span className="text-right text-[12px] font-semibold text-muted-foreground">Counted as it imports</span>}
                  </button>
                );
              })}
              <Note>A message a member deletes in Discord is removed from {siteName()} too. You can clear imported messages later in League Settings.</Note>
            </>
          )}

          {(at === "review" || done) && (
            <>
              {done && (
                <div className="mb-3.5 rounded-md border border-primary/40 bg-primary/10 px-3.5 py-3 text-[14px]">
                  <b>Connected.</b> League chat and the {summary!.serverName} server are now one conversation.{" "}
                  <button type="button" onClick={() => goWithin("?tab=chat")} className={`font-semibold text-primary ${FOCUS}`}>Open League Chat</button>
                </div>
              )}
              <StepHead title={done ? "What Was Set Up" : "Review and Connect"}>{done ? "Change any of this later in League Settings, under Messages." : `Nothing changes in Discord or on ${siteName()} until you press ${reconnecting ? "Save Changes" : "Connect Server"}.`}</StepHead>
              <dl className={`grid gap-x-4 rounded-md border border-border p-3.5 text-[13px] ${compact ? "grid-cols-1 gap-y-0.5" : "grid-cols-[200px_minmax(0,1fr)] gap-y-2"}`}>
                {sumRows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className={`font-bold text-foreground/80 ${compact ? "mt-2 first:mt-0" : ""}`}>{k}</dt>
                    <dd className="[overflow-wrap:anywhere]">{v}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>

        <div className={`flex flex-wrap items-center justify-between gap-2.5 ${compact ? "px-3.5 pb-4 pt-3" : "px-6 pb-5 pt-3.5"}`}>
          <div>
            {!done && idx > 0 && <SmallButton variant="outline" onClick={() => go(SETUP_STEPS[idx - 1])} className={compact ? "min-h-11" : ""}>Back</SmallButton>}
            {done && <SmallButton variant="outline" onClick={exit} className={compact ? "min-h-11" : ""}>Back to League Settings</SmallButton>}
          </div>
          {!done && (
            <div className="flex flex-wrap items-center gap-3.5">
              <button type="button" onClick={exit} className={`text-[13px] font-semibold text-primary ${compact ? "min-h-11" : ""} ${FOCUS}`}>Skip for now</button>
              {at === "managers" && reconnecting && members.data?.ready && <SmallButton variant="outline" onClick={saveMatches} disabled={busy} className={compact ? "min-h-11" : ""}>Save Matches</SmallButton>}
              <SmallButton onClick={next} disabled={nextOff} className={compact ? "min-h-11" : ""}>{busy && at === "review" ? "Connecting" : nextLabel}</SmallButton>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
