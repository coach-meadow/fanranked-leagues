/**
 * A contract league's Dynasty section on phones, direction B "My Ledger": one team's books
 * first, its contracts grouped by years left with the year boxes under each salary, the stage's job on the rows, and a
 * League view with every team on one line. Pure: the stage the league is in, the year boxes, the groups, the money by
 * season, the League board's columns, cells and sort. The hosted phone screen (client/src/pages/hosted/phone/screens/
 * dynasty) only lays these out; every figure comes from today's reads (GET L/front-office, L/contracts/offseason,
 * L/contracts/arbitration, L/contracts/blind-auction, L/contracts/years, L/picks/values).
 */
import { allocationSteps, arbitrationSettingsOf, type Allocation } from "./arbitration";
import { floatingRow } from "./contracts";
import { CONTRACT_YEARS_UNSET, contractYearOf, contractYearsText } from "./contractMode";
import type { ContractPhaseKey } from "./contractOffseason";
import { fmtMoney, fmtValue } from "./money";
import { plural } from "../words";

// ── The stage ────────────────────────────────────────────────────────────────

/**Before the startup draft, the startup draft or
 * auction live (it lives in the Draft Room), the days to set contract years, the season, the Decision Window,
 * Arbitration, the Rookie Draft live (Draft Room), the blind Free-Agent Auction. `off` is the rest of the offseason
 * (Offseason Trading, the Roster Deadline): drawn as the season is, with the calendar's own words.
 */
export type LedgerStage = "pre" | "draft" | "years" | "in" | "dec" | "arb" | "rookie" | "fa" | "off";

/** A draft as the league read lists it (`/fun` drafts). */
export interface LedgerDraft { id?: string; type?: string | null; status?: string | null; format?: string | null; scheduledAt?: string | null }

/** A draft is on in the Draft Room now. */
export const draftLive = (d: LedgerDraft): boolean => d.status === "active" || d.status === "paused" || d.status === "running";

export interface LedgerStageInput {
  drafts: readonly LedgerDraft[];
  /** The league has a season on the books (the `/fun` read's hasPlayedASeason). */
  playedASeason: boolean;
  /** Off-Season Mode (league.seasonMode.mode). */
  offseason: boolean;
  /** The contract offseason calendar's phase on now (L/contracts/offseason calendar.current). */
  phase: ContractPhaseKey | null;
  /** Deals in the league whose years are still unset, or the viewer's own still open to pick (L/contracts/years). */
  yearsOpen: number;
  /** The Free-Agent Auction runs blind in this section (blindAuctionOn); a live one runs in the Draft Room. */
  blindAuction: boolean;
}

/** Which stage the league is in. A draft live wins (the Draft Room holds it), then years to set, then the calendar. */
export function ledgerStageOf(p: LedgerStageInput): LedgerStage {
  const live = p.drafts.find(draftLive);
  if (live) return live.type === "rookie" ? "rookie" : "draft";
  if (p.yearsOpen > 0) return "years";
  const startupDone = p.drafts.some((d) => d.type !== "rookie" && d.status === "complete");
  if (!p.playedASeason && !startupDone) return "pre";
  if (p.phase === "decision") return "dec";
  if (p.phase === "arbitration") return "arb";
  if (p.phase === "faAuction" && p.blindAuction) return "fa";
  return p.offseason ? "off" : "in";
}

/** The stages that put My Team | League on top. */
export const ledgerHasLeague = (s: LedgerStage): boolean => s !== "pre" && s !== "draft" && s !== "rookie";

/** The stages whose live part is in the Draft Room: the section shows the way in and its own books. */
export const ledgerInRoom = (s: LedgerStage): boolean => s === "draft" || s === "rookie";

/** The startup stages: the books run only as many seasons as the longest deal, and no picks are on them yet. */
export const ledgerStartup = (s: LedgerStage): boolean => s === "pre" || s === "draft" || s === "years";

// ── Year boxes ───────────────────────────────────────────────────────────────

/** A deal as the reads carry it. */
export interface DealTerms { years: number; startSeason: number; contractType?: string | null }

/**
 * A deal's year boxes: one per year of the deal, the first `filled` (played or under way) navy, the rest gray; or one
 * floating box (green) for a floating player under the every-player-kept rules. Null where a deal has no fixed years
 * to draw (years not set yet, or an open-ended deal).
 */
export type YearBoxes = { floating: true; label: string } | { floating: false; n: number; filled: number; label: string };

/**
 * A floating deal: only under the every-player-kept rules (keeperSalaryCap.ts keptModel), a 1-year deal
 * that is not a tag (contracts.ts floatingRow). Classic leagues have none: a 1-year deal, tag or pickup is one navy box.
 */
export const floatingDeal = (c: Pick<DealTerms, "years" | "contractType">, kept: boolean): boolean => kept && floatingRow({ contractType: c.contractType ?? null, years: Number(c.years) });

/** `season`: the season the books are for (the Front Office read's `season`). A deal that already ran out (its last
 *  season before `season`, held for the Decision Window) is all navy. */
export function yearBoxesOf(c: DealTerms, season: number, kept: boolean): YearBoxes | null {
  if (c.contractType === CONTRACT_YEARS_UNSET) return null;
  const n = Math.round(Number(c.years));
  const start = Number(c.startSeason);
  if (!Number.isFinite(n) || n < 1 || !Number.isFinite(start)) return null;
  if (floatingDeal(c, kept)) return { floating: true, label: "Floating" };
  const filled = contractYearOf({ years: n, startSeason: start }, season);
  return { floating: false, n, filled, label: `Year ${filled} of ${n}` };
}

/** The (i) by the contracts heading: what the boxes mean, with the floating line only where the rules float players. */
export function yearBoxLegend(kept: boolean): { title: string; text: string; keys: { boxes: YearBoxes; line: string }[] } {
  return {
    title: "Contract Years",
    text: kept
      ? "Each box is one year of the deal: navy for years played or under way, gray for years to come. One green box is a floating player with no fixed years."
      : "Each box is one year of the deal: navy for years played or under way, gray for years to come.",
    keys: [
      { boxes: { floating: false, n: 3, filled: 2, label: "Year 2 of 3" }, line: "Year 2 of 3: two seasons played or under way, one to come" },
      { boxes: { floating: false, n: 1, filled: 1, label: "Year 1 of 1" }, line: kept ? "A 1-year tag: one season" : "A 1-year deal (a tag, a pickup, or a deal given 1 year)" },
      ...(kept ? [{ boxes: { floating: true, label: "Floating" } as YearBoxes, line: "Floating, no fixed years: he renews each rollover until his team cuts him" }] : []),
    ],
  };
}

// ── Contracts grouped by years left ──────────────────────────────────────────

export interface GroupableDeal { yearsLeft: number; contractType: string; salary: number }
export interface DealGroup<C> { key: string; title: string; sub: string; rows: C[] }

const isRookie = (c: { contractType: string }) => c.contractType === "rookie";
const isPickup = (c: { contractType: string }) => c.contractType === "pickup";

/**
 * A team's contracts in the order a manager plans in: Final Year, 2 Years Left, 3 Years Left (and on), then Rookie
 * Deals and In-Season Pickups; each group biggest salary first, its head "18 Deals · $150". Deals with no years left
 * this season (ran out, waiting on the Decision Window) are left to the caller.
 */
export function dealGroups<C extends GroupableDeal>(contracts: readonly C[], unit = "$"): DealGroup<C>[] {
  const bySalary = (rows: C[]) => rows.slice().sort((a, b) => b.salary - a.salary);
  const sub = (rows: C[]) => countSub(rows.length, "Deal", salaryTotal(rows), unit);
  const standard = contracts.filter((c) => c.yearsLeft >= 1 && !isRookie(c) && !isPickup(c));
  const lefts = Array.from(new Set(standard.map((c) => c.yearsLeft))).sort((a, b) => a - b);
  const groups: DealGroup<C>[] = lefts.map((left) => {
    const rows = bySalary(standard.filter((c) => c.yearsLeft === left));
    return { key: `left${left}`, title: contractYearsText(left), sub: sub(rows), rows };
  });
  const rookies = bySalary(contracts.filter((c) => c.yearsLeft >= 1 && isRookie(c)));
  const pickups = bySalary(contracts.filter((c) => c.yearsLeft >= 1 && isPickup(c)));
  if (rookies.length) groups.push({ key: "rookie", title: "Rookie Deals", sub: sub(rookies), rows: rookies });
  if (pickups.length) groups.push({ key: "pickup", title: "In-Season Pickups", sub: sub(pickups), rows: pickups });
  return groups;
}

/** "Earned $26.2 in 2026": what a player earned in a season, or "" when either is unknown. */
export const earnedText = (earnedLast: number | null | undefined, season: number | null | undefined, unit = "$"): string =>
  (earnedLast != null && season != null ? `Earned ${fmtValue(earnedLast, unit)} in ${season}` : "");

/** A contract row's line under the name: its type (not for a standard deal), the season's Earned, the read's note. */
export function dealDetail(c: { typeLabel?: string | null; contractType: string; note?: string | null; earnedLast?: number | null }, earnedSeason: number | null, unit = "$"): string {
  return [c.contractType !== "standard" ? c.typeLabel ?? "" : "", earnedText(c.earnedLast, earnedSeason, unit), c.note ?? ""].filter(Boolean).join(" · ");
}

/** The salaries of a list of players added up. */
export const salaryTotal = (rows: readonly { salary?: number | null }[]): number => rows.reduce((s, c) => s + (Number(c.salary) || 0), 0);

/** A group head's count: "23 Players · $258", "1 Player". */
export const countSub = (n: number, word: string, total?: number | null, unit = "$"): string => `${plural(n, word)}${total != null ? ` · ${fmtMoney(total, unit)}` : ""}`;

/** The deals in the league whose years are still to be set. */
export const unsetDealCount = (teams: readonly { contracts: readonly { contractType: string }[] }[]): number =>
  teams.reduce((n, t) => n + t.contracts.filter((c) => c.contractType === CONTRACT_YEARS_UNSET).length, 0);

/** A team's biggest contracts still on its books (or, while years are set, still to get their years), salary first. */
export function topContracts<C extends { salary: number; yearsLeft: number; contractType: string }>(contracts: readonly C[], n: number, withUnset = false): C[] {
  return contracts.filter((c) => c.yearsLeft >= 1 || (withUnset && c.contractType === CONTRACT_YEARS_UNSET)).slice().sort((a, b) => b.salary - a.salary).slice(0, n);
}

/** The deals that end after this season (not the 1-year pickups), biggest first: the in-season What to Do list. */
export function endingDeals<C extends { salary: number; yearsLeft: number; contractType: string }>(contracts: readonly C[], n = 5): C[] {
  return contracts.filter((c) => c.yearsLeft === 1 && !isPickup(c)).slice().sort((a, b) => b.salary - a.salary).slice(0, n);
}

/** Dead money on the books this season, one line: "Cut: Nolan Arenado $4 · Retained: $3". */
export function deadMoneyLine(charges: readonly { label: string; name?: string | null; bySeason: readonly number[] }[], unit = "$"): string {
  return charges.filter((c) => (c.bySeason[0] ?? 0) > 0).map((c) => `${c.label}: ${c.name ? `${c.name} ` : ""}${fmtMoney(c.bySeason[0], unit)}`).join(" · ");
}

/** While years are set, a team opened on the League board: everyone (your own) or its top `n` by salary, and the line
 *  over them ("Your 25 Players · 8 Set", "Top 8 by Salary · 3 of 25 Set", "Top 8 by Salary · Done"). */
export function yearsSetOpened<C extends { salary: number; contractType: string }>(contracts: readonly C[], mine: boolean, n: number): { what: string; rows: C[] } {
  const list = contracts.slice().sort((a, b) => b.salary - a.salary);
  const set = list.filter((c) => c.contractType !== CONTRACT_YEARS_UNSET).length;
  const rows = mine ? list : list.slice(0, n);
  const what = mine ? `Your ${plural(list.length, "Player")} · ${set} Set` : `Top ${rows.length} by Salary · ${list.length && set === list.length ? "Done" : `${set} of ${list.length} Set`}`;
  return { what, rows };
}

/** A years button: "1 Year" (or "Float" under the every-player-kept rules), "2 Years". */
export const yearChoiceLabel = (years: number, kept: boolean): string => (years === 1 ? (kept ? "Float" : "1 Year") : `${years} Years`);

/** What a player's years read as on his row: "Years Not Set" until picked, then "Floating" or "3 Years". */
export const pickedYearsText = (years: number | null | undefined): string => (years == null ? "Years Not Set" : years === 1 ? "Floating" : `${years} Years`);

// ── Money by season: the strip under the team and the Seasons table ─────────

export interface LedgerSeason { season: number; room: number; used: number; players: number; salaries?: number; value?: number | null }

/** A room this tight reads red on the strip and the League board. */
export const TIGHT_ROOM = 5;

export interface StripCell { season: number; value: string; label: string; on: boolean; tight: boolean }

/**
 * The strip of money by season under the team switcher: cap room each season with its deal count, four seasons; a
 * startup league shows as many seasons as the longest deal, its budget then the cap before the draft, its room while
 * years are set.
 */
export function ledgerStrip(seasons: readonly LedgerSeason[], stage: LedgerStage, maxYears: number, hasDeals: boolean, unit = "$"): StripCell[] {
  const n = ledgerStartup(stage) ? Math.max(1, maxYears) : 4;
  return seasons.slice(0, n).map((s, i) => {
    const label = !hasDeals && (stage === "pre" || stage === "draft") ? (i === 0 ? "Budget" : "Cap") : stage === "years" ? "Room" : plural(s.players, "Deal");
    return { season: s.season, value: fmtMoney(s.room, unit), label, on: i === 0, tight: hasDeals && s.room < TIGHT_ROOM };
  });
}

/** The Seasons tab: Season, Used, Room, Deals, and Frank $ on your own when the league shows values. */
export function seasonsTable(seasons: readonly LedgerSeason[], o: { values: boolean; unit?: string }): { head: string[]; rows: string[][] } {
  const unit = o.unit ?? "$";
  const head = ["Season", "Used", "Room", "Deals", ...(o.values ? ["Frank $"] : [])];
  const rows = seasons.map((s) => [String(s.season), fmtMoney(s.used, unit), fmtMoney(s.room, unit), String(s.players), ...(o.values ? [fmtValue(s.value ?? null, unit)] : [])]);
  return { head, rows };
}

/** The tabs under the stage line: Contracts and Seasons, then Up for Bid, Pool or Prospects when the stage has one, then
 *  Picks. Another team's ledger has Players and Seasons. */
export function ledgerViews(o: { other: boolean; stage: LedgerStage; pool: boolean; picks: boolean }): { id: string; label: string }[] {
  if (o.other) return [{ id: "players", label: "Players" }, { id: "seasons", label: "Seasons" }];
  return [
    { id: "players", label: "Contracts" }, { id: "seasons", label: "Seasons" },
    ...(o.pool ? [{ id: "pool", label: o.stage === "fa" ? "Up for Bid" : o.stage === "rookie" ? "Prospects" : "Pool" }] : []),
    ...(o.picks ? [{ id: "picks", label: "Picks" }] : []),
  ];
}

// ── The League view: every team on one line ─────────────────────────────────

export interface BoardCol { key: string; label: string; width: number }
export interface BoardCell { text: string; sort: number | null; tone?: "dn" | "up" | null; word?: boolean }
export interface BoardRow { id: string; name: string; me: boolean; cells: Record<string, BoardCell> }
export interface Board { what: string; info: string; cols: BoardCol[]; rows: BoardRow[] }
export type BoardDir = "d" | "a";
export interface BoardSort { key: string; dir: BoardDir }

/** A team on the board, as the Front Office read carries it. */
export interface BoardTeam {
  franchiseId: string; name: string; mine: boolean;
  seasons: readonly LedgerSeason[];
  contracts: readonly { contractType: string }[];
  slotsOpen: number; slotsTotal: number; openSpots: number;
}

/** The stage's own column, worked out by the screen from the stage's read: a count, or dollars. */
export interface BoardExtra { col: BoardCol; cell: (t: BoardTeam) => BoardCell }

const DEFAULT_W = 58;

/** "Done" when none of a team's deals is unset, else how many have their years ("8 of 25"). */
export function yearsSetCell(contracts: readonly { contractType: string }[]): BoardCell {
  const total = contracts.length;
  const set = contracts.filter((c) => c.contractType !== CONTRACT_YEARS_UNSET).length;
  if (total > 0 && set === total) return { text: "Done", sort: total + 1, tone: "up", word: true };
  return { text: `${set} of ${total}`, sort: set, word: true };
}

/**
 * The League board for a contract league: the stage's own columns first, then the money by season (cap room, or while
 * years are set the dollars each team has committed through each season so far), then Deals and Slots. Stat or money
 * columns keep the site's order.
 */
export function contractBoard(o: { teams: readonly BoardTeam[]; seasons: readonly number[]; stage: LedgerStage; maxYears: number; extras?: readonly BoardExtra[]; unit?: string }): Board {
  const unit = o.unit ?? "$";
  const years = o.stage === "years";
  const ss = o.seasons.slice(0, years ? Math.max(1, o.maxYears) : 4);
  const extras = o.extras ?? [];
  const cols: BoardCol[] = [
    ...(years ? [{ key: "set", label: "Years Set", width: 76 }] : []),
    ...extras.map((x) => x.col),
    ...ss.map((s, i) => ({ key: `s${i}`, label: String(s), width: DEFAULT_W })),
    ...(years ? [] : [{ key: "deals", label: "Deals", width: DEFAULT_W }, { key: "slots", label: "Slots", width: 62 }]),
  ];
  const rows: BoardRow[] = o.teams.map((t) => {
    const cells: Record<string, BoardCell> = {};
    if (years) cells.set = yearsSetCell(t.contracts);
    for (const x of extras) cells[x.col.key] = x.cell(t);
    ss.forEach((_, i) => {
      const s = t.seasons[i];
      if (!s) { cells[`s${i}`] = { text: "-", sort: null }; return; }
      const v = years ? s.salaries ?? s.used : s.room;
      cells[`s${i}`] = { text: fmtMoney(v, unit), sort: v, tone: !years && v < TIGHT_ROOM ? "dn" : null };
    });
    if (!years) {
      const n = t.seasons[0]?.players ?? 0;
      cells.deals = { text: String(n), sort: n };
      cells.slots = { text: `${t.slotsOpen} of ${t.slotsTotal}`, sort: t.slotsOpen };
    }
    return { id: t.franchiseId, name: t.name, me: t.mine, cells };
  });
  const what = years ? "Years Set and $ Committed" : "Cap Room by Season";
  const info = years
    ? "Years Set is how many of each team's players have their years so far; Done is every one. Each season is the salary that team has signed through it so far: every player counts in the first season, and only the players given more years count after it."
    : "Each team's cap room for each season: the cap less salaries and dead money. Deals is the count signed for the first season; Slots is the multi-year slots still open.";
  return { what, info, cols, rows };
}

/** The board's sort: the chosen head, else the first column; biggest first, a tap on the same head flips it. A team with
 *  no figure sorts below every figure; ties go by name. */
export function sortBoard(rows: readonly BoardRow[], sort: BoardSort): BoardRow[] {
  const nv = (x: number | null | undefined) => (x == null ? -1e12 : x);
  return rows.slice().sort((a, b) => {
    const x = nv(a.cells[sort.key]?.sort), y = nv(b.cells[sort.key]?.sort);
    return (sort.dir === "d" ? y - x : x - y) || a.name.localeCompare(b.name);
  });
}

/** The sort in effect: the one chosen when its column is on the board, else the first column, biggest first. */
export const boardSortOf = (board: Pick<Board, "cols">, chosen: BoardSort | null): BoardSort => (chosen && board.cols.some((c) => c.key === chosen.key) ? chosen : { key: board.cols[0]?.key ?? "", dir: "d" });

/** A tap on a head: the same head flips it, another head sorts by it biggest first. */
export const nextBoardSort = (cur: BoardSort, key: string): BoardSort => (cur.key === key ? { key, dir: cur.dir === "d" ? "a" : "d" } : { key, dir: "d" });

// ── The stage's own columns ──────────────────────────────────────────────────

/** Decision Window: the decisions each team still owes (L/contracts/offseason `owed`). */
export function decisionsLeftExtra(owed: readonly { teamId?: string | null; count: number }[]): BoardExtra {
  const by = new Map(owed.map((o) => [o.teamId ?? "", o.count]));
  return { col: { key: "left", label: "Left", width: 54 }, cell: (t) => { const n = by.get(t.franchiseId) ?? 0; return { text: String(n), sort: n }; } };
}

/** Arbitration: the dollars you put on each other team (L/contracts/arbitration: each player's `mine`); a team you still
 *  owe its least (the read's `owed`) reads red. Your own team is a dash: no other team's dollars show until it closes. */
export function arbitrationExtra(teams: readonly { teamId: string; owed?: number | null; players?: readonly { mine?: number | null }[] }[], unit = "$"): BoardExtra {
  const by = new Map(teams.map((t) => [t.teamId, t]));
  return { col: { key: "arb", label: "From You", width: 66 }, cell: (t) => {
    const a = by.get(t.franchiseId);
    if (t.mine || !a) return { text: "-", sort: null };
    const n = arbitrationTeamSum(a.players ?? []);
    return { text: fmtMoney(n, unit), sort: n, tone: (Number(a.owed) || 0) > 0 ? "dn" : null };
  } };
}

/** The blind Free-Agent Auction: lots each team has won (L/contracts/blind-auction `closed`), then its open spots. */
export function auctionExtras(closed: readonly { winner?: { franchiseId?: string | null } | null }[]): BoardExtra[] {
  const won = new Map<string, number>();
  for (const l of closed) { const id = l.winner?.franchiseId; if (id) won.set(id, (won.get(id) ?? 0) + 1); }
  return [
    { col: { key: "won", label: "Won", width: 50 }, cell: (t) => { const n = won.get(t.franchiseId) ?? 0; return { text: String(n), sort: n }; } },
    { col: { key: "spots", label: "Spots", width: 54 }, cell: (t) => ({ text: String(t.openSpots), sort: t.openSpots }) },
  ];
}

// ── Arbitration on another team's ledger ────────────────────────────────────

/** A $ stepper on another team's player in the Arbitration read: your allocations as the read carries them (each
 *  player's `mine`), run through the arbitration owner's own check (arbitration.ts allocationSteps). The server checks
 *  every amount again. */
export function arbitrationStepOf(settings: unknown, teams: readonly { teamId: string; players?: readonly { playerId: string; salary?: number | null; mine?: number | null }[] }[], me: string, playerId: string): { less: boolean; more: boolean; down: number; up: number } {
  const owner = new Map<string, string>();
  const salary = new Map<string, number>();
  const existing: Allocation[] = [];
  for (const t of teams) for (const p of t.players ?? []) {
    owner.set(p.playerId, t.teamId);
    salary.set(p.playerId, Number(p.salary) || 0);
    if ((Number(p.mine) || 0) > 0) existing.push({ fromFranchiseId: me, playerId: p.playerId, amount: Number(p.mine) });
  }
  return allocationSteps(arbitrationSettingsOf(settings), existing, { fromFranchiseId: me, playerId }, (id) => owner.get(id) ?? null, { salaryOf: (id) => salary.get(id) ?? 0 });
}

/** A blind bid's salary stepper: a dollar at a time, between the auction's least bid and your top bid. */
export function bidStep(salary: number, minBid: number, topBid: number): { salary: number; less: boolean; more: boolean; down: number; up: number } {
  const clamp = (n: number) => Math.max(minBid, Math.min(topBid, n));
  const at = clamp(salary);
  return { salary: at, less: at > minBid, more: at < topBid, down: clamp(salary - 1), up: clamp(salary + 1) };
}

/** Your dollars on one team (the sum of `mine` over its players). */
export const arbitrationTeamSum = (players: readonly { mine?: number | null }[]): number => players.reduce((s, p) => s + (Number(p.mine) || 0), 0);

// ── Picks ────────────────────────────────────────────────────────────────────

