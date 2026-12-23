/** How the client is split into files, by FanRanked's build (vite.config.ts) and a league site's (league-site/siteBuild.ts). */

export const hostedModule = (name: string) => new RegExp(`pages[\\\\/]hosted[\\\\/]fun[\\\\/]${name}\\.tsx$`);

/** What nearly every league page is once its route has loaded: the pages with the most files, which packChunks favors. */
export const LEAGUE_PAGE_BODIES = [hostedModule("DynastyLeague"), /pages[\\/]hosted[\\/]phone[\\/]HostedPhoneLeague\.tsx$/];

/**
 * Split heavy vendor libs into their own chunks. These change rarely, so
 * browsers keep them cached across app deploys — only the small app chunk
 * gets re-downloaded when we ship a UI change.
 */
export function vendorChunk(id: string): string | undefined {
  if (!id.includes("node_modules")) return undefined;
  // Rollup folds a manual chunk's unassigned dependencies into that chunk. clsx is a recharts
  // dependency and also every UI file's cn() helper, so it landed in "charts" and the entry
  // imported the whole 110 KB (gzip) charts chunk on every page just to reach it. It is pinned
  // to "vendor" below, which the entry loads anyway.
  if (id.includes("recharts") || id.includes("d3-")) return "charts";
  if (id.includes("@radix-ui")) return "radix";
  if (id.includes("react-dom") || id.includes("/react/") || id.includes("scheduler")) return "react";
  if (id.includes("@tanstack")) return "query";
  if (id.includes("lucide-react")) return "icons";
  // The auth client: its own chunk so a deploy, which changes the
  // entry's hash, does not make every visitor download it again.
  if (/node_modules[\\/]@supabase[\\/]/.test(id)) return "supabase";
  // Small libraries every page needs (router, head tags, class helpers, web vitals): one
  // stable chunk instead of riding in the entry, which changes on every deploy (F3d).
  if (/node_modules[\\/](wouter|regexparam|react-helmet-async|react-fast-compare|invariant|shallowequal|tailwind-merge|class-variance-authority|clsx|web-vitals)[\\/]/.test(id)) return "vendor";
  return undefined;
}
