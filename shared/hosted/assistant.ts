import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Commissioner assistant (dynasty build plan 6.7). Pure: the system prompt,
 * the league context block the model reads, and the parser for its answer.
 * The assistant answers from the league's own rules and constitution, can
 * draft a settings change, a pinned note or a board post, and never applies
 * anything itself.
 */
import { resolveWaiverSettings, WAIVER_MODE_LABELS } from "./waivers";
import { resolveReviewPolicy, REVIEW_MODE_LABELS } from "./transactions";
import { salaryCapLine } from "./keeperSalaryCap";
import { pointValuesBySide } from "./categoryOrder";
import { isPointsFormat, scoringContext } from "./scoringFormats";

/**
 * A league's settings in a few short phrases (scoring, roster spots, salary cap, waivers, trades, keepers, dues), the
 * part of a league's context both the Commissioner Assistant and the Ask answers read.
 */
export function leagueSettingsSummary(s: any, kind: string): string[] {
  const slots = Object.entries(s.roster?.slots ?? s.game?.rosterSlots ?? {}).filter(([, n]) => Number(n) > 0).map(([k, n]) => `${k} ${n}`).join(", ");
  // A points league's values: without them an answer about a hold's worth had no number.
  const points = isPointsFormat(s.scoring?.format) ? pointValuesBySide(s.scoring?.weights, scoringContext(s)) : null;
  return [
    `scoring ${s.scoring?.format ?? s.game?.format ?? "roto_5x5"}${s.scoring?.categories ? ` (${s.scoring.categories.join(", ")})` : ""}`,
    points?.hitting ? `hitting points ${points.hitting}` : "",
    points?.pitching ? `pitching points ${points.pitching}` : "",
    slots ? `roster slots ${slots}` : "",
    salaryCapLine(s) ?? "no salary cap",
    `waivers ${WAIVER_MODE_LABELS[resolveWaiverSettings(s, kind).mode]}`,
    `trades ${REVIEW_MODE_LABELS[resolveReviewPolicy(s).mode]}`,
    s.keepers?.count ? `keepers ${s.keepers.count}` : "",
    s.dues?.amount ? `dues ${s.dues.amount}` : "",
  ].filter(Boolean);
}

export interface AssistantContext {
  leagueName: string; kind: string; seasonYear: number; state: string; teams: number;
  settingsSummary: string;
  constitution: string | null;
  constitutionVersion: number | null;
  keyDates: string[];
  standings: string[];
  recentAudit: string[];
  pendingTrades: number;
  legality: string[];
  boardThreads: string[];
}
export interface AssistantTurn { role: "user" | "assistant"; text: string }
export interface AssistantSuggestion { kind: "settings" | "note" | "board" | "constitution"; label: string; settings?: Record<string, any>; text?: string; title?: string; summary?: string }
export interface AssistantAnswer { answer: string; citations: string[]; suggestion: AssistantSuggestion | null; raw?: string }

export const HISTORY_MAX = 8;
export const QUESTION_MAX = 1000;

export let SYSTEM_PROMPT = `You are the commissioner's assistant for a fantasy baseball league hosted on ${siteName()}. You answer from the league's own settings, constitution, calendar and records, which are given to you. When the league's own rules do not cover a question, say so, then give the standard commissioner practice and name it as such.

Write in plain sentences. No em dashes. No headers. No bullet lists longer than five. Cite the rule you relied on by quoting a short phrase from the constitution or naming the setting.

When the commissioner asks you to change something, draft it but never apply it. Put a draft in the "suggestion" field: for a settings change use {"kind":"settings","label":"...","settings":{"section":{...}}} using only sections named in the settings summary; for a league note use {"kind":"note","label":"...","text":"..."}; for a board post use {"kind":"board","label":"...","title":"...","text":"..."}; for a constitution edit use {"kind":"constitution","label":"...","text":"<the full new text>","summary":"..."}.

Answer with one JSON object and nothing else: {"answer":"...","citations":["..."],"suggestion":null}`; onNameChange(() => { SYSTEM_PROMPT = `You are the commissioner's assistant for a fantasy baseball league hosted on ${siteName()}. You answer from the league's own settings, constitution, calendar and records, which are given to you. When the league's own rules do not cover a question, say so, then give the standard commissioner practice and name it as such.

Write in plain sentences. No em dashes. No headers. No bullet lists longer than five. Cite the rule you relied on by quoting a short phrase from the constitution or naming the setting.

When the commissioner asks you to change something, draft it but never apply it. Put a draft in the "suggestion" field: for a settings change use {"kind":"settings","label":"...","settings":{"section":{...}}} using only sections named in the settings summary; for a league note use {"kind":"note","label":"...","text":"..."}; for a board post use {"kind":"board","label":"...","title":"...","text":"..."}; for a constitution edit use {"kind":"constitution","label":"...","text":"<the full new text>","summary":"..."}.

Answer with one JSON object and nothing else: {"answer":"...","citations":["..."],"suggestion":null}`; });

export function contextBlock(c: AssistantContext): string {
  const lines = [
    `League: ${c.leagueName} (${c.kind}, ${c.seasonYear}, ${c.state}, ${c.teams} teams)`,
    `Settings: ${c.settingsSummary}`,
    c.keyDates.length ? `Key dates: ${c.keyDates.join("; ")}` : "",
    c.standings.length ? `Standings today: ${c.standings.join("; ")}` : "",
    `Pending trades: ${c.pendingTrades}`,
    c.legality.length ? `Legality flags: ${c.legality.join("; ")}` : "Legality flags: none",
    c.recentAudit.length ? `Recent commissioner actions: ${c.recentAudit.join("; ")}` : "",
    c.boardThreads.length ? `Board threads: ${c.boardThreads.join("; ")}` : "",
    c.constitution ? `Constitution (version ${c.constitutionVersion}):\n${c.constitution}` : "Constitution: none written yet.",
  ].filter(Boolean);
  return lines.join("\n");
}

/** The model's JSON, defensively; a plain-text reply still becomes an answer. */
export function parseAnswer(text: string): AssistantAnswer {
  const t = String(text ?? "").trim();
  const start = t.indexOf("{"), end = t.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const j = JSON.parse(t.slice(start, end + 1));
      const suggestion = j.suggestion && typeof j.suggestion === "object" && ["settings", "note", "board", "constitution"].includes(j.suggestion.kind) ? {
        kind: j.suggestion.kind, label: String(j.suggestion.label ?? "Draft"),
        settings: j.suggestion.kind === "settings" && j.suggestion.settings && typeof j.suggestion.settings === "object" ? j.suggestion.settings : undefined,
        text: j.suggestion.text != null ? String(j.suggestion.text) : undefined,
        title: j.suggestion.title != null ? String(j.suggestion.title) : undefined,
        summary: j.suggestion.summary != null ? String(j.suggestion.summary) : undefined,
      } : null;
      return { answer: String(j.answer ?? "").trim() || t, citations: Array.isArray(j.citations) ? j.citations.map(String).slice(0, 6) : [], suggestion };
    } catch { /* fall through */ }
  }
  return { answer: t, citations: [], suggestion: null, raw: t };
}

export function validateQuestion(v: any): string | null {
  const q = String(v?.question ?? "").trim();
  if (!q) return "ask something";
  if (q.length > QUESTION_MAX) return `questions run up to ${QUESTION_MAX} characters`;
  if (v?.history != null && (!Array.isArray(v.history) || v.history.some((h: any) => !h || !["user", "assistant"].includes(h.role) || typeof h.text !== "string"))) return "history must be prior turns";
  return null;
}
