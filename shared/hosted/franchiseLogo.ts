/**
 * A team's logo in a hosted league: the commissioner or the member uploads it, and the league keeps it on its
 * settings JSON under logos[franchiseId]. One reader for every place that shows it (the /leagues home rows,
 * matchup recaps, Discord chat avatars, the moves page). The site pool's member-photo fallback stays with its
 * two callers (invitePreview, the fun league read), since it needs the member identities they already load.
 */
export function franchiseLogo(settings: unknown, franchiseId: string | null | undefined): string | null {
  if (!franchiseId) return null;
  const url = (settings as { logos?: Record<string, unknown> } | null | undefined)?.logos?.[franchiseId];
  return typeof url === "string" && url ? url : null;
}
