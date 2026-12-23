/**
 * The Keeper Preview: beside the Keepers step
 * of the setup wizard and League Settings > Keepers, a team's roster priced under the keeper settings being edited.
 * Pure: every price comes from keeperCost.projectKeeperPrices (the function the keeper cut prices with), every cap
 * share from keeperSalaryCap; this module only lays the numbers out as rows, a meter, the math for one row and the
 * warnings. React renders the model and computes nothing.
 */
import { resolveKeeperSettings, projectKeeperPrices, lastPriceFor, finishTierRaise, costLabel, type KeeperSettings, type KeeperFacts, type PlayerFinish, type ProjectedSeason } from "./keeperCost";
import { resolveSalaryCap, roundSalaryFor, pickupSalaryFor, keptSalaryCounts, overCapMessage, keeperDraftProblem, keeperNextDraftNote, contractModeOn } from "./keeperSalaryCap";
import { rolloverRosterRule } from "./keeperRules";

import type { DraftKind } from "./setup";
import { resolveAuctionBudget } from "./tradeHistoryPricing";

export type { DraftKind } from "./setup";

/** How a player joined the team this season. */
export interface Joined { kind: "auction" | "round" | "pickup" | "unknown"; bid?: number | null; round?: number | null; /** Unknown, and a keeper cut kept him: the one unknown that reads "Kept". */ kept?: boolean }

export interface PreviewPlayer {
  playerId: string;
  name: string;
  /** MLB team abbreviation, for the team badge. */
  mlb: string | null;
  pos: string;
  /** In a Minors spot (a Minors keeper counts the cap's Minors share). */
  minors: boolean;
  joined: Joined;
  finish: PlayerFinish | null;
  /** His salary this season when the league already has one (contract salary or last price paid); null prices him from how he joined. */
  salary: number | null;
  /** Seasons kept in a row and in all before this one. */
  kept: number;
  keptTotal: number;
  keep: boolean;
}

/** One salary row the Cap Sheet carries into a later season: its salary, the season it is for, his keeper facts and finish. */
export interface SheetSalaryRow { playerId: string; salary: number; startSeason: number; facts: KeeperFacts; finish: PlayerFinish | null }
/** A row's salary in the later season: kept every season in a row until then; `out` past the seasons limit (back to the draft). */
export interface SheetProjection { salary: number | null; out: boolean }

/**
 * The Cap Sheet stepped ahead: each salary row from a season before `season` priced as if kept every
 * season until then, one keeper raise per keep, by projectKeeperPrices (the function the Keeper Preview and the keeper
 * cut price with), so the sheet and the Preview show the same next-season price. Only a salary league whose kept salary
 * rises on the contract row (priceBasis "contract", the rows the cut raises) projects; the map is empty otherwise, and a
 * row already for `season` or later is left out (it is that season's salary).
 */
export function projectSheetSalaries(settings: any, rows: readonly SheetSalaryRow[], season: number): Map<string, SheetProjection> {
  const rules = resolveKeeperSettings(settings);
  const out = new Map<string, SheetProjection>();
  // Contract mode: a deal keeps its salary flat and runs out on its own years (the cap engine reads them).
  if (rules.costType !== "salary" || rules.priceBasis !== "contract" || contractModeOn(settings)) return out;
  for (const r of rows) {
    if (!(r.startSeason < season)) continue;
    const seasons = Array.from({ length: season - r.startSeason }, (_, i) => r.startSeason + 1 + i);
    const proj = projectKeeperPrices(rules, { via: r.facts.via, round: r.facts.round, kept: r.facts.kept, keptTotal: r.facts.keptTotal, minors: r.facts.minors, salary: r.salary, finish: r.finish }, seasons);
    const last = proj[proj.length - 1];
    out.set(r.playerId, last.out ? { salary: null, out: true } : { salary: last.price ?? r.salary, out: false });
  }
  return out;
}

/** The fixed sample roster the setup wizard previews with (no rosters exist yet): example prices. */
type Sample = { n: string; team: string; pos: string; auc?: number; rd?: number; faab?: number; finish: number; keep?: boolean; minors?: boolean };
const SAMPLE: Sample[] = [
  { n: "Bobby Witt Jr.", team: "KC", pos: "SS", auc: 48, rd: 1, finish: 2, keep: true },
  { n: "Paul Skenes", team: "PIT", pos: "SP", auc: 31, rd: 2, finish: 6, keep: true },
  { n: "Jackson Chourio", team: "MIL", pos: "OF", auc: 24, rd: 4, finish: 18, keep: true },
  { n: "Pete Crow-Armstrong", team: "CHC", pos: "OF", faab: 6, finish: 22, keep: true },
  { n: "Corbin Carroll", team: "ARI", pos: "OF", auc: 36, rd: 2, finish: 41 },
  { n: "Cade Smith", team: "CLE", pos: "RP", faab: 3, finish: 55 },
  { n: "Roman Anthony", team: "BOS", pos: "OF", auc: 2, rd: 18, finish: 95, minors: true },
  { n: "Jackson Holliday", team: "BAL", pos: "2B", auc: 9, rd: 9, finish: 140 },
];

/**
 * The sample roster as preview players for a draft kind: auction prices or snake rounds, pickups by FAAB. With no
 * draft made (null: rosters entered by hand, or the draft decided later) the sample joined by snake rounds.
 */
export function samplePlayers(draft: DraftKind | null): PreviewPlayer[] {
  return SAMPLE.map((p, i) => ({
    playerId: `sample-${i}`, name: p.n, mlb: p.team, pos: p.pos, minors: !!p.minors,
    joined: p.faab != null ? { kind: "pickup", bid: p.faab } : draft === "auction" ? { kind: "auction", bid: p.auc ?? null } : { kind: "round", round: p.rd ?? null },
    finish: { rank: p.finish, posRank: null, earned: null }, salary: null, kept: 0, keptTotal: 0, keep: !!p.keep,
  }));
}

/** The legend's short name: the last word, skipping a suffix ("Bobby Witt Jr." reads Witt). */
const lastName = (n: string) => { const w = n.split(" ").filter((x) => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(x)); return w[w.length - 1] ?? n; };
const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** His salary this season: the saved one, else from how he joined (the cap league's salary sources, or the last price paid without a cap). */
export function startingSalary(settings: any, rules: KeeperSettings, p: PreviewPlayer): number {
  if (p.salary != null && Number.isFinite(p.salary)) return p.salary;
  const capOn = resolveSalaryCap(settings).enabled;
  const j = p.joined;
  if (capOn) {
    if (j.kind === "auction") return Math.max(0, Number(j.bid) || 0);
    if (j.kind === "round" && j.round != null) return roundSalaryFor(settings, j.round);
    if (j.kind === "pickup") return pickupSalaryFor(settings, j.bid);
    return 1;
  }
  return lastPriceFor({ ledgerPrice: null, auctionBid: j.kind === "auction" ? j.bid : null, pickupBid: j.kind === "pickup" ? j.bid : null, pickup: j.kind === "pickup" }, rules).price;
}

/**
 * How a rostered player joined the team, from his keeper price's source and his keeper facts (keeperLedger reads both):
 * a winning auction bid, a pickup (with its bid when the price came from it), the round he went in, or unknown.
 */
export function joinedOf(price: { source: string; base: number } | null | undefined, facts: Pick<KeeperFacts, "via" | "round">): Joined {
  return price?.source === "auction" ? { kind: "auction", bid: price.base }
    : price?.source === "pickup" || facts.via === "pickup" ? { kind: "pickup", bid: price?.source === "pickup" ? price.base : null }
    : facts.round != null ? { kind: "round", round: facts.round }
    // Nothing says how he joined. Only a player a keeper cut kept reads "Kept"; one a roster sheet or another host
    // brought over (a price and no draft record) reads nothing, never "Kept".
    : { kind: "unknown", ...(facts.via === "keeper" ? { kept: true } : {}) };
}

/** "Auction, $48", "Round 4", "Pickup, $6 FAAB" (a pick league reads rounds and "Pickup"), "Kept" for a kept player with no record, and "" when nothing is known. */
export function joinedLabel(rules: KeeperSettings, p: Pick<PreviewPlayer, "joined">): string {
  const j = p.joined;
  if (j.kind === "pickup") return rules.costType === "pick" || j.bid == null ? "Pickup" : `Pickup, ${money(Number(j.bid))} FAAB`;
  if (j.kind === "auction" && rules.costType !== "pick") return `Auction, ${money(Number(j.bid) || 0)}`;
  if (j.kind === "round" || j.round != null) return `Round ${j.round}`;
  return j.kind === "auction" ? `Auction, ${money(Number(j.bid) || 0)}` : j.kept ? "Kept" : "";
}

/** The finish tier he would add on (salary mode, a tier above 0), as its chip ("Top 10"). */
function tierChip(rules: KeeperSettings, finish: PlayerFinish | null): string | null {
  if (rules.costType !== "salary" || !finish) return null;
  const rank = rules.escalator.rankBy === "position" ? finish.posRank : finish.rank;
  if (rank == null) return null;
  const tier = rules.escalator.tiers.find((t) => rank <= t.top);
  return tier && finishTierRaise(finish, rules.escalator, 100) > 0 ? `Top ${tier.top}` : null;
}

export interface PreviewCell { label: string; out: boolean }
export interface PreviewLine { season: number; math: string; end: string }
export interface PreviewRow {
  playerId: string; name: string; mlb: string | null; keep: boolean;
  /** "SS · Auction, $48 · #2" and the tier chip. */
  how: string; chip: string | null;
  start: string;
  cells: PreviewCell[];
  /** The math for this row, one line per season (the receipt). */
  lines: PreviewLine[];
  joined: string;
}
export interface MeterPart { playerId: string; mlb: string | null; label: string }
export interface PreviewMeter {
  kind: "salary" | "pick" | "free";
  label: string;
  /** Salary: "$124" of "$260"; picks and free: the count. */
  value: string;
  of: string | null;
  /** Salary: each kept player's share of the bar (percent of the budget) and its team, red when over. */
  bar: { playerId: string; mlb: string | null; pct: number }[];
  over: boolean;
  legend: MeterPart[];
  /** Salary under the budget: "Room for the auction and pickups" $X. */
  room: { label: string; value: string } | null;
}
export interface KeeperPreviewModel {
  costType: KeeperSettings["costType"];
  seasons: number[];
  baseSeason: number;
  rows: PreviewRow[];
  meter: PreviewMeter;
  warnings: string[];
  /** Why League Settings will not save these keeper rules: the keeper cost the draft cannot charge, as the reason Save is off. Null when it saves. */
  saveProblem: string | null;
  /** What the next draft has to be when the cost does not fit the league's last, finished draft: a plain note, nothing is refused. */
  nextDraftNote: string | null;
  foot: string;
  /** Every player stays (a dynasty league with no keeper count): every row is kept and no box can be unchecked. */
  keepAll: boolean;
  /** The first column's head: "Keep a Player", or "Player" when every player stays. */
  playerHead: string;
}

/**
 * A league whose preview keeps every player: a dynasty league with no keeper count, which keeps its
 * whole roster at rollover (keeperRules.rolloverRosterRule keep_all). A dynasty league with a count declares keepers.
 */
export const keepsEveryPlayer = (leagueType: string | null | undefined, keepers: unknown): boolean =>
  leagueType === "dynasty" && rolloverRosterRule({ kind: "dynasty", leagueType, settings: { keepers } }) === "keep_all";

/**
 * A season's cost as one value. `short` is the table cell's narrow form: a first-round pick plus the
 * team's next pick reads "Rd 1+" there, and "Rd 1 + next" (costLabel) in the meter legend and the math.
 */
function cellLabel(rules: KeeperSettings, s: ProjectedSeason, { short = false }: { short?: boolean } = {}): string {
  if (rules.costType === "salary") return money(s.price ?? 0);
  if (rules.costType === "pick") return s.cost?.kind === "round" ? (short && s.cost.plusNext ? "Rd 1+" : costLabel(s.cost)) : "Slot";
  return "Free";
}

function startLabel(rules: KeeperSettings, start: number, startRound: number | null): string {
  if (rules.costType === "salary") return money(start);
  if (rules.costType === "pick") return startRound != null ? `Rd ${startRound}` : "Slot";
  return "Free";
}

/** The round a pick league charges a player who joined this way (his round, or the pickup round). */
function startRoundOf(rules: KeeperSettings, p: PreviewPlayer, rounds: number): number | null {
  if (p.joined.round != null && p.joined.kind !== "pickup") return p.joined.round;
  const u = rules.cost.undrafted;
  return u.kind === "fixed" && u.round != null ? u.round : rounds;
}

const limitText = (rules: KeeperSettings) => (rules.escalator.maxRaiseUnit === "percent" ? `+${rules.escalator.maxRaise}%` : `+${money(rules.escalator.maxRaise ?? 0)}`);

function mathLines(rules: KeeperSettings, proj: ProjectedSeason[], startRound: number | null, chip: string | null): PreviewLine[] {
  const yrs = rules.years.maxConsecutive;
  let prevRound = startRound;
  return proj.map((s) => {
    if (s.out) {
      const math = yrs != null && /in a row/.test(s.reason ?? "") ? `Back to the draft after ${yrs} season${yrs === 1 ? "" : "s"}` : s.reason ? `Back to the draft: ${s.reason}` : "Back to the draft";
      return { season: s.season, math, end: "" };
    }
    if (rules.costType === "salary" && s.parts) {
      const p = s.parts;
      const tier = p.tier > 0 ? ` +${money(p.tier)}${chip ? ` ${chip}` : " finish"}` : "";
      const market = p.market > 0 ? ` +${money(p.market)} market` : "";
      const lim = p.limited > 0 ? `, limited to ${limitText(rules)}` : "";
      return { season: s.season, math: `${money(p.from)} +${money(p.raise)} raise${tier}${market}${lim}`, end: money(p.price) };
    }
    if (rules.costType === "pick" && s.cost?.kind === "round") {
      const d = prevRound != null ? prevRound - s.cost.round : 0;
      prevRound = s.cost.round;
      const math = s.cost.plusNext ? "Round 1 and the team's next pick" : d > 0 ? `${d} round${d === 1 ? "" : "s"} earlier` : "Same round";
      return { season: s.season, math, end: cellLabel(rules, s) };
    }
    return { season: s.season, math: "Kept free", end: cellLabel(rules, s) };
  });
}

/** The lead of the Keeper Preview's refusal line, before the rule's own sentence. */
export const KEEPER_SAVE_REFUSED = "Save is off until this is fixed.";

/**
 * The whole preview for a roster under `settings` (the settings being edited, not yet saved). `baseSeason` is the
 * season the roster is from; the table prices the next three. `budget` is the auction budget a league without a cap
 * spends its kept salaries from. `draft` is null when no draft is made (nothing to check a keeper cost against).
 * `sample` is the setup wizard's sample team: its foot says so, and it leaves out the keeper cost that does not fit
 * the draft (keeperDraftProblem), which the wizard's Problems list already names. `keepAll` (keepsEveryPlayer) keeps
 * every row, whatever its box said, and the meter counts them as "All 8". `saveProblem` is League Settings' refusal of
 * the edit: it shows as the reason the save is refused, in place of the
 * plain warning a league already saved that way sees. `lastDraft` is the league's last, finished startup draft's format
 * when no startup draft is pending (KeeperPreviewRoster.lastDraft): the next draft is not decided, so a cost that does not
 * fit it gets a note saying what the next draft has to be (keeperNextDraftNote), in place of the warning.
 */
export function buildKeeperPreview(settings: any, players: PreviewPlayer[], opts: { baseSeason: number; draft: DraftKind | null; budget: number; rounds?: number | null; sample?: boolean; keepAll?: boolean; saveProblem?: string | null; lastDraft?: DraftKind | null }): KeeperPreviewModel {
  const rules = resolveKeeperSettings(settings);
  const sc = resolveSalaryCap(settings);
  const capOn = rules.costType === "salary" && sc.enabled;
  const seasons = [1, 2, 3].map((k) => opts.baseSeason + k);
  const rounds = opts.rounds && opts.rounds > 0 ? opts.rounds : 23;
  const keepAll = !!opts.keepAll;
  const roster = keepAll ? players.map((p) => (p.keep ? p : { ...p, keep: true })) : players;
  const priced = roster.map((p) => {
    const start = startingSalary(settings, rules, p);
    const startRound = rules.costType === "pick" ? startRoundOf(rules, p, rounds) : null;
    const proj = projectKeeperPrices(rules, { via: p.joined.kind === "pickup" ? "pickup" : p.joined.kind === "unknown" ? "unknown" : "draft", round: startRound, kept: p.kept, keptTotal: p.keptTotal, minors: p.minors, salary: start, finish: p.finish }, seasons, { rounds });
    return { p, start, startRound, proj };
  });
  const rows: PreviewRow[] = priced.map(({ p, start, startRound, proj }) => {
    const chip = tierChip(rules, p.finish);
    const joined = joinedLabel(rules, p);
    const rank = p.finish ? (rules.escalator.rankBy === "position" ? p.finish.posRank : p.finish.rank) : null;
    return {
      playerId: p.playerId, name: p.name, mlb: p.mlb, keep: p.keep,
      how: [p.pos, joined, rank != null ? `#${rank}` : ""].filter(Boolean).join(" · "), chip, joined,
      start: startLabel(rules, start, startRound),
      // Short values that fit the narrow season columns; the math lines keep the full words.
      cells: proj.map((s) => ({ label: s.out ? "Out" : cellLabel(rules, s, { short: true }), out: s.out })),
      lines: mathLines(rules, proj, startRound, chip),
    };
  });
  const kept = priced.filter((x) => x.p.keep);
  const next = seasons[0];
  const warnings: string[] = [];
  let meter: PreviewMeter;
  if (rules.costType === "salary") {
    const budget = capOn ? sc.amount : Math.max(0, Number(opts.budget) || 0);
    const parts = kept.map((x) => { const full = x.proj[0]?.out ? 0 : x.proj[0]?.price ?? 0; const counts = capOn ? keptSalaryCounts(full, x.p.minors, sc) : full; return { x, full, counts }; });
    const total = Math.round(parts.reduce((n, y) => n + y.counts, 0) * 100) / 100;
    const left = Math.round((budget - total) * 100) / 100;
    const name = capOn ? "cap" : "auction budget";
    meter = {
      kind: "salary", label: `Kept Salary in ${next}`, value: money(total), of: money(budget), over: left < 0,
      bar: parts.map((y) => ({ playerId: y.x.p.playerId, mlb: y.x.p.mlb, pct: Math.min(100, (y.counts / Math.max(1, budget)) * 100) })),
      legend: parts.map((y) => ({ playerId: y.x.p.playerId, mlb: y.x.p.mlb, label: `${lastName(y.x.p.name)} ${money(y.counts)}${y.counts !== y.full ? ` (of ${money(y.full)})` : ""}` })),
      room: left < 0 ? null : { label: capOn ? "Room for the Auction and Pickups" : "Left for the Auction", value: money(left) },
    };
    if (left < 0) warnings.push(overCapMessage(-left, name));
  } else {
    // A count of kept players; "All 8" when every player stays.
    const count = keepAll ? `All ${kept.length}` : String(kept.length);
    meter = rules.costType === "pick"
      ? { kind: "pick", label: `Picks Given Up in ${next}`, value: count, of: null, over: false, bar: [], legend: kept.map((x) => ({ playerId: x.p.playerId, mlb: x.p.mlb, label: `${x.p.name}: ${x.proj[0]?.out ? "Back to Draft" : cellLabel(rules, x.proj[0])}` })), room: null }
      : { kind: "free", label: `Kept for Free in ${next}`, value: count, of: null, over: false, bar: [], legend: [], room: null };
  }
  // A keeper cost the draft cannot work with: the wizard's Problems list already says it, so only League Settings shows it
  // here. An edit that makes it is refused on save (saveProblem); a league already saved that way sees it as a warning.
  // Once the last startup draft has finished (lastDraft), nothing is refused: a note says what the next draft has to be.
  const saveProblem = opts.sample ? null : opts.saveProblem ? `${KEEPER_SAVE_REFUSED} ${opts.saveProblem}` : null;
  const nextDraftNote = opts.sample || saveProblem || !opts.lastDraft ? null : keeperNextDraftNote(settings, opts.lastDraft);
  const draftProblem = opts.sample || saveProblem || opts.lastDraft ? null : keeperDraftProblem(settings, opts.draft);
  if (draftProblem) warnings.push(draftProblem);
  if (!keepAll && kept.length > rules.count) warnings.push(`${kept.length} kept; the limit is ${rules.count}. Uncheck ${kept.length - rules.count}.`);
  const b = opts.baseSeason;
  // The foot names no year column, so it fits the phone's three columns and the desktop's four.
  const anyOut = rows.some((r) => r.cells.some((c) => c.out));
  const foot = [
    opts.sample ? "Sample team and prices." : "",
    `Later seasons repeat each player's ${b} finish.`,
    anyOut ? "Out means he goes back to the draft that season." : "",
    keepAll ? "Every player stays; pick a row for the math." : "Check a box to keep a player; pick a row for the math.",
  ].filter(Boolean).join(" ");
  return { costType: rules.costType, seasons, baseSeason: b, rows, meter, warnings, saveProblem, nextDraftNote, foot, keepAll, playerHead: keepAll ? "Player" : "Keep a Player" };
}

/**
 * An existing league's draft for the preview when it has no startup draft row (an imported league, manual rosters,
 * or a draft not yet scheduled; server/hosted/draftSetup.ts startupDraftOf reads the real one): an auction league
 * (or one priced by last price paid), else snake.
 */
export function leagueDraftKind(settings: any): DraftKind {
  return settings?.draft?.format === "auction" || settings?.keepers?.priceBasis === "last_price" ? "auction" : "snake";
}
/**
 * An existing league's auction budget for the preview: the one every league price reads, so a keeper's cost and his
 * value sit on one scale.
 */
export function leagueAuctionBudget(settings: any): number {
  return resolveAuctionBudget(settings).budget;
}

/** GET /api/hosted/leagues/:id/keepers/preview: one team's roster for the preview (server/hosted/keeperPreview.ts). */
export interface KeeperPreviewRoster {
  franchiseId: string;
  teams: { id: string; name: string }[];
  baseSeason: number;
  draft: DraftKind;
  budget: number;
  rounds: number;
  players: PreviewPlayer[];
  /** What a keeper cost save is checked against; null once the newest startup draft finished. */
  saveDraft?: DraftKind | null;
  /** The finished startup draft's format when no startup draft is pending (the next one is not decided yet), else null. */
  lastDraft?: DraftKind | null;
  /** The startup auction's budget: the draft a change goes to, or why it is locked (null when the draft is not an auction). */
  budgetEdit?: { draftId: string | null; locked: string | null } | null;
}

/** A league's startup drafts as the keeper save reads them: the format of one not finished, and of the newest finished one. */
export interface StartupDrafts { pending: DraftKind | null; lastFinished: DraftKind | null }

/**
 * What a League Settings keeper cost save is checked against: a startup draft
 * that has not finished (scheduled, running or paused); with no startup draft at all, the format the settings name (as
 * the wizard checks); null when the newest startup draft has finished, since the next one's format is not decided.
 * `startups` is null when the league has none (or the auction columns are not there).
 */
export function keeperSaveDraft(startups: StartupDrafts | null, settings: unknown): DraftKind | null {
  if (!startups) return leagueDraftKind(settings);
  return startups.pending;
}
/** The last finished startup draft's format when the next draft is not decided (no startup draft pending), else null. */
export function keeperLastDraft(startups: StartupDrafts | null): DraftKind | null {
  return startups && !startups.pending ? startups.lastFinished : null;
}
