/**
 * A site started from a whole site key (shared/hosted/siteKey.ts) sets itself up: it builds its database, takes the name
 * in the key, keeps the free choice for each step that has one and starts loading the players. What is left for its owner
 * is their account and their league. It then tells the page the key came from that it is up, which opens it.
 */
import { SITE_UP_PATH } from "../../../shared/hosted/connectSite";
import { siteTicket } from "../../../shared/hosted/siteKey";
import { VALUES_CREDIT } from "../../../shared/hosted/valuesApi";
import { reportError } from "../../../server/lib/logger";
import { readPlayerLoad } from "../../../server/players/loadProgress";
import { saveSiteSettings, siteSettings } from "../settings";
import { siteOwned } from "./access";
import type { SetupHooks } from "./routes";

const AGAIN_MS = 60_000;
const TELL_MOST = 120;

export async function setItselfUp(hooks: Pick<SetupHooks, "build" | "isBuilt" | "loadPlayers">): Promise<void> {
  const name = process.env.NEW_SITE_NAME, code = process.env.SETUP_CODE;
  if (!name || !code || siteOwned()) return;
  try {
    if (!hooks.isBuilt()) await hooks.build();
    await takeKey();
    if ((await readPlayerLoad()).status === "never") hooks.loadPlayers();
  } catch (e) {
    // The setup page has the same button, and says there what is wrong.
    reportError(e, { msg: "the site could not set itself up" });
  }
  void tell(siteTicket(code));
}

/**
 * Builds the database, then takes what the site key chose. The setup page's and an agent's Build press go through here,
 * so a first boot that could not build leaves nothing undone once the owner builds by hand.
 */
export async function buildAndTakeKey(build: () => Promise<void>): Promise<void> {
  await build();
  await takeKey().catch((e) => reportError(e, { msg: "the site could not take its key's name" }));
}

/** The key's name and the free choice for each step, once, on a site with no owner and no step chosen yet. */
async function takeKey(): Promise<void> {
  const name = process.env.NEW_SITE_NAME;
  if (!name || !process.env.SETUP_CODE || siteOwned() || siteSettings().choices.steps) return;
  await saveSiteSettings({ name, choices: { steps: { name: true, values: true, notices: true } } });
}

/** Its address and a ticket only that page can match, never the code. Said again until it has an owner, in case nobody was listening. */
async function tell(ticket: string): Promise<void> {
  for (let i = 0; i < TELL_MOST && !siteOwned(); i++) {
    await fetch(`${VALUES_CREDIT.url}${SITE_UP_PATH}`, {
      method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "league-site" },
      body: JSON.stringify({ ticket, url: new URL(process.env.PUBLIC_SITE_URL!).origin }), signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
    await new Promise((r) => setTimeout(r, AGAIN_MS).unref());
  }
}
