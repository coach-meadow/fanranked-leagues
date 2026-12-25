/** What a move or a trade moved, one row a thing, for the desktop's move and trade cards: a player with his positions and
 *  club, a pick, or a sum of money. */
import { Link } from "wouter";
import { TeamBadge } from "@/components/ui/team-badge";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { FOCUS } from "./AppShell";
import type { MoveAsset } from "./MoveCard";
import { PlayerName, usePlayerCard } from "./PlayerCard";

/** One player, pick or sum of money, on one line. Where a player came from or went is his hover text. */
export function MovePiece({ a }: { a: Pick<MoveAsset, "kind" | "name" | "playerId" | "pos" | "mlb"> & { note?: unknown } }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 leading-[19px]" title={typeof a.note === "string" ? a.note : undefined}>
      <span className={`whitespace-nowrap font-semibold ${a.kind === "player" ? "text-primary" : ""}`}>{a.playerId ? <PlayerName id={a.playerId} name={a.name} /> : a.name}</span>
      {a.pos && <span className="whitespace-nowrap text-[12px] text-muted-foreground">{a.pos}</span>}
      {a.mlb && <TeamBadge team={a.mlb} className="text-[11px]" />}
    </span>
  );
}

/** One thing a side of a trade got, with its note under it and what it earned at the right. A player's name opens his card. */
export function TradeAssetRow({ a }: { a: MoveAsset }) {
  const openCard = usePlayerCard();
  const cls = "whitespace-nowrap font-semibold";
  const link = `${cls} text-left text-primary hover:underline ${FOCUS}`;
  const name = !a.playerId ? <span className={a.kind === "player" ? cls : "font-semibold"}>{a.name}</span>
    : openCard ? <button type="button" onClick={() => openCard(a.playerId!, a.name)} className={link}>{a.name}</button>
    : HAS_PLAYER_PAGES ? <Link href={`/player/${a.playerId}`} className={link}>{a.name}</Link>
    : <span className={cls}>{a.name}</span>;
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
      <span className="min-w-0 leading-snug"><span className="inline-flex flex-wrap items-center gap-x-1.5">{name}{a.pos && <span className="text-[12px] text-muted-foreground">{a.pos}</span>}{a.mlb && <TeamBadge team={a.mlb} size={{ fontSize: 11 }} />}</span>{a.note && <span className="block text-[11.5px] text-muted-foreground">{a.note}</span>}</span>
      {a.value != null && <span className="shrink-0 font-semibold tabular-nums">{a.value}</span>}
    </div>
  );
}
