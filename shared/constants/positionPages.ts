/**
 * The single source of truth for the staff-board position ranking pages.
 * One entry per position → one SEO landing page at /rankings/<slug>, all
 * derived from the main staff dynasty board (filtered to that position).
 * Everything loops over this list: client routes (App.tsx), the page SEO
 * variants (PublicRanking), the crawler HTML (server/seo.ts
 * buildPositionRankingsMeta), internal link rows, and IndexNow submissions.
 *
 * DH is deliberately absent — the board carries too few DH-only players for a
 * standalone page, so /rankings/dh keeps the consensus treatment.
 */
export interface PositionPageDef {
  /** URL segment under /rankings/ (also the long-standing sitemap URL). */
  slug: string;
  /** Position code as stored on players.positions. */
  pos: string;
  /** Singular display label — "Dynasty <label> Rankings". */
  label: string;
  /** Plural label for prose — "the top 40 dynasty <plural>". */
  plural: string;
}

export const POSITION_PAGES: PositionPageDef[] = [
  { slug: "c", pos: "C", label: "Catcher", plural: "Catchers" },
  { slug: "1b", pos: "1B", label: "First Base", plural: "First Basemen" },
  { slug: "2b", pos: "2B", label: "Second Base", plural: "Second Basemen" },
  { slug: "3b", pos: "3B", label: "Third Base", plural: "Third Basemen" },
  { slug: "ss", pos: "SS", label: "Shortstop", plural: "Shortstops" },
  { slug: "of", pos: "OF", label: "Outfield", plural: "Outfielders" },
  { slug: "sp", pos: "SP", label: "Starting Pitcher", plural: "Starting Pitchers" },
  { slug: "rp", pos: "RP", label: "Relief Pitcher", plural: "Relief Pitchers" },
];

export const POSITION_PAGE_BY_SLUG = new Map(POSITION_PAGES.map((p) => [p.slug, p]));
export const POSITION_PAGE_BY_POS = new Map(POSITION_PAGES.map((p) => [p.pos, p]));
