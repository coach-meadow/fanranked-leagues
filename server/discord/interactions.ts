/**
 * Interaction plumbing (integration phase 2b, Sep 22 2026): the shapes Discord
 * sends for a button, select menu, modal or slash command, the replies we can
 * give, and the custom_id scheme that ties a button to a league object.
 * Discord wants the first answer within three seconds, so every handler
 * acknowledges first (defer) and edits or follows up when the work is done.
 */
import { discordRequest, discordConfig, type MessageEmbed, type MessagePayload } from "./api";

export const InteractionType = { PING: 1, APPLICATION_COMMAND: 2, MESSAGE_COMPONENT: 3, AUTOCOMPLETE: 4, MODAL_SUBMIT: 5 } as const;
export const ComponentType = { ACTION_ROW: 1, BUTTON: 2, STRING_SELECT: 3, TEXT_INPUT: 4 } as const;
export const ButtonStyle = { PRIMARY: 1, SECONDARY: 2, SUCCESS: 3, DANGER: 4, LINK: 5 } as const;
const Callback = { PONG: 1, CHANNEL_MESSAGE: 4, DEFERRED_CHANNEL_MESSAGE: 5, DEFERRED_UPDATE_MESSAGE: 6, UPDATE_MESSAGE: 7, MODAL: 9 } as const;
export const EPHEMERAL = 1 << 6;

/** A component as it comes back on a message or a modal submit: the parts read here. Everything else on it is kept as it came. */
export interface ComponentLite { custom_id?: string; value?: unknown; style?: number; disabled?: boolean; [k: string]: unknown }
/** An action row and what it holds. */
export interface ComponentRow { components?: ComponentLite[]; [k: string]: unknown }

export interface Interaction {
  id: string; token: string; type: number; application_id: string;
  guild_id?: string; channel_id?: string; channel?: { id: string; type: number };
  member?: { user: DiscordUserLite; nick?: string | null } | null; user?: DiscordUserLite;
  data?: { id?: string; name?: string; custom_id?: string; component_type?: number; values?: string[]; options?: CommandOption[]; components?: ComponentRow[] };
  message?: { id: string; channel_id: string; components?: ComponentRow[]; embeds?: MessageEmbed[] };
}
export interface DiscordUserLite { id: string; username: string; global_name?: string | null }
export interface CommandOption { name: string; type: number; value?: string | number | boolean; options?: CommandOption[] }

export function interactionUser(i: Interaction): DiscordUserLite | null { return i.member?.user ?? i.user ?? null; }

/** Option lookup one level deep (subcommands hold their own options). */
export function optionValue(i: Interaction, name: string): string | number | boolean | undefined {
  const opts = i.data?.options ?? [];
  for (const o of opts) {
    if (o.name === name && o.value !== undefined) return o.value;
    for (const s of o.options ?? []) if (s.name === name) return s.value;
  }
  return undefined;
}
export function subcommand(i: Interaction): string | null {
  const first = i.data?.options?.[0];
  return first && (first.type === 1 || first.type === 2) ? first.name : null;
}

// ── custom_id scheme: "<kind>:<action>:<id>[:<extra>]", under Discord's 100-char cap ─────

export interface CustomId { kind: string; action: string; id: string; extra?: string }
export function packCustomId(c: CustomId): string {
  const s = [c.kind, c.action, c.id, c.extra].filter((x) => x != null && x !== "").join(":");
  if (s.length > 100) throw new Error(`custom_id too long: ${s}`);
  return s;
}
export function parseCustomId(s: string | undefined): CustomId | null {
  const parts = String(s ?? "").split(":");
  if (parts.length < 3) return null;
  return { kind: parts[0], action: parts[1], id: parts[2], extra: parts.slice(3).join(":") || undefined };
}

// ── Replies ─────────────────────────────────────────────────────────────────

async function callback(i: Interaction, type: number, data?: unknown): Promise<void> {
  await discordRequest("POST", `/interactions/${i.id}/${i.token}/callback`, { auth: "none", body: { type, ...(data !== undefined ? { data } : {}) } });
}
/** Answer a button click now so the message can be edited later. */
export function deferUpdate(i: Interaction): Promise<void> { return callback(i, Callback.DEFERRED_UPDATE_MESSAGE); }
/** Answer a command now with a "thinking" state, ephemeral by default. */
export function deferReply(i: Interaction, ephemeral = true): Promise<void> { return callback(i, Callback.DEFERRED_CHANNEL_MESSAGE, ephemeral ? { flags: EPHEMERAL } : {}); }
/** Immediate visible or ephemeral reply. */
export function reply(i: Interaction, payload: MessagePayload & { ephemeral?: boolean }): Promise<void> {
  const { ephemeral = true, ...rest } = payload;
  return callback(i, Callback.CHANNEL_MESSAGE, { ...rest, flags: ephemeral ? EPHEMERAL : undefined, allowed_mentions: { parse: [] } });
}
export function showModal(i: Interaction, modal: { custom_id: string; title: string; components: unknown[] }): Promise<void> { return callback(i, Callback.MODAL, modal); }

function appId(): string { const cfg = discordConfig(); if (!cfg) throw new Error("Discord is not configured"); return cfg.clientId; }
/** Replace the deferred reply or the original message after the work is done. */
export function editOriginal(i: Interaction, payload: MessagePayload): Promise<void> {
  return discordRequest("PATCH", `/webhooks/${appId()}/${i.token}/messages/@original`, { auth: "none", body: { allowed_mentions: { parse: [] }, ...payload } });
}
/** An extra message after a deferred update, ephemeral by default (the click's own card stays as it is). */
export function followUp(i: Interaction, payload: MessagePayload & { ephemeral?: boolean }): Promise<void> {
  const { ephemeral = true, ...rest } = payload;
  return discordRequest("POST", `/webhooks/${appId()}/${i.token}`, { auth: "none", body: { ...rest, flags: ephemeral ? EPHEMERAL : undefined, allowed_mentions: { parse: [] } } });
}

// ── Component builders ──────────────────────────────────────────────────────

export function button(label: string, customId: string, style: number = ButtonStyle.PRIMARY, disabled = false) {
  return { type: ComponentType.BUTTON, style, label: label.slice(0, 80), custom_id: customId, disabled };
}
export function linkButton(label: string, url: string) { return { type: ComponentType.BUTTON, style: ButtonStyle.LINK, label: label.slice(0, 80), url }; }
export function row(...components: ComponentLite[]) { return { type: ComponentType.ACTION_ROW, components: components.slice(0, 5) }; }
export function select(customId: string, placeholder: string, options: { label: string; value: string; description?: string; default?: boolean }[], opts: { min?: number; max?: number } = {}) {
  // Discord rejects the whole message for an empty description, a blank label or a repeated value (Invalid Form Body).
  const seen = new Set<string>();
  const list = options.filter((o) => o.value && !seen.has(o.value) && seen.add(o.value)).slice(0, 25).map((o) => ({ label: (o.label.trim() || "Unnamed").slice(0, 100), value: o.value.slice(0, 100), description: o.description?.trim() ? o.description.trim().slice(0, 100) : undefined, default: o.default || undefined }));
  return { type: ComponentType.STRING_SELECT, custom_id: customId, placeholder: placeholder.slice(0, 150), options: list, min_values: opts.min ?? 1, max_values: Math.min(opts.max ?? 1, list.length) };
}
/** A modal with one paragraph box; the submit comes back as MODAL_SUBMIT with the same custom_id. */
export function textModal(customId: string, title: string, field: { id: string; label: string; value?: string; placeholder?: string; maxLength?: number; required?: boolean }) {
  return { custom_id: customId, title: title.slice(0, 45), components: [row({ type: ComponentType.TEXT_INPUT, custom_id: field.id, style: 2, label: field.label.slice(0, 45), value: field.value?.slice(0, field.maxLength ?? 300) || undefined, placeholder: field.placeholder?.slice(0, 100), max_length: field.maxLength ?? 300, required: field.required ?? false })] };
}
/** The text a modal submit carries for a field id. */
export function modalValue(i: Interaction, fieldId: string): string {
  for (const r of i.data?.components ?? []) for (const c of r.components ?? []) if (c.custom_id === fieldId) return String(c.value ?? "");
  return "";
}
/** The same rows with every button disabled, for a card whose action is done. */
export function disableAll(components: ComponentRow[] | undefined): (ComponentRow & { components: ComponentLite[] })[] {
  return (components ?? []).map((r) => ({ ...r, components: (r.components ?? []).map((c) => (c.style === ButtonStyle.LINK ? c : { ...c, disabled: true })) }));
}
