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

/** Part `k` of `n` ("2/4"): every n-th file from the k-th, so each part gets its share of the slow ones. */
export function shardOf<T>(files: T[], shard: string | null): T[] {
  if (!shard) return files;
  const [k, n] = shard.split("/").map(Number);
  return files.filter((_, i) => i % n === k - 1);
}

/**
 * The runs for one machine: `workers` lanes that run side by side, each a list of
 * runs taken one after another, no run longer than `most` files. A run of shared
 * files loads each module once; capping it keeps one process's memory in bounds and
 * its command line short enough for Windows.
 */
export function lanes<T>(files: T[], workers: number, most: number): T[][][] {
  const count = Math.max(1, Math.min(workers, files.length));
  return Array.from({ length: count }, (_, lane) => {
    const mine = files.filter((_, i) => i % count === lane);
    const runs: T[][] = [];
    for (let i = 0; i < mine.length; i += most) runs.push(mine.slice(i, i + most));
    return runs;
  }).filter((runs) => runs.length > 0);
}
