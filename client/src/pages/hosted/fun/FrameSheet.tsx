/**
 * A desktop sheet in the Navy Bar frame: the league
 * card's navy head with its "i", the sheet's date or link and the close button, then rows edge to edge and a foot that
 * stays in view while the rows scroll. The window itself (focus, Escape, Back, the ad's room) is Sheet's.
 */
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { FOCUS } from "./AppShell";
import { CardHead } from "./DesktopShell";
import { LeagueFrameProvider } from "./leagueFrame";
import { Sheet } from "./Sheet";

export function FrameSheet({ title, info, right, tabs, foot, wide = "lg", onClose, children }: {
  title: string; info?: ReactNode; right?: ReactNode; /** Under the head, above the scrolling rows. */ tabs?: ReactNode; foot?: ReactNode;
  /** "md" (480px, a list of names), "lg" (576px), "xl": two columns (the Invite and Welcome sheets), which scroll as a whole. */ wide?: "md" | "lg" | "xl"; onClose: () => void; children: ReactNode;
}) {
  return (
    <LeagueFrameProvider value="navy">
      <Sheet title={title} onClose={onClose} wide={wide === "md" ? false : wide} head={
        <CardHead title={title} info={info} right={<>
          {right}
          <button type="button" data-sheet-close onClick={onClose} aria-label="Close" className={`flex h-8 w-8 items-center justify-center rounded-md text-white ${FOCUS}`}><X className="h-[18px] w-[18px]" strokeWidth={2.5} aria-hidden /></button>
        </>} />
      }>
        <div className="-mx-5 -mb-5 -mt-5 text-[13px]">
          {tabs}
          {wide === "xl" ? children : <div className="max-h-[min(640px,62dvh)] overflow-y-auto">{children}</div>}
          {foot && <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border px-5 py-2.5 text-[12px] text-muted-foreground">{foot}</div>}
        </div>
      </Sheet>
    </LeagueFrameProvider>
  );
}

/** A framed sheet's row: 9px over and under, a hairline between rows. */
export const SHEET_ROW = "flex items-center gap-2.5 border-b border-border/70 px-5 py-[9px] last:border-b-0";
