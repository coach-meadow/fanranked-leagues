/**
 * The league read cache's kept values (keepLastMs) are bounded per read name: Season Points' top scorers, stored for
 * every league a phone opens, used to share one budget of 100 with League History's trades and push them out, so
 * History went cold. Each name now keeps its own MAX_KEPT_PER_NAME, and MAX_KEPT_TOTAL still caps them all.
 * In memory only: no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bumpAllLeagues, bumpLeague, cachedLeagueRead, keptReadAt, MAX_KEPT_PER_NAME, MAX_KEPT_TOTAL, resetLeagueReadCache } from "./leagueReadCache";

/** The two reads that keep values today, with their names and how long each keeps (tradeHistory.ts, appTeamFields.ts). */
const HISTORY = { name: "trade-history", keepLastMs: 7 * 24 * 3_600_000 };
const SCORERS = { name: "app-top-scorers", keepLastMs: 6 * 3_600_000 };

let clock = 1_000_000_000;
const now = () => clock;
/** Store a kept value for (read, league) through a real compute. */
const store = (read: { name: string; keepLastMs: number }, leagueId: string, value: unknown = leagueId) =>
  cachedLeagueRead(read.name, leagueId, [], { ttlMs: 60_000, keepLastMs: read.keepLastMs, now }, async () => value);
const keptCount = (name: string, leagueIds: string[]) => leagueIds.filter((id) => keptReadAt(name, id) != null).length;
const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

test("filling one read name never pushes out another's kept values: League History stays warm under many top-scorer reads", async () => {
  resetLeagueReadCache();
  await store(HISTORY, "H1", "history of H1");
  await store(HISTORY, "H2", "history of H2");
  const scorerLeagues = ids("S", MAX_KEPT_PER_NAME + 50);
  for (const id of scorerLeagues) { clock += 10; await store(SCORERS, id); }

  assert.notEqual(keptReadAt(HISTORY.name, "H1"), null, "History's kept value survived");
  assert.notEqual(keptReadAt(HISTORY.name, "H2"), null);
  // After a bump, History answers its kept value at once: no cold build.
  bumpAllLeagues();
  let builds = 0;
  const read = await cachedLeagueRead(HISTORY.name, "H1", [], { ttlMs: 60_000, keepLastMs: HISTORY.keepLastMs, now }, async () => { builds++; return "rebuilt"; });
  assert.equal(read, "history of H1");
  assert.equal(builds, 0, "History was not cold");

  // The flooding name keeps its own budget, its least recently stored going first.
  assert.equal(keptCount(SCORERS.name, scorerLeagues), MAX_KEPT_PER_NAME);
  assert.equal(keptReadAt(SCORERS.name, scorerLeagues[0]), null, "the oldest top-scorer value went");
  assert.equal(keptReadAt(SCORERS.name, scorerLeagues[49]), null);
  assert.notEqual(keptReadAt(SCORERS.name, scorerLeagues[50]), null);
  assert.notEqual(keptReadAt(SCORERS.name, scorerLeagues.at(-1)!), null);
});

test("a value stored again counts as the newest in its name, so it outlives values stored after its first store", async () => {
  resetLeagueReadCache();
  const leagues = ids("R", MAX_KEPT_PER_NAME);
  for (const id of leagues) { clock += 10; await store(SCORERS, id); }
  // R0 is read again: its compute stores it as the newest.
  bumpLeague("R0");
  await cachedLeagueRead(SCORERS.name, "R0", [], { ttlMs: 60_000, keepLastMs: SCORERS.keepLastMs, now, force: true }, async () => "R0 again");
  clock += 10;
  await store(SCORERS, "R-new");
  assert.notEqual(keptReadAt(SCORERS.name, "R0"), null, "stored again, so not the oldest");
  assert.equal(keptReadAt(SCORERS.name, "R1"), null, "R1 was the oldest");
  assert.equal(keptCount(SCORERS.name, [...leagues, "R-new"]), MAX_KEPT_PER_NAME);
});

test("every name together stays within MAX_KEPT_TOTAL: past it the name holding the most gives up its oldest", async () => {
  resetLeagueReadCache();
  const read = (i: number) => ({ name: `read-${i}`, keepLastMs: 3_600_000 });
  const full = MAX_KEPT_TOTAL / MAX_KEPT_PER_NAME;
  const leagues = ids("T", MAX_KEPT_PER_NAME);
  for (let i = 0; i < full; i++) for (const id of leagues) { clock += 1; await store(read(i), id); }
  const total = () => Array.from({ length: full + 2 }, (_, i) => keptCount(read(i).name, [...leagues, "late"])).reduce((a, b) => a + b, 0);
  assert.equal(total(), MAX_KEPT_TOTAL, "every name at its own cap, together at the total");

  // One more name: its value stays, and the first of the fullest names gives up its oldest.
  clock += 1;
  await store(read(full), "late");
  assert.notEqual(keptReadAt(read(full).name, "late"), null, "the new name's value is kept");
  assert.equal(keptReadAt(read(0).name, "T0"), null, "the fullest name's oldest went");
  assert.notEqual(keptReadAt(read(0).name, "T1"), null);
  assert.equal(total(), MAX_KEPT_TOTAL);

  // However many names store, the total holds.
  for (const id of leagues) { clock += 1; await store(read(full + 1), id); }
  assert.equal(total(), MAX_KEPT_TOTAL);
  for (let i = 0; i <= full + 1; i++) assert.ok(keptCount(read(i).name, [...leagues, "late"]) <= MAX_KEPT_PER_NAME);
});

test("a name's values older than its keepLastMs still go when it stores, and leave the other names alone", async () => {
  resetLeagueReadCache();
  await store(HISTORY, "H1");
  await store(SCORERS, "S1");
  clock += SCORERS.keepLastMs;
  await store(SCORERS, "S2");
  assert.equal(keptReadAt(SCORERS.name, "S1"), null, "past six hours");
  assert.notEqual(keptReadAt(SCORERS.name, "S2"), null);
  assert.notEqual(keptReadAt(HISTORY.name, "H1"), null, "History keeps a week");
});
