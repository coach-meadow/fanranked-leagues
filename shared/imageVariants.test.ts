import { test } from "node:test";
import assert from "node:assert/strict";
import { parseImageVariantWidth, sizedImageUrl, imageSrcSet, supportsImageVariants } from "./imageVariants";

test("absent w means the original image", () => {
  assert.equal(parseImageVariantWidth(undefined), null);
});

test("whitelisted widths parse as themselves", () => {
  assert.equal(parseImageVariantWidth("400"), 400);
  assert.equal(parseImageVariantWidth("800"), 800);
  assert.equal(parseImageVariantWidth("1200"), 1200);
  assert.equal(parseImageVariantWidth(["800", "1200"]), 800);
});

test("anything else snaps to 400, never a new size", () => {
  for (const raw of ["", "0", "401", "1600", "4000", "-800", "abc", "800.5", "1e3", ["9999"], {}]) {
    assert.equal(parseImageVariantWidth(raw), 400, JSON.stringify(raw));
  }
});

test("sizedImageUrl appends w to our image routes only", () => {
  assert.equal(sizedImageUrl("/api/og/blog/top-10.png", 400), "/api/og/blog/top-10.png?w=400");
  assert.equal(sizedImageUrl("/api/og/blog/top-10.png?v=123", 800), "/api/og/blog/top-10.png?v=123&w=800");
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  assert.equal(sizedImageUrl(`/api/images/${id}`, 400), `/api/images/${id}?w=400`);
  // Not ours, or not a variant route: unchanged.
  assert.equal(sizedImageUrl("https://lh3.googleusercontent.com/a/x", 400), "https://lh3.googleusercontent.com/a/x");
  assert.equal(sizedImageUrl("/api/og/player-slug.png", 400), "/api/og/player-slug.png");
  assert.equal(sizedImageUrl("/api/images/not-a-uuid", 400), "/api/images/not-a-uuid");
  assert.equal(supportsImageVariants("/api/og/blog/a/b.png"), false);
});

test("imageSrcSet lists every width with its descriptor", () => {
  assert.equal(
    imageSrcSet("/api/og/blog/a.png?v=1"),
    "/api/og/blog/a.png?v=1&w=400 400w, /api/og/blog/a.png?v=1&w=800 800w, /api/og/blog/a.png?v=1&w=1200 1200w",
  );
  assert.equal(imageSrcSet("/og-image.png"), undefined);
});
