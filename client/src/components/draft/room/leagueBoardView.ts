/**
 * The league draft room's Draft Board as
 * plain data: the team heads, then every pick by round and by the column of the team whose slot it is. Pure;
 * LeagueDraftBoard.tsx draws it.
 *
 * A pick sits in its slot's column and belongs to whoever holds it now (ownerOf: traded picks). An open pick you hold
 * reads "Your Pick" ("Via Barrel Kings" when it came in a trade); one another team holds reads "Traded to Big Sticks".
 * A keeper the draft has not reached shows in his slot from the start, as on every board.
 */
import { replaceEqualDeep } from "@tanstack/react-query";
import { TWO_WAY_NAME_MARKERS } from "@shared/baseball/twoWayPlayers";
import { boardPosition, comingUp, viaLine, type Board as TvBoard } from "@shared/hosted/draftTvBoard";
import { slotRank } from "@shared/hosted/rosterSlots";
import { leagueTeamName, teamName } from "@shared/mockDraft/bots";
import { currentOverall, ownerOf, teamRoster } from "@shared/mockDraft/engine";
import { baseballLineup, rosterEligibility } from "@shared/mockDraft/roster";
import { teamOnClock } from "@shared/mockDraft/order";
import { pickLabel } from "@shared/mockDraft/tiers";
import { oddsPct } from "@shared/mockDraft/oddsView";
import type { DraftState, PoolPlayer, SlotCounts } from "@shared/mockDraft/types";
import type { TextMeasure } from "@/lib/textWidth";

/** Cell Color: Plain, Position (board B, the default) or each player's club colors. */
export type BoardColor = "plain" | "position" | "club";
export const BOARD_COLORS: readonly { key: BoardColor; label: string }[] = [
  { key: "plain", label: "Plain" },
  { key: "position", label: "Position" },
  { key: "club", label: "Club Colors" },
];
export const DEFAULT_BOARD_COLOR: BoardColor = "position";

/** Highlight: "all", "mine", or one team ("t3"). */
export type BoardHighlight = "all" | "mine" | `t${number}`;

export interface BoardPlayer {
  id: string;
  /** "Bobby" over "Witt Jr." (boardName). */
  first: string;
  last: string;
  pos: string;
  /** His club ("KC"); null for a free agent. */
  team: string | null;
  /** A keeper seeded into the slot. */
  keeper: boolean;
  /** Keeper and Dynasty Values, Phase 3: what a keeper the draft seated past a traded or shared round adds
   *  to his cell ("Moved Up"), from the room's keeper read; absent for every other cell.
   */
  moved?: string;
}

/** made: a player in the slot; passed: a pick passed over; clock: on the clock; next: the pick after it; open: later;
 *  seat: Roster View's empty seat. */
export type BoardCellKind = "made" | "passed" | "clock" | "next" | "open" | "seat";

export interface BoardCell {
  overall: number;
  /** "3.04" */
  pick: string;
  /** The team that holds the pick now. */
  owner: number;
  mine: boolean;
  kind: BoardCellKind;
  player: BoardPlayer | null;
  /** An open pick's trade line: "Via Barrel Kings" (yours, from that team) or "Traded to Big Sticks". On the TV board
   *  (tvBoardView) a made pick from a traded slot also has one: "Big Sticks via Barrel Kings". */
  note: string | null;
  /** The cell's hover text. */
  title: string | null;
  /** An open pick's holder color (the league's team color), for its soft wash as on the Draft Picks board. */
  tint?: string | null;
  /** An open pick another team holds by trade: that team and its manager, named on the cell. */
  holder?: { name: string; manager: string | null } | null;
}

export interface BoardHead { team: number; name: string; mine: boolean }

export interface BoardView {
  heads: BoardHead[];
  rounds: { round: number; cells: BoardCell[] }[];
}

/** The narrowest a team column gets (px), on a phone and on a desktop. */
export const BOARD_MIN_COL_PX = { phone: 104, desktop: 112 } as const;
/** A chip's side padding (8px each side) and the 3px of space around it, plus a hair of room (soft chips, Nov 29 2026). */
const CELL_SIDES_PX = 24;
/** The team pill's face (10px mono, 4px padding a side): about 0.62em a character. */
const pillPx = (team: string) => team.length * 10 * 0.62 + 8;

/**
 * One width for every team column: wide enough
 * for the longest line any cell holds on one line (names never truncate), the last name in 13px bold, the first
 * name and the position line in 11px, and the clock's words. Team names in the heads wrap, so they never widen it.
 */
export function boardColumnPx(view: BoardView, measure: TextMeasure, opts: { phone: boolean; color: BoardColor; nowLabel: string }): number {
  let w = Math.max(measure(opts.nowLabel, "700", 13), measure("Your Pick", "700", 13));
  for (const r of view.rounds) {
    for (const c of r.cells) {
      const p = c.player;
      // Every cell's pick line: "1.03 (3)", a keeper's "3.01 (9) · Kept · Moved Up".
      w = Math.max(w, measure(pickLine(c.pick, p, c.overall), "600", 10.5));
      if (!p) continue;
      w = Math.max(w, measure(p.last, "700", 13));
      let meta = measure(p.pos, "600", 11);
      if (p.team) meta += 4 + (opts.color === "club" ? measure(`· ${p.team}`, "400", 11) : pillPx(p.team));
      w = Math.max(w, meta);
    }
  }
  return Math.max(opts.phone ? BOARD_MIN_COL_PX.phone : BOARD_MIN_COL_PX.desktop, Math.ceil(w + CELL_SIDES_PX));
}

/** The room's board strip (room/BoardStrip.tsx): a team column's least width (a board whose names need more gets
 *  more, stripLeastColPx), and the round column beside the teams. */
export const STRIP_COL_PX = 118;
export const STRIP_RD_PX = 30;
/** A phone strip's team column: wide enough for "K. McGonigle" in 12px bold with room to spare, about three and a half
 *  teams across a phone. A longer name
 *  wraps inside its chip there.
 */
export const STRIP_PHONE_COL_PX = 112;
/** A desktop strip chip's sides: the cell's 2px of space a side, the chip's 8px of padding a side, and a hair. */
const STRIP_CHIP_SIDES_PX = 22;
/** The chip's bottom line: 4px between its parts (gap-1); the club's tag is pillPx wide, and the tag draws about 3px
 *  wider than that estimate in the strip (measured in Chrome, Dec 1 2026), so the line keeps 4px more. */
const STRIP_LINE_GAP_PX = 4;
const STRIP_LINE_HAIR_PX = 4;

/**
 * The desktop strip's least team column: STRIP_COL_PX, or wider when a name on the board needs it, so a player's name
 * stays on one line inside his chip and is never cut ("Encarnacion-Strand"), as the Draft Board sizes its columns
 * (boardColumnPx). The last name in 12.5px bold, the first name in 10px, and the clock chip's words. Pure.
 */
export function stripLeastColPx(view: BoardView, measure: TextMeasure, nowLabel: string): number {
  let w = Math.max(measure(nowLabel, "700", 12.5), measure("Your Pick", "700", 12.5));
  for (const r of view.rounds) {
    for (const c of r.cells) {
      // The bottom line, too: the position, the club's tag and
      // "13.01 (145)" on one line, so a late round's three-digit pick never drops under them and makes its round taller.
      // A keeper's "· Kept" may still drop under (the chip allows it), so it does not widen every column.
      const label = measure(pickLine(c.pick, null, c.overall), "600", 10.5);
      w = Math.max(w, c.player
        ? measure(c.player.pos, "600", 10.5) + STRIP_LINE_GAP_PX + (c.player.team ? pillPx(c.player.team) + STRIP_LINE_GAP_PX : 0) + label + STRIP_LINE_HAIR_PX
        : label);
      if (c.player) w = Math.max(w, measure(c.player.last, "700", 12.5), measure(c.player.first, "400", 10));
    }
  }
  return Math.max(STRIP_COL_PX, Math.ceil(w + STRIP_CHIP_SIDES_PX));
}

/**
 * How wide each team column of the board strip draws so whole columns tile it: as many as fit at the least width
 * (`least`, STRIP_COL_PX unless the board's names need more) share the strip's width evenly, so however far it is
 * scrolled sideways no team shows as a sliver. A strip not measured yet (0) keeps the least width. Pure.
 */
export function stripColumnPx(stripPx: number, teams: number, least: number = STRIP_COL_PX): number {
  if (stripPx <= STRIP_RD_PX || teams < 1) return least;
  const across = Math.max(1, Math.min(teams, Math.floor((stripPx - STRIP_RD_PX) / least)));
  return (stripPx - STRIP_RD_PX) / across;
}

/**
 * Which rounds the board strip shows (three, or every round of a shorter draft), by index: the desktop's end on the
 * round on the clock, the phone's have it in the middle with the round to come under it, and a finished draft (no
 * clock, -1) rests on its last rounds. Near either end of the draft the window stops at the edge. Pure.
 */
export function stripRounds(rounds: number, clockIndex: number, phone: boolean): { first: number; count: number } {
  const count = Math.min(3, Math.max(0, rounds));
  const last = rounds - count;
  const want = clockIndex < 0 ? last : clockIndex - (phone ? 1 : 2);
  return { first: Math.max(0, Math.min(last, want)), count };
}

/** One round as the board strip draws it: its cells, and the open picks in it the viewer can offer. */
export interface StripRound { round: number; cells: BoardCell[]; trades: number[] }

/** The strip's rounds. A round nothing changed in is the same object as in `drawn` (the rounds on screen), so its
 *  memoized row holds still. Pure. */
export function stripRoundsOf(drawn: StripRound[], view: BoardView, canTrade: ((overall: number) => boolean) | null): StripRound[] {
  return replaceEqualDeep(drawn, view.rounds.map((r): StripRound => ({
    ...r,
    trades: canTrade ? r.cells.filter((c) => c.kind !== "made" && c.kind !== "passed" && canTrade(c.overall)).map((c) => c.overall) : [],
  })));
}

/** Fit to Screen never shrinks a chip's type past this share of its size (a 13px name stays over 10px). */
export const BOARD_FIT_FLOOR = 0.8;

/**
 * Fit to Screen's shrink for the room's chips: the share of its own size each chip draws at so every team column fits
 * the card (`cardPx` wide, `rdPx` of it the round column), between BOARD_FIT_FLOOR and 1. A card wide enough for the
 * columns as they are, or one not measured yet, is 1. Pure.
 */
export function boardFitScale(cardPx: number, rdPx: number, teams: number, colPx: number): number {
  if (cardPx <= 0 || teams <= 0 || colPx <= 0) return 1;
  const fits = (cardPx - rdPx) / (teams * colPx);
  return Math.max(BOARD_FIT_FLOOR, Math.min(1, Math.floor(fits * 100) / 100));
}

/** A cell's pick line: the pick, with the overall pick in parentheses when given ("1.03 (3)", the room's
 *  chips), then "Kept" for a keeper and what moved him ("3.01 (9) · Kept · Moved Up"). Roster View's empty seat has no
 *  pick (and a stand-in negative overall for its key), so its line stays blank.
 */
export function pickLine(pick: string, p: Pick<BoardPlayer, "keeper" | "moved"> | null | undefined, overall?: number): string {
  const head = overall == null || !pick || overall < 1 ? pick : `${pick} (${overall})`;
  return [head, p?.keeper ? "Kept" : null, p?.keeper ? p.moved ?? null : null].filter(Boolean).join(" · ");
}

/** A board cell's two name lines: "Bobby" over "Witt Jr.", "Elly" over "De La Cruz". A two-way record's side marker
 *  drops ("Shohei Ohtani DH" is "Ohtani"; the position line says DH). One word is all last name. */
export function boardName(name: string): { first: string; last: string } {
  const parts = name.trim().split(/\s+/);
  while (parts.length > 2 && TWO_WAY_NAME_MARKERS.has(parts[parts.length - 1])) parts.pop();
  if (parts.length < 2) return { first: "", last: parts.join(" ") };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

/** A team's name on the board: the league's own, else the room's ("Bot 3"). */
function nameOf(state: DraftState, team: number): string {
  return leagueTeamName(state.config, team) ?? teamName(state, team);
}

/** An open traded pick's line: "Via Barrel Kings" when it came to you from that team, else "Traded to Big Sticks". */
const tradeNote = (mine: boolean, from: string, to: string): string => (mine ? `Via ${from}` : `Traded to ${to}`);

/** `moves`: the overall picks whose keeper moved past a traded or shared round, and what their cells say. */
/** The Mock Draft Machine's plan on the board: the player it would take at each of your picks, and the odds he is there. */
export type BoardTargets = readonly { overall: number; playerId: string; odds: number }[];

/** An open pick of yours with a target says so on its small line: "Target Witt Jr. 62%" (no odds when he is sure). */
function targetNote(t: { playerId: string; odds: number } | undefined, byId: ReadonlyMap<string, PoolPlayer>): string | null {
  const p = t ? byId.get(t.playerId) : undefined;
  if (!t || !p) return null;
  return `Target ${boardName(p.name).last}${t.odds < 1 ? ` ${oddsPct(t.odds)}%` : ""}`;
}

export function leagueBoardView(state: DraftState, moves?: { picks: ReadonlySet<number>; label: string } | null, targets?: BoardTargets | null): BoardView {
  const { teams, rounds, order, userTeams } = state.config;
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const byOverall = new Map(state.picks.map((pk) => [pk.overall, pk]));
  const targetAt = new Map((targets ?? []).map((t) => [t.overall, t]));
  const now = state.complete ? -1 : currentOverall(state);
  let next = -1;
  if (now > 0) {
    for (let o = now + 1; o <= teams * rounds; o++) {
      if (!byOverall.has(o) && !state.keepers?.[o]) { next = o; break; }
    }
  }

  const heads = Array.from({ length: teams }, (_, t) => {
    const mine = userTeams.includes(t);
    const own = leagueTeamName(state.config, t);
    return { team: t, mine, name: mine ? (own ? `${own} (You)` : "You") : nameOf(state, t) };
  });

  const out: BoardView["rounds"] = [];
  for (let round = 1; round <= rounds; round++) {
    const cells: BoardCell[] = [];
    for (let column = 0; column < teams; column++) {
      // The overall pick in this round that is this column's slot.
      let overall = -1;
      for (let s = 1; s <= teams; s++) {
        const o = (round - 1) * teams + s;
        if (teamOnClock(o, teams, order) === column) { overall = o; break; }
      }
      // The pick on the clock is open, even a skipped one on its last clock, whose place the board's list holds.
      const pk = overall === now ? undefined : byOverall.get(overall);
      const keeperId = !pk ? state.keepers?.[overall] : undefined;
      const playerId = pk?.playerId ?? keeperId;
      const p = playerId ? byId.get(playerId) : undefined;
      const owner = ownerOf(state, overall);
      const mine = userTeams.includes(owner);
      const traded = owner !== column;
      const kind: BoardCellKind = p ? "made" : pk ? "passed" : overall === now ? "clock" : overall === next ? "next" : "open";
      // A keeper stays marked once the draft reaches his slot (a finished Live Draft board applies kept slots as picks).
      const keeper = !!playerId && state.keepers?.[overall] === playerId;
      const player = p ? { id: p.id, ...boardName(p.name), pos: p.position, team: p.team || null, keeper, ...(keeper && moves?.picks.has(overall) ? { moved: moves.label } : {}) } : null;
      const note = kind === "made" ? null : traded ? tradeNote(mine, nameOf(state, column), nameOf(state, owner)) : mine ? targetNote(targetAt.get(overall), byId) : null;
      const title = p
        ? [p.team ? `${p.name} · ${p.team}` : p.name, traded ? `picked by ${nameOf(state, owner)} (via ${nameOf(state, column)})` : null].filter(Boolean).join(" · ")
        : traded ? `${pickLabel(state, overall)} now belongs to ${nameOf(state, owner)} (via ${nameOf(state, column)})` : null;
      const tint = kind === "open" && !mine ? state.config.teamColors?.[owner] ?? null : null;
      // A league room (one that sends its managers) names the holder on every pick not yet made, yours too.
      const managers = state.config.teamManagers;
      const holder = managers && (kind === "open" || kind === "next") ? { name: nameOf(state, owner), manager: managers[owner] ?? null } : null;
      cells.push({ overall, pick: pickLabel(state, overall), owner, mine, kind, player, note, title, ...(tint ? { tint } : {}), ...(holder ? { holder } : {}) });
    }
    out.push({ round, cells });
  }
  return { heads, rounds: out };
}

/**
 * A finished draft's board (League History's Drafts): only the rounds that hold a pick, since a keeper league's import
 * can start at round 8, and a pick nobody made is an empty cell, never "Your Pick".
 */
export function finishedBoardView(view: BoardView): BoardView {
  return {
    ...view,
    rounds: view.rounds.filter((r) => r.cells.some((c) => c.player)).map((r) => ({ ...r, cells: r.cells.map((c) => (c.player ? c : { ...c, mine: false })) })),
  };
}

/** Round View, or Roster View (Option B): each team's lineup, seat by seat. */
export type BoardLayout = "round" | "roster";
export const BOARD_LAYOUTS: readonly { key: BoardLayout; label: string }[] = [{ key: "round", label: "Round View" }, { key: "roster", label: "Roster View" }];

export interface RosterRow { key: string; slot: string; cells: BoardCell[] }

/**
 * Roster View's seat order: a hosted roster's display order (shared/hosted/rosterSlots.ts slotRank: C, 1B, 2B, 3B, SS,
 * CI, MI, OF, UTIL, the pitchers, then bench and reserves), with P between SP and RP. A slot it does not know trails, in the league's own order. The league's slot
 * counts come back from the database with their keys sorted by length (C, P, 1B ... SS, UTIL), so their own order is
 * no lineup order.
 */
function seatRank(slot: string): number {
  return slot === "P" ? (slotRank("SP") + slotRank("RP")) / 2 : slotRank(slot);
}

/**
 * Roster View as rows: one per seat in the league's lineup, a cell per team. Each team's players seat by the roster owner
 * (shared/mockDraft/roster.ts baseballLineup), so a cell here is the seat he would hold today; his pick number stays on
 * his cell. An open seat is an empty cell, green-barred on your team as on the round board.
 */
export function leagueRosterView(state: DraftState): RosterRow[] {
  const { teams, userTeams, slots } = state.config;
  const seatsOf = Array.from({ length: teams }, (_, t) => {
    const players = teamRoster(state, t).filter((p) => p.position !== "PICK");
    const bySlot = new Map<string, PoolPlayer[]>();
    for (const s of baseballLineup(rosterEligibility(players), slots as SlotCounts)) {
      const p = players[s.player];
      if (p) bySlot.set(s.slot, [...(bySlot.get(s.slot) ?? []), p]);
    }
    return bySlot;
  });
  // A keeper whose pick has not come up yet already holds his seat; his cell carries the pick he is kept at.
  const overallOf = new Map([...Object.entries(state.keepers ?? {}).map(([o, id]) => [id, Number(o)] as const), ...state.picks.map((pk) => [pk.playerId, pk.overall] as const)]);
  const rows: RosterRow[] = [];
  let at = 0;
  for (const [slot, count] of Object.entries(slots).sort(([a], [b]) => seatRank(a) - seatRank(b))) {
    for (let seat = 0; seat < (count ?? 0); seat++) {
      const key = `${slot}-${seat}`;
      const n = at++;
      rows.push({
        key, slot,
        cells: Array.from({ length: teams }, (_, t) => {
          const p = seatsOf[t].get(slot)?.[seat] ?? null;
          const overall = p ? overallOf.get(p.id) : undefined;
          return {
            // A cell's own number for keys and test ids; a made cell's is his real pick.
            overall: overall ?? -(n * teams + t + 1), pick: overall != null ? pickLabel(state, overall) : "", owner: t, mine: userTeams.includes(t), kind: p ? "made" as const : "seat" as const,
            player: p ? { id: p.id, ...boardName(p.name), pos: p.position, team: p.team || null, keeper: false } : null, note: null, title: p ? (p.team ? `${p.name} · ${p.team}` : p.name) : null,
          };
        }),
      });
    }
  }
  return rows;
}

/** The TV board in board B's shape: the heads, then each round's cells; null where the TV's layout has no slot. */
export interface TvBoardView {
  heads: BoardHead[];
  rounds: { round: number; cells: (BoardCell | null)[] }[];
}

/**
 * A full-season league's TV board (pages/hosted/DraftTvBoard.tsx, roadmap #7) as board B's cells, from the TV's own
 * layout (shared/hosted/draftTvBoard.ts buildBoard: the server's slot list, so snake, linear and third-round reversal
 * land where the server puts them). A TV has no viewer, so no team is yours. A made pick is its two name lines, its
 * board position (LF, CF and RF read OF) and club; one made from a traded slot notes who made it ("Big Sticks via Barrel
 * Kings", as the TV always has). The pick on the clock, the one after it ("Up Next") and an open pick traded away
 * ("Traded to Big Sticks") read as in the room.
 */
export function tvBoardView(board: TvBoard): TvBoardView {
  const column = new Map(board.teams.map((t, i) => [t.id, i]));
  const name = new Map(board.teams.map((t) => [t.id, t.name]));
  const next = comingUp(board, 1)[0]?.pickNo ?? null;
  return {
    heads: board.teams.map((t, i) => ({ team: i, name: t.name, mine: false })),
    rounds: board.rows.map((r) => ({
      round: r.round,
      cells: r.cells.map((c): BoardCell | null => {
        if (!c) return null;
        const s = c.selection;
        const kind: BoardCellKind = s ? "made" : c.state === "clock" ? "clock" : c.pickNo === next ? "next" : "open";
        const owner = name.get(c.ownerId) ?? "Another team";
        return {
          overall: c.pickNo,
          pick: c.label,
          owner: column.get(c.ownerId) ?? c.col,
          mine: false,
          kind,
          player: s ? { id: `pick-${c.pickNo}`, ...boardName(s.name), pos: boardPosition(s.positions), team: s.mlb, keeper: s.keeper } : null,
          note: !c.traded ? null : s ? viaLine(c, name) : tradeNote(false, name.get(c.originalId) ?? "a trade", owner),
          title: null,
        };
      }),
    })),
  };
}

/** The Highlight menu: Every Team, My Team (when you have one), then each other team. */
export function highlightOptions(state: DraftState): { key: BoardHighlight; label: string }[] {
  const { teams, userTeams } = state.config;
  const others = Array.from({ length: teams }, (_, t) => t).filter((t) => !userTeams.includes(t));
  return [
    { key: "all", label: "Every Team" },
    ...(userTeams.length ? [{ key: "mine" as const, label: "My Team" }] : []),
    ...others.map((t) => ({ key: `t${t}` as const, label: nameOf(state, t) })),
  ];
}

/** Whether a pick held by `owner` stays lit under the highlight (the rest fade back). */
export function litUnder(highlight: BoardHighlight, userTeams: readonly number[], owner: number): boolean {
  if (highlight === "all") return true;
  if (highlight === "mine") return userTeams.includes(owner);
  return Number(highlight.slice(1)) === owner;
}

const COLOR_KEY = "fr-room-board-color";
const FIT_KEY = "fr-room-board-fit";

/** The Cell Color this device last chose (Position until it chooses). */
export function readBoardColor(): BoardColor {
  try {
    const v = localStorage.getItem(COLOR_KEY);
    return BOARD_COLORS.some((c) => c.key === v) ? (v as BoardColor) : DEFAULT_BOARD_COLOR;
  } catch { return DEFAULT_BOARD_COLOR; }
}

export function saveBoardColor(c: BoardColor): void {
  try { localStorage.setItem(COLOR_KEY, c); } catch { /* private window: the board just opens on Position */ }
}

/** Fit to Screen, as this device last left it (off until it is turned on). */
/** The saved Fit to Screen choice, or `first` for a device that has not made one. */
export function readBoardFit(first = false): boolean {
  try { const v = localStorage.getItem(FIT_KEY); return v == null ? first : v === "1"; } catch { return first; }
}

export function saveBoardFit(on: boolean): void {
  try { localStorage.setItem(FIT_KEY, on ? "1" : "0"); } catch { /* private window: the board just opens full size */ }
}
