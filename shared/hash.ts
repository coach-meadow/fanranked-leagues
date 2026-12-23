/**
 * FNV-1a over a string's UTF-16 code units: a stable, well-spread 32-bit number for seeding coin flips, picking
 * terms and spreading work. Not for security. The one home for this hash; server/replay/bots.ts keeps its own
 * variant on purpose (it walks code points, so a saved replay seeded from an emoji team label stays the same).
 */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
