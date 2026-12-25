import { test } from "node:test";
import assert from "node:assert/strict";
import { entryImporters, loadedWith, packChunks, staysInEntry, type BuiltChunk, type EntrySource } from "./packChunks";

type Spec = Partial<BuiltChunk> & { size: number };
/** A build with one entry: `pages` are the files it can load later. */
function built(pages: string[], files: Record<string, Spec>): Map<string, BuiltChunk> {
  const all: Record<string, Spec> = { entry: { size: 100_000, isEntry: true, dynamicImports: pages }, ...files };
  return new Map(Object.entries(all).map(([name, c]) => [name, { name, isEntry: false, imports: [], dynamicImports: [], ...c }]));
}
const joined = (chunks: Map<string, BuiltChunk>) => packChunks(chunks).map((files) => [...files].sort().join("+")).sort();

test("small files the same pages need are joined", () => {
  const chunks = built(["home", "team"], { home: { size: 40_000, imports: ["a", "b", "c"] }, team: { size: 40_000, imports: ["a", "b", "c"] }, a: { size: 500 }, b: { size: 700 }, c: { size: 900 } });
  assert.deepEqual(joined(chunks), ["a+b+c"]);
});

test("a page is not handed another page's large file to save a request", () => {
  const chunks = built(["home", "team"], { home: { size: 40_000, imports: ["shared"] }, team: { size: 40_000, imports: ["shared", "rules"] }, shared: { size: 30_000 }, rules: { size: 30_000 } });
  assert.deepEqual(packChunks(chunks).filter((files) => files.includes("shared") && files.length > 1), []);
});

test("the entry, what loads with it, vendor files and files with a stylesheet stay as they are", () => {
  const chunks = built(["home", "team"], {
    home: { size: 9000, imports: ["react", "charts", "styled", "x", "y"] }, team: { size: 9000, imports: ["react", "charts", "styled", "x", "y"] },
    react: { size: 100, fixed: true }, charts: { size: 100, fixed: true }, styled: { size: 100, hasCss: true }, x: { size: 100 }, y: { size: 100 }, core: { size: 100 },
  });
  chunks.get("entry")!.imports = ["react", "core"];
  const moved = packChunks(chunks).flat();
  for (const kept of ["entry", "react", "core", "charts", "styled"]) assert.ok(!moved.includes(kept), kept);
  assert.ok(moved.includes("x") && moved.includes("y"));
});

test("a file on a page that does not have a stylesheet is never joined to one that brings it", () => {
  const chunks = built(["home", "team"], { home: { size: 9000, imports: ["a"] }, team: { size: 9000, imports: ["a", "b"] }, a: { size: 100 }, b: { size: 100, imports: ["styled"] }, styled: { size: 100, hasCss: true } });
  assert.ok(!packChunks(chunks).some((files) => files.includes("a") && files.includes("b")));
});

test("no two files end up importing each other", () => {
  // a loads mid, mid loads b: joining a and b without mid would make a ring.
  const uses = ["a", "mid", "b", "c", "d"];
  const chunks = built(["home", "team"], {
    home: { size: 20_000, imports: uses }, team: { size: 20_000, imports: uses },
    a: { size: 100, imports: ["mid"] }, mid: { size: 100, imports: ["b"], fixed: true }, b: { size: 100 }, c: { size: 100, imports: ["b"] }, d: { size: 100, imports: ["a"] },
  });
  const plan = packChunks(chunks);
  assert.ok(plan.length, "something is joined, or this proves nothing");
  const fileOf = (f: string) => plan.find((files) => files.includes(f))?.[0] ?? f;
  const packed = new Map(Array.from(new Set(Array.from(chunks.keys()).map(fileOf))).map((g) => {
    const imports = Array.from(chunks.keys()).filter((f) => fileOf(f) === g).flatMap((f) => chunks.get(f)!.imports.map(fileOf));
    return [g, { imports: Array.from(new Set(imports)).filter((i) => i !== g) }];
  }));
  for (const [g, { imports }] of Array.from(packed)) assert.ok(!loadedWith(packed, imports).has(g), `${g} reaches itself`);
});

/** The entry file's sources: who imports each, "pages" for one that page edits change, "lazy" for one loaded lazily itself. */
const sources = (list: Record<string, [importers: string[], kind?: "pages" | "lazy"]>) =>
  new Map(Object.entries(list).map(([id, [importers, kind]]): [string, EntrySource] => [id, { importers, changesWithPages: kind === "pages", loadedLazily: kind === "lazy" }]));

test("the entry keeps the lazy pages' names, the stylesheet and what leads to them, and gives up the rest", () => {
  const stays = staysInEntry(sources({
    "index.html": [[]], main: [["index.html"]], "index.css": [["main"], "pages"], App: [["main"], "pages"], BannerGate: [["App"], "pages"], Gates: [["App"]], BugGate: [["Gates"], "pages"],
    header: [["App", "pages/Home"]], toaster: [["App"]], queryClient: [["main", "App", "BugGate", "header"]],
  }));
  assert.deepEqual([...stays].sort(), ["App", "BannerGate", "BugGate", "Gates", "index.css", "index.html", "main"]);
});

test("a source that page edits change leaves the entry when a page, or a file that left, imports it", () => {
  const stays = staysInEntry(sources({
    main: [[]], App: [["main"], "pages"], SignIn: [["App", "pages/Home"], "pages"], header: [["App", "pages/Home"]], Menu: [["header"], "pages"], Both: [["App"], "lazy"], Under: [["Both"], "pages"],
    ringA: [["App", "ringB"], "pages"], ringB: [["ringA"]],
  }));
  assert.deepEqual([...stays].sort(), ["App", "main"]);
});

test("a file that imports the entry, or loads part of it lazily, is named", () => {
  const entry = { imports: ["app.js"], lazy: [], entry: true as const };
  const app = { imports: [], lazy: [] };
  assert.deepEqual(entryImporters(new Map(Object.entries({ "index.js": entry, "app.js": app, "home.js": { imports: ["app.js"], lazy: ["Home.tsx"] } }))), []);
  assert.deepEqual(entryImporters(new Map(Object.entries({ "index.js": entry, "app.js": app, "home.js": { imports: ["index.js"], lazy: ["Home.tsx"] } }))), ["home.js"]);
  assert.deepEqual(entryImporters(new Map(Object.entries({ "index.js": { ...entry, lazy: ["Home.tsx"] }, "app.js": app }))), ["index.js"]);
});
