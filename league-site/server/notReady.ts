/** The page a new site shows while its host still has settings to add: which ones, and where each comes from. */
import { createServer } from "http";
import type { MissingSetting } from "./env";

/** Every word on this page is ours: a setting's value is never shown. */
const page = (missing: readonly MissingSetting[]) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Finish the Settings</title>
<style>body{font:16px/1.5 system-ui,sans-serif;color:#16243d;margin:0;background:#fff}main{max-width:640px;margin:0 auto;padding:40px 16px}h1{font-size:28px;margin:0 0 8px}dl{border:1px solid #d9dee5;border-radius:8px;margin:24px 0 0}div{padding:16px;border-top:1px solid #d9dee5}div:first-child{border-top:0}dt{font:600 15px ui-monospace,monospace;overflow-wrap:anywhere}dd{margin:4px 0 0;color:#4d5d75}</style></head>
<body><main><h1>Finish the Settings</h1><p>Add these to your site's environment settings, then save. On Render the site restarts by itself.</p><dl>${missing.map((m) => `<div><dt>${m.name}</dt><dd>${m.why}</dd></div>`).join("")}</dl></main></body></html>`;

export function showMissing(missing: readonly MissingSetting[]): void {
  const html = page(missing);
  const port = Number(process.env.PORT) || 5000;
  createServer((req, res) => {
    // Up, so the host keeps it running and the page can be read.
    if (req.url === "/healthz") return void res.writeHead(200, { "Content-Type": "application/json" }).end('{"status":"settings"}');
    if (req.url?.startsWith("/api/")) return void res.writeHead(503, { "Content-Type": "application/json" }).end('{"error":"This site is not set up yet."}');
    // An AI agent putting the site up asks here what is left to add.
    if (req.url?.startsWith("/mcp")) return void res.writeHead(503, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Add these settings to the server and start it again.", missing }));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(html);
  }).listen(port, "0.0.0.0", () => console.log(`Waiting for settings: ${missing.map((m) => m.name).join(", ")}. Open the site to see where each comes from.`));
}
