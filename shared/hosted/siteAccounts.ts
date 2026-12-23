/** What a league site's server tells its Members page about each account (GET /api/admin/members). */
export interface SiteMember {
  id: string;
  name: string;
  email: string;
  /** One of the site's admins. */
  admin: boolean;
  /** Whether the admin asking may make them a reset link: anyone but the site's other owners. */
  canReset: boolean;
  /** The teams they run or co-manage. */
  teams: { league: string; team: string }[];
}

/** POST /api/admin/members/:id/reset-link. The address works once, until it runs out. */
export interface ResetLink { url: string; expiresAt: string }
