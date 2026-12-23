import test from "node:test";
import assert from "node:assert/strict";
import { syncMachineHref } from "./syncMachineHref";

test("football-only members land on the football hub", () => {
  assert.equal(syncMachineHref([{ provider: "sleeper" }]), "/football/connections");
  assert.equal(syncMachineHref([{ provider: "espn", sport: "football" }, { provider: "mfl", sport: "baseball" }]), "/football/connections");
});

test("baseball, mixed, empty and unloaded lists land on the baseball hub", () => {
  assert.equal(syncMachineHref([{ provider: "yahoo", sport: "baseball" }]), "/connections");
  assert.equal(syncMachineHref([{ provider: "sleeper" }, { provider: "fantrax", sport: "baseball" }]), "/connections");
  assert.equal(syncMachineHref([]), "/connections");
  assert.equal(syncMachineHref(undefined), "/connections");
});
