import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import { coverCrop, type FocalPoint } from "@shared/blog/focalCrop";

/**
 * An <img> with object-fit: cover that centres its crop on a focal point
 * (shared/blog/focalCrop.ts), clamped so the picture always fills the box.
 * Used for every article picture on the site and for the admin previews,
 * so what the admin sees in the picker is what each surface shows.
 *
 * The crop needs the box and the picture's natural size, so it is measured
 * after load and on resize. Until then (and in static markup) the plain
 * percent position is a close stand-in. Without a point it is an ordinary
 * cover-fit image and any objectPosition in `style` (or a class) applies.
 */
export function FocalImg({
  focal,
  style,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { focal?: FocalPoint | null }) {
  const ref = useRef<HTMLImageElement>(null);
  const [position, setPosition] = useState<string | undefined>(undefined);
  const fx = focal?.x;
  const fy = focal?.y;

  useEffect(() => {
    const img = ref.current;
    if (!img || fx == null || fy == null) {
      setPosition(undefined);
      return;
    }
    const update = () => {
      const { naturalWidth, naturalHeight, clientWidth, clientHeight } = img;
      if (!naturalWidth || !naturalHeight || !clientWidth || !clientHeight) return;
      const c = coverCrop(naturalWidth, naturalHeight, clientWidth, clientHeight, { x: fx, y: fy });
      setPosition(`${-Math.round(c.offsetX)}px ${-Math.round(c.offsetY)}px`);
    };
    update();
    img.addEventListener("load", update);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(img);
    return () => {
      img.removeEventListener("load", update);
      ro?.disconnect();
    };
  }, [fx, fy, rest.src]);

  const fallback = fx != null && fy != null ? `${fx}% ${fy}%` : undefined;
  const objectPosition = position ?? fallback ?? style?.objectPosition;
  return (
    <img
      ref={ref}
      {...rest}
      style={objectPosition ? { ...style, objectFit: "cover", objectPosition } : style}
    />
  );
}
