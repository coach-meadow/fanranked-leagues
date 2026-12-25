/** The watch list a browser keeps, against a stand-in server: a flip sends one player, never the browser's own list. */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };

let server: string[] = [];
let refuse = false;
let max = 60;
const sent: any[] = [];
mock.module("@/lib/queryClient", { namedExports: { apiRequest: async (method: string, _url: string, body?: any) => {
  if (method === "PUT") {
    sent.push(body);
    if (refuse) throw new Error("403: no");
    if (body.watched && !server.includes(body.playerId)) server = [...server, body.playerId].slice(0, max);
    if (!body.watched) server = server.filter((id) => id !== body.playerId);
  }
  const ids = [...server];
  return { json: async () => ({ ids }) };
} } });
const { syncWatchlist, toggleWatch, watchedIds } = await import("./watchlist");
const settled = () => new Promise((r) => setTimeout(r, 0));
const list = (id: string) => Array.from(watchedIds(id)).sort();

beforeEach(() => { store.clear(); sent.length = 0; server = []; refuse = false; max = 60; });

test("watching from a browser that never loaded the list keeps everyone already watched", async () => {
  server = ["p1", "p2"];
  assert.equal(toggleWatch("new-phone", "p3"), true);
  await settled();
  assert.deepEqual(sent, [{ playerId: "p3", watched: true }]);
  assert.deepEqual(server, ["p1", "p2", "p3"]);
  assert.deepEqual(list("new-phone"), ["p1", "p2", "p3"], "the browser now has the whole list");
});

test("two quick flips both stand", async () => {
  toggleWatch("quick", "p1"); toggleWatch("quick", "p2");
  assert.deepEqual(list("quick"), ["p1", "p2"]);
  await settled();
  assert.deepEqual(list("quick"), ["p1", "p2"]);
});

test("a list still loading does not undo a flip made meanwhile", async () => {
  server = ["p1"];
  const loading = syncWatchlist("loading");
  toggleWatch("loading", "p2");
  await loading; await settled();
  assert.deepEqual(list("loading"), ["p1", "p2"]);
});

test("a refused flip is undone and says why; so is one past the limit", async () => {
  const said: string[] = [];
  refuse = true;
  toggleWatch("refused", "p1", (e) => said.push((e as Error).message));
  await settled();
  assert.deepEqual(list("refused"), []);
  refuse = false; server = ["p1"]; max = 1;
  toggleWatch("refused", "p2", (e) => said.push((e as Error).message));
  await settled();
  assert.deepEqual(list("refused"), ["p1"]);
  assert.deepEqual(said, ["403: no", "Your watch list is full."]);
});
