import { mulberry32 } from "../mockDraft/rng";

/**
 * Draft lottery and order tools (dynasty build plan 4.2). Pure: odds tables,
 * a seeded weighted draw without replacement, and the finished order.
 */
export const ODDS_STYLES = ["nba", "nhl", "linear", "even"] as const;
export type OddsStyle = typeof ODDS_STYLES[number];
export const ODDS_STYLE_LABELS: Record<OddsStyle, string> = { nba: "NBA style (top three near even)", nhl: "NHL style (worst team favored)", linear: "Linear (worst gets the most tickets)", even: "Even odds" };

/** 2019+ NBA table, 14 teams, worst first. */
const NBA = [14, 14, 14, 12.5, 10.5, 9, 7.5, 6, 4.5, 3, 2, 1.5, 1, 0.5];
/** 2023 NHL table, 16 teams, worst first. */
const NHL = [25.5, 13.5, 11.5, 9.5, 8.5, 7.5, 6.5, 6, 5, 3.5, 3, 2.5, 2, 1.5, 0.5, 0.5];

export interface LotteryConfig {
  /** Teams in the lottery: the worst N by standings. */
  teams: number;
  style: OddsStyle;
  /** Picks drawn by lottery; the rest of the lottery teams follow in reverse standings. */
  drawn: number;
}

export function validateLottery(v: any, teamCount: number): string | null {
  if (v == null || typeof v !== "object") return "lottery settings are required";
  if (!(Number.isInteger(v.teams) && v.teams >= 2 && v.teams <= teamCount)) return `lottery teams must be 2 to ${teamCount}`;
  if (v.style != null && !ODDS_STYLES.includes(v.style)) return "odds style must be nba, nhl, linear or even";
  if (v.drawn != null && !(Number.isInteger(v.drawn) && v.drawn >= 1 && v.drawn <= v.teams)) return "picks drawn must be 1 to the number of lottery teams";
  return null;
}

/** Odds in percent for n lottery teams, worst first, summing to 100. */
export function lotteryOdds(n: number, style: OddsStyle): number[] {
  let w: number[];
  if (style === "nba") w = NBA.slice(0, n);
  else if (style === "nhl") w = NHL.slice(0, n);
  else if (style === "linear") w = Array.from({ length: n }, (_, i) => n - i);
  else w = Array.from({ length: n }, () => 1);
  while (w.length < n) w.push(w[w.length - 1] ?? 1);
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => Math.round(x / sum * 10000) / 100);
}

export interface Draw { pick: number; ticket: number; franchiseId: string }

/** Weighted draw without replacement: `drawn` winners from `pool` (worst first) with `odds`. */
export function drawLottery(pool: string[], odds: number[], drawn: number, rng: () => number): { winners: string[]; draws: Draw[] } {
  const left = pool.map((id, i) => ({ id, w: odds[i] ?? 0 }));
  const winners: string[] = [];
  const draws: Draw[] = [];
  for (let pick = 1; pick <= Math.min(drawn, pool.length); pick++) {
    const total = left.reduce((s, x) => s + x.w, 0);
    const ticket = rng() * total;
    let acc = 0;
    let idx = left.length - 1;
    for (let i = 0; i < left.length; i++) { acc += left[i].w; if (ticket < acc) { idx = i; break; } }
    const win = left.splice(idx, 1)[0];
    winners.push(win.id);
    draws.push({ pick, ticket: Math.round(ticket * 100) / 100, franchiseId: win.id });
  }
  return { winners, draws };
}

export interface LotteryResult {
  order: string[];
  /** Lottery teams worst first. */
  pool: string[];
  odds: Record<string, number>;
  winners: string[];
  draws: Draw[];
  /** Where each lottery team landed, 1-based. */
  landed: Record<string, number>;
  seed: number;
}

/** The full round-one order: lottery winners, the rest of the lottery teams worst first, then everyone else worst first. */
export function lotteryOrder(rankedBestFirst: string[], cfg: LotteryConfig, seed: number): LotteryResult {
  const n = Math.min(cfg.teams, rankedBestFirst.length);
  const pool = rankedBestFirst.slice(rankedBestFirst.length - n).reverse();
  const rest = rankedBestFirst.slice(0, rankedBestFirst.length - n).reverse();
  const oddsList = lotteryOdds(n, cfg.style);
  const { winners, draws } = drawLottery(pool, oddsList, Math.min(cfg.drawn, n), mulberry32(seed).next);
  const order = [...winners, ...pool.filter((id) => !winners.includes(id)), ...rest];
  const odds: Record<string, number> = {};
  pool.forEach((id, i) => { odds[id] = oddsList[i]; });
  const landed: Record<string, number> = {};
  pool.forEach((id) => { landed[id] = order.indexOf(id) + 1; });
  return { order, pool, odds, winners, draws, landed, seed };
}

/** Worst team picks first. */
export function reverseStandingsOrder(rankedBestFirst: string[]): string[] {
  return [...rankedBestFirst].reverse();
}

/** `order` is exactly the league's teams, each once. */
export function orderProblem(order: any, franchiseIds: string[]): string | null {
  if (!Array.isArray(order) || order.some((x) => typeof x !== "string")) return "order must be a list of team ids";
  if (order.length !== franchiseIds.length) return "order must list every team once";
  const set = new Set(franchiseIds);
  if (new Set(order).size !== order.length || order.some((id: string) => !set.has(id))) return "order must list every team once";
  return null;
}

/**
 * The lottery sheet's starting values for a draft of `n` teams (the website's Draft Lottery sheet and the app's GET
 * /drafts/:id/lottery): about half the teams in the lottery, up to three picks drawn, NBA odds.
 */
export function lotteryDefaults(n: number): { teams: number; drawn: number; style: OddsStyle } {
  return { teams: Math.min(n, Math.max(2, Math.ceil(n / 2))), drawn: Math.min(3, Math.max(1, Math.ceil(n / 2))), style: "nba" };
}

/** The Draft Lottery sheet's words, ready to print: the website's sheet and the app's lottery read both use them. */
export const LOTTERY_COPY = {
  title: "Draft Lottery",
  teams: "Teams in the Lottery",
  teamsHint: "The worst teams by standings.",
  drawn: "Picks Drawn",
  drawnHint: "The rest follow in reverse standings.",
  odds: "Odds",
  oddsHead: "Odds for the first pick, worst team first",
  note: "Teams that did not win a drawn pick keep their reverse-standings spot. Every draw, a re-draw too, posts its order to league chat, and the order list shows the odds and the latest draw.",
  button: "Draw the Lottery",
} as const;

/**
 * The league chat lines for one draw of the draft lottery. `draw` is
 * which draw this is on the draft, 1 for the first; a re-draw says so and which number it is, so managers see the
 * lottery was run again. `teams`: the team names in the drawn order, as the league shows them. A long order runs over
 * more than one line, never cut short; each further line says whose order it carries on.
 */
export function lotteryChatLines(draw: number, teams: readonly string[], max = 500): string[] {
  const lead = draw > 1
    ? `The commissioner drew the draft lottery again. This is draw ${draw} of the draft lottery, and it replaces draw ${draw - 1}. Draft order:`
    : "The commissioner drew the draft lottery. Draft order:";
  const more = draw > 1 ? `Draw ${draw} of the draft lottery, continued:` : "The draft lottery order, continued:";
  const lines: string[] = [];
  let cur = lead;
  teams.forEach((t, i) => {
    const entry = `${i + 1}. ${t}${i === teams.length - 1 ? "." : ","}`;
    if (cur !== lead && cur.length + 1 + entry.length > max) { lines.push(cur); cur = `${more} ${entry}`; } else cur = `${cur} ${entry}`;
  });
  lines.push(cur);
  return lines;
}
