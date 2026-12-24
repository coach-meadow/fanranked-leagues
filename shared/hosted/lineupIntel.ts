/**
 * Lineup intelligence (dynasty build plan 6.6). Pure: given a team's players
 * with today's facts (slot, IL, game, promoted), the problems a manager
 * should fix before lock and the swap that fixes each one.
 */
import { assignSlots, slotEligible, isReserveSlot, isNonScoringSlot, type CustomSlot, type RosterSlots, type SlotKey } from "./rosterSlots";
import { etDate, etWeekday } from "./etTime";

export interface LineupPlayer { playerId: string; name: string; positions: string[]; slot: string | null; onIl: boolean; hasGame: boolean; promoted: boolean; prospect?: boolean }
export type IssueKind = "il_active" | "idle_starter" | "empty_slot" | "promoted" | "min_active";
export interface LineupIssue { kind: IssueKind; playerId?: string; name?: string; slot?: string; swap?: { out: string; outName: string; in: string; inName: string }; line: string }


/**
 * Problems in today's lineup, most urgent first. `minActive` is the league's starters-per-slot floor: a slot seated below it
 * is a rule break (min_active), and an open slot with a floor says so.
 */
export function lineupIssues(players: LineupPlayer[], slots: RosterSlots, minActive: Record<string, number> = {}, custom: readonly CustomSlot[] = []): LineupIssue[] {
  // Parked players (IR, NA, TAXI, minors) sit outside the lineup.
  const active = players.filter((p) => !isReserveSlot(p.slot));
  const seat = assignSlots(active.map((p) => ({ id: p.playerId, positions: p.positions, parked: p.slot, onIl: p.onIl, prospect: p.prospect })), slots, custom).slotOf;
  const seated = new Set(Object.keys(seat).filter((id) => seat[id] !== "BN"));
  const bench = active.filter((p) => !seated.has(p.playerId));
  const issues: LineupIssue[] = [];
  const usedBench = new Set<string>();
  const benchFor = (slot: SlotKey) => bench.find((b) => !usedBench.has(b.playerId) && b.hasGame && !b.onIl && slotEligible({ positions: b.positions }, slot, custom));
  for (const p of active) {
    const slot = seat[p.playerId];
    if (!slot || slot === "BN") continue;
    if (p.onIl) {
      const sub = benchFor(slot as SlotKey);
      if (sub) usedBench.add(sub.playerId);
      issues.push({ kind: "il_active", playerId: p.playerId, name: p.name, slot, swap: sub ? { out: p.playerId, outName: p.name, in: sub.playerId, inName: sub.name } : undefined, line: `${p.name} is on the IL in your ${slot} spot${sub ? `; ${sub.name} plays today` : ""}.` });
    } else if (!p.hasGame) {
      const sub = benchFor(slot as SlotKey);
      if (!sub) continue;
      usedBench.add(sub.playerId);
      issues.push({ kind: "idle_starter", playerId: p.playerId, name: p.name, slot, swap: { out: p.playerId, outName: p.name, in: sub.playerId, inName: sub.name }, line: `${p.name} (${slot}) has no game; ${sub.name} does.` });
    }
  }
  const shape = [...(Object.entries(slots) as [SlotKey, number][]), ...custom.map((c) => [c.key, c.count] as [SlotKey, number])];
  for (const [slot, want] of shape) {
    if (!want || isNonScoringSlot(slot)) continue;
    const have = Object.values(seat).filter((s) => s === slot).length;
    const floor = Number(minActive[slot] ?? 0);
    if (have < want) {
      const sub = benchFor(slot);
      const need = floor > 0 ? ` The league requires ${floor} ${slot} starter${floor === 1 ? "" : "s"}.` : "";
      issues.push({ kind: "empty_slot", slot, swap: sub ? { out: "", outName: "", in: sub.playerId, inName: sub.name } : undefined, line: `${want - have} open ${slot} spot${want - have === 1 ? "" : "s"}${sub ? `; ${sub.name} could fill one` : ""}.${need}` });
    }
    if (floor > 0 && have < floor) issues.push({ kind: "min_active", slot, line: `${slot} needs ${floor} starter${floor === 1 ? "" : "s"}; you have ${have}.` });
  }
  for (const p of players) if (isReserveSlot(p.slot) && p.promoted) issues.push({ kind: "promoted", playerId: p.playerId, name: p.name, slot: p.slot ?? undefined, line: `${p.name} is up with the big club; he is still parked in ${p.slot === "minors" || p.slot === "MiLB" ? "your minors slot" : "reserve"}.` });
  const order: Record<IssueKind, number> = { il_active: 0, min_active: 1, promoted: 2, idle_starter: 3, empty_slot: 4 };
  return issues.sort((a, b) => order[a.kind] - order[b.kind]);
}

/** The one press that fixes an issue: seat `playerId` at `slot` ("auto" finds him a spot), with `displace` going to the bench. */
export interface LineupFix { label: string; playerId: string; slot: string; displace: string | null }
/** An issue as Lineup Check's row prints it: the player or the spot, why in a few words, and its fix. */
export interface LineupIssueRow { player: { id: string; name: string } | null; title: string; why: string; fix: LineupFix | null }

export function lineupIssueRow(i: LineupIssue): LineupIssueRow {
  const player = i.playerId ? { id: i.playerId, name: i.name ?? "Player" } : null;
  const seat = (label: string): LineupFix | null => (i.swap && i.slot ? { label, playerId: i.swap.in, slot: i.slot, displace: i.swap.out || null } : null);
  switch (i.kind) {
    case "promoted": return { player, title: i.name ?? "Player", why: `Up with the big club, still in a ${i.slot === "minors" || i.slot === "MiLB" ? "minors" : "reserve"} spot`, fix: i.playerId ? { label: "Activate", playerId: i.playerId, slot: "auto", displace: null } : null };
    case "il_active": return { player, title: i.name ?? "Player", why: `On the IL in your ${i.slot} spot${i.swap ? `. ${i.swap.inName} plays today` : ""}`, fix: seat("Swap") };
    case "idle_starter": return { player, title: i.name ?? "Player", why: `No game at ${i.slot}${i.swap ? `. ${i.swap.inName} plays today` : ""}`, fix: seat("Swap") };
    default: {
      // "1 open C spot; Will Smith could fill one. The league requires 1 C starter."
      const [, title, more] = /^([^;.]+)[;.]?\s*(.*)$/.exec(i.line) ?? [null, i.line, ""];
      return { player: null, title: title ?? i.line, why: (more ?? "").replace(/\.$/, ""), fix: seat("Fill") };
    }
  }
}

// ── Probable Starts (the My Team rail, Oct 14 2026) ────────────────────────────

/** How far ahead Probable Starts reads: a week by default, at most two (teams list probables a few days out). */
const PROBABLES_DEFAULT_DAYS = 6;
const PROBABLES_MAX_DAYS = 13;

/** The days Probable Starts reads: from today (Eastern) through `askedTo` (a yyyy-MM-dd, kept inside today and two weeks out), else a week. */
export function probablesWindow(nowMs: number, askedTo: unknown): { from: string; to: string } {
  const from = etDate(nowMs);
  const last = etDate(nowMs, PROBABLES_MAX_DAYS);
  const asked = /^\d{4}-\d{2}-\d{2}$/.test(String(askedTo ?? "")) ? String(askedTo) : etDate(nowMs, PROBABLES_DEFAULT_DAYS);
  return { from, to: asked < from ? from : asked > last ? last : asked };
}

/** A day's short weekday on the Eastern calendar ("Mon"). */
const weekdayOf = (iso: string) => etWeekday(`${iso}T16:00:00Z`);

/** One pitcher's listed starts as the card prints them: "Mon vs NYY · Sat at BOS". */
export const probableDatesLine = (dates: readonly { date: string; opponent: string | null; home: boolean }[]): string =>
  dates.map((d) => `${weekdayOf(d.date)} ${d.home ? "vs" : "at"} ${d.opponent ?? "TBD"}`).join(" · ");

/** A pitcher's chip: "1 Start", "2 Starts". */
export const probableStartsLabel = (n: number): string => `${n} Start${n === 1 ? "" : "s"}`;

/** The card's count beside its title: "5 Listed". */
export const probablesListedLabel = (total: number): string => `${total} Listed`;

/** The note under the card. */
export const probablesNote = (to: string): string => `Listed probables through ${weekdayOf(to)}. Teams set them a few days out.`;

export interface ProbableStart { playerId: string; name: string; team: string | null; dates: readonly { date: string; opponent: string | null; home: boolean }[] }
/** The listed starts a day at a time, each day's pitchers in the read's own order; a two-start pitcher sits under both days. */
export function probablesByDay(starts: readonly ProbableStart[]): { date: string; starts: { playerId: string; name: string; team: string | null; opponent: string | null; home: boolean }[] }[] {
  const days = new Map<string, { playerId: string; name: string; team: string | null; opponent: string | null; home: boolean }[]>();
  for (const s of starts) for (const d of s.dates) days.set(d.date, [...(days.get(d.date) ?? []), { playerId: s.playerId, name: s.name, team: s.team, opponent: d.opponent, home: d.home }]);
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => ({ date, starts: list }));
}
