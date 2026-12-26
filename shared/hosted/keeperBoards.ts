/**
 * The keeper boards that look past one team (Keeper and Dynasty Values, Phases 3 and 4): the League tab's Keeper Market
 * and the auction inflation keepers make, the keeper side of a trade with each team's cap before and after
 *, the draft room's keeper seats at Round Value and the auction's inflated prices, Round Value on
 * the picks board (surface 9), Dynasty Power (surface 11) and the deadline reminder's best keeps (surface 12).
 *
 * Every figure starts from one player's outlook, which keeperOutlook.ts owns: this module adds the league's up.
 */
import { costLabel } from "./keeperCost";
import { keptSalaryCounts } from "./keeperSalaryCap";
import { fmtMoney, fmtSurplus, fmtValue, cents } from "./money";
import { ordinal } from "./ordinal";
import { fmtIsoMonthDay } from "./etTime";
import { shortNameOf } from "../baseball/sevenYearSeasons";
import { frankDollarsWords, type FrankBasis } from "./leagueFrank";
import { andList, plural } from "../words";
import { finite } from "./jsonRead";
import { outlookSeasons, toneOf, roundValues, roundValueOf, type FrankSeason, type OutlookContext, type OutlookCost, type PlayerOutlook, outlookHint, type NextSeasonValue, nextSeasonValue, bestKeepCompare, bestKeepsOrder, type KeeperDeskRules, type DeskTeam, type SetSummary, summarize, seatMovedLine, numWord, niceMax } from "./keeperOutlook";

// The League tab's Keeper Market ────────────────────────

/**
 * The value an auction's rosters will hold: the best `spots` Proj $ in the set (teams times roster spots), a
 * negative one counted as $0. Cents.
 */
export function valuePool(values: Iterable<number>, spots: number): number {
  const n = Math.max(0, Math.floor(Number(spots) || 0));
  const best = Array.from(values).filter(finite).sort((a, b) => b - a).slice(0, n);
  return cents(best.reduce((s, v) => s + Math.max(0, v), 0));
}

export interface AuctionInflation {
  /** (money left / value left) / (total budget / total value) - 1; null without value to price. */
  inflation: number | null;
  /** League dollars per dollar of Proj $ still on the board (money left / value left): a player's price is his value times it. */
  rate: number | null;
  /** "+15%", "0%", "-4%"; "-" without one. */
  label: string;
  /** "A $20 player should go for about $23."; null without one. */
  example: string | null;
}

/**
 * Auction inflation: keepers take value off the board for less (or more) than it would fetch,
 * so the money left chases a different amount of value than in a fresh auction. Inflation is (money left / value left)
 * divided by (total budget / total value), less one; value is Proj $ (valuePool). The example prices a player a
 * fresh auction would sell for $20.
 */
export function auctionInflation(x: { budgetTotal: number; moneyLeft: number; valueTotal: number; valueLeft: number }, unit = "$"): AuctionInflation {
  if (!(x.budgetTotal > 0) || !(x.valueTotal > 0) || !(x.valueLeft > 0) || !finite(x.moneyLeft)) return { inflation: null, rate: null, label: "-", example: null };
  const rate = Math.max(0, x.moneyLeft) / x.valueLeft;
  const inflation = rate / (x.budgetTotal / x.valueTotal) - 1;
  const pct = Math.round(inflation * 100);
  return { inflation, rate, label: `${pct > 0 ? "+" : pct < 0 ? "-" : ""}${Math.abs(pct)}%`, example: `A ${unit}20 player should go for about ${fmtMoney(Math.max(0, Math.round(20 * (1 + inflation))), unit)}.` };
}

/**
 * The auction a league's keepers leave (the Keeper Market's and the Front Office's one sum): every team's budget, the
 * money left after the kept salaries, and the inflation that makes. The value pool is the best teams-times-spots players
 * in Frank's set (`pool`), and the value left is the best of those not kept, for the spots still open.
 */
export function keeperAuctionMoney(x: { budget: number; teams: number; spots: number; salary: number; pool: ReadonlyMap<string, number>; keptIds: ReadonlySet<string>; kept: number }, unit = "$"): { budgetTotal: number; moneyLeft: number; valueLeft: number; inf: AuctionInflation } {
  const budgetTotal = cents(x.budget * x.teams);
  const moneyLeft = cents(budgetTotal - x.salary);
  const spots = x.teams * Math.max(0, Math.floor(x.spots));
  const left = Array.from(x.pool).filter(([id]) => !x.keptIds.has(id)).map(([, v]) => v);
  const valueLeft = valuePool(left, spots - x.kept);
  return { budgetTotal, moneyLeft, valueLeft, inf: auctionInflation({ budgetTotal, moneyLeft, valueTotal: valuePool(x.pool.values(), spots), valueLeft }, unit) };
}

/**
 * A player's price at the auction's rate: his Proj $ times it, whole dollars, never under the league's minimum bid
 * (`minBid`, $0 where the caller has none): a player priced under replacement in the league's own values still costs the minimum to win. Null without either.
 */
export function inflatedPrice(value: number | null | undefined, rate: number | null | undefined, minBid = 0): number | null {
  return finite(value) && finite(rate) ? Math.max(0, minBid, Math.round(value * rate)) : null;
}

/** One team in the market: its desk rows (each player with next season's cost and value) and the players it keeps. */
export interface MarketTeamInput {
  franchiseId: string;
  name: string;
  mine: boolean;
  team: DeskTeam;
  /** Its kept flags; every rostered player where the league keeps everyone or the cut for next season has run. */
  keptIds: ReadonlySet<string>;
}

export interface KeeperMarketInput {
  r: KeeperDeskRules;
  teams: readonly MarketTeamInput[];
  /** Other teams' keepers are hidden from the viewer until the deadline: the card shows league totals only. */
  hidden: boolean;
  /** The coming auction's budget per team; null in a snake league. */
  auction: { budget: number } | null;
  /** Roster spots per team (the coming draft's rounds): the value pool is the best teams-times-spots players. */
  spots: number;
  /** Every player's Proj $ in Frank's set, by player. */
  pool: ReadonlyMap<string, number>;
  /** The keeper deadline (ISO day); null where the league keeps everyone. */
  deadline: string | null;
}

export interface MarketTile { key: "salary" | "cost" | "count" | "value" | "money" | "inflation"; label: string; value: string; sub: string; tone: "pos" | "neg" | null }
export interface MarketBar { franchiseId: string; name: string; mine: boolean; amount: number; label: string }
export interface MarketBest {
  franchiseId: string; team: string; mine: boolean; player: string | null; amount: string; tone: "pos" | "neg" | null;
  /** The keeper himself, for a full player row: id, full name, positions, club and age. */
  playerId: string | null; fullName: string | null; positions: string[]; club: string | null; age: number | null;
  /** The number behind `amount`, for a bar to scale; null for a team that keeps nobody. */
  worth?: number | null;
}
export interface KeeperMarket {
  /** "2027 · 12 teams · $260 each · Keeper deadline Mar 1". */
  head: string;
  tiles: MarketTile[];
  /** Value Kept over the players kept; null while nobody is kept. */
  average?: { label: string; value: string } | null;
  /** Cap leagues: each team's cap room next season after its kept salary, high to low. */
  capRoom: { title: string; sub: string; /** What the room is, without the words on the drawing's colors. */ basis?: string; bars: MarketBar[]; min: number; max: number; summary: string } | null;
  /** Pick leagues: the rounds each team's keepers take, seated the way the draft seats them. */
  rounds: { title: string; sub: string; rows: { franchiseId: string; name: string; mine: boolean; rounds: string; moved: string | null }[] } | null;
  inflation: { title: string; body: string } | null;
  /** Your team first, then the best keeps. `more` is the link to every team when the card shows the first four.
   *  `byValue`: every row best first, yours in its place; `top`: the first MARKET_BEST_ROWS - 1 of those, yours in
   *  place of the last when it ranks lower (the hosted phone's card, Dec 3 2026). */
  best: { title: string; /** What each amount is: "2027 Proj $" or "2027 Keeper Surplus". */ amountHead?: string; rows: MarketBest[]; more: string | null; byValue: MarketBest[]; top: MarketBest[] } | null;
  note: string | null;
}

/** How many Best Keeper rows the card shows before All N Teams. */
export const MARKET_BEST_ROWS = 4;

/**
 * The Keeper Market card: what the league keeps for next season, league-wide (Salary Kept or the Round Value
 * of the rounds kept, Value Kept), and in an auction league the money left and the inflation it makes; then each team's
 * cap room (cap leagues) or rounds used (pick leagues) and its best keeper. Each team's set is priced and seated the way
 * the desk does it (summarize). While the league hides other teams' keepers the card shows league totals only.
 */
export function keeperMarket(x: KeeperMarketInput): KeeperMarket {
  const { r } = x;
  const u = r.unit, n = r.season, nTeams = x.teams.length;
  const figures = x.teams.map((t) => { const picked = t.team.players.filter((p) => t.keptIds.has(p.playerId)); return { t, picked, s: summarize(r, t.team, picked) }; });
  const kept = figures.reduce((a, f) => a + f.picked.length, 0);
  const keptIds = new Set(figures.flatMap((f) => f.picked.map((p) => p.playerId)));
  const total = (pick: (s: SetSummary) => number | null) => cents(figures.reduce((a, f) => a + (pick(f.s) ?? 0), 0));
  const cost = total((s) => s.cost), value = total((s) => s.value), surplus = total((s) => s.surplus);
  const priced = r.kind !== "values";
  const across = `${plural(kept, "keeper")} across ${plural(nTeams, "team")}`;
  const tiles: MarketTile[] = [
    r.kind === "salary" ? { key: "salary", label: "Salary Kept", value: fmtMoney(cost, u), sub: across, tone: null }
      : r.kind === "pick" ? { key: "cost", label: "Round Value Kept", value: fmtValue(cost, u), sub: `${across}, at the rounds they take`, tone: null }
      : { key: "count", label: "Players Kept", value: String(kept), sub: `Across ${plural(nTeams, "team")}`, tone: null },
    {
      key: "value", label: "Value Kept", value: fmtValue(value, u), tone: null,
      sub: !kept ? "No keepers marked yet" : priced ? `Their Proj $: ${fmtValue(Math.abs(surplus), u)} ${surplus < 0 ? "less" : "more"} than they cost` : `Their ${n} Proj $`,
    },
  ];
  let inflation: KeeperMarket["inflation"] = null;
  if (x.auction) {
    const salary = r.kind === "salary" ? cost : 0;
    const { budgetTotal, moneyLeft, inf } = keeperAuctionMoney({ budget: x.auction.budget, teams: nTeams, spots: x.spots, salary, pool: x.pool, keptIds, kept }, u);
    tiles.push({ key: "money", label: "Money Left for the Auction", value: fmtMoney(moneyLeft, u), sub: `Of ${fmtMoney(budgetTotal, u)} in budgets`, tone: null });
    tiles.push({ key: "inflation", label: "Auction Inflation", value: inf.label, sub: inf.example ?? "There is no projection to price it yet", tone: null });
    if (inf.inflation != null && kept) {
      inflation = {
        title: "What Inflation Means",
        body: `Keepers took ${fmtValue(value, u)} of value off the board for ${salary > 0 ? fmtMoney(salary, u) : "nothing"}. The ${fmtMoney(moneyLeft, u)} left now chases ${inf.inflation >= 0 ? "less value than a fresh auction, so prices run high" : "more value than a fresh auction, so prices run low"}. The draft room shows each player's inflated price beside his Proj $.`,
      };
    }
  }
  const shown = !x.hidden;
  let capRoom: KeeperMarket["capRoom"] = null;
  if (shown && r.kind === "salary" && figures.some((f) => f.s.capRoom != null)) {
    const bars: MarketBar[] = figures.filter((f) => f.s.capRoom != null)
      .map((f) => ({ franchiseId: f.t.franchiseId, name: f.t.name, mine: f.t.mine, amount: f.s.capRoom!, label: fmtMoney(f.s.capRoom!, u) }))
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
    const caps = Array.from(new Set(figures.map((f) => f.t.team.capNext).filter(finite)));
    const me = bars.find((b) => b.mine);
    const first = bars[0], last = bars[bars.length - 1];
    const basis = caps.length === 1 ? `${fmtMoney(caps[0], u)} cap less kept salary.` : "Each team's cap less its kept salary.";
    capRoom = {
      title: `${n} Cap Room by Team`, basis,
      sub: `${basis}${me ? " Your team in blue." : ""}`,
      bars, min: Math.min(0, ...bars.map((b) => b.amount)), max: Math.max(0, ...caps, ...bars.map((b) => b.amount)),
      summary: `Cap room by team after keepers, from ${first.name} ${first.label} down to ${last.name} ${last.label}${me ? `; ${me.name} has ${me.label}` : ""}.`,
    };
  }
  const rounds: KeeperMarket["rounds"] = shown && r.kind === "pick" ? {
    title: "Rounds Used by Team",
    sub: "The rounds each team's keepers take, seated the way the draft seats them.",
    rows: figures.map((f) => ({ franchiseId: f.t.franchiseId, name: f.t.name, mine: f.t.mine, rounds: f.s.seats?.rounds.length ? f.s.seats.rounds.join(", ") : "None", moved: f.s.seats?.moved ? seatMovedLine(f.s.seats.moved) : null })),
  } : null;
  let best: KeeperMarket["best"] = null;
  if (shown && kept) {
    const keyed = figures.map((f) => {
      const b = bestKeepsOrder(f.picked)[0] ?? null;
      const amount = b?.next ? (priced ? b.next.surplus : b.next.value) : null;
      return {
        key: amount,
        row: {
          franchiseId: f.t.franchiseId, team: f.t.name, mine: f.t.mine, player: b ? shortNameOf(b.name) : null, amount: b?.next ? (priced ? b.next.surplusLabel ?? "-" : b.next.valueLabel) : "", tone: priced ? b?.next?.tone ?? null : null,
          playerId: b?.playerId ?? null, fullName: b?.name ?? null, positions: b?.positions ?? [], club: b?.club ?? null, age: b?.age ?? null, worth: amount,
        } as MarketBest,
      };
    });
    const byKey = (a: { key: number | null; row: MarketBest }, b: { key: number | null; row: MarketBest }) => (b.key ?? -Infinity) - (a.key ?? -Infinity) || a.row.team.localeCompare(b.row.team);
    const rows = [...keyed].sort((a, b) => Number(b.row.mine) - Number(a.row.mine) || byKey(a, b)).map((x) => x.row);
    const byValue = [...keyed].sort(byKey).map((x) => x.row);
    const firstRows = byValue.slice(0, MARKET_BEST_ROWS - 1);
    const mineRow = byValue.find((row) => row.mine);
    const top = !mineRow || firstRows.includes(mineRow) ? firstRows : [...byValue.filter((row) => !row.mine).slice(0, MARKET_BEST_ROWS - 2), mineRow];
    best = { title: "Best Keeper on Each Team", amountHead: `${n} ${priced ? "Keeper Surplus" : "Proj $"}`, rows, more: rows.length > MARKET_BEST_ROWS ? `All ${nTeams} Teams` : null, byValue, top };
  }
  const head = [String(n), plural(nTeams, "team"), x.auction ? `${fmtMoney(x.auction.budget, u)} each` : null, x.deadline ? `Keeper deadline ${fmtIsoMonthDay(x.deadline)}` : null].filter(Boolean).join(" · ");
  const note = x.hidden ? `Each team's keepers stay hidden until the keeper deadline${x.deadline ? `, ${fmtIsoMonthDay(x.deadline)}` : ""}, so the card shows league totals only.`
    : !kept ? "No keepers marked yet. The totals fill in as teams mark their keepers." : null;
  const average = kept ? { label: "Average Keeper", value: fmtMoney(cents(value / kept), u) } : null;
  return { head, tiles, average, capRoom, rounds, inflation, best, note };
}

// The keeper side of a trade ────────────────────────────

/** A player on a team in the deal, with his outlook. */
export interface TradeRosterPlayer { playerId: string; name: string; minors: boolean; o: PlayerOutlook }

export interface TradeKeeperInput {
  /** The teams in the deal: each roster before it and the team's cap next season (null without one). */
  teams: readonly { franchiseId: string; name: string; roster: readonly TradeRosterPlayer[]; capNext: number | null }[];
  /** The players changing hands, and the ones a team drops to fit. */
  moves: readonly { playerId: string; from: string; to: string }[];
  drops: readonly { playerId: string; from: string }[];
  /** The league's keeper count; null where it keeps everyone. */
  keepCount: number | null;
  /** The share of a Minors salary the cap counts. */
  minorsPct: number;
}

export interface TradeKeeperRow { playerId: string; name: string; toId: string; to: string; cost: string; costSub: string | null; value: string; surplus: string; tone: "pos" | "neg" | null }
export interface TradeKeeperTile { franchiseId: string; label: string; value: string; sub: string; tone: "pos" | "neg" | null }
export interface TradeCapBar { franchiseId: string; name: string; before: number; after: number; beforeLabel: string; afterLabel: string; cap: number; over: boolean }
export interface TradeKeeperImpact {
  season: number;
  /** The players table's heads: Player, Goes To, the cost, Proj $, Surplus. */
  heads: { player: string; to: string; cost: string; value: string; surplus: string };
  rows: TradeKeeperRow[];
  /** Keeper Value for each team: the next-season surplus it gains or gives up. */
  tiles: TradeKeeperTile[];
  /** Salary leagues: each player's salary the next three seasons, and the difference between the sides. */
  salary: { title: string; seasons: number[]; rows: { playerId: string; name: string; cells: string[] }[]; totals: { label: string; cells: string[] }[]; note: string } | null;
  /** Cap leagues: each team's salary next season against its cap, before and after the deal. */
  cap: { title: string; caption: string; bars: TradeCapBar[]; capLabel: string | null; max: number; line: string; summary: string } | null;
}

const signedMoney = (v: number, unit: string) => `${v > 0 ? "+" : ""}${fmtMoney(v, unit)}`;

/**
 * The keeper side of a deal, in a league whose keepers cost something: each player's next-season cost, Next
 * Season $ and surplus; each team's Keeper Value (the surplus it receives less the surplus it sends); the salary in the
 * deal for the next three seasons (salary leagues); and each team's salary next season before and after the deal
 * against its cap (cap leagues). A team's salary counts its kept players: every player where the league keeps everyone
 * or the cut has set next season's salaries, else its keeper count's best by surplus (teamOutlook's Salary Committed).
 * Null in a values-only league or a deal that moves no player.
 */
export function tradeKeeperValue(ctx: OutlookContext, x: TradeKeeperInput): TradeKeeperImpact | null {
  if (ctx.kind === "values") return null;
  const u = ctx.unit ?? "$";
  const n = ctx.baseSeason + 1;
  const nameOf = (fid: string) => x.teams.find((t) => t.franchiseId === fid)?.name ?? "A team";
  const moving = x.moves.flatMap((m) => { const p = x.teams.find((t) => t.franchiseId === m.from)?.roster.find((q) => q.playerId === m.playerId); return p ? [{ m, p }] : []; });
  if (!moving.length) return null;
  const rows: TradeKeeperRow[] = moving.map(({ m, p }) => {
    const s = nextSeasonValue(ctx, p.o);
    return { playerId: p.playerId, name: p.name, toId: m.to, to: nameOf(m.to), cost: s.costLabel ?? "-", costSub: s.costSub, value: s.valueLabel, surplus: s.surplusLabel ?? "-", tone: s.tone };
  });
  const sum = (xs: (number | null | undefined)[]) => cents(xs.reduce((a: number, v) => a + (finite(v) ? v : 0), 0));
  const at = (p: TradeRosterPlayer, i: number) => p.o.seasons[i];
  const costWord = ctx.kind === "salary" ? "salary" : "in Round Value";
  const costAmount = (v: number) => (ctx.kind === "salary" ? fmtMoney(v, u) : fmtValue(v, u));
  const tiles: TradeKeeperTile[] = x.teams.map((t) => {
    const ins = moving.filter((v) => v.m.to === t.franchiseId).map((v) => at(v.p, 0));
    const outs = moving.filter((v) => v.m.from === t.franchiseId).map((v) => at(v.p, 0));
    const surplus = cents(sum(ins.map((s) => s.surplus)) - sum(outs.map((s) => s.surplus)));
    const dv = cents(sum(ins.map((s) => s.value)) - sum(outs.map((s) => s.value)));
    const dc = cents(sum(ins.map((s) => s.cost.amount)) - sum(outs.map((s) => s.cost.amount)));
    const valuePart = dv === 0 ? "Same Proj $" : `${fmtValue(Math.abs(dv), u)} ${dv > 0 ? "more" : "less"} Proj $`;
    const costPart = dc === 0 ? `at the same ${ctx.kind === "salary" ? "salary" : "Round Value"}` : `for ${costAmount(Math.abs(dc))} ${dc > 0 ? "more" : "less"} ${costWord}`;
    return { franchiseId: t.franchiseId, label: `Keeper Value for ${t.name}`, value: fmtSurplus(surplus, u), sub: `${valuePart} ${costPart}`, tone: toneOf(surplus) };
  });
  let salary: TradeKeeperImpact["salary"] = null;
  if (ctx.kind === "salary") {
    const seasons = outlookSeasons(ctx.baseSeason).slice(0, 3);
    const owed = (c: OutlookCost | undefined) => (c && c.kind !== "out" && finite(c.amount) ? c.amount : 0);
    const cell = (c: OutlookCost | undefined) => (!c ? "-" : c.kind === "out" ? "Out" : finite(c.amount) ? fmtMoney(c.amount, u) : "-");
    const toTeam = (fid: string, i: number) => sum(moving.filter((v) => v.m.to === fid).map((v) => owed(at(v.p, i)?.cost)));
    const fromTeam = (fid: string, i: number) => sum(moving.filter((v) => v.m.from === fid).map((v) => owed(at(v.p, i)?.cost)));
    const [a, b] = x.teams;
    salary = {
      title: "Salary in the Deal, Next Three Seasons", seasons,
      rows: moving.map(({ p }) => ({ playerId: p.playerId, name: p.name, cells: seasons.map((_, i) => cell(at(p, i)?.cost)) })),
      totals: x.teams.length === 2
        ? [{ label: "Difference", cells: seasons.map((_, i) => fmtMoney(Math.abs(cents(toTeam(a.franchiseId, i) - toTeam(b.franchiseId, i))), u)) }]
        : x.teams.map((t) => ({ label: `Net for ${t.name}`, cells: seasons.map((_, i) => signedMoney(cents(toTeam(t.franchiseId, i) - fromTeam(t.franchiseId, i)), u)) })),
      note: outlookHint(ctx, { team: true }),
    };
  }
  let cap: TradeKeeperImpact["cap"] = null;
  if (ctx.kind === "salary" && x.teams.length && x.teams.every((t) => finite(t.capNext))) {
    const keepAll = x.keepCount == null || ctx.priceSet;
    const committed = (list: readonly TradeRosterPlayer[]) => {
      const kept = keepAll ? list : [...list].sort((p, q) => bestKeepCompare({ ...at(p, 0), name: p.name }, { ...at(q, 0), name: q.name })).slice(0, Math.max(0, x.keepCount!));
      return cents(kept.reduce((s, p) => { const c = at(p, 0).cost; return s + (c.kind !== "out" && finite(c.amount) ? keptSalaryCounts(c.amount, p.minors, { minorsPct: x.minorsPct }) : 0); }, 0));
    };
    const bars: TradeCapBar[] = x.teams.map((t) => {
      const gone = (p: TradeRosterPlayer) => moving.some((v) => v.m.from === t.franchiseId && v.m.playerId === p.playerId) || x.drops.some((d) => d.from === t.franchiseId && d.playerId === p.playerId);
      const after = [...t.roster.filter((p) => !gone(p)), ...moving.filter((v) => v.m.to === t.franchiseId).map((v) => v.p)];
      const before = committed(t.roster), aft = committed(after);
      return { franchiseId: t.franchiseId, name: t.name, before, after: aft, beforeLabel: fmtMoney(before, u), afterLabel: fmtMoney(aft, u), cap: t.capNext!, over: aft > t.capNext! };
    });
    const caps = Array.from(new Set(bars.map((b) => b.cap)));
    const capLabel = caps.length === 1 ? fmtMoney(caps[0], u) : null;
    const overs = bars.filter((b) => b.over);
    const two = bars.length === 2;
    const room = (b: TradeCapBar, i: number) => `${b.name} ${i === 0 ? "goes " : ""}from ${fmtMoney(cents(b.cap - b.before), u)} to ${fmtMoney(cents(b.cap - b.after), u)}${i === 0 ? " of room" : ""}.`;
    const overLine = overs.length ? `${andList(overs.map((b) => b.name))} ${overs.length === 1 ? "goes" : "go"} over.` : two ? "Neither team goes over." : "No team goes over.";
    const moved = (b: TradeCapBar) => (b.after === b.before ? `stays at ${b.beforeLabel}` : `${b.after < b.before ? "falls" : "rises"} from ${b.beforeLabel} to ${b.afterLabel}`);
    cap = {
      title: `${n} Cap After This Deal`,
      caption: ctx.priceSet ? `Each team's ${n} salaries, as the keeper cut set them` : x.keepCount == null ? `Every player's ${n} salary after the raise` : `If each team keeps its ${x.keepCount} best by surplus, with the raise`,
      bars, capLabel, max: Math.max(...caps, ...bars.map((b) => Math.max(b.before, b.after))),
      line: `${bars.map(room).join(" ")} ${overLine}`,
      summary: `${bars.map((b) => `${b.name}'s ${n} salary ${moved(b)}`).join("; ")}. ${overs.length ? overLine : `${two ? "Both stay" : "Every team stays"} under ${capLabel ? `the ${capLabel} cap` : "its cap"}.`}`,
    };
  }
  return { season: n, heads: { player: "Player", to: "Goes To", cost: `${n} Cost`, value: `${n} Proj $`, surplus: "Surplus" }, rows, tiles, salary, cap };
}

// The draft room ─────────────────────────────────────────

/** One of the viewer's keepers on a snake draft's board. */
export interface DraftSeatInput {
  playerId: string;
  name: string;
  /** The round he takes and the pick's label ("3.01"). */
  round: number;
  seat: string;
  /** The round he costs, null when his cost names none; "round 1 plus next". */
  costRound: number | null;
  plusNext: boolean;
  /** Who holds the team's own pick in his cost round when it was traded away; null when the team kept it (another of its keepers took it). */
  holder: string | null;
  value: number | null;
}
export interface DraftKeeperRow { playerId: string; name: string; seat: string; roundValue: string; value: string; surplus: string; tone: "pos" | "neg" | null; moved: boolean }
export interface DraftKeeperSeats {
  title: string;
  heads: { player: string; seat: string; roundValue: string; value: string; surplus: string };
  rows: DraftKeeperRow[];
  /** "Jackson Chourio moved up to 3.01" and why, for each keeper the draft seated past a traded or shared round. */
  moves: { playerId: string; title: string; body: string }[];
  note: string;
}

/**
 * Your Keepers on the Board: each keeper's seat, the seat's Round Value, his Proj $ and the surplus at
 * the seat, so a keeper a traded pick moved up shows what the move costs. `collision` is the league's Two Keepers in One
 * Round rule.
 */
export function draftKeeperSeats(x: { roundValues: readonly number[] | null; teams: number; unit: string; collision: "earlier" | "later" }, seats: readonly DraftSeatInput[]): DraftKeeperSeats {
  const u = x.unit;
  const list = [...seats].sort((a, b) => a.round - b.round || a.seat.localeCompare(b.seat));
  const rows: DraftKeeperRow[] = list.map((s) => {
    const rv = roundValueOf(x.roundValues, s.round, s.plusNext);
    const surplus = rv != null && finite(s.value) ? cents(s.value - rv) : null;
    return { playerId: s.playerId, name: s.name, seat: s.seat, roundValue: fmtValue(rv, u), value: fmtValue(s.value, u), surplus: fmtSurplus(surplus, u), tone: toneOf(surplus), moved: s.costRound != null && s.costRound !== s.round };
  });
  const moved = list.filter((s) => s.costRound != null && s.costRound !== s.round);
  const moves = moved.map((s) => {
    const up = s.round < s.costRound!;
    const c = s.costRound!;
    return {
      playerId: s.playerId,
      title: `${s.name} moved ${up ? "up" : "down"} to ${s.seat}`,
      body: `He costs a round ${c} pick, but ${s.holder ? `your round ${c} pick belongs to ${s.holder}` : `another of your keepers takes your round ${c} pick`}. He takes your next ${up ? "earlier" : "later"} pick instead, the league's Two Keepers in One Round rule (${x.collision}).`,
    };
  });
  const costs = moved.flatMap((s) => {
    const at = roundValueOf(x.roundValues, s.round, s.plusNext), was = roundValueOf(x.roundValues, s.costRound!, s.plusNext);
    if (at == null || was == null || cents(at - was) === 0) return [];
    const d = cents(at - was);
    return [` Moving ${s.round < s.costRound! ? "up" : "down"} ${d > 0 ? "cost" : "saved"} ${shortNameOf(s.name)} ${fmtValue(Math.abs(d), u)} of surplus.`];
  });
  return {
    title: "Your Keepers on the Board",
    heads: { player: "Player", seat: "Seat", roundValue: "Round Value", value: "Proj $", surplus: "Surplus" },
    rows, moves,
    note: `Round Value: the average Proj $ of the players a round takes, ${x.teams} teams.${costs.join("")}`,
  };
}

/** What a board cell adds for a keeper the draft seated past a traded or shared round, by the league's Two Keepers in One Round rule. */
export const keeperMoveLabel = (collision: "earlier" | "later") => (collision === "later" ? "Moved Down" : "Moved Up");

/** One team at the auction: what its keepers cost, what it has left and the spots it has filled. */
export interface AuctionRoomTeam { franchiseId: string; name: string; mine: boolean; keptSalary: number; kept: number; left: number; filled: number }

/** Before the auction starts: each team's keepers as the start will charge them, next season's salaries (nothing where keepers are free). */
export function auctionTeamsBeforeStart(r: KeeperDeskRules, teams: readonly MarketTeamInput[], budget: number): AuctionRoomTeam[] {
  return teams.map((t) => {
    const picked = t.team.players.filter((p) => t.keptIds.has(p.playerId));
    const keptSalary = r.kind === "salary" ? summarize(r, t.team, picked).salary ?? 0 : 0;
    return { franchiseId: t.franchiseId, name: t.name, mine: t.mine, keptSalary, kept: picked.length, left: cents(budget - keptSalary), filled: picked.length };
  });
}

/** Once it has started: each team's books (auctionEngine.auctionView) and the keepers the start charged to them. */
export function auctionTeamsFromBooks(teams: readonly { franchiseId: string; name: string; mine: boolean }[], books: Readonly<Record<string, { filled: number; left: number }>>, keepers: readonly { franchiseId: string; bid: number }[], budget: number): AuctionRoomTeam[] {
  return teams.map((t) => {
    const ks = keepers.filter((k) => k.franchiseId === t.franchiseId);
    const b = books[t.franchiseId];
    return { ...t, keptSalary: cents(ks.reduce((a, k) => a + (finite(k.bid) ? k.bid : 0), 0)), kept: ks.length, left: b ? b.left : budget, filled: b ? b.filled : 0 };
  });
}
export interface AuctionRoomKeepers {
  inflation: AuctionInflation;
  /** "Auction inflation +15%. A $20 player should go for about $23." */
  line: string;
  budgets: { franchiseId: string; name: string; mine: boolean; afterKeepers: string; kept: string; left: string }[];
  heads: { value: string; price: string };
  /** Each available player's Proj $ and his price at the auction's rate, by player. */
  prices: Record<string, { value: string; price: string }>;
  note: string;
}

/** The most available players the auction room prices (the best by Proj $). */
export const AUCTION_PRICED_MAX = 400;

/**
 * The auction room's keeper numbers: each team's budget after its keepers, and every available
 * player's inflated price beside his Proj $, at the rate the money left and the value left set now (keepers and
 * the lots won so far both take value off the board). The value pool is the best teams-times-spots players. `hidden`
 * (the league hides other teams' keepers until the deadline) lists only the viewer's budget, and the price list leaves
 * out only the viewer's own keepers (`ownTaken`), so it never shows which players the other teams kept; the rate is
 * one league-wide figure and still counts every keeper.
 */
export function auctionRoomKeepers(x: { budget: number; spots: number; unit: string; teams: readonly AuctionRoomTeam[]; pool: ReadonlyMap<string, number>; taken: ReadonlySet<string>; hidden?: boolean; ownTaken?: ReadonlySet<string>; minBid?: number }): AuctionRoomKeepers {
  const u = x.unit;
  const total = x.teams.length * Math.max(0, Math.floor(x.spots));
  const open = Math.max(0, total - x.teams.reduce((a, t) => a + t.filled, 0));
  const avail = Array.from(x.pool).filter(([id]) => !x.taken.has(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const inf = auctionInflation({
    budgetTotal: x.budget * x.teams.length, moneyLeft: cents(x.teams.reduce((a, t) => a + t.left, 0)),
    valueTotal: valuePool(x.pool.values(), total), valueLeft: valuePool(avail.map(([, v]) => v), open),
  }, u);
  const prices: AuctionRoomKeepers["prices"] = {};
  const own = x.ownTaken ?? new Set<string>();
  const listed = x.hidden ? Array.from(x.pool).filter(([id]) => !own.has(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) : avail;
  for (const [id, v] of listed.slice(0, AUCTION_PRICED_MAX)) { const p = inflatedPrice(v, inf.rate, x.minBid); prices[id] = { value: fmtValue(v, u), price: p == null ? "-" : fmtMoney(p, u) }; }
  return {
    inflation: inf,
    line: inf.inflation == null ? "There is no projection to price the auction yet." : `Auction inflation ${inf.label}. ${inf.example}`,
    budgets: (x.hidden ? x.teams.filter((t) => t.mine) : x.teams).map((t) => ({ franchiseId: t.franchiseId, name: t.name, mine: t.mine, afterKeepers: fmtMoney(cents(x.budget - t.keptSalary), u), kept: plural(t.kept, "keeper"), left: fmtMoney(t.left, u) })),
    heads: { value: "Proj $", price: "Inflated Price" },
    prices,
    note: "Inflated Price: his Proj $ times the money left over the value left, so it moves as keepers and each lot take value off the board.",
  };
}

/**
 * A won auction lot against Frank: the price paid, the player's Proj $ (the same season dollars the room's keeper panel
 * prices from), and the surplus, value less price, to the cent. A player Frank has no dollars for has no value or surplus.
 */
export function soldLot(price: number, value: number | null | undefined): { price: number; value: number | null; surplus: number | null } {
  const v = typeof value === "number" && Number.isFinite(value) ? cents(value) : null;
  return { price: cents(price), value: v, surplus: v == null ? null : cents(v - price) };
}

// ── Phase 3, surface 9: Round Value on the picks board ──────────────────────

/** "Rd 4 · $17.9": a pick at Round Value for the league's team count; null without a table. */
export function pickRoundValueLabel(round: number, table: readonly number[] | null | undefined, unit = "$"): string | null {
  const v = roundValueOf(table, round);
  return v == null ? null : `Rd ${round} · ${fmtValue(v, unit)}`;
}

/** A pick on the coming draft's board: its round, the team it came from and the team that holds it; `order` ranks a team's acquired picks in a round. */
export interface BoardPick { round: number; originalId: string; ownerId: string; order: number }

/**
 * The picks the teams' keepers will use on the coming draft's board (surface 9): each team's kept set seated the way the
 * draft seats it (its held picks, collisions), then each seat on a pick the team holds in that round, its own first and
 * then the ones it acquired in `order` (draftEngine.pickNoInRound takes them that way).
 */
export function keeperPickMarks(r: KeeperDeskRules, picks: readonly BoardPick[], teams: readonly Pick<MarketTeamInput, "franchiseId" | "team" | "keptIds">[]): { round: number; originalId: string; franchiseId: string }[] {
  if (r.kind !== "pick") return [];
  const out: { round: number; originalId: string; franchiseId: string }[] = [];
  for (const t of teams) {
    const s = summarize(r, t.team, t.team.players.filter((p) => t.keptIds.has(p.playerId)));
    const per = new Map<number, number>();
    for (const round of s.seats?.rounds ?? []) per.set(round, (per.get(round) ?? 0) + 1);
    for (const [round, k] of Array.from(per)) {
      const held = picks.filter((p) => p.round === round && p.ownerId === t.franchiseId);
      const order = [...held.filter((p) => p.originalId === t.franchiseId), ...held.filter((p) => p.originalId !== t.franchiseId).sort((a, b) => a.order - b.order)];
      for (const p of order.slice(0, k)) out.push({ round, originalId: p.originalId, franchiseId: t.franchiseId });
    }
  }
  return out;
}

/**
 * The picks board's keeper view (surface 9): Round Value by round, the coming draft's picks the keepers will use, and
 * the line that says what both are. `teams` is every team, or only the viewer's while other teams' keepers are hidden.
 */
export function picksKeeper(r: KeeperDeskRules, x: { teams: number; picks: readonly BoardPick[]; keep: readonly Pick<MarketTeamInput, "franchiseId" | "team" | "keptIds">[]; hidden: boolean }): Omit<Extract<PicksKeeperPayload, { available: true }>, "available"> {
  const table = r.roundValues ?? [];
  return {
    labels: table.map((_, i) => pickRoundValueLabel(i + 1, table, r.unit)!),
    season: r.season,
    marks: keeperPickMarks(r, x.picks, x.keep),
    note: `Round Value: the average ${r.season} Proj $ of the ${x.teams} players a round takes on the projected board. Keeper marks a ${r.season} pick a team's keepers will use, seated the way the draft seats them.${x.hidden ? " Other teams' keepers stay hidden until the deadline, so only yours are marked." : ""}`,
  };
}

// ── Phase 4, surface 11: Dynasty Power ───────────────────────────────────────

/** Seasons Dynasty Power covers, starting with next season. */
export const POWER_SEASONS = 3;

/** One team in Dynasty Power: its rostered players, each with Frank's seasons. */
export interface PowerTeamInput {
  franchiseId: string;
  name: string;
  mine: boolean;
  players: readonly { name: string; minors: boolean; frank: readonly FrankSeason[] }[];
}

/** A team's value one season and where it ranks ("3rd"; teams with the same value share a rank). */
export interface PowerCell { season: number; amount: number; label: string; rank: number; rankLabel: string }
export interface PowerBar extends PowerCell { franchiseId: string; name: string; mine: boolean }
export interface PowerPanel {
  season: number;
  /** "2027". */
  title: string;
  /** Every team, high to low. */
  bars: PowerBar[];
  /** What a screen reader hears: each team's value and rank, in order. */
  summary: string;
}
/** A team's seasons added up: its place by the total, and each season it is made of. */
export interface PowerTotal { franchiseId: string; name: string; mine: boolean; rank: number; amount: number; label: string; cells: (PowerCell & { /** The season's value in whole dollars, no unit ("262"). */ short: string })[] }
export interface DynastyPower {
  /** "Frank's value of each roster, 2027 to 2029 · 12 teams". */
  head: string;
  seasons: number[];
  /** One panel per season, all on one axis from $0 to `max`. */
  panels: PowerPanel[];
  max: number;
  /** The table view: Team, then each season's value with its rank under it. */
  heads: { team: string; seasons: string[] };
  /** Every team in next season's order. */
  rows: { franchiseId: string; name: string; mine: boolean; cells: PowerCell[] }[];
  /** The three-year total: every team by its seasons added up, high to low; `max` is the
   *  largest total.
   */
  totals?: { max: number; rows: PowerTotal[] };
  /** "Your team ranks 9th in 2027, 6th in 2028 and 3rd in 2029."; null for a viewer without a team. */
  mine: string | null;
  /** "Team A leads in 2027 and 2028; Team B leads in 2029." */
  lead: string | null;
  /** What is added up. */
  note: string;
  /** Frank projects nobody on these rosters: the card shows the note only. */
  empty: boolean;
}

/**
 * Dynasty Power (Phase 4, surface 11): each team's Frank value over its roster for the next three seasons, so a
 * rebuilding team sees where it lands. A season's value is the sum of its counted players' Frank dollars for that
 * season, a player under $0 counted as $0 (valuePool's rule: a team would cut him). A league that keeps everyone, or
 * whose cut for next season has run, counts every rostered player (`keepCount` null); a keeper count counts the team's
 * best N by Proj $ for every season (the Salary Committed rule), plus its Minors players where they keep free.
 * It reads rosters, never keeper declarations, so a league that hides keepers hides nothing here.
 */
export function dynastyPower(x: { baseSeason: number; teams: readonly PowerTeamInput[]; keepCount: number | null; minorsFree: boolean; unit?: string; valueBasis?: FrankBasis }): DynastyPower {
  const u = x.unit ?? "$";
  const seasons = outlookSeasons(x.baseSeason).slice(0, POWER_SEASONS);
  const n = seasons[0];
  const dollarsAt = (frank: readonly FrankSeason[], season: number) => { const f = frank.find((s) => s.season === season); return f && finite(f.dollars) ? cents(f.dollars) : null; };
  const free = (p: PowerTeamInput["players"][number]) => x.minorsFree && p.minors;
  const totals = x.teams.map((t) => {
    const counted = x.keepCount == null ? t.players : [
      ...t.players.filter(free),
      ...t.players.filter((p) => !free(p))
        .sort((a, b) => (dollarsAt(b.frank, n) ?? -Infinity) - (dollarsAt(a.frank, n) ?? -Infinity) || a.name.localeCompare(b.name))
        .slice(0, Math.max(0, x.keepCount)),
    ];
    return { t, amounts: seasons.map((s) => cents(counted.reduce((a, p) => a + Math.max(0, dollarsAt(p.frank, s) ?? 0), 0))) };
  });
  const cellOf = (i: number, amount: number): PowerCell => {
    const rank = 1 + totals.filter((o) => o.amounts[i] > amount).length;
    return { season: seasons[i], amount, label: fmtValue(amount, u), rank, rankLabel: ordinal(rank) };
  };
  const rows = totals.map(({ t, amounts }) => ({ franchiseId: t.franchiseId, name: t.name, mine: t.mine, cells: amounts.map((a, i) => cellOf(i, a)) }))
    .sort((a, b) => a.cells[0].rank - b.cells[0].rank || a.name.localeCompare(b.name));
  const panels: PowerPanel[] = seasons.map((season, i) => {
    const bars = rows.map((r) => ({ ...r.cells[i], franchiseId: r.franchiseId, name: r.name, mine: r.mine })).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
    return { season, title: String(season), bars, summary: `${season}, the projected value by team: ${bars.map((b) => `${b.name} ${b.label} (${b.rankLabel})`).join(", ")}.` };
  });
  const sums = rows.map((r) => ({ r, amount: cents(r.cells.reduce((a, c) => a + c.amount, 0)) }));
  const totalRows: PowerTotal[] = sums.map(({ r, amount }) => ({
    franchiseId: r.franchiseId, name: r.name, mine: r.mine, amount, label: fmtMoney(Math.round(amount), u), rank: 1 + sums.filter((o) => o.amount > amount).length,
    cells: r.cells.map((c) => ({ ...c, short: Math.round(c.amount).toLocaleString("en-US") })),
  })).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  const empty = !x.teams.some((t) => t.players.some((p) => seasons.some((s) => dollarsAt(p.frank, s) != null)));
  const me = rows.find((r) => r.mine);
  const groups: { who: string[]; seasons: number[] }[] = [];
  for (const p of panels) {
    const who = p.bars.filter((b) => b.rank === 1).map((b) => b.name);
    const g = groups.find((x) => x.who.join("\n") === who.join("\n"));
    if (g) g.seasons.push(p.season); else groups.push({ who, seasons: [p.season] });
  }
  const lead = empty || !rows.length ? null : `${groups.map((g) => `${andList(g.who)} ${g.who.length > 1 ? "share the lead" : "leads"} ${g.seasons.length === seasons.length ? `all ${numWord(seasons.length)} seasons` : `in ${andList(g.seasons.map(String))}`}`).join("; ")}.`;
  const under = `A player projected under ${u}0 adds nothing.`;
  const note = empty ? `There is no projection for anyone on these rosters yet, so Dynasty Power has nothing to add up.`
    : x.keepCount == null ? `Each team's whole roster: every player's projected dollars for the season added up, ${frankDollarsWords(x.valueBasis)}. ${under}`
    : `Each team's ${x.keepCount === 1 ? "best player" : `${x.keepCount} best players`} by ${n} Proj $, the most it can keep${x.minorsFree ? ", and its Minors players, who keep free" : ""}: their projected dollars for each season added up, ${frankDollarsWords(x.valueBasis)}. ${under} It reads rosters, not keeper declarations.`;
  return {
    head: `The projected value of each roster, ${seasons[0]} to ${seasons[seasons.length - 1]} · ${plural(x.teams.length, "team")}`,
    seasons, panels, max: niceMax(Math.max(0, ...totals.flatMap((o) => o.amounts))),
    heads: { team: "Team", seasons: seasons.map((s) => `${s} Value`) },
    rows,
    totals: { max: Math.max(0, ...totalRows.map((t) => t.amount)), rows: totalRows },
    mine: me && !empty ? `Your team ranks ${andList(me.cells.map((c) => `${c.rankLabel} in ${c.season}`))}.` : null,
    lead, note, empty,
  };
}

// ── Phase 4, surface 12: the keeper deadline reminder ───────────────────────

/** What a manager's deadline reminder names: his best keeps and the player under water who costs the most over his worth. */
export interface KeeperReminderValues {
  /** The best keeps by Keeper Surplus, or by Proj $ in a values-only league. */
  by: "surplus" | "value";
  season: number;
  /** Up to three, best first. `amount` is the surplus ("+$34.5") or the value; `cost` the cell ("$8", "Rd 4 ($17.9)"). */
  best: { name: string; amount: string; cost: string | null; value: string }[];
  underWater: { name: string; cost: string; value: string; surplus: string } | null;
}

/** How many keeps the reminder names. */
export const REMINDER_BEST = 3;

const costCell = (n: NextSeasonValue) => (n.costSub ? `${n.costLabel} (${n.costSub})` : n.costLabel ?? "-");

/**
 * One team's reminder values (Phase 4, surface 12): its three best keeps in the Best Keeps order, only players worth more
 * than they cost (or, in a values-only league, the three with the most Proj $), and of the players under water
 * (surplus below zero) the one who costs the most over his worth, then the dearer.
 */
export function keeperReminderValues(ctx: OutlookContext, list: readonly { name: string; o: PlayerOutlook }[]): KeeperReminderValues {
  const priced = ctx.kind !== "values";
  const rows = list.map(({ name, o }) => ({ name, n: nextSeasonValue(ctx, o) }))
    .sort((a, b) => bestKeepCompare({ ...a.n, name: a.name }, { ...b.n, name: b.name }));
  const best = rows.filter((r) => (priced ? r.n.surplus : r.n.value) != null && (priced ? r.n.surplus! : r.n.value!) > 0).slice(0, REMINDER_BEST);
  const under = priced
    ? rows.filter((r) => r.n.surplus != null && r.n.surplus < 0).sort((a, b) => a.n.surplus! - b.n.surplus! || (b.n.cost ?? 0) - (a.n.cost ?? 0) || a.name.localeCompare(b.name))[0] ?? null
    : null;
  return {
    by: priced ? "surplus" : "value", season: ctx.baseSeason + 1,
    best: best.map((r) => ({ name: r.name, amount: priced ? r.n.surplusLabel ?? "-" : r.n.valueLabel, cost: priced ? costCell(r.n) : null, value: r.n.valueLabel })),
    underWater: under ? { name: under.name, cost: costCell(under.n), value: under.n.valueLabel, surplus: under.n.surplusLabel ?? "-" } : null,
  };
}

/** The reminder as notifyKeeperReminder stores it on the notice. */
export interface KeeperReminderNotice {
  /** "keepers": declare who stays; "releases": a dynasty league's release deadline. */
  mode?: "keepers" | "releases" | null;
  /** The deadline as it prints ("Mon, Mar 1"). */
  deadline?: string | null;
  declared?: number | string | null;
  count?: number | string | null;
  leagueName?: string | null;
  values?: KeeperReminderValues | null;
}

export interface KeeperReminderCopy {
  subject: string;
  /** The inbox and push title, and its one-line body. */
  title: string;
  body: string;
  /** The email's lines, in order: the lead, the best keeps (a head and its items), the player under water, what to do. */
  lead: string;
  best: { head: string; items: string[] } | null;
  underWater: string | null;
  action: string;
}

/**
 * The keeper deadline reminder's words (NOTIF-14, Phase 4 surface 12), for the email, the inbox and push: the date, how
 * many keepers are declared (or, at a dynasty release deadline, that every player stays at his new salary unless
 * released), the manager's three best keeps and the player under water. Plain text; the sender escapes it.
 */
export function keeperReminderCopy(p: KeeperReminderNotice): KeeperReminderCopy {
  const release = p.mode === "releases";
  const when = p.deadline || "the deadline";
  const league = p.leagueName || "your league";
  const v = p.values && Array.isArray(p.values.best) ? p.values : null;
  const lead = release
    ? `Every player stays at his new salary unless you release him by ${when}.`
    : `You have declared ${p.declared ?? 0} of ${p.count ?? ""} keepers. Anyone not declared by ${when} goes back to the pool.`;
  const best = v?.best.length
    ? {
      head: v.by === "surplus" ? `Your best ${v.best.length === 1 ? "keep" : `${numWord(v.best.length)} keeps`} for ${v.season} by Keeper Surplus:` : `Your ${v.best.length === 1 ? "most valuable keep" : `${numWord(v.best.length)} most valuable keeps`} for ${v.season} by Proj $:`,
      items: v.best.map((b) => (b.cost ? `${b.name} ${b.amount}: worth ${b.value}, costs ${b.cost}` : `${b.name} ${b.amount}`)),
    }
    : null;
  const w = v?.underWater ?? null;
  const underWater = w ? `Under water: ${w.name} costs ${w.cost} in ${v!.season} if you keep him, and the projection is ${w.value} (${w.surplus}).` : null;
  const action = release ? "Release players on My Team." : "Declare them on My Team.";
  const short = [
    v?.best.length ? `Best keeps: ${v.best.map((b) => `${shortNameOf(b.name)} ${b.amount}`).join(", ")}.` : null,
    w ? `Under water: ${shortNameOf(w.name)} ${w.surplus}.` : null,
  ].filter(Boolean).join(" ");
  const tail = `${short ? ` ${short}` : ""} ${action}`;
  return {
    subject: `${release ? "Release" : "Keeper"} deadline ${p.deadline || "soon"}: ${league}`,
    title: release ? "Release deadline" : "Keeper deadline",
    body: release
      ? `Every player stays at his new salary unless you release him by ${p.deadline || "the deadline"}.${tail}`
      : `You have declared ${p.declared ?? 0} of ${p.count ?? ""} keepers. Deadline ${p.deadline || "soon"}.${tail}`,
    lead, best, underWater, action,
  };
}

/** ?view=market: the League tab's Keeper Market. */
export type KeeperMarketPayload = { available: true; market: KeeperMarket } | { available: false };

/** ?view=picks: Round Value on each pick and the picks the keepers will use (surface 9). */
export type PicksKeeperPayload = {
  available: true;
  /** "Rd 4 · $17.9" by round (index 0 is round 1). */
  labels: string[];
  /** The coming draft's season and, on its board, the picks each team's keepers will use. */
  season: number;
  marks: { round: number; originalId: string; franchiseId: string }[];
  note: string;
} | { available: false };

/** ?view=power: Dynasty Power on the League tab (surface 11). */
export type DynastyPowerPayload = { available: true; power: DynastyPower } | { available: false };

/** GET /api/hosted/drafts/:id/keepers: the room's keeper panel. */
export type DraftKeepersPayload =
  | { available: true; kind: "snake"; seats: DraftKeeperSeats | null; /** Overall picks whose keeper moved past a traded or shared round, and what their cells say. */ moved: number[]; movedLabel: string }
  | { available: true; kind: "auction"; auction: AuctionRoomKeepers }
  | { available: false };
