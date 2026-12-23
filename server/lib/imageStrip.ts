/**
 * A picture someone uploads, redrawn so nothing saved inside it is kept (privacy, Nov 9 2026). A phone photo carries
 * EXIF: where it was taken (GPS), the phone's make and model, the time. Pictures are served to anyone with the link
 * (/api/images/<id>), so every upload that stores one runs through stripImageMetadata first: league chat pictures and
 * team and league logos on the website and in the iPhone app (server/hosted/leagueImages.ts), contributor photos
 * (contributors.routes.ts) and blurb pictures (myRankings.routes.ts).
 *
 * The picture is decoded and encoded again in its own format with sharp, which writes no metadata unless asked
 * (no withMetadata, keepExif, keepXmp or keepIccProfile here): EXIF and its GPS, XMP, IPTC, PNG text chunks and the
 * ICC profile are all dropped. Colours stay right without the profile: sharp converts the pixels to sRGB, the space
 * a picture without a profile is read in. The EXIF orientation is baked into the pixels first, so a phone photo taken
 * sideways does not turn sideways once its tag is gone. An animated WebP keeps its frames, delays and loop.
 *
 * A caller's size cap holds on what is stored: when the redrawn picture comes out over it (a JPEG saved at a lower
 * quality than ours, say), it is encoded again a step smaller until it fits, so a picture that passed the cap is
 * never refused for the redraw. The upload is decoded once; every step encodes from those pixels.
 */
import { sniffImageMime } from "./imageSniff";
import { loadSharp } from "./loadSharp";

/** The formats a picture is stored in. Each is encoded back to itself. */
export type StrippableImageType = "image/png" | "image/jpeg" | "image/webp";
export const STRIPPABLE_IMAGE_TYPES: ReadonlySet<string> = new Set<StrippableImageType>(["image/png", "image/jpeg", "image/webp"]);

/** JPEG and WebP quality for the first try (and nearly every picture). PNG is lossless. */
export const STRIP_QUALITY = 90;

/**
 * The most pixels a picture may have to be read: a 24 MP phone photo (5712 x 4284) fits. No upload route needs more: a league picture is 600 KB at most, and an admin can shrink a bigger photo.
 */
export const STRIP_MAX_PIXELS = 25_000_000;
export const IMAGE_TOO_MANY_PIXELS = "Image is too large (25 megapixels max)";

/**
 * A first redraw more than this many times over the cap skips the rest of the full-size steps of its kind (a lower
 * quality, or another PNG filter, never wins that much back) and goes on to the smaller sizes.
 */
export const STRIP_SKIP_RATIO = 2;

/**
 * How many pictures are decoded at once, process-wide. Each holds up to about 100 MB of pixels while its steps run
 * (STRIP_MAX_PIXELS), so uploads past this wait their turn holding only their bytes (each route caps those) instead
 * of every one in flight decoding together on the one server every league shares.
 */
export const STRIP_CONCURRENCY = 2;
let stripsRunning = 0;
const stripsWaiting: (() => void)[] = [];

/** Run `fn` once fewer than STRIP_CONCURRENCY strips are running; first come, first served. */
export async function withStripSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (stripsRunning < STRIP_CONCURRENCY) stripsRunning++;
  else await new Promise<void>((resolve) => stripsWaiting.push(resolve));
  try {
    return await fn();
  } finally {
    // The slot passes straight to the next in line, or is given back.
    const next = stripsWaiting.shift();
    if (next) next(); else stripsRunning--;
  }
}

/** Why a picture was refused: not a picture sharp can read, too many pixels, or still over the cap at the last step. */
export type ImageStripRefusal = "unreadable" | "too_many_pixels" | "too_large";

export class ImageStripError extends Error {
  constructor(readonly reason: ImageStripRefusal) {
    super(reason === "unreadable" ? "Image could not be read" : reason === "too_many_pixels" ? IMAGE_TOO_MANY_PIXELS : "Image is too large");
    this.name = "ImageStripError";
  }
}

/**
 * One encode: a quality (JPEG and WebP; a PNG palette's), PNG as a 256-colour palette or lossless (with or without
 * adaptive filtering), and a scale of the width (1 = as uploaded).
 */
interface Step { quality: number; palette: boolean; adaptive?: boolean; scale: number }

/**
 * The tries in order, the first that fits the cap wins. The first is the high-quality redraw; the rest only run for a
 * picture whose redraw outgrew the cap. A PNG tries lossless twice (sharp's adaptive filters, then none, which can be
 * smaller for a flat screenshot), then a palette at quality 100 (dithered, so a gradient does not band), before the
 * lower palette qualities and the smaller sizes. A PNG that came with a palette keeps one from the start.
 */
function stepsFor(type: StrippableImageType, inputIsPalette: boolean): Step[] {
  if (type === "image/png") {
    const lossless: Step[] = inputIsPalette ? [] : [
      { quality: 100, palette: false, adaptive: true, scale: 1 },
      { quality: 100, palette: false, adaptive: false, scale: 1 },
    ];
    return [
      ...lossless,
      { quality: 100, palette: true, scale: 1 },
      { quality: 90, palette: true, scale: 1 },
      { quality: 75, palette: true, scale: 1 },
      { quality: 75, palette: true, scale: 0.75 },
      { quality: 75, palette: true, scale: 0.5 },
      { quality: 75, palette: true, scale: 0.35 },
      { quality: 75, palette: true, scale: 0.25 },
    ];
  }
  return [
    { quality: STRIP_QUALITY, palette: false, scale: 1 },
    { quality: 80, palette: false, scale: 1 },
    { quality: 70, palette: false, scale: 1 },
    { quality: 70, palette: false, scale: 0.75 },
    { quality: 70, palette: false, scale: 0.5 },
    { quality: 60, palette: false, scale: 0.35 },
    { quality: 60, palette: false, scale: 0.25 },
  ];
}

/** sharp's refusal as ours: the pixel limit apart, anything it could not decode is an unreadable picture. */
function refusalOf(err: unknown): ImageStripError {
  if (err instanceof ImageStripError) return err;
  return new ImageStripError(/pixel limit/i.test(String((err as Error)?.message ?? err)) ? "too_many_pixels" : "unreadable");
}

/**
 * `input` redrawn as `type` with nothing saved inside it, at most `maxBytes` long when a cap is given. The bytes must
 * be a PNG, JPEG, WebP or GIF (read from the bytes, never the header; a GIF or a mislabelled picture comes out as
 * `type`, its first frame unless `type` is WebP). Throws ImageStripError: "unreadable" for bytes no decoder takes (or
 * a broken picture), "too_many_pixels" past STRIP_MAX_PIXELS, "too_large" if even the last step is over the cap.
 */
export async function stripImageMetadata(input: Buffer, type: StrippableImageType, opts: { maxBytes?: number } = {}): Promise<Buffer> {
  if (!STRIPPABLE_IMAGE_TYPES.has(type)) throw new TypeError(`stripImageMetadata: ${type} is not a stored picture type`);
  // Only the decoders a stored picture can need: never SVG, PDF, TIFF or HEIF, whatever the header said.
  if (!Buffer.isBuffer(input) || !sniffImageMime(input)) throw new ImageStripError("unreadable");
  // Lazy (loadSharp.ts): sharp (native libvips) loads on the first upload, not at server start. A sharp that
  // will not load is the server's fault, so it is thrown as it is (a 500), not answered as the picture's.
  const sharp = await loadSharp();
  const cap = opts.maxBytes;
  return withStripSlot(async () => {
    try {
      // The one decode. failOn "error": a broken or cut-off picture is refused; a mere warning (stray bytes some cameras
      // write) is not. A WebP is read with all its frames; anything else as its first.
      const img = sharp(input, { failOn: "error", limitInputPixels: STRIP_MAX_PIXELS, animated: type === "image/webp" });
      const meta = await img.metadata();
      const animated = type === "image/webp" && (meta.pages ?? 1) > 1;
      // An animated picture's frames are never turned, as imageVariants.ts.
      if (!animated) img.rotate();
      const { data, info } = await img.raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true });
      const { width, height, channels, pageHeight, pages } = info;
      let last: { step: Step; size: number } | null = null;
      for (const step of stepsFor(type, meta.isPalette === true)) {
        if (cap != null && last && step.scale === 1 && step.palette === last.step.palette && last.size > STRIP_SKIP_RATIO * cap) continue;
        // Every step from the decoded pixels; `pages` keeps an animation's frames apart through a resize.
        let out = animated ? sharp(data, { raw: { width, height, channels, pageHeight }, pages }) : sharp(data, { raw: { width, height, channels } });
        if (step.scale < 1) out = out.resize({ width: Math.max(1, Math.round(width * step.scale)) });
        // A PNG quality alone would switch sharp to a palette, so it goes only with one.
        if (type === "image/png") out = out.png(step.palette ? { compressionLevel: 9, palette: true, quality: step.quality } : { compressionLevel: 9, adaptiveFiltering: step.adaptive, palette: false });
        else if (type === "image/jpeg") out = out.jpeg({ quality: step.quality });
        else out = out.webp(animated ? { quality: step.quality, loop: meta.loop, delay: meta.delay } : { quality: step.quality });
        const bytes = await out.toBuffer();
        if (cap == null || bytes.length <= cap) return bytes;
        last = { step, size: bytes.length };
      }
    } catch (err) {
      throw refusalOf(err);
    }
    throw new ImageStripError("too_large");
  });
}
