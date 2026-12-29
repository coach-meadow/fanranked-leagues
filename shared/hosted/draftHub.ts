/**
 * The Draft hub's words and rules (dynasty build plan 2.7c): the line over a league's drafts, each draft's name, label,
 * status line and room button, whether the block shows at all, and the draft-time poll's lines. Pure. The website's
 * Draft hub (client DraftHub.tsx and DraftPanel.tsx), its Draft tabs and the app's GET /api/app/v1/leagues/:id/drafts all
 * print these, so a phone and a browser never word a draft two ways.
 *
 * A time prints through `when` (fmtWhen by default, in the runtime's own zone): the website prints in the browser's
 * zone, the app's server in the zone the phone names.
 */
import { resolveAuctionSettings } from "./auction";
import type { KeyDrafts } from "./calendar";
import { etDate, daysBetween, isoToZonedLocal } from "./etTime";
import { clockText } from "./funDraftClock";
import { isSeasonKind } from "./funRules";
import { titleCase } from "./titleCase";

/** Prints an ISO time: "Mon, Sep 28, 7:00 PM". */
export type WhenText = (iso: string) => string;

/** "Mon, Sep 28, 7:00 PM": in `timeZone`, else in the runtime's own zone (a browser's local time). */
export const fmtWhen = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });

// ── Draft states ─────────────────────────────────────────────────────────────

/** What every draft surface says about an offline draft in place of a time or countdown. */
export const OFFLINE_DRAFT_LINE = "Offline draft, results entered by the commissioner";

/** WP4 4.2: what the clock worker recorded when a scheduled start failed (settings.draftStart.error). */
export interface DraftStartErrorMeta { at: string; code: string; message: string; scheduledAt?: string | null }

/** "Draft did not start Mon, Sep 28, 7:00 PM: The draft needs at least two claimed teams to start. Set a new time to try again." Pure. */
export function startFailedLine(e: DraftStartErrorMeta, when: string | null): string {
  const msg = String(e.message ?? "").trim();
  return `Draft did not start${when ? ` ${when}` : ""}: ${msg}${msg && !/[.!?]$/.test(msg) ? "." : ""} Set a new time to try again.`;
}

/** The season is over: a fun league closes to offseason (server/hosted/fun/commish.ts closeSeason); complete is archived. */
export const seasonClosed = (state: string) => state === "offseason" || state === "complete";

/**
 * The league states before a season starts: setup, before the draft, and the offseason (before the next one). The
 * settings that teams plan a season around change only in these (Copies of Each Player, Waiver Bids From), and a roster
 * import may replace rosters only in these.
 */
export const BEFORE_SEASON_STATES: ReadonlySet<string> = new Set(["setup", "predraft", "offseason"]);

/** The draft is behind the league: in season, or the season has closed. */
export const draftIsDone = (state: string) => state === "in_season" || seasonClosed(state);

/** A draft that is scheduled or running. A dynasty league runs its rookie and supplemental drafts in the offseason. */
export const draftIsOpen = (status: string | null | undefined) => status === "scheduled" || status === "active" || status === "paused";

/** The league's draft is behind it: in season, or closed with no draft open (a closed season never hides an offseason draft). */
export const draftBehindLeague = (state: string, status: string | null | undefined) =>
  state === "in_season" || (seasonClosed(state) && !draftIsOpen(status));

// ── The draft line ───────────────────────────────────────────────────────────

/** The league's newest draft as the league read's `draft` carries it (the card status plus the Draft tab's fields). */
export interface DraftMeta { claimed: number; members: number; draftAt: string | null; draftStatus: string | null; draftId?: string | null; /** live | slow | offline (meta.draft carries the draft row's style). */ mode?: string | null; /** WP4 4.2: the start that failed, until the draft is moved. */ startError?: DraftStartErrorMeta | null; /** Draft tab fields (draftTabFields) the Change Time form starts from. */ timezone?: string | null; rounds?: number | null; pickClockSeconds?: number | null; pauseStartMinutes?: number | null; pauseEndMinutes?: number | null }

/** What draftLineAt reads of the newest draft. */
export type DraftLineMeta = Pick<DraftMeta, "draftAt" | "draftStatus" | "mode" | "startError">;

/**
 * "Drafting Mon, Sep 28, 7:00 PM · in 3 days.", "Draft in progress.", "Draft complete." and the rest.
 * `kind`: a fun league that has closed its season reads "Draft complete.". Dynasty (no kind)
 * keeps reading only in season as complete, so an offseason with no rookie draft yet reads "not scheduled".
 * `untimedRows`: unfinished draft rows the league already has with no start time (the Draft hub lists them), so the
 * line says the time is missing, not that no draft exists. Days count in Eastern from `nowMs`.
 */
export function draftLineAt(draft: DraftLineMeta | null | undefined, state: string, opts: { kind?: string | null; untimedRows?: number; nowMs: number; when?: WhenText }): string {
  const when = opts.when ?? ((iso: string) => fmtWhen(iso));
  if (!isSeasonKind(opts.kind) ? draftBehindLeague(state, draft?.draftStatus) : state === "in_season") return "Draft complete.";
  // An offline draft with no time.
  if (draft?.mode === "offline" && draft.draftStatus === "scheduled" && !draft.draftAt) return `${OFFLINE_DRAFT_LINE}.`;
  if (draft?.draftStatus === "scheduled" && draft.startError) return startFailedLine(draft.startError, draft.draftAt ? when(draft.draftAt) : null);
  if (draft?.draftAt && draft.draftStatus === "scheduled") {
    const days = daysBetween(etDate(opts.nowMs), etDate(new Date(draft.draftAt).getTime()));
    return `Drafting ${when(draft.draftAt)}${days > 0 ? ` · in ${days} day${days === 1 ? "" : "s"}` : ""}.`;
  }
  if (draft?.draftStatus === "active") return "Draft in progress.";
  return (opts.untimedRows ?? 0) > 0 ? "Draft time not set yet." : "Draft not scheduled yet.";
}

// ── The hub's drafts ─────────────────────────────────────────────────────────

/** One draft of a league as the hub lists it (server/hosted/draftSetup.ts leagueDraftList). */
export interface DraftHubRow { id: string; type: string; mode: string; status: string; rounds: number; format?: string | null; scheduledAt: string | null; /** The zone the start was set in (Change Time starts from it). */ timezone?: string | null; currentPickNo: number | null; /** A snake draft's pick clock in seconds (Change Time starts from it; the hub prints it before the draft starts). */ pickClockSeconds?: number | null; /** A keeper league's yearly draft, not its first (leagueType.keeperDraftOf). */ keeperDraft?: boolean; /** Separate MLB and MiLB drafts: a startup draft without minors-eligible players. */ mlbOnly?: boolean; /** A later season's draft, not the league's first (yearlyAuctionOf): a contract league's Free-Agent Auction, any other league's Auction Draft, a snake draft's Offseason Draft. */ yearly?: YearlyAuction | null }

/** What a later season's draft is: a contract league's Free-Agent Auction, any other league's Auction Draft, and a snake
 *  draft in any league the Offseason Draft. */
export type YearlyAuction = "free-agent" | "auction" | "offseason";

/**
 * Whether one draft is a later season's draft and not the league's first. A league drafts again each season
 * on a "startup" row, so a startup draft with a finished startup draft made before it is the yearly one. `contracts` is
 * the league's contract mode, which names only an auction.
 */
export function yearlyAuctionOf(
  d: { id: string; type: string; format?: string | null; createdAt?: Date | string | null },
  drafts: { id: string; type: string; status: string; createdAt?: Date | string | null }[],
  contracts: boolean,
): YearlyAuction | null {
  if (d.type !== "startup" || !d.createdAt) return null;
  const made = new Date(d.createdAt).getTime();
  const later = drafts.some((o) => o.id !== d.id && o.type === "startup" && o.status === "complete" && !!o.createdAt && new Date(o.createdAt).getTime() < made);
  if (!later) return null;
  return d.format !== "auction" ? "offseason" : contracts ? "free-agent" : "auction";
}

/**
 * What Schedule Draft calls its startup choice. Once a contract league has held its startup, the next auction it
 * schedules is its yearly Free-Agent Auction (yearlyAuctionOf names the draft the same way once it is made). A keeper
 * league's yearly draft (leagueType.keeperDraftOf) is its Keeper Draft: KEEPER_DRAFT_CHOICE_LABEL.
 */
export const startupChoiceLabel = (contracts: boolean, drafts: readonly { type: string; status: string }[]): string =>
  contracts && drafts.some((d) => d.type === "startup" && d.status === "complete") ? "Free-Agent Auction (players not under contract)" : "Startup (full player pool)";
/** The startup choice's name in a keeper league whose draft is its yearly Keeper Draft (leagueType.keeperDraftOf). */
export const KEEPER_DRAFT_CHOICE_LABEL = "Keeper Draft (players not kept)";

/** A draft's name, Title Case (it names the draft): "MLB Draft", "MiLB Draft", "Startup Draft", "Keeper Draft" (a keeper
 *  league's yearly draft), and for a later season's draft "Free-Agent Auction" (a contract league's auction), "Auction
 *  Draft" or "Offseason Draft" (a snake draft). The Draft card and My Team before the draft (PreDraftTeam) both print
 *  it. An MLB-only draft outside a contract league keeps "MLB Draft", the name that tells it from its MiLB draft. */
export const draftName = (d: Pick<DraftHubRow, "type" | "mlbOnly" | "yearly" | "keeperDraft">) =>
  d.type === "rookie" ? "Rookie Draft" : d.type === "supplemental" ? "Supplemental Draft" : d.type === "reserve" ? "MiLB Draft"
    : d.yearly === "free-agent" ? "Free-Agent Auction" : d.mlbOnly ? "MLB Draft" : d.yearly === "auction" ? "Auction Draft" : d.keeperDraft ? "Keeper Draft" : d.yearly === "offseason" ? "Offseason Draft" : "Startup Draft";

/**
 * The drafts Key Dates lists beside the calendar's Draft date, which holds one day. The calendar's date is the startup or rookie draft on that day, else the
 * newest of them, so a day the commissioner typed never lists one draft twice. Each other unfinished draft with a start
 * time shows on its own day, in its own time zone, under its own name.
 */
export function keyDraftsOf(
  drafts: readonly Pick<DraftHubRow, "id" | "type" | "status" | "scheduledAt" | "timezone" | "mlbOnly" | "yearly" | "keeperDraft">[],
  calendar: { draftDate?: string | null } | null | undefined,
): KeyDrafts {
  const open = drafts.filter((d) => draftIsOpen(d.status) && d.scheduledAt)
    .map((d) => ({ d, date: isoToZonedLocal(d.scheduledAt, d.timezone ?? "America/New_York").slice(0, 10) })).filter((x) => x.date);
  const dating = calendar?.draftDate ? open.filter((x) => x.d.type === "startup" || x.d.type === "rookie") : [];
  const main = dating.find((x) => x.date === calendar?.draftDate) ?? dating[0] ?? null;
  const more = open.filter((x) => x !== main)
    .map((x) => ({ id: x.d.id, label: draftName(x.d), date: x.date }));
  return { label: more.length && main ? draftName(main.d) : null, more };
}

/** "MLB Draft · Auction · Slow". Every word in the card capitalized. A name that already says it is an
 *  auction does not say so twice: "Free-Agent Auction · Live".
 */
export const draftHubLabel = (d: Pick<DraftHubRow, "type" | "mlbOnly" | "yearly" | "keeperDraft" | "format" | "mode">) => {
  const name = draftName(d);
  const kind = /Auction/.test(name) ? null : d.format === "auction" ? "Auction" : "Snake";
  return [name, kind, d.mode === "offline" ? (d.format === "auction" ? "In Person" : "Offline") : d.mode === "slow" ? "Slow" : "Live"].filter(Boolean).join(" · ");
};

/** Where a draft stands. An auction held in person has no time or countdown: the commissioner enters the results. An
 *  offline snake draft reads like any draft, its time when it has one.
 */
const hubStatus = (d: DraftHubRow, when: WhenText) =>
  d.status === "complete" ? "Complete" : d.mode === "offline" && (d.format === "auction" || (d.status === "scheduled" && !d.scheduledAt)) ? OFFLINE_DRAFT_LINE : d.status === "active" ? `In progress${d.currentPickNo ? `, pick ${d.currentPickNo}` : ""}` : d.status === "paused" ? "Paused" : d.scheduledAt ? `Starts ${when(d.scheduledAt)}` : "Not started";

/** A snake draft's pick clock while the draft is still to come or running: "90 seconds per pick". Empty for an auction
 *  (its clocks are its own), an offline draft (no clock runs) and a finished draft. */
const hubClock = (d: DraftHubRow) =>
  d.format !== "auction" && d.mode !== "offline" && d.status !== "complete" && Number(d.pickClockSeconds) > 0 ? ` · ${clockText(Number(d.pickClockSeconds))} per pick` : "";

/** The line under a draft's label: "Not Started · 25 Roster Spots", "Starts Mon, Sep 28, 7:00 PM · 23 Rounds · 2 Minutes per Pick". */
export const draftHubDetail = (d: DraftHubRow, when: WhenText = (iso) => fmtWhen(iso)) =>
  titleCase(`${hubStatus(d, when)} · ${d.rounds} ${d.format === "auction" ? "roster spots" : "rounds"}${hubClock(d)}`);

/** A coming draft one fact a line (the desktop Team tab before the draft): its type, start, days left ("14", else the
 *  status word) and the spots it fills. `status` is lastAndNextDraft's: "In 14 Days", "Today", "In Progress". */
export function draftFacts(d: DraftHubRow, status: string, when: WhenText = (iso) => fmtWhen(iso)): { label: string; value: string }[] {
  const style = d.mode === "offline" ? (d.format === "auction" ? "In Person" : "Offline") : d.mode === "slow" ? "Slow" : "Live";
  const days = /^In (\d+) Days$/.exec(status)?.[1];
  return [
    { label: "Type", value: `${d.format === "auction" ? "Auction" : "Snake"}, ${style}` },
    { label: "Starts", value: d.scheduledAt ? when(d.scheduledAt) : "Not scheduled" },
    { label: days ? "Days Left" : "Status", value: days ?? status },
    { label: "Roster Spots", value: String(d.rounds) },
  ];
}

/** The room button's words: the results once it is over, in while it runs, open before. */
export const draftHubButton = (d: Pick<DraftHubRow, "status">) => (d.status === "complete" ? "Results" : d.status === "active" ? "Enter the Room" : "Open the Room");

/** Unfinished drafts with no start time yet: the hub line says the time is missing, not that no draft exists. */
export const untimedDrafts = (drafts: readonly Pick<DraftHubRow, "status" | "scheduledAt">[]) => drafts.filter((d) => d.status !== "complete" && !d.scheduledAt).length;

/** The bold line over the hub's drafts, Title Case: "Drafting Mon, Sep 28, 7:00 PM · In 3 Days." */
export const draftHubLine = (draft: DraftLineMeta | null | undefined, state: string, drafts: readonly Pick<DraftHubRow, "status" | "scheduledAt">[], nowMs: number, when?: WhenText) =>
  titleCase(draftLineAt(draft, state, { untimedRows: untimedDrafts(drafts), nowMs, when }));

/**
 * Whether the Draft block has anything to show: before the draft, to the commissioner, or while a draft is still
 * open. The hub renders nothing otherwise, and the desktop League page leaves the Draft module out.
 */
export function draftHubShows(meta: { league?: { state?: string | null } | null; isCommissioner?: boolean | null; drafts?: readonly { status: string }[] | null }): boolean {
  const state = meta.league?.state;
  return state === "setup" || state === "predraft" || !!meta.isCommissioner || (meta.drafts ?? []).some((d) => d.status !== "complete");
}

/** The league's Draft key date (ISO day) while it is still ahead: the schedule form names it and leaves the time to the commissioner. */
export function draftDayAhead(draftDate: string | null | undefined, nowMs: number): string | undefined {
  return draftDate && /^\d{4}-\d{2}-\d{2}$/.test(draftDate) && draftDate > etDate(nowMs) ? draftDate : undefined;
}

/** The Schedule the Draft form's starting values (scheduleFormStart). */
export interface ScheduleFormStart {
  /** The Draft Type the form opens on. */
  type: "startup" | "rookie";
  /** The host whose draft order the league's picks carry for this season ("Fantrax"), else null (hostOrderLine). */
  orderFrom: string | null;
  /** "auction" when the league's settings say its draft is an auction and the form opens on that draft; else null (the form's own start). */
  format: "auction" | null;
  /** The league's saved auction rules (settings.draft.auction), each filled in by resolveAuctionSettings; null when none are saved. */
  auction: { budget: number; minBid: number; increment: number } | null;
  /**
   * The league as the form's own facts read it (shared/hosted/draftForm.ts scheduleFormFacts: the board, the Keeper
   * Draft, the pool and rounds notes): its type, whether it is a contract league, and whether its teams hold players.
   */
  league: { leagueType: string | null; contract: boolean; holdsPlayers: boolean };
}

/**
 * How the form starts. `type`: which draft it opens on. A dynasty league whose
 * teams already hold players drafts its first-year players next, so the form opens on Rookie, which keeps the league's
 * own order (Randomize off). Every other league opens on Startup, as before: one with empty rosters, a keeper or
 * redraft league, and a contract league, whose startup choice is its Free-Agent Auction. `preDraft` is the league
 * read's (shared/hosted/preDraft.ts): null for a league it does not cover, which opens on Startup.
 *
 * `orderFrom`: a league that came over with its host's draft order for this season. The import
 * wrote that order on the season's picks (settings.fantraxOpenDraft says so; Fantrax is the one host that sends a
 * coming draft's order) and a startup draft keeps it unless the commissioner asks for a random one
 * (server/hosted/draftSetup.ts), so the form starts with Randomize off (randomizeStartsOn).
 *
 * `format` and `auction`: the auction a league's settings carry (settings.draft, which an import fills from the host
 * and a startup auction saves its minimum bid and increment to). The budget, minimum bid and increment start from
 * them; the form opens as an auction only on the Startup draft, since a rookie draft after an auction startup is not
 * the auction.
 */
export function scheduleFormStart(i: { leagueType?: string | null; contract?: boolean; preDraft?: { emptyRosters: boolean } | null; settings?: unknown; seasonYear?: number | null; /** DS13: the league read's word on whether the host's order still stands (false once a draw, a shuffle or a hand order moved the season's slots); unset, the settings alone decide, as before. */ hostOrderStands?: boolean | null }): ScheduleFormStart {
  const s = (i.settings ?? {}) as { importedFrom?: unknown; fantraxOpenDraft?: { season?: unknown } | null; draft?: { format?: unknown; auction?: unknown } | null };
  const hostOrder = i.hostOrderStands !== false && !!s.importedFrom && s.fantraxOpenDraft?.season != null && i.seasonYear != null && Number(s.fantraxOpenDraft.season) === Number(i.seasonYear);
  const type = i.leagueType === "dynasty" && !i.contract && !!i.preDraft && !i.preDraft.emptyRosters ? "rookie" : "startup";
  const saved = s.draft?.auction && typeof s.draft.auction === "object" ? resolveAuctionSettings(s.draft.auction, "live", null) : null;
  return {
    type,
    orderFrom: hostOrder ? "Fantrax" : null,
    format: type === "startup" && s.draft?.format === "auction" ? "auction" : null,
    auction: saved ? { budget: saved.budget, minBid: saved.minBid, increment: saved.increment } : null,
    league: { leagueType: i.leagueType ?? null, contract: !!i.contract, holdsPlayers: !!i.preDraft && !i.preDraft.emptyRosters },
  };
}

/** A startup draft, MLB only or not: the Draft Type choices that keep an imported league's host order. */
const keepsHostOrder = (choice: string) => choice === "startup" || choice === "startup_mlb";

/**
 * Whether Randomize starts on for a Draft Type choice: off for a rookie or supplemental draft (the worst team picks
 * first), and off for a startup draft of a league that came over with its host's order.
 */
export function randomizeStartsOn(choice: string, start: Pick<ScheduleFormStart, "orderFrom">): boolean {
  return choice !== "rookie" && choice !== "supplemental" && !(start.orderFrom && keepsHostOrder(choice));
}

/** The line under Randomize while the host's order stands: a snake or linear startup draft with Randomize off. */
export function hostOrderLine(start: Pick<ScheduleFormStart, "orderFrom">, draft: { choice: string; format: string; randomize: boolean }): string | null {
  return start.orderFrom && keepsHostOrder(draft.choice) && draft.format !== "auction" && !draft.randomize ? `The order came over from ${start.orderFrom}. Turn this on for a random one.` : null;
}

/** The hub shows the draft-time poll before the season: while the league is in setup or predraft. */
export const pollSeason = (state: string | null | undefined) => state === "setup" || state === "predraft";

// ── The draft-time poll ──────────────────────────────────────────────────────

/** The poll as the league read carries it (server/hosted/fun/onboarding.ts pollTally). */
export interface PollMeta { options: string[]; counts: number[]; leader: number; total: number; closedAt: string | null; /** WP4 4.5 */ closesAt?: string | null; autoApply?: boolean }

/** "Draft Time Poll · 3 votes". */
export const pollTitle = (poll: Pick<PollMeta, "total">) => `Draft Time Poll · ${poll.total} vote${poll.total === 1 ? "" : "s"}`;

/** The mark beside an option: the leader once anyone has voted, "winner" after the poll closes. */
export const pollOptionTag = (poll: Pick<PollMeta, "total" | "leader" | "closedAt">, i: number): "winner" | "leading" | null =>
  poll.total > 0 && i === poll.leader ? (poll.closedAt ? "winner" : "leading") : null;

/** "Closed Mon, Sep 28, 7:00 PM. Tue, Sep 29, 8:00 PM won.", or when voting closes; null for an open poll with no close time. */
export function pollStatusLine(poll: PollMeta, when: WhenText = (iso) => fmtWhen(iso)): string | null {
  const closed = !!poll.closedAt;
  if (closed && poll.options[poll.leader]) return `Closed ${poll.closedAt ? when(poll.closedAt) : ""}. ${when(poll.options[poll.leader])} won.`;
  return poll.closesAt ? `Voting closes ${when(poll.closesAt)}${poll.autoApply ? "; the draft moves to the winning time" : ""}.` : null;
}
