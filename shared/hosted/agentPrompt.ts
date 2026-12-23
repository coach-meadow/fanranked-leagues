/** What a host pastes into an AI agent. The guide it follows is SETUP-WITH-AI.md. */

/** For a site that is already up: `key` is from POST /api/setup/agent, or the one-time code while the site has no owner. */
export const finishPrompt = (site: { address: string; key: string }): string => `Finish setting up my fantasy baseball league site at ${site.address}.

Its setup tools are an MCP server at ${site.address}/mcp. Send this header with every call:
Authorization: Bearer ${site.key}

Start with the setup_status tool and follow what it says. Ask me for anything you need, and ask before anything that costs money. When you are done, send me the link to my site.`;

/** For a host with nothing yet: the parts they picked (shared/hosted/setupOptions.ts), by title. `guide` is the guide's address. */
export const startPrompt = (p: { guide: string; server: string; database: string; address: string; name: string }): string => `Set up a fantasy baseball league site for me.

Follow the guide: ${p.guide}

Server: ${p.server}
Database and sign-in: ${p.database}
Web address: ${p.address}
Site name: ${p.name}

Open each sign-in page for me when you need it. Ask before anything that costs money. When the site is up, connect to its setup tools and finish every step, then send me the link to choose my password.`;
