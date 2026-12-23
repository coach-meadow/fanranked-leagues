/** What a team's circle prints when it has no logo: the first letters of its first two words, "FR" for a team with no name. */
export const teamInitials = (name: string | null | undefined): string =>
  String(name ?? "").split(" ").map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "FR";
