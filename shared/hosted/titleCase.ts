/**
 * Title Case for labels and bold value lines. Every word starts with a capital except
 * short articles, conjunctions and prepositions in the middle; both halves of
 * a hyphenated word are capitalized. Tokens that already carry a capital or a
 * digit (H2H, FAAB, $100, ET, Mon,) are left alone.
 */
const SMALL = new Set(["a", "an", "the", "and", "or", "nor", "but", "of", "to", "in", "on", "at", "per", "for", "by", "with", "from", "vs"]);

function capWord(w: string): string {
  if (!w) return w;
  if (/[A-Z0-9$]/.test(w)) return w;
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export function titleCase(s: string): string {
  const words = s.split(" ");
  return words.map((w, i) => {
    const prev = i > 0 ? words[i - 1] : "";
    // A " · " separates items, so the word after it starts its own: "Not Started · In 124 Days".
    const startsClause = i === 0 || /[.:;!?]$/.test(prev) || prev === "·";
    const bare = w.replace(/[^a-z]/gi, "").toLowerCase();
    if (!startsClause && SMALL.has(bare)) return w;
    // A small word inside a hyphenated word stays lower case: "Head-to-Head", "Up-to-Date".
    return w.split("-").map((p, j, parts) => (j > 0 && j < parts.length - 1 && SMALL.has(p.toLowerCase()) ? p : capWord(p))).join("-");
  }).join(" ");
}

/**
 * A Title Case label read as a value in a sentence (Review's rows): the first word keeps its capital, every other
 * word part is lower-cased unless it carries a digit, a "$" or two or more capitals (H2H, FAAB, $100, ET), or is the
 * single letter "I". Words split on spaces and hyphens ("24-Hour Window" gives "24-hour window"). Not for labels
 * that hold proper nouns.
 */
export function sentenceCase(s: string): string {
  let first = true;
  return s.split(" ").map((w) => w.split("-").map((part) => {
    if (first) { first = false; return part; }
    if (/[0-9$]/.test(part) || (part.match(/[A-Z]/g)?.length ?? 0) >= 2 || part === "I") return part;
    return part.toLowerCase();
  }).join("-")).join(" ");
}

/**
 * Whether a label is Title Case by the project rule: every word part (split on spaces and hyphens) starts with a
 * capital or a digit (an opening parenthesis aside), has no letter at all ("(%)", "+", "1"), or is a small word
 * from SMALL anywhere but first.
 */
export function isTitleCase(s: string): boolean {
  return s.split(/[ -]/).every((w, i) => !/[a-z]/i.test(w) || /^\(?[A-Z0-9$]/.test(w) || (i > 0 && SMALL.has(w)));
}
