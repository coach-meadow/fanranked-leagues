import { siteName } from "../../../../../league-site/identity";
/**
 * The desktop League tab's Discord card: a chat mark, the server's name, one line and one
 * button. DiscordLinkCard reads the member's state and makes the moves; this file only says it in a row. What linking
 * does sits behind the head's "i".
 */
import type { ReactNode } from "react";
import { FOCUS, SmallButton } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { useFramePad } from "./leagueFrame";

export type DiscordRowState =
  /** The commissioner's: no server yet, or one FanRanked lost. */
  | { kind: "noServer"; lost: string | null; onSetUp: () => void }
  | { kind: "notLinked"; server: string; onConnect: () => Promise<void> }
  | { kind: "notJoined"; server: string; as: string; onJoin: () => Promise<void>; dmClosed: boolean }
  | { kind: "in"; server: string; as: string; url: string; onDisconnect: () => Promise<void>; dmClosed: boolean };

export function DiscordRow({ s }: { s: DiscordRowState }) {
  const pad = useFramePad();
  const link = `font-semibold text-primary hover:underline ${FOCUS}`;
  const as = (name: string) => <>Connected as <b className="font-semibold text-foreground">{name}</b></>;
  const row: { name: string; line: ReactNode; act: ReactNode; info: string } =
    s.kind === "noServer" ? {
      name: s.lost ? "League Discord Disconnected" : "Set Up a League Discord",
      line: s.lost ? `${siteName()} lost ${s.lost}` : "Post every move in your server",
      act: <SmallButton onClick={s.onSetUp}>{s.lost ? "Reconnect" : "Set Up"}</SmallButton>,
      info: s.lost ? "Reconnect it, or connect another server." : `Connect a Discord server and ${siteName()} makes the league channels, posts every move there, and seats each manager. Anyone already in the server keeps their name.`,
    } : s.kind === "notLinked" ? {
      name: s.server, line: "Get trades, waivers and lineup notices as DMs", act: <SmallButton onClick={s.onConnect}>Connect</SmallButton>,
      info: `Link your Discord and ${siteName()} seats you in the league server under your team name.`,
    } : s.kind === "notJoined" ? {
      name: s.server, line: as(s.as), act: <SmallButton onClick={s.onJoin}>Join Server</SmallButton>,
      info: "Take your seat in the league server under your team name.",
    } : {
      name: s.server,
      line: <>{as(s.as)} <button type="button" onClick={() => void s.onDisconnect()} className={`ml-1.5 underline hover:text-foreground ${FOCUS}`}>Disconnect</button></>,
      act: <a href={s.url} target="_blank" rel="noopener" aria-label="Open in Discord" className={`whitespace-nowrap text-[12px] ${link}`}>Open <span aria-hidden>›</span></a>,
      info: "Trades, waivers and lineup notices reach you as DMs. Disconnect unlinks your Discord in every league.",
    };
  return (
    <Card>
      <CardHead title="Discord" info={row.info} />
      <div className={`flex items-center gap-2.5 py-[9px] ${pad}`} data-testid="discord-link-callout">
        <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-white"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor"><path d="M4 5h16v11H9l-5 4z" /></svg></span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold leading-snug [overflow-wrap:anywhere]">{row.name}</div>
          <div className="text-[12px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{row.line}</div>
          {"dmClosed" in s && s.dmClosed && <div className="mt-0.5 text-[12px] leading-snug text-warning">Your Discord DMs are closed to this app. Open them in Discord privacy settings to get notices there.</div>}
        </div>
        <div className="shrink-0">{row.act}</div>
      </div>
    </Card>
  );
}
