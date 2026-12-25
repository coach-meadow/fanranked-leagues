/**
 * How test-affected splits test files into runs (Dec 2026): a part of the list for
 * one CI runner, and within it which files share a process. See runTests in
 * script/test-affected.ts for why files share processes at all.
 */

// Writes that outlive the file in a shared process: an env var set or deleted (modules
// read many at load, e.g. ADMIN_EMAILS, so the next file would see another file's
// value), or a global replaced.
const ENV_WRITE_RE = /process\.env(\.\w+|\[[^\]]+\])\s*(=(?!=)|\?\?=|\|\|=)|delete process\.env/;
// `globalThis.x =`, `(globalThis as any).window =`, `globalThis["x"] =`, Object.assign
// or defineProperty on it. A test DOM's `window` in a shared process made pglite take
// the next hosted test for a browser (Dec 2026).
const GLOBAL_WRITE_RE =
  /\b(globalThis|global)\b(\s+as\s+[^)]*\))?\s*(\.\w+|\[[^\]]+\])\s*=(?!=)|Object\.(assign|defineProperty|defineProperties)\(\s*(globalThis|global)\b/;

/**
 * A test file that needs a process of its own: it mocks modules (`mock.module`
 * swaps a module for every file loaded after it), writes env vars or globals, or
 * says so with `test-isolation: own-process` in a comment, for a file that relies
 * on some module's state starting fresh.
 */
export function needsOwnProcess(src: string): boolean {
  return (
    src.includes("mock.module") ||
    src.includes("test-isolation: own-process") ||
    ENV_WRITE_RE.test(src) ||
    GLOBAL_WRITE_RE.test(src)
  );
}

/** What a file costs beside the others, in seconds. Files that all weigh the same are dealt round, one at a time. */
export type Weigh<T> = (file: T) => number;
const same = () => 1;

/**
 * `files` in `count` groups of about the same total weight: the heaviest file first, each to the lightest group so far.
 * The same list always splits the same way, since every CI runner works out its own part. A group keeps the list's order.
 */
function evenGroups<T>(files: T[], count: number, weigh: Weigh<T>): T[][] {
  const groups = Array.from({ length: count }, () => ({ weight: 0, at: [] as number[] }));
  const byWeight = files.map((file, at) => ({ at, weight: weigh(file) })).sort((a, b) => b.weight - a.weight || a.at - b.at);
  for (const { at, weight } of byWeight) {
    const lightest = groups.reduce((best, group) => (group.weight < best.weight ? group : best));
    lightest.weight += weight;
    lightest.at.push(at);
  }
  return groups.map((group) => group.at.sort((a, b) => a - b).map((at) => files[at]));
}

/** Part `k` of `n` ("2/4"), each part about as much work as the others. */
export function shardOf<T>(files: T[], shard: string | null, weigh: Weigh<T> = same): T[] {
  if (!shard) return files;
  const [k, n] = shard.split("/").map(Number);
  return evenGroups(files, n, weigh)[k - 1];
}

/**
 * The runs for one machine: `workers` lanes that run side by side, each a list of
 * runs taken one after another, no run longer than `most` files. A run of shared
 * files loads each module once; capping it keeps one process's memory in bounds and
 * its command line short enough for Windows.
 */
export function lanes<T>(files: T[], workers: number, most: number, weigh: Weigh<T> = same): T[][][] {
  const count = Math.max(1, Math.min(workers, files.length));
  return evenGroups(files, count, weigh).map((mine) => {
    const runs: T[][] = [];
    for (let i = 0; i < mine.length; i += most) runs.push(mine.slice(i, i + most));
    return runs;
  }).filter((runs) => runs.length > 0);
}
