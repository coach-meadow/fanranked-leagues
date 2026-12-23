/**
 * DC1: the live room takes the server's queue when it changes from outside the room, and knows its own
 * saves when they come back (liveQueueSync.ts).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rememberSent, serverQueueNews, SENT_QUEUES_KEPT } from "./liveQueueSync";

test("DC1: a new team to act for always brings its own queue", () => {
  assert.equal(serverQueueNews({ owner: "A", queue: ["x", "y"] }, { owner: "B", queue: ["z"] }, []), "adopt");
  assert.equal(serverQueueNews({ owner: "A", queue: ["x"] }, { owner: "B", queue: ["x"] }, ["x"]), "adopt", "even a list that reads the same");
});

test("DC1: a queue saved on another screen is taken; the room's own save coming back is not news", () => {
  const seen = { owner: "A", queue: ["x", "y"] };
  assert.equal(serverQueueNews(seen, { owner: "A", queue: ["x", "y"] }, []), "same");
  assert.equal(serverQueueNews(seen, { owner: "A", queue: ["y", "x"] }, []), "adopt", "the app reordered it");
  const sent = rememberSent(rememberSent([], ["y", "x"]), ["y", "x", "z"]);
  assert.equal(serverQueueNews(seen, { owner: "A", queue: ["y", "x"] }, sent), "own", "an earlier save of this room landing late");
  assert.equal(serverQueueNews(seen, { owner: "A", queue: ["y", "x", "z"] }, sent), "own");
});

test("DC1: the room remembers its last few saves only", () => {
  let sent: string[] = [];
  for (let i = 0; i < SENT_QUEUES_KEPT + 3; i++) sent = rememberSent(sent, [`p${i}`]);
  assert.equal(sent.length, SENT_QUEUES_KEPT);
  assert.equal(sent[0], "p3");
});
