import { test } from "node:test";
import assert from "node:assert/strict";
import { packCustomId, parseCustomId, optionValue, subcommand, disableAll, button, linkButton, row, ButtonStyle, interactionUser } from "./interactions";
import { COMMANDS, commandsHash } from "./commands";

test("custom ids pack and parse, and stay under Discord's 100 chars", () => {
  const id = packCustomId({ kind: "trade", action: "accept", id: "7d3b4c1e-1111-2222-3333-444455556666" });
  assert.equal(id, "trade:accept:7d3b4c1e-1111-2222-3333-444455556666");
  assert.deepEqual(parseCustomId(id), { kind: "trade", action: "accept", id: "7d3b4c1e-1111-2222-3333-444455556666", extra: undefined });
  assert.deepEqual(parseCustomId("pick:set:league1:2026-10-01:h"), { kind: "pick", action: "set", id: "league1", extra: "2026-10-01:h" });
  assert.equal(parseCustomId("nope"), null);
  assert.throws(() => packCustomId({ kind: "x", action: "y", id: "z".repeat(120) }), /too long/);
});

test("command options resolve at the top level and under a subcommand", () => {
  const i: any = { data: { name: "roster", options: [{ name: "team", type: 3, value: "Scott's Tots" }] } };
  assert.equal(optionValue(i, "team"), "Scott's Tots");
  assert.equal(subcommand(i), null);
  const sub: any = { data: { name: "league", options: [{ name: "status", type: 1, options: [{ name: "x", type: 3, value: "1" }] }] } };
  assert.equal(subcommand(sub), "status");
  assert.equal(optionValue(sub, "x"), "1");
  assert.equal(interactionUser({ member: { user: { id: "1", username: "a" } } } as any)?.id, "1");
  assert.equal(interactionUser({ user: { id: "2", username: "b" } } as any)?.id, "2");
});

test("disableAll greys buttons but leaves link buttons alone", () => {
  const rows = [row(button("Accept", "trade:accept:1", ButtonStyle.SUCCESS), button("Decline", "trade:decline:1", ButtonStyle.DANGER), linkButton("View", "https://x"))];
  const off = disableAll(rows);
  assert.deepEqual(off[0].components.map((c: any) => c.disabled), [true, true, undefined]);
});

test("the command set is well-formed and its hash is stable", () => {
  for (const c of COMMANDS) {
    assert.match(c.name, /^[a-z]{1,32}$/);
    assert.ok(c.description.length <= 100, c.name);
    for (const o of (c as any).options ?? []) assert.ok(o.description.length <= 100, `${c.name}.${o.name}`);
  }
  assert.equal(commandsHash(), commandsHash());
  assert.equal(new Set(COMMANDS.map((c) => c.name)).size, COMMANDS.length);
});
