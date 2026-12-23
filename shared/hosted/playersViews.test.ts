import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlayersViewQuery, PLAYERS_PROJ_VIEW, PLAYERS_VIEW_MAX_IDS } from "./playersViews";

test("a request names a cell view or Projections, a side and the page's players, each once", () => {
  assert.deepEqual(parsePlayersViewQuery({ view: "z", slot: "H", ids: "a1,b2,a1, c3 ," }), { view: "z", slot: "H", ids: ["a1", "b2", "c3"] });
  assert.deepEqual(parsePlayersViewQuery({ view: PLAYERS_PROJ_VIEW, slot: "P", ids: "" }), { view: "proj", slot: "P", ids: [] });
  for (const view of ["pergame", "z", "ranks", "trends", "splits", "sched", "statcast", "board", "own"]) {
    assert.ok(!("error" in parsePlayersViewQuery({ view, slot: "H", ids: "x" })), view);
  }
});

test("anything else is refused: an unknown view, the roster's own views, a bad side, a bad id, the whole pool", () => {
  for (const view of ["log", "keeper", "stats", "", undefined]) assert.ok("error" in parsePlayersViewQuery({ view, slot: "H", ids: "x" }), String(view));
  assert.ok("error" in parsePlayersViewQuery({ view: "z", slot: "X", ids: "x" }));
  assert.ok("error" in parsePlayersViewQuery({ view: "z", slot: "H", ids: "a;drop" }));
  const many = Array.from({ length: PLAYERS_VIEW_MAX_IDS + 1 }, (_, i) => `p${i}`).join(",");
  assert.ok("error" in parsePlayersViewQuery({ view: "z", slot: "H", ids: many }));
  const page = Array.from({ length: PLAYERS_VIEW_MAX_IDS }, (_, i) => `p${i}`).join(",");
  assert.ok(!("error" in parsePlayersViewQuery({ view: "z", slot: "H", ids: page })));
});
