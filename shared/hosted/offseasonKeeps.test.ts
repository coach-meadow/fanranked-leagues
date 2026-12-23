/**
 * Kept and Not Kept read off two seasons' rosters: Esteury Ruiz in FLBC2.0 as production holds him, and
 * each edge the rules name: a missing season, a team that moved with no trade, a team key that changed, a drop and a
 * pickup inside the season, a real Kept from the draft, no draft day, moves not read, rosters read before the draft.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { offseasonRows, OFFSEASON, sameTeam, type OffseasonInput, type SeasonRoster, type SnapshotTeam } from "./offseasonKeeps";
import { importedDraftRows, importedMoveRows, playerMovesBySeason, type PlayerMoveRow } from "./playerMoves";
import type { HistoryMove } from "./historyShapes";

const IOWA = "fr-iowa", NOSHIFT = "fr-noshift", BOMB = "fr-bomb";
// Fantrax gives every season's league new team keys; the import links each to the team today.
const teams = (season: number): SnapshotTeam[] => [
  { key: `iowa${season}`, franchiseId: IOWA, name: "Iowa Cornballers" },
  { key: `ns${season}`, franchiseId: NOSHIFT, name: "No Shift, Sherlock" },
  { key: `bomb${season}`, franchiseId: BOMB, name: "The Bomb Squad" },
];
const ENDS: Record<number, string> = { 2022: "2022-10-02", 2023: "2023-09-24", 2024: "2024-09-30", 2025: "2025-09-21" };
const roster = (season: number, his: string | null, o: Partial<SeasonRoster> = {}): SeasonRoster =>
  ({ season, asOf: ENDS[season] ?? `${season}-09-27`, closing: true, teams: teams(season), his: his ? [his] : [], ...o });
const KEYS = { playerId: "ruiz", hostIds: ["0406v"] };
const p = (move: "add" | "drop" | "trade", from: { type: string; teamKey: string | null; name: string | null }, to: { type: string; teamKey: string | null; name: string | null }) =>
  ({ name: "Esteury Ruiz", playerId: "ruiz", yahooPlayerId: null, providerPlayerId: "0406v", position: "OF", team: "OAK", move, from, to });
const team = (teamKey: string, name: string) => ({ type: "team", teamKey, name });
const FA = { type: "freeagents", teamKey: null, name: null };
const mv = (key: string, type: HistoryMove["type"], at: string, players: HistoryMove["players"]): HistoryMove =>
  ({ key, type, status: "successful", at, teamKey: null, teamName: null, franchiseId: null, bid: null, trade: null, players });

// Ruiz: added by Iowa May 14 2022; traded Iowa to No Shift Jan 3 2023, before the 2023 draft; on No Shift at the end of
// 2023 and 2024 (no 2024 move); on no 2025 roster and no 2025 move. 2026 is not held.
const RUIZ_ROWS: PlayerMoveRow[] = [
  ...importedMoveRows(2022, [mv("a", "add", "2022-05-14T00:59:00Z", [p("add", FA, team("iowa2022", "Iowa Cornballers"))])], KEYS, { wallClock: true }),
  ...importedMoveRows(2023, [mv("t", "trade", "2023-01-03T20:44:00Z", [p("trade", team("iowa2023", "Iowa Cornballers"), team("ns2023", "No Shift, Sherlock"))])], KEYS, { wallClock: true }),
];
const DRAFTS = new Map([[2022, "2022-03-27"], [2023, "2023-03-19"], [2024, "2024-03-17"], [2025, "2025-03-16"]]);
const ALL_READ = new Set([2022, 2023, 2024, 2025]);
const ruiz = (o: Partial<OffseasonInput> = {}): OffseasonInput => ({
  rows: RUIZ_ROWS, rosters: [roster(2022, "iowa2022"), roster(2023, "ns2023"), roster(2024, "ns2024"), roster(2025, null)], draftDays: DRAFTS, movesRead: ALL_READ, ...o,
});
const brief = (rows: PlayerMoveRow[]) => rows.map((r) => `${r.season} ${r.move} ${r.from ?? r.to} ${r.dateText}`);

test("Ruiz: Kept by No Shift into 2023 (after the January trade) and 2024, Not Kept by No Shift into 2025", () => {
  const rows = offseasonRows(ruiz());
  assert.deepEqual(brief(rows), [
    "2023 Kept No Shift, Sherlock Mar 19",
    "2024 Kept No Shift, Sherlock Mar 17",
    "2025 Not Kept No Shift, Sherlock Mar 16",
  ]);
  assert.ok(rows.every((r) => r.inferred === true && r.price == null && r.detail == null));
  // Kept is the team he stayed with (To); Not Kept the team that let him go (From).
  assert.equal(rows[1].to, "No Shift, Sherlock");
  assert.equal(rows[2].from, "No Shift, Sherlock");
  assert.equal(rows[2].to, null);
  // On the card 2023 reads Kept above the January trade.
  const s2023 = playerMovesBySeason([...RUIZ_ROWS, ...rows]).find((s) => s.season === 2023)!;
  assert.deepEqual(s2023.rows.map((r) => r.move), ["Kept", "Traded"]);
});

test("never across a missing season: 2025 to 2027 with no 2026 says nothing, and nothing after his last roster", () => {
  const rows = offseasonRows(ruiz({ rosters: [roster(2025, "ns2025"), roster(2027, null)], movesRead: new Set([2025, 2027]) }));
  assert.deepEqual(rows, []);
  // He ended 2025 on no roster: nothing to keep into 2026.
  assert.deepEqual(offseasonRows(ruiz({ rosters: [roster(2025, null), roster(2026, null)], movesRead: new Set([2026]) })), []);
});

test("on another team the next season with no recorded trade: nothing, never a trade made up", () => {
  assert.deepEqual(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "ns2023"), roster(2024, "bomb2024")] })), []);
});

test("the same team across seasons is the import's link, never the name alone", () => {
  // New key, same franchise: kept.
  assert.equal(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "ns2023"), roster(2024, "ns2024")] }))[0]?.move, "Kept");
  // Same name, no link on either side and a new key: the rows cannot say it is the same team.
  const unlinked = (s: number): SnapshotTeam[] => [{ key: `x${s}`, franchiseId: null, name: "Lovable Losers" }];
  assert.deepEqual(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "x2023", { teams: unlinked(2023) }), roster(2024, "x2024", { teams: unlinked(2024) })] })), []);
  // No link, but the host kept the team's key: the same team.
  assert.ok(sameTeam({ key: "k", franchiseId: null, name: "A" }, { key: "k", franchiseId: null, name: "B" }));
  assert.ok(!sameTeam({ key: "k", franchiseId: "f1", name: "A" }, { key: "k", franchiseId: "f2", name: "A" }));
  // A renamed team keeps its link: the row says the name it had that season.
  const renamed = teams(2024).map((t) => (t.franchiseId === NOSHIFT ? { ...t, name: "Shift Happens" } : t));
  assert.equal(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "ns2023"), roster(2024, "ns2024", { teams: renamed })] }))[0]?.to, "Shift Happens");
});

test("dropped and picked up again inside the season: the first move after the draft says how it began", () => {
  const churn = importedMoveRows(2024, [
    mv("d", "drop", "2024-05-01T12:00:00Z", [p("drop", team("ns2024", "No Shift, Sherlock"), FA)]),
    mv("a", "add", "2024-05-03T12:00:00Z", [p("add", FA, team("ns2024", "No Shift, Sherlock"))]),
  ], KEYS, { wallClock: true });
  // No Shift dropped him in May, so it held him at the draft: Kept, then the drop and the pickup.
  assert.deepEqual(brief(offseasonRows(ruiz({ rows: churn, rosters: [roster(2023, "ns2023"), roster(2024, "ns2024")] }))), ["2024 Kept No Shift, Sherlock Mar 17"]);
  // A drop before the draft is the keeper cut, already on the card: nothing.
  const cut = importedMoveRows(2024, [mv("d", "drop", "2024-03-01T12:00:00Z", [p("drop", team("ns2024", "No Shift, Sherlock"), FA)])], KEYS, { wallClock: true });
  assert.deepEqual(offseasonRows(ruiz({ rows: cut, rosters: [roster(2023, "ns2023"), roster(2024, null)] })), []);
  // His first move a pickup by another team after the draft: nobody kept him.
  const picked = importedMoveRows(2024, [mv("a", "add", "2024-06-01T12:00:00Z", [p("add", FA, team("bomb2024", "The Bomb Squad"))])], KEYS, { wallClock: true });
  assert.deepEqual(brief(offseasonRows(ruiz({ rows: picked, rosters: [roster(2023, "ns2023"), roster(2024, "bomb2024")] }))), ["2024 Not Kept No Shift, Sherlock Mar 17"]);
  // A pickup before the draft: let go at renewal, the day unknown.
  const early = importedMoveRows(2024, [mv("a", "add", "2024-02-01T12:00:00Z", [p("add", FA, team("bomb2024", "The Bomb Squad"))])], KEYS, { wallClock: true });
  assert.deepEqual(brief(offseasonRows(ruiz({ rows: early, rosters: [roster(2023, "ns2023"), roster(2024, "bomb2024")] }))), [`2024 Not Kept No Shift, Sherlock ${OFFSEASON}`]);
});

test("a real Kept from the draft's keeper marks is never doubled, and a draft pick of his says it already", () => {
  const draft = (keeper: boolean) => importedDraftRows(2024, { draftAt: "2024-03-18T00:00:00Z", picks: [{ pick: 5, round: 1, teamKey: "ns2024", teamName: "No Shift, Sherlock", franchiseId: NOSHIFT, yahooPlayerId: null, providerPlayerId: "0406v", playerId: "ruiz", name: "Esteury Ruiz", position: "OF", team: "OAK", cost: null, keeper }] }, KEYS);
  const base = { rosters: [roster(2023, "ns2023"), roster(2024, "ns2024")] };
  assert.deepEqual(offseasonRows(ruiz({ ...base, rows: draft(true) })), []);
  assert.deepEqual(offseasonRows(ruiz({ ...base, rows: draft(false) })), []);
});

test("no draft day: the row reads Offseason with no day, at the bottom of its season", () => {
  const rows = offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "ns2023"), roster(2024, "ns2024")], draftDays: new Map() }));
  assert.deepEqual(brief(rows), [`2024 Kept No Shift, Sherlock ${OFFSEASON}`]);
  assert.equal(rows[0].date, null);
  // With no draft day a trade or a drop cannot be placed against the keepers: nothing.
  const dropped = importedMoveRows(2024, [mv("d", "drop", "2024-05-01T12:00:00Z", [p("drop", team("ns2024", "No Shift, Sherlock"), FA)])], KEYS, { wallClock: true });
  assert.deepEqual(offseasonRows(ruiz({ rows: dropped, rosters: [roster(2023, "ns2023"), roster(2024, null)], draftDays: new Map() })), []);
});

test("the next season's moves not read, rosters read before its draft, a season not over, or two copies: nothing", () => {
  const base = { rows: [], rosters: [roster(2023, "ns2023"), roster(2024, null)] };
  assert.equal(offseasonRows(ruiz(base)).length, 1);
  assert.deepEqual(offseasonRows(ruiz({ ...base, movesRead: new Set([2023]) })), []);
  // Read in February 2024, before the keepers were set: a renewed league still holds everyone.
  assert.deepEqual(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "ns2023"), roster(2024, "ns2024", { closing: false, asOf: "2024-02-10" })] })), []);
  // Read in May, after the draft: the rosters say it.
  assert.equal(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "ns2023"), roster(2024, "ns2024", { closing: false, asOf: "2024-05-10" })] }))[0]?.move, "Kept");
  // The earlier season's rosters were not its closing ones.
  assert.deepEqual(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, "ns2023", { closing: false }), roster(2024, "ns2024")] })), []);
  // On two teams at once (copies of each player).
  assert.deepEqual(offseasonRows(ruiz({ rows: [], rosters: [roster(2023, null, { his: ["ns2023", "bomb2023"] }), roster(2024, "ns2024")] })), []);
});

test("a move after the earlier season's closing rosters counts: a trade in October moves the holder", () => {
  const october = importedMoveRows(2023, [mv("t", "trade", "2023-10-20T12:00:00Z", [p("trade", team("ns2023", "No Shift, Sherlock"), team("bomb2023", "The Bomb Squad"))])], KEYS, { wallClock: true });
  assert.deepEqual(brief(offseasonRows(ruiz({ rows: october, rosters: [roster(2023, "ns2023"), roster(2024, "bomb2024")] }))), ["2024 Kept The Bomb Squad Mar 17"]);
});

test("the earlier season's rosters must agree with his last move of it: a drop after the last week's rosters, nothing", () => {
  // Yahoo's closing rosters are the last week's (no day): he is on No Shift, but his last 2023 move dropped him.
  const late = importedMoveRows(2023, [mv("d", "drop", "2023-09-28T12:00:00Z", [p("drop", team("ns2023", "No Shift, Sherlock"), FA)])], KEYS);
  const noDay = { rosters: [roster(2023, "ns2023", { asOf: null }), roster(2024, null)] };
  assert.deepEqual(offseasonRows(ruiz({ ...noDay, rows: late })), []);
  // His last move put him on another team than the rosters say: unsure, nothing.
  const elsewhere = importedMoveRows(2023, [mv("a", "add", "2023-06-01T12:00:00Z", [p("add", FA, team("bomb2023", "The Bomb Squad"))])], KEYS);
  assert.deepEqual(offseasonRows(ruiz({ ...noDay, rows: elsewhere })), []);
  // A drop after the rosters' day, in a season whose rosters have one, is an offseason move: it is not his last of N.
  const after = importedMoveRows(2023, [mv("d", "drop", "2023-10-20T12:00:00Z", [p("drop", team("ns2023", "No Shift, Sherlock"), FA)])], KEYS, { wallClock: true });
  assert.deepEqual(offseasonRows(ruiz({ rows: after, rosters: [roster(2023, "ns2023"), roster(2024, null)] })), []);
});
