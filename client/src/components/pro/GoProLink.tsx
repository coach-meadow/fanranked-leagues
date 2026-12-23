import { forwardRef, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { trackGoProClick } from "@/lib/analytics";

export interface GoProLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  /** Where the link sits, e.g. "streamers_drivers" or "league_rail". */
  placement: string;
  /** Its format ("link", "button", "lock"); defaults to "link". */
  variant?: string;
  /** The Go Pro page it opens; defaults to /supporter. */
  href?: string;
  children?: ReactNode;
}

/**
 * A link to a Go Pro page that counts as a Go Pro click: it fires `go_pro_click`
 * with its placement, then
 * opens the page inside the app (no full reload, so the click is never lost to
 * the page change). Use it for every link that sends a visitor to Pro; buttons
 * that open Stripe use useGoProCheckout (ads/GoProCta.tsx), which tracks the
 * click itself. Works under a Radix `asChild` (forwards the ref and the
 * parent's onClick).
 */
export const GoProLink = forwardRef<HTMLAnchorElement, GoProLinkProps>(function GoProLink(
  { placement, variant = "link", href = "/supporter", onClick, ...rest },
  ref,
) {
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    trackGoProClick(placement, variant);
    onClick?.(e);
  };
  return <Link ref={ref} href={href} onClick={handleClick} data-promo={`go_pro:${placement}`} {...rest} />;
});
