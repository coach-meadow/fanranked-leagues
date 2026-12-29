/**
 * The iPhone app's API contract: every /api/app/v1 answer as a zod schema, plus the
 * types the server maps into. A shipped app cannot be hot-fixed, so this file is a public contract: additive changes
 * only, a breaking change means /api/app/v2 (AGENTS.md). appApi.test.ts pins every field.
 *
 * Website response shapes never pass through here. server/mobile/appViews.ts maps domain values into these DTOs and
 * the route sends the schema's output, so a key nobody declared cannot reach a phone.
 *
 * Enums can grow, which is additive here: the app decodes each one with an unknown case.
 */
import { z } from "zod";
import { HOSTED_FORMATS } from "../hosted/hostedFormats";
import { APNS_TOKEN } from "../hosted/liveActivity";
import { SCORING_STYLES } from "../hosted/standings";
import { AppPlayersFiltersSchema } from "./appApiPlayers";
import { PHASE_LABELS, type Phase } from "../hosted/calendar";
import { MAX_ALT_DROPS, MAX_GROUP_ADDS, MAX_ORDERED_CLAIMS } from "../hosted/claimGroups";
import type { LineupCadence } from "../hosted/rules";
import { AppDraftCommishSchema } from "./appApiDraftCommishCan";
import { AppMatchupExtrasSchema } from "./appApiMatchupExtras";
import { AppDraftSleepSchema } from "./appApiDraftSleep";
import { AppPlayerCardRankingsSchema } from "./appApiPlayerRanks";
import { PLAYER_NOTE_MAX } from "../hosted/playerNotes";
import { AppPlayerFrankSchema, AppPlayerProjectedSchema } from "./appApiPlayerFrank";

/** The lineup cadences (shared/hosted/rules.ts LINEUP_CADENCES), as a tuple zod can read. */
const APP_LINEUP_CADENCES = ["daily", "weekly", "period"] as const satisfies readonly LineupCadence[];

export const APP_API_PREFIX = "/api/app/v1";

export const timestamp = z.string().datetime({ offset: true });
export const url = z.string().url();
export const count = z.number().int().nonnegative();
const version = z.string().regex(/^\d+\.\d+\.\d+$/);

// ── Errors ───────────────────────────────────────────────────────────────────

/** Every non-2xx answer: `error` is plain copy a screen may show, `code` is what the app branches on when present. */
export const AppErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  /** True when sending the same request again is safe and may finish the job. */
  retry: z.boolean().optional(),
});
export type AppError = z.infer<typeof AppErrorSchema>;

/** 423 from the draft state read: the room has not opened for this member yet. */
export const AppDraftRoomClosedSchema = z.object({ error: z.string(), code: z.literal("draft_room_closed"), opensAt: timestamp, scheduledAt: timestamp });
export type AppDraftRoomClosed = z.infer<typeof AppDraftRoomClosedSchema>;

// ── POST /account/delete ───────────────────────────

/** A 401 on a retry means an earlier run took it, so read that as done too: */
export const AppAccountDeletedSchema = z.object({
  deleted: z.literal(true),
  message: z.string(),
  /** Null with no paid plan. Renewal is stopped either way; endsAt is the last paid day, when Stripe gave one. */
  subscription: z.object({ subscriptions: z.number().int(), endsAt: timestamp.nullable() }).nullable(),
  /** Shared leagues this person was connected to that passed to another member. */
  sharedLeaguesHandedOver: z.number().int(),
});
export type AppAccountDeleted = z.infer<typeof AppAccountDeletedSchema>;

// ── GET /config ──────────────────────────────────────────────────────────────

const versions = z.object({ minVersion: version, latestVersion: version });
export const AppConfigSchema = z.object({
  /** Below this the app stops and asks for an update. */
  minVersion: version,
  /** Above the running version the app offers an update. */
  latestVersion: version,
  /**
   * Each phone's own pair, read in place of the two above by a build that knows it (added Dec 24 2026, optional): the
   * two apps ship on their own schedules, so retiring an old iPhone build must not stop every Android one.
   */
  platforms: z.object({ ios: versions, android: versions }).optional(),
  /** Everything the app opens in the browser. V1 sells nothing: Pro goes to `pricing`. */
  links: z.object({ pricing: url, privacy: url, terms: url, support: url }),
  /** Screens that stay hidden until the server says they work. */
  /** `lineupWrites`: the lineup move, Start Active, copy forward, auto-start and watchlist routes exist. */
  /** `history`: the League History routes exist (seasons, teams, season parts, Record Book, trade history). */
  /** `playerCard`: GET /leagues/:id/players/:playerId exists. */
  /** `dynasty`: the Dynasty reads exist (keepers, draft picks, Dynasty Power, Keeper Market, Keeper Outlook). */
  /** `trades`: the trade reads exist. */
  /** `standingsPages`: the Categories, team Schedule, bracket, Schedule Luck and Power Rankings routes exist. */
  /** `commissionerTools`: the note, league message, invite and trade review routes exist (appApiHome.ts). */
  /** `tradeWrites`: propose, preview, the trade roster, the block, accept, decline, counter, withdraw, vote and comment routes exist. */
  /** `draftWrites`: the Draft Room's pick, nominate, bid, queue, chat and reaction routes exist. */
  /** `joinLeague`: the Join League preview, join and claim routes exist. `alerts`: the league alerts and badges routes exist. */
  /** `inbox`: the notifications inbox routes exist (GET /notifications, /notifications/unread-count, POST /notifications/read). */
  /** `chat`: League Chat (appApiChat.ts). True only while `chatSafety` is, so chat never shows without report and block. */
  /** `demoLeagues`: the Demo Leagues routes exist (appApiDemo.ts); show the demo screens. Who may start one is `/me`'s `demoLeagues.canCreate`. */
  /** `ads`: paid ads in the row at the very bottom of a page. `proCard`: FanRanked's own card for Pro in that row. Free members only; added Dec 22 2026, optional like `demoLeagues`. */
  /** Added Nov 9 2026 after the app shipped, so optional in the contract (read a missing one as false); every answer from then on fills it. */
  features: z.object({ chatSafety: z.boolean(), accountDeletion: z.boolean(), liveActivity: z.boolean(), lineupWrites: z.boolean(), history: z.boolean(), playerCard: z.boolean(), dynasty: z.boolean(), trades: z.boolean(), standingsPages: z.boolean(), commissionerTools: z.boolean(), tradeWrites: z.boolean(), draftWrites: z.boolean(), joinLeague: z.boolean(), alerts: z.boolean(), inbox: z.boolean(), chat: z.boolean(), demoLeagues: z.boolean().optional(), ads: z.boolean().optional(), proCard: z.boolean().optional() }),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;

// ── GET /me ──────────────────────────────────────────────────────────────────

export const AppProSchema = z.object({
  /** Pro features are on: a subscriber, a manager with a seat from Pro for the Whole League, or a site admin. */
  active: z.boolean(),
  /** A paying, trialing or in-grace subscriber. */
  subscriber: z.boolean(),
  /** The billing status as stored ("active", "trialing", "past_due", "canceled"), null for someone who never subscribed. */
  status: z.string().nullable(),
  /** When the paid period ends; for past_due, when the grace ends. */
  periodEndsAt: timestamp.nullable(),
});
export type AppPro = z.infer<typeof AppProSchema>;

/**
 * Demo Leagues (appApiDemo.ts): may this account start one now, and how many it holds. `canCreate` is the whole answer
 * for the Start a Demo League button: a tester on the list may always start up to `cap`; any other account may start
 * one only while the server's switch is on. `count` is the live demo leagues this account started (0 while `cap` is 0),
 * `cap` its limit.
 */
export const AppDemoAccessSchema = z.object({ canCreate: z.boolean(), count, cap: count, tester: z.boolean() });
export type AppDemoAccess = z.infer<typeof AppDemoAccessSchema>;

export const AppMeSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  displayName: z.string().nullable(),
  username: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  memberSince: timestamp.nullable(),
  pro: AppProSchema,
  /**
   * An admin suspended this member from posting (/admin/chat-reports): every write others read answers 403 `suspended`.
   * Read fresh on every call, so a suspension or a lift shows at once; false when the read fails, as the guard does.
   */
  chatSuspended: z.boolean(),
  /** The copy the 403 `suspended` carries, to show where the composer sits; null when not suspended. */
  chatSuspendedMessage: z.string().nullable(),
  /** Added Nov 9 2026, so optional in the contract; every answer from then on fills it. Demo Leagues access (above). */
  demoLeagues: AppDemoAccessSchema.optional(),
  /**
   * Added Dec 11 2026, so optional in the contract; every answer from then on fills it, true or false. True only
   * for an address on ADMIN_EMAILS. The app shows its Admin section from it (the league lookup, GET /admin/leagues/:id,
   * and view-as through the x-fr-view-as headers); the server checks every admin call itself, so it unlocks nothing.
   */
  admin: z.boolean().optional(),
});
export type AppMe = z.infer<typeof AppMeSchema>;

// ── GET and PATCH /me/preferences ────────────────────────────────────────────

/**
 * The account's own switches, across every league and phone (shared/account/appPreferences.ts). `alerts` are master
 * switches for phone pushes: one off stops that kind in every league, over the league's own switches (GET
 * /leagues/:id/alerts); the inbox and email are not affected. lineup: lineup locks, lineup gaps, the IL, call-ups, pick
 * and entry reminders. trades: every trade notice. waivers: claim results, FAAB changes, a watched player dropped.
 * draft: the draft clock, the draft starting, pausing or finishing, the hour-before reminder, auction lots. chat:
 * @mentions and commissioner messages. `display` is how the app draws things; the server only keeps it. Every key is
 * always present; a key added later is additive.
 */
export const AppPreferencesSchema = z.object({
  alerts: z.object({ lineup: z.boolean(), trades: z.boolean(), waivers: z.boolean(), draft: z.boolean(), chat: z.boolean() }),
  display: z.object({ scorebug: z.boolean() }),
});
export type AppPreferencesDto = z.infer<typeof AppPreferencesSchema>;

/** PATCH merges: only the keys sent change, the rest keep their value. */
export const AppPreferencesEditSchema = z.object({
  alerts: z.object({ lineup: z.boolean().optional(), trades: z.boolean().optional(), waivers: z.boolean().optional(), draft: z.boolean().optional(), chat: z.boolean().optional() }).optional(),
  display: z.object({ scorebug: z.boolean().optional() }).optional(),
});
export type AppPreferencesEdit = z.infer<typeof AppPreferencesEditSchema>;

// ── POST /screens ────────────────────────────────────────────────────────────

/**
 * A screen the app just showed, for FanRanked's own usage counts (shared/mobile/appScreens.ts holds the names). `screen`
 * is left out when the app goes to the background and only has time to report; a name the server doesn't know is dropped,
 * never an error. `sessionId` is a UUID the app keeps until it has been away for 30 minutes; `seconds` is the time in front
 * since the last report. An app that calls this sends `x-app-screens: 1` on every request.
 */
export const AppScreenReportSchema = z.object({
  screen: z.string().max(40).optional(),
  sessionId: z.string().uuid(),
  seconds: z.number().min(0).max(86_400).optional(),
});
export type AppScreenReport = z.infer<typeof AppScreenReportSchema>;

// ── POST /ads ────────────────────────────────────────────────────────────────

/**
 * The ad row at the bottom of a page was seen or tapped: a paid ad or FanRanked's own card for Pro. `screen` is a name from
 * shared/mobile/appScreens.ts; one the server doesn't know is dropped, never an error.
 */
export const AppAdReportSchema = z.object({
  ad: z.enum(["paid", "proCard"]),
  event: z.enum(["seen", "tapped"]),
  screen: z.string().max(40),
});
export type AppAdReport = z.infer<typeof AppAdReportSchema>;

// ── GET /leagues ─────────────────────────────────────────────────────────────

export const AppRecordSchema = z.object({ w: count, l: count, t: count });
export type AppRecord = z.infer<typeof AppRecordSchema>;

export const AppLeagueTeamSchema = z.object({ id: z.string(), name: z.string(), logoUrl: url.nullable() });

/**
 * The team's place. A head-to-head league fills `record`, a points or rotisserie league fills `points` and
 * `leaderPoints`, and a Long Ball pool counts `points` in feet (`unit`).
 */
export const AppStandingSchema = z.object({
  rank: z.number().int().positive(),
  of: count,
  record: AppRecordSchema.nullable(),
  points: z.number().nullable(),
  leaderPoints: z.number().nullable(),
  unit: z.enum(["pts", "ft"]).nullable(),
});
export type AppStanding = z.infer<typeof AppStandingSchema>;

/** This week's game; null in Season Points and Rotisserie, which have none. */
export const AppThisWeekSchema = z.object({
  week: count,
  opponent: z.object({
    name: z.string(),
    logoUrl: url.nullable(),
    rank: z.number().int().positive().nullable(),
    record: AppRecordSchema.nullable(),
  }),
  /** Categories won in a categories league, points in a points league. */
  mine: z.number(),
  theirs: z.number(),
  ties: z.number(),
  scoring: z.enum(["categories", "points"]),
  live: z.boolean(),
});
export type AppThisWeek = z.infer<typeof AppThisWeekSchema>;

export const AppLeagueDraftSchema = z.object({
  id: z.string(),
  status: z.string().nullable(),
  at: timestamp.nullable(),
  /** The team's slot in round one. */
  pick: z.number().int().positive().nullable(),
});

export const AppLeagueNextSchema = z.object({
  kind: z.enum(["lineup", "draft", "pick", "entries"]),
  at: timestamp,
  label: z.string(),
  detail: z.string().nullable(),
});

export const AppLeagueCardSchema = z.object({
  /** Unique per card: a manager with two teams in a league gets two cards with one league `id`. */
  key: z.string(),
  id: z.string(),
  number: z.number().int().positive().nullable(),
  name: z.string(),
  seasonYear: z.number().int(),
  /** dynasty, keeper, redraft, guillotine, best_ball, a fun format, or the football draft. */
  type: z.enum([...HOSTED_FORMATS, "fb_playoff_draft"]),
  typeLabel: z.string(),
  /** One of the five scoring formats; null for a format outside them. */
  format: z.enum(SCORING_STYLES).nullable(),
  formatLabel: z.string().nullable(),
  /** Setup, predraft, drafting, in_season, offseason, complete. */
  state: z.string(),
  group: z.enum(["in_season", "october", "setting_up", "done"]),
  teamCount: count,
  seats: z.object({ claimed: count, members: count }),
  isCommissioner: z.boolean(),
  /** The member hid this league, or it closed long enough ago to fold away. The deck sinks both. */
  hidden: z.boolean(),
  finished: z.boolean(),
  sandbox: z.boolean(),
  /** False: this league opens at `webUrl`. */
  opensInApp: z.boolean(),
  /**
   * True: this build of the app plays the league itself, Guillotine and Best Ball included (GET /leagues/:id/format
   * says what to show). False: open `webUrl`. Added Nov 16 2026, so optional in the contract; a build that knows it
   * reads it in place of `opensInApp`, which keeps its old answer so an older build still hands those leagues to the
   * website.
   */
  playsInApp: z.boolean().optional(),
  webUrl: url,
  /** The member's team; null for a commissioner without one. */
  team: AppLeagueTeamSchema.nullable(),
  /** Teams the member runs in this league. Above one, requests name the team with x-franchise-id. */
  teamsRun: count,
  /** The newest season this team won the league. */
  titleSeason: z.number().int().nullable(),
  standing: AppStandingSchema.nullable(),
  thisWeek: AppThisWeekSchema.nullable(),
  draft: AppLeagueDraftSchema.nullable(),
  next: AppLeagueNextSchema.nullable(),
  chat: z.object({ lastAt: timestamp.nullable(), recent: count }),
  /**
   * A Demo League (appApiDemo.ts): a private test league on its own movable 2026 clock, bots on every other team. The
   * card shows a "Demo" tag. Added Nov 9 2026, so optional in the contract; every answer from then on fills it.
   */
  demo: z.boolean().optional(),
});
export type AppLeagueCard = z.infer<typeof AppLeagueCardSchema>;

export const AppLeaguesSchema = z.object({ leagues: z.array(AppLeagueCardSchema), serverNow: timestamp });
export type AppLeagues = z.infer<typeof AppLeaguesSchema>;

// ── GET /drafts/:id/state ────────────────────────────────────────────────────

export const AppDraftTeamSchema = z.object({
  id: z.string(),
  name: z.string(),
  abbrev: z.string().nullable(),
  logoUrl: url.nullable(),
  /** No manager holds this team. */
  open: z.boolean(),
  mine: z.boolean(),
  /** The team's picks go in by themselves. */
  autoDraft: z.boolean(),
  /** The manager's name: the member in the seat, or an imported league's nickname for an open one; null with neither. */
  owner: z.string().nullable(),
  /**
   * Why the team is on Auto-Draft: `chosen` (its manager, or the commissioner for it, switched it on),
   * `missed` (its clock ran out), `open` (no manager, so its picks go in after the Auto-Draft countdown); null when it
   * is not. Added after the app shipped, so optional in the contract; every answer from then on fills it.
   */
  autoDraftReason: z.enum(["chosen", "missed", "open"]).nullable().optional(),
  /**
   * On auto-pick, and why: autoDraftReason's reasons, or `queue`
   * (Auto-Pick From My Queue is on: the top queued player goes in the moment the team is up); null when someone picks
   * by hand. Same as the presence read's autoPick. Optional in the contract, as autoDraftReason.
   */
  autoPick: z.enum(["chosen", "missed", "open", "queue"]).nullable().optional(),
  /**
   * The reader may switch this team's Auto-Draft now: POST /drafts/:id/auto-draft with `{ on, franchiseId }`. True for
   * the reader's own teams, and for every team for the commissioner or a co-commissioner; false once the draft is over,
   * in an offline draft and in a sample league. Added Dec 5 2026, so optional in the contract (read a missing one as false).
   */
  canSetAutoDraft: z.boolean().optional(),
});

export const AppDraftPlayerSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  team: z.string().nullable(),
  positions: z.array(z.string()),
});

export const AppDraftPickSchema = z.object({
  pickNo: z.number().int().positive(),
  /** Round 0 is a keeper loaded into an auction. */
  round: count,
  slotInRound: z.number().int().positive(),
  franchiseId: z.string(),
  playerId: z.string(),
  /** user, autopick, commissioner, keeper. */
  madeBy: z.string(),
  /** The winning bid; null in a snake draft. */
  bid: z.number().nullable(),
  /**
   * Added Nov 14 2026, so optional in the contract: filled on an auction's won lots (keepers loaded in at their price
   * included), left out of a snake draft's picks. `price` is what the team paid (the same as `bid`); `value` is Frank's
   * Proj $ for the draft's season, the number the room's keeper panel prices players from; `surplus` is value less
   * price, to the cent. `value` and `surplus` are null for a player Frank has no dollars for.
   */
  price: z.number().optional(),
  value: z.number().nullable().optional(),
  surplus: z.number().nullable().optional(),
});

export const AppDraftCurrentPickSchema = z.object({
  pickNo: z.number().int().positive(),
  round: z.number().int().positive(),
  slotInRound: z.number().int().positive(),
  /** Who is on the clock, which differs from `originalFranchiseId` on a traded pick. */
  franchiseId: z.string(),
  originalFranchiseId: z.string(),
});

export const AppDraftTradedPickSchema = z.object({ pickNo: z.number().int().positive(), franchiseId: z.string(), originalFranchiseId: z.string() });

export const AppAuctionLotSchema = z.object({
  state: z.enum(["nominating", "bidding"]),
  lotNo: z.number().int().positive(),
  /** Whose turn it is to nominate. */
  nominator: z.string().nullable(),
  playerId: z.string().nullable(),
  nominatedBy: z.string().nullable(),
  /** In a sealed auction this stays the opening bid until the lot closes. */
  price: z.number(),
  /** Always null while a sealed lot is open. */
  leader: z.string().nullable(),
  bidders: count,
  deadline: timestamp.nullable(),
  /** The viewer's own max and nobody else's. */
  myMax: z.number().nullable(),
  /**
   * Added Dec 1 2026, so optional in the contract; every state answer from then on sends it. The lowest bid the viewer may
   * make on this lot now, as the website's bid box starts at (`lowestNextBid` in shared/hosted/auction.ts). Null when the
   * viewer may not bid on it: no team, the lot is not taking bids, or an open auction where the viewer has the high bid
   * (the high bid does not bid against itself, so the app hides the bid box). Older answers left it out; then the app
   * keeps its own reckoning.
   */
  minNextBid: z.number().nullable().optional(),
});

export const AppAuctionBookSchema = z.object({ franchiseId: z.string(), spent: z.number(), filled: count, left: z.number(), maxBid: z.number() });

export const AppDraftAuctionSchema = z.object({
  budget: z.number(),
  minBid: z.number(),
  increment: z.number(),
  nominationClockSeconds: z.number(),
  bidClockSeconds: z.number(),
  /** Roster spots each team fills. */
  spots: count,
  /**
   * Added Dec 1 2026, so optional in the contract; every state answer from then on sends it. How bids work: "open" (the standard: every bid is the price, the high bid wins at what it bid, and the team with the high bid
   * cannot raise itself), "proxy" (a bid is a hidden max, and the winner pays one step over the next-best max) or
   * "sealed" (one hidden bid per team, `format` "sealed" too). Auctions saved before Dec 1 say "proxy". Read it as plain
   * text, so a new way of bidding needs no app release.
   */
  bidding: z.string().optional(),
  /**
   * Added Dec 1 2026, so optional in the contract; every state answer from then on sends it. The room's words for the bid
   * box under this bidding: `label` names the box ("Your Bid", "Your Max", "Your Sealed Bid"), `note` sits under it.
   */
  bidBox: z.object({ label: z.string(), note: z.string() }).optional(),
  lot: AppAuctionLotSchema.nullable(),
  books: z.array(AppAuctionBookSchema),
});

export const AppDraftMineSchema = z.object({
  /** The team this snapshot was read for; x-franchise-id picks among `franchiseIds`. */
  franchiseId: z.string().nullable(),
  franchiseIds: z.array(z.string()),
  isCommissioner: z.boolean(),
  /** Player ids, top first. */
  queue: z.array(z.string()),
  watchlist: z.array(z.string()),
  /** The old "auto-pick from my queue" switch. Still saved and sent back, but no pick reads it: when the
   *  clock runs out the queue always goes first, then the best available. `instantPick` is the one switch left.
   */
  autopickEnabled: z.boolean(),
  /** Draft the top of the queue the moment the team comes on the clock. */
  instantPick: z.boolean(),
  /** The Auto-Draft switch: on, and why ("chosen" by the manager, or "missed" a clock). */
  autoDraft: z.boolean(),
  autoDraftReason: z.string().nullable(),
});

export const AppDraftStateSchema = z.object({
  id: z.string(),
  leagueId: z.string(),
  leagueName: z.string(),
  status: z.enum(["scheduled", "active", "paused", "complete"]),
  /** Startup, rookie, supplemental, reserve. */
  type: z.string(),
  mode: z.enum(["live", "slow", "offline"]),
  format: z.enum(["snake", "auction", "sealed"]),
  /** Snake, linear, a third-round reversal ("3rr"), or a reversal at another round ("rev5"). */
  pickOrder: z.union([z.enum(["snake", "linear", "3rr"]), z.string().regex(/^rev\d+$/)]),
  rounds: count,
  totalPicks: count,
  scheduledAt: timestamp.nullable(),
  startedAt: timestamp.nullable(),
  completedAt: timestamp.nullable(),
  clock: z.object({
    /** The absolute end of the running clock; null while none runs. Count down from `serverNow`, not the device clock. */
    deadline: timestamp.nullable(),
    serverNow: timestamp,
    pickClockSeconds: count,
    /**
     * Added Nov 15 2026, so optional in the contract; every state answer from then on sends it. A slow draft's daily sleep
     * window (appApiDraftSleep.ts), null for a draft whose clock never sleeps.
     */
    sleep: AppDraftSleepSchema.nullable().optional(),
  }),
  /** The pick on the clock; null in an auction, where `auction.lot` says what is up. */
  currentPick: AppDraftCurrentPickSchema.nullable(),
  /** Team ids in round-one order. */
  order: z.array(z.string()),
  teams: z.array(AppDraftTeamSchema),
  picks: z.array(AppDraftPickSchema),
  tradedPicks: z.array(AppDraftTradedPickSchema),
  /** Every player id that appears in this snapshot. */
  players: z.record(z.string(), AppDraftPlayerSchema),
  auction: AppDraftAuctionSchema.nullable(),
  /**
   * Added Nov 14 2026, so optional in the contract; every answer from then on fills it. What each pick is worth in the
   * league's own pick pricing, by overall pick number (as a string key), as the website's room reads it ("worth $12.5"
   * beside the pick on the clock). Empty for a startup draft and in a league that prices no picks.
   */
  pickValues: z.record(z.string(), z.number()).optional(),
  mine: AppDraftMineSchema,
  /**
   * Added Nov 14 2026, so optional in the contract; every state answer from then on fills it. The commissioner's tools for
   * this draft (appApiDraftCommishCan.ts); null for anyone who does not run the league.
   */
  commish: AppDraftCommishSchema.nullable().optional(),
  /**
   * Added Nov 27 2026, so optional in the contract; every state answer from then on sends it. An auction held in person
   * (`mode` "offline" with `format` "auction"): no lot opens, no clock runs and nobody nominates or bids, so the room shows
   * this note in place of the block, the bid controls and the nomination queue. `title` is the bold opening, then `lead`,
   * then `body`, which is worded for the reader (the commissioner enters the results; everyone else watches the board
   * fill in). Null for every other draft, and once the auction is complete.
   */
  inPerson: z.object({ title: z.string(), lead: z.string(), body: z.string() }).nullable().optional(),
  /**
   * Open `path` with the bearer header and `?after=<cursor>`. Everything in this snapshot is at least as new as
   * `cursor`, so replaying the events after it misses nothing.
   */
  stream: z.object({ cursor: count, path: z.string() }),
});
export type AppDraftState = z.infer<typeof AppDraftStateSchema>;

// ── League screens ───────────────────────────────────────────────────────────

export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const positive = z.number().int().positive();

/**
 * What dropping a player under contract costs (contract leagues, Nov 16 2026): the league's cut penalty of his salary for
 * each season left on his contract, each charged to its season. Shared by the team view's `can.dropPenalty` and
 * GET /leagues/:id/contracts/cut-preview (appApiContractBooks.ts).
 */
export const AppCutPenaltySchema = z.object({
  /** Dead money in all. */
  total: z.number().nonnegative(),
  /** Each season charged, earliest first. `label`: "2027: $15". */
  seasons: z.array(z.object({ season: positive, amount: z.number().nonnegative(), label: z.string() })),
  /** Dropping him costs nothing (a 1-year in-season pickup, or a $0 salary). */
  free: z.boolean(),
  /** "Dropping him costs 50% of his salary for each season left on his contract: $15 in 2027 and $15 in 2028, $30 in all." */
  line: z.string(),
  /** "The dead money comes off your books if another team claims him this season."; null when free. */
  note: z.string().nullable(),
});
export type AppCutPenalty = z.infer<typeof AppCutPenaltySchema>;

/**
 * How a value prints. A column carries one, so a new column in a known format needs no app release. It can grow: the
 * app prints an unknown format as plain text. Numbers arrive raw: `innings` is decimal thirds (45.333 reads 45.1),
 * `rate3` .312, `rate2` 3.45, `percent` a ratio (0.125 reads 12.5%), `count` whole with commas, `tenth` and `hundredth`
 * to those places, `share` a percent to the tenth, `shareWhole` a whole percent, `zScore` signed to two places,
 * `signedTenth` signed to one, `move` a signed whole number. `trend`, `spark`, `schedule` and `statcast` are shaped cells.
 */
export const AppCellFormatSchema = z.enum([
  "count", "tenth", "hundredth", "rate3", "rate2", "percent", "innings", "points", "text", "age", "rank", "zScore", "signedTenth",
  "move", "dollars", "shareWhole", "share", "shareMove", "rating", "trend", "spark", "schedule", "statcast",
]);
export type AppCellFormat = z.infer<typeof AppCellFormatSchema>;

export const AppStatSchema = z.object({ key: z.string(), label: z.string(), format: AppCellFormatSchema, lowerIsBetter: z.boolean() });
export type AppStat = z.infer<typeof AppStatSchema>;

/**
 * Added Nov 8 2026, so optional in the contract; every answer from then on fills it.
 * `manager`: who runs the team, as the website's league page names them; null for an open seat, and in a sample league
 * for every seat but the reader's own.
 */
const appManager = z.string().nullable().optional();

/**
 * Added Nov 13 2026, so optional in the contract; every league meta answer and Team Settings answer from then on fills
 * them (other answers that carry a team leave them out). `open`: a joiner can take the team (no manager, and not a public
 * room's house team), as the website's league page marks it. `invite`: for a commissioner, on an open team, whether an
 * emailed invite is still out ("sent") or not ("none"); null on a team that is not open and for anyone else. Invites go
 * to an address, not a team, so one still out reads "sent" on every open team.
 */
export const AppTeamRefSchema = z.object({
  id: z.string(), name: z.string(), abbrev: z.string().nullable(), logoUrl: url.nullable(), manager: appManager,
  open: z.boolean().optional(),
  invite: z.enum(["sent", "none"]).nullable().optional(),
  /**
   * The color its manager picked in Team Settings, "#RRGGBB", null for none (the plain block). The block's text and
   * accent colors on it come from GET /leagues/:id/team-colors. Added Nov 15 2026, so optional in the contract.
   */
  color: z.string().nullable().optional(),
});

/** Every league screen's meta. Team ids in every other league answer read against `teams`. */
/** A team's adds against the league's limits. A limit of 0 means no limit: its `left` is null, and its `used` is not counted and reads 0. */
// thisPeriod: the scoring period the week* counts are for, in words, to print beside them: "this week",
// "today", "this month" or "this scoring period" (shared/hosted/scoringPeriods.ts thisPeriodPhrase). The fields keep their weekly names.
const AppMoveBudgetSchema = z.object({ weekUsed: count, seasonUsed: count, weeklyLimit: count, seasonLimit: count, weekLeft: count.nullable(), seasonLeft: count.nullable(), thisPeriod: z.string() });

export const AppLeagueMetaSchema = z.object({
  id: z.string(),
  number: positive.nullable(),
  name: z.string(),
  seasonYear: z.number().int(),
  type: z.enum([...HOSTED_FORMATS, "fb_playoff_draft"]),
  typeLabel: z.string(),
  format: z.enum(SCORING_STYLES).nullable(),
  formatLabel: z.string().nullable(),
  state: z.string(),
  /** The league calendar's phase, as a label. */
  phase: z.string(),
  /** A frozen sample league: read only, on its own date. Every clock in the answer is that date. */
  sample: z.boolean(),
  sandbox: z.boolean(),
  opensInApp: z.boolean(),
  /**
   * True: this build of the app plays the league itself, Guillotine and Best Ball included (GET /leagues/:id/format
   * says what to show). False: open `webUrl`. Added Nov 16 2026, so optional in the contract; a build that knows it
   * reads it in place of `opensInApp`, which keeps its old answer so an older build still hands those leagues to the
   * website.
   */
  playsInApp: z.boolean().optional(),
  webUrl: url,
  logoUrl: url.nullable(),
  scoring: z.object({
    /** Empty in a points league. */
    hitting: z.array(AppStatSchema),
    pitching: z.array(AppStatSchema),
    /** What each stat is worth. Empty in a categories league; a stat worth 0 is left out. */
    points: z.array(z.object({ key: z.string(), label: z.string(), points: z.number(), pitching: z.boolean() })),
  }),
  /** Roster spots in roster order. `reserve` spots hold a player without scoring him. */
  roster: z.array(z.object({
    key: z.string(), label: z.string(), count: positive, kind: z.enum(["starter", "bench", "reserve"]),
    /**
     * The spot counts toward the league's Reserve Roster (its Counts As Reserve Roster setting: any of IL, 60-Day IL,
     * Minors, NA, Taxi, Reserve and the Bench). `kind` stays the spot's type. Added Dec 5 2026, so optional in the contract.
     */
    countsAsReserve: z.boolean().optional(),
  })),
  /** The scoring period under way, else the nearest; null in a league with no schedule (Season Points, Rotisserie). */
  week: z.object({ number: count, startsOn: day, endsOn: day, playoffRound: count.nullable() }).nullable(),
  /** The league's key dates in date order, past ones included. */
  deadlines: z.array(z.object({ key: z.string(), label: z.string(), date: day, daysAway: z.number().int(), past: z.boolean() })),
  nextWaiverRunAt: timestamp.nullable(),
  /** How an accepted trade is reviewed. `mode` is none, commissioner, vote or window; `label` is ready to print. */
  tradeReview: z.object({ mode: z.string(), hours: z.number().positive().nullable(), label: z.string() }),
  me: z.object({
    /** `viewer`: no seat here, as in a sample league or a public read. */
    role: z.enum(["commissioner", "co_commissioner", "manager", "viewer"]),
    /** The team requests act for; x-franchise-id picks among `teamIds`. */
    team: AppLeagueTeamSchema.nullable(),
    teamIds: z.array(z.string()),
    /** The acting team's adds against the league's limits; null with no team. */
    moves: AppMoveBudgetSchema.nullable(),
  }),
  teams: z.array(AppTeamRefSchema),
  serverNow: timestamp,
  /**
   * A Demo League (appApiDemo.ts), and its day: every clock in the answer is that day, as in a sample league, but moves
   * are on and the day moves when the tester advances it (GET /leagues/:id/demo). False and null in every other
   * league. Added Nov 9 2026, so optional in the contract; every answer from then on fills both.
   */
  demo: z.boolean().optional(),
  demoDate: day.nullable().optional(),
  /**
   * Added Nov 13 2026, so optional in the contract; every answer from then on fills them.
   * `phaseKey`: `phase` as a key (shared/hosted/calendar.ts): offseason, preseason, in_season, trade_frozen (in season,
   * trades closed), playoffs, complete. `state` is the league's own lifecycle: setup, predraft, drafting, in_season,
   * offseason (archived once a commissioner's account is gone).
   */
  phaseKey: z.enum(Object.keys(PHASE_LABELS) as [Phase, ...Phase[]]).optional(),
  /**
   * Before the season's draft (server/hosted/leagueLifecycle.ts isPreDraft): true while `state` is setup or predraft,
   * which covers a new league being set up, one set up and waiting for its draft, and a league that has rolled over and
   * waits for the new season's first draft (the rollover lands in predraft). False once that draft starts (drafting)
   * or the season opens without one (in_season). Added Nov 13 2026, so optional in the contract.
   */
  preDraft: z.boolean().optional(),
  /**
   * The league has finished a season on FanRanked (server/hosted/leagueLifecycle.ts hasPlayedASeason: it is in the
   * offseason, or it once stepped into it). With `preDraft` true it tells a league that rolled over, whose teams hold
   * their players and whose next draft is the yearly one, from a new league that has not drafted at all. The website
   * opens a rolled-over league on its offseason home, not on the setup checklist. Imported history does not count.
   * Added Nov 18 2026, so optional in the contract.
   */
  playedASeason: z.boolean().optional(),
  /**
   * The reigning champion's team id (one of `teams`): the champion of the newest finished season the league shows in
   * League History, when that team is still in the league; null when there is none. The website and the app ring that
   * team's logo in gold. Added Dec 15 2026, so optional in the contract.
   */
  reigningChampion: z.string().nullable().optional(),
  /**
   * How lineups are set (shared/hosted/rules.ts): `cadence` daily, weekly or period (once per scoring period); `lock`
   * first_pitch or fixed_time (every spot at the league's Eastern time); `lockNote` the Rules
   * page's line for it, ready to print; `bestBall` the best lineup is seated for every team. Null in a league with no
   * lineups to set (the fun formats). `lockScope` (added Nov 17 2026, so optional) says who a first_pitch lock covers:
   * player (each player at his own game, or at his first game of the week or period) or first_game (every spot when the
   * day's, week's or period's first game starts); left out with a fixed_time lock. Before it existed first_pitch always
   * meant player in a daily league and first_game in a weekly one, which is still what a league that never chose reads.
   * `dailyChanges` (added Nov 17 2026, so optional): true in a weekly or period league with Daily Lineup Changes, where
   * the lineup is set by the day (rows lock as a daily league's do) while adds, drops and trades still land the next week
   * or period; false in every other league. With it on, `cadence` says how often moves land, not how often lineups lock.
   */
  lineup: z.object({
    cadence: z.enum(APP_LINEUP_CADENCES),
    lock: z.enum(["first_pitch", "fixed_time"]),
    lockNote: z.string().nullable(),
    bestBall: z.boolean(),
    lockScope: z.enum(["player", "first_game"]).optional(),
    dailyChanges: z.boolean().optional(),
  }).nullable().optional(),
  /**
   * The league's latest draft; null with none. `status` scheduled, active, paused or complete; `format` snake or auction
   * (both can grow); `myPick` the acting team's slot in round one, null with no team in the order
   * and while a random order still waits for its draw.
   */
  draft: z.object({ id: z.string(), status: z.string(), format: z.string(), scheduledAt: timestamp.nullable(), myPick: positive.nullable() }).nullable().optional(),
  /**
   * Added Dec 11 2026, so optional in the contract. Present only when an admin's view-as (the x-fr-view-as headers)
   * took effect on this answer, so the app can confirm the mode and label its banner; left out for everyone else.
   * `mode` commissioner (the admin stands in the commissioner's seat and may act) or manager (one team's seat, read
   * only: every write answers 403 `view_only`). `franchiseId` and `teamName` name the seat: in commissioner mode the
   * commissioner's first team by draft position, null when they run none.
   */
  viewAs: z.object({ mode: z.enum(["commissioner", "manager"]), franchiseId: z.string().nullable(), teamName: z.string().nullable() }).optional(),
});
export type AppLeagueMeta = z.infer<typeof AppLeagueMetaSchema>;

// ── GET /leagues/:id/team/:franchiseId? ──────────────────────────────────────

/** A Trends number and its move against the season. */
export const AppTrendCellSchema = z.object({ kind: z.literal("trend"), value: z.number(), change: z.number().nullable(), tone: z.enum(["up", "down", "flat"]).nullable() });
/** Recent Form: `metric` is rolling OPS, game score or a reliever's outings; `baseline` is the dashed season line. */
export const AppSparkCellSchema = z.object({
  kind: z.literal("spark"),
  metric: z.enum(["ops", "gs", "rp"]),
  baseline: z.number().nullable(),
  tone: z.enum(["good", "bad", "even"]),
  points: z.array(z.object({ date: z.string(), value: z.number(), tone: z.enum(["good", "bad", "even"]), save: z.boolean() })),
});
/** One day of Schedule: its games, or `word` for a day without one ("Off", "IL"). */
export const AppScheduleCellSchema = z.object({
  kind: z.literal("schedule"),
  word: z.string().nullable(),
  games: z.array(z.object({
    opponent: z.string(),
    home: z.boolean(),
    /** The starter he faces, for a hitter. */
    pitcher: z.string().nullable(),
    hand: z.enum(["L", "R"]).nullable(),
    /** A pitcher's game: he is the probable starter. */
    starts: z.boolean(),
    /** A starter's day he does not start: shown muted, never rated. */
    muted: z.boolean(),
    rating: z.number().nullable(),
  })),
});
/** A Statcast value and its percentile among qualified players; `value` is null in the Percentiles view. */
export const AppStatcastCellSchema = z.object({ kind: z.literal("statcast"), value: z.number().nullable(), percentile: z.number().nullable() });

/** One table cell. Null is a dash. */
export const AppCellSchema = z.union([z.number(), z.string(), z.null(), z.discriminatedUnion("kind", [AppTrendCellSchema, AppSparkCellSchema, AppScheduleCellSchema, AppStatcastCellSchema])]);
export type AppCell = z.infer<typeof AppCellSchema>;
const cells = z.record(z.string(), AppCellSchema);

export const AppColumnSchema = z.object({ key: z.string(), label: z.string(), format: AppCellFormatSchema, /** Places a `trend` prints to. */ digits: count.nullable() });
export type AppColumn = z.infer<typeof AppColumnSchema>;

/** Runs for the player's club and its opponent: the team view's game and the Players list's games read alike. */
export const AppGameScoreSchema = z.object({ team: count, opponent: count });

export const AppTeamGameSchema = z.object({
  opponent: z.string(),
  home: z.boolean(),
  status: z.string().nullable(),
  startsAt: timestamp.nullable(),
  live: z.boolean(),
  final: z.boolean(),
  /** Runs for this player's club and its opponent. Null until the game has a score. */
  score: AppGameScoreSchema.nullable(),
  /** "Top 5th", "Bot 9th". Null until a game has a linescore. */
  inning: z.string().nullable(),
  /** Doubleheaders: which game of the day this is. */
  gameNumber: positive.nullable(),
  lineupPosted: z.boolean(),
  /** Batting slot once the lineup posts. Posted with a null slot: not starting. */
  battingOrder: z.number().int().nullable(),
  /** A pitcher's game: he is the announced starter; null until one is announced. */
  probable: z.boolean().nullable(),
});

/**
 * A Team Log row's season (view=log, the website's calendar popup): `cal` is one mark a day from the view's
 * `logCalendar.from` to its `to` ("L" played in the lineup, "B" played on the bench, "N" on the team and did not play,
 * "-" not on the team, "." no league games); `stays` each time he joined the team, oldest first, ready to print
 * ("Trade from Beta, Jun 1"), with how he left (`letGo`, null while he is still on the team or was at the season's end).
 */
export const AppTeamLogRowSchema = z.object({
  cal: z.string(),
  stays: z.array(z.object({ acquired: z.string(), letGo: z.string().nullable() })),
});

/**
 * The Team Log's calendar frame, the same for every row: whole months Sunday first. A month's day d is the row's
 * `cal[offset + d - 1]`, and a day outside `cal` is ".". `lead` blank cells come before the 1st. `marks` lists every mark
 * with its hover words, and the legend's label for the four the website's legend shows (null for ".").
 */
export const AppLogCalendarSchema = z.object({
  from: day,
  to: day,
  months: z.array(z.object({ year: z.number().int(), month: positive, label: z.string(), shortLabel: z.string(), lead: count, length: positive, offset: z.number().int() })),
  marks: z.array(z.object({ mark: z.string(), label: z.string().nullable(), text: z.string() })),
});

/** One spot the commissioner can put a player in past the league's rules (AppTeamRow.overrides). */
export const AppOverrideOfferSchema = z.object({
  /** il, il60 or minors: what the write takes. */
  slot: z.string(),
  /** The seat it is on the lineup screens: IR, IR60, MiLB. */
  seat: z.string(),
  /** "Put in a Minors Spot". */
  title: z.string(),
  /** Under the title in the list: why the rules refuse him, or "Full, 6 of 6." */
  line: z.string(),
  /** Why the rules refuse him, on the confirm step. */
  reason: z.string(),
  /** Every spot is taken: list it, take no tap. */
  full: z.boolean(),
  /** "Put in Minors Spot". */
  button: z.string(),
  /** What moves: "Active Roster" from 34 to 33 of 35. */
  counts: z.array(z.object({ label: z.string(), from: z.number().int(), to: z.number().int(), of: z.number().int() })),
});

export const AppTeamRowSchema = z.object({
  /** With `linked` false, a player from a season played on Yahoo with no FanRanked match: show the name, open no card. */
  playerId: z.string(),
  linked: z.boolean(),
  name: z.string(),
  team: z.string().nullable(),
  positions: z.array(z.string()),
  age: z.number().nullable(),
  /** The seat he holds that day (C, OF, BN, IR). */
  slot: z.string().nullable(),
  injured: z.boolean(),
  /** The league's own injury tag, else MLB's status words; null for a healthy player (MLB's "Active"). */
  injury: z.string().nullable(),
  prospect: z.boolean(),
  inMinors: z.boolean(),
  locked: z.boolean(),
  /** When the row locks on the day on view; null when it is locked already or never locks that day. */
  lockAt: timestamp.nullable(),
  /**
   * Why a locked row is locked and when it opens, ready to print ("Locked: game started. Unlocks tomorrow.", "Locked: his
   * first game of the week has started. Unlocks Mon, Sep 28."): the league's own lock, which may be the player's game,
   * the day's first game, a fixed time, the whole week, or his first game of the week. Null on an open row and on a
   * finished day. Added Nov 17 2026, so optional in the contract.
   */
  lockNote: z.string().nullable().optional(),
  /** A move waiting to run. Only the team's own managers see one. */
  pending: z.object({ kind: z.enum(["queued", "claim"]), note: z.string().nullable() }).nullable(),
  game: AppTeamGameSchema.nullable(),
  /** Today's Player Values. */
  dollars: z.number().nullable(),
  rank: z.number().nullable(),
  /** His salary or keeper pick as the league prints it ("$52", "Rd 14"); null where keeping is free. */
  cost: z.string().nullable(),
  /** By column key. */
  cells,
  /**
   * What the team's manager can do with his reserve spot now, on the acting team's own view of today; left out on any
   * other team, day or view. `park`: the seats he can be parked in now (IR, IR60, MiLB, NA, TAXI: the slot keys rows and
   * POST /lineup/move use), empty when none. `activate`: he sits in a reserve spot and can come back to the active
   * roster now (POST /roster/activate). Added Nov 13 2026, so optional in the contract.
   *
   * Added Nov 13 2026 (stage 2b), each optional in the contract:
   * `parkBlocked`: the league's other reserve seats (same keys as `park`) he cannot take now, each with the refusal the
   * move would answer, ready to print ("Every IL spot is taken (1 of 1). Move a player out of one first."). A seat the
   * league has none of, or the family he sits in, is in neither list.
   * `drop`: POST /roster/drop on him would go through now (the can't-drop list, best ball, setup tiers, the reserve spot
   * rule, the drop-alone rule and the rookie rule allow it). `dropEffectiveOn`: the Eastern day (yyyy-MM-dd) the drop
   * lands when it cannot land now, null when it lands now: his game has started (send `effective: "next_day"`), or the
   * league holds drops for the next day or a locked week. Both are left out when the preview could not be read.
   */
  can: z.object({
    park: z.array(z.string()), activate: z.boolean(),
    parkBlocked: z.array(z.object({ slot: z.string(), reason: z.string() })).optional(),
    drop: z.boolean().optional(),
    dropEffectiveOn: day.nullable().optional(),
    /**
     * Added Nov 16 2026 (contract leagues), optional in the contract: what dropping him costs, shown before the drop. The
     * cut penalty for each season left on his contract (null outside a contract league; `free` for a 1-year in-season
     * pickup). Left out when it could not be read.
     */
    dropPenalty: AppCutPenaltySchema.nullable().optional(),
  }).optional(),
  /** A Team Log row's season calendar and stays (view=log only). Added Nov 15 2026, so optional in the contract. */
  log: AppTeamLogRowSchema.optional(),
  /**
   * His seat (`slot`) counts toward the league's Reserve Roster (Counts As Reserve Roster), the rows that make up
   * `rosterGroups.reserve.count`. Left out on Team Log rows. Added Dec 5 2026, so optional in the contract.
   */
  reserve: z.boolean().optional(),
  /**
   * "Commissioner override until Opening Day": the commissioner holds him in this Minors or IL spot. Everyone sees it.
   * Left out on every other row. Added Dec 29 2026, so optional in the contract.
   */
  override: z.string().optional(),
  /**
   * Commissioner Mode (`commish=1`, a commissioner's read of today): the Minors and IL spots the league's rules refuse
   * him, each ready to print. Empty when he has none; left out on every other read. PUT /commish/teams/:teamId/override
   * takes the `slot`. Added Dec 29 2026, so optional in the contract.
   */
  overrides: z.array(AppOverrideOfferSchema).optional(),
});

/** One group of the roster page (AppTeamView.rosterGroups). */
export const AppRosterGroupSchema = z.object({ count: z.number().int(), limit: z.number().int().nullable(), salary: z.number().nullable(), cap: z.number().nullable(), line: z.string() });

export const AppTeamSectionSchema = z.object({
  /** hitters, pitchers, bench_hitters, bench_pitchers (the Team Log's Not in Your Lineup), players (Keeper Value). */
  key: z.string(),
  label: z.string(),
  columns: z.array(AppColumnSchema),
  rows: z.array(AppTeamRowSchema),
  total: cells.nullable(),
  totalLabel: z.string().nullable(),
});

/** One shape for every view and every scoring format: sections of columns and rows, which a points league adds `PTS` to. */
export const AppTeamViewSchema = z.object({
  franchiseId: z.string(),
  teamName: z.string(),
  /** The viewer runs this team. */
  mine: z.boolean(),
  /** stats, log, pergame, splits, trends, statcast, proj, sched, board, z, ranks, own, keeper. */
  view: z.string(),
  date: day,
  range: z.object({ kind: z.enum(["stats", "proj"]), span: z.string().nullable(), from: day.nullable(), to: day.nullable(), label: z.string() }),
  projected: z.boolean(),
  /** False: Frank has no fresh run, or the view's source did not answer. The sections hold the roster with no numbers. */
  available: z.boolean(),
  /** The date scores for the league. */
  counted: z.boolean(),
  canEdit: z.boolean(),
  /** What locked the team, when it is locked. */
  lockNote: z.string().nullable(),
  /** The next time a row locks on the day on view: refetch then. */
  nextLockAt: timestamp.nullable(),
  /** "Used $180 of $260 · $80 Room", in a salary cap league; "Active $331 / $350 · Total $488 / $500" with an Active Roster Cap. */
  capLine: z.string().nullable(),
  /**
   * Added Dec 5 2026, so optional. A salary cap league's caps as numbers: `total` the team cap's used and what the team may
   * carry, `active` the Active Roster Cap's used and cap (null where the league has none). Null outside a cap league.
   */
  capTotals: z.object({ total: z.object({ used: z.number(), cap: z.number() }), active: z.object({ used: z.number(), cap: z.number() }).nullable() }).nullable().optional(),
  /**
   * Added Dec 5 2026, so optional. The roster in two groups and the total, each ready to print as `line`: the Active
   * Roster ("Active Roster 23/23 · $331 / $350"), the Reserve Roster ("Reserve Roster 17 · $157": the spots the league
   * counts as reserve) and the total ("Total 40/40 · $488 / $500"). `limit` is the active limit or the roster maximum
   * (null for the Reserve Roster); `salary` and `cap` are null outside a salary cap league, `cap` too where a group has
   * no cap. Null outside a dynasty league with roster spots.
   */
  rosterGroups: z.object({
    active: AppRosterGroupSchema, reserve: AppRosterGroupSchema, total: AppRosterGroupSchema,
  }).nullable().optional(),
  /**
   * Added Dec 5 2026, so optional. The seats the Reserve Roster counts (slot keys as rows carry them: IR, IR60, MiLB,
   * NA, TAXI, RES, and BN where the Bench counts), the kinds the league counts as reserve that its roster has spots of.
   * Null where `rosterGroups` is null: the league shows no Reserve Roster group. Rows carry `reserve` either way.
   */
  reserveSpots: z.array(z.string()).nullable().optional(),
  /** A line under the tables, where the view has one. */
  note: z.string().nullable(),
  sections: z.array(AppTeamSectionSchema),
  serverNow: timestamp,
  /**
   * The morning auto-start for a team the reader runs, as the website's team page reads it: `on` whether it runs for
   * the team, `leagueDefault` the league's own default (PUT /lineup/auto-start answers the same two). Null outside a
   * daily-lineup league and on another team's view. Added Nov 13 2026, so optional in the contract; Keeper Value leaves
   * it out.
   */
  autoStart: z.object({ on: z.boolean(), leagueDefault: z.boolean() }).nullable().optional(),
  /** The Team Log's calendar frame (view=log); null with no scored day, left out on every other view. Added Nov 15 2026. */
  logCalendar: AppLogCalendarSchema.nullable().optional(),
  /**
   * Offer Optimize Lineup (GET/POST /leagues/:id/lineup/optimize) on this view: the reader runs the team, can set it,
   * the league seats a lineup (a season league with slots, not best ball) and a weekly league's whole lineup is not locked
   * (a weekly league that locks player by player keeps it through the week).
   * The website's team day answers the same. Added Nov 16 2026, so optional; Keeper Value leaves it out.
   */
  optimize: z.boolean().optional(),
  /**
   * Commissioner Mode: GET /team and /team/:franchiseId with `commish=1`, asked by a commissioner of a real league. The
   * team's lineup can be set on this day through POST /commish/teams/:teamId/lineup/move, its rows carry `can` and
   * `overrides` for today, and a day ahead reads the lineup planned for it. `overrideEnds`: what Override Lasts Until
   * lists, the first one chosen (opening_day, date, me); `minDate`: the first day a "date" end may be. Left out on every
   * other read. Added Dec 29 2026, so optional in the contract.
   */
  commish: z.object({ overrideEnds: z.array(z.object({ ends: z.string(), label: z.string() })), minDate: day }).optional(),
});
export type AppTeamView = z.infer<typeof AppTeamViewSchema>;

// ── GET /leagues/:id/standings ───────────────────────────────────────────────

const standingBase = {
  rank: positive,
  franchiseId: z.string(),
  name: z.string(),
  logoUrl: url.nullable(),
  mine: z.boolean(),
  moves: count,
  /** Claim priority (1 claims first) or FAAB left, as `waiverKind` says; null with no claim order. */
  waiver: z.number().nullable(),
  /** Best possible lineup's points and points left on the bench; points leagues with daily lineups only. */
  optimal: z.number().nullable(),
  bench: z.number().nullable(),
  /** Who runs the team (AppTeamRefSchema). */
  manager: appManager,
};

/**
 * The team's top scorer this season for the Points Race line: the player whose counted points for this team are the
 * most, as its Team Log counts them, through yesterday. Null before anyone has scored, or in a league whose lineups are
 * not kept by day. Added Nov 8 2026, so optional in the contract; every Season Points answer from then on fills it.
 */
const AppTopScorerSchema = z.object({ playerId: z.string(), name: z.string(), points: z.number() }).nullable().optional();
const standingsBase = {
  waiverKind: z.enum(["priority", "faab"]).nullable(),
  /**
   * Added Dec 3 2026. The `waiver` column's header, as the website's standings print it: "FAAB", "Cap Room" where bids
   * come from cap room, or "Waiver" for the claim order. Null with no claim order.
   */
  waiverLabel: z.string().nullable().optional(),
  serverNow: timestamp,
};

export const AppH2hStandingRowSchema = z.object({
  ...standingBase,
  record: AppRecordSchema,
  pct: z.number(),
  /** Behind the division leader in a division league, else behind first place. */
  gamesBack: z.number(),
  /** The last five scored weeks, oldest first. */
  last5: z.array(z.enum(["W", "L", "T"])),
  /** Null in a categories league. */
  pointsFor: z.number().nullable(),
  categoryWins: z.number(),
  /** The record against the weekly median, already inside `record`; null where the league does not play it. */
  vsMedian: AppRecordSchema.nullable(),
  playoffOdds: z.number().nullable(),
  /** Inside the playoff field in a division league, which has no single cut line. */
  inField: z.boolean(),
  division: z.string().nullable(),
});

export const AppStandingsSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("h2h"),
    format: z.enum(["h2h_each_category", "h2h_one_win", "h2h_points"]),
    /** Best first. In a division league `rank` is the spot if the playoffs started today. */
    rows: z.array(AppH2hStandingRowSchema),
    playoffSpots: count,
    /** Division names in order; empty with no divisions. Group `rows` by each row's `division`. */
    divisions: z.array(z.string()),
    tiebreakers: z.array(z.string()),
    note: z.string().nullable(),
    ...standingsBase,
  }),
  z.object({
    kind: z.literal("points"),
    rows: z.array(z.object({ ...standingBase, points: z.number(), /** Points behind first place. */ back: z.number(), topScorer: AppTopScorerSchema })),
    ...standingsBase,
  }),
  z.object({
    kind: z.literal("roto"),
    categories: z.array(AppStatSchema),
    rows: z.array(z.object({
      ...standingBase,
      /** Roto points. */
      points: z.number(),
      back: z.number(),
      /** By category key: the team's season total, the roto points it earns and its rank, 1 best. */
      categories: z.record(z.string(), z.object({ value: z.number().nullable(), points: z.number(), rank: positive })),
    })),
    ...standingsBase,
  }),
]);
export type AppStandings = z.infer<typeof AppStandingsSchema>;

// ── GET /leagues/:id/matchups and /matchups/:matchupId ───────────────────────

export const AppMatchupSideSchema = z.object({
  franchiseId: z.string(),
  name: z.string(),
  logoUrl: url.nullable(),
  mine: z.boolean(),
  /** Categories won, or points; null before anything is scored. */
  score: z.number().nullable(),
});

/** Side relative: the viewer's team is always `a` when it plays, else the leader; every a/b below reads the same way round. */
export const AppMatchupGameSchema = z.object({
  id: z.string(),
  week: count,
  startsOn: day,
  endsOn: day,
  /** scheduled, final. */
  status: z.string(),
  live: z.boolean(),
  playoffRound: count.nullable(),
  scoring: z.enum(["categories", "points"]),
  a: AppMatchupSideSchema,
  /** Null on a bye. */
  b: AppMatchupSideSchema.nullable(),
  ties: count,
  winner: z.enum(["a", "b", "tie"]).nullable(),
});
export type AppMatchupGame = z.infer<typeof AppMatchupGameSchema>;

export const AppMatchupsSchema = z.object({
  /** The week these games belong to; null in a league with no schedule. */
  week: count.nullable(),
  currentWeek: count.nullable(),
  weeks: z.array(z.object({ week: count, startsOn: day, endsOn: day, playoffRound: count.nullable(), final: z.boolean() })),
  games: z.array(AppMatchupGameSchema),
  /**
   * A head-to-head league with no schedule built yet: what the screen says in its place, ready to print, as the
   * website's Matchups tab. Null once there is one, and in a league that plays no matchups. `tag` is "Offseason" in
   * Offseason Mode; `dates` are the key dates up to the season's start; `commissioner` is the Build Schedule row, only
   * for whoever may build it. Added Dec 24 2026, so optional.
   */
  noSchedule: z.object({
    tag: z.string().nullable(), title: z.string(), body: z.string(),
    dates: z.array(z.object({ key: z.string(), day: z.string(), label: z.string(), when: z.string() })),
    commissioner: z.object({ line: z.string(), action: z.string() }).nullable(),
  }).nullable().optional(),
  serverNow: timestamp,
});
export type AppMatchups = z.infer<typeof AppMatchupsSchema>;

export const AppBoxPlayerSchema = z.object({
  playerId: z.string(),
  name: z.string(),
  team: z.string().nullable(),
  positions: z.array(z.string()),
  /** The seat he scored from. */
  slot: z.string().nullable(),
  /** He added to the score. The rest of the active roster rides along with an empty line. */
  contributed: z.boolean(),
  /** Points league only. */
  points: z.number().nullable(),
  /** His counted line by stat key (shared/hosted/statCatalog.ts). OUTS is thirds of an inning. */
  line: z.record(z.string(), z.number()),
});

export const AppMatchupBoxSchema = z.object({
  hitters: z.array(AppBoxPlayerSchema),
  pitchers: z.array(AppBoxPlayerSchema),
  hitterLine: z.record(z.string(), z.number()),
  pitcherLine: z.record(z.string(), z.number()),
  /** Points league only. */
  hitterPoints: z.number().nullable(),
  pitcherPoints: z.number().nullable(),
  /** Points leagues with daily lineups. */
  optimal: z.number().nullable(),
  bench: z.number().nullable(),
  stars: z.array(z.object({ playerId: z.string(), name: z.string(), points: z.number() })),
});

/** Where a week stands while it is played. Every a/b reads the way round `game` does. */
export const AppMatchupOddsSchema = z.object({
  /** Percent to win. The two add to 100. */
  a: count,
  b: count,
  daysLeft: count,
  daysTotal: positive,
  /** Categories still in reach: tied, or within 15 percent. Empty in a points matchup. */
  swing: z.array(z.object({ ...AppStatSchema.shape, a: z.number(), b: z.number(), lead: z.enum(["a", "b", "tie"]) })),
  /** Probable starts left. Null once the week is over, without a probables read, or in a league that hides lineups. */
  startsLeft: z.object({ a: count, b: count }).nullable(),
  /** Club games left for each side's active hitters. Null the same ways. */
  gamesLeft: z.object({ a: count, b: count }).nullable(),
});
export type AppMatchupOdds = z.infer<typeof AppMatchupOddsSchema>;

export const AppMatchupDetailSchema = z.object({
  game: AppMatchupGameSchema,
  /** One row per category; empty in a points matchup. */
  categories: z.array(z.object({ ...AppStatSchema.shape, pitching: z.boolean(), a: z.number().nullable(), b: z.number().nullable(), winner: z.enum(["a", "b", "tie"]) })),
  a: AppMatchupBoxSchema,
  b: AppMatchupBoxSchema.nullable(),
  /** The two lineups slot by slot in roster order: player ids into `a` and `b`, and the slot's leader in a points matchup. */
  slots: z.array(z.object({ slot: z.string(), a: z.string().nullable(), b: z.string().nullable(), lead: z.enum(["a", "b"]).nullable() })),
  /** Null until the week starts, on a bye, and once the game is final. */
  odds: AppMatchupOddsSchema.nullable(),
  /** One sentence on the game. */
  line: z.string(),
  serverNow: timestamp,
  /** The strip under the score and the head's "Final, Adjusted" (appApiMatchupExtras.ts). Added Nov 15 2026, so optional in the contract; the server always sends it. */
  extras: AppMatchupExtrasSchema.optional(),
});
export type AppMatchupDetail = z.infer<typeof AppMatchupDetailSchema>;

// ── GET /leagues/:id/matchups/:matchupId/preview ─────────────────────────────

const AppSeriesSchema = z.object({ a: count, b: count, ties: count });

/** A team coming into the game. */
const AppPreviewTeamSchema = z.object({ record: AppRecordSchema, rank: positive, pointsFor: z.number() });

/** Side relative, as AppMatchupGameSchema. */
export const AppMatchupPreviewSchema = z.object({
  /** The same game the week list shows, score and sides. */
  game: AppMatchupGameSchema,
  /** Null for a team with no standings row yet. */
  a: AppPreviewTeamSchema.nullable(),
  /** Null on a bye, or with no standings row yet. */
  b: AppPreviewTeamSchema.nullable(),
  /** This season's meetings. */
  series: AppSeriesSchema,
  /** Every season's meetings, this one included. */
  allTime: AppSeriesSchema,
  /** Who has owned each category this season, by season value. Empty in a points league. */
  edges: z.array(z.object({ ...AppStatSchema.shape, pitching: z.boolean(), a: z.number().nullable(), b: z.number().nullable(), favored: z.enum(["a", "b", "even"]) })),
  lead: z.enum(["a", "b", "even"]),
  /** One sentence on who comes in ahead. */
  line: z.string(),
  serverNow: timestamp,
});
export type AppMatchupPreview = z.infer<typeof AppMatchupPreviewSchema>;

// ── GET /leagues/:id/news and /news/:franchiseId ─────────────────────────────

export const AppNewsItemSchema = z.object({
  id: z.string(),
  date: day,
  /** il, activated, trade, signed, released, optioned, recalled, claimed, injury, other. */
  kind: z.string(),
  kindLabel: z.string(),
  playerId: z.string().nullable(),
  player: z.string().nullable(),
  /** The MLB club. */
  team: z.string().nullable(),
  /** One sentence, in MLB's words. */
  text: z.string(),
  /** The league team holding the player. */
  franchiseId: z.string().nullable(),
  franchise: z.string().nullable(),
  /** The move took a rostered player outside the league's player pool. */
  poolExit: z.boolean(),
});

export const AppLeagueNewsSchema = z.object({
  /** MLB moves on the league's players over the window, and who sits on the IL now, newest first. */
  items: z.array(AppNewsItemSchema),
  from: day,
  to: day,
  serverNow: timestamp,
});
export type AppLeagueNews = z.infer<typeof AppLeagueNewsSchema>;

// ── GET /leagues/:id/live ────────────────────────────────────────────────────

/**
 * The data of a `scores` event. The stream sends `ready` once, then `scores` when a player the league rosters moves,
 * and a comment line every 25 seconds. It says nothing about what moved while the app was away, so read GET /matchups
 * on connect and reconnect.
 */
export const AppLiveScoresSchema = z.object({
  /** The current week; null in a league with no schedule. */
  week: count.nullable(),
  /** The days whose scores moved. */
  dates: z.array(day),
  /** The teams holding a player who moved. */
  franchiseIds: z.array(z.string()),
  /** The week's games, as GET /matchups shows them. */
  games: z.array(AppMatchupGameSchema),
  /** Day, then player id, then that player's day line by stat key, for the players who moved. */
  players: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.number()))),
  serverNow: timestamp,
});
export type AppLiveScores = z.infer<typeof AppLiveScoresSchema>;

// ── GET /leagues/:id/moves ───────────────────────────────────────────────────

export const AppMovePlayerSchema = z.object({ id: z.string(), name: z.string().nullable(), team: z.string().nullable(), positions: z.array(z.string()) });

export const AppMoveSchema = z.object({
  id: z.string(),
  /** add, drop, add_drop, waiver, trade, commissioner. */
  kind: z.string(),
  kindLabel: z.string(),
  /** executed, review, approved, reversed, rejected, expired, proposed. */
  status: z.string(),
  statusLabel: z.string(),
  at: timestamp,
  /** The team that moved; null on a trade, which `sides` tells. */
  franchiseId: z.string().nullable(),
  adds: z.array(AppMovePlayerSchema),
  drops: z.array(AppMovePlayerSchema),
  /** A waiver win's bid. */
  bid: z.number().nullable(),
  /**
   * Added Dec 3 2026. What a waiver win paid, FAAB or cap room: under `bid` where Winning Bid Pays is $1 More Than the
   * Next Bid. Null for any other move, and on an older win whose ledger row does not say (show `bid` then).
   */
  paid: z.number().nullable().optional(),
  /** A trade, what each team got. */
  sides: z.array(z.object({
    franchiseId: z.string(),
    gets: z.array(z.object({
      /** player, pick, faab. */
      kind: z.string(),
      player: AppMovePlayerSchema.nullable(),
      pick: z.object({ season: z.number().int(), round: positive, originalFranchiseId: z.string() }).nullable(),
      amount: z.number().nullable(),
    })),
  })),
  /** A trade under league or commissioner review. */
  review: z.object({
    mode: z.string().nullable(),
    endsAt: timestamp.nullable(),
    // Added Nov 13 2026 (the ledger's votes, as the website's Transactions panel reads them).
    /** Whole hours left in the review window ("closes in 31h"). */
    hoursLeft: count.nullable().optional(),
    /** A league vote: approves and vetoes cast so far. Who cast them stays private. */
    approves: count.optional(),
    vetoes: count.optional(),
    /** A league vote: the vetoes that stop it, capped at the managers who may vote. */
    vetoesNeeded: count.nullable().optional(),
    /** The acting team's vote. */
    myVote: z.enum(["approve", "veto"]).nullable().optional(),
  }).nullable(),
  // ── Added Nov 13 2026: the ledger's votes, links and the commissioner's Reverse ──
  /** A trade row's trade: GET /trades/:tradeId, POST /trades/:tradeId/vote, GET /trade-history/:tradeId. Null otherwise. */
  tradeId: z.string().nullable().optional(),
  /** The line under the move, ready to print: where a trade under review stands, or a decided one's reason. */
  footnote: z.string().nullable().optional(),
  /** The acting team may vote on this trade (POST /trades/:tradeId/vote). */
  canVote: z.boolean().optional(),
  /** The commissioner may reverse this move (POST /moves/:moveId/reverse). */
  canReverse: z.boolean().optional(),
});
export type AppMove = z.infer<typeof AppMoveSchema>;

/** A filter tab's count of moves, within the team filter. */
const AppMoveCountsSchema = z.object({ all: count, add: count, drop: count, trade: count, waiver: count });

export const AppMovesSchema = z.object({
  moves: z.array(AppMoveSchema),
  serverNow: timestamp,
  // Added Nov 13 2026. Present when the request names `filter`, `team` or `page` (the website's All Moves list: its
  // newest 300 moves, 25 a page). Without them the answer is the newest `limit` moves, as before.
  /** The page shown: 1-based, of `pages`, over `total` moves that pass the filters, `size` a page. */
  page: z.object({ page: positive, pages: positive, total: count, size: positive }).optional(),
  /** Moves per filter tab (all, add, drop, trade, waiver), within the team filter. */
  counts: AppMoveCountsSchema.optional(),
  /** Every team a move names, by name: the team filter's choices. */
  teams: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
});
export type AppMoves = z.infer<typeof AppMovesSchema>;

// ── POST /leagues/:id/moves/:moveId/reverse (added Nov 13 2026) ──────────────────────────────────────────────────
// The commissioner's Reverse from the website's Transactions ledger, behind the same gate and the same engine.

/** A trade's reversal says why (3 to 500 characters); the reason goes to the league chat and the teams. Claims and adds take none. */
export const AppMoveReverseSchema = z.object({ reason: z.string().max(500).optional() });
export type AppMoveReverse = z.infer<typeof AppMoveReverseSchema>;

/** The move after: status `reversed`. `repeat`: it was already reversed, and nothing ran again. */
export const AppMoveReverseResultSchema = z.object({ move: AppMoveSchema, repeat: z.boolean(), serverNow: timestamp });
export type AppMoveReverseResult = z.infer<typeof AppMoveReverseResultSchema>;

// ── GET /leagues/:id/rules ───────────────────────────────────────────────────

/** A list row prints `value`; `full` is the whole sentence, and matches `value` where the rule has only one form. */
export const AppRuleRowSchema = z.object({ label: z.string(), value: z.string(), full: z.string() });

export const AppRuleSectionSchema = z.object({
  /** league, scoring, rosters, salary_cap, transactions, playoffs, keepers, draft, dues. It can grow: show a new one like any other. */
  key: z.string(),
  title: z.string(),
  /** One line on the whole section. */
  summary: z.string().nullable(),
  /** A few words for beside the title. */
  note: z.string().nullable(),
  rows: z.array(AppRuleRowSchema),
});

export const AppRuleSlotSchema = z.object({ label: z.string(), count: positive, kind: z.enum(["hitter", "pitcher", "bench", "minors", "il"]) });

/**
 * One article of a constitution written from League Settings, numbered and under its chapter, as the
 * Rules tab prints it. `from` names the League Settings area it is written from; null for an article that is not.
 */
export const AppConstitutionArticleSchema = z.object({ number: positive, title: z.string(), chapter: z.string(), from: z.string().nullable(), body: z.string() });
export type AppConstitutionArticle = z.infer<typeof AppConstitutionArticleSchema>;
/** The caller's signature on the current version: the name they typed. */
export const AppConstitutionSignatureSchema = z.object({ first: z.string(), last: z.string(), signedAt: timestamp });

/** One earlier constitution version as the Rules tab lists it under History (League life, Nov 13 2026). Open it with GET /constitution/versions/:version. */
export const AppConstitutionPastSchema = z.object({ version: positive, summary: z.string().nullable(), updatedAt: timestamp.nullable(), byName: z.string().nullable() });

/** Every rule the league runs on, in words the server wrote: the app prints them and never works one out. */
export const AppLeagueRulesSchema = z.object({
  /** The league calendar's phase, as a label. */
  phase: z.string(),
  /** In date order, past ones included. */
  keyDates: z.array(z.object({ key: z.string(), label: z.string(), /** What happens that day. */ help: z.string(), date: day, daysAway: z.number().int(), past: z.boolean() })),
  categories: z.object({
    /** Category labels in the league's order; both empty in a points league. */
    hitting: z.array(z.string()),
    pitching: z.array(z.string()),
    /** Lines under the categories: which ones lower wins, and the league's own formulas. */
    notes: z.array(z.string()),
  }),
  /** Roster spots by position, then the bench and the reserves; empty until a lineup is set. */
  slots: z.array(AppRuleSlotSchema),
  /** In screen order. A section with nothing to say is left out. */
  sections: z.array(AppRuleSectionSchema),
  /** Null with none written, and for a reader without a seat, as on the website. */
  constitution: z.object({
    version: positive,
    body: z.string(),
    /** The commissioner's note on this version. */
    summary: z.string().nullable(),
    updatedAt: timestamp.nullable(),
    /** Managers who have read this version, of `readers` who have marked one. */
    readCount: count,
    readers: count,
    readByMe: z.boolean(),
    /** Added Nov 13 2026, so optional in the contract; every answer from then on fills these. */
    /** Who saved this version; null reads "Commissioner". */
    byName: z.string().nullable().optional(),
    /** "4 of 10 managers have read it · you have", as the Rules tab prints it. */
    readersLine: z.string().optional(),
    /** Earlier versions, newest first, as the Rules tab's History lists them (GET /constitution/versions/:version opens one). */
    history: z.array(AppConstitutionPastSchema).optional(),
    /**
     * Added Dec 4 2026 (written from League Settings), so optional. The numbered articles when the current version was
     * written from League Settings; null when it was written by hand (print `body` then).
     */
    articles: z.array(AppConstitutionArticleSchema).nullable().optional(),
    /** Every manager is asked to sign this version (POST /constitution/sign); false means each marks it read (ack). */
    signRequired: z.boolean().optional(),
    /** Managers who have signed this version, of `managers` in the league. */
    signedCount: count.optional(),
    managers: count.optional(),
    /** The caller's signature on this version, or null. */
    mySignature: AppConstitutionSignatureSchema.nullable().optional(),
    /** "6 of 12 managers have signed it · you still need to", as the Rules tab prints it when signing is required. */
    signersLine: z.string().optional(),
  }).nullable(),
  serverNow: timestamp,
});
export type AppLeagueRules = z.infer<typeof AppLeagueRulesSchema>;

// ── League life (phase 2, stage 6): the constitution's read mark and its past versions, the Weekly Recap, a matchup's
// recap, Activity, Scoring Corrections, Dues and Payouts (read only), Awards and the Trophy Case ────────────────────
// Every line the website prints comes from the same owner, so the app prints these words and never works one out.

/** POST /leagues/:id/constitution/ack, no body: the current version is marked read for the caller. Sending it again answers the same. */
export const AppConstitutionAckSchema = z.object({
  /** The version now marked read. */
  version: positive,
  /** Managers who have read this version, of `readers` who have marked one. */
  readCount: count,
  readers: count,
  readByMe: z.boolean(),
  /** "4 of 10 managers have read it · you have", as the Rules tab prints it. */
  readersLine: z.string(),
  serverNow: timestamp,
});
export type AppConstitutionAck = z.infer<typeof AppConstitutionAckSchema>;

/** POST /leagues/:id/constitution/sign: the caller signs the current version with a first and last name. Signing counts as reading it. */
export const AppConstitutionSignEditSchema = z.object({ first: z.string(), last: z.string() });
export const AppConstitutionSignSchema = z.object({
  /** The version now signed. */
  version: positive,
  signedCount: count,
  managers: count,
  mySignature: AppConstitutionSignatureSchema,
  /** "7 of 12 managers have signed it · you have". */
  signersLine: z.string(),
  serverNow: timestamp,
});
export type AppConstitutionSign = z.infer<typeof AppConstitutionSignSchema>;

/** A line diff between two versions: counts, and up to 60 changed lines in the order they appear. Blank lines are counted, not listed. */
export const AppConstitutionDiffSchema = z.object({
  added: count,
  removed: count,
  lines: z.array(z.object({ kind: z.enum(["added", "removed"]), text: z.string() })),
});

/** GET /leagues/:id/constitution/versions/:version: one version's text, the current one included. */
export const AppConstitutionVersionSchema = z.object({
  version: positive,
  body: z.string(),
  /** The commissioner's note on this version. */
  summary: z.string().nullable(),
  updatedAt: timestamp.nullable(),
  /** Who saved it; null reads "Commissioner". */
  byName: z.string().nullable(),
  /** This is the version members are asked to read now. */
  current: z.boolean(),
  /** What changed from the version before; null for version 1 and for one the history no longer holds. */
  changes: AppConstitutionDiffSchema.nullable(),
  /** What changed from this version to the current one; null on the current one. */
  toCurrent: AppConstitutionDiffSchema.nullable(),
  serverNow: timestamp,
});
export type AppConstitutionVersion = z.infer<typeof AppConstitutionVersionSchema>;

/** GET /leagues/:id/weekly-recap?week=N: the week's story, as the commissioner's Weekly Recap tool and the league chat post tell it. */
export const AppWeeklyRecapSchema = z.object({
  week: positive,
  /** Null for a week with no matchups: a league that plays no head-to-head games, or a week not on the schedule. */
  recap: z.object({
    /** Every game of the week is final. False: "so far". */
    final: z.boolean(),
    /** The whole recap, paragraphs split by a blank line, ready to print. */
    text: z.string(),
    /** `text` split into its paragraphs. */
    paragraphs: z.array(z.string()),
    /** One line a game, or, in a week where teams play several opponents, one line for each of the best and worst teams. */
    results: z.array(z.object({
      line: z.string(),
      /** The teams the line names: the two sides of a game, one team for a whole-week line or a bye. */
      franchiseIds: z.array(z.string()),
      /** Null for a tie, a bye and a whole-week line. */
      winnerFranchiseId: z.string().nullable(),
    })),
    /** "Closest matchup: ..." without its lead, null with no decided game. */
    closest: z.string().nullable(),
    /** The widest win, null with fewer than two decided games or when it is the closest one too. */
    biggest: z.string().nullable(),
    /** The week's best pickup by the league's own points. `statLine`: up to three of his numbers ("3 HR, 7 RBI, 5 R"), "" with none. */
    pickup: z.object({ player: z.string(), team: z.string(), statLine: z.string() }).nullable(),
    /** The top three of the Power Rankings. */
    power: z.array(z.object({ place: positive, name: z.string() })),
    /** The top four in the standings, with their records ("9-4-1"). */
    standings: z.array(z.object({ name: z.string(), record: z.string() })),
    /** Trades that went through during the week, one sentence each. */
    trades: z.array(z.string()),
    /** Who beat the league median that week; null in a league without a median game. */
    median: z.string().nullable(),
  }).nullable(),
  /** The commissioner has posted this week's recap to league chat. */
  posted: z.boolean(),
  serverNow: timestamp,
});
export type AppWeeklyRecap = z.infer<typeof AppWeeklyRecapSchema>;

const AppRecapStarSchema = z.object({ playerId: z.string(), name: z.string(), points: z.number() });

/**
 * GET /leagues/:id/matchups/:matchupId/recap: the short story of one game, side relative like AppMatchupDetail (`a` is
 * the viewer's own team when they play in it). Hidden lineups stay hidden here as there.
 */
export const AppMatchupRecapSchema = z.object({
  game: AppMatchupGameSchema,
  /** The result in a sentence, with each side's top scorer: "Rally Boys took 7 of 10 categories over Northside Nine. ..." */
  line: z.string(),
  /** The categories a side won, in the league's order; empty in a points matchup and before a result. */
  swings: z.array(z.object({ ...AppStatSchema.shape, pitching: z.boolean(), a: z.number().nullable(), b: z.number().nullable(), winner: z.enum(["a", "b"]) })),
  /** Each side's top three scorers by the league's points, best first. `b` is empty on a bye. */
  stars: z.object({ a: z.array(AppRecapStarSchema), b: z.array(AppRecapStarSchema) }),
  serverNow: timestamp,
});
export type AppMatchupRecap = z.infer<typeof AppMatchupRecapSchema>;

/** A player an Activity row names, with his MLB club and position when the name finds one. */
const AppActivityPlayerSchema = z.object({ name: z.string(), mlbTeam: z.string().nullable(), position: z.string().nullable() });

/**
 * One row of the league home's Activity card. `type` says how to draw it: il (a player back from the IL), move (adds
 * and drops for `team`), team (`team` then `detail`, "joined the league."), league (housekeeping, `detail`), plain
 * (`detail`). It can grow: draw an unknown one as `text`.
 */
export const AppActivityItemSchema = z.object({
  at: timestamp,
  /** It can grow. */
  kind: z.enum(["system", "pick", "bomb", "audit"]),
  /** The line as the league said it. */
  text: z.string(),
  type: z.enum(["il", "move", "team", "league", "plain"]),
  /** "Back From IL", "Back From 60-Day IL", "Roster Move"; null for the other types. */
  badge: z.string().nullable(),
  /** The fantasy team the row is about; null for league and plain rows. */
  team: z.string().nullable(),
  /** team: what happened to it; league and plain: the line to show. Null for il and move. */
  detail: z.string().nullable(),
  /** il: the player. */
  player: AppActivityPlayerSchema.nullable(),
  adds: z.array(AppActivityPlayerSchema),
  drops: z.array(AppActivityPlayerSchema),
  /** move: the commissioner made it. */
  byCommissioner: z.boolean(),
  /** move: when it takes effect, or what else the line said. */
  note: z.string().nullable(),
});
export type AppActivityItem = z.infer<typeof AppActivityItemSchema>;

/** GET /leagues/:id/activity: the newest 40 rows, newest first. */
export const AppActivitySchema = z.object({ items: z.array(AppActivityItemSchema), serverNow: timestamp });
export type AppActivity = z.infer<typeof AppActivitySchema>;

/** GET /leagues/:id/corrections: MLB stat corrections on this league's players, newest first. They apply by themselves. */
export const AppCorrectionsSchema = z.object({
  /** How far back the log reaches. */
  days: positive,
  rows: z.array(z.object({
    gameDate: day,
    playerId: z.string(),
    playerName: z.string(),
    /** The stat as the log names it ("HR", "Home Run Distance"). */
    stat: z.string(),
    from: z.number(),
    to: z.number(),
  })),
  serverNow: timestamp,
});
export type AppCorrections = z.infer<typeof AppCorrectionsSchema>;

/** One team's dues for the season. */
export const AppDuesTeamSchema = z.object({
  franchiseId: z.string(),
  name: z.string(),
  /** A team the viewer runs. */
  mine: z.boolean(),
  amount: z.number(),
  /** What has come in: the full amount once paid, part payments while due, nothing once waived or refunded. */
  paidAmount: z.number(),
  /** What is still due; 0 unless `status` is pending. */
  owed: z.number(),
  /** pending (due), paid, waived, refunded. It can grow. */
  status: z.enum(["pending", "paid", "waived", "refunded"]),
  /** "due", "paid", "paid by card", "paid on Treasury Partner", "waived", "refunded". */
  statusLabel: z.string(),
  paidAt: timestamp.nullable(),
});

/** One prize beyond the payout split, with its dollars and who wins or leads it. */
export const AppPrizeSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** standings, champion, weekly_high, season_stat, side. It can grow. */
  kind: z.enum(["standings", "champion", "weekly_high", "season_stat", "side"]),
  kindLabel: z.string(),
  /** The dollars it pays now: a fixed amount, or its percent of the collected pot. */
  amount: z.number(),
  /** Set when the prize is a percent of the pot. */
  pct: z.number().nullable(),
  /** won (decided), leads (the leader so far), open (nobody yet). */
  status: z.enum(["won", "leads", "open"]),
  winnerFranchiseId: z.string().nullable(),
  winnerName: z.string().nullable(),
  /** "Rally Boys wins", "Rally Boys leads", "Open". */
  winnerLine: z.string(),
  /** What the prize is for ("Best week", "Most HR"). */
  detail: z.string(),
  /** The commissioner marked it paid. A record only: no money moves. */
  paid: z.boolean(),
});

/**
 * GET /leagues/:id/dues?season=: who has paid, the pot, the payout split and the prizes. Read only: paying by card, and
 * every commissioner action, stay on the website (`webUrl`). FanRanked never holds dues.
 */
export const AppDuesSchema = z.object({
  season: z.number().int(),
  /** Dues are open for the season. False: no team owes anything yet, and `teams` is empty. */
  open: z.boolean(),
  /** "4 of 10 paid". Waived teams leave the count. */
  paidLine: z.string(),
  counts: z.object({ total: count, paid: count, pending: count, waived: count, refunded: count }),
  collected: z.number(),
  /** What the season should bring in: every team still owing or paid. */
  expected: z.number(),
  /** Who collects. `held`: "Held by Treasury Partner", null when the commissioner collects. `howToPay`: one sentence. */
  collection: z.object({
    mode: z.enum(["self", "partner"]),
    partnerName: z.string(),
    /** The league's page on the partner's site, where members pay; null until the commissioner adds it. */
    partnerUrl: url.nullable(),
    held: z.string().nullable(),
    howToPay: z.string(),
    /** The pay button: "Pay on Treasury Partner". */
    payLabel: z.string(),
  }),
  /** The league takes cards on the website (it has a payout account): the app opens `webUrl` to pay. */
  cardPayments: z.boolean(),
  /** In the league's order. */
  teams: z.array(AppDuesTeamSchema),
  /** The pot split by the final order; null when the league pays no places. */
  payouts: z.object({
    heading: z.string(),
    pot: z.number(),
    expected: z.number(),
    /** "Pot $1,200 held by Treasury Partner of $1,500 expected." */
    line: z.string(),
    /** standings, last_season, draft_position: what the places follow until the season is played. It can grow. */
    basis: z.string(),
    /** `label` is "1st" or "Regular Season"; `franchiseId` and `name` are null for a place nobody holds yet. */
    lines: z.array(z.object({ label: z.string(), franchiseId: z.string().nullable(), name: z.string().nullable(), amount: z.number(), pct: z.number() })),
  }).nullable(),
  prizes: z.object({
    /** "$150 in prizes from a $1,200 pot." Null with no prizes. */
    line: z.string().nullable(),
    pot: z.number(),
    promised: z.number(),
    /** The payout split's dollars. */
    standingsAmount: z.number(),
    /** Prizes and the payout split promise more than the pot holds. */
    over: z.boolean(),
    /** The note under the Paid marks. */
    paidNote: z.string(),
    items: z.array(AppPrizeSchema),
  }),
  /** The league's Dues page on the website: paying by card and every commissioner action. */
  webUrl: url,
  serverNow: timestamp,
});
export type AppDues = z.infer<typeof AppDuesSchema>;

/** One award as the Awards table shows it. While the season runs, the top two read Leader and Second Place. */
export const AppAwardSchema = z.object({
  /** champion, runnerUp, bestRecord, mostPoints, place, toiletBowl. It can grow. */
  key: z.enum(["champion", "runnerUp", "bestRecord", "mostPoints", "place", "toiletBowl"]),
  label: z.string(),
  franchiseId: z.string().nullable(),
  /** The team as it was named when it won. */
  name: z.string(),
  /** The basis: "Playoffs", "First place so far", "Commissioner decision"; "" with none. */
  note: z.string(),
  mine: z.boolean(),
});

/** GET /leagues/:id/awards?season=: this season's awards (or a past season's) and each week's Team of the Week. */
export const AppAwardsSchema = z.object({
  season: z.number().int(),
  /** unplayed (nothing is an award yet), in_progress (the top two are standings leaders), final. */
  state: z.enum(["unplayed", "in_progress", "final"]),
  awards: z.array(AppAwardSchema),
  /** Each scored week's leader. `scoreLabel`: "5 of 10" categories led, or the points. */
  teamOfTheWeek: z.array(z.object({ week: positive, franchiseId: z.string(), name: z.string(), score: z.number(), of: z.number().int().nullable(), scoreLabel: z.string(), mine: z.boolean() })),
  /** The column head over `scoreLabel`: "Categories Led" or "Score". */
  scoreHeading: z.string(),
  serverNow: timestamp,
});
export type AppAwards = z.infer<typeof AppAwardsSchema>;

const AppTrophySchema = z.object({ key: z.string(), label: z.string(), season: z.number().int() });

/** GET /leagues/:id/trophies?franchiseId=: a team's trophy case (the acting team without one). */
export const AppTrophyCaseSchema = z.object({
  franchiseId: z.string(),
  name: z.string(),
  season: z.number().int(),
  /** Championships, past and this season's. */
  titles: count,
  /** "2 championships.", "No championship yet.", "The case is empty so far." */
  line: z.string(),
  /** This season's awards the team holds. Champion and Runner-up wait for the playoffs. */
  current: z.array(AppTrophySchema),
  /** This season's weeks the team led the league. */
  weekly: z.array(z.object({ week: positive, label: z.string(), score: z.number().nullable() })),
  /** Earlier seasons' awards, newest first. */
  past: z.array(AppTrophySchema),
  /** The share card PNG; fetch it with the same bearer. */
  shareCardUrl: url,
  serverNow: timestamp,
});
export type AppTrophyCase = z.infer<typeof AppTrophyCaseSchema>;

// ── GET /leagues/:id/setup ───────────────────────────────────────────────────

/**
 * One step of the setup checklist the website shows until the season opens (server/hosted/leagueSetup.ts). `key` is
 * settings, seats, keepers, schedule, draft, start, discord or dues, and can grow. `optional` steps never hold the list
 * back from `complete`. `webUrl` opens the place that finishes the step, for the commissioner; null for anyone else.
 */
export const AppSetupItemSchema = z.object({ key: z.string(), label: z.string(), done: z.boolean(), optional: z.boolean(), detail: z.string(), webUrl: url.nullable() });

/** Added Nov 13 2026. Members only. `note`: the line a manager (not the commissioner) reads; null for the commissioner. */
export const AppLeagueSetupSchema = z.object({
  items: z.array(AppSetupItemSchema),
  complete: z.boolean(),
  note: z.string().nullable(),
  serverNow: timestamp,
});
export type AppLeagueSetup = z.infer<typeof AppLeagueSetupSchema>;

// ── GET /leagues/:id/lineup-check ────────────────────────────────────────────

const appPlayerName = z.object({ id: z.string(), name: z.string() });

export const AppLineupIssueSchema = z.object({
  /** il_active, idle_starter, empty_slot, promoted, min_active. It can grow: print `line`. */
  kind: z.string(),
  /** The problem in a sentence. */
  line: z.string(),
  playerId: z.string().nullable(),
  slot: z.string().nullable(),
  /** The move that fixes it: `out` leaves the lineup and `in` takes the seat. `out` is null where the seat is open. */
  swap: z.object({ out: appPlayerName.nullable(), in: appPlayerName }).nullable(),
});

/** Today's lineup at a glance, for the team requests act for. There is no way to ask for another team's. */
export const AppLineupCheckSchema = z.object({
  franchiseId: z.string(),
  date: day,
  /** Most urgent first; empty when the lineup is set. */
  issues: z.array(AppLineupIssueSchema),
  /** Players seated in a lineup spot, and how many of those have a game. */
  starters: count,
  playing: count,
  il: z.object({ used: count, slots: count }),
  /** The day's first pitch; null with no game that day. Before `serverNow`, it has passed. */
  firstLockAt: timestamp.nullable(),
  serverNow: timestamp,
});
export type AppLineupCheck = z.infer<typeof AppLineupCheckSchema>;

// ── GET /leagues/:id/legality ────────────────────────────────────────────────

/**
 * My team's roster legality, as the website's My Team banner says it (shared/hosted/legalityNotice.ts). Added Nov 13 2026.
 * `ok`: the league's legality check has no open issue on my team. `issues`: the banner's lines, a player left in a
 * reserve spot he no longer fits first (also while his grace runs, and when the commissioner excused him), then every
 * other open issue. Empty in Off-Season Mode, when roster rules are paused.
 */
export const AppLegalityIssueSchema = z.object({
  /** Stable for the issue: roster_over, rookies_min, rookies_max, cap_over, cap_floor, moves_week, or a kind and an id
   *  ("il_healthy:p1", "minors_graduated:p1", "na_ineligible:p1", "taxi_ineligible:p1", "outside_pool:p1",
   *  "mlb_team_over:NYY", "min_active:C"). It can grow. */
  key: z.string(),
  /** Ready to print. */
  message: z.string(),
  /** What to do, or what the league does until it is fixed; ready to print. */
  fix: z.string().nullable(),
  /** The day the league's enforcement starts (a reserve player's grace runs out); null when it applies already or never. */
  dueOn: day.nullable(),
});
export const AppLegalitySchema = z.object({ ok: z.boolean(), issues: z.array(AppLegalityIssueSchema) });
export type AppLegality = z.infer<typeof AppLegalitySchema>;

// ── GET /leagues/:id/targets/:franchiseId? ───────────────────────────────────

export const AppCategoryTargetSchema = z.object({
  ...AppStatSchema.shape,
  /** push, hold, punt, safe, even. It can grow: print `callLabel`. */
  call: z.string(),
  callLabel: z.string(),
  /** The team's season total. */
  value: z.number().nullable(),
  rank: positive,
  /** What passes the team one place up; null in first place, or where no number can say it. */
  gapUp: z.number().nullable(),
  /** What the team one place down needs to pass this one; null in last place, or where no number can say it. */
  cushion: z.number().nullable(),
});

export const AppCategoryTargetsSchema = z.object({
  franchiseId: z.string(),
  /** `categories` fills the tables. `points` and `none` have nothing to show; `note` says why. */
  kind: z.enum(["categories", "points", "none"]),
  /** The share of the season left, 0 to 1. */
  remaining: z.number(),
  /** Most useful first. A one-word call and the numbers, no written advice. */
  targets: z.array(AppCategoryTargetSchema),
  /** Every team, best first. `odds` is a percent. */
  titleOdds: z.array(z.object({ franchiseId: z.string(), name: z.string(), odds: z.number(), place: positive })),
  /** Why there are no targets to show; null when there are. */
  note: z.string().nullable(),
  serverNow: timestamp,
});
export type AppCategoryTargets = z.infer<typeof AppCategoryTargetsSchema>;
// ── GET /leagues/:id/players and /prospects ─────────────────────────────────

const AppPlayerGameSchema = z.object({
  opponent: z.string(),
  home: z.boolean(),
  date: day,
  startsAt: timestamp.nullable(),
  status: z.string().nullable(),
  live: z.boolean(),
  final: z.boolean(),
  /**
   * As the team view's game (AppTeamGameSchema): runs for his club and its opponent, null until the game has a score;
   * the inning ("Top 5th"), null until it has a linescore. Added Nov 13 2026, so optional in the contract.
   */
  score: AppGameScoreSchema.nullable().optional(),
  inning: z.string().nullable().optional(),
});

/** A minor leaguer's latest line. `line` is ready to print: ".308/.407/.532, 12 HR, 17 SB, 307 PA". */
const AppPlayerMinorsSchema = z.object({ level: z.string(), line: z.string() });

/** One player on the board. Rows say who holds a player, never where he sits, so a hidden lineup stays hidden. */
export const AppPlayerRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  team: z.string().nullable(),
  positions: z.array(z.string()),
  /** H or P. A search mixes the two, so read each row's own. */
  side: z.enum(["H", "P"]),
  rank: z.number().nullable(),
  dollars: z.number().nullable(),
  rate: z.number().nullable(),
  consensusRank: z.number().nullable(),
  age: z.number().nullable(),
  eta: z.string().nullable(),
  /** Percent of in-season leagues that roster him. */
  rosteredPct: z.number().nullable(),
  addsWeek: z.number(),
  dropsWeek: z.number(),
  points: z.number().nullable(),
  /** His line for the range, by stat key. A stat he has none of is absent. Empty for a minor leaguer: read `minors`. */
  line: z.record(z.string(), z.number()),
  minors: AppPlayerMinorsSchema.nullable(),
  /** His club's games in the next seven days. */
  gamesWeek: z.number().nullable(),
  /** A pitcher's probable starts in the next seven days. */
  starts: z.array(z.object({ date: day, opponent: z.string().nullable(), home: z.boolean() })),
  /** `next` fills only when he plays neither today nor tomorrow. */
  games: z.object({ today: AppPlayerGameSchema.nullable(), tomorrow: AppPlayerGameSchema.nullable(), next: AppPlayerGameSchema.nullable() }),
  injured: z.boolean(),
  /** A commissioner's injury tag. */
  injury: z.string().nullable(),
  prospect: z.boolean(),
  inMinors: z.boolean(),
  /** The team or teams holding him, ready to print; null when no team does. */
  owner: z.string().nullable(),
  /** This team can add him: a free agent, or held where this league allows copies and this team can still add him. */
  addable: z.boolean(),
  waiversUntil: timestamp.nullable(),
  /** Added Dec 12 2026. "Waivers set by the commissioner" when his waiver status is the commissioner's (Waiver Dates); print it beside the status. */
  waiversNote: z.string().nullable().optional(),
  claimRunsAt: timestamp.nullable(),
  /** His game has started, so a move on him waits. */
  locked: z.boolean(),
  watched: z.boolean(),
  /** The owner's salary cell, in a league with salaries. */
  salary: z.string().nullable(),
  /** A free agent's surplus over what he signs for, in a salary league; `pickupHead` names the column. */
  pickup: z.object({ cell: z.string(), sub: z.string(), tone: z.enum(["pos", "neg"]).nullable() }).nullable(),
  /**
   * His stat columns in the Players list's `filters.mode` (Per Game: over G; Per 600 PA: over PA; a rate stat as in
   * `line`), by stat key, unrounded: the website prints Per Game to two places and Per 600 PA whole. Present only when
   * that mode is not totals, and only on a row of the board's own side. Added Nov 15 2026, so optional in the contract.
   */
  modeLine: z.record(z.string(), z.number()).optional(),
});

export const AppPlayersSchema = z.object({
  slot: z.enum(["H", "P"]),
  /** Echoes the query. */
  scope: z.string(),
  pool: z.string(),
  scoring: z.enum(["categories", "points"]),
  /** The slot's category columns, in the league's standing order. Empty in a points league. */
  stats: z.array(AppStatSchema),
  range: z.object({ key: z.string(), label: z.string(), from: z.string().nullable(), to: z.string().nullable() }),
  /** The range keys this board can read now. */
  ranges: z.array(z.string()),
  total: count,
  page: count,
  pages: count,
  pageSize: positive,
  /** Players in each pool for this slot and scope; null on a search. */
  poolCounts: z.record(z.string(), z.number()).nullable(),
  /** The MLB season the stats are from. */
  statsSeason: z.number().nullable(),
  /** The clubs a league limits its pool to; null when it takes every club. */
  leaguePool: z.object({ label: z.string(), short: z.string().nullable(), teams: z.array(z.string()).nullable() }).nullable(),
  /** The acting team's room to add; null with no team. `addsClosed` says why adds are off. */
  roster: z.object({
    count: z.number(),
    max: z.number().nullable(),
    movesOpen: z.boolean(),
    addsClosed: z.string().nullable(),
    /** Null with no add limits. */
    moves: AppMoveBudgetSchema.nullable(),
  }).nullable(),
  waivers: z.object({
    mode: z.string(),
    nextRunAt: timestamp.nullable(),
    minBid: z.number().nullable(),
    postDropDays: z.number().nullable(),
    /** claim or instant. It reads instant while the league's open pickups window is open, when free agents add at once. */
    freeAgents: z.string().nullable(),
    addEffective: z.string().nullable(),
    /** An add lands this day while the week is locked. */
    effectiveOn: z.string().nullable(),
    requireDrop: z.boolean(),
    /**
     * Added Nov 17 2026. How a free agent (a row with no `waiversUntil`) is acquired right now. `how`: add (at once) or
     * claim; it can grow. `system`: what decides a claim on a free agent (faab, rolling, reverse_standings, continual),
     * while `mode` decides a player on waivers; the two are the same in most leagues. `runsAt`: when a claim on one is
     * decided. `openUntil`: when an open pickups window closes, while one is open.
     */
    freeAgentsNow: z.object({ how: z.string(), system: z.string(), runsAt: timestamp.nullable(), openUntil: timestamp.nullable() }).optional(),
    /** Added Nov 17 2026. The open pickups window, where the league runs one: `line` is ready to print (open until when, or when it next starts). Null elsewhere. */
    openPickups: z.object({ open: z.boolean(), opensAt: timestamp.nullable(), closesAt: timestamp.nullable(), nextOpensAt: timestamp.nullable(), line: z.string().nullable() }).nullable().optional(),
    /** Added Nov 17 2026. The league's system or systems, ready to print: "FAAB", or "Waivers: Rolling priority · Free agents: FAAB". */
    systemsLine: z.string().optional(),
  }).nullable(),
  pickupHead: z.string().nullable(),
  players: z.array(AppPlayerRowSchema),
  serverNow: timestamp,
  /** The More Filters and stat mode this answer applied (shared/mobile/appApiPlayers.ts). Added Nov 15 2026, so optional in the contract. */
  filters: AppPlayersFiltersSchema.optional(),
});
export type AppPlayers = z.infer<typeof AppPlayersSchema>;

export const AppProspectSchema = z.object({
  id: z.string(),
  name: z.string(),
  team: z.string().nullable(),
  positions: z.array(z.string()),
  age: z.number().nullable(),
  eta: z.string().nullable(),
  /** His place on the staff prospect board. */
  rank: z.number().nullable(),
  ownerId: z.string().nullable(),
  owner: z.string().nullable(),
  /** Another team's unlocked starting seat reads null in a league that hides lineups. */
  slot: z.string().nullable(),
  /** In a minors spot. */
  parked: z.boolean(),
  minors: AppPlayerMinorsSchema.nullable(),
  on40: z.boolean(),
  injured: z.boolean(),
  level: z.string().nullable(),
});

export const AppProspectsSchema = z.object({
  rostered: z.array(AppProspectSchema),
  free: z.array(AppProspectSchema),
  /** One sentence on what the list is. */
  line: z.string(),
  serverNow: timestamp,
});
export type AppProspects = z.infer<typeof AppProspectsSchema>;

// ── GET /leagues/:id/players/:playerId ───────────────────────────────────────

/** A stat line by stat key; a stat he has none of is absent. */
export const statLine = z.record(z.string(), z.number());

/**
 * One span of his stats, as the website's player profile shows it. `line` reads against the card's `stats` and
 * `extraStats`; `box` is the counting line in the ledger's keys (AB, H, HR, R, RBI, SB for a hitter; OUTS, ER, K_P, W,
 * SV for a pitcher), so H/AB or innings can lead the row.
 */
export const AppPlayerCardRangeSchema = z.object({
  /** today, 7, 14, 30, season, pergame, ros. Can grow: print an unknown one by its `label`. */
  key: z.string(),
  label: z.string(),
  games: z.number().nullable(),
  line: statLine,
  box: statLine,
  /** Fantasy points over the span in a points league, where the website scores it (7, 14, season); else null. */
  points: z.number().nullable(),
  /** His Player Values dollars and rank over the span. */
  dollars: z.number().nullable(),
  rank: z.number().nullable(),
  /** The rest-of-season projection. */
  projected: z.boolean(),
  /** The season over games played: counting stats only, rates blank. */
  perGame: z.boolean(),
  /**
   * The Season range only: his MLB percentile in each of the card's `stats` and `extraStats` that has one, by stat key,
   * 0 to 100 and already flipped so higher is better (a low ERA reads high): what the website card shades his season
   * line by (the player page's bands, none under 50 PA or 20 IP). A stat with no percentile is absent. Added Dec 12
   * 2026, so optional in the contract; every card from then on fills it on the Season range.
   */
  percentiles: z.record(z.string(), z.number()).optional(),
});

/**
 * The pitcher who actually started a game for the other club, from MLB's box score (the first pitcher it lists for
 * that side, an opener included), never the announced probable. `id` is his FanRanked player id (open his card with
 * it), null when we do not carry him; `hand` is the hand he throws with, null when not known.
 */
export const AppOppStarterSchema = z.object({ id: z.string().nullable(), name: z.string(), hand: z.enum(["L", "R"]).nullable() });
export type AppOppStarter = z.infer<typeof AppOppStarterSchema>;

/** One MLB game, newest first, over the last 30 days. */
export const AppPlayerCardGameSchema = z.object({
  date: day, opponent: z.string().nullable(), home: z.boolean(), won: z.boolean().nullable(), line: statLine, box: statLine,
  /**
   * The other club's starter (for a pitcher, the man who started against him). Null when MLB's box scores for the
   * season have not been read yet (the first card after a restart) or list none. Added Dec 12 2026, so optional in
   * the contract; every card from then on fills it.
   */
  oppStarter: AppOppStarterSchema.nullable().optional(),
});

/** A team holding him. `slot` is null while a hidden lineup keeps another team's seat private; IL and minors spots show. */
export const AppPlayerCardOwnerSchema = z.object({ franchiseId: z.string(), franchise: z.string(), mine: z.boolean(), slot: z.string().nullable() });

/** His club's games in the next seven days, with the other side's probable starter. */
export const AppPlayerCardScheduleSchema = z.object({
  date: day, opponent: z.string().nullable(), home: z.boolean(), startsAt: timestamp.nullable(), status: z.string().nullable(), probable: z.string().nullable(),
  /**
   * The probable starter's player id (open his card with it), the hand he throws with, and his ERA and WHIP this
   * season (null before he has pitched this season); all null with no probable named. Added Dec 12 2026, so optional
   * in the contract; every card from then on fills them.
   */
  probableId: z.string().nullable().optional(),
  probableHand: z.enum(["L", "R"]).nullable().optional(),
  probableEra: z.number().nullable().optional(),
  probableWhip: z.number().nullable().optional(),
});

/**
 * One stat of his Statcast Profile, the website card's Overview bars in its order: the AppStat facts, his value (in
 * `format`'s units: a `percent` is a ratio, 0.125 reads 12.5%) and his MLB percentile, 0 to 100 and already flipped so
 * higher is better; each null when he has none (no percentile under 50 PA or 20 IP).
 */
export const AppPlayerCardStatcastRowSchema = AppStatSchema.extend({ value: z.number().nullable(), percentile: z.number().nullable() });
/** His Statcast Profile for one MLB season: the last one played in the off-season, this one in season. */
export const AppPlayerCardStatcastSchema = z.object({ season: z.number().int(), rows: z.array(AppPlayerCardStatcastRowSchema) });

/**
 * His last 7, 15 and 30 games (`key` g7, g15, g30; games, not days), each ending on his last game this season: `games`
 * in the window (fewer than its size early in the season), `line` in the card's `stats` and `extraStats` keys, `box` in
 * the ledger's keys as a range's, and the window's Player Values dollars and rank in this league (the website card's
 * rolling value: the window read as a full season and priced in the season's pool).
 */
export const AppPlayerCardRollingSchema = z.object({
  key: z.string(), label: z.string(), games: z.number().int(), dollars: z.number().nullable(), rank: z.number().nullable(), line: statLine, box: statLine,
});

/** A league move that named him, newest first, ready to print, with his Player Values dollars that day. */
export const AppPlayerCardMoveSchema = z.object({
  date: day,
  /** draft, free_agent, waiver, trade, release, add, drop, add_drop, commissioner. Can grow. */
  kind: z.string(),
  text: z.string(),
  dollars: z.number().nullable(),
});

/**
 * One player as this league sees him, the website's player profile. Values are dollars and ranks, never a verdict.
 * `can` is what the acting team may send now: `add` covers an add that becomes a claim, and `claim` says it will be one
 * (he is on waivers, or the league takes claims for free agents), so the add sheet asks for a bid in a FAAB league.
 * `watch` is for the league's managers and commissioners; a public league's visitor reads the card with no star.
 * Everything in `can` is false for a sample league's visitor, seated or not, whose writes are refused.
 */
/** One hitting split as the website's profile shows it: the slash line, OPS and Savant's expected wOBA with its percentile. */
export const AppPlayerCardSplitSchema = z.object({
  pa: z.number().nullable(), avg: z.number().nullable(), obp: z.number().nullable(), slg: z.number().nullable(), ops: z.number().nullable(),
  xwoba: z.number().nullable(),
  /** 0 to 100 within the league's same cut; null under the cut's plate appearance floor. */
  xwobaPct: z.number().nullable(),
});
export type AppPlayerCardSplit = z.infer<typeof AppPlayerCardSplitSchema>;

// ── Player notes and the commissioner's injury tag on the player card (added Nov 13 2026) ─────────────────────────

/**
 * His notes as the website's Notes tab shows them to this reader. `mine`: the reader's own private note, null with none;
 * `mineUpdatedAt` when it was last saved. `league`: every member reads these, newest first; `canEdit` the reader wrote
 * it, `canDelete` the reader wrote it or runs the league. `canWriteLeague`: the reader may add a league note (the league
 * lets members write them, or the reader runs it); false for a public league's visitor and a sample league's viewer,
 * who may write no note at all (`canWritePrivate` false too). `maxLength` (added Nov 14 2026): the longest note the write
 * takes, in characters, the same limit the website's note boxes carry; cap the input there.
 */
export const AppPlayerNotesSchema = z.object({
  mine: z.string().nullable(),
  mineUpdatedAt: timestamp.nullable(),
  league: z.array(z.object({ id: z.string(), author: z.string(), body: z.string(), updatedAt: timestamp, canEdit: z.boolean(), canDelete: z.boolean() })),
  canWriteLeague: z.boolean(),
  canWritePrivate: z.boolean(),
  maxLength: z.number().int(),
});
export type AppPlayerNotes = z.infer<typeof AppPlayerNotesSchema>;

/**
 * A commissioner's injury tag in force today, whole: the league's label for it (Suspended, Paternity), the
 * commissioner's note, and the last day it runs (null: until cleared). `player.injuryTag` keeps the label alone.
 */
export const AppPlayerInjuryTagSchema = z.object({ label: z.string(), note: z.string().nullable(), until: day.nullable() });

/**
 * PUT /leagues/:id/players/:playerId/note. `scope` "private": set the reader's private note, or clear it with an empty
 * body. `scope` "league": add a league note, or with `noteId` edit one the reader wrote, or delete one (empty body; the
 * reader's own, or any as the commissioner). A note runs up to 1,000 characters (`notes.maxLength`); a longer body is a
 * 400 VALIDATION_ERROR.
 * `clientId` (added Nov 14 2026): one UUID per league note the phone composes, sent again on every retry of that add; a
 * retry answers the note the first send added, with `repeat: true`, and adds no second copy. Only an add uses it (no
 * `noteId`): a private note's set or clear and a league note's edit land the same way twice. Leave it out and every
 * add is a new note, as before.
 */
export const AppPlayerNoteWriteSchema = z.object({
  scope: z.enum(["private", "league"]),
  body: z.string().max(PLAYER_NOTE_MAX),
  noteId: z.string().min(1).max(64).optional(),
  clientId: z.string().uuid().optional(),
});
/** `repeat` (added Nov 14 2026): this request's clientId was already sent, so nothing new was saved; `notes` reads what is there now. */
export const AppPlayerNoteResultSchema = z.object({ playerId: z.string(), notes: AppPlayerNotesSchema, serverNow: timestamp, repeat: z.boolean() });
export type AppPlayerNoteResult = z.infer<typeof AppPlayerNoteResultSchema>;

export const AppPlayerCardSchema = z.object({
  player: z.object({
    id: z.string(),
    name: z.string(),
    team: z.string().nullable(),
    positions: z.array(z.string()),
    /** The commissioner changed his positions here: one sentence saying so. */
    positionNote: z.string().nullable(),
    age: z.number().nullable(),
    /** H or P: which side his stats and `stats` read. A two-way player reads as a hitter. */
    side: z.enum(["H", "P"]),
    /** MLB's injury status ("10-Day IL"), and the body part when MLB gives one; both null for a healthy player (MLB's "Active"). */
    injury: z.string().nullable(),
    injuryDetail: z.string().nullable(),
    /** A commissioner's injury tag in force today (Suspended, Paternity). */
    injuryTag: z.string().nullable(),
    onIl: z.boolean(),
    /** A team holds him in a minors spot. */
    inMinors: z.boolean(),
    /**
     * A prospect: the orange P, by the Players board's rule (players.is_prospect, as AppPlayerRowSchema.prospect reads it).
     * Added Dec 6 2026, so optional in the contract; every card from then on fills it.
     */
    prospect: z.boolean().optional(),
    /** Tonight's spot in his club's posted batting order. */
    battingOrder: z.number().int().nullable(),
  }),
  scoring: z.enum(["categories", "points"]),
  /** His side's categories in the league's standing order. Empty in a points league. */
  stats: z.array(AppStatSchema),
  /** The rate columns the website's card adds that are not categories here (AVG, OBP, SLG, OPS; ERA, WHIP, K9). */
  extraStats: z.array(AppStatSchema),
  /** The MLB season the stats are from. */
  statsSeason: z.number().nullable(),
  owners: z.array(AppPlayerCardOwnerSchema),
  /** Percent of in-season leagues that roster him. */
  rosteredPct: z.number().nullable(),
  /** His Player Values in this league: season dollars and rank, his rank at his first position, the change over 14 days. */
  values: z.object({
    dollars: z.number().nullable(),
    rank: z.number().nullable(),
    positionRank: z.object({ position: z.string(), rank: positive, of: positive }).nullable(),
    change14: z.number().nullable(),
    /**
     * His projected season's dollars and rank in this league (appApiPlayerFrank.ts): the rest of this season in season,
     * next season once it is over. Added Dec 12 2026, so optional in the contract; every card from then on fills it
     * whenever the website card has a projection row for him, and leaves it out when it has none.
     */
    projected: AppPlayerProjectedSchema.optional(),
  }),
  /** His season dollars and rank by day, from the nightly snapshots, oldest first. */
  valueTrend: z.array(z.object({ date: day, dollars: z.number(), rank: z.number() })),
  /** His salary here and the seasons he has been kept, in a league with salaries; null otherwise. */
  salary: z.object({ amount: z.number(), keptSeasons: count }).nullable(),
  ranges: z.array(AppPlayerCardRangeSchema),
  gameLog: z.array(AppPlayerCardGameSchema),
  schedule: z.array(AppPlayerCardScheduleSchema),
  /** MLB moves on him in the last 30 days, while a team here holds him. */
  news: z.array(AppNewsItemSchema),
  moves: z.array(AppPlayerCardMoveSchema),
  /** Hitters only: against left- and right-handed pitching, at home and away; null for a pitcher or when MLB has none. */
  splits: z.object({ vsLeft: AppPlayerCardSplitSchema.nullable(), vsRight: AppPlayerCardSplitSchema.nullable(), home: AppPlayerCardSplitSchema.nullable(), away: AppPlayerCardSplitSchema.nullable() }).nullable(),
  /** He is on waivers until then, and a claim on him is decided at `claimRunsAt`. */
  waiversUntil: timestamp.nullable(),
  /** Added Dec 12 2026. "Waivers set by the commissioner" when his waiver status is the commissioner's (Waiver Dates). */
  waiversNote: z.string().nullable().optional(),
  claimRunsAt: timestamp.nullable(),
  /** Why the acting team cannot add now (a team lock, Off-Season Mode, a best ball league); null when it can or has no team. */
  addsClosed: z.string().nullable(),
  watched: z.boolean(),
  can: z.object({ add: z.boolean(), claim: z.boolean(), drop: z.boolean(), watch: z.boolean() }),
  serverNow: timestamp,
  /** Added Nov 13 2026, so optional in the contract; every card from then on fills both. */
  notes: AppPlayerNotesSchema.optional(),
  /** The commissioner's injury tag in force today; null when none. */
  injuryTag: AppPlayerInjuryTagSchema.nullable().optional(),
  /**
   * His Full Player Page on the website (the website card's Full Player Page link): every season of his stats, his
   * rankings and projections. Open it in the browser; it is not a league page. Added Dec 9 2026, so optional in the
   * contract; every card from then on fills it.
   */
  pageUrl: url.optional(),
  /**
   * Frank's seven seasons for him priced in this league's settings, their total and its rank (appApiPlayerFrank.ts), for
   * every player on the card, rostered or not; null when Frank has no seasons for him. His earned seasons in this
   * league's money are the /career answer's. Added Dec 12 2026, so optional in the contract; every card from then on
   * fills it.
   */
  frank: AppPlayerFrankSchema.nullable().optional(),
  /**
   * His Statcast Profile (AppPlayerCardStatcastSchema); null when he has no MLB line that season. Added Dec 12 2026, so
   * optional in the contract; every card from then on fills it.
   */
  statcast: AppPlayerCardStatcastSchema.nullable().optional(),
  /** His last 7, 15 and 30 games (AppPlayerCardRollingSchema); empty before his fifth game of the league's season. Added Dec 12 2026, so optional in the contract; every card from then on fills it. */
  rolling: z.array(AppPlayerCardRollingSchema).optional(),
  /**
   * For an empty Moves tab: the day he can first move here (the league's next draft starts, or today while it runs;
   * null when no draft is ahead of him), and the website's line under its empty tab, ready to print ("He is a free
   * agent in this league. Once a team adds or claims him, ..."). Both null when he has a move here. Added Dec 12 2026,
   * so optional in the contract; every card from then on fills them.
   */
  firstMoveAt: day.nullable().optional(),
  firstMoveLine: z.string().nullable().optional(),
  /**
   * His rankings, as the website card's Rankings tab shows them (appApiPlayerRanks.ts): the staff board, every board's
   * rank with its name and link, and the consensus. What Moved and Rank Over Time come from GET .../rankings. Null when
   * FanRanked has no rankings for him; left out when the rankings read did not finish in the card's time, so ask
   * GET .../rankings then. Added Dec 12 2026, so optional in the contract; every card from then on fills it.
   */
  rankings: AppPlayerCardRankingsSchema.nullable().optional(),
});
export type AppPlayerCard = z.infer<typeof AppPlayerCardSchema>;

// ── GET /leagues/:id/players/:playerId/career (added Dec 9 2026) ──────────────────────────────────────────────────

/**
 * One MLB season of his career, as the website card's Career view prints it (Value Trend, Career): his line in this
 * league's columns, and the dollars and rank that season earned under this league's scoring, size and roster. `label`
 * is the season and his club ("2024 NYY"); a season split between clubs reads the year alone and `team` null. `line`
 * reads against the answer's `stats` and `extraStats`; `box` is the counting line in the ledger's keys, as the card's
 * ranges carry it.
 */
export const AppPlayerCareerSeasonSchema = z.object({
  season: z.number().int(),
  label: z.string(),
  team: z.string().nullable(),
  age: z.number().nullable(),
  games: z.number().nullable(),
  line: statLine,
  box: statLine,
  dollars: z.number().nullable(),
  rank: z.number().nullable(),
});

/**
 * His career, season by season, oldest first: each MLB season he played with 30 PA or 10 IP and up (a cup of coffee
 * is left out). The same read as the website card's Career view (GET /api/hosted/leagues/:id/fun/player/:id/career).
 * Ask for it when the career view opens, never with the card: a career not read lately takes several seconds.
 * `seasons` is empty for a player with no MLB season yet. An unknown player is 404 `not_found`.
 */
export const AppPlayerCareerSchema = z.object({
  playerId: z.string(),
  /** H or P, as the card's `player.side`. */
  side: z.enum(["H", "P"]),
  /** His side's categories in the league's standing order (empty in a points league), and the rate columns beside them. */
  stats: z.array(AppStatSchema),
  extraStats: z.array(AppStatSchema),
  seasons: z.array(AppPlayerCareerSeasonSchema),
  serverNow: timestamp,
});
export type AppPlayerCareer = z.infer<typeof AppPlayerCareerSchema>;

// ── GET /leagues/:id/streams and /leagues/:id/hot (added Nov 13 2026) ────────────────────────────────────────────

/** A list's range, as the Players board names it (AppPlayersSchema.range). */
const AppListRangeSchema = z.object({ key: z.string(), label: z.string(), from: z.string().nullable(), to: z.string().nullable() });

/**
 * A free agent to stream: the Players row (AppPlayerRowSchema) with why he is on the list. `score` is the website's
 * Streams score (his line in each category, scaled across the free-agent pool and weighted by the team's needs, times
 * his games or probable starts), higher first. `helps`: the one or two categories he helps most, by stat key.
 * `windowGames`: his club's games from `from` to `to`; `startDays`: a pitcher's probable starts in that window.
 * `reason` is ready to print ("6 games. Helps HR, SB.").
 */
export const AppStreamRowSchema = AppPlayerRowSchema.extend({
  score: z.number(),
  helps: z.array(z.string()),
  windowGames: count,
  startDays: z.array(day),
  reason: z.string(),
});

/**
 * GET /leagues/:id/streams?slot=H|P, the website's Streams list: up to 40 free agents for the next seven days (`from` to
 * `to`), best first. `needs`: the categories the acting team's needs push, as labels (empty with no team, or outside a
 * category league); `line` the website's sentence above the list. `columns`: the slot's categories, which each row's
 * `line` reads (empty in a points league).
 */
export const AppStreamsSchema = z.object({
  slot: z.enum(["H", "P"]),
  from: day,
  to: day,
  needs: z.array(z.string()),
  line: z.string(),
  columns: z.array(AppStatSchema),
  range: AppListRangeSchema,
  rows: z.array(AppStreamRowSchema),
  serverNow: timestamp,
});
export type AppStreams = z.infer<typeof AppStreamsSchema>;

/**
 * A hot player: the Players row with what made him hot over the last seven days. `score` 0 to 100, the website's 7-Day
 * Score. `hotIn`: the one or two categories behind it, with his seven-day value in the stat's own units. `hotGames`:
 * games in those seven days, null when the line has none. `reason` is ready to print ("Hot in HR, SB."), empty when no
 * single category stands out.
 */
export const AppHotRowSchema = AppPlayerRowSchema.extend({
  score: z.number(),
  hotIn: z.array(z.object({ key: z.string(), label: z.string(), value: z.number() })),
  hotGames: z.number().nullable(),
  reason: z.string(),
});

/**
 * GET /leagues/:id/hot, the website's Who Is Hot: up to 12 free agents, then up to 12 rostered players, each group best
 * first. A rostered row carries `owner`; a free agent's is null. `columns`: hitting then pitching categories; a row's
 * `side` says which of them its `line` reads. `range` is the seven days the rows' lines cover.
 */
export const AppHotSchema = z.object({
  line: z.string(),
  columns: z.array(AppStatSchema),
  range: AppListRangeSchema,
  rows: z.array(AppHotRowSchema),
  serverNow: timestamp,
});
export type AppHot = z.infer<typeof AppHotSchema>;

// ── GET /leagues/:id/team/:franchiseId/profile (added Nov 13 2026) ──────────────────────────────────────────────

/**
 * A team's header on its page, any team in the league: who runs it (as the league page names them; null for an open
 * seat, and in a sample league for every seat but the reader's own) and its Trophy Case as the website's rail shows it.
 * `trophies`: season awards, this season's first, then past seasons newest first; `key` is champion, runnerUp,
 * bestRecord or mostPoints and can grow. `weekly`: this season's weekly high scores. `titles`: championships, every
 * season. `trophyLine`: the case's one sentence. A team's moves are GET /moves?franchiseId=.
 */
export const AppTeamProfileSchema = z.object({
  franchiseId: z.string(),
  teamName: z.string(),
  mine: z.boolean(),
  manager: z.string().nullable(),
  trophies: z.array(z.object({ season: z.number().int(), key: z.string(), label: z.string() })),
  weekly: z.array(z.object({ week: positive, label: z.string(), score: z.number().nullable() })),
  titles: count,
  trophyLine: z.string(),
  serverNow: timestamp,
});
export type AppTeamProfile = z.infer<typeof AppTeamProfileSchema>;

// ── POST /leagues/:id/roster/add and /roster/drop, GET /claims, PATCH and DELETE /claims/:claimId ──

export const playerRef = z.string().min(1).max(64);
const moveWhen = z.enum(["now", "tomorrow"]);

/** Add a player, with an optional drop. Whether it lands now, becomes a claim or waits for a later day is the league's call. */
export const AppRosterAddSchema = z.object({
  playerId: playerRef,
  dropPlayerId: playerRef.nullable().optional(),
  /** Dollars, read when the add becomes a claim in a FAAB league. */
  bid: z.number().finite().nonnegative().optional(),
  /** "tomorrow" asks for the next day where the league leaves the choice to the manager. */
  effective: moveWhen.optional(),
});
export type AppRosterAdd = z.infer<typeof AppRosterAddSchema>;

/** `effective`: "next_day" is the same ask as "tomorrow" (added Nov 13 2026). */
export const AppRosterDropSchema = z.object({ playerId: playerRef, effective: z.enum(["now", "tomorrow", "next_day"]).optional() });
export type AppRosterDrop = z.infer<typeof AppRosterDropSchema>;

/**
 * Fields left out keep their value. `dropPlayerId: null` removes the drop (and with it the alternate drops).
 * Claim plans (added Nov 13 2026): `altDropPlayerIds` replaces the claim's alternate drops, at most two, tried in order
 * when the first drop is gone by the time claims run (an empty list clears them; they ride only with a first drop).
 * `groupId` moves the claim into one of the team's groups (GET /claims `groups`), or out of its group with null.
 */
export const AppClaimEditSchema = z.object({
  bid: z.number().finite().nonnegative().optional(),
  dropPlayerId: playerRef.nullable().optional(),
  altDropPlayerIds: z.array(playerRef).max(MAX_ALT_DROPS).optional(),
  groupId: z.string().min(1).max(40).nullable().optional(),
});
export type AppClaimEdit = z.infer<typeof AppClaimEditSchema>;

// ── Claim plans (added Nov 13 2026): PUT /leagues/:id/claims/order, PUT /claims/groups, PUT /claims/groups/:groupId ──
// The website's waiver page plans (shared/hosted/claimGroups.ts): the order a team's claims are decided in, contingency
// groups that stop after Most Adds wins, and alternate drops. Each write answers with GET /claims.

/** The team's pending claim ids in the order it wants them decided; ids that are not its pending claims are left out. */
export const AppClaimOrderSchema = z.object({ ids: z.array(z.string().min(1).max(64)).max(MAX_ORDERED_CLAIMS) });
export type AppClaimOrder = z.infer<typeof AppClaimOrderSchema>;

/** One group's Most Adds: 1 up to the group's `maxAddsLimit`. */
export const AppClaimGroupEditSchema = z.object({ maxAdds: z.number().int().min(1).max(MAX_GROUP_ADDS) });
export type AppClaimGroupEdit = z.infer<typeof AppClaimGroupEditSchema>;

/**
 * The team's whole group list, replacing what is there (how a group is made, as on the website). A group keeps its `id`
 * when sent (a new one gets an id); claim ids that are not the team's pending claims are left out, a claim sits in one
 * group at most, and a group with fewer than two claims is dropped. `maxAdds` is kept between 1 and 10.
 */
export const AppClaimGroupsSchema = z.object({
  groups: z.array(z.object({
    id: z.string().max(40).optional(),
    name: z.string().max(40).nullable().optional(),
    claimIds: z.array(z.string().min(1).max(64)).max(MAX_ORDERED_CLAIMS),
    maxAdds: z.number().int().min(1).max(MAX_GROUP_ADDS),
  })).max(MAX_ORDERED_CLAIMS),
});
export type AppClaimGroups = z.infer<typeof AppClaimGroupsSchema>;

/** One of a claim's alternate drops, in the order they are tried. */
export const AppClaimAltDropSchema = z.object({ playerId: z.string(), name: z.string().nullable() });

/** A contingency group: once its claims have won `maxAdds` adds in a run, the rest of it is skipped (not lost). */
export const AppClaimGroupSchema = z.object({
  id: z.string(),
  /** The manager's name for it; null when none was given (the website shows "Group 1"). */
  name: z.string().nullable(),
  maxAdds: positive,
  /** The most `maxAdds` may be: one fewer than the group's pending claims, at most 10. */
  maxAddsLimit: positive,
});
export type AppClaimGroup = z.infer<typeof AppClaimGroupSchema>;

/** A team's place in the league's waiver order. */
export const AppWaiverPlaceSchema = z.object({
  franchiseId: z.string(),
  name: z.string(),
  /** 1 claims first. In a FAAB league the higher bid wins, then more FAAB left, then this order. */
  position: positive,
  /** FAAB left this season, in a FAAB league; null otherwise. */
  faab: z.number().nullable(),
  /** A team the caller runs. */
  mine: z.boolean(),
});
export type AppWaiverPlace = z.infer<typeof AppWaiverPlaceSchema>;

/** One of the acting team's moves that waits: a claim for the waiver run, or an add or a drop queued for a later day. */
export const AppClaimSchema = z.object({
  id: z.string(),
  /** claim, queued_add, queued_drop. */
  kind: z.enum(["claim", "queued_add", "queued_drop"]),
  /** The player coming in; for a queued drop, the player going out. */
  playerId: z.string(),
  player: z.string().nullable(),
  /** The player leaving with a claim or a queued add; null for a queued drop. */
  dropPlayerId: z.string().nullable(),
  dropPlayer: z.string().nullable(),
  /** Dollars, on a claim in a FAAB league; null otherwise. */
  bid: z.number().nullable(),
  /** pending; cancelled on the answer to a cancel. */
  status: z.string(),
  /** When the run or the queued move takes it. */
  processAt: timestamp.nullable(),
  createdAt: timestamp,
  /**
   * Claim plans, added Nov 13 2026, so optional in the contract. `order`: its place in the team's list, 1 decided first
   * (GET /claims lists them in this order); null once it is no longer pending. `altDrops`: its alternate drops, in the
   * order they are tried. `groupId`: the group it sits in (`groups` on GET /claims), or null.
   */
  order: positive.nullable().optional(),
  altDrops: z.array(AppClaimAltDropSchema).optional(),
  groupId: z.string().nullable().optional(),
});
export type AppClaim = z.infer<typeof AppClaimSchema>;

/**
 * `groups` (the team's contingency groups) and `waiverOrder` (every team's place, empty in a first come, first served
 * league and in best ball) were added Nov 13 2026, so optional in the contract.
 */
export const AppClaimsSchema = z.object({
  claims: z.array(AppClaimSchema),
  serverNow: timestamp,
  groups: z.array(AppClaimGroupSchema).optional(),
  waiverOrder: z.array(AppWaiverPlaceSchema).optional(),
});
export type AppClaims = z.infer<typeof AppClaimsSchema>;

/** What a write did, with enough to update the screen without another read. */
export const AppMoveResultSchema = z.object({
  /** added, claim_placed, queued, dropped, claim_updated, claim_cancelled. */
  outcome: z.enum(["added", "claim_placed", "queued", "dropped", "claim_updated", "claim_cancelled"]),
  /** True when this request repeated one already done: nothing new happened, and the rest reads what is there now. */
  repeat: z.boolean(),
  /** The player who joined the roster and the slot he took; null unless `added`. */
  added: z.object({ playerId: z.string(), slot: z.string().nullable() }).nullable(),
  /** The player who left: an add's drop, or a drop. */
  droppedPlayerId: z.string().nullable(),
  /** The claim or queued move: on claim_placed, queued, claim_updated and claim_cancelled. */
  claim: AppClaimSchema.nullable(),
  /** The acting team's adds against the league's limits, after the move. */
  moves: AppMoveBudgetSchema.nullable(),
  serverNow: timestamp,
});
export type AppMoveResult = z.infer<typeof AppMoveResultSchema>;

// ── Lineup writes: POST /leagues/:id/lineup/move, /lineup/start-active, /lineup/copy-forward, PUT /lineup/auto-start,
// PUT /leagues/:id/watchlist/:playerId ─────────────────────────────────────────

export const AppLineupMoveSchema = z.object({
  playerId: playerRef,
  /** A slot key as the team view's rows name them (AppTeamRow.slot), or "auto" to clear the player's choice. */
  slot: z.string().trim().min(1).max(12),
  /** The player holding that slot, to swap out with this one. */
  displacePlayerId: playerRef.nullable().optional(),
  /** A day ahead saves that day's planned lineup. Left out: today. */
  date: day.optional(),
});
export type AppLineupMove = z.infer<typeof AppLineupMoveSchema>;

export const AppStartActiveSchema = z.object({ date: day.optional() });
export const AppAutoStartSchema = z.object({ on: z.boolean().nullable() });
export const AppWatchSchema = z.object({ watched: z.boolean() });

export const AppLineupResultSchema = z.object({
  /** moved (today), planned (a day ahead), filled (Start Active Players). */
  outcome: z.enum(["moved", "planned", "filled"]),
  /** True when the lineup already read that way: nothing changed, and `team` reads what is there. */
  repeat: z.boolean(),
  date: day,
  /** The players whose seat this move set: a slot key, or null for automatic seating. */
  changes: z.array(z.object({ playerId: z.string(), slot: z.string().nullable() })),
  /** Start Active Players: players it moved out of the lineup for a better one. */
  benched: z.array(z.string()),
  /**
   * The acting team's view for `date` after the write, as GET /leagues/:id/team?date= answers it. Null when that read
   * failed after the write was stored: the move still landed, so read GET /team rather than send the move again.
   */
  team: AppTeamViewSchema.nullable(),
  serverNow: timestamp,
  /** POST /roster/activate with a drop: the player dropped to make room; null with none. Left out by the other writes. Added Nov 13 2026. */
  droppedPlayerId: z.string().nullable().optional(),
});
export type AppLineupResult = z.infer<typeof AppLineupResultSchema>;

// ── POST /leagues/:id/roster/park and /roster/activate ───────────────────────

/**
 * Park a player in a reserve spot: IL (the IR seat), IL60 (IR60), MiLB, NA, TAXI or RES (the Reserve spot, any player,
 * added Dec 5 2026). IR and IR60 are taken as the same asks. The answer is AppLineupResult, as POST /lineup/move answers.
 */
export const AppParkSchema = z.object({ playerId: playerRef, slot: z.enum(["IL", "IL60", "MiLB", "NA", "TAXI", "IR", "IR60", "RES"]) });
export type AppPark = z.infer<typeof AppParkSchema>;

/**
 * Bring a parked player back to the active roster: `toSlot` a lineup slot or BN, null or left out for automatic
 * seating (an open spot he fits, else the bench). `dropPlayerId` drops that player first, to make room: the drop is its
 * own write, so a move refused after it (a named slot that is full) leaves the drop in place. Leave `toSlot` out with a
 * drop. Refusal codes beyond /lineup/move's (which include 409 cap_over: a hard cap the return would break): 409 roster_full (every active spot taken), 409 drop_queued (the league
 * holds the drop for a later day, so he stays parked and the drop stays queued), 400 bad_slot (a reserve slot), 400
 * bad_drop (the same player). A player already active answers `repeat: true`, or moves to `toSlot`.
 */
export const AppActivateSchema = z.object({
  playerId: playerRef,
  toSlot: z.string().trim().min(1).max(12).nullable().optional(),
  dropPlayerId: playerRef.nullable().optional(),
});
export type AppActivate = z.infer<typeof AppActivateSchema>;

export const AppLineupClearedSchema = z.object({
  /** Planned days from tomorrow on that were cleared; they follow today's lineup again. */
  cleared: count,
  repeat: z.boolean(),
  serverNow: timestamp,
});
export type AppLineupCleared = z.infer<typeof AppLineupClearedSchema>;
export const AppAutoStartResultSchema = z.object({
  /** Whether the morning fill runs for the team, after this choice. */
  on: z.boolean(),
  leagueDefault: z.boolean(),
  repeat: z.boolean(),
  serverNow: timestamp,
});
export type AppAutoStartResult = z.infer<typeof AppAutoStartResultSchema>;
export const AppWatchResultSchema = z.object({
  playerId: z.string(),
  /** What the list holds after the write. An add past the list's cap does not land and reads false. */
  watched: z.boolean(),
  repeat: z.boolean(),
  serverNow: timestamp,
});
export type AppWatchResult = z.infer<typeof AppWatchResultSchema>;
// ── GET /leagues/:id/trades, /trades/:tradeId and /trade-block ───────────────────────────────────────────────────
// Dollars only, no verdicts: no grades, polls or signals (a manager's flag is appApiTradeExtras.ts). Team ids read against the league meta's `teams`.

/** The trade window. `message` is the sentence to print once it is closed; `deadline` is the league's Trade Deadline. */
export const AppTradeWindowSchema = z.object({ open: z.boolean(), message: z.string().nullable(), deadline: day.nullable() });

/** player, pick, swap (the right to swap picks), faab, cap_space, cash, drop, adds (a number of the season's adds). It can grow. */
export const AppTradeAssetKindSchema = z.enum(["player", "pick", "swap", "faab", "cap_space", "cash", "drop", "adds"]);

export const AppTradeAssetSchema = z.object({
  kind: AppTradeAssetKindSchema,
  /** The line it reads as: the player's name, the pick's label, "$5 FAAB". */
  label: z.string(),
  player: AppMovePlayerSchema.nullable(),
  /** A pick, or a swap's pick from the giving team. */
  pick: z.object({ id: z.string(), label: z.string() }).nullable(),
  /** A swap: the receiving team's own pick it may trade for `pick`. */
  swapFor: z.object({ id: z.string(), label: z.string() }).nullable(),
  /** FAAB, cap space and cash: the dollars. */
  amount: z.number().nullable(),
  /** FAAB and cap space: the season the dollars belong to. */
  season: z.number().int().nullable(),
  /**
   * Retained salary (contract leagues, step 2b): on a player, the share of his salary the sending team keeps paying,
   * for `seasons` (null: the rest of his deal), with the website's sentence. Null or left out: he goes at his whole
   * salary. Added Nov 17 2026, so optional.
   */
  retained: z.object({ pct: z.number(), seasons: z.number().int().nullable(), line: z.string() }).nullable().optional(),
});
export type AppTradeAsset = z.infer<typeof AppTradeAssetSchema>;

export const AppTradeTeamSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** A team the viewer runs. The viewer's teams come first; the rest keep the proposer first, then the deal's order. */
  mine: z.boolean(),
  accepted: z.boolean(),
  gets: z.array(AppTradeAssetSchema),
  sends: z.array(AppTradeAssetSchema),
  /** Players this team drops to fit the deal. */
  drops: z.array(AppTradeAssetSchema),
});

/** offered (open), accepted (waiting on review or a lineup lock), executed, declined, countered, withdrawn, expired, vetoed, reversed, closed, taken. It can grow. */
export const AppTradeStatusSchema = z.enum(["offered", "accepted", "executed", "declined", "countered", "withdrawn", "expired", "vetoed", "reversed", "closed", "taken"]);

/** A trade as the Trade Market's phone card reads it (board P-List), on each AppTrade (`market`), added Dec 16 2026, so optional. Facts only, as the flow (appApiTradeFlow.ts). */
export const AppTradeMarketCardSchema = z.object({
  state: z.string(),
  chip: z.object({ word: z.string(), tone: z.string() }),
  /** "From Harbor Hawks", "To Harbor Hawks", "With Harbor Hawks"; the teams for someone outside the deal. */
  heading: z.string(),
  /** The card's clock, red in its last 12 hours. */
  clock: z.object({ text: z.string(), red: z.boolean() }),
  /** It waits on the viewer: the card's button reads Answer. */
  answer: z.boolean(),
  /** "You Get" and "You Send", or "Harbor Hawks Gets" and "Harbor Hawks Sends" for someone outside the deal. */
  getsTitle: z.string(),
  sendsTitle: z.string(),
});
export type AppTradeMarketCard = z.infer<typeof AppTradeMarketCardSchema>;

export const AppTradeSchema = z.object({
  id: z.string(),
  status: AppTradeStatusSchema,
  /** The status chip, ready to print: "Open", "Under Review", "Goes Through at Midnight". */
  statusLabel: z.string(),
  proposerFranchiseId: z.string(),
  /** The commissioner sent it for the teams in it. */
  byCommissioner: z.boolean(),
  /** The trade this one counters. */
  counterOf: z.string().nullable(),
  teams: z.array(AppTradeTeamSchema),
  /** The latest offer or counter's message. */
  note: z.string().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  expiresAt: timestamp.nullable(),
  executedAt: timestamp.nullable(),
  /** Past its deadline and not yet closed: show it as expired, with no answer. */
  expired: z.boolean(),
  /** Accepted and held for a lineup lock: the Eastern day it goes through, and what it waits for (day or week). */
  effectiveOn: day.nullable(),
  heldFor: z.string().nullable(),
  /** Accepted and under review. `myVote` is the acting team's; who else voted stays private. */
  review: z.object({
    mode: z.enum(["commissioner", "vote", "window"]),
    windowEndsAt: timestamp.nullable(),
    hoursLeft: count.nullable(),
    myVote: z.enum(["approve", "veto"]).nullable(),
    approves: count,
    vetoes: count,
    /** A league vote: the vetoes that stop it. */
    vetoesNeeded: count.nullable(),
  }).nullable(),
  /** Accepted but not going through: why, and since when. */
  blocked: z.object({ reason: z.string(), since: timestamp.nullable() }).nullable(),
  /** Bumped by a commissioner edit. */
  version: positive,
  /** Sent to several teams: the other offers still open. */
  groupOpen: count,
  /** What the acting team may do. */
  /**
   * The acting team's buttons, plus the commissioner's: `resolve` is Approve (Retry on a blocked trade), `veto` stops an
   * accepted trade before it executes. Neither for a commissioner who runs a team in the deal (the website's rule).
   * `edit` (added Nov 14 2026): the commissioner may change an open or accepted trade's deal (POST .../trades/:tradeId/edit),
   * which resets every acceptance; a commissioner in the deal may too, as on the website.
   */
  can: z.object({ accept: z.boolean(), counter: z.boolean(), decline: z.boolean(), withdraw: z.boolean(), vote: z.boolean(), resolve: z.boolean(), veto: z.boolean(), edit: z.boolean() }),
  /** The Trade Market's phone card for this viewer (trade flow respec, board P-List). Added Dec 16 2026, so optional. */
  market: AppTradeMarketCardSchema.optional(),
});
export type AppTrade = z.infer<typeof AppTradeSchema>;

/** Every trade the viewer may see, newest first: an offer nobody has accepted shows only to its teams and the commissioner. */
export const AppTradesSchema = z.object({ window: AppTradeWindowSchema, trades: z.array(AppTradeSchema), serverNow: timestamp });
export type AppTrades = z.infer<typeof AppTradesSchema>;

/** This league's dollars for a player: what he is worth and where that ranks. */
const AppDealDollarsSchema = z.object({ dollars: z.number(), rank: z.number().int() });

export const AppTradeDealAssetSchema = z.object({
  kind: AppTradeAssetKindSchema,
  label: z.string(),
  /** A second line: a pick's slot and where it came from, a condition, a season. */
  detail: z.string().nullable(),
  playerId: z.string().nullable(),
  pickId: z.string().nullable(),
  team: z.string().nullable(),
  positions: z.array(z.string()),
  age: z.number().nullable(),
  /** This season's dollars, and next season's from Frank where he has them. Null for picks. */
  earned: AppDealDollarsSchema.nullable(),
  projected: AppDealDollarsSchema.nullable(),
  /** Keeper leagues: his salary this season. */
  salary: z.number().nullable(),
  /** His dollars when this team got him. */
  dollarsWhenAcquired: z.number().nullable(),
  /**
   * A contract league: the years left on his deal beside `salary`, ready to print ("3 Years Left", "Final Year"); a trade
   * carries the contract unchanged. Null elsewhere. Added Nov 16 2026, so optional in the contract.
   */
  contractYears: z.string().nullable().optional(),
});

export const AppTradeDealSideSchema = z.object({
  franchiseId: z.string(),
  name: z.string(),
  mine: z.boolean(),
  gets: z.array(AppTradeDealAssetSchema),
  sends: z.array(AppTradeDealAssetSchema),
  drops: z.array(AppTradeDealAssetSchema),
  /** Players' dollars in and out, whole dollars. Picks carry no price. */
  in: z.object({ earned: z.number(), projected: z.number().nullable() }),
  out: z.object({ earned: z.number(), projected: z.number().nullable() }),
});

// ── Trade page: the value basis, the effects and the category places (phase 2 stage 3) ───────────────────────────
// GET /trades/:tradeId and POST /trades/preview read the website's trade page: its deal meter (shared/hosted/trades.ts)
// and its consequence blocks (server/hosted/tradePage.ts, worded by shared/hosted/tradePageBlocks.ts). Still no
// verdict: the website draws none on a hosted league's trade.

/**
 * What the deal's dollars are, ready to label: this league's dollars earned this season (Player Values, priced with the
 * league's scoring), and Frank's projected dollars for next season where Frank has them. Side totals add players only;
 * picks, swap rights, FAAB and cap space carry no price.
 */
export const AppTradeDealBasisSchema = z.object({
  /** The meter's head: "Players' Dollars". */
  title: z.string(),
  /** `earned` on each asset and side: "2026 $ Earned". */
  earned: z.object({ season: z.number().int(), label: z.string() }),
  /** `projected` on each asset and side: "2027 Projected $", with the line the website prints under it. Null until Frank has next season. */
  projected: z.object({ season: z.number().int(), label: z.string(), note: z.string() }).nullable(),
});
export type AppTradeDealBasis = z.infer<typeof AppTradeDealBasisSchema>;

/** roster (Roster Fit), lineup (Lineup After This Deal), cap (Cap Room After This Deal), categories (Category Standings After This Deal). It can grow. */
export const AppTradeEffectKeySchema = z.enum(["roster", "lineup", "cap", "categories"]);

/** One of the trade page's consequence blocks, ready to print, in the page's order. */
export const AppTradeEffectSchema = z.object({
  key: AppTradeEffectKeySchema,
  /** The block's title, as the website heads it. */
  title: z.string(),
  /** Its lines, in order: one per team, or one line for the whole block ("No starting lineup changes."). May be empty when `note` says why. */
  lines: z.array(z.string()),
  /** The small print under the lines, or null. */
  note: z.string().nullable(),
  /** bad: the website prints part of it in red (a team over the cap after the deal). neutral otherwise. It can grow. */
  tone: z.enum(["neutral", "bad"]),
});
export type AppTradeEffect = z.infer<typeof AppTradeEffectSchema>;

/** A team's standing in one category: the category total, its place among the league's teams, and that place ready to print ("2nd"). */
const AppTradeCategoryPlaceSchema = z.object({ value: z.number().nullable(), rank: positive.nullable(), place: z.string().nullable() });

/** The trade page's Category Standings After This Deal table, from the viewer's side. */
export const AppTradeCategoriesSchema = z.object({
  title: z.string(),
  /** The viewer's own teams in the deal; every team in it for a reader outside the deal. */
  teams: z.array(z.object({
    franchiseId: z.string(),
    name: z.string(),
    mine: z.boolean(),
    /** The league's categories, in the standings' order. */
    rows: z.array(z.object({
      key: z.string(),
      /** As the website heads the row ("HR", "K"). */
      label: z.string(),
      before: AppTradeCategoryPlaceSchema,
      after: AppTradeCategoryPlaceSchema,
      /** The place after the deal against now: up is a better place. */
      move: z.enum(["up", "down", "same"]),
      /** A rate stat (AVG, ERA, WHIP): not projected, so `after.value` is `before.value`. */
      rate: z.boolean(),
      /** A lower total ranks better (ERA, WHIP). */
      lowerIsBetter: z.boolean(),
    })),
  })),
  /** The line under the table, ready to print. */
  note: z.string(),
});
export type AppTradeCategories = z.infer<typeof AppTradeCategoriesSchema>;

/** A league whose keepers cost something: each moving player's cost next season, value and surplus, and each team's Keeper Value, ready to print. */
export const AppTradeKeeperSchema = z.object({
  season: z.number().int(),
  heads: z.object({ player: z.string(), to: z.string(), cost: z.string(), value: z.string(), surplus: z.string() }),
  rows: z.array(z.object({ playerId: z.string(), name: z.string(), toId: z.string(), to: z.string(), cost: z.string(), costSub: z.string().nullable(), value: z.string(), surplus: z.string() })),
  teams: z.array(z.object({ franchiseId: z.string(), label: z.string(), value: z.string(), sub: z.string() })),
});
export type AppTradeKeeper = z.infer<typeof AppTradeKeeperSchema>;

/** The deal in this league's dollars, team by team. `projected` is null without Frank's next season. Any number of teams (a trade holds up to four). */
export const AppTradeDealSchema = z.object({
  seasons: z.object({ earned: z.number().int(), projected: z.number().int().nullable() }),
  teams: z.array(AppTradeDealSideSchema),
  /** What the dollars are, to label them. */
  basis: AppTradeDealBasisSchema.optional(),
});
export type AppTradeDeal = z.infer<typeof AppTradeDealSchema>;

/**
 * A pick condition this league allows, as the trade table's condition editor offers it (GET /trade-assets
 * `rules.conditionKinds`), from shared/hosted/pickConditions.ts. Send it as AppTradeConditionInput.
 */
export const AppTradeConditionKindSchema = z.object({
  /** finish, protect or usage: AppTradeConditionInput's `kind`. It can grow. */
  kind: z.string(),
  /** The condition's name as League Settings and the rules list it ("Top-N protection"). */
  label: z.string(),
  /** The editor's menu line ("Upgrades if the original team finishes low"). */
  option: z.string(),
  /** The numbers it takes, in the editor's order, each with its inclusive bounds. `toRound` must also differ from the pick's own round. */
  terms: z.array(z.object({ key: z.string(), min: z.number().int(), max: z.number().int() })),
  /** usage also names a player traded in the same deal (`playerId`) and the team he goes to (`franchiseId`), as the website's editor fills them. */
  needsPlayer: z.boolean(),
});
export type AppTradeConditionKind = z.infer<typeof AppTradeConditionKindSchema>;

/** The terms a new condition on this pick opens with on the trade table, and how they read. */
export const AppTradeNewConditionSchema = z.object({
  kind: z.string(),
  place: z.number().int().nullable(),
  toRound: z.number().int().nullable(),
  top: z.number().int().nullable(),
  games: z.number().int().nullable(),
  /** The terms as the trade page prints them. Null for usage until a player is named: POST /trades/preview reads any terms back in the pick's `detail`. */
  sentence: z.string().nullable(),
});
export type AppTradeNewCondition = z.infer<typeof AppTradeNewConditionSchema>;

export const AppTradeDetailSchema = z.object({
  trade: AppTradeSchema,
  /** The deal in this league's dollars, team by team in `trade.teams` order. `projected` is null without Frank's next season. */
  deal: AppTradeDealSchema,
  /** The trade page's consequence blocks, ready to print: Roster Fit, the viewer's lineup, cap room, the viewer's category places. Seats the website hides from the viewer stay hidden. */
  effects: z.array(AppTradeEffectSchema).optional(),
  /** The category table behind the categories effect. Null outside a roto or category league, or before the season has stats. */
  categories: AppTradeCategoriesSchema.nullable().optional(),
  /** The keeper side of the deal, as POST /trades/preview reads it. Null where keepers cost nothing. */
  keeper: AppTradeKeeperSchema.nullable().optional(),
  /** Players the acting team must name to drop when it accepts. */
  dropsNeeded: count,
  /** A salary cap league: each team's room by season before and after the deal. */
  cap: z.object({
    unit: z.string(),
    seasons: z.array(z.number().int()),
    teams: z.array(z.object({ franchiseId: z.string(), before: z.array(z.number()), after: z.array(z.number()) })),
    note: z.string().nullable(),
  }).nullable(),
  /** The offer's messages, oldest first. `by` is a team id, `commissioner` or `system`. `kind`: offer, counter, decline, withdraw, edit, note. */
  notes: z.array(z.object({ by: z.string(), name: z.string(), kind: z.string(), text: z.string(), at: timestamp })),
  /** What happened, oldest first, ready to print. */
  timeline: z.array(z.object({ at: timestamp, text: z.string() })),
  serverNow: timestamp,
});
export type AppTradeDetail = z.infer<typeof AppTradeDetailSchema>;

/** Each team's block: players still on that team, each with this season's rank and dollars. */
export const AppTradeBlockSchema = z.object({
  teams: z.array(z.object({
    franchiseId: z.string(),
    name: z.string(),
    mine: z.boolean(),
    players: z.array(AppMovePlayerSchema.extend({ rank: count.nullable(), dollars: z.number().nullable() })),
    /** What the team wants back, in the manager's words. */
    wants: z.string(),
    note: z.string(),
    updatedAt: timestamp.nullable(),
  })),
  /** The acting team's thinnest position group by dollars (SP, RP, C, IF, OF), ranked among `teams` teams. */
  myWeakest: z.object({ group: z.string(), rank: positive, teams: positive }).nullable(),
  /** The season the dollars describe. */
  season: z.number().int().nullable(),
  serverNow: timestamp,
});
export type AppTradeBlock = z.infer<typeof AppTradeBlockSchema>;

// ── Live Activity (POST and DELETE /devices, POST /drafts/:id/live-activity) ─────

const apnsToken = z.string().regex(APNS_TOKEN);

/** What every delete and end answers, the first time and every time after. */
export const AppOkSchema = z.object({ ok: z.literal(true) });

export const AppDeviceRegisterSchema = z.object({
  /** The app's own install id, a UUID it keeps: a repeat call lands on the same row. */
  id: z.string().uuid(),
  /** "android" is taken too, so an Android install can be listed; Live Activity stays iOS only. */
  platform: z.enum(["ios", "android"]),
  /** Activity.pushToStartTokenUpdates (iOS only: an Android install's is never kept). Left out, the token already held stays. */
  pushToStartToken: apnsToken.optional(),
});
export type AppDeviceRegister = z.infer<typeof AppDeviceRegisterSchema>;

/** Tokens never come back. */
export const AppDeviceSchema = z.object({
  id: z.string(),
  platform: z.string(),
  pushToStart: z.boolean(),
  lastSeenAt: timestamp,
});
export type AppDevice = z.infer<typeof AppDeviceSchema>;

export const AppLiveActivityRegisterSchema = z.object({
  deviceId: z.string().uuid(),
  /**
   * Activity.pushTokenUpdates, for an activity already running. Left out, the device follows the draft and the server
   * starts the activity with its push-to-start token the first time the running draft moves.
   */
  updateToken: apnsToken.optional(),
});
export type AppLiveActivityRegister = z.infer<typeof AppLiveActivityRegisterSchema>;

export const AppLiveActivityEndSchema = z.object({ deviceId: z.string().uuid() });

export const AppLiveActivitySchema = z.object({
  draftId: z.string(),
  deviceId: z.string(),
  /** The server holds this activity's update token. */
  updates: z.boolean(),
});
export type AppLiveActivity = z.infer<typeof AppLiveActivitySchema>;
