/** Trying a host's keys on Discord and Resend before they are saved, and saying in plain words what is wrong with them. */
import { DiscordApiError, discordRequest, oauthRedirectUri } from "../../../server/discord/api";
import { fieldAt } from "../../../shared/hosted/jsonRead";
import { RESEND_URL } from "../../../server/email/resend";
import { fetchWithTimeout } from "../../../server/lib/http";
import { AccountError } from "../accounts/accounts";

export interface DiscordKeys { clientId: string; clientSecret: string; botToken: string; publicKey: string }
export interface EmailKeys { apiKey: string; from: string }

const text = (body: unknown, name: string) => { const v = fieldAt(body, name); return typeof v === "string" ? v.trim() : ""; };

// ── Discord ─────────────────────────────────────────────────────────────────

/** The public key may be left out: Discord tells it to whoever has the bot's token. */
export function readDiscordKeys(body: unknown): Omit<DiscordKeys, "publicKey"> & { publicKey: string | null } {
  const clientId = text(body, "clientId"), clientSecret = text(body, "clientSecret"), botToken = text(body, "botToken").replace(/^Bot\s+/i, ""), publicKey = text(body, "publicKey").toLowerCase();
  if (!/^\d{17,20}$/.test(clientId)) throw new AccountError("The Application ID is a long number. Copy it from General Information on Discord's developer page.");
  if (!clientSecret || /\s/.test(clientSecret)) throw new AccountError("Copy the Client Secret from the OAuth2 page. Press Reset Secret there to see it.");
  if (!botToken || /\s/.test(botToken)) throw new AccountError("Copy the bot's token from the Bot page. Press Reset Token there to see it.");
  if (publicKey && !/^[0-9a-f]{64}$/.test(publicKey)) throw new AccountError("The Public Key is 64 letters and digits. Copy it from General Information, or leave it empty.");
  return { clientId, clientSecret, botToken, publicKey: publicKey || null };
}

interface Application { id: string; name?: string; verify_key?: string; flags?: number; redirect_uris?: string[]; interactions_endpoint_url?: string | null }
/** The Message Content switch, for an app in many servers and for one in under a hundred. */
const MESSAGE_CONTENT_FLAGS = (1 << 18) | (1 << 19);

const noAnswer = (e: DiscordApiError) => new AccountError(e.status === 429 ? "Discord asked us to slow down. Wait a minute and try again." : "Discord did not answer. Try again in a minute.", 502);

/** Signs in to Discord as the bot and as the app. Answers the keys to save, and what is left to do on Discord's page. */
export async function tryDiscordKeys(given: ReturnType<typeof readDiscordKeys>, siteUrl: string): Promise<{ keys: DiscordKeys; appName: string; todo: string[] }> {
  const cfg = { ...given, siteUrl };
  const ask = async <T>(refused: string, work: Promise<T>): Promise<T> => {
    try { return await work; }
    catch (e) {
      if (!(e instanceof DiscordApiError)) throw e;
      throw e.status >= 400 && e.status < 500 && e.status !== 429 ? new AccountError(refused) : noAnswer(e);
    }
  };
  const app = await ask("Discord does not know that bot token. On the Bot page press Reset Token and copy the new one.", discordRequest<Application>("GET", "/applications/@me", {}, cfg));
  if (app.id !== given.clientId) throw new AccountError("The bot token belongs to a different Discord app than the Application ID. Copy both from the same app.");
  if (given.publicKey && app.verify_key && app.verify_key !== given.publicKey) throw new AccountError("The Public Key is not this app's. Copy it again from General Information, or leave it empty.");
  await ask("Discord does not accept that Client Secret for this app. On the OAuth2 page press Reset Secret and copy the new one.", discordRequest("POST", "/oauth2/token", {
    auth: "none", body: new URLSearchParams({ client_id: given.clientId, client_secret: given.clientSecret, grant_type: "client_credentials", scope: "identify" }),
  }, cfg));

  const todo: string[] = [];
  const redirect = oauthRedirectUri(cfg);
  if (app.redirect_uris && !app.redirect_uris.includes(redirect)) todo.push(`On the OAuth2 page, add this under Redirects: ${redirect}`);
  if (app.flags !== undefined && !(app.flags & MESSAGE_CONTENT_FLAGS)) todo.push("On the Bot page, turn on Message Content Intent, so chat in your Discord server reaches the league.");
  if (app.interactions_endpoint_url) todo.push("On General Information, empty the Interactions Endpoint URL. While it is filled in, the bot cannot hear its commands.");
  return { keys: { ...given, publicKey: given.publicKey ?? app.verify_key ?? "" }, appName: app.name ?? "your bot", todo };
}

// ── Email (Resend) ──────────────────────────────────────────────────────────

const ADDRESS = /^[^\s@<>,"]+@([^\s@<>,"]+\.[^\s@<>,"]+)$/;

/** "league@example.com" or "Elm Street <league@example.com>"; a bare address goes out under the site's name. */
export function readEmailKeys(body: unknown, siteName: string): EmailKeys & { domain: string } {
  const apiKey = text(body, "apiKey"), typed = text(body, "from");
  if (!/^re_\S+$/.test(apiKey)) throw new AccountError("A Resend key starts with re_. Copy it from API Keys in Resend.");
  const [, name = "", inside] = /^(.*?)\s*<([^<>]+)>$/.exec(typed) ?? [];
  const address = (inside ?? typed).trim(), domain = ADDRESS.exec(address)?.[1].toLowerCase();
  if (!domain) throw new AccountError("Check the From address. It looks like league@yourdomain.com.");
  if (domain === "resend.dev") throw new AccountError("A resend.dev address only reaches your own inbox, never your members. Use an address at a domain you added to Resend.");
  const shown = (name || siteName).replace(/["<>\r\n\\]/g, "").trim();
  return { apiKey, from: shown ? `"${shown}" <${address}>` : address, domain };
}

/** Sends the owner one email with the key: a key that only sends cannot be tried any other way. */
export async function tryEmailKeys({ apiKey, from, domain }: ReturnType<typeof readEmailKeys>, to: string, siteName: string): Promise<void> {
  let status: number, said: string;
  try {
    const r = await fetchWithTimeout(RESEND_URL, {
      method: "POST", timeoutMs: 15_000, headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject: `Email works on ${siteName}`, text: `This is a test from ${siteName}. Your members can now choose to get league notices by email.` }),
    });
    if (r.ok) return;
    status = r.status;
    said = String(fieldAt(await r.json().catch(() => null), "message") ?? "");
  } catch { throw new AccountError("Resend did not answer. Try again in a minute.", 502); }
  if (/api key/i.test(said) || status === 401) throw new AccountError("Resend does not accept that key. Make a new one under API Keys and copy it whole.");
  if (/verif|testing emails/i.test(said) || status === 403) throw new AccountError(`Resend has not verified ${domain} yet. Add it under Domains in Resend, finish the records it asks for, then try again.`);
  if (status === 429) throw new AccountError("Resend says this account has sent all it may for now. Try again later.", 502);
  if (status >= 500) throw new AccountError("Resend is having trouble. Try again in a minute.", 502);
  throw new AccountError(said ? `Resend refused the test email: ${said}` : "Resend refused the test email. Check the From address.");
}
