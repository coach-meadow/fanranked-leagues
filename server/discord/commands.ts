/**
 * Slash command definitions (integration phase 2b, Sep 22 2026) and their
 * registration. Global commands, usable in a server the app is in and, for a
 * member who installed the app on their account, anywhere. Registration is
 * idempotent (PUT replaces the set) and runs once at boot when the
 * definitions' hash changes, so a deploy never spams Discord.
 */
import crypto from "crypto";
import { discordRequest, discordConfig } from "./api";

const STRING = 3, INTEGER = 4;
/** integration_types: 0 = guild install, 1 = user install. contexts: 0 = guild, 1 = bot DM, 2 = private channel. */
const EVERYWHERE = { integration_types: [0, 1], contexts: [0, 1, 2] };
/** For a manager who runs several teams in one league: which one the command is for. */
const TEAM = { name: "team", description: "Which of your teams, if you run more than one here", type: STRING, required: false };
const GUILD_ONLY = { integration_types: [0], contexts: [0] };

export const COMMANDS = [
  { name: "lineup", description: "Your lineup for today (or a date) with lock times and anything to fix", options: [{ name: "date", description: "YYYY-MM-DD, default today", type: STRING, required: false }, TEAM], ...EVERYWHERE },
  { name: "standings", description: "Current standings for your league", ...EVERYWHERE },
  { name: "matchup", description: "This week's matchup and score", options: [TEAM], ...EVERYWHERE },
  { name: "roster", description: "A team's roster", options: [{ name: "team", description: "Team name, default yours", type: STRING, required: false }], ...EVERYWHERE },
  { name: "trades", description: "Open trades that involve you, with Accept and Decline", options: [TEAM], ...EVERYWHERE },
  { name: "player", description: "A player's value, trend and who owns him in your league", options: [{ name: "name", description: "Player name", type: STRING, required: true }], ...EVERYWHERE },
  { name: "trade", description: "Offer a trade: pick a partner, then players from both rosters, then send", options: [TEAM], ...EVERYWHERE },
  { name: "block", description: "Your trade block: pick players off your roster to shop, say what you want back", options: [TEAM], ...EVERYWHERE },
  { name: "draft", description: "Your league's draft: who is on the clock, the next picks, your next slot", ...EVERYWHERE },
  { name: "pick", description: "Make your pick in a slow draft (you confirm before it counts)", options: [{ name: "name", description: "Player name", type: STRING, required: true }, TEAM], ...EVERYWHERE },
  { name: "claim", description: "Claim a free agent: pick who to drop, set a FAAB bid, submit (same rules as the site)", options: [{ name: "name", description: "Player name", type: STRING, required: true }, TEAM], ...EVERYWHERE },
  { name: "commish", description: "Commissioner: trades waiting on you, the draft clock, open a seat, pin a note", options: [
    { name: "trades", description: "Trades waiting on you, with Approve and Veto", type: 1 },
    { name: "draft", description: "The draft with Pause, Resume and Undo last pick", type: 1 },
    { name: "open", description: "Open a seat: hand a team back to the league", type: 1 },
    { name: "note", description: "Pin or clear the note every manager sees on the League tab", type: 1 },
  ], ...EVERYWHERE },
  { name: "league", description: "Commissioner: this server's league", options: [
    { name: "status", description: "Which league this server is connected to and what posts here", type: 1 },
  ], ...GUILD_ONLY },
] as const;

export function commandsHash(): string { return crypto.createHash("sha1").update(JSON.stringify(COMMANDS)).digest("hex").slice(0, 12); }

/** A command as Discord stores it: the parts an Entry Point command is carried along with. */
interface StoredCommand { id: string; type?: number; name: string; description?: string; handler?: number; integration_types?: number[]; contexts?: number[] }

let registered: string | null = null;
/** PUT the global command set once per process per app and definition change. Returns what Discord stored. */
export async function registerCommands(opts: { force?: boolean } = {}): Promise<{ registered: boolean; count: number }> {
  const cfg = discordConfig();
  if (!cfg) return { registered: false, count: 0 };
  const now = `${cfg.clientId}:${commandsHash()}`;
  if (registered === now && !opts.force) return { registered: false, count: COMMANDS.length };
  // Discord made an Entry Point command (type 4) for the Activity when it was enabled. A bulk PUT that
  // leaves it out is rejected outright, so carry every existing Entry Point command along unchanged.
  const existing = await discordRequest<StoredCommand[]>("GET", `/applications/${cfg.clientId}/commands`).catch((): StoredCommand[] => []);
  const entryPoints = existing.filter((c) => c.type === 4).map((c) => ({ id: c.id, type: 4, name: c.name, description: c.description, handler: c.handler, integration_types: c.integration_types, contexts: c.contexts }));
  const stored = await discordRequest<StoredCommand[]>("PUT", `/applications/${cfg.clientId}/commands`, { body: [...COMMANDS, ...entryPoints] });
  registered = now;
  return { registered: true, count: stored.length };
}
