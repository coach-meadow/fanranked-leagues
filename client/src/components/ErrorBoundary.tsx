import { siteName } from "../../../league-site/identity";
import { apiPath } from "@/lib/discordActivity";
import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { ApiError } from "@/lib/queryClient";
import { isStaleChunkError } from "@shared/staleChunk";
import { CHUNK_RELOAD_KEY, chunkReloadUnderway, startChunkReload } from "@/lib/chunkReload";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /** When this changes (the route boundary passes the location), a caught
   *  error clears so the next page renders instead of the fallback. */
  resetKey?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  /** A stale-chunk reload is in flight — render a quiet updating state, not
   *  the error card (the card used to flash for the instant before the
   *  browser navigated, reading as "something broke" on every deploy). */
  reloading: boolean;
  /** A silent one-shot retry is in flight — render nothing for a beat instead
   *  of flashing the error card. Transient crashes (a null read racing a page
   *  transition) recover invisibly; anything persistent re-throws on the retry
   *  and lands in the card. */
  recovering: boolean;
  /** The crash was a stale-build symptom and the one-reload budget is spent.
   *  Shows an "update available" card instead of the generic error text — a
   *  build mismatch is not something "Try Again" can resolve. */
  staleBuild: boolean;
}

/** Shared across catches (module scope survives remounts): one silent retry
 *  per cooldown window, so a persistently-broken page can't loop forever. */
let lastAutoRecoverAt = 0;
const AUTO_RECOVER_COOLDOWN_MS = 15_000;

/** Fire-and-forget crash report — the brief client-side flash leaves a full
 *  stack in the server logs (`[ClientError]`) instead of vanishing. */
function reportClientError(error: Error, errorInfo: React.ErrorInfo) {
  try {
    void fetch(apiPath("/api/client-errors"), {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: String(error?.message ?? error).slice(0, 500),
        stack: String(error?.stack ?? "").slice(0, 4000),
        componentStack: String(errorInfo?.componentStack ?? "").slice(0, 4000),
        path: window.location.pathname,
        ua: navigator.userAgent.slice(0, 200),
      }),
    }).catch(() => {});
  } catch {
    /* reporting must never throw */
  }
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, reloading: false, recovering: false, staleBuild: false };
  }

  static getDerivedStateFromError(error: Error): State {
    // The page is already reloading onto a fresh build: what fails now is the old build on its way out (a lazy page
    // Vite resolved to undefined after main.tsx cancelled its preload error). Show the updating state, not a card.
    if (chunkReloadUnderway()) return { hasError: true, error, reloading: true, recovering: false, staleBuild: false };
    // Decide the silent retry HERE (not in componentDidCatch) so the error
    // card never renders for even one frame while the retry is pending.
    const recovering = Date.now() - lastAutoRecoverAt > AUTO_RECOVER_COOLDOWN_MS;
    return { hasError: true, error, reloading: false, recovering, staleBuild: false };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    // Not a crash: the page is reloading onto the fresh build (client/src/lib/chunkReload.ts).
    if (chunkReloadUnderway()) return;
    console.error("ErrorBoundary caught:", error, errorInfo);
    reportClientError(error, errorInfo);

    // A stale tab after a deploy recovers with one reload onto the fresh
    // build. Same guard key as the vite:preloadError handler in main.tsx so
    // the two paths share a single retry budget.
    //
    // The boundary has to sniff the message because Vite only raises
    // preloadError when a chunk fails to FETCH. Safari's "Importing binding
    // name 's' is not found" is a LINK failure — the chunk downloaded fine,
    // its exports just didn't match — so nothing else catches it. See
    // shared/staleChunk.ts for every phrasing.
    if (isStaleChunkError(error?.message)) {
      try {
        if (sessionStorage.getItem(CHUNK_RELOAD_KEY) !== "1") {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
          this.setState({ reloading: true });
          startChunkReload();
          return;
        }
      } catch {
        /* storage blocked — fall through to the stale-build card */
      }
      // Reload budget spent (or storage blocked). Show the update card rather
      // than the generic one: the raw browser text means nothing to a user,
      // and "Try Again" can't fix a build mismatch.
      this.setState({ recovering: false, staleBuild: true });
      return;
    }

    if (this.state.recovering) {
      lastAutoRecoverAt = Date.now();
      // One silent remount of the subtree. If the crash was a transient race
      // (the "brief error flash on page transitions", Jul 2026), this render
      // succeeds and the user never sees anything; if the error persists it
      // re-throws immediately and the cooldown routes it to the card.
      setTimeout(() => {
        this.setState({ hasError: false, error: null, recovering: false });
      }, 50);
    }
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && !this.state.reloading && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null, recovering: false, staleBuild: false });
    }
  }

  render() {
    if (this.state.hasError) {
      // Silent retry pending — blank for ~50ms beats flashing an error card.
      if (this.state.recovering && !this.state.reloading) {
        return null;
      }
      if (this.state.reloading) {
        return (
          <div className="flex min-h-screen items-center justify-center bg-background">
            <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
              Getting the latest version…
            </div>
          </div>
        );
      }
      // A stale build that already spent its automatic reload. The browser's
      // own wording ("Importing binding name 's' is not found") tells the user
      // nothing, so say what actually happened and offer the one thing that
      // fixes it. Reload clears the guard first, so this attempt is allowed.
      if (this.state.staleBuild) {
        // data-nosnippet: Googlebot's render queue can run days after it
        // fetched the HTML, so it hits this card whenever a deploy landed in
        // between. Google then used "FanRanked updated while this tab was
        // open. Reload to pick up the…" as the /rankings sitelink snippet
        // . The attribute keeps the card's text out of snippets;
        // the crawler body (#seo-content, outside #root) stays visible below.
        return (
          <div className="min-h-screen bg-background flex items-center justify-center p-4" data-nosnippet>
            <Card className="max-w-md w-full">
              <CardContent className="py-12 text-center">
                <RefreshCw className="w-12 h-12 mx-auto text-primary mb-4" />
                <h2 className="text-xl font-semibold mb-2">A new version is ready</h2>
                <p className="text-muted-foreground mb-6">
                  {siteName()} updated while this tab was open. Reload to pick up the latest version.
                </p>
                <Button
                  onClick={() => {
                    try {
                      sessionStorage.removeItem(CHUNK_RELOAD_KEY);
                    } catch {
                      /* storage blocked — the reload is still worth trying */
                    }
                    window.location.reload();
                  }}
                  data-testid="button-stale-build-reload"
                >
                  Reload
                </Button>
              </CardContent>
            </Card>
          </div>
        );
      }

      if (this.props.fallback) {
        return this.props.fallback;
      }

      const err = this.state.error;
      // The raw error text stays out of the page (componentDidCatch already
      // logs it to the console and reports it to /api/client-errors).
      // When an ApiError bubbles into the boundary (rare — most are caught by
      // React Query's error state), show the request id so the user can quote
      // it when reporting the issue. Matches the X-Request-Id the server set.
      const requestId = err instanceof ApiError ? err.requestId : null;

      return (
        <div className="min-h-screen bg-background flex items-center justify-center p-4" data-nosnippet>
          <Card className="max-w-md w-full">
            <CardContent className="py-12 text-center">
              <AlertTriangle className="w-12 h-12 mx-auto text-warning mb-4" />
              <h2 className="text-xl font-semibold mb-2">Something went wrong</h2>
              <p className="text-muted-foreground mb-6">
                This page hit a problem. Try again, or reload the page.
              </p>
              {requestId && (
                <p className="text-xs text-muted-foreground mb-6 font-mono">
                  Request ID: {requestId}
                </p>
              )}
              <div className="flex gap-3 justify-center">
                <Button
                  variant="outline"
                  onClick={() => {
                    this.setState({ hasError: false, error: null });
                  }}
                >
                  Try Again
                </Button>
                <Button
                  onClick={() => {
                    window.location.href = "/";
                  }}
                >
                  Go Home
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      );
    }

    return this.props.children;
  }
}
