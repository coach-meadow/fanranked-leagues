import { test } from "node:test";
import assert from "node:assert/strict";
import { STANDARD_SHAPE, leagueOfShape, readValuesQuery, shapeOfLeague, valuesQuery, type LeagueShape } from "./valuesApi";

const readBack = (season: number, shape: LeagueShape) => readValuesQuery(Object.fromEntries(new URLSearchParams(valuesQuery(season, shape))));

test("a league's settings survive the trip through the address", () => {
  const shape = shapeOfLeague({ teamCount: 14, settings: { scoring: { format: "points" }, auction: { budget: 500 }, roster: { slots: { C: 1, OF: 4, SP: 5, RP: 2, BN: 6, IL: 3 } } } });
  assert.deepEqual(shape, { teams: 14, budget: 500, scoring: "points", slots: { C: 1, OF: 4, SP: 5, RP: 2, BN: 6 } });
  assert.deepEqual(readBack(2027, shape), { season: 2027, shape });
  assert.deepEqual(shapeOfLeague({ teamCount: shape.teams, settings: leagueOfShape(shape, 2027).settings }), shape);
});

test("every league a site can hold makes a query the API takes", () => {
  for (const league of [{}, { teamCount: 2 }, { teamCount: 99, settings: { auction: { budget: 0 } } }, { teamCount: null, settings: null }]) {
    const shape = shapeOfLeague(league);
    assert.deepEqual(readBack(2027, shape), { season: 2027, shape }, JSON.stringify(league));
  }
});

test("a season alone means a standard league; anything unreadable is named", () => {
  assert.deepEqual(readValuesQuery({ season: "2027" }), { season: 2027, shape: STANDARD_SHAPE });
  const problem = (query: unknown) => (readValuesQuery(query) as { problem: string }).problem;
  assert.equal(problem({}), "Say which season.");
  assert.match(problem({ season: "next" }), /^season must/);
  assert.match(problem({ season: "2027", teams: "3" }), /^teams must be 4 to 30/);
  assert.match(problem({ season: "2027", teams: ["12", "10"] }), /./);
  for (const slots of ["C", "C:1:2", "C:1,C:2", "C:-1", "QB:1"]) assert.match(problem({ season: "2027", slots }), /^slots must read like/, slots);
});
