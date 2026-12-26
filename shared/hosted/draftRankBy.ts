import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Rank By in a season league's draft room: which ranking a manager's own Rk column and player list read.
 * Pure. It is one person's view of the room: it never reaches the server's draft, so autopick still takes that manager's
 * queue and then the league's board, and nobody else's room changes. There is no commissioner version.
 *
 * The consensus boards are each one's place over this draft's pool (GET /api/hosted/drafts/:id/rank-boards), the same
 * numbering as the room's own rank. My Rankings is the manager's default board for this kind of draft
 * (shared/hosted/preDraft.ts boardModeForDraft), numbered as they ranked it. The website keeps the choice per draft on the
 * device (client/src/components/draft/room/useRankBy.ts); the app sends it with each pool read. Moved here from
 * client/src/components/draft/room/rankBy.ts unchanged, so the app's draft pool offers the same menu.
 *
 * ADP: where the draft's pool carries the
 * market's ADP (adpService marketAdpForDraft), the website's menu leads with ADP and a manager who has not picked a
 * ranking reads it. Its Rk is each player's place by ADP over the draft's pool, drafted players counted, so it holds
 * still from pick to pick like the room's own rank; a player the market does not list has no ADP place and follows the
 * ranked ones in the room's order. The app's menu does not offer it yet (APP_DRAFT_RANK_BY is a public contract).
 */
import type { PoolBoard } from "./preDraft";

export type RankBy = "league" | "season_long" | "dynasty" | "mine" | "staff" | "consensus" | "adp" | "frank" | `adp:${string}` | `board:${string}`;

/** One of the manager's own boards in the menu, by its id. */
export const boardRankBy = (id: string): RankBy => `board:${id}`;
export const boardIdOf = (r: RankBy): string | null => (r.startsWith("board:") ? r.slice(6) : null);

export interface RankByOption {
  key: RankBy;
  label: string;
  /** Where the menu's button has little room (the three panels' toolbar). */
  short: string;
}

/** Each consensus board's place by player id, as /rank-boards answers. */
export interface RankBoards { dynasty: Record<string, number>; seasonLong: Record<string, number>; /** The FanRanked staff board's places over the pool; absent from an older server. */ staff?: Record<string, number> }

/** What a season room's list reads until the manager picks another ranking, where the menu offers it. */
export const ROOM_DEFAULT_RANK_BY: RankBy = "adp";
const ADP_OPTION: RankByOption = { key: "adp", label: "ADP", short: "ADP" };

const BOARD_NAME: Record<PoolBoard, string> = { dynasty: "Dynasty", season_long: "Season-Long" };
// "Call it dynasty consensus not league board".
const OPTION: Record<PoolBoard, RankByOption> = {
  season_long: { key: "season_long", label: `${BOARD_NAME.season_long} Consensus`, short: BOARD_NAME.season_long },
  dynasty: { key: "dynasty", label: `${BOARD_NAME.dynasty} Consensus`, short: BOARD_NAME.dynasty },
};
const STAFF_OPTION: RankByOption = { key: "staff", label: "Staff", short: "Staff" };

/**
 * The menu. The league's board leads and names itself, since the draft froze it ("League Board (Dynasty)"), so the other
 * consensus board is the only one worth offering beside it. A public room lists its own Frank-priced order, which is
 * neither board, so it offers both. My Rankings shows once the manager has a default board for this kind of draft. ADP
 * leads where the pool carries the market's ADP (`adp`), since it is the room's default there.
 */
export function rankByOptions(board: PoolBoard, o: { publicRoom: boolean; myBoard: boolean; adp?: boolean; /** The website's menu: FanRanked Staff, and each of the manager's boards by name in place of My Rankings. */ staff?: boolean; boards?: readonly { id: string; name: string }[] }): RankByOption[] {
  const league: RankByOption = { key: "league", label: o.publicRoom ? "League Board" : OPTION[board].label, short: o.publicRoom ? "League" : OPTION[board].short };
  const others = o.publicRoom ? [OPTION.season_long, OPTION.dynasty] : [OPTION[board === "dynasty" ? "season_long" : "dynasty"]];
  const mine: RankByOption[] = o.boards ? o.boards.map((b) => ({ key: boardRankBy(b.id), label: b.name, short: b.name })) : o.myBoard ? [{ key: "mine", label: "My Rankings", short: "Mine" }] : [];
  return [...(o.adp ? [ADP_OPTION] : []), league, ...others, ...(o.staff ? [STAFF_OPTION] : []), ...mine];
}

/** What a stored choice reads as today: nothing stored is `fallback` where the menu offers it; a choice the menu no
 *  longer offers (a deleted board, say) is the league's board. */
export function chosenRankBy(stored: string | null | undefined, options: readonly RankByOption[], fallback: RankBy = "league"): RankBy {
  const offered = (key: string | null | undefined) => options.find((o) => o.key === key)?.key;
  return offered(stored) ?? (stored == null ? offered(fallback) : undefined) ?? "league";
}

/** One site's ADP in the mock's menu (adpSite.ts: NFBC, Fantrax, ESPN, CBS). */
export const siteAdpRankBy = (site: string): RankBy => `adp:${site}`;
export const siteOf = (r: RankBy): string | null => (r.startsWith("adp:") ? r.slice(4) : null);

/** FanRanked's own mock-draft ADP in the mock's menu, read like a site's (adpSource.ts FanrankedAdpBoard). */
export let FANRANKED_ADP = `${siteName()}`; onNameChange(() => { FANRANKED_ADP = `${siteName()}`; });

/** What the mock has to rank by, beyond its own ADP and the season-long consensus its pool carries. */
export interface PracticeRankSources {
  /** The ADP sites the board can price on its own (adpSite.ts adpSiteOptions). */
  sites: readonly string[];
  dynasty: boolean;
  staff: boolean;
  frank: boolean;
  /** The member's own boards, every mode, by name. */
  boards: readonly { id: string; name: string }[];
}

/** The Mock Draft Machine's menu in the league room: the league room's menu (ADP, both
 *  consensus boards, FanRanked Staff, each of your boards by name) plus each ADP site on its own, FanRanked's mock ADP and
 *  Frank's value.
 */
export function practiceRankByOptions(src: PracticeRankSources): RankByOption[] {
  return [
    ADP_OPTION,
    ...src.sites.map((site) => ({ key: siteAdpRankBy(site), label: `${site} ADP`, short: site })),
    { key: siteAdpRankBy(FANRANKED_ADP), label: "ADP", short: `${siteName()}` },
    OPTION.season_long,
    ...(src.dynasty ? [OPTION.dynasty] : []),
    ...(src.staff ? [STAFF_OPTION] : []),
    ...(src.frank ? [{ key: "frank" as const, label: "Projected Value", short: "Projected" }] : []),
    ...src.boards.map((b) => ({ key: boardRankBy(b.id), label: b.name, short: b.name })),
  ];
}

/** Each ranking the mock reads, by player id: a site's ADP, a board's rank (lower first), Frank's dollars (higher first). */
export interface PracticeRankData {
  siteAdp?: ReadonlyMap<string, ReadonlyMap<string, number>> | null;
  dynasty?: ReadonlyMap<string, number> | null;
  staff?: ReadonlyMap<string, number> | null;
  frank?: ReadonlyMap<string, number> | null;
  mine?: ReadonlyMap<string, number> | null;
}

/** The mock's ranks for a choice, as whole places over its pool, drafted players
 *  counted so Rk holds still pick to pick. Null while the chosen ranking loads.
 */
export function practiceRanksFor(value: RankBy, pool: readonly { id: string; adp: number | null; consensusRank: number | null }[], data: PracticeRankData = {}): ReadonlyMap<string, number> | null {
  const by = (pick: (p: { id: string; adp: number | null; consensusRank: number | null }) => number | null | undefined) =>
    adpPlaces(new Map(pool.flatMap((p) => { const v = pick(p); return v == null ? [] : [[p.id, v] as [string, number]]; })));
  const from = (m: ReadonlyMap<string, number> | null | undefined, sign = 1) => (m?.size ? by((p) => { const v = m.get(p.id); return v == null ? null : sign * v; }) : null);
  const site = siteOf(value);
  if (site) return from(data.siteAdp?.get(site));
  if (value === "season_long") return by((p) => p.consensusRank);
  if (value === "dynasty") return from(data.dynasty);
  if (value === "staff") return from(data.staff);
  if (value === "frank") return from(data.frank, -1);
  if (boardIdOf(value)) return from(data.mine);
  return by((p) => p.adp);
}

/** Each player's place by ADP (lowest first, ties by id), from the market's ADP by player id. */
export function adpPlaces(adp: ReadonlyMap<string, number>): Map<string, number> {
  const ranked = Array.from(adp).filter(([, v]) => Number.isFinite(v)).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  return new Map(ranked.map(([id], i) => [id, i + 1]));
}

/** The ranks to read for a choice; null for the league's board, or while the chosen ranking has not loaded. `adp` is
 *  the market's ADP over the draft's whole pool, drafted players included (null: the pool carries none). */
export function ranksFor(value: RankBy, boards: RankBoards | null | undefined, mine: ReadonlyMap<string, number> | null | undefined, adp?: ReadonlyMap<string, number> | null): ReadonlyMap<string, number> | null {
  if (value === "league") return null;
  if (value === "adp") return adp?.size ? adpPlaces(adp) : null;
  if (value === "mine" || boardIdOf(value)) return mine?.size ? mine : null;
  if (value === "staff") return boards?.staff ? new Map(Object.entries(boards.staff)) : null;
  const board = value === "dynasty" ? boards?.dynasty : boards?.seasonLong;
  return board ? new Map(Object.entries(board)) : null;
}
