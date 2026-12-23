/**
 * The Cap Sheet page's read (League > Cap Sheet; keeper engine, Oct 8 2026): every team's sheet for a season with each
 * player's Player Values dollars, his seasons kept and his seat as this viewer may see it. The website's GET
 * /api/hosted/leagues/:id/cap-sheet and the app's GET /api/app/v1/leagues/:id/cap-sheet both read it (moved out of the
 * website route on Nov 14 2026).
 *
 * Its own module rather than contracts.ts: the salary store is imported by the roster, trade and waiver engines, and
 * this read pulls in Player Values (the projections engine) and the lineup lock rules, which they do not need.
 */
import type { LineupViewer } from "@shared/hosted/lineupVisibility";
import { hostedCapConfig, capSheetProjectedNote, type ContractTerms } from "@shared/hosted/contracts";
import { projectSheetSalaries } from "@shared/hosted/keeperPreview";
import { resolveKeeperSettings } from "@shared/hosted/keeperCost";
import { capSheets, capYears, capWhatIf } from "./contracts";
import { bookSeasonOf, bookLines, type BookSeason, type LeagueSeasonTotals, type Scenario } from "@shared/hosted/capWhatIf";
import { byCapRoom } from "@shared/hosted/contracts";
import { contractWords, resolveContracts, SALARY_CARRIED_NOTE } from "@shared/hosted/contractMode";
import { minorsSeat } from "@shared/hosted/contractOffseason";
import { keptModel } from "@shared/hosted/keeperSalaryCap";
import { CONTRACT_VALUE_HEAD, contractValueNote, type FrankBasis } from "@shared/hosted/keeperOutlook";
import { contractValues, type ContractValues } from "./keeperOutlook";
import { playerNamesFor } from "./transactions";
import { keptSeasonsFor, keeperFactsFor, finishesFor } from "./keeperLedger";
import { seatMask } from "./lineupVisibility";
import { valuesFor } from "./playerValues";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { rosterRowsOf, teamNamesOf } from "./rows";

/** A league with a salary cap (the website's read answers 409 cap_disabled for one without). */
export const capSheetOn = (league: { settings?: unknown; seasonYear?: number | null }): boolean => hostedCapConfig(league.settings, league.seasonYear) != null;

/**
 * The rows for a season ahead of the salaries on the books: each row from an earlier season at the price
 * the Keeper Preview shows for it then (keeperPreview.projectSheetSalaries), a player past the seasons limit left off.
 * `projected` names the rows it priced and `left` counts the ones it left off. This season and earlier read as stored.
 */
function projectedRows(db: HostedDb, season: number, found: { projected: string[]; left: number }) {
  return async (rows: ContractTerms[], league: any): Promise<ContractTerms[]> => {
    if (!(season >= Number(league.seasonYear)) || !rows.some((c) => Number(c.startSeason) < season)) return rows;
    const rosters = await rosterRowsOf(db, league.id);
    const [facts, finishes] = await Promise.all([keeperFactsFor(db, league, rosters), finishesFor(db, league, resolveKeeperSettings(league.settings))]);
    const none = { via: "unknown" as const, round: null, kept: 0, keptTotal: 0, lockedRound: null };
    const priced = projectSheetSalaries(league.settings, rows.map((c) => ({ playerId: c.playerId, salary: Number(c.salary), startSeason: Number(c.startSeason), facts: facts.get(c.playerId) ?? none, finish: finishes.get(c.playerId) ?? null })), season);
    const out: ContractTerms[] = [];
    for (const c of rows) {
      const p = priced.get(c.playerId);
      if (!p) { out.push(c); continue; }
      if (p.out) { found.left++; continue; }
      found.projected.push(c.playerId);
      out.push({ ...c, salary: p.salary ?? Number(c.salary), startSeason: season });
    }
    return out;
  };
}

/**
 * The seasons a Cap Sheet may be read for: 1990 to 2100, as the app's ?season= has always taken them. A later season is
 * projected one keeper raise per season (projectedRows), so a season without a bound would make one read loop and
 * allocate without end on the one server every league shares.
 */
export const CAP_SHEET_SEASON_MIN = 1990;
export const CAP_SHEET_SEASON_MAX = 2100;
export const capSheetSeasonOk = (season: number): boolean => Number.isInteger(season) && season >= CAP_SHEET_SEASON_MIN && season <= CAP_SHEET_SEASON_MAX;

/**
 * Every sheet for the season, seats masked for `viewer` (Hide Rosters Until the Deadline), with values and kept seasons.
 * A season ahead of the salaries on the books is projected (projectedRows): `projected` is true, `projectedNote` says so
 * and `projectedIds` names the players priced ahead.
 */
export async function capSheetPage(db: HostedDb, league: any, season: number, viewer: LineupViewer) {
  if (!capSheetSeasonOk(season)) throw new DraftEngineError("bad_season", "Name a season");
  const found = { projected: [] as string[], left: 0 };
  const out = await capSheets(db as any, league.id, season, undefined, { contracts: projectedRows(db, season, found) });
  const projected = found.projected.length > 0 || found.left > 0;
  const ids = out.sheets.flatMap((s) => s.contracts.map((c) => c.playerId));
  const values = await valuesFor(league, ids).catch(() => ({}));
  const kept = await keptSeasonsFor(db as any, league, ids);
  // Hide Rosters Until the Deadline: every team's sheet shows; another team's seats wait for their lock.
  const seatOf = await seatMask(db as any, league, viewer, out.sheets.flatMap((s) => s.contracts.map((c) => ({ franchiseId: s.franchiseId, playerId: c.playerId }))));
  const sheets = out.sheets.map((s) => ({ ...s, contracts: s.contracts.map((c) => ({ ...c, slot: seatOf(s.franchiseId, c.playerId, c.slot) })) }));
  return { ...out, sheets, ids, values: values as Record<string, { dollars: number }>, kept, projected, projectedNote: projected ? capSheetProjectedNote(season, found.left) : null, projectedIds: found.projected };
}

// ── Contract leagues: the five-season books and the what-if ──

/** One season of a contract on the books: his cap hit and Frank's value (null where values are off or Frank has none). */
export interface BookCell { season: number; hit: number | null; value: number | null }

export interface BookPlayer {
  playerId: string; name: string; salary: number; years: number; startSeason: number; finalSeason: number;
  /** "3 Years Left", "Final Year", this season; the kept model's words in a kept-model league (contractWords). */
  yearsText: string;
  /** "3 Years, 2027 to 2029"; "Free to Cut" for a floating player in a kept-model league. */
  term: string;
  contractType: string; typeLabel: string;
  seasons: BookCell[];
}

export interface BookTeam { franchiseId: string; name: string; seasons: BookSeason[]; players: BookPlayer[] }

/** Frank's values beside each salary: whether the league shows them, and the words. */
export interface BookValues { on: boolean; head: string; note: string | null }

export interface CapBooksPage {
  season: number;
  seasons: number[];
  capUnit: string;
  /** The longest contract the league signs (a what-if signing's years run 1 to it). */
  maxYears: number;
  /** League totals per season. */
  league: LeagueSeasonTotals[];
  /** Teams by room this season, the most first. */
  teams: BookTeam[];
  values: BookValues;
  /** How to read the books, ready to print. */
  note: string;
}

export const CAP_BOOKS_NOTE = `Each season counts the contracts that cover it at their salary, plus any dead money booked to it. ${SALARY_CARRIED_NOTE} A contract that runs out drops off.`;

/** `basis`: what Frank $ is priced in (keeperOutlook.contractValues): this league's settings, or standard dollars where those cannot be read. */
export const bookValuesOf = (on: boolean, basis?: FrankBasis): BookValues => ({ on, head: CONTRACT_VALUE_HEAD, note: on ? contractValueNote(basis) : null });

/** No values read (the read failed): no dollars, and the standard words. */
export const NO_CONTRACT_VALUES: ContractValues = { byPlayer: new Map(), basis: "standard" };

/**
 * The Cap Sheet's Five Seasons view in a contract league (website and app): every team's books (capYears), each player's
 * hit per season with Frank's value beside it when the league shows values (keeperOutlook.contractValues, in this league's settings). Contract
 * leagues only (no_contracts otherwise).
 */
export async function capBooksPage(db: HostedDb, league: any): Promise<CapBooksPage> {
  const books = await capYears(db, league.id);
  const franchises: any[] = await teamNamesOf(db, league.id);
  const lines = new Map(Object.keys(books.teams).map((fid) => [fid, bookLines(fid, books.contracts, books.cap, books.season, books.seasons.length)]));
  const ids = Array.from(new Set(Array.from(lines.values()).flat().map((l) => l.playerId)));
  const [names, values] = await Promise.all([playerNamesFor(db, ids), contractValues(db, league, ids, books.seasons).catch(() => NO_CONTRACT_VALUES)]);
  const showValues = resolveContracts(league.settings).showValues;
  // The every-player-kept model: each row says what My Team's Contracts panel says (Floating, Locked, Tagged, Minors).
  const kept = keptModel(league.settings);
  const minors = new Set(kept ? books.contracts.filter((c) => minorsSeat(c.slot)).map((c) => c.playerId) : []);
  const teamName = new Map(franchises.map((f) => [String(f.id), String(f.name)]));
  const order = byCapRoom(Object.entries(books.teams).map(([fid, sheets]) => ({ fid, room: sheets[0]?.room ?? 0 })));
  return {
    season: books.season, seasons: books.seasons, capUnit: books.capUnit, maxYears: resolveContracts(league.settings).maxYears, league: books.league, note: CAP_BOOKS_NOTE, values: bookValuesOf(showValues, values.basis),
    teams: order.map(({ fid }) => ({
      franchiseId: fid, name: teamName.get(fid) ?? "Team", seasons: books.teams[fid].map(bookSeasonOf),
      players: (lines.get(fid) ?? []).map((l) => {
        const v = values.byPlayer.get(l.playerId);
        const words = contractWords(l, books.season, { kept, minors: minors.has(l.playerId) });
        return {
          playerId: l.playerId, name: names[l.playerId] ?? l.playerId, salary: l.salary, years: l.years, startSeason: l.startSeason, finalSeason: l.finalSeason,
          yearsText: words.yearsText, term: words.term, contractType: l.contractType, typeLabel: words.typeLabel,
          seasons: books.seasons.map((season, i) => ({ season, hit: l.bySeason[i], value: v?.[i] ?? null })),
        };
      }),
    })),
  };
}

export interface CapWhatIfPage {
  season: number;
  seasons: number[];
  capUnit: string;
  franchiseId: string;
  name: string;
  before: BookSeason[];
  after: BookSeason[];
  others: { franchiseId: string; name: string; before: BookSeason[]; after: BookSeason[] }[];
  notes: string[];
}

/** The what-if as the website and the app print it: one team's books before and after, and the other side of a trade. */
export async function capWhatIfPage(db: HostedDb, league: any, franchiseId: string, scenario: Scenario): Promise<CapWhatIfPage> {
  const r = await capWhatIf(db, league.id, franchiseId, scenario);
  const franchises: any[] = await teamNamesOf(db, league.id);
  const nameOf = (id: string) => franchises.find((f) => String(f.id) === id)?.name ?? "Team";
  return {
    season: r.season, seasons: r.seasons, capUnit: r.capUnit, franchiseId, name: nameOf(franchiseId), before: r.before.map(bookSeasonOf), after: r.after.map(bookSeasonOf),
    others: r.others.map((o) => ({ franchiseId: o.franchiseId, name: nameOf(o.franchiseId), before: o.before.map(bookSeasonOf), after: o.after.map(bookSeasonOf) })), notes: r.notes,
  };
}
