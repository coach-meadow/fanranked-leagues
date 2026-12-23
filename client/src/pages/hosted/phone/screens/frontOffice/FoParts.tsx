/**
 * The parts slice H5's screens share (spec blocks fo-dynasty, fo-keeper, fo-books, cap, auction, arbitration), drawn in
 * the spec's own markup (tools/s5.mjs): the team row with its to-scale bar, the small menu button, the
 * full-width All N button, the season stepper, the gray status row and the picker that names a team. Everything sits
 * inside <HostedRoot>.
 */
import type { ReactNode } from "react";
import { HostedIcon } from "../../icons";
import { clsx as cx } from "clsx";
import { HostedRoot, QuietLine } from "../../primitives/HostedKit";

/**
 * One team per row (the spec's trow): the name over a line of figures, a to-scale bar and the big Bebas figure; `rank`
 * adds the place on the left (League Books). A row that does something is a button; the viewer's own is tinted.
 * `width` is the bar's fill ("42.5%", H3's barWidth); `mark` the amber line across it (the league average), the same way. `on` marks
 * the team whose players show below the list (pressed, with a green edge).
 */
export function TeamBarRow({ name, sub, width, mark, big, rank, me, on, bar = 92, onClick, testId }: { name: ReactNode; sub?: ReactNode; width: string | null; mark?: string | null; big: ReactNode; rank?: ReactNode; me?: boolean; on?: boolean; bar?: number; onClick?: () => void; testId?: string }) {
  const cols = `${rank != null ? "28px " : ""}minmax(0,1fr) ${width != null ? `${bar}px ` : ""}auto`;
  const body = (<>
    {rank != null && <span className="trk">{rank}</span>}
    <span className="tn"><b>{name}</b>{sub != null && <span>{sub}</span>}</span>
    {width != null && <span className="bar2"><i style={{ width }} />{mark != null && <u style={{ left: mark }} />}</span>}
    <span className="tbig">{big}</span>
  </>);
  if (!onClick) return <div className={cx("trow", me && "me")} style={{ gridTemplateColumns: cols }} data-testid={testId}>{body}</div>;
  return <button type="button" className={cx("trow", me && "me", on && "hp5-on")} aria-pressed={on ?? undefined} style={{ gridTemplateColumns: cols, width: "100%", textAlign: "left" }} onClick={onClick} data-testid={testId}>{body}</button>;
}

/** The small menu button at a control row's right (the spec's fbtn: "Room ▾", "Rank By: Consensus ▾"). */
export function MenuButton({ children, onClick, testId }: { children: ReactNode; onClick: () => void; testId?: string }) {
  return <button type="button" className="fbtn" style={{ height: 36 }} aria-haspopup="dialog" onClick={onClick} data-testid={testId}>{children} <HostedIcon name="down" size="xs" /></button>;
}

/** "All 10 Teams" under a short list (the spec's full-width outline button); "Show Fewer" once it is open. */
export function AllButton({ n, word, open, onClick }: { n: number; word: string; open: boolean; onClick: () => void }) {
  return <div className="pad" style={{ marginTop: 8 }}><button type="button" className="btn out full" aria-expanded={open} onClick={onClick}>{open ? "Show Fewer" : `All ${n} ${word}`}</button></div>;
}

/** The season stepper (the spec's dayrow: "‹ 2026 Cap · $260 ›"). */
export function Stepper({ label, onPrev, onNext, prevLabel = "Previous", nextLabel = "Next" }: { label: ReactNode; onPrev: () => void; onNext: () => void; prevLabel?: string; nextLabel?: string }) {
  return (
    <div className="dayrow" style={{ gridTemplateColumns: "44px minmax(0,1fr) 44px" }}>
      <button type="button" className="ib" aria-label={prevLabel} onClick={onPrev}>‹</button>
      <span className="d" aria-live="polite">{label}</span>
      <button type="button" className="ib" aria-label={nextLabel} onClick={onNext}>›</button>
    </div>
  );
}

/** The gray status row over a screen (the spec's alertrow on --bg2). */
export function StatusRow({ children }: { children: ReactNode }) {
  return <div className="alertrow" style={{ background: "var(--bg2)" }}><span>{children}</span><span /></div>;
}

/**
 * A team picker drawn as the spec's menu field (sel): the team's name over a second line, the down arrow at the end. The
 * phone's own list opens under a transparent select laid over it, so it reads as one menu and works with any screen
 * reader.
 */
export function TeamPicker({ label, sub, value, options, onPick, ariaLabel }: { label: ReactNode; sub?: ReactNode; value: string; options: readonly { value: string; label: string }[]; onPick: (v: string) => void; ariaLabel: string }) {
  return (
    <div className="pad hp5-pick" style={{ marginTop: 10 }}>
      <span className="sel" style={{ minHeight: 44 }} aria-hidden="true">
        <span style={{ minWidth: 0 }}><span style={{ display: "block" }}>{label}</span>{sub != null && <span className="xs" style={{ fontWeight: 400 }}>{sub}</span>}</span>
        <span className="end"><HostedIcon name="down" size="s" /></span>
      </span>
      <select aria-label={ariaLabel} value={value} onChange={(e) => onPick(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

/** The Front Office before its page is in: loading, or that it did not load with Try Again. */
export function FoWaiting({ loading, onRetry }: { loading: boolean; onRetry: () => void }) {
  return (
    <HostedRoot>
      {loading ? <QuietLine>Loading the Front Office.</QuietLine>
        : <QuietLine>The Front Office did not load. <button type="button" className="td link" onClick={onRetry}>Try Again</button></QuietLine>}
    </HostedRoot>
  );
}
