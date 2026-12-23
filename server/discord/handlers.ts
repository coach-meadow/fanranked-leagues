import { siteName, siteAddress } from "../../league-site/identity";
/**
 * Interaction dispatch (integration phase 2b, Sep 22 2026). Every click or
 * command resolves the Discord user to a linked FanRanked account first, then
 * calls the same league function the site calls. Unlinked members get one
 * ephemeral line pointing at My Team on FanRanked. Handlers for each kind
 * live in actions.ts; this file only routes and guards.
 */
import type { HostedDb } from "../hosted/core/db";
import { fieldAt } from "../../shared/hosted/jsonRead";
import { discordConfig, thrownMessage } from "./api";
import { linkForDiscordUser, type DiscordLink } from "./link";
import { guildConnection } from "./guild";
import { InteractionType, interactionUser, parseCustomId, reply, deferUpdate, deferReply, editOriginal, followUp, showModal, type Interaction } from "./interactions";
import { runCommand, runComponent, modalFor, type ActionContext } from "./actions";

const SITE = () => discordConfig()?.siteUrl ?? `${siteAddress()}`;

export function unlinkedText(): string {
  return `Connect your Discord to ${siteName()} first: open My Team on any of your leagues at ${SITE()}/leagues and press Connect Discord. Then try again.`;
}

async function contextFor(db: HostedDb, i: Interaction): Promise<ActionContext | { unlinked: true }> {
  const u = interactionUser(i);
  if (!u) return { unlinked: true };
  const link = await linkForDiscordUser(db, u.id);
  if (!link) return { unlinked: true };
  const conn = i.guild_id ? await connectionForGuild(db, i.guild_id) : null;
  return { db, interaction: i, link, discordUser: u, guildLeagueId: conn?.leagueId ?? null, site: SITE() };
}

async function connectionForGuild(db: HostedDb, guildId: string): Promise<{ leagueId: string } | null> {
  const { hostedDiscordGuilds } = await import("../../shared/models/hostedDiscord");
  const { eq, and } = await import("drizzle-orm");
  const { guildsReady } = await import("./guild");
  if (!(await guildsReady(db))) return null;
  const [row]: { leagueId: string }[] = await db.select({ leagueId: hostedDiscordGuilds.leagueId }).from(hostedDiscordGuilds).where(and(eq(hostedDiscordGuilds.guildId, guildId), eq(hostedDiscordGuilds.status, "connected"))).limit(1);
  return row ?? null;
}

/** The gateway hands every INTERACTION_CREATE here. Never throws. */
export async function handleInteraction(db: HostedDb, i: Interaction): Promise<void> {
  try {
    if (i.type === InteractionType.APPLICATION_COMMAND) {
      const ctx = await contextFor(db, i);
      if ("unlinked" in ctx) return reply(i, { content: unlinkedText() });
      await deferReply(i, true);
      try {
        const out = await runCommand(ctx);
        await editOriginal(i, out);
      } catch (e) {
        const body = fieldAt(e, "body");
        console.warn(`[discord-gw] /${i.data?.name ?? "?"} failed:`, thrownMessage(e), body ? JSON.stringify(body).slice(0, 600) : "");
        await editOriginal(i, { content: errorLine(e) }).catch(() => {});
      }
      return;
    }
    if (i.type === InteractionType.MESSAGE_COMPONENT || i.type === InteractionType.MODAL_SUBMIT) {
      const cid = parseCustomId(i.data?.custom_id);
      if (!cid) return reply(i, { content: `That button is from an older card. Open the league on ${siteName()} instead.` });
      const ctx = await contextFor(db, i);
      if ("unlinked" in ctx) return reply(i, { content: unlinkedText() });
      // Buttons that open a text box (trade block Wants, claim Bid, commissioner Note) answer with the modal; its submit comes back through the normal path.
      if (i.type === InteractionType.MESSAGE_COMPONENT) {
        const mf = await modalFor(ctx, cid);
        if (mf && "modal" in mf) return showModal(i, mf.modal);
        if (mf && "refuse" in mf) return reply(i, { content: mf.refuse });
      }
      await deferUpdate(i);
      try {
        const out = await runComponent(ctx, cid);
        if (out.edit) await editOriginal(i, out.edit);
        if (out.follow) await followUp(i, { ...out.follow, ephemeral: true });
        if (out.note) await followUp(i, { content: out.note });
      } catch (e) {
        await followUp(i, { content: errorLine(e) }).catch(() => {});
      }
      return;
    }
  } catch (e) {
    console.warn("[discord-gw] interaction failed:", thrownMessage(e));
  }
}

/** Engine errors carry a readable message; anything else gets a plain line. */
export function errorLine(e: unknown): string {
  const msg = String(thrownMessage(e) ?? "").trim();
  const code = fieldAt(e, "code");
  if (code === "forbidden" || code === "not_member") return "That is not your call to make in this league.";
  if (code === "not_found") return `${siteName()} could not find that any more. It may have already closed.`;
  return msg && msg.length < 300 ? `${siteName()} said: ${msg}` : `${siteName()} could not do that right now. Try it on the site.`;
}
