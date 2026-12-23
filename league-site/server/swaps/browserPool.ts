/**
 * No browser on a league site: Chromium alone needs more memory than a free host gives. The one thing drawn with it is
 * the share card, whose route answers a "no_browser" error with a plain sentence.
 */
export class BrowserPoolBusyError extends Error {}

export function withPage<T>(_draw: (page: any) => Promise<T>, _how?: unknown): Promise<T> {
  return Promise.reject(Object.assign(new Error("Share cards are not available on this site."), { code: "no_browser" }));
}
