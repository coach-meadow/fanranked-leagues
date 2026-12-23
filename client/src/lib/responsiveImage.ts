import type { ImgHTMLAttributes } from "react";
import { imageSrcSet, sizedImageUrl } from "@shared/imageVariants";

/**
 * `src` / `srcSet` / `sizes` for one of our image routes, so each slot
 * downloads the WebP width it needs instead of the 2400x1260 social PNG
 * (shared/imageVariants.ts). `sizes` is the width the picture renders at in
 * that slot (for cover-fit thumbnails, the cropped picture's width, not the
 * box's). `src` is the 800 variant for the rare browser without srcset.
 * Other URLs pass through untouched.
 */
export function responsiveImg(url: string, sizes: string): Pick<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet" | "sizes"> {
  const srcSet = imageSrcSet(url);
  return srcSet ? { src: sizedImageUrl(url, 800), srcSet, sizes } : { src: url };
}

/**
 * fetchpriority="high" for the page's main image (the LCP). React 18 does not
 * know the camelCase prop and warns on it; the lowercase attribute passes
 * straight through to the DOM.
 */
export const HIGH_FETCH_PRIORITY = { fetchpriority: "high" } as unknown as ImgHTMLAttributes<HTMLImageElement>;
