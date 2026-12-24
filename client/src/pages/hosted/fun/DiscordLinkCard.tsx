import { siteName } from "../../../../../league-site/identity";
/**
 * A member's Discord for THIS league (integration phase 1, Sep 21 2026; per-league
 * rework Sep 25 2026). Discord is per league. The card reads the league's own
 * status (/fun/discord/mine): whether the commissioner connected a server, whether
 * this member's account is linked, and whether they are seated in that server.
 *   no server, commissioner  -> set one up (jumps to Settings > Messages)
 *   no server, manager       -> nothing on the rail; one line under settings
 *   server, no link          -> Connect Discord (the OAuth round trip, then FanRanked seats them)
 *   server, linked, not in   -> Join server (guilds.join under their team name)
 *   server, linked, in       -> Your Team in Discord, with Open and Disconnect
 * On the desktop League tab the same states and moves draw as one row (DiscordRow.tsx).
 * Two frames: "settings" (the notifications list, both sizes) and "rail". Nothing truncates: every line
 * wraps. Hidden until the site's Discord app is set up and inside the Activity.
 * The OAuth round trip comes back with ?discord=linked|denied|taken|expired|discord
 * (useDiscordLinkResult); the server-install round trip
 * (?discord=server|server_failed|server_denied) is DiscordPanel's to announce.
 */
import { type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { SmallButton } from "./AppShell";
import { DiscordRow } from "./DiscordRow";
import { useLeagueFrame } from "./leagueFrame";
import { goWithin } from "./SetupChecklist";
import { inDiscordActivity } from "@/lib/discordActivity";
import { useDiscordLinkResult } from "./useDiscordLinkResult";

type Mine = {
  enabled: boolean;
  server: { guildId: string; guildName: string | null; url: string; status: string } | null;
  link: { username: string; globalName: string | null; avatarUrl: string | null; dmClosed: boolean } | null;
  inServer: boolean | null;
  isCommissioner: boolean;
};

const SETTINGS_MESSAGES = "?tab=settings&settings=league&group=messages";

/** The Discord mark (Clyde), in Discord's blurple. */
function DiscordMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="#5865F2">
      <path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.058a.082.082 0 0 0 .031.056 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

export function DiscordLinkCard({ frame = "settings", leagueId, isCommissioner = false }: { /** "a": My Team A's card beside the inbox button (myTeamA.css `.dc`). */ frame?: "settings" | "rail" | "a" | /** One row of the league's desktop My Team Settings. */ "desk"; leagueId: string; isCommissioner?: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = `/api/hosted/leagues/${leagueId}/fun/discord/mine`;
  const mine = useQuery<Mine>({ queryKey: [key], staleTime: 60_000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: [key] }); qc.invalidateQueries({ queryKey: ["/api/discord/me"] }); };
  useDiscordLinkResult(refresh);
  const onLeagueTab = useLeagueFrame() !== null && frame !== "desk";
  if (!mine.data?.enabled || inDiscordActivity()) return null;
  const { server, link, inServer } = mine.data;
  const commish = isCommissioner || mine.data.isCommissioner;
  const serverOn = !!server && server.status === "connected";
  const serverName = server?.guildName ?? "the league server";

  const start = async () => {
    try {
      const r = await apiRequest("POST", "/api/discord/link/start", { returnTo: window.location.pathname + window.location.search });
      const { url } = await r.json();
      window.location.assign(url);
    } catch (e) { toast({ title: "Could not start", description: errMsg(e), variant: "destructive" }); }
  };
  const join = async () => {
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/discord/join`, {});
      const j = await r.json();
      toast({ title: j.already ? `You are already in ${serverName}` : `You are in ${serverName}` });
      refresh();
    } catch (e) { toast({ title: "Not joined", description: errMsg(e), variant: "destructive" }); }
  };
  const remove = async () => {
    try { await apiRequest("DELETE", "/api/discord/link", {}); refresh(); toast({ title: "Discord disconnected", description: `Your account is unlinked from ${siteName()} in every league.` }); }
    catch (e) { toast({ title: "Not disconnected", description: errMsg(e), variant: "destructive" }); }
  };

  if (onLeagueTab) {
    const name = server?.guildName ?? "League Server";
    if (!serverOn) return commish ? <DiscordRow s={{ kind: "noServer", lost: server ? serverName : null, onSetUp: () => goWithin(SETTINGS_MESSAGES) }} /> : null;
    if (!link) return <DiscordRow s={{ kind: "notLinked", server: name, onConnect: start }} />;
    const as = link.globalName ?? link.username;
    return <DiscordRow s={inServer === false ? { kind: "notJoined", server: name, as, onJoin: join, dmClosed: link.dmClosed } : { kind: "in", server: name, as, url: server!.url, onDisconnect: remove, dmClosed: link.dmClosed }} />;
  }

  // My Team A draws its own green button (myTeamA.css `.btn`); the other frames keep the site's SmallButton.
  const Act = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (frame === "a" ? <button type="button" className="btn" onClick={onClick}>{children}</button> : <SmallButton onClick={onClick}>{children}</SmallButton>);
  // What the card says and offers, by state.
  let title: string;
  let lines: ReactNode[] = [];
  let action: ReactNode = null;
  if (!serverOn) {
    if (!commish) {
      if (frame === "rail") return null;
      title = "Discord";
      lines = [<span key="n">Your commissioner has not connected a Discord server for this league yet.</span>];
    } else {
      title = server ? "League Discord Disconnected" : "Set Up a League Discord";
      lines = [<span key="n">{server ? `${siteName()} lost ${serverName}. Reconnect it, or connect another server.` : `Connect a Discord server and ${siteName()} makes the league channels, posts every move there, and seats each manager. Anyone already in the server keeps their name.`}</span>];
      action = Act({ onClick: () => goWithin(SETTINGS_MESSAGES), children: server ? "Reconnect" : "Set Up" });
    }
  } else if (!link) {
    title = "Connect Your Team in Discord";
    lines = [<span key="n">Link your Discord and {siteName()} seats you in <b className="text-foreground">{serverName}</b>, with trades, waivers and lineup notices as DMs.</span>];
    action = Act({ onClick: start, children: "Connect Discord" });
  } else if (inServer === false) {
    title = `Join ${serverName}`;
    lines = [<span key="c">Connected as <b className="text-foreground">{link.globalName ?? link.username}</b>.</span>, <span key="n">Take your seat in the league server under your team name.</span>];
    action = Act({ onClick: join, children: "Join Server" });
  } else {
    title = "Your Team in Discord";
    lines = [
      <span key="c">In <b className="text-foreground">{serverName}</b> as <b className="text-foreground">{link.globalName ?? link.username}</b>.</span>,
      <span key="n">Trades, waivers and lineup notices reach you as DMs.</span>,
    ];
    action = (
      <div className="flex flex-col items-end gap-1">
        <a href={server!.url} target="_blank" rel="noopener" className="whitespace-nowrap text-[12px] font-bold text-secondary underline">Open in Discord</a>
        <button type="button" onClick={remove} className="text-[11px] text-muted-foreground underline">Disconnect</button>
      </div>
    );
  }
  const closed = link?.dmClosed && serverOn ? <div className="text-[11px] text-warning">Your Discord DMs are closed to this app. Open them in Discord privacy settings to get notices there.</div> : null;

  if (frame === "a") {
    return (
      <div className="dc" data-testid="discord-link-card">
        <DiscordMark />
        <div className="tx">
          <b>{title}</b>
          <span className="q">{lines.map((l, i) => <span key={i}>{i > 0 ? " " : ""}{l}</span>)}</span>
          {closed}
        </div>
        {action}
      </div>
    );
  }
  if (frame === "desk") {
    return (
      <div className="flex items-center gap-4 border-b border-border/70 px-5 py-2.5 text-[13px]" data-testid="discord-link-card">
        <b className="w-[136px] shrink-0 font-semibold">{title}</b>
        <div className="min-w-0 flex-1 text-muted-foreground">{lines.map((l, i) => <span key={i}>{i > 0 ? " " : ""}{l}</span>)}{closed}</div>
        {action}
      </div>
    );
  }
  if (frame === "rail") {
    return (
      <div className="mb-4 rounded-[9px] border border-border bg-background px-4 py-3">
        <div className="flex items-center justify-between gap-3" data-testid="discord-link-callout">
          <DiscordMark className="h-8 w-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold">{title}</div>
            {lines.map((l, i) => <div key={i} className={`${i === 0 ? "text-[12px]" : "text-[11px]"} text-muted-foreground`}>{l}</div>)}
            {closed}
          </div>
          <div className="shrink-0">{action}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-md border border-border bg-card px-3 py-2.5" data-testid="discord-link-card">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-bold">{title}</div>
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
            {link?.avatarUrl && serverOn && <img src={link.avatarUrl} alt="" className="h-5 w-5 shrink-0 rounded-full" />}
            <span>{lines.map((l, i) => <span key={i}>{i > 0 ? " " : ""}{l}</span>)}</span>
          </div>
          {closed}
        </div>
        <div className="shrink-0">{action}</div>
      </div>
    </div>
  );
}
