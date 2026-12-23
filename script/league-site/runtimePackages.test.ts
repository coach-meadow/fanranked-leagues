import { test } from "node:test";
import assert from "node:assert/strict";
import { runtimePackages, type Lockfile } from "./runtimePackages";

test("the image gets the packages the server loads, what they need at their own versions, and nothing else", () => {
  const lock: Lockfile = { packages: {
    "": {}, "node_modules/a": { version: "1.0.0", dependencies: { shared: "^2" } }, "node_modules/a/node_modules/shared": { version: "2.0.0", dependencies: { deep: "*" } },
    "node_modules/shared": { version: "1.0.0" }, "node_modules/deep": { version: "3.0.0" }, "node_modules/pictures": { version: "4.0.0", optionalDependencies: { native: "*", absent: "*" } },
    "node_modules/native": { version: "5.0.0", optional: true }, "node_modules/browser": { version: "6.0.0" },
  } };
  const { manifest, lockfile } = runtimePackages(lock, ["a", "pictures"], ["pictures"]) as any;
  assert.deepEqual([manifest.dependencies, manifest.optionalDependencies], [{ a: "1.0.0" }, { pictures: "4.0.0" }]);
  assert.deepEqual(Object.keys(lockfile.packages), ["", "node_modules/a", "node_modules/a/node_modules/shared", "node_modules/deep", "node_modules/native", "node_modules/pictures"]);
  assert.throws(() => runtimePackages(lock, ["missing"], []), /missing/);
});
