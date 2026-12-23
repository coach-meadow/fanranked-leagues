/**
 * The name a downloaded file is saved under (lib/downloadFile.ts filenameFromDisposition). The Draft Kit's download
 * names its file in a Content-Disposition header, and production sends the real name in the RFC 5987 form
 * (`filename*=UTF-8''...`) beside a plain-ASCII one; the real name is the one to use.
 *
 * The module's other half fetches with the session's headers; the API client is stubbed (it reaches the Supabase
 * client, a Vite-only import) and never called here.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

mock.module("./queryClient.ts", { namedExports: { apiRequest: async () => { throw new Error("no request is made in this test"); } } });

const { filenameFromDisposition } = await import("./downloadFile");

test("the RFC 5987 name is read as production sends it for a Draft Kit", () => {
  const sample = "Fantasy Baseball Leagues 2027 Draft Kit - SCV College Dynasty League (Sample).xlsx";
  // The server's own encoding: encodeURIComponent, with the characters it leaves alone ( ' ( ) * ) escaped too.
  const encoded = "Fantasy Baseball Leagues%202027%20Draft%20Kit%20-%20SCV%20College%20Dynasty%20League%20%28Sample%29.xlsx";
  assert.equal(decodeURIComponent(encoded), sample);
  assert.equal(filenameFromDisposition(`attachment; filename="${sample}"; filename*=UTF-8''${encoded}`), sample);
  assert.equal(filenameFromDisposition(`attachment; filename*=UTF-8''${encoded}`), sample, "with no plain name beside it");
  assert.equal(filenameFromDisposition(`attachment; filename*=utf-8''${encoded}; filename="${sample}"`), sample, "whichever comes first");
});

test("the real name wins over the plain-ASCII one, which stands in for letters ASCII lacks", () => {
  const real = "Fantasy Baseball Leagues 2027 Draft Kit - Peña's League.xlsx";
  const header = `attachment; filename="Fantasy Baseball Leagues 2027 Draft Kit - Pe_a's League.xlsx"; filename*=UTF-8''${encodeURIComponent(real).replace(/'/g, "%27")}`;
  assert.equal(filenameFromDisposition(header), real);
});

test("a plain name is read when it is the only one, quoted or not", () => {
  assert.equal(filenameFromDisposition('attachment; filename="Fantasy Baseball Leagues 2027 Draft Kit - 12-Team 5x5 Roto.xlsx"'), "Fantasy Baseball Leagues 2027 Draft Kit - 12-Team 5x5 Roto.xlsx");
  assert.equal(filenameFromDisposition("attachment; filename=kit.xlsx"), "kit.xlsx");
});

test("an encoded name that cannot be decoded falls back to the plain one; no name at all is null", () => {
  assert.equal(filenameFromDisposition(`attachment; filename="kit.xlsx"; filename*=UTF-8''%E0%A4%A`), "kit.xlsx");
  assert.equal(filenameFromDisposition("attachment"), null);
  assert.equal(filenameFromDisposition(""), null);
  assert.equal(filenameFromDisposition(null), null);
  assert.equal(filenameFromDisposition(undefined), null);
});
