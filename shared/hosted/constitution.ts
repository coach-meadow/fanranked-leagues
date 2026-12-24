/**
 * League constitution with version history (dynasty build plan 7.2). Pure:
 * the shape kept at settings.constitution, validation, the next version,
 * and a line diff for the history view.
 */
import type { ConstitutionSource, PublishedArticle } from "./constitutionTemplate";

import { titleCase } from "./titleCase";

export const CONSTITUTION_MAX = 20_000;
export const SUMMARY_MAX = 200;

/**
 * A version written from League Settings (constitutionTemplate.ts, Dec 4 2026) also keeps its articles, the
 * commissioner's changes (`source`) and what each template article said when it was published (`snapshot`). Only the
 * current version keeps the last two; a version moved into the history keeps its body and articles.
 */
export interface ConstitutionVersion {
  version: number; body: string; summary: string | null; at: string; by: string; byName: string | null;
  articles?: PublishedArticle[]; source?: ConstitutionSource; snapshot?: Record<string, string>;
}
export interface ConstitutionSignature { version: number; first: string; last: string; at: string }
export interface Constitution {
  current: ConstitutionVersion | null; history: ConstitutionVersion[]; acks: Record<string, number>;
  /** Every manager signs the current version with a first and last name. The commissioner can turn it off. */
  requireSign: boolean;
  signatures: Record<string, ConstitutionSignature>;
}

export function resolveConstitution(settings: any): Constitution {
  const c = settings?.constitution ?? {};
  return {
    current: c.current ?? null, history: Array.isArray(c.history) ? c.history : [], acks: c.acks && typeof c.acks === "object" ? c.acks : {},
    // A league that wrote its constitution by hand before signatures keeps read marks until the commissioner turns them on.
    requireSign: c.requireSign === true,
    signatures: c.signatures && typeof c.signatures === "object" ? c.signatures : {},
  };
}

export function validateConstitution(v: any): string | null {
  if (v == null || typeof v !== "object") return "send the constitution text";
  const body = String(v.body ?? "");
  if (!body.trim()) return "the constitution cannot be empty";
  if (body.length > CONSTITUTION_MAX) return `the constitution runs up to ${CONSTITUTION_MAX} characters`;
  if (v.summary != null && (typeof v.summary !== "string" || v.summary.length > SUMMARY_MAX)) return `the change summary runs up to ${SUMMARY_MAX} characters`;
  return null;
}

/** What a version written from settings carries beside its body. */
export interface FromSettings { articles: PublishedArticle[]; source: ConstitutionSource; snapshot: Record<string, string> }

/**
 * The new state after a save: the old current joins the history (newest first) without its source and snapshot, and
 * the read marks and signatures start over. The server moves the history into its own table as it writes
 * (server/hosted/constitution.ts), so the settings never keep more than this one. A hand-written save carries no articles: the text is the commissioner's.
 */
export function nextConstitution(c: Constitution, body: string, summary: string | null, by: string, byName: string | null, atIso: string, fromSettings: FromSettings | null = null): Constitution {
  const version = (c.current?.version ?? 0) + 1;
  const prior = c.current ? historyEntry(c.current) : null;
  const history = prior ? [prior, ...c.history] : c.history;
  const current: ConstitutionVersion = { version, body: body.replace(/\r\n/g, "\n").trim(), summary: summary?.trim() || null, at: atIso, by, byName, ...(fromSettings ?? {}) };
  return { ...c, current, history, acks: {}, signatures: {} };
}

/** A version as the history keeps it: the source and snapshot only matter while it is current. */
function historyEntry(v: ConstitutionVersion): ConstitutionVersion {
  const { source: _source, snapshot: _snapshot, ...rest } = v;
  return rest;
}

export interface LineDiff { added: number; removed: number; changed: { kind: "+" | "-"; line: string }[] }

/** A plain line diff: lines only in the new text (+) and only in the old (-), in order of appearance, capped. */
export function diffLines(oldText: string, newText: string, cap = 60): LineDiff {
  const a = oldText.replace(/\r\n/g, "\n").split("\n"), b = newText.replace(/\r\n/g, "\n").split("\n");
  const inA = new Map<string, number>(); for (const l of a) inA.set(l, (inA.get(l) ?? 0) + 1);
  const inB = new Map<string, number>(); for (const l of b) inB.set(l, (inB.get(l) ?? 0) + 1);
  const changed: LineDiff["changed"] = [];
  let added = 0, removed = 0;
  const seenB = new Map<string, number>();
  for (const l of b) { const n = (seenB.get(l) ?? 0) + 1; seenB.set(l, n); if (n > (inA.get(l) ?? 0)) { added++; if (l.trim() && changed.length < cap) changed.push({ kind: "+", line: l }); } }
  const seenA = new Map<string, number>();
  for (const l of a) { const n = (seenA.get(l) ?? 0) + 1; seenA.set(l, n); if (n > (inB.get(l) ?? 0)) { removed++; if (l.trim() && changed.length < cap) changed.push({ kind: "-", line: l }); } }
  return { added, removed, changed };
}

/** One numbered article of a constitution, with its point: the first sentence, for a list that opens to the rest. */
export interface ConstitutionArticle { n: number; title: string; body: string; point: string }

/** The first sentence of an article, without its period. A dot inside "3:00 a.m. Eastern" or "$1.50" ends nothing. */
export function articlePoint(body: string): string {
  const line = body.trim().split("\n")[0].trim();
  const end = line.search(/(?<!\b[A-Za-z])[.!?](?=\s+["'(]?[A-Z0-9$]|\s*$)/);
  return (end < 0 ? line : line.slice(0, end)).trim();
}

/** Articles with something to say, each with its point. */
const withPoint = (a: Omit<ConstitutionArticle, "point">): ConstitutionArticle => ({ ...a, point: articlePoint(a.body) });

/**
 * A constitution as its articles: the ones it was written with from League Settings, or a plain text whose paragraphs
 * are numbered ("3. Trades. Any two teams can deal ..."). `intro` is what stands ahead of article 1 (the title line).
 * Null for any other text, which reads as it was typed.
 */
export function constitutionArticles(body: string, written?: readonly PublishedArticle[] | null): { intro: string; articles: ConstitutionArticle[] } | null {
  if (written?.length) return { intro: "", articles: written.map((a) => withPoint({ n: a.n, title: a.title, body: a.body })) };
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const intro: string[] = [];
  const found: Omit<ConstitutionArticle, "point">[] = [];
  for (const line of lines) {
    const m = /^\s*(\d{1,2})[.)]\s+([^.:\n]{2,60})(?:[.:]\s*(.*))?$/.exec(line);
    if (m && Number(m[1]) === found.length + 1) found.push({ n: Number(m[1]), title: titleCase(m[2].trim()), body: m[3] ?? "" });
    else if (found.length) found[found.length - 1].body += `\n${line}`;
    else intro.push(line);
  }
  const articles = found.map((a) => withPoint({ ...a, body: a.body.trim() }));
  return articles.length >= 2 && articles.every((a) => a.body) ? { intro: intro.join("\n").trim(), articles } : null;
}

/**
 * Who has read the current version, as the Rules tab prints it and the app shows it: "4 of 10 managers have read it",
 * then " · you have" once the reader has. `readers` is everyone who has marked any version, so it never reads below the
 * count of the current one.
 */
export function constitutionReadersLine(acks: number, readers: number, acked: boolean): string {
  const of = Math.max(readers, acks);
  return `${acks} of ${of} manager${of === 1 ? "" : "s"} have read it${acked ? " · you have" : ""}`;
}

/** "6 of 12 managers have signed it · you have" or "· you still need to", where every manager signs. */
export function constitutionSignersLine(signed: number, managers: number, mine: boolean): string {
  const of = Math.max(managers, signed);
  return `${signed} of ${of} manager${of === 1 ? "" : "s"} have signed it${mine ? " · you have" : " · you still need to"}`;
}

export const SIGN_NAME_MAX = 40;
/** A signature's first and last name, trimmed, or what is wrong with it in words. */
export function validateSignature(v: any): { first: string; last: string } | { problem: string } {
  const first = String(v?.first ?? "").trim(), last = String(v?.last ?? "").trim();
  if (!first) return { problem: "type your first name" };
  if (!last) return { problem: "type your last name" };
  if (first.length > SIGN_NAME_MAX || last.length > SIGN_NAME_MAX) return { problem: `a name runs up to ${SIGN_NAME_MAX} characters` };
  return { first, last };
}

/** Signatures on the current version only. */
export function currentSignatures(c: Constitution): Record<string, ConstitutionSignature> {
  const v = c.current?.version;
  return Object.fromEntries(Object.entries(c.signatures).filter(([, x]) => x && x.version === v));
}
