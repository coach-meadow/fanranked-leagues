/** Small parts the League tab's own screens share. */
import { FOCUS } from "../AppShell";

/** The way back, in the screen's navy head. */
export function ScreenBack({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className={`inline-flex h-[30px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] border border-[#50648A] px-3 text-[12px] font-semibold text-white hover:bg-white/10 ${FOCUS}`}><span aria-hidden>‹</span> Back to League</button>;
}

/** One of the large figures at the top of a rail card, side by side with a rule between them. */
export const Big = ({ n, label }: { n: string; label: string }) => (
  <div className="flex-1 py-2.5 last:pl-5 [&:not(:last-child)]:border-r [&:not(:last-child)]:border-border">
    <div className="font-display text-[34px] leading-none text-secondary dark:text-foreground">{n}</div>
    <div className="mt-1 text-[12px] text-muted-foreground">{label}</div>
  </div>
);
