/**
 * In the Room: the desktop draft room's rail card listing every team in draft order with its
 * manager. A team whose manager has the room open reads in full color; everyone else is grayed out. Presence
 * comes from GET /api/hosted/drafts/:id/presence (server/hosted/draftPresence.ts: an open draft stream, or a
 * poll in the last 30 s), polled every 15 s. Memoized on the draft id alone, so the room's clock tick and the
 * player table never redraw it, and its own polls never redraw them.
 */
import { memo, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { useIsMobile } from "@/hooks/use-mobile";

export interface RoomTeam {
  franchiseId: string; name: string; manager: string | null; claimed: boolean; present: boolean;
  /** On Auto-Draft, and why (draftPresence.ts roomTeams); null on the draft's own clock. Optional: an old payload has none. */
  autoDraft?: "chosen" | "missed" | "open" | null;
  /** On auto-pick, and why: Auto-Draft's reasons, or "queue" (Auto-Pick From My Queue). The loop reads this. */
  autoPick?: AutoPickWhy | null;
}

type AutoPickWhy = "chosen" | "missed" | "open" | "queue";

/** Why a team is on auto-pick, for the loop's hover text. */
const AUTO_WHY: Record<AutoPickWhy, string> = {
  chosen: "On Auto-Pick: Auto-Draft is on", missed: "On Auto-Pick: their clock ran out", open: "On Auto-Pick: no manager", queue: "On Auto-Pick: picks from their queue",
};

/**
 * The room's auto-pick mark: a small green circle with a loop, beside a team on Auto-Draft or Auto-Pick From My Queue wherever the room names it. The In the Room list says what it
 * means underneath (RoomKey).
 */
export function AutoDraftMark({ why = null, size = 16, onDark = false }: { why?: AutoPickWhy | null; size?: number; onDark?: boolean }) {
  const label = why ? AUTO_WHY[why] : "On Auto-Pick";
  return (
    <span role="img" aria-label={label} title={label} data-testid="auto-draft-mark"
      className={`inline-flex shrink-0 items-center justify-center rounded-full align-middle ${onDark ? "bg-primary text-white" : "border border-primary/35 bg-primary/10 text-primary"}`}
      style={{ width: size, height: size }}>
      <RefreshCw size={Math.round(size * 0.6)} strokeWidth={2.75} aria-hidden />
    </span>
  );
}

/** The room's teams on auto-pick, by seat (draft order, as the board's team index), from the same presence poll. */
export function useAutoDraftSeats(draftId: string | null | undefined, on = true): ReadonlySet<number> {
  const teams = usePresence(draftId ?? "", on && !!draftId);
  return useMemo(() => new Set(teams.flatMap((t, i) => (t.autoPick ? [i] : []))), [teams]);
}

export const PRESENCE_POLL_MS = 15_000;

/** The room's teams and who is here, polled every 15 s; `on` false skips the poll (the other screen size shows it).
 *  The Commissioner menu reads the same query for its "9 of 12 in the Room" line, and Room Chat for "9 Here" and its
 *  join lines (one query, shared by key). */
export function usePresence(draftId: string, on: boolean): RoomTeam[] {
  const q = useQuery<{ teams: RoomTeam[] }>({
    queryKey: [`/api/hosted/drafts/${draftId}/presence`],
    enabled: on,
    refetchInterval: PRESENCE_POLL_MS,
    staleTime: 0,
    retry: 1,
  });
  return q.data?.teams ?? [];
}

export const InTheRoomCard = memo(function InTheRoomCard({ draftId }: { draftId: string }) {
  const isMobile = useIsMobile();
  const teams = usePresence(draftId, !isMobile);
  if (isMobile || teams.length === 0) return null;
  const here = teams.filter((t) => t.present).length;
  const auto = teams.filter((t) => t.autoPick).length;
  return (
    <Card className="p-3" data-testid="in-the-room">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[14px] font-bold">In the Room</h2>
        <span className="inline-flex items-center gap-1.5 text-[11.5px] tabular-nums text-muted-foreground" data-testid="in-the-room-count">{here} of {teams.length}{auto > 0 && <span className="inline-flex items-center gap-1 text-primary" data-testid="in-the-room-auto-count"><RefreshCw size={11} strokeWidth={2.75} aria-label="On Auto-Pick" />{auto}</span>}</span>
      </div>
      <RoomTable teams={teams} />
    </Card>
  );
});

/**
 * Phone: a button in the room's top bar
 * with how many managers are here; it opens a sheet with every team, its manager and a dot for who has the room open.
 */
export const InTheRoomButton = memo(function InTheRoomButton({ draftId }: { draftId: string }) {
  const isMobile = useIsMobile();
  const teams = usePresence(draftId, isMobile);
  const [open, setOpen] = useState(false);
  if (!isMobile || teams.length === 0) return null;
  const here = teams.filter((t) => t.present).length;
  const auto = teams.filter((t) => t.autoPick).length;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-[12.5px] font-semibold tabular-nums" aria-label={`In the room: ${here} of ${teams.length}${auto ? `, ${auto} on Auto-Pick` : ""}. Show who is here`} data-testid="in-the-room-button">
        <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />{here}/{teams.length}
        {auto > 0 && <span className="inline-flex items-center gap-1 border-l border-input pl-1.5 text-primary" data-testid="in-the-room-auto"><RefreshCw size={12} strokeWidth={2.75} aria-hidden />{auto}</span>}
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45" onClick={() => setOpen(false)} data-testid="in-the-room-sheet">
          <div role="dialog" aria-modal="true" aria-label="In the Room" onClick={(e) => e.stopPropagation()}
            className="max-h-[80vh] w-full overflow-y-auto rounded-t-2xl border border-border bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted" aria-hidden />
            <div className="flex items-baseline justify-between">
              <h2 className="font-display text-[24px] leading-none">In the Room</h2>
              <span className="text-[13px] tabular-nums text-muted-foreground">{here} of {teams.length} here</span>
            </div>
            <div className="mt-2 text-[14px]"><RoomTable teams={teams} /></div>
            <button type="button" onClick={() => setOpen(false)} className="mt-3 h-11 w-full rounded-md border border-border text-[15px] font-semibold">Close</button>
          </div>
        </div>
      )}
    </>
  );
});

/** Every team and its manager, the ones in the room in full color, a loop beside each on auto-pick, and the key under
 *  it (the card, the phone sheet, the app bar's list, the room menu, Room Chat's "N Here" list). */
export function RoomTable({ teams }: { teams: RoomTeam[] }) {
  return (
    <>
      <table className="mt-2 w-full text-[12.5px]">
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            <th className="pb-1 pr-2 font-semibold">Team</th>
            <th className="pb-1 font-semibold">Manager</th>
            <th className="pb-1" aria-label="Auto-Pick" />
          </tr>
        </thead>
        <tbody>
          {teams.map((t) => (
            <tr key={t.franchiseId} className={t.present ? "text-foreground" : "text-muted-foreground/60"} data-testid={`room-team-${t.franchiseId}`} data-present={t.present ? "1" : "0"}>
              <td className={`whitespace-nowrap py-0.5 pr-2 ${t.present ? "font-semibold" : ""}`}>
                {t.present && <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-primary align-middle" aria-hidden />}
                {t.name}
              </td>
              <td className="whitespace-nowrap py-0.5">{t.claimed ? t.manager ?? "Manager" : <span className="italic">Open</span>}</td>
              <td className="w-5 py-0.5 text-right" data-testid={`room-team-auto-${t.franchiseId}`}>{t.autoPick && <AutoDraftMark why={t.autoPick} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <RoomKey />
    </>
  );
}

/** What the In the Room list's marks mean, under it. */
function RoomKey() {
  return (
    <div className="mt-2 grid gap-1 border-t border-border pt-2 text-[11.5px] text-muted-foreground" data-testid="room-key">
      <div className="flex items-center gap-2"><span className="inline-flex w-4 justify-center" aria-hidden><span className="h-1.5 w-1.5 rounded-full bg-primary" /></span>In the room now</div>
      <div className="flex items-center gap-2"><AutoDraftMark />On Auto-Pick</div>
    </div>
  );
}
