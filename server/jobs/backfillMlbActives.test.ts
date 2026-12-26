import { test } from "node:test";
import assert from "node:assert/strict";
import { runWithClock } from "../lib/clock";
import { runBackfillMlbActives } from "./backfillMlbActives";

test("the weekly actives backfill reads the season it runs in, not the one the process started in", async () => {
  const urls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/teams?")) return new Response(JSON.stringify({ teams: [] }), { status: 200 });
    throw new Error("stop here");
  }) as typeof fetch;
  try {
    // A server up since the winter runs the March backfill: the new season's list, not last year's.
    await assert.rejects(runWithClock(Date.parse("2027-03-08T09:00:00Z"), () => runBackfillMlbActives({ apply: false })), /stop here/);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(urls.length >= 2, "read the teams, then the players");
  for (const url of urls) assert.match(url, /season=2027/);
});
