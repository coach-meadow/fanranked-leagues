/** A league site that holds many leagues: every league for its owner, and who may start one (league-site/server/hosts). */

/** Who may start a league here: every member, or only the people the owner invited to. The owner always may. */
export type WhoStarts = "members" | "invited";

export interface SiteLeague {
  id: string;
  /** What its address carries: its number, or its id. */
  key: string;
  name: string;
  /** dynasty, keeper or redraft; a side game's own kind. */
  type: string;
  season: number;
  state: string;
  commissioner: { name: string; email: string; /** The owner asking runs it themselves. */ you: boolean };
  /** Teams with a manager, of all its teams. */
  teams: { filled: number; total: number };
  createdAt: string;
}

export interface SiteHosting {
  whoStarts: WhoStarts;
  /** The link that lets whoever has it make an account and start leagues, or null while there is none. */
  link: string | null;
  /** The people who came by the link. */
  hosts: { id: string; name: string; email: string }[];
}

export const MAY_NOT_START = "Only people this site's owner has invited can start a league here. Ask them for a link.";

const STATES: Record<string, string> = { setup: "Setting Up", predraft: "Before the Draft", drafting: "Drafting", in_season: "In Season", offseason: "Offseason" };
const words = (key: string) => key.split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
export const leagueStateLabel = (state: string): string => STATES[state] ?? words(state);
export const leagueTypeLabel = (type: string): string => words(type);
