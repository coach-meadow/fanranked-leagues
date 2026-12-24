/**"ability to pull
 * player transaction history in their player card from Fantrax (cool to see how players have moved over the years)"):
 * drafted, kept, claimed, added, dropped and traded, as rows of plain values the player card's Moves tab draws, newest
 * season first. Data, never prose: each row is a date, the move, where he came from and went, and the price or bid; a
 * trade adds the other pieces in it.
 *
 * Pure. The reads hand in what the league already stores (server/hosted/playerMoves.ts):
 *  - its past seasons (hosted_season_history `draft` and `transactions`): importedDraftRows, importedMoveRows;
 *  - its own moves (hosted_transactions, executed only, and its drafts' selections): ledgerMoveRows, selectionRows;
 *  - its past seasons' rosters (hosted_season_history `rosters`): the offseason Kept and Not Kept rows nobody records,
 *    read off two seasons in a row (offseasonKeeps.ts, marked `inferred`).
 * A synced league's rows are built in shared/leagues/playerMoves.ts from the same pieces.
 *
 * Who he is: our player id. A stored row with no link of ours (a name an import or a sync could not place) counts as his
 * only through his id on that host (`hostIds`, from provider_player_ids); a row linked to someone else never does.
 */
import { etDate, fmtDraftStartEt, fmtIsoMonthDay } from "./etTime";
import { franchiseAbbr, franchiseColors, type ColoredFranchise } from "./franchiseColors";
import { moveKind } from "./historyMoves";
import type { HistoryDraftPick, HistoryMove, HistoryMovePlayer } from "./historyShapes";
import { fmtMoney } from "./money";
import { tradeMoneyText } from "./trades";

/** `notkept`: he was on a team at the end of one season and on no roster the next, with no move that says so (an
 *  offseason row read off the rosters, offseasonKeeps.ts). */
export type PlayerMoveType = "draft" | "keeper" | "notkept" | "claim" | "add" | "drop" | "trade" | "commish";

/** The Move column's word for each kind (Title Case: it names a category). */
export const MOVE_TYPE_LABEL: Record<PlayerMoveType, string> = {
  draft: "Drafted", keeper: "Kept", notkept: "Not Kept", claim: "Claimed", add: "Added", drop: "Dropped", trade: "Traded", commish: "Commissioner",
};

/** One row of the Moves table, every cell already in words. */
export interface PlayerMoveRow {
  key: string;
  season: number;
  /** The day it happened (YYYY-MM-DD, Eastern), or null where the host gave none (a draft with no date). */
  date: string | null;
  type: PlayerMoveType;
  /** "May 4"; "-" with no date; "Offseason" for an offseason row with no day to it. */
  dateText: string;
  /** "Traded"; "Traded (Inferred)" for a trade a sync read off the rosters (league_trades.source "derived"). */
  move: string;
  /** Where he came from: a team, "Waivers" or "Free Agents"; null where the host does not say. */
  from: string | null;
  /** Where he went. */
  to: string | null;
  /** "Round 3, No. 28", "$24", "$12 Bid"; null with none. */
  price: string | null;
  /** A trade's other pieces: "For Juan Soto, 2027 Round 2 Pick · With Pete Alonso"; null otherwise. */
  detail: string | null;
  /** A claim's bid in dollars, for the season's count line ("$7 in Bids"); absent with none. */
  bid?: number | null;
  /** A Kept or Not Kept read off two seasons' rosters, not a move the host recorded (offseasonKeeps.ts); absent otherwise. */
  inferred?: boolean;
}

/** One stat of a season's count line: "5" "Moves", "$4" "in Bids". */
export interface PlayerMovesTally { value: string; word: string }

export interface PlayerMovesSeason {
  season: number;
  /** "2026". */
  label: string;
  /** "3 Moves". */
  note: string;
  /** The count line under the year (Moves, Teams, Claims, Bids, Drops, Trades; a zero left out). */
  tally: PlayerMovesTally[];
  rows: PlayerMoveRow[];
}

/** A team the rows name, as its chip draws it: the league's abbreviation rule and its palette color in draft order
 *  (franchiseColors, the Draft Picks board's colors); null where the name is no team of the league today. */
export interface PlayerMovesTeam { name: string; abbr: string; color: string | null }

/** GET .../player/:playerId/moves, on a hosted league and on a synced league's look. */
export interface PlayerMovesResponse {
  seasons: PlayerMovesSeason[];
  /** Every season the league holds that was searched, newest first. */
  held: number[];
  /** "2024 to 2026", or one year; null with none. */
  heldText: string | null;
  /** The line under an empty table. */
  empty: string;
  /** The empty tab's heading ("Not on a team yet"); absent on an older answer. */
  emptyTitle?: string;
  /** A synced Fantrax league with no earlier season stored: the card points to Bring In Every Season. */
  pastMissing: boolean;
  /** The line that says so; null when nothing is missing. */
  pastLine: string | null;
  /** Every team the rows name, for the chips and the rings (absent on an older answer). */
  teams?: PlayerMovesTeam[];
}

/** Who the rows are matched to: our player id, and his ids on the host the rows came from. */
export interface PlayerKeys {
  playerId: string;
  hostIds: readonly string[];
}

/** A stored player reference: our link where the row has one, and the host's own ids. */
export interface StoredPlayerRef {
  playerId?: string | null;
  providerPlayerId?: string | null;
  yahooPlayerId?: string | null;
}

/** Whether a stored reference is him: by our link when the row has one, else by his id on the host. */
export function isPlayer(keys: PlayerKeys, ref: StoredPlayerRef): boolean {
  if (ref.playerId) return String(ref.playerId) === keys.playerId;
  return [ref.providerPlayerId, ref.yahooPlayerId].some((id) => id != null && id !== "" && keys.hostIds.includes(String(id)));
}

/** Whether a stored move went through: anything but a failed, vetoed, rejected, cancelled, expired or still-pending one
 *  (hosts word a done move "successful", "completed", "accepted" or "executed"). */
export const movedThrough = (status: string | null | undefined): boolean => !/veto|reject|fail|cancel|pending|propos|expire|declin/i.test(String(status ?? ""));

/** An instant or a date as the Eastern day (YYYY-MM-DD); null when it does not parse. */
export function moveDay(at: string | Date | null | undefined): string | null {
  if (at == null || at === "") return null;
  if (typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const ms = at instanceof Date ? at.getTime() : Date.parse(at);
  return Number.isFinite(ms) ? etDate(ms) : null;
}

/**
 * The day of a Fantrax import's move. The Fantrax import stores the time its history table printed as if it were UTC
 * (fantraxDateIso: the wall clock of whoever ran the Helper, no zone), so the day is the stored date as written;
 * turning it into Eastern would move every early-morning move, and Fantrax's midnight trades, to the day before.
 */
export function wallDay(at: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(at ?? ""));
  return m ? m[1] : null;
}

/** The season a hosted league's own move counts toward: the year of its day. */
export const seasonOfDay = (day: string): number => Number(day.slice(0, 4));

/** A draft pick's price: the auction's dollars (as every hosted card prints money), else the round and the overall pick. */
export function draftPrice(p: { round: number | null | undefined; pick?: number | null; cost?: number | null }): string | null {
  if (p.cost != null && Number(p.cost) > 0) return fmtMoney(Number(p.cost));
  if (!p.round) return null;
  return p.pick ? `Round ${p.round}, No. ${p.pick}` : `Round ${p.round}`;
}
/** A waiver claim's bid: "$12 Bid"; null for none or zero. */
export const bidPrice = (bid: number | null | undefined): string | null => (bid != null && Number(bid) > 0 ? `${fmtMoney(Number(bid))} Bid` : null);
/** A traded pick: "2027 Round 2 Pick" ("Round 2 Pick" with no year), with its original team where the host names one. */
export function pickPiece(p: { round: number | null | undefined; year?: number | null; originalTeamName?: string | null }): string {
  const base = `${p.year ? `${p.year} ` : ""}${p.round ? `Round ${p.round} ` : ""}Pick`;
  return p.originalTeamName ? `${base} (${p.originalTeamName})` : base;
}
/** A trade's other pieces in one line: what his old team got ("For"), then what went with him ("With"). */
export function tradeDetail(forPieces: readonly string[], withPieces: readonly string[]): string | null {
  const parts = [forPieces.length ? `For ${forPieces.join(", ")}` : "", withPieces.length ? `With ${withPieces.join(", ")}` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** "Waivers" or "Free Agents" from a host's word for the pool; null for anything else. */
export const placeWord = (type: string | null | undefined): string | null => {
  const t = String(type ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return t === "waivers" || t === "waiver" ? "Waivers" : t === "freeagents" || t === "freeagent" ? "Free Agents" : null;
};

/** One row with its day in words and every cell it does not carry left empty. */
export function moveRow(r: Omit<PlayerMoveRow, "dateText" | "move" | "detail" | "price" | "bid"> & { move?: string; price?: string | null; detail?: string | null; bid?: number | null }): PlayerMoveRow {
  const { bid, ...rest } = r;
  const out: PlayerMoveRow = { ...rest, dateText: r.date ? fmtIsoMonthDay(r.date) : "-", move: r.move ?? MOVE_TYPE_LABEL[r.type], price: r.price ?? null, detail: r.detail ?? null };
  if (bid != null && Number(bid) > 0) out.bid = Number(bid);
  return out;
}

// ── A hosted league's imported seasons ──────────────────────────────────────

/** His picks in an imported season's draft: a keeper pick reads Kept (Fantrax imports since Dec 5 2026 mark them). */
export function importedDraftRows(season: number, draft: { draftAt?: string | null; picks: readonly HistoryDraftPick[] }, keys: PlayerKeys): PlayerMoveRow[] {
  const date = moveDay(draft.draftAt ?? null);
  return draft.picks.filter((p) => isPlayer(keys, p)).map((p) => {
    const keeper = p.keeper === true;
    return moveRow({
      key: `draft:${season}:${p.pick}:${p.teamKey}`, season, date, type: keeper ? "keeper" : "draft",
      from: null, to: p.teamName || null,
      // A keeper's cost is its salary or the round it costs; the pick number of a keeper slot says nothing.
      price: keeper ? draftPrice({ round: p.round, cost: p.cost }) : draftPrice({ round: p.round, pick: p.pick, cost: p.cost }),
    });
  });
}

/** His part of an imported season's moves. A move that did not go through (Yahoo's failed or vetoed) is left out.
 *  `wallClock`: a Fantrax import's season, whose times are the table's wall clock (wallDay); Yahoo's are instants. */
export function importedMoveRows(season: number, moves: readonly HistoryMove[], keys: PlayerKeys, o: { wallClock?: boolean } = {}): PlayerMoveRow[] {
  const out: PlayerMoveRow[] = [];
  for (const m of moves) {
    if (!movedThrough(m.status)) continue;
    const date = o.wallClock ? wallDay(m.at) : moveDay(m.at);
    const kind = moveKind(m);
    m.players.forEach((p, i) => {
      if (!isPlayer(keys, p)) return;
      const key = `imp:${season}:${m.key}:${i}`;
      if (kind === "trade" || p.move === "trade") {
        const fromKey = p.from.teamKey, toKey = p.to.teamKey;
        const others = m.players.filter((o) => o !== p);
        const picks = m.trade?.picks ?? [];
        const piece = (o: HistoryMovePlayer) => o.name;
        const money = m.trade?.money ?? [];
        const forPieces = [...others.filter((o) => fromKey != null && o.to.teamKey === fromKey).map(piece), ...picks.filter((k) => fromKey != null && k.toTeamKey === fromKey).map((k) => pickPiece(k)), ...money.filter((x) => fromKey != null && x.toTeamKey === fromKey).map((x) => tradeMoneyText(x))];
        const withPieces = [...others.filter((o) => toKey != null && o.to.teamKey === toKey).map(piece), ...picks.filter((k) => toKey != null && k.toTeamKey === toKey).map((k) => pickPiece(k)), ...money.filter((x) => toKey != null && x.toTeamKey === toKey).map((x) => tradeMoneyText(x))];
        out.push(moveRow({ key, season, date, type: "trade", from: p.from.name, to: p.to.name, detail: tradeDetail(forPieces, withPieces) }));
      } else if (kind === "commish") {
        out.push(moveRow({ key, season, date, type: "commish", from: p.from.name ?? placeWord(p.from.type), to: p.to.name ?? placeWord(p.to.type) }));
      } else if (p.move === "add") {
        const claim = placeWord(p.from.type) === "Waivers" || m.bid != null;
        out.push(moveRow({ key, season, date, type: claim ? "claim" : "add", from: placeWord(p.from.type) ?? (claim ? "Waivers" : null), to: p.to.name ?? m.teamName, price: bidPrice(m.bid), bid: m.bid }));
      } else if (p.move === "drop") {
        out.push(moveRow({ key, season, date, type: "drop", from: p.from.name ?? m.teamName, to: placeWord(p.to.type) }));
      }
    });
  }
  return out;
}

// ── A hosted league's own moves ─────────────────────────────────────────────

/** A hosted_transactions row as the card reads it. `at`: when it went through (executed_at, else created_at). */
export interface LedgerMoveLike {
  id: string;
  kind: string;
  status: string;
  franchiseId: string | null;
  at: string | Date | null;
  payload: unknown;
}

interface LedgerAsset { kind?: string; playerId?: string; pickId?: string; from?: string; to?: string; amount?: number }

/**
 * His executed moves in the league's own ledger: claims (with the bid), adds, drops, trades (with the other pieces) and
 * commissioner moves. `teams`: franchise id to name; `picks`: a traded pick's id to its words (pickPiece).
 */
export function ledgerMoveRows(rows: readonly LedgerMoveLike[], playerId: string, teams: ReadonlyMap<string, string>, picks: ReadonlyMap<string, string> = new Map()): PlayerMoveRow[] {
  const out: PlayerMoveRow[] = [];
  const team = (id: string | null | undefined) => (id ? teams.get(id) ?? "A team" : null);
  for (const t of rows) {
    if (t.status !== "executed") continue;
    const date = moveDay(t.at);
    if (!date) continue;
    const season = seasonOfDay(date);
    const p = (t.payload ?? {}) as Record<string, any>;
    const names: Record<string, string> = p.names ?? {};
    const by = team(t.franchiseId ?? p.franchiseId);
    const key = `tx:${t.id}`;
    if (t.kind === "trade") {
      const assets: LedgerAsset[] = Array.isArray(p.assets) ? p.assets : [];
      const mine = assets.find((a) => a.playerId === playerId && (a.kind ?? "player") === "player");
      if (!mine) continue;
      const piece = (a: LedgerAsset) => (a.kind === "pick" ? picks.get(String(a.pickId)) ?? "Draft Pick" : a.playerId ? names[a.playerId] ?? "A player" : a.amount != null ? `${fmtMoney(Number(a.amount))} ${a.kind === "faab" ? "FAAB" : "Cash"}` : null);
      const others = assets.filter((a) => a !== mine);
      const forPieces = others.filter((a) => a.to === mine.from).map(piece).filter((x): x is string => !!x);
      const withPieces = others.filter((a) => a.to === mine.to).map(piece).filter((x): x is string => !!x);
      out.push(moveRow({ key, season, date, type: "trade", from: team(mine.from), to: team(mine.to), detail: tradeDetail(forPieces, withPieces) }));
    } else if (t.kind === "waiver") {
      if (p.playerId === playerId) out.push(moveRow({ key, season, date, type: "claim", from: "Waivers", to: by, price: bidPrice(p.bid), bid: p.bid }));
      else if (p.dropPlayerId === playerId) out.push(moveRow({ key, season, date, type: "drop", from: by, to: null }));
    } else if (t.kind === "add" || t.kind === "add_drop") {
      if (p.add === playerId) out.push(moveRow({ key, season, date, type: "add", from: "Free Agents", to: by }));
      else if (p.drop === playerId) out.push(moveRow({ key, season, date, type: "drop", from: by, to: null }));
    } else if (t.kind === "drop") {
      out.push(moveRow({ key, season, date, type: "drop", from: by, to: null }));
    } else if (t.kind === "commissioner") {
      out.push(moveRow({ key, season, date, type: "commish", from: null, to: by }));
    }
  }
  return out;
}

/** One of his picks in a draft the league ran here. `at`: when the pick was made. */
export interface SelectionLike { draftId: string; pickNo: number; round: number; franchiseId: string; at: string | Date | null }

/** His picks in the drafts the league ran on FanRanked. */
export function selectionRows(rows: readonly SelectionLike[], teams: ReadonlyMap<string, string>): PlayerMoveRow[] {
  return rows.flatMap((s) => {
    const date = moveDay(s.at);
    if (!date) return [];
    return [moveRow({ key: `sel:${s.draftId}:${s.pickNo}`, season: seasonOfDay(date), date, type: "draft", from: null, to: teams.get(s.franchiseId) ?? "A team", price: draftPrice({ round: s.round, pick: s.pickNo }) })];
  });
}

// ── The answer ──────────────────────────────────────────────────────────────

const TYPE_ORDER: Record<PlayerMoveType, number> = { trade: 0, claim: 1, add: 1, drop: 2, commish: 3, keeper: 4, notkept: 4, draft: 5 };

/** His rows by season, newest season first; inside a season newest first, an undated draft at the bottom. */
export function playerMovesBySeason(rows: readonly PlayerMoveRow[]): PlayerMovesSeason[] {
  const by = new Map<number, PlayerMoveRow[]>();
  for (const r of rows) by.set(r.season, [...(by.get(r.season) ?? []), r]);
  return Array.from(by.entries()).sort((a, b) => b[0] - a[0]).map(([season, list]) => {
    const sorted = [...list].sort((a, b) => {
      if (a.date !== b.date) return a.date == null ? 1 : b.date == null ? -1 : b.date.localeCompare(a.date);
      return TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.key.localeCompare(b.key);
    });
    return { season, label: String(season), note: `${sorted.length} ${sorted.length === 1 ? "Move" : "Moves"}`, tally: seasonTally(sorted), rows: sorted };
  });
}

const PLACES = new Set(["Waivers", "Free Agents"]);
/** Whether a From or To names a team (not the pool he came from or went to). */
export const isTeamName = (name: string | null | undefined): name is string => !!name && !PLACES.has(name);

/** A season's count line: "5 Moves · 3 Teams · 1 Claim · $4 in Bids · 1 Drop · 1 Trade", a zero left out. */
export function seasonTally(rows: readonly PlayerMoveRow[]): PlayerMovesTally[] {
  const count = (n: number, one: string, many: string): PlayerMovesTally[] => (n ? [{ value: String(n), word: n === 1 ? one : many }] : []);
  const teams = new Set(rows.flatMap((r) => [r.from, r.to]).filter(isTeamName));
  const of = (type: PlayerMoveType) => rows.filter((r) => r.type === type).length;
  const bids = rows.reduce((sum, r) => sum + (r.bid ?? 0), 0);
  return [
    ...count(rows.length, "Move", "Moves"),
    ...count(teams.size, "Team", "Teams"),
    ...count(of("claim"), "Claim", "Claims"),
    ...(bids > 0 ? [{ value: fmtMoney(bids), word: "in Bids" }] : []),
    ...count(of("drop"), "Drop", "Drops"),
    ...count(of("trade"), "Trade", "Trades"),
  ];
}

/** A trade's detail line in its parts, as tradeDetail wrote it: [{ key: "For", pieces: ["Juan Soto", "2027 Round 2
 *  Pick"] }, { key: "With", ... }]. `pick`: the piece is a draft pick (pickPiece), not a player. */
export function tradeDetailParts(detail: string | null): { key: string; pieces: { text: string; pick: boolean }[] }[] {
  if (!detail) return [];
  return detail.split(" · ").map((part) => {
    const m = /^(For|With) (.+)$/.exec(part);
    const pieces = (m ? m[2] : part).split(", ").map((text) => ({ text, pick: /\bPick\b/.test(text) }));
    return { key: m ? m[1] : "", pieces };
  });
}

/** A price in its strong part and the rest: "$12 Bid" is "$12" + " Bid", "Round 12, No. 139" is "Round 12" + ", No. 139". */
export function priceParts(price: string): { strong: string; rest: string } {
  const m = /^(\$[\d,.]+)( Bid)$/.exec(price) ?? /^(Round \d+)(, No\. \d+)$/.exec(price);
  return m ? { strong: m[1], rest: m[2] } : { strong: price, rest: "" };
}

/**
 * The teams the rows name, each with its chip's abbreviation and color: a team of the league today takes its palette
 * color in draft order (franchiseColors) and its own abbreviation; an earlier name of one of them (`aliases`: an old
 * name to the team's id, from the imported seasons' standings or a synced league's team links) takes that team's color;
 * any other name gets its initials and no color.
 */
export function moveTeams(rows: readonly PlayerMoveRow[], league: readonly ColoredFranchise[], aliases: ReadonlyMap<string, string> = new Map()): PlayerMovesTeam[] {
  const colors = franchiseColors([...league]);
  const byName = new Map(league.map((f) => [f.name, f]));
  const byId = new Map(league.map((f) => [f.id, f]));
  const names = Array.from(new Set(rows.flatMap((r) => [r.from, r.to]).filter(isTeamName)));
  return names.map((name) => {
    const own = byName.get(name);
    const team = own ?? byId.get(aliases.get(name) ?? "");
    return { name, abbr: franchiseAbbr(name, own?.abbrev), color: team ? colors.get(team.id) ?? null : null };
  });
}

/** "2024 to 2026", "2026", or null. */
export function heldSpan(held: readonly number[]): string | null {
  if (!held.length) return null;
  const lo = Math.min(...held), hi = Math.max(...held);
  return lo === hi ? String(hi) : `${lo} to ${hi}`;
}

/** The hover note on an offseason Kept or Not Kept (`inferred`): no host records it. */
export const INFERRED_MOVE_NOTE = "Read off the rosters at the end of one season and the next";
export const NO_MOVES_LINE = "No moves for him in this league.";
export const NO_MOVES_TITLE = "No moves yet";
export const NOT_ON_A_TEAM_TITLE = "Not on a team yet";
/** What the tab will hold once he moves, the end of every empty line that says when he can. */
export const EVERY_MOVE_LINE = "every move shows here, newest first: drafted, kept, claimed, added, dropped and traded, with the pick, price or bid and a trade's other pieces.";

/** What the league knows of him when he has no move in it: the team holding him (null: none), and its next draft. */
export interface MovesEmptyFacts {
  team: string | null;
  /** The league's next draft that has not finished: its name (draftName, "Startup Draft"; null before the league
   *  made it), when it starts, whether it is under way. Null: no draft is pending. */
  draft: { name: string | null; at: string | null; live: boolean } | null;
}

/**
 * The empty Moves tab: a heading, and when he can first move. A draft still to come says when
 * it starts (on the league's clock, fmtDraftStartEt); a free agent with no draft ahead can move once a team adds him;
 * a player held with no move on file moves from here on. Without facts (a synced league's look), the plain line.
 */
export function movesEmptyState(facts: MovesEmptyFacts | null): { title: string; body: string } {
  if (!facts) return { title: NO_MOVES_TITLE, body: NO_MOVES_LINE };
  const { team, draft } = facts;
  if (draft && !team) {
    // A league in setup may not have made its draft yet: "the league's draft".
    const named = draft.name ? `The ${draft.name}` : "The league's draft";
    const when = draft.live ? `${named} is under way.` : draft.at ? `${named} starts ${fmtDraftStartEt(draft.at)}.` : `${named} has no start time yet.`;
    return { title: NOT_ON_A_TEAM_TITLE, body: `${when} Once he is drafted, ${EVERY_MOVE_LINE}` };
  }
  if (!team) return { title: NOT_ON_A_TEAM_TITLE, body: `He is a free agent in this league. Once a team adds or claims him, ${EVERY_MOVE_LINE}` };
  return { title: NO_MOVES_TITLE, body: `He is on ${team} with no move on file. From his next move on, ${EVERY_MOVE_LINE}` };
}
/**
 * The day he can first move in this league, beside movesEmptyState's line (the app's card): the day the league's next
 * draft starts on the league's clock (Eastern), or `today` while it is under way. Null with no draft ahead of him (a
 * free agent moves once a team adds him, a held player from his next move), or a draft with no start time yet.
 */
export function firstMoveDay(facts: MovesEmptyFacts | null, today: string): string | null {
  if (!facts?.draft || facts.team) return null;
  if (facts.draft.live) return today;
  const ms = facts.draft.at ? Date.parse(facts.draft.at) : NaN;
  return Number.isFinite(ms) ? etDate(ms) : null;
}
export const PAST_MISSING_LINE = "Only this season is on file. Bring in the league's earlier Fantrax seasons to see his moves before it.";

/** The card's answer from his rows and the seasons searched. */
export function playerMovesResponse(rows: readonly PlayerMoveRow[], o: { held: readonly number[]; pastMissing: boolean; league?: readonly ColoredFranchise[]; aliases?: ReadonlyMap<string, string>; emptyFacts?: MovesEmptyFacts | null }): PlayerMovesResponse {
  const held = Array.from(new Set([...o.held, ...rows.map((r) => r.season)])).sort((a, b) => b - a);
  const empty = movesEmptyState(o.emptyFacts ?? null);
  return {
    seasons: playerMovesBySeason(rows),
    held,
    heldText: heldSpan(held),
    empty: empty.body,
    emptyTitle: empty.title,
    pastMissing: o.pastMissing,
    pastLine: o.pastMissing ? PAST_MISSING_LINE : null,
    teams: moveTeams(rows, o.league ?? [], o.aliases),
  };
}

/** One stretch of days on a team, or on none (`team` null: a free agent). `to` is the day the next one starts. */
export interface HoldingSpan { team: string | null; from: string; to: string }

/**
 * Who has had him, oldest first, from his first dated move to `today`: the strip over the desktop card's Moves tab. A move onto a team starts that team's stretch, a move off one with no team to go to starts a free
 * agent's. An offseason move with no day to it (a team let him go at renewal) turns the strip at New Year of its season;
 * any other undated row is left out. Two stretches in a row on one team are one.
 */
export function holdingSpans(seasons: readonly PlayerMovesSeason[], today: string): HoldingSpan[] {
  // The answer lists newest first, so reversed it reads in the order things happened; the sort keeps that within a day.
  const moves = seasons.flatMap((s) => s.rows)
    .reverse()
    .map((r) => ({ r, day: r.date ?? (r.dateText === "Offseason" ? `${r.season}-01-01` : null) }))
    .filter((x): x is { r: PlayerMoveRow; day: string } => x.day != null && x.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day));
  const starts: { team: string | null; from: string }[] = [];
  for (const { r, day } of moves) {
    const team = isTeamName(r.to) ? r.to : isTeamName(r.from) ? null : undefined;
    if (team === undefined) continue;
    const last = starts.at(-1);
    if (last?.team === team) continue;
    if (last?.from === day) { last.team = team; if (starts.at(-2)?.team === team) starts.pop(); }
    else starts.push({ team, from: day });
  }
  return starts.map((s, i) => ({ ...s, to: starts[i + 1]?.from ?? today })).filter((s) => s.to > s.from);
}
