/**
 * The keeper Front Office's shapes: what GET /api/hosted/leagues/:id/front-office/keepers sends and
 * what POST .../front-office/keepers/what-if answers. The page is read off `shape`, which the server works out once from
 * the league's own rules: what keeping a player costs (a salary, a draft pick, nothing), how the league drafts (an
 * auction, a snake draft), whether a team cap prints room, whether Frank has dollars for these rosters. A column, tile,
 * chart or sentence that does not apply to the league is not in the payload, so the page cannot show it.
 * shared/hosted/foKeeper.ts fills these; the client prints them.
 */
import type { KeeperStatus } from "./keeperCost";
import type { FoDate, FoStrip, FoTile } from "./foShared";
import type { FoPicks } from "./foPicks";
import type { FrankBasis } from "./keeperOutlook";

/** What keeping a player costs here. */
export type KfoCost = "salary" | "pick" | "none";

export interface KfoShape {
  cost: KfoCost;
  /** How the league drafts the players thrown back. */
  draft: "auction" | "snake";
  /** A team salary cap is on, so cap room prints. */
  cap: boolean;
  /** Frank has dollars for players on these rosters; without them every Frank column, tile and chart is left out. */
  values: boolean;
  /** Player Values has dollars earned for the season just played. */
  earned: boolean;
  /** Salaries are on file for the season just played (a salary league), so Paid and Per $1 print. */
  paid: boolean;
  /** The keeper cut for the coming season has run: every rostered player is kept and nothing more can be declared. */
  locked: boolean;
  /** Other teams' declarations are hidden from this viewer until the deadline: their rows show Suggested Keepers. */
  hidden: boolean;
  /** The most keepers a team declares, the fewest it must, and the limits that change the count. */
  count: number; min: number; minorsFree: boolean; prospectSpots: number; veteranLimit: number;
  /** Rounds in the coming draft: a team's roster spots. */
  rounds: number;
  /** The early rounds the pick views count ("Rounds 1 to 10"): ten, or every round of a shorter draft. */
  earlyRounds: number;
}

/** A player named beside a figure. */
export interface KfoWho { playerId: string; name: string; value: number | null }

/** One team's keeper books for one season, as if the keepers shown are kept again each season. */
export interface KfoBook {
  season: number;
  /** Keepers that season, and the ones of the set that cannot be kept by then. */
  n: number; out: number;
  /** What they cost in dollars (kept salaries, or the Round Value of the rounds they take); null where keeping is free or unpriced. */
  cost: number | null;
  /** Frank's dollars for them, and those dollars less the cost. */
  value: number | null; net: number | null;
  /** The cap less what the cap counts of the kept salaries; null without a cap. */
  capRoom: number | null;
  /** The money for the draft of everyone else: the auction budget less kept salaries, else the cap room. */
  room: number | null;
  /** Roster spots left to fill, the room for each, and the most the team could bid on one player. */
  spots: number; perSpot: number | null; maxBid: number | null;
  /** Keepers worth more than they cost. */
  worth: number | null;
  /** Pick leagues: the rounds the keepers take, the first round the team still picks in, its picks left in the early rounds and in all. */
  rounds: number[]; first: number | null; earlyHeld: number | null; earlyOf: number | null; picksLeft: number | null;
  /** Frank's dollars on the roster outside the set. */
  thrownBack: number | null;
  rank: { cost: number | null; value: number | null; net: number | null; room: number | null; perSpot: number | null; earlyHeld: number | null };
}

export interface KfoTeam {
  franchiseId: string; name: string; abbr: string; manager: string | null; mine: boolean;
  /** Its place in the coming draft's order, from 1. */
  slot: number | null;
  status: KeeperStatus | null;
  /** Which keepers its books show: the ones it declared, Suggested Keepers where it has not, or its whole roster after the cut. */
  set: "declared" | "suggested" | "locked";
  /** "Declared", "Not Started · Suggested", "Declared · Hidden Until the Deadline · Suggested". */
  setLine: string;
  /** Under its abbreviation in the team picker: "8 kept", "10 likely". */
  pickerLine: string;
  /**
   * Nothing saved for the coming season (or its list is hidden from the reader), so its books are the Suggested Keepers
   * and the page shows its figures grey. Not in an answer from before it was added.
   */
  unsaved?: boolean;
  /** League Keepers' Keeping cell: "3 of 3", or "Not Saved" (warn) over "3 suggested". */
  keeping?: { main: string; sub: string | null; warn: boolean };
  keepIds: string[];
  /** The season just played: salaries paid, dollars earned, and dollars earned for each dollar paid. */
  paid: number | null; earned: number | null; perDollar: number | null;
  books: KfoBook[];
  /** Where the line falls (leagues that keep for free): the best keeper, the last one in, the best player left out. */
  best: KfoWho | null; last: KfoWho | null; back: KfoWho | null;
}

/** One season of one player if he is kept every season until then. */
export interface KfoPlayerSeason {
  season: number;
  /** "$14", "Rd 12", "Rd 1 + next", "Slot", "Free", "Out", "-". */
  label: string;
  /** The dollars the cost stands for; null where there is none. */
  cost: number | null;
  /** A round's Round Value as it prints ("$5.4"); null otherwise. */
  roundValue: string | null;
  value: number | null;
  surplus: number | null;
  /** He cannot be kept that season. */
  out: boolean;
}

export interface KfoPlayer {
  playerId: string; franchiseId: string; name: string; positions: string[]; age: number | null; mlbTeam: string | null; minors: boolean;
  /** The orange P and the purple M beside his name, by the Players lists' rule (prospectMarks.ts). Absent where the read has no marks (a synced league). */
  prospectMark?: boolean; minorsMark?: boolean;
  /** In his team's set (declared, suggested or locked). */
  kept: boolean;
  /** "Declared", "Suggested", "Kept", "Thrown Back". */
  status: string;
  /** How he joined: "Round 4", "Pickup", "Auction, $48". */
  how: string | null;
  /** What he cost in the season just played: "$12", "Rd 3", "Pickup"; null where nothing is charged. */
  now: string | null; nowAmount: number | null;
  earned: number | null; finishRank: number | null;
  /** How next season's salary is reached: "$6 +$1 yearly +$2 finish #1". */
  raiseLine: string | null;
  /** Why he cannot be kept next season; null when he can. */
  cannotKeep: string | null;
  seasons: KfoPlayerSeason[];
  /** A kept player the draft seats in another round than he costs: "Moved up from Rd 12". */
  moved: string | null;
  /** The last season he is worth his cost; null when he is not next season or keeping is free. */
  keepThrough: number | null;
  /** Frank's dollars over the seasons shown. */
  total: number | null;
  /** The draft pool: what he should go for, or the pick that should take him. */
  price: number | null; pick: string | null; pickTeam: string | null;
  /** The draft pool's line under his team: "Would cost $14 to keep". */
  backLine: string | null;
}

export interface KfoPoolTeam {
  franchiseId: string; name: string; abbr: string; mine: boolean;
  /** What the bar draws, against `barMax`. */
  bar: number;
}

export interface KfoPool {
  /** "bid": who can bid (an auction). "early": early picks still held (keepers cost a pick). "back": what each team throws back. */
  kind: "bid" | "early" | "back";
  titleA: string; titleB: string; barHead: string;
  line: string; foot: string;
  /** The players thrown back, the best first. */
  playerIds: string[];
  /** The teams in the second table's order. */
  teams: KfoPoolTeam[];
  barMax: number;
  /** A snake draft's picks no keeper sits in, in the order they are made: the Draft Picks board before the league's own
   *  picks are on file. Absent in an auction, and in an answer from before it was added.
   */
  openPicks?: KfoOpenPick[];
}

/** One open pick of the coming draft: its round, its place in the round and the team that makes it. */
export interface KfoOpenPick { round: number; slot: number; franchiseId: string }

/** The draft with every team's keepers seated (leagues whose keepers cost a pick). */
export interface KfoBoard {
  season: number; rounds: number;
  /** The teams in the order they draft; `used[i]` true where a keeper takes the team's round i + 1. */
  rows: { franchiseId: string; name: string; abbr: string; mine: boolean; used: boolean[]; count: number; value: number | null }[];
}

/** One line of the Keeper Statement: a figure for each season with the team's rank, or the what-if's change, under it. */
export interface KfoLine {
  key: string; label: string;
  /** The total row, and a bold figure. */
  tot?: boolean; b?: boolean;
  cells: { main: string; sub: string; tone: "up" | "down" | null; mainTone: "up" | "down" | null }[];
}

/** One season of a rostered player in the Team View's roster. */
export interface KfoBlock { label: string; sub: string | null; kind: "kept" | "open" | "out" | "plain"; st: boolean; en: boolean }

export interface KfoRosterRow {
  playerId: string;
  on: boolean;
  cannotKeep: string | null;
  /** Under his name on the desktop: the raise line, or how he joined. */
  line: string | null;
  /** Where he sits when that changes his count: "Minors, keeps free" where the league keeps Minors players free, "Minors" otherwise; null off a Minors spot. Optional: a page built before Dec 9 2026 has none. */
  spot?: string | null;
  blocks: KfoBlock[];
  /** The phone's one cost cell and the line under it. */
  cost: string | null;
  value: number | null;
  surplus: number | null;
}

/** One team in the Team View: its statement, where it stands, and its roster with the keepers ticked. */
export interface KfoTeamView {
  franchiseId: string;
  keepIds: string[];
  /** The keepers on file (declared, or the roster after the cut), for Undo; the Suggested Keepers and why. */
  onFileIds: string[]; suggestedIds: string[]; suggestLine: string;
  /** "Declared · Keep up to 10 · Locks Mon, Mar 1" and "8 of 10 kept". */
  statusLine: string; countLine: string;
  /** "Unsaved changes", "2 over the limit", "Declared keepers", "Suggested, Not Saved" (warn). */
  changeLine: string; changeTone: "muted" | "good" | "bad" | "warn";
  /**
   * The team has nothing saved for the coming season: the keepers ticked first are a suggestion, drawn as one (a green
   * dashed outline), never as saved; navy means saved on file. Not in an answer from before it was added.
   */
  unsaved?: boolean;
  /** Over Pick Your Keepers while the team has nothing saved and the reader may save it: the title, the sentence (the
   *  phone's leaves out the team, which its heading names), and the league's missed-deadline rule in it. */
  notice?: { title: string; body: string; short: string } | null;
  /** The count beside the buttons: "0 of 3 Saved" (amber while nothing is saved). Null where nothing is saved by this reader's view (locked, hidden). */
  savedChip?: { text: string; tone: "amber" | "green" } | null;
  /** The statement's first header: "If the 3 Suggested Are Saved", "If Today's Keepers Stay". */
  statementHead?: string;
  /** Ticks that differ from the keepers on file. */
  changes: number;
  /** Why this set cannot be saved (the count, the prospect spots, the cap, the rounds); null when it can. */
  problem: string | null;
  /** The viewer may save this team's keepers now; when not, why, in plain words. */
  canSave: boolean; saveNote: string | null;
  pickerLine: string;
  statement: KfoLine[];
  /**
   * The dot strips for each season shown. In the page they carry the team's own dot only: every other team's place is in
   * the page's `stripValues`, sent once, and the strip draws them from there. A what-if's answer carries every dot.
   */
  strips: FoStrip[][];
  roster: KfoRosterRow[];
  foot: string;
}

/** Rank By's options and every player's number under each (server/hosted/rankMetrics.ts). */
export interface KfoMetrics { options: { key: string; label: string; short: string; kind: "rank" | "dollars"; note?: string }[]; byPlayer: Record<string, Record<string, number>>; boardsUrl: string }

/** The page's tiles as numbers: teams declared of all teams, Frank $ kept (and a team's average), Frank $ thrown back,
 *  the best player thrown back with his team's name, and the same keepers' Frank $ a season on (only where keepers
 *  cost nothing). A figure the page does not show is null. */
export interface KfoFacts {
  declaredTeams: number; teams: number;
  keptValue: number | null; perTeam: number | null; backValue: number | null;
  bestBack: { playerId: string; name: string; value: number; team: string | null } | null;
  later: { season: number; value: number; change: number } | null;
}

export interface KeeperFrontOffice {
  kind: "keeper";
  /** The season the keepers are for, the season just played, and the seasons the page shows. */
  season: number; baseSeason: number; seasons: number[];
  unit: string;
  shape: KfoShape;
  /** What Frank $ on the page is priced in: the league's own settings, or standard 12-team dollars where those cannot be
   *  read (a synced league whose host never said how it scores). Absent on an answer from before it was added. */
  valueBasis?: FrankBasis;
  myFranchiseId: string | null; isCommissioner: boolean;
  dates: FoDate[];
  /** The keeper deadline as the Team View prints it beside Save Keepers ("Mon, Mar 1"), and whether declarations are open. */
  deadline: { day: string | null; away: string | null; open: boolean };
  tiles: FoTile[];
  /** The tiles' figures as numbers (the synced phone page words its own tiles from them). Not in an answer from before it was added. */
  facts?: KfoFacts;
  teams: KfoTeam[];
  /** The league's totals for each season. */
  league: { season: number; n: number; of: number; /** The keepers teams have saved (or the cut locked): no suggestion counts. */ saved?: number; cost: number | null; value: number | null; net: number | null; room: number | null; spots: number; paid: number | null; earned: number | null }[];
  players: KfoPlayer[];
  pool: KfoPool;
  board: KfoBoard | null;
  picks: FoPicks;
  views: Record<string, KfoTeamView>;
  /** Every team's figure for each dot strip (by the strip's key, then the season, then the team in `teams` order). */
  stripValues: Record<string, (number | null)[][]>;
  /** The Keeper Rules list. */
  rules: { k: string; v: string }[];
  /** What the draft is called: "Auction" or "Draft". */
  draftWord: string;
  copy: {
    leagueNote: string; leagueFoot: string; playersNote: string;
    /** The words for a keeper's cost in a header and a key: "Keeper Salary", "Keeper Round"; "Kept Salary", "Round Value Used". */
    costHead: string; keptHead: string;
    /** "Cap Room" or "Auction Money". */
    roomHead: string;
    barsTitle: string; mapTitle: string; mapX: string; mapY: string; mapNote: string; runNote: string;
    /** What Frank $ is: priced in this league's settings, or standard 12-team dollars where those cannot be read. */
    values: string;
  };
  metrics: KfoMetrics | null;
}

/** POST front-office/keepers/what-if: one team with a set of keepers ticked. Nothing is saved. */
export interface KeeperWhatIf {
  view: KfoTeamView;
  /** The picked team as its row would stand. */
  team: KfoTeam;
}
