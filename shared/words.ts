/** Small word builders any screen, notice or rule sentence can share. A leaf with no imports. */

/** "A", "A and B", "A, B and C". */
export function andList(items: readonly (string | number)[]): string {
  return items.map((x, i) => `${andListGlue(i, items.length)}${x}`).join("");
}

/** The words before the i-th of n items in andList's list ("", ", " or " and "), for a list whose items are not plain
 *  text (a row of team links). */
export function andListGlue(i: number, n: number): string {
  return i === 0 ? "" : i === n - 1 ? " and " : ", ";
}

/** A count with its word: "1 deal", "18 deals", or with a plural of its own, "2 children". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** The first letter as a capital, the rest as it is. */
export const capFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A name's possessive as the copy reads it: "Bronx Bombers'" for a name ending in s, else "Lake Effect's". */
export const possessive = (name: string): string => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
