/**
 * The settings search. Pure: given the sections a page shows and what someone typed, it
 * ranks the sections and names the one setting inside each that matched best, so a hit can open that setting.
 *
 * It replaces a search that needed every typed word to appear in a section's text. People type questions ("how do I
 * make players undroppable"), and the words "how", "do" and "make" sank them: 22 of 60 plain questions found the right
 * section, 31 found nothing. Here filler words are ignored, a plural or a past tense matches its root, and each word
 * scores by where it matched: a section or setting name counts most, the search words next, help text least.
 */
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";

/** One section as a page offers it to the search. */
export interface SearchableSection {
  key: string;
  label: string;
  /** The name of the group the section sits in, so "history tools" finds History Tools' sections. */
  groupLabel?: string;
  help?: readonly SettingsHelpKey[];
  terms?: string;
}

export interface SettingsSearchHit {
  /** Index of the section in the list searched. */
  index: number;
  key: string;
  /** The setting inside the section that matched best, or null when only the section's own words matched. */
  help: SettingsHelpKey | null;
  score: number;
}

/** Words that say nothing about which setting someone wants. "Team" stays: Team Log and Team Locks need it. */
const FILLER = new Set(("a an and are as at be by can could do does did doing for from get gets give had has have how i if in into is it its " +
  "let lets me my no not of on or our so some than that the their them then there these they this those to too up us use using want wants we what " +
  "when where which who whom why will with would you your yours should shall may might must need needs make makes set sets change add adds put " +
  "per each every any all more much many long one two three way ways someone people anyone league leagues player players").split(" "));

/** Short words that are real setting names (positions and stats), kept even though they are two letters or fewer.
 *  Not OF: "of" is in nearly every question and every help text, so outfield is found by "outfield". */
const SHORT = new Set(["c", "il", "na", "bn", "ss", "sp", "rp", "dh", "ci", "mi", "qs", "ip", "k", "1b", "2b", "3b"]);

/** The words of a query that carry meaning, lower case, without punctuation, filler or bare numbers. */
export function queryWords(query: string): string[] {
  const out: string[] = [];
  for (const raw of query.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/)) {
    const w = raw.replace(/^-+|-+$/g, "");
    if (!w || /^\d+$/.test(w)) continue;
    if (SHORT.has(w)) { out.push(w); continue; }
    if (w.length < 3 || FILLER.has(w)) continue;
    out.push(w);
  }
  return [...new Set(out)];
}

/** A word's root for matching: catchers, dropped and setting match catcher, drop and set. Short words stay whole. */
function root(w: string): string {
  if (w.length <= 4) return w;
  let r = w.replace(/(ing|ed|es|s)$/, "");
  if (r.length >= 3 && /([b-df-hj-np-tv-z])\1$/.test(r)) r = r.slice(0, -1);
  return r.length >= 3 ? r : w;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a word, or its root, starts a word in the text. Short setting names (IL, C, QS) must match a whole word. */
function hits(text: string, word: string): boolean {
  if (SHORT.has(word) || word.length <= 2) return new RegExp(`(^|[^a-z0-9])${escape(word)}([^a-z0-9]|$)`).test(text);
  const r = root(word);
  return new RegExp(`(^|[^a-z0-9])${escape(r)}`).test(text);
}

/** Points for a match, by where it is: the place a person looks first counts most. */
const W = { section: 6, setting: 5, terms: 4, group: 3, help: 1 } as const;
/** Every word found somewhere: the old search's whole-query match still ranks first. */
const ALL_WORDS = 3;
/** The whole question is a section's or a setting's name. */
const EXACT_NAME = 6;
/** Below this a hit is noise: one word found only in help text, out of several typed. */
const MIN_SCORE = 2;

function helpText(k: SettingsHelpKey): string {
  const h: { label: string; help: string; example?: string } = SETTINGS_HELP[k];
  return `${h.help} ${h.example ?? ""}`.toLowerCase();
}

/**
 * Sections ranked for a query, best first, each with the setting inside that matched best. Ties keep page order, so
 * a word that names a whole group (Tools, History Tools) lists its sections in the order the page shows them.
 */
export function rankSettings(sections: readonly SearchableSection[], query: string, limit = 12): SettingsSearchHit[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const phrase = query.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
  const ranked: (SettingsSearchHit & { name: boolean })[] = [];
  sections.forEach((s, index) => {
    const label = s.label.toLowerCase();
    const group = (s.groupLabel ?? "").toLowerCase();
    const terms = (s.terms ?? "").toLowerCase();
    const settings = (s.help ?? []).map((k) => ({ k, label: SETTINGS_HELP[k].label.toLowerCase(), text: helpText(k) }));
    const credit = new Map<SettingsHelpKey, number>();
    let score = 0, found = 0, named = 0;
    for (const w of words) {
      let best = 0;
      if (hits(label, w)) { best = W.section; named++; }
      let namedBySetting = false;
      for (const st of settings) {
        if (hits(st.label, w)) { credit.set(st.k, (credit.get(st.k) ?? 0) + W.setting); best = Math.max(best, W.setting); namedBySetting = true; }
        else if (hits(st.text, w)) { credit.set(st.k, (credit.get(st.k) ?? 0) + W.help); best = Math.max(best, W.help); }
      }
      if (namedBySetting && !hits(label, w)) named++;
      // A name match the section's own search words back up wins a tie: FAAB names FAAB Budget (Waivers) and Next
      // Season FAAB (Trade Desk), and Waivers lists FAAB among its words.
      if (hits(terms, w)) best = best >= W.setting ? best + 1 : Math.max(best, W.terms);
      if (hits(group, w)) best = Math.max(best, W.group);
      if (best > 0) found++;
      score += best;
    }
    if (found === words.length) score += ALL_WORDS;
    const exact = words.length > 1 && (label.includes(phrase) || settings.some((st) => st.label.includes(phrase)));
    if (exact) score += EXACT_NAME;
    if (score < MIN_SCORE) return;
    let help: SettingsHelpKey | null = null, top = 0;
    for (const [k, v] of credit) if (v > top) { top = v; help = k; }
    // A section of one setting is that setting, whichever of its words matched ("undroppable" is a search word).
    if (!help && s.help?.length === 1) help = s.help[0];
    ranked.push({ index, key: s.key, help, score, name: named === words.length });
  });
  ranked.sort((a, b) => b.score - a.score || Number(b.name) - Number(a.name) || a.index - b.index);
  return ranked.slice(0, limit).map(({ index, key, help, score }) => ({ index, key, help, score }));
}
