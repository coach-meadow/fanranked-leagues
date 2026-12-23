/**
 * The Pick History tab (Option B) as plain data: every pick made, by round, filtered by team and position, with where the
 * player ranked and what that says about the pick. Pure. Value is the board's own arithmetic: a player taken after his
 * rank fell to the team (+), one taken before it was a reach (-).
 */
import { pickLabel } from "@shared/mockDraft/tiers";
import { positionsOf, type DraftState, type PoolPlayer } from "@shared/mockDraft/types";
import { fmtDollars } from "@shared/mockDraft/statsTable";

export type HistoryLine =
  | { kind: "round"; key: string; round: number }
  | { kind: "pick"; key: string; overall: number; label: string; player: PoolPlayer; position: string; team: number; mine: boolean; rank: number | null; value: number | null; dollars: string };

/** "+5", "-3", "0"; "-" with no rank to measure from. */
export function fmtValue(v: number | null): string {
  if (v == null) return "-";
  return v > 0 ? `+${v}` : String(v);
}

/** The history's lines in pick order, a round head before each round that has a pick left after the filters. */
export function pickHistory(state: DraftState, byId: ReadonlyMap<string, PoolPlayer>, filter: { team: number | "all"; position: string | "all" }, dollars?: ReadonlyMap<string, number> | null): { lines: HistoryLine[]; picks: number } {
  const lines: HistoryLine[] = [];
  let round = 0;
  let picks = 0;
  for (const pk of state.picks) {
    const player = byId.get(pk.playerId);
    if (!player) continue;
    if (filter.team !== "all" && pk.teamIndex !== filter.team) continue;
    const positions = positionsOf(player);
    if (filter.position !== "all" && !positions.includes(filter.position)) continue;
    if (pk.round !== round) { round = pk.round; lines.push({ kind: "round", key: `round-${round}`, round }); }
    const rank = player.adp ?? null;
    picks++;
    lines.push({
      kind: "pick", key: `pick-${pk.overall}`, overall: pk.overall, label: pickLabel(state, pk.overall), player, position: positions.join("/"), team: pk.teamIndex,
      mine: state.config.userTeams.includes(pk.teamIndex), rank, value: rank == null ? null : pk.overall - rank, dollars: fmtDollars(dollars?.get(player.id)),
    });
  }
  return { lines, picks };
}
