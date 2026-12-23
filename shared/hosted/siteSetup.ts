/**
 * The setup wizard of a self-hosted league site: its steps in order, and what its server tells the page about them. The
 * server is league-site/server/setup, the page league-site/client/setup.
 */

/** The nine steps. `online` is done before the page can open: the host put the site up on Render. */
export const SETUP_STEPS = [
  { id: "online", title: "Put It Online" },
  { id: "yours", title: "Prove It's Yours" },
  { id: "database", title: "Build the Database" },
  { id: "signIn", title: "Set Up Sign-In" },
  { id: "players", title: "Load the Players" },
  { id: "values", title: "Pick Player Values" },
  { id: "name", title: "Name the Site" },
  { id: "notices", title: "Choose Member Notices" },
  { id: "league", title: "Start a League" },
] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number]["id"];

/** Who is asking: nobody yet, whoever typed the one-time code, or a signed-in admin of the site. */
export type SetupVisitor = "stranger" | "code" | "admin";

export interface SetupStep {
  id: SetupStepId;
  done: boolean;
  /** What the step ended with ("elm-street.onrender.com"), once done. */
  result: string | null;
}

/** GET /api/setup. A stranger is told only whether the site has an owner, never what is in it. */
export interface SetupView {
  you: SetupVisitor;
  /** The site has an owner's account: the one-time code no longer opens anything, and setup needs a sign-in. */
  owned: boolean;
  /** Empty for a stranger. */
  steps: SetupStep[];
  /** Every step is done, or the owner closed setup. */
  finished: boolean;
  /** An AI agent may finish the setup until then (league-site/server/agent), or null. Only an admin is told. */
  agent: { until: string } | null;
  /** The site sends its daily count (siteCount.ts). Null for anyone but an admin. */
  dailyCount: boolean | null;
}

/** GET /api/setup/players: how far the first load has got. */
export interface PlayerLoadView {
  status: "never" | "running" | "done" | "failed" | "stopped";
  done: number;
  total: number;
  step: string | null;
  problem: string | null;
  /** Players in the site now. */
  players: number;
  finishedAt: string | null;
}

/** What the server writes into every page, for the browser to read before anything loads. All of it is public. */
export interface SiteFacts {
  name: string;
  /** The buttons' and links' color, #rrggbb, or null for the usual green. */
  color: string | null;
  /** Where the logo is served, or null for none. */
  logo: string | null;
  /** The Supabase project that signs people in, or null where the site's own server does (compose.yaml). */
  supabaseUrl: string | null;
  supabaseKey: string;
  /** The site can send email, so someone who forgot their password can ask for a link themselves. */
  email: boolean;
  /** The host saved a Claude key: Describe Your League, the Ask box's answers and the other AI tools show. */
  ai: boolean;
  /** Setup is not done: the site's own pages send its owner there. */
  setup: boolean;
  /** Any member may start a league, or only those the owner invited to. */
  anyoneStarts: boolean;
  /** Where this site's code is, for the footer: the project's own, or the owner's changed copy. */
  source: string;
}

export const SITE_NAME_MAX = 60;
export const PASSWORD_MIN = 8;
export const DEFAULT_SITE_NAME = "Fantasy Baseball Leagues";
export const isSiteColor = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);

/** GET /api/setup/notices: which ways of telling members things are on. No key is ever in it. */
export interface SiteNotices {
  /** Alerts in the browser. The site makes its own keys, so they are on from the start. */
  alerts: { on: boolean };
  discord: {
    on: boolean;
    /** The keys are set on the host (Render), so they change there and not here. */
    onHost: boolean;
    /** The bot is signed in to Discord right now. */
    connected: boolean;
    /** Paste into Discord's developer page, under OAuth2, Redirects. */
    redirectUrl: string;
    /** Always null: the bot hears its commands on its own connection, so Discord's Interactions Endpoint URL stays empty. */
    interactionsUrl: null;
    /** Adds the bot to a Discord server. Null until Discord is on. */
    inviteUrl: string | null;
  };
  email: { on: boolean; onHost: boolean; /** The address members see. */ from: string | null };
}
/** What PUT /api/setup/notices/discord answers: the same, and what is still to do on Discord's own page. */
export type SiteDiscordSaved = SiteNotices & { appName: string; todo: string[] };
/** What PUT /api/setup/notices/email answers: the same, and where the test email went. */
export type SiteEmailSaved = SiteNotices & { testedTo: string };

/** GET, PUT { apiKey } and DELETE /api/setup/ai: the host's own Claude key, for describing a league in words. Never sent back. */
export interface SiteAi { on: boolean; /** Set on the host, so it changes there. */ onHost: boolean }

/** POST /api/setup/agent { on: true }: a new key for an AI agent to finish the setup with, shown once. { on: false } ends it. */
export interface AgentKey { key: string; until: string }
