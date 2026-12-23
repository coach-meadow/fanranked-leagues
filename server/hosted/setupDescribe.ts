/**
 * Describe Your League on the server: the commissioner's description in, the setup answers Haiku 5.5
 * reads out of it back, checked. Shares the Ask box's caller and its per-person and site-wide daily limits. Nothing
 * is created: the wizard fills its answers and the commissioner checks them on Review. The route records the
 * description and what it came to in the Ask log (settingsAskLog.ts).
 */
import { err } from "./core/errors";
import { anthropicJsonCaller, takeDailyAsk, type AskCaller } from "./settingsAsk";
import { DESCRIBE_SCHEMA, describeSystem, parseDescribedSetup, validateDescription, type DescribedSetup } from "@shared/hosted/setupDescribe";

/** A description has more to read than a question: room for thinking and every field. */
export const DESCRIBE_MAX_TOKENS = 4000;

export async function describeSetup(input: { text: unknown }, caller?: AskCaller): Promise<DescribedSetup> {
  const problem = validateDescription(input.text);
  if (problem) throw err("bad_description", problem);
  const key = process.env.ANTHROPIC_API_KEY;
  const call = caller ?? (key ? anthropicJsonCaller(key, DESCRIBE_SCHEMA, { maxTokens: DESCRIBE_MAX_TOKENS }) : null);
  if (!call) throw err("ask_unavailable", "Filling in a setup is not available right now. Every step still works by hand.");
  if (!takeDailyAsk()) throw err("ask_unavailable", "Filling in a setup is paused for today. Every step still works by hand.");
  const parsed = parseDescribedSetup(await call(describeSystem(), `League description:\n${String(input.text).trim()}`));
  if (!parsed) throw err("ask_unavailable", "That did not come through. Try again, or set the steps by hand.");
  return parsed;
}
