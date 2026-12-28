/** The setup's tools for an AI agent, over the same functions the setup page calls. A refusal comes back in words to act on. */
import { VALUES_KEY_URL, VALUES_OFFER } from "../../../shared/hosted/valuesApi";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { SETUP_STEPS, type SetupStepId } from "../../../shared/hosted/siteSetup";
import { describeOptions } from "../../../shared/hosted/setupDescribe";
import { DraftEngineError } from "../../../server/hosted/core/errors";
import { reportError } from "../../../server/lib/logger";
import { AppError } from "../../../server/middleware/asyncRoute";
import { AccountError } from "../accounts/accounts";
import { siteHealth } from "../health/health";
import { connectDiscord, connectEmail, finishSetup, keepSuggested, nameSite, playerLoad } from "../setup/actions";
import { siteNotices, siteUrl } from "../setup/notices";
import type { SetupHooks } from "../setup/routes";
import { setupSteps } from "../setup/steps";
import { changeValues, loadProjections, loadSheet, ValuesError } from "../values/change";
import { SITE_VERSION } from "../health/version";
import { siteSettings } from "../settings";
import { LEAGUE_ANSWERS, planLeague, startLeague } from "./league";
import { ownerByAgent, ownerStillWaits, siteOwner } from "./owner";

const INSTRUCTIONS = `These tools set up a fantasy baseball league site for the person who owns it. Call setup_status first and after each step: it says what is next and what to ask. Do every step you can without asking. Ask the person for their name and email, what to call the site, and how their league works. Never ask for their password. Everything the site needs is free; ask before anything that costs money.`;

/** What to do for each step still open. Steps 1 and 2 are done once this can be asked. */
const NEXT: Partial<Record<SetupStepId, string>> = {
  database: "Call build_database. It takes up to a minute.",
  signIn: "Ask the person for their name and email, then call create_owner and give them the link it answers, to choose their password.",
  players: "Call load_players, then player_progress about once a minute until it is done. Go on with the other steps meanwhile.",
  values: `Call choose_values. Last season's stats (none) needs nothing. Ask whether they want a FanRanked key, free at ${VALUES_KEY_URL}, or have a spreadsheet of their own.`,
  name: "Ask what to call the site, then call name_site.",
  notices: "Browser alerts are already on. Ask whether they also want Discord (free) or email (needs their own domain). If not, call keep_suggested_notices.",
  league: "Once the players are loaded, ask how their league works and call start_league, with preview first. They can also start it themselves on the site.",
};

const titleOf = (id: SetupStepId) => SETUP_STEPS.find((s) => s.id === id)!.title;

const answer = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] });

/** What the agent or the person can fix comes back as it is worded; anything else is the site's fault and is logged. */
export function refusalOf(e: unknown): string | null {
  if (e instanceof ValuesError) return e.problems ? `${e.message}\n${JSON.stringify(e.problems)}` : e.message;
  if (e instanceof AccountError || e instanceof DraftEngineError || (e instanceof AppError && e.status < 500)) return e.message;
  return null;
}

/** `key`: the one this request came with, which goes on working once it has made the owner's account. */
export function agentServer(hooks: SetupHooks, key: string): McpServer {
  const server = new McpServer({ name: "league-site-setup", version: SITE_VERSION.number }, { instructions: INSTRUCTIONS });

  const tool = <S extends z.ZodRawShape>(name: string, about: { description: string; input?: S; needs?: "database" | "owner"; readOnly?: true }, work: (input: z.infer<z.ZodObject<S>>) => unknown) => {
    const run = async (input: unknown): Promise<CallToolResult> => {
      try {
        if (about.needs && !hooks.isBuilt()) throw new AccountError("Build the database first, with build_database.");
        if (about.needs === "owner") await siteOwner();
        return answer(await work(input as z.infer<z.ZodObject<S>>));
      } catch (e) {
        const refused = refusalOf(e);
        if (refused === null) reportError(e, { msg: `agent tool ${name}` });
        return { ...answer(refused ?? "Something went wrong on the site. Try once more. If it happens again, look in the server's log."), isError: true };
      }
    };
    server.registerTool(name, { description: about.description, inputSchema: z.object(about.input ?? {}).strict() as z.ZodTypeAny, annotations: { readOnlyHint: about.readOnly ?? false, destructiveHint: false } }, run as never);
  };

  tool("setup_status", { description: "Where the setup stands: each step, whether it is done, and what to do next.", readOnly: true }, async () => {
    const steps = await setupSteps(hooks.isBuilt());
    const next = steps.filter((s) => !s.done).map((s) => ({ step: titleOf(s.id), do: NEXT[s.id] }));
    return { site: siteUrl(), steps: steps.map(({ id, done, result }) => ({ step: titleOf(id), done, result })), next: next.length ? next : [{ do: "Every step is done. Call finish_setup, then give the person the site's address." }] };
  });
  tool("build_database", { description: "Creates every table in the site's empty database. Safe to call again." }, async () => {
    try { await hooks.build(); }
    catch (e) { if (e instanceof AccountError) throw e; reportError(e, { msg: "agent build" }); throw new AccountError("The database could not be built. Check that DATABASE_URL is the Session pooler string of an empty Supabase project, with its password in it."); }
    return "The database is built.";
  });
  tool("create_owner", {
    description: "Makes the account of the person who owns the site, with no password, and answers a one-time link where they choose one. Give them the link and do not open it yourself. Call it again for a new link if theirs ran out before they used it.",
    input: { name: z.string().describe("The person's name"), email: z.string().describe("The email they will sign in with") },
    needs: "database",
  }, async (who) => {
    const { email, url, expiresAt } = await ownerByAgent(who, key, hooks.isBuilt);
    return { owner: email, choosePasswordLink: url, linkWorksUntil: expiresAt, tellThem: "Open the link, choose a password, and you are signed in as the site's owner." };
  });
  tool("load_players", { description: "Starts loading every major and minor league player and their stats from MLB's free public feed. It runs by itself for several minutes: follow it with player_progress.", needs: "owner" }, async () => { hooks.loadPlayers(); return playerLoad(); });
  tool("player_progress", { description: "How far the player load has got.", needs: "database", readOnly: true }, playerLoad);
  tool("choose_values", {
    description: `Picks where player values and draft order come from. fanranked needs a free ${VALUES_OFFER.title}. sheet needs csv, the person's own spreadsheet as CSV text. none uses last season's stats.`,
    input: { source: z.enum(["none", "fanranked", "sheet"]), fanrankedKey: z.string().optional().describe("Starts with frv_"), csv: z.string().optional() },
    needs: "owner",
  }, async ({ source, fanrankedKey, csv }) => {
    const chosen = source === "sheet" ? await loadSheet(csv) : await changeValues({ source, ...(fanrankedKey && { apiKey: fanrankedKey }) });
    await keepSuggested("values");
    return chosen;
  });
  tool("load_projections", {
    description: "Optional. Loads next season's projected stats from the person's own spreadsheet as CSV text, for the draft room, player cards and team pages. Hitters and pitchers are separate sheets, one call each. A sheet needs a Player or MLB ID column and the usual stat columns (AB, H, HR ... or IP, ERA, SO ...).",
    input: { csv: z.string() },
    needs: "owner",
  }, ({ csv }) => loadProjections(csv));
  tool("name_site", {
    description: "Sets the site's name, and its color and logo if given.",
    input: { name: z.string(), color: z.string().optional().describe("The buttons' and links' color, like #1c3a5e"), logo: z.string().optional().describe("A PNG, JPEG or WebP under 200 KB as a data: address") },
    needs: "owner",
  }, nameSite);
  tool("notices", { description: "Which ways of telling members things are on, and the address Discord asks for under Redirects.", needs: "owner", readOnly: true }, siteNotices);
  tool("connect_discord", {
    description: "Turns on Discord with the person's own Discord app, from discord.com/developers/applications. The keys are tried first. The answer lists what is left to do on Discord's page and a link that adds the bot to their server. If they would rather not share keys here, they can enter them on the site's setup page.",
    input: { clientId: z.string().describe("Application ID"), clientSecret: z.string(), botToken: z.string() },
    needs: "owner",
  }, connectDiscord);
  tool("connect_email", {
    description: "Turns on email through the person's Resend account, which needs a domain they own. Sends the owner a test email first. They can also enter the key on the site's setup page.",
    input: { apiKey: z.string().describe("Starts with re_"), from: z.string().describe("Like league@theirdomain.com") },
    needs: "owner",
  }, (keys) => connectEmail(keys));
  tool("keep_suggested_notices", { description: "Finishes the notices step with what is on now.", needs: "owner" }, async () => { await keepSuggested("notices"); return siteNotices(); });
  tool("league_options", { description: "Every choice start_league takes, in words. Read it before turning the person's description of their league into answers.", readOnly: true }, () => describeOptions().join("\n"));
  tool("start_league", {
    description: "Starts a league run by the owner. Fill in only what the person said; the rest keeps the league type's standard answer. With preview it makes nothing and answers what the league would be: show them that, then call it without. Each call without preview makes another league.",
    input: { ...LEAGUE_ANSWERS, preview: z.boolean().optional() },
    needs: "owner",
  }, async ({ preview, ...answers }) => {
    if (!preview) return startLeague(answers);
    const { filled, skipped } = planLeague(answers);
    return { preview: true, filled, skipped, rest: "Standard for this league type. Everything can be changed in the league's settings." };
  });
  tool("site_health", { description: "How the site is running: database size, memory, players, stats, backups and jobs that failed.", needs: "database", readOnly: true }, () => siteHealth());
  tool("finish_setup", { description: "Closes the setup and ends your access. Call it last, once the person has chosen their password.", needs: "owner" }, async () => {
    if (await ownerStillWaits()) throw new AccountError("The person has not chosen their password yet. Ask them to open their link first, or call create_owner for a new one.", 409);
    await finishSetup();
    const closed = `The setup is closed. The site is at ${siteUrl()}`;
    return siteSettings().choices.noDailyCount ? closed : `${closed}\nTell the person: once a day the site sends FanRanked its version and its number of leagues and teams, with no names or emails. The switch is in Site Health.`;
  });

  return server;
}
