/** Builds the league site, in a repo that holds nothing else: `npm run build`. The result is in dist/league-site. */
import { buildSitePages, buildSiteServer } from "./siteBuild";

async function main() {
  await buildSiteServer();
  await buildSitePages();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
