/** The blind auction's player search leaves prospects out before the list is cut, so it still fills up. */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const board = Array.from({ length: 140 }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}`, team: "NYY", positions: ["OF"] }));
mock.module("../storage/players.storage.ts", { namedExports: { getPlayersWithRankings: async () => board } });
mock.module("./rows.ts", { namedExports: { rosteredOwnersOf: async () => [] } });
mock.module("./draftHolds.ts", { namedExports: { draftHeldRows: async () => [], milbHeldIds: async () => [] } });
// The board's best 60 players are prospects.
mock.module("./rosterStatus.ts", { namedExports: { auctionProspectIds: async (_db: unknown, _league: unknown, ids: string[]) => new Set(ids.filter((id) => Number(id.slice(1)) <= 60)) } });
const { searchFreeAgents, FREE_AGENT_SEARCH_LIMIT } = await import("./freeAgentSearch");

const league = { id: "lg", kind: "dynasty", settings: {} };

test("blind auction: the first 50 players who are not prospects, in board order", async () => {
  const { players } = await searchFreeAgents({} as any, league, { franchiseId: null, auction: "blind" });
  assert.deepEqual(players.map((p) => p.rank), Array.from({ length: FREE_AGENT_SEARCH_LIMIT }, (_, i) => 61 + i));
});

test("the waiver search keeps prospects and stops at 50; a short match returns what there is", async () => {
  const { players } = await searchFreeAgents({} as any, league, { franchiseId: null });
  assert.deepEqual([players.length, players[0].rank, players[49].rank], [50, 1, 50]);
  const few = await searchFreeAgents({} as any, league, { franchiseId: null, q: "player 14", auction: "blind" });
  assert.deepEqual(few.players.map((p) => p.id), ["p140"]);
});
