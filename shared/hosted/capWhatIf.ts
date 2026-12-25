/**
 * A contract league's books: five seasons of every team's cap, and a what-if. Pure: it takes the league's contracts and cap
 * ledger and builds each season's sheet with the cap engine (contracts.buildCapSheet), so a later season shows each
 * contract at today's salary carried forward (a salary can rise at a rollover; the books never forecast a raise), and a deal that has run out gone. Dead money booked for a later season
 * (contract mode's cut, deadMoneySchedule) shows in that season.
 *
 * The what-if applies a scenario to one team's books in memory, nothing written: cuts (with the dead money the cut would
 * book), signings (a salary and years) and a trade of players under contract between teams. Options, extensions, retained
 * salary and cap space stay gone (cash is never a trade asset).
 */
import { buildCapSheet, deadMoneySchedule, cutsFree, activeIn, capHitFor, type ContractTerms, type LedgerEntry, type HostedCapSettings, type CapSheet } from "./contracts";
import { fmtMoney, cents } from "./money";

/** Seasons on the books: this one and the four after it. */
export const CAP_BOOK_SEASONS = 5;

/** The seasons on the books from `season`. */
export const bookSeasons = (season: number, count = CAP_BOOK_SEASONS): number[] => Array.from({ length: count }, (_, i) => season + i);

/** Sheets for `count` seasons starting at `season`, per team. */
export function multiYearSheets(contracts: ContractTerms[], ledger: LedgerEntry[], cap: HostedCapSettings, season: number, franchiseIds: string[], count = CAP_BOOK_SEASONS): Record<string, CapSheet[]> {
  const out: Record<string, CapSheet[]> = {};
  for (const id of franchiseIds) out[id] = bookSeasons(season, count).map((s) => buildCapSheet(id, contracts, ledger, cap, s, 0));
  return out;
}

/** What a team is charged for players it no longer has: dead money and retained salary. */
export const deadAndRetained = (b: { deadCap: number; retainedOut: number }): number => cents(b.deadCap + b.retainedOut);

/** One season of a team's books. */
export interface BookSeason {
  season: number;
  /** The team's cap that season. */
  capTotal: number;
  /** Salaries under contract that season (cap hits). */
  salaries: number;
  /** Dead money booked to that season. */
  deadCap: number;
  /** What counts against the cap: salaries + dead money (+ tax) - IL relief. */
  used: number;
  /** Cap + traded cap + adjustments - used. Negative: over. */
  room: number;
  over: boolean;
  /** Players under contract that season. */
  players: number;
  /** Salary this team still pays for players it traded away (retained salary, step 2b); in `used`. */
  retainedOut: number;
  /** Cap space traded in that season, net (in less out): a contract league's cap loans (step 2b); in `room`. */
  capTraded: number;
}

export const bookSeasonOf = (s: CapSheet): BookSeason => ({
  season: s.season, capTotal: s.capTotal, salaries: s.salaries, deadCap: s.deadCap, used: s.used, room: s.room, over: s.room < 0, players: s.contracts.length,
  retainedOut: s.retainedOut, capTraded: cents(s.tradedIn - s.tradedOut),
});

/**
 * The small line under a season's room on the Five Seasons books: its dead money, the salary kept on traded players
 * (retained salary, step 2b) and cap space traded in or out (a cap loan where the league has them), or how many signed.
 */
export function bookSeasonNote(s: Pick<BookSeason, "deadCap" | "players"> & Partial<Pick<BookSeason, "retainedOut" | "capTraded">>, unit = "$"): string {
  const parts = [
    s.deadCap > 0 ? `dead ${fmtMoney(s.deadCap, unit)}` : null,
    (s.retainedOut ?? 0) > 0 ? `kept ${fmtMoney(s.retainedOut!, unit)}` : null,
    (s.capTraded ?? 0) > 0 ? `cap in ${fmtMoney(s.capTraded!, unit)}` : (s.capTraded ?? 0) < 0 ? `cap out ${fmtMoney(-s.capTraded!, unit)}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : `${s.players} signed`;
}

/** League-wide totals for one season. `cap` is the cap most teams carry. */
export interface LeagueSeasonTotals { season: number; cap: number; used: number; room: number; avgRoom: number; over: number; teams: number }

/** League-wide totals per season from the per-team sheets. */
export function leagueTotals(byTeam: Record<string, CapSheet[]>, season: number, count = CAP_BOOK_SEASONS): LeagueSeasonTotals[] {
  const teams = Object.values(byTeam);
  return bookSeasons(season, count).map((s, i) => {
    const sheets = teams.map((list) => list[i]).filter(Boolean);
    const used = sheets.reduce((n, x) => n + x.used, 0);
    const room = sheets.reduce((n, x) => n + x.room, 0);
    const caps = new Map<number, number>();
    for (const x of sheets) caps.set(x.capTotal, (caps.get(x.capTotal) ?? 0) + 1);
    const cap = [...caps.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
    return { season: s, cap, used: cents(used), room: cents(room), avgRoom: sheets.length ? cents(room / sheets.length) : 0, over: sheets.filter((x) => x.room < 0).length, teams: sheets.length };
  });
}

/** One contract across the books: his cap hit each season (null where his contract does not cover it). */
export interface BookLine {
  playerId: string;
  salary: number;
  years: number;
  startSeason: number;
  finalSeason: number;
  contractType: string;
  bySeason: (number | null)[];
}

/** A team's contracts that cover any season on the books, highest salary first. */
export function bookLines(franchiseId: string, contracts: readonly ContractTerms[], cap: HostedCapSettings, season: number, count = CAP_BOOK_SEASONS): BookLine[] {
  const seasons = bookSeasons(season, count);
  return contracts.filter((c) => c.franchiseId === franchiseId)
    .map((c) => ({
      playerId: c.playerId, salary: Number(c.salary), years: Math.max(1, Number(c.years) || 1), startSeason: Number(c.startSeason),
      finalSeason: Number(c.startSeason) + Math.max(1, Number(c.years) || 1) - 1, contractType: String(c.contractType ?? "standard"),
      bySeason: seasons.map((s) => (activeIn(c, s, cap.config) ? capHitFor(c, s, cap.config) : null)),
    }))
    .filter((l) => l.bySeason.some((x) => x != null))
    .sort((a, b) => b.salary - a.salary || a.playerId.localeCompare(b.playerId));
}

// ── What-if ──────────────────────────────────────────────────────────────────

export interface Scenario {
  /** Players of this team to cut this season. */
  cuts?: string[];
  /** Signings: a salary and years (1 to the league's longest deal). */
  signings?: { label?: string; salary: number; years: number }[];
  /** A trade: each player under contract moves to `to`, from whichever team holds him. */
  trade?: { playerId: string; to: string }[];
}

/** Why a scenario cannot be run, in plain words, or null. */
export function validateScenario(v: any, maxYears: number): string | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return "Send a what-if with cuts, signings or a trade.";
  if (v.cuts != null && (!Array.isArray(v.cuts) || v.cuts.length > 40 || v.cuts.some((x: any) => typeof x !== "string"))) return "Cuts must be a list of players.";
  if (v.signings != null && (!Array.isArray(v.signings) || v.signings.length > 20 || v.signings.some((s: any) => !s || !Number.isFinite(Number(s.salary)) || Number(s.salary) < 0 || Number(s.salary) > 100_000
    || !Number.isInteger(Number(s.years)) || Number(s.years) < 1 || Number(s.years) > maxYears || (s.label != null && (typeof s.label !== "string" || s.label.length > 60))))) return `Each signing needs a salary and 1 to ${maxYears} years.`;
  if (v.trade != null && (!Array.isArray(v.trade) || v.trade.length > 40 || v.trade.some((a: any) => !a || typeof a.playerId !== "string" || typeof a.to !== "string"))) return "A trade must list each player and the team he goes to.";
  if (!(v.cuts?.length || v.signings?.length || v.trade?.length)) return "Add a cut, a signing or a trade to see what it does.";
  return null;
}

const yearsWords = (n: number) => (n === 1 ? "1 year" : `${n} years`);

/**
 * Apply a scenario to the books in memory: the trade first (players change teams with their contracts unchanged), then
 * this team's cuts, each with the dead money deadMoneySchedule books for it (the same rule a real cut runs), then the
 * signings. `names` and `teams` name players and teams in the notes. Returns the contracts and ledger the sheets should see.
 */
export function applyScenario(
  contracts: readonly ContractTerms[], ledger: readonly LedgerEntry[], cap: HostedCapSettings, season: number, franchiseId: string, sc: Scenario,
  words: { names?: Record<string, string>; teams?: Record<string, string> } = {},
): { contracts: ContractTerms[]; ledger: LedgerEntry[]; notes: string[]; teamsTouched: string[] } {
  const unit = cap.config.capUnit;
  const nameOf = (id: string) => words.names?.[id] ?? "A player";
  let list: ContractTerms[] = contracts.map((c) => ({ ...c }));
  const led: LedgerEntry[] = [...ledger];
  const notes: string[] = [];
  const touched = new Set<string>();
  for (const a of sc.trade ?? []) {
    const c = list.find((x) => x.playerId === a.playerId && activeIn(x, season, cap.config));
    if (!c || c.franchiseId === a.to) continue;
    touched.add(c.franchiseId); touched.add(a.to);
    c.franchiseId = a.to;
    notes.push(`${nameOf(a.playerId)} goes to ${words.teams?.[a.to] ?? "another team"}, salary ${fmtMoney(Number(c.salary), unit)}.`);
  }
  for (const pid of sc.cuts ?? []) {
    const c = list.find((x) => x.playerId === pid && x.franchiseId === franchiseId);
    if (!c) continue;
    const dm = deadMoneySchedule(c, season, cap);
    for (const [s, amount] of Object.entries(dm)) led.push({ franchiseId, season: Number(s), entryType: "dead_cap", amount });
    list = list.filter((x) => x !== c);
    const total = cents(Object.values(dm).reduce((a, b) => a + b, 0));
    notes.push(total > 0 ? `Cut ${nameOf(pid)}: ${fmtMoney(total, unit)} of dead money.` : `Cut ${nameOf(pid)}: no dead money${cutsFree(c) ? " (an in-season pickup)" : ""}.`);
  }
  (sc.signings ?? []).forEach((s, i) => {
    const years = Math.max(1, Math.floor(Number(s.years)));
    list.push({ playerId: `whatif-${i}`, franchiseId, salary: Number(s.salary), years, startSeason: season, contractType: "standard" });
    // A salary can rise at each rollover, so a deal of more than one season starts at its price.
    notes.push(years === 1 ? `Sign ${s.label?.trim() || "a player"} for 1 year at ${fmtMoney(Number(s.salary), unit)}.` : `Sign ${s.label?.trim() || "a player"} for ${yearsWords(years)}, starting at ${fmtMoney(Number(s.salary), unit)}.`);
  });
  touched.delete(franchiseId);
  return { contracts: list, ledger: led, notes, teamsTouched: [...touched] };
}
