/**
 * POST /mcp: the setup as tools for an AI agent (the Model Context Protocol). Every request stands alone and is answered
 * in plain JSON, so an agent that cannot add a server can send the same calls with curl (SETUP-WITH-AI.md).
 */
import type { Express, RequestHandler } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { reportError } from "../../../server/lib/logger";
import { rateLimit } from "../../../server/middleware/rateLimit";
import type { SetupHooks } from "../setup/routes";
import { siteOwned } from "../setup/access";
import { agentKey } from "./access";
import { ownerStillWaits } from "./owner";
import { agentServer } from "./tools";

const refusal = (code: number, message: string) => ({ jsonrpc: "2.0", error: { code, message }, id: null });

export function mountAgent(app: Express, hooks: SetupHooks): void {
  // Counted before the key is looked at, so a wrong one is tried no faster than this.
  const limit = rateLimit({ name: "agent", windowMs: 60_000, max: 120 });
  const mayAsk: RequestHandler = async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const key = await agentKey(req.headers.authorization, ownerStillWaits);
    if (key) { res.locals.key = key; return next(); }
    res.status(401).json(refusal(-32001, siteOwned()
      ? "That key does not work, or no longer does. The site's owner can make a new one on the site's setup page."
      : "Send the site's one-time code as Authorization: Bearer <code>. It is SETUP_CODE in the server's settings, or in its log."));
  };
  app.post("/mcp", limit, mayAsk, async (req, res) => {
    // One call at a time: a batch could count a whole setup as one request.
    if (Array.isArray(req.body)) return void res.status(400).json(refusal(-32600, "Send one message at a time."));
    const server = agentServer(hooks, res.locals.key);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void transport.close(); void server.close(); });
    // curl sends */*, which the protocol's own check turns away.
    req.headers.accept = "application/json, text/event-stream";
    const at = req.rawHeaders.findIndex((h, i) => i % 2 === 0 && h.toLowerCase() === "accept");
    if (at >= 0) req.rawHeaders[at + 1] = req.headers.accept; else req.rawHeaders.push("Accept", req.headers.accept);
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      reportError(e, { msg: "agent call failed" });
      if (!res.headersSent) res.status(500).json(refusal(-32603, "Something went wrong on the site. Try again."));
    }
  });
  app.all("/mcp", (_req, res) => { res.status(405).set("Allow", "POST").json(refusal(-32000, "Send JSON-RPC with POST.")); });
}
