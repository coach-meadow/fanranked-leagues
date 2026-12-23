/** Whether a newer version is out, read from the project's releases when an admin opens Site Health. */
import { SOURCE_URL } from "../../../shared/hosted/siteSource";
import type { SiteUpdate } from "../../../shared/hosted/siteHealth";

const RELEASE = `https://api.github.com/repos${new URL(SOURCE_URL).pathname}/releases/latest`;
/** A release is read this often at most, and an answer that did not come is asked for again as late. */
const KEEP_MS = 12 * 3_600_000;

/** Pure: "1.10.0" is newer than "1.9.2". A version that is not three numbers is never newer. */
export function isNewer(theirs: string, ours: string): boolean {
  const [a, b] = [theirs, ours].map((v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number));
  if (!a || !b) return false;
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
}

let known: { at: number; latest: SiteUpdate | null } | null = null;

/** Null when this is the newest, and when GitHub does not say. */
export async function newerVersion(ours: string, ask: typeof fetch = fetch, now = Date.now()): Promise<SiteUpdate | null> {
  if (!known || now - known.at > KEEP_MS) {
    const said = await ask(RELEASE, { headers: { Accept: "application/vnd.github+json", "User-Agent": "league-site" }, signal: AbortSignal.timeout(4_000) })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null) as { tag_name?: string } | null;
    const number = said?.tag_name?.replace(/^v/, "");
    known = { at: now, latest: number && /^\d+\.\d+\.\d+$/.test(number) ? { number, url: `${SOURCE_URL}/releases/tag/v${number}` } : null };
  }
  return known.latest && isNewer(known.latest.number, ours) ? known.latest : null;
}
