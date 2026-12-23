// The in-app page the reader was on before the current one. In this
// single-page app document.referrer stays the landing's referrer for the
// whole visit, so article views pass this instead (x-prev-page, see
// queryClient.ts) to record which article sent the click.
// In-app moves are tracked in memory; full page loads hand the URL over
// through sessionStorage (below). Synced lazily on every read as well as on
// navigation events, so a read made before a listener fires still sees the
// move. A change that keeps
// the path (query string, hash, replaceState) updates the current URL
// without making it a "previous page".
let current = typeof window !== "undefined" ? window.location.href : "";
let previous: string | null = null;

function pathOf(href: string): string {
  try {
    return new URL(href).pathname;
  } catch {
    return href;
  }
}

function sync(): void {
  const href = window.location.href;
  if (href === current) return;
  if (pathOf(href) !== pathOf(current)) previous = current;
  current = href;
}

// Links inside article bodies are plain <a> tags, so a click from the Top 25
// to the Top 10 is a full page load, and Referrer-Policy: no-referrer leaves
// document.referrer empty. The page being left writes its URL to
// sessionStorage (per tab, same origin) and the next page load reads it once.
// The age cap keeps a stale entry (tab left on another site for a while)
// from crediting the wrong page.
const HANDOFF_KEY = "fr:prev-page";
const HANDOFF_MAX_AGE_MS = 30_000;

function readHandoff(): void {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    sessionStorage.removeItem(HANDOFF_KEY);
    if (!raw) return;
    const { href, at } = JSON.parse(raw) as { href?: unknown; at?: unknown };
    if (typeof href !== "string" || typeof at !== "number") return;
    if (Date.now() - at > HANDOFF_MAX_AGE_MS) return;
    if (pathOf(href) !== pathOf(current)) previous = href;
  } catch {
    // Storage blocked or bad JSON: no previous page, the view still records.
  }
}

function writeHandoff(): void {
  try {
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ href: window.location.href, at: Date.now() }));
  } catch {
    // Storage blocked: the next page just has no previous page.
  }
}

if (typeof window !== "undefined") {
  readHandoff();
  // wouter dispatches pushState / replaceState events on navigation.
  for (const ev of ["popstate", "pushState", "replaceState"]) window.addEventListener(ev, sync);
  window.addEventListener("pagehide", writeHandoff);
}

export function previousPageHref(): string | null {
  if (typeof window === "undefined") return null;
  sync();
  return previous;
}
