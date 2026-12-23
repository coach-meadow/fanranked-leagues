import { siteName, onNameChange } from "../../league-site/identity";
/**
 * FanRanked AI on the constitution: Rule Check
 * reads the commissioner's own words against League Settings, Write a Rule turns plain words into an article (or
 * points at the setting that already says it), and Paste splits a league's existing rules into articles matched to the
 * template. Pure: the instructions, the answer shapes, the paste splitter, and the checks every answer passes before
 * anyone sees it. A finding stands only when it quotes the commissioner's words exactly and a line of an article written
 * from League Settings exactly, so the model can point but never invent. server/hosted/constitutionAi.ts makes the calls.
 */
import { ARTICLE_BODY_MAX, ARTICLE_TITLE_MAX, emptySource, type ConstitutionSource, type TemplateArticle } from "./constitutionTemplate";

/** The longest pasted constitution read in one go. */
export const PASTE_MAX = 20_000;
/** The most parts one paste is split into; anything past it is joined to the last part. */
export const PASTE_PARTS_MAX = 40;
/** The most findings shown for one article or one pasted part. */
export const FINDINGS_MAX = 6;
const FIX_MAX = 600;

// ── What the model reads ─────────────────────────────────────────────────────

/** The articles written from League Settings, each with its id: the only rules a finding may point at. */
export function settingsContext(template: readonly TemplateArticle[]): string {
  return template.filter((a) => a.src === "settings").map((a) => `[${a.id}] ${a.title}\n${a.body}`).join("\n\n");
}

let COMMON = [
  `You help the commissioner of a fantasy baseball league on ${siteName()} keep the league's written constitution in line with its League Settings.`,
  "League Settings run the league. The articles below are written from them, one per area, each with its id in brackets. They are always right.",
  "Quote exactly: `phrase` is copied character for character from the commissioner's words, and `settings` is one whole line copied character for character from one article below, the article named in `article`.",
  "Only report a real disagreement about a rule League Settings control (a number, a date, a time, who decides, what is allowed). Wording, tone, spelling and rules the settings do not cover are never findings.",
].join("\n"); onNameChange(() => { COMMON = [
  `You help the commissioner of a fantasy baseball league on ${siteName()} keep the league's written constitution in line with its League Settings.`,
  "League Settings run the league. The articles below are written from them, one per area, each with its id in brackets. They are always right.",
  "Quote exactly: `phrase` is copied character for character from the commissioner's words, and `settings` is one whole line copied character for character from one article below, the article named in `article`.",
  "Only report a real disagreement about a rule League Settings control (a number, a date, a time, who decides, what is allowed). Wording, tone, spelling and rules the settings do not cover are never findings.",
].join("\n"); });

export const checkSystem = (): string => [
  COMMON,
  "Task: read the commissioner's article and list every place it disagrees with the articles from League Settings. For each, `fix` is the commissioner's phrase rewritten so it agrees, in the same style. An empty list means it agrees.",
].join("\n\n");

export const writeSystem = (): string => [
  COMMON,
  "Task: the commissioner says a rule in plain words. Decide one `kind`:",
  "- `covered`: an article from League Settings already says the same thing. Set `article` and `settings` to the line that says it.",
  "- `setting`: it is about something League Settings control, and it says something different. Set `article` and `settings` to the line it would change, and `phrase` to the commissioner's words that differ.",
  "- `article`: League Settings do not cover it. Write `title` (a short Title Case name, under 6 words) and `body` (the rule as one to three plain sentences, the way a constitution says it).",
  "Leave fields that do not apply as empty strings.",
].join("\n");

export const pasteSystem = (): string => [
  COMMON,
  "Task: the commissioner pasted the league's existing rules, already split into numbered parts. For each part, set `article` to the id of the one article it covers (any article below, from League Settings or not), or an empty string when no article covers it. Then list its findings against the articles from League Settings, as in a rule check, with `fix` the part's phrase rewritten so it agrees.",
].join("\n\n");

/** The template's other articles, for Paste: an id and title each (they are matched, never checked against). */
export const answersContext = (template: readonly TemplateArticle[]): string =>
  template.filter((a) => a.src !== "settings").map((a) => `[${a.id}] ${a.title}`).join("\n");

// ── The answer shapes (structured outputs) ───────────────────────────────────

const FINDING = {
  type: "object",
  properties: { article: { type: "string" }, phrase: { type: "string" }, settings: { type: "string" }, fix: { type: "string" } },
  required: ["article", "phrase", "settings", "fix"],
  additionalProperties: false,
} as const;

export const CHECK_SCHEMA = { type: "object", properties: { findings: { type: "array", items: FINDING } }, required: ["findings"], additionalProperties: false } as const;

export const WRITE_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["article", "setting", "covered"] },
    title: { type: "string" }, body: { type: "string" }, article: { type: "string" }, settings: { type: "string" }, phrase: { type: "string" },
  },
  required: ["kind", "title", "body", "article", "settings", "phrase"],
  additionalProperties: false,
} as const;

export const PASTE_SCHEMA = {
  type: "object",
  properties: {
    parts: {
      type: "array",
      items: { type: "object", properties: { part: { type: "integer" }, article: { type: "string" }, findings: { type: "array", items: FINDING } }, required: ["part", "article", "findings"], additionalProperties: false },
    },
  },
  required: ["parts"],
  additionalProperties: false,
} as const;

// ── Checking what comes back ─────────────────────────────────────────────────

/** One disagreement, as the screens show it: the commissioner's words, the setting's line, and words that agree. */
export interface RuleFinding {
  /** The article from League Settings it disagrees with. */
  article: string;
  articleTitle: string;
  /** The commissioner's words, exactly as written. */
  phrase: string;
  /** The setting's name and what it says ("Waiver Budget" and "$200 a season."), from the article's line. */
  label: string;
  now: string;
  /** The phrase rewritten to agree. */
  fix: string;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const parseJson = (raw: string): any => { try { return JSON.parse(raw); } catch { return null; } };

/** The article line a quote comes from: one whole line of the article, matched without regard to spacing. */
function lineOf(article: TemplateArticle, quote: string): string | null {
  const q = squash(quote);
  if (!q) return null;
  return article.body.split("\n").find((l) => { const x = squash(l); return x === q || (q.length >= 12 && x.includes(q)); }) ?? null;
}

/** "Label: the rule." reads as its label and its rule; a line with no label is named by its article. */
export function lineParts(line: string, articleTitle: string): { label: string; now: string } {
  const m = /^([A-Z][^:]{0,48}): (.+)$/.exec(line.trim());
  return m ? { label: m[1], now: m[2] } : { label: articleTitle, now: line.trim() };
}

/** A finding kept only when both quotes are real: the phrase in `text`, the line in the named article from settings. */
export function groundFinding(raw: any, text: string, template: readonly TemplateArticle[]): RuleFinding | null {
  if (!raw || typeof raw !== "object") return null;
  const article = template.find((a) => a.id === raw.article && a.src === "settings");
  const phrase = typeof raw.phrase === "string" ? raw.phrase.trim() : "";
  const fix = typeof raw.fix === "string" ? squash(raw.fix) : "";
  if (!article || !phrase || !text.includes(phrase) || !fix || fix.length > FIX_MAX || fix === squash(phrase)) return null;
  const line = lineOf(article, String(raw.settings ?? ""));
  if (!line) return null;
  return { article: article.id, articleTitle: article.title, phrase, fix, ...lineParts(line, article.title) };
}

function groundFindings(list: unknown, text: string, template: readonly TemplateArticle[]): RuleFinding[] {
  const seen = new Set<string>();
  const out: RuleFinding[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const f = groundFinding(raw, text, template);
    if (!f || seen.has(f.phrase)) continue;
    seen.add(f.phrase);
    out.push(f);
    if (out.length >= FINDINGS_MAX) break;
  }
  return out;
}

/** Rule Check's answer: the findings that hold up, or null when nothing readable came back. */
export function parseCheck(raw: string, text: string, template: readonly TemplateArticle[]): RuleFinding[] | null {
  const j = parseJson(raw);
  return j && Array.isArray(j.findings) ? groundFindings(j.findings, text, template) : null;
}

/** The commissioner's words with each finding's phrase changed to its fix ("Use the Settings' Wording"). */
export const applyFindings = (text: string, findings: readonly Pick<RuleFinding, "phrase" | "fix">[]): string =>
  findings.reduce((t, f) => t.split(f.phrase).join(f.fix), text);

/** Write a Rule's answer, checked. A `setting` or `covered` answer that does not quote a real line becomes nothing. */
export type WrittenRule =
  | { kind: "article"; title: string; body: string }
  | { kind: "setting"; finding: RuleFinding }
  | { kind: "covered"; article: string; articleTitle: string; label: string; now: string };

export function parseWrite(raw: string, text: string, template: readonly TemplateArticle[]): WrittenRule | null {
  const j = parseJson(raw);
  if (!j || typeof j !== "object") return null;
  if (j.kind === "article") {
    const title = squash(String(j.title ?? ""));
    const body = String(j.body ?? "").trim();
    if (!title || title.length > ARTICLE_TITLE_MAX || !body || body.length > ARTICLE_BODY_MAX) return null;
    return { kind: "article", title, body };
  }
  const article = template.find((a) => a.id === j.article && a.src === "settings");
  const line = article ? lineOf(article, String(j.settings ?? "")) : null;
  if (!article || !line) return null;
  if (j.kind === "covered") return { kind: "covered", article: article.id, articleTitle: article.title, ...lineParts(line, article.title) };
  if (j.kind === "setting") {
    // The rule asked for is the change: the whole of the commissioner's words when the phrase is not quoted exactly.
    const phrase = typeof j.phrase === "string" && j.phrase.trim() && text.includes(j.phrase.trim()) ? j.phrase.trim() : text.trim();
    return { kind: "setting", finding: { article: article.id, articleTitle: article.title, phrase, fix: phrase, ...lineParts(line, article.title) } };
  }
  return null;
}

// ── Paste ────────────────────────────────────────────────────────────────────

/** One part of a pasted constitution: its heading (or "Part N") and its words. */
export interface PastedPart { heading: string; body: string }

const HEADING_MAX = 60;
const LEAD = /^(?:(?:article|section|rule)\s+)?(?:\d+|[ivxlc]+)[.):]\s+/i;
const titleCase = (t: string) => t.replace(/\S+/g, (w, i: number) => (i > 0 && /^(a|an|and|the|of|to|in|on|for|or|at|by|per|with)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)));

/**
 * Splits pasted rules on blank lines. A part's heading is a short first line ("3. Trades", "## Waivers", "Article 4:
 * Dues"), or a short lead before the first full stop ("2. Waivers. FAAB, $100 a year..."). A first part with no
 * sentence is the document's title and is dropped. Parts past PASTE_PARTS_MAX join the last one.
 */
export function splitPasted(text: string): PastedPart[] {
  const blocks = String(text ?? "").replace(/\r\n?/g, "\n").slice(0, PASTE_MAX).split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const out: PastedPart[] = [];
  blocks.forEach((block, i) => {
    const lines = block.split("\n");
    const first = lines[0].replace(/^#+\s*/, "").replace(/^\*\*(.+)\*\*$/, "$1").trim();
    const rest = lines.slice(1).join("\n").trim();
    let heading = "";
    let body = block;
    if (rest && first.length <= HEADING_MAX && !/[.!?]\s*$/.test(first.replace(LEAD, "x "))) {
      heading = first; body = rest;
    } else {
      const m = /^((?:(?:article|section|rule)\s+)?(?:\d+|[ivxlc]+)[.):]\s+)?([^.:\n]{2,40})[.:]\s+([\s\S]+)$/i.exec(first + (rest ? `\n${rest}` : ""));
      // A numbered lead is a heading; an unnumbered one only when it reads like a name (a few words, no comma).
      if (m && (m[1] || (!m[2].includes(",") && m[2].trim().split(/\s+/).length <= 5))) { heading = m[2]; body = m[3]; }
    }
    heading = titleCase(heading.replace(LEAD, "").replace(/[.:]+$/, "").trim());
    if (i === 0 && !heading && !/[.!?]/.test(block)) return;
    if (i === 0 && heading && !body.trim()) return;
    out.push({ heading: heading || `Part ${out.length + 1}`, body: body.trim() });
  });
  if (out.length > PASTE_PARTS_MAX) {
    const tail = out.splice(PASTE_PARTS_MAX - 1);
    out.push({ heading: tail[0].heading, body: tail.map((p, i) => (i === 0 ? p.body : `${p.heading}. ${p.body}`)).join("\n\n") });
  }
  return out;
}

/** The parts as the model reads them. */
export const pasteParts = (parts: readonly PastedPart[]): string => parts.map((p, i) => `Part ${i + 1}: ${p.heading}\n${p.body}`).join("\n\n");

/** One pasted part, read: the template article it covers (or none) and where its words disagree with League Settings. */
export interface ReadPart extends PastedPart { article: string | null; findings: RuleFinding[] }

/** Paste's answer, checked: every part, matched to an article at most once (the first part to claim it keeps it). */
export function parsePaste(raw: string, parts: readonly PastedPart[], template: readonly TemplateArticle[]): ReadPart[] | null {
  const j = parseJson(raw);
  if (!j || !Array.isArray(j.parts)) return null;
  const byPart = new Map<number, any>();
  for (const p of j.parts) if (p && Number.isInteger(p.part) && !byPart.has(p.part)) byPart.set(p.part, p);
  const claimed = new Set<string>();
  return parts.map((part, i) => {
    const got = byPart.get(i + 1);
    const id = typeof got?.article === "string" && template.some((a) => a.id === got.article) && !claimed.has(got.article) ? got.article as string : null;
    if (id) claimed.add(id);
    return { ...part, article: id, findings: groundFindings(got?.findings, part.body, template) };
  });
}

/** What the commissioner does with a pasted part. "setting" stands until the setting change is confirmed. */
export type PartChoice = "template" | "fixed" | "mine" | "own" | "leave" | "setting";

/**
 * The source a pasted constitution is published as: each matched part's words as an edit (as written, or fixed to
 * match), the template's words, or an added article for a part no template article covers; the template articles the
 * document did not cover are left out when the commissioner says so. The answers stay the current version's.
 */
export function pastedSource(answers: ConstitutionSource["answers"], parts: readonly ReadPart[], picks: Record<number, PartChoice | null>, skip: Record<string, true>): ConstitutionSource {
  const s: ConstitutionSource = { ...emptySource(), answers };
  const covered = new Set<string>();
  parts.forEach((p, i) => {
    const c = picks[i];
    if (p.article) {
      covered.add(p.article);
      if (c === "mine") s.edits[p.article] = p.body;
      if (c === "fixed") s.edits[p.article] = applyFindings(p.body, p.findings);
    } else if (c === "own") s.added.push({ id: `add-paste-${i + 1}`, title: p.heading.slice(0, ARTICLE_TITLE_MAX), body: p.body.slice(0, ARTICLE_BODY_MAX) });
  });
  s.removed = Object.keys(skip).filter((id) => !covered.has(id));
  return s;
}
