/**
 * The dynasty Front Office's sums: every roster as assets. A team's season is
 * Frank's dollars for the players on it, split by hitters and pitchers and by how old the players are now, with the
 * roster's age weighted by those dollars, the rookie picks it holds and, where the league charges salaries, what the
 * roster costs and the cap room left. The page ranks every team in every figure, and a what-if moves players and
 * picks between two teams (or cuts them) and reads both teams again.
 *
 * Pure. server/hosted/foDynasty.ts reads the rosters, Frank's seven seasons, Player Values, the salary outlook and the
 * picks and hands them in. Every number here comes from an owner: Frank's dollars from the seven-year set, a player's
 * salary each season from the keeper outlook (keeperOutlook.keeperOutlook), what a salary counts against the cap from
 * keeperSalaryCap.keptSalaryCounts, a pick's value from the picks' owner (foPicks.ts). A player Frank projects under $0
 * adds nothing to a team's total, the rule the League tab's Dynasty Power counts by (keeperOutlook.dynastyPower): a
 * team would cut him. His own row still prints his real number.
 *
 * The what-if is a second read beside the trade calculator, in Frank's dollars by season. It never states a verdict, a
 * winner or a trade value: those stay on the rank-based engine (AGENTS.md, the Seven-Year Window rule).
 */
import { fmtMoney, tenths, cents } from "./money";
import { ordinal } from "./ordinal";
import { isPitcherOnlyPos } from "./rosterSlots";
import { keptSalaryCounts } from "./keeperSalaryCap";
import { foRank, foStrip, type FoDate, type FoStrip, type FoTile } from "./foShared";
import type { FoPicks } from "./foPicks";
import { averageTeamAge } from "./foDynastyCharts";
import { frankDollarsWords, type FrankBasis } from "./keeperOutlook";
import { windowFromRows, sideWindow, type WindowSeasonRow } from "../baseball/windowSeasons";
import { DFO_CONTEND_PLACES, DFO_ROSTER_SHOWN, DFO_SEASONS, type DfoChange, type DfoWindow, type DfoWindowPlayer, type DfoWindowSeason, type DfoWindowTeam, type DfoLedgerRow, type DfoMetric, type DfoPlayer, type DfoRanks, type DfoScenario, type DfoSeason, type DfoShape, type DfoTeam, type DfoTradePick, type DfoWhatIf, type DynastyFrontOffice } from "./foDynastyTypes";
import { andList, plural } from "../words";

// ── What the server hands in ─────────────────────────────────────────────────

export interface DfoPlayerFacts { name: string; positions: string[]; mlbTeam: string | null; /** His age today, to the tenth. */ age: number | null }
/** A player's salary as the keeper outlook prices it: now, and each season he stays. */
export interface DfoSalaryInput { now: string | null; seasons: (number | null)[]; raiseLine: string | null }

export interface DfoInput {
  /** The season Player Values describe (keeperLedger.finishSeasonOf); the page starts the season after. */
  baseSeason: number;
  unit: string;
  teams: readonly { franchiseId: string; name: string; abbr: string; manager: string | null }[];
  rosters: readonly { franchiseId: string; playerId: string; minors: boolean }[];
  players: ReadonlyMap<string, DfoPlayerFacts>;
  /** Frank's dollars by season, per player; a player without rows is not projected yet. */
  frank: ReadonlyMap<string, readonly { season: number; dollars: number }[]>;
  /** What those dollars are priced in (keeperOutlook.FrankBasis): this league's settings; unset reads as standard 12-team dollars. */
  valueBasis?: FrankBasis;
  /** Dollars earned last season in this league's scoring, per player; null when Player Values has no such season. */
  earned: ReadonlyMap<string, number> | null;
  /** Last season's final standings, where the league has them: each team's place and its line ("85-70-7"). */
  last: { season: number; byTeam: ReadonlyMap<string, { place: number; line: string | null }> } | null;
  /** A salary league: each rostered player's salary (keyed `franchiseId:playerId`), how many seasons it is projected for, and each team's cap by season. */
  salary: { byPlayer: ReadonlyMap<string, DfoSalaryInput>; seasons: number; caps: ReadonlyMap<string, readonly (number | null)[]>; minorsPct: number; capLimits: boolean; releases: boolean } | null;
  picks: FoPicks;
  dates: FoDate[];
  /** The league has Minors spots. */
  minorsSlots: boolean;
  /** A keeper league with no keeper count yet. */
  noCount: boolean;
  metrics: DynastyFrontOffice["metrics"];
  viewer: { franchiseId: string | null; commissioner: boolean };
}

// ── Small helpers ────────────────────────────────────────────────────────────

/** A player under $0 adds nothing to a team (dynastyPower's rule). */
const counted = (v: number | null | undefined) => (v != null && v > 0 ? v : 0);
const keyOf = (franchiseId: string, playerId: string) => `${franchiseId}:${playerId}`;
const sumOf = (xs: readonly (number | null | undefined)[]): number | null => { const ok = xs.filter((v): v is number => v != null && Number.isFinite(v)); return ok.length ? tenths(ok.reduce((a, v) => a + v, 0)) : null; };

/** The seasons the page covers: the seven after the season Player Values describe. */
export const dfoSeasons = (baseSeason: number): number[] => Array.from({ length: DFO_SEASONS }, (_, i) => baseSeason + 1 + i);

/** How old he is now, in the three groups the charts draw. */
export function dfoAgeGroup(age: number | null): DfoPlayer["group"] {
  if (age == null || !Number.isFinite(age)) return null;
  const whole = Math.floor(age);
  return whole <= 25 ? "u25" : whole <= 29 ? "mid" : "old";
}

/** The league's rules as the page reads them. */
export function dfoShape(x: DfoInput): DfoShape {
  const pids = new Set(x.rosters.map((r) => r.playerId));
  return {
    cost: x.salary ? "salary" : "none",
    cap: !!x.salary && Array.from(x.salary.caps.values()).some((c) => c.some((n) => n != null)),
    capLimits: !!x.salary?.capLimits,
    releases: !!x.salary?.releases,
    values: Array.from(pids).some((id) => (x.frank.get(id) ?? []).some((s) => Number.isFinite(s.dollars))),
    minors: x.minorsSlots || x.rosters.some((r) => r.minors),
    picks: x.picks.seasons.length > 0,
    earned: !!x.earned && Array.from(pids).some((id) => x.earned!.has(id)),
    lastSeason: !!x.last && x.last.byTeam.size > 0,
    noCount: x.noCount,
  };
}

// ── Players ──────────────────────────────────────────────────────────────────

/** Every rostered player as the page lists him. */
export function dfoPlayers(x: DfoInput): DfoPlayer[] {
  const seasons = dfoSeasons(x.baseSeason);
  return x.rosters.map((r): DfoPlayer => {
    const f = x.players.get(r.playerId);
    const rows = x.frank.get(r.playerId) ?? [];
    const values = seasons.map((s) => { const row = rows.find((q) => q.season === s); return row && Number.isFinite(row.dollars) ? tenths(row.dollars) : null; });
    const projected = values.some((v) => v != null);
    const sal = x.salary?.byPlayer.get(keyOf(r.franchiseId, r.playerId)) ?? null;
    const next = sal?.seasons[0] ?? null;
    const age = f?.age ?? null;
    const positions = f?.positions ?? [];
    const total = projected ? sumOf(values) : null;
    return {
      key: keyOf(r.franchiseId, r.playerId), playerId: r.playerId, franchiseId: r.franchiseId,
      name: f?.name ?? r.playerId, positions, mlbTeam: f?.mlbTeam ?? null, age, side: isPitcherOnlyPos(positions) ? "P" : "H", minors: r.minors, group: dfoAgeGroup(age),
      earned: x.earned?.has(r.playerId) ? tenths(x.earned.get(r.playerId)!) : null,
      values, total, late: projected ? sumOf(values.slice(3)) ?? 0 : null, plotted: age != null && total != null && total >= 1,
      salary: x.salary ? { now: sal?.now ?? null, seasons: seasons.map((_, k) => (k < x.salary!.seasons ? sal?.seasons[k] ?? null : null)), raiseLine: sal?.raiseLine ?? null, surplus: values[0] != null && next != null ? cents(values[0] - next) : null } : null,
    };
  });
}

// ── Picks ────────────────────────────────────────────────────────────────────

/** How many drafts' picks the Team View lists for a trade, and through which round. */
const LISTED_DRAFTS = 3, LISTED_ROUNDS = 2;

/** Every pick on the board as the trade what-if moves it. */
export function dfoTradePicks(picks: FoPicks): DfoTradePick[] {
  const first = picks.seasons.slice(0, LISTED_DRAFTS).map((s) => s.season);
  return picks.seasons.flatMap((s) => s.board.flatMap((r) => r.cells.map((c): DfoTradePick => ({
    key: `${s.season}-${c.round}-${c.slot}`, season: s.season, round: c.round, label: `${s.season} Round ${c.round}`, ownerId: c.ownerId,
    from: c.traded ? `From ${c.fromName}` : "Own pick", value: c.value, listed: c.round <= LISTED_ROUNDS && first.includes(s.season),
  }))));
}

// ── A team's seasons ─────────────────────────────────────────────────────────

type SeasonBase = Omit<DfoSeason, "rank" | "change">;
const RANK_KEYS: readonly (keyof DfoRanks)[] = ["value", "hit", "pit", "u25", "old", "n1", "age", "picks", "pickValue", "salary", "net", "room"];
const METRICS: readonly DfoMetric[] = ["value", "hit", "pit", "u25", "old", "salary", "net"];

/** One roster's seven seasons: Frank's dollars and their splits, the weighted age, the picks held and the salaries. */
function seasonsFor(x: DfoInput, franchiseId: string, list: readonly DfoPlayer[], picks: readonly DfoTradePick[], pickSeasons: readonly number[]): SeasonBase[] {
  return dfoSeasons(x.baseSeason).map((season, k): SeasonBase => {
    let value = 0, hit = 0, pit = 0, u25 = 0, mid = 0, old = 0, n1 = 0, weight = 0, aged = 0;
    for (const p of list) {
      const v = counted(p.values[k]);
      value += v;
      if (p.side === "P") pit += v; else hit += v;
      if (p.group === "u25") u25 += v; else if (p.group === "mid") mid += v; else if (p.group === "old") old += v;
      if ((p.values[k] ?? 0) >= 1) n1++;
      if (p.age != null && v > 0) { weight += v; aged += v * (p.age + k); }
    }
    const mine = pickSeasons.includes(season) ? picks.filter((pk) => pk.season === season) : null;
    let salary: number | null = null, net: number | null = null, room: number | null = null;
    if (x.salary && k < x.salary.seasons) {
      const paid = list.map((p) => p.salary?.seasons[k] ?? null);
      salary = cents(paid.reduce((a: number, n) => a + (n ?? 0), 0));
      net = tenths(value - salary);
      const cap = x.salary.caps.get(franchiseId)?.[k] ?? null;
      const used = list.reduce((a, p, i) => a + (paid[i] != null ? keptSalaryCounts(paid[i]!, p.minors, { minorsPct: x.salary!.minorsPct }) : 0), 0);
      room = cap != null ? cents(cap - used) : null;
    }
    return {
      season, value: tenths(value), hit: tenths(hit), pit: tenths(pit), u25: tenths(u25), mid: tenths(mid), old: tenths(old), n1,
      age: weight > 0 ? tenths(aged / weight) : null,
      picks: mine ? mine.length : null, firsts: mine ? mine.filter((pk) => pk.round === 1).length : null, pickValue: mine ? sumOf(mine.map((pk) => pk.value)) ?? 0 : null,
      salary, net, room, over: room != null && room < 0,
    };
  });
}

interface TeamBase { team: DfoInput["teams"][number]; list: DfoPlayer[]; picks: DfoTradePick[]; seasons: SeasonBase[] }

const metricOf = (b: SeasonBase, m: DfoMetric): number | null => (m === "salary" ? b.salary : m === "net" ? b.net : b[m]);
const totalOf = (seasons: readonly SeasonBase[], m: DfoMetric): number | null => sumOf(seasons.map((b) => metricOf(b, m)));
/** The roster's age today, weighted by each player's seven-year dollars. */
function rosterAge(list: readonly DfoPlayer[]): number | null {
  let weight = 0, aged = 0;
  for (const p of list) { const w = p.values.reduce((a: number, v) => a + counted(v), 0); if (p.age != null && w > 0) { weight += w; aged += w * p.age; } }
  return weight > 0 ? tenths(aged / weight) : null;
}

/** Every team with its seasons ranked across the league. `was` is the team's seasons before a what-if: the change is carried on each season. */
function rankTeams(x: DfoInput, bases: readonly TeamBase[], was: ReadonlyMap<string, readonly SeasonBase[]> = new Map()): DfoTeam[] {
  const n = DFO_SEASONS;
  const ranks: DfoRanks[][] = bases.map(() => []);
  for (let k = 0; k < n; k++) {
    for (const key of RANK_KEYS) {
      const col = bases.map((b) => b.seasons[k][key] as number | null);
      bases.forEach((_, i) => { (ranks[i][k] ??= {} as DfoRanks)[key] = foRank(col, i, key === "age"); });
    }
  }
  const totals = bases.map((b) => Object.fromEntries(METRICS.map((m) => [m, totalOf(b.seasons, m)])) as Record<DfoMetric, number | null>);
  const ages = bases.map((b) => rosterAge(b.list));
  const pickValues = bases.map((b) => (b.picks.length ? sumOf(b.picks.map((pk) => pk.value)) ?? 0 : x.picks.seasons.length ? 0 : null));
  const started = new Map(x.teams.map((t) => [t.franchiseId, x.picks.seasons.reduce((a, s) => { const row = s.teams.find((r) => r.franchiseId === t.franchiseId); return a + (row ? row.held - row.got + row.away : 0); }, 0)] as const));
  const sorted = bases.map((b) => [...b.list].sort((p, q) => (q.total ?? -Infinity) - (p.total ?? -Infinity) || p.name.localeCompare(q.name)));
  return bases.map((b, i): DfoTeam => {
    const fid = b.team.franchiseId;
    const before = was.get(fid);
    const last = x.last?.byTeam.get(fid) ?? null;
    return {
      franchiseId: fid, name: b.team.name, abbr: b.team.abbr, manager: b.team.manager, mine: fid === x.viewer.franchiseId,
      lastLine: last && x.last ? [`${ordinal(last.place)} in ${x.last.season}`, last.line].filter(Boolean).join(" · ") : null,
      earned: x.earned ? sumOf(b.list.map((p) => p.earned)) : null,
      seasons: b.seasons.map((s, k): DfoSeason => {
        const out: DfoSeason = { ...s, rank: ranks[i][k] };
        if (before) {
          const change: DfoChange = {};
          for (const key of RANK_KEYS) { const now = s[key] as number | null, then = before[k][key] as number | null; if (now != null && then != null && Math.abs(now - then) > 0.04) change[key] = tenths(now - then); }
          out.change = change;
        }
        return out;
      }),
      total: totals[i], totalRank: Object.fromEntries(METRICS.map((m) => [m, foRank(totals.map((t) => t[m]), i)])) as Record<DfoMetric, number | null>,
      age: ages[i], ageRank: foRank(ages, i, true),
      minors: b.list.filter((p) => p.minors).length,
      picks: x.picks.seasons.length ? { held: b.picks.length, of: started.get(fid) ?? 0, firsts: b.picks.filter((pk) => pk.round === 1).length, value: pickValues[i], valueRank: foRank(pickValues, i) } : null,
      roster: sorted[i].map((p) => p.key),
      rest: sorted[i].length > DFO_ROSTER_SHOWN ? { count: sorted[i].length - DFO_ROSTER_SHOWN, value: sumOf(sorted[i].slice(DFO_ROSTER_SHOWN).map((p) => (p.total == null ? null : counted(p.total)))) } : null,
      strips: [],
    };
  });
}

// ── The dot strips ───────────────────────────────────────────────────────────

/** Each team's dot strips, one list a season. `was` holds a team's figures before a what-if; `two` is the other team in the trade. */
function stripsFor(x: DfoInput, shape: DfoShape, teams: readonly DfoTeam[], i: number, opts: { was?: DfoTeam | null; two?: number | null } = {}): FoStrip[][] {
  const u = x.unit;
  const usd0 = (n: number) => fmtMoney(Math.round(n), u);
  const signed0 = (n: number) => { const a = Math.round(n); return `${a > 0 ? "+" : ""}${fmtMoney(a, u)}`; };
  const lastPick = x.picks.seasons.length ? x.picks.seasons[x.picks.seasons.length - 1].season : null;
  return dfoSeasons(x.baseSeason).map((season, k) => {
    const strip = (key: string, label: string, get: (t: DfoTeam) => number | null, fmt: (n: number) => string, word: string) =>
      foStrip({ key, label, word, fmt, teams: teams.map((t) => ({ abbr: t.abbr, value: get(t) })), me: i, was: opts.was ? get(opts.was) : null, two: opts.two ?? null });
    const out: (FoStrip | null)[] = [];
    if (shape.values) {
      out.push(strip("value", `Frank $ on the Roster, ${season}`, (t) => t.seasons[k].value, usd0, "most"));
      out.push(strip("total", "Seven-Year Frank $", (t) => t.total.value, usd0, "most"));
    }
    if (shape.cost === "salary" && k < (x.salary?.seasons ?? 0)) {
      if (shape.values) out.push(strip("net", `Frank $ Less Salary, ${season}`, (t) => t.seasons[k].net, signed0, "best"));
      if (shape.cap) out.push(strip("room", `Cap Room, ${season}`, (t) => t.seasons[k].room, usd0, "most"));
    }
    if (shape.values) {
      out.push(strip("u25", `25 and Under, ${season}`, (t) => t.seasons[k].u25, usd0, "most"));
      out.push(strip("age", `Average Age, ${season}`, (t) => t.seasons[k].age, (n) => n.toFixed(1), "oldest"));
    }
    if (shape.picks && lastPick != null) out.push(strip("picks", `Pick Value to ${lastPick}`, (t) => t.picks?.value ?? null, (n) => n.toFixed(1), "most"));
    return out.filter((s): s is FoStrip => s != null);
  });
}

// ── The page ─────────────────────────────────────────────────────────────────

function basesFor(x: DfoInput, players: readonly DfoPlayer[], picks: readonly DfoTradePick[], rosterOf?: (franchiseId: string) => DfoPlayer[] | null, ownerOf?: (pk: DfoTradePick) => string): TeamBase[] {
  const pickSeasons = x.picks.seasons.map((s) => s.season);
  return x.teams.map((team) => {
    const list = rosterOf?.(team.franchiseId) ?? players.filter((p) => p.franchiseId === team.franchiseId);
    const held = picks.filter((pk) => (ownerOf ? ownerOf(pk) : pk.ownerId) === team.franchiseId);
    return { team, list, picks: held, seasons: seasonsFor(x, team.franchiseId, list, held, pickSeasons) };
  });
}

const niceMax = (n: number, step: number) => Math.max(step, Math.ceil(n / step) * step);

/** GET /front-office/dynasty: the whole page. */
export function dynastyPage(x: DfoInput): DynastyFrontOffice {
  const shape = dfoShape(x);
  const seasons = dfoSeasons(x.baseSeason);
  const u = x.unit;
  const usd0 = (n: number | null) => (n == null ? "-" : fmtMoney(Math.round(n), u));
  const players = dfoPlayers(x);
  const tradePicks = dfoTradePicks(x.picks);
  const bases = basesFor(x, players, tradePicks);
  const ranked = rankTeams(x, bases);
  const teams = ranked.map((t, i) => ({ ...t, strips: stripsFor(x, shape, ranked, i) }));
  const first = seasons[0], last = seasons[seasons.length - 1];

  const leagueSeasons = Object.fromEntries(METRICS.map((m) => [m, seasons.map((_, k) => sumOf(bases.map((b) => metricOf(b.seasons[k], m))))])) as Record<DfoMetric, (number | null)[]>;
  const leagueTotal = Object.fromEntries(METRICS.map((m) => [m, sumOf(leagueSeasons[m])])) as Record<DfoMetric, number | null>;
  const minorsAll = players.filter((p) => p.minors);
  const pickCount = tradePicks.length;
  const moved = x.picks.seasons.reduce((a, s) => a + s.moved, 0);
  const pickSeasons = x.picks.seasons.map((s) => s.season);

  // ── tiles ──
  const tiles: FoTile[] = [];
  if (shape.values) {
    tiles.push({ key: "now", value: usd0(leagueSeasons.value[0]), label: `Frank $ on Rosters in ${first}`, short: `${first} Frank $`, sub: `${plural(players.length, "player")} on ${plural(teams.length, "team")}` });
    tiles.push({ key: "seven", value: usd0(leagueTotal.value), label: "Seven-Year Frank $", short: "Seven-Year Frank $", sub: `${first} to ${last} · ${usd0(leagueSeasons.value[seasons.length - 1])} of it in ${last}` });
    const aged = teams.filter((t) => t.age != null);
    const young = aged.reduce<DfoTeam | null>((a, t) => (a == null || t.age! < a.age! ? t : a), null);
    if (young) tiles.push({ key: "age", value: averageTeamAge(aged)!.toFixed(1), label: "Average Age, Weighted by Value", short: "Average Age", sub: `Youngest: ${young.name}, ${young.age!.toFixed(1)}` });
  } else tiles.push({ key: "players", value: String(players.length), label: "Players on Rosters", short: "Players on Rosters", sub: `On ${plural(teams.length, "team")}` });
  if (shape.cost === "salary") {
    const caps = teams.map((t) => x.salary!.caps.get(t.franchiseId)?.[0] ?? null);
    const capTotal = sumOf(caps);
    tiles.push({ key: "salary", value: usd0(leagueSeasons.salary[0]), label: `${first} Salaries`, short: `${first} Salaries`, sub: capTotal != null ? `Of ${usd0(capTotal)} in caps, if every player stays` : "If every player stays" });
  }
  if (shape.minors) tiles.push({ key: "minors", value: String(minorsAll.length), label: "Players in the Minors", short: "In the Minors", sub: shape.values ? `${usd0(sumOf(minorsAll.map((p) => counted(p.values[2]))) ?? 0)} of Frank $ by ${seasons[2]}` : null });
  if (shape.picks) tiles.push({ key: "picks", value: `${moved} of ${pickCount}`, label: `${x.picks.draftWord === "Rookie Draft" ? "Rookie " : ""}Picks Traded`, short: "Picks Traded", sub: `Through the ${pickSeasons[pickSeasons.length - 1]} ${x.picks.draftWord.toLowerCase()}` });
  if (shape.values) {
    const best = players.reduce<DfoPlayer | null>((a, p) => (p.total != null && (a == null || p.total > a.total!) ? p : a), null);
    if (best) tiles.push({ key: "best", value: usd0(best.total), label: "Most Valuable Player", short: best.name, sub: `${best.name}, ${teams.find((t) => t.franchiseId === best.franchiseId)?.name ?? ""}` });
  }

  // ── charts ──
  const max = Math.max(1, ...bases.flatMap((b) => b.seasons.map((s) => s.value)));
  const order = seasons.map((_, k) => [...teams].sort((a, b) => b.seasons[k].value - a.seasons[k].value || a.name.localeCompare(b.name)));
  const band = seasons.map((season, k) => ({ season, value: leagueSeasons.value[k] ?? 0, leader: order[k][0] ? { abbr: order[k][0].abbr, value: order[k][0].seasons[k].value } : null }));
  const ranks = teams.map((_, place) => ({ place: place + 1, cells: seasons.map((__, k) => { const t = order[k][place]; return t ? { franchiseId: t.franchiseId, abbr: t.abbr, value: t.seasons[k].value } : null; }) }));
  const yMax = niceMax(Math.max(0, ...players.map((p) => p.total ?? 0)), 20);

  // ── words ──
  const notes: string[] = [];
  if (shape.noCount) notes.push("This league has no keeper count yet, so every player carries over. The commissioner sets Keepers per Team under Settings > Offseason > Keepers.");
  if (shape.releases) notes.push("Every player stays at his new salary unless his team releases him by the Release Deadline. Releases are made on My Team.");
  if (!shape.values) notes.push("Frank has no projection for anyone on these rosters yet, so the page shows the rosters, their ages and their picks.");
  const has = [shape.values ? "its age" : null, shape.minors ? "its minor leaguers" : null, shape.picks ? "its rookie picks" : null].filter((s): s is string => !!s);
  const assetsNote = shape.values
    ? `Every team's roster in Frank's dollars for the next seven seasons${has.length ? `, with ${andList(has)}` : ""}. Click a team to open its best players.`
    : `Every team's roster${has.length ? `, with ${andList(has)}` : ""}. Click a team to open its players.`;
  const assetsFoot = [
    shape.values ? `Frank $ is Frank's projected value for each season, ${frankDollarsWords(x.valueBasis)}; a player projected under $0 adds nothing to his team. Under a number: the team's rank in the league that season. Average Age is weighted by seven-year Frank $.` : null,
    shape.cost === "salary" ? `Salaries are what the roster costs each season if every player stays, with the league's yearly raise, through ${seasons[(x.salary?.seasons ?? 1) - 1]}; Surplus is Frank $ less those salaries.` : null,
    shape.picks ? "Pick Value is the site's value for every rookie pick held, by round and draft slot; it is on the trade values' scale, not dollars." : null,
    shape.earned ? `Earned is what the roster earned in ${x.baseSeason} in this league's scoring.` : null,
  ].filter(Boolean).join(" ");
  const partnerRound = pickSeasons.slice(0, LISTED_DRAFTS);
  return {
    kind: "dynasty", baseSeason: x.baseSeason, seasons, salarySeasons: x.salary?.seasons ?? 0, pickSeasons, unit: u, shape,
    myFranchiseId: x.viewer.franchiseId, isCommissioner: x.viewer.commissioner,
    dates: x.dates, tiles, notes, teams,
    league: { seasons: leagueSeasons, total: leagueTotal, earned: x.earned ? sumOf(players.map((p) => p.earned)) : null, minors: minorsAll.length, picks: shape.picks ? pickCount : null, pickValue: shape.picks ? sumOf(tradePicks.map((pk) => pk.value)) ?? 0 : null },
    players, picks: x.picks, tradePicks,
    charts: { max, band, ranks, plot: { x0: 18, x1: 40, yMax, xTicks: [18, 22, 26, 30, 34, 38], yTicks: [0, 1, 2, 3, 4].map((i) => (yMax / 4) * i) } },
    metrics: x.metrics,
    copy: {
      assetsNote, assetsFoot,
      playersNote: shape.values ? "Every player on a roster as an asset: Frank's dollars season by season, the seven-year total, and where the dynasty boards rank him." : "Every player on a roster, and where the dynasty boards rank him.",
      playersFoot: [x.metrics ? "Consensus is the dynasty consensus rank and Staff Rank is the staff dynasty board." : null, shape.values ? "A dash under Frank $ is a prospect Frank does not project yet." : null].filter(Boolean).join(" "),
      statementFoot: `Under a number: where the team ranks in the league that season. After a what-if, the change from today's roster takes its place.${shape.picks ? ` Rookie picks run through the ${pickSeasons[pickSeasons.length - 1]} draft.` : ""}${shape.cost === "salary" ? ` Salaries are projected through ${seasons[(x.salary?.seasons ?? 1) - 1]}.` : ""}`,
      whatIfFoot: `Trade sends a player${shape.picks ? " or pick" : ""} to the partner; Cut drops him from the roster. The ledger prices each side in Frank's dollars by season. This is a second read beside the trade calculator's verdict, which stays on the dynasty trade values.`,
      partnerPicks: shape.picks && partnerRound.length ? `Its picks in rounds 1 and ${LISTED_ROUNDS} through ${partnerRound[partnerRound.length - 1]} follow.` : null,
      runwayNote: "Each column is one season of a roster's Frank $, split by age group, on one scale for every team. Under it, the team's rank that season.",
      plotFoot: `Each dot is a player at his age and his Frank $ for ${first} to ${last}. Players worth less than ${u}1 over seven years are left off.`,
    },
  };
}

// ── The what-if ──────────────────────────────────────────────────────────────

const MAX_MOVES = 60;
const idList = (v: unknown): string[] => (Array.isArray(v) ? Array.from(new Set(v.filter((s): s is string => typeof s === "string" && !!s))).slice(0, MAX_MOVES) : []);

/** A scenario as the sums read it: every list present, each id once. */
export function dfoScenario(raw: unknown): Required<DfoScenario> {
  const s = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { partner: typeof s.partner === "string" && s.partner ? s.partner : null, send: idList(s.send), cut: idList(s.cut), get: idList(s.get), sendPicks: idList(s.sendPicks), getPicks: idList(s.getPicks) };
}

/** How many moves a scenario holds. */
export const dfoMoves = (s: Required<DfoScenario>) => s.send.length + s.cut.length + s.get.length + s.sendPicks.length + s.getPicks.length;

/**
 * POST /front-office/dynasty/what-if: `franchiseId` after a trade with one partner and any cuts. Both teams' seasons
 * with the change on each, the picked team's dot strips with where it stood, and the ledger in Frank's dollars by
 * season. `{ problem }` for a scenario that cannot be read, in plain words. Nothing is saved, and nothing here says who
 * wins a trade.
 */
export function dynastyWhatIf(x: DfoInput, franchiseId: string, raw: unknown): DfoWhatIf | { problem: string } {
  const sc = dfoScenario(raw);
  const shape = dfoShape(x);
  const team = x.teams.find((t) => t.franchiseId === franchiseId);
  if (!team) return { problem: "That team is not in this league." };
  const trading = sc.send.length + sc.get.length + sc.sendPicks.length + sc.getPicks.length > 0;
  const partner = sc.partner ? x.teams.find((t) => t.franchiseId === sc.partner) ?? null : null;
  if (sc.partner && !partner) return { problem: "That trade partner is not in this league." };
  if (partner && partner.franchiseId === franchiseId) return { problem: "A team cannot trade with itself. Pick another team as the partner." };
  if (trading && !partner) return { problem: "Pick a team to trade with first." };

  const players = dfoPlayers(x);
  const picks = dfoTradePicks(x.picks);
  const mine = players.filter((p) => p.franchiseId === franchiseId);
  const theirs = partner ? players.filter((p) => p.franchiseId === partner.franchiseId) : [];
  const find = (list: readonly DfoPlayer[], id: string) => list.find((p) => p.playerId === id) ?? null;
  for (const id of [...sc.send, ...sc.cut]) if (!find(mine, id)) return { problem: `${x.players.get(id)?.name ?? "That player"} is not on ${team.name}'s roster.` };
  const both = sc.send.find((id) => sc.cut.includes(id));
  if (both) return { problem: `${find(mine, both)!.name} cannot be both traded and cut.` };
  for (const id of sc.get) if (!find(theirs, id)) return { problem: `${x.players.get(id)?.name ?? "That player"} is not on ${partner?.name ?? "the partner"}'s roster.` };
  const pickOf = (key: string) => picks.find((pk) => pk.key === key) ?? null;
  for (const key of sc.sendPicks) { const pk = pickOf(key); if (!pk || pk.ownerId !== franchiseId) return { problem: `${team.name} does not hold ${pk ? `the ${pk.label} pick it is sending` : "one of the picks it is sending"}.` }; }
  for (const key of sc.getPicks) { const pk = pickOf(key); if (!pk || pk.ownerId !== partner?.franchiseId) return { problem: `${partner?.name ?? "The partner"} does not hold ${pk ? `the ${pk.label} pick asked for` : "one of the picks asked for"}.` }; }

  const sent = sc.send.map((id) => find(mine, id)!), cut = sc.cut.map((id) => find(mine, id)!), got = sc.get.map((id) => find(theirs, id)!);
  const gone = new Set([...sent, ...cut].map((p) => p.key)), taken = new Set(got.map((p) => p.key));
  const sentPicks = new Set(sc.sendPicks), gotPicks = new Set(sc.getPicks);
  const rosterOf = (fid: string): DfoPlayer[] | null =>
    fid === franchiseId ? [...mine.filter((p) => !gone.has(p.key)), ...got]
      : partner && fid === partner.franchiseId ? [...theirs.filter((p) => !taken.has(p.key)), ...sent]
        : null;
  const ownerOf = (pk: DfoTradePick) => (sentPicks.has(pk.key) ? partner!.franchiseId : gotPicks.has(pk.key) ? franchiseId : pk.ownerId);

  const before = basesFor(x, players, picks);
  const after = basesFor(x, players, picks, rosterOf, ownerOf);
  const was = new Map(before.filter((b) => b.team.franchiseId === franchiseId || b.team.franchiseId === partner?.franchiseId).map((b) => [b.team.franchiseId, b.seasons] as const));
  const baseTeams = rankTeams(x, before);
  const ranked = rankTeams(x, after, was);
  const i = ranked.findIndex((t) => t.franchiseId === franchiseId);
  const j = partner ? ranked.findIndex((t) => t.franchiseId === partner.franchiseId) : -1;
  const moves = dfoMoves(sc);
  const two = trading && j >= 0 ? j : null;
  const now: DfoTeam = { ...ranked[i], strips: stripsFor(x, shape, ranked, i, { was: baseTeams[i], two }) };
  const other: DfoTeam | null = j >= 0 ? { ...ranked[j], strips: stripsFor(x, shape, ranked, j, { was: baseTeams[j], two: trading ? i : null }) } : null;

  // ── the ledger: what goes each way, in Frank's dollars by season ──
  const pickLabels = (keys: readonly string[]) => keys.map((k) => pickOf(k)!.label);
  const row = (label: string, list: readonly DfoPlayer[], keys: readonly string[], sign: 1 | -1): DfoLedgerRow => ({
    label, names: [...list.map((p) => p.name), ...pickLabels(keys)].join(", ") || "Nothing yet",
    seasons: now.seasons.map((_, k) => (list.length ? tenths(sign * list.reduce((a, p) => a + (p.values[k] ?? 0), 0)) : null)),
    total: list.length ? tenths(sign * list.reduce((a, p) => a + (p.total ?? 0), 0)) : null,
    pickValue: keys.length ? tenths(sign * keys.reduce((a, k) => a + (pickOf(k)!.value ?? 0), 0)) : null,
  });
  const base = baseTeams[i];
  const net: DfoLedgerRow = {
    label: `Net for ${team.abbr}`, names: "",
    seasons: now.seasons.map((s, k) => (moves ? tenths(s.value - base.seasons[k].value) : null)),
    total: moves ? tenths((now.total.value ?? 0) - (base.total.value ?? 0)) : null,
    pickValue: sc.sendPicks.length + sc.getPicks.length ? tenths((now.picks?.value ?? 0) - (base.picks?.value ?? 0)) : null,
  };

  const capNotes: string[] = [];
  if (shape.cost === "salary" && shape.cap) {
    for (const t of [now, other]) {
      const s0 = t?.seasons[0];
      if (!t || !s0 || s0.room == null || !s0.change || (s0.change.room == null && s0.change.salary == null)) continue;
      capNotes.push(s0.room < 0
        ? `${t.name} would be ${fmtMoney(-s0.room, x.unit)} over its ${s0.season} cap${shape.capLimits ? ", which the league blocks" : " (the cap is shown only here)"}.`
        : `${t.name} would have ${fmtMoney(s0.room, x.unit)} of ${s0.season} cap room.`);
    }
  }
  return {
    moves, team: now, partner: other,
    ledger: { sends: row(`${team.abbr} Sends`, sent, sc.sendPicks, -1), gets: row(`${team.abbr} Gets`, got, sc.getPicks, 1), net, cut: cut.length ? `Cut: ${cut.map((p) => p.name).join(", ")}` : null },
    capNotes,
  };
}

// ── The 7-Year Projections ──────────────────────────────
// Every roster's seven seasons as the Front Office sums them (seasonsFor, rankTeams), with what the page reads off
// them: each season's place, share and gap to the top three, the roster's middle half of outcomes (the trade
// calculator's own rule for a group of players, sideWindow), the seasons a team contends, the season it falls out,
// who carries each season, and who is arriving and fading. React only lays these out.

/** A player is Arriving when his best season after next beats next season's dollars by this factor and is worth at
 *  least ARRIVING_MIN dollars; the lists hold WINDOW_LIST players and each season names CARRIERS players. */
const ARRIVING_RISE = 1.15, ARRIVING_MIN = 3, WINDOW_LIST = 6, CARRIERS = 3;

export interface DfoWindowOpts {
  /** Each counted player's stored seasons with their ranges, keyed by the roster's player id (the input's). */
  ranges: ReadonlyMap<string, readonly WindowSeasonRow[]>;
  /** Frank's first season: one projection with no range of its own, so no range is drawn for it or before it. */
  frankFrom: number | null;
  counted: DfoWindow["counted"];
  keeperCount: number | null;
  /** Keepers mode: each team's picked and likely counts, and the players filled in as likely (`franchiseId:playerId`). */
  keepers: ReadonlyMap<string, { picked: number; likely: number }> | null;
  likely: ReadonlySet<string>;
}

/** The seasons a team is in the top three, in words: a run as "2027 to 2032", a broken set listed, none as "None". */
export function contentionWords(seasons: readonly number[]): string {
  if (!seasons.length) return "None";
  if (seasons.length === 1) return String(seasons[0]);
  const run = seasons.every((s, k) => k === 0 || s === seasons[k - 1] + 1);
  return run ? `${seasons[0]} to ${seasons[seasons.length - 1]}` : seasons.join(", ");
}

/** Players worth more later than next season (the biggest climb first, with the season they peak) and players who fall
 *  the most from next season to three seasons after it. */
export function arrivingAndFading(list: readonly Pick<DfoPlayer, "key" | "values">[], seasons: readonly number[]): Pick<DfoWindowTeam, "arriving" | "fading"> {
  const v = (p: Pick<DfoPlayer, "values">, k: number) => counted(p.values[k]);
  const later = (p: Pick<DfoPlayer, "values">) => Math.max(0, ...p.values.slice(2).map((x) => counted(x)));
  const climb = list.filter((p) => later(p) > v(p, 1) * ARRIVING_RISE && later(p) >= ARRIVING_MIN)
    .sort((a, b) => (later(b) - v(b, 1)) - (later(a) - v(a, 1)) || a.key.localeCompare(b.key)).slice(0, WINDOW_LIST);
  const arriving = climb.map((p) => {
    let k = 0;
    p.values.forEach((_, i) => { if (v(p, i) > v(p, k)) k = i; });
    return { key: p.key, season: seasons[k], value: tenths(v(p, k)) };
  });
  const fading = list.map((p) => ({ key: p.key, change: tenths(v(p, 4) - v(p, 1)) })).filter((p) => p.change < 0)
    .sort((a, b) => a.change - b.change || a.key.localeCompare(b.key)).slice(0, WINDOW_LIST)
    .map((p) => ({ key: p.key, from: seasons[1], to: seasons[4], change: p.change }));
  return { arriving, fading };
}

/** The 7-Year Projections over the counted rosters in `x` (the caller has already cut each roster to its keepers or
 *  left it whole). Every season's numbers; a free member gets dfoWindowFirstSeason of it. */
export function dynastyWindow(x: DfoInput, o: DfoWindowOpts): DfoWindow {
  const seasons = dfoSeasons(x.baseSeason);
  const players = dfoPlayers(x);
  const teams = rankTeams(x, basesFor(x, players, []));
  const byKey = new Map(players.map((p) => [p.key, p]));
  const n = seasons.length;
  const col = (k: number) => teams.map((t) => t.seasons[k].value).sort((a, b) => b - a);
  const sum = seasons.map((_, k) => tenths(teams.reduce((a, t) => a + t.seasons[k].value, 0)));
  const third = seasons.map((_, k) => col(k)[DFO_CONTEND_PLACES - 1] ?? 0);
  const fourth = seasons.map((_, k) => col(k)[DFO_CONTEND_PLACES] ?? null);
  const avg = sum.map((s) => tenths(teams.length ? s / teams.length : 0));
  const share = (v: number, k: number) => (sum[k] > 0 ? tenths((v / sum[k]) * 100) : 0);
  const lates = teams.map((t) => tenths(t.seasons.slice(3).reduce((a, s) => a + s.value, 0)));
  const ranged = (k: number) => (o.frankFrom == null ? k > 0 : seasons[k] > o.frankFrom);

  const out = teams.map((t, i): DfoWindowTeam => {
    const list = t.roster.map((key) => byKey.get(key)!).filter(Boolean);
    const side = sideWindow(list.map((p) => windowFromRows(o.ranges.get(p.playerId) ?? [], seasons)), n);
    const places = t.seasons.map((s) => s.rank.value);
    const contend = seasons.filter((_, k) => places[k] != null && places[k]! <= DFO_CONTEND_PLACES);
    const firstIn = contend.length ? seasons.indexOf(contend[0]) : -1;
    const outAt = firstIn >= 0 ? places.findIndex((p, k) => k > firstIn && p != null && p > DFO_CONTEND_PLACES) : -1;
    const known = places.filter((p): p is number => p != null);
    const bestPlace = known.length ? Math.min(...known) : null;
    return {
      franchiseId: t.franchiseId, name: t.name, mine: t.mine,
      seasons: t.seasons.map((s, k): DfoWindowSeason => {
        const place = places[k];
        const ahead = place != null && place <= DFO_CONTEND_PLACES;
        const gap = ahead ? (fourth[k] != null ? { word: `Ahead of ${ordinal(DFO_CONTEND_PLACES + 1)}`, value: tenths(s.value - fourth[k]!) } : null)
          : { word: `Behind ${ordinal(DFO_CONTEND_PLACES)}`, value: tenths(third[k] - s.value) };
        return {
          season: s.season, value: s.value, u25: s.u25, mid: s.mid, old: s.old, hit: s.hit, pit: s.pit,
          // sideWindow adds the players' distances from their estimates; they are laid around the team's own sum.
          lo: ranged(k) ? tenths(Math.max(0, s.value - (side.mid[k] - side.lo[k]))) : null, hi: ranged(k) ? tenths(s.value + (side.hi[k] - side.mid[k])) : null,
          place, top: ahead, share: share(s.value, k), gap,
          carriers: list.filter((p) => counted(p.values[k]) > 0).sort((a, b) => counted(b.values[k]) - counted(a.values[k]) || a.name.localeCompare(b.name)).slice(0, CARRIERS).map((p) => p.key),
        };
      }),
      total: t.total.value, totalPlace: t.totalRank.value, sides: { hit: t.total.hit, pit: t.total.pit }, age: t.age, ageRank: t.ageRank,
      contention: { seasons: contend, words: contentionWords(contend) },
      best: bestPlace != null ? { place: bestPlace, seasons: seasons.filter((_, k) => places[k] === bestPlace) } : null,
      fallsOut: outAt >= 0 ? { season: seasons[outAt], place: places[outAt]! } : null,
      late: n > 3 ? { from: seasons[3], value: lates[i], place: foRank(lates, i) } : null,
      roster: list.map((p) => p.key),
      keepers: o.keepers?.get(t.franchiseId) ?? null,
      ...arrivingAndFading(list, seasons),
    };
  }).sort((a, b) => (a.totalPlace ?? Infinity) - (b.totalPlace ?? Infinity) || a.name.localeCompare(b.name));

  const first = seasons[0];
  const notes = [
    `Frank's dollars for every counted player, added up season by season. ${first} is Frank's projection for that season; the seasons after it are his seven-year values, expected values that fold in the chance a player stops earning, so every team's total falls after ${first}.`,
    "The bar beside each column is the middle half of outcomes for the roster. A player Frank projects under $0 adds nothing to his team.",
    o.counted === "keepers" && o.keeperCount != null
      ? `Keepers counts each team's picked keepers, filled up to ${o.keeperCount} with its likely ones (its Suggested Keepers). Whole Roster counts every rostered player.`
      : "Every rostered player counts.",
  ];
  return {
    seasons, shown: n, locked: false, counted: o.counted, keeperCount: o.keeperCount,
    league: { sum, avg, third, avgShare: avg.map((a, k) => share(a, k)), thirdShare: third.map((v, k) => share(v, k)) },
    teams: out,
    players: Object.fromEntries(players.map((p): [string, DfoWindowPlayer] => [p.key, {
      key: p.key, playerId: p.playerId, name: p.name, positions: p.positions, mlbTeam: p.mlbTeam, age: p.age, side: p.side,
      values: p.values, total: p.total, likely: o.likely.has(p.key),
    }])),
    notes,
  };
}

/** What a member without Pro gets: every number after the first season is
 *  removed, and so is everything worked out from them (totals, contention, the late seasons, arriving and fading, the
 *  value age). Teams and rosters are ordered by the first season.
 */
export function dfoWindowFirstSeason(w: DfoWindow): DfoWindow {
  const one = <T>(xs: readonly T[]) => xs.slice(0, 1);
  const first = (key: string) => counted(w.players[key]?.values[0]);
  const teams = w.teams.map((t): DfoWindowTeam => ({
    ...t, seasons: one(t.seasons).map((s) => ({ ...s, lo: null, hi: null })),
    total: null, totalPlace: null, sides: null, age: null, ageRank: null,
    contention: { seasons: [], words: "" }, best: null, fallsOut: null, late: null,
    roster: [...t.roster].sort((a, b) => first(b) - first(a) || a.localeCompare(b)),
    arriving: [], fading: [],
  })).sort((a, b) => (a.seasons[0]?.place ?? Infinity) - (b.seasons[0]?.place ?? Infinity) || a.name.localeCompare(b.name));
  return {
    ...w, shown: 1, locked: true,
    league: { sum: one(w.league.sum), avg: one(w.league.avg), third: one(w.league.third), avgShare: one(w.league.avgShare), thirdShare: one(w.league.thirdShare) },
    teams,
    players: Object.fromEntries(Object.entries(w.players).map(([k, p]) => [k, { ...p, values: one(p.values), total: null }])),
  };
}
