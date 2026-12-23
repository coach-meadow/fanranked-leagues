import type { CSSProperties, ReactNode } from "react";
import { Header, Footer } from "@/lib/siteFrame";
import { LeagueViewAsBanner } from "./ViewAsBanner";

/**The card gray with a light navy wash, 2% at the top to 5% at the bottom, fixed
 *  to the viewport.
 */
const PAGE_WASH: CSSProperties = { backgroundImage: "linear-gradient(180deg, hsl(var(--secondary) / 0.02) 0%, hsl(var(--secondary) / 0.05) 100%)", backgroundAttachment: "fixed" };

/** The page around a hosted-league screen: the phone column, or the desktop page with the site header and wash, as one element tree, so a screen inside keeps its state when a phone turns or a window crosses 768px. Shell (phone) and DeskPage are this frame. */
export function PageFrame({ phone, siteHeader = false, footer = true, children }: { phone: boolean; /** Phone: the site header on top (desktop always has it). */ siteHeader?: boolean; footer?: boolean; children: ReactNode }) {
  return (
    <div className={phone ? "mx-auto flex min-h-[100dvh] w-full max-w-md flex-col bg-background text-[13px]" : "flex min-h-screen flex-col bg-card text-[13px]"} style={phone ? undefined : PAGE_WASH}>
      <LeagueViewAsBanner />{!phone || siteHeader ? <Header /> : null}{children}{footer && <Footer />}
    </div>
  );
}
