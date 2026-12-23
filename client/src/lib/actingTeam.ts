/**
 * Multiple teams per manager: the team a manager with several
 * teams in one league is acting for. Remembered per league in localStorage;
 * every request under /api/hosted/leagues/:id (and a linked draft's
 * /api/hosted/drafts/:id) carries it as `x-franchise-id`,
 * so My Team, lineups, claims and the trade builder all follow the switcher.
 * No choice stored means no header, and the server uses the first team.
 */
const KEY = "fr:acting-team";

type Choices = Record<string, string>;

function read(): Choices {
  try { const raw = localStorage.getItem(KEY); const v = raw ? JSON.parse(raw) : null; return v && typeof v === "object" ? (v as Choices) : {}; } catch { return {}; }
}
function write(v: Choices) {
  try { if (Object.keys(v).length) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* private window or blocked storage */ }
}

/** The stored team for a league, looked up by any id it is fetched under (UUID or seven-digit number). */
export function getActingTeam(leagueKey: string): string | null {
  return read()[leagueKey] ?? null;
}

/** Remember (or clear, with null) the team for every id the league is fetched under. */
export function setActingTeam(leagueKeys: string[], franchiseId: string | null) {
  const v = read();
  for (const k of leagueKeys.filter(Boolean)) { if (franchiseId) v[k] = franchiseId; else delete v[k]; }
  write(v);
}

/**
 * Switch the acting team from a page that knows the league id and the caller's
 * teams in it (the draft room). Every other id the league is remembered under
 * holds one of those teams, so it follows the switch too.
 */
export function switchActingTeam(leagueId: string, franchiseId: string, myTeamIds: string[]) {
  const v = read();
  setActingTeam([leagueId, ...Object.keys(v).filter((k) => myTeamIds.includes(v[k]))], franchiseId);
}

const LEAGUE_RE = /^\/api\/hosted\/leagues\/([^/?]+)/;
const DRAFT_RE = /^\/api\/hosted\/drafts\/([^/?]+)/;

/**
 * Draft rooms: /api/hosted/drafts/:id URLs carry the league's
 * acting team too. The room links its draft id to the league id once the
 * detail loads; the server checks the team belongs to the caller in that league.
 */
const draftLeagues = new Map<string, string>();

/** Link a draft to its league. True when the link is new or changed. */
export function linkDraftToLeague(draftId: string, leagueId: string): boolean {
  if (!draftId || !leagueId || draftLeagues.get(draftId) === leagueId) return false;
  draftLeagues.set(draftId, leagueId);
  return true;
}

/** The league key for a hosted league URL, or the linked league for a draft URL, if any. */
export const leagueKeyOf = (url: string): string | null => {
  const league = LEAGUE_RE.exec(url)?.[1];
  if (league) return league;
  const draft = DRAFT_RE.exec(url)?.[1];
  return draft ? draftLeagues.get(draft) ?? null : null;
};

/** The acting-team header for a request, or nothing. */
export function actingTeamHeaders(url: string): Record<string, string> {
  const key = leagueKeyOf(url);
  const fid = key ? getActingTeam(key) : null;
  return fid ? { "x-franchise-id": fid } : {};
}

/** Forget a stale choice for this URL's league (the server said the team is not the caller's). */
export function clearActingTeamFor(url: string): boolean {
  const key = leagueKeyOf(url);
  if (!key) return false;
  const v = read();
  const fid = v[key];
  if (!fid) return false;
  for (const k of Object.keys(v)) if (v[k] === fid) delete v[k];
  write(v);
  return true;
}
