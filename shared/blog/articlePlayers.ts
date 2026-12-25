/**
 * Which players an article is about, found by name.
 *
 * Pure index builder shared by the server (server/blog/articlePlayers.ts
 * caches it) and the tests. For every published post the PROSE (tables,
 * code and HTML stripped) is scanned for whole player names, matched
 * within the article's sport with the site's name key (accents, suffixes
 * and punctuation removed). A player is "featured" when named in the title
 * or a heading, named three or more times, or forced by frontmatter;
 * otherwise "mentioned". Names that resolve to two players in the same
 * sport are skipped unless forced.
 *
 * Frontmatter override, optional:  players: [juan-soto, -bobby-witt-jr]
 *   slug   force the player in as featured
 *   -slug  keep the player out even if named
 *
 * Every hit carries the first sentence that names the player: the
 * contextual excerpt the player page shows and the crawler document indexes.
 */

import { normalizeNameKey, normalizeNameLoose, stripGenerationalSuffix } from "../normalizeName";

export interface PlayerRef {
  id: string;
  name: string;
  sport: string;
  slug: string;
}

export interface PostRef {
  slug: string;
  title: string;
  description: string;
  date: string;
  sport: string;
  content: string;
  players?: string[];
  ogStyle?: string | null;
  ogVersion?: number | null;
  /** Focal point inside the social card the site displays; null = centre. */
  ogCardFocal?: { x: number; y: number } | null;
  access?: string | null;
}

export interface ArticleHit {
  slug: string;
  title: string;
  description: string;
  date: string;
  sport: string;
  featured: boolean;
  mentions: number;
  /** First sentence of prose naming the player, trimmed; "" when forced with no mention. */
  snippet: string;
  ogStyle?: string | null;
  ogVersion?: number | null;
  ogCardFocal?: { x: number; y: number } | null;
  access?: string | null;
}

export interface ArticlePlayerIndex {
  byPlayer: Map<string, ArticleHit[]>;
  byArticle: Map<string, PlayerRef[]>;
}

export const FEATURED_MENTIONS = 3;
const MAX_NAME_TOKENS = 4;
const SNIPPET_MAX = 220;

/** Article markdown -> prose only: no frontmatter, tables, code, HTML, images, teaser marker. */
export function proseOf(markdown: string): string {
  let s = markdown.replace(/^---\n[\s\S]*?\n---\n/, "");
  s = s.replace(/```[\s\S]*?```/g, " ");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<[^>]+>/g, " ");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Tables: any line that starts with a pipe (rows and separators).
  s = s
    .split("\n")
    .filter((line) => !/^\s*\|/.test(line))
    .join("\n");
  return s;
}

/** Title plus every markdown heading line, for the "featured" test. */
export function headingsOf(markdown: string, title: string): string[] {
  const out = [title];
  for (const line of markdown.split("\n")) {
    const m = line.match(/^#{1,6}\s+(.*)$/);
    if (m) out.push(m[1].replace(/[*_`]/g, ""));
  }
  return out;
}

/** Words whose trailing period does not end a sentence ("No. 5", "Jr."). */
const ABBREVIATIONS = new Set(["no", "jr", "sr", "st", "vs", "mr", "mrs", "ms", "dr", "mt", "ft", "vol", "avg", "approx", "min", "max", "etc"]);

/** The run of plain letters ending just before `i`, lowercased. */
function wordBefore(text: string, i: number): string | undefined {
  let start = i;
  while (start > 0 && /[A-Za-z]/.test(text[start - 1])) start--;
  return start < i ? text.slice(start, i).toLowerCase() : undefined;
}

/** Is the punctuation at `i` a real sentence end? A period after a known
 *  abbreviation, or one followed by a digit or lowercase letter, is not. */
function isSentenceEnd(text: string, i: number): boolean {
  const ch = text[i];
  if (ch === "!" || ch === "?") return true;
  if (ch !== ".") return false;
  const next = text[i + 1];
  if (next !== undefined && next !== " ") return false; // "1.5", "U.S.A"
  const after = text[i + 2];
  if (after !== undefined && !/[A-Z"'(\[0-9]/.test(after)) return false;
  if (after !== undefined && /[0-9]/.test(after)) {
    // "No. 5" style: the word before decides.
    const word = wordBefore(text, i);
    if (word && ABBREVIATIONS.has(word)) return false;
  }
  const word = wordBefore(text, i);
  if (word && ABBREVIATIONS.has(word)) return false;
  if (word && word.length === 1 && word !== "i") return false; // initials "J. Soto"
  return true;
}

/** The first sentence of `plain` (prose without markdown marks) holding `needle`; `lower` is `plain` lowercased. */
function sentenceWith(plain: string, lower: string, needle: string): string {
  const idx = lower.indexOf(needle.toLowerCase());
  if (idx === -1) return "";
  // Walk back to the sentence start and forward to its end.
  let start = idx;
  while (start > 0 && !isSentenceEnd(plain, start - 1)) start--;
  let end = idx + needle.length;
  while (end < plain.length && !isSentenceEnd(plain, end)) end++;
  let s = plain.slice(start, end + 1).trim();
  if (s.length > SNIPPET_MAX) s = s.slice(0, SNIPPET_MAX - 1).replace(/\s+\S*$/, "").trim() + "…";
  return s;
}

/** The player list, keyed for matching. */
interface PlayerNames {
  byId: Map<string, PlayerRef>;
  /** sport -> name key -> players (more than one = ambiguous in that sport) */
  byKey: Map<string, Map<string, PlayerRef[]>>;
  bySlug: Map<string, PlayerRef>;
}

/** One player an article names. */
interface PostMatch {
  player: PlayerRef;
  mentions: number;
  featured: boolean;
  snippet: string;
}

/**
 * What the last build worked out, for the next one: an article is read again only when its text or the player list
 * has changed. Holds the last build's articles and nothing older.
 */
export interface ArticleIndexMemo {
  held?: { names: PlayerNames; matches: Map<string, { post: PostRef; found: PostMatch[] }> };
}

/** The same players as `names` was made from? Their order does not matter: no two share a sport and a slug. */
function samePlayers(names: PlayerNames, players: PlayerRef[]): boolean {
  if (names.byId.size !== players.length) return false;
  return players.every((p) => {
    const held = names.byId.get(p.id);
    return !!held && held.name === p.name && held.sport === p.sport && held.slug === p.slug;
  });
}

/** Everything matchPost reads from a post. */
function sameText(a: PostRef, b: PostRef): boolean {
  return a.content === b.content && a.title === b.title && a.sport === b.sport && (a.players ?? []).join() === (b.players ?? []).join();
}

/** The players one article names, in the order it names them. `looseOf` is normalizeNameLoose, remembered per word. */
function matchPost(post: PostRef, names: PlayerNames, looseOf: (word: string) => string): PostMatch[] {
  const { bySlug } = names;
  const byKey = names.byKey.get(post.sport);
  const prose = proseOf(post.content);
  const tokens = prose.replace(/[*_`>#]/g, " ").split(/\s+/).filter(Boolean);

  // Candidate names: 2 to 4 consecutive tokens starting with a capital.
  const counts = new Map<string, { player: PlayerRef; mentions: number; first: string }>();
  for (let i = 0; byKey && i < tokens.length; i++) {
    if (!/^[A-ZÀ-Þ]/.test(tokens[i])) continue;
    // normalizeNameKey of the window, a word at a time.
    let loose = looseOf(tokens[i]);
    for (let n = 2; n <= MAX_NAME_TOKENS && i + n <= tokens.length; n++) {
      const word = looseOf(tokens[i + n - 1]);
      if (word) loose = loose ? `${loose} ${word}` : word;
      const hits = byKey.get(stripGenerationalSuffix(loose));
      if (!hits || hits.length !== 1) continue;
      const player = hits[0];
      const rec = counts.get(player.id);
      if (rec) rec.mentions += 1;
      else counts.set(player.id, { player, mentions: 1, first: tokens.slice(i, i + n).join(" ").replace(/[.,;:!?)("']+$/g, "") });
      // A longer window that also matches would be a different player;
      // stop at the first match for this start token.
      break;
    }
  }

  // Frontmatter overrides.
  const forced = new Set<string>();
  const excluded = new Set<string>();
  for (const entry of post.players ?? []) {
    const s = String(entry).trim();
    if (!s) continue;
    if (s.startsWith("-")) {
      const p = bySlug.get(`${post.sport}|${s.slice(1)}`) ?? bySlug.get(s.slice(1));
      if (p) excluded.add(p.id);
    } else {
      const p = bySlug.get(`${post.sport}|${s}`) ?? bySlug.get(s);
      if (p) {
        forced.add(p.id);
        if (!counts.has(p.id)) counts.set(p.id, { player: p, mentions: 0, first: p.name });
      }
    }
  }

  // Normalised once for every player found, not once each.
  const headings = headingsOf(post.content, post.title).map((h) => ` ${normalizeNameKey(h)} `);
  const plain = prose.replace(/^#{1,6}\s+/gm, "").replace(/[*_`>]/g, "").replace(/\s+/g, " ");
  const lower = plain.toLowerCase();
  const found: PostMatch[] = [];
  for (const [id, rec] of counts) {
    if (excluded.has(id)) continue;
    const nameKey = normalizeNameKey(rec.player.name);
    const inHeading = headings.some((h) => h.includes(` ${nameKey} `));
    found.push({
      player: rec.player,
      mentions: rec.mentions,
      featured: forced.has(id) || inHeading || rec.mentions >= FEATURED_MENTIONS,
      snippet: rec.mentions > 0 ? sentenceWith(plain, lower, rec.first) : "",
    });
  }
  return found;
}

/** How many player names are keyed between two pauses. */
const NAMES_PER_STEP = 1000;

/** buildArticlePlayerIndex a step at a time, so the server can answer other requests between steps. */
export function* articlePlayerIndexSteps(
  posts: PostRef[],
  players: PlayerRef[],
  memo: ArticleIndexMemo = {},
): Generator<void, ArticlePlayerIndex> {
  const held = memo.held && samePlayers(memo.held.names, players) ? memo.held : null;
  let names = held?.names;
  if (!names) {
    names = { byId: new Map(), byKey: new Map(), bySlug: new Map() };
    const { byId, byKey, bySlug } = names;
    for (const [i, p] of players.entries()) {
      if (i % NAMES_PER_STEP === NAMES_PER_STEP - 1) yield;
      let keys = byKey.get(p.sport);
      if (!keys) byKey.set(p.sport, (keys = new Map()));
      const key = normalizeNameKey(p.name);
      const list = keys.get(key);
      if (list) list.push(p);
      else keys.set(key, [p]);
      byId.set(p.id, p);
      bySlug.set(`${p.sport}|${p.slug}`, p);
      if (!bySlug.has(p.slug)) bySlug.set(p.slug, p);
    }
  }

  const looseWords = new Map<string, string>();
  const looseOf = (word: string): string => {
    let loose = looseWords.get(word);
    if (loose === undefined) looseWords.set(word, (loose = normalizeNameLoose(word)));
    return loose;
  };

  const byPlayer = new Map<string, ArticleHit[]>();
  const byArticle = new Map<string, PlayerRef[]>();
  const matches = new Map<string, { post: PostRef; found: PostMatch[] }>();

  for (const post of posts) {
    let match = held?.matches.get(post.slug);
    if (!match || !sameText(match.post, post)) {
      match = { post, found: matchPost(post, names, looseOf) };
      yield;
    }
    matches.set(post.slug, match);

    const refs: PlayerRef[] = [];
    for (const { player, mentions, featured, snippet } of match.found) {
      const hit: ArticleHit = {
        slug: post.slug,
        title: post.title,
        description: post.description,
        date: post.date,
        sport: post.sport,
        featured,
        mentions,
        snippet,
        ogStyle: post.ogStyle ?? null,
        ogVersion: post.ogVersion ?? null,
        ogCardFocal: post.ogCardFocal ?? null,
        access: post.access ?? null,
      };
      const list = byPlayer.get(player.id);
      if (list) list.push(hit);
      else byPlayer.set(player.id, [hit]);
      refs.push(player);
    }
    // Featured players first, then by name, for the article's own strip.
    refs.sort((a, b) => {
      const fa = byPlayer.get(a.id)!.find((h) => h.slug === post.slug)!.featured ? 0 : 1;
      const fb = byPlayer.get(b.id)!.find((h) => h.slug === post.slug)!.featured ? 0 : 1;
      return fa - fb || a.name.localeCompare(b.name);
    });
    if (refs.length) byArticle.set(post.slug, refs);
  }

  // Featured first, newest first within each group.
  for (const list of byPlayer.values()) {
    list.sort((a, b) => (a.featured === b.featured ? (b.date > a.date ? 1 : b.date < a.date ? -1 : 0) : a.featured ? -1 : 1));
  }
  memo.held = { names, matches };
  return { byPlayer, byArticle };
}

export function buildArticlePlayerIndex(posts: PostRef[], players: PlayerRef[], memo?: ArticleIndexMemo): ArticlePlayerIndex {
  const steps = articlePlayerIndexSteps(posts, players, memo);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
