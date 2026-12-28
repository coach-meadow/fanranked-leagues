/**
 * The commissioner sets who owns each draft pick: on the Draft Picks grid with Commissioner
 * Mode on, a pick opens the list of teams, the grid shows it in its new row right away, and Save writes every change
 * together. Pure: the changes being made, the grid with them in place, and every sentence. The write is
 * server/hosted/pickOwners.ts.
 */
import { ordinal } from "./ordinal";
import type { PickCell, SeasonBoard } from "./pickBoard";

/** One pick changing hands. A pick is its season, round and the team it started with; `from` is the owner the commissioner saw. */
export interface PickOwnerChange { season: number; round: number; original: string; from: string; to: string }
export type PickKey = Pick<PickOwnerChange, "season" | "round" | "original">;

/** The most changes one save carries: every pick of a 30-team league's five-round draft for five seasons. */
export const MAX_PICK_OWNER_CHANGES = 750;

export const pickKeyOf = (p: PickKey): string => `${p.season}|${p.round}|${p.original}`;
const samePick = (a: PickKey, b: PickKey) => a.season === b.season && a.round === b.round && a.original === b.original;

/** The changes with this pick given to `to`; back to the team that has it now drops the change. */
export function withPickOwner(changes: readonly PickOwnerChange[], pick: PickKey & { owner: string }, to: string): PickOwnerChange[] {
  const had = changes.find((c) => samePick(c, pick));
  const from = had?.from ?? pick.owner;
  if (to === from) return changes.filter((c) => !samePick(c, pick));
  const next = { season: pick.season, round: pick.round, original: pick.original, from, to };
  return had ? changes.map((c) => (samePick(c, pick) ? next : c)) : [...changes, next];
}

/** The changes without this pick's. */
export const withoutPick = (changes: readonly PickOwnerChange[], pick: PickKey): PickOwnerChange[] => changes.filter((c) => !samePick(c, pick));

/** A season's board as it will stand once the changes are saved. */
export function boardWithOwners(board: SeasonBoard, changes: readonly PickOwnerChange[]): SeasonBoard {
  const mine = changes.filter((c) => c.season === board.season);
  if (!mine.length) return board;
  return { ...board, cells: board.cells.map((c) => {
    const to = mine.find((x) => x.round === c.round && x.original === c.originalId)?.to;
    return to == null ? c : { ...c, ownerId: to, traded: to !== c.originalId };
  }) };
}

/** Whether the commissioner may give this pick to another team: not once a draft has used it. */
export const pickOwnerOpen = (c: Pick<PickCell, "used">): boolean => !c.used;

/** The teams in the picker: the one the pick started with, then the rest by name. */
export function ownerChoices<T extends { id: string; name: string }>(teams: readonly T[], originalId: string): T[] {
  return [...teams].sort((a, b) => Number(b.id === originalId) - Number(a.id === originalId) || a.name.localeCompare(b.name));
}

/** The changes a request carries, or why it can't be saved. A pick named twice, or given to the team that has it, is refused. */
export function parsePickOwnerChanges(v: unknown): PickOwnerChange[] | { error: string } {
  if (!Array.isArray(v) || !v.length) return { error: "Choose a pick to change first." };
  if (v.length > MAX_PICK_OWNER_CHANGES) return { error: `Save ${MAX_PICK_OWNER_CHANGES} picks or fewer at a time.` };
  const out: PickOwnerChange[] = [];
  const seen = new Set<string>();
  for (const x of v as Record<string, unknown>[]) {
    const c = { season: Number(x?.season), round: Number(x?.round), original: String(x?.original ?? ""), from: String(x?.from ?? ""), to: String(x?.to ?? "") };
    if (!Number.isInteger(c.season) || !Number.isInteger(c.round) || !c.original || !c.from || !c.to || c.from === c.to || seen.has(pickKeyOf(c))) return { error: "Those pick changes could not be read. Reload the page and try again." };
    seen.add(pickKeyOf(c));
    out.push(c);
  }
  return out;
}

// ── Words ────────────────────────────────────────────────────────────────────

export const PICK_OWNER_HEAD = "Who Owns This Pick";
export const ORIGINAL_OWNER = "Original Owner";
export const PICK_CHANGES_HEAD = "Changes";
/** "2027 1st": the pick in the Changes list. */
export const pickRoundText = (p: Pick<PickKey, "season" | "round">): string => `${p.season} ${ordinal(p.round)}`;
/** "2027 1st Round, 1.01": the sheet's title. */
export const pickSheetTitle = (p: Pick<PickKey, "season" | "round">, label: string): string => `${pickRoundText(p)} Round, ${label}`;
export const picksChangedText = (n: number): string => `${n} ${n === 1 ? "Pick" : "Picks"} Changed`;
export const picksSavedText = (n: number): string => `${n} ${n === 1 ? "pick" : "picks"} saved and posted to League Activity`;

/** One change in the league's activity and the commissioner log: "2027 1st (Mud Hens) from Mud Hens to Aces". The pick is
 *  named by the team it started with, since its number moves until the order is set. */
export const pickOwnerLine = (c: PickOwnerChange, team: (id: string) => string): string => `${pickRoundText(c)} (${team(c.original)}) from ${team(c.from)} to ${team(c.to)}`;

const LINE_MAX = 480;
/** The whole save in one line, short enough for a league chat line: what does not fit is counted. */
export function pickOwnersText(lines: readonly string[], max = LINE_MAX): string {
  const head = `The commissioner set who owns ${lines.length} draft ${lines.length === 1 ? "pick" : "picks"}`;
  let text = "", shown = 0;
  for (const l of lines) {
    const next = text ? `${text}; ${l}` : l;
    if (head.length + next.length + 20 > max) break;
    text = next; shown++;
  }
  const rest = lines.length - shown;
  return shown ? `${head}: ${text}${rest ? `; and ${rest} more` : ""}` : head;
}
