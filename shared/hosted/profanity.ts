import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Profanity screen for public-facing names (league names, team names, notes).
 * Conservative by design: slurs and hard profanity, matched after folding
 * leetspeak and separators, with whole-word matching for short words that
 * are common inside clean words (ass -> bass, cum -> cumulative).
 *
 * Shared (W024) so the setup wizard checks a name as it is typed with the same
 * list the server refuses it with; server/lib/profanity.ts throws over it.
 */

const SWEARS: string[] = [
  "fuck", "fucker", "fucking", "motherfucker", "shit", "bullshit", "cunt", "cock", "dick", "dickhead", "pussy", "twat", "wank", "wanker",
  "asshole", "arsehole", "jackass", "dumbass", "bitch", "bastard", "whore", "slut", "prick", "cum", "jizz", "blowjob", "handjob", "tits",
];
const SLURS: string[] = [
  "nigger", "nigga", "faggot", "fag", "dyke", "tranny", "retard", "retarded", "spic", "chink", "gook", "kike", "wetback", "beaner", "raghead", "towelhead", "coon",
];
const SEXUAL_VIOLENCE: string[] = ["rape", "rapist", "pedo", "pedophile", "molest"];
const HARD: string[] = [...SWEARS, ...SLURS, ...SEXUAL_VIOLENCE];
/** Short entries that must match a whole token, not a substring. */
const WHOLE = new Set(["ass", "cum", "cunt", "fag", "coon", "tits", "dick", "cock", "rape", "spic", "gook", "kike", "dyke"]);

const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s", "!": "i", "|": "l" };

export function foldName(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split("").map((c) => LEET[c] ?? c).join("").replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** Returns the offending word, or null when the name is clean. */
export function findProfanity(name: string): string | null {
  const folded = foldName(name);
  if (!folded) return null;
  const squashed = folded.replace(/\s/g, "");
  const tokens = folded.split(" ");
  for (const bad of HARD) {
    if (WHOLE.has(bad)) { if (tokens.includes(bad)) return bad; continue; }
    if (squashed.includes(bad)) return bad;
  }
  return null;
}

export const isClean = (name: string) => findProfanity(name) == null;

/** The refusal for text with banned language ("That team name contains ..."), or null when it is clean. */
export function languageProblem(text: string, what: string): string | null {
  return findProfanity(text) ? `${what} contains language that is not allowed on ${siteName()}.` : null;
}

// ── Chat (App Review Guideline 1.2, Nov 6 2026) ──────────────────────────────

/** Refused in a name, fine in chat: Kike Hernandez plays ball, a beaner is a pitch at the head, a chink is in the armor. */
const CHAT_SPARED = new Set(["kike", "beaner", "chink"]);
/** Every word chat refuses. Swearing is not here: trash talk stays. */
const CHAT_BANNED = new Set([
  ...[...SLURS, ...SEXUAL_VIOLENCE].filter((w) => !CHAT_SPARED.has(w)).flatMap((w) => [w, `${w}s`]),
  "raped", "raping", "molested", "molester", "molesters", "molesting", "trannies", "paedo", "paedos", "paedophile", "paedophiles",
]);
/** Anything but a letter or a digit at either end of a word. No lookbehind: the setup wizard ships this file to older browsers. */
const WORD_EDGES = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const SPACED_LETTERS = /\b[a-z](?: [a-z])+\b/g;

export let CHAT_LANGUAGE_REFUSED = `That has language ${siteName()} does not allow. Trash talk is fine, slurs and sexual violence are not.`; onNameChange(() => { CHAT_LANGUAGE_REFUSED = `That has language ${siteName()} does not allow. Trash talk is fine, slurs and sexual violence are not.`; });

/**
 * The banned word in a chat message, or null. Whole words only, so Scunthorpe and therapist pass, and folded as a name
 * is. A sentence's punctuation goes first ("!" and "$" fold to letters), and letters spelled out with gaps close up.
 */
export function findBannedInChat(text: string): string | null {
  const words = text.split(/\s+/).map((w) => w.replace(WORD_EDGES, "")).join(" ");
  const folded = foldName(words).replace(SPACED_LETTERS, (run) => run.replace(/ /g, ""));
  return folded.split(" ").find((word) => CHAT_BANNED.has(word)) ?? null;
}

/** The refusal for a chat message or board post, or null when it can go out. */
export function chatLanguageProblem(text: string): string | null {
  return findBannedInChat(text) ? CHAT_LANGUAGE_REFUSED : null;
}
