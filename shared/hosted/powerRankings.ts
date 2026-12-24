import { tenths } from "./money";
import { ordinal } from "./ordinal";

/**
 * Contend or rebuild and projected power rankings (dynasty build plan 6.4).
 * Pure: each team's roster value (FRV), its core, how much of that value is
 * young or old, its pick capital, its record and recent form, folded into a
 * power score and a window (contend, retool, rebuild) with a plain sentence.
 */
export interface PowerPlayer { playerId: string; value: number; age: number | null }
export interface PowerTeamInput {
  franchiseId: string;
  name: string;
  players: PowerPlayer[];
  /** Value of the team's unused future picks. */
  pickValue: number;
  /** Standings place today, 1 = best; null before anything scores. */
  place: number | null;
  pct: number | null;
  /** Wins in the last few scored weeks, and how many weeks that was. */
  formWins: number;
  formWeeks: number;
}
export type Window = "contend" | "retool" | "rebuild";
/** The window's one word, as the Team tab and the power table print it. No advice goes with it. The iPhone app carries no window. */
export const WINDOW_LABELS: Readonly<Record<Window, string>> = { contend: "Contend", retool: "Retool", rebuild: "Rebuild" };
export interface PowerTeam {
  franchiseId: string; name: string;
  rosterValue: number; coreValue: number; youthShare: number; vetShare: number; avgAge: number | null; pickValue: number;
  place: number | null; pct: number | null; form: string;
  /** The last few scored weeks behind `form`: wins, and every week not won; null before any. */
  formRecord: { w: number; l: number } | null;
  power: number; projected: number; window: Window; line: string;
  /** The standings place minus the projected one: positive when the power rank runs ahead of the standings. Null before anything scores. */
  move: number | null;
}

const CORE = 10;
const YOUNG = 25, OLD = 30;

function profile(t: PowerTeamInput) {
  const sorted = [...t.players].sort((a, b) => b.value - a.value);
  const rosterValue = tenths(sorted.reduce((n, p) => n + p.value, 0));
  const coreValue = tenths(sorted.slice(0, CORE).reduce((n, p) => n + p.value, 0));
  const aged = sorted.filter((p) => p.age != null);
  const agedValue = aged.reduce((n, p) => n + p.value, 0);
  const youthShare = agedValue > 0 ? aged.filter((p) => (p.age as number) <= YOUNG).reduce((n, p) => n + p.value, 0) / agedValue : 0;
  const vetShare = agedValue > 0 ? aged.filter((p) => (p.age as number) >= OLD).reduce((n, p) => n + p.value, 0) / agedValue : 0;
  const avgAge = agedValue > 0 ? tenths(aged.reduce((n, p) => n + p.value * (p.age as number), 0) / agedValue) : null;
  return { rosterValue, coreValue, youthShare: tenths(youthShare * 100) / 100, vetShare: tenths(vetShare * 100) / 100, avgAge };
}

/** Rank every team; power blends core value, record and recent form. */
export function powerRankings(teams: PowerTeamInput[]): PowerTeam[] {
  const n = teams.length || 1;
  const profiles = teams.map((t) => ({ t, p: profile(t) }));
  const maxCore = Math.max(...profiles.map((x) => x.p.coreValue), 1);
  const maxRoster = Math.max(...profiles.map((x) => x.p.rosterValue), 1);
  const maxPicks = Math.max(...profiles.map((x) => x.t.pickValue), 1);
  const scored = profiles.map(({ t, p }) => {
    const coreZ = p.coreValue / maxCore;
    const rosterZ = p.rosterValue / maxRoster;
    const record = t.pct ?? 0.5;
    const form = t.formWeeks > 0 ? t.formWins / t.formWeeks : 0.5;
    const hasRecord = t.place != null && t.pct != null;
    const power = Math.round((hasRecord ? 0.45 * coreZ + 0.15 * rosterZ + 0.25 * record + 0.15 * form : 0.7 * coreZ + 0.3 * rosterZ) * 1000) / 10;
    return { t, p, power, coreZ, picksZ: t.pickValue / maxPicks };
  });
  const byPower = [...scored].sort((a, b) => b.power - a.power);
  const coreOrder = [...scored].sort((a, b) => b.p.coreValue - a.p.coreValue).map((x) => x.t.franchiseId);
  return scored.map((x) => {
    const projected = byPower.findIndex((y) => y.t.franchiseId === x.t.franchiseId) + 1;
    const coreRank = coreOrder.indexOf(x.t.franchiseId) + 1;
    const topHalf = coreRank <= Math.ceil(n / 2);
    const bottomThird = coreRank > n - Math.floor(n / 3);
    const placeGood = x.t.place != null ? x.t.place <= Math.ceil(n / 2) : topHalf;
    const young = x.p.youthShare >= 0.45 || x.picksZ >= 0.8;
    let window: Window;
    if ((topHalf && placeGood) || (topHalf && x.p.vetShare >= 0.45)) window = "contend";
    else if (bottomThird || (!placeGood && young)) window = "rebuild";
    else window = "retool";
    const formRecord = x.t.formWeeks > 0 ? { w: x.t.formWins, l: x.t.formWeeks - x.t.formWins } : null;
    const form = formRecord ? `${formRecord.w}-${formRecord.l} last ${x.t.formWeeks}` : "";
    const line = window === "contend"
      ? `${x.t.name} should push now: the core ranks ${ordinal(coreRank)} of ${n}${x.t.place ? ` and sits ${ordinal(x.t.place)}` : ""}.${x.p.vetShare >= 0.45 ? " Most of the value is 30 and over, so the window is open today, not in three years." : ""}`
      : window === "rebuild"
        ? `${x.t.name} is set up to rebuild: the core ranks ${ordinal(coreRank)} of ${n}${x.p.youthShare >= 0.45 ? `, ${Math.round(x.p.youthShare * 100)}% of the value is 25 and under` : ""}${x.picksZ >= 0.8 ? ", and the pick capital is the league's best" : ""}. Sell veterans for picks and youth.`
        : `${x.t.name} is in between: the core ranks ${ordinal(coreRank)} of ${n}. One or two moves decide whether this is a push or a reset.`;
    return { franchiseId: x.t.franchiseId, name: x.t.name, ...x.p, pickValue: tenths(x.t.pickValue), place: x.t.place, pct: x.t.pct, form, formRecord, power: x.power, projected, window, line, move: x.t.place != null ? x.t.place - projected : null };
  }).sort((a, b) => a.projected - b.projected);
}

/** What Contend or Rebuild ranks a team on. */
export const WINDOW_STATS = ["rosterValue", "coreValue", "youthShare", "vetShare", "avgAge", "pickValue"] as const;
export type WindowStat = (typeof WINDOW_STATS)[number];
/** A team's rank in the league on each stat: the most is 1st, except that the younger roster leads on age and on the share 30 and over. Level teams share the better rank; null with no age. */
export function windowRanks(teams: readonly Pick<PowerTeam, "franchiseId" | WindowStat>[], franchiseId: string): Record<WindowStat, number | null> | null {
  const me = teams.find((t) => t.franchiseId === franchiseId);
  if (!me) return null;
  const rank = (k: WindowStat) => {
    const mine = me[k];
    if (mine == null) return null;
    return 1 + teams.filter((t) => { const v = t[k]; return v != null && (k === "avgAge" || k === "vetShare" ? v < mine : v > mine); }).length;
  };
  return Object.fromEntries(WINDOW_STATS.map((k) => [k, rank(k)])) as Record<WindowStat, number | null>;
}
