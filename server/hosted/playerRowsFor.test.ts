/** playerRowsFor's age (the Cap Sheet's rows, Dec 3 2026): an added field only where asked; every other caller is unchanged. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { sql } from "drizzle-orm";
import { playerRowsFor } from "./transactions";

test("playerRowsFor: age: true adds his age (null when unknown); without it the four fields as before", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  // The test database's slim players table (testDb.ts), written with SQL as the other tests do.
  await d.execute(sql`insert into players (id, name, team, positions, age) values (${"pr-age-1"}, ${"Aged Player"}, ${"SEA"}, ${"{SS}"}::text[], ${27})`);
  await d.execute(sql`insert into players (id, name, team, positions) values (${"pr-age-2"}, ${"No Age"}, ${"NYY"}, ${"{OF}"}::text[])`);
  const withAge = await playerRowsFor(d, ["pr-age-1", "pr-age-2"], { age: true });
  assert.deepEqual(withAge["pr-age-1"], { id: "pr-age-1", name: "Aged Player", team: "SEA", positions: ["SS"], age: 27 });
  assert.equal(withAge["pr-age-2"].age, null);
  assert.deepEqual((await playerRowsFor(d, ["pr-age-1"]))["pr-age-1"], { id: "pr-age-1", name: "Aged Player", team: "SEA", positions: ["SS"] });
});
