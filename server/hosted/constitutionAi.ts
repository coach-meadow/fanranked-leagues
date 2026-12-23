/**
 * FanRanked AI on the constitution: Rule Check, Write a Rule and Paste, each one call to Haiku 5.5
 * through the Ask box's caller (structured outputs, the site-wide daily ceiling). The rules, the answer shapes and the
 * checks are pure, in shared/hosted/constitutionAi.ts; the template comes from the constitution's owner. Nothing is
 * written here: the commissioner's choices are saved by publishing, and a setting is changed only through the
 * Commissioner Assistant's preview and Confirm.
 */
import { CHECK_SCHEMA, PASTE_MAX, PASTE_SCHEMA, WRITE_SCHEMA, answersContext, checkSystem, parseCheck, parsePaste, parseWrite, pasteParts, pasteSystem, settingsContext, splitPasted, writeSystem, type ReadPart, type RuleFinding, type WrittenRule } from "@shared/hosted/constitutionAi";
import { ARTICLE_BODY_MAX, ARTICLE_TITLE_MAX } from "@shared/hosted/constitutionTemplate";
import { err } from "./core/errors";
import { assertChatClean } from "./chatSafetyError";
import { anthropicJsonCaller, readyCaller, type AskCaller } from "./settingsAsk";
import { leagueTemplate, type TemplateRead } from "./constitution";

const AFTER = "You can still edit the articles yourself.";
/** The longest plain-words rule Write a Rule reads. */
export const RULE_TEXT_MAX = 1000;
const NOT_THROUGH = "That did not come through. Try again.";

const settingsBlock = (template: ReturnType<typeof leagueTemplate>) => `Articles from League Settings:\n\n${settingsContext(template)}`;

/** Rule Check on one article in the commissioner's own words: where it disagrees with League Settings. */
export async function checkArticle(league: any, read: TemplateRead, input: any, caller?: AskCaller): Promise<{ findings: RuleFinding[] }> {
  const title = String(input?.title ?? "").trim().slice(0, ARTICLE_TITLE_MAX);
  const body = String(input?.body ?? "").replace(/\r\n/g, "\n").trim();
  if (!body) throw err("bad_constitution", "there are no words to check");
  if (body.length > ARTICLE_BODY_MAX) throw err("bad_constitution", `an article runs up to ${ARTICLE_BODY_MAX} characters`);
  const call = readyCaller(caller, (key) => anthropicJsonCaller(key, CHECK_SCHEMA), AFTER);
  const template = leagueTemplate(league, read);
  const findings = parseCheck(await call(checkSystem(), `${settingsBlock(template)}\n\nThe commissioner's article${title ? ` "${title}"` : ""}:\n${body}`), body, template);
  if (!findings) throw err("ask_unavailable", NOT_THROUGH);
  return { findings };
}

/** Write a Rule: the commissioner's plain words as a drafted article, or the setting they are about. */
export async function writeRule(league: any, read: TemplateRead, input: any, caller?: AskCaller): Promise<WrittenRule> {
  const text = String(input?.text ?? "").trim();
  if (!text) throw err("bad_constitution", "say the rule in a few words");
  if (text.length > RULE_TEXT_MAX) throw err("bad_constitution", `a rule runs up to ${RULE_TEXT_MAX} characters`);
  assertChatClean(text);
  const call = readyCaller(caller, (key) => anthropicJsonCaller(key, WRITE_SCHEMA), AFTER);
  const template = leagueTemplate(league, read);
  const out = parseWrite(await call(writeSystem(), `${settingsBlock(template)}\n\nThe commissioner's rule:\n${text}`), text, template);
  if (!out) throw err("ask_unavailable", NOT_THROUGH);
  if (out.kind === "article") assertChatClean(`${out.title}\n${out.body}`);
  return out;
}

/** Paste: a league's existing rules split into parts, each matched to a template article and checked. */
export async function readPasted(league: any, read: TemplateRead, input: any, caller?: AskCaller): Promise<{ parts: ReadPart[] }> {
  const text = String(input?.text ?? "");
  if (text.length > PASTE_MAX) throw err("bad_constitution", `paste up to ${PASTE_MAX.toLocaleString("en-US")} characters`);
  const parts = splitPasted(text);
  if (parts.length === 0) throw err("bad_constitution", "there are no rules in that text");
  assertChatClean(text);
  const call = readyCaller(caller, (key) => anthropicJsonCaller(key, PASTE_SCHEMA, { maxTokens: 6000 }), AFTER);
  const template = leagueTemplate(league, read);
  const others = answersContext(template);
  const out = parsePaste(await call(pasteSystem(), `${settingsBlock(template)}${others ? `\n\nOther articles (match only):\n${others}` : ""}\n\nThe pasted rules:\n\n${pasteParts(parts)}`), parts, template);
  if (!out) throw err("ask_unavailable", NOT_THROUGH);
  return { parts: out };
}
