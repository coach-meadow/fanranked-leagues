/**
 * Joins the client's small script files into fewer, larger ones.
 *
 * Rollup gives every set of modules shared by the same pages a file of its own. With some 600 lazy pages, tabs and
 * panels that made over a thousand files, most under 2 KB, and one league page asked for 224 of them. Each file costs a
 * request and compresses worse than the same code in a larger one. Rollup's own answer, experimentalMinChunkSize, only
 * looks at one file at a time and put 250 KB of league and draft code on /rankings.
 *
 * This one weighs the two sides. Joining two files saves a file for every page that needs both, and costs the bytes of
 * one for every page that needs only the other. It takes the best join, again and again, until none is worth it.
 */
import { gzipSync } from "node:zlib";

/** What a file costs a page beyond its bytes, in bytes: the request, and the compression a larger file would have won. */
const FILE_COST = 1600;
/** The same for a page that asks for far more files than the rest (`page` below), where fewer files matter most. */
const PAGE_FILE_COST = 30_000;
/** A byte a page never asked for counts for more than a byte saved, so no other page pays for those. */
const UNUSED_BYTE = 2;
/** A page is opened far more often than any one of its lazy tabs and panels. */
const PAGE_WEIGHT = 10;

export interface BuiltChunk {
  name: string;
  isEntry: boolean;
  /** Compressed bytes. */
  size: number;
  /** Files it loads with, and files it can load later. */
  imports: string[];
  dynamicImports: string[];
  /** Kept as it is: a vendor file browsers hold on to across deploys. */
  fixed?: boolean;
  /** One of the pages this is for: a league page's body, which the entry does not import, as its route picks it lazily. */
  page?: boolean;
  /** Brings a stylesheet. Never joined, and never put on a page that did not have it, or its rules would leak there. */
  hasCss?: boolean;
}

interface Group { files: string[]; size: number; still: boolean; css: boolean; uses: Set<string>; needs: Uint8Array; has: Uint8Array; points: number[] }

export const compressedSize = (code: string): number => gzipSync(code, { level: 6 }).length;

/** Every file `from` loads with, itself included. */
export function loadedWith(chunks: ReadonlyMap<string, Pick<BuiltChunk, "imports">>, from: Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const queue = Array.from(from);
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...(chunks.get(file)?.imports ?? []));
  }
  return seen;
}

/** A source in the entry file: every source that imports it, whether page edits change what is built from it, and whether it is a lazy import. */
export interface EntrySource { importers: readonly string[]; changesWithPages: boolean; loadedLazily: boolean }

/**
 * Which of the entry file's sources stay in it: the ones any page edit changes (a list of lazy pages holds their file
 * names, and Tailwind's stylesheet every class in use), and what leads to them, where nothing else imports them. Any
 * file that imports the entry is renamed with it, and downloaded again, so the rest goes in a file of its own
 * (APP_FILE). Whatever imports a source that stays, stays too: the entry imports the app file, never the other way round.
 */
export function staysInEntry(sources: ReadonlyMap<string, EntrySource>): Set<string> {
  const entryOnly = new Set<string>();
  for (let before = -1; before !== entryOnly.size;) {
    before = entryOnly.size;
    sources.forEach((s, id) => { if (!s.loadedLazily && s.importers.every((i) => entryOnly.has(i))) entryOnly.add(id); });
  }
  const stays = new Set<string>();
  const keep = (id: string) => {
    if (stays.has(id)) return;
    stays.add(id);
    sources.get(id)!.importers.forEach(keep);
  };
  entryOnly.forEach((id) => { if (sources.get(id)!.changesWithPages) keep(id); });
  return stays;
}

/** The files that import the entry, or load it lazily (`lazy`: the lazily loaded sources in a file). There must be none. */
export function entryImporters(files: ReadonlyMap<string, { imports: string[]; lazy: string[]; entry?: true }>): string[] {
  return Array.from(files).filter(([, f]) => f.imports.some((i) => files.get(i)?.entry) || (f.entry && f.lazy.length)).map(([name]) => name);
}

/**
 * The places code is loaded from (the entry, then every lazy import), and for each what it needs and what is on the
 * page already whichever way it was reached.
 */
function loadPoints(chunks: ReadonlyMap<string, BuiltChunk>, entry: string) {
  const files = Array.from(new Set([entry, ...Array.from(chunks.values()).flatMap((c) => c.dynamicImports)])).filter((f) => chunks.has(f));
  const needs = files.map((f) => loadedWith(chunks, [f]));
  const at = new Map(files.map((f, i) => [f, i]));
  const reachedFrom = files.map(() => new Set<number>());
  needs.forEach((loaded, from) => loaded.forEach((f) => chunks.get(f)?.dynamicImports.forEach((to) => { const i = at.get(to); if (i !== undefined && i !== from) reachedFrom[i].add(from); })));
  // null is "not reached yet"; each pass can only shrink a set, so this ends.
  const has: (Set<string> | null)[] = files.map((_, i) => (i === 0 ? new Set<string>() : null));
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 1; i < files.length; i++) {
      let common: Set<string> | null = null;
      reachedFrom[i].forEach((from) => {
        const before = has[from];
        if (!before) return;
        const there = (f: string) => before.has(f) || needs[from].has(f);
        common = new Set(common ? Array.from(common).filter(there) : [...Array.from(before), ...Array.from(needs[from])]);
      });
      if (common && has[i]?.size !== (common as Set<string>).size) { has[i] = common; changed = true; }
    }
  }
  const pages = new Set(Array.from(needs[0]).flatMap((f) => chunks.get(f)!.dynamicImports));
  return { files, needs, has, weight: files.map((f) => (pages.has(f) || chunks.get(f)!.page ? PAGE_WEIGHT : 1)) };
}

/** Which files to join: lists of two or more. */
export function packChunks(chunks: ReadonlyMap<string, BuiltChunk>): string[][] {
  const entry = Array.from(chunks).find(([, c]) => c.isEntry)?.[0];
  if (!entry) return [];
  const { files: points, needs, has, weight } = loadPoints(chunks, entry);
  const first = needs[0];
  const fileCost = points.map((f) => (chunks.get(f)!.page ? PAGE_FILE_COST : FILE_COST));
  const unused = points.map((f, p) => weight[p] * (chunks.get(f)!.page ? 1 : UNUSED_BYTE));
  const all = Array.from(points.keys());
  /** The load points a group is needed at, kept beside the flags: most groups have a handful of the hundreds. */
  const settle = (g: Group) => { g.points = all.filter((p) => g.needs[p]); };
  let groups: Group[] = Array.from(chunks).filter(([f]) => !first.has(f)).map(([f, c]) => ({
    files: [f], points: [], size: c.size, still: !!c.fixed || !!c.hasCss, css: !!c.hasCss,
    uses: new Set(c.imports.filter((i) => !first.has(i))),
    needs: Uint8Array.from(all, (p) => (needs[p].has(f) && !has[p]?.has(f) ? 1 : 0)),
    has: Uint8Array.from(all, (p) => (has[p]?.has(f) ? 1 : 0)),
  }));
  groups.forEach(settle);
  const groupOf = new Map(groups.map((g) => [g.files[0], g]));

  const below = (group: Group, except?: Group): Set<Group> => {
    const seen = new Set<Group>();
    const queue = [group];
    for (let g = queue.pop(); g; g = queue.pop()) for (const f of Array.from(g.uses)) {
      const next = groupOf.get(f);
      if (next && next !== group && next !== except && !seen.has(next)) { seen.add(next); queue.push(next); }
    }
    return seen;
  };

  /** Bytes saved over every load point by joining two groups; 0 when it does not pay. */
  const worth = (a: Group, b: Group): number => {
    let saved = 0;
    const newToA: number[] = [];
    const newToB: number[] = [];
    let shared = false;
    for (const p of a.points) {
      if (b.needs[p]) { shared = true; saved += fileCost[p] * weight[p]; }
      else if (b.has[p]) { shared = true; saved += (a.size + fileCost[p]) * weight[p]; }
      else { saved -= b.size * unused[p]; newToB.push(p); }
    }
    if (!shared && !b.points.some((p) => a.has[p])) return 0;
    for (const p of b.points) {
      if (a.needs[p]) continue;
      if (a.has[p]) saved += (b.size + fileCost[p]) * weight[p];
      else { saved -= a.size * unused[p]; newToA.push(p); }
    }
    if (saved <= 0) return 0;
    // A page that gets the other group gets what it loads with too.
    for (const [group, points] of [[a, newToA], [b, newToB]] as const) {
      if (!points.length) continue;
      for (const g of Array.from(below(group))) for (const p of points) {
        if (g === a || g === b || g.needs[p] || g.has[p]) continue;
        if (g.css) return 0;
        saved -= (g.size + fileCost[p]) * unused[p];
      }
      if (saved <= 0) return 0;
    }
    return saved;
  };
  /** Joined, two groups with a third between them would import each other in a ring, and modules could run too early. */
  const ring = (a: Group, b: Group): boolean => [[a, b], [b, a]].some(([x, y]) =>
    Array.from(x.uses).some((f) => { const g = groupOf.get(f); return g && g !== x && g !== y && below(g).has(y); }));

  let open = groups.filter((g) => !g.still);
  const best = new Map<Group, [number, Group | null]>();
  const look = (a: Group) => {
    let top: [number, Group | null] = [0, null];
    for (const b of open) if (b !== a) { const w = worth(a, b); if (w > top[0] && !ring(a, b)) top = [w, b]; }
    best.set(a, top);
  };
  open.forEach(look);
  for (;;) {
    let a: Group | null = null;
    for (const g of open) if (best.get(g)![1] && (!a || best.get(g)![0] > best.get(a)![0])) a = g;
    const b = a && best.get(a)![1];
    if (!a || !b) break;
    // Joins made since it was looked up may have changed what it is worth, or closed a ring.
    const now = ring(a, b) ? 0 : worth(a, b);
    if (now < best.get(a)![0]) { look(a); continue; }
    a.files.push(...b.files);
    a.size += b.size;
    b.uses.forEach((f) => a!.uses.add(f));
    for (const f of b.files) groupOf.set(f, a);
    for (const p of all) { a.has[p] |= b.has[p]; a.needs[p] = (a.needs[p] | b.needs[p]) & ~a.has[p]; }
    settle(a);
    for (const g of Array.from(below(a))) {
      for (const p of all) if (a.has[p]) { g.has[p] = 1; g.needs[p] = 0; } else if (a.needs[p] && !g.has[p]) g.needs[p] = 1;
      settle(g);
    }
    groups = groups.filter((g) => g !== b);
    open = open.filter((g) => g !== b);
    best.delete(b);
    look(a);
    for (const g of open) {
      if (g === a) continue;
      const [w, other]: [number, Group | null] = best.get(g)!;
      if (other === a || other === b) { look(g); continue; }
      const withA = worth(g, a);
      if (withA > w && !ring(g, a)) best.set(g, [withA, a]);
    }
  }
  return groups.filter((g) => g.files.length > 1).map((g) => g.files);
}
