/**
 * League History's Drafts view: every
 * finished draft a league holds, the ones it ran here and the ones its imported seasons brought, in one shape. Pure: the
 * read is server/hosted/draftHistory.ts, and the website draws it in client DraftsView.tsx.
 */
import { franchiseForPick, overallToRoundSlot } from "./draftMath";
import type { HistoryDraft } from "./historyShapes";
import type { OrderType } from "../mockDraft/types";
import { SPORTS } from "../constants/sports";
import { isPitcherPos } from "./rosterSlots";

/** One draft in the list. */
export interface DraftHistoryRow {
  /** A draft held here is its own id; an imported season's draft is "s2025". */
  id: string;
  season: number;
  /** "Startup Draft", "Rookie Draft"; an imported draft is "Draft" or "Auction Draft". */
  name: string;
  auction: boolean;
  /** Rounds, or an auction's roster spots; 0 when the host gave none. */
  rounds: number;
  picks: number;
  /** When it finished (ISO), or the day the old host held it; null when unknown. */
  at: string | null;
}
export interface DraftHistoryList { /** Newest first. */ drafts: DraftHistoryRow[] }

export interface DraftHistoryTeam { key: string; franchiseId: string | null; name: string }
export interface DraftHistoryPick {
  overall: number;
  /** 0 in an auction. */
  round: number;
  slot: number;
  /** Index into the draft's teams. */
  team: number;
  /** The team the pick started with, when it was traded and the draft's order is known. */
  from?: number;
  name: string;
  positions: string[];
  /** The player's MLB club. */
  club: string | null;
  /** Where a player no MLB club holds plays. */
  plays?: string;
  cost: number | null;
  keeper?: boolean;
}
export interface DraftHistoryDetail {
  draft: DraftHistoryRow;
  teams: DraftHistoryTeam[];
  /** The teams' columns on the Board, as team indexes in round-one order; null when the picks do not make a board (an
   *  auction, or an imported draft whose rounds are uneven). */
  order: number[] | null;
  orderType: OrderType;
  picks: DraftHistoryPick[];
}

export const NO_DRAFTS_LINE = "A draft shows here once it ends.";

const IMPORTED_ID = /^s(\d{4})$/;
const HOSTED_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** An imported season's draft, as the list and the link name it. */
export const importedDraftId = (season: number) => `s${season}`;
export const importedDraftSeason = (id: string): number | null => { const m = IMPORTED_ID.exec(id); return m ? Number(m[1]) : null; };
/** A draft id from a link or a request; null for anything else. */
export const draftIdOf = (v: unknown): string | null => (typeof v === "string" && (IMPORTED_ID.test(v) || HOSTED_ID.test(v)) ? v : null);

/** "2026 Startup Draft". */
export const draftTitle = (d: Pick<DraftHistoryRow, "season" | "name">) => `${d.season} ${d.name}`;

/** "4 Rounds", or "Rounds 8 to 30" when the picks start later (a keeper league's first rounds were its keepers). */
function roundsFact(x: Pick<DraftHistoryDetail, "draft" | "picks">): string[] {
  const { auction, rounds } = x.draft;
  if (rounds <= 0) return [];
  if (auction) return [`${rounds} Roster Spots`];
  const first = Math.min(...x.picks.map((p) => p.round)), last = Math.max(...x.picks.map((p) => p.round));
  return [first > 1 && last > first && x.picks.length ? `Rounds ${first} to ${last}` : `${rounds} ${rounds === 1 ? "Round" : "Rounds"}`];
}

/** The line under an open draft's name: "Snake", "40 Rounds", "400 Picks". A draft with no known order leaves it out. */
export function draftFacts(x: Pick<DraftHistoryDetail, "draft" | "order" | "orderType" | "picks">): string[] {
  const d = x.draft;
  return [
    ...(d.auction ? (/Auction/.test(d.name) ? [] : ["Auction"]) : x.order ? [x.orderType === "linear" ? "Linear" : "Snake"] : []),
    ...roundsFact(x),
    `${d.picks} ${d.picks === 1 ? "Pick" : "Picks"}`,
  ];
}

/** A pick as the league says it: "1.03", or an auction's order of sale. */
export const draftPickLabel = (p: Pick<DraftHistoryPick, "overall" | "round" | "slot">) => (p.round > 0 ? `${p.round}.${String(p.slot).padStart(2, "0")}` : String(p.overall));

/** Newest season first, then the newest draft in it; an undated one last. */
export const compareDraftHistory = (a: DraftHistoryRow, b: DraftHistoryRow) => b.season - a.season || (b.at ?? "").localeCompare(a.at ?? "");

/**
 * The season a draft held here belongs to: the first season played here that rolled over after the draft finished, else
 * the season the league is in. A startup held in December for next year is next year's draft.
 */
export function seasonOfDraft(finishedAt: number, rolled: readonly { season: number; at: number }[], leagueSeason: number): number {
  const after = rolled.filter((r) => r.at > finishedAt).sort((a, b) => a.at - b.at)[0];
  return after ? after.season : leagueSeason;
}

/** "SS,2B" or "SS/2B" as a list. */
const positionsOf = (s: string | null | undefined) => String(s ?? "").split(/[,/]/).map((x) => x.trim()).filter(Boolean);

/** The positions the picks hold, in the site's order. */
export function draftPositions(picks: readonly Pick<DraftHistoryPick, "positions">[]): string[] {
  const known: readonly string[] = SPORTS.baseball.positions;
  const at = (p: string) => { const i = known.indexOf(p); return i < 0 ? known.length : i; };
  return Array.from(new Set(picks.flatMap((p) => p.positions))).sort((a, b) => at(a) - at(b) || a.localeCompare(b));
}

/** A team's picks: in the order it made them, or an auction's dearest first. */
export const draftTeamPicks = (d: Pick<DraftHistoryDetail, "draft" | "picks">, team: number): DraftHistoryPick[] =>
  d.picks.filter((p) => p.team === team).sort((a, b) => (d.draft.auction ? (b.cost ?? 0) - (a.cost ?? 0) : 0) || a.overall - b.overall);

/** Picks under one name: a round, twenty of an auction's sales, or a position. */
export interface DraftPickGroup { key: string; label: string; picks: DraftHistoryPick[] }
/** An auction has no rounds, so its sales group by this many. */
const SALES_PER_GROUP = 20;

/** The picks by round ("Round 1"), or an auction's sales twenty at a time ("Picks 1 to 20"). A group no pick is in stays out. */
export function draftPicksByRound(d: Pick<DraftHistoryDetail, "draft" | "picks">, picks: readonly DraftHistoryPick[] = d.picks): DraftPickGroup[] {
  const last = Math.max(0, ...d.picks.map((p) => p.overall));
  const by = new Map<number, DraftHistoryPick[]>();
  for (const p of picks) { const k = d.draft.auction ? Math.ceil(p.overall / SALES_PER_GROUP) : p.round; by.set(k, [...(by.get(k) ?? []), p]); }
  return Array.from(by.entries()).sort((a, b) => a[0] - b[0]).map(([k, list]) => ({
    key: String(k), picks: list, label: d.draft.auction ? `Picks ${(k - 1) * SALES_PER_GROUP + 1} to ${Math.min(last, k * SALES_PER_GROUP)}` : `Round ${k}`,
  }));
}

/** The picks by each player's first position, in the site's order and the order they went. A player with none stays out. */
export function draftPicksByPosition(picks: readonly DraftHistoryPick[]): DraftPickGroup[] {
  const first = picks.map((p) => ({ positions: p.positions.slice(0, 1) }));
  return draftPositions(first).map((pos) => ({ key: pos, label: pos, picks: picks.filter((p) => p.positions[0] === pos) }));
}

/** A team's picks as hitters and pitchers, by each player's first position (a two-way player is where he is listed first). */
export function draftPicksBySide(picks: readonly DraftHistoryPick[]): { hitters: DraftHistoryPick[]; pitchers: DraftHistoryPick[] } {
  const pitcher = (p: DraftHistoryPick) => isPitcherPos(p.positions.slice(0, 1));
  return { hitters: picks.filter((p) => !pitcher(p)), pitchers: picks.filter(pitcher) };
}

/**
 * An imported draft's columns. The host gives who made each pick, not who the pick started with, so each column goes to
 * the team that picked in it most often, and the order is snake or linear, whichever more picks agree with. Null when the
 * picks do not fill even rounds, or fewer than half agree with the best order (then no board is honest).
 */
export function inferDraftOrder(picks: readonly { overall: number; round: number; team: number }[], teamCount: number): { order: number[]; kind: "snake" | "linear" } | null {
  if (teamCount < 2 || !picks.length) return null;
  if (new Set(picks.map((p) => p.overall)).size !== picks.length) return null;
  if (picks.some((p) => p.overall < 1 || overallToRoundSlot(p.overall, teamCount).round !== p.round)) return null;
  const columns = Array.from({ length: teamCount }, (_, i) => String(i));
  let best: { order: number[]; kind: "snake" | "linear"; hits: number } | null = null;
  for (const kind of ["snake", "linear"] as const) {
    const votes = columns.map(() => new Array<number>(teamCount).fill(0));
    for (const p of picks) votes[Number(franchiseForPick(p.overall, columns, null, kind))][p.team]++;
    // The surest column first, so a team that bought picks in another's column still keeps its own.
    const cells = votes.flatMap((row, col) => row.map((n, team) => ({ col, team, n }))).sort((a, b) => b.n - a.n || a.col - b.col || a.team - b.team);
    const order = new Array<number>(teamCount).fill(-1);
    const seated = new Set<number>();
    let hits = 0;
    for (const c of cells) if (order[c.col] < 0 && !seated.has(c.team)) { order[c.col] = c.team; seated.add(c.team); hits += c.n; }
    if (!best || hits > best.hits) best = { order, kind, hits };
  }
  return best && best.hits * 2 >= picks.length ? { order: best.order, kind: best.kind } : null;
}

/** An imported season's draft in the Drafts view's shape. */
export function importedDraftDetail(row: DraftHistoryRow, d: HistoryDraft): DraftHistoryDetail {
  const teams: DraftHistoryTeam[] = [];
  const at = new Map<string, number>();
  const made = d.picks.map((p) => {
    let team = at.get(p.teamKey);
    if (team == null) { team = teams.length; at.set(p.teamKey, team); teams.push({ key: p.teamKey, franchiseId: p.franchiseId ?? null, name: p.teamName }); }
    return { p, team, overall: Number(p.pick), round: row.auction ? 0 : Number(p.round) || 0 };
  }).sort((a, b) => a.overall - b.overall);
  const o = row.auction ? null : inferDraftOrder(made, teams.length);
  const inRound = new Map<number, number>();
  const picks = made.map(({ p, team, overall, round }): DraftHistoryPick => {
    const n = (inRound.get(round) ?? 0) + 1;
    inRound.set(round, n);
    return {
      overall, round, slot: o ? overallToRoundSlot(overall, teams.length).slotInRound : n, team, name: p.name, positions: positionsOf(p.position), club: p.team ?? null, cost: p.cost ?? null,
      ...(p.keeper ? { keeper: true } : {}),
    };
  });
  return { draft: row, teams, order: o?.order ?? null, orderType: o?.kind ?? "snake", picks };
}
