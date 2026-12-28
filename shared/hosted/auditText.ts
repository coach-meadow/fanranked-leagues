/**One home for every sentence:
 *
 * - `auditFeedText`: the rows the league's activity feed shows too (server/hosted/fun/commish.ts activityFeed), as
 *   before. Only these actions reach the feed.
 * - `auditLogText`: the commissioner log, which reads
 *   every row: the feed's sentence where there is one, else a log-only sentence naming the team, player and amount the
 *   row carries, else the action name in words.
 *
 * The log-only sentences never reach the activity feed, so adding one changes only the commissioner log.
 */
import { settingsSectionTitle } from "./assistantApply";
import { teamPermissionsAuditWords } from "./leagueGuards";
import { paidLabel } from "./duesCollection";
import { fmtIsoMonthDay } from "./etTime";
import { salaryConvertPhrase } from "./salaryGen";
import { keeperFixLogText } from "./keeperRecords";
import { contractEditedText, contractRaisedText, contractYearsDefaultedText, contractYearsSetText } from "./contractMode";
import { decisionLogText } from "./contractOffseason";
import { rfaLogText } from "./contractRfa";
import { arbitrationLogText } from "./arbitration";
import { blindAuctionLogText } from "./blindAuction";
import { overrideSetText } from "./slotOverrides";
import { pickOwnersText } from "./pickOwners";
import { andList } from "../words";

/** The names a log-only sentence can use, looked up from the ids a row carries; null where unknown. */
export interface AuditNames {
  team: (franchiseId: unknown) => string | null;
  player: (playerId: unknown) => string | null;
}

const NO_NAMES: AuditNames = { team: () => null, player: () => null };

const plural = (n: unknown, one: string, many = `${one}s`) => `${Number(n) || 0} ${Number(n) === 1 ? one : many}`;
const signedDollars = (n: number) => `${n < 0 ? "-" : "+"}$${Math.abs(n)}`;

const FEED_TEXT: Record<string, (p: any) => string> = {
  // W087 O2: the section names League Settings shows, never the stored keys.
  settings_updated: (p) => { const keys: string[] = Array.isArray(p?.sections) ? p.sections : Object.keys(p?.patch ?? p ?? {}); return keys.length ? `Settings updated: ${keys.map(settingsSectionTitle).join(", ")}` : "Settings updated"; },
  note_set: () => "Commissioner note pinned",
  note_cleared: () => "Commissioner note removed",
  league_message: (p) => `League emailed: ${p?.subject ?? ""}`,
  invites_sent: (p) => `${p?.count ?? 0} invite${Number(p?.count) === 1 ? "" : "s"} emailed`,
  invite_nudged: (p) => `${p?.count ?? 0} invite${Number(p?.count) === 1 ? "" : "s"} nudged before the draft`,
  roster_edit: (p) => `Roster edited for ${p?.franchiseName ?? "a team"}`,
  // WP10 10.5
  pick_override: (p) => `${p?.cleared ? "Pick cleared" : "Pick set"} for ${p?.franchiseName ?? "a team"} by the commissioner (${p?.date ?? ""}, ${p?.slot === "P" ? "pitcher" : "hitter"})`,
  entry_override: (p) => `Entry saved for ${p?.franchiseName ?? "a team"} by the commissioner (${p?.count ?? 0} box${Number(p?.count) === 1 ? "" : "es"})`,
  draft_reset: () => "Draft reset",
  season_closed: (p) => `Season closed${p?.champion ? `, champion ${p.champion}` : ""}`,
  standings_adjusted: (p) => `Standings adjusted: ${p?.change ?? ""} (${p?.reason ?? ""})`,
  standings_adjust_undone: (p) => `Standings adjustment undone: ${p?.change ?? ""}`,
  matchup_adjusted: (p) => `Score adjusted: ${p?.change ?? ""} (${p?.reason ?? ""})`,
  matchup_adjust_undone: (p) => `Score adjustment undone: ${p?.change ?? ""}`,
  podium_override: (p) => `${p?.season ?? "Season"} finish set by the commissioner: ${p?.change ?? ""} (${p?.reason ?? ""})`,
  podium_override_undone: (p) => `${p?.season ?? "Season"} commissioner decision undone: ${p?.change ?? ""}`,
  player_override: (p) => `Player override on ${p?.name ?? "a player"}: ${p?.change ?? ""} (${p?.reason ?? ""})`,
  player_override_cleared: (p) => `Player override cleared on ${p?.name ?? "a player"}`,
  // Waiver Dates and Move Counts.
  waiver_date_set: (p) => `Waivers set by the commissioner on ${p?.name ?? "a player"}: ${p?.change ?? ""} (${p?.reason ?? ""})`,
  waiver_date_undone: (p) => `Waiver date undone on ${p?.name ?? "a player"}`,
  move_count_adjusted: (p) => `Move counts changed: ${p?.change ?? ""} (${p?.reason ?? ""})`,
  move_count_undone: (p) => `Move count change undone: ${p?.change ?? ""}`,
  salaries_converted: (p) => `Commissioner ${salaryConvertPhrase({ mode: p?.mode, amount: Number(p?.amount) }, p?.franchiseName ?? null, p?.unit ?? "$")} (${p?.changed ?? 0} player${Number(p?.changed) === 1 ? "" : "s"})`,
  draft_paused: () => "Draft paused",
  draft_resumed: () => "Draft resumed",
  draft_undo: () => "Last pick undone",
  draft_seats_swapped: () => "Draft seats swapped",
  co_commissioner_set: (p) => `Co-commissioner ${p?.on ? "added" : "removed"}`,
  franchise_unassigned: (p) => `${p?.name ?? "A seat"} opened`,
  franchise_removed: (p) => `${p?.name ?? "A team"} removed`,
  invite_regenerated: () => "Invite link regenerated",
  auto_pick_set: (p) => `Auto-pick ${p?.on ? "on" : "off"}`,
  // Contract leagues: the league sees every deal's years and every commissioner change to a contract.
  contract_years_set: (p) => contractYearsSetText({ name: p?.name, team: p?.franchiseName, years: p?.years, byCommissioner: p?.byCommissioner === true }),
  contract_years_defaulted: (p) => contractYearsDefaultedText(p ?? {}),
  contract_edited: (p) => contractEditedText({ name: p?.name, team: p?.franchiseName, change: p?.change, reason: p?.reason }),
  season_rollover_undone: (p) => `Rollover undone: the league is back in ${p?.season ?? "last season"}`,
  // Rules v2: each salary the rollover's escalator raised.
  contract_raised: (p) => contractRaisedText({ name: p?.name, team: p?.franchiseName, from: p?.from, to: p?.to, earned: p?.earned, season: p?.season, rookie: p?.rookie === true, terms: p?.terms ?? null }),
  // Contract leagues, step 2: every Decision Window decision, and the close's Let Go. Extensions and
  // tenders left the rules on Nov 17 2026; their sentences print the rows written before.
  contract_extended: (p) => decisionLogText({ team: p?.franchiseName, name: p?.name, action: "extend", salary: p?.salary, years: p?.years, byCommissioner: p?.byCommissioner === true }),
  contract_tagged: (p) => decisionLogText({ team: p?.franchiseName, name: p?.name, action: "tag", salary: p?.salary, season: p?.forSeason, byCommissioner: p?.byCommissioner === true }),
  // The every-player-kept model: a contract given in the offseason window, and one re-signed.
  contract_locked: (p) => decisionLogText({ team: p?.franchiseName, name: p?.name, action: "lock", salary: p?.salary, years: p?.years, byCommissioner: p?.byCommissioner === true }),
  contract_resigned: (p) => decisionLogText({ team: p?.franchiseName, name: p?.name, action: "resign", salary: p?.salary, years: p?.years, byCommissioner: p?.byCommissioner === true }),
  contract_let_go: (p) => decisionLogText({ team: p?.franchiseName, name: p?.name, action: "let_go", auto: p?.auto === true, byCommissioner: p?.byCommissioner === true }),
  // Step 2b: restricted free agency and the arbitration close.
  contract_tendered: (p) => rfaLogText("contract_tendered", { team: p?.franchiseName, name: p?.name, byCommissioner: p?.byCommissioner === true }),
  contract_rfa_matched: (p) => rfaLogText("contract_rfa_matched", { team: p?.franchiseName, name: p?.name, signingTeam: p?.signingFranchiseName, salary: p?.salary, byCommissioner: p?.byCommissioner === true }),
  contract_rfa_compensated: (p) => rfaLogText("contract_rfa_compensated", { team: p?.franchiseName, name: p?.name, signingTeam: p?.signingFranchiseName, pick: p?.pick ?? null, auto: p?.auto === true, byCommissioner: p?.byCommissioner === true }),
  arbitration_applied: (p) => arbitrationLogText({ count: p?.count, season: p?.season }),
  // The blind daily Free-Agent Auction: who was put up, who won him and at what price. Never a bid.
  blind_lot_nominated: (p) => blindAuctionLogText("blind_lot_nominated", { team: p?.franchiseName, name: p?.name }),
  blind_lot_awarded: (p) => blindAuctionLogText("blind_lot_awarded", { team: p?.franchiseName, name: p?.name, years: p?.years, salary: p?.salary, bids: p?.bids }),
  blind_lot_unsold: (p) => blindAuctionLogText("blind_lot_unsold", { name: p?.name }),
};

/** The teams on either side of a trade's assets, by name, in the order they first appear. */
const tradeTeams = (p: any, n: AuditNames): string => {
  const ids = Array.from(new Set((Array.isArray(p?.assets) ? p.assets : []).flatMap((a: any) => [a?.from, a?.to]).filter(Boolean).map(String)));
  const names = ids.map((id) => n.team(id) ?? "a team");
  return names.length ? andList(names) : "two teams";
};
/** A player a row names: its own names map first (roster edits carry one), else the lookup. */
const playerOf = (p: any, id: unknown, n: AuditNames): string | null => (id ? (p?.names?.[String(id)] ?? n.player(id)) : null);
const season = (p: any) => (p?.season ? ` (${p.season})` : "");
/** The team a seat row names: the name it had when the row was written, else today's. */
const seatTeam = (p: any, n: AuditNames, start = false): string => p?.franchiseName ?? n.team(p?.franchiseId) ?? (start ? "A team" : "a team");
/** The manager a seat row names, by name, else by the team they run. */
const seatManager = (p: any, n: AuditNames): string => p?.managerName ?? (p?.franchiseName || n.team(p?.franchiseId) ? `The manager of ${seatTeam(p, n)}` : "A manager");

/** The commissioner log only: what the app's and the website's commissioner tools (and the engines they run) write. */
const LOG_TEXT: Record<string, (p: any, n: AuditNames) => string> = {
  // Members
  commissioner_transferred: (p) => (p?.franchiseName ? `Commissioner role handed to the manager of ${p.franchiseName}` : "Commissioner role handed over"),
  seat_opened: (p, n) => `${seatTeam(p, n, true)} opened for a new manager`,
  manager_removed: (p, n) => (p?.teamRemoved ? `${seatTeam(p, n, true)} removed from the league${p?.managerName ? ` (${p.managerName})` : ""}` : `${p?.managerName ?? "The manager"} removed from ${seatTeam(p, n)}`),
  team_assigned: (p, n) => `${seatTeam(p, n, true)} assigned to ${p?.managerName ?? (p?.alsoRuns ? `the manager of ${p.alsoRuns}` : "a manager")}`,
  // A team that got its manager by a link (server/hosted/joinLeague.ts); the row's own "who" is the person who joined.
  manager_joined: (p, n) => `${seatTeam(p, n, true)} ${p?.door === "claim" ? "claimed with its claim link" : "joined with the invite link"}`,
  // An emailed invite the commissioner took off the "not yet in" list (server/hosted/fun/commish.ts dismissInvite).
  invite_dismissed: (p) => `Emailed invite to ${p?.email ?? "an address"} dismissed`,
  co_commissioner_named: (p, n) => `${seatManager(p, n)} ${p?.on ? "named co-commissioner" : "removed as co-commissioner"}`,
  // Co-managers (migration 0133, server/hosted/coManagers.ts)
  co_manager_added: (p, n) => `${p?.managerName ?? "A manager"} joined ${seatTeam(p, n)} as a co-manager`,
  co_manager_removed: (p, n) => `${p?.managerName ?? "A co-manager"} removed as a co-manager of ${seatTeam(p, n)}`,
  co_manager_left: (p, n) => `${p?.managerName ?? "A co-manager"} stopped co-managing ${seatTeam(p, n)}`,
  co_manager_link: (p, n) => `Co-manager link ${p?.on === false ? "turned off" : "made"} for ${seatTeam(p, n)}`,
  team_handed_over: (p, n) => `${seatTeam(p, n, true)} handed over to ${p?.managerName ?? "a co-manager"}`,
  // Rosters
  roster_edit_retro: (p) => {
    const when = p?.effectiveDate ? `, effective ${fmtIsoMonthDay(String(p.effectiveDate))}` : "";
    if (p?.toFranchiseName) return `Roster edited: ${playerOf(p, p?.drop, NO_NAMES) ?? "a player"} moved from ${p?.franchiseName ?? "a team"} to ${p.toFranchiseName}${when}`;
    return `Roster edited for ${p?.franchiseName ?? "a team"}${when}`;
  },
  // Commissioner Mode: the league hears each in its activity, so these are the log's only.
  slot_override_set: (p) => overrideSetText(p?.name ?? "a player", p?.franchiseName ?? "a team", { slot: p?.slot, ends: p?.ends, until: p?.until ?? null }),
  pick_owners_set: (p) => pickOwnersText(Array.isArray(p?.lines) ? p.lines : []),
  transaction_reversed: (p, n) => `Move reversed for ${n.team(p?.franchiseId) ?? "a team"}`,
  // Keepers (Fix Keeper Records, Nov 16 2026)
  keeper_cost_set: (p, n) => keeperFixLogText(p, p?.name ?? n.player(p?.playerId), p?.franchiseName ?? (p?.franchiseId ? n.team(p.franchiseId) : null)),
  // Waivers and FAAB
  waivers_run: (p) => `Waivers run: ${plural(p?.processed, "claim")} processed, ${Number(p?.awarded) || 0} awarded`,
  waiver_awarded: (p, n) => `${n.team(p?.franchiseId) ?? "A team"} won ${playerOf(p, p?.playerId, n) ?? "a player"} on waivers${Number(p?.bid) > 0 ? ` for $${Number(p.bid)}` : ""}`,
  waiver_order_set: (p) => (p?.preset === "reverse_standings" ? "Waiver order set to reverse standings" : p?.preset === "reverse_draft" ? "Waiver order set to reverse draft order" : "Waiver order set"),
  faab_adjusted: (p, n) => {
    const tail = [p?.season, p?.reason].filter((x) => x != null && String(x).trim() !== "").join(", ");
    return `FAAB adjusted for ${n.team(p?.franchiseId) ?? "a team"}: ${signedDollars(Number(p?.amount) || 0)}${tail ? ` (${tail})` : ""}`;
  },
  // Guards
  cant_drop_updated: (p) => {
    const added = Array.isArray(p?.added) ? p.added.length : 0, removed = Array.isArray(p?.removed) ? p.removed.length : 0;
    const parts = [added ? `${added} added` : "", removed ? `${removed} removed` : ""].filter(Boolean);
    return `Can't-drop list updated${parts.length ? `: ${parts.join(", ")}` : ""}`;
  },
  team_locked: (p, n) => `${n.team(p?.franchiseId) ?? "A team"} locked${p?.note ? `: ${p.note}` : ""}`,
  team_unlocked: (p, n) => `${n.team(p?.franchiseId) ?? "A team"} unlocked`,
  team_permissions_changed: (p, n) => `${n.team(p?.franchiseId) ?? "A team"}: ${teamPermissionsAuditWords(p?.off)}`,
  // Trades
  trade_executed: (p, n) => `Trade executed between ${tradeTeams(p, n)}`,
  trade_reversed: (p, n) => `Trade reversed between ${tradeTeams(p, n)}${p?.reason ? ` (${p.reason})` : ""}`,
  // Playoffs and scoring
  playoffs_started: (p) => `Playoffs started${p?.teams ? ` with ${plural(p.teams, "team")}` : ""}`,
  playoff_round_created: (p) => `Playoffs advanced to round ${Number(p?.round) || "?"}${p?.matchups ? ` (${plural(p.matchups, "matchup")})` : ""}`,
  playoff_champion: (p, n) => `${n.team(p?.franchiseId) ?? "A team"} won the championship`,
  consolation_champion: (p, n) => `${n.team(p?.franchiseId) ?? "A team"} won the consolation bracket`,
  toilet_bowl_loser: (p, n) => `${n.team(p?.franchiseId) ?? "A team"} finished last in the toilet bowl`,
  week_rescored: (p) => `Week ${p?.week ?? "?"} re-scored${p?.byHand ? " by the commissioner" : ""}: ${plural(p?.changed, "result")} changed`,
  // SC8: Re-Score With Current Rules, every finished regular-season week at once.
  season_rescored: (p) => `${plural(Array.isArray(p?.weeks) ? p.weeks.length : 0, "finished week")} re-scored with the current scoring rules: ${plural(p?.changed, "result")} changed`,
  // Dues
  dues_paid: (p, n) => `${p?.method === "stripe" || p?.method === "partner" ? `Dues ${paidLabel(p.method)}` : "Dues marked paid"} for ${n.team(p?.franchiseId) ?? "a team"}${season(p)}`,
  dues_payment: (p, n) => `Payment of $${Number(p?.paid) || 0} recorded for ${n.team(p?.franchiseId) ?? "a team"}${p?.of ? ` ($${Number(p?.total) || 0} of $${Number(p.of)}${p?.season ? `, ${p.season}` : ""})` : season(p)}`,
  dues_waived: (p, n) => `Dues waived for ${n.team(p?.franchiseId) ?? "a team"}${season(p)}`,
  dues_refunded: (p, n) => `Dues refunded for ${n.team(p?.franchiseId) ?? "a team"}${season(p)}`,
  dues_undone: (p, n) => `Dues for ${n.team(p?.franchiseId) ?? "a team"} set back to due${season(p)}`,
  dues_amounts: (p) => `Dues amounts set${p?.season ? ` for ${p.season}` : ""}`,
  dues_reminded: (p) => `Dues reminder sent to ${plural(p?.sent, "team")}${season(p)}`,
  // The message board
  board_thread: (p) => `${p?.poll ? "Poll" : "Thread"} posted on the board${p?.title ? `: ${p.title}` : ""}`,
  board_removed: (p) => (p?.thread ? "Board thread removed" : "Board reply removed"),
  board_pinned: (p) => `${p?.pinned === false ? "Unpinned" : "Pinned"} a board post${p?.title ? `: ${p.title}` : ""}`,
  // The prospect bracket
  bracket_started: (p) => `Prospect bracket started${p?.size ? ` with ${plural(p.size, "player")}` : ""}`,
  bracket_round_closed: (p) => `Prospect bracket round ${Number(p?.round) || "?"} closed`,
  bracket_cleared: () => "Prospect bracket cleared",
};

/** The activity feed's sentence for a row, or null for an action the feed leaves out. */
export function auditFeedText(action: string, payload: unknown): string | null {
  return FEED_TEXT[action]?.(payload) ?? null;
}

/** The commissioner log's sentence for a row: the feed's, else the log's own, else the action name in words. */
export function auditLogText(action: string, payload: unknown, names: AuditNames = NO_NAMES): string {
  return FEED_TEXT[action]?.(payload) ?? LOG_TEXT[action]?.(payload, names) ?? action.replace(/_/g, " ");
}

/** The actions with a log-only sentence (pinned by the test, so every one is checked). */
export const LOG_ONLY_ACTIONS = Object.keys(LOG_TEXT);
