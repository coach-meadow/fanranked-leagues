import { siteName, onNameChange } from "../../league-site/identity";
/**
 * FanRanked-hosted leagues: public leagues the site runs, such as the hourly Playoff Draft
 * rooms. An admin creates them, so an admin is the commissioner on the row (every commissioner check keeps
 * working), but the league belongs to FanRanked: it stays off that admin's Your Leagues unless they hold a
 * team there, and invites, the join page and share cards name FanRanked instead of a person. Admins see
 * and manage them from their own list. The flag lives at settings.siteHosted; no migration.
 */
export let SITE_HOST_NAME = `${siteName()}`; onNameChange(() => { SITE_HOST_NAME = `${siteName()}`; });

export interface SiteHostedFlag { since: string; by?: string | null }

export const isSiteHosted = (settings: any): boolean => !!settings?.siteHosted;

/** Leagues that name FanRanked, never a person: FanRanked-hosted rooms and the public site pool. */
export const runByFanRanked = (settings: any): boolean => isSiteHosted(settings) || !!settings?.sitePool;

export const siteHostedFlag = (byUserId: string | null, nowIso: string): SiteHostedFlag => ({ since: nowIso, by: byUserId });

/** The site pool: the one public One and Done pool a season the whole site is pointed at (server/hosted/fun/sitePool.ts). */
export const isSitePool = (league: { settings: any } | null | undefined) => !!league?.settings?.sitePool;
