import { siteName, onNameChange } from "../../league-site/identity";
/**
 * The Ask log: every question the Ask box takes, every change request it tries to draft and every
 * Describe Your League fill, with what happened to it, so the admin can read the ones it could not answer and turn
 * them into catalog, prompt or feature fixes. Pure: the places, the outcomes and their labels, what each kind of reply
 * records, and how a stored row reads in the admin. server/hosted/settingsAskLog.ts writes and reads the rows
 * (migration 0123).
 */
import { SETTINGS_HELP } from "./settingsHelp";
import { SETTINGS_SECTIONS } from "./settingsCatalog";
import { settingLabel, type SettingChange } from "./assistantApply";
import { DESCRIBE_TEXT_MAX, type DescribedSetup } from "./setupDescribe";
import type { AskModelAnswer } from "./settingsAsk";

export const ASK_LOG_PLACES = ["setup", "league", "draft", "describe"] as const;
export type AskLogPlace = (typeof ASK_LOG_PLACES)[number];
export const ASK_LOG_PLACE_LABEL: Record<AskLogPlace, string> = {
  setup: "League Setup",
  league: "League Settings",
  draft: "Change Request",
  describe: "Describe Your League",
};

export const ASK_LOG_OUTCOMES = ["answered", "no_setting", "not_supported", "off_topic", "drafted", "not_drafted", "failed"] as const;
export type AskLogOutcome = (typeof ASK_LOG_OUTCOMES)[number];
export let ASK_LOG_OUTCOME_LABEL: Record<AskLogOutcome, string> = {
  answered: "Answered",
  no_setting: "No Setting Named",
  not_supported: `Not on ${siteName()}`,
  off_topic: "Off Topic",
  drafted: "Drafted",
  not_drafted: "Not Drafted",
  failed: "Failed",
}; onNameChange(() => { ASK_LOG_OUTCOME_LABEL = {
  answered: "Answered",
  no_setting: "No Setting Named",
  not_supported: `Not on ${siteName()}`,
  off_topic: "Off Topic",
  drafted: "Drafted",
  not_drafted: "Not Drafted",
  failed: "Failed",
}; });
/**
 * What the admin list calls Couldn't Answer: an answer that named no setting, something FanRanked does not have, a
 * change that could not be drafted, or no answer at all. Off-topic questions are their own view: no fix answers them.
 */
export const COULD_NOT_ANSWER: readonly AskLogOutcome[] = ["no_setting", "not_supported", "not_drafted", "failed"];

/** The admin list's views. */
export const ASK_LOG_VIEWS = ["missed", "off_topic", "all"] as const;
export type AskLogView = (typeof ASK_LOG_VIEWS)[number];

/** Refusals made before the model is asked (empty or too long): nothing to learn from, so not logged. */
export const ASK_LOG_SKIPPED_CODES: readonly string[] = ["bad_question", "bad_description"];

/** The longest text a row keeps: a question or a description (the longest thing anyone can send), and an answer. */
export const ASK_LOG_TEXT_MAX = DESCRIBE_TEXT_MAX;
const ANSWER_MAX = 2000;

/** What a reply records, beyond where it was asked and the words asked. */
export interface AskLogResult {
  outcome: AskLogOutcome;
  answer: string | null;
  settings: string[];
}

/** The words asked, as a row keeps them. */
export const askLogQuestion = (raw: unknown): string => String(raw ?? "").trim().slice(0, ASK_LOG_TEXT_MAX);
const clip = (s: string | null): string | null => (s == null ? null : s.slice(0, ANSWER_MAX));

/** An Ask answer, in setup or League Settings. */
export function askLogOfAnswer(a: AskModelAnswer): AskLogResult {
  const named = [...a.settings, ...a.sections];
  const outcome: AskLogOutcome = !a.onTopic ? "off_topic" : !a.supported ? "not_supported" : named.length ? "answered" : "no_setting";
  return { outcome, answer: clip(a.answer), settings: named };
}

/** A change request's draft: the changes it would make, or why it made none (a refusal, a lock, nothing to change). */
export function askLogOfDraft(d: { changes: readonly SettingChange[]; problem: string | null }): AskLogResult {
  const lines = d.changes.map((c) => `${c.label}: ${c.before} → ${c.after}`).join("; ");
  const settings = d.changes.map((c) => c.path);
  if (d.changes.length > 0 && !d.problem) return { outcome: "drafted", answer: clip(lines), settings };
  return { outcome: "not_drafted", answer: clip([d.problem, lines].filter(Boolean).join(" ") || null), settings };
}

/** A Describe Your League fill: how many answers it filled, and what it asked for that FanRanked does not have. */
export function askLogOfDescribe(d: DescribedSetup): AskLogResult {
  const filled = Object.entries(d).filter(([k, v]) => k !== "notDone" && k !== "rosterComplete" && v != null && !(Array.isArray(v) && v.length === 0)).length;
  const head = `Filled ${filled} ${filled === 1 ? "answer" : "answers"}.`;
  if (d.notDone.length > 0) return { outcome: "not_supported", answer: clip(`${head} Not on ${siteName()}: ${d.notDone.join("; ")}.`), settings: [] };
  return { outcome: filled > 0 ? "answered" : "no_setting", answer: head, settings: [] };
}

/** A setting a row names, as the admin reads it: its label, else the key. */
export function askLogSettingLabel(key: string): string {
  if (key in SETTINGS_HELP) return SETTINGS_HELP[key as keyof typeof SETTINGS_HELP].label;
  if (key in SETTINGS_SECTIONS) return SETTINGS_SECTIONS[key as keyof typeof SETTINGS_SECTIONS].label;
  return key.includes(".") ? settingLabel(key) : key;
}

export const isAskLogPlace = (v: unknown): v is AskLogPlace => ASK_LOG_PLACES.includes(v as AskLogPlace);
export const isAskLogOutcome = (v: unknown): v is AskLogOutcome => ASK_LOG_OUTCOMES.includes(v as AskLogOutcome);
export const isAskLogView = (v: unknown): v is AskLogView => ASK_LOG_VIEWS.includes(v as AskLogView);
