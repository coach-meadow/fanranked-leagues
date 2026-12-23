import { siteName, onNameChange } from "../league-site/identity";
/**
 * Every kind of email FanRanked sends, in one list.
 *
 * Each `sendEmail` call names its category (server/email/resend.ts makes it a required field, so a new sender cannot
 * forget one). A category with `optional: true` is one a person can turn off: sendEmail skips an address that turned
 * it off, its footer link and List-Unsubscribe headers turn off that category only (server/email/unsubscribe.ts), and
 * it shows as a switch on the email settings page and in My HQ. The other categories always go: account email and
 * replies to something the person asked for, league invites someone sent them, and alerts to FanRanked staff.
 *
 * The global suppression list (email_unsubscribes, "Unsubscribe from all FanRanked email") still applies wherever it
 * applied before; this list sits beside it.
 *
 * Per-league choices (draft emails, recaps, pick reminders in a league's Settings tab, server/hosted/fun/notifyPrefs.ts)
 * are unchanged: League Notifications is the one switch over every league's email, and each league's own switches
 * still decide within it.
 */

export interface EmailCategoryInfo {
  key: string;
  /** Title Case, as the switch and the footer link name it. */
  label: string;
  /** One sentence-case line under the switch. */
  description: string;
  /** True: the person can turn it off. */
  optional: boolean;
}

export let EMAIL_CATEGORIES = [
  {
    key: "league",
    label: "League Notifications",
    description: "Draft times, lineup and pick reminders, recaps, trades, waivers and keeper deadlines from your leagues.",
    optional: true,
  },
  {
    key: "grand_prize",
    label: `${siteName()} Open Weekly Rank`,
    description: `Where you stand in the ${siteName()} Open, every Monday.`,
    optional: true,
  },
  {
    key: "news",
    label: `${siteName()} News`,
    description: `The weekly newsletter, dynasty commentary and ${siteName()} announcements.`,
    optional: true,
  },
  {
    key: "getting_started",
    label: "Getting Started",
    description: `A few emails in your first week on ${siteName()}: a welcome and tips on where to start.`,
    optional: true,
  },
  {
    key: "offers",
    label: "Offers and Reminders",
    description: `Discount codes and reminders about ${siteName()} Pro.`,
    optional: true,
  },
  {
    key: "account",
    label: "Account and Requests",
    description: "Sign-in, confirmations and replies to something you asked for.",
    optional: false,
  },
  {
    key: "league_invites",
    label: "League Invites",
    description: "An invite to join a league, and a note when someone claims a team in yours.",
    optional: false,
  },
  {
    key: "internal",
    label: "Internal Alerts",
    description: "Alerts and test sends that go to staff.",
    optional: false,
  },
] as const satisfies readonly EmailCategoryInfo[]; onNameChange(() => { EMAIL_CATEGORIES = [
  {
    key: "league",
    label: "League Notifications",
    description: "Draft times, lineup and pick reminders, recaps, trades, waivers and keeper deadlines from your leagues.",
    optional: true,
  },
  {
    key: "grand_prize",
    label: `${siteName()} Open Weekly Rank`,
    description: `Where you stand in the ${siteName()} Open, every Monday.`,
    optional: true,
  },
  {
    key: "news",
    label: `${siteName()} News`,
    description: `The weekly newsletter, dynasty commentary and ${siteName()} announcements.`,
    optional: true,
  },
  {
    key: "getting_started",
    label: "Getting Started",
    description: `A few emails in your first week on ${siteName()}: a welcome and tips on where to start.`,
    optional: true,
  },
  {
    key: "offers",
    label: "Offers and Reminders",
    description: `Discount codes and reminders about ${siteName()} Pro.`,
    optional: true,
  },
  {
    key: "account",
    label: "Account and Requests",
    description: "Sign-in, confirmations and replies to something you asked for.",
    optional: false,
  },
  {
    key: "league_invites",
    label: "League Invites",
    description: "An invite to join a league, and a note when someone claims a team in yours.",
    optional: false,
  },
  {
    key: "internal",
    label: "Internal Alerts",
    description: "Alerts and test sends that go to staff.",
    optional: false,
  },
] as const satisfies readonly EmailCategoryInfo[]; });

export type EmailCategory = (typeof EMAIL_CATEGORIES)[number]["key"];
/** The categories a person can turn off. */
export type OptionalEmailCategory = Extract<(typeof EMAIL_CATEGORIES)[number], { optional: true }>["key"];

let BY_KEY: ReadonlyMap<string, EmailCategoryInfo> = new Map(EMAIL_CATEGORIES.map((c) => [c.key, c])); onNameChange(() => { BY_KEY = new Map(EMAIL_CATEGORIES.map((c) => [c.key, c])); });

/** The registry entry for a key, or null for anything else. */
export function emailCategory(key: unknown): EmailCategoryInfo | null {
  return BY_KEY.get(String(key ?? "")) ?? null;
}

/** True for a category a person can turn off. */
export function isOptionalCategory(key: unknown): key is OptionalEmailCategory {
  return emailCategory(key)?.optional === true;
}

/** The categories a person can turn off, in display order. */
export let OPTIONAL_EMAIL_CATEGORIES: readonly EmailCategoryInfo[] = EMAIL_CATEGORIES.filter((c) => c.optional); onNameChange(() => { OPTIONAL_EMAIL_CATEGORIES = EMAIL_CATEGORIES.filter((c) => c.optional); });

/** The footer link's words for a category email. */
export function categoryUnsubscribeLabel(category: OptionalEmailCategory): string {
  return `Unsubscribe from ${emailCategory(category)!.label}`;
}

/** One switch on the settings page: the category and whether its email is on. */
export interface EmailCategorySetting { key: OptionalEmailCategory; label: string; description: string; on: boolean }

/** What the email settings page and the My HQ Email card show for one address. */
export interface EmailPreferencesView {
  email: string;
  /** Every optional category, on unless the address turned it off. */
  categories: EmailCategorySetting[];
  /** On the global suppression list ("Unsubscribe from all FanRanked email"). */
  unsubscribedFromAll: boolean;
  /** The settings table exists (migration 0114). False: the switches cannot be changed yet. */
  available: boolean;
}

/** The settings view for one address, from the categories it turned off. Pure. */
export function emailPreferencesView(email: string, off: ReadonlySet<string>, unsubscribedFromAll: boolean, available = true): EmailPreferencesView {
  return {
    email,
    categories: OPTIONAL_EMAIL_CATEGORIES.map((c) => ({ key: c.key as OptionalEmailCategory, label: c.label, description: c.description, on: !off.has(c.key) })),
    unsubscribedFromAll,
    available,
  };
}

/** The labels of the categories an address turned off, in display order (the admin user detail line). Pure. */
export function offCategoryLabels(off: ReadonlySet<string>): string[] {
  return OPTIONAL_EMAIL_CATEGORIES.filter((c) => off.has(c.key)).map((c) => c.label);
}
