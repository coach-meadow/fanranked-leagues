/**
 * Cover-fit crop centred on a focal point. Shared by the server (the
 * 1200x630 social card) and the client (every thumbnail, the admin
 * previews) so all of them cut a picture the same way.
 *
 * Rule: scale the image to cover the box, then slide it so the focal point
 * sits at the box centre, clamped so the image always fills the box. When
 * the point is near an edge it ends up as close to centre as the picture
 * allows. Without a point the crop is centred, which is plain object-fit.
 */
export interface FocalPoint {
  /** 0-100, percent of the image width. */
  x: number;
  /** 0-100, percent of the image height. */
  y: number;
}

export interface CoverCrop {
  /** Scale applied to the source so it covers the box. */
  scale: number;
  /** Scaled image size. */
  width: number;
  height: number;
  /** How far the scaled image's top-left sits left of / above the box's top-left (>= 0). */
  offsetX: number;
  offsetY: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function coverCrop(
  srcW: number,
  srcH: number,
  boxW: number,
  boxH: number,
  focal?: FocalPoint | null,
): CoverCrop {
  const scale = Math.max(boxW / srcW, boxH / srcH);
  const width = srcW * scale;
  const height = srcH * scale;
  const fx = focal ? focal.x / 100 : 0.5;
  const fy = focal ? focal.y / 100 : 0.5;
  return {
    scale,
    width,
    height,
    offsetX: clamp(fx * width - boxW / 2, 0, Math.max(0, width - boxW)),
    offsetY: clamp(fy * height - boxH / 2, 0, Math.max(0, height - boxH)),
  };
}

/** Where the focal point lands inside the cropped box, as a percent of the box. */
export function focalInCrop(
  srcW: number,
  srcH: number,
  boxW: number,
  boxH: number,
  focal: FocalPoint,
): FocalPoint {
  const c = coverCrop(srcW, srcH, boxW, boxH, focal);
  return {
    x: Math.round(clamp(((focal.x / 100) * c.width - c.offsetX) / boxW, 0, 1) * 100),
    y: Math.round(clamp(((focal.y / 100) * c.height - c.offsetY) / boxH, 0, 1) * 100),
  };
}

/** The social card every article picture is normalised to. */
export const OG_CARD = { width: 1200, height: 630 } as const;
