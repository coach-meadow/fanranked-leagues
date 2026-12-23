/** Which first names may belong to the same person. Pure, for the name matchers (playerMapping.ts and the football one). */

/** Short forms whose relationship to the legal name a shared prefix can't
 *  see. Everything else in this family ("chris"topher, "matt"hew,
 *  "nick"olas, "jon"athan, "sam"uel, "pete"r) the prefix rule already
 *  covers. Shared by the football nickname fallback and the baseball
 *  first-name-prefix fallback (playerMapping.ts step 7): CBS prints "Mike
 *  Soroka" and "Nate Lowe" where the pool carries Michael and Nathaniel,
 *  and neither pair is a prefix of the other. A name may sit in one group
 *  only (the lookup is name -> group). */
export const FIRST_NAME_EQUIVALENTS: string[][] = [
  ["michael", "mike", "mikey"],
  ["robert", "rob", "bob", "bobby"],
  ["william", "will", "bill", "billy"],
  ["james", "jim", "jimmy"],
  ["joseph", "joe", "joey"],
  ["anthony", "tony"],
  ["richard", "rick", "dick"],
  ["andrew", "drew"],
  ["john", "jack", "johnny"],
  ["charles", "chuck"],
  ["kenneth", "kenny", "ken"],
  ["nathaniel", "nathan", "nate"],
  ["jacob", "jake"],
  ["zachary", "zach", "zack"],
  ["thomas", "tom", "tommy"],
  ["edward", "eddie", "ed"],
  ["theodore", "ted", "teddy"],
  ["lawrence", "larry"],
  ["alexander", "alex", "xander"],
  ["christopher", "chris", "topher"],
];

const FIRST_NAME_GROUP = new Map<string, number>();
FIRST_NAME_EQUIVALENTS.forEach((group, i) => {
  for (const name of group) FIRST_NAME_GROUP.set(name, i);
});

export function sharedPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Two first names may belong to the same person: identical, sharing a 3+
 * character prefix ("chig"oziem/"chig", "kenn"eth/"kenn"y), or listed
 * together above as short forms of one legal name.
 *
 * Three characters, not two: "jo" would make Josh and Jonathan compatible,
 * and the caller only reaches this after every exact key has already missed,
 * so a loose rule here turns a clean non-match into a confident wrong one.
 */
export function firstNamesCompatible(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (sameFirstNameFamily(a, b)) return true;
  return sharedPrefixLength(a, b) >= 3;
}

/** Two (normalized, lowercased) first names listed together in
 *  FIRST_NAME_EQUIVALENTS: "mike"/"michael", "nate"/"nathaniel". Group
 *  membership only, no prefix rule, so the baseball fallback can add it to
 *  its stricter prefix relation without loosening anything else. */
export function sameFirstNameFamily(a: string, b: string): boolean {
  if (!a || !b) return false;
  const groupA = FIRST_NAME_GROUP.get(a);
  return groupA != null && groupA === FIRST_NAME_GROUP.get(b);
}
