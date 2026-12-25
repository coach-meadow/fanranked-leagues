import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { fetchQsMap, getQualityStarts, getQualityStartsReport, qsInWindow, QS_RETRY_MS } from "./qualityStarts";

/** A statsapi people payload: every id gets a QS (6.0 IP, 3 ER), a non-QS start (5.2 IP) and a relief outing. */
function peoplePayload(ids: number[], season: number) {
  return {
    people: ids.map((id) => ({
      id,
      stats: [{ splits: [
        { date: `${season}-04-01`, stat: { gamesStarted: 1, inningsPitched: "6.0", earnedRuns: 3 } },
        { date: `${season}-04-07`, stat: { gamesStarted: 1, inningsPitched: "5.2", earnedRuns: 1 } },
        { date: `${season}-04-09`, stat: { gamesStarted: 0, inningsPitched: "1.0", earnedRuns: 0 } },
      ] }],
    })),
  };
}

const idsOf = (url: string) => (/personIds=([\d,]+)/.exec(url)?.[1] ?? "").split(",").filter(Boolean).map(Number);

/** Stubs global fetch; `fail(ids)` returns a status to answer with, "throw" to reject, or null to answer 200. */
function stubStatsapi(season: number, fail: (ids: number[], call: number) => number | "throw" | null = () => null) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const ids = idsOf(url);
    const f = fail(ids, calls.length);
    if (f === "throw") throw new Error("socket hang up");
    if (f != null) return new Response("busy", { status: f });
    return new Response(JSON.stringify(peoplePayload(ids, season)), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

/** Silences the expected failure warnings while a test runs. */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const warn = console.warn;
  console.warn = () => {};
  try { return await fn(); } finally { console.warn = warn; }
}

const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

test("a complete fetch reads every start in 75-id chunks and reports nothing failed", async () => {
  const s = stubStatsapi(2031);
  try {
    const ids = range(1000, 80);
    const got = await fetchQsMap(2031, ids);
    assert.equal(s.calls.length, 2);
    assert.equal(s.calls[0], `https://statsapi.mlb.com/api/v1/people?personIds=${ids.slice(0, 75).join(",")}&hydrate=stats(group=[pitching],type=[gameLog],season=2031)`);
    assert.deepEqual(idsOf(s.calls[1]), ids.slice(75));
    assert.deepEqual(got.failed, []);
    assert.equal(got.map.size, 80);
    assert.deepEqual(got.map.get(1000), { total: 1, starts: [{ date: "2031-04-01", qs: true }, { date: "2031-04-07", qs: false }] });
  } finally {
    s.restore();
  }
});

test("a non-ok chunk is reported failed, not read as zero quality starts", async () => {
  const s = stubStatsapi(2032, (ids) => (ids.includes(2000) ? 503 : null));
  try {
    const ids = range(2000, 80);
    const got = await quietly(() => fetchQsMap(2032, ids));
    assert.deepEqual(got.failed, ids.slice(0, 75));
    assert.equal(got.map.size, 5);
    assert.ok(!got.map.has(2000));
    assert.equal(got.map.get(2075)?.total, 1);
  } finally {
    s.restore();
  }
});

test("a chunk that throws is reported failed", async () => {
  const s = stubStatsapi(2033, () => "throw");
  try {
    const got = await quietly(() => fetchQsMap(2033, [3000, 3001]));
    assert.deepEqual(got.failed, [3000, 3001]);
    assert.equal(got.map.size, 0);
  } finally {
    s.restore();
  }
});

test("the season cache reports a failed chunk and retries only those ids once the retry wait has passed", async () => {
  const s = stubStatsapi(2034, (ids, call) => (call === 1 && ids.includes(4000) ? 500 : null));
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2034, 5, 1) });
  try {
    const ids = range(4000, 80);
    const first = await quietly(() => getQualityStartsReport(2034, ids));
    assert.equal(s.calls.length, 2);
    assert.deepEqual(first.failed, ids.slice(0, 75));
    assert.ok(!first.map.has(4000));
    assert.equal(first.map.get(4079)?.total, 1);

    mock.timers.tick(QS_RETRY_MS - 1);
    const waiting = await getQualityStartsReport(2034, ids);
    assert.equal(s.calls.length, 2, "no request while the failed ids wait out the retry window");
    assert.deepEqual(waiting.failed, ids.slice(0, 75), "still reported unread");

    mock.timers.tick(1);
    const second = await getQualityStartsReport(2034, ids);
    assert.equal(s.calls.length, 3, "one more request, for the failed chunk only");
    assert.deepEqual(idsOf(s.calls[2]), ids.slice(0, 75));
    assert.deepEqual(second.failed, []);
    assert.equal(second.map.get(4000)?.total, 1);

    await getQualityStartsReport(2034, ids);
    assert.equal(s.calls.length, 3, "nothing left to fetch");
  } finally {
    mock.timers.reset();
    s.restore();
  }
});

test("getQualityStarts still returns the map, cached across calls once every id is read", async () => {
  const s = stubStatsapi(2035);
  try {
    const map = await getQualityStarts(2035, [5000, 5001, Number.NaN]);
    assert.ok(map instanceof Map);
    assert.equal(map.get(5000)?.total, 1);
    assert.equal(map.get(5001)?.total, 1);
    assert.deepEqual(idsOf(s.calls[0]), [5000, 5001]);
    const again = await getQualityStarts(2035, [5001]);
    assert.equal(s.calls.length, 1);
    assert.equal(again.get(5001)?.total, 1);
  } finally {
    s.restore();
  }
});

test("a caller whose pool overlaps a fetch in flight waits for it instead of refetching", async () => {
  const s = stubStatsapi(2036, (ids, call) => (call === 1 ? 502 : null));
  try {
    const [a, b] = await quietly(() => Promise.all([
      getQualityStartsReport(2036, [6000, 6001]),
      getQualityStartsReport(2036, [6001, 6002]),
    ]));
    // The first call's chunk failed; the second only fetched 6002 and still sees 6001 unread.
    assert.deepEqual(s.calls.map(idsOf), [[6000, 6001], [6002]]);
    assert.deepEqual(a.failed, [6000, 6001]);
    assert.deepEqual(b.failed, [6001]);
    assert.equal(b.map.get(6002)?.total, 1);
  } finally {
    s.restore();
  }
});

test("a fully cached pool returns at once while another caller's retry is in flight", async () => {
  // Ids 7010-7011 hit a statsapi that answers 503 after 200ms; 7000-7001 read fine and stay cached.
  const original = globalThis.fetch;
  const calls: number[][] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const ids = idsOf(String(input));
    calls.push(ids);
    if (ids.some((id) => id >= 7010)) {
      await new Promise((r) => setTimeout(r, 200));
      return new Response("busy", { status: 503 });
    }
    return new Response(JSON.stringify(peoplePayload(ids, 2037)), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2037, 5, 1) });
  try {
    await quietly(async () => {
      await getQualityStartsReport(2037, [7000, 7001]);
      await getQualityStartsReport(2037, [7010, 7011]);
      mock.timers.tick(QS_RETRY_MS);
      const retry = getQualityStartsReport(2037, [7010, 7011]);
      let retrySettled = false;
      void retry.then(() => { retrySettled = true; });
      const cached = await getQualityStartsReport(2037, [7000, 7001]);
      assert.equal(retrySettled, false, "the cached pool did not wait for the retry");
      assert.deepEqual(cached.failed, []);
      assert.equal(cached.map.get(7000)?.total, 1);
      const retried = await retry;
      assert.deepEqual(retried.failed, [7010, 7011]);
    });
    assert.deepEqual(calls, [[7000, 7001], [7010, 7011], [7010, 7011]]);
  } finally {
    mock.timers.reset();
    globalThis.fetch = original;
  }
});

test("each season keeps its own cache: reading a past season does not refetch the live one", async () => {
  const s = stubStatsapi(2040);
  try {
    await getQualityStarts(2040, [8000, 8001]);
    await getQualityStarts(2039, [8000]);
    const live = await getQualityStarts(2040, [8000, 8001]);
    const past = await getQualityStarts(2039, [8000]);
    assert.deepEqual(s.calls.map(idsOf), [[8000, 8001], [8000]], "one read per season, none repeated");
    assert.ok(s.calls[0].includes("season=2040") && s.calls[1].includes("season=2039"));
    assert.equal(live.get(8001)?.total, 1);
    assert.equal(past.get(8000)?.total, 1);
    assert.notEqual(live, past, "two seasons, two maps");
  } finally {
    s.restore();
  }
});

test("a window counts the quality starts between its two dates, never one after it ends", () => {
  const entry = { total: 3, starts: [
    { date: "2026-08-01", qs: true }, { date: "2026-08-08", qs: true }, { date: "2026-08-13", qs: false }, { date: "2026-08-20", qs: true },
  ] };
  assert.equal(qsInWindow(entry, "2026-08-08", "2026-08-14"), 1);
  assert.equal(qsInWindow(entry, "2026-08-01", "2026-08-20"), 3, "both ends count");
  assert.equal(qsInWindow(undefined, "2026-08-01", "2026-08-20"), 0);
});
