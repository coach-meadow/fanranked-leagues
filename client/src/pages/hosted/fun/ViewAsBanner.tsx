/**
 * Admin league view-as banner: one quiet navy line at the top
 * of every hosted league page while the admin is viewing a league as its
 * commissioner or as one manager. The label comes from the server's meta
 * (`viewAs`), so it says what the server actually applied. Stop viewing clears
 * the mode and goes back to the admin page the league was opened from.
 */
import { useSyncExternalStore } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  activeLeagueViewAs, clearAllLeagueViewAs, getLeagueViewAs, isHostedQueryKey,
  leagueViewAsVersion, subscribeLeagueViewAs, takeLeagueViewAsReturn,
} from "@/lib/leagueViewAs";

const LEAGUE_PAGE_RE = /^\/leagues\/fun\/([^/?#]+)/;

interface MetaViewAs { viewAs?: { mode: "commissioner" | "manager"; franchiseId?: string | null; teamName?: string | null } }

export function LeagueViewAsBanner() {
  useSyncExternalStore(subscribeLeagueViewAs, leagueViewAsVersion, leagueViewAsVersion);
  const [location, setLocation] = useLocation();
  const qc = useQueryClient();
  const pageKey = LEAGUE_PAGE_RE.exec(location)?.[1] ?? null;
  const here = pageKey ? getLeagueViewAs(pageKey) : null;
  const state = here ?? activeLeagueViewAs()?.state ?? null;
  // The league meta this page already reads; the server's viewAs names what it applied.
  const meta = useQuery<MetaViewAs>({ queryKey: [`/api/hosted/leagues/${pageKey}/fun`], enabled: !!pageKey && !!here });
  if (!state) return null;
  const server = here ? meta.data?.viewAs ?? null : null;
  const notApplied = !!here && !!meta.data && !server;
  const mode = server?.mode ?? state.mode;
  const team = server?.teamName ?? state.teamName ?? null;
  const label = notApplied
    ? "View-As Did Not Apply"
    : mode === "commissioner"
      ? "Viewing as Commissioner"
      : `Viewing as ${team || "Team"} (Manager)`;
  const stop = () => {
    const back = takeLeagueViewAsReturn();
    clearAllLeagueViewAs();
    void qc.resetQueries({ predicate: (q) => isHostedQueryKey(q.queryKey) });
    setLocation(back);
  };
  return (
    <div
      role="status"
      data-testid="league-view-as-banner"
      className="flex w-full items-center justify-center gap-3 px-4 py-1.5 text-white"
      style={{ background: "#1C3354", fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif", fontSize: 13, lineHeight: "18px" }}
    >
      <span className="min-w-0">{label}</span>
      <button
        type="button"
        onClick={stop}
        data-testid="button-stop-view-as"
        className="shrink-0 rounded border border-white/40 px-2 py-0.5 text-[12px] font-semibold text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
      >
        Stop Viewing
      </button>
    </div>
  );
}
