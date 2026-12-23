/** One and Done's moves on a player's card: pick him, or name him the alternate, in the slot he fills (both for a
 *  two-way player). A player with no positions reads as a hitter. */
import { SmallButton } from "./AppShell";

const PITCHER_POS = new Set(["SP", "RP", "P"]);

/** The slots his positions fill. */
export function pickSides(positions: readonly unknown[] | null | undefined): { hitter: boolean; pitcher: boolean } {
  const pos = (positions ?? []).map((x) => String(x).toUpperCase());
  return { pitcher: pos.some((x) => PITCHER_POS.has(x)), hitter: pos.length === 0 || pos.some((x) => !PITCHER_POS.has(x)) };
}

export function PickHimButtons({ p, onPick }: { p: { positions?: string[] | null }; onPick: (slot: "H" | "P", alternate: boolean) => void }) {
  const { hitter, pitcher } = pickSides(p.positions);
  return (
    <>
      {hitter && <SmallButton onClick={() => onPick("H", false)}>Pick as Hitter</SmallButton>}
      {pitcher && <SmallButton onClick={() => onPick("P", false)}>Pick as Pitcher</SmallButton>}
      {hitter && <SmallButton variant="outline" onClick={() => onPick("H", true)}>Alternate Hitter</SmallButton>}
      {pitcher && <SmallButton variant="outline" onClick={() => onPick("P", true)}>Alternate Pitcher</SmallButton>}
    </>
  );
}
