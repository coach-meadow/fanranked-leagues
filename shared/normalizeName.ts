/**
 * Player-name normalization.
 *
 * The repo grew ~10 near-copies of "lowercase, strip accents, strip suffix".
 * They are NOT all equivalent, and the differences are load-bearing for
 * matching, so only shapes proven identical (byte-identical source, or a
 * 0-diff run over the prod name corpus) live here:
 *
 *  - `normalizePlayerName`  ranking-list shape (punctuation kept)
 *  - `normalizeNameLoose`   letters+spaces key, suffix kept
 *  - `normalizeNameKey`     loose + END generational suffix stripped
 *                            (BaseScraper's ladder; football/adpMatch had a
 *                            verbatim copy: 0 diffs over 26,605 prod names)
 *
 * Three variants stay local on purpose, each with a comment naming the rule
 * that makes it differ on its own input corpus:
 *  - server/fantrax/playerMapping.ts   keeps digits ("San Francisco 49ers")
 *                                       and strips the suffix BEFORE punctuation
 *  - server/lib/ownershipGapReport.ts  strips only . ' - (keeps "(Batter)")
 *  - client CSVImportDialog.tsx        keeps hyphens ("crow-armstrong")
 */

/**
 * The longest player id a write takes (a players.id is a 36-character uuid). A longer value names no player, so it is
 * refused before it is stored anywhere, such as a key or list in a league's settings.
 */
export const PLAYER_ID_MAX = 64;

/** Strip combining diacritics after NFD (é -> e, ó -> o). */
export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/**
 * Canonical "ranking-list" normalization: lowercase, no accents, generational
 * suffix removed (Jr/Sr/II/III/IV at the END only), punctuation KEPT.
 * Was inlined identically in prospectBoard.ts, importTheAthleticDynasty.ts,
 * importWiedenmannWeepProspects.ts.
 */
export function normalizePlayerName(name: string): string {
  return stripAccents(name.toLowerCase())
    .replace(/\s+jr\.?$/i, "")
    .replace(/\s+sr\.?$/i, "")
    .replace(/\s+ii$/i, "")
    .replace(/\s+iii$/i, "")
    .replace(/\s+iv$/i, "")
    .trim();
}

/**
 * Loose "match key" normalization used by BaseScraper and BaseIngestor:
 * lowercase, no accents, everything except letters and spaces removed,
 * whitespace collapsed. Suffixes are NOT stripped here (callers do that
 * separately when they want it).
 */
export function normalizeNameLoose(name: string): string {
  return stripAccents(name.toLowerCase())
    .replace(/[^a-z\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Remove ONE trailing generational suffix (jr/sr/ii/iii/iv/v) preceded by
 * whitespace, then trim. Meant for already-normalized input (no trailing
 * "."): "ronald acuna jr" -> "ronald acuna"; "jr ritchie" is untouched.
 * Was a private helper in BaseScraper and fantrax/playerMapping (same regex).
 */
export function stripGenerationalSuffix(name: string): string {
  return name.replace(/\s+(jr|sr|ii|iii|iv|v)$/i, "").trim();
}

/**
 * The scraper match key: `normalizeNameLoose` then `stripGenerationalSuffix`.
 * "Amon-Ra St. Brown" -> "amonra st brown"; "Marvin Harrison Jr." -> "marvin harrison".
 */
export function normalizeNameKey(name: string): string {
  return stripGenerationalSuffix(normalizeNameLoose(name));
}
