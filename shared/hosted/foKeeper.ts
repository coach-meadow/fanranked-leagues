/**
 * The keeper Front Office's sums and words: one page for every league that keeps a set number of
 * players, whatever keeping costs. From each team's roster with every player's keeper outlook it works out who the team
 * keeps (its declared keepers, Suggested Keepers where it has not declared or its declarations are hidden from the
 * reader, its whole roster once the cut has run), that set's books for the four seasons ahead as if it is kept again
 * each season, each team's rank in every figure, the draft pool of everyone thrown back, the draft board with keepers
 * seated, and one team's statement with a set of keepers ticked (the what-if).
 *
 * Pure. Every price comes from the keeper owners: a set is priced, checked and seated by keeperOutlook's desk sum
 * (keeperSetSummary, the Keepers desk's and the Keeper Market's own), Suggested Keepers is suggestKeepers, the auction's
 * money and inflation are keeperAuctionMoney and inflatedPrice, the most a team can bid is auction.maxBidUnderCap.
 * What is new here is the page's own counting: seasons after the next, the picks a team still holds, ranks, the words.
 */
import { heldPicksOf, KEEPER_STATUS_LABEL, FLOOR_LABELS, LATE_LABELS, LATE_TEAM_WORDS, type KeeperCost, type KeeperSettings, type KeeperStatus } from "./keeperCost";
import {
  keeperSetSummary,
  suggestKeepers,
  seasonValueAt,
  roundValueOf,
  keeperDeskCount,
  keeperDeskOverLine,
  bestKeepCompare,
  frankDollarsWords,
  type FrankBasis,
  type DeskPlayer,
  type DeskTeam,
  type KeeperDeskRules,
  type KeeperSetSummary,
  type PlayerOutlook,
  type OutlookSeason,
} from "./keeperOutlook";
import { keeperAuctionMoney, inflatedPrice } from "./keeperBoards";
import { veteranLimit, minorsSpotWords } from "./keeperRules";
import { maxBidUnderCap, type AuctionSettings } from "./auction";
import { OVER_CAP_LABELS, type OverCapRule } from "./keeperSalaryCap";
import { franchiseForPick } from "./draftMath";
import { pickLabel } from "./pickLabel";
import { fmtMoney, fmtSurplus, fmtValue, tenths } from "./money";
import { ordinal } from "./ordinal";
import { foRank, foRankLine, foStrip, type FoDate, type FoTile } from "./foShared";
import type { FoPicks } from "./foPicks";
import type { KeeperFrontOffice, KeeperWhatIf, KfoBlock, KfoBoard, KfoBook, KfoCost, KfoFacts, KfoLine, KfoMetrics, KfoPlayer, KfoPlayerSeason, KfoOpenPick, KfoPool, KfoRosterRow, KfoShape, KfoTeam, KfoTeamView, KfoWho } from "./foKeeperTypes";
import { plural } from "../words";
import { finite } from "./jsonRead";

// ── What the server hands in ─────────────────────────────────────────────────

export interface KfoPlayerInput {
  playerId: string; name: string; positions: string[]; age: number | null; mlbTeam: string | null; slot: string | null; minors: boolean; prospect: boolean;
  /** The orange P and the purple M (prospectMarks.ts), where the read has them. */
  prospectMark?: boolean; minorsMark?: boolean;
  /** What keeping him costs at the coming cut (keeperLedger.playerCostsFor). */
  cost: KeeperCost;
  /** His keeper outlook: cost, Frank's dollars and surplus for the seasons ahead. */
  o: PlayerOutlook | null;
  /** How he joined ("Round 4", "Pickup"). */
  how: string | null;
  /** His team declared him. Always false for a team whose declarations are hidden from the reader. */
  keeper: boolean;
}

export interface KfoTeamInput {
  franchiseId: string; name: string; abbr: string; manager: string | null;
  /** Its declarations are hidden from this reader until the deadline. */
  masked: boolean;
  /** Where its keeper list stands, from its real count (a masked team still shows it). */
  status: KeeperStatus | null;
  /** Its list was saved this season (keeperCost.keepersSaved): a list saved empty is its declared set, not a suggestion (KE10). */
  saved?: boolean;
  players: KfoPlayerInput[];
  /** Its cap for each season shown; null without a cap. */
  caps: (number | null)[];
  /** The picks it holds in each round of each season's draft; null where the season has no pick rows (one a round). */
  held: (Record<string, number> | null)[];
}

export interface KfoInput {
  viewer: { franchiseId: string | null; commissioner: boolean };
  /** The season just played; the keepers are for the one after it. */
  baseSeason: number;
  seasons: number[];
  desk: KeeperDeskRules;
  rules: KeeperSettings;
  /** The keeper cut for next season has run. */
  locked: boolean;
  draft: "auction" | "snake";
  /** The coming auction's settings; null for a snake draft. */
  auction: AuctionSettings | null;
  /** The team cap's rule; null without a cap. */
  cap: { amount: number; overCap: OverCapRule } | null;
  teams: KfoTeamInput[];
  /** The teams in the order the coming draft picks. */
  order: string[];
  /** `order` is only the league's seat order: no slots are set and nothing has ranked the teams (pickBoard
   *  "draft_position"), so no team's Draft Slot is printed from it.
   */
  seatOrder?: boolean;
  /** Frank's dollars next season for every player in his set, by player. */
  pool: ReadonlyMap<string, number>;
  deadline: { iso: string | null; day: string | null; away: string | null; open: boolean };
  dates: FoDate[];
  picks: FoPicks;
  metrics: KfoMetrics | null;
  /**
   * Suggested Keepers from the league's own rule, by team: a synced league's keeper order (shared/leagues/keeperPlan.ts
   * keeperLine). A team not named here, and every team of a hosted league (none set), takes suggestKeepers.
   */
  suggested?: Readonly<Record<string, { ids: string[]; line: string }>>;
  /** What Frank's dollars are priced in (keeperOutlook.FrankBasis): the league's own settings; unset reads as standard 12-team dollars. */
  valueBasis?: FrankBasis;
}

/** "in standard 12-team dollars, not this league's own", or "priced in this league's settings": the notes' words for Frank $. */
const frankWords = (x: KfoInput) => (x.valueBasis === "league" ? frankDollarsWords("league") : `${frankDollarsWords("standard")}, not this league's own`);

// ── Formats ──────────────────────────────────────────────────────────────────

const sum = (xs: (number | null | undefined)[]): number | null => { const ok = xs.filter(finite); return ok.length ? tenths(ok.reduce((a, x) => a + x, 0)) : null; };
const COST: Record<KeeperDeskRules["kind"], KfoCost> = { salary: "salary", pick: "pick", values: "none" };

/** Whole dollars, and a change in whole dollars with its sign. */
const usd0 = (n: number | null | undefined, u: string) => (finite(n) ? fmtMoney(Math.round(n), u) : "-");
const signed0 = (n: number | null | undefined, u: string) => { if (!finite(n)) return "-"; const a = Math.round(n); return `${a > 0 ? "+" : a < 0 ? "-" : ""}${fmtMoney(Math.abs(a), u)}`; };
/** A what-if's change: whole dollars when it is whole, to the tenth when it is not. */
const change$ = (d: number, u: string) => (Number.isInteger(tenths(d)) ? signed0(d, u) : fmtSurplus(d, u));
const changeN = (d: number) => `${d > 0 ? "+" : ""}${d}`;

// ── One team, one set, one season ────────────────────────────────────────────

/** A season's cost from his outlook, as the seat and the rules read it. */
function costOfSeason(s: OutlookSeason | undefined): KeeperCost {
  const c = s?.cost;
  if (!c) return { kind: "none" };
  if (c.kind === "out") return { kind: "not_keepable", reason: c.reason ?? "back to the draft" };
  if (c.kind === "round" && c.round != null) return { kind: "round", round: c.round, plusNext: !!c.plusNext };
  if (c.kind === "slot") return { kind: "slot" };
  return { kind: "none" };
}

/** His desk row for season `k` of the outlook (0 is next season, priced by the ledger's own cost). */
function deskPlayer(desk: KeeperDeskRules, p: KfoPlayerInput, k: number): DeskPlayer {
  return {
    playerId: p.playerId, name: p.name, slot: p.slot, minors: p.minors, prospect: p.prospect, positions: p.positions,
    cost: k === 0 ? p.cost : costOfSeason(p.o?.seasons[k]),
    next: p.o?.seasons[k] ? seasonValueAt({ kind: desk.kind }, p.o, k) : null,
  };
}
const deskTeam = (desk: KeeperDeskRules, t: KfoTeamInput, k: number): DeskTeam => ({ players: t.players.map((p) => deskPlayer(desk, p, k)), heldRounds: t.held[k] ?? null, capNext: t.caps[k] ?? null });

interface Priced { book: Omit<KfoBook, "rank">; s: KeeperSetSummary; live: DeskPlayer[] }

/** One team's set priced for season `k`: the desk's sum, then the page's own counts over it. */
function priceSet(x: KfoInput, t: KfoTeamInput, ids: ReadonlySet<string>, k: number): Priced {
  const { desk } = x;
  const team = deskTeam(desk, t, k);
  const set = team.players.filter((p) => ids.has(p.playerId));
  const live = set.filter((p) => p.cost?.kind !== "not_keepable");
  const s = keeperSetSummary(desk, team, live);
  const n = live.length;
  const salary = desk.kind === "salary" ? s.salary ?? 0 : 0;
  const capRoom = s.capRoom;
  const room = x.auction ? tenths(x.auction.budget - salary) : capRoom;
  const spots = Math.max(0, desk.rounds - n);
  // The picks the team holds, round by round, and the ones its keepers take.
  const held = heldPicksOf(t.held[k]);
  const capacity = (r: number) => (held ? held.get(r) ?? 1 : 1);
  const used = new Map<number, number>();
  for (const r of s.seats?.rounds ?? []) used.set(r, (used.get(r) ?? 0) + 1);
  const open = (r: number) => Math.max(0, capacity(r) - (used.get(r) ?? 0));
  const early = Math.min(10, desk.rounds);
  const rounds = Array.from({ length: desk.rounds }, (_, i) => i + 1);
  const pick = desk.kind === "pick";
  const seatValue = (id: string, round: number) => { const p = live.find((q) => q.playerId === id); return roundValueOf(desk.roundValues, round, p?.cost?.kind === "round" && p.cost.plusNext); };
  const worth = desk.kind === "values" ? null
    : pick && s.seats?.slots ? s.seats.slots.filter((q) => { const p = live.find((z) => z.playerId === q.playerId); const rv = seatValue(q.playerId, q.round); return finite(p?.next?.value) && rv != null && p!.next!.value! - rv > 0; }).length
    : live.filter((p) => finite(p.next?.surplus) && p.next!.surplus! > 0).length;
  const out = team.players.filter((p) => !live.includes(p));
  return {
    s, live,
    book: {
      season: x.seasons[k], n, out: set.length - n,
      cost: desk.kind === "values" ? null : s.cost, value: s.value, net: desk.kind === "values" ? null : s.surplus,
      capRoom, room, spots, perSpot: finite(room) && spots > 0 ? tenths(room / spots) : null,
      maxBid: x.auction ? maxBidUnderCap(x.auction, { spent: salary, filled: n }, desk.rounds, desk.capLimits ? capRoom : null) : null,
      worth, rounds: s.seats?.rounds ?? [],
      first: pick ? rounds.find((r) => open(r) > 0) ?? null : null,
      earlyHeld: pick ? rounds.filter((r) => r <= early).reduce((a, r) => a + open(r), 0) : null,
      earlyOf: pick ? rounds.filter((r) => r <= early).reduce((a, r) => a + capacity(r), 0) : null,
      picksLeft: pick ? rounds.reduce((a, r) => a + open(r), 0) : null,
      thrownBack: sum(out.map((p) => (finite(p.next?.value) ? Math.max(0, p.next!.value!) : null))),
    },
  };
}

/** The keepers a team's books show, and which kind of set that is. */
function baseSet(x: KfoInput, t: KfoTeamInput, suggested: readonly string[]): { ids: string[]; set: KfoTeam["set"] } {
  if (x.locked) return { ids: t.players.map((p) => p.playerId), set: "locked" };
  const declared = t.masked ? [] : t.players.filter((p) => p.keeper).map((p) => p.playerId);
  // KE10: a team that saved an empty list keeps nobody; its books no longer fall back to Suggested Keepers.
  return declared.length || (t.saved && !t.masked) ? { ids: declared, set: "declared" } : { ids: [...suggested], set: "suggested" };
}

interface TeamWork {
  t: KfoTeamInput; i: number;
  suggested: { ids: string[]; line: string };
  set: KfoTeam["set"];
  ids: Set<string>;
  priced: Priced[];
}

function workTeam(x: KfoInput, t: KfoTeamInput, i: number, tried?: readonly string[] | null): TeamWork {
  const suggested = x.suggested?.[t.franchiseId] ?? suggestKeepers(x.desk, deskTeam(x.desk, t, 0));
  const base = baseSet(x, t, suggested.ids);
  const own = new Set(t.players.map((p) => p.playerId));
  const ids = new Set(tried ? tried.filter((id) => own.has(id)) : base.ids);
  return { t, i, suggested, set: base.set, ids, priced: x.seasons.map((_, k) => priceSet(x, t, ids, k)) };
}

function rankBooks(works: readonly TeamWork[], k: number, i: number): KfoBook["rank"] {
  const of = (key: keyof KfoBook["rank"]) => foRank(works.map((w) => w.priced[k].book[key]), i);
  return { cost: of("cost"), value: of("value"), net: of("net"), room: of("room"), perSpot: of("perSpot"), earlyHeld: of("earlyHeld") };
}
const booksOf = (works: readonly TeamWork[], w: TeamWork): KfoBook[] => w.priced.map((p, k) => ({ ...p.book, rank: rankBooks(works, k, w.i) }));

// ── The shape and the words that follow from it ──────────────────────────────

function shapeOf(x: KfoInput): KfoShape {
  const all = x.teams.flatMap((t) => t.players);
  const r = x.rules;
  return {
    cost: COST[x.desk.kind], draft: x.draft, cap: x.cap != null,
    values: all.some((p) => p.o?.seasons.some((s) => s.value != null)),
    earned: all.some((p) => p.o?.thisSeason.dollars != null),
    // Once the cut has run a player's salary on file is next season's, so last season's Paid is gone.
    paid: x.desk.kind === "salary" && !x.locked && all.some((p) => finite(p.o?.now?.amount)),
    locked: x.locked, hidden: x.teams.some((t) => t.masked),
    count: r.count, min: r.min, minorsFree: r.minorsFree, prospectSpots: r.prospectSpots, veteranLimit: veteranLimit(r),
    rounds: x.desk.rounds, earlyRounds: Math.min(10, x.desk.rounds),
  };
}

/** The Keeper Rules list: each rule the league set, as a label and its value. */
export function keeperRulesList(x: Pick<KfoInput, "rules" | "cap" | "desk" | "draft" | "auction">): { k: string; v: string }[] {
  const r = x.rules, u = x.desk.unit, c = r.cost;
  const out: { k: string; v: string }[] = [{ k: "Keepers per Team", v: `Up to ${r.count}${r.min > 0 ? `, at least ${r.min}` : ""}` }];
  if (r.prospectSpots > 0) out.push({ k: "Spots for Prospects or Rookies", v: `${r.prospectSpots}, so ${veteranLimit(r)} veterans at most` });
  if (r.minorsFree) out.push({ k: "Players in a Minors Spot", v: "Keep free" });
  if (r.minorsExempt) out.push({ k: "Minors Keepers", v: "No raise and no seasons limit" });
  if (x.desk.kind === "salary") {
    const pct = r.inflation?.length ? `${r.inflation.join("%, ")}% by seasons kept` : r.raisePct > 0 ? `${r.raisePct}%` : null;
    const flat = r.raiseFlat > 0 ? fmtMoney(r.raiseFlat, u) : null;
    out.push({ k: "Yearly Raise", v: pct && flat ? (r.raiseFlatMode === "at_least" ? `${pct}, at least ${flat}` : `${pct} plus ${flat}`) : pct ?? flat ?? "No raise" });
    const pctTier = r.escalator.tierUnit === "percent";
    for (const t of r.escalator.tiers) out.push({ k: `Top ${t.top} Finish`, v: `Adds ${pctTier ? `${t.add}%` : fmtMoney(t.add, u)}` });
    if (r.escalator.maxRaise != null) out.push({ k: "Most a Salary Can Rise", v: `${r.escalator.maxRaiseUnit === "percent" ? `${r.escalator.maxRaise}%` : fmtMoney(r.escalator.maxRaise, u)} in one season` });
  } else if (x.desk.kind === "pick") {
    if (c.model === "draft_round") {
      out.push({ k: "A Keeper Costs", v: c.escalation > 0 && c.firstKeep === "earlier" ? `${plural(c.escalation, "round")} earlier than he was drafted` : "The round he was drafted in" });
      out.push({ k: "Each Season He Stays", v: c.escalation > 0 ? `${plural(c.escalation, "round")} earlier` : "The same round" });
      out.push({ k: "Pickups Cost", v: c.undrafted.kind === "fixed" && c.undrafted.round != null ? `A round ${c.undrafted.round} pick` : "A last-round pick" });
      out.push({ k: "Past the First Round", v: FLOOR_LABELS[c.floor] });
    } else if (c.model === "flat_rounds") out.push({ k: "A Keeper Costs", v: "The team's first picks, one round a keeper" });
    else if (c.model === "forfeit_pick") out.push({ k: "A Keeper Costs", v: c.rounds.length ? `The ${c.rounds.map(ordinal).join(", then the ")} round pick` : "A named pick" });
    out.push({ k: "Two Keepers in One Round", v: c.collision === "later" ? "One moves a round later" : "One moves a round earlier" });
  } else out.push({ k: "Cost to Keep", v: "No cost" });
  if (r.years.maxConsecutive != null) out.push({ k: "Seasons in a Row", v: `Up to ${r.years.maxConsecutive}` });
  if (r.years.maxTotal != null) out.push({ k: "Seasons in All", v: `Up to ${r.years.maxTotal}` });
  if (r.caps.pitchers != null) out.push({ k: "Pitchers Kept", v: `Up to ${r.caps.pitchers}` });
  if (r.caps.hitters != null) out.push({ k: "Hitters Kept", v: `Up to ${r.caps.hitters}` });
  if (r.caps.minors != null) out.push({ k: "Minor Leaguers Kept", v: `Up to ${r.caps.minors}` });
  if (x.cap) out.push({ k: "Team Salary Cap", v: `${fmtMoney(x.cap.amount, u)}, over the cap: ${OVER_CAP_LABELS[x.cap.overCap].toLowerCase()}` });
  out.push({ k: "The Draft", v: x.auction ? `Auction, ${fmtMoney(x.auction.budget, u)} a team` : "Snake draft" });
  if (r.visibility === "hidden") out.push({ k: "Declarations", v: "Hidden until the deadline" });
  out.push({ k: "A Team That Misses the Deadline", v: LATE_LABELS[r.late] });
  return out;
}

const roomHeadOf = (x: KfoInput) => (x.cap ? "Cap Room" : "Auction Money");

// ── Players ──────────────────────────────────────────────────────────────────

function seatOf(w: TeamWork, playerId: string): { round: number; moved: boolean } | null {
  const seats = w.priced[0].s.seats;
  const slot = seats?.slots?.find((q) => q.playerId === playerId);
  return slot ? { round: slot.round, moved: !!seats?.movedIds?.includes(playerId) } : null;
}

/** One player's seasons as the page prints them; a kept player in a pick league costs the round he is really seated in next season. */
function playerSeasons(x: KfoInput, w: TeamWork, p: KfoPlayerInput): { seasons: KfoPlayerSeason[]; moved: string | null } {
  const u = x.desk.unit;
  const seat = x.desk.kind === "pick" && w.ids.has(p.playerId) ? seatOf(w, p.playerId) : null;
  let moved: string | null = null;
  const seasons = x.seasons.map((season, k): KfoPlayerSeason => {
    const s = p.o?.seasons[k];
    if (!s) return { season, label: "-", cost: null, roundValue: null, value: null, surplus: null, out: false };
    const c = s.cost;
    if (k === 0 && seat && (c.kind === "round" || c.kind === "slot")) {
      const plus = c.kind === "round" && !!c.plusNext;
      const amount = roundValueOf(x.desk.roundValues, seat.round, plus);
      if (seat.moved && c.kind === "round" && c.round != null && c.round !== seat.round) moved = `Moved ${seat.round < c.round ? "up" : "down"} from Rd ${c.round}`;
      return { season, label: `Rd ${seat.round}${plus ? " + next" : ""}`, cost: amount, roundValue: amount != null ? fmtValue(amount, u) : null, value: s.value, surplus: s.value != null && amount != null ? tenths(s.value - amount) : null, out: false };
    }
    const priced = x.desk.kind !== "values";
    return { season, label: c.label, cost: priced ? c.amount : null, roundValue: c.amountLabel, value: s.value, surplus: priced ? s.surplus : null, out: c.kind === "out" };
  });
  return { seasons, moved };
}

function playerRow(x: KfoInput, w: TeamWork, p: KfoPlayerInput): KfoPlayer {
  const { seasons, moved } = playerSeasons(x, w, p);
  const kept = w.ids.has(p.playerId);
  const o = p.o;
  const c0 = o?.seasons[0]?.cost;
  const u = x.desk.unit;
  return {
    playerId: p.playerId, franchiseId: w.t.franchiseId, name: p.name, positions: p.positions, age: p.age, mlbTeam: p.mlbTeam, minors: p.minors,
    ...(p.prospectMark != null ? { prospectMark: p.prospectMark } : {}), ...(p.minorsMark != null ? { minorsMark: p.minorsMark } : {}),
    kept, status: !kept ? "Thrown Back" : w.set === "locked" ? "Kept" : w.set === "declared" ? "Declared" : "Suggested",
    how: p.how, now: o?.now?.label ?? null, nowAmount: o?.now?.amount ?? null,
    earned: o?.thisSeason.dollars ?? null, finishRank: o?.thisSeason.rank ?? null,
    raiseLine: o?.raiseLine ?? null,
    cannotKeep: p.cost.kind === "not_keepable" ? p.cost.reason : c0?.kind === "out" ? c0.reason ?? "back to the draft" : null,
    seasons, moved,
    keepThrough: x.desk.kind === "values" ? null : o?.worthItThrough ?? null,
    total: sum(seasons.map((s) => s.value)),
    price: null, pick: null, pickTeam: null,
    backLine: kept ? null : x.desk.kind === "values" ? `Outside its ${x.rules.count}` : c0?.kind === "out" ? "Cannot be kept" : x.desk.kind === "salary" ? (finite(c0?.amount) ? `Would cost ${fmtMoney(c0!.amount!, u)} to keep` : null) : c0 ? `Would cost ${c0.label}` : null,
  };
}

// ── The draft pool ───────────────────────────────────────────────────────────

/** The coming snake draft's open picks, in order: a team's pick in a round is open unless a keeper sits in it. */
function openPicks(x: KfoInput, works: readonly TeamWork[]): (KfoOpenPick & { label: string; abbr: string })[] {
  const order = x.order.filter((id) => works.some((w) => w.t.franchiseId === id));
  const n = order.length;
  if (!n) return [];
  const byId = new Map(works.map((w) => [w.t.franchiseId, w] as const));
  const out: ReturnType<typeof openPicks> = [];
  for (let pickNo = 1; pickNo <= x.desk.rounds * n; pickNo++) {
    const round = Math.floor((pickNo - 1) / n) + 1;
    const w = byId.get(franchiseForPick(pickNo, order, null))!;
    const b = w.priced[0].book;
    // Keepers that cost a pick sit in their rounds; keepers that cost none fill the team's last rounds.
    const taken = x.desk.kind === "pick" ? b.rounds.includes(round) : round > x.desk.rounds - b.n;
    const slot = ((pickNo - 1) % n) + 1;
    if (!taken) out.push({ round, slot, franchiseId: w.t.franchiseId, label: pickLabel(round, slot), abbr: w.t.abbr });
  }
  return out;
}

type Money = ReturnType<typeof keeperAuctionMoney>;

function poolOf(x: KfoInput, works: readonly TeamWork[], players: KfoPlayer[], teams: KfoTeam[], money: Money | null, shape: KfoShape): KfoPool {
  const inf = money?.inf ?? null, moneyLeft = money?.moneyLeft ?? null;
  const u = x.desk.unit, n = x.seasons[0];
  const draftDay = x.dates.find((d) => d.key === "draftDate") ?? null;
  const back = players.filter((p) => !p.kept).sort((a, b) => (b.seasons[0]?.value ?? -Infinity) - (a.seasons[0]?.value ?? -Infinity) || a.name.localeCompare(b.name));
  if (x.auction) for (const p of back) p.price = inflatedPrice(p.seasons[0]?.value, inf?.rate, x.auction.minBid);
  const open = x.auction ? null : openPicks(x, works);
  if (open) back.forEach((p, i) => { const pk = open[i]; if (pk) { p.pick = pk.label; p.pickTeam = pk.abbr; } });
  const kind: KfoPool["kind"] = x.auction ? "bid" : x.desk.kind === "pick" ? "early" : "back";
  const b0 = (t: KfoTeam) => t.books[0];
  const bar = (t: KfoTeam) => (kind === "bid" ? b0(t).room ?? 0 : kind === "early" ? b0(t).earlyHeld ?? 0 : shape.values ? b0(t).thrownBack ?? 0 : players.filter((p) => p.franchiseId === t.franchiseId && !p.kept).length);
  const rows = teams.map((t) => ({ franchiseId: t.franchiseId, name: t.name, abbr: t.abbr, mine: t.mine, bar: bar(t), slot: t.slot ?? 999 }))
    .sort((a, c) => c.bar - a.bar || a.slot - c.slot || a.name.localeCompare(c.name)).map(({ slot: _slot, ...t }) => t);
  const picksOpen = teams.reduce((a, t) => a + (x.desk.kind === "pick" ? b0(t).picksLeft ?? 0 : b0(t).spots), 0);
  const line = x.auction
    ? (shape.values && inf?.inflation != null && finite(moneyLeft)
      ? `${usd0(moneyLeft, u)} of ${x.cap ? "cap room" : "auction money"} is left to chase ${usd0(money!.valueLeft, u)} of projected dollars, so prices should run ${Math.abs(Math.round(inf.inflation * 100))}% ${inf.inflation < 0 ? "under" : "over"} Proj $.`
      : finite(moneyLeft) ? `${usd0(moneyLeft, u)} is left for the ${plural(back.length, "player")} thrown back.` : `${plural(back.length, "player")} go back into the auction.`)
    : `${plural(back.length, "player")} go back into the pool and ${plural(picksOpen, "pick")} are left to take them.${shape.values ? " Projected Pick lines the pool up against the picks still open, best player first." : ""}`;
  return {
    kind, titleA: "Best Players Thrown Back", titleB: kind === "bid" ? "Who Can Bid" : kind === "early" ? "Early Picks Still Held" : "What Each Team Throws Back",
    barHead: kind === "bid" ? "Room, to Scale" : kind === "early" ? `Rounds 1 to ${shape.earlyRounds}, to Scale` : shape.values ? "Proj $ Thrown Back, to Scale" : "Players Thrown Back, to Scale",
    line: `${draftDay ? `${draftDay.label}, ${draftDay.day}` : `${n} ${x.auction ? "Auction" : "Draft"}`}. ${line}`,
    foot: `${x.auction ? `Max Bid is a team's room less ${fmtMoney(x.auction.minBid, u)} for each of its other open spots${x.desk.capLimits ? ", and no more than its cap room allows" : ""}.${shape.values ? " Projected Price is Proj $ times auction inflation." : ""}` : shape.values ? "Projected Pick reads round, then pick in the round, then the team on the clock." : ""} Free agents now on waivers are left out.`.trim(),
    playerIds: back.map((p) => p.playerId), teams: rows, barMax: Math.max(1, ...rows.map((r) => r.bar), ...(kind === "early" ? teams.map((t) => b0(t).earlyOf ?? 0) : [])),
    ...(open ? { openPicks: open.map(({ round, slot, franchiseId }) => ({ round, slot, franchiseId })) } : {}),
  };
}

// ── The page's tiles ─────────────────────────────────────────────────────────

/** The page's tiles, and the same figures as numbers for the synced phone page (KfoFacts). */
function tilesOf(x: KfoInput, works: readonly TeamWork[], teams: KfoTeam[], players: KfoPlayer[], lg: KeeperFrontOffice["league"], shape: KfoShape, money: Money | null): { tiles: FoTile[]; facts: KfoFacts } {
  const u = x.desk.unit, n = x.seasons[0], N = teams.length;
  const now = lg[0];
  const declaredTeams = x.teams.filter((t) => t.status === "declared").length;
  const locks = x.deadline.away ? ` · locks ${x.deadline.away === "today" ? "today" : `in ${x.deadline.away}`}` : "";
  const out: FoTile[] = [];
  if (x.locked) out.push({ key: "kept", value: String(now.n), label: "Players Kept", short: "Keepers", sub: `Keepers are locked for ${n}` });
  else if (shape.hidden) out.push({ key: "kept", value: `${declaredTeams} of ${N}`, label: "Teams Declared", short: "Teams Declared", sub: `Keepers stay hidden until ${x.deadline.day ?? "the deadline"}` });
  else out.push({ key: "kept", value: String(x.teams.reduce((a, t) => a + t.players.filter((p) => p.keeper).length, 0)), label: "Keepers Declared", short: "Keepers", sub: `${declaredTeams} of ${N} teams declared${locks}` });
  if (shape.cost === "salary") {
    const capTotal = sum(works.map((w) => w.t.caps[0]));
    out.push({ key: "cost", value: usd0(now.cost, u), label: `${n} Kept Salary`, short: `${n} Kept Salary`, sub: capTotal != null ? `Of ${usd0(capTotal, u)} in cap` : money ? `Of ${usd0(money.budgetTotal, u)} in auction budgets` : null });
  }
  if (shape.cost === "pick") {
    const used = teams.reduce((a, t) => a + ((t.books[0].earlyOf ?? 0) - (t.books[0].earlyHeld ?? 0)), 0), of = teams.reduce((a, t) => a + (t.books[0].earlyOf ?? 0), 0);
    out.push({ key: "early", value: String(used), label: `Picks Used in Rounds 1 to ${shape.earlyRounds}`, short: `Picks Used, Rounds 1 to ${shape.earlyRounds}`, sub: `Of ${of}${now.cost != null ? ` · Round Value ${usd0(now.cost, u)}` : ""}` });
  }
  // No team has saved yet: every figure is a suggestion, and the tile says so.
  const noneSaved = !x.locked && N > 0 && works.every((w) => w.set === "suggested");
  if (shape.values) {
    const perTeam = finite(now.value) && N ? usd0(now.value / N, u) : null;
    out.push({
      key: "value", value: usd0(now.value, u), label: noneSaved ? "Proj $ Suggested" : "Proj $ Kept", short: noneSaved ? "Proj $ Suggested" : "Proj $ Kept",
      sub: shape.cost === "none" ? (perTeam ? (noneSaved ? `${perTeam} a team if every team saves its ${shape.count}` : `${perTeam} a team`) : null)
        : now.net != null ? `${signed0(now.net, u)} over ${shape.cost === "salary" ? "their salary" : "their Round Value"}` : null,
    });
  }
  if (money) out.push({ key: "money", value: usd0(money.moneyLeft, u), label: "Money Left for the Auction", short: "Auction Money Left", sub: N ? `Average ${usd0(money.moneyLeft / N, u)} a team` : null });
  const back = players.filter((p) => !p.kept);
  const backValue = sum(back.map((p) => (finite(p.seasons[0]?.value) ? Math.max(0, p.seasons[0].value!) : null)));
  out.push({ key: "back", value: String(back.length), label: "Players Thrown Back", short: "Thrown Back", sub: shape.values && backValue != null ? `${usd0(backValue, u)} of Proj $ goes back to the ${x.auction ? "auction" : "draft"}` : `Back to the ${x.auction ? "auction" : "draft"}` });
  // The best player thrown back (a draft, not an auction, where the inflation tile stands instead).
  const best = shape.values && !money ? [...back].sort((a, b) => (b.seasons[0]?.value ?? -Infinity) - (a.seasons[0]?.value ?? -Infinity))[0] : undefined;
  if (money && shape.values) out.push({ key: "inflation", value: money.inf.label, label: "Auction Inflation", short: "Auction Inflation", sub: money.inf.example ?? "There is no projection to price it yet" });
  else if (best && finite(best.seasons[0]?.value)) {
    const by = teams.find((t) => t.franchiseId === best.franchiseId)?.abbr;
    out.push({ key: "bestBack", value: fmtValue(best.seasons[0].value, u), label: "Best Player Thrown Back", short: best.name, sub: `${best.name}${by ? `, by ${by}` : ""}` });
  }
  const later = shape.cost === "none" && shape.values && lg[1] && finite(lg[1].value) && finite(now.value) ? lg[1] : null;
  if (later) out.push({ key: "later", value: usd0(later.value, u), label: `Their Proj $ in ${later.season}`, short: `Kept $ in ${later.season}`, sub: `${signed0(later.value! - now.value!, u)} from ${n}` });
  const facts: KfoFacts = {
    declaredTeams, teams: N,
    keptValue: shape.values && finite(now.value) ? now.value : null,
    perTeam: shape.values && finite(now.value) && N ? now.value / N : null,
    backValue: shape.values ? backValue : null,
    bestBack: best && finite(best.seasons[0]?.value) ? { playerId: best.playerId, name: best.name, value: best.seasons[0].value!, team: teams.find((t) => t.franchiseId === best.franchiseId)?.name ?? null } : null,
    later: later ? { season: later.season, value: later.value!, change: later.value! - now.value! } : null,
  };
  return { tiles: out, facts };
}

/** The tiles and their figures as the page carries them. */
const pageTiles = (t: { tiles: FoTile[]; facts: KfoFacts }): Pick<KeeperFrontOffice, "tiles" | "facts"> => ({ tiles: t.tiles, facts: t.facts });

// ── One team's Team View ─────────────────────────────────────────────────────

interface LineDef {
  key: string; label: string;
  get: (b: KfoBook) => number | null;
  fmt: (n: number) => string;
  /** How a change prints, and whether a rise is good for the team. */
  count?: boolean; lessIsGood?: boolean;
  rank?: keyof KfoBook["rank"]; word?: string;
  note?: (b: KfoBook) => string;
  text?: (b: KfoBook) => string;
  tot?: boolean; b?: boolean; signedTone?: boolean;
}

function lineDefs(x: KfoInput, shape: KfoShape): LineDef[] {
  const u = x.desk.unit;
  const out: LineDef[] = [{ key: "n", label: "Keepers", get: (b) => b.n, fmt: String, count: true, note: (b) => (b.out ? `${b.out} cannot be kept` : `of ${shape.count}`) }];
  if (shape.cost === "salary") {
    out.push({ key: "cost", label: "Kept Salary", get: (b) => b.cost, fmt: (n) => usd0(n, u), lessIsGood: true, rank: "cost", word: "highest" });
    out.push({ key: "room", label: x.auction ? (x.cap ? "Cap Room for the Auction" : "Money for the Auction") : "Cap Room", get: (b) => b.room, fmt: (n) => usd0(n, u), rank: "room", word: "most", b: true });
  }
  if (shape.cost === "pick") {
    out.push({ key: "rounds", label: "Rounds Used", get: () => null, fmt: String, text: (b) => b.rounds.join(", ") || "-" });
    if (x.desk.roundValues) out.push({ key: "cost", label: "Round Value Used", get: (b) => b.cost, fmt: (n) => usd0(n, u), lessIsGood: true, rank: "cost", word: "highest" });
    out.push({ key: "first", label: "First Pick Still Held", get: (b) => b.first, fmt: (n) => `Rd ${n}`, count: true, lessIsGood: true });
    out.push({ key: "picksLeft", label: "Picks Left", get: (b) => b.picksLeft, fmt: String, count: true });
  } else {
    out.push({ key: "spots", label: "Roster Spots to Fill", get: (b) => b.spots, fmt: String, count: true });
    if (shape.cost === "salary") out.push({ key: "perSpot", label: "Dollars per Open Spot", get: (b) => b.perSpot, fmt: (n) => fmtMoney(tenths(n), u), rank: "perSpot", word: "most" });
  }
  if (shape.values) {
    out.push({ key: "value", label: "Proj $ Kept", get: (b) => b.value, fmt: (n) => usd0(n, u), rank: "value", word: "most", b: true });
    if (shape.cost !== "none") {
      out.push({ key: "net", label: "Surplus", get: (b) => b.net, fmt: (n) => signed0(n, u), rank: "net", word: "best", tot: true, signedTone: true });
      out.push({ key: "worth", label: "Keepers Worth Their Cost", get: (b) => b.worth, fmt: String, count: true, note: (b) => `of ${b.n}` });
    } else out.push({ key: "thrownBack", label: "Proj $ Thrown Back", get: (b) => b.thrownBack, fmt: (n) => usd0(n, u), lessIsGood: true });
  }
  return out;
}

function statementOf(x: KfoInput, shape: KfoShape, books: KfoBook[], before: KfoBook[] | null): KfoLine[] {
  const u = x.desk.unit;
  return lineDefs(x, shape).map((d): KfoLine => ({
    key: d.key, label: d.label, ...(d.tot ? { tot: true } : {}), ...(d.b ? { b: true } : {}),
    cells: books.map((b, k) => {
      if (d.text) return { main: d.text(b), sub: "", tone: null, mainTone: null };
      const v = d.get(b);
      if (v == null) return { main: "-", sub: "", tone: null, mainTone: null };
      const was = before ? d.get(before[k]) : null;
      const delta = was != null ? tenths(v - was) : 0;
      const mainTone = d.signedTone ? (v > 0.049 ? "up" : v < -0.049 ? "down" : null) : null;
      if (before && delta !== 0) return { main: d.fmt(v), sub: `${d.count ? changeN(delta) : change$(delta, u)} what if`, tone: (delta > 0) === !d.lessIsGood ? "up" : "down", mainTone };
      const rank = d.rank ? b.rank[d.rank] : null;
      return { main: d.fmt(v), sub: rank != null ? foRankLine(rank, d.word ?? "") : d.note ? d.note(b) : "", tone: null, mainTone };
    }),
  }));
}

type BookFigures = Omit<KfoBook, "rank">;
interface StripDef { key: string; label: string; get: (b: BookFigures) => number | null; fmt: (n: number) => string; word: string }
function stripDefs(x: KfoInput, shape: KfoShape): StripDef[] {
  const u = x.desk.unit;
  const value: StripDef = { key: "value", label: "Proj $ Kept", get: (b) => b.value, fmt: (n) => usd0(n, u), word: "most" };
  const net: StripDef = { key: "net", label: "Surplus", get: (b) => b.net, fmt: (n) => signed0(n, u), word: "best" };
  const v = shape.values ? [value] : [];
  if (shape.cost === "salary") return [{ key: "room", label: roomHeadOf(x), get: (b) => b.room, fmt: (n) => usd0(n, u), word: "most" }, ...v, ...(shape.values ? [net] : []), { key: "perSpot", label: "Dollars per Open Spot", get: (b) => b.perSpot, fmt: (n) => fmtMoney(tenths(n), u), word: "most" }];
  if (shape.cost === "pick") return [...v, ...(shape.values ? [net, { key: "cost", label: "Round Value Used", get: (b: BookFigures) => b.cost, fmt: (n: number) => usd0(n, u), word: "highest" }] : []), { key: "earlyHeld", label: `Rounds 1 to ${shape.earlyRounds} Still Held`, get: (b) => b.earlyHeld, fmt: String, word: "most" }];
  return [...v, { key: "n", label: "Keepers", get: (b) => b.n, fmt: String, word: "most" }];
}

function viewOf(x: KfoInput, shape: KfoShape, works: readonly TeamWork[], w: TeamWork, base: TeamWork | null, team: KfoTeam): KfoTeamView {
  const u = x.desk.unit, t = w.t;
  const books = team.books;
  const before = base ? booksOf(works.map((o) => (o.i === base.i ? base : o)), base) : null;
  // The page sends every team's place once (stripValues), so its strips keep the team's own dot; a what-if's keep them all.
  const strips = x.seasons.map((_, k) => stripDefs(x, shape).flatMap((d) => {
    const s = foStrip({ key: d.key, label: d.label, word: d.word, fmt: d.fmt, teams: works.map((o) => ({ abbr: o.t.abbr, value: d.get(o.i === w.i ? books[k] : o.priced[k].book) })), me: w.i, was: before ? d.get(before[k]) : null });
    return s ? [base ? s : { ...s, dots: s.dots.filter((dot) => dot.mark !== "team") }] : [];
  }));
  // The roster, the most surplus first (the most value where keeping is free).
  const last = x.seasons.length - 1;
  const rows = t.players.map((p) => ({ p, on: w.ids.has(p.playerId), ...playerSeasons(x, w, p) }));
  rows.sort((a, b) => bestKeepCompare({ surplus: shape.cost === "none" ? null : a.seasons[0]?.surplus ?? null, value: a.seasons[0]?.value ?? null, name: a.p.name }, { surplus: shape.cost === "none" ? null : b.seasons[0]?.surplus ?? null, value: b.seasons[0]?.value ?? null, name: b.p.name }));
  const roster: KfoRosterRow[] = rows.map(({ p, on, seasons }) => {
    const cannot = p.cost.kind === "not_keepable" ? p.cost.reason : seasons[0]?.out ? p.o?.seasons[0]?.cost.reason ?? "back to the draft" : null;
    const blocks: KfoBlock[] = seasons.map((s, k) => ({
      label: s.out ? "Out" : s.label, sub: shape.values && s.value != null ? `Projected ${fmtValue(s.value, u)}` : null,
      kind: s.out ? "out" : on ? "kept" : shape.cost === "none" ? "plain" : "open",
      st: !on || k === 0 || !!seasons[k - 1]?.out, en: !on || k === last || !!seasons[k + 1]?.out,
    }));
    return { playerId: p.playerId, on, cannotKeep: cannot, line: shape.cost === "salary" ? p.o?.raiseLine ?? p.how : p.how, spot: minorsSpotWords(p.minors, shape.minorsFree), blocks, cost: shape.cost === "none" ? null : seasons[0]?.out ? "None" : seasons[0]?.label ?? null, value: seasons[0]?.value ?? null, surplus: shape.cost === "none" ? null : seasons[0]?.surplus ?? null };
  });
  const onFile = x.locked ? t.players.map((p) => p.playerId) : t.masked ? [] : t.players.filter((p) => p.keeper).map((p) => p.playerId);
  const baseIds = base ? base.ids : w.ids;
  const changes = base ? t.players.filter((p) => baseIds.has(p.playerId) !== w.ids.has(p.playerId)).length : 0;
  const count = keeperDeskCount({ count: shape.count, minorsFree: shape.minorsFree, prospectSpots: shape.prospectSpots, veteranLimit: shape.veteranLimit }, t.players, w.ids);
  const over = keeperDeskOverLine({ count: shape.count, veteranLimit: shape.veteranLimit, minorsFree: shape.minorsFree }, count);
  const below = shape.min > 0 && count.counted < shape.min ? `The league asks for at least ${shape.min === 1 ? "1 keeper" : `${shape.min} keepers`}.` : null;
  const problem = x.locked ? null : w.priced[0].s.problem ?? below;
  const mine = x.viewer.franchiseId != null && t.franchiseId === x.viewer.franchiseId;
  const canSave = !x.locked && shape.count > 0 && (x.viewer.commissioner || (mine && x.deadline.open));
  const saveNote = canSave ? null
    : x.locked ? `Keepers are locked for ${x.seasons[0]}: the keeper cut has run.`
    : !mine && !x.viewer.commissioner ? `Only ${t.name}'s manager or the commissioner saves these keepers. Ticking a player here is a what-if.`
    : !x.deadline.iso ? "Keepers open for next season after the rollover. Only the commissioner can change keepers now."
    : `The keeper deadline has passed${x.deadline.day ? ` (${x.deadline.day})` : ""}. Only the commissioner can change keepers now.`;
  // Nothing saved yet: the set ticked first is a suggestion and every word says so. A team whose list is
  // hidden from the reader shows its suggestion too, but whether it saved is not the reader's to know.
  const unsaved = !x.locked && w.set === "suggested";
  const open = unsaved && !t.masked;
  const minorsLine = shape.minorsFree && w.ids.size > count.counted ? `, ${w.ids.size - count.counted} in the Minors free` : "";
  const baseLabel = x.locked ? "Keepers locked" : w.set === "declared" ? "Declared keepers" : t.masked ? "Suggested Keepers, declarations hidden" : "Suggested, Not Saved";
  const saved = keeperDeskCount({ count: shape.count, minorsFree: shape.minorsFree, prospectSpots: shape.prospectSpots, veteranLimit: shape.veteranLimit }, t.players, new Set(onFile)).counted;
  return {
    franchiseId: t.franchiseId, keepIds: t.players.filter((p) => w.ids.has(p.playerId)).map((p) => p.playerId),
    onFileIds: onFile, suggestedIds: w.suggested.ids, suggestLine: w.suggested.line,
    statusLine: [x.locked ? "Locked" : t.status ? KEEPER_STATUS_LABEL[t.status] : null, `Keep up to ${shape.count}`, x.locked ? null : x.deadline.day ? `${x.deadline.open ? "Locks" : "Locked"} ${x.deadline.day}` : null].filter(Boolean).join(" · "),
    countLine: open ? `0 of ${shape.count} saved, ${count.counted} ${changes ? "picked" : "suggested"}${minorsLine}` : `${count.counted} of ${shape.count} kept${minorsLine}`,
    changeLine: x.locked ? baseLabel : over ?? (problem ? "This set cannot be saved" : changes ? "Unsaved changes" : baseLabel),
    changeTone: x.locked ? "muted" : over || problem ? "bad" : changes ? "good" : open ? "warn" : "muted",
    changes, problem, canSave, saveNote, pickerLine: team.pickerLine,
    unsaved, notice: open && canSave ? noticeOf(x, t, w, changes) : null,
    savedChip: x.locked || t.masked || shape.count <= 0 ? null : { text: `${saved} of ${shape.count} Saved`, tone: unsaved ? "amber" : "green" },
    statementHead: open && !changes && w.ids.size > 0 ? `If the ${w.ids.size} Suggested ${w.ids.size === 1 ? "Is" : "Are"} Saved` : "If Today's Keepers Stay",
    statement: statementOf(x, shape, books, before), strips, roster,
    foot: pickFootOf(x, shape, unsaved),
  };
}

/** Where the suggestion comes from: Frank's own (suggestKeepers), or a synced league's keeper order (KfoInput.suggested). */
const suggestionWord = (x: KfoInput, t: KfoTeamInput, n: number) => (x.suggested?.[t.franchiseId] ? (n === 1 ? "the Suggested Keeper" : "the Suggested Keepers") : "the suggestion");

/**
 * The notice over Pick Your Keepers while a team has nothing saved: what the ticks are, the deadline, and what the
 * league's missed-deadline rule does to a team that saves nothing (settings.keepers.late), never a fixed rule.
 */
function noticeOf(x: KfoInput, t: KfoTeamInput, w: TeamWork, changes: number): NonNullable<KfoTeamView["notice"]> {
  const n = w.ids.size;
  const by = x.deadline.open && x.deadline.day ? ` by ${x.deadline.day}` : "";
  const late = ` A team with nothing saved ${LATE_TEAM_WORDS[x.rules.late]}.`;
  const say = (whose: string) => {
    if (changes) return n === 0 ? `No keepers are picked${whose}. Saving now keeps nobody.` : `Your ${plural(n, "pick")}${whose} ${n === 1 ? "is" : "are"} not saved yet. Save ${n === 1 ? "it" : "them"}${by}.`;
    if (n === 0) return `Nothing is suggested${whose}. Pick your keepers and save them${by}.`;
    const what = suggestionWord(x, t, n);
    const own = `or pick your own${by ? `,${by}` : ""}`;
    return n === 1 ? `This one is ${what}${whose}. Save him, ${own}.` : `These ${n} are ${what}${whose}. Save them, ${own}.`;
  };
  return { title: "Nothing Saved Yet", body: `${say(` for ${t.name}`)}${late}`, short: `${say("")}${late}` };
}

/** The words under Pick Your Keepers: what the green and the navy mean, what Cost to Keep is, and what Frank $ is. */
function pickFootOf(x: KfoInput, shape: KfoShape, unsaved: boolean): string {
  const legend = x.locked ? ""
    : unsaved ? `A green row with a dashed outline is ${x.suggested ? "a Suggested Keeper" : "the suggestion"}, not saved yet. A navy cost is a keeper saved on file. `
    : "A green row with a dashed outline is a pick not saved yet. A navy cost is a keeper saved on file. ";
  const cost = shape.cost === "salary" ? `Cost to Keep is his keeper salary each season if he is kept every season until then, with each season's raise. A finish raise repeats where he finished in ${x.baseSeason}.`
    : shape.cost === "pick" ? "Cost to Keep is the round he costs each season if he is kept every season until then. Out means he cannot be kept that season."
    : "Cost to Keep is what keeping him costs in each season under this league's rules (Free while the league is on No Cost).";
  const values = shape.values ? ` Proj $ is the projected value for ${x.seasons[0]}, ${frankWords(x)}.` : "";
  return `${legend}${cost}${values}`;
}

/** The Save button's words for a set of `n` keepers: "Save These 3 Keepers". */
export const saveKeepersLabel = (n: number) => (n === 0 ? "Save No Keepers" : n === 1 ? "Save This Keeper" : `Save These ${n} Keepers`);

/**
 * How a player's row of Pick Your Keepers draws: navy "kept" only for a keeper saved on file; a green
 * dashed "suggested" for a suggestion ticked on a team with nothing saved; a green dashed "picked" for any other tick not
 * saved yet; "open" when not ticked. An answer from before `unsaved` was sent draws every tick as kept, as it did.
 */
export type KeepLook = "kept" | "suggested" | "picked" | "open";
export function keepLook(view: Pick<KfoTeamView, "onFileIds" | "suggestedIds" | "unsaved">, playerId: string, ticked: boolean): KeepLook {
  if (!ticked) return "open";
  if (view.unsaved == null || view.onFileIds.includes(playerId)) return "kept";
  return view.unsaved && view.suggestedIds.includes(playerId) ? "suggested" : "picked";
}

// ── The page ─────────────────────────────────────────────────────────────────

function teamOf(x: KfoInput, shape: KfoShape, works: readonly TeamWork[], w: TeamWork, tried: boolean): KfoTeam {
  const t = w.t;
  const books = booksOf(works, w);
  const paid = shape.paid ? sum(t.players.map((p) => p.o?.now?.amount)) : null;
  const earned = shape.earned ? sum(t.players.map((p) => p.o?.thisSeason.dollars)) : null;
  const who = (p: KfoPlayerInput | undefined): KfoWho | null => (p ? { playerId: p.playerId, name: p.name, value: p.o?.seasons[0]?.value ?? null } : null);
  const v0 = (p: KfoPlayerInput) => p.o?.seasons[0]?.value ?? -Infinity;
  const inSet = t.players.filter((p) => w.ids.has(p.playerId)).sort((a, b) => v0(b) - v0(a) || a.name.localeCompare(b.name));
  const outSet = t.players.filter((p) => !w.ids.has(p.playerId)).sort((a, b) => v0(b) - v0(a) || a.name.localeCompare(b.name));
  const status = t.status ? KEEPER_STATUS_LABEL[t.status] : null;
  const slot = x.seatOrder ? -1 : x.order.indexOf(t.franchiseId);
  const n = books[0]?.n ?? 0;
  return {
    franchiseId: t.franchiseId, name: t.name, abbr: t.abbr, manager: t.manager, mine: t.franchiseId === x.viewer.franchiseId,
    slot: slot >= 0 ? slot + 1 : null, status: t.status, set: w.set,
    // The Keeping cell says Not Saved where it used to be a tag here.
    setLine: x.locked ? "Locked" : [status, t.masked ? "Hidden Until the Deadline" : null].filter(Boolean).join(" · "),
    pickerLine: `${n} ${tried || w.set !== "suggested" ? "kept" : "likely"}`,
    unsaved: !x.locked && w.set === "suggested",
    keeping: x.locked || w.set !== "suggested" ? { main: `${n} of ${shape.count}`, sub: null, warn: false }
      : t.masked && t.status && t.status !== "not_started" ? { main: "Saved", sub: "Hidden until the deadline", warn: false }
      : { main: "Not Saved", sub: `${n} suggested`, warn: true },
    keepIds: t.players.filter((p) => w.ids.has(p.playerId)).map((p) => p.playerId),
    paid, earned, perDollar: finite(paid) && paid > 0 && finite(earned) ? Math.round((earned / paid) * 100) / 100 : null,
    books,
    best: who(inSet[0]), last: who(inSet[inSet.length - 1]), back: who(outSet[0]),
  };
}

function copyOf(x: KfoInput, shape: KfoShape, teams: readonly KfoTeam[]): KeeperFrontOffice["copy"] {
  const n = x.seasons[0], b = x.baseSeason, N = x.teams.length;
  const hiddenNote = shape.hidden ? " Other teams' declarations stay hidden until the deadline, so their rows show Suggested Keepers." : "";
  // Suggested Keepers are drawn grey until a team saves; the note says which rows are which.
  const unsaved = teams.filter((t) => t.unsaved).length;
  const src = x.suggested ? "the" : "the";
  const whose = x.locked ? `The keeper cut for ${n} has run, so every player on a roster is kept.`
    : !shape.values ? `Teams that have declared show their declared keepers; the rest show none until they declare.${shape.hidden ? " Other teams' declarations stay hidden until the deadline." : ""}`
    : unsaved === 0 ? `Every team has saved its keepers.${hiddenNote}`
    : unsaved === N && !shape.hidden ? `No team has saved keepers yet, so every row shows ${src} Suggested Keepers in grey. A row turns black when its team saves.`
    : `Teams that have saved show their keepers; the rest show ${src} Suggested Keepers in grey until they save.${hiddenNote}`;
  return {
    leagueNote: shape.cost === "salary" ? `Who every team is keeping and what it costs in ${n}. ${whose} Click a team to open its roster.`
      : shape.cost === "pick" ? `Who every team is keeping and the draft picks it gives up. ${whose} Click a team to open its roster.`
      : `Who every team is keeping. Keepers are free here, so the only limit is the count of ${shape.count}. ${whose} Click a team to open its roster.`,
    leagueFoot: [
      shape.values && unsaved > 0 ? (x.suggested ? "Grey figures are the Suggested Keepers of a team that has not saved." : "Grey figures are the suggestion for a team that has not saved.") : "",
      shape.paid && shape.earned ? `Paid and Earned are the ${b} roster's salaries and what those players earned in this league's scoring.` : shape.earned ? `Earned is what the ${b} roster earned in this league's scoring.` : "",
      shape.cost === "salary" && shape.values ? "Surplus is Proj $ less the keeper salary." : shape.cost === "pick" && shape.values ? `Round Value is the average Proj $ of the players a round takes in a ${N}-team draft. Surplus is Proj $ less the Round Value of the picks used.` : "",
      shape.cost === "salary" && x.cap ? `${roomHeadOf(x)} is ${x.auction ? "the auction budget" : "the cap"} less Kept Salary.` : "",
      shape.cost === "salary" ? `Salary if Kept Again adds each season's raise${shape.values ? "; under it, Proj $ for the same players" : ""}.` : "",
      shape.cost === "pick" ? `Two keepers from one round move one to the next ${x.rules.cost.collision === "later" ? "later" : "earlier"} open round.` : "",
      shape.cost === "none" && shape.values ? `Last Keeper In is the least valuable player inside the ${shape.count}. Best Thrown Back is the most valuable player left out.` : "",
    ].filter(Boolean).join(" "),
    playersNote: shape.cost === "none" ? (shape.values ? "Every player on a roster, by projected dollars for the next four seasons." : "Every player on a roster.") : `Every player on a roster, priced for each season he could be kept.${shape.values ? " Surplus is Proj $ less what he costs to keep." : ""}`,
    costHead: shape.cost === "salary" ? "Keeper Salary" : shape.cost === "pick" ? "Keeper Round" : "Cost",
    keptHead: shape.cost === "salary" ? "Kept Salary" : shape.cost === "pick" ? "Round Value Used" : "Kept",
    roomHead: roomHeadOf(x),
    barsTitle: !shape.values ? "Keepers by Team" : shape.cost === "salary" ? "Kept Salary and Surplus by Team, to Scale" : shape.cost === "pick" ? "Round Value Used and Surplus by Team, to Scale" : "Proj $ Kept by Team, to Scale",
    mapTitle: shape.cost === "none" ? `${b} Earned Against ${n} Proj $` : "Cost vs Value Map",
    mapX: shape.cost === "salary" ? `${n} Keeper Salary` : shape.cost === "pick" ? `Round Value of His ${n} Keeper Round` : `${b} Dollars Earned`,
    mapY: `${n} Proj $`,
    mapNote: shape.cost === "none" ? "On the line he is projected for what he earned last season. Filled dots are kept." : "Above the line he is worth more than he costs; below it he costs more than he is worth. Filled dots are kept.",
    runNote: shape.cost === "none" ? "Each column is the Proj $ of today's keepers in that season." : "Each column is one season: the navy is what today's keepers cost if they are kept again, the green line is their Proj $. Under it, the surplus.",
    values: `Proj $ is the projected value for each season, ${frankWords(x)}.`,
  };
}

function boardOf(x: KfoInput, teams: KfoTeam[]): KfoBoard | null {
  if (x.desk.kind !== "pick") return null;
  const rows = [...teams].sort((a, b) => (a.slot ?? 999) - (b.slot ?? 999)).map((t) => {
    const b = t.books[0];
    return { franchiseId: t.franchiseId, name: t.name, abbr: t.abbr, mine: t.mine, used: Array.from({ length: x.desk.rounds }, (_, i) => b.rounds.includes(i + 1)), count: b.n, value: b.cost };
  });
  return { season: x.seasons[0], rounds: x.desk.rounds, rows };
}

function leagueOf(x: KfoInput, shape: KfoShape, teams: KfoTeam[]): KeeperFrontOffice["league"] {
  return x.seasons.map((season, k) => {
    const bs = teams.map((t) => t.books[k]);
    return {
      season, n: bs.reduce((a, b) => a + b.n, 0), of: teams.length * shape.count,
      saved: teams.reduce((a, t) => a + (t.unsaved ? 0 : t.books[k].n), 0),
      cost: sum(bs.map((b) => b.cost)), value: sum(bs.map((b) => b.value)), net: sum(bs.map((b) => b.net)), room: sum(bs.map((b) => b.room)), spots: bs.reduce((a, b) => a + b.spots, 0),
      paid: k === 0 ? sum(teams.map((t) => t.paid)) : null, earned: k === 0 ? sum(teams.map((t) => t.earned)) : null,
    };
  });
}

/**
 * The money the auction will have and the inflation it makes, from the keepers teams have declared (or the cut has
 * locked) and nothing else. A team showing Suggested
 * Keepers has kept nobody yet, so all its money and every player it holds go into the auction: with no keeper declared
 * the inflation is 0%. The rest of the page still lays out the suggestions; only the auction's money ignores them.
 */
export function auctionMoneyOf(x: KfoInput, shape: KfoShape, works: readonly TeamWork[], teams: readonly KfoTeam[]): Money {
  const counted = works.flatMap((w, i) => (w.set === "suggested" ? [] : [{ w, book: teams[i].books[0] }]));
  return keeperAuctionMoney({
    budget: x.auction!.budget, teams: teams.length, spots: x.desk.rounds,
    salary: shape.cost === "salary" ? sum(counted.map((c) => c.book.cost)) ?? 0 : 0,
    pool: x.pool, keptIds: new Set(counted.flatMap((c) => Array.from(c.w.ids))), kept: counted.reduce((a, c) => a + c.book.n, 0),
  }, x.desk.unit);
}

/** The keeper Front Office: every team's keepers and books, every player, the draft pool, and each team's Team View. */
export function keeperFrontOffice(x: KfoInput): KeeperFrontOffice {
  const shape = shapeOf(x);
  const u = x.desk.unit;
  const works = x.teams.map((t, i) => workTeam(x, t, i));
  const teams = works.map((w) => teamOf(x, shape, works, w, false));
  const players = works.flatMap((w) => w.t.players.map((p) => playerRow(x, w, p)));
  const league = leagueOf(x, shape, teams);
  const money = x.auction ? auctionMoneyOf(x, shape, works, teams) : null;
  const pool = poolOf(x, works, players, teams, money, shape);
  const views: Record<string, KfoTeamView> = {};
  works.forEach((w, i) => { views[w.t.franchiseId] = viewOf(x, shape, works, w, null, teams[i]); });
  return {
    kind: "keeper", season: x.seasons[0], baseSeason: x.baseSeason, seasons: x.seasons, unit: u, shape, ...(x.valueBasis ? { valueBasis: x.valueBasis } : {}),
    myFranchiseId: x.viewer.franchiseId, isCommissioner: x.viewer.commissioner,
    dates: x.dates, deadline: { day: x.deadline.day, away: x.deadline.away, open: x.deadline.open && !x.locked },
    ...pageTiles(tilesOf(x, works, teams, players, league, shape, money)),
    teams, league, players, pool, board: boardOf(x, teams), picks: x.picks, views,
    stripValues: Object.fromEntries(stripDefs(x, shape).map((d) => [d.key, x.seasons.map((_, k) => works.map((w) => d.get(w.priced[k].book)))])),
    rules: keeperRulesList(x), draftWord: x.auction ? "Auction" : "Draft",
    copy: copyOf(x, shape, teams), metrics: x.metrics,
  };
}

/** One team with `keepIds` ticked: its row and its Team View as they would stand, ranked among the other teams' own sets. Nothing is saved. */
export function keeperWhatIf(x: KfoInput, franchiseId: string, keepIds: readonly string[]): KeeperWhatIf | { problem: string } {
  const i = x.teams.findIndex((t) => t.franchiseId === franchiseId);
  if (i < 0) return { problem: "That team is not in this league." };
  const shape = shapeOf(x);
  const base = x.teams.map((t, k) => workTeam(x, t, k));
  const tried = workTeam(x, x.teams[i], i, x.locked ? null : keepIds);
  const works = base.map((w) => (w.i === i ? tried : w));
  const team = teamOf(x, shape, works, tried, true);
  return { team, view: viewOf(x, shape, works, tried, base[i], team) };
}
