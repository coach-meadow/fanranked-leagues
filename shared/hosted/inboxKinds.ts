/**
 * The kinds the desktop inbox sorts its notices into.
 * The server says which kind a notice is (server/hosted/inbox.ts inboxKindOf); this holds the kinds, their tab names and
 * which tabs a list gets.
 */
export const INBOX_KINDS = ["lineup", "roster", "waivers", "trades", "draft", "league"] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

export const INBOX_KIND_LABEL: Record<InboxKind, string> = { lineup: "Lineup", roster: "Roster", waivers: "Waivers", trades: "Trades", draft: "Draft", league: "League" };

/** A notice's kind as the page reads it: an unknown or missing one is league news. */
export const inboxKind = (kind: unknown): InboxKind => (INBOX_KINDS as readonly unknown[]).includes(kind) ? (kind as InboxKind) : "league";

/** All, then a tab for each kind the list holds, so no tab opens on nothing. */
export function inboxTabs(items: readonly { kind?: string | null }[]): { key: "all" | InboxKind; label: string }[] {
  const held = new Set(items.map((n) => inboxKind(n.kind)));
  return [{ key: "all", label: "All" }, ...INBOX_KINDS.filter((k) => held.has(k)).map((k) => ({ key: k, label: INBOX_KIND_LABEL[k] }))];
}
