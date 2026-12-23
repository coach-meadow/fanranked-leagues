/** Ordinals (1st, 2nd, 11th, 21st) and small counts in words, one home for the client and the server. */

/** 1st, 2nd, 3rd, 4th, 11th, 21st. */
export const ordinal = (k: number) => { const s = ["th", "st", "nd", "rd"], v = k % 100; return `${k}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`; };

/** A small count in words ("five"); digits past twelve. */
export function countWord(n: number): string {
  return ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"][n] ?? String(n);
}

/** A count with its noun: "1 team", "3 teams", or with `many` where an s does not do it, "2 matches". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
