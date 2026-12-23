/**
 * The Picks card's lines (PickFeed), as plain data. Pure.
 *
 * End of the Draft: a keeper seated in his slot before the draft is
 * not a pick anyone made, so the card does not list him as one. Two or more keepers in a row on the board (a keeper
 * league's last rounds) fold into one line, "Rounds 26 to 28 · Kept · 36 keepers, 3 a team. Placed before the draft.",
 * where the card used to list every one of them, newest first, above the draft's last real pick. A keeper alone keeps
 * his own line with its Keeper tag. A forfeited pick (a keeper round the team does not hold) is not a keeper.
 */
import { isSeatedKeeper } from "@/lib/mockDraft/reveal";
import { leagueTeamName } from "@shared/mockDraft/bots";
import type { DraftPick, DraftState } from "@shared/mockDraft/types";

export type PickFeedLine =
  | { kind: "pick"; key: string; pick: DraftPick }
  | { kind: "kept"; key: string; label: string; note: string };

/** A keeper seated in his slot before the draft (not a forfeited pick, not a pick someone made). */
export function isKeptPick(state: DraftState, pick: DraftPick): boolean {
  return isSeatedKeeper(state, pick) && !pick.playerId.startsWith("forfeit:");
}

/** The seat's own name, the viewer's too (the feed's "You" reads oddly in "3 keepers, You"). */
const seatName = (state: DraftState, t: number) => leagueTeamName(state.config, t) ?? state.profiles[t]?.name ?? `Team ${t + 1}`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function keptLine(state: DraftState, run: readonly DraftPick[]): PickFeedLine {
  const first = run[0].round;
  const last = run[run.length - 1].round;
  const label = first === last ? `Round ${first}` : `Rounds ${first} to ${last}`;
  const perTeam = new Map<number, number>();
  for (const pk of run) perTeam.set(pk.teamIndex, (perTeam.get(pk.teamIndex) ?? 0) + 1);
  const counts = Array.from(perTeam.values());
  const who = perTeam.size === 1
    ? `, ${seatName(state, run[0].teamIndex)}`
    : counts.every((c) => c === counts[0]) ? `, ${counts[0]} a team` : ` from ${plural(perTeam.size, "team")}`;
  return { kind: "kept", key: `kept-${run[0].overall}`, label, note: `${plural(run.length, "keeper")}${who}. Placed before the draft.` };
}

/** The card's lines, newest first, at most `limit` of them. */
export function pickFeedLines(state: DraftState, limit: number): PickFeedLine[] {
  const lines: PickFeedLine[] = [];
  let run: DraftPick[] = [];
  const flush = () => {
    if (run.length === 1) lines.push({ kind: "pick", key: String(run[0].overall), pick: run[0] });
    else if (run.length > 1) lines.push(keptLine(state, run));
    run = [];
  };
  for (const pk of state.picks) {
    if (isKeptPick(state, pk)) { run.push(pk); continue; }
    flush();
    lines.push({ kind: "pick", key: String(pk.overall), pick: pk });
  }
  flush();
  return lines.slice(-limit).reverse();
}
