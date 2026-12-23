/**
 * The hosted phone's contract panels' wording (spec block `contracts`): which dates the card shows first, the head's
 * "Decision Window Ends Nov 23", which teams Who Still Owes shows first, and the Tag button's label. Formatting only:
 * the phases, the dates, the counts and the choices come from GET L/contracts/offseason
 * (server/hosted/contractOffseason.ts).
 */
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { fmtMoney } from "../../../fun/numbers";

/** The dates the card shows before All N Dates: the ones still ahead or open now, in the calendar's order. */
export function phaseRows<T extends { state: string }>(phases: readonly T[]): T[] {
  const ahead = phases.filter((p) => p.state !== "past");
  return ahead.length ? ahead : [...phases];
}

/** The head's note: the phase open now and the day it closes ("Decision Window Ends Nov 23"), or null. */
export function endsLine(calendar: { current?: string | null; phases?: { key: string; label: string; to?: string | null }[] } | null | undefined): string | null {
  const now = calendar?.phases?.find((p) => p.key === calendar.current);
  if (!now) return null;
  return now.to ? `${now.label} Ends ${fmtIsoMonthDay(now.to)}` : now.label;
}

/** The first `n` teams that still owe, with the viewer's team kept in view (in the last place shown when it ranks lower). */
export function firstWithMine<T extends { teamId?: string | null }>(owed: readonly T[], mine: string | null, n: number): T[] {
  const first = owed.slice(0, n);
  if (!mine || first.some((o) => o.teamId === mine)) return first;
  const me = owed.find((o) => o.teamId === mine);
  return me ? [...first.slice(0, Math.max(0, n - 1)), me] : first;
}

/** The Tag button: "Tag $26" at the tag's salary, "Tag Used" once the team has used its tag (the read's reason says so),
 *  else "Tag". */
export function tagLabel(tag: { allowed: boolean; salary?: number | null; why?: string | null }, unit: string): string {
  if (tag.allowed) return tag.salary != null ? `Tag ${fmtMoney(tag.salary, unit)}` : "Tag";
  return /used its tag/i.test(tag.why ?? "") ? "Tag Used" : "Tag";
}

/** A kept-model row's line under the name: "Next Season $66" (or the read's own words when next season is not a price:
 *  "Contract ends"), then "Cut Costs $30 dead money" or "Cut Is Free". */
export function keptDetail(r: { next: string; cut: string; cutFree: boolean }): { next: string; cut: string; free: boolean } {
  return { next: /^\$/.test(r.next) ? `Next Season ${r.next}` : r.next, cut: r.cutFree ? "Cut Is Free" : `Cut Costs ${r.cut}`, free: r.cutFree };
}

/** The phone's shorter words for a sentence the read sends (the spec's wording); anything else passes through as sent. */
const PHONE_WORDS: [RegExp, string][] = [[/^Your team has used its tag for (\d{4})\.$/, "Your tag for $1 is used."]];
export function phoneWords(line: string | null): string | null {
  if (!line) return line;
  for (const [from, to] of PHONE_WORDS) if (from.test(line)) return line.replace(from, to);
  return line;
}

/** The one line under Deals That Ran Out (the spec's): what to do, the day the window closes (`window.closesOn`), and the
 *  tag's sentence when every row shares it ("Your team has used its tag for 2027."). Outside an open window, the
 *  window's own line. */
export function dealsLine(o: { kept: boolean; window: { open?: boolean; closesOn?: string | null; line?: string | null } | null | undefined; sharedTag: string | null }): string {
  const w = o.window;
  const tag = phoneWords(o.sharedTag);
  if (!w?.open || !w.closesOn) return [w?.line, tag].filter(Boolean).join(" ");
  const what = o.kept ? "Tag one for a year, re-sign him or let him go to the Free-Agent Auction." : "Tag one for a year or let him go to the Free-Agent Auction.";
  const close = o.kept ? `Anyone with no decision by ${fmtIsoMonthDay(w.closesOn)} is let go.` : `Anyone not tagged by ${fmtIsoMonthDay(w.closesOn)} is let go.`;
  return [what, close, tag].filter(Boolean).join(" ");
}

/** Who Still Owes' head: "8 Teams, 145 Decisions" from the read's two figures (null when nobody owes). */
export function owedHead(teams: number | null | undefined, decisions: number | null | undefined): string | null {
  if (!teams) return null;
  const d = decisions ?? 0;
  return `${teams} ${teams === 1 ? "Team" : "Teams"}, ${d} ${d === 1 ? "Decision" : "Decisions"}`;
}
