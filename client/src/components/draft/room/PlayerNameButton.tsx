/**
 * A player's name in the live room that opens his card (room/RoomPlayerCard.tsx) instead of linking out to his page
 * (draft room overhaul roadmap #13): the name exactly as the row prints it (its color and weight come from the row; one
 * line, or two with `wrap` in a narrow rail), underlined on hover, with a focus ring. On a phone the hit area grows to 44px tall past the text, so the
 * row keeps its height while the name stays a full tap target; the site-wide 44px minimum is turned off for it
 * (data-no-touch-target) because the hit area already gives it.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const NAME_BTN = [
  "relative whitespace-nowrap text-left hover:underline",
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
  "max-md:after:absolute max-md:after:inset-x-0 max-md:after:top-1/2 max-md:after:h-11 max-md:after:-translate-y-1/2 max-md:after:content-['']",
].join(" ");

const NAME_WRAPS = NAME_BTN.replace("whitespace-nowrap ", "");

export function PlayerNameButton({ name, onOpen, className, testId, wrap = false }: { name: ReactNode; onOpen: () => void; className?: string; testId?: string; wrap?: boolean }) {
  return (
    <button type="button" aria-haspopup="dialog" data-no-touch-target="" className={cn(wrap ? NAME_WRAPS : NAME_BTN, className)} data-testid={testId}
      // The row's own click (select or highlight) is the row's; the name only opens the card.
      onClick={(e) => { e.stopPropagation(); onOpen(); }}>
      {name}
    </button>
  );
}
