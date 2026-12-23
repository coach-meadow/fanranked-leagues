
/**
 * A synced-league invite token by its shape (ACQ-7): the sharing invites are 32 characters of base64url
 * (newInviteToken), longer than any hosted invite code or claim token (both at most 24, the hosted columns), so a
 * mistyped or stale hosted code is never sent to the synced-league page.
 */
export const isSyncedInviteToken = (token: string): boolean => /^[A-Za-z0-9_-]{25,64}$/.test(token);
