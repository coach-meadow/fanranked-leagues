import assert from "node:assert/strict";
import { mock, test } from "node:test";
import express from "express";
import type { AddressInfo } from "net";

process.env.TOKEN_ENCRYPTION_KEY = "0".repeat(64);
mock.module("../../server/db.ts", { namedExports: { db: {} } });
const stopped: string[] = [];
mock.module("../../server/email/categoryOptouts.ts", { namedExports: { turnOffCategory: async (_db: unknown, who: { email: string }, category: string) => { stopped.push(`${who.email} ${category}`); } } });
const { categoryUnsubscribeToken } = await import("../../server/email/unsubscribe");
const { default: emailLinks } = await import("../../league-site/server/emailLinks");

test("an email's link asks first, its button turns the emails off, and a made-up link does nothing", async () => {
  const server = express().use(emailLinks).listen(0);
  try {
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const token = encodeURIComponent(categoryUnsubscribeToken("sam@example.com", "league"));
    const page = await fetch(`${at}/email/preferences?off=1&token=${token}`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /sam@example\.com/);
    assert.deepEqual(stopped, []);
    assert.equal((await fetch(`${at}/api/email/category-unsubscribe?token=${token}`, { method: "POST" })).status, 200);
    assert.deepEqual(stopped, ["sam@example.com league"]);
    assert.equal((await fetch(`${at}/email/preferences?token=made.up.token`, { method: "POST" })).status, 400);
    assert.equal((await fetch(`${at}/unsubscribe?e=sam@example.com&t=wrong`, { method: "POST" })).status, 400);
    assert.equal(stopped.length, 1);
  } finally { server.close(); }
});
