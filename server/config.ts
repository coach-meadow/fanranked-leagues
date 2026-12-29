import { siteAddress } from "../league-site/identity";
/**
 * Central, validated environment config.
 *
 * Every server-side env var the app reads is declared here once, with its
 * optionality and default. Import `env` instead of touching `process.env` at
 * call sites so a typo or a missing key surfaces at boot, in one place, with
 * one clear message, instead of as an undefined deep inside a request.
 *
 * Posture (deliberately conservative for the first pass):
 *   - Only DATABASE_URL is required. Everything else is optional and keeps
 *     the same default the call sites used before this file existed, so a
 *     partially configured deploy behaves exactly as it did.
 *   - The schema is parsed ONCE at import. On failure we print the list of
 *     missing/invalid keys; in production that is fatal (process.exit(1)),
 *     elsewhere it is a warning so local scripts and tests keep running.
 *   - `.env` files are NOT loaded here (the app never did; Railway injects
 *     variables and local scripts use `tsx --env-file=.env`).
 *
 * The full list, grouped and commented, lives in .env.example. Keep the two
 * in sync when adding a key.
 */
import { z } from "zod";

// Read NODE_ENV as a literal member expression so esbuild's `define` in
// script/build.ts inlines "production" into the bundle exactly as it does for
// every other `process.env.NODE_ENV` check in the server.
const NODE_ENV = process.env.NODE_ENV || "development";
export const isProduction = NODE_ENV === "production";

/** Env flags are strings; only the literal "true" turns them on. */
const flag = z
  .string()
  .optional()
  .transform((v) => v === "true");

const str = z.string().optional();

const schema = z.object({
  // ── Core ────────────────────────────────────────────────────────────────
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  // pino level for server/lib/logger.ts (fatal|error|warn|info|debug|trace).
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  DATABASE_URL: z.string().min(1, "required: Postgres connection string"),
  PUBLIC_SITE_URL: z.string().default(`${siteAddress()}`),

  // ── Auth / identity ─────────────────────────────────────────────────────
  SUPABASE_URL: str,
  SUPABASE_SERVICE_ROLE_KEY: str,
  ADMIN_EMAILS: str,
  TOKEN_ENCRYPTION_KEY: str,
  YAHOO_CLIENT_ID: str,
  YAHOO_CLIENT_SECRET: str,
  YAHOO_REDIRECT_URI: str,
  // Discord app (integration phase 1): all three or the integration stays off.
  DISCORD_CLIENT_ID: str,
  DISCORD_CLIENT_SECRET: str,
  DISCORD_BOT_TOKEN: str,
  DISCORD_PUBLIC_KEY: str,
  // Sign in with Apple on the website's sign-in (GET /api/auth/config). Off until the Apple provider is set up in
  // Supabase. The Apple keys live in Supabase, never here.
  WEB_APPLE_SIGNIN: flag,

  // ── iPhone app (GET /api/app/v1/config) ──
  // x.y.z; anything else reads as the 1.0.0 default. Raising the minimum stops every older app.
  APP_MIN_VERSION: str,
  APP_LATEST_VERSION: str,
  // The Android app's own pair. Unset reads as 1.0.0, never as the pair above: raising the iPhone's minimum leaves Android alone.
  APP_ANDROID_MIN_VERSION: str,
  APP_ANDROID_LATEST_VERSION: str,
  // Turn each on once its feature is live in production: the app hides the screen until then.
  APP_FEATURE_CHAT_SAFETY: flag,
  APP_FEATURE_ACCOUNT_DELETION: flag,
  // The row at the bottom of the app's pages, for free members: paid ads, and FanRanked's own card for Pro.
  APP_FEATURE_ADS: flag,
  APP_FEATURE_PRO_CARD: flag,
  // Demo leagues for every signed-in account (server/hosted/demo/access.ts): off, only the projection_config
  // demo_league_testers allowlist may create one.
  APP_FEATURE_DEMO_LEAGUES: flag,
  // Live Activity pushes for the Draft Room: "true", the four APNS keys and migration 0119, or nothing is sent.
  APP_FEATURE_LIVE_ACTIVITY: flag,
  // The .p8 key from the Apple Developer account. Newlines may be \n-escaped.
  APNS_KEY_ID: str,
  APNS_TEAM_ID: str,
  APNS_PRIVATE_KEY: str,
  // com.fanranked.app, also read by the universal-link file.
  APNS_BUNDLE_ID: str,
  // api.sandbox.push.apple.com for a build signed for development; unset means production.
  APNS_HOST: str,

  // Player values for self-hosted leagues (GET /api/values/v1), and what they include: "frank" for Frank's dollars,
  // "staff" for the staff board's ranks, "frank,staff" for both.
  VALUES_API: str,

  // Set Up Your Own Site on /host-your-own: FanRanked's OAuth app at Supabase, which makes a database in the person's own
  // account when they allow it (server/leagueSites/connect.ts). Off until both are set.
  SUPABASE_OAUTH_CLIENT_ID: str,
  SUPABASE_OAUTH_CLIENT_SECRET: str,

  // ── Billing (Stripe) ────────────────────────────────────────────────────
  STRIPE_SECRET_KEY: str,
  STRIPE_WEBHOOK_SECRET: str,
  STRIPE_PRICE_MONTHLY: str,
  STRIPE_PRICE_YEARLY: str,
  // "FanRanked Pro Football" product (prod_V5SYLmqO8Prjbn): $6/mo (Sep 2026,
  // price_1UCLlu...; the $5.99 price_1U5HdJ... stays on its existing subscribers) and
  // $30/yr, no Head Start lock. Same entitlement as regular Pro (status-based,
  // not price-based). Price ids are public identifiers, so the live ids are
  // the code defaults; set these only to point checkout at different prices.
  STRIPE_PRICE_FOOTBALL_MONTHLY: z.string().default("price_1UCLluPBA4cOhVJZXdCTBVGS"),
  STRIPE_PRICE_FOOTBALL_YEARLY: z.string().default("price_1U5HdJPBA4cOhVJZPxST6gho"),
  // Nightly billing reconcile (server/jobs/billingReconcile.jobs.ts) writes
  // only when "true"; otherwise it is a dry run that logs what would change.
  BILLING_RECONCILE_APPLY: flag,

  // ── Email (Resend) ──────────────────────────────────────────────────────
  // ── Operator alerts: a text and an email when the database watchdog gives up ──
  // All four Twilio keys or no SMS. OPS_ALERT_EMAIL falls back to the first ADMIN_EMAILS entry.
  TWILIO_ACCOUNT_SID: str,
  TWILIO_AUTH_TOKEN: str,
  TWILIO_FROM_NUMBER: str,
  OPS_ALERT_PHONE: str,
  OPS_ALERT_EMAIL: str,
  /** "false" turns the production database watchdog off (it is on by default in production). */
  DB_WATCHDOG: str,

  RESEND_API_KEY: str,
  /** Svix signing secret (whsec_…) for POST /api/webhooks/resend. */
  RESEND_WEBHOOK_SECRET: str,

  // ── Analytics / SEO ─────────────────────────────────────────────────────
  GA4_MEASUREMENT_ID: str,
  GA4_API_SECRET: str,
  GA4_PROPERTY_ID: str,
  GA4_FOOTBALL_PROPERTY_ID: str,
  MINILYTICS_API_KEY: str,
  // Paid-ads server conversions (server/ads/*). Each platform is off until both its id and token are set.
  META_PIXEL_ID: str,
  /** Conversions API access token (Events Manager > the pixel > Settings > Generate access token). */
  META_CAPI_TOKEN: str,
  /** Events Manager > Test Events code. Only while testing: test events still count toward targeting. */
  META_TEST_EVENT_CODE: str,
  /** Reads the ad account's daily numbers (server/ads/metaDaily.ts): a token with ads_read. Off until set. */
  META_ADS_TOKEN: str,
  REDDIT_PIXEL_ID: str,
  /** Reddit Events Manager > Conversions API > Generate Access Token. */
  REDDIT_CAPI_TOKEN: str,
  /** Reddit Event Testing test id. Only while testing. */
  REDDIT_TEST_ID: str,
  TIKTOK_PIXEL_ID: str,
  TIKTOK_EVENTS_TOKEN: str,
  /** TikTok Events Manager test event code. Only while testing. */
  TIKTOK_TEST_EVENT_CODE: str,
  /** What an ad platform's daily script sends to POST /api/ads/ingest with (server/ads/ingest.ts); off until set. */
  ADS_INGEST_TOKEN: str,
  GOOGLE_SERVICE_ACCOUNT_JSON: str,
  GOOGLE_APPLICATION_CREDENTIALS: str,
  INDEXNOW_KEY: str,
  RAPTIVE_CLIENT_ID: str,
  RAPTIVE_CLIENT_SECRET: str,
  // App Store Connect Team key with the Sales role, plus the vendor number: all four or the daily app-store-sales
  // job no-ops (server/appChannels/appStoreSales.ts). The .p8 may have \n-escaped newlines.
  ASC_SALES_KEY_ID: str,
  ASC_SALES_ISSUER_ID: str,
  ASC_SALES_PRIVATE_KEY: str,
  ASC_SALES_VENDOR_NUMBER: str,

  // ── AI / content agents ─────────────────────────────────────────────────
  ANTHROPIC_API_KEY: str,
  // Report a Bug (server/bugReports): a fine-grained token on the repo below with Issues and Commit statuses
  // read/write and Pull requests read/write. Without it
  // reports are saved and emailed but no issue is opened. BUG_REPORT_AGENT_SECRET is the shared secret the fix agent's
  // workflow (.github/workflows/bug-fixer.yml, repo secret of the same name) signs its callbacks with.
  BUG_REPORT_GITHUB_TOKEN: str,
  BUG_REPORT_GITHUB_REPO: z.string().default(""),
  BUG_REPORT_AGENT_SECRET: str,
  TAVILY_API_KEY: str,
  AUTO_PUBLISH_ARTICLES: flag,
  STREAMER_TIERS_AUTO_PUBLISH: flag,

  // ── Schedulers & jobs ───────────────────────────────────────────────────
  ENABLE_SCHEDULERS: flag,
  // League sync X4 migration. Comma list
  // of providers routed through the shared syncLeague() path ("sleeper");
  // unset = every provider stays on its per-provider sync function.
  LEAGUE_SYNC_V2_PROVIDERS: str,
  // "true" = run the new provider fetch() read-only next to the old path and
  // log [sync-shadow] identical|diff per connection. Never writes.
  LEAGUE_SYNC_SHADOW: flag,
  // "true" = league syncs also fetch + store provider draft results into
  // league_draft_results (Mock Draft v2 item 7b; migration 0052; Sleeper
  // first). Off = no extra provider calls, no writes. Both the old
  // per-provider Sleeper sync and the shared syncLeague() path honor it.
  LEAGUE_DRAFT_RESULTS: flag,
  // "true" = leaguemate priors (Mock Draft v2 item 7c; migration 0053): the
  // nightly refit-league-draft-profiles job fits + stores per-team CPU
  // profiles from league_draft_results, and GET/POST
  // /api/leagues/:id/draft-profiles serve/refit them. Off = the job logs one
  // line and skips; GET answers { enabled: false }; POST refit 409.
  LEAGUE_DRAFT_PRIORS: flag,
  // "true" = the daily season-rollover job (server/sync/seasonRollover.ts) moves every synced league whose next season
  // it finds on the host into that season. Off = the job only logs what it would move.
  SEASON_ROLLOVER: flag,
  // "true" = the daily football-market-value-snapshot job (08:45 UTC) writes
  // today's FantasyCalc value + rank per player into market_value_history
  // (football player page market trend sparkline). Off = the job registers,
  // logs one line and writes nothing.
  FOOTBALL_MARKET_HISTORY: flag,

  // ── Runtime binaries (set by the Dockerfile in production) ──────────────
  PUPPETEER_EXECUTABLE_PATH: str,
  PYTHON: str,

  // ── Dev / script-only ───────────────────────────────────────────────────
  DEBUG_DAYS: str,
  DRAFT_SEED_FILE_A: str,
  DRAFT_SEED_FILE_B: str,
  DRAFT_SEED_PICKS_FILE: str,
});

export type Env = z.infer<typeof schema>;

/** Empty strings behave like "unset" everywhere in the codebase (`|| default`,
 *  `if (!key)`), so normalise them before validation; otherwise `.default()`
 *  and `z.coerce.number()` would treat `PORT=` as 0 instead of 5000. */
function readRawEnv(): Record<string, string | undefined> {
  const raw: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(process.env)) {
    raw[k] = v === "" ? undefined : v;
  }
  raw.NODE_ENV = NODE_ENV;
  return raw;
}

function parseEnv(): Env {
  const raw = readRawEnv();
  const result = schema.safeParse(raw);
  if (result.success) return result.data;

  const lines = result.error.issues.map(
    (i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`,
  );
  const header = `[config] Environment validation failed (${lines.length} issue${lines.length === 1 ? "" : "s"}):`;
  if (isProduction) {
    console.error(`${header}\n${lines.join("\n")}\n[config] Refusing to start in production. See .env.example.`);
    process.exit(1);
  }
  console.warn(`${header}\n${lines.join("\n")}\n[config] Continuing because NODE_ENV !== "production" (see .env.example).`);

  // Best-effort typed object for dev/tests: same schema and defaults, with
  // the one required key relaxed. If even that fails (a malformed value such
  // as PORT=abc) fall back to pure defaults so `env` is still a full object.
  const lenientSchema = schema.extend({ DATABASE_URL: z.string().optional() });
  const lenient = lenientSchema.safeParse(raw);
  const data = lenient.success ? lenient.data : lenientSchema.parse({ NODE_ENV });
  return data as Env;
}

/** Parsed once at import. */
export const env: Env = parseEnv();

/**
 * Schedulers only run where TOKEN_ENCRYPTION_KEY is configured (Railway) or
 * where the operator opted in with ENABLE_SCHEDULERS=true. See the comment
 * above the scheduler block in server/index.ts for the incident behind this.
 *
 * Never in a non-production Railway environment. Railway PR
 * preview environments copy production's variables, TOKEN_ENCRYPTION_KEY and
 * DATABASE_URL included, so each open PR's preview ran every cron and hosted
 * worker against the prod database next to the real server: league sync,
 * scrapers and the legality sweep ran two or three times a night
 * and managers got duplicate legality emails. Railway sets
 * RAILWAY_ENVIRONMENT_NAME on every deploy; anything other than "production"
 * is a preview, and no inherited flag turns the schedulers back on there.
 */
export function resolveSchedulerGate(e: {
  TOKEN_ENCRYPTION_KEY?: string | null;
  ENABLE_SCHEDULERS?: boolean;
  ENABLE_HOSTED_WORKERS?: string | null;
  RAILWAY_ENVIRONMENT_NAME?: string | null;
}): { schedulers: boolean; hostedWorkers: boolean; reason: string } {
  const railwayEnv = e.RAILWAY_ENVIRONMENT_NAME?.trim();
  if (railwayEnv && railwayEnv !== "production") {
    return { schedulers: false, hostedWorkers: false, reason: `Railway environment "${railwayEnv}" is not production` };
  }
  const schedulers = !!e.TOKEN_ENCRYPTION_KEY || !!e.ENABLE_SCHEDULERS;
  return {
    schedulers,
    hostedWorkers: schedulers || e.ENABLE_HOSTED_WORKERS === "true",
    reason: schedulers ? "enabled" : "TOKEN_ENCRYPTION_KEY is not set, so this is not the production environment",
  };
}

const schedulerGate = resolveSchedulerGate({
  TOKEN_ENCRYPTION_KEY: env.TOKEN_ENCRYPTION_KEY,
  ENABLE_SCHEDULERS: env.ENABLE_SCHEDULERS,
  ENABLE_HOSTED_WORKERS: process.env.ENABLE_HOSTED_WORKERS,
  RAILWAY_ENVIRONMENT_NAME: process.env.RAILWAY_ENVIRONMENT_NAME,
});

export const schedulersEnabled: boolean = schedulerGate.schedulers;
/** Hosted-league workers (draft clock, notification outbox, Discord bot, live stat sync). */
export const hostedWorkersEnabled: boolean = schedulerGate.hostedWorkers;
/** Why the schedulers are on or off, for the startup log. */
export const schedulerGateReason: string = schedulerGate.reason;

/**
 * Secret used to sign email tokens (unsubscribe, click tracking, newsletter
 * confirm). Keyed off an existing server secret so no new env var is needed;
 * STRIPE_WEBHOOK_SECRET is kept as the fallback because production has both.
 * Fails CLOSED at call time: no more literal "fr-email" default, which made
 * every token forgeable on any deploy missing both keys.
 */
export function requireEmailHmacKey(): string {
  const key = env.TOKEN_ENCRYPTION_KEY || env.STRIPE_WEBHOOK_SECRET;
  if (!key) {
    throw new Error(
      "[config] Email token signing requires TOKEN_ENCRYPTION_KEY (or STRIPE_WEBHOOK_SECRET) to be set.",
    );
  }
  return key;
}
