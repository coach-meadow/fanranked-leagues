/**
 * Ask answers on the server: the call to the model, the site-wide daily ceiling, and the
 * context each place sends. The rules, the settings list and the answer's shape are pure, in
 * shared/hosted/settingsAsk.ts. Nothing is written here; the routes record each question and what it came to in the
 * Ask log (settingsAskLog.ts).
 *
 * A league question also carries the league's current values (the values League Settings shows, sent by the page),
 * and a change request is drafted here (shared/hosted/settingsDraft.ts) and previewed through the Commissioner
 * Assistant's preview; the commissioner's Confirm sends it to the assistant's apply route, the only write.
 */
import Anthropic from "@anthropic-ai/sdk";
import { clockNow } from "../lib/clock";
import { etDate } from "./scoring/statSync";
import { type HostedDb } from "./core/db";
import { DraftEngineError, err } from "./core/errors";
import { leagueSettingsSummary } from "@shared/hosted/assistant";
import { ASK_MODEL, ASK_ANSWER_SCHEMA, ASK_PER_DAY_SITE, askSystem, leagueContextLines, parseAskAnswer, setupContextLines, validateAskQuestion, type AskModelAnswer } from "@shared/hosted/settingsAsk";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import type { SettingChange } from "@shared/hosted/assistantApply";
import { DRAFT_SCHEMA, answerValues, checkedValues, draftCandidatePaths, draftContextLines, draftFocus, draftObject, draftSystem, flattenValues, likelyHelps, parseDraft, valueLines } from "@shared/hosted/settingsDraft";
import { previewAssistantSettings } from "./assistant";
import { teamIdsOf } from "./rows";

/** Sends the instructions and one question, returns the model's text. Tests pass their own. */
export type AskCaller = (system: string, question: string) => Promise<string>;

/** Kept between calls, for as long as the key is the same: a league site's owner can change theirs as it runs. */
let client: { key: string; anthropic: Anthropic } | null = null;
/**
 * A call to Haiku 5.5 that must answer in one JSON shape (structured outputs), the instructions cached between calls
 * (they are the same text every time). The Ask answers and Describe Your League both use it.
 */
export function anthropicJsonCaller(apiKey: string, schema: Record<string, unknown>, opts: { maxTokens?: number; onUsage?: (u: Anthropic.Usage) => void } = {}): AskCaller {
  if (client?.key !== apiKey) client = { key: apiKey, anthropic: new Anthropic({ apiKey }) };
  const c = client.anthropic;
  return async (system, question) => {
    const m = await c.messages.create({
      model: ASK_MODEL,
      max_tokens: opts.maxTokens ?? 2000,
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: question }],
    });
    opts.onUsage?.(m.usage);
    if (m.stop_reason === "refusal") throw err("ask_refused", "That question cannot be answered here.");
    return m.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  };
}

/** The Ask box's caller: its answer shape. */
export const anthropicAskCaller = (apiKey: string, onUsage?: (u: Anthropic.Usage) => void): AskCaller => anthropicJsonCaller(apiKey, ASK_ANSWER_SCHEMA, { onUsage });

/** The site-wide ceiling: questions answered today (Eastern), reset at midnight. One process, so a plain counter. */
const today = { day: "", used: 0 };
export function takeDailyAsk(day = etDate(clockNow()), cap = ASK_PER_DAY_SITE): boolean {
  if (day !== today.day) { today.day = day; today.used = 0; }
  if (today.used >= cap) return false;
  today.used++;
  return true;
}

/**
 * The caller to use, with today's site-wide allowance taken: the one a test passes, else Haiku 5.5 when the key is set.
 * `after` ends the refusal's words (what still works without the model). The Ask box and the constitution's AI use it.
 */
export function readyCaller(caller: AskCaller | undefined, make: (key: string) => AskCaller, after = "The settings list still works as you type."): AskCaller {
  const key = process.env.ANTHROPIC_API_KEY;
  const call = caller ?? (key ? make(key) : null);
  if (!call) throw err("ask_unavailable", `Answers are not available right now. ${after}`);
  if (!takeDailyAsk()) throw err("ask_unavailable", `Answers are paused for today. ${after}`);
  return call;
}

/** The question checked and today's allowance taken; the caller to use. */
function ready(question: string, caller: AskCaller | undefined, make: (key: string) => AskCaller): AskCaller {
  const problem = validateAskQuestion(question);
  if (problem) throw err("bad_question", problem);
  return readyCaller(caller, make);
}

async function answer(question: string, context: readonly string[], caller?: AskCaller): Promise<AskModelAnswer> {
  const call = ready(question, caller, (key) => anthropicAskCaller(key));
  const parsed = parseAskAnswer(await call(askSystem(), `${context.join("\n")}\n\nQuestion: ${question.trim()}`));
  if (!parsed) throw err("ask_unavailable", "That answer did not come through. Try asking again.");
  return parsed;
}

/** A question from the setup wizard: no league yet, so the context is the few answers given so far. */
export function askSetupQuestion(input: { question: unknown; setup?: unknown }, caller?: AskCaller): Promise<AskModelAnswer> {
  return answer(String(input.question ?? ""), setupContextLines((input.setup ?? null) as any), caller);
}

/** The values a league question reads: what League Settings sent (its page, defaults filled in), else what the league stores. */
const leagueValues = (league: any, values: unknown) => flattenValues(checkedValues(values) ?? league.settings ?? {});

/**
 * A question from a league's League Settings, asked by its commissioner. The context carries the current values of the
 * settings the question most likely touches, and the answer comes back with the values of the settings it names.
 */
export async function askLeagueQuestion(db: HostedDb, league: any, input: { question: unknown; values?: unknown }, caller?: AskCaller): Promise<AskModelAnswer> {
  const question = String(input.question ?? "");
  const teams = await teamIdsOf(db, league.id);
  const flat = leagueValues(league, input.values);
  const context = leagueContextLines(league, teams.length, leagueSettingsSummary(league.settings ?? {}, league.kind ?? "dynasty"), valueLines(flat, likelyHelps(question)));
  const out = await answer(question, context, caller);
  return { ...out, values: answerValues(flat, out.settings) };
}

/** A drafted change, previewed: the draft to send on Confirm, every setting it moves (before and after), or why not. */
export interface LeagueChangeDraft {
  settings: Record<string, any> | null;
  changes: SettingChange[];
  problem: string | null;
  /** The setting to outline once the change lands. */
  focus: SettingsHelpKey | null;
}

const NO_DRAFT = "That could not be turned into a change. Go to the setting to change it yourself.";

/**
 * "Make the bench 6": the request turned into setting changes (schema-held to real paths, values in each setting's
 * type), then the assistant's preview of what would move. Nothing is written here.
 */
export async function draftLeagueChange(db: HostedDb, league: any, input: { question: unknown; settings?: unknown; values?: unknown }, caller?: AskCaller): Promise<LeagueChangeDraft> {
  const question = String(input.question ?? "");
  const call = ready(question, caller, (key) => anthropicJsonCaller(key, DRAFT_SCHEMA));
  const named = (Array.isArray(input.settings) ? input.settings : []).filter((k): k is SettingsHelpKey => typeof k === "string" && k in SETTINGS_HELP).slice(0, 3);
  const flat = leagueValues(league, input.values);
  const paths = draftCandidatePaths(flat, named, question);
  if (paths.length === 0) return { settings: null, changes: [], problem: NO_DRAFT, focus: named[0] ?? null };
  const parsed = parseDraft(await call(draftSystem(), `Settings:\n${draftContextLines(flat, paths).join("\n")}\n\nRequest: ${question.trim()}`), flat);
  if (!parsed) throw err("ask_unavailable", "That draft did not come through. Try asking again.");
  if (parsed.changes.length === 0) return { settings: null, changes: [], problem: parsed.cannot ?? NO_DRAFT, focus: named[0] ?? null };
  const draft = draftObject(parsed.changes);
  const focus = draftFocus(parsed.changes, named);
  try {
    const preview = await previewAssistantSettings(db, league.id, draft);
    return { settings: draft, changes: preview.changes, problem: preview.problem, focus };
  } catch (e) {
    if (e instanceof DraftEngineError) return { settings: null, changes: [], problem: e.message, focus };
    throw e;
  }
}
