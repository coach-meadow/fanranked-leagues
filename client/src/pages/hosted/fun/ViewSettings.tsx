/**
 * The gear in the phone title bar: replaced the share icon. Opens View Settings, where a
 * manager picks Detailed or Compact player rows, and keeps Share Card, which used to be the title-bar icon.
 * Team Page Views: Auto-Start Daily moved here from the Team tab, shown while the Team tab is
 * on a team the viewer can set in a league that runs it.
 */
import { useState } from "react";
import { Settings2 } from "lucide-react";
import { Sheet } from "./Sheet";
import { Segmented } from "./AppShell";
import { ShareCardButton } from "./InviteSheet";
import { HAS_SHARE_CARDS } from "@/lib/sitePages";
import { usePlayerRows, type PlayerRows } from "./viewPrefs";
import { AUTO_START_HINT } from "@shared/hosted/rules";

/** The Team tab's Auto-Start Daily switch, handed up by the day view (DayView's onAutoStart). */
export interface AutoStartControl { on: boolean; busy: boolean; set: (on: boolean) => void }

export function ViewSettingsButton({ leagueId, date, autoStart = null }: { leagueId: string; date?: string; autoStart?: AutoStartControl | null }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = usePlayerRows();
  return (
    <>
      <button type="button" data-no-touch-target="" onClick={() => setOpen(true)} aria-label="View settings" title="View settings" className="flex h-9 w-9 items-center justify-center rounded-md border border-border">
        <Settings2 className="h-[18px] w-[18px]" />
      </button>
      {open && (
        <Sheet title="View Settings" onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-5 px-4 pb-5 pt-1">
            <div>
              <div className="mb-1.5 text-[13px] font-bold">Player Rows</div>
              <Segmented items={[{ key: "detailed", label: "Detailed" }, { key: "compact", label: "Compact" }]} value={rows} onChange={(v) => setRows(v as PlayerRows)} />
              <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground">
                {rows === "compact"
                  ? "One row a player. The name and team stay put; swipe sideways for value, rank and every category."
                  : "Three lines a player: name, team and position, rank and value, then the stat line."}
              </p>
            </div>
            {autoStart && (
              <div>
                <label className="flex items-center gap-2 text-[13px] font-bold">
                  <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={autoStart.on} disabled={autoStart.busy} onChange={(e) => autoStart.set(e.target.checked)} />
                  Auto-Start Daily
                </label>
                <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground">{AUTO_START_HINT}</p>
              </div>
            )}
            {HAS_SHARE_CARDS && <div>
              <div className="mb-1.5 text-[13px] font-bold">Share Card</div>
              <p className="mb-2 text-[12px] leading-snug text-muted-foreground">An image of the league's day to send to the group chat.</p>
              <ShareCardButton leagueId={leagueId} date={date} className="h-10" />
            </div>}
          </div>
        </Sheet>
      )}
    </>
  );
}
