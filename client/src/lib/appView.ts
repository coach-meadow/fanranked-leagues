/**
 * App view (Nov 2026): the page was opened from the FanRanked iPhone app's in-app browser. The app adds
 * `?fr_app=1` to every website URL it opens; the first script in client/index.html keeps that for the
 * browsing session (sessionStorage plus a first-party session cookie) and sets `window.__frAppView`
 * before any other script runs. While it is true the head loaders skip every ad and analytics script, so
 * the app's App Store privacy label ("no tracking") holds. React reads the same flag here so ad slots
 * leave no empty boxes and the analytics helpers send nothing.
 *
 * Read the flag only, never the URL: the head script has already taken the marker out of the address
 * bar, and ?fr_app=0 turns the flag off there.
 */

declare global {
  interface Window {
    /** Set by the first script in client/index.html. */
    __frAppView?: boolean;
    /** Set by the second: the visitor is in the UK, the EU or Quebec (shared/ads/trackingPlaces.ts). */
    __frNoTrack?: boolean;
  }
}

export function inAppView(): boolean {
  return typeof window !== "undefined" && window.__frAppView === true;
}

/** The visitor is somewhere we track nobody: no analytics, no visit log, no ad pixels. */
export function inNoTrackPlace(): boolean {
  return typeof window !== "undefined" && window.__frNoTrack === true;
}

/** Nothing is counted on this page: the app's in-app browser, or somewhere we track nobody. */
export function trackingOff(): boolean {
  return inAppView() || inNoTrackPlace();
}
