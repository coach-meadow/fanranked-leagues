/**
 * The live room's player card (draft room overhaul roadmap #13; room/RoomPlayerCard.tsx) as text: the line under his
 * name, where he stands in this draft, his line in the room's stats under the league's scoring, and which of Draft and
 * Queue the card offers. Pure. Every value comes from its owner: the stat columns and values from the stats table
 * (statsTable.ts, the same cells as his row), the age and prospect details from dynastyView, the team names from the
 * draft's bots module, the pick label from tiers; this module only picks and words them.
 */
import { teamName } from "@shared/mockDraft/bots";
import { ownerOf } from "@shared/mockDraft/engine";
import { pickLabel } from "@shared/mockDraft/tiers";
import { positionsOf, type DraftState, type PoolPlayer } from "@shared/mockDraft/types";
import { dynastyMeta } from "@/lib/mockDraft/dynastyView";
import { lastName } from "@/lib/mockDraft/oddsView";
import { columnsFor, fmtStatCell, passesKind, rowSide, statValue, type LedgerBook, type RoomStatColumns, type StatSide } from "@shared/mockDraft/statsTable";

/** The line under the name: "SS, 2B" and "Age 26.4" (a prospect's level, ETA and First-Year after it). Each part is
 *  empty when the pool does not say. */
export function cardMeta(p: Pick<PoolPlayer, "position" | "positions" | "age" | "eta" | "level" | "fypd" | "prospect">): { positions: string; details: string } {
  return { positions: positionsOf(p).filter(Boolean).join(", "), details: dynastyMeta(p) };
}

/** Where he stands in this draft. `team` is the team that took (or keeps) him, "You" for yours; `pick` the round and
 *  slot ("3.04"). */
export type CardStatus =
  | { kind: "available"; rank: number | null }
  | { kind: "drafted" | "kept"; team: string; mine: boolean; pick: string }
  | { kind: "gone" };

export function cardStatus(state: DraftState, p: Pick<PoolPlayer, "id" | "adp">): CardStatus {
  const pk = state.picks.find((x) => x.playerId === p.id);
  if (pk) {
    const kind = state.keepers?.[pk.overall] === p.id ? "kept" : "drafted";
    return { kind, team: teamName(state, pk.teamIndex), mine: state.config.userTeams.includes(pk.teamIndex), pick: pickLabel(state, pk.overall) };
  }
  // A keeper the draft has not reached yet sits in his slot from the start (the board shows him there too).
  const kept = Object.entries(state.keepers ?? {}).find(([, id]) => id === p.id);
  if (kept) {
    const overall = Number(kept[0]);
    const owner = ownerOf(state, overall);
    return { kind: "kept", team: teamName(state, owner), mine: state.config.userTeams.includes(owner), pick: pickLabel(state, overall) };
  }
  if (state.available.includes(p.id)) return { kind: "available", rank: p.adp ?? null };
  return { kind: "gone" };
}

/** The status line as label and value pairs: "Rank 12", "Status Available"; "Drafted By Barrel Kings, 3.04". */
export function statusFacts(s: CardStatus): { label: string; value: string }[] {
  if (s.kind === "available") return [...(s.rank != null ? [{ label: "Rank", value: String(s.rank) }] : []), { label: "Status", value: "Available" }];
  if (s.kind === "gone") return [{ label: "Status", value: "Off the board" }];
  return [{ label: s.kind === "kept" ? "Kept By" : "Drafted By", value: `${s.team}, ${s.pick}` }];
}

export interface CardStatTile { key: string; label: string; value: string }
export interface CardStatSide { side: StatSide; title: "Hitting" | "Pitching"; tiles: CardStatTile[] }

/**
 * His line in the room's stats, one tile per league column (the stats table's own columns and values, so the card
 * reads what his row reads): his own side first (a pitcher's pitching, everyone else's hitting), then the other side
 * when his positions play it and the book has that line too (a two-way record). Sides the book has no line for are
 * left out, so an empty list means the source has nothing for him.
 */
export function cardStatSides(cols: RoomStatColumns, book: LedgerBook, p: Pick<PoolPlayer, "id" | "position" | "positions">): CardStatSide[] {
  const lines = book.get(p.id);
  if (!lines) return [];
  const own = rowSide(p, "all");
  const sides: StatSide[] = own === "hitting" ? ["hitting", "pitching"] : ["pitching", "hitting"];
  const out: CardStatSide[] = [];
  for (const side of sides) {
    const line = side === "hitting" ? lines.hitter : lines.pitcher;
    if (!line) continue;
    if (side !== own && !passesKind(p, side === "hitting" ? "hitters" : "pitchers")) continue;
    out.push({
      side,
      title: side === "hitting" ? "Hitting" : "Pitching",
      tiles: columnsFor(cols, side).map((c) => ({ key: c.key, label: c.label, value: fmtStatCell(c, statValue(c, line)) })),
    });
  }
  return out;
}

/** Which of the card's two draft actions show. Draft: on your clock (or a commissioner's pick for the team on it) while
 *  he is still on the board. Queue: the viewer has a team, the draft is still going and he is still on the board. */
export function cardButtons(x: { available: boolean; canDraft: boolean; canQueue: boolean }): { draft: boolean; queue: boolean } {
  return { draft: x.available && x.canDraft, queue: x.available && x.canQueue };
}

/** The Draft button: "Draft Witt Jr." ("Draft Witt Jr. for Barrel Kings" on a commissioner's pick). */
export function draftButtonText(name: string, forTeam: string | null): string {
  return `Draft ${lastName(name)}${forTeam ? ` for ${forTeam}` : ""}`;
}

/** The card's table: one row per source of the room's stats that has him, under the league's columns; one block per side
 *  he plays (a two-way record has two). */
export interface CardNumbers {
  side: StatSide; title: string; heads: string[];
  /** Each head's stat key, in the heads' order: the table keys its heads by these, since two stats can share a short name (CS_B and CS_C both read "CS"). */
  keys: string[];
  rows: { label: string; cells: string[] }[];
}

/** "2027 Projections" reads "2027 Proj" in the table's narrow first column, "Last 3 Years" "Last 3 Yrs". */
const shortSource = (label: string): string => label.replace("Projections", "Proj").replace("Years", "Yrs");

export function cardNumbers(cols: RoomStatColumns, sources: readonly { label: string; book: LedgerBook }[], p: Pick<PoolPlayer, "id" | "position" | "positions">): CardNumbers[] {
  const out: CardNumbers[] = [];
  for (const { label, book } of sources) {
    for (const s of cardStatSides(cols, book, p)) {
      let block = out.find((b) => b.side === s.side);
      if (!block) { block = { side: s.side, title: s.title, heads: s.tiles.map((t) => t.label), keys: s.tiles.map((t) => t.key), rows: [] }; out.push(block); }
      block.rows.push({ label: shortSource(label), cells: s.tiles.map((t) => t.value) });
    }
  }
  return out;
}
