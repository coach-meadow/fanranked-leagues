/**
 * Trade rules shared by server and client (dynasty build plan 2.3): the
 * trade window from the league calendar, multi-team asset shapes, the
 * offer thread (notes, counters, declines) and each team's trade block.
 */
import { phaseOn, resolveCalendar, tradesReopenOn, type LeagueCalendar } from "./calendar";
import { CAP_SPACE_SEASONS_MAX } from "./transactions";
import { rolloverRosterRule } from "./keeperRules";
import { teamLockOf, teamLockMessage, tradeClosedMessage, teamMoveOff, teamMoveOffMessage } from "./leagueGuards";
import { bestBallLeagueOn, BEST_BALL_MOVES_CLOSED } from "./bestBallLeague";
import { bracketPlayed } from "./playoffEligibility";
import { fmtMoney } from "./money";
import { fieldAt, spreadOf } from "./jsonRead";
import { addsText, tradeAddsOn } from "./tradedAdds";

/** Trades are open until the deadline and again from the offseason; the playoffs and a configured
 *  gap between Season Ends and Offseason Opens stay closed. `reopens` is the day they open again.
 *  `settings` (TR8): a season league that plays no bracket (roto, season points, or no playoff teams) has no playoffs
 *  phase, so a Playoffs Start it never set (the hidden September 1 default) cannot close trades before its Trade Deadline. */
export function tradeWindowOpen(calendar: LeagueCalendar | null | undefined, seasonYear: number, mode: "season" | "postseason", date: string, settings?: { scoring?: { format?: string | null } | null; playoffs?: { teams?: unknown } | null } | null): { open: boolean; deadline: string; phase: string; reopens: string } {
  const cal = resolveCalendar(calendar, seasonYear, mode);
  const noBracket = mode === "season" && settings != null && !bracketPlayed(settings.scoring?.format, settings.playoffs?.teams);
  const phase0 = phaseOn(cal, date);
  const phase = noBracket && phase0 === "playoffs" ? (date > cal.tradeDeadline ? "trade_frozen" : "in_season") : phase0;
  // An October league is all playoffs: the Trade Deadline alone closes trades until Season Ends,
  // not the playoffs phase, which used to shut them the day the league began.
  if (mode === "postseason" && date <= cal.seasonEnd) return { open: date <= cal.tradeDeadline, deadline: cal.tradeDeadline, phase, reopens: tradesReopenOn(cal) };
  return { open: phase === "offseason" || phase === "preseason" || phase === "in_season", deadline: cal.tradeDeadline, phase, reopens: tradesReopenOn(cal) };
}

/** The trade window as the trades list sends it: the calendar window, closed with a message when the season mode closes it. */
export interface TradeWindowView { open: boolean; message?: string; phase?: string; deadline?: string; reopens?: string | null }

/** The window's sentence once it is closed: the server's message (Offseason Mode), else the calendar's. */
export function tradeWindowMessage(w: TradeWindowView): string {
  return w.message || (w.deadline && w.phase ? tradeClosedMessage({ phase: w.phase, deadline: w.deadline }, w.reopens) : "Trades are closed.");
}

/** "Deadline Fri, Aug 20, 2027" while the window is open, with the year, so an offseason deadline never reads as past
 *; closed, why (TRADE-12); nothing when there is no deadline.
 */
export function tradeDeadlineLine(w: TradeWindowView | null | undefined): string {
  if (w && !w.open) return tradeWindowMessage(w);
  const ymd = String(w?.deadline ?? "").slice(0, 10);
  const d = new Date(`${ymd}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || Number.isNaN(d.getTime())) return "";
  return `Deadline ${d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;
}

/**
 * Why this manager cannot start a trade now, or null (TRADE-1, TRADE-10, Nov 1 2026): a best ball league never trades,
 * a locked or cut team trades nothing, nor one whose trades the commissioner turned off, and a closed window says why. Every Propose, Offer, Find a Trade and Trade For
 * entry reads it before it opens the builder, so the reason shows first instead of at Send.
 */
export function tradeEntryBlock(o: { settings: unknown; franchiseId: string | null | undefined; window?: TradeWindowView | null }): string | null {
  if (bestBallLeagueOn(o.settings)) return BEST_BALL_MOVES_CLOSED;
  const lock = teamLockOf(o.settings, o.franchiseId);
  if (lock) return teamLockMessage(null, lock, true);
  // Team Permissions: the commissioner turned this team's trades off.
  if (teamMoveOff(o.settings, o.franchiseId, ["trades"])) return teamMoveOffMessage("trades");
  if (o.window && !o.window.open) return tradeWindowMessage(o.window);
  return null;
}

/** Shop an Offer to Several Teams (settings.trades.shopToMany): on unless the commissioner turned it off. */
export const shopToManyOn = (settings: unknown): boolean => fieldAt(settings, "trades", "shopToMany") !== false;
/** The refusal for an offer to several teams in a league that turned it off. */
export const SHOP_TO_MANY_OFF = "This league does not let an offer go to several teams at once";

/** A team in the deal is one the viewer runs (TRADE-6). */
export const viewerIsParty = (dealTeams: readonly string[], viewerTeams: readonly string[]): boolean => viewerTeams.some((f) => dealTeams.includes(f));

/**
 * When the commissioner may Edit a trade (trade engine plan 2.4): an open offer, or an accepted one that has not gone
 * through (under review, or held for its day). The edit resets every acceptance. Unlike Approve and Veto, a commissioner
 * who runs a team in the deal may edit it too, as the website always has. One rule for the Trades panel, the trade page
 * and the app.
 */
export function commissionerMayEdit(t: { status: string }, viewer: { isCommissioner: boolean }): boolean {
  return viewer.isCommissioner && (t.status === "offered" || t.status === "accepted");
}

/**
 * When a commissioner may Withdraw an offer the commissioner sent for other teams (For Other Teams, trade engine plan
 * 2.4): it has no proposing team of its own to pull it, so any commissioner may while it is open. Without it, an offer
 * between teams nobody manages sat until it expired (live test, Dec 12 2026). One rule for the Trades panel, the trade
 * page and the withdraw route.
 */
export function commissionerMayWithdraw(t: { status: string; payload?: unknown }, viewer: { isCommissioner: boolean }): boolean {
  return viewer.isCommissioner && t.status === "offered" && !!(t.payload as { byCommissioner?: boolean } | null)?.byCommissioner;
}

/**
 * Flag for the Commissioner is a manager's way to reach the commissioner: a commissioner outside the deal has Edit,
 * Withdraw and Veto instead, so it is not offered to them (live test, Dec 12 2026). A commissioner with a team in the
 * deal keeps it, as any manager in it does.
 */
export const flagForCommissionerOffered = (viewer: { isCommissioner: boolean; party: boolean }): boolean => !viewer.isCommissioner || viewer.party;

/** What a commissioner's edit does to the deal, ready to print beside Save (transactionEngine.editTrade). */
export const EDIT_RESETS_LINE = "Saving the change resets every acceptance. Each team in the deal has to accept the new version.";

/**
 * When the commissioner may Approve (or Retry) an accepted trade (TRADE-6, TRADE-8, Nov 1 2026). One rule for the
 * Trades panel, the trade page and the ledger: the trade is accepted and under review or blocked (Approve on a held
 * trade with neither only parked it again; it goes through at its day boundary on its own), and the commissioner runs
 * no team in it.
 */
export function commissionerMayResolve(t: { accepted: boolean; underReview: boolean; blocked: boolean }, viewer: { isCommissioner: boolean; party: boolean }): boolean {
  return viewer.isCommissioner && !viewer.party && t.accepted && (t.underReview || t.blocked);
}

/**
 * When the commissioner may Veto an accepted trade: any time until it executes, a trade held for midnight included, so
 * a deal can still be stopped before it goes through; never by a commissioner who runs a team in it (TRADE-6).
 */
export function commissionerMayVeto(t: { accepted: boolean }, viewer: { isCommissioner: boolean; party: boolean }): boolean {
  return viewer.isCommissioner && !viewer.party && t.accepted;
}

/**
 * When the commissioner may Reverse a move (TRADE-4): once it has executed, a trade, a claim or an add or drop alike,
 * whether or not the commissioner runs a team in it. The trade engine keeps its own check on top (reversalProblem: a
 * trade past the league's reversal window needs a flag on it). One rule for the ledger, the trade page and the app.
 */
export function commissionerMayReverse(t: { executed: boolean }, viewer: { isCommissioner: boolean }): boolean {
  return viewer.isCommissioner && t.executed;
}

/** The refusal for a commissioner who runs a team in the trade (TRADE-6). */
export function partyResolveRefusal(reviewMode: string | null | undefined): string {
  return reviewMode === "vote"
    ? "You run a team in this trade, so you cannot approve or veto it. The league vote decides it."
    : "You run a team in this trade, so you cannot approve or veto it. A co-commissioner who is not in the deal can, or it goes through when the review window ends.";
}

/**
 * The warning a commissioner sees before sending an offer between other teams once trading is closed (TRADE-2): the
 * offer goes out, but nobody can accept it until trades reopen.
 */
export const FOR_OTHERS_CLOSED_WARNING = "Trading is closed; the other managers will not be able to accept.";

/**
 * Which closure of trading this is, the same on every day of it: the calendar's (the deadline through the day trades
 * reopen, named by that day) or the commissioner's Off-Season Mode. A For Other Teams offer sent while trading is closed
 * carries it (payload.sentWhileClosed), so the deadline sweep leaves it waiting for trades to reopen, as
 * FOR_OTHERS_CLOSED_WARNING promised; one still open at a later closure closes like any other. Null while trades are open.
 */
export function tradeClosureKey(w: { open: boolean; reopens?: string | null }, offseasonClosed: boolean): string | null {
  if (!w.open) return `calendar:${w.reopens ?? ""}`;
  return offseasonClosed ? "offseason_mode" : null;
}

export interface TradeMessage {
  by: string;
  at: string;
  kind: "note" | "counter" | "decline" | "offer" | "withdraw" | "edit";
  text: string;
  /** An edit sent from the app: the phone's id for that edit, so a retry finds it done (server/mobile/appCommishTrade.ts). */
  clientId?: string;
  /** An offer the commissioner made for the team in `by` (respec slice 1, Dec 14 2026): "Made by the commissioner". */
  byCommissioner?: boolean;
}

export const MAX_TRADE_TEAMS = 4;
/** The most pieces one deal may hold (the app's trade schemas take the same 40). */
export const MAX_TRADE_ASSETS = 40;
export const TOO_MANY_ASSETS = "too many assets";
/**
 * A deal sent to be checked, valued or balanced before it is proposed (the trade table's preview, value and balance):
 * too many pieces to be a deal. Each piece is priced, and each team it names is read, one by one, so a list without a
 * bound would hold the one server every league shares. The full shape check is validateAssetShape, at the proposal.
 */
export function dealSizeProblem(assets: readonly unknown[]): string | null {
  return assets.length > MAX_TRADE_ASSETS ? TOO_MANY_ASSETS : null;
}

/** Every franchise touched by the assets. */
export function involvedIn(assets: { from: string; to: string }[]): string[] {
  return Array.from(new Set(assets.flatMap((a) => [a.from, a.to])));
}

export const ASSET_KINDS = ["player", "pick", "faab", "cap_space", "cash", "drop", "swap", "adds"] as const;

/** The word a money asset goes by after its amount in trade copy, a value in sentence case: "$5 FAAB", "$5 cap space",
 *  "$50 cash". The trade screens that know the league's rules say "cap loan" for a loaned season of cap space. */
export const MONEY_ASSET_WORD: Readonly<Record<"faab" | "cap_space" | "cash", string>> = { faab: "FAAB", cap_space: "cap space", cash: "cash" };

/** The money word for an asset kind (MONEY_ASSET_WORD), or the kind itself for one that is not money. */
export function moneyAssetWord(kind: string): string {
  return Object.prototype.hasOwnProperty.call(MONEY_ASSET_WORD, kind) ? MONEY_ASSET_WORD[kind as keyof typeof MONEY_ASSET_WORD] : kind;
}

/** An amount changing hands, as trade lines name it: "$5 FAAB", "$5 cap space", "10 adds". */
export const amountAssetText = (a: { kind: string; amount?: number | null }): string => (a.kind === "adds" ? addsText(Number(a.amount ?? 0)) : `$${a.amount} ${moneyAssetWord(a.kind)}`);

/** Traded money in words: "$5 cap space", "$10 FAAB for 2027", "Cap space" when the amount is not known. */
export function tradeMoneyText(m: { kind: string; amount: number | null; year?: number | null }): string {
  const word = moneyAssetWord(m.kind);
  const head = m.amount != null ? (m.kind === "adds" ? addsText(m.amount) : `${fmtMoney(m.amount)} ${word}`) : word.charAt(0).toUpperCase() + word.slice(1);
  return m.year != null ? `${head} for ${m.year}` : head;
}

/** What the league allows an offer to carry (trade engine plan 1.1, 1.2). */
export interface AssetRules { seasonYear: number; nextSeasonFaab: boolean; capSpaceSeasons: number; pickSeasons: number; /** Adds trade (tradedAdds.ts). */ adds: boolean }
export const DEFAULT_ASSET_RULES: Omit<AssetRules, "seasonYear" | "adds"> = { nextSeasonFaab: true, capSpaceSeasons: 3, pickSeasons: 3 };

/** Most seasons of picks a league may keep on the board. */
export const PICK_SEASONS_MAX = 5;
/**
 * Seasons of picks a league keeps on the board and lets teams trade (settings.trades.pickSeasons,
 * 1-5, default 3; Fantrax parity, Sep 26 2026): the configured horizon, which League Settings edits. What a league
 * actually trades, and so what rollover puts on the board, is futurePickSeasons (X08).
 */
export function pickSeasonsOf(settings: unknown): number {
  const n = Number(fieldAt(settings, "trades", "pickSeasons") ?? DEFAULT_ASSET_RULES.pickSeasons);
  return Number.isInteger(n) && n >= 1 && n <= PICK_SEASONS_MAX ? n : DEFAULT_ASSET_RULES.pickSeasons;
}

/** The league facts the pick rules read: its kind and type (who is released at rollover) and its settings. */
export type PickLeague = { kind?: string | null; leagueType?: string | null; settings?: unknown };

/**
 * Seasons after the current one whose picks a league trades (X08): none for a league that releases every roster at
 * rollover (redraft, guillotine and best ball, unless it keeps players), which trades only its coming draft's picks.
 * Every other league keeps settings.trades.pickSeasons.
 */
export function futurePickSeasons(league: PickLeague): number {
  return rolloverRosterRule(league) === "release_all" ? 0 : pickSeasonsOf(league.settings);
}

/** `first` through `last`, and at least `first`. */
const seasonsThrough = (first: number, last: number): number[] => Array.from({ length: Math.max(first, last) - first + 1 }, (_, i) => first + i);

/**
 * The later seasons' picks a league trades while it plays the season before `first` (Picks > Generate's default, and
 * the picks the startup draft puts on the board): `first` through lastTradeablePickSeason, and at least `first`.
 */
export function pickSeasonList(league: PickLeague, first: number): number[] {
  return seasonsThrough(first, lastTradeablePickSeason(league, first - 1));
}

/**
 * The seasons rollover puts on the board as the league moves into `nextSeason`: the coming draft always, then every
 * later season the league trades while it plays `nextSeason` (through lastTradeablePickSeason), so no tradeable season
 * is missing its picks (replay F9: rolling into 2027 with 3 seasons of picks made 2027-2029 while trades ran to 2030).
 */
export function rolloverPickSeasons(league: PickLeague, nextSeason: number): number[] {
  return seasonsThrough(nextSeason, lastTradeablePickSeason(league, nextSeason));
}

/** Rounds of future picks a league gets when none is set (rollover, the demo league's create). */
export const FUTURE_PICK_ROUNDS_DEFAULT = 5;

/**
 * True when the draft a league holds every season is its whole draft, not a rookie draft on top of kept rosters
 *: a league that cuts to a set number of keepers, or releases every roster, drafts
 * settings.draft.rounds rounds again each year. A dynasty or contract league keeps its rosters and drafts rookies.
 */
export const yearlyDraftIsFullDraft = (league: PickLeague): boolean => rolloverRosterRule(league) !== "keep_all";

/**
 * Rounds of each future season's picks: the league's rookie draft rounds (settings.draft.rookieRounds), else its last
 * rookie draft's, else, where the yearly draft is the full draft (yearlyDraftIsFullDraft), the league's Draft Rounds
 * (settings.draft.rounds: 28 for a keep-3 league that drafts 28 rounds, which got 5), else
 * FUTURE_PICK_ROUNDS_DEFAULT. The rollover, the Future Draft Picks tool and the demo league's create all put picks on
 * the board with it.
 */
export function futurePickRounds(league: PickLeague, lastRookieDraftRounds?: number | null): number {
  const draft = (league.settings as { draft?: { rookieRounds?: unknown; rounds?: unknown } } | null | undefined)?.draft;
  const own = Number(draft?.rookieRounds ?? lastRookieDraftRounds);
  if (Number.isFinite(own) && own > 0) return own;
  const full = yearlyDraftIsFullDraft(league) ? Number(draft?.rounds) : NaN;
  return Number.isInteger(full) && full > 0 ? full : FUTURE_PICK_ROUNDS_DEFAULT;
}

/** The Future Draft Picks tool's rounds field, worded for the draft the league holds each season. */
export function futurePickRoundsField(league: PickLeague): { label: string; hint: string } {
  return yearlyDraftIsFullDraft(league)
    ? { label: "Draft Rounds", hint: "Rounds in each added season's draft." }
    : { label: "Rookie Draft Rounds", hint: "Rounds in each added season's rookie draft." };
}

/** The last season whose picks may be traded while the league plays `seasonYear`. */
export function lastTradeablePickSeason(league: PickLeague, seasonYear: number): number {
  return seasonYear + futurePickSeasons(league);
}

/** The refusal for a pick past the league's horizon, or null; trades and swap rights both ask it. */
export function pickHorizonProblem(league: PickLeague, seasonYear: number, pickSeason: number): string | null {
  const last = lastTradeablePickSeason(league, seasonYear);
  return pickSeason > last ? `this league trades picks through ${last}; the ${pickSeason} pick is too far out` : null;
}

/** The picks a trade builder offers while the league plays `seasonYear`: the ones pickHorizonProblem lets it trade, so a
 *  later season's pick a redraft-type league still holds (X08) is never offered only to be refused. */
export function tradeablePicks<P extends { season: number | string }>(league: PickLeague, seasonYear: number, picks: readonly P[]): P[] {
  return picks.filter((p) => pickHorizonProblem(league, seasonYear, Number(p.season)) === null);
}

export function validatePickSeasons(v: unknown): string | null {
  if (v == null) return null;
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= PICK_SEASONS_MAX ? null : `Seasons of Picks Tradeable must be a whole number from 1 to ${PICK_SEASONS_MAX}.`;
}
export function resolveAssetRules(settings: unknown, seasonYear: number): AssetRules {
  const t = spreadOf(fieldAt(settings, "trades"));
  return {
    seasonYear,
    nextSeasonFaab: t.nextSeasonFaab !== false,
    capSpaceSeasons: Math.max(1, Math.min(CAP_SPACE_SEASONS_MAX, Number(t.capSpaceSeasons ?? DEFAULT_ASSET_RULES.capSpaceSeasons) || DEFAULT_ASSET_RULES.capSpaceSeasons)),
    pickSeasons: pickSeasonsOf(settings),
    adds: tradeAddsOn(settings),
  };
}

/**
 * A proposal's asset as the request sent it, before its shape is checked: the fields the checks below read. A field's
 * type is what its check asks for, and holds only once that check has passed.
 */
type AssetRead = {
  kind: string; from: string; to: string;
  playerId?: unknown; pickId?: unknown; otherPickId?: unknown; condition?: { kind: string } | null;
  season?: number | null; retainPct?: unknown; retainSeasons?: number | null; amount?: unknown;
};

/** Shape check for a proposal before the engine validates ownership. */
export function validateAssetShape(proposed: unknown, franchiseIds: string[], rules?: AssetRules): string | null {
  if (!Array.isArray(proposed) || proposed.length === 0) return "a trade needs at least one asset";
  const assets: AssetRead[] = proposed;
  const size = dealSizeProblem(assets);
  if (size) return size;
  for (const a of assets) {
    if (!a || typeof a !== "object") return "bad asset";
    if (!(ASSET_KINDS as readonly string[]).includes(a.kind)) return `unknown asset kind ${a.kind}`;
    if (!franchiseIds.includes(a.from) || !franchiseIds.includes(a.to)) return "asset names a team outside the league";
    // A drop leaves the team for the pool: it names the same team on both sides.
    if (a.kind === "drop") { if (a.from !== a.to) return "a drop stays with the team making it"; if (typeof a.playerId !== "string") return "drop needs a playerId"; continue; }
    if (a.from === a.to) return "an asset cannot move to its own team";
    if (a.kind === "player" && typeof a.playerId !== "string") return "player asset needs a playerId";
    if (a.kind === "swap" && (typeof a.pickId !== "string" || typeof a.otherPickId !== "string" || a.pickId === a.otherPickId)) return "swap rights name two different picks";
    if (a.kind === "pick" && a.condition != null && (typeof a.condition !== "object" || !["finish", "protect", "usage"].includes(a.condition.kind))) return "a pick condition is finish, protect or usage";
    if (a.season != null && !(Number.isInteger(a.season) && a.season >= 2020 && a.season <= 2100)) return "season must be a year";
    if (rules && a.kind === "faab" && a.season != null && a.season !== rules.seasonYear) {
      if (!rules.nextSeasonFaab) return "this league does not trade next season FAAB";
      if (a.season !== rules.seasonYear + 1) return "FAAB moves for this season or next season only";
    }
    if (rules && a.kind === "cap_space" && a.season != null && (a.season < rules.seasonYear || a.season > rules.seasonYear + rules.capSpaceSeasons - 1)) return `cap space moves for ${rules.capSpaceSeasons} season${rules.capSpaceSeasons === 1 ? "" : "s"} out at most`;
    if (a.kind === "adds") {
      if (rules && !rules.adds) return "This league does not trade adds.";
      if (!(Number.isInteger(a.amount) && Number(a.amount) > 0)) return "Enter a whole number of adds.";
      if (a.season == null || (rules && a.season !== rules.seasonYear && a.season !== rules.seasonYear + 1)) return "Adds move for this season or next season only.";
    }
    // Retained salary (contract leagues with the switch on, step 2b; the engine refuses it everywhere else): only on a player.
    if (a.retainPct != null && !(typeof a.retainPct === "number" && a.retainPct >= 0 && a.retainPct <= 100)) return "retainPct must be 0-100";
    if (Number(a.retainPct ?? 0) > 0 && a.kind !== "player") return "only a traded player's salary can be kept";
    if (a.retainSeasons != null && !(Number.isInteger(a.retainSeasons) && a.retainSeasons >= 1 && a.retainSeasons <= 10)) return "retainSeasons must be 1-10";
    if ((a.kind === "faab" || a.kind === "cap_space" || a.kind === "cash") && !(Number(a.amount) > 0)) return `${a.kind} amount must be positive`;
  }
  // TR9: a team's player, or a pick, moves once per deal; sent to two teams it would leave the roster and its history
  // disagreeing. In a league with copies of each player two teams may each send their own copy, so a player is keyed by
  // the team sending him.
  const moving = new Set<string>();
  for (const a of assets) {
    const key = a.kind === "player" ? `player:${a.from}:${a.playerId}` : a.kind === "pick" ? `pick:${a.pickId}` : null;
    if (!key) continue;
    if (moving.has(key)) return "a player or pick can move only once in a deal";
    moving.add(key);
  }
  const teams = involvedIn(assets.filter((a) => a.kind !== "drop"));
  if (teams.length < 2) return "a trade needs two teams";
  for (const a of assets) if (a.kind === "drop" && !teams.includes(a.from)) return "a drop belongs to a team in the trade";
  if (teams.length > MAX_TRADE_TEAMS) return `a trade can involve at most ${MAX_TRADE_TEAMS} teams`;
  return null;
}

export interface TradeBlockEntry {
  /** Players this team is shopping. */
  players: string[];
  /** What the team wants back: positions, players, picks, in the manager's words. */
  wants: string;
  note: string;
  updatedAt: string;
}

export function validateTradeBlock(block: unknown): string | null {
  if (block == null || typeof block !== "object") return "trade block must be an object";
  const v = block as { players?: unknown; wants?: unknown; note?: unknown };
  if (v.players != null && (!Array.isArray(v.players) || v.players.length > 40 || v.players.some((p: unknown) => typeof p !== "string"))) return "players must be a list of player ids";
  if (v.wants != null && (typeof v.wants !== "string" || v.wants.length > 300)) return "wants must be text up to 300 characters";
  if (v.note != null && (typeof v.note !== "string" || v.note.length > 500)) return "note must be text up to 500 characters";
  return null;
}

export function normalizeTradeBlock(v: unknown, nowIso: string): TradeBlockEntry {
  const players = fieldAt(v, "players");
  return {
    players: Array.isArray(players) ? Array.from(new Set(players.map(String))) : [],
    wants: String(fieldAt(v, "wants") ?? "").trim(),
    note: String(fieldAt(v, "note") ?? "").trim(),
    updatedAt: nowIso,
  };
}

/**
 * Who sees a trade: an offer is between the teams in it until every team
 * accepts. Open, declined, countered, withdrawn and expired offers show only to those teams and the commissioner
 * (who can propose for teams and edit offers). Once accepted it is league business: under review, done, vetoed or
 * reversed, every member sees it. An accepted trade that expired because it could not go through stays public.
 */
const PUBLIC_TRADE_STATUSES = new Set(["accepted", "executed", "vetoed", "reversed"]);
export function tradeIsPublic(t: { status: string; payload?: unknown }): boolean {
  return PUBLIC_TRADE_STATUSES.has(t.status) || (t.status === "expired" && (t.payload as { closedBy?: string } | null)?.closedBy === "blocked");
}
export function tradeVisibleTo(t: { status: string; payload?: unknown }, viewer: { franchiseIds: readonly string[]; isCommissioner: boolean }): boolean {
  if (tradeIsPublic(t) || viewer.isCommissioner) return true;
  const assets = ((t.payload as { assets?: { from: string; to: string }[] } | null)?.assets ?? []);
  return involvedIn(assets).some((f) => viewer.franchiseIds.includes(f));
}

/**
 * The trade's thread as this viewer reads it. Comments (`note`s a team or the commissioner wrote) were said while the
 * offer was private to its teams and the commissioner, so they stay theirs once the trade is public; the offers,
 * counters, declines and FanRanked's own notes show to every member who sees the trade.
 */
export function tradeThreadFor<M extends { by?: string; kind?: string }>(thread: readonly M[], t: { payload?: unknown }, viewer: { franchiseIds: readonly string[]; isCommissioner: boolean }): M[] {
  const assets = ((t.payload as { assets?: { from: string; to: string }[] } | null)?.assets ?? []);
  if (viewer.isCommissioner || involvedIn(assets).some((f) => viewer.franchiseIds.includes(f))) return [...thread];
  return thread.filter((m) => !(m.kind === "note" && m.by !== "system"));
}

/** When a manager may vote on a trade: it is under a league vote that has not closed (TR1, tradeVoteClosed), and no team they run (the acting one or its siblings) is in it. */
export function mayVoteOnTrade(o: { mine: string | null; teams: readonly string[]; underReview: boolean; reviewMode: string | null | undefined; siblings?: readonly string[]; voteClosed?: boolean }): boolean {
  return o.underReview && o.reviewMode === "vote" && !o.voteClosed && !!o.mine && ![o.mine, ...(o.siblings ?? [])].some((f) => o.teams.includes(f));
}

/**
 * What the acting team may do with a trade: the trade page's Accept, Counter, Decline, Withdraw and Vote. An offer past
 * its deadline takes no answer; an offer the commissioner sent for others has no proposer to withdraw it; only a team
 * outside the deal votes, and a manager with another team in it votes from none (`siblings`: every team they run), as
 * the engine's voteOnTrade refuses.
 */
export function tradeActions(
  t: { status: string; proposerFranchiseId: string; acceptances: readonly string[]; payload?: unknown },
  o: { mine: string | null; teams: readonly string[]; expired: boolean; underReview: boolean; reviewMode: string | null | undefined; siblings?: readonly string[]; voteClosed?: boolean },
) {
  const open = t.status === "offered" && !o.expired;
  // The proposer answers nothing (respec Must Fix 4): it can only Withdraw. After a commissioner edit it accepts again.
  const answers = open && !!o.mine && o.teams.includes(o.mine) && !isOwnOffer(t, o.mine);
  return {
    accept: open && !!o.mine && o.teams.includes(o.mine) && !t.acceptances.includes(o.mine),
    counter: answers,
    decline: answers,
    withdraw: t.status === "offered" && !!o.mine && t.proposerFranchiseId === o.mine && !(t.payload as { byCommissioner?: boolean } | null)?.byCommissioner,
    vote: mayVoteOnTrade(o),
  };
}

/**
 * Is this the team's own offer (respec Must Fix 4)? The proposer never counters or declines it, only withdraws. An offer
 * the commissioner made for a team is that team's to answer: it never agreed to it.
 */
export function isOwnOffer(t: { proposerFranchiseId: string; payload?: unknown }, franchiseId: string | null | undefined): boolean {
  return !!franchiseId && t.proposerFranchiseId === franchiseId && !(t.payload as { byCommissioner?: boolean } | null)?.byCommissioner;
}

/**
 * The team an offer is from (respec Must Fix 5): the proposing team, or for an offer the commissioner made, the team it
 * was made for (`payload.madeFor`). Null for an older offer between other teams that named no team: it reads "Proposed
 * by the commissioner". Pair it with `byCommissioner` for "Made by the commissioner".
 */
export function proposedByOf(t: { proposerFranchiseId: string; payload?: unknown }): string | null {
  const p = (t.payload ?? {}) as { byCommissioner?: boolean; madeFor?: string | null };
  if (!p.byCommissioner) return t.proposerFranchiseId;
  return p.madeFor ? String(p.madeFor) : null;
}

/**
 * Does a stored trade skip the gates a commissioner may override (the trade limits at accept and execution, Team
 * Permissions at execution)? Only a commissioner's offer between other teams (TRADE-2). One sent as the commissioner
 * with the commissioner's own team in it (`ownTeamInDeal`, respec Must Fix 5) runs every gate, as any manager's does.
 */
export function commissionerGatesOff(payload: unknown): boolean {
  const p = (payload ?? {}) as { byCommissioner?: boolean; ownTeamInDeal?: boolean };
  return !!p.byCommissioner && !p.ownTeamInDeal;
}

/** Does this team comment on the trade as itself (it is in the deal)? Otherwise a commissioner comments as the commissioner. */
export function commentsAsTeam(t: { payload?: unknown }, franchiseId: string | null | undefined): boolean {
  return !!franchiseId && involvedIn(((t.payload as { assets?: { from: string; to: string }[] } | null)?.assets ?? [])).includes(franchiseId);
}

/**
 * Who may post on a trade's thread (respec Must Fix 11): while it is open or accepted, a team in it, or any commissioner
 * of the league, who used to get a comment box that always failed. The trade page's `can.comment`; the route agrees.
 */
export function mayCommentOnTrade(t: { status: string; payload?: unknown }, viewer: { franchiseIds: readonly string[]; isCommissioner: boolean }): boolean {
  if (t.status !== "offered" && t.status !== "accepted") return false;
  return viewer.isCommissioner || viewer.franchiseIds.some((f) => commentsAsTeam(t, f));
}

/** The refusal for a proposer that tries to counter or decline its own offer. */
export const OWN_OFFER_ANSWER = "You made this offer, so you cannot counter or decline it. Withdraw it instead.";

/**
 * A team short of the FAAB or cap room a deal sends, as a sentence naming it (respec Should Fix 10; it used to read
 * "giver has 3 FAAB and this deal sends 5"). `settled`: the deal was already agreed, so the team "no longer has" it.
 */
export function tradeMoneyShort(o: { team: string; what: "FAAB" | "cap room"; unit: string; have: number; sending: number; season?: number | null; settled?: boolean }): string {
  const amount = `${o.unit}${o.sending}${o.what === "FAAB" ? " FAAB" : " of cap room"}${o.season ? ` for ${o.season}` : ""}`;
  return o.settled
    ? `${o.team} no longer has the ${amount} this trade sends.`
    : `${o.team} has ${o.unit}${Math.max(0, o.have)}${o.what === "FAAB" ? " FAAB" : " of cap room"}${o.season ? ` for ${o.season}` : ""} left, not the ${amount.replace(/ for \d+$/, "")} this trade sends.`;
}

/** The adds version of tradeMoneyShort: "Harbor Hawks has 3 adds left, not the 5 adds this trade sends." */
export function tradeAddsShort(o: { team: string; have: number; sending: number; season?: number | null; settled?: boolean }): string {
  const year = o.season ? ` for ${o.season}` : "";
  return o.settled
    ? `${o.team} no longer has the ${addsText(o.sending)}${year} this trade sends.`
    : `${o.team} has ${addsText(Math.max(0, o.have))}${year} left, not the ${addsText(o.sending)} this trade sends.`;
}

/** What an action on a trade that is no longer open says (never "trade is accepted"). */
export function tradeStateMessage(status: string): string {
  const said: Record<string, string> = {
    offered: "This offer is still open.",
    accepted: "This trade was already accepted.",
    executed: "This trade already went through.",
    declined: "This offer was declined.",
    countered: "This offer was countered. Answer the counter instead.",
    withdrawn: "This offer was withdrawn.",
    expired: "This offer has expired.",
    vetoed: "This trade was vetoed.",
    reversed: "This trade was reversed.",
    closed: "This offer was closed because a player in it moved.",
    taken: "Another team accepted this package first.",
  };
  return said[status] ?? "This trade can no longer be changed.";
}

/**
 * One state per chip (respec, D-States board): the trade's state as the viewer reads it. `waitingOnYou` and
 * `waitingOnThem` split an open offer by whether the viewer's team still has to answer; an accepted trade is under a
 * league vote or the commissioner's review until it is final, then goes through tonight or waits for next week's lineups
 * (`heldForWeek`, with the date in `effectiveOn`). Closed offers map one to one; one a moved player closed (or another
 * team took first) is `closedPlayerMoved`.
 */
export const TRADE_FLOW_STATUSES = ["waitingOnYou", "waitingOnThem", "countered", "leagueVote", "commissionerReview", "goesThroughTonight", "heldForWeek", "done", "declined", "withdrawn", "expired", "closedPlayerMoved", "vetoed", "reversed"] as const;
export type TradeFlowStatus = typeof TRADE_FLOW_STATUSES[number];

export function tradeFlowStatus(
  t: { status: string; acceptances?: readonly string[] | null; payload?: unknown },
  o: { mine: string | null; teams: readonly string[]; expired: boolean; underReview: boolean; reviewMode: string | null | undefined },
): TradeFlowStatus {
  const p = (t.payload ?? {}) as { effectiveOn?: string | null; heldFor?: string | null };
  switch (t.status) {
    case "offered":
      if (o.expired) return "expired";
      return o.mine && o.teams.includes(o.mine) && !(t.acceptances ?? []).includes(o.mine) ? "waitingOnYou" : "waitingOnThem";
    case "accepted":
      if (p.effectiveOn) return p.heldFor === "week" ? "heldForWeek" : "goesThroughTonight";
      if (o.underReview) return o.reviewMode === "vote" ? "leagueVote" : "commissionerReview";
      return "goesThroughTonight";
    case "executed": return "done";
    case "countered": return "countered";
    case "declined": return "declined";
    case "withdrawn": return "withdrawn";
    case "vetoed": return "vetoed";
    case "reversed": return "reversed";
    case "closed": case "taken": return "closedPlayerMoved";
    default: return "expired";
  }
}

/**
 * A problem that stops a send, an accept or a counter before the tap (respec Must Fix 6): the trade page and the preview
 * list them so a button stays off until they clear. `fix` says what clears it, where one thing does.
 */
export type TradeBlockerKind = "deadline" | "locked" | "tradesOff" | "cap" | "roster" | "moved" | "inAnotherTrade" | "faab" | "limit" | "rule";
export interface TradeBlocker { kind: TradeBlockerKind; message: string; fix?: string; franchiseId?: string }

/** Enough of an asset to compare two deals. */
type DealAsset = { kind: string; from: string; playerId?: string | null; pickId?: string | null; otherPickId?: string | null };
/**
 * The first player or pick two deals both move (respec Must Fix 2): the same team's player (traded or dropped), or the
 * same pick (traded or named in a swap). Null when they share nothing.
 */
export function sharedDealAsset(a: readonly DealAsset[], b: readonly DealAsset[]): { playerId: string; from: string } | { pickId: string } | null {
  const players = (d: readonly DealAsset[]) => d.filter((x) => (x.kind === "player" || x.kind === "drop") && x.playerId).map((x) => ({ playerId: String(x.playerId), from: String(x.from) }));
  const picks = (d: readonly DealAsset[]) => d.flatMap((x) => (x.kind === "pick" ? [x.pickId] : x.kind === "swap" ? [x.pickId, x.otherPickId] : [])).filter((x): x is string => !!x).map(String);
  const theirs = players(b);
  for (const p of players(a)) if (theirs.some((q) => q.playerId === p.playerId && q.from === p.from)) return p;
  const theirPicks = new Set(picks(b));
  for (const id of picks(a)) if (theirPicks.has(id)) return { pickId: id };
  return null;
}

/** Players the receiving team must drop to fit after a deal: how far over its ceiling it lands (trade engine plan 1.4). */
export function dropsToFit(r: { after: number; max: number }): number {
  return Math.max(0, r.after - r.max);
}

/**
 * A trade as every trade screen shows it. One
 * value, this league's dollars: what each player earned this season (`earned`) and, where Frank has next season's
 * projection, what he is projected to earn (`projected`), both priced with the league's own scoring. Picks are
 * listed with no price. Side totals add the players only. Built by server/hosted/tradeValues.ts tradeDollars.
 */
export interface DealDollars { dollars: number; rank: number }
export interface TradeDealAsset {
  kind: "player" | "pick" | "swap" | "faab" | "cap_space" | "cash" | "drop" | "adds";
  from: string; to: string;
  /** The line the asset reads as: the player's name, "2028 Round 2", "$5 FAAB". */
  label: string;
  /** A second line: a pick's projected slot and where it came from, a condition, a season. */
  detail: string | null;
  playerId?: string; pickId?: string;
  team?: string | null; positions?: string[]; pitcher?: boolean; minors?: boolean;
  age?: number | null; eta?: string | number | null;
  /** This season's line in the league's own categories (hitCats or pitCats). */
  stats?: Record<string, number | null>;
  /** The same season's standard line (a pitcher's innings, a points league's columns). */
  line?: Record<string, number | null> | null;
  prospect?: { rank: number; sources: number } | null;
  earned?: DealDollars | null;
  projected?: DealDollars | null;
  /** The trade page adds these (salary, value when acquired, roster slot). */
  contract?: { salary: number; /** A contract league: the years left on his deal ("3 Years Left"), which a trade carries unchanged. */ years?: string | null } | null;
  since?: { dollars: number } | null;
  onIl?: boolean; inMinors?: boolean;
  /** The slot he fills on the roster he is on now ("OF", "bench"). */
  slot?: string | null;
  /** Pick round, for the tile (R2). */
  round?: number;
}
export interface TradeDealSide {
  franchiseId: string; name: string;
  gets: TradeDealAsset[]; sends: TradeDealAsset[]; drops: TradeDealAsset[];
  /** Players' dollars in and out, whole dollars. `projected` is null without Frank's next-season set. */
  in: { earned: number; projected: number | null };
  out: { earned: number; projected: number | null };
}
export interface TradeDollars {
  /** The season the earned dollars describe, and the season projected (null when Frank has none for it yet). */
  seasons: { earned: number; projected: number | null };
  hitCats: string[]; pitCats: string[];
  teams: TradeDealSide[];
}
export type DealBasis = "earned" | "projected";

/** The deal meter's head on every trade screen: the side totals add the players only. */
export const DEAL_METER_TITLE = "Players' Dollars";
/** A basis as the trade screens name it: "2026 $ Earned" or "2027 Projected $" (earned when Frank has no next season). */
export const dealBasisLabel = (deal: Pick<TradeDollars, "seasons">, basis: DealBasis): string =>
  (basis === "projected" && deal.seasons.projected != null ? `${deal.seasons.projected} Projected $` : `${deal.seasons.earned} $ Earned`);
/** The line under the meter while it reads Frank's projection. */
export const dealProjectedNote = (season: number): string => `The ${season} projection, priced with this league's scoring.`;
