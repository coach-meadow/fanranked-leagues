/**
 * The package.json and package-lock.json of the league site's image: only what its server loads at run time and what
 * those packages need, at the versions the repo's own lockfile pins. FanRanked's full install brings a browser and
 * hundreds of packages the league server never opens.
 */
interface LockEntry {
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  [key: string]: unknown;
}
export interface Lockfile { packages: Record<string, LockEntry>; [key: string]: unknown }

/** Where Node finds `name` from the package at `from`: its own node_modules, then each one above. */
function resolve(lock: Lockfile, from: string, name: string): string | null {
  for (let dir = from; ;) {
    const at = `${dir ? `${dir}/` : ""}node_modules/${name}`;
    if (lock.packages[at]) return at;
    if (!dir) return null;
    dir = dir.slice(0, Math.max(0, dir.lastIndexOf("node_modules/") - 1));
  }
}

/** `optional`: the server starts and runs without them, so an install that cannot fetch one still succeeds. */
export function runtimePackages(lock: Lockfile, wanted: readonly string[], optional: readonly string[]): { manifest: object; lockfile: object } {
  const versions = (names: readonly string[]) => Object.fromEntries([...names].sort().map((name) => {
    const version = lock.packages[`node_modules/${name}`]?.version;
    if (!version) throw new Error(`${name} is not in package-lock.json.`);
    return [name, version];
  }));
  const manifest = {
    name: "league-site", version: "1.0.0", private: true,
    dependencies: versions(wanted.filter((n) => !optional.includes(n))),
    optionalDependencies: versions(wanted.filter((n) => optional.includes(n))),
  };
  const keep: Record<string, LockEntry> = {};
  const visit = (from: string, names: readonly string[]) => {
    for (const name of names) {
      const at = resolve(lock, from, name);
      if (!at || keep[at]) continue; // An optional peer nobody installed is not in the lockfile.
      const e = lock.packages[at];
      keep[at] = e;
      visit(at, Object.keys({ ...e.dependencies, ...e.optionalDependencies, ...e.peerDependencies }));
    }
  };
  visit("", wanted);
  return { manifest, lockfile: { name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true, packages: { "": manifest, ...Object.fromEntries(Object.entries(keep).sort(([a], [b]) => (a < b ? -1 : 1))) } } };
}
