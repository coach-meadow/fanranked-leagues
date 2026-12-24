/**
 * Trade finder (dynasty build plan 6.3, trade engine plan 4.3). Pure matcher:
 * from every team's roster with values, positions and salaries, plus each
 * team's unused picks and FAAB, find deals between my team and each other
 * team that are close to even, fill a spot each side is short at (or shed
 * one it has extra), and fit under each side's cap room. One for one, two
 * for one, one for two, two for two, a player for a pick, a pick as the
 * sweetener that closes a gap, a package for a named target, and three-team
 * loops when two teams cannot get there. The screen hands a deal straight to
 * the trade table.
 */
import { ACTIVE_SLOTS, slotEligible, type RosterSlots, type SlotKey } from "./rosterSlots";
import { DOLLAR_POINTS } from "./tradeValue";
import { tenths } from "./money";

export interface FinderPlayer { playerId: string; name: string; positions: string[]; team?: string | null; value: number; rank: number | null; salary: number; onBlock?: boolean }
export interface FinderPick { pickId: string; label: string; value: number }
export interface FinderTeam { franchiseId: string; name: string; players: FinderPlayer[]; room: number | null; wants?: string; picks?: FinderPick[]; faab?: number }
export interface FinderLeg { partner: string; partnerName: string; give: FinderPlayer[]; get: FinderPlayer[]; givePicks?: FinderPick[]; getPicks?: FinderPick[]; giveFaab?: number; getFaab?: number }
export interface FinderDeal extends FinderLeg {
  giveValue: number;
  getValue: number;
  /** Positive: you gain value. */
  edge: number;
  fills: string[];
  fillsThem: string[];
  capOk: boolean;
  score: number;
  why: string;
  /** Three-team loop (plan 4.3): the partner sends to a third team, who sends to you. */
  third?: { partner: string; partnerName: string; fromPartner: FinderPlayer[]; toMe: FinderPlayer[] };
}
export interface FinderOptions { band?: number; maxDeals?: number; minValue?: number; twoForOne?: boolean; twoForTwo?: boolean; withPicks?: boolean; threeWay?: boolean; target?: string | null }

/** Positions a team is short at (below the slot count with a starter-quality player) and long at. */
export function teamNeeds(players: FinderPlayer[], slots: RosterSlots): { needs: SlotKey[]; extras: SlotKey[] } {
  const needs: SlotKey[] = [], extras: SlotKey[] = [];
  const ranked = [...players].sort((a, b) => b.value - a.value);
  for (const slot of ACTIVE_SLOTS) {
    const want = Number(slots[slot] ?? 0);
    if (want <= 0 || slot === "UTIL" || slot === "P" || slot === "CI" || slot === "MI" || slot === "IF") continue;
    const have = ranked.filter((p) => slotEligible({ positions: p.positions }, slot)).length;
    if (have < want) needs.push(slot);
    else if (have >= want + 2) extras.push(slot);
  }
  return { needs, extras };
}

const fillsFor = (players: FinderPlayer[], needs: SlotKey[]) => Array.from(new Set(needs.filter((n) => players.some((p) => slotEligible({ positions: p.positions }, n)))));
const sum = (ps: { value: number }[]) => tenths(ps.reduce((n, p) => n + p.value, 0));

function evaluate(me: FinderTeam, them: FinderTeam, leg: { give: FinderPlayer[]; get: FinderPlayer[]; givePicks?: FinderPick[]; getPicks?: FinderPick[]; giveFaab?: number; getFaab?: number }, myNeeds: SlotKey[], theirNeeds: SlotKey[], band: number): FinderDeal | null {
  const { give, get } = leg;
  const giveValue = tenths(sum(give) + sum(leg.givePicks ?? []) + (leg.giveFaab ?? 0) * DOLLAR_POINTS);
  const getValue = tenths(sum(get) + sum(leg.getPicks ?? []) + (leg.getFaab ?? 0) * DOLLAR_POINTS);
  const bigger = Math.max(giveValue, getValue, 0.1);
  const gap = Math.abs(giveValue - getValue) / bigger;
  if (gap > band) return null;
  const fills = fillsFor(get, myNeeds);
  const fillsThem = fillsFor(give, theirNeeds);
  const salaryOut = give.reduce((n, p) => n + p.salary, 0), salaryIn = get.reduce((n, p) => n + p.salary, 0);
  const capOk = (me.room == null || me.room + salaryOut - salaryIn >= 0) && (them.room == null || them.room + salaryIn - salaryOut >= 0);
  if (!capOk) return null;
  const onBlock = get.filter((p) => p.onBlock).length;
  const sweet = (leg.givePicks?.length ?? 0) + (leg.getPicks?.length ?? 0) + (leg.giveFaab ? 1 : 0) + (leg.getFaab ? 1 : 0);
  const score = tenths((1 - gap) * 40 + fills.length * 25 + fillsThem.length * 15 + onBlock * 10 + Math.min(20, getValue / 2) - sweet * 2);
  const pieces = [leg.getPicks?.length ? `their ${leg.getPicks.map((p) => p.label).join(" and ")} pick${leg.getPicks.length === 1 ? "" : "s"} come${leg.getPicks.length === 1 ? "s" : ""} back` : null, leg.givePicks?.length ? `your ${leg.givePicks.map((p) => p.label).join(" and ")} pick${leg.givePicks.length === 1 ? "" : "s"} sweeten${leg.givePicks.length === 1 ? "s" : ""} it` : null, leg.getFaab ? `$${leg.getFaab} FAAB comes back` : null, leg.giveFaab ? `$${leg.giveFaab} FAAB sweetens it` : null];
  const why = [fills.length ? `fills your ${fills.join(", ")}` : null, fillsThem.length ? `gives ${them.name} a ${fillsThem.join(", ")}` : null, onBlock ? `${onBlock === 1 ? "he is" : "they are"} on their block` : null, ...pieces].filter(Boolean).join("; ");
  return { partner: them.franchiseId, partnerName: them.name, ...leg, giveValue, getValue, edge: tenths(getValue - giveValue), fills, fillsThem, capOk, score, why };
}

/** The one sweetener (pick or FAAB) from the side behind that brings a leg inside the band, if any. */
function sweeten(me: FinderTeam, them: FinderTeam, give: FinderPlayer[], get: FinderPlayer[], band: number): { givePicks?: FinderPick[]; getPicks?: FinderPick[]; giveFaab?: number; getFaab?: number } | null {
  const giveValue = sum(give), getValue = sum(get);
  const bigger = Math.max(giveValue, getValue, 0.1);
  if (Math.abs(giveValue - getValue) / bigger <= band) return null;
  const behind = giveValue < getValue ? me : them;
  const gap = Math.abs(giveValue - getValue);
  const options: { leg: any; err: number }[] = [];
  for (const p of behind.picks ?? []) options.push({ leg: behind === me ? { givePicks: [p] } : { getPicks: [p] }, err: Math.abs(p.value - gap) });
  const faab = Math.min(behind.faab ?? 0, 200);
  for (let d = 5; d <= faab; d += 5) options.push({ leg: behind === me ? { giveFaab: d } : { getFaab: d }, err: Math.abs(d * DOLLAR_POINTS - gap) });
  options.sort((a, b) => a.err - b.err);
  for (const o of options) {
    const gv = giveValue + sum(o.leg.givePicks ?? []) + (o.leg.giveFaab ?? 0) * DOLLAR_POINTS, tv = getValue + sum(o.leg.getPicks ?? []) + (o.leg.getFaab ?? 0) * DOLLAR_POINTS;
    if (Math.abs(gv - tv) / Math.max(gv, tv, 0.1) <= band) return o.leg;
  }
  return null;
}

/** Deals from my team to every other team, best first. */
export function findTrades(me: FinderTeam, others: FinderTeam[], slots: RosterSlots, opts: FinderOptions = {}): FinderDeal[] {
  const band = opts.band ?? 0.12;
  const minValue = opts.minValue ?? 3;
  const withPicks = opts.withPicks !== false;
  const target = opts.target ?? null;
  const mine = me.players.filter((p) => p.value >= minValue).sort((a, b) => b.value - a.value).slice(0, 14);
  const myNeeds = teamNeeds(me.players, slots).needs;
  const deals: FinderDeal[] = [];
  const consider = (them: FinderTeam, give: FinderPlayer[], get: FinderPlayer[], theirNeeds: SlotKey[]) => {
    if (target && !get.some((p) => p.playerId === target)) return;
    const plain = evaluate(me, them, { give, get }, myNeeds, theirNeeds, band);
    if (plain) { deals.push(plain); return; }
    if (!withPicks) return;
    const s = sweeten(me, them, give, get, band);
    if (s) { const d = evaluate(me, them, { give, get, ...s }, myNeeds, theirNeeds, band); if (d) deals.push(d); }
  };
  for (const them of others) {
    if (them.franchiseId === me.franchiseId) continue;
    if (target && !them.players.some((p) => p.playerId === target)) continue;
    const theirs = them.players.filter((p) => p.value >= minValue || p.playerId === target).sort((a, b) => b.value - a.value).slice(0, 14);
    const theirNeeds = teamNeeds(them.players, slots).needs;
    for (const g of mine) for (const t of theirs) consider(them, [g], [t], theirNeeds);
    if (opts.twoForOne !== false) {
      for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length; j++) for (const t of theirs) {
        if (t.value <= Math.max(mine[i].value, mine[j].value)) continue;
        consider(them, [mine[i], mine[j]], [t], theirNeeds);
      }
      for (const g of mine) for (let i = 0; i < theirs.length; i++) for (let j = i + 1; j < theirs.length; j++) {
        if (g.value <= Math.max(theirs[i].value, theirs[j].value)) continue;
        consider(them, [g], [theirs[i], theirs[j]], theirNeeds);
      }
    }
    if (opts.twoForTwo) {
      const m8 = mine.slice(0, 8), t8 = theirs.slice(0, 8);
      for (let i = 0; i < m8.length; i++) for (let j = i + 1; j < m8.length; j++) for (let k = 0; k < t8.length; k++) for (let l = k + 1; l < t8.length; l++) {
        consider(them, [m8[i], m8[j]], [t8[k], t8[l]], theirNeeds);
      }
    }
    // A player for a pick, either direction (plan 4.3).
    if (withPicks && !target) {
      for (const g of mine) for (const p of them.picks ?? []) { const d = evaluate(me, them, { give: [g], get: [], getPicks: [p] }, myNeeds, theirNeeds, band); if (d) deals.push(d); }
      for (const t of theirs) for (const p of me.picks ?? []) { const d = evaluate(me, them, { give: [], get: [t], givePicks: [p] }, myNeeds, theirNeeds, band); if (d) deals.push(d); }
    }
  }
  // Three-team loops: I send g to C, C sends c to B, B sends t to me; every leg near even and every team gets a position it is short at.
  if (opts.threeWay && others.length >= 2 && !target) {
    const wide = Math.max(band, 0.15);
    const needsOf = new Map(others.map((t) => [t.franchiseId, teamNeeds(t.players, slots).needs]));
    for (const g of mine.slice(0, 8)) for (const C of others) {
      if (!fillsFor([g], needsOf.get(C.franchiseId) ?? []).length) continue;
      for (const c of C.players.filter((p) => p.value >= minValue).slice(0, 10)) {
        if (Math.abs(g.value - c.value) / Math.max(g.value, c.value, 0.1) > wide) continue;
        for (const B of others) {
          if (B.franchiseId === C.franchiseId || !fillsFor([c], needsOf.get(B.franchiseId) ?? []).length) continue;
          for (const t of B.players.filter((p) => p.value >= minValue).slice(0, 10)) {
            if (Math.abs(c.value - t.value) / Math.max(c.value, t.value, 0.1) > wide || !fillsFor([t], myNeeds).length) continue;
            const capOk = (me.room == null || me.room + g.salary - t.salary >= 0) && (C.room == null || C.room + c.salary - g.salary >= 0) && (B.room == null || B.room + t.salary - c.salary >= 0);
            if (!capOk) continue;
            const edge = tenths(t.value - g.value);
            deals.push({ partner: B.franchiseId, partnerName: B.name, give: [g], get: [t], giveValue: g.value, getValue: t.value, edge, fills: fillsFor([t], myNeeds), fillsThem: fillsFor([c], needsOf.get(B.franchiseId) ?? []), capOk, score: tenths(30 + 25 + 15 + Math.min(20, t.value / 2) - 8), why: `three-team loop: ${g.name} goes to ${C.name}, ${c.name} goes to ${B.name}, ${t.name} comes to you; every team fills a spot`, third: { partner: C.franchiseId, partnerName: C.name, fromPartner: [c], toMe: [] } });
          }
        }
      }
    }
  }
  deals.sort((a, b) => b.score - a.score || b.getValue - a.getValue);
  // One deal per (partner, what I send) keeps the list varied.
  const seen = new Set<string>();
  const out: FinderDeal[] = [];
  const max = opts.maxDeals ?? 12;
  for (const d of deals) {
    const key = `${d.partner}:${d.third?.partner ?? ""}:${d.give.map((p) => p.playerId).sort().join("+")}:${(d.givePicks ?? []).map((p) => p.pickId).join("+")}`;
    if (seen.has(key)) continue;
    seen.add(key); out.push(d);
    if (out.length >= max) break;
  }
  // With the three-team switch on, a few loops always make the list even when two-team deals outscore them.
  if (opts.threeWay && !out.some((d) => d.third)) {
    const loops = deals.filter((d) => d.third).slice(0, 3);
    if (loops.length) out.splice(Math.max(0, out.length - loops.length), loops.length, ...loops);
  }
  return out;
}

/** The finder's line on the asking team's own needs, ready to print: "You are short at C, SS. Extra depth at OF." */
export const finderNeedsLine = (needs: readonly string[], extras: readonly string[]) =>
  `${needs.length ? `You are short at ${needs.join(", ")}.` : "Your starters are covered."}${extras.length ? ` Extra depth at ${extras.join(", ")}.` : ""}`;

/** What the finder's deals are and what their dollars mean, ready to print under them. */
export const FINDER_NOTE = "Deals that fill a spot and fit the cap. Dollars are what each player earned this season in this league; picks are not priced.";

/** One trade-table asset of a finder deal: what the trade table, propose and preview take. */
export interface DealAsset { kind: string; from: string; to: string; playerId?: string; pickId?: string; amount?: number }
/** The pieces of a finder deal dealAssets reads: a FinderDeal, or the screen's copy of one (finderForViewer), which drops the values. */
export interface DealPieces {
  partner: string;
  give: { playerId: string }[];
  get: { playerId: string }[];
  givePicks?: { pickId: string }[];
  getPicks?: { pickId: string }[];
  giveFaab?: number;
  getFaab?: number;
  third?: { partner: string; fromPartner: { playerId: string }[] };
}

/** The trade-table assets for a finder deal. */
export function dealAssets(me: string, d: DealPieces): DealAsset[] {
  const out: DealAsset[] = [];
  if (d.third) {
    for (const p of d.give) out.push({ kind: "player", from: me, to: d.third.partner, playerId: p.playerId });
    for (const p of d.third.fromPartner) out.push({ kind: "player", from: d.third.partner, to: d.partner, playerId: p.playerId });
    for (const p of d.get) out.push({ kind: "player", from: d.partner, to: me, playerId: p.playerId });
    return out;
  }
  for (const p of d.give) out.push({ kind: "player", from: me, to: d.partner, playerId: p.playerId });
  for (const p of d.get) out.push({ kind: "player", from: d.partner, to: me, playerId: p.playerId });
  for (const p of d.givePicks ?? []) out.push({ kind: "pick", from: me, to: d.partner, pickId: p.pickId });
  for (const p of d.getPicks ?? []) out.push({ kind: "pick", from: d.partner, to: me, pickId: p.pickId });
  if (d.giveFaab) out.push({ kind: "faab", from: me, to: d.partner, amount: d.giveFaab });
  if (d.getFaab) out.push({ kind: "faab", from: d.partner, to: me, amount: d.getFaab });
  return out;
}
