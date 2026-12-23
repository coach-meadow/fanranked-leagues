const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE_HTML = "public, max-age=0, must-revalidate";
const ALWAYS_REVALIDATE = "no-cache";
const ONE_DAY_SWR = "public, max-age=86400, stale-while-revalidate=604800";

/**
 * Cache-Control for a file under dist/public, by its path relative to that
 * folder. Only Vite's content-hashed /assets/* and the /fonts/*
 * files may be immutable for a year. Everything else in client/public keeps
 * its name across deploys (sw.js, manifest.webmanifest, favicons, og-image,
 * team logos, sample images, the demo video), and a year-long immutable
 * header meant a changed file never reached returning browsers. sw.js and the
 * manifest always revalidate so a new service worker installs on the next
 * visit; the rest is fresh for a day and served stale for a week while it
 * revalidates.
 */
export function staticCacheControl(relPath: string): string {
  const p = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (p.endsWith(".html")) return REVALIDATE_HTML;
  if (p.startsWith("assets/") || p.startsWith("fonts/")) return IMMUTABLE;
  if (p === "sw.js" || p === "manifest.webmanifest") return ALWAYS_REVALIDATE;
  return ONE_DAY_SWR;
}
