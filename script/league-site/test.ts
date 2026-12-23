/** The league site's own repo: every test it has, or the files named. `npm test [-- <file> ...]` */
import { readdirSync } from "fs";
import os from "os";
import { runTests } from "../lib/runTests";
import { TEST_SITE } from "./testSite";

// The address its links carry in the tests, which name it.
process.env.PUBLIC_SITE_URL = TEST_SITE;

const named = process.argv.slice(2);
const all = () => ["server", "shared", "client", "script"].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f.replaceAll("\\", "/")}`));
const files = named.length ? named : all().filter((f) => /\.test\.tsx?$/.test(f)).sort();
void runTests(files, Math.max(2, Math.min(4, os.cpus().length - 1)), null, false).then((code) => { process.exitCode = code; });
