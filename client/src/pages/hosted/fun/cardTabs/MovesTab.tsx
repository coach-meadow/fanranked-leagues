/**
 * The player card's Moves tab: his moves in this league in every season it holds,
 * the same rows as always (client/src/components/player/PlayerMoves.tsx over shared/hosted/playerMoves.ts). With none,
 * the server's dashed box says so and when he can first move (the league's next draft, or a team adding him).
 */
import { useQuery } from "@tanstack/react-query";
import { PlayerMovesPanel } from "@/components/player/PlayerMoves";
import type { PlayerMovesResponse } from "@shared/hosted/playerMoves";
import { CardTabSection } from "./newsParts";
import { StatTabBoundary } from "./statTabParts";

function MovesBody({ url }: { url: string }) {
  const held = useQuery<PlayerMovesResponse>({ queryKey: [url], staleTime: 5 * 60_000 }).data?.heldText;
  return <CardTabSection title="His Moves in This League" note={held ?? "Every season the league holds"}><PlayerMovesPanel url={url} /></CardTabSection>;
}

/** `url`: the league's GET .../player/:playerId/moves. Inside its own error boundary so a crash never closes the card. */
export function MovesTab({ url }: { url: string }) {
  return <StatTabBoundary><MovesBody url={url} /></StatTabBoundary>;
}
