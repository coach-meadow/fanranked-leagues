/**
 * The bot's event loop (integration phase 2, Sep 22 2026): starts the gateway
 * when the Discord env vars exist and routes each event to its handler. Chat
 * in, deletes, edits and reactions, the catch-up after a restart, a channel made, renamed or deleted in a server
 * (channelSync.ts), and the bot losing a server. Interactions (buttons,
 * commands) are dispatched from here too as they land in later slices.
 */
import { setDraftMirrorDb } from "../hosted/draftEngine";
import type { HostedDb } from "../hosted/core/db";
import { fieldAt } from "../../shared/hosted/jsonRead";
import { discordConfig, thrownMessage } from "./api";
import { GatewayClient } from "./gateway";
import { copyMessageIn, copyDraftMessageIn, copyThreadMessageIn, removeMessageIn, editMessageIn, reactionIn, type GatewayMessage, type GatewayReaction } from "./chatIn";
import { catchUpChat, markSeen } from "./catchUp";
import { channelEventIn, syncAllLeagueChannels } from "./channelSync";
import { markGuildGone, guildsReady } from "./guild";
import { hostedDiscordGuilds } from "../../shared/models/hostedDiscord";
import { eq } from "drizzle-orm";
import { registerCommands } from "./commands";
import { resumeImports, stopImport } from "./historyImport";
import { handleInteraction } from "./handlers";
import type { Interaction } from "./interactions";

let client: GatewayClient | null = null;

export function discordBotStatus(): { running: boolean; connected: boolean; messageContent: boolean } {
  return { running: !!client, connected: !!client?.connected, messageContent: !!client?.messageContent };
}

/** A channel event's payload: the parts the channel sync reads. */
type GatewayChannel = { id?: string; guild_id?: string; type?: number };

export type InteractionHandler = (db: HostedDb, interaction: Interaction) => Promise<void>;
let onInteraction: InteractionHandler | null = null;
/** Later slices register the button and command handler here. */
export function setInteractionHandler(h: InteractionHandler | null): void { onInteraction = h; }

export function startDiscordBot(db: HostedDb): GatewayClient | null {
  const cfg = discordConfig();
  if (!cfg) { console.log("[discord-gw] DISCORD_* env unset; bot not started"); return null; }
  if (client) return client;
  setDraftMirrorDb(db); // the draft engine mirrors its events into #draft from here on
  client = new GatewayClient({
    token: cfg.botToken,
    onDispatch: async (event, data) => {
      switch (event) {
        case "MESSAGE_CREATE": {
          const d = data as GatewayMessage | null | undefined;
          if (!d?.guild_id) return; // DMs to the bot are not league chat
          const r = await copyMessageIn(db, d);
          if (r.leagueId) await markSeen(db, r.leagueId, String(d.id), r.channelRowId ?? null); // where a restart's catch-up starts from
          if (r.copied) { console.log(`[discord-gw] chat in: ${d.author?.username ?? "?"} -> league`); return; }
          if (r.reason === "not_chat") {
            const dr = await copyDraftMessageIn(db, d);
            if (dr.copied) { console.log(`[discord-gw] draft chat in: ${d.author?.username ?? "?"} -> draft room`); return; }
            const tr = await copyThreadMessageIn(db, d);
            if (tr.copied) console.log(`[discord-gw] thread reply in: ${d.author?.username ?? "?"} -> board`);
          }
          return;
        }
        case "MESSAGE_UPDATE": { const d = data as GatewayMessage | null | undefined; if (d?.guild_id && d?.author) await editMessageIn(db, d); return; }
        case "MESSAGE_DELETE": await removeMessageIn(db, String(fieldAt(data, "id") ?? "")); return;
        case "MESSAGE_DELETE_BULK": { const ids = fieldAt(data, "ids"); for (const id of Array.isArray(ids) ? ids : []) await removeMessageIn(db, String(id)); return; }
        case "MESSAGE_REACTION_ADD": await reactionIn(db, (data ?? {}) as GatewayReaction, true); return;
        case "MESSAGE_REACTION_REMOVE": await reactionIn(db, (data ?? {}) as GatewayReaction, false); return;
        // A fresh session (a deploy, or one Discord would not resume) missed whatever was said while it was down.
        case "READY": {
          // First the channels (one made, renamed or deleted in the server while the bot was away), then what was said in them.
          const s = await syncAllLeagueChannels(db).catch((e: unknown) => { console.warn("[discord-gw] channel sync failed:", thrownMessage(e)); return null; });
          if (s?.changed) console.log(`[discord-gw] chat channels brought in step with ${s.changed} of ${s.leagues} servers`);
          const r = await catchUpChat(db);
          if (r.copied) console.log(`[discord-gw] caught up ${r.copied} chat messages in ${r.leagues} leagues`);
          // A past-messages import a restart cut short picks up where it stopped (in the background: it can be long).
          void resumeImports(db).then((n) => { if (n) console.log(`[discord-gw] ${n} past-message imports carried on`); }).catch((e: unknown) => console.warn("[discord-gw] import resume failed:", thrownMessage(e)));
          return;
        }
        case "CHANNEL_CREATE": case "CHANNEL_UPDATE": case "CHANNEL_DELETE": await channelEventIn(db, event as "CHANNEL_CREATE" | "CHANNEL_UPDATE" | "CHANNEL_DELETE", data as GatewayChannel | null | undefined); return;
        case "GUILD_DELETE": {
          // unavailable=true is an outage, not a removal
          const d = data as { id?: string; unavailable?: boolean } | null | undefined;
          if (d?.unavailable || !d?.id || !(await guildsReady(db))) return;
          const rows: { leagueId: string }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(eq(hostedDiscordGuilds.guildId, String(d.id)));
          for (const r of rows) { stopImport(r.leagueId); await markGuildGone(db, r.leagueId, "The app was removed from that server. Add it again and reconnect."); }
          return;
        }
        case "INTERACTION_CREATE": if (onInteraction) await onInteraction(db, data as Interaction); return;
        default: return;
      }
    },
  });
  if (!onInteraction) onInteraction = handleInteraction;
  client.start();
  registerCommands().then((r) => { if (r.registered) console.log(`[discord-gw] registered ${r.count} slash commands`); }).catch((e: unknown) => console.warn("[discord-gw] command registration failed:", thrownMessage(e)));
  return client;
}

export function stopDiscordBot(): void { client?.stop(); client = null; }
