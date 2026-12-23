/** How the site tells its members things. Browser alerts need only a pair of keys, which the site makes for itself. */
import webpush from "web-push";
import type { SiteNotices } from "../../../shared/hosted/siteSetup";
import { hostedWorkersEnabled } from "../../../server/config";
import { db } from "../../../server/db";
import { BOT_PERMISSIONS, botInstallUrl, discordConfig, oauthRedirectUri } from "../../../server/discord/api";
import { discordBotStatus, startDiscordBot, stopDiscordBot } from "../../../server/discord/bot";
import { currentWebSender, subscriptionsForUser, webPushConfigFromEnv } from "../../../server/hosted/webPush";
import { AccountError } from "../accounts/accounts";
import { saveSiteSettings, setOnHost, siteSettings, type SecretName } from "../settings";
import type { DiscordKeys, EmailKeys } from "./noticeKeys";

const DISCORD_KEYS = ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_BOT_TOKEN", "DISCORD_PUBLIC_KEY"] as const satisfies readonly SecretName[];
const EMAIL_KEYS = ["RESEND_API_KEY", "EMAIL_FROM"] as const satisfies readonly SecretName[];
const isOn = (name: SecretName) => Boolean(process.env[name]);

export async function ensureBrowserAlerts(): Promise<void> {
  if (webPushConfigFromEnv()) return;
  const { publicKey, privateKey } = webpush.generateVAPIDKeys();
  // The push services write here if the site misbehaves.
  await saveSiteSettings({ secrets: { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: `mailto:${siteSettings().adminEmails[0]}` } });
}

export const siteUrl = () => process.env.PUBLIC_SITE_URL!;

export function siteNotices(): SiteNotices {
  const discord = discordConfig();
  return {
    alerts: { on: webPushConfigFromEnv() !== null },
    discord: {
      on: discord !== null, onHost: DISCORD_KEYS.some(setOnHost), connected: discordBotStatus().connected,
      redirectUrl: oauthRedirectUri({ siteUrl: siteUrl() }), interactionsUrl: null,
      inviteUrl: discord && botInstallUrl(discord, BOT_PERMISSIONS),
    },
    email: { on: isOn("RESEND_API_KEY"), onHost: EMAIL_KEYS.some(setOnHost), from: process.env.EMAIL_FROM ?? null },
  };
}

export const noticesResult = () => {
  const { alerts, discord, email } = siteNotices();
  return [alerts.on && "Browser Alerts", discord.on && "Discord", email.on && "Email"].filter(Boolean).join(", ") || "None";
};

/** Throws when the host set these keys itself: a saved one would never be read. */
export function mayChange(kind: "discord" | "email"): void {
  if ((kind === "discord" ? DISCORD_KEYS : EMAIL_KEYS).some(setOnHost)) throw new AccountError("These keys are set on your host. Change or remove them there.", 409);
}

/** The bot signs in with the keys as they are now, or out when there are none. */
function restartBot(): void {
  stopDiscordBot();
  if (hostedWorkersEnabled && discordConfig()) startDiscordBot(db);
}

export async function saveDiscord(keys: DiscordKeys | null): Promise<void> {
  await saveSiteSettings({
    secrets: { DISCORD_CLIENT_ID: keys?.clientId ?? null, DISCORD_CLIENT_SECRET: keys?.clientSecret ?? null, DISCORD_BOT_TOKEN: keys?.botToken ?? null, DISCORD_PUBLIC_KEY: keys?.publicKey ?? null },
    ...(keys && { choices: { steps: { notices: true as const } } }),
  });
  restartBot();
}

export const saveEmail = (keys: EmailKeys | null) => saveSiteSettings({
  secrets: { RESEND_API_KEY: keys?.apiKey ?? null, EMAIL_FROM: keys?.from ?? null },
  ...(keys && { choices: { steps: { notices: true as const } } }),
});

const webSender = currentWebSender();
/** Sends one alert to each browser this person turned alerts on in. Answers how many took it. */
export async function sendTestAlert(userId: string): Promise<number> {
  const send = webSender();
  if (!send) throw new AccountError("Browser alerts are not on yet. Finish the sign-in step first.", 409);
  const browsers = await subscriptionsForUser(db, userId);
  if (!browsers.length) throw new AccountError("Turn on alerts in this browser first.", 409);
  const alert = JSON.stringify({ title: siteSettings().name ?? "Your league site", body: "Alerts work in this browser.", url: siteUrl(), tag: "test" });
  const sent = await Promise.allSettled(browsers.map((b) => send({ endpoint: b.endpoint, keys: { p256dh: b.p256dh, auth: b.auth } }, alert)));
  const took = sent.filter((s) => s.status === "fulfilled").length;
  if (!took) throw new AccountError("The alert did not go through. Turn alerts off and on again in this browser, then try once more.", 502);
  return took;
}
