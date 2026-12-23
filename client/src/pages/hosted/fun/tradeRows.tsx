/**
 * The pieces of a trade-screen player row, shared by the "My trade
 * block" picker and the trade table: the money and rank formats, the season-line cells
 * from the /trade-block/mine and /trade-roster rows, and the square check.
 */
import { fmtIp } from "./numbers";

export const money = (v: number | null | undefined) => (v == null ? "-" : v < 0 ? `−$${Math.abs(v).toFixed(1)}` : `$${v.toFixed(1)}`);
export const rankText = (r: number | null | undefined) => (r == null ? "-" : `#${r}`);
export const HIT_COLS = ["R", "HR", "RBI", "SB", "AVG", "OBP"];
export const PIT_COLS = ["IP", "W", "K", "SV", "ERA", "WHIP"];
export const MINORS_COLS = ["Age", "ETA"];

/** A roster row's slot as the team page prints it. */
export const slotText = (slot: string | null | undefined) => (slot === "minors" ? "MiLB" : slot === "bench" ? "BN" : String(slot ?? "").toUpperCase());

export function lineCells(p: any): string[] {
  const l = p.line;
  if (p.minors && !l) return [p.age != null ? String(p.age) : "-", p.eta ? String(p.eta) : "-"];
  if (!l) return (p.pitcher ? PIT_COLS : HIT_COLS).map(() => "-");
  const avg = (v: number | null) => (v == null ? "-" : v.toFixed(3).replace(/^0/, ""));
  const two = (v: number | null) => (v == null ? "-" : v.toFixed(2));
  return p.pitcher ? [fmtIp(l.IP), String(l.W ?? 0), String(l.K ?? 0), String(l.SV ?? 0), two(l.ERA), two(l.WHIP)] : [String(l.R ?? 0), String(l.HR ?? 0), String(l.RBI ?? 0), String(l.SB ?? 0), avg(l.AVG), avg(l.OBP)];
}

export function CheckBox({ on }: { on: boolean }) {
  return <span aria-hidden className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border-[1.5px] ${on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40 bg-background"}`}>{on && <svg viewBox="0 0 12 12" className="h-3 w-3"><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>}</span>;
}
