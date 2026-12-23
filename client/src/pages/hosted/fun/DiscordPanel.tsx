import { siteName } from "../../../../../league-site/identity";
/**
 * Discord for a league (dynasty build plan 7.3, extended Sep 21 2026 for the
 * integration's phase 1b). Commissioners only. The way in is Connect a Server,
 * which opens the five-step flow: pick the
 * server, match its channels and its members, choose past messages, connect.
 * A connected league changes any of that from here. The original pasted-webhook path is
 * retired: it only shows for a league that already has one, so
 * it can be removed, or when the app is not configured on this site at all.
 */
import { useEffect, useState } from "react";
import { when } from "./Sheet";
import { invalidateLeague } from "./leagueKeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { DISCORD_EVENTS, DISCORD_EVENT_LABELS, type DiscordEvent } from "@shared/hosted/discord";
import { SmallButton, BigButton } from "./AppShell";
import { goWithin } from "./SetupChecklist";
import { setupHref, type ImportView } from "@shared/hosted/discordSetup";
import { inputCls, errMsg } from "./Sheet";

type Guild = { guildId: string; guildName: string | null; channels: Record<string, string>; status: string; lastError: string | null; lastPostAt: string | null; posts: number; connectedAt: string; hasWebhook: boolean } | null;
type View = { configured: boolean; masked: string | null; enabled: boolean; buttons: boolean; events: Record<DiscordEvent, boolean>; lastAt: string | null; lastError: string | null; posts: number; guild?: Guild };

const SERVER_RESULT: Record<string, { title: string; description?: string; bad?: boolean }> = {
  server: { title: "Server connected", description: `${siteName()} made the league channels and seated every manager who has linked their Discord.` },
  server_failed: { title: "Server not connected", description: `Discord added the app, but ${siteName()} could not finish. Press Refresh below and then Connect.`, bad: true },
  server_denied: { title: "Server not connected", description: "You closed the Discord screen before adding the app.", bad: true },
};

const DEFAULT_EVENTS = Object.fromEntries(DISCORD_EVENTS.map((e) => [e, e !== "chat"])) as Record<DiscordEvent, boolean>;
const CHANNEL_LABEL: Record<string, string> = { league: "League", trades: "Trades", waivers: "Waivers", draft: "Draft", chat: "Chat", board: "Board", rules: "Rules", injuries: "Injuries", "trade-block": "Trade Block", commissioner: "Commissioner", voice: "Draft Room" };

export function DiscordPanel({ leagueId, view, compact = false }: { leagueId: string; view: View | null | undefined; compact?: boolean }) {
  const v: View = view ?? { configured: false, masked: null, enabled: false, buttons: false, events: DEFAULT_EVENTS, lastAt: null, lastError: null, posts: 0, guild: null };
  const guild = v.guild ?? null;
  const [url, setUrl] = useState("");
  const [enabled, setEnabled] = useState(v.enabled);
  const [buttons, setButtons] = useState(v.buttons);
  const [events, setEvents] = useState<Record<DiscordEvent, boolean>>({ ...DEFAULT_EVENTS, ...(v.events ?? {}) });
  const [busy, setBusy] = useState(false);
  const [testNote, setTestNote] = useState<string | null>(null);
  const qc = useQueryClient();
  const { toast } = useToast();
  const cfg = useQuery<{ enabled: boolean }>({ queryKey: ["/api/discord/config"], staleTime: 600_000 });
  useEffect(() => { setEnabled(v.enabled); setButtons(v.buttons); setEvents({ ...DEFAULT_EVENTS, ...(v.events ?? {}) }); }, [v.enabled, v.buttons, JSON.stringify(v.events ?? {})]);
  // Back from Discord's add-app screen: the callback connected the server (or could not) and landed here.
  useEffect(() => {
    const u = new URL(window.location.href);
    const r = u.searchParams.get("discord");
    const msg = r ? SERVER_RESULT[r] : null;
    if (!r || !msg) return;
    u.searchParams.delete("discord");
    window.history.replaceState(null, "", u.pathname + (u.search || "") + u.hash);
    toast({ title: msg.title, description: msg.description, variant: msg.bad ? "destructive" : undefined });
    invalidateLeague(qc, leagueId);
  }, []);
  const pad = compact ? "px-4" : "px-6";
  const refresh = () => invalidateLeague(qc, leagueId);
  const save = async (patch: any) => {
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/settings`, { discord: patch });
      toast({ title: "Discord settings saved" });
      setUrl("");
      refresh();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const onSave = () => save({ ...(url.trim() ? { webhookUrl: url.trim() } : {}), enabled: url.trim() ? true : enabled, buttons, events });
  const onRemove = () => save({ webhookUrl: "", enabled: false });
  const onTest = async () => {
    setBusy(true); setTestNote(null);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/discord/test`, {});
      const j = await r.json();
      setTestNote(j.sent ? "Posted. Check the channel." : j.lastError ?? "Discord did not take the post.");
      refresh();
    } catch (e) { setTestNote(errMsg(e)); }
    finally { setBusy(false); }
  };
  const disconnect = async () => {
    setBusy(true);
    try { await apiRequest("DELETE", `/api/hosted/leagues/${leagueId}/fun/discord/connect`, {}); toast({ title: "Server disconnected" }); refresh(); }
    catch (e) { toast({ title: "Not disconnected", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const Btn = compact ? BigButton : SmallButton;
  const appOn = !!cfg.data?.enabled;
  const webhookOnly = !appOn;
  return (
    <div>
      {appOn && (guild ? (
        <div className={`${pad} flex flex-col gap-2 py-2`} data-testid="discord-server">
          <div className="text-[13px]">
            Connected to <b>{guild.guildName ?? "your server"}</b>
            {guild.status !== "connected" && <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-[11px] font-bold text-destructive">Disconnected</span>}
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {Object.keys(CHANNEL_LABEL).filter((k) => guild.channels?.[k]).map((k) => <span key={k} className="rounded border border-border bg-card px-1.5 py-0.5">{k === "voice" ? "\u{1F50A} " : "#"}{k === "voice" ? CHANNEL_LABEL.voice : k}</span>)}
          </div>
          <div className="text-[11px] text-muted-foreground">
            League updates, trades and votes, waivers, every draft pick, board threads, rules, injuries and the trade block each post to their channel with buttons; commissioner is private to the Commissioner role; Draft Room is a voice channel for draft night. The draft and every calendar deadline are Discord events. Managers who connect their Discord under My Team take a seat here with the Managers role and get their notices as DMs. Anyone already in the server keeps their name.
          </div>
          {guild.lastError && <div className="text-[12px] text-destructive">{guild.lastError}</div>}
        </div>
      ) : (
        <ConnectServer pad={pad} compact={compact} />
      ))}

      {appOn && guild && guild.status === "connected" && <ServerTools leagueId={leagueId} pad={pad} />}

      {(webhookOnly || (!guild && v.configured)) && (
        <>
          <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>
            {webhookOnly ? "League updates post to a Discord channel with a link to the right screen. In Discord open the channel's settings, choose Integrations, then Webhooks, make one, and paste its URL here." : "This league posts through a pasted channel webhook. Connect a server above for channels, buttons and DMs, then remove the webhook."}
          </div>
          <div className={`${pad} flex flex-col gap-2 pb-2`}>
            <div className="flex items-center gap-2 text-[12px]">
              <span className="text-muted-foreground">Channel:</span>
              {v.configured ? <span className="font-mono">{v.masked}</span> : <span className="text-muted-foreground">not connected</span>}
              {v.configured && <button type="button" onClick={onRemove} disabled={busy} className="text-[11px] text-destructive underline">Remove</button>}
            </div>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={v.configured ? "Paste a new webhook URL to replace it" : "https://discord.com/api/webhooks/..."} className={`${inputCls} w-full`} spellCheck={false} />
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-[3px]" checked={buttons} onChange={(e) => setButtons(e.target.checked)} />
              <span>Show the links as buttons. Only works when the webhook belongs to a Discord application you made; a plain channel webhook rejects buttons.</span>
            </label>
          </div>
        </>
      )}

      {(guild || v.configured) && (
        <div className={`${pad} flex flex-col gap-2 pb-2`}>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Posting on</label>
          <div className="text-[11px] font-bold text-muted-foreground">What Posts</div>
          {DISCORD_EVENTS.map((e) => (
            <label key={e} className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-[3px]" checked={!!events[e]} onChange={(ev) => setEvents({ ...events, [e]: ev.target.checked })} />
              <span>{DISCORD_EVENT_LABELS[e]}</span>
            </label>
          ))}
          <div className="text-[11px] text-muted-foreground">Trades, draft picks, board threads and chat notify like any message. Every other update posts quietly: it shows in its channel without a notification.</div>
          <div className="text-[11px] text-muted-foreground">
            {v.posts > 0 ? `${v.posts} posts` : "No posts yet"}{v.lastAt ? `, last ${when(v.lastAt)}` : ""}.
            {v.lastError ? <span className="text-destructive"> {v.lastError}</span> : null}
          </div>
          {testNote && <div className="text-[12px]">{testNote}</div>}
        </div>
      )}
      <div className={`${pad} flex flex-wrap gap-2 pb-3`}>
        {(guild || v.configured || url.trim()) && <Btn onClick={onSave} disabled={busy}>Save Discord</Btn>}
        {(guild || v.configured) && <Btn onClick={onTest} disabled={busy}>Send a Test Post</Btn>}
        {guild && <button type="button" onClick={disconnect} disabled={busy} className="text-[12px] text-destructive underline">Disconnect Server</button>}
      </div>
    </div>
  );
}

/** The way in for a league with no server: one button that opens the five-step flow. */
function ConnectServer({ pad, compact }: { pad: string; compact: boolean }) {
  const Btn = compact ? BigButton : SmallButton;
  return (
    <div className={`${pad} flex flex-col gap-2 py-2`} data-testid="discord-connect">
      <div className="text-[12px] text-muted-foreground">
        Bring your league's Discord server over. Its channels show in league chat with the same messages both ways, every update posts there with buttons, and each manager's messages show under their team name on {siteName()}. Nobody's name in Discord changes. You choose which channels mirror and whether any past messages come in. Every server is one league's; connect a different server for each league.
      </div>
      <div><Btn onClick={() => goWithin(setupHref("server"))}>Connect a Server</Btn></div>
    </div>
  );
}

/** What a connected league can change: its channels, its matches, and the past messages an import brought in. */
function ServerTools({ leagueId, pad }: { leagueId: string; pad: string }) {
  const { toast } = useToast();
  const key = `/api/hosted/leagues/${leagueId}/fun/discord/setup/import`;
  const imp = useQuery<{ import: ImportView | null; line: string }>({ queryKey: [key], staleTime: 15_000 });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("DELETE", key, {});
      const j = await r.json();
      toast({ title: "Imported messages removed", description: `${Number(j.removed ?? 0).toLocaleString("en-US")} lines came out of league chat. They are still in Discord.` });
      setConfirming(false);
      imp.refetch();
    } catch (e) { toast({ title: "Not removed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const view = imp.data?.import ?? null;
  return (
    <div className={`${pad} flex flex-col gap-2 pb-2`} data-testid="discord-server-tools">
      <div className="flex flex-wrap gap-2">
        <SmallButton variant="outline" onClick={() => goWithin(setupHref("channels"))}>Change Channels</SmallButton>
        <SmallButton variant="outline" onClick={() => goWithin(setupHref("managers"))}>Match Managers</SmallButton>
        {view && !confirming && <SmallButton variant="outline" onClick={() => setConfirming(true)}>Remove Imported Messages</SmallButton>}
      </div>
      {view && <div className="text-[12px] text-muted-foreground">{imp.data?.line}</div>}
      {view && confirming && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-[12px]">
          <span>Take the {view.saved.toLocaleString("en-US")} imported {view.saved === 1 ? "message" : "messages"} out of league chat? Messages mirrored since the server was connected stay, and nothing changes in Discord.</span>
          <SmallButton onClick={remove} disabled={busy}>Remove Them</SmallButton>
          <SmallButton variant="outline" onClick={() => setConfirming(false)} disabled={busy}>Keep Them</SmallButton>
        </div>
      )}
    </div>
  );
}
