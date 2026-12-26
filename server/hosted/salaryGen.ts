/**
 * Generate Salaries (P1 cap parity, Sep 2026): preview, then apply, a salary for every rostered player in a cap
 * league from the league's Player Values or a staff or consensus rank curve (shared/hosted/salaryGen.ts).
 */
import { createHash } from "crypto";
import { eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedCapConfig, contractSalaryFor } from "@shared/hosted/contracts";
import { convertSalaries, generateSalaries, resolveSalaryConvertOptions, resolveSalaryGenOptions, roundSalary, salaryConvertPhrase, validateSalaryConvertOptions, validateSalaryGenOptions, type SalaryConvertOptions, type SalaryConvertRow, type SalaryGenOptions, type SalaryGenRow } from "@shared/hosted/salaryGen";
import { fmtMoney } from "@shared/hosted/money";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { loadContracts, setSalary } from "./contracts";
import { playerNamesFor } from "./transactions";
import { notifySalariesSet } from "./notifyEvents";
import { bumpLeague } from "./leagueReadCache";
import { requireLeague } from "./rows";

/** Where the numbers come from; tests pass them in, the app reads Player Values and the boards. */
export interface SalaryGenLookup { dollars?: Record<string, number>; ranks?: Record<string, number> }

async function lookupFor(db: HostedDb, league: any, ids: string[], opts: SalaryGenOptions): Promise<SalaryGenLookup> {
  if (opts.source === "values") {
    const { valuesFor } = await import("./playerValues");
    const v = await valuesFor(league, ids).catch(() => ({} as Record<string, any>));
    return { dollars: Object.fromEntries(Object.entries(v).map(([id, x]: [string, any]) => [id, Number(x.dollars)])) };
  }
  const { staffRanks, consensusRanks } = await import("./rankMetrics");
  const staff = opts.rankSource === "staff" ? await staffRanks(db, ids).catch(() => null) : null;
  const ranks = staff?.ranks.size ? staff.ranks : await consensusRanks(new Set(ids));
  return { ranks: Object.fromEntries(ranks) };
}

export interface SalaryConvertResult {
  options: SalaryConvertOptions;
  rows: (SalaryConvertRow & { name: string })[];
  /** Players in scope whose salary would not move. */
  unchanged: number;
  applied: number;
  unit: string;
  totalBefore: number;
  totalAfter: number;
  /** What this preview showed. Apply sends it back, so a second press cannot raise the raised salaries again. */
  token: string;
}

const previewToken = (rows: readonly SalaryConvertRow[]) => createHash("sha1").update(rows.map((r) => `${r.playerId}:${r.franchiseId}:${r.current}:${r.salary}`).join("|")).digest("base64url");
const sumOf = (ns: readonly number[]) => Math.round(ns.reduce((s, n) => s + n, 0) * 100) / 100;

/**
 * Salary Converter: preview, then apply, a raise or a cut on the salaries on the books (shared/hosted/salaryGen.ts).
 * Apply is all or nothing: each salary goes through setSalary inside one transaction,
 * and one salaries_converted row records the run. Apply needs the token of the preview it confirms: a conversion is
 * not idempotent, unlike Generate Salaries, so a double click or a stale sheet is refused rather than run twice.
 */
export async function salaryConversion(db: HostedDb, leagueId: string, input: any, apply: boolean, actorUserId: string, token?: string | null): Promise<SalaryConvertResult> {
  const bad = validateSalaryConvertOptions(input ?? {});
  if (bad) throw err("bad_request", bad);
  const opts = resolveSalaryConvertOptions(input);
  const league: any = await requireLeague(db, leagueId);
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  if (!cap) throw err("cap_disabled", "league does not use a salary cap");
  const season = Number(league.seasonYear);
  const [roster, contracts, franchises] = await Promise.all([
    (db as any).select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId)),
    loadContracts(db as any, leagueId),
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)),
  ]);
  const team = opts.franchiseId ? franchises.find((f: any) => f.id === opts.franchiseId) : null;
  if (opts.franchiseId && !team) throw err("not_found", "That team is not in this league");
  const byPlayer = new Map(contracts.map((c) => [c.playerId, c]));
  // Only a rostered player with a salary converts; one with no salary stays for Generate Salaries to price.
  const players = roster.flatMap((r: any) => {
    const c = byPlayer.get(r.playerId);
    return c ? [{ playerId: String(r.playerId), franchiseId: String(r.franchiseId), currentSalary: contractSalaryFor(c, season, cap.config) }] : [];
  });
  const { rows, unchanged } = convertSalaries(players, opts);
  const names = await playerNamesFor(db as any, rows.map((r) => r.playerId));
  const out = rows.map((r) => ({ ...r, name: names[r.playerId] ?? r.playerId })).sort((a, b) => b.salary - a.salary);
  const unit = cap.config.capUnit;
  const summary = { unchanged, unit, totalBefore: sumOf(rows.map((r) => r.current)), totalAfter: sumOf(rows.map((r) => r.salary)), token: previewToken(rows) };
  if (!apply) return { options: opts, rows: out, applied: 0, ...summary };
  if (!rows.length) throw err("bad_request", "No salary would change");
  if (token !== summary.token) throw err("stale_preview", "Salaries changed since this preview. Preview again before you apply.");
  const teamName: string | null = team?.name ?? null;
  await (db as any).transaction(async (tx: any) => {
    for (const r of rows) await setSalary(tx, leagueId, r.playerId, r.salary, actorUserId);
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "salaries_converted", payload: { season, mode: opts.mode, amount: opts.amount, franchiseId: opts.franchiseId, franchiseName: teamName, minSalary: opts.minSalary, roundTo: opts.roundTo, unit, changed: rows.length, unchanged, totalBefore: summary.totalBefore, totalAfter: summary.totalAfter } });
  });
  bumpLeague(leagueId);
  await notifySalariesSet(db, leagueId, rows, unit, clockNow(), `The commissioner ${salaryConvertPhrase(opts, teamName, unit)}: ${rows.length} player${rows.length === 1 ? "" : "s"} changed, no salary under ${fmtMoney(roundSalary(opts.minSalary, opts.roundTo), unit)}. Every team's payroll is on the cap sheet.`);
  return { options: opts, rows: out, applied: rows.length, ...summary };
}

export interface SalaryGenResult { options: SalaryGenOptions; rows: (SalaryGenRow & { name: string })[]; applied: number; unit: string; missing: number }

export async function salaryGeneration(db: HostedDb, leagueId: string, input: any, apply: boolean, actorUserId: string, lookup?: SalaryGenLookup): Promise<SalaryGenResult> {
  const bad = validateSalaryGenOptions(input ?? {});
  if (bad) throw err("bad_request", bad);
  const opts = resolveSalaryGenOptions(input);
  const league: any = await requireLeague(db, leagueId);
  const cap = hostedCapConfig(league.settings, league.seasonYear);
  if (!cap) throw err("cap_disabled", "league does not use a salary cap");
  const season = Number(league.seasonYear);
  const [roster, contracts, franchises] = await Promise.all([
    (db as any).select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId)),
    loadContracts(db as any, leagueId),
    (db as any).select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)),
  ]);
  const byPlayer = new Map(contracts.map((c) => [c.playerId, c]));
  const ids: string[] = roster.map((r: any) => String(r.playerId));
  const src = lookup ?? await lookupFor(db, league, ids, opts);
  const players = roster.map((r: any) => {
    const c = byPlayer.get(r.playerId);
    return { playerId: r.playerId, franchiseId: r.franchiseId, hasContract: !!c, currentSalary: c ? contractSalaryFor(c, season, cap.config) : null, dollars: src.dollars?.[r.playerId] ?? null, rank: src.ranks?.[r.playerId] ?? null };
  });
  const budget = cap.config.capAmount * Math.max(1, franchises.length || Number(league.teamCount) || 1);
  const rows = generateSalaries(players, opts, budget);
  const names = await playerNamesFor(db as any, rows.map((r) => r.playerId));
  const out = rows.map((r) => ({ ...r, name: names[r.playerId] ?? r.playerId }));
  let applied = 0;
  if (apply) {
    // All or nothing (AU-09), as Salary Converter.
    await (db as any).transaction(async (tx: any) => {
      for (const r of rows) await setSalary(tx, leagueId, r.playerId, r.salary, actorUserId);
      await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "salaries_generated", payload: { season, options: opts, applied: rows.length, total: rows.reduce((s, r) => s + r.salary, 0) } });
    });
    applied = rows.length;
    await notifySalariesSet(db, leagueId, rows, cap.config.capUnit);
  }
  return { options: opts, rows: out.sort((a, b) => b.salary - a.salary), applied, unit: cap.config.capUnit, missing: rows.filter((r) => r.fallback).length };
}
