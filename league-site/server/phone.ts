/**
 * What a phone keeps when the site goes on its home screen: the app's name, color and icon. The icon is a plain baseball
 * until the owner adds a logo, and push notices show it too (client/public/sw.js, which the build brings along).
 */
import type { Express } from "express";
import { MY_LEAGUES_PATH } from "../../shared/hosted/leagueLinks";
import type { SiteFacts } from "../../shared/hosted/siteSetup";
import { siteFacts } from "./settings";

const ICONS = [192, 512].map((n) => ({ src: `/icons/leagues-${n}.png`, sizes: `${n}x${n}`, type: "image/png", purpose: "any maskable" }));

/** Pure: the web manifest for a site's facts. */
export function manifestFor({ name, color, logo }: SiteFacts) {
  return {
    name, short_name: name, description: `Your fantasy baseball leagues on ${name}.`,
    start_url: MY_LEAGUES_PATH, scope: "/", display: "standalone", background_color: "#ffffff", theme_color: color ?? "#ffffff",
    // A logo can be any size. The baseball stays in the list for a phone that wants an exact one.
    icons: logo ? [{ src: logo, sizes: "any" }, ...ICONS] : ICONS,
  };
}

/** Before the built files are served, so a logo stands in for the baseball where only one address is known. */
export function servePhoneFiles(app: Express): void {
  app.get("/manifest.webmanifest", (_req, res) => { res.set("Cache-Control", "no-cache").type("application/manifest+json").send(JSON.stringify(manifestFor(siteFacts()))); });
  // Browsers and phones ask for these by name, whatever the page says.
  app.get(["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"], (_req, res) => { res.set("Cache-Control", "no-cache").redirect(302, siteFacts().logo ?? "/icons/leagues-192.png"); });
  app.get(["/icons/leagues-192.png", "/icons/leagues-512.png"], (_req, res, next) => {
    const { logo } = siteFacts();
    if (logo) res.set("Cache-Control", "no-cache").redirect(302, logo); else next();
  });
}
