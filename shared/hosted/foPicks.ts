/**
 * The Front Office's Draft Picks view, for keeper and dynasty leagues alike: each season's picks by
 * team (its own pick in a round or where it went, the picks it acquired, how many it holds and what they are worth) and
 * the season's board, one cell a pick in the order the league drafts. It replaces the Dynasty Management tab's Draft
 * Picks view, so it carries what that view had: the manager's name beside each team (the Managers switch), every open
 * pick condition and swap right, and whether the commissioner may generate picks here.
 *
 * Pure. The picks, their values and the boards come from the picks' owners (server/hosted/tradeValues.ts
 * leaguePickValues, shared/hosted/pickBoard.ts); this lays them out and counts them. Pick Value is the site's value
 * for a pick (shared/constants/pickValues.ts), on the trade values' scale, never dollars.
 */
import { tenths } from "./money";
import { ordinal } from "./ordinal";
import { orderNote, shownRounds, noPicksNote, type OrderBasis, type SeasonBoard } from "./pickBoard";

/** One pick as the picks' owner prices it. */
export interface FoPickInput { id: string; season: number; round: number; originalFranchiseId: string; currentFranchiseId: string; used?: boolean; value?: number | null }
export interface FoPickTeamInput { franchiseId: string; name: string; abbr: string; manager: string | null }
export interface FoPickConditionInput { pickId: string; index: number; pick: string; season: number; round: number; holderFranchiseId: string; text: string; resolved?: unknown }

export interface FoPicksInput {
  picks: readonly FoPickInput[];
  boards: readonly SeasonBoard[];
  teams: readonly FoPickTeamInput[];
  viewerFranchiseId: string | null;
  basis: OrderBasis;
  conditions: readonly FoPickConditionInput[];
  /** What the league calls the draft these picks are for: "Rookie Draft" where every player carries over, else "Draft". */
  draftWord: string;
  /** The league trades later seasons' picks (trades.futurePickSeasons). */
  futurePicks: boolean;
  commissioner: boolean;
  /** Leave the season boards out (a page that draws no board of pick cards: a full draft's is too big for one). */
  noBoard?: boolean;
  /** The picks a team's keepers will use on a season's board (keeperOutlook.keeperPickMarks), where they may be shown. */
  keeperMarks?: readonly { season: number; round: number; originalId: string }[];
}

/** One round of one team's season: its own pick, and the picks it got from others. */
export interface FoPickRound {
  round: number;
  /** The team's own pick: still held, traded away, or not on the board (the round has no row for it). */
  own: "own" | "away" | "none";
  /** Who holds its own pick now, when it is away. */
  to: { abbr: string; name: string } | null;
  /** Picks it holds from other teams in this round. */
  got: { abbr: string; name: string }[];
  /** Picks it holds in the round, its own and the acquired. */
  held: number;
}

export interface FoPickTeamRow {
  franchiseId: string; name: string; abbr: string; manager: string | null; mine: boolean;
  /** Its place in the season's order, from 1; null when it is not in the order. */
  slot: number | null;
  /** "3rd in the order". */
  slotLine: string;
  rounds: FoPickRound[];
  held: number; got: number; away: number;
  /** The site's value for the picks it holds, added up; null when no pick is priced. */
  value: number | null;
}

export interface FoPickCell {
  round: number; slot: number; label: string;
  ownerId: string; ownerAbbr: string; ownerName: string; ownerManager: string | null;
  fromAbbr: string; fromName: string;
  traded: boolean;
  /** The viewer's team holds it. */
  mine: boolean;
  used: boolean;
  /** A keeper will use it. */
  keeper: boolean;
  value: number | null;
}

export interface FoPickSeason {
  season: number;
  /** Rounds on the season's board. */
  rounds: number;
  /** Rounds the by-team table lists one by one (pickBoard.shownRounds); the rest are every team's own. */
  shown: number;
  /** "Every team holds its own pick in rounds 6 to 23."; null when every round is listed. */
  restLine: string | null;
  total: number; moved: number;
  /** "7 of 80 picks in the 2027 rookie draft have changed hands." and who the order comes from. */
  line: string;
  teams: FoPickTeamRow[];
  /** The board, round by round, in the order the league drafts; empty where the page asked for none. */
  board: { round: number; cells: FoPickCell[] }[];
  /** The teams in the order they pick. */
  order: { franchiseId: string; abbr: string; name: string }[];
}

export interface FoPicks {
  /** "Rookie Draft" or "Draft". */
  draftWord: string;
  seasons: FoPickSeason[];
  /** Every open condition and swap right. */
  conditions: { pickId: string; index: number; pick: string; season: number; text: string; holder: string }[];
  /** A team has a manager's name to show, so the board offers the Managers switch. */
  managers: boolean;
  /** The commissioner may generate picks from this view. */
  canGenerate: boolean;
  /** Why there is nothing to show; null when the league has picks. */
  empty: string | null;
  foot: string;
}

/** The most rounds the by-team table lists one by one, so a 23-round draft still fits its card. */
export const FO_PICK_ROUNDS_SHOWN = 10;

const sumValues = (xs: (number | null | undefined)[]): number | null => {
  const ok = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return ok.length ? tenths(ok.reduce((a, x) => a + x, 0)) : null;
};

/** The Draft Picks view from the league's picks, their values and boards. */
export function foPicks(x: FoPicksInput): FoPicks {
  const teamOf = new Map(x.teams.map((t) => [t.franchiseId, t] as const));
  const abbr = (id: string) => teamOf.get(id)?.abbr ?? "?";
  const name = (id: string) => teamOf.get(id)?.name ?? "A team";
  const lower = x.draftWord.toLowerCase();
  const seasons: FoPickSeason[] = x.boards.filter((b) => b.cells.some((c) => !c.used)).map((b) => {
    const live = x.picks.filter((p) => p.season === b.season && !p.used);
    const valueOf = new Map(live.map((p) => [`${p.round}:${p.originalFranchiseId}`, p.value ?? null] as const));
    const marks = new Set((x.keeperMarks ?? []).filter((m) => m.season === b.season).map((m) => `${m.round}:${m.originalId}`));
    const keeperRounds = (x.keeperMarks ?? []).filter((m) => m.season === b.season).map((m) => m.round);
    const shown = Math.min(b.rounds, Math.max(Math.min(5, b.rounds), Math.min(FO_PICK_ROUNDS_SHOWN, shownRounds(b, keeperRounds))));
    const cells = b.cells.filter((c) => !c.used);
    const teams: FoPickTeamRow[] = x.teams.map((t) => {
      const fid = t.franchiseId;
      const rounds: FoPickRound[] = Array.from({ length: b.rounds }, (_, i) => {
        const round = i + 1;
        const own = cells.find((c) => c.round === round && c.originalId === fid) ?? null;
        const got = cells.filter((c) => c.round === round && c.ownerId === fid && c.originalId !== fid).map((c) => ({ abbr: abbr(c.originalId), name: name(c.originalId) }));
        const holds = own != null && own.ownerId === fid;
        return { round, own: !own ? "none" : holds ? "own" : "away", to: own && !holds ? { abbr: abbr(own.ownerId), name: name(own.ownerId) } : null, got, held: (holds ? 1 : 0) + got.length };
      });
      const slot = b.order.indexOf(fid);
      const heldCells = cells.filter((c) => c.ownerId === fid);
      return {
        franchiseId: fid, name: t.name, abbr: t.abbr, manager: t.manager, mine: fid === x.viewerFranchiseId,
        slot: slot >= 0 ? slot + 1 : null, slotLine: slot >= 0 ? `${ordinal(slot + 1)} in the order` : "",
        rounds, held: heldCells.length, got: heldCells.filter((c) => c.originalId !== fid).length, away: cells.filter((c) => c.originalId === fid && c.ownerId !== fid).length,
        value: sumValues(heldCells.map((c) => valueOf.get(`${c.round}:${c.originalId}`))),
      };
    });
    const moved = cells.filter((c) => c.traded).length;
    const board = x.noBoard ? [] : Array.from({ length: b.rounds }, (_, i) => ({
      round: i + 1,
      cells: cells.filter((c) => c.round === i + 1).map((c): FoPickCell => ({
        round: c.round, slot: c.slot, label: c.label, ownerId: c.ownerId, ownerAbbr: abbr(c.ownerId), ownerName: name(c.ownerId), ownerManager: teamOf.get(c.ownerId)?.manager ?? null,
        fromAbbr: abbr(c.originalId), fromName: name(c.originalId), traded: c.traded, mine: c.ownerId === x.viewerFranchiseId, used: c.used,
        keeper: marks.has(`${c.round}:${c.originalId}`), value: valueOf.get(`${c.round}:${c.originalId}`) ?? null,
      })),
    })).filter((r) => r.cells.length > 0);
    return {
      season: b.season, rounds: b.rounds, shown,
      restLine: shown < b.rounds ? (shown + 1 === b.rounds ? `Round ${b.rounds} is not listed: its picks are in Picks Held.` : `Rounds ${shown + 1} to ${b.rounds} are not listed one by one: their picks are in Picks Held.`) : null,
      total: cells.length, moved,
      line: `${moved} of ${cells.length} picks in the ${b.season} ${lower} have changed hands. ${orderNote(b.orderSource, x.basis, b.orderFrom)}`,
      teams, board,
      order: b.order.map((fid) => ({ franchiseId: fid, abbr: abbr(fid), name: name(fid) })),
    };
  });
  return {
    draftWord: x.draftWord, seasons,
    conditions: x.conditions.filter((c) => !c.resolved).map((c) => ({ pickId: c.pickId, index: c.index, pick: c.pick, season: c.season, text: c.text, holder: name(c.holderFranchiseId) })),
    managers: x.teams.some((t) => !!t.manager),
    canGenerate: x.commissioner && x.futurePicks,
    empty: seasons.length ? null : noPicksNote(x.futurePicks),
    foot: "Under a round: picks acquired from other teams. Pick Value is the site's value for each pick held, by round, by season and by where the team picks; it is on the trade values' scale, not dollars. A team trades picks from the trade screen; they land here.",
  };
}
