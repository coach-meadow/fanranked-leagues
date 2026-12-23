/**
 * Team color. A manager
 * picks a color for their team in Team Settings > My Team; it fills the team
 * block (avatar, team name, points) on the Team page for everyone who opens
 * that team. Stored on the team row as "#RRGGBB"; null is no color, the plain
 * block. This is the one home for the palette, the format and the text and
 * accent choices on a fill. Not the auto draft-board colors (franchiseColors.ts).
 */
import { contrastRatio } from "./franchiseColors";

export interface TeamColorSwatch { name: string; hex: string | null }

/** The Team Settings grid, in order: No Color first, then FanRanked, neutrals and club colors. */
export const TEAM_COLOR_SWATCHES: readonly TeamColorSwatch[] = [
  { name: "No Color", hex: null },
  { name: "Navy", hex: "#1C3554" },
  { name: "Green", hex: "#3E8A28" },
  { name: "Charcoal", hex: "#262B33" },
  { name: "Slate", hex: "#4A5A70" },
  { name: "Light Gray", hex: "#E8ECF1" },
  { name: "Cubs", hex: "#0E3386" },
  { name: "Dodgers", hex: "#005A9C" },
  { name: "Yankees", hex: "#0C2340" },
  { name: "Royals", hex: "#004687" },
  { name: "Mariners", hex: "#005C5C" },
  { name: "Athletics", hex: "#003831" },
  { name: "Phillies", hex: "#E81828" },
  { name: "Cardinals", hex: "#C41E3A" },
  { name: "Giants", hex: "#FD5A1E" },
  { name: "Astros", hex: "#EB6E1F" },
  { name: "Brewers", hex: "#FFC52F" },
  { name: "Padres", hex: "#2F241D" },
];

/** The color input's starting value when the team has none. */
export const TEAM_COLOR_PICKER_DEFAULT = "#1C3554";

/** "#rrggbb" or "rrggbb" (any case, outer spaces ignored) as "#RRGGBB"; anything else is null. */
export function normalizeTeamColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  return m ? `#${m[1].toUpperCase()}` : null;
}

/** The write's `color`: a hex sets it, null or "" clears it, anything else (missing included) is refused. */
export function readTeamColorInput(value: unknown): { ok: true; color: string | null } | { ok: false; error: string } {
  if (value === null || value === "") return { ok: true, color: null };
  const color = normalizeTeamColor(value);
  return color ? { ok: true, color } : { ok: false, error: "Pick a color as #RRGGBB, or null for no color" };
}

/** What a colored team block paints: fill, text, sub-text, accent (points, links), avatar circle, outlines and hover. */
export interface TeamColorTokens {
  bg: string;
  fg: string;
  sub: string;
  accent: string;
  avatarBg: string;
  line: string;
  buttonLine: string;
  hover: string;
}

const WHITE = "#FFFFFF";
const INK = "#1C3554"; // FanRanked navy
const GREEN = "#3E8A28"; // FanRanked green
const LIGHT_GREEN = "hsl(100 45% 72%)";

/** Hue (0 to 360) and HSV saturation (0 to 1) of a "#RRGGBB". */
function hueSat(hex: string): { hue: number; sat: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let hue = 0;
  if (mx !== mn) {
    hue = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return { hue, sat: mx ? (mx - mn) / mx : 0 };
}

/**
 * The block's colors on a team color, or null for no color (the block keeps the site's own look). A dark color
 * (contrast with white at least 3) takes white text, 75% white sub-text, a 16% white avatar circle and an accent
 * of light green on blues and grays or white on reds, oranges, browns and greens. A light color takes navy text
 * and the FanRanked green accent, or navy where green reads poorly on it (contrast under 3, or a green fill).
 */
export function teamColorTokens(color: string | null | undefined): TeamColorTokens | null {
  const hex = normalizeTeamColor(color);
  if (!hex) return null;
  const dark = contrastRatio(hex, WHITE) >= 3;
  const { hue, sat } = hueSat(hex);
  const greenish = hue >= 70 && hue <= 170 && sat > 0.3;
  const cool = sat < 0.25 || (hue >= 170 && hue <= 290);
  const accent = dark
    ? (cool && !greenish ? LIGHT_GREEN : WHITE)
    : (!greenish && contrastRatio(GREEN, hex) >= 3 ? GREEN : INK);
  return {
    bg: hex,
    fg: dark ? WHITE : INK,
    sub: dark ? "rgba(255,255,255,0.75)" : "hsl(215 25% 35%)",
    accent,
    avatarBg: dark ? "rgba(255,255,255,0.16)" : INK,
    line: dark ? hex : "rgba(28,53,84,0.14)",
    buttonLine: dark ? "rgba(255,255,255,0.3)" : "rgba(28,53,84,0.22)",
    hover: dark ? "rgba(255,255,255,0.1)" : "rgba(28,53,84,0.07)",
  };
}
