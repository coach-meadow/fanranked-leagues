/**
 * Sized WebP variants of the site's own images (perf, Oct 3 2026). Article
 * cards and heroes were the full 2400x1260 social PNG (1.3 to 2.8 MB each)
 * shown in 96 px thumbnails. `?w=400|800|1200` on an image route returns a
 * WebP at that width; without `w` the route answers exactly as before, so
 * og:image and social crawlers keep the full PNG.
 *
 * One home for the width whitelist and the URL shape: the server parses with
 * `parseImageVariantWidth`, the client builds `src`/`srcSet` with
 * `sizedImageUrl` / `imageSrcSet`.
 */

export const IMAGE_VARIANT_WIDTHS = [400, 800, 1200] as const;
export type ImageVariantWidth = (typeof IMAGE_VARIANT_WIDTHS)[number];

/**
 * The `w` query value -> a whitelisted width. Absent -> null (serve the
 * original). Anything present but off the whitelist snaps to 400, so a
 * caller can never mint a new size (and new encode work) by varying `w`.
 */
export function parseImageVariantWidth(raw: unknown): ImageVariantWidth | null {
  if (raw === undefined) return null;
  const first = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(first);
  return (IMAGE_VARIANT_WIDTHS as readonly number[]).includes(n) ? (n as ImageVariantWidth) : 400;
}

/** Same-origin routes that answer `?w=`; any other URL (external avatars, static files) is left alone. */
const VARIANT_ROUTE = /^\/api\/(?:og\/blog\/[^/?#]+\.png|images\/[0-9a-f-]{36})(?:\?|$)/i;

export function supportsImageVariants(url: string): boolean {
  return VARIANT_ROUTE.test(url);
}

/** `url` with `w` added, or `url` unchanged when its route has no variants. */
export function sizedImageUrl(url: string, w: ImageVariantWidth): string {
  if (!supportsImageVariants(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}w=${w}`;
}

/** `srcset` over every whitelisted width; undefined when the route has no variants. */
export function imageSrcSet(url: string): string | undefined {
  if (!supportsImageVariants(url)) return undefined;
  return IMAGE_VARIANT_WIDTHS.map((w) => `${sizedImageUrl(url, w)} ${w}w`).join(", ");
}
