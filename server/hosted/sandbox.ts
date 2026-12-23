/**
 * Season simulation mode (dynasty build plan 7.7): a sandbox copy of a
 * league. The commissioner gets a private duplicate with the same settings,
 * teams, rosters, contracts, picks, schedule and season history, runs
 * rollover, trades or settings changes there, and deletes it when done.
 * Only the commissioner owns a team in the copy; the other teams are open
 * so commissioner tools act on them. Stored as a normal league with
 * settings.sandbox = { of, name, createdAt }; no migration.
 */
import { randomBytes } from "crypto";
import { clockNow } from "../lib/clock";
import { and, eq, inArray, sql } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedDraftPicks, hostedDrafts, hostedDraftSelections, hostedDraftQueues, hostedDraftChat, hostedDraftEvents, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts, hostedLineups, hostedRosterHistory } from "../../shared/models/hostedRosters";
import { hostedRostersIl } from "../../shared/models/hostedRostersIl";
import { hostedContractsV2, CONTRACT_V2_PROBE_COLUMN } from "../../shared/models/hostedContractsV2";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedTrades, hostedTransactions, hostedWaiverClaims, hostedFaabLedger } from "../../shared/models/hostedTransactions";
import { hostedSeasonArchive } from "../../shared/models/hostedSeasonArchive";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists, columnExists } from "./schemaProbe";
import { postSystemMessage } from "./fun/onboarding";
import { ledgerSnapshot } from "./keeperLedger";
import { actsAsCommissioner } from "./viewAs";
import { commishOverrides, remapOverrideFranchises, withCommishOverrides } from "@shared/hosted/commishOverrides";

// WP10 10.8: the site pool and FanRanked-hosted flags name one league; a sandbox is never the pool.
const SETTINGS_NOT_COPIED = ["playerNotes", "api", "discord", "orphans", "marketplace", "adFree", "leagueNumber", "sandbox", "logoUrl", "logos", "featured", "sitePool", "siteHosted", "handoff"];
/** League-scoped tables cleared on delete, newest migrations last; each is skipped when absent. */
const CLEAR_TABLES = ["hosted_contract_history", "hosted_league_backups", "hosted_keeper_ledger", "hosted_side_games", "hosted_arbitration", "hosted_board_votes", "hosted_board_posts", "hosted_dues_ledger", "hosted_daily_picks", "hosted_box_entries", "hosted_bracket_picks", "hosted_standings_snapshots", "hosted_intl_prospects", "hosted_league_chat", "hosted_notifications", "hosted_matchups", "hosted_roster_history", "hosted_lineups", "hosted_cap_ledger", "hosted_contracts", "hosted_rosters", "hosted_season_archive", "hosted_season_history", "hosted_waiver_claims", "hosted_faab_ledger", "hosted_trades", "hosted_transactions", "hosted_draft_picks", "hosted_league_audit",
  // Football Playoff Draft (spec F8b): no foreign keys, so the delete is explicit. Absent until migration 0110 is applied.
  "hosted_fb_round_results", "hosted_fb_fanout_runs", "hosted_fb_room_entries",
  // hosted_season_history (above, migration 0087): the seasons an import brought over (F29, Dec 3 2026), and the Fantrax
  // import's relayed bundles, which a delete used to leave behind.
  // The blind daily Free-Agent Auction (migration 0136): an open lot left behind would stay in the award job's scan.
  "hosted_blind_bids", "hosted_blind_lots",
  "hosted_franchises"];
/**
 * Draft-scoped tables with no league id and no foreign key (PD10, Nov 22 2026): Room Chat reactions (0117) and the
 * app's Live Activities (0119). Cleared by draft id with the league's drafts; each is skipped when absent.
 */
const DRAFT_TABLES = ["hosted_draft_reactions", "hosted_live_activities"];

/** Remove the draft-scoped rows of these drafts, inside the caller's transaction (before the drafts themselves go). */
export async function clearDraftScopedRows(tx: HostedDb, draftIds: string[]): Promise<void> {
  if (!draftIds.length) return;
  for (const t of DRAFT_TABLES) {
    if (!(await tableExists(tx, t))) continue;
    await tx.execute(sql`DELETE FROM ${sql.identifier(t)} WHERE draft_id IN (${sql.join(draftIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  }
}

/** Rows that outlive their league with the league id cleared: a Draft Night signup keeps its history (spec F8b). */
const DETACH_TABLES = ["hosted_fb_draft_signups"];

export interface SandboxRef { of: string; name: string; createdAt: string }
export function sandboxOf(settings: any): SandboxRef | null {
  const s = settings?.sandbox;
  return s && typeof s === "object" && s.of ? { of: String(s.of), name: String(s.name ?? ""), createdAt: String(s.createdAt ?? "") } : null;
}

const strip = (row: any) => { const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = row; return rest; };

export async function listSandboxes(db: HostedDb, leagueId: string): Promise<{ id: string; name: string; createdAt: string; state: string }[]> {
  const rows = await db.select({ id: hostedLeagues.id, name: hostedLeagues.name, settings: hostedLeagues.settings, state: hostedLeagues.state }).from(hostedLeagues)
    .where(sql`${hostedLeagues.settings} -> 'sandbox' ->> 'of' = ${leagueId}`);
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: (r.settings as { sandbox?: { createdAt?: string } } | null)?.sandbox?.createdAt ?? "", state: r.state }));
}

/** Copy the league for its commissioner. One sandbox per league at a time. */
export async function createSandbox(db: HostedDb, league: any, actorUserId: string, nowMs = clockNow()) {
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "only the commissioner can make a sandbox");
  if (sandboxOf(league.settings)) throw err("bad_state", "this league is already a sandbox");
  const existing = await listSandboxes(db, league.id);
  if (existing.length) throw err("bad_state", `a sandbox already exists: delete ${existing[0].name} first`);
  const createdAt = new Date(nowMs).toISOString();
  const settings: any = { ...(league.settings ?? {}) };
  for (const k of SETTINGS_NOT_COPIED) delete settings[k];
  settings.sandbox = { of: league.id, name: league.name, createdAt };
  // The keeper ledger as the league reads it now (its table rows, once migration 0134 is in): the copy's first read copies it in.
  settings.keeperLedger = await ledgerSnapshot(db, league);
  const [sb] = await db.insert(hostedLeagues).values({
    // The league's type rides along (KE12): left out, the column default made a redraft or keeper league's sandbox a dynasty league.
    name: `${league.name} (sandbox)`, ...(league.leagueType ? { leagueType: league.leagueType } : {}), kind: league.kind, mode: league.mode, seasonYear: league.seasonYear, teamCount: league.teamCount,
    commissionerUserId: league.commissionerUserId, inviteCode: `sb-${randomBytes(6).toString("hex")}`, state: league.state, visibility: "private", settings,
  }).returning();
  const franchises = await db.select().from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)).orderBy(hostedFranchises.draftPosition);
  const fmap = new Map<string, string>();
  for (const f of franchises) {
    const [nf] = await db.insert(hostedFranchises).values({ leagueId: sb.id, name: f.name, abbrev: f.abbrev ?? null, userId: f.userId === league.commissionerUserId ? league.commissionerUserId : null, claimToken: `sb-${randomBytes(8).toString("hex")}`, draftPosition: f.draftPosition, pointsCache: f.pointsCache ?? null }).returning();
    fmap.set(String(f.id), String(nf.id));
  }
  const fid = (id: unknown) => (id == null ? null : fmap.get(String(id)) ?? null);
  const copied: Record<string, number> = { franchises: franchises.length };
  // The copy's teams have new ids, so its commissioner overrides are renamed to them. Stored scores keep theirs and copy below.
  if (commishOverrides(settings).adjustments.length || commishOverrides(settings).moveCounts?.length) await db.update(hostedLeagues).set({ settings: withCommishOverrides(settings, remapOverrideFranchises(settings, fmap)) }).where(eq(hostedLeagues.id, sb.id));
  const rosterModel = (await columnExists(db, "hosted_rosters", "il_cleared_on")) ? hostedRostersIl : hostedRosters;
  const rosters = await db.select().from(rosterModel).where(eq(rosterModel.leagueId, league.id));
  if (rosters.length) await db.insert(rosterModel).values(rosters.map((r) => ({ ...strip(r), leagueId: sb.id, franchiseId: fid(r.franchiseId) })));
  copied.rosters = rosters.length;
  const contractModel = (await columnExists(db, "hosted_contracts", CONTRACT_V2_PROBE_COLUMN)) ? hostedContractsV2 : hostedContracts;
  const contracts = await db.select().from(contractModel).where(eq(contractModel.leagueId, league.id));
  if (contracts.length) await db.insert(contractModel).values(contracts.map((c) => ({ ...strip(c), leagueId: sb.id, franchiseId: fid(c.franchiseId) })));
  copied.contracts = contracts.length;
  const picks = await db.select().from(hostedDraftPicks).where(eq(hostedDraftPicks.leagueId, league.id));
  if (picks.length) await db.insert(hostedDraftPicks).values(picks.map((p) => ({ ...strip(p), leagueId: sb.id, originalFranchiseId: fid(p.originalFranchiseId), currentFranchiseId: fid(p.currentFranchiseId), usedByDraftId: null })));
  copied.picks = picks.length;
  const hasRound = await columnExists(db, "hosted_matchups", "playoff_round");
  const mcols: any = { week: hostedMatchups.week, franchiseA: hostedMatchups.franchiseA, franchiseB: hostedMatchups.franchiseB, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, status: hostedMatchups.status, result: hostedMatchups.result };
  if (hasRound) mcols.playoffRound = hostedMatchups.playoffRound;
  if (await columnExists(db, "hosted_matchups", "bracket")) mcols.bracket = hostedMatchups.bracket;
  const matchups = await db.select(mcols).from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id)) as (typeof hostedMatchups.$inferInsert)[];
  // In batches: a league playing several opponents a period holds thousands of rows a season.
  for (let i = 0; i < matchups.length; i += 500) await db.insert(hostedMatchups).values(matchups.slice(i, i + 500).map((m) => ({ ...m, leagueId: sb.id, franchiseA: fid(m.franchiseA) as string, franchiseB: fid(m.franchiseB) })));
  copied.matchups = matchups.length;
  const lineups = await db.select().from(hostedLineups).where(eq(hostedLineups.leagueId, league.id));
  if (lineups.length) await db.insert(hostedLineups).values(lineups.map((l) => ({ ...strip(l), leagueId: sb.id, franchiseId: fid(l.franchiseId) })));
  copied.lineups = lineups.length;
  if (await tableExists(db, "hosted_season_archive")) {
    const seasons = await db.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id));
    if (seasons.length) await db.insert(hostedSeasonArchive).values(seasons.map((s) => ({ ...strip(s), leagueId: sb.id })));
    copied.seasons = seasons.length;
  }
  await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "sandbox_created", payload: { sandboxId: sb.id, copied } });
  await db.insert(hostedLeagueAudit).values({ leagueId: sb.id, actorUserId, action: "sandbox_created", payload: { of: league.id, copied } });
  await postSystemMessage(db, sb.id, `This is a sandbox copy of ${league.name}. Nothing here touches the real league. Delete it from Settings when you are done.`);
  return { id: sb.id, name: sb.name, copied };
}

/** Delete a sandbox and every row that belongs to it. Real leagues refuse. */
export async function deleteSandbox(db: HostedDb, league: any, actorUserId: string) {
  if (!sandboxOf(league.settings)) throw err("bad_state", "only a sandbox can be deleted here");
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "only the commissioner can delete the sandbox");
  await wipeLeagueRows(db, league);
  return { deleted: true };
}

/** Remove every row under a league, then the league itself. Callers decide who may. */
export async function wipeLeagueRows(db: HostedDb, league: { id: string }) {
  const present = new Map<string, boolean>();
  for (const t of [...CLEAR_TABLES, ...DETACH_TABLES]) present.set(t, await tableExists(db, t));
  await db.transaction(async (tx) => {
    const drafts = await tx.select({ id: hostedDrafts.id }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
    const ids = drafts.map((d) => d.id);
    if (ids.length) {
      await clearDraftScopedRows(tx, ids);
      await tx.delete(hostedDraftSelections).where(inArray(hostedDraftSelections.draftId, ids));
      await tx.delete(hostedDraftQueues).where(inArray(hostedDraftQueues.draftId, ids));
      await tx.delete(hostedDraftChat).where(inArray(hostedDraftChat.draftId, ids));
      await tx.delete(hostedDraftEvents).where(inArray(hostedDraftEvents.draftId, ids));
      await tx.delete(hostedDrafts).where(inArray(hostedDrafts.id, ids));
    }
    if (present.get("hosted_board_posts")) {
      if (present.get("hosted_board_votes")) await tx.execute(sql`DELETE FROM hosted_board_votes WHERE post_id IN (SELECT id FROM hosted_board_posts WHERE league_id = ${league.id})`);
      await tx.execute(sql`DELETE FROM hosted_board_posts WHERE league_id = ${league.id}`);
    }
    for (const t of CLEAR_TABLES) {
      if (t === "hosted_board_posts" || t === "hosted_board_votes" || !present.get(t)) continue;
      await tx.execute(sql`DELETE FROM ${sql.identifier(t)} WHERE league_id = ${league.id}`);
    }
    for (const t of DETACH_TABLES) {
      if (present.get(t)) await tx.execute(sql`UPDATE ${sql.identifier(t)} SET league_id = NULL WHERE league_id = ${league.id}`);
    }
    await tx.delete(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  });
}

export { hostedTrades, hostedTransactions, hostedWaiverClaims, hostedFaabLedger, hostedRosterHistory, hostedNotifications, and };
