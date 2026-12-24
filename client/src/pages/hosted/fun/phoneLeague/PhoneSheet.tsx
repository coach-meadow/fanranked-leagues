/**
 * The phone League tab's frame: a navy rule over a flush head, no
 * card, the same side padding for every module. Inside it the League tab's modules draw their Open Sheet versions.
 */
import type { ReactNode } from "react";
import { LeagueFrameProvider } from "../leagueFrame";

export function PhoneSheet({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <LeagueFrameProvider value="open"><div className={`px-4 ${className}`}>{children}</div></LeagueFrameProvider>;
}
