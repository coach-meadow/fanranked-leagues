/**
 * The league player card for the draft room.
 * The room renders <DraftPlayerCard> when a row is tapped: the same profile (a wide dialog on desktop, full
 * screen on the phone) in draft mode, with Queue and Draft wired to the room's own handlers. The profile
 * code loads on the first open; call preloadDraftPlayerCard() on hover or idle to warm it.
 */
import { lazy, Suspense } from "react";
import type { CardPlayer } from "./PlayerCard";
import type { DraftCardMode } from "./PlayerProfile";

export type { DraftCardMode, CardPlayer };
export const preloadDraftPlayerCard = () => import("./PlayerProfile");
const PlayerProfile = lazy(() => preloadDraftPlayerCard().then((m) => ({ default: m.PlayerProfile })));

export function DraftPlayerCard({ leagueId, myFranchiseId, playerId, name, queued, canDraft, busy, onQueue, onDraft, onClose }: {
  /** The league's UUID or number, whichever the room's league requests use. */
  leagueId: string;
  myFranchiseId: string | null;
  playerId: string;
  name?: string;
  queued: boolean;
  /** True only while the viewer is on the clock. */
  canDraft: boolean;
  busy?: boolean;
  onQueue: (p: CardPlayer, on: boolean) => void;
  onDraft?: (p: CardPlayer) => void;
  onClose: () => void;
}) {
  return (
    <Suspense fallback={null}>
      <PlayerProfile leagueId={leagueId} myFranchiseId={myFranchiseId} playerId={playerId} name={name} onClose={onClose}
        draft={{ queued, canDraft, busy, onQueue, onDraft }} />
    </Suspense>
  );
}
