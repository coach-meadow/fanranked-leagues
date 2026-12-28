/**
 * "What's New" for the commissioner on the league home: the
 * settings that shipped in the Fantrax Premium parity push, each with a link
 * to the settings group that holds it. Commissioner only. Dismissing records
 * the newest item date in this browser (localStorage; no member-settings
 * path stores a date), so the card comes back only for newer items.
 * Nightly backups stay hidden while GET backups answers 503.
 * L18: the card shows the newest few rows and a Show all button,
 * so it never pushes the league home two screens down.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { whatsNewFor, latestWhatsNewDate, settingsHref, WHATS_NEW } from "@shared/hosted/whatsNew";
import { FOCUS, SmallButton } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { useFramePad } from "./leagueFrame";
import { goWithin } from "./SetupChecklist";

/** Rows shown before Show all. */
const COLLAPSED_ROWS = 3;

const keyOf = (leagueId: string) => `fr:whatsNew:dismissed:${leagueId}`;

function readDismissed(leagueId: string): string | null {
  try { return window.localStorage.getItem(keyOf(leagueId)); } catch { return null; }
}

function writeDismissed(leagueId: string, date: string) {
  try { window.localStorage.setItem(keyOf(leagueId), date); } catch { /* storage blocked; the card hides for this visit only */ }
}

export function WhatsNewCard({ league, isCommissioner, compact = false }: { league: { id: string; leagueType?: string | null; createdAt?: string | null }; isCommissioner: boolean; compact?: boolean }) {
  const [dismissed, setDismissed] = useState<string | null>(() => readDismissed(league.id));
  const [expanded, setExpanded] = useState(false);
  const pad = useFramePad();
  const candidates = isCommissioner ? whatsNewFor({ leagueType: league.leagueType, dismissedAt: dismissed, createdAt: league.createdAt, backupsOn: true }) : [];
  const wantsBackups = candidates.some((i) => i.id === "backups");
  const backups = useQuery<boolean>({
    queryKey: [`/api/hosted/leagues/${league.id}/backups`, "whats-new-probe"],
    enabled: wantsBackups,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async () => {
      try { await apiRequest("GET", `/api/hosted/leagues/${league.id}/backups`); return true; } catch { return false; }
    },
  });
  if (!isCommissioner) return null;
  const items = whatsNewFor({ leagueType: league.leagueType, dismissedAt: dismissed, createdAt: league.createdAt, backupsOn: backups.data === true });
  if (items.length === 0) return null;

  const dismiss = () => {
    const d = latestWhatsNewDate(WHATS_NEW) ?? new Date().toISOString().slice(0, 10);
    writeDismissed(league.id, d);
    setDismissed(d);
  };
  const shown = expanded ? items : items.slice(0, COLLAPSED_ROWS);

  if (compact) {
    const sub = `${items.length} new setting${items.length === 1 ? "" : "s"} for commissioners`;
    return (
      <div className="border-b border-border">
        <div className="flex items-start justify-between gap-3 px-4 pb-1 pt-3">
          <span className="min-w-0">
            <span className="block font-display text-[18px] leading-tight tracking-wide">What's New in Settings</span>
            <span className="block text-[12px] text-muted-foreground">{sub}</span>
          </span>
          <SmallButton size="xs" variant="ghost" onClick={dismiss}>Dismiss</SmallButton>
        </div>
        <ul>
          {shown.map((it, i) => (
            <li key={it.id} className={`flex items-start gap-3 px-4 py-2.5 text-[13px] ${i > 0 ? "border-t border-border/70" : ""}`}>
              <span className="min-w-0 flex-1 break-words">
                <span className="block font-semibold">{it.title}</span>
                <span className="block text-[12px] text-muted-foreground">{it.body}</span>
              </span>
              <SmallButton size="xs" variant="outline" className="shrink-0" onClick={() => goWithin(settingsHref(it.settingsAnchor))}>Open</SmallButton>
            </li>
          ))}
          {items.length > shown.length && (
            <li className="border-t border-border/70 px-4 py-2">
              <button type="button" onClick={() => setExpanded(true)} className="text-[12px] font-semibold text-primary hover:underline">Show All {items.length}</button>
            </li>
          )}
        </ul>
      </div>
    );
  }
  // The League tab: a setting to a line, Show All beside Dismiss in the head.
  return (
    <Card>
      <CardHead title="What's New in Settings" right={<span className="flex items-center gap-3">
        {items.length > COLLAPSED_ROWS && <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{expanded ? "Show Fewer" : `Show All ${items.length}`}</button>}
        <SmallButton size="xs" variant="outline" className="text-foreground" onClick={dismiss}>Dismiss</SmallButton>
      </span>} />
      <ul>
        {shown.map((it) => (
          <li key={it.id} className={`flex items-center gap-3 border-b border-border/70 last:border-b-0 ${pad} py-[9px] text-[13px]`}>
            <span className="min-w-0 flex-1 break-words"><b className="font-semibold">{it.title}</b> <span className="text-muted-foreground">{it.body}</span></span>
            <SmallButton size="xs" variant="outline" className="shrink-0" onClick={() => goWithin(settingsHref(it.settingsAnchor))}>Open</SmallButton>
          </li>
        ))}
      </ul>
    </Card>
  );
}
