import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { signEs256Jwt } from "./es256Jwt";

const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

test("an ES256 JWT carries its header and claims and verifies against the public key", () => {
  const token = signEs256Jwt(pem, { kid: "KEY1" }, { iss: "TEAM", iat: 100 });
  const [h, c, s] = token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url").toString()), { alg: "ES256", kid: "KEY1" });
  assert.deepEqual(JSON.parse(Buffer.from(c, "base64url").toString()), { iss: "TEAM", iat: 100 });
  assert.equal(crypto.verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")), true);
});
