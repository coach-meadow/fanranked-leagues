/**
 * Team color on the team block (Team Page Views, Oct 29 2026). The block's colors come from the one rule,
 * teamColorTokens in shared/hosted/teamColor.ts; this only hands them to the page as an inline style: the fill,
 * the text, the border, and --tb-* variables the block's parts read (sub-text, accent, avatar, outlines, hover).
 */
import type { CSSProperties } from "react";
import { teamColorTokens } from "@shared/hosted/teamColor";

/** The colored block's inline style, or null for no color (the block keeps the site's own look). */
export function teamColorStyle(color: string | null | undefined): CSSProperties | null {
  const t = teamColorTokens(color);
  if (!t) return null;
  return {
    backgroundColor: t.bg, color: t.fg, borderColor: t.line,
    "--tb-sub": t.sub, "--tb-accent": t.accent, "--tb-ava-bg": t.avatarBg, "--tb-btn-line": t.buttonLine, "--tb-hover": t.hover,
  } as CSSProperties;
}

/** A team's color from the league payload's franchises (null when it has none, or before migration 0115). */
export function franchiseColor(franchises: readonly { id: string; color?: string | null }[], id: string | null | undefined): string | null {
  return id ? franchises.find((f) => f.id === id)?.color ?? null : null;
}
