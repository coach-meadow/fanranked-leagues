/**
 * How a league site is built: its server into one file with the package.json and lockfile its image installs from
 * (league-site/Dockerfile), and its pages. FanRanked's repo adds plugins that hold the build to the league's own code
 * (buildServer.ts, buildClient.ts); the league site's own repo needs none (build.ts).
 */
import { execFileSync } from "child_process";
import { isBuiltin } from "module";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import { build as bundle, type Plugin as ServerPlugin } from "esbuild";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig.js";
import { build as buildPages, type Plugin as PagesPlugin } from "vite";
import { BUNDLED_PACKAGES } from "../lib/bundledPackages";
import { LEAGUE_PAGE_BODIES, vendorChunk } from "../lib/clientChunks";
import { packChunksPlugin } from "../lib/packChunksPlugin";
import { runtimePackages } from "./runtimePackages";
import { SITE_ENTRY } from "./siteEntry";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SITE = "league-site/client";
const at = (file: string) => path.join(ROOT, file);
export const SERVER_OUT = "dist/league-site/index.cjs";
export const PAGES_OUT = "dist/league-site/public";
/** Loaded on the first picture a member uploads (server/lib/loadSharp.ts). Without it uploads are refused, and nothing else changes. */
const OPTIONAL_PACKAGES = ["sharp"];
/** Asked for by a bundled package, which goes on without it. */
const DONE_WITHOUT = ["pg-native", "supports-color"];
/** What the pages load by address from client/public. */
const PUBLIC = ["fonts"];

/** Empty where there is no history to ask, as in a Docker build (league-site/server/health/version.ts). */
const commitNow = () => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };

/** The package an import comes from: "@scope/name/part.js" is "@scope/name". */
const packageOf = (spec: string) => spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");

/** `check` runs before anything is written, and throws to stop. */
export async function buildSiteServer({ plugins = [], check }: { plugins?: ServerPlugin[]; check?: () => void } = {}): Promise<void> {
  const pkg = JSON.parse(readFileSync(at("package.json"), "utf8"));
  const result = await bundle({
    absWorkingDir: ROOT,
    entryPoints: [SITE_ENTRY],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: SERVER_OUT,
    define: { "process.env.NODE_ENV": '"production"', "process.env.SITE_VERSION": JSON.stringify(pkg.version), "process.env.SITE_COMMIT": JSON.stringify(commitNow()) },
    minify: true,
    jsx: "automatic",
    external: Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((dep) => !BUNDLED_PACKAGES.includes(dep)),
    logLevel: "warning",
    metafile: true,
    write: false,
    plugins,
  });
  check?.();
  const dir = path.dirname(at(SERVER_OUT));
  mkdirSync(dir, { recursive: true });
  writeFileSync(at(SERVER_OUT), result.outputFiles[0].contents);
  const own = Object.keys(result.metafile.inputs).filter((f) => !f.startsWith("node_modules/"));
  const loaded = Array.from(new Set(Object.values(result.metafile.outputs).flatMap((o) => o.imports.filter((i) => i.external && !isBuiltin(i.path)).map((i) => packageOf(i.path))))).sort();
  const packages = loaded.filter((name) => pkg.dependencies[name]);
  // The image installs only this list, so one left off it would stop the site from starting.
  const unlisted = loaded.filter((name) => !pkg.dependencies[name] && !DONE_WITHOUT.includes(name));
  if (unlisted.length) throw new Error(`The league site's server loads packages that are not in package.json's dependencies: ${unlisted.join(", ")}.`);
  const runtime = runtimePackages(JSON.parse(readFileSync(at("package-lock.json"), "utf8")), packages, OPTIONAL_PACKAGES);
  writeFileSync(path.join(dir, "package.json"), `${JSON.stringify(runtime.manifest, null, 2)}\n`);
  writeFileSync(path.join(dir, "package-lock.json"), `${JSON.stringify(runtime.lockfile, null, 2)}\n`);
  console.log(`${SERVER_OUT}: ${(result.metafile.outputs[SERVER_OUT].bytes / 1024 / 1024).toFixed(2)} MB from ${own.length} files.`);
  console.log(`Packages it loads from node_modules: ${packages.join(", ")}.`);
}

/**
 * The pages hold nothing of any one site: the server writes the name, color and sign-in address into each page it sends
 * (league-site/server/pages.ts), so the same build serves every site. `content`: the files Tailwind reads for its class
 * names, all of the client's when not given.
 */
export async function buildSitePages({ out = at(PAGES_OUT), plugins = [], workerPlugins, content = [at("client/src/**/!(*.test).{ts,tsx}")] }: { out?: string; plugins?: PagesPlugin[]; workerPlugins?: () => PagesPlugin[]; content?: string[] } = {}): Promise<void> {
  await buildPages({
    configFile: false,
    // Only the environment: a .env file here is not the site's.
    envDir: false,
    root: at(SITE),
    publicDir: at("client/public"),
    logLevel: "warn",
    plugins: [...plugins, react(), packChunksPlugin(LEAGUE_PAGE_BODIES, vendorChunk)],
    worker: { plugins: workerPlugins },
    resolve: { alias: { "@": at("client/src"), "@shared": at("shared") } },
    css: { postcss: { plugins: [tailwindcss({ ...loadConfig(at("tailwind.config.ts")), content: [...content, path.join(at(SITE), "**/*.{html,tsx}")] }), autoprefixer()] } },
    build: { outDir: out, emptyOutDir: true, copyPublicDir: false },
  });
  for (const dir of PUBLIC) cpSync(at(`client/public/${dir}`), path.join(out, dir), { recursive: true });
  cpSync(at(`${SITE}/icons`), path.join(out, "icons"), { recursive: true });
  // The push worker. Its name is only the title of a notice that came without one.
  writeFileSync(path.join(out, "sw.js"), readFileSync(at("client/public/sw.js"), "utf8").replaceAll("FanRanked Leagues", "League Notice"));
}
