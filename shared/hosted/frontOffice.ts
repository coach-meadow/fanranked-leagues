/**
 * The Front Office's sums. Pure: no I/O. It takes a contract league's books as plain data
 * (FoBooks, which server/hosted/frontOffice.ts loads in one pass) and returns the page (frontOfficePage) or one team with
 * a what-if applied (frontOfficeWhatIf). The shapes are frontOfficeTypes.ts.
 *
 * Built on the owners, never beside them: each season's sheet is the cap engine's (capWhatIf.multiYearSheets over
 * contracts.buildCapSheet), a contract's hits are bookLines', a cut's dead money is deadMoneySchedule's (through
 * applyScenario, the rule a real cut runs), slots are contractMode.contractSlots', and the most a team can bid is the
 * auction's reserve rule (auction.topBidInCapRoom, the one the blind daily auction checks a bid against).
 *
 * What is new here: Frank's dollars under contract and value less salary by season, the deals ending each season, the
 * salary-weighted age and the share of salary on players 30 and over, each team's place among the league's teams, a
 * contract's value and cost over the deal, open roster spots and the top bid, the free-agent market's price index and a
 * free agent's projected price, and the what-if (cuts and auction targets) with what each season changed.
 *
 * Rules v2: a deal that ran out can no longer be extended, so no contract carries an extension price and
 * a what-if that asks for one is refused. A salary can rise at each rollover, so every later season on the books is
 * today's salary carried forward (SALARY_CARRIED_NOTE), never a forecast of raises.
 */
import { deadAndRetained, multiYearSheets, bookLines, bookSeasonOf, bookSeasons, leagueTotals, applyScenario, CAP_BOOK_SEASONS } from "./capWhatIf";
import { deadMoneySchedule, cutsFree, minorsRookieDeal, onTaxi, retainedShares, activeIn, byCapRoom, type ContractTerms, type LedgerEntry, type HostedCapSettings, type CapSheet } from "./contracts";
import { contractSlots, slotLabel, contractYearsLeft, contractYearsText, contractTermLine, contractFinalSeason, resolveContracts, setYearsProblem, yearsUnset, keptDealLabel, CONTRACT_TYPE_LABELS, SALARY_CARRIED_NOTE } from "./contractMode";
import { keptModel } from "./keeperSalaryCap";
import { heldForDecision, CONTRACT_PHASE_LABELS } from "./contractOffseason";
import { CONTRACT_VALUE_HEAD, contractValueNote, type FrankBasis } from "./keeperOutlook";
import { topBidInCapRoom } from "./auction";
import { reserveRosterOf, rowsHeldAgainstLimit } from "./rosterSlots";
import { fmtIsoDay } from "./etTime";
import { fmtMoney, fmtValue, cents } from "./money";
import type {
  FoRanks, FoChange, FoSeason, FoCell, FoContract, FoCharge, FoSlot, FoPaidEarned, FoTeam, FoFreeAgent, FoMarket, FoLeagueLast, FoCopy,
  FrontOfficePage, FoScenario, FoWhatIf,
} from "./frontOfficeTypes";
import { finite } from "./jsonRead";

// ── What the sums are built from ─────────────────────────────────────────────

/** A player's line: his name, positions (primary first), MLB team and his age this season in whole years. */
export interface FoPlayerFacts { name: string; positions: string[]; mlbTeam: string | null; age: number | null }
/** A team's name, its short tag and its manager. */
export interface FoTeamFacts { franchiseId: string; name: string; abbr: string; manager: string | null }
/** One roster row: who holds the player and where he sits. */
export interface FoRosterRow { franchiseId: string; playerId: string; slot: string | null }
/** One deal a team held when a finished season ended, and what it paid him. */
export interface FoPaidDeal { franchiseId: string; playerId: string; paid: number }

/** A contract league's books as plain data, loaded once. */
export interface FoBooks {
  /** The league's settings (the contract rules and slots read them). */
  settings: unknown;
  /** This season. */
  season: number;
  cap: HostedCapSettings;
  teams: FoTeamFacts[];
  /** Every contract in the league, its roster slot attached. */
  contracts: ContractTerms[];
  /** The cap ledger, each row with the player it names where it names one. */
  ledger: LedgerEntry[];
  rosters: FoRosterRow[];
  /** The most players a roster holds outside its reserve spots. */
  rosterLimit: number;
  players: ReadonlyMap<string, FoPlayerFacts>;
  /** The league shows Frank's values. */
  valuesOn: boolean;
  /** Frank's dollars by season on the books, by player; empty when values are off. */
  values: ReadonlyMap<string, (number | null)[]>;
  /** What those dollars are priced in (keeperOutlook.FrankBasis): this league's settings; unset reads as standard 12-team dollars. */
  valueBasis?: FrankBasis;
  /** Player Values dollars earned in the last season with stats; null when unknown. */
  earned: { season: number; dollars: ReadonlyMap<string, number> } | null;
  /**
   * What the rosters were paid in the last season played. `deals` null: that season is this one, still in play, so this
   * season's books answer. Null: the league has nothing honest on file.
   */
  paid: { season: number; deals: FoPaidDeal[] | null } | null;
  /** The free agents the page lists, best first. */
  freeAgents: string[];
  /** Frank's dollars this season for every free agent in the league's player pool; null when values are off or Frank has none. */
  pool: number[] | null;
  /** The Free-Agent Auction: whether one is ahead this offseason, its day (ISO), the lowest bid and the bid step. */
  auction: { ahead: boolean; date: string | null; /** A blind daily auction that is open now: its last day to nominate (ISO). */ through?: string | null; minBid: number; step: number };
}

/** Who is reading. */
export interface FoViewer { franchiseId: string | null; commissioner: boolean }

/** How many free agents the page lists. */
export const FO_FREE_AGENTS = 40;

// ── Small sums ───────────────────────────────────────────────────────────────

const total = (list: readonly number[]) => cents(list.reduce((a, b) => a + b, 0));

/** A team's place among the league's teams: 1 for the most. Teams tied share the better place; null without a number. */
export function placeAmong(mine: number | null | undefined, all: readonly (number | null | undefined)[]): number | null {
  if (!finite(mine)) return null;
  return 1 + all.filter((v) => finite(v) && v > mine).length;
}

/**
 * Age weighted by salary, and the percent of salary on players 30 and over, for the players paid in one season.
 * `yearsOut`: seasons after this one (a player is a year older each season). A player with no age on file is left out of
 * both; null when no salary is left to weigh.
 */
export function ageProfile(rows: readonly { hit: number; age: number | null }[], yearsOut: number): { avgAge: number | null; over30Pct: number | null } {
  let paid = 0, years = 0, older = 0;
  for (const r of rows) {
    if (r.age == null || !(r.hit > 0)) continue;
    const age = r.age + yearsOut;
    paid += r.hit; years += r.hit * age;
    if (age >= 30) older += r.hit;
  }
  if (!(paid > 0)) return { avgAge: null, over30Pct: null };
  return { avgAge: Math.round((years / paid) * 10) / 10, over30Pct: Math.round((older / paid) * 1000) / 10 };
}

/**
 * Frank's dollars across the best free agents, one for each open roster spot, each counted at no less than the league's
 * lowest bid (a spot filled past the valued players still costs that bid).
 */
export function poolValueOf(pool: readonly number[], spots: number, minBid: number): number {
  const best = pool.filter(finite).sort((a, b) => b - a);
  let sum = 0;
  for (let i = 0; i < Math.max(0, Math.floor(Number(spots) || 0)); i++) sum += Math.max(minBid, best[i] ?? 0);
  return cents(sum);
}

/** The market's price index: the league's cap room over Frank's dollars in the pool (1.03 is 103%); null without a pool. */
export function priceIndexOf(room: number, poolValue: number | null): number | null {
  if (!finite(poolValue) || !(poolValue > 0) || !finite(room)) return null;
  return Math.round((Math.max(0, room) / poolValue) * 10_000) / 10_000;
}

/** "103%". */
export const priceIndexText = (index: number): string => `${Math.round(index * 100)}%`;

/** A free agent's projected price: Frank's dollars this season times the index, to the league's bid step, at least its lowest bid. */
export function projectedPrice(value: number | null | undefined, index: number | null, minBid: number, step: number): number | null {
  if (!finite(value) || index == null) return null;
  const s = step > 0 ? step : 1;
  return Math.max(minBid, cents(Math.round((value * index) / s) * s));
}

// ── The page's words ─────────────────────────────────────────────────────────

/** Under League Books. */
export const FO_BOOKS_NOTE = `Each season counts the contracts that cover it at their cap hit, plus the dead money and retained salary booked to it. ${SALARY_CARRIED_NOTE} Room is the cap less what counts. A rank is the team's place in the league that season, 1 for the most.`;

/** Over Every Contract. */
export const foContractsNote = (valuesOn: boolean): string => (valuesOn
  ? "Every contract in the league: his cap hit each season beside the projected value, what the deal costs and is worth from this season on, and the dead money a cut today would leave."
  : "Every contract in the league: his cap hit each season, what the deal costs from this season on, and the dead money a cut today would leave.");

/** Under the what-if: the cut and target rules, a sentence each. */
export function foWhatIfNote(cutPenaltyPct: number): string {
  return `A cut books ${cutPenaltyPct}% of his salary as dead money for each season left on his deal, and an in-season pickup cuts free. A target signs a free agent at his projected price. Nothing here is saved.`;
}

/** What Paid, Earned and Per $1 mean. `inPlay`: the season is still being played, so the numbers are so far. */
export function foPaidEarnedNote(season: number, inPlay: boolean): string {
  return inPlay
    ? `Paid is what each team's contracts count against the cap in ${season}. Earned is what those players have earned so far in this league's scoring (Player Values). Per $1 is Earned for each dollar Paid.`
    : `Paid is the salaries of the deals each team held when ${season} ended. Earned is what those players earned that season in this league's scoring (Player Values). Per $1 is Earned for each dollar Paid.`;
}

export const FO_DEAD_LABEL = "Dead Money";
export const FO_RETAINED_LABEL = "Retained Salary";
export const FO_MARKET_AUCTION = CONTRACT_PHASE_LABELS.faAuction;
export const FO_MARKET_SEASON = "Free Agents";

/** One more fact under a contract, ready to print. */
export const FO_NOTES = {
  held: "His deal ran out. Tag him or let him go in the Decision Window.",
  /** His tag ran out: the same player cannot be tagged two years running (contractOffseason.tagProblem). */
  heldAfterTag: "His tag ran out. He cannot be tagged two years running, so he goes into the Free-Agent Auction when the Decision Window closes.",
  /** A league with the Franchise Tag off. */
  heldNoTags: "His deal ran out. He goes into the Free-Agent Auction when the Decision Window closes.",
  minorsRookie: (unit = "$") => `Counts ${fmtMoney(0, unit)} while in the Minors`,
  minors: (hit: number, unit = "$") => `Counts ${fmtMoney(hit, unit)} while in the Minors`,
  retained: (teams: string, amount: number, unit = "$") => `${teams} keeps paying ${fmtMoney(amount, unit)}`,
  pickup: "A cut costs nothing",
  unset: "His team is still picking his years",
} as const;

const spotsWords = (n: number) => (n === 1 ? "1 open roster spot" : `${n} open roster spots`);

/** When the auction is, in the market's head: "Open through Wed, Mar 24, 2027" while a blind daily one runs, else its day. */
export const foMarketWhen = (dateText: string | null, throughText: string | null): string | null => (throughText ? `Open through ${throughText}` : dateText);

/** The sentence over the Free-Agent Market. */
export function foMarketLine(m: { ahead: boolean; dateText: string | null; /** Set while a blind daily auction is open: its last day, as printed. */ throughText?: string | null; room: number; openSpots: number; poolValue: number | null; index: number | null; valuesOn: boolean }, unit = "$"): string {
  const books = `The league has ${fmtMoney(m.room, unit)} of cap room and ${spotsWords(m.openSpots)}.`;
  if (!m.ahead) return `No Free-Agent Auction is coming up, so no prices are projected. ${books}`;
  const when = m.throughText ? `The Free-Agent Auction is open through ${m.throughText}. ` : m.dateText ? `The Free-Agent Auction is ${m.dateText}. ` : "";
  if (!m.valuesOn) return `${when}${books} the projected values are off in this league, so no prices are projected.`;
  if (m.index == null || m.poolValue == null) return `${when}${books} there are no values for the free agents yet, so no prices are projected.`;
  return `${when}${books} The best free agents for those spots are valued at ${fmtValue(m.poolValue, unit)}, so a free agent's projected price is ${priceIndexText(m.index)} of his Proj $.`;
}

const WHAT_IF_REFUSALS = {
  shape: "Send a what-if with cuts or targets.",
  cuts: "Cuts must be a list of players.",
  /** Rules v2: FoScenario still carries `extensions` (frontOfficeTypes.ts), and a what-if that fills it is refused. */
  extensions: "A contract that ran out can no longer be extended, so a what-if cannot try an extension.",
  targets: (maxYears: number) => `Each target needs a free agent and ${maxYears === 1 ? "1 year" : `1 to ${maxYears} years`}.`,
  twice: "Each player can be in a what-if once.",
  empty: "Add a cut or a target to see what it does.",
  team: "That team is not in this league.",
  notHis: (name: string) => `${name} is not under contract with this team.`,
  rostered: (name: string) => `${name} is on a team in this league, so he is not a free agent.`,
  noPrice: (name: string) => `${name} has no projected price, so a signing cannot be tried. Prices are projected before a Free-Agent Auction, where the league shows the projected values.`,
} as const;

/** Why a what-if cannot be run, in plain words, or null. The books' own refusals (not his player, no slot left) come from frontOfficeWhatIf. */
export function validateFoScenario(v: any, maxYears: number): string | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return WHAT_IF_REFUSALS.shape;
  const yearsOk = (y: unknown) => Number.isInteger(y) && Number(y) >= 1 && Number(y) <= maxYears;
  const dealsOk = (list: unknown) => Array.isArray(list) && list.length <= 20 && list.every((x: any) => x && typeof x.playerId === "string" && x.playerId && yearsOk(x.years));
  if (v.cuts != null && (!Array.isArray(v.cuts) || v.cuts.length > 40 || v.cuts.some((x: any) => typeof x !== "string" || !x))) return WHAT_IF_REFUSALS.cuts;
  if (v.extensions != null && !(Array.isArray(v.extensions) && v.extensions.length === 0)) return WHAT_IF_REFUSALS.extensions;
  if (v.targets != null && !dealsOk(v.targets)) return WHAT_IF_REFUSALS.targets(maxYears);
  const ids: string[] = [...(v.cuts ?? []), ...(v.targets ?? []).map((x: any) => x.playerId)];
  if (new Set(ids).size !== ids.length) return WHAT_IF_REFUSALS.twice;
  if (!ids.length) return WHAT_IF_REFUSALS.empty;
  return null;
}

// ── The books, worked out ────────────────────────────────────────────────────

/** One player's deal across the books: his hit each season. */
interface DealLine {
  /** The contract as it stands. */
  contract: ContractTerms;
  playerId: string;
  bySeason: (number | null)[];
  finalSeason: number;
  /** His deal ran out and his team still holds him for the Decision Window. */
  held: boolean;
}

type SeasonCore = Omit<FoSeason, "rank" | "change">;

interface Worked {
  x: FoBooks;
  seasons: number[];
  unit: string;
  maxYears: number;
  /** Frank has dollars for that season at all (a season before his first has none for anybody). */
  covered: boolean[];
  sheets: Record<string, CapSheet[]>;
  lines: Record<string, DealLine[]>;
  cores: Record<string, SeasonCore[]>;
  teamName: Map<string, string>;
  market: Omit<FoMarket, "freeAgents">;
}

const rosterKey = (franchiseId: string, playerId: string) => `${franchiseId}:${playerId}`;

/** A team's deals: one line a player, the deals held for a decision last. */
function dealLines(x: FoBooks, franchiseId: string, count: number): DealLine[] {
  const booked = bookLines(franchiseId, x.contracts, x.cap, x.season, count);
  const rostered = new Set(x.rosters.map((r) => rosterKey(r.franchiseId, r.playerId)));
  const none: (number | null)[] = Array.from({ length: count }, () => null);
  const byPlayer = new Map<string, ContractTerms[]>();
  for (const c of x.contracts) if (c.franchiseId === franchiseId) byPlayer.set(c.playerId, [...(byPlayer.get(c.playerId) ?? []), c]);
  const out: DealLine[] = [];
  for (const [playerId, rows] of Array.from(byPlayer)) {
    // Each row with the seasons it covers on the books; a row that covers none stays only while his team holds him for a decision.
    const parts = rows.sort((a, b) => Number(a.startSeason) - Number(b.startSeason))
      .map((c) => ({ c, hits: booked.find((l) => l.playerId === playerId && l.startSeason === Number(c.startSeason))?.bySeason ?? null }))
      .filter((p) => p.hits || (rostered.has(rosterKey(franchiseId, playerId)) && heldForDecision(p.c, x.season)));
    if (!parts.length) continue;
    const from = (i: number) => parts.findIndex((p) => p.hits?.[i] != null);
    out.push({
      contract: parts[0].c, playerId, held: parts.every((p) => !p.hits), finalSeason: Math.max(...parts.map((p) => contractFinalSeason(p.c))),
      bySeason: none.map((_, i) => (from(i) < 0 ? null : parts[from(i)].hits![i])),
    });
  }
  return out;
}

/** One season of a team's books: the cap engine's sheet, then Frank's value, the deals ending and the age of the salary. */
function seasonCore(w: Pick<Worked, "x" | "covered">, sheet: CapSheet, i: number, lines: readonly DealLine[]): SeasonCore {
  const { x, covered } = w;
  const b = bookSeasonOf(sheet);
  const on = lines.filter((l) => l.bySeason[i] != null);
  const frank = (playerId: string, k: number) => x.values.get(playerId)?.[k] ?? 0;
  const value = x.valuesOn && covered[i] ? total(on.map((l) => frank(l.playerId, i))) : null;
  const ending = on.filter((l) => l.finalSeason === b.season);
  const age = ageProfile(on.map((l) => ({ hit: l.bySeason[i]!, age: x.players.get(l.playerId)?.age ?? null })), i);
  return {
    season: b.season, capTotal: b.capTotal, salaries: b.salaries, deadCap: b.deadCap, retainedOut: b.retainedOut, capTraded: b.capTraded, used: b.used, room: b.room, over: b.over, players: b.players,
    value, net: value == null ? null : cents(value - b.salaries),
    ending: ending.length, endingSalary: total(ending.map((l) => l.bySeason[i]!)),
    endingValueNext: x.valuesOn && covered[i + 1] ? total(ending.map((l) => frank(l.playerId, i + 1))) : null,
    avgAge: age.avgAge, over30Pct: age.over30Pct,
  };
}

function ranksOf(mine: SeasonCore, all: readonly SeasonCore[]): FoRanks {
  return {
    room: placeAmong(mine.room, all.map((s) => s.room)) ?? 1, used: placeAmong(mine.used, all.map((s) => s.used)) ?? 1,
    value: placeAmong(mine.value, all.map((s) => s.value)), net: placeAmong(mine.net, all.map((s) => s.net)),
    avgAge: placeAmong(mine.avgAge, all.map((s) => s.avgAge)), over30: placeAmong(mine.over30Pct, all.map((s) => s.over30Pct)),
  };
}

/** A team's seasons with its place among the league's teams in each. */
function rankedSeasons(cores: Record<string, SeasonCore[]>, franchiseId: string): FoSeason[] {
  const others = Object.values(cores);
  return cores[franchiseId].map((s, i) => ({ ...s, rank: ranksOf(s, others.map((list) => list[i])) }));
}

const rosterCount = (x: FoBooks, franchiseId: string) => rowsHeldAgainstLimit(x.rosters.filter((r) => r.franchiseId === franchiseId).map((r) => ({ slot: r.slot ?? null })), reserveRosterOf(x.settings)).length;
const openSpotsOf = (x: FoBooks, franchiseId: string) => Math.max(0, x.rosterLimit - rosterCount(x, franchiseId));

/** The most a team could bid on one player: its room after every other open spot is held at the lowest bid (the auction's own reserve). */
function topBidOf(x: FoBooks, franchiseId: string, room: number): number {
  return topBidInCapRoom(x.auction.minBid, rosterCount(x, franchiseId), x.rosterLimit, room);
}

/** The books worked out for every team: sheets, deal lines, each season's sums and the market. */
function work(x: FoBooks): Worked {
  const seasons = bookSeasons(x.season, CAP_BOOK_SEASONS);
  const ids = x.teams.map((t) => t.franchiseId);
  const covered = seasons.map((_, i) => x.valuesOn && Array.from(x.values.values()).some((v) => finite(v?.[i])));
  const sheets = multiYearSheets(x.contracts, x.ledger, x.cap, x.season, ids, seasons.length);
  const lines = Object.fromEntries(ids.map((id) => [id, dealLines(x, id, seasons.length)]));
  const cores = Object.fromEntries(ids.map((id) => [id, sheets[id].map((s, i) => seasonCore({ x, covered }, s, i, lines[id]))]));
  const unit = x.cap.config.capUnit;
  const room = total(ids.map((id) => cores[id][0].room));
  const openSpots = ids.reduce((n, id) => n + openSpotsOf(x, id), 0);
  const poolValue = x.valuesOn && x.pool && x.pool.length ? poolValueOf(x.pool, openSpots, x.auction.minBid) : null;
  const index = x.auction.ahead ? priceIndexOf(room, poolValue) : null;
  const dateText = x.auction.ahead && x.auction.date ? fmtIsoDay(x.auction.date, true) : null;
  const throughText = x.auction.ahead && x.auction.through ? fmtIsoDay(x.auction.through, true) : null;
  return {
    x, seasons, unit, maxYears: resolveContracts(x.settings).maxYears, covered, sheets, lines, cores, teamName: new Map(x.teams.map((t) => [t.franchiseId, t.name])),
    market: {
      title: x.auction.ahead ? FO_MARKET_AUCTION : FO_MARKET_SEASON, dateText, room, openSpots, poolValue, index, indexText: index == null ? null : priceIndexText(index),
      whenText: foMarketWhen(dateText, throughText),
      line: foMarketLine({ ahead: x.auction.ahead, dateText, throughText, room, openSpots, poolValue, index, valuesOn: x.valuesOn }, unit),
    },
  };
}

/** One more fact about a contract worth a line, or null. */
function contractNote(w: Worked, l: DealLine): string | null {
  const c = l.contract;
  const config = w.x.cap.config;
  // A deal that ran out waits for the Decision Window; the note says only what his team can still do with him.
  if (l.held) return !resolveContracts(w.x.settings).tags ? FO_NOTES.heldNoTags : c.contractType === "franchise" ? FO_NOTES.heldAfterTag : FO_NOTES.held;
  if (minorsRookieDeal(c, config)) return FO_NOTES.minorsRookie(w.unit);
  const hit = l.bySeason[0];
  if (onTaxi(c) && hit != null && hit !== Number(c.salary) && !(c.retained ?? []).length) return FO_NOTES.minors(hit, w.unit);
  const kept = retainedShares(c, w.x.season, config).filter((s) => s.amount > 0);
  if (kept.length) return FO_NOTES.retained(Array.from(new Set(kept.map((s) => w.teamName.get(s.franchiseId) ?? "A former team"))).join(" and "), total(kept.map((s) => s.amount)), w.unit);
  if (cutsFree(c)) return FO_NOTES.pickup;
  if (yearsUnset(c)) return FO_NOTES.unset;
  return null;
}

function cellsOf(w: Worked, l: DealLine): FoCell[] {
  const v = w.x.valuesOn ? w.x.values.get(l.playerId) : undefined;
  return w.seasons.map((season, i) => ({ season, hit: l.bySeason[i], value: v?.[i] ?? null }));
}

/** A deal's value, cost and net over the seasons it covers on the books; value is null unless Frank has every one of them. */
function overDeal(cells: readonly FoCell[]): Pick<FoContract, "netNow" | "valueOverDeal" | "costOverDeal" | "netOverDeal"> {
  const on = cells.filter((c) => c.hit != null);
  const costOverDeal = total(on.map((c) => c.hit!));
  const valueOverDeal = on.length && on.every((c) => c.value != null) ? total(on.map((c) => c.value!)) : null;
  const now = cells[0];
  return {
    netNow: now && now.hit != null && now.value != null ? cents(now.value - now.hit) : null,
    valueOverDeal, costOverDeal, netOverDeal: valueOverDeal == null ? null : cents(valueOverDeal - costOverDeal),
  };
}

function contractOf(w: Worked, l: DealLine): FoContract {
  const { x } = w;
  const c = l.contract;
  const facts = x.players.get(l.playerId);
  const type = String(c.contractType ?? "standard");
  const years = Math.max(1, Number(c.years) || 1);
  const left = contractYearsLeft(c, x.season);
  const cut = deadMoneySchedule(c, x.season, x.cap);
  const cells = cellsOf(w, l);
  return {
    playerId: l.playerId, name: facts?.name ?? l.playerId, franchiseId: c.franchiseId, teamName: w.teamName.get(c.franchiseId) ?? "Team",
    positions: facts?.positions ?? [], mlbTeam: facts?.mlbTeam ?? null, age: facts?.age ?? null,
    salary: Number(c.salary), years, startSeason: Number(c.startSeason), finalSeason: l.finalSeason, yearsLeft: left, yearsText: contractYearsText(left), term: contractTermLine(c),
    // The every-player-kept model: every row says what kind of deal it is ("Floating", "Locked, Year 3 of 5", "Tagged").
    contractType: type, typeLabel: keptModel(x.settings) ? keptDealLabel({ contractType: type, years, startSeason: Number(c.startSeason) }, x.season) : type === "standard" ? "" : CONTRACT_TYPE_LABELS[type] ?? type, note: contractNote(w, l),
    seasons: cells, earnedLast: x.earned?.dollars.get(l.playerId) ?? null, ...overDeal(cells),
    cutCost: total(Object.values(cut)), cutBySeason: w.seasons.map((s) => cents(cut[String(s)] ?? 0)),
    // Rules v2: no deal can be extended.
    extension: null,
  };
}

/** Highest hit this season first, then the salary, then the name. */
const byHitNow = (a: FoContract, b: FoContract) => (b.seasons[0]?.hit ?? -1) - (a.seasons[0]?.hit ?? -1) || b.salary - a.salary || a.name.localeCompare(b.name);

/** Money on a team's books that is not a contract: dead money by the player the ledger names, and salary kept on traded players. */
function chargesOf(w: Worked, franchiseId: string, ledger: readonly LedgerEntry[]): FoCharge[] {
  const { x, seasons } = w;
  const nameOf = (playerId: string | null) => (playerId ? x.players.get(playerId)?.name ?? null : null);
  const rows = new Map<string, FoCharge>();
  const add = (kind: FoCharge["kind"], playerId: string | null, season: number, amount: number) => {
    const i = seasons.indexOf(season);
    if (i < 0 || !(amount > 0)) return;
    const key = `${kind}:${playerId ?? ""}`;
    const row = rows.get(key) ?? { kind, label: kind === "dead" ? FO_DEAD_LABEL : FO_RETAINED_LABEL, name: nameOf(playerId), bySeason: seasons.map(() => 0), total: 0 };
    row.bySeason[i] = cents(row.bySeason[i] + amount);
    row.total = cents(row.total + amount);
    rows.set(key, row);
  };
  for (const e of ledger) if (e.franchiseId === franchiseId && e.entryType === "dead_cap") add("dead", e.playerId ?? null, Number(e.season), Number(e.amount));
  for (const c of x.contracts) {
    if (c.franchiseId === franchiseId) continue;
    for (const s of seasons) if (activeIn(c, s, x.cap.config)) for (const r of retainedShares(c, s, x.cap.config)) if (r.franchiseId === franchiseId) add("retained", c.playerId, s, r.amount);
  }
  return Array.from(rows.values()).sort((a, b) => b.bySeason[0] - a.bySeason[0] || total(b.bySeason) - total(a.bySeason));
}

function slotsOf(w: Worked, franchiseId: string): FoSlot[][] {
  return w.seasons.map((s) => contractSlots(w.x.settings, w.x.teams.length, w.x.contracts, franchiseId, s).map((slot) => ({ ...slot, label: slotLabel(slot.years) })));
}

/** What a roster was paid and earned in the last season played; null when the league has nothing on file. */
function paidEarnedOf(w: Worked, franchiseId: string): FoPaidEarned | null {
  const { x } = w;
  if (!x.paid) return null;
  // The season in play: this season's books are the answer. A finished one: the deals the team held when it ended.
  const deals = x.paid.deals
    ? x.paid.deals.filter((d) => d.franchiseId === franchiseId).map((d) => ({ playerId: d.playerId, paid: d.paid }))
    : w.lines[franchiseId].filter((l) => l.bySeason[0] != null).map((l) => ({ playerId: l.playerId, paid: l.bySeason[0]! }));
  const paid = total(deals.map((d) => d.paid));
  const dollars = x.earned && x.earned.season === x.paid.season ? x.earned.dollars : null;
  const earned = dollars ? total(deals.map((d) => dollars.get(d.playerId) ?? 0)) : null;
  return { season: x.paid.season, paid, earned, perDollar: earned != null && paid > 0 ? cents(earned / paid) : null };
}

function teamOf(w: Worked, franchiseId: string, viewer: FoViewer | null, seasons: FoSeason[]): FoTeam {
  const { x } = w;
  const t = x.teams.find((f) => f.franchiseId === franchiseId)!;
  const lines = w.lines[franchiseId];
  const slots = slotsOf(w, franchiseId);
  const multi = slots[0].filter((s) => s.count != null);
  const finals = lines.filter((l) => !l.held).map((l) => l.finalSeason);
  return {
    franchiseId, name: t.name, abbr: t.abbr, manager: t.manager, mine: !!viewer?.franchiseId && viewer.franchiseId === franchiseId,
    seasons, contracts: lines.map((l) => contractOf(w, l)).sort(byHitNow), charges: chargesOf(w, franchiseId, x.ledger), slots,
    slotsOpen: multi.reduce((n, s) => n + (s.left ?? 0), 0), slotsTotal: multi.reduce((n, s) => n + (s.count ?? 0), 0),
    last: paidEarnedOf(w, franchiseId), longestDeal: finals.length ? Math.max(...finals) : null,
    openSpots: openSpotsOf(x, franchiseId), topBid: topBidOf(x, franchiseId, seasons[0]?.room ?? 0),
  };
}

/** The league's totals for one season: every team's sheet added up, and the age of all the salary. */
function leagueSeason(w: Worked, i: number): FoSeason {
  const ids = w.x.teams.map((t) => t.franchiseId);
  const list = ids.map((id) => w.cores[id][i]);
  const add = (pick: (s: SeasonCore) => number) => total(list.map(pick));
  const maybe = (pick: (s: SeasonCore) => number | null) => (list.length && list.every((s) => pick(s) != null) ? total(list.map((s) => pick(s)!)) : null);
  const totals = leagueTotals(w.sheets, w.x.season, w.seasons.length)[i];
  const age = ageProfile(ids.flatMap((id) => w.lines[id].filter((l) => l.bySeason[i] != null).map((l) => ({ hit: l.bySeason[i]!, age: w.x.players.get(l.playerId)?.age ?? null }))), i);
  return {
    season: w.seasons[i], capTotal: add((s) => s.capTotal), salaries: add((s) => s.salaries), deadCap: add((s) => s.deadCap), retainedOut: add((s) => s.retainedOut), capTraded: add((s) => s.capTraded),
    used: totals.used, room: totals.room, over: totals.room < 0, players: list.reduce((n, s) => n + s.players, 0),
    value: maybe((s) => s.value), net: maybe((s) => s.net), ending: list.reduce((n, s) => n + s.ending, 0), endingSalary: add((s) => s.endingSalary), endingValueNext: maybe((s) => s.endingValueNext),
    avgAge: age.avgAge, over30Pct: age.over30Pct, avgRoom: totals.avgRoom, rank: null,
  };
}

function freeAgentOf(w: Worked, playerId: string): FoFreeAgent {
  const { x } = w;
  const facts = x.players.get(playerId);
  const values = w.seasons.map((_, i) => (x.valuesOn ? x.values.get(playerId)?.[i] ?? null : null));
  return {
    playerId, name: facts?.name ?? playerId, positions: facts?.positions ?? [], mlbTeam: facts?.mlbTeam ?? null, age: facts?.age ?? null, values,
    earnedLast: x.earned?.dollars.get(playerId) ?? null, price: projectedPrice(values[0], w.market.index, x.auction.minBid, x.auction.step),
  };
}

/** GET /api/hosted/leagues/:id/front-office: the whole page from the league's books. */
export function frontOfficePage(x: FoBooks, viewer: FoViewer): FrontOfficePage {
  const w = work(x);
  const rules = resolveContracts(x.settings);
  const order = byCapRoom(x.teams.map((t) => ({ id: t.franchiseId, room: w.cores[t.franchiseId][0]?.room ?? 0 })));
  const teams = order.map(({ id }) => teamOf(w, id, viewer, rankedSeasons(w.cores, id)));
  const league = w.seasons.map((_, i) => leagueSeason(w, i));
  const lasts = teams.map((t) => t.last).filter((l): l is FoPaidEarned => l != null);
  const paid = total(lasts.map((l) => l.paid));
  const earned = lasts.length && lasts.every((l) => l.earned != null) ? total(lasts.map((l) => l.earned!)) : null;
  const leagueLast: FoLeagueLast | null = x.paid && lasts.length ? { season: x.paid.season, paid, earned, perDollar: earned != null && paid > 0 ? cents(earned / paid) : null } : null;
  const dead = teams.map((t) => deadAndRetained(t.seasons[0]));
  const copy: FoCopy = {
    books: FO_BOOKS_NOTE, paidEarned: leagueLast ? foPaidEarnedNote(leagueLast.season, x.paid!.deals == null) : null, values: x.valuesOn ? contractValueNote(x.valueBasis) : null,
    contracts: foContractsNote(x.valuesOn), whatIf: foWhatIfNote(rules.cutPenaltyPct),
  };
  return {
    season: x.season, seasons: w.seasons, capUnit: w.unit, cap: leagueTotals(w.sheets, x.season, w.seasons.length)[0]?.cap ?? 0, maxYears: rules.maxYears,
    valuesOn: x.valuesOn, valuesHead: CONTRACT_VALUE_HEAD, league, leagueLast, deadThisSeason: total(dead), deadTeams: dead.filter((n) => n > 0).length,
    slotsOpen: teams.reduce((n, t) => n + t.slotsOpen, 0), slotsTotal: teams.reduce((n, t) => n + t.slotsTotal, 0),
    teams, market: { ...w.market, freeAgents: x.freeAgents.map((id) => freeAgentOf(w, id)) }, copy,
    myFranchiseId: viewer.franchiseId && x.teams.some((t) => t.franchiseId === viewer.franchiseId) ? viewer.franchiseId : null, isCommissioner: viewer.commissioner,
  };
}

// ── The what-if ──────────────────────────────────────────────────────────────

const CHANGE_KEYS = ["salaries", "deadCap", "retainedOut", "used", "room", "players", "value", "net", "avgAge", "over30Pct", "ending", "endingSalary"] as const;

/** What a what-if changed in one season: after less before, a key only where the two differ (and both are known). */
export function seasonChange(before: SeasonCore | FoSeason, after: SeasonCore | FoSeason): FoChange {
  const out: FoChange = {};
  for (const k of CHANGE_KEYS) {
    const a = after[k], b = before[k];
    if (!finite(a) || !finite(b)) continue;
    const d = cents(a - b);
    if (d !== 0) out[k] = d;
  }
  return out;
}

/** A refusal in plain words, in place of the answer. */
export interface FoRefusal { problem: string }

/**
 * A what-if on one team's books, nothing saved: its cuts first (each with the dead money a real cut books), then its
 * targets (a free agent signed this season at his projected price, using a slot for a multi-year deal). The answer is the
 * team as it would stand, each season carrying what changed, ranked against the other teams' real books.
 */
export function frontOfficeWhatIf(x: FoBooks, franchiseId: string, scenario: FoScenario, viewer: FoViewer | null = null): FoWhatIf | FoRefusal {
  const maxYears = resolveContracts(x.settings).maxYears;
  const bad = validateFoScenario(scenario, maxYears);
  if (bad) return { problem: bad };
  if (!x.teams.some((t) => t.franchiseId === franchiseId)) return { problem: WHAT_IF_REFUSALS.team };
  const w = work(x);
  const before = rankedSeasons(w.cores, franchiseId);
  const today = teamOf(w, franchiseId, viewer, before);
  const nameOf = (playerId: string) => x.players.get(playerId)?.name ?? "A player";
  const names = Object.fromEntries(Array.from(x.players, ([id, p]) => [id, p.name]));
  const cuts = scenario.cuts ?? [], targets = scenario.targets ?? [];
  const mine = (playerId: string) => today.contracts.find((c) => c.playerId === playerId);

  // Cuts: the cap what-if's rule (applyScenario books deadMoneySchedule, as a real cut does).
  for (const id of cuts) if (!mine(id)) return { problem: WHAT_IF_REFUSALS.notHis(nameOf(id)) };
  const cut = applyScenario(x.contracts, x.ledger, x.cap, x.season, franchiseId, { cuts }, { names });
  const notes = [...cut.notes];

  // Targets: free agents at their projected price, signed as the cap what-if signs anybody.
  const rostered = new Set(x.rosters.map((r) => r.playerId));
  const signings: { label: string; salary: number; years: number }[] = [];
  for (const t of targets) {
    if (rostered.has(t.playerId) || x.contracts.some((c) => c.playerId === t.playerId && activeIn(c, x.season, x.cap.config))) return { problem: WHAT_IF_REFUSALS.rostered(nameOf(t.playerId)) };
    const price = projectedPrice(x.valuesOn ? x.values.get(t.playerId)?.[0] : null, w.market.index, x.auction.minBid, x.auction.step);
    if (price == null) return { problem: WHAT_IF_REFUSALS.noPrice(nameOf(t.playerId)) };
    const held = [...cut.contracts, ...signings.map((s, i) => ({ playerId: `signing-${i}`, franchiseId, salary: s.salary, years: s.years, startSeason: x.season, contractType: "standard" as const }))];
    const problem = setYearsProblem(contractSlots(x.settings, x.teams.length, held, franchiseId, x.season), t.years, maxYears);
    if (problem) return { problem };
    signings.push({ label: nameOf(t.playerId), salary: price, years: t.years });
  }
  const signed = applyScenario(cut.contracts, cut.ledger, x.cap, x.season, franchiseId, { signings }, { names });
  // applyScenario names a signing "whatif-<n>" in order: each is the target it stands for.
  const contracts = signed.contracts.map((c) => { const m = /^whatif-(\d+)$/.exec(c.playerId); return m && targets[Number(m[1])] ? { ...c, playerId: targets[Number(m[1])].playerId } : c; });
  notes.push(...signed.notes);

  // The team as it would stand. Only its own books are rebuilt: the other teams keep their real ones for the ranks.
  const gone = new Set(cuts);
  const after: FoBooks = {
    ...x, contracts, ledger: signed.ledger,
    rosters: [...x.rosters.filter((r) => !(r.franchiseId === franchiseId && gone.has(r.playerId))), ...targets.map((t) => ({ franchiseId, playerId: t.playerId, slot: null }))],
  };
  const sheets = multiYearSheets(after.contracts, after.ledger, after.cap, after.season, [franchiseId], w.seasons.length)[franchiseId];
  const lines = dealLines(after, franchiseId, w.seasons.length);
  const wAfter: Worked = { ...w, x: after, sheets: { ...w.sheets, [franchiseId]: sheets }, lines: { ...w.lines, [franchiseId]: lines } };
  wAfter.cores = { ...w.cores, [franchiseId]: sheets.map((s, i) => seasonCore(wAfter, s, i, lines)) };
  const seasons = rankedSeasons(wAfter.cores, franchiseId).map((s, i) => ({ ...s, change: seasonChange(before[i], s) }));
  const team = teamOf(wAfter, franchiseId, viewer, seasons);
  const targeted = new Set(targets.map((t) => t.playerId));
  const tried = team.contracts.map((c): FoContract => (targeted.has(c.playerId) ? { ...c, tried: "target" } : c));
  // A cut player stays in the list with the dead money he leaves, season by season. The team's charges stay the real ledger's.
  const cutRows = cuts.map((id): FoContract => {
    const row = mine(id)!;
    const cells = row.seasons.map((s, i): FoCell => ({ season: s.season, hit: row.cutBySeason[i] > 0 ? row.cutBySeason[i] : null, value: s.value, ...(row.cutBySeason[i] > 0 ? { mark: "dead" as const } : {}) }));
    return { ...row, seasons: cells, netNow: null, valueOverDeal: x.valuesOn ? 0 : null, costOverDeal: row.cutCost, netOverDeal: x.valuesOn ? cents(-row.cutCost) : null, extension: null, tried: "cut" };
  });
  return {
    // What the roster was paid and earned is the real season's, whatever is tried.
    team: { ...team, contracts: [...tried, ...cutRows].sort(byHitNow), charges: chargesOf(wAfter, franchiseId, x.ledger), last: today.last },
    before, changes: cuts.length + targets.length, notes,
  };
}
