/**
 * The Join box on /leagues and /leagues/market: a manager
 * pastes a bare invite code or a whole invite link, and we send them to the
 * page that link would open. Anything else gets an inline error.
 */
const LINK_RE = /\/leagues\/(join|claim)\/([^/?#\s]+)/i;
const CODE_RE = /^[A-Za-z0-9_-]{3,80}$/;

/** "/leagues/join/<code>" or "/leagues/claim/<token>" for what was pasted, or null when it is neither. */
export function inviteTarget(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const m = LINK_RE.exec(text);
  if (m) return `/leagues/${m[1].toLowerCase()}/${encodeURIComponent(decodeSafe(m[2]))}`;
  if (CODE_RE.test(text)) return `/leagues/join/${text}`;
  return null;
}

/** The link that seats whoever opens it on one team: the invite sheet and the Members screen's Send link. */
export function claimLinkFor(token: string, origin: string = window.location.origin): string {
  return `${origin}/leagues/claim/${token}`;
}

function decodeSafe(s: string) { try { return decodeURIComponent(s); } catch { return s; } }

const PLATFORM_HOSTS: [RegExp, string][] = [
  [/(^|\.)fantrax\.com$/i, "Fantrax"],
  [/(^|\.)yahoo\.com$/i, "Yahoo"],
  [/(^|\.)espn\.com$/i, "ESPN"],
  [/(^|\.)cbssports\.com$/i, "CBS"],
  [/(^|\.)sleeper\.(com|app)$/i, "Sleeper"],
  [/(^|\.)myfantasyleague\.com$/i, "MFL"],
  [/(^|\.)fleaflicker\.com$/i, "Fleaflicker"],
  [/(^|\.)rtsports\.com$/i, "RealTime Sports"],
  [/^ottoneu\.fangraphs\.com$/i, "Ottoneu"],
];

/**
 * The platform a pasted link belongs to ("Fantrax"), or null. Managers paste
 * their Fantrax or Yahoo league link into the invite box expecting an import;
 */
export function platformOf(raw: string): string | null {
  const text = raw.trim();
  if (!/[./]/.test(text)) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname;
    return PLATFORM_HOSTS.find(([re]) => re.test(host))?.[1] ?? null;
  } catch {
    return null;
  }
}
