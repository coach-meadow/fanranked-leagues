/**
 * League news (dynasty build plan 5.3): MLB moves on this league's players
 * over the last week (IL, activations, trades, signings, options, recalls)
 * and who sits on the injured list right now. Fun primitives only.
 */
import { useState, type ReactNode } from "react";

import { PlayerName } from "./PlayerCard";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { useQuery } from "@tanstack/react-query";
import { Segmented } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { PlayerLine, Tag, type TagTone } from "@/components/leagues/look/kit";
import { rosterSub } from "@/components/leagues/leagueLook/format";
import { newsClub, newsPositions } from "../phone/screens/h4words";

/** Green is the only accent (ROUND2): back from the IL in green, a move up or a new club in navy, everything else grey. */
export const NEWS_TAG_TONE: Record<string, TagTone> = { activated: "green", recalled: "navy", claimed: "navy", signed: "navy", trade: "navy" };
/** The short tag word each news kind prints ("Back", "IL"); the synced league look reads it too. */
export const NEWS_TAG_LABEL: Record<string, string> = { il: "IL", injury: "IL", activated: "Back", trade: "Trade", signed: "Signed", released: "Released", optioned: "Optioned", recalled: "Recalled", claimed: "Claimed", other: "Move" };

/** My Team rail: one team's players, newest first, in its own card; the card leaves the rail when there is no news. */
export function TeamNewsCard({ leagueId, franchiseId, days, limit = 5, onMore }: { leagueId: string; franchiseId: string; days: number; limit?: number; onMore?: () => void }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/news?franchiseId=${franchiseId}&days=${days}`], staleTime: 5 * 60_000 });
  return <TeamNewsCardView items={data?.items ?? []} days={days} limit={limit} onMore={onMore} />;
}

/** The card itself from the news items (the hosted read's, or the synced league look's own read, Nov 3 2026). */
export function TeamNewsCardView({ items, days, limit = 5, onMore }: { items: any[]; days: number; limit?: number; onMore?: () => void }) {
  if (items.length === 0) return null;
  return (
    <Card>
      <CardHead title="Players in the News" pad="px-4" right={<span className="text-[11px] text-muted-foreground">Last {days} Days</span>} />
      {items.slice(0, limit).map((n) => <NewsRow key={n.id} n={n} pad="px-4" franchise={false} />)}
      {(items.length > limit || onMore) && <div className="px-4 py-2 text-[12px]">{items.length > limit && <span className="text-muted-foreground">{items.length - limit} more. </span>}{onMore && <button type="button" onClick={onMore} className="font-semibold text-primary hover:underline">All News <span aria-hidden>›</span></button>}</div>}
    </Card>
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

export function NewsFeed({ leagueId, hasTeam, compact = false }: { leagueId: string; hasTeam: boolean; compact?: boolean }) {
  const [scope, setScope] = useState<"league" | "mine">(hasTeam ? "mine" : "league");
  const key = `/api/hosted/leagues/${leagueId}/fun/news?mine=${scope === "mine" ? 1 : 0}`;
  const { data, isLoading } = useQuery<any>({ queryKey: [key], staleTime: 5 * 60_000 });
  const pad = compact ? "px-4" : "px-6";
  const items: any[] = data?.items ?? [];
  return (
    <div>
      {hasTeam && <div className={`${pad} pt-2`}><Segmented className="mx-4 mb-1 mt-2" items={[{ key: "mine", label: "My Players" }, { key: "league", label: "Whole League" }]} value={scope} onChange={setScope} /></div>}
      {isLoading && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading the news.</div>}
      {!isLoading && items.length === 0 && <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>No news on {scope === "mine" ? "your players" : "this league's players"} in the last seven days.</div>}
      {items.map((n) => <NewsRow key={n.id} n={n} pad={pad} />)}
      {data?.updatedAt && items.length > 0 && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>From MLB's transactions feed and the live injured list. Refreshes every ten minutes.</div>}
    </div>
  );
}
