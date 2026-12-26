/** Everything the site reads from and sends to, as it is now (shared/hosted/siteSources.ts), for whoever is setting it up. */
import type { SiteSourcesView, SourceNow } from "../../../shared/hosted/siteSources";
import { readPlayerLoad } from "../../../server/players/loadProgress";
import { runsSignIn } from "../accounts/signInServer";
import { boxScores } from "../health/health";
import { siteSettings } from "../settings";
import { valueSeason } from "../values/current";
import { projectionsStatus } from "../values/projections";
import { valueSettings } from "../values/store";
import { siteAi } from "./ai";
import { siteNotices } from "./notices";
import { valuesTitle } from "./steps";

/** Small answers, asked only to see that something is there. */
const MLB = "https://statsapi.mlb.com/api/v1/sports/1", SAVANT = "https://baseballsavant.mlb.com/robots.txt";
const KEEP_MS = 5 * 60_000, TIMEOUT_MS = 5_000;
const answers = new Map<string, { at: number; answered: Promise<boolean> }>();

/** Whether an address answers, asked at most every five minutes however often the page is opened. */
function answered(url: string, now = Date.now()): Promise<boolean> {
  const had = answers.get(url);
  if (had && now - had.at < KEEP_MS) return had.answered;
  const asked = fetch(url, { headers: { "User-Agent": "league-site" }, signal: AbortSignal.timeout(TIMEOUT_MS) }).then(async (r) => { await r.body?.cancel(); return r.ok; }).catch(() => false);
  answers.set(url, { at: now, answered: asked });
  return asked;
}
export const forgetAnswers = () => answers.clear();

const live = async (using: string, url: string): Promise<SourceNow> => ((await answered(url)) ? { using, state: "working" } : { using, state: "problem", note: `${using} did not answer.` });
const WAITING: SourceNow = { using: null, state: "waiting" };
const onOff = (using: string, on: boolean): SourceNow => (on ? { using, state: "on" } : { using: null, state: "off" });

async function players(): Promise<SourceNow> {
  const load = await readPlayerLoad();
  if (load.status === "failed") return { using: "MLB", state: "problem", note: load.lastError, at: load.finishedAt };
  if (load.finishedAt) return { using: "MLB", state: "working", at: load.finishedAt };
  return { using: "MLB", state: "waiting", note: load.status === "running" ? "Loading now." : null };
}

async function values(): Promise<SourceNow> {
  const { source, problem } = await valueSettings();
  if (!siteSettings().choices.steps?.values) return WAITING;
  return { using: valuesTitle(source), state: problem ? "problem" : "on", note: problem };
}

async function projections(): Promise<SourceNow> {
  const saved = await projectionsStatus();
  if (!saved) return { using: null, state: "off" };
  // Last year's projections show nowhere.
  if (saved.season !== valueSeason()) return { using: null, state: "off", note: `The last ones were for ${saved.season}.` };
  const sides = [["hitters", saved.hitters], ["pitchers", saved.pitchers]] as const;
  return { using: "Your Spreadsheet", state: "on", note: `${saved.season}: ${sides.map(([side, n]) => `${n.toLocaleString("en-US")} ${side}`).join(", ")}`, at: saved.savedAt };
}

function scores(mlb: SourceNow): SourceNow {
  const { lastGoodAt, problem } = boxScores(Date.now());
  return problem ? { using: "MLB", state: "problem", note: problem, at: lastGoodAt } : { ...mlb, at: lastGoodAt };
}

function discord(): SourceNow {
  const { on, connected } = siteNotices().discord;
  if (!on) return onOff("Discord", false);
  return connected ? { using: "Discord", state: "working" } : { using: "Discord", state: "problem", note: "The bot is not signed in to Discord." };
}

/** `built`: the database has its tables. Before that nothing has been chosen. */
export async function siteSources(built: boolean): Promise<SiteSourcesView> {
  const [mlb, splits] = await Promise.all([live("MLB", MLB), live("Baseball Savant", SAVANT)]);
  const { choices } = siteSettings(), { alerts, email } = siteNotices();
  const home = runsSignIn() ? "Your Server" : "Supabase";
  return {
    values: built ? await values() : WAITING,
    projections: built ? await projections() : WAITING,
    players: built ? await players() : { ...WAITING, using: "MLB" },
    scores: scores(mlb), schedule: mlb, injuries: mlb, rookies: mlb, splits,
    hosting: { using: process.env.RENDER ? "Render" : process.env.RAILWAY_ENVIRONMENT_NAME ? "Railway" : "Your Server", state: "working" },
    database: { using: home, state: built ? "working" : "waiting" },
    signIn: { using: home, state: built ? "on" : "waiting" },
    alerts: built ? onOff("Members' Browsers", alerts.on) : WAITING,
    discord: built ? discord() : WAITING,
    email: built ? onOff("Resend", email.on) : WAITING,
    ai: built ? onOff("Claude", siteAi().on) : WAITING,
    updates: { using: "GitHub", state: "on" },
    addresses: { using: "Cloudflare, Google and Bing", state: "on" },
    dailyCount: onOff("Version, leagues and teams", !choices.noDailyCount),
  };
}
