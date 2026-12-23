/**
 * The faint diamond lattice behind the leagues hero, drawn in the border token so it stays faint in
 * dark mode too. It fills its nearest positioned parent, so that parent is `relative`, and the content drawn after it
 * is `relative` too so it paints above the lattice.
 */
import type { CSSProperties, ReactNode } from "react";

const diamonds = (line: string): CSSProperties => ({
  backgroundImage: `repeating-linear-gradient(45deg, ${line} 0 1px, transparent 1px 30px), repeating-linear-gradient(-45deg, ${line} 0 1px, transparent 1px 30px)`,
});
const DIAMONDS = diamonds("hsl(var(--border))");
/** The same lattice in faint white for a navy band. */
const DIAMONDS_ON_NAVY = diamonds("rgb(255 255 255 / 0.07)");

/**
 * `onNavy` draws it in faint white for a navy band; `bleed` runs it past the box to the window's edges, for a band whose
 * navy is a full-bleed shadow (ScoreboardBand).
 */
export function DiamondLattice({ onNavy = false, bleed = false }: { onNavy?: boolean; bleed?: boolean } = {}) {
  const place = bleed ? "inset-y-0 -inset-x-[100vmax]" : "inset-0";
  return <div aria-hidden className={`pointer-events-none absolute ${place} ${onNavy ? "" : "opacity-60"}`} style={onNavy ? DIAMONDS_ON_NAVY : DIAMONDS} />;
}

/** Content over the lattice, the lattice filling the content's box edge to edge. */
export function OnLattice({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      <DiamondLattice />
      <div className="relative">{children}</div>
    </div>
  );
}
