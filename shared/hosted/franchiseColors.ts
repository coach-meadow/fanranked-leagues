/**
 * One color per franchise. Colors are fixed per league, not per
 * viewer, so two managers talking about "the blue team" mean the same team:
 * franchises take the palette in draft-position order. Every fill takes its
 * text at 4.5:1 in white or dark. The FanRanked navy is
 * kept out of the palette so a navy ring can mark the viewer's own picks.
 */
export const FRANCHISE_PALETTE = [
  // "make the colors more distinctive". Ten hues as far apart as a draft board's: text goes dark
  // on the light ones (yellow, orange, cyan, pink, green) and white on the rest.
  "#2563EB", // blue
  "#FACC15", // yellow
  "#16A34A", // green
  "#DC2626", // red
  "#F97316", // orange
  "#7C3AED", // purple
  "#06B6D4", // cyan
  "#EC4899", // pink
  "#92400E", // brown
  "#64748B", // gray
  // Leagues past ten teams:
  "#84CC16", // lime
  "#0D9488", // teal
  "#4338CA", // indigo
  "#BE123C", // rose
  "#B45309", // amber
  "#0EA5E9", // sky
  "#A21CAF", // magenta
  "#4D7C0F", // olive
  "#1F2937", // charcoal
  "#F59E0B", // gold
];

/** Relative luminance of a #rrggbb color (WCAG). The one copy; team colors (teamColor.ts) read it too. */
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

/** WCAG contrast ratio of two #rrggbb colors, 1 to 21, in either order. */
export function contrastRatio(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Blend two #rrggbb colors; `t` is how much of `b` (0 = all `a`, 1 = all `b`). */
export function mixHex(a: string, b: string, t: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.replace("#", "").slice(i, i + 2), 16);
  return "#" + [0, 2, 4].map((i) => Math.round(ch(a, i) * (1 - t) + ch(b, i) * t).toString(16).padStart(2, "0")).join("");
}

/**
 * A franchise color made soft: a pale wash
 * of the color behind, the text a darker shade of the same hue (4.5:1 or better on the wash), and a light edge. Same
 * team, same color, less glare.
 */
export function franchiseSoftColors(hex: string): { bg: string; fg: string; line: string } {
  return { bg: mixHex(hex, "#FFFFFF", 0.8), fg: mixHex(hex, "#0F172A", 0.55), line: mixHex(hex, "#FFFFFF", 0.5) };
}

export interface ColoredFranchise { id: string; name: string; draftPosition?: number | null; abbrev?: string | null }

/** Franchise id -> hex, stable for the league: draft position first, then name. */
export function franchiseColors(franchises: ColoredFranchise[]): Map<string, string> {
  const sorted = [...franchises].sort((a, b) => (a.draftPosition ?? 1e9) - (b.draftPosition ?? 1e9) || a.name.localeCompare(b.name));
  return new Map(sorted.map((f, i) => [f.id, FRANCHISE_PALETTE[i % FRANCHISE_PALETTE.length]]));
}

const SMALL = new Set(["a", "an", "the", "of", "and", "or", "vs"]);

/** The team's own abbreviation when set (2 to 6 letters), else initials of its big words, up to four: "Witt or Get Off the Pot" -> WGOP. */
export function franchiseAbbr(name: string, abbrev?: string | null): string {
  const own = String(abbrev ?? "").trim();
  if (own) return own.toUpperCase().slice(0, 6);
  // A typed (curly) apostrophe is an apostrophe, not a word break: "Cosmo’s Cockfighters" is CC, not CSC.
  const words = String(name ?? "").replace(/[‘’]/g, "'").replace(/[^A-Za-z0-9'. ]+/g, " ").split(/\s+/).filter(Boolean);
  const big = words.filter((w) => !SMALL.has(w.toLowerCase()));
  const src = big.length >= 2 ? big : words;
  // One word: the whole word when it fits the six a team's own abbreviation may take ("Lucas" is LUCAS, not LUCA, Dec 10
  // 2026); a longer word keeps its first four letters.
  if (src.length === 1) {
    const w = src[0].replace(/[^A-Za-z0-9]/g, "");
    return (w.length <= 6 ? w : w.slice(0, 4)).toUpperCase() || "TEAM";
  }
  // Initials, but a number is kept whole: "Team 10" is T10, not T1. Never past six.
  const out = src.slice(0, 4).map((w) => (/^\d+$/.test(w) ? w : w[0])).join("").toUpperCase();
  return (out.length <= 6 ? out : src.slice(0, 4).map((w) => w[0]).join("").toUpperCase()) || "TEAM";
}
