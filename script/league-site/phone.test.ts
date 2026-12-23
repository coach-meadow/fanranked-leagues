import assert from "node:assert/strict";
import { mock, test } from "node:test";

mock.module("../../league-site/server/settings.ts", { namedExports: { siteFacts: () => facts } });
const { manifestFor } = await import("../../league-site/server/phone");
const facts = { name: "Elm Street", color: "#0b5d3b", logo: null as string | null, supabaseUrl: null, supabaseKey: "", email: false, ai: false, setup: false, anyoneStarts: true, source: "https://example.com/code" };

test("a phone keeps the site's own name, color and logo", () => {
  const plain = manifestFor(facts);
  assert.equal(plain.name, "Elm Street");
  assert.equal(plain.theme_color, "#0b5d3b");
  assert.deepEqual(plain.icons.map((i) => i.src), ["/icons/leagues-192.png", "/icons/leagues-512.png"]);
  assert.equal(manifestFor({ ...facts, logo: "/site/logo?v=a" }).icons[0].src, "/site/logo?v=a");
});
