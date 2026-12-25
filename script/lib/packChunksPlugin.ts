/**
 * The Vite plugin around packChunks: the client is written out twice from one build. The first copy is Rollup's own
 * split, read for what each file holds and needs and then thrown away; the second is the one that ships, with the files
 * packChunks picks joined. The split has to be read, not worked out from the imports: only Rollup knows what tree-shaking
 * left of them.
 *
 * It also lists the shipped files beside the build (`dist/public-files.json` for `dist/public`): what each one loads
 * with, and the lazily loaded sources in it. script/bundle-budget.ts works out from that what a page downloads.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { OutputOptions, OutputChunk, OutputBundle, PluginContext } from "rollup";
import type { Plugin } from "vite";
import { compressedSize, packChunks, staysInEntry, type BuiltChunk } from "./packChunks";

/** Vite's own flags for a second copy of a build (its legacy-browser plugin uses them): no assets with this one. */
const FIRST_COPY = { __vite_skip_asset_emit__: true } as OutputOptions;

/** The entry's code that other files import. The entry keeps what every page edit changes (staysInEntry). */
export const APP_FILE = "app";

export interface ShippedFile { imports: string[]; lazy: string[]; entry?: true }
export const fileListPath = (outDir: string): string => `${path.resolve(outDir)}-files.json`;

/** `pages`: modules that count as pages though the entry does not load them, like the body a league page picks. */
export function packChunksPlugin(pages: RegExp[], vendorChunk: (id: string) => string | undefined = () => undefined): Plugin {
  const fileOf = new Map<string, string>();
  let looked = false;
  const vendors = new Set<string>();
  const look = (bundle: OutputBundle, info: PluginContext["getModuleInfo"]) => {
    const built = new Map<string, OutputChunk>();
    for (const file of Object.values(bundle)) if (file.type === "chunk") built.set(file.fileName, file);
    const kept = (names: string[]) => names.filter((f) => built.has(f));
    const plan = packChunks(new Map(Array.from(built, ([file, c]): [string, BuiltChunk] => [file, {
      name: c.name, isEntry: c.isEntry, size: compressedSize(c.code), imports: kept(c.imports), dynamicImports: kept(c.dynamicImports),
      page: Object.keys(c.modules).some((id) => pages.some((page) => page.test(id))), fixed: vendors.has(c.name), hasCss: !!(c as { viteMetadata?: { importedCss: Set<string> } }).viteMetadata?.importedCss.size,
    }])));
    const joined = new Set(plan.flat());
    const names = new Set([APP_FILE]);
    for (const files of [...plan, ...Array.from(built.keys()).filter((f) => !joined.has(f)).map((f) => [f])]) {
      const entry = files.map((f) => built.get(f)!).find((c) => c.isEntry);
      if (entry) {
        const sources = Object.keys(entry.modules);
        const stays = staysInEntry(new Map(sources.map((id) => {
          const m = info(id);
          return [id, { importers: m?.importers ?? [], changesWithPages: !!m?.dynamicallyImportedIds.length || id.endsWith(".css"), loadedLazily: !!m?.dynamicImporters.length }];
        })));
        for (const id of sources) if (!stays.has(id)) fileOf.set(id, APP_FILE);
        continue;
      }
      const largest = files.map((f) => built.get(f)!).reduce((a, b) => (b.code.length > a.code.length ? b : a)).name;
      let name = largest;
      for (let n = 2; names.has(name); n++) name = `${largest}${n}`;
      names.add(name);
      for (const f of files) for (const id of Object.keys(built.get(f)!.modules)) fileOf.set(id, name);
    }
  };
  return {
    name: "fanranked-pack-chunks",
    apply: "build",
    enforce: "post",
    config: () => ({
      build: {
        rollupOptions: {
          output: [
            { ...FIRST_COPY, manualChunks: (id) => { const name = vendorChunk(id); if (name) vendors.add(name); return name; } },
            { manualChunks: (id) => fileOf.get(id), onlyExplicitManualChunks: true },
          ],
        },
      },
    }),
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        if (looked) return;
        looked = true;
        look(bundle, (id) => this.getModuleInfo(id));
        for (const file of Object.keys(bundle)) delete bundle[file];
      },
    },
    writeBundle(options, bundle) {
      const files: Record<string, ShippedFile> = {};
      for (const c of Object.values(bundle)) if (c.type === "chunk") {
        const lazy = Object.keys(c.modules).filter((id) => this.getModuleInfo(id)?.dynamicImporters.length);
        files[c.fileName] = { imports: c.imports, lazy: lazy.map((id) => path.relative(process.cwd(), id).split(path.sep).join("/")), ...(c.isEntry && { entry: true as const }) };
      }
      if (Object.keys(files).length) writeFileSync(fileListPath(options.dir!), JSON.stringify(files));
    },
  };
}
