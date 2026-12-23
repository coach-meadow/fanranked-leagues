import { test } from "node:test";
import assert from "node:assert/strict";
import { staticCacheControl } from "./staticCacheControl";

test("only hashed assets and fonts are immutable for a year", () => {
  assert.equal(staticCacheControl("assets/index-Bx12abCd.js"), "public, max-age=31536000, immutable");
  assert.equal(staticCacheControl("assets\\vendor-9f8e7d.css"), "public, max-age=31536000, immutable", "Windows separators");
  assert.equal(staticCacheControl("fonts/card/Inter.woff2"), "public, max-age=31536000, immutable");
});

test("the service worker and manifest always revalidate", () => {
  assert.equal(staticCacheControl("sw.js"), "no-cache");
  assert.equal(staticCacheControl("manifest.webmanifest"), "no-cache");
});

test("HTML revalidates on every load", () => {
  assert.equal(staticCacheControl("index.html"), "public, max-age=0, must-revalidate");
});

test("unhashed public files are fresh a day and served stale for a week", () => {
  for (const f of ["favicon.ico", "favicon.png", "og-image.png", "samples/league.jpg", "icons/icon-192.png", "logos/fanranked.svg", "teams/nyy.png", "demo/chatgpt.mp4"]) {
    assert.equal(staticCacheControl(f), "public, max-age=86400, stale-while-revalidate=604800", f);
  }
});
