/**
 * The Draft Setup page: the commissioner's choices for a season-long league's
 * draft, where they start, the Picks Board they make, the rail's summary and plain-words rule, and the request that
 * schedules the draft. Pure. The facts come from server/hosted/draftSetupPage.ts; the engine runs what the page sends
 * through the run rules in ./draftRun.ts, and the board here walks the picks the same way, so the board the commissioner
 * sees is the draft the engine runs.
 */
import { franchiseForDraftPick, storedReversal, autopilotOptionsFor, parseAutopilotChoice, DRAFT_ROUNDS_MAX, DRAFT_ROUNDS_MIN, THIRD_ROUND } from "./draftMath";
import { UNTIL_FULL_ROUNDS_MAX, anyTeamStillIn, teamOut, type RunOptions } from "./draftRun";
import { assignLastPickSlots } from "./keeperCost";
import { fmtIsoDay, hhmmToMinutes, isoToZonedLocal, zonedLocalToIso } from "./etTime";
import { liveClockSeconds, slowClockSeconds } from "./funDraftClock";
import type { PoolBoard } from "./preDraft";
import { andList } from "../words";

/** Who can be drafted: each maps to an existing draft type (draftTypeBody). */
export type SetupDraftType = "keeper" | "startup" | "startup_mlb" | "rookie" | "milb" | "supplemental";
/** Keepers Use No Picks, or Each Keeper Uses a Pick (a No Cost league's keepers then take the team's last picks, PD7). */
export type SetupKeeperPicks = "outside" | "last";
export type SetupOrderFrom = "yahoo" | "fantrax" | "record" | "finish" | "seats" | "random";
export type SetupStyle = "live" | "slow" | "offline";

/** The commissioner's choices, as the page holds them and as settings.draftSetup keeps them (with the season). */
export interface DraftSetupChoices {
  type: SetupDraftType;
  /** Read from the league's keeper cost (keeperPicksChoice), never chosen here or saved. */
  keeperPicks: SetupKeeperPicks;
  /** The rounds teams hold; starts on the highest round with a traded pick. */
  heldRounds: number;
  length: "full" | "fixed";
  rounds: number;
  fullTeams: "skip" | "drop";
  place: "slot" | "bench";
  format: "snake" | "auction";
  order: "snake" | "linear" | "third";
  orderFrom: SetupOrderFrom;
  style: SetupStyle;
  board: PoolBoard;
  liveClockMinutes: number;
  slowClockHours: number;
  pauseOvernight: boolean;
  pauseFrom: string;
  pauseTo: string;
  daysOff: number[];
  timezone: string;
  autopilot: string;
  pickForAbsent: boolean;
  skipOnExpiry: boolean;
  equalRosters: boolean;
  byRound: boolean;
  earlyThrough: number;
  earlyClock: number;
  auction: { budget: number; minBid: number; increment: number; bidding: string; nomClock: number; bidClock: number; topUp: number };
}

/** One team as the page reads it. */
export interface SetupTeam {
  id: string; name: string; abbrev: string; manager: string | null; mine: boolean;
  /** The team's color on every picks board (franchiseColors: draft position, then name), as the league's Draft Picks board. */
  color: string;
  /** Last season's record ("224-148-24") and winning share, and its final place (1 = champion); null when none came over. */
  record: string | null; pct: number | null; finish: number | null;
  /** Keepers saved for this season; the count kept and how many of them sit in Minors spots. */
  declared: boolean; kept: number; keptMinors: number;
  /** Players in Minors spots now, and players outside every reserve spot now. */
  minorsNow: number; activeNow: number;
}

/** What the server reads for the page (server/hosted/draftSetupPage.ts draftSetupFacts). */
export interface DraftSetupFacts {
  leagueId: string; season: number; lastSeason: number; leagueType: string | null; contract: boolean;
  /** "auction" or "snake" when a contract league's draft of that type has one format; else null. */
  fixedFormat: Partial<Record<SetupDraftType, "snake" | "auction">>;
  holdsPlayers: boolean; fullAt: number; minorsSpots: number;
  /** Keepers per team, what they cost, and how many of an undeclared team's keepers the board counts in Minors spots to start. */
  keepers: { count: number; cost: "none" | "pick" | "other"; /** Keepers Use Draft Picks (League Settings), read in a No Cost league; Yes unless set. */ usePicks: boolean; minorsAssume: number };
  /** The last round any team traded a pick in (the rounds teams hold and trade today), and the season's pick rows' last round. */
  heldRounds: number; pickRounds: number;
  teams: SetupTeam[];
  picks: { round: number; original: string; current: string }[];
  /** Round 1 orders the page offers, by source; seats is always there. */
  orders: Partial<Record<SetupOrderFrom, string[]>> & { seats: string[] };
  hostName: string | null;
  dates: { keeperDeadline: string | null; draftDate: string | null; seasonStart: string | null };
  defaultBoard: PoolBoard; defaultRounds: number; rookieRounds: number | null;
  savedAuction: { budget: number; minBid: number; increment: number } | null;
  auctionDefault: boolean;
  saved: Partial<DraftSetupChoices> | null;
}

export const SETUP_TYPES: readonly SetupDraftType[] = ["keeper", "rookie", "milb", "startup", "startup_mlb", "supplemental"];
const ORDER_FROMS: readonly SetupOrderFrom[] = ["yahoo", "fantrax", "record", "finish", "seats", "random"];

/** A saved setup read back (settings.draftSetup), every key checked; what does not check is left out. */
export function savedSetupOf(raw: unknown): Partial<DraftSetupChoices> & { season?: number } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Partial<DraftSetupChoices> & { season?: number } = {};
  const pick = <K extends keyof DraftSetupChoices>(k: K, ok: readonly unknown[]) => { if (ok.includes(r[k])) (out as any)[k] = r[k]; };
  const num = <K extends keyof DraftSetupChoices>(k: K, lo: number, hi: number) => { const n = Number(r[k]); if (r[k] != null && Number.isFinite(n) && n >= lo && n <= hi) (out as any)[k] = n; };
  const bool = <K extends keyof DraftSetupChoices>(k: K) => { if (typeof r[k] === "boolean") (out as any)[k] = r[k]; };
  const str = <K extends keyof DraftSetupChoices>(k: K, re: RegExp) => { if (typeof r[k] === "string" && re.test(r[k] as string)) (out as any)[k] = r[k]; };
  pick("type", SETUP_TYPES); pick("length", ["full", "fixed"]); pick("fullTeams", ["skip", "drop"]);
  pick("place", ["slot", "bench"]); pick("format", ["snake", "auction"]); pick("order", ["snake", "linear", "third"]); pick("orderFrom", ORDER_FROMS);
  pick("style", ["live", "slow", "offline"]); pick("board", ["dynasty", "season_long"]);
  num("rounds", DRAFT_ROUNDS_MIN, DRAFT_ROUNDS_MAX); num("heldRounds", 0, DRAFT_ROUNDS_MAX); num("liveClockMinutes", 0.25, 60); num("slowClockHours", 1, 72); num("earlyThrough", 1, DRAFT_ROUNDS_MAX); num("earlyClock", 1, 72);
  bool("pauseOvernight"); bool("pickForAbsent"); bool("skipOnExpiry"); bool("equalRosters"); bool("byRound");
  str("pauseFrom", /^\d{2}:\d{2}$/); str("pauseTo", /^\d{2}:\d{2}$/); str("timezone", /^[A-Za-z_]+\/[A-Za-z_]+$/); str("autopilot", /^(standard|never|\d{1,2})$/);
  if (Array.isArray(r.daysOff)) out.daysOff = r.daysOff.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (r.auction && typeof r.auction === "object") {
    const a = r.auction as Record<string, unknown>;
    const n = (k: string, d: number) => (Number.isFinite(Number(a[k])) && Number(a[k]) > 0 ? Number(a[k]) : d);
    out.auction = { budget: n("budget", 260), minBid: n("minBid", 1), increment: n("increment", 1), bidding: typeof a.bidding === "string" ? a.bidding : "open", nomClock: n("nomClock", 8), bidClock: n("bidClock", 1), topUp: n("topUp", 30) };
  }
  if (Number.isInteger(Number(r.season))) out.season = Number(r.season);
  return out;
}

/** The type a league holding players or not opens on: its yearly Keeper Draft, a dynasty league's rookie draft, else a startup. */
function startType(f: DraftSetupFacts): SetupDraftType {
  if (!f.holdsPlayers) return "startup";
  return f.keepers.count > 0 ? "keeper" : f.leagueType === "dynasty" ? "rookie" : "keeper";
}

/** The rounds a fixed draft of this type starts on. */
export function startRounds(f: DraftSetupFacts, type: SetupDraftType): number {
  if (type === "rookie") return f.rookieRounds ?? 5;
  if (type === "milb") return f.minorsSpots > 0 ? f.minorsSpots : 3;
  if (type === "supplemental") return 1;
  // Keepers that take picks sit in the last rounds, so the board holds at least the season's pick rows.
  if (type === "keeper") return keeperPicksChoice(f) === "uses" ? Math.max(f.heldRounds || f.defaultRounds, f.pickRounds) : f.heldRounds || f.defaultRounds;
  return f.defaultRounds;
}

/**
 * Do this league's keepers take draft picks? Read from its keeper cost, set in League Settings (keeperCost.keepersTakePicks):
 * a pick cost seats each keeper in his round, No Cost in the team's last picks; a salary cost takes none. The page never
 * changes it.
 */
export const keeperPicksChoice = (f: Pick<DraftSetupFacts, "keepers">): "uses" | "none" =>
  f.keepers.count > 0 && (f.keepers.cost === "pick" || (f.keepers.cost === "none" && f.keepers.usePicks)) ? "uses" : "none";

/** The order source the page opens on: the host's draft order where one came over, the worst record first for a rookie draft. */
function startOrderFrom(f: DraftSetupFacts, type: SetupDraftType): SetupOrderFrom {
  if (f.orders.yahoo && (type === "keeper" || type === "startup" || type === "startup_mlb")) return "yahoo";
  if (f.orders.fantrax && (type === "keeper" || type === "startup" || type === "startup_mlb")) return "fantrax";
  if ((type === "rookie" || type === "supplemental" || type === "milb") && f.orders.record) return "record";
  return "seats";
}

/** Where the page starts: the setup saved for the league (any season), else the league's own defaults. */
export function setupStart(f: DraftSetupFacts, browserZone = "America/New_York"): DraftSetupChoices {
  const type = f.saved?.type ?? startType(f);
  const base: DraftSetupChoices = {
    type,
    keeperPicks: keeperPicksChoice(f) === "uses" ? "last" : "outside",
    heldRounds: f.heldRounds,
    length: type === "keeper" && f.holdsPlayers ? "full" : "fixed",
    rounds: startRounds(f, type),
    fullTeams: "skip",
    place: "slot",
    format: f.fixedFormat[type] ?? (f.auctionDefault && type === "startup" ? "auction" : "snake"),
    order: "snake",
    orderFrom: startOrderFrom(f, type),
    style: "slow",
    board: f.defaultBoard,
    liveClockMinutes: 2,
    slowClockHours: 8,
    pauseOvernight: true,
    pauseFrom: "23:00",
    pauseTo: "08:00",
    daysOff: [],
    timezone: browserZone,
    autopilot: "standard",
    pickForAbsent: false,
    skipOnExpiry: false,
    equalRosters: false,
    byRound: false,
    earlyThrough: 2,
    earlyClock: 12,
    auction: { budget: f.savedAuction?.budget ?? 260, minBid: f.savedAuction?.minBid ?? 1, increment: f.savedAuction?.increment ?? 1, bidding: "open", nomClock: 8, bidClock: 1, topUp: 30 },
  };
  const { season, heldRounds, ...saved } = (f.saved ?? {}) as Partial<DraftSetupChoices> & { season?: number };
  // A held-rounds number set by hand is for its own season; a new season starts on its traded picks again.
  const out = { ...base, ...saved, ...(season === f.season && heldRounds != null ? { heldRounds } : {}) };
  return fixChoices(f, out);
}

/** The choices kept consistent: a source the league does not have, a format a contract league fixes, keepers that cannot use picks. */
export function fixChoices(f: DraftSetupFacts, c: DraftSetupChoices): DraftSetupChoices {
  const out = { ...c };
  if (!out.orderFrom || (out.orderFrom !== "random" && !f.orders[out.orderFrom])) out.orderFrom = startOrderFrom(f, out.type);
  const fixed = f.fixedFormat[out.type];
  if (fixed) out.format = fixed;
  out.keeperPicks = keeperPicksChoice(f) === "uses" ? "last" : "outside";
  if (!Number.isInteger(out.heldRounds) || out.heldRounds < 0) out.heldRounds = f.heldRounds;
  // Keepers that take picks sit in the last rounds of a fixed board, an auction fills a number of spots, and a league
  // with no active spots counted (fullAt 0) has nothing to fill: each is a fixed draft.
  if (out.length === "full" && (out.format === "auction" || keepersUsePicks(f, out) || f.fullAt <= 0)) out.length = "fixed";
  if (out.length === "full") out.fullTeams = "skip";
  return out;
}

/** Choosing who can be drafted: the type's own rounds, and Until Rosters Are Full for a Keeper Draft in a league holding players. */
export const typePatch = (f: DraftSetupFacts, type: SetupDraftType): Partial<DraftSetupChoices> =>
  ({ type, rounds: startRounds(f, type), length: type === "keeper" && f.holdsPlayers ? "full" : "fixed" });

/** A format chip a contract league's fixed format leaves off. */
export const formatLocked = (f: Pick<DraftSetupFacts, "fixedFormat">, c: Pick<DraftSetupChoices, "type">, format: "snake" | "auction"): boolean =>
  !!f.fixedFormat[c.type] && f.fixedFormat[c.type] !== format;

/** The facts with the rounds teams hold as the commissioner set them: every rule below reads the held rounds from here. */
export const heldFacts = (f: DraftSetupFacts, c: Pick<DraftSetupChoices, "heldRounds">): DraftSetupFacts =>
  c.heldRounds === f.heldRounds ? f : { ...f, heldRounds: c.heldRounds };

/** The note beside Rounds Teams Hold: where its starting number comes from. */
export const heldRoundsNote = (f: Pick<DraftSetupFacts, "heldRounds">, held: number): string =>
  f.heldRounds > 0
    ? `Starts at ${f.heldRounds}, the highest round with a traded pick.${held !== f.heldRounds ? ` Set to ${held} by hand.` : ""}`
    : "No pick is traded for this draft, so it starts at 0.";

/** Do kept players take this draft's picks? Only a Keeper Draft in a league whose keepers use picks. */
export const keepersUsePicks = (f: Pick<DraftSetupFacts, "keepers">, c: Pick<DraftSetupChoices, "type" | "keeperPicks">): boolean =>
  c.type === "keeper" && f.keepers.count > 0 && c.keeperPicks === "last" && keeperPicksChoice(f) !== "none";

/** The round 1 order the choices give. */
export const orderFor = (f: DraftSetupFacts, c: Pick<DraftSetupChoices, "orderFrom">): string[] =>
  (c.orderFrom !== "random" ? f.orders[c.orderFrom] : null) ?? f.orders.seats;

// ── The Picks Board ─────────────────────────────────────────────────────────

export type CellStatus = "made" | "skip" | "keeper";
export interface BoardCell { round: number; slot: number; pickNo: number; holder: string; original: string; status: CellStatus; label: string; added: boolean }
export interface BoardTeam {
  team: SetupTeam; slot: number;
  /** Open active and bench spots the team fills in this draft, and the Minors spots it leaves open. */
  need: number; openMinors: number; milb: number;
  made: number; skipped: number; heldMade: number; heldSkipped: number; added: number; last: BoardCell | null; cells: BoardCell[];
}
export interface PicksBoard { order: string[]; teams: BoardTeam[]; rows: (BoardCell | null)[][]; end: number; made: number; skipped: number; held: number; fixed: boolean }

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
/** "4.05": the round and the pick in it. */
export const pickLabel = (round: number, slot: number) => `${round}.${pad(slot)}`;

/** Minors spots a team is counted as keeping: what it declared, else what it holds now up to the page's assumption. */
const minorsKept = (t: SetupTeam, assumeMilb: number) => (t.declared ? t.keptMinors : Math.min(t.minorsNow, assumeMilb));

/**
 * The draft the choices make, pick by pick, as the engine runs it (draftEngine moveToPick with draftRun.ts): the rounds
 * set (or, until rosters are full, the rounds teams hold and then one round at a time while any team has an open
 * spot), each pick's holder from the season's pick rows, and a full team's picks skipped. A Keeper Draft counts each
 * team's keepers (declared, or the league's count with `assumeMilb` of them in Minors spots until it declares).
 */
export function picksBoard(facts: DraftSetupFacts, c: DraftSetupChoices, assumeMilb: number): PicksBoard {
  const f = heldFacts(facts, c);
  const order = orderFor(f, c);
  const n = order.length;
  const draftLike = { draftOrder: order, thirdRoundReversal: c.order === "third", poolFilter: { options: c.order === "linear" ? { order: "linear" as const } : {} } };
  const rowOf = new Map(f.picks.map((p) => [`${p.round}|${p.original}`, p.current]));
  const byId = new Map(f.teams.map((t) => [t.id, t]));
  const keeperDraft = c.type === "keeper" && f.keepers.count > 0;
  const usesPicks = keepersUsePicks(f, c);
  const fixed = c.length === "fixed" || c.format === "auction";
  // The engine's own run rules (draftRun.ts teamOut, anyTeamStillIn) on the board's starting counts.
  const run: RunOptions = { untilFull: !fixed, skipFull: !usesPicks && (!fixed || c.fullTeams === "skip"), fillBase: { fullAt: usesPicks ? 0 : f.fullAt, held: {} } };
  const filled: Record<string, number> = {};
  const milb: Record<string, number> = {};
  for (const t of f.teams) {
    milb[t.id] = keeperDraft ? minorsKept(t, assumeMilb) : t.minorsNow;
    const keptActive = keeperDraft ? (t.declared ? t.kept - t.keptMinors : Math.max(0, f.keepers.count - milb[t.id])) : t.activeNow;
    filled[t.id] = usesPicks ? 0 : keptActive;
  }
  const start = { ...filled };
  const held = f.heldRounds;
  let rounds = fixed ? c.rounds : Math.max(1, held);
  const rows: (BoardCell | null)[][] = [];
  const cells: BoardCell[] = [];
  for (let r = 1; r <= rounds; r++) {
    const row: (BoardCell | null)[] = [];
    for (let k = 1; k <= n; k++) {
      const pickNo = (r - 1) * n + k;
      const original = franchiseForDraftPick(pickNo, draftLike);
      const holder = rowOf.get(`${r}|${original}`) ?? original;
      const out = teamOut(run, holder, filled) != null;
      const cell: BoardCell = { round: r, slot: k, pickNo, holder, original, status: out ? "skip" : "made", label: pickLabel(r, k), added: r > held };
      if (!out) filled[holder] = (filled[holder] ?? 0) + 1;
      cells.push(cell);
      // Until rosters are full, a round added for the teams still picking leaves the full teams' places empty.
      row.push(out && !fixed && r > held ? null : cell);
    }
    rows.push(row);
    if (!fixed && r === rounds && rounds < UNTIL_FULL_ROUNDS_MAX && f.fullAt > 0 && anyTeamStillIn(run, order, filled)) rounds++;
  }
  // Keepers that use picks take each team's last picks on the board, round by round as the engine seats them
  // (keeperCost.assignLastPickSlots over the picks the team holds in each round); within a round, its latest pick.
  if (usesPicks) {
    for (const t of f.teams) {
      const mine = cells.filter((x) => x.holder === t.id);
      const heldBy = new Map<number, number>();
      for (const x of mine) heldBy.set(x.round, (heldBy.get(x.round) ?? 0) + 1);
      const count = t.declared ? t.kept : f.keepers.count;
      const seated = assignLastPickSlots(Array.from({ length: count }, (_, i) => ({ playerId: String(i) })), rounds, heldBy).slots;
      for (const s of seated) {
        const x = mine.filter((y) => y.round === s.round && y.status !== "keeper").sort((a, b) => b.pickNo - a.pickNo)[0];
        if (x) x.status = "keeper";
      }
    }
  }
  const teams: BoardTeam[] = order.map((id, i) => {
    const team = byId.get(id) ?? { id, name: "A team", abbrev: "", color: "#4B5563", manager: null, mine: false, record: null, pct: null, finish: null, declared: false, kept: 0, keptMinors: 0, minorsNow: 0, activeNow: 0 };
    const mine = cells.filter((x) => x.holder === id);
    const made = mine.filter((x) => x.status === "made");
    return {
      team, slot: i + 1, need: Math.max(0, f.fullAt - (start[id] ?? 0)), openMinors: Math.max(0, f.minorsSpots - (milb[id] ?? 0)), milb: milb[id] ?? 0,
      made: made.length, skipped: mine.filter((x) => x.status === "skip").length,
      heldMade: made.filter((x) => !x.added).length, heldSkipped: mine.filter((x) => !x.added && x.status === "skip").length,
      added: made.filter((x) => x.added).length, last: made.length ? made[made.length - 1] : null, cells: mine,
    };
  });
  const lastMade = Math.max(0, ...cells.filter((x) => x.status === "made").map((x) => x.round));
  const end = fixed ? c.rounds : Math.max(held, lastMade);
  const visible = rows.slice(0, end);
  // Until rosters are full, the places a full team leaves in an added round are not picks anyone held.
  const skipped = cells.filter((x) => x.status === "skip" && (fixed || !x.added)).length;
  return { order, teams, rows: visible, end, made: teams.reduce((a, t) => a + t.made, 0), skipped, held, fixed };
}

// ── The words ───────────────────────────────────────────────────────────────

/** The line under the page's title: the key dates. */
export function setupDatesLine(f: Pick<DraftSetupFacts, "dates">): string {
  const parts = [
    f.dates.keeperDeadline ? `Keeper deadline ${fmtIsoDay(f.dates.keeperDeadline)}` : null,
    f.dates.draftDate ? `League draft date ${fmtIsoDay(f.dates.draftDate)}` : null,
    f.dates.seasonStart ? `Season starts ${fmtIsoDay(f.dates.seasonStart)}` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

export interface SetupCard<V extends string> { value: V; label: string; sub: string; disabled?: boolean }

/** Section 1's cards: */
export function typeCards(f: DraftSetupFacts): SetupCard<SetupDraftType>[] {
  const out: SetupCard<SetupDraftType>[] = [
    { value: "keeper", label: "Keeper Draft", sub: "Every player not kept by a team.", disabled: !f.holdsPlayers },
    { value: "rookie", label: "Rookie Draft", sub: "Only this year’s first-year players." },
    { value: "milb", label: "MiLB Draft", sub: "Only minors-eligible players, into MiLB spots first." },
    { value: "startup", label: "Startup Draft", sub: "Every player. Rosters start empty.", disabled: f.holdsPlayers },
  ];
  if (f.minorsSpots > 0 && !f.fixedFormat.startup) out.push({ value: "startup_mlb", label: "Startup Draft, MLB Only", sub: "Every player but the minors-eligible, who go to a MiLB draft after." });
  out.push({ value: "supplemental", label: "Supplemental Draft", sub: "In season: players on no roster. Teams may pass a pick." });
  return out;
}

/** Section 2's line under its title: the league's keeper rule, read only (it is changed in League Settings). */
export function keepersLine(f: DraftSetupFacts): string {
  if (f.keepers.count <= 0) return "This league keeps no players, so no keeper uses a pick.";
  const n = `${f.keepers.count} kept per team`;
  if (f.keepers.cost === "pick") return `${n}. Each keeper costs a draft pick, in the round his keeper cost names.`;
  if (f.keepers.cost === "none") return f.keepers.usePicks
    ? `${n} at No Cost. Keepers Use Draft Picks is Yes: each keeper takes one of his team's picks, starting from its last.`
    : `${n} at No Cost. Keepers Use Draft Picks is No: keepers stay on their rosters, and every pick is a new player.`;
  return `${n}. Keepers cost salary, so they use no draft picks.`;
}

/** Where the keeper rule is changed: League Settings, its Keepers section. */
export const KEEPER_RULE_HREF = "?tab=settings&settings=league&group=keepers&section=keepers";

/** The warning when keepers use picks: which rounds they fill and which traded picks go to them. */
export function keepersUsePicksWarning(f: DraftSetupFacts, c: DraftSetupChoices): string | null {
  if (!keepersUsePicks(f, c)) return null;
  const R = c.rounds, k = f.keepers.count;
  if (k >= R) return `With ${R} rounds on the board, each team's ${k} keepers would fill every round, so nothing gets drafted. Add rounds, or change the keeper cost in League Settings.`;
  const firstKept = R - k + 1;
  const traded = [...new Set(f.picks.filter((p) => p.current !== p.original && p.round >= firstKept && p.round <= R).map((p) => p.round))].sort((a, b) => a - b);
  return `With ${R} rounds on the board, each team's ${k} keepers would fill rounds ${R} down to ${firstKept}, so only rounds 1 to ${R - k} get drafted.`
    + (traded.length ? ` The round ${andList(traded)} picks traded this year would go to keepers.` : "");
}

/** Section 3's line under its title. */
export const lengthLine = (f: DraftSetupFacts): string =>
  f.heldRounds > 0 ? `Rounds 1 to ${f.heldRounds} are the picks teams hold and trade today.` : "No team holds a traded pick for this draft.";

export function lengthCards(facts: DraftSetupFacts, c: DraftSetupChoices): SetupCard<"full" | "fixed">[] {
  const f = heldFacts(facts, c);
  const h = f.heldRounds;
  return [
    // Off where nothing counts toward full, or where keepers sit in the last picks of a fixed board.
    { value: "full", label: "Until Rosters Are Full", sub: h > 0 ? `Rounds 1 to ${h} on the picks held, then one pick per team per round until every roster is full.` : "One pick per team per round until every roster is full.", disabled: f.fullAt <= 0 || keepersUsePicks(f, c) },
    { value: "fixed", label: "Fixed Number of Rounds", sub: "Exactly the rounds you set. Teams that fill up early are skipped." },
  ];
}

/** The note beside the rounds stepper. */
export function roundsNote(f: DraftSetupFacts, rounds: number): string {
  const h = f.heldRounds;
  if (h <= 0) return f.pickRounds > rounds ? `Rounds ${rounds + 1} to ${f.pickRounds} come off the board.` : "";
  if (rounds < h) return `Rounds ${rounds + 1} to ${h} come off the board, traded picks included.`;
  if (rounds === h) return `The ${h} rounds teams hold today.${f.pickRounds > h ? ` Rounds ${h + 1} to ${f.pickRounds} left over from the ${f.hostName ?? "league"} import come off the board.` : ""}`;
  return `Rounds ${h + 1} to ${rounds} are added in draft order, one pick per team.`;
}

/** A Roster Is Full At's text. */
export const fullAtLine = (f: DraftSetupFacts): string =>
  `Full = the ${f.fullAt} active and bench spots.${f.minorsSpots > 0 ? " MiLB spots are optional: a pick goes to an open MiLB spot only when he qualifies and no starting or bench spot takes him, and it does not count toward full." : ""}`;

export const PASSING_LINE = "A team that passes is skipped for the rest of the draft. The commissioner can put it back in from the draft room.";

export const PLACE_CARDS: SetupCard<"slot" | "bench">[] = [
  { value: "slot", label: "Into the Best Open Spot", sub: "Placed automatically: the first open starting spot he fits, then the bench, then MiLB when he qualifies." },
  { value: "bench", label: "To the Bench", sub: "Every pick goes to the bench. Lineups are set after the draft." },
];
export const FORMAT_CHIPS = [{ value: "snake", label: "Snake (take turns)" }, { value: "auction", label: "Auction (nominate and bid)" }] as const;
export const ORDER_CHIPS = [{ value: "snake", label: "Flips Each Round" }, { value: "linear", label: "Same Order Every Round" }, { value: "third", label: "Third-Round Reversal" }] as const;
export const STYLE_CARDS: SetupCard<SetupStyle>[] = [
  { value: "live", label: "Live, Online", sub: "Everyone in the room at once. Short clock." },
  { value: "slow", label: "Slow, Online", sub: "Hours per pick, over days." },
  { value: "offline", label: "Offline", sub: "In person, no pick clock." },
];
export const OFFLINE_LINE = "Held in person, with no pick clock. You start the draft in the room; managers send picks from their phones or you enter them, and the board can show on a TV.";

/** The Order Comes From chips the league has. */
export function orderFromChips(f: DraftSetupFacts): { value: SetupOrderFrom; label: string }[] {
  const out: { value: SetupOrderFrom; label: string }[] = [];
  if (f.orders.yahoo) out.push({ value: "yahoo", label: "Yahoo Draft Order (as Imported)" });
  if (f.orders.fantrax) out.push({ value: "fantrax", label: "Fantrax Draft Order (as Imported)" });
  if (f.orders.record) out.push({ value: "record", label: `Worst ${f.lastSeason} Record First` });
  if (f.orders.finish) out.push({ value: "finish", label: `Reverse ${f.lastSeason} Final Standings` });
  out.push({ value: "seats", label: "League Draft Order" });
  out.push({ value: "random", label: "Random Draw" });
  return out;
}

/** The line under the order chips: where the host's order came from, or how a random order is drawn. */
export function orderFromNote(f: DraftSetupFacts, c: DraftSetupChoices): string | null {
  if (c.orderFrom === "yahoo" || c.orderFrom === "fantrax") return `This order came over from the league’s ${c.orderFrom === "yahoo" ? "Yahoo" : "Fantrax"} draft. You can change it here.`;
  if (c.orderFrom === "random") return "The order is drawn when every team is claimed, or when the draft starts.";
  return null;
}

/** "Round 1 order: IBBB, HNC, ...". */
export const orderLine = (f: DraftSetupFacts, c: DraftSetupChoices): string => {
  const ab = new Map(f.teams.map((t) => [t.id, t.abbrev || t.name]));
  return c.orderFrom === "random" ? "Round 1 order: drawn at random" : `Round 1 order: ${orderFor(f, c).map((id) => ab.get(id) ?? "?").join(", ")}`;
};

const TYPE_NAME: Record<SetupDraftType, string> = { keeper: "Keeper Draft", rookie: "Rookie Draft", milb: "MiLB Draft", startup: "Startup Draft", startup_mlb: "MLB Draft", supplemental: "Supplemental Draft" };
const TYPE_PLAYERS: Record<SetupDraftType, string> = { keeper: "Every player not kept", rookie: "First-year players", milb: "Minors-eligible players", startup: "Full pool", startup_mlb: "Full pool, MLB only", supplemental: "Players on no roster" };
const STYLE_NAME: Record<SetupStyle, string> = { live: "Live, online", slow: "Slow, online", offline: "Offline" };

/** The rail header's sub line: "Keeper Draft · Slow, online". */
export const setupDraftName = (c: DraftSetupChoices): string => `${TYPE_NAME[c.type]} · ${STYLE_NAME[c.style]}`;
/** The rail's button. */
export const setupCta = (c: DraftSetupChoices): string => (c.style === "offline" ? "Set Up the Offline Draft" : "Schedule the Draft");

/** The rail's summary rows. */
export function setupSummary(f: DraftSetupFacts, c: DraftSetupChoices, b: PicksBoard): { k: string; v: string }[] {
  const me = b.teams.find((t) => t.team.mine);
  const auction = c.format === "auction";
  const orderText = { snake: "flips each round", linear: "same order", third: "3rd-round reversal" }[c.order];
  const fromText: Record<SetupOrderFrom, string> = { yahoo: "Yahoo draft order", fantrax: "Fantrax draft order", record: `Worst ${f.lastSeason} record first`, finish: `Reverse ${f.lastSeason} standings`, seats: "League draft order", random: "Random draw" };
  const rows = [
    { k: "Players", v: TYPE_PLAYERS[c.type] },
    ...(f.keepers.count > 0 ? [{ k: "Keepers", v: `${f.keepers.count} per team, ${keepersUsePicks(f, c) ? "use picks" : "no picks used"}` }] : []),
    { k: "Length", v: auction ? `${c.rounds} roster spots` : c.length === "fixed" ? `${c.rounds} rounds` : `Until rosters are full (ends round ${b.end})` },
    ...(!auction ? [{ k: "Picks", v: `${b.made} made${b.skipped ? `, ${b.skipped} skipped` : ""}` }] : []),
    ...(f.fullAt > 0 ? [{ k: "Full At", v: `${f.fullAt} spots${f.minorsSpots > 0 ? " (MiLB optional)" : ""}` }] : []),
    ...(c.type !== "supplemental" ? [{ k: "Passing", v: "Skipped for the rest of the draft" }] : [{ k: "Passing", v: "One pick at a time" }]),
    { k: "Picks Go To", v: c.place === "slot" ? "Best open spot" : "The bench" },
    { k: "Format", v: auction ? "Auction" : `Snake · ${orderText}` },
    { k: "Order From", v: fromText[c.orderFrom] },
    { k: "Style", v: STYLE_NAME[c.style] },
  ];
  if (me && !auction) rows.push({ k: "Your Picks", v: `${me.made}${me.made ? ` (${me.cells.filter((x) => x.status === "made").map((x) => x.label).join(", ")})` : ""}` });
  return rows;
}

/** How This Reads to Managers: the draft's rules in plain words. */
export function plainRule(facts: DraftSetupFacts, c: DraftSetupChoices): string {
  const f = heldFacts(facts, c);
  const fixed = c.length === "fixed" || c.format === "auction";
  const h = f.heldRounds;
  const parts: string[] = [];
  if (f.keepers.count > 0 && c.type === "keeper") parts.push(`Each team keeps ${f.keepers.count} players. ${keepersUsePicks(f, c) ? "Each keeper uses one of the team’s picks, from the last round up." : "Keepers use no draft picks."}`);
  parts.push(c.format === "auction" ? `The auction fills ${c.rounds} roster spots.` : fixed ? `The draft is ${c.rounds} rounds.` : h > 0 ? `The draft runs rounds 1 to ${h} on the picks teams hold, then keeps going one pick per team until every roster is full.` : "The draft runs one pick per team per round until every roster is full.");
  if (f.fullAt > 0 && c.format !== "auction") {
    parts.push(`A team counts as full when its ${f.fullAt} active and bench spots are filled${fixed && c.fullTeams === "drop" ? "; a full team still picks and drops a player after." : "; after that its picks are skipped."}`);
    if (f.minorsSpots > 0) parts.push("MiLB spots are optional: a pick goes to one only when he qualifies and no starting or bench spot takes him, and it does not count toward full.");
  }
  if (!fixed) parts.push("The draft ends once every team is full or has passed.");
  if (c.type !== "supplemental") parts.push("A team that passes is skipped for the rest of the draft, unless the commissioner puts it back in.");
  if (c.format !== "auction") parts.push(c.place === "slot" ? "Each pick is placed in the best open spot automatically: the first starting spot he fits, then the bench, then MiLB." : "Each pick goes to the bench; managers set lineups after.");
  return parts.join(" ");
}

/** The Picks Board's line beside its title, and the note under it. */
export const boardLine = (b: PicksBoard) => `${b.made} picks · ends after round ${b.end}`;
export function boardNote(b: PicksBoard, c: DraftSetupChoices): string {
  if (b.fixed) return `${c.rounds} rounds, ${b.made} picks made${b.skipped ? `, ${b.skipped} skipped because the roster is full` : ""}.`;
  return b.held > 0
    ? `Rounds 1 to ${b.held} are the picks held today. After round ${b.held} the draft keeps going one pick per team per round, only for teams with an open spot, and ends after round ${b.end}.`
    : `The draft goes one pick per team per round, only for teams with an open spot, and ends after round ${b.end}.`;
}

/** The line over Who Picks, and How Many: who has declared keepers; the Minors assumption sits in the page between its halves. */
export function declaredLine(f: DraftSetupFacts, c: DraftSetupChoices): { before: string; after: string } | null {
  if (c.type !== "keeper" || f.keepers.count <= 0) return null;
  const declared = f.teams.filter((t) => t.declared);
  if (declared.length === f.teams.length) return null;
  const me = f.teams.find((t) => t.mine);
  const lead = declared.length === 0 ? "No team has declared its keepers yet."
    : declared.length === 1 && me?.declared ? `Only your ${me.kept} keepers are declared.`
    : `${declared.length} of ${f.teams.length} teams have declared their keepers.`;
  return { before: `${lead} ${declared.length ? "Other teams" : "Teams"} are counted as keeping ${f.keepers.count}, with`, after: "of them in MiLB spots, until they declare." };
}

/** The Keepers column: "25 of 25 declared" or "Not declared (25)"; outside a Keeper Draft, the players the team holds. */
export const keepersCell = (f: DraftSetupFacts, c: Pick<DraftSetupChoices, "type">, t: SetupTeam): string =>
  c.type === "keeper" && f.keepers.count > 0 ? (t.declared ? `${t.kept} of ${f.keepers.count} declared` : `Not declared (${f.keepers.count})`) : `${t.activeNow + t.minorsNow} held`;

/** Who Picks, and How Many's column titles: the rounds held ("Rounds 1-7", "Added After 7"), else the board's length. */
export function boardColumns(f: DraftSetupFacts, b: PicksBoard): string[] {
  const held = b.held || b.end;
  return ["Slot", "Team", String(f.lastSeason), "Keepers", "Open Spots", `Rounds 1-${held}`, `Added After ${held}`, "Total Picks", "Last Pick"];
}

/** The Open Spots column: "6 + 5 MiLB". */
export const openSpotsCell = (f: DraftSetupFacts, t: BoardTeam): string => `${t.need}${f.minorsSpots > 0 ? ` + ${t.openMinors} MiLB` : ""}`;

/** Each section's number on the page: Keepers and Picks shows for a Keeper Draft in a league that keeps players, Where a Pick Goes for a snake draft. */
export function sectionNumbers(f: DraftSetupFacts, c: DraftSetupChoices): { keepers: number | null; length: number; place: number | null; format: number; style: number } {
  let n = 1;
  const keepers = c.type === "keeper" && f.keepers.count > 0 ? ++n : null;
  const length = ++n;
  const place = c.format !== "auction" ? ++n : null;
  return { keepers, length, place, format: ++n, style: ++n };
}

// ── The request ─────────────────────────────────────────────────────────────

const DRAFT_TYPE: Record<SetupDraftType, { type: string; mlbOnly?: true }> = { keeper: { type: "startup" }, startup: { type: "startup" }, startup_mlb: { type: "startup", mlbOnly: true }, rookie: { type: "rookie" }, milb: { type: "reserve" }, supplemental: { type: "supplemental" } };

/**
 * What settings.draftSetup keeps: the choices and the season they were made for. The start time is the draft's own, and
 * the keeper rule is the league's (League Settings), so it is never saved here.
 */
export const setupToSave = (f: Pick<DraftSetupFacts, "season">, c: DraftSetupChoices) => {
  const { keeperPicks: _keeperPicks, ...rest } = c;
  return { ...rest, season: f.season };
};

/** The Draft Start the page opens with: 7:00 PM on the league's Draft key date, in the setup's zone, while that time is
 *  still ahead; blank (the room opens now) once it has passed. Compared in the zone, not in UTC, so an evening visit
 *  does not lose a draft set for today or tomorrow. */
export function defaultDraftStart(draftDate: string | null | undefined, tz: string, nowMs: number = Date.now()): string {
  if (!draftDate || !/^\d{4}-\d{2}-\d{2}/.test(draftDate)) return "";
  const local = `${draftDate.slice(0, 10)}T19:00`;
  return local > isoToZonedLocal(new Date(nowMs).toISOString(), tz) ? local : "";
}

/**
 * The request that schedules the draft (POST /api/hosted/leagues/:id/drafts, server/hosted/draftSetup.ts): the draft
 * type, its rounds (until rosters are full, the rounds teams hold; the engine adds the rest), the run rules as draft
 * options, the order as an explicit list (or a random draw), the style and clock.
 */
export function setupRequest(facts: DraftSetupFacts, c: DraftSetupChoices, startLocal: string | null): Record<string, unknown> {
  const f = heldFacts(facts, c);
  const auction = c.format === "auction";
  const offline = c.style === "offline";
  const fixed = c.length === "fixed" || auction;
  const rounds = fixed ? c.rounds : Math.max(1, f.heldRounds);
  const reversal = c.format === "snake" && c.order === "third" ? THIRD_ROUND : null;
  const stored = storedReversal(reversal);
  const order = orderFor(f, c);
  const supplemental = c.type === "supplemental";
  const skipOn = !offline && c.skipOnExpiry && (c.type === "keeper" || c.type === "startup" || c.type === "startup_mlb" || c.type === "rookie");
  const options = auction ? undefined : {
    order: c.order === "linear" ? "linear" : undefined,
    reversalRound: stored.reversalRound,
    untilFull: !fixed && f.fullAt > 0 ? true : undefined,
    skipFull: fixed && c.fullTeams === "skip" && f.fullAt > 0 ? true : undefined,
    passEnds: supplemental ? undefined : true,
    placeInSlot: c.place === "slot" ? true : undefined,
    // A fixed board below the season's pick rows takes the rest off (rounds 8 to 30 an import left).
    spendsSeasonPicks: fixed && f.pickRounds > rounds && (c.type === "keeper" || c.type === "startup" || c.type === "startup_mlb") ? true : undefined,
    ...(offline ? {} : {
      skipOnExpiry: skipOn ? true : undefined,
      equalRosters: fixed && c.equalRosters && c.type !== "rookie" ? true : undefined,
      ...autopilotOptionsFor(parseAutopilotChoice(c.autopilot) ?? "standard"),
      pickForAbsent: c.style === "live" && c.pickForAbsent && !skipOn ? true : undefined,
      roundClocks: c.byRound ? [{ throughRound: c.earlyThrough, seconds: c.style === "slow" ? c.earlyClock * 3600 : c.earlyClock * 60 }] : undefined,
      pauseDays: c.style === "slow" && c.daysOff.length ? c.daysOff : undefined,
    }),
  };
  const body: Record<string, unknown> = {
    mode: c.style, ...DRAFT_TYPE[c.type], rounds, format: c.format, timezone: c.timezone,
    thirdRoundReversal: stored.thirdRoundReversal,
    ...(c.orderFrom === "random" ? { randomizeOrder: true } : { randomizeOrder: false, draftOrder: order }),
    ...(options ? { options } : {}),
    // Fixed rounds below a traded round take those picks off the board, as the page warned, and the draft spends them
    // (spendsSeasonPicks). Where it would not spend them (a Rookie Draft), DS3 refuses the short board as before.
    ...(options?.spendsSeasonPicks ? { dropsTradedRounds: true } : {}),
    // An offline snake draft keeps its time; the commissioner starts it. An auction in person has none.
    scheduledAt: (!offline || !auction) && startLocal ? zonedLocalToIso(startLocal, c.timezone) : null,
  };
  if (!offline) {
    if (c.type !== "milb") body.board = c.board;
    body.pickClockSeconds = (c.style === "slow" ? slowClockSeconds(c.slowClockHours) : liveClockSeconds(c.liveClockMinutes)) ?? 0;
    body.pauseStartMinutes = c.style === "slow" && c.pauseOvernight ? hhmmToMinutes(c.pauseFrom) : null;
    body.pauseEndMinutes = c.style === "slow" && c.pauseOvernight ? hhmmToMinutes(c.pauseTo) : null;
  }
  if (auction) {
    const a = c.auction;
    body.auction = offline ? { budget: a.budget, minBid: a.minBid } : {
      budget: a.budget, minBid: a.minBid, bidding: a.bidding, increment: a.increment || 1,
      nominationClockSeconds: c.style === "slow" ? a.nomClock * 3600 : a.nomClock,
      bidClockSeconds: c.style === "slow" ? a.bidClock * 3600 : a.bidClock,
      bidTopUpSeconds: c.style === "slow" ? Math.round(a.topUp * 60) : a.topUp,
    };
  }
  return body;
}
