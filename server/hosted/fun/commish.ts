import { siteName, siteAddress } from "../../../league-site/identity";
/**
 * Commissioner tools for fun leagues (spec §13, mapped from Yahoo's commish
 * home): pinned note, message the league, invite by email, roster edits,
 * position limits, reset draft, close season (history), delete league. Plus
 * the three read feeds:
 */
import { and, desc, eq, gte, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { withClosedSeason } from "../../../shared/hosted/seasonHistory";
import { clearCutPenaltyOnPickup } from "../deadCapPickup";
import { recordPickupLedger } from "../keeperLedger";
import { releasePlayer, signPickupContract, notePickupSigned, endedContractPayload } from "../rosterEngine";
import { hostedCapConfig } from "@shared/hosted/contracts";
import {
  hostedLeagues, hostedFranchises, hostedNotifications, hostedLeagueAudit,
  hostedDrafts, hostedDraftSelections, hostedDraftQueues, hostedDraftChat, hostedDraftEvents,
} from "../../../shared/models/hostedLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { hostedScoringEvents } from "../../../shared/models/hostedScoring";
import { hostedDailyPicks, hostedBoxEntries, hostedBracketPicks } from "../../../shared/models/hostedFun";
import { hostedLeagueChat } from "../../../shared/models/hostedLeagueChat";
import { hostedSeasonArchive, SEASON_ARCHIVE_TABLE } from "../../../shared/models/hostedSeasonArchive";
import { tableExists } from "../schemaProbe";
import { assertMayPost } from "../chatSuspension";
import { notifySeasonClosed } from "../notifyEvents";
import { isSitePool } from "../../../shared/hosted/siteHosted";
import { managerPick } from "../managerNames";
import { wipeLeagueRows, clearDraftScopedRows } from "../sandbox";
import { draftHoldersOf, draftHeldMessage, milbHoldProblem } from "../draftHolds";
import { unlinkRenewal } from "../renewClone";
import { hasPlayedASeason } from "../leagueLifecycle";
import { resetLeagueIdCache } from "./leagueNumber";
import { bumpLeague } from "../leagueReadCache";
import { players } from "../../../shared/models/players";
import { users } from "../../../shared/models/auth";
import { getPlayersWithRankings } from "../../storage/players.storage";
import { addOnGame, type GameLeague } from "../addOnGames";
import { isDynasty } from "./dynastyShell";
import { isDraftKind } from "./kinds";
import { poolMovesOf, positionOverrideOf } from "@shared/hosted/commishOverrides";
import { resolvePool, playerInLeaguePool, resolveCopies, holdState } from "@shared/hosted/playerPool";
import { type HostedDb } from "../core/db";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { DraftEngineError } from "../core/errors";
import { assertChatClean } from "../chatSafetyError";
import { transitionLeagueState } from "../seasonEngine";
import { etDate } from "../scoring/statSync";
import { playerAge } from "../rosterStatus";
import { leagueUrl, postSystemMessage } from "./onboarding";
import { chatScope, notPrivateLines, type ChannelReader } from "../chatChannels";
import { recordAcquire, recordRelease, closeAll } from "../rosterHistory";
import { recordTransaction } from "../transactions";
import { closeOffersNaming } from "../transactionEngine";
import { assertInPool } from "../poolGate";
import { lockPlayerForAdd } from "../playerCopies";
import { limitViolation } from "@shared/hosted/playoffDraftTiers";
import { STATCAST_LABELS } from "@shared/hosted/statCatalog";
import { auditFeedText, auditLogText, type AuditNames } from "@shared/hosted/auditText";
import { isFootballKind } from "@shared/hosted/funRules";
import { activityView, AUDIT_TWINS, dropRepeats, viewPlayerNames, type ActivityView, type ActivityPlayer } from "@shared/hosted/activityView";
import { outsideRules } from "@shared/hosted/outsideRules";
import { actsAsCommissioner } from "../viewAs";
import { demoCutWhere } from "../scoring/ledger";
import { ledgerRows, SETTLED_SQL } from "../scoring/foldedLedger";
import { isValidEmail } from "../../email/address";

type EndedContract = Parameters<typeof endedContractPayload>[0];
type League = { id: string; name: string; kind?: string | null; state: string; settings: unknown; commissionerUserId: string; inviteCode?: string | null; seasonYear?: number | null };
type AuditRow = typeof hostedLeagueAudit.$inferSelect;
type FranchiseRow = typeof hostedFranchises.$inferSelect;
type RosterRow = typeof hostedRosters.$inferSelect;
type DraftRow = typeof hostedDrafts.$inferSelect;
type ChatRow = typeof hostedLeagueChat.$inferSelect;
type DailyPickRow = typeof hostedDailyPicks.$inferSelect;
type ScoringEventRow = typeof hostedScoringEvents.$inferSelect;
type PlayerRow = typeof players.$inferSelect;
type UserRow = typeof users.$inferSelect;
const err = (code: string, msg: string) => new DraftEngineError(code, msg);

async function audit(db: HostedDb, leagueId: string, actorUserId: string, action: string, payload: unknown = {}) {
  // The app clock: the drop's waiver hold and the daily message and invite limits read it back (a demo league lives in 2026).
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action, payload, createdAt: new Date(clockNow()) });
}
async function patchSettings(db: HostedDb, leagueId: string, patch: Record<string, unknown>) {
  const [row]: { settings: unknown }[] = await db.select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  const next = { ...spreadOf(row?.settings), ...patch };
  await db.update(hostedLeagues).set({ settings: next, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, leagueId));
  return next;
}

// ── Commissioner's note ─────────────────────────────────────────────────────

export const NOTE_MAX = 1000;
/** The note as it is stored: trimmed, and cut to NOTE_MAX. Empty clears the note. */
export const noteText = (body: string) => body.trim().slice(0, NOTE_MAX);
/**
 * Posts, replaces or (empty) clears the note. The league chat's word filter refuses it first (422 chat_refused), whoever
 * writes it: the website, the app or Discord. A suspended commissioner can clear it but not post one (403 suspended).
 */
export async function setNote(db: HostedDb, league: League, actorUserId: string, body: string, actorName: string | null = null) {
  const text = noteText(body);
  assertChatClean(text);
  if (text) await assertMayPost(db, actorUserId);
  const note = text ? { body: text, at: new Date(clockNow()).toISOString(), by: actorUserId, byName: actorName } : null;
  // The older League-tab note field is retired; an existing one is dropped with the first write here.
  await patchSettings(db, league.id, { note, commishNote: undefined });
  await audit(db, league.id, actorUserId, note ? "note_set" : "note_cleared", { body: text });
  if (note) await postSystemMessage(db, league.id, `The commissioner pinned a note: ${text.slice(0, 120)}${text.length > 120 ? "…" : ""}`);
  return note;
}

// ── Message the league (email to every member) ──────────────────────────────

/** A league message's subject and body as they are sent: trimmed, and cut to 120 and 4,000 characters. */
export const messageParts = (subject: string, body: string) => ({ s: subject.trim().slice(0, 120), b: body.trim().slice(0, 4000) });
export async function messageLeague(db: HostedDb, league: League, actorUserId: string, subject: string, body: string) {
  const { s, b } = messageParts(subject, body);
  if (!s || !b) throw err("invalid", "Subject and message are required");
  // Every manager's inbox and a chat line carry it: the league chat's word filter refuses it the same way (422 chat_refused).
  assertChatClean(`${s}\n${b}`);
  // A suspended commissioner sends no league message (chatSuspension.ts).
  await assertMayPost(db, actorUserId);
  const since = new Date(clockNow() - 24 * 3_600_000);
  const [{ n }]: { n: number }[] = await db
    .select({ n: sql<number>`count(*)::int` }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "league_message"), gte(hostedLeagueAudit.createdAt, since)));
  if (Number(n) >= 5) throw err("rate_limited", "Five league messages per day is the limit");
  const members: Pick<FranchiseRow, "userId">[] = await db
    .select({ userId: hostedFranchises.userId }).from(hostedFranchises)
    .where(and(eq(hostedFranchises.leagueId, league.id), isNotNull(hostedFranchises.userId)));
  const ids = Array.from(new Set(members.map((m) => String(m.userId))));
  if (ids.length) {
    await db.insert(hostedNotifications).values(ids.map((userId) => ({
      userId, leagueId: league.id, type: "commish_message",
      payload: { leagueName: league.name, subject: s, body: b, url: leagueUrl(league) },
      scheduledAt: new Date(clockNow()),
    })));
  }
  await audit(db, league.id, actorUserId, "league_message", { subject: s, recipients: ids.length });
  await postSystemMessage(db, league.id, `Commissioner message sent to the league: ${s}`);
  return { recipients: ids.length };
}

// ── Invite by email ─────────────────────────────────────────────────────────

export function joinUrl(league: League) {
  return `${siteAddress()}/leagues/join/${league.inviteCode ?? ""}`;
}
/** The addresses a send goes to: trimmed, lower case, valid, each once, at most 25. */
export const cleanInviteEmails = (emails: string[]) => Array.from(new Set(emails.map((e) => e.trim().toLowerCase()).filter(isValidEmail))).slice(0, 25);
export async function recordInvites(db: HostedDb, league: League, actorUserId: string, emails: string[]) {
  const clean = cleanInviteEmails(emails);
  if (clean.length === 0) throw err("invalid", "Enter at least one valid email address");
  const since = new Date(clockNow() - 24 * 3_600_000);
  const rows: Pick<AuditRow, "payload">[] = await db
    .select({ payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "invites_sent"), gte(hostedLeagueAudit.createdAt, since)));
  const sentToday = rows.reduce((s: number, r) => s + Number(fieldAt(r.payload, "count") ?? 0), 0);
  if (sentToday + clean.length > 50) throw err("rate_limited", "Fifty emailed invites per day is the limit");
  await audit(db, league.id, actorUserId, "invites_sent", { count: clean.length, emails: clean });
  return clean;
}

/** The commissioner log's action for an emailed invite taken off the "not yet in" list. */
export const INVITE_DISMISSED = "invite_dismissed";

/**
 * Takes an emailed address off the setup checklist's "Emailed, not yet in" list and out of the reminder before the
 * draft. One log row; leagueSetup.ts pendingInvites drops an
 * address whose dismissal is newer than its last invite, so emailing the address again puts it back.
 */
export async function dismissInvite(db: HostedDb, league: League, actorUserId: string, email: string): Promise<{ ok: true; email: string }> {
  const [clean] = cleanInviteEmails([String(email ?? "")]);
  if (!clean) throw err("invalid", "Enter the invited email address");
  await audit(db, league.id, actorUserId, INVITE_DISMISSED, { email: clean });
  return { ok: true, email: clean };
}

// ── Roster edits (Long Ball, Playoff Draft) ─────────────────────────────────

export async function commissionerRosterMove(
  db: HostedDb, league: League, actorUserId: string, franchiseId: string,
  move: { add?: string | null; drop?: string | null; /** Player pool: seat a player outside the pool on purpose; audited. */ poolOverride?: boolean },
) {
  if (!isDraftKind(league.kind ?? "")) throw err("invalid", "This format has no rosters to edit");
  // Hardening plan 1.2: the drop and the add commit together or not at all.
  return db.transaction(async (db: HostedDb) => {
  const [fr]: FranchiseRow[] = await db.select().from(hostedFranchises).where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, league.id)));
  if (!fr) throw err("not_found", "Team not found");
  // A side game may hold only some players (Long Ball: hitters, L-S5): the server checks, not just the search box.
  const rosterProblem = addOnGame(league.kind)?.rosterProblem;
  if (move.add && rosterProblem) {
    const [p]: Pick<PlayerRow, "positions">[] = await db.select({ positions: players.positions }).from(players).where(eq(players.id, move.add));
    if (!p) throw err("not_found", "That player was not found");
    const problem = rosterProblem(p.positions);
    if (problem) throw err("invalid", problem);
  }
  // Dynasty kinds carry a player pool; the commissioner passes it only with an explicit override.
  if (move.add && (!league.kind || league.kind === "dynasty")) await assertInPool(db, { id: league.id, settings: league.settings }, move.add, { byCommissioner: true, override: !!move.poolOverride, actorUserId });
  const out: { dropped?: string; added?: string } = {};
  // A cap or contract league: the drop ends his contract and books its dead money
  // through releasePlayer, and the add signs the pickup deal, the same paths a manager's drop and add take.
  const cap = hostedCapConfig(league.settings);
  const season = Number(league.seasonYear);
  let ended: { contract: EndedContract; terms?: { contractType?: string | null; retained?: unknown[] | null } } | null = null;
  if (move.drop && cap) {
    const [held]: Pick<RosterRow, "id">[] = await db.select({ id: hostedRosters.id }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, move.drop)));
    if (!held) throw err("not_found", "That player is not on this roster");
    const rel = await releasePlayer(db, league, franchiseId, move.drop, season, { actorUserId });
    if (rel.contract) ended = { contract: rel.contract, terms: rel.terms };
    await closeOffersNaming(db, league.id, { playerId: move.drop, franchiseId }, null, clockNow());
    out.dropped = move.drop;
  } else if (move.drop) {
    const del: Pick<RosterRow, "id">[] = await db.delete(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, move.drop)))
      .returning({ id: hostedRosters.id });
    if (del.length === 0) throw err("not_found", "That player is not on this roster");
    await recordRelease(db, { leagueId: league.id, playerId: move.drop });
    await closeOffersNaming(db, league.id, { playerId: move.drop, franchiseId }, null, clockNow());
    out.dropped = move.drop;
  }
  if (move.add) {
    // Copies of each player: a copy must be free and the team must not have him already.
    await lockPlayerForAdd(db, league.id, move.add); // WA7: one add of him at a time
    const holders: Pick<RosterRow, "franchiseId">[] = await db.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, move.add)));
    const taken: string[] = holders.map((r) => String(r.franchiseId));
    const copies = (!league.kind || league.kind === "dynasty") ? resolveCopies(league.settings) : 1;
    const hold = holdState(taken, franchiseId, copies);
    // PD1: a player picked in a draft still running joins that team when the draft ends, so no one seats him before then.
    const drafted = (await draftHoldersOf(db, league.id, move.add)).filter((f) => !taken.includes(f));
    if (hold === "open" && holdState([...taken, ...drafted], franchiseId, copies) !== "open") throw err("conflict", draftHeldMessage(null, drafted.includes(franchiseId)));
    // PD2: a split league's MiLB draft still to finish holds its pool from the commissioner's adds too.
    if (hold === "open" && (!league.kind || league.kind === "dynasty")) { const milb = await milbHoldProblem(db, league.id, move.add, { byCommissioner: true }); if (milb) throw err("conflict", milb); }
    if (hold !== "open") throw err("conflict", copies > 1 ? (hold === "mine" ? "That player is already on this roster" : `Every copy of that player is taken (${copies} teams have him)`) : "That player is already on a roster in this league");
    const signed = cap ? await signPickupContract(db, league, franchiseId, move.add, { season }) : null;
    await db.insert(hostedRosters).values({ leagueId: league.id, franchiseId, playerId: move.add, slot: league.kind === "dynasty" || !league.kind ? "bench" : "active", acquiredVia: "commissioner", acquiredAt: new Date(clockNow()) });
    await recordAcquire(db, { leagueId: league.id, franchiseId, playerId: move.add, via: "commissioner" });
    const cleared = await clearCutPenaltyOnPickup(db, league, franchiseId, move.add, clockNow());
    await recordPickupLedger(db, league, { franchiseId, playerId: move.add, via: "fa", salary: signed });
    if (cap) await notePickupSigned(db, league, franchiseId, move.add, { season, actorUserId, byCommissioner: true, cleared });
    out.added = move.add;
  }
  const names = await playerNames(db, [move.add, move.drop].filter(Boolean) as string[]);
  await audit(db, league.id, actorUserId, "roster_edit", { franchiseId, franchiseName: fr.name, add: move.add ?? null, drop: move.drop ?? null, names: Object.fromEntries(names) });
  await recordTransaction(db, { leagueId: league.id, kind: "commissioner", franchiseId, actorUserId, payload: { franchiseId, add: move.add ?? null, drop: move.drop ?? null, slot: "auto", names: Object.fromEntries(names), ...(ended ? { season, contract: endedContractPayload(ended.contract, ended.terms) } : {}) } });
  const parts = [out.added ? `added ${names.get(out.added) ?? out.added}` : null, out.dropped ? `dropped ${names.get(out.dropped) ?? out.dropped}` : null].filter(Boolean);
  if (parts.length) await postSystemMessage(db, league.id, `The commissioner edited ${fr.name}: ${parts.join(", ")}.`);
  return out;
  });
}

// ── Commissioner override (WP10 10.5) ────────────────────────────────────────

export type CommissionerOverride<T> = { franchise: T; override: boolean };

/**
 * The team a One and Done pick or Box Pool entry write acts for: the caller's own team, or, when the body names
 * another team in the league and the caller is the commissioner, that team (`override: true`, which the route
 * audits with actor and target). A member naming another team is refused; a team outside the league is not found.
 * With `required` false (reads) a caller with no team and no request gets null.
 */
export function resolveCommissionerOverride<T extends { id: string }>(
  m: { mine: T | null; isCommissioner: boolean; franchises: T[] }, requested: unknown, opts: { required?: boolean } = {},
): CommissionerOverride<T | null> {
  const fid = requested == null || requested === "" ? null : String(requested);
  if (!fid || fid === m.mine?.id) {
    if (!m.mine && opts.required !== false) throw err("bad_franchise", "Join the league first");
    return { franchise: m.mine, override: false };
  }
  if (!m.isCommissioner) throw err("bad_franchise", "Only the commissioner can act for another team");
  const target = m.franchises.find((f) => f.id === fid);
  if (!target) throw err("not_found", "That team is not in this league");
  return { franchise: target, override: true };
}

/**
 * The commissioner acted for another team (WP10 10.5): a pick or an entry saved on a member's behalf. No chat line: a pick is private until it locks.
 */
export async function auditCommissionerOverride(db: HostedDb, leagueId: string, actorUserId: string, action: "pick_override" | "entry_override", target: { id: string; name?: string | null }, payload: Record<string, unknown>) {
  await audit(db, leagueId, actorUserId, action, { franchiseId: target.id, franchiseName: target.name ?? null, ...payload });
}

// ── Position limits (Playoff Draft) ─────────────────────────────────────────

export type PositionLimits = { maxPitchers?: number | null; maxHitters?: number | null };
/** Pure: does adding `nextPositions` to a roster of `rosterPositions` break the limits? */
export function positionLimitViolation(rosterPositions: string[][], nextPositions: string[], limits: PositionLimits | null | undefined): string | null {
  return limitViolation(rosterPositions, nextPositions, limits);
}

// ── Reset draft ─────────────────────────────────────────────────────────────

/** A reset draft's rosters (fun reset and the football reset, D8): every drafted player leaves, roster history closes, cached points go to zero. */
export async function clearDraftedRosters(tx: HostedDb, leagueId: string) {
  await tx.delete(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));
  await closeAll(tx, leagueId);
  await tx.update(hostedFranchises).set({ pointsCache: "0" }).where(eq(hostedFranchises.leagueId, leagueId));
}

export async function resetDraft(db: HostedDb, league: League, actorUserId: string) {
  if (!isDraftKind(league.kind ?? "")) throw err("invalid", "This format has no draft");
  // A football league holds one draft and resets it in place, never by deleting it (server/hosted/fb/commish.ts, D8).
  if (isFootballKind(league.kind)) throw err("bad_kind", "Reset a football league's draft from its league page.");
  // WP2: a dynasty draft is reset from its own draft room (startup, rookie, reserve), never this wipe.
  if (league.kind === "dynasty") throw err("bad_kind", "Dynasty leagues cannot reset a draft here.");
  if (league.state === "in_season") {
    // Only while nothing has scored yet for these rosters.
    const rows: Pick<RosterRow, "playerId" | "acquiredAt">[] = await db.select({ playerId: hostedRosters.playerId, acquiredAt: hostedRosters.acquiredAt }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id));
    if (rows.length) {
      const from = etDate(Math.min(...rows.map((r) => new Date(r.acquiredAt).getTime())));
      const scored: Pick<ScoringEventRow, "id">[] = await db.select({ id: hostedScoringEvents.id }).from(ledgerRows())
        .where(and(inArray(hostedScoringEvents.playerId, rows.map((r) => r.playerId)), gte(hostedScoringEvents.gameDate, from))).limit(1);
      if (scored.length) throw err("locked", "The draft cannot be reset once players have scored");
    }
  }
  return db.transaction(async (tx: HostedDb) => {
    const drafts: Pick<DraftRow, "id">[] = await tx.select({ id: hostedDrafts.id }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
    const ids = drafts.map((d) => d.id);
    if (ids.length) {
      await tx.delete(hostedDraftSelections).where(inArray(hostedDraftSelections.draftId, ids));
      await tx.delete(hostedDraftQueues).where(inArray(hostedDraftQueues.draftId, ids));
      await tx.delete(hostedDraftChat).where(inArray(hostedDraftChat.draftId, ids));
      await tx.delete(hostedDraftEvents).where(inArray(hostedDraftEvents.draftId, ids));
      await tx.delete(hostedDrafts).where(inArray(hostedDrafts.id, ids));
    }
    await clearDraftedRosters(tx, league.id);
    if (league.state === "in_season") await tx.update(hostedLeagues).set({ state: "predraft", updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
    // WP8 8.2: a draft reset mid-draft takes the league out of drafting; joins and the schedule form open again.
    if (league.state === "drafting") await transitionLeagueState(tx, league.id, "predraft", actorUserId);
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "draft_reset", payload: { drafts: ids.length } });
    await postSystemMessage(tx, league.id, "The commissioner reset the draft. Rosters are cleared; a new draft can be scheduled from the lobby.");
    return { drafts: ids.length };
  });
}

// ── Close season → league history ───────────────────────────────────────────

/** `line`: the archive line when it is no points total (a head-to-head team's record, rollover.ts finalStandingsRows). */
export type HistoryRow = { rank: number; franchiseId: string; name: string; userId: string | null; total: number | null; line?: string };
/**
 * Close a fun league's season: the standings go into settings.history and the season archive (the champion
 * is what the title banner and history pages read), the state moves to offseason, every member hears who won.
 * The fun worker calls this as "system" once shared/hosted/seasonOver says the season is over;
 * the commissioner's button calls it by hand, with `forced` when the rule disagreed.
 */
export async function closeSeason(db: HostedDb, league: League, actorUserId: string, standings: HistoryRow[], opts: { reason?: string; forced?: boolean; nowMs?: number;
  /** The season's Best Record and Most Points, as the rollover's archive names them (rollover.ts closeLeaders), for a close that has them. */
  leaders?: CloseLeaders } = {}) {
  if (league.state !== "in_season") throw err("invalid", "The season is not in progress");
  const now = opts.nowMs ?? clockNow();
  const seasonYear = Number(league.seasonYear ?? new Date(now).getFullYear());
  const entry = { seasonYear, closedAt: new Date(now).toISOString(), standings, ...(opts.reason ? { reason: opts.reason } : {}), ...(opts.forced ? { forced: true } : {}) };
  const history = withClosedSeason(fieldAt(league.settings, "history"), entry);
  const champion = standings[0] ?? null;
  const patch: Record<string, unknown> = { history };
  // The site pool's prize: record the winner next to the promo so the admin tab can pay and mark it.
  const promo = fieldAt(league.settings, "game", "promo");
  if (champion && isSitePool(league) && promo) {
    patch.game = { ...spreadOf(fieldAt(league.settings, "game")), promo: { ...spreadOf(promo), winner: { franchiseId: champion.franchiseId, name: champion.name, userId: champion.userId, points: champion.total, decidedAt: entry.closedAt } } };
  }
  await patchSettings(db, league.id, patch);
  await db.update(hostedLeagues).set({ state: "offseason", updatedAt: new Date(now) }).where(eq(hostedLeagues.id, league.id));
  await audit(db, league.id, actorUserId, "season_closed", { seasonYear, champion: champion?.name ?? null, reason: opts.reason ?? null, forced: !!opts.forced, auto: actorUserId === "system" });
  // The archive row rollover writes for dynasty leagues, so October titles show on the home page and in history.
  if (await tableExists(db, SEASON_ARCHIVE_TABLE)) {
    const unit = league.kind === "long_ball" ? "ft" : "pts";
    // WP10 10.20: the prize board goes into the archive at every close, as the rollover does for dynasty leagues. Read
    // lazily, as rollover does: prizeBoard reaches recap and rollover, and rollover imports this module.
    const prizes = await import("../prizeBoard").then((m) => m.prizeArchive(db, league)).catch((e: unknown) => { console.warn("[hosted-fun] prize archive:", fieldAt(e, "message") ?? e); return null; });
    await db.insert(hostedSeasonArchive).values({
      leagueId: league.id, season: seasonYear,
      standings: standings.map((s) => ({ rank: s.rank, franchiseId: s.franchiseId, name: s.name, line: s.line ?? (s.total == null ? "" : `${s.total} ${unit}`) })),
      awards: { champion: champion?.franchiseId ?? null, championName: champion?.name ?? null, runnerUp: standings[1]?.franchiseId ?? null, runnerUpName: standings[1]?.name ?? null, playoffChampion: !!champion && fieldAt(league.settings, "playoffs", "champion") === champion.franchiseId, ...(opts.leaders ?? {}), closedBy: actorUserId === "system" ? "auto" : "commissioner", ...(prizes ? { prizes } : {}) },
    }).onConflictDoNothing();
  }
  // The nightly close runs outside any request, so nothing else drops the league's cached reads (Record Book titles,
  // the in-season standings) once it is offseason (history speed pass, Oct 13 2026).
  bumpLeague(league.id);
  const line = actorUserId === "system" ? `${opts.reason ?? "The season is over."} ${champion ? `Champion: ${champion.name}.` : "Final standings are posted."}` : champion ? `Season closed. Champion: ${champion.name}.` : "Season closed.";
  await postSystemMessage(db, league.id, line, { discord: false });
  // Discord: the champion card, unless the playoffs already crowned one.
  if (champion && !fieldAt(league.settings, "playoffs", "champion")) import("../discord").then((d) => d.discordInBackground(d.postChampionCard(db, league.id, { champion: champion.name, seasonYear, top: standings.slice(0, 5).map((s) => ({ name: s.name, place: s.rank })) }))).catch(() => undefined);
  await notifySeasonClosed(db, league.id, { season: seasonYear, championFranchiseId: champion?.franchiseId ?? null, championName: champion?.name ?? null, runnerUpName: standings[1]?.name ?? null, places: standings.map((s) => ({ franchiseId: s.franchiseId, rank: s.rank })), source: "closed" }, now);
  return entry;
}

/** A season's Best Record and Most Points as the archive stores them. */
export interface CloseLeaders { bestRecord: string | null; bestRecordName: string | null; mostPoints: string | null; mostPointsName: string | null }

// ── Delete league ───────────────────────────────────────────────────────────

export async function deleteLeague(db: HostedDb, league: League, actorUserId: string) {
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "Only the league owner can delete it");
  // Football (spec 11.4, D8): delete before the draft completes, then not until the archive; its scoring tables are its own.
  if (isFootballKind(league.kind)) {
    const [draft]: Pick<DraftRow, "status">[] = await db.select({ status: hostedDrafts.status }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
    const problem = outsideRules().deleteProblem({ state: league.state, draftStatus: draft?.status ?? null });
    if (problem) throw err("locked", problem);
    return removeLeague(db, league);
  }
  // A dynasty league that has rolled over reads "predraft" again, but its past seasons are the league's record.
  if ((!league.kind || league.kind === "dynasty") && (await hasPlayedASeason(db, league))) throw err("locked", "A league that has played a season stays as the record. Use a sandbox copy to experiment.");
  if (league.state === "in_season") {
    const scored: Pick<DailyPickRow, "id">[] = await db.select({ id: hostedDailyPicks.id }).from(hostedDailyPicks)
      .where(and(eq(hostedDailyPicks.leagueId, league.id), eq(hostedDailyPicks.status, "scored"))).limit(1);
    const rostered: Pick<RosterRow, "id">[] = await db.select({ id: hostedRosters.id }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)).limit(1);
    if (scored.length || rostered.length) throw err("locked", "A league that has started scoring cannot be deleted");
  }
  return removeLeague(db, league);
}

/**
 * Remove a league and every row it owns, with no checks. Callers decide who may:
 * deleteLeague above (the owner, before scoring) and the admin Directory delete
 *.
 */
export async function removeLeague(db: HostedDb, league: League) {
  await db.transaction(async (tx: HostedDb) => {
    const drafts: Pick<DraftRow, "id">[] = await tx.select({ id: hostedDrafts.id }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id));
    const ids = drafts.map((d) => d.id);
    if (ids.length) {
      // PD10: the drafts' reactions and Live Activities go with them (wipeLeagueRows below no longer sees these drafts).
      await clearDraftScopedRows(tx, ids);
      await tx.delete(hostedDraftSelections).where(inArray(hostedDraftSelections.draftId, ids));
      await tx.delete(hostedDraftQueues).where(inArray(hostedDraftQueues.draftId, ids));
      await tx.delete(hostedDraftChat).where(inArray(hostedDraftChat.draftId, ids));
      await tx.delete(hostedDraftEvents).where(inArray(hostedDraftEvents.draftId, ids));
      await tx.delete(hostedDrafts).where(inArray(hostedDrafts.id, ids));
    }
    for (const t of [hostedRosters, hostedDailyPicks, hostedBoxEntries, hostedBracketPicks, hostedNotifications, hostedLeagueChat, hostedLeagueAudit, hostedFranchises]) {
      await tx.delete(t).where(eq(t.leagueId, league.id));
    }
  });
  // A renewed or renewing league leaves its partner unlinked (WP10 10.10), before its own row goes.
  await unlinkRenewal(db, league);
  // Dynasty leagues carry many more tables (matchups, contracts, lineups, ledgers);
  // the sandbox wipe knows them all and removes the league row last (SCV, Sep 3).
  await wipeLeagueRows(db, league);
  // The number is free again (highest + 1 reuses it); forget this process's number -> id lookup now.
  resetLeagueIdCache(db);
  return { deleted: true };
}

// ── Read feeds ──────────────────────────────────────────────────────────────

async function playerNames(db: HostedDb, ids: string[]) {
  const out = new Map<string, string>();
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (uniq.length === 0) return out;
  try {
    const rows: Pick<PlayerRow, "id" | "name">[] = await db.select({ id: players.id, name: players.name }).from(players).where(inArray(players.id, uniq));
    for (const r of rows) out.set(r.id, r.name);
  } catch { /* players table absent (test db) */ }
  return out;
}

async function leaguePlayerIds(db: HostedDb, leagueId: string): Promise<string[]> {
  const [r, p, b]: [{ id: string }[], { id: string }[], { id: string | null }[]] = await Promise.all([
    db.select({ id: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId)),
    db.select({ id: hostedDailyPicks.playerId }).from(hostedDailyPicks).where(eq(hostedDailyPicks.leagueId, leagueId)),
    db.select({ id: hostedBoxEntries.playerId }).from(hostedBoxEntries).where(eq(hostedBoxEntries.leagueId, leagueId)),
  ]);
  const ids = new Set<string>();
  for (const x of r) ids.add(x.id);
  for (const x of p) ids.add(x.id);
  for (const x of b) if (x.id) ids.add(x.id);
  return Array.from(ids);
}

export type ActivityItem = { at: string; kind: "system" | "pick" | "bomb" | "audit"; text: string; view?: ActivityView };

/**
 * The league's activity. FanRanked's chat lines come only from channels the reader may see: a private channel's
 * lines (trades under review, flags) are the commissioners' alone, and a feed read with no reader leaves them out.
 */
export async function activityFeed(db: HostedDb, leagueId: string, limit = 40, reader?: ChannelReader): Promise<ActivityItem[]> {
  const twoDaysAgo = etDate(clockNow() - 2 * 86_400_000);
  const seen = reader ? (await chatScope(db, reader)).where : await notPrivateLines(db);
  const [sys, auditRows, picks, frs]: [ChatRow[], AuditRow[], DailyPickRow[], Pick<FranchiseRow, "id" | "name">[]] = await Promise.all([
    db.select().from(hostedLeagueChat).where(and(eq(hostedLeagueChat.leagueId, leagueId), eq(hostedLeagueChat.userId, "system"), seen)).orderBy(desc(hostedLeagueChat.createdAt)).limit(limit),
    db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, leagueId)).orderBy(desc(hostedLeagueAudit.createdAt)).limit(limit),
    db.select().from(hostedDailyPicks).where(and(eq(hostedDailyPicks.leagueId, leagueId), eq(hostedDailyPicks.status, "scored"), gte(hostedDailyPicks.gameDate, twoDaysAgo))).orderBy(desc(hostedDailyPicks.resolvedAt)).limit(limit),
    db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)),
  ]);
  const frName = new Map<string, string>(frs.map((f) => [f.id, f.name]));
  const names = await playerNames(db, picks.map((p) => p.playerId));
  const items: ActivityItem[] = [];
  for (const s of sys) items.push({ at: new Date(s.createdAt).toISOString(), kind: "system", text: s.body });
  for (const a of auditRows) {
    const text = AUDIT_TWINS.has(a.action) ? null : auditFeedText(a.action, a.payload);
    if (text != null) items.push({ at: new Date(a.createdAt).toISOString(), kind: "audit", text });
  }
  for (const p of picks) {
    const pts = p.resolvedPoints != null ? Number(p.resolvedPoints) : null;
    items.push({ at: new Date(p.resolvedAt ?? p.updatedAt).toISOString(), kind: "pick", text: `${frName.get(p.franchiseId) ?? "A team"}: ${names.get(p.playerId) ?? "player"} ${pts != null ? `${pts >= 0 ? "+" : ""}${pts % 1 ? pts.toFixed(1) : pts} pts` : "scored"} (${p.gameDate})` });
  }
  items.sort((a, b) => (a.at < b.at ? 1 : -1));
  // One event written twice (two sweeps at once) reads once, on the website and in the app.
  const shown = dropRepeats(items).slice(0, limit);
  const teams = frs.map((f) => String(f.name ?? ""));
  for (const it of shown) it.view = activityView(it.kind, it.text, teams);
  await fillActivityPlayers(db, leagueId, shown.map((it) => it.view!), frName);
  return shown;
}

/** MLB team, position and (for IL news) the owning team, looked up by the names the lines carry. */
async function fillActivityPlayers(db: HostedDb, leagueId: string, views: ActivityView[], frName: Map<string, string>) {
  const names = Array.from(new Set(views.flatMap(viewPlayerNames)));
  if (names.length === 0) return;
  type Hit = { id: string; team: string | null; pos: string | null; age: number | null; owners: string[] };
  const byName = new Map<string, Hit[]>();
  try {
    const rows: Pick<PlayerRow, "id" | "name" | "team" | "positions" | "age" | "birthDate">[] = await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions, age: players.age, birthDate: players.birthDate })
      .from(players).where(inArray(players.name, names));
    const today = etDate(clockNow());
    const owned: Pick<RosterRow, "playerId" | "franchiseId">[] = rows.length ? await db.select({ playerId: hostedRosters.playerId, franchiseId: hostedRosters.franchiseId })
      .from(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), inArray(hostedRosters.playerId, rows.map((r) => r.id)))) : [];
    const ownersOf = new Map<string, string[]>();
    for (const o of owned) ownersOf.set(o.playerId, [...(ownersOf.get(o.playerId) ?? []), frName.get(o.franchiseId) ?? ""].filter(Boolean));
    for (const r of rows) {
      byName.set(r.name, [...(byName.get(r.name) ?? []), { id: r.id, team: r.team || null, pos: r.positions?.[0] ?? null, age: playerAge(r, today), owners: ownersOf.get(r.id) ?? [] }]);
    }
  } catch { return; /* players table absent (test db) */ }
  // Two players can share a name: prefer the one rostered in this league, and skip the badge when still unsure.
  const pick = (name: string): Hit | null => {
    const hits = byName.get(name) ?? [];
    const rostered = hits.filter((h) => h.owners.length);
    if (rostered.length === 1) return rostered[0];
    return hits.length === 1 ? hits[0] : null;
  };
  // Hosted phones: the player's id (a tap opens his card) and age, both additive.
  const fill = (p: ActivityPlayer) => { const h = pick(p.name); if (h) { p.mlbTeam = h.team; p.pos = h.pos; p.playerId = h.id; p.age = h.age; } return h; };
  for (const v of views) {
    if (v.type === "il") { const h = fill(v.player); if (h?.owners.length === 1) v.team = h.owners[0]; }
    if (v.type === "move") [...v.adds, ...v.drops].forEach(fill);
  }
}

export type CorrectionRow = { gameDate: string; playerId: string; playerName: string; stat: string; from: number; to: number };
/** How far back the Scoring Corrections log reaches: three weeks. */
export const CORRECTIONS_DAYS = 21;
export async function correctionsLog(db: HostedDb, leagueId: string, days = CORRECTIONS_DAYS): Promise<CorrectionRow[]> {
  const ids = await leaguePlayerIds(db, leagueId);
  if (ids.length === 0) return [];
  const from = etDate(clockNow() - days * 86_400_000);
  const revs: ScoringEventRow[] = await db.select().from(hostedScoringEvents)
    .where(and(inArray(hostedScoringEvents.playerId, ids), isNotNull(hostedScoringEvents.reversesKey), gte(hostedScoringEvents.gameDate, from), demoCutWhere(),
      // Picked here and not after the limit: a day of live scoring writes more than 200 in-game changes for a league,
      // and they pushed every real correction off the list.
      ne(hostedScoringEvents.value, "0"),                                                                        // a late fill, not a correction
      sql`${hostedScoringEvents.createdAt} >= ${SETTLED_SQL}`)) // after the next morning ET
    .orderBy(desc(hostedScoringEvents.createdAt)).limit(200);
  if (revs.length === 0) return [];
  const corKeys = revs.map((r) => String(r.sourceEventKey).replace(":rev:", ":cor:"));
  const cors: ScoringEventRow[] = await db.select().from(hostedScoringEvents).where(inArray(hostedScoringEvents.sourceEventKey, corKeys));
  const corBy = new Map<string, number>(cors.map((c) => [c.sourceEventKey, Number(c.value)]));
  const names = await playerNames(db, revs.map((r) => r.playerId));
  return correctionRowsForDisplay(revs.map((r) => ({
    gameDate: r.gameDate, playerId: r.playerId, playerName: names.get(r.playerId) ?? r.playerId, stat: r.stat,
    from: -Number(r.value), to: corBy.get(String(r.sourceEventKey).replace(":rev:", ":cor:")) ?? 0,
  })));
}

/**
 * The log in league terms: Statcast keys read as words, and the longest-home-run row is
 * dropped because it moves with the feet row for the same game (one correction showed as two rows). Pure.
 */
export function correctionRowsForDisplay(rows: CorrectionRow[]): CorrectionRow[] {
  return rows.filter((r) => r.stat !== "HR_MAX").map((r) => ({ ...r, stat: STATCAST_LABELS[r.stat] ?? r.stat }));
}

export async function auditTrail(db: HostedDb, leagueId: string, limit = 100) {
  const rows: AuditRow[] = await db.select().from(hostedLeagueAudit).where(eq(hostedLeagueAudit.leagueId, leagueId)).orderBy(desc(hostedLeagueAudit.createdAt)).limit(limit);
  const names = await auditNames(db, leagueId, rows.map((a) => a.payload));
  return rows.map((a) => ({
    at: new Date(a.createdAt).toISOString(), actorUserId: a.actorUserId, action: a.action,
    text: auditLogText(a.action, a.payload, names),
    payload: a.payload ?? null,
  }));
}

/** The team and player names the log's sentences use (shared/hosted/auditText.ts AuditNames), looked up once for the rows read. */
async function auditNames(db: HostedDb, leagueId: string, payloads: unknown[]): Promise<AuditNames> {
  const playerIds = payloads.flatMap((p) => [fieldAt(p, "playerId"), fieldAt(p, "add"), fieldAt(p, "drop")]).filter((x) => typeof x === "string" && x) as string[];
  const [teams, people] = await Promise.all([
    db.select({ id: hostedFranchises.id, name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)) as Promise<{ id: string; name: string | null }[]>,
    playerNames(db, playerIds),
  ]);
  const team = new Map(teams.map((f) => [String(f.id), f.name]));
  return { team: (id) => (id ? team.get(String(id)) ?? null : null), player: (id) => (id ? people.get(String(id)) ?? null : null) };
}

export interface CommishLogRow { at: string; actorUserId: string | null; action: string; text: string; payload: unknown; actor: string }

/**
 * The commissioner log: "FanRanked" for the system, else the person's first name, their display
 * name or username, and their email only when the account has no name at all. Commissioners only: its two routes refuse a member.
 */
export async function commishLog(db: HostedDb, leagueId: string, limit = 100): Promise<CommishLogRow[]> {
  const rows = await auditTrail(db, leagueId, limit);
  const ids = Array.from(new Set(rows.map((r) => r.actorUserId).filter(Boolean))) as string[];
  const names: { id: UserRow["id"]; name: UserRow["firstName"]; email: UserRow["email"] }[] = ids.length ? await db.select({ id: users.id, name: users.firstName, email: users.email }).from(users).where(inArray(users.id, ids)) : [];
  // Read only for the accounts with no first name, which are few.
  const nameless = names.filter((u) => !String(u.name ?? "").trim()).map((u) => u.id);
  const handles: Pick<UserRow, "id" | "displayName" | "username">[] = nameless.length ? await db.select({ id: users.id, displayName: users.displayName, username: users.username }).from(users).where(inArray(users.id, nameless)).catch(() => []) : [];
  const handle = new Map(handles.map((u) => [u.id, managerPick(u)]));
  const by = new Map(names.map((u) => [u.id, String(u.name ?? "").trim() || handle.get(u.id) || u.email || "member"]));
  return rows.map((r) => ({ ...r, actor: r.actorUserId === "system" ? `${siteName()}` : by.get(r.actorUserId) ?? "member" }));
}

export interface RosterEditHit { id: string; name: string; team: string; positions: string[]; taken: boolean; outsidePool: boolean }

/**
 * The roster editor's player search (GET .../fun/roster-edit/search and the app's commissioner tools): up to 20 names
 * that hold `q`, from the season board, inside the league's field (a Playoff Draft's teams, Long Ball's hitters), each
 * with its commissioner position override, whether a team here has him, and (in a league with a player pool) whether he
 * is outside the pool, so the commissioner sees why an add refuses. Fewer than two letters reads nothing.
 */
export async function rosterEditSearch(db: HostedDb, league: { id: string; kind: string | null; settings: unknown; seasonYear?: number | null } & Record<string, unknown>, query: string): Promise<{ players: RosterEditHit[] }> {
  const q = String(query ?? "").trim().toLowerCase();
  if (q.length < 2) return { players: [] };
  const all = await getPlayersWithRankings("season_long");
  const taken = new Set((await db.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)) as Pick<RosterRow, "playerId">[]).map((r) => r.playerId));
  const rosterable = await addOnGame(league.kind)?.rosterable?.(db, league as unknown as GameLeague);
  const lp = isDynasty(league) ? resolvePool(league.settings) : null;
  return {
    players: all
      .filter((p) => String(p.name ?? "").toLowerCase().includes(q))
      .filter((p) => !rosterable || rosterable(p))
      .slice(0, 20).map((p) => ({ id: p.id, name: p.name, team: p.team, positions: positionOverrideOf(league.settings, p.id) ?? p.positions ?? [], taken: taken.has(p.id), outsidePool: !!lp && !playerInLeaguePool(p, lp, poolMovesOf(league.settings)) })),
  };
}
