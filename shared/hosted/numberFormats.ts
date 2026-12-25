/**
 * Number formats that shared rules print as well as the screens. The client's
 * numbers.ts (client/src/pages/hosted/fun/numbers.ts) re-exports these, so a rule's
 * line and a table cell print a value the same way; shared/ may not import client/.
 */

import { numberText } from "../textFormat";
import { STAT_BY_KEY, STAT_CATALOG } from "./statCatalog";

/** One formatter per number of places: a stat table prints thousands of these on a keystroke. */
const FIXED = new Map<number, (v: number) => string>();

/** A number to a fixed number of places with thousands commas: 3948.5 -> "3,948.5". */
export const fmtFixed = (v: number, places: number): string => {
  let text = FIXED.get(places);
  if (!text) FIXED.set(places, (text = numberText("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })));
  return text(v);
};

/**
 * A category value or a points total as the past seasons (PastSeasonHome), the matchup lines and the category
 * targets print it: a three-place rate the catalog lists (AVG, OBP, SLG, OPS, BAA) to three places without the leading
 * zero, a two-place rate (ERA, WHIP, K9, BB/9) to two, a percentage (K%, SV%) as one, whole numbers as they are,
 * anything else to one decimal; "-" when missing. Dec 9 2026: it knew only the 5x5 rates, so a Fantrax league's K%
 * read "0.2" and its BAA "0.2" in the matchup lines. Not fmtStat: that one prints innings in thirds, takes the K/9
 * spelling and rounds a fraction with Math.round, so the two still print some values differently.
 */
export const fmtCatValue = (v: number | null | undefined, cat?: string) => {
  if (v == null || !Number.isFinite(v)) return "-";
  const format = cat ? STAT_BY_KEY.get(cat)?.format : undefined;
  if (format === "rate3") return v.toFixed(3).replace(/^0/, "");
  if (format === "rate2") return v.toFixed(2);
  if (format === "pct") return `${(v * 100).toFixed(1)}%`;
  // A count or a total of 1,000 or more prints with its comma. -0 stays "0".
  return fmtFixed(v === 0 ? 0 : v, Number.isInteger(v) ? 0 : 1);
};

// Every count, total and points figure of 1,000 or more prints with its thousands comma.

/** A whole number with separators, never "-0": 1,250. */
export const fmtWhole = (n: number) => fmtFixed(n === 0 ? 0 : n, 0);

/** To the tenth with separators, never "-0.0": 1,234.5. */
export const fmtTenths = (n: number) => { const r = Math.round(n * 10) / 10; return fmtFixed(r === 0 ? 0 : r, 1); };

/**
 * A season record always reads wins-losses-ties, ties included, so 5-2 and 5-2-1 never share a list. Moved here from
 * the client's numbers.ts so the app's Lineup Grade prints a miss's records as the website does.
 */
export const fmtRecord = (r: { w?: number | string | null; l?: number | string | null; t?: number | string | null } | null | undefined) =>
  `${Number(r?.w ?? 0)}-${Number(r?.l ?? 0)}-${Number(r?.t ?? 0)}`;

/**
 * A winning percentage the standings way: .625, and 1.000 for a perfect record. Moved here from the client's numbers.ts
 * so a past season's standings, built on the server, print it as the live standings do.
 */
export const fmtPct = (p: number | string | null | undefined) => {
  const v = Number(p ?? 0);
  if (!Number.isFinite(v)) return ".000";
  return v >= 1 ? "1.000" : v.toFixed(3).replace(/^0/, "");
};

/** Innings the baseball way. The server sends outs over three, so 45 and a third reads 45.1, never 45.3; 1,204.2. */
export const fmtIp = (ip: number | string | null | undefined) => {
  const outs = Math.round(Number(ip ?? 0) * 3);
  return `${fmtWhole(Math.floor(outs / 3))}.${outs % 3}`;
};

// The stat catalog (custom categories, Sep 26 2026) says which keys are rates.
const RATE3 = new Set(STAT_CATALOG.filter((s) => s.format === "rate3").map((s) => s.key));
const RATE2 = new Set([...STAT_CATALOG.filter((s) => s.format === "rate2").map((s) => s.key), "K/9"]);
const PCT = new Set(STAT_CATALOG.filter((s) => s.format === "pct").map((s) => s.key));
/**
 * A category value: rates to three places without the leading zero, ERA, WHIP and K/9 to
 * two, innings in thirds, counts whole, and one decimal only when a projection is fractional.
 * Moved here from the client's numbers.ts so the draft room's stat cells print the same on the server.
 */
export const fmtStat = (c: string, v: number | string | null | undefined) => {
  if (v == null || v === "") return "-";
  const n = Number(v);
  if (!Number.isFinite(n)) return "-";
  const k = String(c).toUpperCase();
  if (RATE3.has(k)) return n.toFixed(3).replace(/^0/, "");
  if (RATE2.has(k)) return n.toFixed(2);
  if (PCT.has(k)) return `${(n * 100).toFixed(1)}%`;
  if (k === "IP") return fmtIp(n);
  return Number.isInteger(n) ? fmtWhole(n) : fmtTenths(n);
};

/**
 * The places a read keeps when it rounds a category value before sending it (the Players board's season and range
 * lines): what fmtStat prints from, so rounding never shows. A three-place rate or a percentage (BAA .231, K% 25.3%)
 * keeps three, a two-place rate (ERA, BB/9) two, a league's own category its precision, anything else a tenth.
 */
export const statDecimals = (key: string, customPrecision?: number | null): number => {
  const k = String(key).toUpperCase();
  if (RATE3.has(k) || PCT.has(k)) return 3;
  if (RATE2.has(k)) return 2;
  return customPrecision != null && Number.isInteger(customPrecision) && customPrecision >= 0 && customPrecision <= 4 ? Math.max(1, customPrecision) : 1;
};
/** A category value rounded to statDecimals; null when it is not a finite number. */
export const roundStat = (key: string, v: number | null | undefined, customPrecision?: number | null): number | null => {
  if (v == null || !Number.isFinite(v)) return null;
  const f = 10 ** statDecimals(key, customPrecision);
  return Math.round(v * f) / f;
};

/**
 * A projected value (Team Page Views, Oct 29 2026): rates as fmtStat prints them; every count, plate appearance,
 * start and inning to the tenth, since a projection is a share of a season ("12.4", "0.0", "38.7"). Innings are
 * plain tenths here, not thirds: 38.7 projected innings is not 38 and two outs.
 */
export const fmtProjStat = (c: string, v: number | string | null | undefined) => {
  if (v == null || v === "") return "-";
  const n = Number(v);
  if (!Number.isFinite(n)) return "-";
  const k = String(c).toUpperCase();
  if (RATE3.has(k) || RATE2.has(k) || PCT.has(k)) return fmtStat(c, n);
  return fmtTenths(n);
};

/** A full projected season: rates to their places, everything else whole. */
export const fmtProjWhole = (c: string, v: number | string | null | undefined) => {
  if (v == null || v === "" || !Number.isFinite(Number(v))) return "-";
  const k = String(c).toUpperCase();
  return RATE3.has(k) || RATE2.has(k) || PCT.has(k) ? fmtStat(c, Number(v)) : fmtWhole(Number(v));
};
