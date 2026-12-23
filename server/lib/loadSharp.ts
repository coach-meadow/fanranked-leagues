/**
 * The one way server code loads sharp (native libvips), configured once.
 *
 * Lazy, so libvips loads on the first image encode, not at server start.
 *
 * Threads: libvips defaults to one worker thread per CPU the
 * host reports, and an operation cache. The server shares one container with
 * Chromium, so its thread budget is shared too; when the container ran out of
 * tasks, libvips was what failed first ("glib: Error creating thread"), seconds
 * before the segfault. Our encodes are small (an OG card, an upload's
 * variants), so one thread each and no cache costs almost nothing.
 */
import type sharpType from "sharp";

let loaded: Promise<typeof sharpType> | null = null;

export function loadSharp(): Promise<typeof sharpType> {
  if (!loaded) {
    loaded = import("sharp").then(({ default: sharp }) => {
      sharp.concurrency(1);
      sharp.cache(false);
      return sharp;
    });
    // A sharp that will not load stays the caller's error, and the next call tries again.
    loaded.catch(() => { loaded = null; });
  }
  return loaded;
}
