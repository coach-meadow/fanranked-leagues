/**
 * A past season's moves as cards (League History parts, Oct 14 2026), pure: the owner of how an imported move reads
 * (its kind, its In and Out columns or a trade's sides, the notes under each player), which filter tab and team it
 * falls under, and how the full list pages. The rules moved here unchanged from PastSeasonHome (moveKind, the notes,
 * toCard) and MoveCard (posText, matchesFilter, teamIdsOf, the team list), so the server can page a season's moves
 * and the client renders what it gets. Plain data only: no React.
 */
import { pageSlice, type PageSlice } from "../pageSlice";
import { importedTradeId } from "./tradeHistoryLedger";
import { tradeMoneyText } from "./trades";
import type { HistoryMove, HistoryMovePlayer } from "./historyShapes";

export type MoveKind = "add" | "drop" | "add_drop" | "claim" | "trade" | "commish" | "other";
export type MoveFilter = "all" | "add" | "drop" | "trade" | "waiver";
export const MOVE_FILTERS: readonly MoveFilter[] = ["all", "add", "drop", "trade", "waiver"];
export const isMoveFilter = (v: unknown): v is MoveFilter => MOVE_FILTERS.includes(v as MoveFilter);
export const MOVES_PER_PAGE = 25;

export interface MoveAssetData { key: string; kind: "player" | "pick" | "money"; name: string; playerId?: string | null; pos?: string | null; mlb?: string | null; note?: string | null; round?: number | null }
export interface MoveSideData { teamId: string; teamName: string; assets: MoveAssetData[] }
export interface MoveCardData {
  key: string;
  at: string | null;
  kind: MoveKind;
  status: { text: string; dead: boolean } | null;
  /** The add/drop shape only. */
  teamId?: string | null;
  teamName?: string | null;
  added: MoveAssetData[];
  dropped: MoveAssetData[];
  /** What a claim paid. Omitted when the host kept no bid. */
  bid?: number;
  /** The trade shape only. */
  sides?: MoveSideData[];
  /** Franchises the move belongs to: trader and tradee for a trade (nulls dropped), else [franchiseId] or []. */
  franchiseIds: string[];
  /** importedTradeId(season, key) for a trade that went through (kind "trade" and no status), else null. */
  tradeId: string | null;
}

/** "SS, 2B" from a positions list or Yahoo's "1B,2B,3B". */
export function posText(positions: string[] | string | null | undefined): string | null {
  return (Array.isArray(positions) ? positions : String(positions ?? "").split(",")).map((p) => p.trim()).filter(Boolean).join(", ") || null;
}

/** Which filter tab a move falls under (the ledger's verbs). A Yahoo add off waivers is a claim. */
export function moveKind(m: HistoryMove): MoveKind {
  const adds = m.players.filter((p) => p.move === "add");
  const drops = m.players.filter((p) => p.move === "drop");
  const claim = adds.some((p) => (p.from.type ?? "").toLowerCase() === "waivers") || m.bid != null;
  if (m.type === "trade") return "trade";
  if (m.type === "commish") return "commish";
  if (adds.length && claim) return "claim";
  if (adds.length) return drops.length ? "add_drop" : "add";
  if (m.type === "drop" || drops.length) return "drop";
  return "other";
}

const whereFrom = (t: string | null | undefined, bid: number | null) => {
  const x = String(t ?? "").toLowerCase();
  if (x === "waivers") return `Won off Waivers${bid != null ? ` for $${bid}` : ""}`;
  if (x === "freeagents") return "From Free Agents";
  return null;
};
const whereTo = (t: string | null | undefined) => {
  const x = String(t ?? "").toLowerCase();
  return x === "waivers" ? "To Waivers" : x === "freeagents" ? "To Free Agents" : null;
};

/** An imported move as a card: Added beside Dropped, or what each side of a trade gets. */
export function toMoveCard(m: HistoryMove, season: number): MoveCardData {
  const kind = moveKind(m);
  const status = m.status && !/success/i.test(m.status) ? { text: m.status.charAt(0).toUpperCase() + m.status.slice(1), dead: true } : null;
  const tradeId = kind === "trade" && !status ? importedTradeId(season, m.key) : null;
  const asset = (p: HistoryMovePlayer, note: string | null): MoveAssetData => ({ key: `${p.yahooPlayerId ?? p.playerId ?? p.name}-${p.move}`, kind: "player", playerId: p.playerId, name: p.name, pos: posText(p.position), mlb: p.team || null, note });
  if (kind === "trade" && m.trade) {
    const tr = m.trade;
    const side = (key: string | null, fid: string | null, name: string | null): MoveSideData => ({
      teamId: fid ?? key ?? name ?? "team",
      teamName: name ?? "A team",
      assets: [
        ...m.players.filter((p) => p.to.teamKey === key).map((p) => asset(p, null)),
        ...tr.picks.filter((k) => k.toTeamKey === key).map((k, i): MoveAssetData => {
          return { key: `pick${k.round}-${i}`, kind: "pick", round: k.round, name: `Round ${k.round} Pick` };
        }),
        ...(tr.money ?? []).filter((x) => x.toTeamKey === key).map((x, i): MoveAssetData => ({ key: `money-${i}`, kind: "money", name: tradeMoneyText(x) })),
      ],
    });
    const sides = [side(tr.traderTeamKey, tr.traderFranchiseId, tr.traderName), side(tr.tradeeTeamKey, tr.tradeeFranchiseId, tr.tradeeName)];
    const franchiseIds = [tr.traderFranchiseId, tr.tradeeFranchiseId].filter((id): id is string => !!id);
    return { key: m.key, at: m.at, kind, status, sides, added: [], dropped: [], franchiseIds, tradeId };
  }
  return {
    key: m.key, at: m.at, kind, status,
    teamId: m.franchiseId ?? m.teamKey, teamName: m.teamName ?? "A team",
    added: m.players.filter((p) => p.move === "add").map((p) => asset(p, whereFrom(p.from.type, m.bid))),
    dropped: m.players.filter((p) => p.move === "drop").map((p) => asset(p, whereTo(p.to.type))),
    franchiseIds: m.franchiseId ? [m.franchiseId] : [],
    tradeId,
    ...(m.bid != null ? { bid: m.bid } : {}),
  };
}

/** A row of the league's transaction ledger (hosted_transactions), as far as the filters read it. */
export interface LedgerRowLike { kind: string; franchiseId?: string | null; payload?: unknown }

/** Which filter tab a ledger move falls under: a trade, a waiver claim, a commissioner move, else by what it added and
 *  dropped. The website's TransactionLedger card rule, moved here unchanged so the app pages the same.
 */
export function ledgerMoveKind(row: LedgerRowLike): MoveKind {
  if (row.kind === "trade") return "trade";
  if (row.kind === "waiver") return "claim";
  if (row.kind === "commissioner") return "commish";
  const p = (row.payload ?? {}) as { add?: string | null; drop?: string | null };
  return p.add && p.drop ? "add_drop" : p.add ? "add" : p.drop ? "drop" : "other";
}

/**
 * The teams a ledger move names: every team a trade's assets move between, else the team that moved. The one owner:
 * the website's Transactions ledger (a row's `involved`, its Team filter), the app's moves read (`franchiseId`) and the
 * app's vote rule all read this.
 */
export function ledgerTeams(row: LedgerRowLike): string[] {
  if (row.kind === "trade") {
    const assets = (((row.payload ?? {}) as { assets?: { from: string; to: string }[] }).assets ?? []);
    return Array.from(new Set(assets.flatMap((a) => [a.from, a.to])));
  }
  return [row.franchiseId].filter((id): id is string => !!id);
}

/** A ledger move as the filter tabs, the team filter and the page read it (movesPage), as the website's card builds it. */
export function ledgerListable(row: LedgerRowLike, teamName: (id: string) => string): MoveListable {
  const kind = ledgerMoveKind(row);
  if (row.kind === "trade") return { kind, added: [], dropped: [], sides: ledgerTeams(row).map((id) => ({ teamId: id, teamName: teamName(id) })) };
  const p = (row.payload ?? {}) as { franchiseId?: string | null; add?: string | null; drop?: string | null; playerId?: string | null; dropPlayerId?: string | null };
  const fid = p.franchiseId ?? row.franchiseId ?? null;
  const waiver = row.kind === "waiver";
  const add = waiver ? p.playerId : p.add;
  const drop = waiver ? p.dropPlayerId : p.drop;
  return { kind, added: add ? [add] : [], dropped: drop ? [drop] : [], teamId: fid, teamName: fid ? teamName(fid) : null };
}

/** The viewer's own move: one of the franchises it belongs to is theirs. */
export function cardIsMine(c: { franchiseIds: readonly string[] }, myFranchiseId: string | null): boolean {
  return !!myFranchiseId && c.franchiseIds.includes(myFranchiseId);
}

/** What the filters and the team list read from a move, an imported card or a ledger row alike. */
export interface MoveListable { kind: MoveKind; added: readonly unknown[]; dropped: readonly unknown[]; sides?: readonly { teamId: string; teamName: string }[] | null; teamId?: string | null; teamName?: string | null }

/** Adds: any move that brought a player in off the pool (claims too). Drops: any that cut one. */
export function matchesFilter(m: Pick<MoveListable, "kind" | "added" | "dropped">, f: MoveFilter): boolean {
  if (f === "all") return true;
  if (f === "trade") return m.kind === "trade";
  if (f === "waiver") return m.kind === "claim";
  if (m.kind === "trade") return false;
  return f === "add" ? m.added.length > 0 : m.dropped.length > 0;
}
export const teamIdsOf = (m: Pick<MoveListable, "sides" | "teamId">): string[] => (m.sides?.length ? m.sides.map((s) => s.teamId) : m.teamId ? [m.teamId] : []);

/** The full list's team select: every team a move names, the later name for an id winning, sorted by name. */
export function moveTeams(cards: readonly MoveListable[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const m of cards) {
    if (m.sides?.length) for (const s of m.sides) seen.set(s.teamId, s.teamName);
    else if (m.teamId) seen.set(m.teamId, m.teamName ?? "A team");
  }
  return Array.from(seen, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

const onTeam = (m: MoveListable, team: string | null) => team == null || teamIdsOf(m).includes(team);

/** Moves per filter tab, within the team filter (null = every team). */
export function moveCounts(cards: readonly MoveListable[], team: string | null): Record<MoveFilter, number> {
  const out = Object.fromEntries(MOVE_FILTERS.map((f) => [f, 0])) as Record<MoveFilter, number>;
  for (const m of cards) {
    if (!onTeam(m, team)) continue;
    for (const f of MOVE_FILTERS) if (matchesFilter(m, f)) out[f] += 1;
  }
  return out;
}

/** One page of the full list: its filter tab, its team (null = every team) and its 1-based page. */
export interface MovesQuery { filter: MoveFilter; team: string | null; page: number }

/** The page of moves a query asks for, the counts per tab within its team, the team list and the page window. */
export function movesPage<T extends MoveListable>(cards: readonly T[], q: MovesQuery, size = MOVES_PER_PAGE): { items: T[]; counts: Record<MoveFilter, number>; teams: { id: string; name: string }[]; page: PageSlice; stored: number } {
  const shown = cards.filter((c) => matchesFilter(c, q.filter) && onTeam(c, q.team));
  const page = pageSlice(shown.length, q.page, size);
  return { items: shown.slice(page.start, page.end), counts: moveCounts(cards, q.team), teams: moveTeams(cards), page, stored: cards.length };
}

/** The canonical query string, used by the client key and the server ETag: "filter=all&page=1", plus
 *  "&team=<encoded>" when set. */
export function movesQueryString(q: MovesQuery): string {
  return `filter=${q.filter}&page=${q.page}${q.team != null ? `&team=${encodeURIComponent(q.team)}` : ""}`;
}

const MAX_PAGE = 10_000;
const MAX_TEAM = 120;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Parse and validate request query values; null when invalid (filter not in MOVE_FILTERS, page not an integer
 *  1..10000, team over 120 characters or holding a control character). Missing filter = "all", missing page = 1,
 *  missing or empty team = null. */
export function parseMovesQuery(raw: { filter?: unknown; page?: unknown; team?: unknown }): MovesQuery | null {
  const filter = raw.filter === undefined ? "all" : raw.filter;
  if (!isMoveFilter(filter)) return null;
  let page = 1;
  if (raw.page !== undefined) {
    const text = typeof raw.page === "number" ? String(raw.page) : raw.page;
    if (typeof text !== "string" || !/^\d{1,5}$/.test(text)) return null;
    page = Number(text);
    if (page < 1 || page > MAX_PAGE) return null;
  }
  let team: string | null = null;
  if (raw.team !== undefined && raw.team !== "") {
    if (typeof raw.team !== "string" || raw.team.length > MAX_TEAM || CONTROL.test(raw.team)) return null;
    team = raw.team;
  }
  return { filter, team, page };
}
