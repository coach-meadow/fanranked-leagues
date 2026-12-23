/**
 * The phone page around the hosted screens outside a league (slice H6; spec blocks wizard, join and hub): the spec's
 * hosted title bar (.hb-bar: Only an
 * admin with the hosted phone switch on, below 768px, gets here (useHostedPhoneLook); everyone else sees today's page.
 */
import "./outsideStyles";
import type { CSSProperties, ReactNode, Ref } from "react";
import { Link } from "wouter";
import { PhoneRoot } from "@/components/leagues/phone/kit/PhoneKit";

/** The spec's icons for these screens (tools/glib.mjs P), drawn at the kit's .ic sizes. */
const PATHS = {
  back: <path d="m15 5-7 7 7 7" />,
  chev: <path d="m9 6 6 6-6 6" />,
  search: <><circle cx="11" cy="11" r="6" /><path d="m20 20-4-4" /></>,
  more: <><circle cx="6" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="18" cy="12" r="1.6" /></>,
} as const;

export function OutIcon({ name, small = false }: { name: keyof typeof PATHS; small?: boolean }) {
  return <svg className={small ? "ic s" : "ic"} viewBox="0 0 24 24" aria-hidden="true">{PATHS[name]}</svg>;
}

/** The chevron at the end of a list row (.lrow .chv). */
export const Chevron = () => <span className="chv" style={{ color: "var(--tx3)" }}><OutIcon name="chev" small /></span>;

export type OutBack = { href: string; label?: string } | { onClick: () => void; label?: string } | null;

export function OutsidePhone({ title, sub, back, right, rightRef, tabs, children, testId, headOnly = false }: {
  title: string;
  /** The line under the title (the wizard's step, the door page's "Six Ways In"). */
  sub?: ReactNode;
  back: OutBack;
  /** The bar's right icon; none draws an empty 44px box, as the spec does. */
  right?: ReactNode;
  /** A slot in the bar's right box a screen portals its own button into (the wizard's menu). */
  rightRef?: Ref<HTMLDivElement>;
  /** The hub's tabs, pinned under the bar. */
  tabs?: ReactNode;
  children?: ReactNode;
  testId?: string;
  /** The bar (and tabs) alone, pinned to the top, for a page whose content is not redrawn (My Leagues): the content
   *  follows outside the phone scope, so the kit's resets never reach today's components. */
  headOnly?: boolean;
}) {
  const backLabel = back?.label ?? "Back";
  return (
    // The hosted phone's scope (.smp and .hsp, as H0's HostedRoot draws it) with these pages' own (.hpo). Drawn here
    // rather than through HostedRoot, whose module also carries the league screens' player card these pages never open.
    <PhoneRoot className={headOnly ? "hsp hpo hpo-head" : "hsp hpo"} testId={testId}>
      <header className="hb-bar">
        {back == null ? <span className="ib" aria-hidden="true" />
          : "href" in back ? <Link href={back.href} className="ib" aria-label={backLabel}><OutIcon name="back" /></Link>
          : <button type="button" className="ib" aria-label={backLabel} onClick={back.onClick}><OutIcon name="back" /></button>}
        <div className="t"><b>{title}</b><span>{sub}</span></div>
        {right ?? <div className="hb-r" ref={rightRef} />}
      </header>
      {tabs}
      {headOnly ? null : <div className="hpo-body">{children}</div>}
    </PhoneRoot>
  );
}

/** A section head (.sh): the title in Bebas, a quiet line at the right. */
export function Sh({ title, meta, level = 3 }: { title: ReactNode; meta?: ReactNode; level?: 2 | 3 }) {
  return <div className="sh"><span className={`h${level}`}>{title}</span><span className="m2">{meta}</span></div>;
}

/** A white card in the stack's 10px sides (.stack > .card). */
export function OutCard({ children, style, testId }: { children: ReactNode; style?: CSSProperties; testId?: string }) {
  return <div className="stack" style={style}><div className="card" data-testid={testId}>{children}</div></div>;
}
