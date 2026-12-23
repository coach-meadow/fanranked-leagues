import { test } from "node:test";
import assert from "node:assert/strict";
import { parseV4, parseV6, parseIp, parseCidr, ipInCidrs } from "./verifiedBots";

test("IPv4 parsing and CIDR membership", () => {
  assert.equal(parseV4("66.249.66.1"), 0x42f94201n);
  assert.equal(parseV4("256.1.1.1"), null);
  assert.equal(parseV4("1.2.3"), null);
  const google = [parseCidr("66.249.64.0/19")!, parseCidr("34.100.182.96/28")!];
  assert.ok(ipInCidrs("66.249.66.1", google));
  assert.ok(ipInCidrs("66.249.95.255", google));
  assert.ok(!ipInCidrs("66.249.96.0", google));
  assert.ok(ipInCidrs("34.100.182.100", google));
  assert.ok(!ipInCidrs("34.100.182.112", google));
  assert.ok(!ipInCidrs("8.8.8.8", google));
});

test("IPv6 parsing, :: expansion, and CIDR membership", () => {
  assert.equal(parseV6("::1"), 1n);
  assert.equal(parseV6("2001:4860:4801:10::1"), parseV6("2001:4860:4801:0010:0000:0000:0000:0001"));
  assert.equal(parseV6("1:2:3:4:5:6:7:8:9"), null);
  assert.equal(parseV6("1::2::3"), null);
  const google6 = [parseCidr("2001:4860:4801:10::/64")!];
  assert.ok(ipInCidrs("2001:4860:4801:10::5c", google6));
  assert.ok(!ipInCidrs("2001:4860:4801:11::5c", google6));
  // v4 ranges never match v6 addresses and vice versa.
  assert.ok(!ipInCidrs("2001:4860:4801:10::5c", [parseCidr("66.249.64.0/19")!]));
  assert.ok(!ipInCidrs("66.249.66.1", google6));
});

test("IPv4-mapped IPv6 collapses to IPv4", () => {
  const p = parseIp("::ffff:66.249.66.1");
  assert.deepEqual(p, { v6: false, value: 0x42f94201n });
  assert.ok(ipInCidrs("::ffff:66.249.66.1", [parseCidr("66.249.64.0/19")!]));
});

test("CIDR parsing edge cases", () => {
  assert.equal(parseCidr("garbage"), null);
  assert.equal(parseCidr("10.0.0.0/33"), null);
  assert.equal(parseCidr("10.0.0.0/-1"), null);
  assert.deepEqual(parseCidr("10.0.0.1"), { v6: false, base: 0x0a000001n, bits: 32 });
  assert.ok(ipInCidrs("203.0.113.9", [parseCidr("0.0.0.0/0")!]));
});
