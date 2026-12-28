/**
 * A baseball league site's server: its pages, its setup, sign-in, the league routes, the league jobs and the league
 * workers. It answers at once. Until its database is built only the setup does, and building it opens the rest.
 */
import compression from "compression";
import express from "express";
import helmet from "helmet";
import { createServer, type IncomingMessage } from "http";
import { env, hostedWorkersEnabled, schedulerGateReason, schedulersEnabled } from "../../server/config";
import { db, endPool, pingDb, shrinkPoolForShutdown } from "../../server/db";
import { reportError } from "../../server/lib/logger";
import { endAllSseStreams } from "../../server/lib/sseRegistry";
import { apiNotFound, errorHandler } from "../../server/middleware/errorHandler";
import { apiLimits, startRateLimitGc } from "../../server/middleware/rateLimit";
import { readFoldedLedger } from "../../server/hosted/scoring/foldedLedger";
import { runJobNow, shutdownJobs } from "../../server/jobs/registry";
import { AccountError } from "./accounts/accounts";
import { passSignIn } from "./accounts/signInServer";
import { restoreSite } from "./backup/site";
import { buildDatabase, readyDatabase } from "./database";
import { mountAgent } from "./agent/route";
import { countTraffic } from "./health/traffic";
import { servePages } from "./pages";
import { registerLeagueRoutes } from "./routes";
import { loadSiteSettings } from "./settings";
import { printSetupCode } from "./setup/access";
import { ensureBrowserAlerts } from "./setup/notices";
import { setupRoutes, type SetupHooks } from "./setup/routes";
import { buildAndTakeKey, setItselfUp } from "./setup/selfSetup";
import { holdWrites } from "./sleep/ready";
import { pauseBeat, startClockWork, stopClockWork, waker } from "./sleep/start";
import { installWake } from "./sleep/wakeInstall";
import { stopCode } from "./stopCode";
import { startLeagueWorkers } from "./workers";

declare module "http" {
  interface IncomingMessage {
    id?: string;
    rawBody: unknown;
  }
}

/** Requests get this long to finish after a stop signal, under the 30 s most hosts allow. */
const SHUTDOWN_TIMEOUT_MS = 20_000;

process.on("unhandledRejection", (reason) => reportError(reason, { msg: "unhandledRejection" }));
process.on("uncaughtException", (err) => reportError(err, { msg: "uncaughtException" }));

const app = express();
const httpServer = createServer(app);
// Longer than a proxy's usual 60 s, so it never reuses a socket this server just closed.
httpServer.keepAliveTimeout = 65_000;
httpServer.headersTimeout = 66_000;
countTraffic(httpServer);

// A site with https:// has its host's own web server in front, which says who is visiting. At a plain address nothing
// is, and a visitor could make one up to get more tries at a password. (GET /api/admin/visitor-address shows the owner
// every address a host passes on, for counting its proxies.)
app.set("trust proxy", process.env.PUBLIC_SITE_URL?.startsWith("https:") ? 1 : false);
app.use(compression({
  // Live draft and score streams must not wait in gzip's buffer.
  filter: (req, res) => !String(res.getHeader("Content-Type") ?? "").startsWith("text/event-stream") && compression.filter(req, res),
}));
// No content policy yet: it has to be written with the pages this site ends up serving.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use((req, res, next) => {
  req.id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  res.setHeader("X-Request-Id", req.id);
  next();
});
if (process.env.AUTH_URL) app.use("/auth/v1", passSignIn(process.env.AUTH_URL));
// The dues webhook checks its signature against the bytes as they came.
app.use(express.json({ limit: "5mb", verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: false }));
app.use("/api", ...apiLimits);
startRateLimitGc();

app.get("/healthz", async (_req, res) => {
  const ping = await pingDb(3_000);
  res.status(ping.ok ? 200 : 503).json({ status: ping.ok ? "ok" : "degraded", db: ping.ok ? "ok" : "down", dbMs: ping.ms, uptime: process.uptime() });
});

app.post("/api/wake", waker.route);

// Opens once the site has caught up on what it slept through; at once when its clock work is off.
let caughtUp = () => {};
const held = holdWrites(new Promise<void>((resolve) => { caughtUp = resolve; }));
/** The database has its tables and the site's settings are read. */
let open = false;
app.use("/api", (req, res, next) => {
  if (req.path === "/setup" || req.path.startsWith("/setup/")) return next();
  if (!open) return void res.status(503).json({ error: "This site is not set up yet.", code: "not_set_up" });
  void held(req, res, next);
});

/** What setup needs from this file, for its page and for a host's AI agent. */
const setupHooks: SetupHooks = {
  isBuilt: () => open, build: () => buildAndTakeKey(build), restore: (body) => restore(body),
  loadPlayers: () => void runJobNow("load-players").catch((e) => reportError(e, { msg: "player load" })),
};
// Beside /api, so it answers while there is still no database. A change waits for the catch-up like any other write.
app.use("/mcp", (req, res, next) => (open ? void held(req, res, next) : next()));
mountAgent(app, setupHooks);

let stopping = false;
function shutdown(signal: string): void {
  if (stopping) return;
  stopping = true;
  console.log(`[shutdown] ${signal} received`);
  const lastWord = stopClockWork();
  const close = (failed: boolean) => void lastWord.then(() => endPool(3_000)).finally(() => process.exit(stopCode(signal, failed)));
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  void shutdownJobs();
  void lastWord.then(() => shrinkPoolForShutdown());
  httpServer.close((err) => close(Boolean(err)));
  // After close(), so no new stream can open behind it.
  endAllSseStreams();
  httpServer.closeIdleConnections();
}

/** Once the database is built: reads what the league keeps there, then starts the clock work. */
async function openSite(): Promise<void> {
  const { adminEmails } = await loadSiteSettings();
  if (adminEmails.length) await ensureBrowserAlerts();
  // Before anything reads a score: past games are kept folded. No answer from the database stops the start, since
  // guessing would show every past game as never played.
  await readFoldedLedger(db);
  open = true;
  // Behind the start: a database that cannot call the site back still runs the league.
  void installWake();
  if (schedulersEnabled) void startClockWork({ workers: hostedWorkersEnabled, caughtUp }).catch((e) => reportError(e, { msg: "clock work did not start" })).finally(caughtUp);
  else {
    console.log(`Jobs are off: ${schedulerGateReason}.`);
    caughtUp();
    if (hostedWorkersEnabled) void startLeagueWorkers().catch((e) => reportError(e, { msg: "workers did not start" }));
  }
}

let building: Promise<void> | null = null;
/** The setup's button. A second press waits for the first. */
const build = () => (building ??= (async () => {
  if (open) return;
  if ((await buildDatabase()) === "other") throw new AccountError("This database already has other tables in it. Make a new Supabase project and use its connection string.", 409);
  await openSite();
})().finally(() => { building = null; }));

/**
 * The setup's other button: a backup in place of an empty start. A site that was still empty opens as it would have; one
 * whose tables were already in use starts again, so nothing it remembers is from before.
 */
const restore = async (body: IncomingMessage) => {
  const wasOpen = open;
  pauseBeat(true);
  try {
    const restored = await restoreSite(body);
    if (wasOpen) await loadSiteSettings(); else await openSite();
    await ensureBrowserAlerts();
    // Long enough for the answer to leave. The host starts a server that stops.
    if (wasOpen) setTimeout(() => shutdown("restore"), 500);
    else pauseBeat(false);
    return { ...restored, restarting: wasOpen };
  } catch (e) {
    pauseBeat(false);
    throw e;
  }
};

export async function start(): Promise<void> {
  const state = await readyDatabase();
  if (state === "built") await openSite();
  await registerLeagueRoutes(app, setupRoutes(setupHooks));
  app.use("/api", apiNotFound);
  servePages(app);
  app.use(errorHandler);

  httpServer.listen({ port: env.PORT, host: "0.0.0.0" }, () => {
    console.log(`League site on port ${env.PORT}, up in ${process.uptime().toFixed(1)} s`);
    printSetupCode();
    void setItselfUp(setupHooks);
  });
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
