import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import express from "express";
import { proxiesInFront } from "../../league-site/server/proxies";

/** The address the site reads for a request that was passed on with these. */
async function readAs(vars: Parameters<typeof proxiesInFront>[0], passedOn: string): Promise<string> {
  const app = express();
  app.set("trust proxy", proxiesInFront(vars));
  app.get("/", (req, res) => { res.send(req.ip); });
  const server = createServer(app).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    return await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { headers: { "x-forwarded-for": passedOn } })).text();
  } finally { server.close(); }
}

const HTTPS = "https://league.example.com";
const VISITOR = "198.51.100.7";

test("on Render the site reads the visitor's own address, and never one they made up", async () => {
  const render = { PUBLIC_SITE_URL: HTTPS, RENDER: "true" };
  assert.equal(await readAs(render, `${VISITOR}, 192.0.2.10, 10.0.0.5`), VISITOR);
  assert.equal(await readAs(render, `203.0.113.9, ${VISITOR}, 192.0.2.10, 10.0.0.5`), VISITOR);
});

test("any other https host has one proxy, and a plain address has none", async () => {
  assert.equal(await readAs({ PUBLIC_SITE_URL: HTTPS }, `203.0.113.9, ${VISITOR}`), VISITOR);
  assert.equal(await readAs({ PUBLIC_SITE_URL: "http://192.168.1.5:8080" }, VISITOR), "127.0.0.1");
  assert.equal(proxiesInFront({}), false);
});
