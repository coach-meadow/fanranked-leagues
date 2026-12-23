/** What the server wrote into the page about this site (league-site/server/pages.ts). One build serves every site. */
import type { SiteFacts } from "@shared/hosted/siteSetup";

export const SITE: SiteFacts = (globalThis as unknown as { __SITE__: SiteFacts }).__SITE__;

/** After the owner changes something here, so the pages opened next know it without a reload. */
export const siteChanged = (change: Partial<SiteFacts>): void => { Object.assign(SITE, change); };
