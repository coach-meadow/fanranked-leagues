/** The site's name, in place of client/src/lib/siteName.ts. */
import { DEFAULT_SITE_NAME } from "@shared/hosted/siteSetup";
import { SITE } from "./siteFacts";

/** Without a page around it, as in a test, the usual name. */
export const ANYONE_STARTS_LEAGUES: boolean = SITE?.anyoneStarts ?? true;
export const SITE_NAME: string = SITE?.name ?? DEFAULT_SITE_NAME;
export const RUNS_LEAGUES: boolean = false;
