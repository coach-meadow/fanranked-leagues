/**
 * What a host can pick for each part of their site, free and paid, in the words the setup shows. Nothing here is needed
 * to run a league but the free column. Read by the setup page (league-site/client/setup) and the start page
 * (shared/hosted/startPage.ts), so a price is changed here and nowhere else.
 */
import { VALUES_OFFER } from "./valuesApi";

export interface SetupOption {
  id: string;
  title: string;
  detail: string;
  /** As shown: "Free", "$7 a month". */
  price: string;
  /** Dollars a month, for the total; null when it is not a monthly price. */
  monthly: number | null;
  paid: boolean;
  /** Where it is bought or set up. */
  url?: string;
}

const free = (id: string, title: string, detail: string, url?: string): SetupOption => ({ id, title, detail, price: "Free", monthly: 0, paid: false, url });
const paid = (id: string, title: string, detail: string, price: string, monthly: number | null, url?: string): SetupOption => ({ id, title, detail, price, monthly, paid: true, url });

/** Prices as read from search results on December 22, 2026. Check each on its own page before the project goes public. */
export const SETUP_OPTIONS = {
  server: [
    free("render-free", "Render Free", "Sleeps after 15 quiet minutes, then takes about a minute to wake", "https://render.com/docs/free"),
    paid("render-starter", "Render Starter", "Never sleeps", "$7 a month", 7, "https://render.com/pricing"),
    paid("railway", "Railway Hobby", "Never sleeps. Extra use past $5 is billed", "From $5 a month", 5, "https://railway.com/pricing"),
  ],
  database: [
    free("supabase-free", "Supabase Free", "500 MB. You download the backups", "https://supabase.com/pricing"),
    paid("supabase-pro", "Supabase Pro", "8 GB, with daily backups kept for you", "$25 a month", 25, "https://supabase.com/pricing"),
  ],
  address: [
    free("address-free", "A Render or Railway Address", "Comes with the server"),
    paid("domain", "Your Own Domain", "Bought at cost through Cloudflare", "Yearly fee", null, "https://www.cloudflare.com/products/registrar/"),
  ],
  resets: [
    free("reset-link", "Invite Link and Password", "You make a reset link when someone forgets"),
    paid("reset-email", "Password Resets by Email", "Members reset their own. Turns on with Email, under Choose Member Notices", "Free with a domain", null),
  ],
  players: [free("mlb", "MLB's Public Feed", "Major and minor league players and stats, updated every day, plus college and high school players")],
  values: [
    free("fanranked", VALUES_OFFER.title, VALUES_OFFER.detail),
    free("sheet", "Your Spreadsheet", "Upload your own values"),
    free("none", "Last Season's Stats", "Nothing to connect"),
  ],
  notices: [
    free("alerts", "Browser Alerts", "Each member turns them on"),
    free("discord", "Discord", "Posts to your server", "https://discord.com/developers/applications"),
    paid("email", "Email", "Through Resend. Free to 3,000 a month, needs your own domain", "Free, then $20 a month", null, "https://resend.com/pricing"),
  ],
  league: [
    free("form", "League Setup Form", "Pick a format and change what you like"),
    paid("describe", "Describe Your League", "Write it in your own words and AI fills in the form. Uses your own Claude key", "Pay per use", null, "https://platform.claude.com/settings/keys"),
  ],
} as const satisfies Record<string, readonly SetupOption[]>;

/** What a site on the host's own server has in place of `server`, `database` and `address`. */
export const OWN_SERVER: readonly SetupOption[] = [
  free("own-server", "Your Own Server", "The site, its database and its sign-in"),
  { ...SETUP_OPTIONS.address[1], id: "own-domain", detail: "So your members can reach it. Set SITE_DOMAIN in .env" },
];

/** "$0 a month", "$32 a month, plus the domain each year". */
export function costLine(picked: readonly SetupOption[]): string {
  const month = picked.reduce((sum, o) => sum + (o.monthly ?? 0), 0);
  return `$${month} a month${picked.some((o) => o.id === "domain") ? ", plus the domain each year" : ""}`;
}
