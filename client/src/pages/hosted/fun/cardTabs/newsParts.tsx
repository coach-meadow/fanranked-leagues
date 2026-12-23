/**
 * Pieces the player card's News, Moves and Notes tabs share: the tab's section heading
 * and the feed's read. The draft room opens this card during a live draft, so each tab body sits in the card tabs' one
 * boundary (statTabParts.tsx StatTabBoundary): a tab that throws reads one quiet line and the card stays up.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { playerKeys } from "@/hooks/queries/players.keys";
import type { PlayerFeed } from "@shared/news/playerFeed";

/** A tab's section heading: the title in the card's display face, a note on the right. */
export function CardTabSection({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="m-0 font-display text-[21px] font-normal leading-none tracking-[0.4px]">{title}</h3>
        {note && <span className="text-right text-[11.5px] text-muted-foreground">{note}</span>}
      </div>
      {children}
    </div>
  );
}

/** Everything we hold on him (GET /api/players/:id/news-feed), read only once the News or Notes tab opens. */
export function usePlayerNewsFeed(playerId: string) {
  return useQuery<PlayerFeed>({ queryKey: playerKeys.newsFeed(playerId), staleTime: 5 * 60_000, enabled: !!playerId });
}
