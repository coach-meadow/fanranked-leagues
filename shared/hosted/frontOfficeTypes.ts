/**
 * The Front Office's shapes. Types only: the sums live in frontOffice.ts, the read in server/hosted/frontOffice.ts, and the website's
 * Front Office tab lays these out (League Books, Every Contract, Free-Agent Market, Charts, Team View). Every number
 * and every rank is worked out on the server; the page prints them.
 *
 * Money is in the league's cap unit. Frank's dollars are null wherever the league switched values off
 * (settings.keepers.contracts.showValues) or Frank has no row, and the page then leaves those columns out.
 */

/** Where a team stands among the league's teams in one season: 1 is the most (the oldest for age). Ties share a place. */
export interface FoRanks {
  /** Cap room, most first. */
  room: number;
  /** What counts against the cap, highest first. */
  used: number;
  /** Frank's dollars under contract, most first; null when values are off. */
  value: number | null;
  /** Frank's dollars less salaries, best first; null when values are off. */
  net: number | null;
  /** Salary-weighted age, oldest first; null when no salary is on the books. */
  avgAge: number | null;
  /** Share of salaries on players 30 and over, highest first; null when no salary is on the books. */
  over30: number | null;
}

/** What a what-if changed in one season, each as after less before; a key is left out where nothing changed. */
export type FoChange = Partial<Record<"salaries" | "deadCap" | "retainedOut" | "used" | "room" | "players" | "value" | "net" | "avgAge" | "over30Pct" | "ending" | "endingSalary", number>>;

/** One season of a team's books, or of the league's totals. */
export interface FoSeason {
  season: number;
  /** The cap that season (the league row: every team's cap added up). */
  capTotal: number;
  /** Salaries under contract that season (cap hits; a rookie deal in a Minors spot counts 0). */
  salaries: number;
  /** Dead money booked to that season. */
  deadCap: number;
  /** Salary still paid for players traded away (retained salary). */
  retainedOut: number;
  /** Cap space traded in that season, net (in less out). */
  capTraded: number;
  /** What counts against the cap. */
  used: number;
  /** Negative when over. */
  room: number;
  over: boolean;
  /** Contracts that cover the season. */
  players: number;
  /** Frank's dollars under contract that season. */
  value: number | null;
  /** `value` less `salaries`. */
  net: number | null;
  /** Deals whose last season this is. */
  ending: number;
  /** Their salaries. */
  endingSalary: number;
  /** Frank's dollars for those players the season after; null in the last season on the books or when values are off. */
  endingValueNext: number | null;
  /** Age weighted by salary; null when no salary is on the books. */
  avgAge: number | null;
  /** Percent of salaries on players 30 and over, 0 to 100; null when no salary is on the books. */
  over30Pct: number | null;
  /** Only on the league's totals: the room an average team has. */
  avgRoom?: number;
  /** A team's ranks that season; null on the league's totals. */
  rank: FoRanks | null;
  /** Only on a what-if's answer: what changed from today's books. */
  change?: FoChange;
}

/** One season of one contract. */
export interface FoCell {
  season: number;
  /** His cap hit; null where the contract does not cover the season. */
  hit: number | null;
  /** Frank's dollars that season. */
  value: number | null;
  /** Only in a what-if: "dead" where a cut left dead money (then `hit` is the dead money). "ext" (an extension's seasons) is unused since rules v2 took extensions out. */
  mark?: "ext" | "dead";
}

/**
 * What extending a final-year deal would cost. Unused since rules v2; the shape stays so `FoContract.extension` keeps its type, and it is always null.
 */
export interface FoExtension {
  /** The new salary. */
  salary: number;
  /** The raise in it. */
  add: number;
  /** "Top 10%", "Next 15%", "Middle Half", "The Rest". */
  tier: string;
  /** The season his finish is from, as the page says it: "2026 finish", or "2026 standing" while that season is still being played. */
  basis: string;
  /** The longest extension the league and the team's open slots allow, at least 1. */
  maxYears: number;
  /** The sentence under his name once an extension is tried, ready to print. */
  line: string;
}

/** One contract on the books. */
export interface FoContract {
  playerId: string;
  name: string;
  franchiseId: string;
  teamName: string;
  /** Positions, primary first ("SS", "OF"). */
  positions: string[];
  mlbTeam: string | null;
  /** His age this season, whole years. */
  age: number | null;
  salary: number;
  years: number;
  startSeason: number;
  finalSeason: number;
  /** Seasons left counting this one. */
  yearsLeft: number;
  /** "3 Years Left", "Final Year". */
  yearsText: string;
  /** "3 Years, 2027 to 2029". */
  term: string;
  contractType: string;
  /** "" for a standard deal; "Franchise Tag", "Rookie", "In-Season Pickup" otherwise. */
  typeLabel: string;
  /** One more fact worth a line, ready to print ("Counts $0 while in the Minors", "Ironwood Elks keeps paying $13.50"); null when none. */
  note: string | null;
  /** One cell per season on the books. */
  seasons: FoCell[];
  /** What he earned last season in dollars (Player Values); null when unknown. */
  earnedLast: number | null;
  /** Frank's dollars this season less his hit. */
  netNow: number | null;
  /** Frank's dollars over the seasons the deal covers, from this season on. */
  valueOverDeal: number | null;
  /** His cap hits over those seasons. */
  costOverDeal: number;
  /** `valueOverDeal` less `costOverDeal`. */
  netOverDeal: number | null;
  /** Dead money a cut today would leave, in all. 0 when a cut is free. */
  cutCost: number;
  /** That dead money by season on the books. */
  cutBySeason: number[];
  /** Always null since rules v2 (no deal can be extended); the field stays in place. */
  extension: FoExtension | null;
  /** Only in a what-if: "cut" or "target" (an auction signing being tried). "extended" is unused since rules v2. */
  tried?: "cut" | "extended" | "target";
}

/** Money on a team's books that is not a contract: dead money from a cut, or salary kept on a traded player. */
export interface FoCharge {
  kind: "dead" | "retained";
  /** "Dead Money", "Retained Salary". */
  label: string;
  /** The player it is for, when the ledger names him. */
  name: string | null;
  /** Dollars by season on the books. */
  bySeason: number[];
  /** Those seasons added up. */
  total: number;
}

/** A team's slots for deals of one length in one season. `count` null: no limit (1-year deals). */
export interface FoSlot { years: number; label: string; count: number | null; used: number; left: number | null }

/** A season already played: what a team's roster counted against the cap, and what those players earned. */
export interface FoPaidEarned {
  season: number;
  paid: number;
  /** Player Values dollars earned by the roster; null when unknown. */
  earned: number | null;
  /** `earned` for every dollar `paid`; null when either is missing. */
  perDollar: number | null;
}

export interface FoTeam {
  franchiseId: string;
  name: string;
  /** A short tag for tight spots (the team's abbreviation). */
  abbr: string;
  manager: string | null;
  /** The viewer's own team. */
  mine: boolean;
  /** One per season on the books. */
  seasons: FoSeason[];
  /** Highest hit this season first. */
  contracts: FoContract[];
  charges: FoCharge[];
  /** Slots by season on the books: `slots[i]` is season `seasons[i]`. Multi-year lengths longest first, then 1-year. */
  slots: FoSlot[][];
  /** Open multi-year slots this season, and how many there are in all ("2 of 10"). */
  slotsOpen: number;
  slotsTotal: number;
  /** The last season played; null when the league has none on file. */
  last: FoPaidEarned | null;
  /** The last season any of its deals covers; null with no deals. */
  longestDeal: number | null;
  /** Open roster spots this season. */
  openSpots: number;
  /** The most it could bid on one player at the auction: room less the least it must hold back for its other open spots. */
  topBid: number;
}

/** One free agent. */
export interface FoFreeAgent {
  playerId: string;
  name: string;
  positions: string[];
  mlbTeam: string | null;
  age: number | null;
  /** Frank's dollars by season on the books. */
  values: (number | null)[];
  earnedLast: number | null;
  /** Frank's dollars this season times the price index, at least the league's lowest bid; null when there is no index. */
  price: number | null;
}

/** The free-agent market: the league's cap room against Frank's dollars in the pool. */
export interface FoMarket {
  /** "Free-Agent Auction" before one, "Free Agents" during the season. */
  title: string;
  /** The auction's day as the page prints it ("Sat, Mar 20, 2027"); null when none is ahead. */
  dateText: string | null;
  /** The same for the market's head: "Open through Wed, Mar 24, 2027" while a blind daily auction runs, else `dateText`. Absent from a page read before Dec 24 2026. */
  whenText?: string | null;
  /** The league's cap room this season. */
  room: number;
  /** Open roster spots across the league. */
  openSpots: number;
  /** Frank's dollars across the best free agents, one per open spot; null when values are off. */
  poolValue: number | null;
  /** `room` over `poolValue`; null when there is no auction ahead or values are off. */
  index: number | null;
  /** "103%". */
  indexText: string | null;
  /** The sentence over the tab, ready to print. */
  line: string;
  /** The best free agents, by Frank's dollars this season (by FanRanked's board when values are off). */
  freeAgents: FoFreeAgent[];
}

/** The league's last season played, added up. */
export interface FoLeagueLast { season: number; paid: number; earned: number | null; perDollar: number | null }

/** The words the page prints under its tables. */
export interface FoCopy {
  /** Under League Books. */
  books: string;
  /** What Paid, Earned and Per $1 mean; null when the league has no last season on file. */
  paidEarned: string | null;
  /** What Frank $ is; null when values are off. */
  values: string | null;
  /** Over Every Contract. */
  contracts: string;
  /** Under the what-if (the cut and target rules in a sentence each). */
  whatIf: string;
}

/** GET /api/hosted/leagues/:id/front-office */
export interface FrontOfficePage {
  /** This season. */
  season: number;
  /** The seasons on the books, this one first. */
  seasons: number[];
  capUnit: string;
  /** The cap most teams carry. */
  cap: number;
  /** The longest contract the league signs. */
  maxYears: number;
  /** Frank's dollars are shown (the league's switch). */
  valuesOn: boolean;
  /** "Frank $". */
  valuesHead: string;
  /** The league's totals, one per season; `rank` is null. */
  league: FoSeason[];
  leagueLast: FoLeagueLast | null;
  /** Dead money plus retained salary on the books this season, and how many teams carry some. */
  deadThisSeason: number;
  deadTeams: number;
  /** Open multi-year contract slots across the league this season, and how many there are in all. */
  slotsOpen: number;
  slotsTotal: number;
  /** Every team, the most room this season first. */
  teams: FoTeam[];
  market: FoMarket;
  copy: FoCopy;
  /** The viewer's team, when he has one. */
  myFranchiseId: string | null;
  /** He may try a what-if on any team. */
  isCommissioner: boolean;
}

/** One auction target in a what-if. */
export interface FoTarget { playerId: string; years: number }

/** POST /api/hosted/leagues/:id/front-office/what-if { team?, scenario }. Nothing is saved. */
export interface FoScenario {
  /** This team's players to cut now. */
  cuts?: string[];
  /** Unused since rules v2: extensions left the rules, and a what-if that lists one is refused in plain words. */
  extensions?: { playerId: string; years: number }[];
  /** Free agents to sign at their projected price for 1 to the league's longest deal. */
  targets?: FoTarget[];
}

/** The what-if's answer: the team as it would stand. */
export interface FoWhatIf {
  /** The team with the scenario applied: every season carries `change`, tried contracts carry `tried`, and ranks are against the other teams' real books. */
  team: FoTeam;
  /** Where the team stood before, per season, so the page can mark the old place on each dot strip. */
  before: FoSeason[];
  /** How many changes the scenario held. */
  changes: number;
  /** What the scenario did, a sentence each, ready to print. */
  notes: string[];
}
