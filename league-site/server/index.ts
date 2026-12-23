/**
 * Where a baseball league site's server starts. script/league-site/buildServer.ts bundles it and fails if anything of
 * FanRanked's own gets in. The settings come first, because the rest of the server reads them as it loads.
 */
import { fillSettings } from "./env";

const missing = fillSettings(process.env);

async function start(): Promise<void> {
  if (missing.length) (await import("./notReady")).showMissing(missing);
  else if (process.argv[2] === "reset-link") await (await import("./accounts/resetCommand")).resetCommand(process.argv[3]);
  else await (await import("./main")).start();
}

start().catch((e) => {
  console.error("The league site could not start:", e);
  process.exit(1);
});
