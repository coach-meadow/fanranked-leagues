import { test } from "node:test";
import assert from "node:assert/strict";
import { franchiseForPick, type DraftOrderKind } from "./draftMath";
import {
  buildBoard, clockPick, comingUp, draftTitle, fmtCountdown, positionGroup, boardPosition, recentPicks, tvReveal, TV_REVEAL_STEP_MS,
  type DraftTvBoardData, type TvSelection, type TvSlot,
} from "./draftTvBoard";

const TEAMS = ["A", "B", "C", "D"].map((id) => ({ id, name: `Team ${id}` }));
const ORDER = TEAMS.map((t) => t.id);

/** Slots the way the server builds them: franchiseForPick for the original team, a traded map for the owner. */
function slots(rounds: number, opts: { trr?: boolean; kind?: DraftOrderKind; traded?: Record<number, string> } = {}): TvSlot[] {
  const out: TvSlot[] = [];
  for (let pn = 1; pn <= rounds * ORDER.length; pn++) {
    const originalId = franchiseForPick(pn, ORDER, !!opts.trr, opts.kind ?? "snake");
    out.push({ pickNo: pn, originalId, ownerId: opts.traded?.[pn] ?? originalId });
  }
  return out;
}

let clock = 1_000;
function pick(pickNo: number, franchiseId: string, name: string, positions: string[], mlb: string | null = "NYY", extra: Partial<TvSelection> = {}): TvSelection {
  clock += 1_000;
  return { pickNo, franchiseId, name, positions, mlb, keeper: false, at: clock, ...extra };
}

function data(over: Partial<DraftTvBoardData> & { rounds?: number; status?: string; mode?: string; currentPickNo?: number | null } = {}): DraftTvBoardData {
  const rounds = over.rounds ?? 3;
  return {
    kind: "board",
    league: { name: "SCV Dynasty", seasonYear: 2027, kind: "dynasty" },
    draft: { id: "d1", type: "rookie", mode: over.mode ?? "offline", status: over.status ?? "active", rounds, currentPickNo: over.currentPickNo ?? null, deadline: null, scheduledAt: null },
    teams: TEAMS,
    slots: over.slots ?? slots(rounds),
    selections: over.selections ?? [],
    bestValue: over.bestValue ?? null,
    serverNow: 0,
  };
}

/** Team id in each column of a round, read off the built board: the original team whose slot the cell is. */
const colsOf = (b: ReturnType<typeof buildBoard>, round: number) => b.rows[round - 1].cells.map((c) => c?.originalId);
/** Overall pick number in each column of a round. */
const picksOf = (b: ReturnType<typeof buildBoard>, round: number) => b.rows[round - 1].cells.map((c) => c?.pickNo);

test("snake: every round's cells sit under the team that owns the slot; pick numbers run back and forth", () => {
  const b = buildBoard(data({ rounds: 3, slots: slots(3) }));
  for (const r of [1, 2, 3]) assert.deepEqual(colsOf(b, r), ORDER);
  assert.deepEqual(picksOf(b, 1), [1, 2, 3, 4]);
  assert.deepEqual(picksOf(b, 2), [8, 7, 6, 5]);
  assert.deepEqual(picksOf(b, 3), [9, 10, 11, 12]);
  assert.equal(b.byPick.get(7)!.label, "2.03");
  assert.equal(b.byPick.get(7)!.originalId, "B");
});

test("linear: every round runs in round-one order", () => {
  const b = buildBoard(data({ rounds: 3, slots: slots(3, { kind: "linear" }) }));
  assert.deepEqual(picksOf(b, 1), [1, 2, 3, 4]);
  assert.deepEqual(picksOf(b, 2), [5, 6, 7, 8]);
  assert.deepEqual(picksOf(b, 3), [9, 10, 11, 12]);
  assert.equal(b.byPick.get(6)!.label, "2.02");
});

test("third-round reversal: rounds 2 and 3 both run in reverse, round 4 forward", () => {
  const b = buildBoard(data({ rounds: 4, slots: slots(4, { trr: true }) }));
  assert.deepEqual(picksOf(b, 2), [8, 7, 6, 5]);
  assert.deepEqual(picksOf(b, 3), [12, 11, 10, 9]);
  assert.deepEqual(picksOf(b, 4), [13, 14, 15, 16]);
  assert.equal(b.byPick.get(9)!.originalId, "D");
  assert.equal(b.byPick.get(9)!.label, "3.01");
});

test("traded slot: the cell stays in the original team's column and names the new owner", () => {
  // Pick 6 (2.02, C's slot in a snake) now belongs to A.
  const d = data({ rounds: 2, slots: slots(2, { traded: { 6: "A" } }), currentPickNo: 5, selections: [1, 2, 3, 4].map((pn) => pick(pn, ORDER[pn - 1], `P${pn}`, ["SS"])) });
  const b = buildBoard(d);
  const cell = b.byPick.get(6)!;
  assert.equal(cell.col, 2); // column of C
  assert.equal(cell.originalId, "C");
  assert.equal(cell.ownerId, "A");
  assert.equal(cell.traded, true);
  assert.equal(b.byPick.get(5)!.traded, false);
  // Coming Up names the current owner.
  assert.deepEqual(comingUp(b, 5).map((n) => [n.pickNo, n.ownerId, n.away]), [[6, "A", "next"], [7, "B", "2 away"], [8, "A", "3 away"]]);
});

test("a made pick belongs to the team that made it, even when the slot list still names the original team", () => {
  const b = buildBoard(data({ rounds: 1, selections: [pick(2, "D", "Konnor Griffin", ["SS"])] }));
  assert.equal(b.byPick.get(2)!.ownerId, "D");
  assert.equal(b.byPick.get(2)!.traded, true);
});

test("the clock: a live or slow draft's current pick while open, else the first open slot; none when complete", () => {
  const sel = [pick(1, "A", "P1", ["SS"]), pick(3, "C", "P3", ["OF"])];
  assert.equal(clockPick(data({ mode: "live", selections: sel, currentPickNo: 4 })), 4);
  assert.equal(clockPick(data({ mode: "slow", selections: sel, currentPickNo: 3 })), 2); // pointer on a filled slot
  assert.equal(clockPick(data({ mode: "live", selections: sel, status: "complete" })), null);
  const b = buildBoard(data({ mode: "live", selections: sel, currentPickNo: 4 }));
  assert.equal(b.byPick.get(4)!.state, "clock");
  assert.equal(b.byPick.get(2)!.state, "open");
  assert.equal(b.byPick.get(3)!.state, "made");
  assert.equal(b.made, 2);
  assert.equal(b.total, 12);
});

test("the clock: an offline draft is always on its first open pick (entries and clears in any order)", () => {
  // Before the first entry starts it: pick 1.
  assert.equal(clockPick(data({ mode: "offline", status: "scheduled", currentPickNo: null })), 1);
  // Picks 1 and 3 entered, 2 still open: 2 is up even if the pointer says otherwise.
  const sel = [pick(1, "A", "P1", ["SS"]), pick(3, "C", "P3", ["OF"])];
  assert.equal(clockPick(data({ mode: "offline", selections: sel, currentPickNo: 4 })), 2);
  // Pick 1 cleared again: back to 1.
  assert.equal(clockPick(data({ mode: "offline", selections: [sel[1]], currentPickNo: 2 })), 1);
  assert.equal(clockPick(data({ mode: "offline", selections: sel, status: "complete" })), null);
});

test("last pick is the newest one entered, keepers left out", () => {
  const sel = [pick(5, "D", "Keeper Guy", ["C"], "BOS", { keeper: true }), pick(1, "A", "P1", ["SS"]), pick(2, "B", "P2", ["OF"])];
  const b = buildBoard(data({ selections: sel }));
  assert.equal(b.lastPickNo, 2);
  assert.equal(b.byPick.get(2)!.last, true);
  assert.equal(b.byPick.get(5)!.last, false);
  assert.deepEqual(recentPicks(sel).map((s) => s.pickNo), [2, 1]);
  // Coming Up skips the keeper's filled slot.
  assert.deepEqual(comingUp(b, 3).map((n) => n.pickNo), [4, 6, 7]);
});

test("positions: primary position, DH set aside, LF/CF/RF as OF; groups and fills", () => {
  assert.equal(boardPosition(["DH", "1B"]), "1B");
  assert.equal(boardPosition(["DH"]), "DH");
  assert.equal(boardPosition(["CF", "RF"]), "OF");
  assert.equal(boardPosition([]), "UT");
  assert.equal(positionGroup(["SP", "DH"]), "sp"); // a two-way player listed as a pitcher first
  assert.equal(positionGroup(["DH", "SP"]), "sp");
  assert.equal(positionGroup(["C"]), "c");
  assert.equal(positionGroup(["2B", "SS"]), "if");
  assert.equal(positionGroup(["RP"]), "rp");
  assert.equal(positionGroup(["DH"]), "other");
});

test("labels: draft title and countdown", () => {
  assert.equal(draftTitle("rookie", 2027, "dynasty"), "2027 Rookie Draft");
  assert.equal(draftTitle("startup", 2027), "2027 Startup Draft");
  assert.equal(draftTitle("startup", 2026, "playoff_draft"), "2026 Playoff Draft");
  assert.equal(draftTitle("weird", null), "Weird Draft");
  assert.equal(fmtCountdown(65_000), "1:05");
  assert.equal(fmtCountdown(3_726_000), "1:02:06");
  assert.equal(fmtCountdown(-5), "0:00");
});

test("football (D6): each position its own group, and the Football Playoff Draft title", () => {
  assert.deepEqual(["QB", "RB", "WR", "TE", "K", "DST"].map((p) => positionGroup([p])), ["qb", "rb", "wr", "te", "k", "dst"]);
  assert.equal(positionGroup(["SS"]), "if", "baseball groups unchanged");
  assert.equal(draftTitle("startup", 2026, "fb_playoff_draft"), "2026 Football Playoff Draft");
});

test("Draft Party (D15): the order reveal, last pick first, timed from the draw", () => {
  const base = data({ status: "scheduled" });
  assert.equal(tvReveal(base, 0), null, "no reveal: the grid");
  assert.deepEqual(tvReveal({ ...base, draft: { ...base.draft, orderHidden: true } }, 0), { hidden: true, slots: [], done: false });
  // A random order waiting for a full league: no grid in seat order, the board says when it is drawn.
  assert.deepEqual(tvReveal({ ...base, draft: { ...base.draft, orderWaiting: "Drawn at random when every team is claimed (1 of 4 so far)" } }, 0), { hidden: true, note: "Drawn at random when every team is claimed (1 of 4 so far).", slots: [], done: false });
  assert.equal(tvReveal({ ...base, draft: { ...base.draft, status: "active", orderWaiting: "x" } }, 0), null, "a started draft shows its grid");
  const at = Date.parse("2027-01-15T00:50:00Z");
  const drawn = { ...base, draft: { ...base.draft, revealedAt: new Date(at).toISOString() } };
  const shown = (now: number) => tvReveal(drawn, now)!.slots.filter((s) => s.shown).map((s) => s.slot);
  assert.deepEqual(shown(at), [4], "the last pick first");
  assert.deepEqual(shown(at + TV_REVEAL_STEP_MS * 2), [2, 3, 4]);
  assert.equal(tvReveal(drawn, at + TV_REVEAL_STEP_MS * 3)!.done, true);
  assert.deepEqual(shown(at - 60_000), [], "a TV clock behind the draw shows none yet");
  assert.equal(tvReveal({ ...drawn, draft: { ...drawn.draft, status: "active" } }, at), null, "the grid once the draft starts");
});
