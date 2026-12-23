/**
 * Where a salary comes from (dynasty build plan 3.1; keeper engine, Oct 8 2026). Every way a player lands on a
 * cap-league roster maps to his salary for the season, read from the cap section keeperSalaryCap.capSectionOf builds:
 *   auction   the winning bid (the draft records it, or the manager enters it)
 *   faab      the winning FAAB bid on a waiver claim, times the league's ratio, at least $1
 *   draft     the Salary by Draft Round table
 *   undrafted the league's flat pickup salary
 * The commissioner can override any salary on the cap sheet.
 */
import type { CapConfig } from "../salaryCap/types";
import { clampYears, hostedCapConfig, type HostedCapSettings } from "./contracts";
import { capSectionOf } from "./keeperSalaryCap";
import { fieldAt } from "./jsonRead";
import { fmtMoney } from "./money";

export type CostSource = "auction" | "faab" | "draft" | "rookie" | "undrafted" | "manual" | "import";

export interface Cost { salary: number; years: number; contractType: "standard" | "rookie"; source: CostSource }

export function roundTableOf(settings: unknown): Record<number, number> {
  const cap = capSectionOf(settings);
  const t = cap.enabled ? cap.roundTable : undefined;
  const out: Record<number, number> = {};
  if (t && typeof t === "object") for (const [k, v] of Object.entries(t)) { const r = Number(k), s = Number(v); if (Number.isInteger(r) && r > 0 && Number.isFinite(s) && s >= 0) out[r] = s; }
  return out;
}

export function undraftedSalaryOf(settings: unknown, cap: HostedCapSettings): number {
  const section = capSectionOf(settings);
  const u = Number(section.enabled ? section.undraftedSalary : undefined);
  return Number.isFinite(u) && u >= 0 ? u : cap.draftSalary;
}

export function validateCostSettings(v: unknown): string | null {
  if (v == null) return null;
  const roundTable = fieldAt(v, "roundTable");
  if (roundTable != null) {
    if (typeof roundTable !== "object" || Array.isArray(roundTable)) return "cap.roundTable must map rounds to salaries";
    for (const [k, s] of Object.entries(roundTable)) {
      if (!Number.isInteger(Number(k)) || Number(k) < 1 || Number(k) > 60) return `cap.roundTable round ${k} must be 1-60`;
      if (typeof s !== "number" || s < 0 || s > 100_000) return `cap.roundTable salary for round ${k} must be >= 0`;
    }
  }
  const undraftedSalary = fieldAt(v, "undraftedSalary");
  if (undraftedSalary != null && (typeof undraftedSalary !== "number" || undraftedSalary < 0)) return "cap.undraftedSalary must be >= 0";
  const faabRatio = fieldAt(v, "faabRatio");
  if (faabRatio != null && !(typeof faabRatio === "number" && faabRatio > 0 && faabRatio <= 100)) return "cap.faabRatio must be more than 0 and at most 100";
  const t = fieldAt(v, "taxiPromotion");
  if (t != null) {
    if (typeof t !== "object") return "cap.taxiPromotion must be an object";
    const mode = fieldAt(t, "mode");
    if (mode != null && !(["full", "percent", "fixed"] as unknown[]).includes(mode)) return "cap.taxiPromotion.mode must be full, percent or fixed";
    const value = fieldAt(t, "value");
    if (value != null && !(typeof value === "number" && value >= 0 && value <= 100_000)) return "cap.taxiPromotion.value must be >= 0";
  }
  return null;
}

/**
 * Cost of a draft pick, first match wins (C1 fix, Sep 29 2026):
 *   1. auction bid, in an auction-salary league
 *   2. the round table (settings.cap.roundTable, Settings > Money): a round the commissioner priced by hand
 *      always signs at that price, whatever the salary source
 *   3. the flat draft salary
 * (The rookie scale went with contracts, Oct 8 2026; the round table covers every round.)
 */
export function costForDraftPick(settings: unknown, cap: HostedCapSettings, pick: { round: number; slotInRound: number; teamCount: number; bid?: number | null; rookie?: boolean }): Cost {
  const config: CapConfig = cap.config;
  if (pick.bid != null && Number.isFinite(Number(pick.bid)) && config.salarySource === "auction") {
    return { salary: Math.max(0, Number(pick.bid)), years: clampYears(config, null), contractType: "standard", source: "auction" };
  }
  const table = roundTableOf(settings);
  if (table[pick.round] != null) return { salary: table[pick.round], years: clampYears(config, null), contractType: "standard", source: "draft" };
  return { salary: cap.draftSalary, years: clampYears(config, null), contractType: "standard", source: "undrafted" };
}

/** FAAB-to-cap ratio (settings.cap.faabRatio): a winning bid signs for bid x ratio. Null when unset. */
export function faabRatioOf(settings: unknown): number | null {
  const section = capSectionOf(settings);
  const r = Number(section.enabled ? section.faabRatio : undefined);
  return Number.isFinite(r) && r > 0 ? r : null;
}

/**
 * Cost of a free-agent pickup or waiver award. FAAB leagues charge the bid; a league with a FAAB-to-cap ratio
 * charges bid x ratio for any winning bid above zero (a FAAB-source league applies the ratio to every bid);
 * everyone else pays the undrafted default.
 */
export function costForPickup(settings: unknown, cap: HostedCapSettings, bid: number | null | undefined): Cost {
  const s = pickupSalary(pickupRuleOf(settings, cap), bid);
  return { salary: s.salary, years: clampYears(cap.config, null), contractType: "standard", source: s.source };
}

/**
 * The pickup rule as plain facts a screen can carry: the cap unit, whether every bid prices the salary (a FAAB-source league), the
 * FAAB-to-cap ratio and the flat salary a pickup without a bid signs for.
 */
export interface PickupRule { unit: string; byBid: boolean; ratio: number | null; flat: number; decimals: number }

export function pickupRuleOf(settings: unknown, cap: HostedCapSettings): PickupRule {
  return { unit: cap.config.capUnit, byBid: cap.config.salarySource === "faab", ratio: faabRatioOf(settings), flat: undraftedSalaryOf(settings, cap), decimals: cap.config.decimals };
}

/** What a pickup signs for under the rule: a winning bid times the ratio, at least one unit; else the flat salary. */
export function pickupSalary(rule: PickupRule, bid: number | null | undefined): { salary: number; source: "faab" | "undrafted" } {
  const hasBid = bid != null && Number.isFinite(Number(bid));
  if (hasBid && (rule.byBid || (rule.ratio != null && Number(bid) > 0))) {
    const raw = Number(bid) * (rule.ratio ?? 1);
    const salary = rule.decimals === 2 ? Math.round(raw * 100) / 100 : Math.round(raw);
    // Hardening plan 1.2: a zero bid still signs for one cap unit (Ottoneu's floor), never a free contract.
    return { salary: Math.max(1, salary), source: "faab" };
  }
  return { salary: rule.flat, source: "undrafted" };
}

/**
 * The add and claim confirms' line: "Signs at $4 under the league's cap rules." `bid` is the FAAB bid, or null for an add.
 * `upTo`: a winning bid may pay less than it bid (Winning Bid Pays, next_bid), so a salary priced by the bid is the most
 * he signs for: "Signs at up to $4 under the league's cap rules."
 */
export const pickupSignsLine = (rule: PickupRule, bid: number | null | undefined, upTo = false): string => {
  const s = pickupSalary(rule, bid);
  return `Signs at ${upTo && s.source === "faab" ? "up to " : ""}${fmtMoney(s.salary, rule.unit)} under the league's cap rules.`;
};

/** The league's pickup rule, or null in a league with no team cap (the confirms print no salary line then). */
export function leaguePickupRule(settings: unknown): PickupRule | null {
  const cap = hostedCapConfig(settings);
  return cap ? pickupRuleOf(settings, cap) : null;
}

/** The pickup rule in words (pickupSalary's rule), for a screen that prices a bid before it asks about it. */
export function pickupRuleText(rule: PickupRule): string {
  const floor = fmtMoney(1, rule.unit), flat = fmtMoney(rule.flat, rule.unit);
  const times = rule.ratio != null && rule.ratio !== 1 ? ` times ${rule.ratio}` : "";
  if (rule.byBid) return `A pickup signs at its winning bid${times}, never under ${floor}. One added with no bid signs at ${flat}.`;
  if (rule.ratio != null) return `A pickup won with a bid signs at the bid${times}, never under ${floor}. Any other pickup signs at ${flat}.`;
  return `Every pickup signs at ${flat}.`;
}

