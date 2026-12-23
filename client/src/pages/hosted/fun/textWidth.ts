/**
 * Text widths for the phone box score: each stat column is exactly as wide as its
 * widest value or label, so the widths are measured in the font the line is drawn in, tabular figures and all, by
 * laying the text out once in a hidden span. Results are cached per kind and text and cleared when web fonts finish
 * loading, so a fallback font's widths never stick.
 */
import { useEffect, useState } from "react";

/** Values are 11.5px, labels 10px, both bold: the totals line is bold, so a bold width fits every row. */
export type TextKind = "value" | "label";
const SIZE: Record<TextKind, string> = { value: "11.5px", label: "10px" };

export function estimateWidth(text: string, kind: TextKind): number {
  if (kind === "label") return [...text].length * 6.6;
  return [...text].reduce((a, c) => a + (/[0-9]/.test(c) ? 7.1 : c === "/" ? 4.3 : c === "." ? 3.2 : c === "-" ? 4.6 : 7), 0) * 1.05;
}

const cache = new Map<string, number>();
let probe: HTMLSpanElement | null = null;

function probeSpan(): HTMLSpanElement | null {
  if (typeof document === "undefined" || !document.body) return null;
  if (!probe || !probe.isConnected) {
    probe = document.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    const s = probe.style;
    s.position = "absolute"; s.left = "-9999px"; s.top = "0"; s.visibility = "hidden"; s.pointerEvents = "none"; s.whiteSpace = "nowrap";
    s.fontFamily = "var(--font-sans)"; s.fontWeight = "700"; s.fontVariantNumeric = "tabular-nums"; s.letterSpacing = "normal";
    document.body.appendChild(probe);
  }
  return probe;
}

export function textWidth(text: string, kind: TextKind): number {
  const key = `${kind}|${text}`;
  const hit = cache.get(key);
  if (hit != null) return hit;
  const el = probeSpan();
  let w = estimateWidth(text, kind);
  if (el) {
    el.style.fontSize = SIZE[kind];
    el.textContent = text;
    const measured = el.getBoundingClientRect().width;
    if (measured > 0 || text === "") w = measured;
  }
  cache.set(key, w);
  return w;
}

export const measureBox = { label: (t: string) => textWidth(t, "label"), value: (t: string) => textWidth(t, "value") };

/** Bumps when web fonts finish loading (and clears the cache), so widths measured in a fallback font are taken again. */
export function useFontsVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const fonts: FontFaceSet | undefined = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts) return;
    let live = true;
    const bump = () => { if (!live) return; cache.clear(); setV((x) => x + 1); };
    if (fonts.status !== "loaded") void fonts.ready.then(bump);
    fonts.addEventListener("loadingdone", bump);
    return () => { live = false; fonts.removeEventListener("loadingdone", bump); };
  }, []);
  return v;
}
