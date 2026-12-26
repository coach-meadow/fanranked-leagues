/**
 * What a team's circle prints when it has no logo: the first letters of its first two words, "Big Poppi Only Pulls" ->
 * "BP", "Mrnak" -> "M". A short number as the second word stays whole, so "Team 1", "Team 10" and "Team 12" read T1,
 * T10 and T12. Empty for a name with no letters or digits.
 */
export function teamInitials(name: string | null | undefined): string {
  const words = String(name ?? "").split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  const first = Array.from(words[0] ?? "")[0] ?? "";
  const second = /^\d{2}$/.test(words[1] ?? "") ? words[1] : Array.from(words[1] ?? "")[0] ?? "";
  return (first + second).toUpperCase();
}
