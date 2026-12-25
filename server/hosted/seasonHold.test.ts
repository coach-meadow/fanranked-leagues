/** How long the season-long lineup reads are held, and who waits for a new one. */
import { mock, test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { seasonHold, HOLD_STALE_MS } from "./optimalLineup";
import { bumpLeague } from "./leagueReadCache";

const MIN = 60_000;
let now = Date.parse("2026-07-01T16:00:00Z");
mock.method(Date, "now", () => now);
afterEach(() => { now += 24 * 60 * MIN; });
const settle = () => new Promise<void>((r) => setImmediate(r));

function counted(league: { id: string; visibility?: string }) {
  const hold = seasonHold<number>();
  const c = { computes: 0, fail: false, read: () => hold.read(league, `${league.id}|k`, async () => { c.computes++; if (c.fail) throw new Error("no database"); return c.computes; }) };
  return c;
}

test("a league's answer is fresh for ten minutes, then the last one serves while a new one is worked out", async () => {
  const c = counted({ id: "hold-real" });
  assert.equal(await c.read(), 1);
  now += 9 * MIN;
  assert.equal(await c.read(), 1);
  assert.equal(c.computes, 1);
  now += 2 * MIN;
  assert.deepEqual(await Promise.all([c.read(), c.read()]), [1, 1], "nobody waits");
  await settle();
  assert.equal(c.computes, 2, "one refresh for both");
  assert.equal(await c.read(), 2);
  now += HOLD_STALE_MS;
  assert.equal(await c.read(), 3, "too old to show: this one waits");
});

test("a failed refresh keeps the last answer, and a failed first read is not held", async () => {
  const c = counted({ id: "hold-fails" });
  c.fail = true;
  await assert.rejects(c.read());
  c.fail = false;
  assert.equal(await c.read(), 2);
  now += 11 * MIN;
  c.fail = true;
  const log = mock.method(console, "error", () => undefined);
  assert.equal(await c.read(), 2);
  await settle();
  assert.equal(log.mock.callCount(), 1);
  log.mock.restore();
  assert.equal(await c.read(), 2);
});

test("a sample league's answer is held for hours, until a write to it", async () => {
  const c = counted({ id: "hold-sample", visibility: "sample" });
  await c.read();
  now += 5 * 60 * MIN;
  assert.equal(await c.read(), 1);
  bumpLeague("another");
  assert.equal(await c.read(), 1);
  bumpLeague("hold-sample");
  assert.equal(await c.read(), 2);
});
