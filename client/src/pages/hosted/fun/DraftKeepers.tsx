/**
 * The draft room's keeper read and panel. A snake
 * startup draft in a pick league: why a keeper moved ("Jackson Chourio moved up to 3.01") and Your Keepers on the Board
 * (Seat, Round Value, Proj $, Surplus), over the Draft Board; the board's cells say "Kept · Moved Up" from the
 * same read. An auction: each team's budget after keepers and each available player's inflated price beside his Next
 * Season $ (FunDraftRoom draws those). Every number and word comes from GET /api/hosted/drafts/:id/keepers
 * (shared/hosted/keeperOutlook.ts); this file lays it out. No ads in the draft room (AGENTS.md).
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuctionRoomKeepers, DraftKeeperSeats, DraftKeepersPayload } from "@shared/hosted/keeperBoards";
import { toneBold } from "./keeperTone";

/**
 * The room's keeper read. `version` is what changes it (the keepers seated at the start, a lot won, a pick traded), so
 * the read follows the room without a timer; the server ignores it.
 */
export function useDraftKeepers(draftId: string, enabled: boolean, version: string) {
  const q = useQuery<DraftKeepersPayload>({
    queryKey: [`/api/hosted/drafts/${draftId}/keepers?v=${encodeURIComponent(version)}`],
    enabled, staleTime: 5 * 60_000, placeholderData: (prev) => prev,
  });
  const d = q.data && q.data.available ? q.data : null;
  const snake = d && d.kind === "snake" ? d : null;
  const auction: AuctionRoomKeepers | null = d && d.kind === "auction" ? d.auction : null;
  const moves = useMemo(() => (snake && snake.moved.length ? { picks: new Set(snake.moved), label: snake.movedLabel } : null), [snake]);
  return { seats: snake?.seats ?? null, moves, auction };
}

/** Why each moved keeper moved, then Your Keepers on the Board. `phone` lays each keeper's numbers under his name. */
export function DraftKeepersPanel({ seats, phone }: { seats: DraftKeeperSeats | null; phone: boolean }) {
  if (!seats || !seats.rows.length) return null;
  const h = seats.heads;
  const th = "whitespace-nowrap px-2.5 py-2 text-right font-semibold";
  const table = phone ? (
    <div>
      {seats.rows.map((r, i) => (
        <div key={r.playerId} className={`px-3 py-2 ${i ? "border-t border-border/60" : ""}`}>
          <div className="flex items-baseline justify-between gap-2"><span className="whitespace-nowrap text-[14px] font-bold">{r.name}</span><span className="text-[12px] tabular-nums text-muted-foreground">{h.seat} {r.seat}</span></div>
          <div className="mt-1 grid grid-cols-3 gap-2 text-[12.5px] tabular-nums">
            <span><span className="block text-[11px] text-muted-foreground">{h.roundValue}</span>{r.roundValue}</span>
            <span><span className="block text-[11px] text-muted-foreground">{h.value}</span>{r.value}</span>
            <span className={toneBold(r.tone)}><span className="block text-[11px] font-normal text-muted-foreground">{h.surplus}</span>{r.surplus}</span>
          </div>
        </div>
      ))}
    </div>
  ) : (
    // A tablet's room can be narrower than the five columns: the table scrolls inside its box.
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px] tabular-nums">
        <thead><tr className="bg-secondary text-[11.5px] text-secondary-foreground"><th className={`${th} text-left`}>{h.player}</th><th className={th}>{h.seat}</th><th className={th}>{h.roundValue}</th><th className={th}>{h.value}</th><th className={th}>{h.surplus}</th></tr></thead>
        <tbody>
          {seats.rows.map((r) => (
            <tr key={r.playerId} className="border-t border-border/60">
              <td className="whitespace-nowrap px-2.5 py-2 text-left">{r.name}</td>
              <td className="whitespace-nowrap px-2.5 py-2 text-right">{r.seat}</td>
              <td className="whitespace-nowrap px-2.5 py-2 text-right">{r.roundValue}</td>
              <td className="whitespace-nowrap px-2.5 py-2 text-right">{r.value}</td>
              <td className={`whitespace-nowrap px-2.5 py-2 text-right ${toneBold(r.tone)}`}>{r.surplus}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <section aria-label={seats.title} className={`grid gap-3 ${phone ? "mb-3" : seats.moves.length ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]" : ""}`} data-testid="draft-keepers">
      {seats.moves.length > 0 && (
        <div className="grid content-start gap-3">
          {seats.moves.map((m) => (
            <div key={m.playerId} className="rounded-[10px] border-2 border-[#498A28] bg-card px-4 py-3 dark:border-primary" data-testid="draft-keeper-move">
              <div className="text-[13px] font-bold text-[color:var(--brand-deep)] dark:text-primary">{m.title}</div>
              <p className="mt-1.5 text-[13px] leading-normal text-muted-foreground">{m.body}</p>
            </div>
          ))}
        </div>
      )}
      <div className="overflow-hidden rounded-[10px] border border-border bg-card">
        <div className="px-3 pb-2 pt-2.5 font-display text-[20px] leading-none text-secondary">{seats.title}</div>
        {table}
        <div className="px-3 pb-3 pt-2 text-[12px] text-muted-foreground">{seats.note}</div>
      </div>
    </section>
  );
}
