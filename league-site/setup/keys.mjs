/**
 * Makes the passwords and keys a site on its own server needs (compose.yaml), the first time it starts, so its host has
 * none to make up. Kept in the "keys" volume and never changed after: a new one would lock the site out of its database.
 *
 *   node keys.mjs <folder>
 */
import { createHmac, randomBytes } from "crypto";
import { existsSync, renameSync, writeFileSync } from "fs";
import path from "path";

const dir = process.argv[2];
const at = (file) => path.join(dir, file);

/** A key the sign-in server takes from the site: what it may act as, signed with the secret they share. */
function signed(secret, role) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({ role, iss: "league-site", iat: Math.floor(Date.now() / 1000), exp: 4_102_444_800 })}`; // Until 2100.
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}
const lines = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}\n`).join("");

if (existsSync(at("site.env"))) console.log("This site has its keys.");
else {
  const password = randomBytes(24).toString("hex"), secret = randomBytes(32).toString("hex");
  const database = `postgres://postgres:${password}@db:5432/postgres`;
  // The database reads its password as another user, so that file is open to the containers that mount this folder.
  writeFileSync(at("db_password"), password, { mode: 0o644 });
  writeFileSync(at("auth.env"), lines({ GOTRUE_DB_DATABASE_URL: `${database}?search_path=auth`, GOTRUE_JWT_SECRET: secret }), { mode: 0o600 });
  // Last, and moved into place whole: while it is missing, all of them are made again.
  writeFileSync(at("site.env.new"), lines({
    DATABASE_URL: database, SUPABASE_SECRET_KEY: signed(secret, "service_role"), SUPABASE_PUBLISHABLE_KEY: signed(secret, "anon"),
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  }), { mode: 0o600 });
  renameSync(at("site.env.new"), at("site.env"));
  console.log("Made this site's keys.");
}
