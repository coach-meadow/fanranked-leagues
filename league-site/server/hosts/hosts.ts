/**
 * Who may start a league on this site, and the owner's list of every league on it. The owner can keep starting leagues
 * to people they invite: one link, for as many people as they send it to, which also lets a new person make an account.
 */
import { randomBytes } from "crypto";
import { sql } from "drizzle-orm";
import { MAY_NOT_START, type SiteHosting, type SiteLeague, type WhoStarts } from "../../../shared/hosted/siteLeagues";
import type { HostedDb } from "../../../server/hosted/core/db";
import { hostedFormatLabelOf } from "../../../shared/hosted/leagueType";
import { leagueNumberOf } from "../../../server/hosted/fun/leagueNumber";
import { AccountError } from "../accounts/accounts";
import { saveSiteSettings, siteSettings } from "../settings";

/** The hosting rule's site part (server/hosted/hostingGate.ts), which never asks it about the owner. */
export const whyMayNotStart = (userId: string | undefined): string | null => {
  const { whoStarts, starters } = siteSettings().choices;
  return whoStarts !== "invited" || (userId && starters?.includes(userId)) ? null : MAY_NOT_START;
};

export const startLinkStands = (token: unknown): boolean => typeof token === "string" && token !== "" && token === siteSettings().choices.startLink;

/** A new link ends the one before; null turns it off. Those who came by the old one keep their place. */
export const changeStartLink = (on: boolean) => saveSiteSettings({ choices: { startLink: on ? randomBytes(18).toString("base64url") : null } });

/** This person came by the link, so they may start leagues from now on. */
export async function acceptStartLink(token: unknown, userId: string): Promise<void> {
  let stood = false;
  await saveSiteSettings({ choices: (saved) => {
    stood = Boolean(saved.startLink) && saved.startLink === token;
    return stood ? { starters: Array.from(new Set([...(saved.starters ?? []), userId])) } : {};
  } });
  if (!stood) throw new AccountError("This link has been turned off. Ask for a new one.", 404);
}

export async function setWhoStarts(who: unknown): Promise<void> {
  if (who !== "members" && who !== "invited") throw new AccountError("Pick who can start a league.");
  await saveSiteSettings({ choices: { whoStarts: who satisfies WhoStarts } });
}

/** They keep the leagues they run, and can start no more once only invited people may. */
export const dropStarter = (userId: string) => saveSiteSettings({ choices: (saved) => ({ starters: (saved.starters ?? []).filter((id) => id !== userId) }) });

const personName = sql`coalesce(nullif(u.display_name, ''), nullif(concat_ws(' ', u.first_name, u.last_name), ''), u.email, 'No name')`;
const rowsOf = async <T>(db: HostedDb, query: ReturnType<typeof sql>) => ((await db.execute(query)) as { rows: T[] }).rows;

export async function siteHosting(db: HostedDb): Promise<SiteHosting> {
  const { whoStarts, startLink, starters } = siteSettings().choices;
  return {
    whoStarts: whoStarts ?? "members",
    link: startLink ? `${process.env.PUBLIC_SITE_URL}/leagues/start/${startLink}` : null,
    hosts: starters?.length ? await rowsOf(db, sql`select u.id, ${personName} as name, coalesce(u.email, '') as email from users u where u.id in (${sql.join(starters.map((id) => sql`${id}`), sql`, `)}) order by 2`) : [],
  };
}

type LeagueRow = { id: string; name: string; kind: string; league_type: string; season_year: number; state: string; settings: unknown; created_at: string | Date; commissioner_user_id: string; person: string | null; email: string | null; filled: string; total: string };

/** Every league on the site, the newest first. */
export async function siteLeagues(db: HostedDb, askedBy: string): Promise<SiteLeague[]> {
  const rows = await rowsOf<LeagueRow>(db, sql`
    select l.id, l.name, l.kind, l.league_type, l.season_year, l.state, l.settings, l.created_at, l.commissioner_user_id, ${personName} as person, u.email,
      count(f.id) filter (where f.user_id is not null) as filled, count(f.id) as total
    from hosted_leagues l left join users u on u.id = l.commissioner_user_id left join hosted_franchises f on f.league_id = l.id
    where l.visibility <> 'sample' group by l.id, u.id order by l.created_at desc`);
  return rows.map((r) => ({
    id: r.id, key: String(leagueNumberOf({ settings: r.settings }) ?? r.id), name: r.name, type: hostedFormatLabelOf({ kind: r.kind, leagueType: r.league_type, settings: r.settings }), season: Number(r.season_year), state: r.state,
    commissioner: { name: r.person ?? "No name", email: r.email ?? "", you: r.commissioner_user_id === askedBy },
    teams: { filled: Number(r.filled), total: Number(r.total) }, createdAt: new Date(r.created_at).toISOString(),
  }));
}
