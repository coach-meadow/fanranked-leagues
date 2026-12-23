import { test } from "node:test";
import assert from "node:assert/strict";
import { GatewayClient, backoffMs, intentsAfterClose, INTENTS, DEFAULT_INTENTS, type WebSocketLike } from "./gateway";

class FakeSocket implements WebSocketLike {
  sent: any[] = [];
  closed: { code?: number; reason?: string } | null = null;
  onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null;
  constructor(public url: string) {}
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close(code?: number, reason?: string) { this.closed = { code, reason }; }
  // Test helpers
  hello(interval = 45_000) { this.onmessage?.({ data: JSON.stringify({ op: 10, d: { heartbeat_interval: interval } }) }); }
  dispatch(t: string, d: any, s = 1) { this.onmessage?.({ data: JSON.stringify({ op: 0, t, d, s }) }); }
}

test("backoff doubles from one second and caps at a minute; 4014 drops only message content", () => {
  assert.deepEqual([0, 1, 2, 3, 6, 9].map(backoffMs), [1000, 2000, 4000, 8000, 60_000, 60_000]);
  assert.equal(intentsAfterClose(4014, DEFAULT_INTENTS), DEFAULT_INTENTS & ~INTENTS.MESSAGE_CONTENT);
  assert.equal(intentsAfterClose(1006, DEFAULT_INTENTS), DEFAULT_INTENTS);
  assert.equal(intentsAfterClose(4014, INTENTS.GUILDS), INTENTS.GUILDS);
});

test("hello leads to identify with the token and intents; ready dispatches and marks connected", async () => {
  const sockets: FakeSocket[] = [];
  const events: [string, any][] = [];
  const c = new GatewayClient({ token: "tok", onDispatch: (t, d) => { events.push([t, d]); }, log: () => {}, socket: (url) => { const s = new FakeSocket(url); sockets.push(s); return s; } });
  c.start();
  assert.equal(sockets.length, 1);
  assert.match(sockets[0].url, /gateway\.discord\.gg/);
  sockets[0].hello();
  const identify = sockets[0].sent.find((m) => m.op === 2);
  assert.equal(identify.d.token, "tok");
  assert.equal(identify.d.intents, DEFAULT_INTENTS);
  assert.equal(c.connected, false);
  sockets[0].dispatch("READY", { session_id: "s1", resume_gateway_url: "wss://resume.example", user: { username: "Fantasy Baseball Leagues" }, guilds: [{}] });
  assert.equal(c.connected, true);
  assert.equal(c.messageContent, true);
  sockets[0].dispatch("MESSAGE_CREATE", { id: "m1" }, 2);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(events.map((e) => e[0]), ["READY", "MESSAGE_CREATE"]);
  // A heartbeat request from Discord is answered with the last sequence.
  sockets[0].onmessage({ data: JSON.stringify({ op: 1 }) });
  assert.deepEqual(sockets[0].sent.at(-1), { op: 1, d: 2 });
  c.stop();
  assert.equal(sockets[0].closed?.code, 1000);
});

test("a 4014 close reconnects without message content and identifies fresh", async () => {
  const sockets: FakeSocket[] = [];
  const c = new GatewayClient({ token: "tok", onDispatch: () => {}, log: () => {}, socket: (url) => { const s = new FakeSocket(url); sockets.push(s); return s; } });
  c.start();
  sockets[0].hello();
  sockets[0].dispatch("READY", { session_id: "s1", resume_gateway_url: "wss://resume.example" });
  sockets[0].onclose({ code: 4014, reason: "Disallowed intent(s)" });
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(sockets.length, 2, "reconnected after backoff");
  assert.match(sockets[1].url, /gateway\.discord\.gg/, "fresh identify, not a resume");
  sockets[1].hello();
  const identify = sockets[1].sent.find((m) => m.op === 2);
  assert.equal(identify.d.intents & INTENTS.MESSAGE_CONTENT, 0);
  sockets[1].dispatch("READY", { session_id: "s2", resume_gateway_url: "wss://r2" });
  assert.equal(c.messageContent, false);
  c.stop();
});

test("an ordinary close resumes on the resume url with the session and sequence", async () => {
  const sockets: FakeSocket[] = [];
  const c = new GatewayClient({ token: "tok", onDispatch: () => {}, log: () => {}, socket: (url) => { const s = new FakeSocket(url); sockets.push(s); return s; } });
  c.start();
  sockets[0].hello();
  sockets[0].dispatch("READY", { session_id: "s1", resume_gateway_url: "wss://resume.example" }, 7);
  sockets[0].onclose({ code: 1006, reason: "" });
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(sockets.length, 2);
  assert.match(sockets[1].url, /^wss:\/\/resume\.example\?v=10/);
  sockets[1].hello();
  const resume = sockets[1].sent.find((m) => m.op === 6);
  assert.deepEqual(resume.d, { token: "tok", session_id: "s1", seq: 7 });
  c.stop();
});
