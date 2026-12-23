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

import { normalizeNameKey } from "../normalizeName";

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
    const word = text.slice(0, i).match(/([A-Za-z]+)$/)?.[1]?.toLowerCase();
    if (word && ABBREVIATIONS.has(word)) return false;
  }
  const word = text.slice(0, i).match(/([A-Za-z]+)$/)?.[1]?.toLowerCase();
  if (word && ABBREVIATIONS.has(word)) return false;
  if (word && word.length === 1 && word !== "i") return false; // initials "J. Soto"
  return true;
}

function sentenceWith(prose: string, needle: string): string {
  const plain = prose.replace(/^#{1,6}\s+/gm, "").replace(/[*_`>]/g, "").replace(/\s+/g, " ");
  const idx = plain.toLowerCase().indexOf(needle.toLowerCase());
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

/** Does `text` contain the name as whole words (normalised)? */
function containsName(text: string, nameKey: string): boolean {
  const key = ` ${normalizeNameKey(text)} `;
  return key.includes(` ${nameKey} `);
}

export function buildArticlePlayerIndex(posts: PostRef[], players: PlayerRef[]): ArticlePlayerIndex {
  // sport|namekey -> players (more than one = ambiguous in that sport)
  const byKey = new Map<string, PlayerRef[]>();
  const bySlug = new Map<string, PlayerRef>();
  for (const p of players) {
    const key = `${p.sport}|${normalizeNameKey(p.name)}`;
    const list = byKey.get(key);
    if (list) list.push(p);
    else byKey.set(key, [p]);
    bySlug.set(`${p.sport}|${p.slug}`, p);
    if (!bySlug.has(p.slug)) bySlug.set(p.slug, p);
  }

  const byPlayer = new Map<string, ArticleHit[]>();
  const byArticle = new Map<string, PlayerRef[]>();

  for (const post of posts) {
    const prose = proseOf(post.content);
    const headings = headingsOf(post.content, post.title);
    const tokens = prose.replace(/[*_`>#]/g, " ").split(/\s+/).filter(Boolean);

    // Candidate names: 2 to 4 consecutive tokens starting with a capital.
    const counts = new Map<string, { player: PlayerRef; mentions: number; first: string }>();
    for (let i = 0; i < tokens.length; i++) {
      if (!/^[A-ZÀ-Þ]/.test(tokens[i])) continue;
      for (let n = 2; n <= MAX_NAME_TOKENS && i + n <= tokens.length; n++) {
        const raw = tokens.slice(i, i + n).join(" ").replace(/[.,;:!?)("']+$/g, "");
        const key = `${post.sport}|${normalizeNameKey(raw)}`;
        const hits = byKey.get(key);
        if (!hits || hits.length !== 1) continue;
        const player = hits[0];
        const rec = counts.get(player.id);
        if (rec) rec.mentions += 1;
        else counts.set(player.id, { player, mentions: 1, first: raw });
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

    const refs: PlayerRef[] = [];
    for (const [id, rec] of counts) {
      if (excluded.has(id)) continue;
      const nameKey = normalizeNameKey(rec.player.name);
      const inHeading = headings.some((h) => containsName(h, nameKey));
      const featured = forced.has(id) || inHeading || rec.mentions >= FEATURED_MENTIONS;
      const hit: ArticleHit = {
        slug: post.slug,
        title: post.title,
        description: post.description,
        date: post.date,
        sport: post.sport,
        featured,
        mentions: rec.mentions,
        snippet: rec.mentions > 0 ? sentenceWith(prose, rec.first) : "",
        ogStyle: post.ogStyle ?? null,
        ogVersion: post.ogVersion ?? null,
        ogCardFocal: post.ogCardFocal ?? null,
        access: post.access ?? null,
      };
      const list = byPlayer.get(id);
      if (list) list.push(hit);
      else byPlayer.set(id, [hit]);
      refs.push(rec.player);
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
  return { byPlayer, byArticle };
}
