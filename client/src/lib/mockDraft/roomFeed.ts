import { siteName } from "../../../../league-site/identity";
/**
 * Room Chat's feed (draft room overhaul, Nov 1 2026), pure: a hosted draft's made picks merged with its chat and
 * the room's moments (each new round, the team on the clock, pauses and resumes, managers joining), ordered by time
 * with the newest last. Picks come from the draft detail (the room's board and the selections), never from the chat
 * table.
 *
 * Each pick carries at most one short note, and only from data the room has:
 *   - your own pick in a startup draft with a roster shape: the slot it fills ("Fills C"), from assignSlots;
 *   - a positional run the pick is part of, by the room's own run rule (runAlerts: 3 in a row, or 4 of the last 6);
 *   - a team picking twice in a row at the turn ("Back-to-back picks for Spin Rate").
 * No pick note reads ADP: a drafted player leaves the pool, and with it any ADP the room had for him.
 */
import type { DraftState, PoolPlayer } from "@shared/mockDraft/types";
import { runAlerts, type RunAlert } from "@shared/mockDraft/tiers";
import { activeKeys, assignSlots, isCustomSlotKey, slotCode, slotLabel, type CustomSlot, type RosterSlots, type SlotPlayer } from "@shared/hosted/rosterSlots";
import { pickLabel } from "@shared/hosted/pickLabel";
import { reactionChips, reactionKey, type ReactionChip, type ReactionMap } from "@shared/hosted/draftReactions";
import { SPORTS, type Sport } from "@shared/constants/sports";

export type FeedNoteTone = "mine" | "run" | "plain";
export interface FeedTarget { kind: "pick" | "message"; id: string }

export interface FeedPick {
  kind: "pick"; key: string; at: number;
  pickNo: number; label: string;
  /** "You" for the viewer's own teams. */
  team: string; mine: boolean;
  player: string; position: string;
  /** The player's club, for his tag. */
  club: string | null;
  note: { text: string; tone: FeedNoteTone } | null;
  /** The newest pick in the feed. */
  latest: boolean;
  /** What a reaction on this pick is stored under; null when the selection has no id. */
  target: FeedTarget | null;
  reactions: ReactionChip[];
}

export interface FeedMessage {
  kind: "message"; key: string; at: number;
  name: string; team: string | null; initials: string;
  /** Avatar color slot: the team's place in the draft order; -1 for FanRanked's own lines. */
  color: number;
  text: string; system: boolean;
  target: FeedTarget | null;
  reactions: ReactionChip[];
}

export type DividerTone = "plain" | "navy" | "green";
export interface FeedDivider {
  kind: "divider"; key: string; at: number; text: string; tone: DividerTone;
  /** round and clock lines also show under the Picks filter; status and join lines only under All. */
  group: "round" | "clock" | "status" | "join";
}

export type FeedItem = FeedPick | FeedMessage | FeedDivider;
export type FeedFilter = "all" | "chat" | "picks";

export interface FeedSelection { id?: string | null; pickNo: number; franchiseId: string; playerId: string; createdAt?: string | Date | null }
export interface FeedChatMessage { id?: string | null; userId: string; displayName?: string | null; body: string; at?: string | null; createdAt?: string | null }

export interface RoomFeedInput {
  /** The room's board (liveBoardState): the made picks in order, names and primary positions. Null before the pool loads. */
  board: DraftState | null;
  selections: readonly FeedSelection[];
  franchises: readonly { id: string; name: string; userId?: string | null }[];
  /** Franchise ids in round-one order. */
  order: readonly string[];
  /** Franchise id to its manager's name (the presence list). */
  managers: ReadonlyMap<string, string | null>;
  /** Every team the viewer runs here. */
  myIds: readonly string[];
  messages: readonly FeedChatMessage[];
  /** Pauses and resumes from the draft stream. */
  roomLog: readonly { seq?: number; type: string; at: string }[];
  /** Teams whose manager arrived while the viewer was in the room. */
  joins: readonly { franchiseId: string; at: number }[];
  status: string | null | undefined;
  /** The pick on the clock and the team that owns it, while the draft runs. */
  onClock: { franchiseId: string; pickNo: number } | null;
  /** The league's roster shape, for "Fills C" (startup drafts only: a rookie draft's teams already have rosters). */
  fills: { slots: RosterSlots; custom: readonly CustomSlot[] } | null;
  /** Null while reactions are off (migration 0117 not applied): no chips anywhere. */
  reactions: ReactionMap | null;
  me: string | null;
}

const END = Number.MAX_SAFE_INTEGER;
/** A line that carries no time (none should) sits last, ahead of the clock line. */
const UNDATED = END - 1;
/** At one instant: the room's lines, then picks (a round's line rides just ahead of its first pick), then messages. */
const RANK = { line: 0, pick: 1, message: 2 } as const;

/** "Catcher", "First base", "Starting pitcher": the position's name in a sentence; the code when it has none. */
function positionName(sport: Sport, pos: string): string {
  const label = SPORTS[sport].rankedPositions.find((r) => r.pos === pos)?.label;
  return label ? label.charAt(0) + label.slice(1).toLowerCase() : pos;
}

function runNote(sport: Sport, a: RunAlert): string {
  return `${positionName(sport, a.position)} run · ${a.streak && a.count === a.window ? `${a.count} straight` : `${a.count} of the last ${a.window}`}`;
}

/** The slot a new player takes on a roster, by what assignSlots leaves open before and after him; null when none. */
function filledSlot(prev: SlotPlayer[], next: SlotPlayer, slots: RosterSlots, custom: readonly CustomSlot[]): string | null {
  const before = assignSlots(prev, slots, custom).open;
  const after = assignSlots([...prev, next], slots, custom).open;
  for (const k of [...activeKeys(custom), "BN" as const]) {
    if ((after[k] ?? 0) < (before[k] ?? 0)) return isCustomSlotKey(k) ? slotLabel(k, custom) : slotCode(k);
  }
  return null;
}

/** Two letters for an avatar: the first two words' initials, or a one-word name's first two letters. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  if (words.length === 0) return "?";
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

const timeOf = (v: string | Date | null | undefined): number => {
  if (v == null) return NaN;
  return v instanceof Date ? v.getTime() : Date.parse(v);
};

export function buildRoomFeed(input: RoomFeedInput): FeedItem[] {
  const { board, franchises, order, managers, myIds, reactions, me } = input;
  const sport: Sport = board?.config.sport ?? "baseball";
  const teams = order.length || board?.config.teams || 1;
  const mine = (fid: string) => myIds.includes(fid);
  const fname = new Map(franchises.map((f) => [f.id, f.name]));
  const teamName = (fid: string) => fname.get(fid) ?? "A team";
  const chips = (t: FeedTarget | null) => (reactions && t ? reactionChips(reactions[reactionKey(t.kind, t.id)], me) : []);
  const items: { it: FeedItem; rank: number; seq: number }[] = [];
  let seq = 0;
  const push = (it: FeedItem, rank: number = it.kind === "divider" ? RANK.line : RANK[it.kind]) => { items.push({ it, rank, seq: seq++ }); };

  // ── Picks ──
  if (board) {
    const made = board.picks;
    const bySel = new Map(input.selections.map((s) => [s.pickNo, s]));
    const players = new Map(board.pool.map((p) => [p.id, p]));
    const real = (overall: number, playerId: string) => bySel.has(overall) && !playerId.startsWith("forfeit:");
    // The run rule reads positions; a passed or forfeited pick is "PICK", which never counts toward a run.
    const runPool: PoolPlayer[] = made.flatMap((pk) => {
      const p = players.get(pk.playerId);
      return p ? [{ ...p, position: real(pk.overall, pk.playerId) ? p.position : "PICK" }] : [];
    });
    const rosters = new Map<string, SlotPlayer[]>();
    let lastAt = NaN; let round = 0;
    let prev: { fid: string; overall: number } | null = null;
    for (let i = 0; i < made.length; i++) {
      const pk = made[i];
      const sel = bySel.get(pk.overall);
      // Picks keep their draft order: a keeper seeded at the start shows when the draft reaches it.
      const own = timeOf(sel?.createdAt);
      const at = Number.isFinite(own) ? (Number.isFinite(lastAt) ? Math.max(own, lastAt) : own) : Number.isFinite(lastAt) ? lastAt : 0;
      lastAt = at;
      const p = players.get(pk.playerId);
      if (!sel || !p || !real(pk.overall, pk.playerId)) { prev = null; continue; }
      if (pk.round !== round) {
        round = pk.round;
        push({ kind: "divider", key: `d:round:${round}`, at, text: `Round ${round}`, tone: "plain", group: "round" }, RANK.pick);
      }
      const fid = sel.franchiseId;
      const isMine = mine(fid);
      let note: FeedPick["note"] = null;
      if (isMine && input.fills) {
        const roster = rosters.get(fid) ?? [];
        const slot = filledSlot(roster, { id: p.id, positions: p.positions?.length ? p.positions : [p.position] }, input.fills.slots, input.fills.custom);
        if (slot) note = { text: `Fills ${slot}`, tone: "mine" };
      }
      if (!note) {
        const run = runAlerts({ ...board, pool: runPool, picks: made.slice(0, i + 1) }).find((a) => a.position === p.position);
        if (run) note = { text: runNote(sport, run), tone: "run" };
      }
      if (!note && prev && prev.fid === fid && prev.overall === pk.overall - 1) note = { text: `Back-to-back picks for ${isMine ? "you" : teamName(fid)}`, tone: "plain" };
      if (isMine && input.fills) rosters.set(fid, [...(rosters.get(fid) ?? []), { id: p.id, positions: p.positions?.length ? p.positions : [p.position] }]);
      const target: FeedTarget | null = sel.id ? { kind: "pick", id: sel.id } : null;
      push({
        kind: "pick", key: `p:${pk.overall}`, at, pickNo: pk.overall, label: pickLabel(pk.round, pk.slotInRound),
        team: isMine ? "You" : teamName(fid), mine: isMine, player: p.name, position: p.position, club: p.team || null,
        note, latest: false, target, reactions: chips(target),
      });
      prev = { fid, overall: pk.overall };
    }
  }

  // ── Messages ──
  const orderIndex = (fid: string) => { const i = order.indexOf(fid); return i < 0 ? order.length : i; };
  input.messages.forEach((m, i) => {
    const t = timeOf(m.at ?? m.createdAt);
    const at = Number.isFinite(t) ? t : UNDATED;
    const target: FeedTarget | null = m.id ? { kind: "message", id: m.id } : null;
    const base = { kind: "message" as const, key: `m:${m.id ?? `i${i}`}`, at, text: m.body, target, reactions: chips(target) };
    if (m.userId === "system") { push({ ...base, name: `${siteName()}`, team: null, initials: "FR", color: -1, system: true }); return; }
    const owned = franchises.filter((f) => f.userId === m.userId).sort((a, b) => orderIndex(a.id) - orderIndex(b.id));
    const f = owned.find((x) => x.name === m.displayName) ?? owned[0];
    if (f) {
      const manager = managers.get(f.id) || null;
      const name = manager ?? f.name;
      push({ ...base, name, team: manager ? f.name : null, initials: initialsOf(name), color: orderIndex(f.id), system: false });
      return;
    }
    // The commissioner without a team, or a member the detail does not list.
    const name = m.displayName || "Manager";
    push({ ...base, name, team: null, initials: initialsOf(name), color: order.length, system: false });
  });

  // ── The room's moments ──
  for (const e of input.roomLog) {
    if (e.type !== "paused" && e.type !== "resumed") continue;
    const at = timeOf(e.at);
    push({ kind: "divider", key: `d:log:${e.seq ?? e.at}`, at: Number.isFinite(at) ? at : UNDATED, text: e.type === "paused" ? "Draft Paused" : "Draft Resumed", tone: "plain", group: "status" });
  }
  for (const j of input.joins) {
    const team = teamName(j.franchiseId);
    const manager = managers.get(j.franchiseId) || null;
    push({ kind: "divider", key: `d:join:${j.franchiseId}:${j.at}`, at: j.at, text: `${manager ? `${manager} From ${team}` : team} Joined`, tone: "plain", group: "join" });
  }
  if (input.status === "active" && input.onClock) {
    const { franchiseId, pickNo } = input.onClock;
    const label = pickLabel(Math.ceil(pickNo / teams), ((pickNo - 1) % teams) + 1);
    push(mine(franchiseId)
      ? { kind: "divider", key: "d:clock", at: END, text: `You're on the Clock · ${label}`, tone: "green", group: "clock" }
      : { kind: "divider", key: "d:clock", at: END, text: `${teamName(franchiseId)} Is on the Clock`, tone: "navy", group: "clock" });
  } else if (input.status === "complete") {
    push({ kind: "divider", key: "d:done", at: END, text: "Draft Complete", tone: "navy", group: "clock" });
  }

  items.sort((a, b) => a.it.at - b.it.at || a.rank - b.rank || a.seq - b.seq);
  const out: FeedItem[] = items.map((x) => x.it);
  for (let i = out.length - 1; i >= 0; i--) {
    const it = out[i];
    if (it.kind === "pick") { out[i] = { ...it, latest: true }; break; }
  }
  return out;
}

/** The feed under the header's All / Chat / Picks switch. */
export function filterFeed(items: readonly FeedItem[], filter: FeedFilter): FeedItem[] {
  if (filter === "chat") return items.filter((it) => it.kind === "message");
  if (filter === "picks") return items.filter((it) => it.kind === "pick" || (it.kind === "divider" && (it.group === "round" || it.group === "clock")));
  return [...items];
}

/** The newest pick in the feed: what a one-tap reaction lands on when nothing else is chosen. */
export function latestPickTarget(items: readonly FeedItem[]): FeedTarget | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "pick") return it.target;
  }
  return null;
}
