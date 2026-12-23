/** The host's own Claude key: tried with one tiny question before it is kept, at work at once, and never sent back. */
import Anthropic from "@anthropic-ai/sdk";
import type { SiteAi } from "../../../shared/hosted/siteSetup";
import { ASK_MODEL } from "../../../shared/hosted/settingsAsk";
import { AccountError } from "../accounts/accounts";
import { saveSiteSettings, setOnHost } from "../settings";

export const siteAi = (): SiteAi => ({ on: Boolean(process.env.ANTHROPIC_API_KEY), onHost: setOnHost("ANTHROPIC_API_KEY") });

/** A real question, not a list of models: only that shows the account has credit to answer one. */
async function tryAiKey(apiKey: string): Promise<void> {
  const client = new Anthropic({ apiKey, authToken: null, timeout: 20_000, maxRetries: 1 });
  try { await client.messages.create({ model: ASK_MODEL, max_tokens: 16, output_config: { effort: "low" }, messages: [{ role: "user", content: "Say OK." }] }); }
  catch (e) {
    if (e instanceof Anthropic.APIConnectionError) throw new AccountError("Anthropic did not answer. Try again in a minute.", 502);
    if (!(e instanceof Anthropic.APIError)) throw e;
    if (e.status === 401) throw new AccountError("Anthropic does not accept that key. Make a new one in the Claude Console and copy it whole.");
    if (/credit balance|billing/i.test(e.message)) throw new AccountError("That key works, but its account has no credit. Add some under Billing in the Claude Console, then try again.");
    if (e.status === 403 || e.status === 404) throw new AccountError("That key is not allowed to use the model this site asks. Make a key with no limits on models in the Claude Console.");
    if (e.status === 429) throw new AccountError("Anthropic says this account has asked all it may for now. Try again in a minute.", 502);
    if (e.status && e.status < 500) throw new AccountError("Anthropic refused the test question. Check the key's account in the Claude Console.");
    throw new AccountError("Anthropic is having trouble. Try again in a minute.", 502);
  }
}

/** Saves the key once it has answered; null forgets the saved one. */
export async function changeAiKey(given: unknown): Promise<SiteAi> {
  if (setOnHost("ANTHROPIC_API_KEY")) throw new AccountError("This key is set on your host. Change or remove it there.", 409);
  let apiKey: string | null = null;
  if (given !== null) {
    apiKey = typeof given === "string" ? given.trim() : "";
    if (/^sk-ant-admin/.test(apiKey)) throw new AccountError("That is an admin key, which cannot ask questions. Make one under API Keys in the Claude Console.");
    if (!/^sk-ant-\S+$/.test(apiKey)) throw new AccountError("A Claude key starts with sk-ant-. Copy it from API Keys in the Claude Console.");
    await tryAiKey(apiKey);
  }
  await saveSiteSettings({ secrets: { ANTHROPIC_API_KEY: apiKey } });
  return siteAi();
}
