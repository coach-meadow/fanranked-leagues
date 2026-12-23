import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_GROUP_ADDS, MAX_ORDERED_CLAIMS, claimOrderOf, inClaimOrder, maxAddsCap, nextHonoringGroupOrder, normalizeClaimOrder, pruneClaimSettings, withClaimInGroup, withGroupMaxAdds, type ClaimGroup, type ClaimGroups,
} from "./claimGroups";

const GROUPS: ClaimGroup[] = [
  { id: "g1", name: "Catchers", claimIds: ["a", "b", "c"], maxAdds: 1 },
  { id: "g2", name: null, claimIds: ["d", "e"], maxAdds: 1 },
];

test("maxAddsCap: one fewer than the group's claims, at least 1, at most MAX_GROUP_ADDS", () => {
  assert.deepEqual([0, 1, 2, 3, 5].map(maxAddsCap), [1, 1, 1, 2, 4]);
  assert.equal(maxAddsCap(40), MAX_GROUP_ADDS);
});

test("claimOrderOf reads a team's saved order as strings, and nothing for a team without one", () => {
  assert.deepEqual(claimOrderOf({ claimOrder: { f1: ["b", 7] } }, "f1"), ["b", "7"]);
  assert.deepEqual(claimOrderOf({ claimOrder: { f1: "b" } }, "f1"), []);
  assert.deepEqual(claimOrderOf(null, "f1"), []);
});

test("inClaimOrder: ranked claims in the saved order, then the rest as given (oldest first)", () => {
  const rows = ["a", "b", "c", "d"].map((id) => ({ id }));
  assert.deepEqual(inClaimOrder(rows, ["c", "gone", "a"]).map((r) => r.id), ["c", "a", "b", "d"]);
  assert.deepEqual(inClaimOrder(rows, []).map((r) => r.id), ["a", "b", "c", "d"]);
});

test("normalizeClaimOrder keeps the team's pending claims only, from the first MAX_ORDERED_CLAIMS ids", () => {
  assert.deepEqual(normalizeClaimOrder(["b", "x", "a"], new Set(["a", "b"])), ["b", "a"]);
  assert.deepEqual(normalizeClaimOrder("a", new Set(["a"])), []);
  const many = Array.from({ length: MAX_ORDERED_CLAIMS + 1 }, (_, i) => `c${i}`);
  assert.deepEqual(normalizeClaimOrder(many, new Set([`c${MAX_ORDERED_CLAIMS}`, "c0"])), ["c0"]);
});

test("withClaimInGroup moves a claim out of its group and into another, or out of every group", () => {
  assert.deepEqual(withClaimInGroup(GROUPS, "a", "g2")!.map((g) => g.claimIds), [["b", "c"], ["d", "e", "a"]]);
  assert.deepEqual(withClaimInGroup(GROUPS, "d", null)!.map((g) => g.claimIds), [["a", "b", "c"], ["e"]]);
  assert.deepEqual(withClaimInGroup(GROUPS, "z", "g1")!.map((g) => g.claimIds), [["a", "b", "c", "z"], ["d", "e"]]);
  assert.equal(withClaimInGroup(GROUPS, "a", "nope"), null);
});

test("withGroupMaxAdds sets one group's Most Adds inside 1 to its cap", () => {
  const r = withGroupMaxAdds(GROUPS, "g1", 2);
  assert.ok(r && "groups" in r);
  assert.deepEqual(r.groups.map((g) => g.maxAdds), [2, 1]);
  assert.deepEqual(withGroupMaxAdds(GROUPS, "g1", 3), { problem: "Most Adds for this group can be 1 to 2." });
  assert.deepEqual(withGroupMaxAdds(GROUPS, "g2", 2), { problem: "Most Adds for this group can only be 1." });
  assert.deepEqual(withGroupMaxAdds(GROUPS, "g1", 0), { problem: "Most Adds for this group can be 1 to 2." });
  assert.equal(withGroupMaxAdds(GROUPS, "nope", 1), null);
});

test("WA5: pruning keeps a group whose claims still wait, with only the adds it has left", () => {
  const settings = { claimGroups: { T1: [{ id: "g1", name: null, claimIds: ["a", "b", "c", "d"], maxAdds: 2 }, { id: "g2", name: null, claimIds: ["e", "f"], maxAdds: 1 }] }, claimAltDrops: { b: ["x"], e: ["y"] } };
  // a won and e lost this run; b and c wait for a game in progress, d was decided too.
  const next = pruneClaimSettings(settings, new Set(["a", "d", "e"]), { "T1:g1": 1 });
  assert.deepEqual((next.claimGroups as ClaimGroups).T1, [{ id: "g1", name: null, claimIds: ["b", "c"], maxAdds: 1 }]);
  assert.deepEqual(next.claimAltDrops, { b: ["x"] }, "a waiting claim keeps its alternate drops");
  // Without wins nothing changes but the ids, as before.
  assert.equal((pruneClaimSettings(settings, new Set(["a"])).claimGroups as ClaimGroups).T1[0].maxAdds, 2);
});

test("nextHonoringGroupOrder: a group's first choice is decided before a bigger backup bid in the same group", () => {
  const groups = { T1: [{ id: "g", claimIds: ["a", "b"], maxAdds: 1 }] as ClaimGroup[] };
  const gf = (fid: string) => (groups as any)[fid] ?? [];
  // Bid order: b ($30) before a ($20); the manager ranked a first.
  const q = [{ id: "b", franchiseId: "T1", playerId: "pb", createdAt: 1 }, { id: "a", franchiseId: "T1", playerId: "pa", createdAt: 2 }];
  assert.equal(nextHonoringGroupOrder(q, gf, () => ["a", "b"]), 1, "a goes first");
  assert.equal(nextHonoringGroupOrder(q, gf, () => []), 0, "no ranking: the oldest claim of the group (b) goes first");
  assert.equal(nextHonoringGroupOrder([q[0]], gf, () => ["a", "b"]), 0, "once a is decided, b may go");
});

test("nextHonoringGroupOrder: a smaller bid on a player waits while a bigger bid on him waits on its group", () => {
  const groups: Record<string, ClaimGroup[]> = { T1: [{ id: "g", claimIds: ["a", "b"], maxAdds: 1 }] };
  const gf = (fid: string) => groups[fid] ?? [];
  const q = [
    { id: "b", franchiseId: "T1", playerId: "pb", createdAt: 1 }, // $30, held behind a
    { id: "y", franchiseId: "T2", playerId: "pb", createdAt: 1 }, // $20 on the same player
    { id: "a", franchiseId: "T1", playerId: "pa", createdAt: 2 }, // $10, T1's first choice
  ];
  assert.equal(nextHonoringGroupOrder(q, gf, () => ["a", "b"]), 2, "T2's $20 waits for T1's $30, so T1's first choice goes");
  assert.equal(nextHonoringGroupOrder(q.slice(0, 2), gf, () => ["a", "b"]), 0, "with a decided, T1's $30 goes before T2's $20");
  assert.equal(nextHonoringGroupOrder([q[1], q[2]], () => [], () => []), 0, "claims in no group keep bid order");
});

test("nextHonoringGroupOrder: groups holding each other back in a ring let the first unheld claim go", () => {
  const groups: Record<string, ClaimGroup[]> = { T1: [{ id: "g", claimIds: ["x1", "x2"], maxAdds: 1 }], T2: [{ id: "h", claimIds: ["y1", "y2"], maxAdds: 1 }] };
  const order: Record<string, string[]> = { T1: ["x1", "x2"], T2: ["y1", "y2"] };
  // x2 (held) is the top bid on P; y1 (T2's head) is on P too, so it waits; y2 (held) tops Q, where x1 (T1's head) waits.
  const q = [
    { id: "x2", franchiseId: "T1", playerId: "P" }, { id: "y2", franchiseId: "T2", playerId: "Q" },
    { id: "y1", franchiseId: "T2", playerId: "P" }, { id: "x1", franchiseId: "T1", playerId: "Q" },
  ];
  assert.equal(nextHonoringGroupOrder(q, (f) => groups[f] ?? [], (f) => order[f] ?? []), 2, "y1, the first claim no group holds back");
});
