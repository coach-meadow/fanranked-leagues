/**
 * Who may host which league format (WP2, Oct 3 2026). One rule for the server
 * (server/hosted/hostingGate.ts) and the client (useCanHost in client/src/hooks/use-can-host.ts):
 * the Playoff Draft is open to every signed-in user; every full-season format
 * is admin-only until FULL_SEASON_HOSTING_OPEN flips. Pure; no I/O.
 */
import { isLeagueTypeChoice, type LeagueTypeChoice } from "./setup";

// The launch switch lives in leagueLinks.ts so the pages outside the leagues can read it without this file's imports.
import { FULL_SEASON_HOSTING_OPEN } from "./leagueLinks";
export { FULL_SEASON_HOSTING_OPEN };

/** Every hosted kind the create route accepts. */
export const HOSTED_KINDS = ["dynasty", "long_ball", "one_and_done", "october_box", "playoff_draft"] as const;
export type HostedKind = (typeof HOSTED_KINDS)[number];

/** Formats open to everyone regardless of the flag. */
const ALWAYS_OPEN_KINDS: ReadonlySet<string> = new Set(["playoff_draft"]);

/** The /leagues landing's line on joining and hosting (L-C1, Oct 12 2026): it follows the hosting rule above. */
export const HOSTING_SUMMARY = FULL_SEASON_HOSTING_OPEN
  ? "Every format is free to join and free to host."
  : "Every format is free to join. The Playoff Draft is free to host now; the rest open in 2027.";

/** The season full-season hosting opens for. */
export const HOSTING_SEASON = 2027;

/**
 * The price and sign-up words the crawler pages and the landing quote, as the hosting rule
 * stands: every line is true while full-season hosting is closed and changes by itself when FULL_SEASON_HOSTING_OPEN
 * flips, so no page hard-codes "free to host" or an opening date. `open` is the flag; tests pass both values.
 */
export function hostingCopy(open: boolean) {
  return {
    /** One sentence: what a full-season league costs and whether a commissioner can start one today. */
    price: open
      ? "Every full-season league is free to host and free to play, with no paid tier for the league."
      : `Full-season hosting opens to every commissioner for the ${HOSTING_SEASON} season, free to host and free to play. Until then, anyone can join a public league or open a sample league.`,
    /** The note in FanRanked's cell on the comparison table's Free to Host row. */
    cell: open
      ? "Every format is free to host and play: dynasty, keeper, redraft, guillotine, best ball and the special formats"
      : `Full-season hosting opens for the ${HOSTING_SEASON} season, free to host and play; joining a public league is free now`,
    /** A price cell in a table of league hosts. */
    short: open ? "Free for full-season leagues" : `Free; full-season hosting opens for ${HOSTING_SEASON}`,
    /** The clause after "FanRanked is" (or "are") in comparison copy. */
    freeToHost: open ? "free to host and free to play" : `free to host and free to play once full-season hosting opens for the ${HOSTING_SEASON} season`,
    /** Added after an import or setup claim: nothing once hosting is open. */
    onceOpen: open ? "" : " once hosting opens",
    /** A how-to that starts "Start a league ...", led by when it can be done while hosting is closed. */
    whenOpen: (steps: string): string => (open ? steps : `Once full-season hosting opens for the ${HOSTING_SEASON} season, ${steps.charAt(0).toLowerCase()}${steps.slice(1)}`),
    /** The FAQ answer to "when can I start a league?". */
    whenToStart: open
      ? "Today. Sign in with a Google or email account, pick a league type and the setup wizard walks through every setting with a standard default."
      : `Full-season hosting opens for the ${HOSTING_SEASON} season. Sign up for early access below for one email when it opens. Today you can join a public league, open a sample league, or host a Playoff Draft during the MLB postseason.`,
  };
}
export const HOSTING_COPY = hostingCopy(FULL_SEASON_HOSTING_OPEN);

export const HOSTING_CLOSED_MESSAGE ="League hosting for that format opens in 2027. Start a Playoff Draft instead.";

/** A non-admin may create this many hosted leagues per rolling 24 hours. */
export const CREATE_CAP_PER_DAY = 5;
export const CREATE_CAP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CREATE_CAP_MESSAGE = `You have created ${CREATE_CAP_PER_DAY} leagues today. Try again tomorrow.`;

/** May this viewer host a full-season league (every kind but the always-open ones)? Admins always; everyone once
 *  FULL_SEASON_HOSTING_OPEN flips. */
export const fullSeasonHostingOpen = (admin: boolean): boolean => admin || FULL_SEASON_HOSTING_OPEN;

export function hostingOpenForKind(kind: string, admin: boolean): { open: boolean; reason?: string } {
  if (fullSeasonHostingOpen(admin) || ALWAYS_OPEN_KINDS.has(kind)) return { open: true };
  return { open: false, reason: HOSTING_CLOSED_MESSAGE };
}

/** The kinds this caller may create today, in HOSTED_KINDS order. */
export function openHostedKinds(admin: boolean): HostedKind[] {
  return HOSTED_KINDS.filter((k) => hostingOpenForKind(k, admin).open);
}

/** The create form's URL for one hosted kind. */
export const createPathFor = (kind: string) => `/leagues/new?kind=${kind}`;

/**
 * The fun formats the October create form (client OctoberCreate.tsx via octoberFormats.ts) can build. Only these and
 * the setup wizard's league types (startsInWizard) have a create form; One and Done and October Box are pools people
 * join, never start.
 */
export const CREATE_FORM_KINDS = ["playoff_draft", "long_ball"] as const;
export type CreateFormKind = (typeof CREATE_FORM_KINDS)[number];
export const isCreateFormKind = (k: string | null | undefined): k is CreateFormKind => (CREATE_FORM_KINDS as readonly string[]).includes(k ?? "");

/** A league type the setup wizard creates (dynasty, keeper, redraft, guillotine, best ball, contract): /leagues/new?kind=<type> opens it on that type. */
export const startsInWizard = (k: string | null | undefined): k is LeagueTypeChoice => isLeagueTypeChoice(k);

/**
 * The hosted kind a format is created as, for the hosting rule (hostingOpenForKind, the server's openKinds): the
 * wizard's league types are all dynasty-kind leagues; a fun format is its own kind.
 */
export const hostedKindFor = (format: string): string => (startsInWizard(format) ? "dynasty" : format);

/** Has this format a create form (the wizard or the October form)? */
const hasCreateForm = (kind: string): boolean => isCreateFormKind(kind) || startsInWizard(kind);

/**
 * Whether a "Start" link may point at this format's create form (the landing's cards, a rules page, the crawler HTML):
 * the format has one and the viewer may host it. `open` is the viewer's hosting answer for hostedKindFor(kind).
 */
export const canStartFromRules = (kind: string, open: boolean): boolean => open && hasCreateForm(kind);

/** Where a pool format's line sends people: the leagues with open seats. */
export const OPEN_POOLS_HREF = "/leagues/market";

/**
 * The "start a league" line under a format (L-C1, Oct 12 2026; ACQ-1, Nov 1 2026), for the landing, the rules page and
 * the crawler HTML alike: a format the viewer can start gets "Start one"; a pool format (no create form) points at the
 * open pools; a closed format says when it opens and points at the Playoff Draft. `name` is the format's display name;
 * `open` is the viewer's hosting answer for hostedKindFor(kind).
 */
export function hostingCtaFor(kind: string, name: string, open: boolean): { lead: string; linkLabel: string; href: string } {
  if (!hasCreateForm(kind)) return { lead: "Free to join.", linkLabel: "Find an open pool", href: OPEN_POOLS_HREF };
  return open
    ? { lead: "Free to join and free to host.", linkLabel: "Start one", href: createPathFor(kind) }
    : { lead: `Free to join. Hosting ${name} opens in 2027.`, linkLabel: "Start a Playoff Draft", href: createPathFor("playoff_draft") };
}
