/** The League tab's Waivers card (shared/hosted/claimHistory.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimContests, claimDays, claimResults, leagueClaimHistory, lostClaimText, type ClaimLedgerRow, type ContestLedgerRow, type DecidedClaim } from "./claimHistory";

const IN = "2026-04-15T02:00:00.000Z", RUN = "2026-04-15T07:00:00.000Z";
const row = (id: string, franchiseId: string, o: Partial<ClaimLedgerRow> = {}, payload: ClaimLedgerRow["payload"] = {}): ClaimLedgerRow => ({ id, kind: "waiver", status: "executed", franchiseId, createdAt: IN, executedAt: RUN, payload: { playerId: "p1", bid: 24, ...payload }, ...o });
const lostRow = (id: string, franchiseId: string, bid: number, o: Partial<ClaimLedgerRow> = {}) => row(id, franchiseId, { status: "rejected", executedAt: null, review: { reason: "outbid" }, ...o }, { bid });
const own = (o: Partial<DecidedClaim> = {}): DecidedClaim => ({ id: "c1", franchiseId: "me", playerId: "p1", status: "lost", bid: 5, note: null, resolvedAt: RUN, createdAt: IN, ...o });
const read = (ledger: ClaimLedgerRow[], claims: DecidedClaim[] = [], isCommissioner = false) => leagueClaimHistory({ claims, ledger, mine: "me", isCommissioner });

test("a member reads every team's decided claims, his own from his own read, the winner over the teams he beat", () => {
  const got = read([lostRow("l", "b", 23), row("w", "a"), lostRow("mine", "me", 5)], [own(), own({ id: "c2", status: "pending" })]);
  assert.deepEqual(got.map((c) => [c.id, c.status, c.bid, c.resolvedAt]), [["w", "won", 24, RUN], ["l", "lost", 23, RUN], ["c1", "lost", 5, RUN]]);
});

test("the commissioner's own read is whole, so the ledger adds nothing", () => {
  assert.deepEqual(read([row("w", "a")], [own()], true).map((c) => c.id), ["c1"]);
});

test("a pending or cancelled claim, a queued add and a queued drop are not decided claims", () => {
  assert.deepEqual(read([
    row("pending", "a", { status: "proposed", executedAt: null }),
    row("cancelled", "a", { status: "rejected", executedAt: null, review: { reason: "cancelled" } }),
    row("add", "a", {}, { via: "free_agent" }),
    row("drop", "a", {}, { playerId: "p1", dropPlayerId: "p1" }),
    { id: "t", kind: "trade", status: "executed" },
  ]), []);
});

test("a losing claim takes the day of the win it lost to, never an earlier one, and is left out when that win is not there", () => {
  const later = "2026-06-01T07:00:00.000Z";
  const wins = [row("old", "a"), row("new", "b", { createdAt: "2026-06-01T02:00:00.000Z", executedAt: later })];
  assert.equal(read([...wins, lostRow("l", "c", 3, { createdAt: "2026-06-01T01:00:00.000Z" })]).find((c) => c.id === "l")?.resolvedAt, later);
  assert.equal(read([lostRow("l", "c", 3)]).length, 0);
});

test("a reversed win says so", () => {
  assert.deepEqual(read([row("w", "a", { status: "reversed" })]).map((c) => [c.status, c.note]), [["won", "reversed"]]);
});

test("days are Eastern: a run at 3 AM UTC belongs to the evening before", () => {
  const days = claimDays([own({ id: "a", resolvedAt: RUN }), own({ id: "b", resolvedAt: "2026-04-15T03:00:00.000Z" }), own({ id: "c", resolvedAt: "2026-04-15T02:00:00.000Z" })]);
  assert.deepEqual(days.map((d) => [d.day, d.claims.map((c) => c.id)]), [["2026-04-15", ["a"]], ["2026-04-14", ["b", "c"]]]);
});

const bids = (r: { bid: unknown }) => r.bid != null;
const contest = (rows: ContestLedgerRow[]) => claimContests(rows, bids).map((c) => [c.ids.join(), c.bidders.map((b) => `${b.franchiseId} ${b.status} ${b.bid}`).join(", ")]);

test("who bid: the winner first, then the rest by bid, each row and its claim leading to the same answer", () => {
  assert.deepEqual(contest([
    { ...lostRow("l1", "b", 3), updatedAt: RUN, claimId: "c-l1" }, { ...row("w", "a"), claimId: "c-w" }, { ...lostRow("l2", "c", 23), updatedAt: RUN },
    // Another player the same night is another contest.
    row("w2", "b", {}, { playerId: "p2", bid: 9 }),
  ]), [["w,c-w,l1,c-l1,l2", "a won 24, c lost 23, b lost 3"], ["w2", "b won 9"]]);
});

test("a claim that is pending, cancelled or was never awarded names nobody", () => {
  assert.deepEqual(contest([
    row("p", "a", { status: "proposed", executedAt: null }),
    { ...lostRow("x", "b", 4, { review: { reason: "cancelled" } }), updatedAt: RUN },
    { ...lostRow("l", "c", 5), updatedAt: RUN },
  ]), []);
  assert.deepEqual(contest([row("w", "a"), { ...lostRow("x", "b", 40, { review: { reason: "cancelled" } }), updatedAt: RUN }]), [["w", "a won 24"]], "a cancelled bid stays private after the run");
});

test("a claim the run could not use still counts as a bid in that run, and one from another run does not", () => {
  const full = (id: string, team: string, at: string) => ({ ...lostRow(id, team, 30, { review: { reason: "roster full" } }), updatedAt: at });
  assert.deepEqual(contest([row("w", "a"), full("i", "b", RUN), full("other", "c", "2026-04-10T07:00:00.000Z"), { ...lostRow("g", "d", 2, { review: { reason: "group Bats already won 1 add" } }), updatedAt: RUN }]),
    [["w,i,g", "a won 24, b invalid 30, d skipped 2"]]);
});

test("in a locked week the winner joins later and the losers still count against him; a later run is its own contest", () => {
  const joins = "2026-04-20T04:00:00.000Z", next = "2026-05-02T07:00:00.000Z";
  assert.deepEqual(contest([
    row("w", "a", { executedAt: joins }), { ...lostRow("l", "b", 20), updatedAt: RUN },
    row("w2", "c", { createdAt: "2026-05-01T02:00:00.000Z", executedAt: next }, { bid: 1 }),
  ]), [["w,l", "a won 24, b lost 20"], ["w2", "c won 1"]]);
});

test("a team with two claims on one player counts once, and a claim no bid decided carries no amount", () => {
  assert.deepEqual(contest([row("w", "a"), { ...lostRow("l1", "b", 3), updatedAt: RUN }, { ...lostRow("l2", "b", 7), updatedAt: RUN }]), [["w,l1,l2", "a won 24, b lost 7"]]);
  assert.deepEqual(claimContests([row("w", "a")], () => false)[0].bidders, [{ franchiseId: "a", status: "won", bid: null }]);
});

test("results: one row a player given out, and a losing claim only where no winner's row names it", () => {
  const rows = [own({ id: "w", status: "won" }), own({ id: "mine" }), own({ id: "alone", playerId: "p2" })];
  assert.deepEqual(claimResults(rows, [{ ids: ["w", "mine"], bidders: [] }]).map((c) => c.id), ["w", "alone"]);
  // The winner is not in what the viewer may read: his own lost claim stays.
  assert.deepEqual(claimResults(rows.slice(1), [{ ids: ["w", "mine"], bidders: [] }]).map((c) => c.id), ["mine", "alone"]);
});

test("why a claim lost, in a few words; with no bid nobody was outbid", () => {
  assert.equal(lostClaimText("outbid", 7), "Outbid");
  assert.equal(lostClaimText("outbid", 0), "Went to another team");
  assert.equal(lostClaimText("over the cap", 7), "Over the cap");
  assert.equal(lostClaimText(null, 7), "Turned down");
});
