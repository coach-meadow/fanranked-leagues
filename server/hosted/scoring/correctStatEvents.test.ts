import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb, logStatements } from "../testDb";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { appendStatEvents, correctStatEvent, correctStatEvents } from "./ledger";

const STATS = ["H", "HR", "HR_DIST", "R", "RBI", "AB", "IP_OUTS"];
const rowsOf = async (db: any) => (await db.select({
  key: hostedScoringEvents.sourceEventKey, date: hostedScoringEvents.gameDate, game: hostedScoringEvents.gamePk,
  player: hostedScoringEvents.playerId, stat: hostedScoringEvents.stat, value: hostedScoringEvents.value, reverses: hostedScoringEvents.reversesKey,
}).from(hostedScoringEvents)).sort((a: any, b: any) => (a.key < b.key ? -1 : 1));

test("correctStatEvents: a run writes the same rows as one correction at a time, in a handful of queries", async () => {
  const [{ db: one, client: oneClient }, { db: many, client: manyClient }] = [await createTestDb(), await createTestDb()] as any[];
  const events = [["2026-07-01", 1], ["2026-07-01", 2], ["2026-07-02", 3]].flatMap(([gameDate, gamePk]) =>
    Array.from({ length: 12 }, (_, p) => p).flatMap((p) => STATS.map((stat) => ({
      sourceEventKey: `${gamePk}:p${p}:${stat}`, gameDate: String(gameDate), gamePk: Number(gamePk), playerId: `p${p}`, stat, value: 1,
    }))));
  await appendStatEvents(one, events);
  await appendStatEvents(many, events);
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let run = 0; run < 12; run++) {
    // Moves up and down, a zero, a value that has not moved, and a key the ledger never had.
    const targets = events.filter(() => random() < 0.3).map((e) => ({ key: e.sourceEventKey, value: Math.floor(random() * 5) }));
    targets.push({ key: `99:p1:HR`, value: 2 });
    const applied: string[] = [];
    for (const t of targets) if ((await correctStatEvent(one, t.key, t.value)).applied) applied.push(t.key);
    assert.deepEqual(Array.from(await correctStatEvents(many, targets)).sort(), applied.sort());
    assert.deepEqual(await correctStatEvents(many, targets), new Set(), "the same run again writes nothing");
  }
  const rows = await rowsOf(many);
  assert.deepEqual(rows, await rowsOf(one));
  assert.ok(rows.some((r: any) => r.key.endsWith(":rev:4")), "keys moved several times");

  const moved = events.map((e) => ({ key: e.sourceEventKey, value: 9 }));
  const [seenOne, seenMany] = [logStatements(oneClient), logStatements(manyClient)];
  for (const t of moved) await correctStatEvent(one, t.key, t.value);
  await correctStatEvents(many, moved);
  assert.ok(seenOne.length >= moved.length * 3, `${seenOne.length} statements one at a time`);
  assert.ok(seenMany.length > 0 && seenMany.length <= 6, `${seenMany.length} statements for the run`);
  assert.deepEqual(await rowsOf(many), await rowsOf(one));
});
