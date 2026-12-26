/**
 * League news (dynasty build plan 5.3): MLB moves on this league's players
 * over the last week (IL, activations, trades, signings, options, recalls)
 * and who sits on the injured list right now. Fun primitives only.
 */
import { useState, type ReactNode } from "react";

import { PlayerName } from "./PlayerCard";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { useQuery } from "@tanstack/react-query";
import { errMsg } from "@/lib/errMsg";
import { Segmented as PhoneSegmented } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { Segmented, useFramePad, useLeagueFrame } from "./leagueFrame";
import { TeamBadge } from "@/components/ui/team-badge";
import { PlayerLine, Tag, type TagTone } from "@/components/leagues/look/kit";
import { rosterSub } from "@/components/leagues/leagueLook/format";
import { newsClub, newsHeadline, newsPositions } from "../phone/screens/h4words";

/** Green is the only accent (ROUND2): back from the IL in green, a move up or a new club in navy, everything else grey. */
export const NEWS_TAG_TONE: Record<string, TagTone> = { activated: "green", recalled: "navy", claimed: "navy", signed: "navy", trade: "navy" };
/** The short tag word each news kind prints ("Back", "IL"); the synced league look reads it too. */
export const NEWS_TAG_LABEL: Record<string, string> = { il: "IL", injury: "IL", activated: "Back", trade: "Trade", signed: "Signed", released: "Released", optioned: "Optioned", recalled: "Recalled", claimed: "Claimed", other: "Move" };

/** Where the league's news comes from: under the phone's list, behind the desktop head's "i". */
export const NEWS_SOURCE_NOTE = "From MLB's transactions feed and the live injured list. Refreshes every ten minutes.";

/** My Team rail: one team's players, newest first, in its own card; the card leaves the rail when there is no news. */
export function TeamNewsCard({ leagueId, franchiseId, days, limit = 5, onMore }: { leagueId: string; franchiseId: string; days: number; limit?: number; onMore?: () => void }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/news?franchiseId=${franchiseId}&days=${days}`], staleTime: 5 * 60_000 });
  return <TeamNewsCardView items={data?.items ?? []} days={days} limit={limit} onMore={onMore} />;
}

/** The card itself from the news items (the hosted read's, or the synced league look's own read, Nov 3 2026). */
export function TeamNewsCardView({ items, days, limit = 5, onMore }: { items: any[]; days: number; limit?: number; onMore?: () => void }) {
  const framed = useLeagueFrame() != null;
  if (items.length === 0) return null;
  if (framed) {
    const more = items.length - limit;
    return (
      <Card>
        <CardHead title="Players in the News" right={<span className="text-[12px] text-muted-foreground">Last {days} Days</span>} />
        {items.slice(0, limit).map((n) => <PlainNewsRow key={n.id} n={n} />)}
        {(more > 0 || onMore) && <div className="py-2 text-[12px] text-muted-foreground">{more > 0 && `${more} more. `}{onMore && <button type="button" onClick={onMore} className="font-semibold text-primary hover:underline">All News <span aria-hidden>›</span></button>}</div>}
      </Card>
    );
  }
  return (
    <Card>
      <CardHead title="Players in the News" pad="px-4" right={<span className="text-[11px] text-muted-foreground">Last {days} Days</span>} />
      {items.slice(0, limit).map((n) => <NewsRow key={n.id} n={n} pad="px-4" franchise={false} />)}
      {(items.length > limit || onMore) && <div className="px-4 py-2 text-[12px]">{items.length > limit && <span className="text-muted-foreground">{items.length - limit} more. </span>}{onMore && <button type="button" onClick={onMore} className="font-semibold text-primary hover:underline">All News <span aria-hidden>›</span></button>}</div>}
    </Card>
  );
}

/** The rail's row in the Open Sheet frame: one line for who and when, the tag as plain text, then the news. */
function PlainNewsRow({ n }: { n: any }) {
  const name = n.playerName ?? "Player";
  const club = newsClub(n), pos = newsPositions(n);
  return (
    <div className="border-b border-border/70 py-[9px] text-[13px] leading-snug last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          {n.playerId ? <PlayerName id={n.playerId} name={name} noTouchTarget className="font-semibold text-primary hover:underline" /> : <b className="font-semibold">{name}</b>}
          {pos && <span className="text-[11.5px] text-muted-foreground">{pos}</span>}
          {club && <TeamBadge team={club} />}
        </span>
        <span className="ml-auto whitespace-nowrap text-[12px] tabular-nums text-muted-foreground"><b className="font-semibold">{NEWS_TAG_LABEL[n.kind] ?? "Move"}</b> {fmtIsoMonthDay(n.date)}</span>
      </div>
      <div className="mt-[3px]">{n.text}</div>
    </div>
  );
}

/**
 * One news row, the one layout for every Players in the News card: the player as his roster row prints him (the kit's PlayerLine: name over club badge, sub line,
 * tags), the move's tag and date at the right, the source's line under.
 */
export function NewsRowView({ name, team, sub, tags, kind, date, text, pad = "px-4" }: { name: ReactNode; team?: string | null; sub?: ReactNode; tags?: ReactNode; kind: string; date: string; text: string; pad?: string }) {
  return (
    <div className={`border-b border-border/70 ${pad} py-2.5 last:border-b-0`}>
      <div className="flex items-start gap-2">
        <PlayerLine name={name} team={team} sub={sub} tags={tags} />
        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2 leading-[19px]">
          <Tag tone={NEWS_TAG_TONE[kind] ?? "neutral"}>{NEWS_TAG_LABEL[kind] ?? "Move"}</Tag>
          <span className="whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">{fmtIsoMonthDay(date)}</span>
        </span>
      </div>
      <div className="mt-1 text-[12.5px] leading-snug text-foreground/85">{text}</div>
    </div>
  );
}

/** A hosted league's news item: his club's code (the read's, else the feed's club shortened), positions and age, and on
 *  the whole league's list the fantasy team that rosters him. */
function NewsRow({ n, pad, franchise = true }: { n: any; pad: string; franchise?: boolean }) {
  const name = n.playerName ?? "Player";
  const pos = n.positions?.length ? rosterSub(n.positions, n.age) : newsPositions(n);
  const sub = [pos, franchise ? n.franchise : null].filter(Boolean).join(" · ");
  return (
    <NewsRowView
      name={n.playerId ? <PlayerName id={n.playerId} name={name} /> : name}
      team={newsClub(n)}
      sub={sub ? <span>{sub}</span> : null}
      kind={n.kind}
      date={n.date}
      text={n.text}
      pad={pad}
    />
  );
}

/** What a move did to the player, the word the League tab's rows lead with at the right. */
export const NEWS_STATUS: Record<string, string> = { il: "To IL", injury: "On the IL", activated: "Activated", trade: "Traded", signed: "Signed", released: "Released", optioned: "Optioned", recalled: "Recalled", claimed: "Claimed" };
/** What a row says happened. MLB files a rehab assignment as a signing or under "other". */
export const newsStatus = (n: { kind: string; text?: string | null }): string => (/rehab assignment/i.test(n.text ?? "") ? "Rehab" : NEWS_STATUS[n.kind] ?? "Roster Move");
/** The feed can hold one move twice, once from each club: a player's same news on the same day reads once. */
export function oneLineEach<T extends { playerId?: string | null; playerName?: string | null; date: string; kind: string; text: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((n) => { const k = `${n.playerId ?? n.playerName}|${n.date}|${newsHeadline(n).text}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
/** How many rows the League tab's card shows before Show All. */
const NEWS_ROWS = 7;

/** Status First: the player with what happened and his fantasy team under him, the status and its date at the right. */
function StatusRow({ n, pad }: { n: any; pad: string }) {
  const name = n.playerName ?? "Player";
  const club = newsClub(n), pos = newsPositions(n);
  const { text, tone } = newsHeadline(n);
  const status = newsStatus(n);
  // The status already says "Activated"; the line keeps which list he came off.
  const detail = [n.kind === "activated" ? text.replace(/^Activated\s+/, "") : text, n.franchise].filter((x) => x && x !== status).join(", ");
  return (
    <div className={`flex items-start gap-3 border-b border-border/70 ${pad} py-[9px] text-[13px] last:border-b-0`} data-testid="news-row">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5">
          {n.playerId ? <PlayerName id={n.playerId} name={name} noTouchTarget className="whitespace-nowrap font-semibold text-primary hover:underline" /> : <span className="whitespace-nowrap font-semibold">{name}</span>}
          {pos && <span className="text-[11.5px] text-muted-foreground">{pos}</span>}
          {club && <TeamBadge team={club} />}
        </div>
        <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{detail}</div>
      </div>
      <div className="shrink-0 whitespace-nowrap text-right">
        <div className={`font-bold ${tone === "bad" ? "text-[#B42318] dark:text-red-400" : tone === "ok" ? "text-primary" : ""}`}>{status}</div>
        <div className="mt-0.5 text-[12px] leading-snug tabular-nums text-muted-foreground">{fmtIsoMonthDay(n.date)}</div>
      </div>
    </div>
  );
}

export function NewsFeed({ leagueId, hasTeam, compact = false }: { leagueId: string; hasTeam: boolean; compact?: boolean }) {
  const [scope, setScope] = useState<"league" | "mine">(hasTeam ? "mine" : "league");
  const [all, setAll] = useState(false);
  const key = `/api/hosted/leagues/${leagueId}/fun/news?mine=${scope === "mine" ? 1 : 0}`;
  const { data, isLoading, error } = useQuery<any>({ queryKey: [key], staleTime: 5 * 60_000 });
  const framePad = useFramePad();
  const pad = compact ? "px-4" : framePad;
  const items: any[] = compact ? data?.items ?? [] : oneLineEach(data?.items ?? []);
  const scopes: { key: "league" | "mine"; label: string }[] = [{ key: "mine", label: "My Players" }, { key: "league", label: "Whole League" }];
  const quiet = (
    <>
      {isLoading && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading the news.</div>}
      {!isLoading && error && !data && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>The news did not load. {errMsg(error)}</div>}
      {!isLoading && !(error && !data) && items.length === 0 && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No news on {scope === "mine" ? "your players" : "this league's players"} in the last seven days.</div>}
    </>
  );
  if (!compact) {
    const more = items.length - NEWS_ROWS;
    return (
      <>
        <CardHead title="News and Injuries" info={NEWS_SOURCE_NOTE} />
        {hasTeam && <div className={`border-b border-border ${pad} py-2.5`}><Segmented items={scopes} active={scope} onChange={(k) => { setScope(k); setAll(false); }} label="Whose news" /></div>}
        {quiet}
        {(all ? items : items.slice(0, NEWS_ROWS)).map((n) => <StatusRow key={n.id} n={n} pad={pad} />)}
        {more > 0 && <div className={`border-t border-border/70 ${pad} py-2.5`}><button type="button" onClick={() => setAll((v) => !v)} className="text-[12px] font-semibold text-primary hover:underline">{all ? "Show Fewer" : `Show All ${items.length}`}</button></div>}
      </>
    );
  }
  return (
    <div>
      {hasTeam && <div className={`${pad} pt-2`}><PhoneSegmented className="mx-4 mb-1 mt-2" items={scopes} value={scope} onChange={setScope} /></div>}
      {quiet}
      {items.map((n) => <NewsRow key={n.id} n={n} pad={pad} />)}
      {data?.updatedAt && items.length > 0 && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{NEWS_SOURCE_NOTE}</div>}
    </div>
  );
}
