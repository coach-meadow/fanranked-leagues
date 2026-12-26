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

const hexOf = (h: number, s: number, l: number): string => {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const part = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
  return `#${part(0)}${part(8)}${part(4)}`;
};
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** The color, darker or lighter a step at a time until it reads on the ground it sits on. */
function readsOn(hex: string, ground: string, need: number, step: 1 | -1): string {
  const { h, s, l } = hsl(hex);
  let out = hex;
  for (let at = l; contrast(out, ground) < need && at >= 0 && at <= 100; at += step) out = hexOf(h, s, Math.max(0, Math.min(100, at)));
  return out;
}

/** The shades league screens draw in (--brand-* in client/src/index.css), from the site's one color. */
export function brandShades(hex: string): Record<string, string> {
  const ink = readsOn(hex, "#ffffff", 4.5, -1), tint = (share: number) => `color-mix(in srgb, ${ink} ${share}%, white)`;
  return {
    "--brand-deep": `color-mix(in srgb, ${ink} 78%, black)`, "--brand-ink": ink, "--brand-mid": tint(87), "--brand-soft": tint(72), "--brand-pale": tint(58),
    "--brand-faint": tint(46), "--brand-wash": tint(7), "--brand-on-navy": readsOn(hex, "#1c3155", 7, 1), "--brand-line": readsOn(hex, "#1c3155", 4.5, 1),
  };
}

const PAINTED = ["--primary", "--primary-foreground", "--ring", ...Object.keys(brandShades("#3f7f22"))];

export function paintSite(hex: string | null, root: HTMLElement = document.documentElement): void {
  if (!hex) return void PAINTED.forEach((v) => root.style.removeProperty(v));
  const { h, s, l } = hsl(hex);
  const color = `${h.toFixed(1)} ${s.toFixed(1)}% ${l.toFixed(1)}%`;
  root.style.setProperty("--primary", color);
  root.style.setProperty("--ring", color);
  root.style.setProperty("--primary-foreground", inkOn(hex));
  for (const [name, shade] of Object.entries(brandShades(hex))) root.style.setProperty(name, shade);
}
