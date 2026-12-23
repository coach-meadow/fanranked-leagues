/**
 * The links that bring someone into a league, read from the page they open: a league's join link, a team's claim link,
 * a hand-off to a new commissioner and a co-manager's link. On a league site one of these is what lets a new person make
 * an account (league-site/server/accounts).
 */
export type InviteKind = "join" | "claim" | "handoff" | "co-manage";
export interface Invite { kind: InviteKind; token: string }

/** The invite a path on this site opens, or null when it opens something else. */
export function inviteOf(path: unknown): Invite | null {
  if (typeof path !== "string" || path.length > 600) return null;
  const m = /^\/leagues\/(join|claim|handoff|co-manage)\/([\w-]{4,80})\/?(?:[?#]|$)/.exec(path);
  return m && { kind: m[1] as InviteKind, token: m[2] };
}
