/**
 * One trade as the shared Move Card, the same on the League History list and at the top of its trade report: each side's assets with what they earned in the chosen mode, what the side got and its net, and one
 * line on who came out ahead. A player's own earnings (or the drafted player's, for a pick) and what came back when
 * his team traded him on read apart; a pick shows what it became, Pending before its draft, or Not found (While on
 * Their Roster, one traded away before its draft shows what came back for it); a player never matched to MLB stats
 * reads No stats; FAAB, cash and cap space are listed, never priced.
 */
import type { ReactNode } from "react";
import type { MoveAsset, MoveModel } from "./MoveCard";
import { FixPickLink } from "./PickFixSheet";
import { AccuracyTag } from "./tradeReportNav";
import { fmtDollarTenths, fmtSignedDollarTenths as signed } from "./numbers";
import { tradeMoneyText } from "@shared/hosted/trades";
import { isoMs, tradeVerdict, type Mode, type NotableTrade, type PickStatus } from "@shared/hosted/tradeHistoryWalk";

/** One asset a side received, as the server sends it (sideAssets): its dollars in both modes. */
export interface TradeAsset {
  key: string; kind: "player" | "pick"; from?: string; name: string; playerId: string | null; round: number | null;
  pick?: string | null; status?: PickStatus | null; note?: string | null; became: { name: string | null; guess: boolean } | null;
  team: number; total: number;
  /** The part of `team` that came back when the player (or a pick's player) was traded on. */
  back?: number;
  /** No season priced at all: never matched to MLB stats. */
  noStats?: boolean;
  /** A pick this side traded away before its draft: the day it went. Its `team` dollars are what came back for it. */
  flippedOn?: string | null;
}
/** FAAB, cash or cap space a side got. */
export interface TradeMoney { kind: string; amount: number | null; year?: number | null }
export interface TradeCardRow { id: string; at: string; early: string | null; sides: { owner: string; nameThen: string | null; assets?: TradeAsset[]; other?: TradeMoney[] }[] }

export const NET_CLASS = { won: "text-success", lost: "text-destructive", even: "text-muted-foreground" } as const;
/** "Jul 20, 2023", from a timestamp or a bare "2023-07-20" (read at noon UTC, so it never slips a day): the list's
 *  cards and the report's dates. */
export const fmtTradeDate = (iso: string) => new Date(isoMs(iso)).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
/** A team as the trade knew it, then its name today: "The Juice Is Loose (now Acuña Matata)". */
export const teamThenNow = (now: string, then: string | null) => (then && then !== now ? `${then} (now ${now})` : now);

/** Who came out ahead and by how much, or why the trade is not judged yet. */
export function verdictLine({ t, win, edge }: NotableTrade<TradeCardRow>, nameOf: (owner: string) => string, noPicks = false): string {
  if (t.early) return `${t.early.charAt(0).toUpperCase()}${t.early.slice(1)}.`;
  if (!win || tradeVerdict(edge) !== "won") return "Even, through today.";
  const pending = t.sides.some((s) => s.assets?.some((a) => a.status === "pending"));
  if (pending && !noPicks) return `${nameOf(win.owner)} ahead by ${fmtDollarTenths(edge)} so far. A pick in it is still to be drafted.`;
  return `${nameOf(win.owner)} won by ${fmtDollarTenths(edge)}.`;
}

export interface TradeMoveOptions {
  mode: Mode;
  noPicks?: boolean;
  /** Today's name of a team. */
  nameOf: (owner: string) => string;
  mine?: string | null;
  leagueId: string;
  isCommissioner?: boolean;
  /** The accuracy tag, when this card carries one. */
  accuracy?: "exact" | "estimated" | null;
  actions?: ReactNode;
  /** A side's pace for a full season, beside what it got, while the trade is too early to call. */
  pace?: (owner: string) => number | null;
  /** Positions and clubs by player id, for the desktop's cards. */
  players?: Record<string, { pos: string | null; team: string | null }>;
  /** The report's chart color for an asset's own earnings, or for what came back for it. */
  swatch?: (key: string, part: "own" | "back") => ReactNode;
}

export function tradeMove(x: NotableTrade<TradeCardRow>, o: TradeMoveOptions): MoveModel {
  const { t, lines } = x;
  const { mode, noPicks = false } = o;
  const isMine = !!o.mine && t.sides.some((s) => s.owner === o.mine);
  const thenOf = (owner: string) => t.sides.find((s) => s.owner === owner)?.nameThen ?? o.nameOf(owner);
  const many = t.sides.length > 2;
  const muted = (text: string) => <span className="font-medium text-muted-foreground">{text}</span>;
  const dollars = (v: number) => <span className={v < 0 ? "text-destructive" : ""}>{fmtDollarTenths(v)}</span>;
  /** Note lines under an asset's name, one per line. */
  const noteLines = (...xs: ReactNode[]) => {
    const kept = xs.filter((x) => x != null && x !== false && x !== "");
    return kept.length ? <>{kept.map((x, i) => <span key={i} className="block">{x}</span>)}</> : null;
  };
  const asset = (a: TradeAsset): MoveAsset => {
    const who = a.playerId ? o.players?.[a.playerId] : undefined;
    const base = { key: a.key, kind: a.kind, name: a.name, playerId: a.playerId, ...(who ? { pos: who.pos, mlb: who.team } : {}), round: a.round, lead: o.swatch?.(a.key, "own") };
    // With three or more teams, who sent each asset.
    const from = many && a.from ? `From ${thenOf(a.from)}` : null;
    // While on Their Roster: the player's own earnings, with what came back for him on its own line under his name.
    const back = mode === "team" ? a.back ?? 0 : 0;
    const v = (mode === "team" ? a.team : a.total) - back;
    const backLine = Math.abs(back) >= 0.05 ? <>{o.swatch?.(a.key, "back")}{o.swatch ? " " : ""}{signed(back)} from what came back when he was traded</> : null;
    if (a.kind === "pick") {
      if (noPicks) return { ...base, note: from, value: muted("Left out") };
      // While on Their Roster, a pick traded away before its draft is worth what came back for it, whatever its draft
      // holds.
      if (mode === "team" && a.flippedOn) return { ...base, note: [from, `Traded away ${a.flippedOn}, before its draft`].filter(Boolean).join(" · "), value: dollars(v) };
      const pending = a.status === "pending";
      const text = pending ? "Its draft is still to come" : a.became ? `Became ${a.became.name ?? "a player"}${a.became.guess ? " (best guess from the draft)" : ""}` : a.note ?? "Player not known";
      const fixable = o.isCommissioner && a.pick && (a.status === "guess" || a.status === "missing");
      const line = [from, text].filter(Boolean).join(" · ");
      return {
        ...base,
        note: noteLines(fixable ? <>{line}<FixPickLink leagueId={o.leagueId} pick={a.pick!} /></> : line, a.noStats ? "Not matched to MLB stats" : null, backLine),
        value: pending ? muted("Pending") : !a.became && a.status !== "confirmed" ? muted("Not found") : a.noStats ? muted("No stats") : dollars(v),
      };
    }
    return {
      ...base,
      note: noteLines(from, a.noStats ? "Not matched to MLB stats" : null, backLine),
      value: a.noStats ? muted("No stats") : dollars(v),
    };
  };
  /** FAAB, cash or cap space: named, never priced. */
  const money = (m: TradeMoney, i: number): MoveAsset => ({ key: `money${i}`, kind: "money", name: tradeMoneyText(m), note: "Not counted in the dollars" });
  return {
    key: t.id, at: t.at, when: fmtTradeDate(t.at), kind: "trade", added: [], dropped: [], hideKind: true, mine: isMine,
    sides: t.sides.map((s) => {
      const line = lines.find((l) => l.owner === s.owner);
      const pace = t.early ? o.pace?.(s.owner) ?? null : null;
      return {
        teamId: s.owner,
        teamName: teamThenNow(o.nameOf(s.owner), s.nameThen),
        extra: line ? (
          <span className="whitespace-nowrap text-[12px] tabular-nums">
            {muted("Got ")}<span className="font-bold">{fmtDollarTenths(line.received)}</span>
            {pace != null
              ? <>{muted(" · Pace ")}<span className="font-bold">{fmtDollarTenths(pace)}</span></>
              : <>{muted(" · Net ")}<span className={`font-bold ${t.early ? "" : NET_CLASS[tradeVerdict(line.net)]}`}>{signed(line.net)}</span></>}
          </span>
        ) : null,
        assets: [...(s.assets ?? []).map(asset), ...(s.other ?? []).map(money)],
      };
    }),
    footnote: `${verdictLine(x, thenOf, noPicks)}${t.early && o.pace ? " Pace is what a side would earn over a full season at this rate." : ""}`,
    tag: (isMine || o.accuracy) ? (
      <>
        {isMine && <span className="inline-flex h-5 items-center rounded bg-primary/10 px-1.5 text-[11px] font-semibold text-primary">Your Trade</span>}
        {o.accuracy && <AccuracyTag kind={o.accuracy} />}
      </>
    ) : null,
    actions: o.actions,
  };
}
