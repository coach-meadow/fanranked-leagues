/** The site's own color on its buttons, links and rings, as the stylesheet's variables want it: "100 55% 35%". */
export function hsl(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return { h: 0, s: 0, l: l * 100 };
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: (d / (1 - Math.abs(2 * l - 1))) * 100, l: l * 100 };
}

/** How light a color looks, 0 to 1 (WCAG relative luminance). */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Words on a button in this color: whichever of white and near-black reads better. */
export const inkOn = (hex: string) => (1.05 / (luminance(hex) + 0.05) >= (luminance(hex) + 0.05) / 0.06 ? "0 0% 100%" : "220 40% 10%");

export function paintSite(hex: string | null, root: HTMLElement = document.documentElement): void {
  if (!hex) return void ["--primary", "--primary-foreground", "--ring"].forEach((v) => root.style.removeProperty(v));
  const { h, s, l } = hsl(hex);
  const color = `${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}%`;
  root.style.setProperty("--primary", color);
  root.style.setProperty("--ring", color);
  root.style.setProperty("--primary-foreground", inkOn(hex));
}
