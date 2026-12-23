/**
 * An unknown short number, or one a signed-in visitor is not a member of, answers 404. The page then runs its own
 * league query on the same URL. On a shared cache entry that refetch put the lookup back to pending, which unmounted
 * the page, which failed the lookup, which mounted the page: 492 requests in 4 seconds from one tab.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { leagueKeys, leagueNumberLookupKey } from "./leagues.keys";

const NUMBER = "SMF2699999";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a number lookup asks for the league URL, from its own cache entry", () => {
  assert.equal(leagueNumberLookupKey(NUMBER)[0], leagueKeys.detail(NUMBER)[0]);
  assert.notDeepEqual(leagueNumberLookupKey(NUMBER), leagueKeys.detail(NUMBER));
});

test("a failed lookup does not go back to pending when the page starts its own league query", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const notFound = async () => {
    await wait(10);
    throw new Error("404");
  };

  const lookup = new QueryObserver(client, { queryKey: leagueNumberLookupKey(NUMBER), queryFn: notFound });
  const statuses: string[] = [];
  const stopLookup = lookup.subscribe((result) => statuses.push(result.status));
  await wait(40);
  assert.equal(lookup.getCurrentResult().status, "error");

  statuses.length = 0;
  const page = new QueryObserver(client, { queryKey: leagueKeys.detail(NUMBER), queryFn: notFound });
  const stopPage = page.subscribe(() => {});
  await wait(40);

  assert.equal(statuses.includes("pending"), false, statuses.join(" "));
  assert.equal(lookup.getCurrentResult().status, "error");
  stopPage();
  stopLookup();
  client.clear();
});
