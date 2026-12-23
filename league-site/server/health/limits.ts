/**
 * What the free plans allow. Checked Dec 22 2026 by search, since neither site could be opened from where this was
 * written. A limit that could not be confirmed is null, and the page then shows only what is used.
 */
const MB = 1024 * 1024;

export const FREE_LIMITS = {
  /** 500 MB a project. */
  supabaseDatabase: 500 * MB as number | null,
  /** Not confirmed. Render's docs say only that it depends on the plan. */
  renderTraffic: null as number | null,
};
