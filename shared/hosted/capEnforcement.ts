/**
 * Cap enforcement (dynasty build plan 3.4). Pure rules shared by the
 * engines and the screens:
 *   hard   a move that leaves a team over the cap is refused
 *   soft   the move goes through and the overage is taxed next season
 *   none   the cap sheet is a report only
 * plus the floor (teams under it cannot shed salary in season), the cap
 * check on every team in a trade, and retained salary a giver keeps in a
 * deal.
 */
import { buildCapSheet, type ContractTerms, type LedgerEntry, type HostedCapSettings, type CapSheet, type ActiveCapBooks } from "./contracts";
import { capSectionOf } from "./keeperSalaryCap";
import { fmtMoney } from "./money";
import { fieldAt } from "./jsonRead";
import { benchIsReserve, type ReserveRoster } from "./rosterSlots";

export type EnforcementMode = "hard" | "soft" | "none";
export interface EnforcementSettings {
  mode: EnforcementMode;
  /** Soft cap: tax on the overage, percent, booked against next season's cap. */
  luxuryTaxPct: number;
  /** In season a team under the floor may not drop or trade away salary. */
  floorEnforced: boolean;
  /** Most of a traded player's salary the giver may keep, percent. */
  maxRetainedPct: number;
  /** Seasons a giver may keep paying. */
  maxRetainedSeasons: number;
  /** Ottoneu rule: a cut player's dead money comes off the cutting team's books when
   *  another team picks him up in the same season.
   */
  cutPenaltyClears: boolean;
  /** Ottoneu loans: cap space traded for the current season is a loan that ends with the
   *  season, so it never rides along in cap rollover on either side.
   */
  capLoans: boolean;
}
export const DEFAULT_ENFORCEMENT: EnforcementSettings = { mode: "hard", luxuryTaxPct: 100, floorEnforced: false, maxRetainedPct: 50, maxRetainedSeasons: 2, cutPenaltyClears: false, capLoans: false };

export function resolveEnforcement(settings: unknown): EnforcementSettings {
  const cap = capSectionOf(settings);
  const e: Partial<EnforcementSettings> = cap.enabled ? cap.enforcement : {};
  return {
    mode: e.mode === "soft" || e.mode === "none" ? e.mode : "hard",
    luxuryTaxPct: Number.isFinite(Number(e.luxuryTaxPct)) ? Math.max(0, Number(e.luxuryTaxPct)) : DEFAULT_ENFORCEMENT.luxuryTaxPct,
    floorEnforced: typeof e.floorEnforced === "boolean" ? e.floorEnforced : DEFAULT_ENFORCEMENT.floorEnforced,
    maxRetainedPct: Number.isFinite(Number(e.maxRetainedPct)) ? Math.max(0, Math.min(100, Number(e.maxRetainedPct))) : DEFAULT_ENFORCEMENT.maxRetainedPct,
    maxRetainedSeasons: Number.isFinite(Number(e.maxRetainedSeasons)) ? Math.max(0, Math.min(10, Number(e.maxRetainedSeasons))) : DEFAULT_ENFORCEMENT.maxRetainedSeasons,
    cutPenaltyClears: e.cutPenaltyClears === true,
    capLoans: e.capLoans === true,
  };
}

export function validateEnforcement(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "object") return "cap.enforcement must be an object";
  const mode = fieldAt(v, "mode");
  if (mode != null && !(["hard", "soft", "none"] as unknown[]).includes(mode)) return "cap.enforcement.mode must be hard, soft or none";
  const luxuryTaxPct = fieldAt(v, "luxuryTaxPct");
  if (luxuryTaxPct != null && !(typeof luxuryTaxPct === "number" && luxuryTaxPct >= 0)) return "cap.enforcement.luxuryTaxPct must be >= 0";
  const floorEnforced = fieldAt(v, "floorEnforced");
  if (floorEnforced != null && typeof floorEnforced !== "boolean") return "cap.enforcement.floorEnforced must be boolean";
  const maxRetainedPct = fieldAt(v, "maxRetainedPct");
  if (maxRetainedPct != null && !(typeof maxRetainedPct === "number" && maxRetainedPct >= 0 && maxRetainedPct <= 100)) return "cap.enforcement.maxRetainedPct must be 0-100";
  const maxRetainedSeasons = fieldAt(v, "maxRetainedSeasons");
  if (maxRetainedSeasons != null && !(typeof maxRetainedSeasons === "number" && Number.isInteger(maxRetainedSeasons) && maxRetainedSeasons >= 0 && maxRetainedSeasons <= 10)) return "cap.enforcement.maxRetainedSeasons must be 0-10";
  const cutPenaltyClears = fieldAt(v, "cutPenaltyClears");
  if (cutPenaltyClears != null && typeof cutPenaltyClears !== "boolean") return "cap.enforcement.cutPenaltyClears must be boolean";
  const capLoans = fieldAt(v, "capLoans");
  if (capLoans != null && typeof capLoans !== "boolean") return "cap.enforcement.capLoans must be boolean";
  return null;
}

/** Luxury tax a team owes on a sheet: the overage times the rate, soft cap only. */
export function luxuryTaxFor(sheet: Pick<CapSheet, "room">, e: EnforcementSettings): number {
  if (e.mode !== "soft" || sheet.room >= 0 || e.luxuryTaxPct <= 0) return 0;
  return Math.round(-sheet.room * e.luxuryTaxPct / 100 * 100) / 100;
}

/** The league chat line once a season's luxury tax is booked against the next season. */
export const luxuryTaxBookedLine = (againstSeason: number): string => `Luxury tax booked against ${againstSeason} for every team over the cap.`;

/** A hard cap's refusal of a manager's move, in words, with what the team would be over by. */
export const capOverRefusal = (over: number, unit = "$"): string =>
  `That move would put the team ${fmtMoney(Math.round(over * 100) / 100, unit)} over the cap. This league blocks moves that go over the cap, so make room under the cap first.`;

/** The same refusal in a league with two caps, naming the one it breaks: the Team Salary Cap. */
export const teamCapOverRefusal = (over: number, unit = "$"): string =>
  `That move would put the team ${fmtMoney(Math.round(over * 100) / 100, unit)} over the Team Salary Cap. This league blocks moves that go over a cap, so make room under it first.`;

/**
 * The Active Roster Cap's refusal, with where the move leaves the active roster: "This move puts your
 * Active Roster at $362 of the $350 Active Roster Cap, $12 over."
 */
export const activeCapRefusal = (used: number, cap: number, unit = "$"): string => {
  const m = (n: number) => fmtMoney(Math.round(n * 100) / 100, unit);
  return `This move puts your Active Roster at ${m(used)} of the ${m(cap)} Active Roster Cap, ${m(used - cap)} over. Move a player to a reserve spot or drop one first.`;
};

/** The legality line for a team over the Active Roster Cap: "$12 over the $350 Active Roster Cap". */
export const activeCapOverLine = (over: number, cap: number, unit = "$"): string => `${unit}${Math.round(over * 100) / 100} over the ${unit}${cap} Active Roster Cap`;

/** A trade's line for a team it leaves over the Active Roster Cap: "Team B would be $12 over the $350 Active Roster Cap". */
export const activeCapTradeLine = (team: string, over: number, cap: number, unit = "$"): string => `${team} would be ${activeCapOverLine(over, cap, unit)}`;

/**
 * Does adding `salary` to a team with `room` pass? Hard cap refuses, in words; soft and none allow. `active`: the team's
 * Active Roster Cap books before the add, where the league has one; the added player lands on the active roster, so his
 * salary must fit under that cap too.
 */
export function addAllowed(e: EnforcementSettings, room: number, salary: number, unit = "$", active?: ActiveCapBooks | null): { ok: boolean; reason: string | null } {
  if (e.mode !== "hard") return { ok: true, reason: null };
  if (room < salary) return { ok: false, reason: active ? teamCapOverRefusal(salary - room, unit) : capOverRefusal(salary - room, unit) };
  if (active && active.room < salary) return { ok: false, reason: activeCapRefusal(active.used + salary, active.cap, unit) };
  return { ok: true, reason: null };
}

/**
 * The room a team's next add or claim must fit, as claim lists and the trade screen print it: under a hard
 * cap with an Active Roster Cap, the tighter of the two rooms, since a player added lands on the active roster. The team
 * cap's room everywhere else.
 */
export function roomUnderCaps(e: Pick<EnforcementSettings, "mode">, s: Pick<CapSheet, "room" | "active">, reserve?: ReserveRoster): number {
  // A league that counts the Bench as reserve: an add lands off the active roster, so the team cap's room.
  if (reserve && benchIsReserve(reserve)) return s.room;
  return e.mode === "hard" && s.active ? Math.min(s.room, s.active.room) : s.room;
}

/**
 * Hard cap on a move that changes how much of a salary counts: a player back from the IL or up from the Minors, where his salary counts in full again, or a move
 * between reserve spots. The team's sheet before the move and after it: refused when the team ends over the cap and
 * worse off than before. A move that lowers the team's cap total, or keeps it, always passes, so a team already over
 * can still shed salary. Soft and report-only caps never refuse.
 * The Active Roster Cap is checked the same way: a player brought up from a reserve spot puts his full salary
 * on the active roster, so a move that leaves the active roster over its cap, and further over than before, is refused;
 * a swap that sends as much salary down as it brings up passes.
 */
export function capMoveProblem(e: EnforcementSettings, before: Pick<CapSheet, "room" | "active">, after: Pick<CapSheet, "room" | "active">, unit = "$"): string | null {
  if (e.mode !== "hard") return null;
  if (after.room < 0 && after.room < before.room) return after.active ? teamCapOverRefusal(-after.room, unit) : capOverRefusal(-after.room, unit);
  const a = after.active, b = before.active;
  if (a && a.room < 0 && (!b || a.room < b.room)) return activeCapRefusal(a.used, a.cap, unit);
  return null;
}

/**
 * The enforcement a move meets today: a contract league's hard cap is soft until its Free-Agent Auction, so `softUntil` (that day, ISO) passes everything before it. Null: no such day.
 */
export function enforcementOn(e: EnforcementSettings, softUntil: string | null, today: string): EnforcementSettings {
  return e.mode === "hard" && softUntil != null && today < softUntil ? { ...e, mode: "none" } : e;
}

/**
 * A team's cap sheet once a player it holds is released (replay finding F7, Oct 16 2026): his contract comes off
 * the books and the dead money his release books (season -> amount) lands on the ledger, as the release writes it.
 * A waiver award with a drop decides the cap on this sheet before anything moves. `release` null = no drop.
 */
export function sheetAfterRelease(franchiseId: string, contracts: ContractTerms[], ledger: LedgerEntry[], cap: HostedCapSettings, season: number, release: { playerId: string; deadMoney: Record<string, number> } | null): CapSheet {
  const after = release ? booksAfterRelease(franchiseId, contracts, ledger, release) : { contracts, ledger };
  return buildCapSheet(franchiseId, after.contracts, after.ledger, cap, season);
}

/** The books that sheet is built from: the released player's contract gone and his dead money on the ledger. */
export function booksAfterRelease(franchiseId: string, contracts: ContractTerms[], ledger: LedgerEntry[], release: { playerId: string; deadMoney: Record<string, number> }): { contracts: ContractTerms[]; ledger: LedgerEntry[] } {
  const left = contracts.filter((c) => !(c.franchiseId === franchiseId && c.playerId === release.playerId));
  const dead: LedgerEntry[] = Object.entries(release.deadMoney).filter(([, amount]) => amount > 0).map(([s, amount]) => ({ franchiseId, season: Number(s), entryType: "dead_cap", amount }));
  return { contracts: left, ledger: [...ledger, ...dead] };
}

/** Floor: may a team shed `salary` in season? */
export function shedAllowed(e: EnforcementSettings, used: number, floor: number, salary: number, inSeason: boolean): { ok: boolean; reason: string | null } {
  if (!e.floorEnforced || !inSeason || floor <= 0) return { ok: true, reason: null };
  if (used - salary >= floor) return { ok: true, reason: null };
  return { ok: false, reason: `that would put the team under the ${floor} floor` };
}

export interface TradeAssetLike { from: string; to: string; kind: string; playerId?: string; amount?: number; retainPct?: number; retainSeasons?: number; season?: number }

/**
 * Retained-salary terms on a traded player are within the league's limits. `yearsLeft` (contract mode, step 2b): the
 * seasons left on his deal this season, the longest the sending team may keep paying.
 */
export function retainProblem(e: EnforcementSettings, a: TradeAssetLike, yearsLeft?: number | null): string | null {
  const pct = Number(a.retainPct ?? 0);
  if (pct <= 0) return null;
  // 0 seasons (or 0%) turns retained salary off, as the Rules tab says: salary moves with the player.
  if (e.maxRetainedPct <= 0 || e.maxRetainedSeasons <= 0) return "this league does not allow retained salary; salary moves with the player";
  if (pct > e.maxRetainedPct) return `a giver may keep at most ${e.maxRetainedPct}% of a traded salary`;
  const seasons = Number(a.retainSeasons ?? 1);
  if (!Number.isInteger(seasons) || seasons < 1 || seasons > e.maxRetainedSeasons) return `retained salary runs 1 to ${e.maxRetainedSeasons} season${e.maxRetainedSeasons === 1 ? "" : "s"}`;
  if (yearsLeft != null && a.retainSeasons != null && seasons > Math.max(1, yearsLeft)) return `His deal has ${yearsLeft <= 1 ? "1 season" : `${yearsLeft} seasons`} left, so salary can be kept for at most that long.`;
  return null;
}

/**
 * The last season the sending team keeps paying a retained share: its `retainSeasons` from this season, or (none sent,
 * contract mode) the rest of his deal up to the league's limit. `yearsLeft` null: one season, the old default.
 */
export function retainedThroughSeason(a: Pick<TradeAssetLike, "retainSeasons">, season: number, e: Pick<EnforcementSettings, "maxRetainedSeasons">, yearsLeft?: number | null): number {
  const left = yearsLeft != null ? Math.max(1, yearsLeft) : 1;
  const seasons = a.retainSeasons != null ? Math.max(1, Number(a.retainSeasons)) : Math.max(1, Math.min(left, e.maxRetainedSeasons || 1));
  return season + Math.min(seasons, yearsLeft != null ? left : seasons) - 1;
}

/** A traded player's retained share as the deal reads it (no contract read): "50% of his salary stays with the sending team for the rest of his deal." */
export function retainedAssetLine(pct: number, seasons: number | null | undefined): string {
  const n = seasons != null ? Math.max(1, Number(seasons)) : null;
  return `${pct}% of his salary stays with the sending team ${n == null ? "for the rest of his deal" : n === 1 ? "for this season" : `for ${n} seasons`}.`;
}

/** Cap loans (contract mode, step 2b): this season's cap space, traded only while the season is on. */
export const CAP_LOAN_THIS_SEASON = "A cap loan is for this season only.";
export const CAP_LOAN_BETWEEN_SEASONS = "Cap loans are made during the season, not between seasons.";
/** Why this cap space cannot move as a loan, or null. `inSeason`: Season Start to Season End. */
export function capLoanProblem(p: { loans: boolean; assetSeason: number; season: number; inSeason: boolean }): string | null {
  if (!p.loans) return null;
  if (p.assetSeason !== p.season) return CAP_LOAN_THIS_SEASON;
  if (!p.inSeason) return CAP_LOAN_BETWEEN_SEASONS;
  return null;
}

/** Cap space a team has gained (or, below 0, sent) by trade in one season. */
export const capSpaceNet = (ledger: readonly LedgerEntry[], franchiseId: string, season: number): number =>
  Math.round(ledger.reduce((n, e) => (e.franchiseId !== franchiseId || Number(e.season) !== season ? n
    : e.entryType === "cap_trade_in" ? n + Number(e.amount) : e.entryType === "cap_trade_out" ? n - Number(e.amount) : n), 0) * 100) / 100;

/** What the limit means against the league's cap, for League Settings: "Cap space trades keep a team between $460 and $540. "; "" without either. */
export const capSpaceRange = (limit: number, amount: number | null | undefined): string =>
  limit > 0 && Number(amount) > 0 ? `Cap space trades keep a team between ${fmtMoney(Math.max(0, Number(amount) - limit))} and ${fmtMoney(Number(amount) + limit)}. ` : "";

/**
 * The Cap Space Trade Limit (transactions.capSpaceLimitOf): the first team a deal's cap space would move further from
 * its own cap than the limit, in one season, or null. A team already past it (the limit came later) may still trade
 * back toward its cap.
 */
export function capSpaceLimitProblem(limit: number, ledger: readonly LedgerEntry[], assets: readonly TradeAssetLike[], season: number, nameOf: (id: string) => string, unit = "$"): string | null {
  if (!(limit > 0)) return null;
  const moved = assets.filter((a) => a.kind === "cap_space" && Number(a.amount) > 0);
  const cents = (n: number) => Math.round(n * 100) / 100;
  for (const s of Array.from(new Set(moved.map((a) => Number(a.season ?? season))))) {
    const list = moved.filter((a) => Number(a.season ?? season) === s);
    for (const id of Array.from(new Set(list.flatMap((a) => [a.from, a.to])))) {
      const before = capSpaceNet(ledger, id, s);
      const after = cents(before + list.reduce((n, a) => n + (a.to === id ? Number(a.amount) : 0) - (a.from === id ? Number(a.amount) : 0), 0));
      if (Math.abs(after) <= limit || Math.abs(after) <= Math.abs(before)) continue;
      return `${nameOf(id)} would be ${fmtMoney(Math.abs(after), unit)} ${after > 0 ? "up" : "down"} in cap space from trades for ${s}. The league's limit is ${fmtMoney(limit, unit)} either way.`;
    }
  }
  return null;
}

/**
 * Every involved team's cap sheet after a trade: players change hands
 * (with retained shares), cap space moves, then the same sheet math. `throughOf` (contract mode): the last season a
 * retained share runs (retainedThroughSeason over his deal); without it, the asset's own seasons. A drop in the deal
 * (TR11) takes his contract off the dropping team's books and books the dead money his release would (`dropDeadMoney`:
 * player id -> season -> amount, as releaseCapEffect reads it), so a deal that fits only after its drop passes. A traded
 * player counts on the bench, where the trade puts him, so his full salary is what the receiving team takes on.
 */
export function sheetsAfterTrade(contracts: ContractTerms[], ledger: LedgerEntry[], cap: HostedCapSettings, season: number, assets: TradeAssetLike[], throughOf?: (a: TradeAssetLike) => number, dropDeadMoney?: Record<string, Record<string, number>>): Map<string, CapSheet> {
  const moved = contracts.map((c) => ({ ...c, retained: [...(c.retained ?? [])] }));
  const led = [...ledger];
  for (const a of assets) {
    if (a.kind === "player" && a.playerId) {
      const c = moved.find((x) => x.playerId === a.playerId);
      if (!c) continue;
      c.franchiseId = a.to;
      // He lands on the new team's bench (executeTradeTx), so IL relief or a Minors share he had stays behind (CO10).
      c.slot = "bench";
      // Traded back to a team that retained a share: it carries the whole deal again.
      c.retained = c.retained.filter((r) => r.franchiseId !== a.to);
      const pct = Number(a.retainPct ?? 0);
      if (pct > 0) c.retained.push({ franchiseId: a.from, pct, throughSeason: throughOf ? throughOf(a) : season + Math.max(1, Number(a.retainSeasons ?? 1)) - 1 });
    } else if (a.kind === "cap_space" && a.amount) {
      // Trade engine plan 1.2: cap space moves in the season the asset names.
      const s = Number(a.season ?? season);
      led.push({ franchiseId: a.from, season: s, entryType: "cap_trade_out", amount: Number(a.amount) });
      led.push({ franchiseId: a.to, season: s, entryType: "cap_trade_in", amount: Number(a.amount) });
    } else if (a.kind === "drop" && a.playerId) {
      const i = moved.findIndex((x) => x.playerId === a.playerId && x.franchiseId === a.from);
      if (i >= 0) moved.splice(i, 1);
      for (const [s, amount] of Object.entries(dropDeadMoney?.[a.playerId] ?? {})) if (amount > 0) led.push({ franchiseId: a.from, season: Number(s), entryType: "dead_cap", amount });
    }
  }
  const teams = Array.from(new Set(assets.filter((a) => a.kind !== "drop").flatMap((a) => [a.from, a.to])));
  return new Map(teams.map((id) => [id, buildCapSheet(id, moved, led, cap, season)]));
}

/**
 * Hard cap: the teams a trade would leave over the cap. With the before sheets (`floor.before`), a team already over
 * may still make a trade that does not add to its overage, such as one that sheds salary. With `floor`, the floor rule too: in season a team with the floor enforced may not trade salary
 * away and land under it. A team already under that takes on salary passes; the rule is about shedding, like
 * shedAllowed.
 */
export function tradeCapProblems(e: EnforcementSettings, after: Map<string, CapSheet>, names: (id: string) => string, unit: string, floor?: { before: Map<string, CapSheet>; inSeason: boolean }): string[] {
  return tradeCapIssues(e, after, names, unit, floor).map((i) => i.text);
}

/**
 * tradeCapProblems as data (respec Must Fix 6): which team, which rule (`over` the cap, `activeOver` the Active Roster
 * Cap, `under` the floor), by how much, the sentence, and the fix the trade builder shows beside it.
 */
export interface TradeCapIssue { franchiseId: string; rule: "over" | "activeOver" | "under"; amount: number; text: string; fix: string }
export function tradeCapIssues(e: EnforcementSettings, after: Map<string, CapSheet>, names: (id: string) => string, unit: string, floor?: { before: Map<string, CapSheet>; inSeason: boolean }): TradeCapIssue[] {
  const out: TradeCapIssue[] = [];
  const lessIn = (id: string, n: number) => `Send ${unit}${n} less salary to ${names(id)}, or more salary back from it.`;
  if (e.mode === "hard") {
    for (const [id, s] of after) {
      const was = floor?.before.get(id);
      if (s.room < 0 && !(was && s.room >= was.room)) out.push({ franchiseId: id, rule: "over", amount: Math.abs(s.room), text: `${names(id)} would be ${unit}${Math.abs(s.room)} over the cap`, fix: lessIn(id, Math.abs(s.room)) });
      // The Active Roster Cap: a traded player lands on the bench, so his salary is on the active roster.
      if (s.active && s.active.room < 0 && !(was?.active && s.active.room >= was.active.room)) out.push({ franchiseId: id, rule: "activeOver", amount: -s.active.room, text: activeCapTradeLine(names(id), -s.active.room, s.active.cap, unit), fix: lessIn(id, -s.active.room) });
    }
  }
  if (floor && e.floorEnforced && floor.inSeason) {
    for (const [id, s] of after) {
      const was = floor.before.get(id);
      const short = Math.round((s.floor - s.used) * 100) / 100;
      if (s.floor > 0 && s.used < s.floor && (!was || s.used < was.used)) out.push({ franchiseId: id, rule: "under", amount: short, text: `${names(id)} would be ${unit}${short} under the ${unit}${s.floor} floor`, fix: `Add ${unit}${short} of salary coming back to ${names(id)}.` });
    }
  }
  return out;
}

export interface DraftCapFlag { over: number; playerIds: string[] }

/**
 * Draft completion under a hard cap: walk the picks in draft order against each team's room before the draft
 * and name every pick that left the team over. The draft is never stopped mid-pick; the flags go on the cap
 * sheet and the legality sweep so the team clears room afterwards. Soft and report-only caps flag nothing.
 */
export function draftCapFlags(e: EnforcementSettings, roomBefore: Map<string, number>, picks: { franchiseId: string; playerId: string; salary: number }[]): Record<string, DraftCapFlag> {
  const out: Record<string, DraftCapFlag> = {};
  if (e.mode !== "hard") return out;
  const room = new Map(roomBefore);
  for (const p of picks) {
    const left = Math.round(((room.get(p.franchiseId) ?? 0) - Number(p.salary)) * 100) / 100;
    room.set(p.franchiseId, left);
    if (left < 0) {
      const f = out[p.franchiseId] ?? { over: 0, playerIds: [] };
      f.playerIds.push(p.playerId);
      f.over = Math.abs(left);
      out[p.franchiseId] = f;
    }
  }
  return out;
}
