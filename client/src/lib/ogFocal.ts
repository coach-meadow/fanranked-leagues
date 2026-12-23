/** Focal point of an article's custom picture, as the API sends it
 *  (server/blog/ogFocal.ts): percent of the image's width and height. */
export interface OgFocal {
  x: number;
  y: number;
}

/** Inline object-position for a cropped article picture. Undefined when no
 *  point is set, so the element keeps its class default (centre or top). */
export function ogObjectPosition(focal?: OgFocal | null): string | undefined {
  return focal ? `${focal.x}% ${focal.y}%` : undefined;
}

/** An article's share picture, with the version that gets past the edge cache. */
export const ogUrl = (p: { slug: string; ogVersion?: number }) =>
  `/api/og/blog/${p.slug}.png${p.ogVersion ? `?v=${p.ogVersion}` : ""}`;
