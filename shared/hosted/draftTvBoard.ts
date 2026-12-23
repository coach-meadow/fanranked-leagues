/**
 * TV draft board: the pure rules behind the read-only board a
 * commissioner puts on a TV during a hosted snake or linear draft. The server sends the draft as plain data
 * (server/hosted/draftTvBoard.ts); this module lays it out, so the page only displays values
 * and every rule here is unit-tested without React or a database.
 *
 * Board geometry: one column per team in round-one order, one row per round. A cell is the slot a team's ORIGINAL
 * pick sits in, read from the server's slot list (franchiseForDraftPick plus traded pick owners), so snake,
 * linear and third-round reversal all land where the server's own order puts them.
 */
import { isOfflineDraft, overallToRoundSlot } from "./draftMath";
import { pickLabel } from "./pickLabel";
import { primaryPos } from "./playerPositions";
import { isFootballKind } from "./funRules";
import type { DraftRoomSettings } from "./draftRoomSettings";
import type { RoomBooks, RoomLot } from "./auctionRoom";

// ── Wire shape (GET /api/draft-tv/:id) ───────────────────────────────────────

export interface TvTeam {
  id: string;
  name: string;
  /** The manager by name (managerNames.ts), null when the seat has none. */
  manager?: string | null;
  /** The team's color by draft position (franchiseColors), "#RRGGBB". The board draws its soft wash (franchiseSoftColors). */
  color?: string;
}
/** One overall pick: the team whose slot it is in the order, and the team that holds it now. */
export interface TvSlot { pickNo: number; originalId: string; ownerId: string }
export interface TvSelection {
  pickNo: number;
  /** The team that made the pick. */
  franchiseId: string;
  name: string;
  positions: string[];
  /** MLB club (or the parent org for a minor leaguer); null when unknown. */
  mlb: string | null;
  /** A keeper placed in the slot before the draft, not a pick made at the draft. */
  keeper: boolean;
  /** When the pick was entered, ms. */
  at: number;
  /** The roster spot the pick went to (Into a Roster Spot), when the draft names one: C, OF, BN, MiLB, ... */
  slot?: string | null;
  /** Sent from the manager's own phone in an offline draft (the TV's "Sent from <manager>'s Phone"). */
  phone?: boolean;
  /** Who made it: user (the manager), autopick, commissioner or keeper. */
  by?: string;
}

/** A team's open roster spots, for the TV's Open Roster Spots view and its Needs panel. */
export interface TvNeeds {
  franchiseId: string;
  /** Open active and bench spots in the league's order, each with how many: C 1, OF 2, BN 3. */
  open: { key: string; n: number }[];
  /** Open Minors spots (optional: they never count toward a full roster). */
  minors: number;
}
/** One available player on the TV's Best Available, best first. */
export interface TvBestRow { id: string; name: string; positions: string[]; mlb: string | null; prospect: boolean }
/** A team's keepers, kept outside the draft or placed in its slots. */
export interface TvKeepers { franchiseId: string; names: string[] }
/** A pick the draft moved past with nobody taken: the team passed there, or it was out (passed earlier) or full. */
export interface TvSkip { pickNo: number; franchiseId: string; reason: "pass" | "out" | "full"; at: number }
/** The player taken furthest after the FanRanked dynasty board would have taken him (server: draftGrades). */
export interface TvBestValue { pickNo: number; name: string; surplus: number }

export interface DraftTvBoardData {
  kind: "board";
  league: { name: string; seasonYear: number | null; kind: string | null };
  draft: {
    id: string;
    type: string;
    /** live | slow | offline */
    mode: string;
    /** scheduled | active | paused | complete */
    status: string;
    rounds: number;
    currentPickNo: number | null;
    /** ISO time the pick on the clock is due, when the draft runs a clock. */
    deadline: string | null;
    scheduledAt: string | null;
    /** Football Draft Party (D15): one device picks for every team in person. */
    party?: boolean;
    /** Football Reveal Order (D15): the order is still to be drawn, or when it was drawn (ISO). */
    orderHidden?: boolean;
    revealedAt?: string | null;
    /** A random order still waiting for its draw: the line the
     *  board shows in place of its grid, whose columns would be the seat order. Null or absent once an order is set.
     */
    orderWaiting?: string | null;
    /** When the draft started (ISO), for an offline draft's time since the last pick before any pick is in. */
    startedAt?: string | null;
    /** The draft's time zone, for the start time on the clock card. */
    timezone?: string;
    /** Draft Room Settings (shared/hosted/draftRoomSettings.ts): The Pick Is In, what the TV shows, Show Last Pick Again. */
    room?: DraftRoomSettings;
    /** Teams that passed and are out of the draft (Draft Setup's pass rule). */
    passedOut?: string[];
    /** Picks the draft moved past with no player: passes and skipped picks. */
    skipped?: TvSkip[];
    /** Until Rosters Are Full: the rounds the draft started with; rounds past them are added only if needed. Null for fixed rounds. */
    baseRounds?: number | null;
  };
  teams: TvTeam[];
  slots: TvSlot[];
  selections: TvSelection[];
  bestValue: TvBestValue | null;
  /** Open roster spots per team, where the league sets roster spots. */
  needs?: TvNeeds[];
  /** The best players still available, up to 16. */
  best?: TvBestRow[];
  /** Keepers per team, where the league has any. */
  keepers?: TvKeepers[];
  /** Server clock when the response was built, so a TV with a wrong clock still counts down right. */
  serverNow: number;
}
/** An auction run online (a clock, proxy or sealed bids): the TV shows only the auction held in the room. */
export interface DraftTvUnsupported { kind: "unsupported"; reason: "auction"; league: { name: string } }

/** A player on the auction TV: the lot's (with his rank on the draft's board) or one sold. */
export interface TvAuctionPlayer { id: string; name: string; positions: string[]; mlb: string | null; rank?: number | null }
/** One player won at the auction, or a keeper loaded at his price before it (keepers count against budgets). */
export interface TvAuctionSale { lotNo: number; franchiseId: string; player: TvAuctionPlayer; price: number; at: number; keeper: boolean }

/**
 * An auction held in the room: the lot up for bid, every
 * team's money, Max Bid and open spots, and the players sold. Laid out by shared/hosted/draftTvAuction.ts.
 */
export interface DraftTvAuctionData {
  kind: "auction";
  league: { name: string; seasonYear: number | null; kind: string | null };
  draft: { id: string; type: string; mode: string; status: string; scheduledAt: string | null; timezone?: string; room?: DraftRoomSettings };
  settings: { budget: number; minBid: number; increment: number; spots: number };
  teams: TvTeam[];
  books: Record<string, RoomBooks>;
  lot: RoomLot | null;
  lotPlayer: TvAuctionPlayer | null;
  /** Every sale and keeper, in lot order. */
  sales: TvAuctionSale[];
  serverNow: number;
}
export type DraftTvResponse = DraftTvBoardData | DraftTvAuctionData | DraftTvUnsupported;

/** A player's club on the TV: his MLB team, or the parent organization of a minor leaguer; null when unknown. */
export function tvClubOf(p: { team?: string | null; org?: string | null } | null | undefined): string | null {
  const club = String(p?.team ?? "").trim();
  return club && club !== "FA" ? club : String(p?.org ?? "").trim() || null;
}

// ── Labels and colors ────────────────────────────────────────────────────────

const DRAFT_TYPE_TITLES: Record<string, string> = {
  startup: "Startup Draft",
  rookie: "Rookie Draft",
  supplemental: "Supplemental Draft",
  reserve: "Reserve Draft",
};

/** "2027 Rookie Draft": the season and the kind of draft. A Playoff Draft league's draft is its Playoff Draft. */
export function draftTitle(type: string, seasonYear: number | null, leagueKind?: string | null): string {
  const base = isFootballKind(leagueKind) ? "Football Playoff Draft"
    : leagueKind === "playoff_draft" && type !== "supplemental" ? "Playoff Draft"
    : leagueKind === "long_ball" && type !== "supplemental" ? "Long Ball Draft"
    : DRAFT_TYPE_TITLES[type] ?? `${type.charAt(0).toUpperCase()}${type.slice(1)} Draft`;
  return seasonYear ? `${seasonYear} ${base}` : base;
}

export type PositionGroup = "c" | "if" | "of" | "sp" | "rp" | "qb" | "rb" | "wr" | "te" | "k" | "dst" | "other";

/** Football's groups are its positions (D6): QB, RB, WR, TE, K and DST each take their own fill. */
const FOOTBALL_GROUPS: Readonly<Record<string, PositionGroup>> = { QB: "qb", RB: "rb", WR: "wr", TE: "te", K: "k", DST: "dst", DEF: "dst" };

/** The position a pick reads as on the board: the primary one, with LF, CF and RF shown as OF. */
export function boardPosition(positions: string[] | null | undefined): string {
  const p = primaryPos(positions).toUpperCase();
  return p === "LF" || p === "CF" || p === "RF" ? "OF" : p;
}

export function positionGroup(positions: string[] | null | undefined): PositionGroup {
  const p = boardPosition(positions);
  if (p === "C") return "c";
  if (p === "1B" || p === "2B" || p === "3B" || p === "SS") return "if";
  if (p === "OF") return "of";
  if (p === "SP" || p === "P") return "sp";
  if (p === "RP") return "rp";
  return FOOTBALL_GROUPS[p] ?? "other";
}

/** A pick clock: 1:05:09, 4:07, 0:09. */
export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

// ── Board ────────────────────────────────────────────────────────────────────

export interface BoardCell {
  pickNo: number;
  label: string;
  round: number;
  col: number;
  originalId: string;
  ownerId: string;
  /** The slot's pick changed hands: the cell names the owner, "via" the original team. */
  traded: boolean;
  selection: TvSelection | null;
  state: "made" | "clock" | "open";
  /** The newest pick on the board. */
  last: boolean;
}
export interface BoardRow { round: number; cells: (BoardCell | null)[] }
export interface Board {
  teams: TvTeam[];
  rows: BoardRow[];
  /** Picks in, keepers included. */
  made: number;
  total: number;
  /** The pick on the clock; null once the draft is complete or every slot is filled. */
  clockPickNo: number | null;
  lastPickNo: number | null;
  complete: boolean;
  /** Overall pick -> its cell. */
  byPick: Map<number, BoardCell>;
}

/** A traded slot's line on the board: "Big Sticks via Barrel Kings", the team that holds (or made) the pick, via the
 *  team whose slot it is. */
export function viaLine(cell: Pick<BoardCell, "ownerId" | "originalId">, teamName: ReadonlyMap<string, string>): string {
  return `${teamName.get(cell.ownerId) ?? "Another team"} via ${teamName.get(cell.originalId) ?? "a trade"}`;
}

/** Picks made at the draft (keepers left out), newest first: entry time, then pick number. */
export function recentPicks(selections: TvSelection[]): TvSelection[] {
  return selections.filter((s) => !s.keeper).sort((a, b) => b.at - a.at || b.pickNo - a.pickNo);
}

/**
 * Which pick is on the clock. An offline draft (draftEngine enterPickAt / clearPickAt) has no clock: its pointer
 * is the first open pick, picks may be entered or cleared in any order, and the first entry starts the draft, so
 * the board reads the first open slot whatever the status. A live or slow draft shows the server's current pick
 * while that slot is open, else the first open slot. None once the draft is complete.
 */
export function clockPick(data: Pick<DraftTvBoardData, "draft" | "slots" | "selections">): number | null {
  if (data.draft.status === "complete") return null;
  const taken = new Set(data.selections.map((s) => s.pickNo));
  const open = data.slots.map((s) => s.pickNo).filter((pn) => !taken.has(pn)).sort((a, b) => a - b);
  const cur = data.draft.currentPickNo;
  if (!isOfflineDraft(data.draft) && cur != null && !taken.has(cur) && data.slots.some((s) => s.pickNo === cur)) return cur;
  return open[0] ?? null;
}

// ── Draft Party extras (D15) ─────────────────────────────────────────────────

/** Reveal Order on the TV: one team every few seconds, last pick first, so the first pick lands last. */
export const TV_REVEAL_STEP_MS = 2_500;

export interface TvReveal {
  /** The order is still to be drawn: the board shows when it will be, not a grid in an order that is about to change. */
  hidden: boolean;
  /** While hidden: what the board says in place of the reveal's own line (a random order waiting for a full league). */
  note?: string;
  /** Teams in draft order, each with whether it has been revealed yet (empty while hidden). */
  slots: { slot: number; team: TvTeam; shown: boolean }[];
  /** Every team is shown. */
  done: boolean;
}

/**
 * The order reveal for a scheduled draft, or null when the board shows its grid (D15). Timed from when the order was
 * drawn, so a TV that opens late shows the teams already revealed and every TV in the room shows the same team.
 */
export function tvReveal(data: Pick<DraftTvBoardData, "draft" | "teams">, nowMs: number): TvReveal | null {
  if (data.draft.status !== "scheduled") return null;
  if (data.draft.orderWaiting) return { hidden: true, note: `${data.draft.orderWaiting}.`, slots: [], done: false };
  if (data.draft.orderHidden) return { hidden: true, slots: [], done: false };
  const at = data.draft.revealedAt ? Date.parse(data.draft.revealedAt) : NaN;
  if (!Number.isFinite(at)) return null;
  const n = data.teams.length;
  const shown = Math.min(n, Math.max(0, Math.floor((nowMs - at) / TV_REVEAL_STEP_MS) + 1));
  return { hidden: false, slots: data.teams.map((team, i) => ({ slot: i + 1, team, shown: i >= n - shown })), done: shown >= n };
}

export function buildBoard(data: Pick<DraftTvBoardData, "draft" | "teams" | "slots" | "selections">): Board {
  const n = data.teams.length;
  const rounds = Math.max(0, data.draft.rounds);
  const colOf = new Map(data.teams.map((t, i) => [t.id, i]));
  const selByPick = new Map(data.selections.map((s) => [s.pickNo, s]));
  const clockPickNo = clockPick(data);
  const lastPickNo = recentPicks(data.selections)[0]?.pickNo ?? null;
  const rows: BoardRow[] = Array.from({ length: rounds }, (_, i) => ({ round: i + 1, cells: Array.from({ length: n }, () => null) }));
  const byPick = new Map<number, BoardCell>();
  for (const slot of [...data.slots].sort((a, b) => a.pickNo - b.pickNo)) {
    if (n === 0 || slot.pickNo < 1) continue;
    const { round, slotInRound } = overallToRoundSlot(slot.pickNo, n);
    const row = rows[round - 1];
    if (!row) continue;
    // The original team's column. A team missing from the order (never expected) takes the first free column.
    let col = colOf.get(slot.originalId) ?? -1;
    if (col < 0 || row.cells[col]) col = row.cells.findIndex((c) => c == null);
    if (col < 0) continue;
    const selection = selByPick.get(slot.pickNo) ?? null;
    const cell: BoardCell = {
      pickNo: slot.pickNo,
      label: pickLabel(round, slotInRound),
      round,
      col,
      originalId: slot.originalId,
      ownerId: selection?.franchiseId ?? slot.ownerId,
      traded: (selection?.franchiseId ?? slot.ownerId) !== slot.originalId,
      selection,
      state: selection ? "made" : slot.pickNo === clockPickNo ? "clock" : "open",
      last: selection != null && slot.pickNo === lastPickNo,
    };
    row.cells[col] = cell;
    byPick.set(slot.pickNo, cell);
  }
  return {
    teams: data.teams,
    rows,
    made: data.selections.filter((s) => byPick.has(s.pickNo)).length,
    total: rounds * n,
    clockPickNo,
    lastPickNo,
    complete: data.draft.status === "complete",
    byPick,
  };
}

/** The next k picks after the one on the clock, open slots only, each with its CURRENT owner. */
export function comingUp(board: Board, k = 5): { pickNo: number; label: string; ownerId: string; away: string }[] {
  if (board.clockPickNo == null) return [];
  const out: { pickNo: number; label: string; ownerId: string; away: string }[] = [];
  const later = Array.from(board.byPick.values()).filter((c) => c.pickNo > board.clockPickNo! && c.state === "open").sort((a, b) => a.pickNo - b.pickNo);
  for (const c of later.slice(0, k)) {
    const i = out.length + 1;
    out.push({ pickNo: c.pickNo, label: c.label, ownerId: c.ownerId, away: i === 1 ? "next" : `${i} away` });
  }
  return out;
}
