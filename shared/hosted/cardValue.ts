/**
 * The league player card's Value tab. Two pure pieces:
 *
 *  - cardFrankReadOf: the server's read of Frank's seven seasons for one player, already priced in this league's
 *    settings (server/hosted/leagueFrank.ts seasonsPriced), with each season's rank among every player in Frank's set
 *    priced the same way (frankSeasonPool), his seven-year total and its rank, his peak season and his win-now share.
 *  - valueTabOf: what the tab draws from that read, the Career read (each MLB season he played, priced in this league's
 *    settings) and the profile's season value: the four tiles, the bars, the Season by Season rows and the note.
 *
 * Nothing is priced here: the dollars come from their owners; this file ranks, sums and words them.
 */
import { frankDollarsWords, type FrankBasis, type FrankSeasonLike } from "./leagueFrank";
import { fmtMoney, fmtValue, tenths } from "./money";

/** One of Frank's seasons on the card, in this league's settings. */
export interface CardFrankSeason {
  season: number;
  dollars: number | null;
  /** The middle half of his outcomes (his 25th and 75th percentile), moved with his dollars. */
  p25: number | null;
  p75: number | null;
  /** His place that season among every player in Frank's set, priced the same way; null without dollars. */
  rank: number | null;
}

/** GET .../player/:playerId/frank: Frank's seven seasons for one player on the league card. */
export type CardFrankRead =
  | { available: false; basis: FrankBasis }
  | {
      available: true;
      /** What the dollars are priced in: this league's settings, or Frank's standard 12-team dollars where those cannot be read. */
      basis: FrankBasis;
      seasons: CardFrankSeason[];
      /** The seven seasons added up, to the tenth. */
      total: number;
      /** His total's place among every player's in Frank's set; null without a set to rank in. */
      totalRank: number | null;
      /** Players in Frank's set (the "of N"). */
      universe: number;
      /** The season he is worth the most; null without dollars. */
      peakSeason: number | null;
      /** The share of his seven-year total in the first two seasons, whole percent; null when the total is not above $0. */
      winNowShare: number | null;
    };

/** 1 + the players above `mine` in a pool, him left out. */
function placeIn(pool: ReadonlyMap<string, number>, playerId: string, mine: number): number {
  let above = 0;
  for (const [id, v] of Array.from(pool)) if (id !== playerId && v > mine) above++;
  return above + 1;
}

/**
 * Frank's seven seasons for the card from his seasons already priced in the league (seasonsPriced) and each season's
 * pool priced the same way (frankSeasonPool, by season). A season's rank places his dollars among the pool's other
 * players; his total's rank places it among the others' totals over the same seasons. Pure.
 */
export function cardFrankReadOf(playerId: string, rows: readonly FrankSeasonLike[], pools: ReadonlyMap<number, ReadonlyMap<string, number>>, basis: FrankBasis): CardFrankRead {
  const sorted = [...rows].sort((a, b) => a.season - b.season);
  if (!sorted.length) return { available: false, basis };
  const seasons: CardFrankSeason[] = sorted.map((r) => {
    const pool = pools.get(r.season);
    return { season: r.season, dollars: r.dollars, p25: r.p25, p75: r.p75, rank: r.dollars != null && pool?.size ? placeIn(pool, playerId, r.dollars) : null };
  });
  const total = tenths(seasons.reduce((s, x) => s + (x.dollars ?? 0), 0));
  const totals = new Map<string, number>();
  for (const s of seasons) for (const [id, v] of Array.from(pools.get(s.season) ?? new Map<string, number>())) totals.set(id, (totals.get(id) ?? 0) + v);
  const priced = seasons.filter((s) => s.dollars != null);
  const peak = priced.reduce<CardFrankSeason | null>((best, s) => (best == null || (s.dollars as number) > (best.dollars as number) ? s : best), null);
  const firstTwo = seasons.slice(0, 2).reduce((s, x) => s + (x.dollars ?? 0), 0);
  return {
    available: true,
    basis,
    seasons,
    total,
    totalRank: totals.size ? placeIn(totals, playerId, total) : null,
    universe: pools.get(sorted[0].season)?.size ?? 0,
    peakSeason: peak?.season ?? null,
    winNowShare: total > 0 ? Math.round((100 * firstTwo) / total) : null,
  };
}

/** One MLB season of his from the Career read (server/hosted/fun/playerCareer.ts CareerRow), priced in this league. */
export interface CareerSeasonValue {
  season: number;
  age: number | null;
  value: number | null;
  rank: number | null;
}

export interface ValueTile { label: string; value: string; sub: string; tone: "pos" | null }
export interface ValueBar { season: number; age: number | null; dollars: number; text: string; kind: "actual" | "frank"; latest: boolean }
export interface ValueRow { season: number; source: "Actual" | "Projected"; value: string; rank: string; middle: string }

/** How many of his past seasons the bars and the table show, newest last. */
export const PAST_SEASONS_SHOWN = 5;

/** His age in a season the way a season's age is read, on June 30 of that year, from his age today. */
export function ageInSeason(ageNow: number | null | undefined, season: number, today: string): number | null {
  if (ageNow == null || !Number.isFinite(ageNow)) return null;
  const days = (Date.parse(`${season}-06-30T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
  return Math.floor(ageNow + days / 365.25);
}

const ord = (n: number | null) => (n == null ? "-" : `#${n.toLocaleString("en-US")}`);
const whole = (n: number) => fmtMoney(Math.round(n));

/**
 * The Value tab from its three reads: the profile's season value in this league (`season`), the Career read's seasons
 * and Frank's read (null while it loads or where it failed). Every figure is the reads'; this lines them up and words
 * them: the tiles, the bars (his last PAST_SEASONS_SHOWN seasons then Frank's), the Season by Season rows and the note.
 */
export function valueTabOf(x: {
  season: { year: number | null; dollars: number; rank: number | null; rate: number | null; net: number | null } | null;
  career: readonly CareerSeasonValue[];
  frank: CardFrankRead | null;
  ageNow: number | null;
  today: string;
}): { tiles: ValueTile[]; bars: ValueBar[]; rows: ValueRow[]; note: string } {
  const { season, career, frank, ageNow, today } = x;
  const past = career.filter((c) => c.value != null).sort((a, b) => a.season - b.season).slice(-PAST_SEASONS_SHOWN);
  const fr = frank?.available ? frank : null;
  const ahead = fr ? fr.seasons.filter((s) => s.dollars != null) : [];
  const basis: FrankBasis = frank?.basis ?? "league";
  const league = basis === "league";
  const next = ahead[0] ?? null;
  const peakAge = fr?.peakSeason != null ? ageInSeason(ageNow, fr.peakSeason, today) : null;

  const tiles: ValueTile[] = [
    {
      label: `${season?.year ?? "Season"} Value, This League`,
      value: season ? fmtValue(season.dollars) : "-",
      sub: season ? [season.rank != null ? `${ord(season.rank)} of all players` : null, season.rate != null ? `Rate ${fmtValue(season.rate)}` : null, season.net != null ? `Net ${fmtValue(season.net)}` : null].filter(Boolean).join(" · ") : "No season value yet",
      tone: null,
    },
    {
      label: next ? `${next.season} Projected, ${league ? "This League" : "Standard"}` : "Projected, Next Season",
      value: next ? fmtValue(next.dollars) : "-",
      sub: next ? (next.rank != null ? `${ord(next.rank)} ${league ? "in this league" : "in standard 12-team dollars"}` : "") : frank ? "There is no projection for him" : "Loading",
      tone: next ? "pos" : null,
    },
    {
      label: "Seven-Year",
      value: fr ? whole(fr.total) : "-",
      sub: fr ? [fr.totalRank != null ? `${ord(fr.totalRank)} of ${fr.universe.toLocaleString("en-US")}` : null, fr.peakSeason != null ? `peak ${fr.peakSeason}${peakAge != null ? ` at ${peakAge}` : ""}` : null].filter(Boolean).join(" · ") : frank ? "Not in the set" : "Loading",
      tone: null,
    },
    {
      label: "Win-Now Share",
      value: fr?.winNowShare != null ? `${fr.winNowShare}%` : "-",
      sub: fr && fr.seasons.length >= 2 ? `of his seven-year value comes in ${fr.seasons[0].season}-${String(fr.seasons[1].season).slice(2)}` : "",
      tone: null,
    },
  ];

  const bars: ValueBar[] = [
    ...past.map((c, i) => ({ season: c.season, age: c.age, dollars: c.value as number, text: whole(c.value as number), kind: "actual" as const, latest: i === past.length - 1 })),
    ...ahead.map((s, i) => ({ season: s.season, age: ageInSeason(ageNow, s.season, today), dollars: s.dollars as number, text: whole(s.dollars as number), kind: "frank" as const, latest: i === 0 })),
  ];
  const rows: ValueRow[] = [
    ...past.map((c) => ({ season: c.season, source: "Actual" as const, value: fmtValue(c.value), rank: ord(c.rank), middle: "-" })),
    ...ahead.map((s) => ({ season: s.season, source: "Projected" as const, value: fmtValue(s.dollars), rank: ord(s.rank), middle: s.p25 != null && s.p75 != null ? `${whole(s.p25)} to ${whole(s.p75)}` : "-" })),
  ];
  const note = [
    "Actual seasons are priced in this league's settings.",
    league ? `The projected seasons are ${frankDollarsWords("league")} too.` : `The projected seasons are ${frankDollarsWords("standard")}: this league's settings can't be read for them.`,
    "An actual season's rank is his place in that season's values here; a projected season's is his place among every player in the set, priced the same way. Middle Half is his 25th to 75th percentile outcome.",
  ].join(" ");
  return { tiles, bars, rows, note };
}
