/**
 * Where a baseball league site's server starts. script/league-site/buildServer.ts bundles it and fails if anything of
 * FanRanked's own gets in. The settings come first, because the rest of the server reads them as it loads.
 */
import { databaseProblem, fillSettings } from "./env";

const missing = fillSettings(process.env);

async function start(): Promise<void> {
  if (missing.length) (await import("./notReady")).showMissing(missing);
  else if (process.argv[2] === "reset-link") await (await import("./accounts/resetCommand")).resetCommand(process.argv[3]);
  else {
    try { await (await import("./main")).start(); }
    catch (e) {
      // A wrong connection string gets the page that says so, not a server that stops and starts again with no page.
      const wrong = databaseProblem(e, process.env);
      if (!wrong) throw e;
      console.error("The league site could not reach its database:", e instanceof Error ? e.message : e);
      (await import("./notReady")).showMissing([wrong]);
    }
  }
}

start().catch((e) => {
  console.error("The league site could not start:", e);
  process.exit(1);
});
