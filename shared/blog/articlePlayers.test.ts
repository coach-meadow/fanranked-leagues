import { test } from "node:test";
import assert from "node:assert/strict";
import { buildArticlePlayerIndex, proseOf, headingsOf, type PlayerRef, type PostRef } from "./articlePlayers";

const PLAYERS: PlayerRef[] = [
  { id: "soto", name: "Juan Soto", sport: "baseball", slug: "juan-soto" },
  { id: "witt", name: "Bobby Witt Jr.", sport: "baseball", slug: "bobby-witt-jr" },
  { id: "elly", name: "Elly De La Cruz", sport: "baseball", slug: "elly-de-la-cruz" },
  { id: "gsoto", name: "Gregory Soto", sport: "baseball", slug: "gregory-soto" },
  { id: "jones1", name: "Jared Jones", sport: "baseball", slug: "jared-jones" },
  { id: "jones2", name: "Jared Jones", sport: "baseball", slug: "jared-jones-2" },
  { id: "chase", name: "Ja'Marr Chase", sport: "football", slug: "jamarr-chase" },
  { id: "allen", name: "Josh Allen", sport: "football", slug: "josh-allen" },
];

const post = (over: Partial<PostRef>): PostRef => ({
  slug: "p",
  title: "Title",
  description: "d",
  date: "2026-09-01",
  sport: "baseball",
  content: "",
  ...over,
});

test("whole-name matches in prose, suffix and accents ignored, surname alone never matches", () => {
  const idx = buildArticlePlayerIndex(
    [post({ content: "Juan Soto keeps walking. Bobby Witt Jr is the best shortstop alive. Soto again, but only by surname." })],
    PLAYERS,
  );
  assert.equal(idx.byPlayer.get("soto")?.[0].mentions, 1);
  assert.equal(idx.byPlayer.get("witt")?.[0].mentions, 1);
  assert.equal(idx.byPlayer.get("gsoto"), undefined);
  assert.equal(idx.byPlayer.get("soto")?.[0].snippet, "Juan Soto keeps walking.");
});

test("multi-token names and apostrophes match; sport keeps football names off baseball posts", () => {
  const idx = buildArticlePlayerIndex(
    [
      post({ slug: "b", content: "Elly De La Cruz stole third. Josh Allen threw four touchdowns." }),
      post({ slug: "f", sport: "football", content: "Ja'Marr Chase and Josh Allen are both first-round dynasty picks." }),
    ],
    PLAYERS,
  );
  assert.equal(idx.byPlayer.get("elly")?.[0].slug, "b");
  assert.deepEqual((idx.byPlayer.get("allen") ?? []).map((h) => h.slug), ["f"]);
  assert.equal(idx.byPlayer.get("chase")?.[0].slug, "f");
});

test("tables and code are not prose; a name only in a table does not count", () => {
  const md = "Intro paragraph about the board.\n\n| Rank | Player |\n|---|---|\n| 1 | Bobby Witt Jr. |\n\n```\nJuan Soto\n```\n";
  assert.ok(!proseOf(md).includes("Witt"));
  const idx = buildArticlePlayerIndex([post({ content: md })], PLAYERS);
  assert.equal(idx.byPlayer.size, 0);
});

test("featured: title or heading, or three mentions; otherwise mentioned", () => {
  const idx = buildArticlePlayerIndex(
    [
      post({ slug: "t", title: "Why Juan Soto is a first-round dynasty piece", content: "One line about Juan Soto." }),
      post({ slug: "h", content: "## Bobby Witt Jr. keeps climbing\n\nA note about Bobby Witt Jr." }),
      post({ slug: "m", content: "Elly De La Cruz. Elly De La Cruz. Elly De La Cruz." }),
      post({ slug: "o", content: "A passing word on Juan Soto." }),
    ],
    PLAYERS,
  );
  assert.equal(idx.byPlayer.get("soto")?.find((h) => h.slug === "t")?.featured, true);
  assert.equal(idx.byPlayer.get("witt")?.[0].featured, true);
  assert.equal(idx.byPlayer.get("elly")?.[0].featured, true);
  assert.equal(idx.byPlayer.get("soto")?.find((h) => h.slug === "o")?.featured, false);
  // Featured first regardless of date.
  assert.equal(idx.byPlayer.get("soto")?.[0].slug, "t");
  assert.deepEqual(headingsOf("## Bobby Witt Jr. keeps climbing\ntext", "T"), ["T", "Bobby Witt Jr. keeps climbing"]);
});

test("ambiguous same-sport names are skipped unless forced; frontmatter forces and excludes", () => {
  const idx = buildArticlePlayerIndex(
    [
      post({ slug: "a", content: "Jared Jones pitched well. Juan Soto walked." }),
      post({ slug: "b", content: "Jared Jones again.", players: ["jared-jones-2", "-juan-soto"] }),
    ],
    PLAYERS,
  );
  assert.equal(idx.byPlayer.get("jones1"), undefined);
  assert.equal(idx.byPlayer.get("jones2")?.[0].slug, "b");
  assert.equal(idx.byPlayer.get("jones2")?.[0].featured, true);
  assert.deepEqual((idx.byPlayer.get("soto") ?? []).map((h) => h.slug), ["a"]);
  assert.deepEqual(idx.byArticle.get("b")?.map((p) => p.id), ["jones2"]);
});

test("byArticle lists featured players first, then alphabetical", () => {
  const idx = buildArticlePlayerIndex(
    [post({ title: "Elly De La Cruz week", content: "Elly De La Cruz. Also Juan Soto and Bobby Witt Jr. once each." })],
    PLAYERS,
  );
  assert.deepEqual(idx.byArticle.get("p")?.map((p) => p.id), ["elly", "witt", "soto"]);
});

test("snippet does not end at an abbreviation or a decimal", () => {
  const idx = buildArticlePlayerIndex(
    [post({ content: "Bobby Witt Jr. is No. 1 on the board. Juan Soto is right behind at No. 3 with a 1.5 WAR lead over the field. Next sentence." })],
    PLAYERS,
  );
  assert.equal(idx.byPlayer.get("soto")![0].snippet, "Juan Soto is right behind at No. 3 with a 1.5 WAR lead over the field.");
  assert.equal(idx.byPlayer.get("witt")![0].snippet, "Bobby Witt Jr. is No. 1 on the board.");
});

test("snippet is the sentence naming the player, capped", () => {
  const long = "Here is a very long sentence that names Juan Soto and then keeps going " + "word ".repeat(60) + "end.";
  const idx = buildArticlePlayerIndex([post({ content: `First sentence. ${long} Last.` })], PLAYERS);
  const s = idx.byPlayer.get("soto")![0].snippet;
  assert.ok(s.startsWith("Here is a very long sentence that names Juan Soto"));
  assert.ok(s.length <= 220 && s.endsWith("…"));
});

test("a rebuild that keeps the last one's work gives the same index as a fresh one", () => {
  const memo = {};
  const a = post({ slug: "a", content: "Juan Soto walked. Josh Allen threw." });
  const b = post({ slug: "b", content: "Elly De La Cruz ran.", players: ["bobby-witt-jr"] });
  const jones = PLAYERS.filter((p) => p.id !== "jones2");
  const rounds: Array<[PostRef[], PlayerRef[]]> = [
    [[a, b], PLAYERS],
    [[{ ...a, date: "2026-10-02", access: "pro" }, b], [...PLAYERS].reverse()],
    [[{ ...a, content: "Jared Jones pitched. Juan Soto sat." }, b], PLAYERS],
    [[{ ...a, content: "Jared Jones pitched. Juan Soto sat." }, b], jones],
    [[{ ...a, title: "Juan Soto" }, { ...b, players: ["-elly-de-la-cruz"] }], jones],
    [[{ ...b, sport: "football" }], PLAYERS.map((p) => (p.id === "soto" ? { ...p, slug: "juan-soto-2" } : p))],
    [[a, b], PLAYERS],
  ];
  for (const [posts, players] of rounds) {
    assert.deepEqual(buildArticlePlayerIndex(posts, players, memo), buildArticlePlayerIndex(posts, players));
  }
});
