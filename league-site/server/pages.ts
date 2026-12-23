/**
 * The site's pages: the built client (script/league-site/buildClient.ts) from the public folder beside the server, with
 * this site's name, color and sign-in address written into each page as it goes out, so one build serves any site.
 */
import express, { type Express } from "express";
import { existsSync, readFileSync } from "fs";
import path from "path";
import type { SiteFacts } from "../../shared/hosted/siteSetup";
import { staticCacheControl } from "../../server/lib/staticCacheControl";
import { servePhoneFiles } from "./phone";
import { siteFacts, siteSettings } from "./settings";

const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** JSON inside a script tag: no `<` left to close the tag with. */
const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");

/** Pure: the built page with a site's facts in it: its name and logo in the tab, and in the preview a chat draws of a link. */
export function pageFor(template: string, facts: SiteFacts, siteUrl = ""): string {
  const logo = facts.logo && html(facts.logo);
  const preview = [
    `<meta property="og:site_name" content="${html(facts.name)}" />`,
    `<meta property="og:title" content="${html(facts.name)}" />`,
    '<meta property="og:type" content="website" />',
    // A preview's picture needs a full address.
    ...(logo && siteUrl ? [`<meta property="og:image" content="${html(siteUrl.replace(/\/+$/, ""))}${logo}" />`] : []),
  ].join("");
  return (logo ? template.replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" href="${logo}" />`) : template)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${html(facts.name)}</title>`)
    .replace("<head>", () => `<head><script>window.__SITE__=${inScript(facts)}</script>`)
    .replace("</head>", () => `${preview}</head>`);
}

/** Pure: an address that asks for a file ("/robots.txt"), which is never answered with a page. */
export const asksForFile = (pathname: string) => /\.[a-z0-9]{2,11}$/i.test(pathname);

export function servePages(app: Express, dir = path.join(__dirname, "public")): void {
  app.get("/site/logo", (_req, res) => {
    const [, type, data] = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(siteSettings().logo ?? "") ?? [];
    if (!data) return void res.status(404).end();
    res.set({ "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" }).send(Buffer.from(data, "base64"));
  });
  if (!existsSync(path.join(dir, "index.html"))) {
    console.warn(`No pages in ${dir}: only the API answers. Build them with script/league-site/buildClient.ts.`);
    return;
  }
  servePhoneFiles(app);
  const template = readFileSync(path.join(dir, "index.html"), "utf8");
  app.use(express.static(dir, {
    index: false,
    cacheControl: false,
    setHeaders: (res, file) => { res.setHeader("Cache-Control", staticCacheControl(path.relative(dir, file))); },
  }));
  // A missing hashed file is an old page asking after an update: never answer it with a page.
  app.use("/assets", (_req, res) => { res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found"); });
  app.get("/{*path}", (req, res) => {
    if (asksForFile(req.path)) return void res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Not found");
    res.set("Cache-Control", "no-store").type("html").send(pageFor(template, siteFacts(), process.env.PUBLIC_SITE_URL));
  });
}
