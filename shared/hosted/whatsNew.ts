/**
 * "What's New" for commissioners: the settings that shipped in
 * the Fantrax Premium parity push, dated, so the league home can show a
 * commissioner the ones they have not seen yet. Each item opens the settings
 * group that holds it. Add new items at the top with a later date; a
 * commissioner who dismissed the card sees it again only for newer items.
 */

import { LEAGUE_STEP_PARAM } from "./pageLinks";

/** League types a commissioner picks at creation (hosted_leagues.league_type). */
export type WhatsNewKind = "dynasty" | "keeper" | "redraft";

/** Settings groups in DynastySettings (the `group` query param). */
export type SettingsAnchor = "draft" | "scoring" | "rosters" | "transactions" | "season" | "offseason" | "history" | "money" | "members" | "messages" | "tools" | "danger";

export interface WhatsNewItem {
  id: string;
  /** YYYY-MM-DD the setting went live. */
  date: string;
  title: string;
  body: string;
  settingsAnchor: SettingsAnchor;
  kinds: WhatsNewKind[];
}

const ALL: WhatsNewKind[] = ["dynasty", "keeper", "redraft"];
const CARRYOVER: WhatsNewKind[] = ["dynasty", "keeper"];

export const WHATS_NEW: WhatsNewItem[] = [
  { id: "hide-lineups", date: "2026-11-06", title: "Hide Rosters Until the Deadline", body: "Keep each team's lineup private until it locks. Rosters stay public, and you still see every lineup.", settingsAnchor: "rosters", kinds: ALL },
  { id: "minors-lock", date: "2026-11-06", title: "Lock Players in Minors Slots", body: "Keep a player in his minors spot until he graduates. He can still be dropped or traded.", settingsAnchor: "rosters", kinds: CARRYOVER },
  { id: "mlb-team-max", date: "2026-11-06", title: "Max Players From One MLB Team", body: "Limit how many players a team can hold from one MLB club. Adds, claims, trades and draft picks past it are refused.", settingsAnchor: "rosters", kinds: ALL },
  { id: "equal-rosters", date: "2026-11-06", title: "Equal Roster Size After the Draft", body: "Every team finishes a startup draft with one player per round, however picks were traded. Turn it on when you schedule the draft.", settingsAnchor: "draft", kinds: ALL },
  { id: "skip-pick", date: "2026-11-06", title: "Skip the Pick When the Clock Expires", body: "A team that misses its clock can be skipped instead of autopicked, and it makes that pick when it comes back. Turn it on when you schedule a startup or rookie draft.", settingsAnchor: "draft", kinds: ALL },
  { id: "reversal-round", date: "2026-11-06", title: "Reversal at Any Round", body: "Third-round reversal now works at any round. Pick the round under Reversal Round when you schedule a snake draft.", settingsAnchor: "draft", kinds: ALL },
  { id: "player-overrides", date: "2026-11-06", title: "Player Status and Position Overrides", body: "Change a player's eligible positions or move him in or out of the pool, for your league only. He shows as an override everywhere.", settingsAnchor: "season", kinds: ALL },
  { id: "override-champion", date: "2026-11-06", title: "Override the League Champion", body: "Set the champion and top three of a finished season after a dispute or a bad import. It shows as your decision, and you can undo it.", settingsAnchor: "season", kinds: ALL },
  { id: "standings-adjustments", date: "2026-11-06", title: "Standings and Score Adjustments", body: "Add or remove a team's wins or points, or move one final score, with a reason every manager sees. Undo it any time.", settingsAnchor: "season", kinds: ALL },
  { id: "salary-converter", date: "2026-11-06", title: "Salary Converter", body: "Raise or cut salaries by a dollar amount or a percent, for every team or one team. Preview the change on the Cap Sheet, then apply it.", settingsAnchor: "money", kinds: CARRYOVER },
  { id: "matchup-tiebreakers", date: "2026-11-06", title: "Matchup and Playoff Tie-Breakers", body: "Decide a tied matchup or playoff game by seed, head-to-head results, points scored or another rule, in the order you pick.", settingsAnchor: "season", kinds: ALL },
  { id: "count-zero-zero", date: "2026-11-06", title: "Count 0-0 Results", body: "Choose whether a 0-0 category or matchup counts as a tie or stays out of the record.", settingsAnchor: "scoring", kinds: ALL },
  { id: "min-game-points", date: "2026-11-06", title: "Minimum Fantasy Points per Game", body: "Points leagues can put a floor under one player's single game, so a bad start can only cost so much.", settingsAnchor: "scoring", kinds: ALL },
  { id: "games-minimum", date: "2026-11-06", title: "Games Minimum", body: "Ask a team's hitters for a set number of games in each matchup or season before its hitting rate categories count, beside the Innings Minimum.", settingsAnchor: "rosters", kinds: ALL },
  { id: "separate-add-limits", date: "2026-11-06", title: "Separate Free Agent and Waiver Limits", body: "Set weekly and season limits for free agent adds and waiver claims on their own, beside the combined limit.", settingsAnchor: "transactions", kinds: ALL },
  { id: "prevent-waiver-churn", date: "2026-11-06", title: "Prevent Waiver Churning", body: "A player a team picks up and drops in the same scoring period skips waivers, so any team can claim him at once.", settingsAnchor: "transactions", kinds: ALL },
  { id: "force-claim-with-drop", date: "2026-11-06", title: "Force a Claim for Each Drop", body: "Require every drop to come with an add or a claim, so nobody cuts a player on his own.", settingsAnchor: "transactions", kinds: ALL },
  { id: "force-drop-with-claim", date: "2026-11-06", title: "Force a Drop with Each Claim", body: "Require every add or claim to name a player to drop, even when the roster has an open spot.", settingsAnchor: "transactions", kinds: ALL },
  { id: "block-minor-claims", date: "2026-11-06", title: "Block Claims on Minor Leaguers", body: "Refuse adds and claims on players who are in the minor leagues right now.", settingsAnchor: "transactions", kinds: ALL },
  { id: "block-injured-claims", date: "2026-11-06", title: "Block Claims on Injured Players", body: "Refuse adds and claims on injured players, or only on players on the MLB injured list.", settingsAnchor: "transactions", kinds: ALL },
  { id: "pending-high-bids", date: "2026-11-06", title: "Show Pending High Bids", body: "In a FAAB league, show every manager the highest pending bid on a player and the team that made it.", settingsAnchor: "transactions", kinds: ALL },
  { id: "pending-claims-visible-to", date: "2026-11-06", title: "Pending Claims Visible To", body: "Choose who sees pending claims before the run: the team alone, the commissioner too, or every manager.", settingsAnchor: "transactions", kinds: ALL },
  { id: "opponents-per-period", date: "2026-11-06", title: "Opponents per Scoring Period", body: "Play several teams in one scoring period. One set of stats is scored against each opponent, and each game is its own win, loss or tie.", settingsAnchor: "season", kinds: ALL },
  { id: "scoring-periods", date: "2026-09-26", title: "Custom Scoring Periods", body: "Score by the day, the week, or periods you draw yourself, and give playoff rounds more than one week.", settingsAnchor: "season", kinds: ALL },
  { id: "median-game", date: "2026-09-26", title: "League Median Game", body: "Each team also plays the league median every week, so a big score counts as a second win.", settingsAnchor: "scoring", kinds: ALL },
  { id: "bench-points", date: "2026-09-26", title: "Optimal Lineup and Bench Points", body: "Points leagues now show what each team's best lineup would have scored and how many points sat on the bench.", settingsAnchor: "scoring", kinds: ALL },
  { id: "exclude-games", date: "2026-09-26", title: "Excluded Games and Dates", body: "Leave out stats from chosen games or dates, such as the All-Star break or an overseas series.", settingsAnchor: "scoring", kinds: ALL },
  { id: "stat-caps", date: "2026-09-26", title: "Stat Caps by Position", body: "Set a games cap for each roster slot, so stats past the cap at that position stop counting.", settingsAnchor: "rosters", kinds: ALL },
  { id: "retro-moves", date: "2026-09-26", title: "Retroactive Moves", body: "Put a roster move on a past date and the finished weeks score again from that day.", settingsAnchor: "rosters", kinds: ALL },
  { id: "multi-team", date: "2026-09-26", title: "Multi-Team Managers", body: "Let one member run two or more teams in the league, each with its own lineup and moves.", settingsAnchor: "members", kinds: ALL },
  { id: "claim-groups", date: "2026-09-26", title: "Waiver Claim Groups", body: "Managers can group waiver claims and set how many adds the group may win.", settingsAnchor: "transactions", kinds: ALL },
  { id: "reserve-draft", date: "2026-09-26", title: "MiLB Draft", body: "Run a separate MiLB draft for minor leaguers after the startup draft ends. Schedule it from the draft card on the League tab.", settingsAnchor: "offseason", kinds: CARRYOVER },
  { id: "sealed-bid", date: "2026-09-26", title: "Sealed-Bid Auction Draft", body: "Teams bid on each player in secret and the highest bid wins when the timer ends. Choose it when you schedule an auction draft.", settingsAnchor: "offseason", kinds: ALL },
  { id: "custom-slots", date: "2026-09-26", title: "Custom Slots and Roster Columns", body: "Build your own roster slots from any mix of positions and choose which stat columns rosters show.", settingsAnchor: "rosters", kinds: ALL },
  { id: "toilet-bowl", date: "2026-09-26", title: "Toilet Bowl and Final Placements", body: "Teams that miss the playoffs can play a toilet bowl, and every team finishes with a place from first to last.", settingsAnchor: "season", kinds: ALL },
  { id: "dues-prizes", date: "2026-09-26", title: "Dues and Prizes", body: "Track who has paid, set the payouts, and show the prizes on the league page.", settingsAnchor: "money", kinds: ALL },
  { id: "injury-notes", date: "2026-09-26", title: "Injury Types and Player Notes", body: "Add your own statuses such as Suspended or Paternity, choose which ones can sit in an IL spot, and keep notes on any player.", settingsAnchor: "rosters", kinds: ALL },
  { id: "backups", date: "2026-09-26", title: "Nightly Backups", body: "The league is saved every night, and you can restore any of the last 30 nightly backups.", settingsAnchor: "tools", kinds: ALL },
];

/** Items that depend on a server feature being switched on. */
export const GATED_ITEMS = { backups: "backups" } as const;

/** Map the stored league type to a kind; anything unknown reads as dynasty, the default. */
export function whatsNewKindOf(leagueType: string | null | undefined): WhatsNewKind {
  return leagueType === "keeper" || leagueType === "redraft" ? leagueType : "dynasty";
}

/** The query string that opens a settings group on the league page, scrolled to one of its sections when given
 *  (SettingsLayout reads `section` as it mounts). */
export function settingsHref(anchor: SettingsAnchor, section?: string): string {
  return `?tab=settings&settings=league&group=${anchor}${section ? `&section=${section}` : ""}`;
}

/** Where a commissioner imports the league's past seasons: History Tools, Import Past Seasons (DynastySettings). The
 *  League History screens link here when there is no history yet. The section moved from Offseason to
 *  History Tools on Oct 14 2026; an old link still lands on it (linkedGroup in SettingsGroups.tsx).
 */
export const IMPORT_PAST_SEASONS_HREF = settingsHref("history", "history");

/** The What Came Over From Fantrax card's Run the Fantrax Helper step, where the Helper runs in place.
 *  The Setup Checklist's Helper row and the app's checklist link open it.
 */
export const FANTRAX_HELPER_STEP = "fantrax-helper";
export const FANTRAX_HELPER_STEP_HREF = `?tab=league&${LEAGUE_STEP_PARAM}=${FANTRAX_HELPER_STEP}`;

/** Where a commissioner starts and watches the Team Log: History Tools, Team Log. League History's Trades view links
 *  here from its status line.
 */
export const TEAM_LOG_HREF = settingsHref("history", "teamLog");

/** Where a commissioner answers the traded picks the imported drafts left as a guess: History Tools, Picks Need a
 *  Look. League History's Trades view links here.
 */
export const PICK_FIXES_HREF = settingsHref("history", "pickFixes");

/** The newest item date, which is what a dismissal records. */
export function latestWhatsNewDate(items: WhatsNewItem[] = WHATS_NEW): string | null {
  return items.reduce<string | null>((m, i) => (m === null || i.date > m ? i.date : m), null);
}

/**
 * Items to show: those for this league type, dated after the last dismissal and
 * after the league was made (nothing is new to a league made since),
 * with backups hidden until the server says they are on.
 */
export function whatsNewFor(opts: { leagueType: string | null | undefined; dismissedAt?: string | null; /** The day the league was made. */ createdAt?: string | null; backupsOn?: boolean; items?: WhatsNewItem[] }): WhatsNewItem[] {
  const kind = whatsNewKindOf(opts.leagueType);
  const since = [opts.dismissedAt, opts.createdAt?.slice(0, 10)].filter((d): d is string => !!d).sort().at(-1) ?? null;
  return (opts.items ?? WHATS_NEW).filter((i) =>
    i.kinds.includes(kind)
    && (since === null || i.date > since)
    && (i.id !== GATED_ITEMS.backups || opts.backupsOn === true));
}
