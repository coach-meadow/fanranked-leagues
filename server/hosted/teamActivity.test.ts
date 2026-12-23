/**
 * The standings' waiver column (W018): a FAAB league reports each team's FAAB left, and a best ball league, which is
 * draft and hold, reports no waiver column at all. The FAAB read and the schema probe are mocked, so no database runs.
 *
 * Run with --experimental-test-module-mocks.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { withBestBallLeague } from "../../shared/hosted/bestBallLeague";

let faabReads = 0;
const transactionEngine = await import("./transactionEngine");
mock.module("./transactionEngine.ts", {
  namedExports: { ...transactionEngine, faabByTeam: async () => { faabReads++; return { teams: [{ franchiseId: "f1", thisSeason: 80 }, { franchiseId: "f2", thisSeason: 100 }] }; } },
});
const schemaProbe = await import("./schemaProbe");
mock.module("./schemaProbe.ts", { namedExports: { ...schemaProbe, tableExists: async () => false } });
const { teamActivity } = await import("./teamActivity");

const league = (settings: Record<string, unknown>) => ({ id: "lg1", kind: "dynasty", seasonYear: 2027, settings });
const db = {} as Parameters<typeof teamActivity>[0];

test("a FAAB league's waiver column is each team's FAAB left", async () => {
  const out = await teamActivity(db, league({ scoring: { format: "h2h_points" }, waivers: { mode: "faab" } }));
  assert.equal(out.waiver?.kind, "faab");
  assert.deepEqual(out.waiver?.byTeam, { f1: 80, f2: 100 });
});

test("a best ball league has no waiver column and reads no FAAB (W018)", async () => {
  const before = faabReads;
  // A best ball league saved before W018 still holds a FAAB waivers section; nothing reads it for moves.
  const out = await teamActivity(db, league({ ...withBestBallLeague({ scoring: { format: "points" } }), waivers: { mode: "faab" } }));
  assert.equal(out.waiver, null);
  assert.equal(faabReads, before, "no FAAB read");
  assert.deepEqual(out.moves, {});
});
