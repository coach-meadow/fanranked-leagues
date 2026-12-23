import { test } from "node:test";
import assert from "node:assert/strict";

const store = new Map<string, string>();
(globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

test("sample writes: a visitor's stop in the browser, the commissioner's go through, other leagues are untouched", async () => {
  const { setSampleMode, sampleWriteBlocked, sampleUrl, sampleToday } = await import("./sampleMode");
  const url = "/api/hosted/leagues/2600068/waivers";
  setSampleMode({ ids: ["2600068"], as: "seat-a", today: "2026-08-13", nowMs: 1 });
  assert.equal(sampleWriteBlocked(url), true);
  assert.equal(sampleWriteBlocked("/api/hosted/leagues/2600001/waivers"), false);
  setSampleMode({ ids: ["2600068"], as: null, today: "2026-08-13", nowMs: 1, commissioner: true });
  assert.equal(sampleWriteBlocked(url), false);
  assert.equal(sampleUrl(url), url, "no seat on the commissioner's requests");
  assert.equal(sampleToday(), "2026-08-13", "the commissioner reads the frozen day");
  setSampleMode(null);
  assert.equal(sampleWriteBlocked(url), false);
  assert.equal(sampleToday(), null);
});

test("a what-if is a POST that only reads: a visitor's leaves the browser, on the seat he is viewing as", async () => {
  const { setSampleMode, sampleWriteBlocked, sampleUrl } = await import("./sampleMode");
  setSampleMode({ ids: ["2600092"], as: "seat-a", today: "2026-08-14", nowMs: 1 });
  for (const path of ["front-office/what-if", "cap-books/what-if"]) {
    assert.equal(sampleWriteBlocked(`/api/hosted/leagues/2600092/${path}`), false, path);
    assert.equal(sampleUrl(`/api/hosted/leagues/2600092/${path}`), `/api/hosted/leagues/2600092/${path}?as=seat-a`);
  }
  // Every other write still stops, the ones that only look alike too.
  for (const path of ["waivers", "front-office", "front-office/what-if/save", "contracts/what-if"]) assert.equal(sampleWriteBlocked(`/api/hosted/leagues/2600092/${path}`), true, path);
  setSampleMode(null);
});
