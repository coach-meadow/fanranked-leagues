/**
 * The names a league page's links use, on their own: every league page reads them, and the files they came from
 * (settingsSteps.ts, whatsNew.ts) bring the settings catalog and the whole What's New list along.
 */

/**
 * Commissioner Tools: the commissioner's page above the steps, not numbered, listing
 * every tool with an Open that goes to it (shared/hosted/commishHub.ts). It is a page of League Settings, not a step:
 * Settings still opens on Basics, the steps keep their numbers, and no section sits on it, so the settings catalog's
 * groups (the phone app's) never move. A link reaches it with `group=commish`.
 */
export const SETTINGS_HUB = { key: "commish", label: "Commissioner Tools", terms: ["commissioner tools", "commish", "commish tools", "commissioner hub", "all tools", "every tool"] } as const;
export type SettingsHubKey = typeof SETTINGS_HUB.key;

/** A League tab link may name one step of a card there to bring into view (`?tab=league&step=...`): the page opens the
 *  card if it is folded and scrolls to the step (ImportReview.tsx), then takes the name off the link. */
export const LEAGUE_STEP_PARAM = "step";
