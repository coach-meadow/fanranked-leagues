/**
 * The draft room's pool rows (GET /api/hosted/drafts/:id/pool), pure. Each row's `rank` is the player's place on the
 * draft's whole board: it never renumbers as players are drafted, so the room's overall rank and tier
 * bands hold still from pick to pick. Drafted players keep their rank too (`pickedRanks`), for Show Drafted and the
 * board. Season leagues also get each player's age, to the tenth, for the dynasty filters, drafted players' included
 * (`pickedAges`): the room lists a pick it has not revealed yet as available, and Show Drafted lists every pick. A
 * full-season league's main draft also gets the market's ADP (`adp`, to the tenth; adpService marketAdpForDraft) for
 * the room's ADP column and, in a keeper or redraft league, Best Value, on the players the market lists; `rank` stays
 * the board's. Drafted players keep their ADP too (`pickedAdp`, only where the draft reads ADP), so Show Drafted's rows
 * still show it.
 *
 * Lean rows: the room refetches the pool after every pick and the Playoff Draft pool runs past 3,000
 * players, so a flag or column is sent only when it says something; a missing onIl, prospect, extra or age reads as
 * false or none. `club` rides the same way: only on a college, high school or overseas player, whose team
 * pill says where he plays (clubLabel) in place of "FA".
 */
import { clubLabel } from "@shared/baseball/playerLevels";
import type { DraftPoolTag } from "./draftPoolTags";

export interface PoolPlayerInfo { name?: string | null; team?: string | null; positions?: string[] | null; age?: number | null; level?: string | null; affiliation?: string | null }
export type PoolRow = { id: string; rank: number; name: string; team: string | null; positions: string[] } & Record<string, unknown>;

export function draftPoolRows(
  board: readonly string[],
  taken: ReadonlySet<string>,
  info: ReadonlyMap<string, PoolPlayerInfo>,
  tags: ReadonlyMap<string, DraftPoolTag>,
  extra: ReadonlyMap<string, unknown>,
  opts: { withAge: boolean; adp?: ReadonlyMap<string, number> | null },
): { rows: PoolRow[]; pickedRanks: Record<string, number>; pickedAges: Record<string, number>; pickedAdp: Record<string, number> } {
  const rows: PoolRow[] = [];
  const pickedRanks: Record<string, number> = {};
  const pickedAges: Record<string, number> = {};
  const pickedAdp: Record<string, number> = {};
  const adpOf = (id: string) => { const adp = opts.adp?.get(id); return adp != null && Number.isFinite(adp) ? Math.round(adp * 10) / 10 : null; };
  // A player on file with no birth date has age 0.
  const ageOf = (p: PoolPlayerInfo | undefined) => {
    const age = Number(p?.age);
    return opts.withAge && age > 0 && Number.isFinite(age) ? Math.round(age * 10) / 10 : null;
  };
  board.forEach((id, i) => {
    const rank = i + 1;
    const p = info.get(id);
    const age = ageOf(p);
    if (taken.has(id)) {
      pickedRanks[id] = rank;
      if (age != null) pickedAges[id] = age;
      const adp = adpOf(id);
      if (adp != null) pickedAdp[id] = adp;
      return;
    }
    const t = tags.get(id);
    const row: PoolRow = { id, rank, name: p?.name ?? id, team: p?.team ?? null, positions: p?.positions ?? [] };
    const club = p ? clubLabel(p) : null;
    if (club) row.club = club;
    if (t?.onIl) row.onIl = true;
    if (t?.prospect) row.prospect = true;
    const x = extra.get(id);
    if (x) row.extra = x;
    if (age != null) row.age = age;
    const adp = adpOf(id);
    if (adp != null) row.adp = adp;
    rows.push(row);
  });
  return { rows, pickedRanks, pickedAges, pickedAdp };
}
