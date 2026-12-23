/**
 * Trade block offers: for a player on another team's block,
 * the viewer's own players closest to him in current-season dollars (Player
 * Values), shown only to the viewer. Position groups rank each team's rostered
 * dollars (1 = deepest) so the viewer's thinnest group can be left out of what
 * they are told to offer. No Dynasty Value here for now.
 */

export type PosGroup = "SP" | "RP" | "C" | "IF" | "OF";
export const POS_GROUPS: PosGroup[] = ["SP", "RP", "C", "IF", "OF"];

/** One group per player: pitchers first, then catcher, infield, outfield. DH-only is none. */
export function posGroup(positions: string[] | null | undefined): PosGroup | null {
  const p = (positions ?? []).map((x) => String(x).toUpperCase());
  if (p.includes("SP")) return "SP";
  if (p.includes("RP") || p.includes("P")) return "RP";
  if (p.includes("C")) return "C";
  if (p.some((x) => x === "1B" || x === "2B" || x === "3B" || x === "SS" || x === "IF")) return "IF";
  if (p.some((x) => x === "OF" || x === "LF" || x === "CF" || x === "RF")) return "OF";
  return null;
}

export interface ValuedPlayer { playerId: string; positions: string[]; /** Current-season dollars. */ value: number | null }

/** Each team's rank (1 = most value) in each group. Ties keep franchise order. */
export function groupRanks(rosters: Record<string, ValuedPlayer[]>): Record<string, Record<PosGroup, number>> {
  const sums = Object.entries(rosters).map(([fid, ps]) => {
    const s = { SP: 0, RP: 0, C: 0, IF: 0, OF: 0 } as Record<PosGroup, number>;
    for (const p of ps) { const g = posGroup(p.positions); if (g) s[g] += Number(p.value ?? 0); }
    return { fid, s };
  });
  const out: Record<string, Record<PosGroup, number>> = Object.fromEntries(sums.map((t) => [t.fid, {} as Record<PosGroup, number>]));
  for (const g of POS_GROUPS) [...sums].sort((a, b) => b.s[g] - a.s[g]).forEach((t, i) => { out[t.fid][g] = i + 1; });
  return out;
}

/** The viewer's thinnest group, only when it sits in the league's bottom third. */
export function weakestGroup(ranks: Record<PosGroup, number> | undefined, teams: number): { group: PosGroup; rank: number } | null {
  if (!ranks || teams < 3) return null;
  let worst: { group: PosGroup; rank: number } | null = null;
  for (const g of POS_GROUPS) if (ranks[g] && (!worst || ranks[g] > worst.rank)) worst = { group: g, rank: ranks[g] };
  return worst && worst.rank > teams - Math.ceil(teams / 3) ? worst : null;
}

const WANT_WORDS: [RegExp, PosGroup][] = [
  [/\b(sp|sps|starters?|starting pitch\w*|rotation|arms?)\b/i, "SP"],
  [/\b(rp|rps|relievers?|relief|bullpen|closers?|saves)\b/i, "RP"],
  [/\b(c|catchers?|backstop)\b/i, "C"],
  [/\b(1b|2b|3b|ss|if|infield\w*|first base\w*|second base\w*|third base\w*|shortstops?|middle infield\w*|mi|ci)\b/i, "IF"],
  [/\b(of|outfield\w*|lf|cf|rf|center field\w*)\b/i, "OF"],
];

/** Groups a team's free-text "wants" names, e.g. "SP, a young OF" -> SP, OF. */
export function wantedGroups(wants: string | null | undefined): PosGroup[] {
  const text = String(wants ?? "");
  return WANT_WORDS.filter(([re]) => re.test(text)).map(([, g]) => g);
}

export interface OfferMatch { playerId: string; value: number; diff: number; group: PosGroup | null; fills: boolean }

/**
 * The viewer's players within `band` dollars of the target, closest
 * first, at most `max`. Players in `skip` are held back and returned apart so
 * the page can say who was left out and why.
 */
export function offerMatches(target: { value: number | null }, mine: ValuedPlayer[], opts: { band?: number; max?: number; skip?: PosGroup | null; wants?: string | null; exclude?: Set<string> } = {}): { matches: OfferMatch[]; skipped: OfferMatch[] } {
  const band = opts.band ?? 4;
  const max = opts.max ?? 3;
  const tv = target.value == null ? NaN : Number(target.value);
  if (!Number.isFinite(tv)) return { matches: [], skipped: [] };
  const wanted = new Set(wantedGroups(opts.wants));
  const near = mine
    .filter((p) => p.value != null && !opts.exclude?.has(p.playerId) && Math.abs(Number(p.value) - tv) <= band)
    .map((p) => { const group = posGroup(p.positions); return { playerId: p.playerId, value: Number(p.value), diff: Math.round((Number(p.value) - tv) * 10) / 10, group, fills: !!group && wanted.has(group) }; })
    .sort((a, b) => Math.abs(a.diff) - Math.abs(b.diff) || b.value - a.value);
  const skipped = opts.skip ? near.filter((m) => m.group === opts.skip) : [];
  const kept = opts.skip ? near.filter((m) => m.group !== opts.skip) : near;
  return { matches: kept.slice(0, max), skipped };
}
