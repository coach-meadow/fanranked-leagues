/**
 * Discord gateway client (integration phase 2, Sep 22 2026). One persistent
 * websocket to Discord on Node's built-in WebSocket, no library: identify,
 * heartbeat, resume, reconnect with backoff, and a dispatch callback per
 * event. Runs inside the Express process behind the scheduler gate, so the
 * single Railway replica holds the one session Discord allows per shard.
 *
 * Message Content is a privileged intent. If the portal has it off, Discord
 * closes the socket with 4014 on identify; the client then reconnects without
 * it and says so once, so buttons and commands keep working while chat-in
 * waits for the switch.
 */

import { fieldAt } from "../../shared/hosted/jsonRead";
import { thrownMessage } from "./api";

export const INTENTS = { GUILDS: 1 << 0, GUILD_MESSAGES: 1 << 9, GUILD_MESSAGE_REACTIONS: 1 << 10, DIRECT_MESSAGES: 1 << 12, MESSAGE_CONTENT: 1 << 15 } as const;
export const DEFAULT_INTENTS = INTENTS.GUILDS | INTENTS.GUILD_MESSAGES | INTENTS.GUILD_MESSAGE_REACTIONS | INTENTS.DIRECT_MESSAGES | INTENTS.MESSAGE_CONTENT;
const GATEWAY_URL = "wss://gateway.discord.gg/?v=10&encoding=json";
const OP = { DISPATCH: 0, HEARTBEAT: 1, IDENTIFY: 2, RESUME: 6, RECONNECT: 7, INVALID_SESSION: 9, HELLO: 10, HEARTBEAT_ACK: 11 } as const;
/** Close codes after which Discord says do not reconnect (or reconnecting is pointless without a change). */
/** One frame from Discord: the opcode, the sequence number, and for a dispatch its event name and payload. */
interface GatewayFrame { op?: number; s?: unknown; t?: unknown; d?: unknown }
const FATAL_CLOSE = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

export type Dispatch = (event: string, data: unknown) => void | Promise<void>;
export interface GatewayOptions { token: string; intents?: number; onDispatch: Dispatch; log?: (line: string) => void; socket?: (url: string) => WebSocketLike; now?: () => number }
/** The slice of WebSocket the client uses, so tests can fake it. */
export interface WebSocketLike { send(data: string): void; close(code?: number, reason?: string): void; onopen: ((ev: unknown) => void) | null; onmessage: ((ev: { data: unknown }) => void) | null; onclose: ((ev: { code: number; reason: string }) => void) | null; onerror: ((ev: unknown) => void) | null }

/** Backoff for reconnects: 1s, 2s, 4s ... capped at 60s. Pure, for tests. */
export function backoffMs(attempt: number): number { return Math.min(60_000, 1000 * 2 ** Math.max(0, Math.min(attempt, 6))); }

/** After a 4014 the intents lose Message Content; anything else keeps them. Pure, for tests. */
export function intentsAfterClose(code: number, intents: number): number {
  return code === 4014 && (intents & INTENTS.MESSAGE_CONTENT) ? intents & ~INTENTS.MESSAGE_CONTENT : intents;
}

export class GatewayClient {
  private ws: WebSocketLike | null = null;
  private seq: number | null = null;
  private sessionId: string | null = null;
  private resumeUrl: string | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private acked = true;
  private attempt = 0;
  private stopped = false;
  private intents: number;
  private readonly log: (line: string) => void;
  private readonly makeSocket: (url: string) => WebSocketLike;
  public messageContent = true;
  public connectedAt: number | null = null;

  constructor(private readonly opts: GatewayOptions) {
    this.intents = opts.intents ?? DEFAULT_INTENTS;
    this.log = opts.log ?? ((l) => console.log(`[discord-gw] ${l}`));
    this.makeSocket = opts.socket ?? ((url) => new (globalThis as unknown as { WebSocket: new (url: string) => WebSocketLike }).WebSocket(url));
  }

  start(): void { this.stopped = false; this.open(); }

  stop(): void {
    this.stopped = true;
    this.clearHeartbeat();
    try { this.ws?.close(1000, "shutdown"); } catch { /* closing */ }
    this.ws = null;
  }

  get connected(): boolean { return this.connectedAt != null; }

  private open(): void {
    if (this.stopped) return;
    const url = this.sessionId && this.resumeUrl ? `${this.resumeUrl}${this.resumeUrl.includes("?") ? "&" : "?"}v=10&encoding=json` : GATEWAY_URL;
    let ws: WebSocketLike;
    try { ws = this.makeSocket(url); } catch (e) { this.log(`socket failed: ${thrownMessage(e)}`); this.scheduleReconnect(); return; }
    this.ws = ws;
    ws.onopen = () => { /* wait for HELLO */ };
    ws.onmessage = (ev) => { this.onMessage(typeof ev.data === "string" ? ev.data : String(ev.data)); };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = (ev) => this.onClose(ev.code, ev.reason);
  }

  private send(op: number, d: unknown): void {
    try { this.ws?.send(JSON.stringify({ op, d })); } catch (e) { this.log(`send failed: ${thrownMessage(e)}`); }
  }

  private onMessage(raw: string): void {
    let msg: GatewayFrame;
    try { msg = JSON.parse(raw) as GatewayFrame; } catch { return; }
    if (typeof msg.s === "number") this.seq = msg.s;
    switch (msg.op) {
      case OP.HELLO: {
        this.startHeartbeat(Number(fieldAt(msg.d, "heartbeat_interval") ?? 41_250));
        if (this.sessionId) this.send(OP.RESUME, { token: this.opts.token, session_id: this.sessionId, seq: this.seq });
        else this.send(OP.IDENTIFY, { token: this.opts.token, intents: this.intents, properties: { os: "linux", browser: "fanranked", device: "fanranked" } });
        return;
      }
      case OP.HEARTBEAT: this.send(OP.HEARTBEAT, this.seq); return;
      case OP.HEARTBEAT_ACK: this.acked = true; return;
      case OP.RECONNECT: this.log("reconnect requested"); this.closeForReconnect(); return;
      case OP.INVALID_SESSION: {
        this.log(`invalid session (resumable=${!!msg.d})`);
        if (!msg.d) { this.sessionId = null; this.resumeUrl = null; this.seq = null; }
        setTimeout(() => this.closeForReconnect(), 1000 + Math.random() * 4000);
        return;
      }
      case OP.DISPATCH: {
        const t = String(msg.t ?? "");
        if (t === "READY") {
          this.sessionId = (fieldAt(msg.d, "session_id") as string | null | undefined) ?? null;
          this.resumeUrl = (fieldAt(msg.d, "resume_gateway_url") as string | null | undefined) ?? null;
          this.attempt = 0;
          this.connectedAt = (this.opts.now ?? Date.now)();
          this.messageContent = (this.intents & INTENTS.MESSAGE_CONTENT) !== 0;
          this.log(`ready as ${fieldAt(msg.d, "user", "username") ?? "bot"} in ${((fieldAt(msg.d, "guilds") ?? []) as unknown[]).length} guilds${this.messageContent ? "" : " (message content intent off)"}`);
        } else if (t === "RESUMED") { this.attempt = 0; this.connectedAt = (this.opts.now ?? Date.now)(); this.log("resumed"); }
        Promise.resolve(this.opts.onDispatch(t, msg.d)).catch((e: unknown) => this.log(`${t} handler failed: ${thrownMessage(e)}`));
        return;
      }
      default: return;
    }
  }

  private startHeartbeat(intervalMs: number): void {
    this.clearHeartbeat();
    this.acked = true;
    const tick = () => {
      if (!this.acked) { this.log("heartbeat not acked, reconnecting"); this.closeForReconnect(); return; }
      this.acked = false;
      this.send(OP.HEARTBEAT, this.seq);
    };
    // Discord asks for jitter on the first beat.
    setTimeout(tick, Math.floor(intervalMs * Math.random()));
    this.heartbeat = setInterval(tick, intervalMs);
  }

  private clearHeartbeat(): void { if (this.heartbeat) clearInterval(this.heartbeat); this.heartbeat = null; }

  private closeForReconnect(): void {
    this.clearHeartbeat();
    const ws = this.ws;
    this.ws = null;
    this.connectedAt = null;
    try { ws?.close(4000, "reconnect"); } catch { /* closing */ }
    // Close code 4000 keeps the session resumable; onClose may not fire on a dead socket, so schedule here too.
    this.scheduleReconnect();
  }

  private onClose(code: number, reason: string): void {
    this.clearHeartbeat();
    this.connectedAt = null;
    if (this.ws) { this.ws = null; } else if (code === 4000) return; // closeForReconnect already scheduled
    if (this.stopped) return;
    this.log(`closed ${code}${reason ? ` ${reason}` : ""}`);
    const next = intentsAfterClose(code, this.intents);
    if (next !== this.intents) { this.intents = next; this.sessionId = null; this.log("Message Content intent is not enabled for this app in the Developer Portal; reconnecting without it. Chat from Discord stays off until it is switched on."); }
    else if (FATAL_CLOSE.has(code)) { this.log(`fatal close ${code}; not reconnecting`); this.stopped = true; return; }
    if (code === 4004) { this.stopped = true; return; }
    this.scheduleReconnect();
  }

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const wait = backoffMs(this.attempt++);
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.open(); }, wait);
  }
}
