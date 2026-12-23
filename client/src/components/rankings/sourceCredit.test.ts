import { test } from "node:test";
import assert from "node:assert/strict";
import { creditableSources, sourcePageUrl } from "./sourceCredit";

test("creditableSources: keeps every source that has a page of its own, in order", () => {
  const sources = [
    { name: "HarryKnowsBall", url: "https://harryknowsball.com/rankings" },
    { name: "FantraxHQ Dynasty", url: "https://fantraxhq.com/fantasy-baseball-dynasty-rankings/" },
  ];
  assert.deepEqual(creditableSources(sources), sources);
});

test("creditableSources: leaves out a source with nothing to link to", () => {
  const kept = creditableSources([
    { name: "Uploaded List", url: null },
    { name: "No Url" },
    { name: "Internal", url: "/rankings/source/internal" },
    { name: "HarryKnowsBall", url: "https://harryknowsball.com/rankings" },
  ]);
  assert.deepEqual(kept.map((s) => s.name), ["HarryKnowsBall"]);
});

test("sourcePageUrl: the source's own page, or null when there is none", () => {
  assert.equal(sourcePageUrl("https://harryknowsball.com/rankings"), "https://harryknowsball.com/rankings");
  assert.equal(sourcePageUrl("/rankings/source/internal"), null);
  assert.equal(sourcePageUrl(""), null);
  assert.equal(sourcePageUrl(null), null);
  assert.equal(sourcePageUrl(undefined), null);
});
