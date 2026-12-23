import test from "node:test";
import assert from "node:assert/strict";
import { signJson, verifyJson } from "./signedToken";

test("a signed token round-trips its payload", () => {
  const t = signJson({ u: "user-1", t: 5 }, "k");
  assert.deepEqual(verifyJson(t, "k"), { u: "user-1", t: 5 });
});

test("a wrong key, a wrong context or a changed payload never verifies", () => {
  const t = signJson({ u: "user-1" }, "k", "notion");
  assert.equal(verifyJson(t, "other", "notion"), null);
  assert.equal(verifyJson(t, "k", "activity"), null);
  assert.equal(verifyJson(t, "k"), null);
  const [, sig] = t.split(".");
  const forged = `${Buffer.from(JSON.stringify({ u: "user-2" })).toString("base64url")}.${sig}`;
  assert.equal(verifyJson(forged, "k", "notion"), null);
});

test("junk input returns null instead of throwing", () => {
  for (const junk of [undefined, null, "", "abc", "a.b", 42]) assert.equal(verifyJson(junk, "k"), null);
});
