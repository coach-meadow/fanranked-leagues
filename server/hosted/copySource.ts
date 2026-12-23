/**
 * What the setup wizard reads to copy a league. The Copy door used to make the copy at once (cloneLeague);
 * now it opens the wizard on the league's settings, and the wizard's own create makes the new league. This read hands
 * the wizard what a copy takes (clonedSettings, the same sections and parts a clone copies), the team names in seat
 * order, and the league's latest startup and MiLB drafts, whose style the Draft step starts on. Commissioner only.
 */
import { and, eq } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { draftOptionsOf, type DraftOptions } from "../../shared/hosted/draftMath";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { actsAsCommissioner } from "./viewAs";
import { clonedSettings, SETTINGS_NOT_CLONED } from "./renewClone";
import { auctionOn } from "./auctionEngine";
import { notSeededDraft } from "./leagueScope";
import { leagueById, teamRowsInOrder } from "./rows";

/** A draft as the wizard's Draft step reads it: its style, clocks, options and auction rules. */
export interface CopySourceDraft {
  type: string; mode: string; format: "snake" | "auction"; rounds: number; pickClockSeconds: number;
  pauseStartMinutes: number | null; pauseEndMinutes: number | null; timezone: string | null; thirdRoundReversal: boolean;
  options: DraftOptions; auction: Record<string, unknown> | null; mlbOnly: boolean;
}
export interface CopySource {
  league: { id: string; name: string; leagueType: string; kind: string; teamCount: number; seasonYear: number };
  settings: Record<string, any>;
  /** Every team in seat order; `commissioner` marks the commissioner's own. */
  teams: { name: string; commissioner: boolean }[];
  draft: CopySourceDraft | null;
  minorsDraft: CopySourceDraft | null;
}

/** The engine's own keys in a draft's options (owed picks, instant picks, a pending draw) are not a setup choice. */
const OPTION_KEYS: readonly (keyof DraftOptions)[] = ["order", "reversalRound", "roundClocks", "pauseDays", "skipOnExpiry", "equalRosters", "autopilotAfterMisses", "autopilotNever", "pickForAbsent"] as (keyof DraftOptions)[];

export function copySourceDraftOf(row: any): CopySourceDraft {
  const all = draftOptionsOf(row) as Record<string, unknown>;
  const options = Object.fromEntries(OPTION_KEYS.filter((k) => all[k] !== undefined).map((k) => [k, all[k]])) as DraftOptions;
  return {
    type: String(row.type ?? "startup"), mode: String(row.mode ?? "slow"), format: row.format === "auction" ? "auction" : "snake",
    rounds: Number(row.rounds) || 0, pickClockSeconds: Number(row.pickClockSeconds) || 0,
    pauseStartMinutes: row.pauseStartMinutes ?? null, pauseEndMinutes: row.pauseEndMinutes ?? null, timezone: row.timezone ?? null,
    thirdRoundReversal: row.thirdRoundReversal === true, options,
    auction: row.auction && typeof row.auction === "object" ? row.auction : null,
    mlbOnly: (row.poolFilter as any)?.mlbOnly === true,
  };
}

/** The newest draft of a type (by when it was made), or null. */
const newest = (rows: any[], type: string) => rows.filter((r) => r.type === type).sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime())[0] ?? null;

export async function copySourceOf(db: HostedDb, league: typeof hostedLeagues.$inferSelect, actorUserId: string): Promise<CopySource> {
  if (!actsAsCommissioner(league, actorUserId)) throw new DraftEngineError("forbidden", "only the commissioner can copy a league");
  const settings: any = clonedSettings(league.settings);
  for (const k of SETTINGS_NOT_CLONED) delete settings[k];
  const d = db as any;
  const franchises = await teamRowsInOrder(d, league.id);
  const rows: any[] = (await auctionOn(db))
    ? await d.select().from(hostedDraftsV2).where(and(eq(hostedDraftsV2.leagueId, league.id), notSeededDraft(hostedDraftsV2.poolFilter)))
    : await d.select().from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), notSeededDraft(hostedDrafts.poolFilter)));
  const startup = newest(rows, "startup"), reserve = newest(rows, "reserve");
  return {
    league: { id: league.id, name: league.name, leagueType: league.leagueType, kind: league.kind, teamCount: Number(league.teamCount), seasonYear: Number(league.seasonYear) },
    settings,
    teams: franchises.map((f: any) => ({ name: String(f.name ?? ""), commissioner: !!f.userId && f.userId === league.commissionerUserId })),
    draft: startup ? copySourceDraftOf(startup) : null,
    minorsDraft: reserve ? copySourceDraftOf(reserve) : null,
  };
}

/**
 * The sections a copy carries from the league it copies that the wizard has no step for (Claude Review on #4205): the
 * ones a clone takes (clonedSettings) beyond the wizard's own, so a league edited in Settings after it was made, or
 * brought in by an import, keeps them in its copy. The wizard's answers always win; prizes come reset for a new season.
 */
export const COPY_CARRIES = ["cap", "prizes", "injuryTypes", "notes", "rollover"] as const;
/** Roster legality's choices a copy carries beside the wizard's Allow Illegal Moves (renewClone.ts SETTINGS_CLONED_PARTS). */
const LEGALITY_CARRIES = ["enforcement", "penaltyPoints"] as const;

/** A new league's settings with the copied league's carried sections under them, and the link a clone stamps. Pure. */
export function withCopiedSections(settings: Record<string, any>, source: { id: string; name: string; seasonYear: number; settings: unknown }, at: string): Record<string, any> {
  const src: any = clonedSettings(source.settings);
  const out: Record<string, any> = { ...settings };
  for (const k of COPY_CARRIES) if (src[k] !== undefined && out[k] === undefined) out[k] = src[k];
  const legality = Object.fromEntries(LEGALITY_CARRIES.filter((k) => src.legality?.[k] !== undefined).map((k) => [k, src.legality[k]]));
  if (Object.keys(legality).length) out.legality = { ...legality, ...(out.legality ?? {}) };
  out.clonedFrom = { id: source.id, name: source.name, seasonYear: source.seasonYear, at };
  return out;
}

/** The full-season league a create copies (body.copyOf), when the creator runs it; null otherwise, and the create goes on as a plain one. */
export async function copiedLeagueFor(db: HostedDb, leagueId: unknown, userId: string): Promise<typeof hostedLeagues.$inferSelect | null> {
  if (typeof leagueId !== "string" || !/^[0-9a-f-]{36}$/i.test(leagueId)) return null;
  const league: any = await leagueById(db, leagueId);
  return league && league.kind === "dynasty" && actsAsCommissioner(league, userId) ? league : null;
}

/** The time a copy is stamped with. */
export const copiedAt = () => new Date(clockNow()).toISOString();
