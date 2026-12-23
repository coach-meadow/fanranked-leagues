/**
 * Notices for the hosted-league events shipped Sep 26 2026 (dues, prizes, FAAB adjustments, claim results,
 * seat swaps, sealed-bid lots, playoff and side-bracket games, salary generation, rollover, contract
 * deadlines, illegal-roster consequences). Each helper writes outbox rows (hosted_notifications); the
 * sender fans every row out to the inbox, email, native and web push and Discord DMs, honoring each
 * member's notifyPrefs. League-wide news goes to league chat through postSystemMessage, which mirrors to
 * the league's Discord feed.
 *
 * Callers stay one line: every helper here swallows its own failures except the ones documented as
 * running inside the caller's transaction, which only insert.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues, hostedFranchises, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { matchupColumns } from "./seasonEngine";
import { enforcementFor, resolveLegalityEnforcement } from "@shared/hosted/legalityEnforcement";
import { teamTag } from "./actingFranchise";
import { playerNamesFor } from "./transactions";
import { etDate, etWallMs, fmtEtDate } from "@shared/hosted/etTime";
import { keepersSaved } from "@shared/hosted/keeperCost";
import { payoutEmailLine } from "@shared/hosted/duesCollection";
import { changedByWords, commissionerUserIds } from "@shared/hosted/commissioners";
import { draftRoomPathFor, leagueNoticePath } from "@shared/hosted/funRules";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { championOf, survivorsOf } from "@shared/hosted/guillotine";
import type { KeeperReminderValues } from "@shared/hosted/keeperBoards";
import { fieldAt } from "@shared/hosted/jsonRead";
import type { HostedDb } from "./core/db";
import { leagueById, teamManagersOf } from "./rows";
import { messageOf } from "./core/errors";

const leagueLink = leagueNoticePath;
const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2)}`;

type Franchise = { id: string; name: string | null; userId: string | null };
/** The league columns a notice reads. `settings` is jsonb with no schema: read it through its owners or jsonRead. */
type LeagueRow = Pick<typeof hostedLeagues.$inferSelect, "id" | "name" | "kind" | "commissionerUserId" | "seasonYear"> & { settings: unknown };
/** An outbox row as the once-only checks read it: who it went to and what it said. */
type SentRow = { userId: string; payload: unknown };
type MatchupRow = Pick<typeof hostedMatchups.$inferSelect, "id" | "franchiseA" | "franchiseB" | "startsOn" | "endsOn" | "playoffRound" | "bracket">;
/** The team a sent notice was for: the franchise it was tagged with, else the member it went to. */
const sentFor = (r: SentRow): unknown => fieldAt(r.payload, "forFranchiseId") ?? r.userId;

async function franchiseRow(db: HostedDb, leagueId: string, franchiseId: string): Promise<Franchise | null> {
  const [f]: Franchise[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises)
    .where(and(eq(hostedFranchises.id, franchiseId), eq(hostedFranchises.leagueId, leagueId)));
  return f ?? null;
}

async function leagueRow(db: HostedDb, leagueId: string): Promise<LeagueRow | null> {
  const [l]: LeagueRow[] = await db.select({ id: hostedLeagues.id, name: hostedLeagues.name, kind: hostedLeagues.kind, settings: hostedLeagues.settings, commissionerUserId: hostedLeagues.commissionerUserId, seasonYear: hostedLeagues.seasonYear })
    .from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return l ?? null;
}

/** One outbox row for a team's manager, tagged with the team for a manager who runs several. */
export async function notifyTeam(db: HostedDb, leagueId: string, f: Franchise, type: string, payload: Record<string, unknown>, opts: { draftId?: string | null; nowMs?: number; sendAtMs?: number } = {}): Promise<boolean> {
  if (!f.userId) return false;
  const tag = await teamTag(db, leagueId, f);
  await db.insert(hostedNotifications).values({
    userId: f.userId, leagueId, draftId: opts.draftId ?? null, type,
    // `sendAtMs`: a notice written by a night job that should reach the member in the day (the keeper reminder).
    payload: { ...tag, teamName: f.name, ...payload }, scheduledAt: new Date(opts.sendAtMs ?? opts.nowMs ?? clockNow()),
  });
  return true;
}

/**
 * A public room closed at its fill deadline: every member seated in it gets one
 * email and push, inside the close's transaction, so a rerun of the job sends nothing twice. Returns the rows queued.
 */
export async function notifyRoomClosedTx(tx: HostedDb, league: { id: string }, notice: { subject: string; line: string }, nowMs: number): Promise<number> {
  const fr: { userId: string | null }[] = await tx.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const members = Array.from(new Set(fr.map((f) => f.userId).filter((u): u is string => !!u)));
  if (!members.length) return 0;
  await tx.insert(hostedNotifications).values(members.map((userId) => ({
    userId, leagueId: league.id, draftId: null, type: "room_closed",
    payload: { ...notice, url: leagueLink(league.id, "league") }, scheduledAt: new Date(nowMs),
  })));
  return members.length;
}

async function chat(db: HostedDb, leagueId: string, line: string) {
  const { postSystemMessage } = await import("./fun/onboarding");
  await postSystemMessage(db, leagueId, line).catch(() => {});
}

const safely = async <T>(label: string, fn: () => Promise<T>): Promise<T | null> => {
  try { return await fn(); } catch (e: unknown) { console.warn(`[notify-events] ${label}:`, messageOf(e)); return null; }
};

// ── Dues ─────────────────────────────────────────────────────────────────────

/** Pro for the Whole League: the commissioner gave them a seat, so each person hears it, and until when. */
export function notifyLeagueProGranted(db: HostedDb, leagueId: string, userIds: string[], endsAt: Date, nowMs = clockNow()) {
  return safely("league pro", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league || userIds.length === 0) return 0;
    const payload = { leagueName: league.name, until: fmtEtDate(endsAt), url: "/supporter" };
    await db.insert(hostedNotifications).values(userIds.map((userId) => ({ userId, leagueId, draftId: null, type: "league_pro_granted", payload, scheduledAt: new Date(nowMs) })));
    return userIds.length;
  });
}

/** Dues marked paid: the team's manager gets a receipt; a card payment also tells the commissioner. */
export function notifyDuesPaid(db: HostedDb, leagueId: string, franchiseId: string, season: number, method: "manual" | "stripe" | "partner", nowMs = clockNow()) {
  return safely("dues paid", async () => {
    const [league, f] = await Promise.all([leagueRow(db, leagueId), franchiseRow(db, leagueId, franchiseId)]);
    if (!league || !f) return 0;
    const payload = { season: String(season), leagueName: league.name, method, url: leagueLink(leagueId) };
    let n = (await notifyTeam(db, leagueId, f, "dues_paid", payload, { nowMs })) ? 1 : 0;
    if (method === "stripe" && league.commissionerUserId && league.commissionerUserId !== f.userId) {
      await db.insert(hostedNotifications).values({ userId: league.commissionerUserId, leagueId, draftId: null, type: "dues_paid", payload: { ...payload, teamName: f.name, forCommissioner: true }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

/** A part payment the commissioner recorded: the manager hears what was logged and what is left. */
export function notifyDuesPayment(db: HostedDb, leagueId: string, franchiseId: string, season: number, paid: number, total: number, of: number, nowMs = clockNow()) {
  return safely("dues payment", async () => {
    const [league, f] = await Promise.all([leagueRow(db, leagueId), franchiseRow(db, leagueId, franchiseId)]);
    if (!league || !f) return false;
    return notifyTeam(db, leagueId, f, "dues_payment", { season: String(season), leagueName: league.name, paid, total, owed: Math.max(0, Math.round((of - total) * 100) / 100), url: leagueLink(leagueId) }, { nowMs });
  });
}

// ── Prizes ───────────────────────────────────────────────────────────────────

/** The commissioner named a side-prize winner: the winner hears it and the league chat gets a line. */
export function notifyPrizeWinner(db: HostedDb, leagueId: string, prize: { id: string; name: string; amount?: number | null }, franchiseId: string | null, nowMs = clockNow()) {
  return safely("prize winner", async () => {
    if (!franchiseId) return false;
    const [league, f] = await Promise.all([leagueRow(db, leagueId), franchiseRow(db, leagueId, franchiseId)]);
    if (!league || !f) return false;
    await chat(db, leagueId, `${f.name ?? "A team"} won the ${prize.name} prize.`);
    return notifyTeam(db, leagueId, f, "prize_won", { prizeId: prize.id, prizeName: prize.name, amount: prize.amount ?? null, leagueName: league.name, url: leagueLink(leagueId) }, { nowMs });
  });
}

/** A prize marked paid (a record; no money moves here): its winner gets a receipt. */
export function notifyPrizePaid(db: HostedDb, leagueId: string, prizeId: string, nowMs = clockNow()) {
  return safely("prize paid", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return false;
    const { prizeBoard } = await import("./prizeBoard");
    const full = await leagueById(db, leagueId);
    const board = await prizeBoard(db, full);
    const line = board.prizes.find((p) => p.id === prizeId);
    if (!line?.winnerFranchiseId) return false;
    const f = await franchiseRow(db, leagueId, line.winnerFranchiseId);
    if (!f) return false;
    return notifyTeam(db, leagueId, f, "prize_paid", { prizeId, prizeName: line.name, amount: Number(line.amountDue) || null, leagueName: league.name, url: leagueLink(leagueId) }, { nowMs });
  });
}

// ── FAAB ─────────────────────────────────────────────────────────────────────

/**
 * A commissioner FAAB adjustment: the team's manager hears the amount and balance; the chat gets a line. `chat: false`:
 * no chat line, where the caller posts one line for many teams (the rollover's Extra FAAB by Finish).
 */
export function notifyFaabAdjusted(db: HostedDb, leagueId: string, franchiseId: string, adj: { amount: number; season: number; reason: string | null; remaining: number }, nowMs = clockNow(), opts: { chat?: boolean } = {}) {
  return safely("faab adjusted", async () => {
    const [league, f] = await Promise.all([leagueRow(db, leagueId), franchiseRow(db, leagueId, franchiseId)]);
    if (!league || !f) return false;
    const which = adj.season !== Number(league.seasonYear) ? ` of ${adj.season} FAAB` : " FAAB";
    if (opts.chat !== false) await chat(db, leagueId, `The commissioner ${adj.amount > 0 ? "gave" : "took"} ${money(Math.abs(adj.amount))}${which} ${adj.amount > 0 ? "to" : "from"} ${f.name ?? "a team"}${adj.reason ? `: ${adj.reason}` : "."}`);
    return notifyTeam(db, leagueId, f, "faab_adjusted", { amount: adj.amount, season: adj.season, reason: adj.reason, remaining: adj.remaining, leagueName: league.name, url: leagueLink(leagueId, "league") }, { nowMs });
  });
}

// ── Draft room ───────────────────────────────────────────────────────────────

/**
 * Seat swap (runs inside the caller's transaction): both managers hear their new first-round slot. The rows
 * carry no draftId so a clock change never supersedes them.
 */
export async function notifySeatSwapTx(tx: HostedDb, draft: { id: string; leagueId: string; draftOrder: string[] }, a: string, b: string, nowMs: number) {
  const order = draft.draftOrder;
  const rows: Franchise[] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(inArray(hostedFranchises.id, [a, b]));
  const room = draftRoomPathFor((await leagueRow(tx, draft.leagueId)) ?? {}, draft.id); // NOTIF-5: football rooms live under /football
  for (const f of rows) {
    const other = rows.find((x) => x.id !== f.id);
    await notifyTeam(tx, draft.leagueId, f, "draft_seat_swapped", { slot: order.indexOf(f.id) + 1, withTeam: other?.name ?? null, draftUrl: room, url: room }, { nowMs });
  }
}

/** draft_reopened (DRAFT-6): the commissioner's Undo took back a pick after the draft completed; keyed on that pick. */
export type DraftLifecycleType = "draft_started" | "draft_paused" | "draft_resumed" | "draft_complete" | "draft_reopened";

/**
 * A draft started, paused, resumed or finished (WP4 4.3; runs inside the caller's transaction): every seated
 * manager of the draft hears it, except the one who did it. Deduped on the outbox per draft, type and `key`
 * (the pick a pause or resume landed on; nothing for start and finish), so a retried start, a replayed tick or a
 * finish after an undo never double-sends, while a pause at a later pick still goes out. Rows carry the draftId
 * for the room link; only the clock notice types are ever superseded by a clock change.
 */
export async function notifyDraftLifecycleTx(
  tx: HostedDb,
  draft: { id: string; leagueId: string; draftOrder: unknown; type?: string | null; format?: string | null },
  type: DraftLifecycleType,
  opts: { nowMs: number; actorUserId?: string | null; key?: string | number | null; extra?: Record<string, unknown> },
): Promise<number> {
  const order = Array.isArray(draft.draftOrder) ? (draft.draftOrder as string[]) : [];
  if (!order.length) return 0;
  const league = await leagueRow(tx, draft.leagueId);
  if (!league) return 0;
  const key = opts.key == null ? "" : String(opts.key);
  const sent: { userId: string }[] = await tx.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
    .where(and(eq(hostedNotifications.draftId, draft.id), eq(hostedNotifications.type, type), sql`coalesce(${hostedNotifications.payload}->>'key', '') = ${key}`));
  const done = new Set<string>(sent.map((r) => r.userId));
  if (opts.actorUserId) done.add(opts.actorUserId);
  const rows: Franchise[] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(inArray(hostedFranchises.id, order));
  let n = 0;
  for (const f of rows) {
    if (!f.userId || done.has(f.userId)) continue;
    done.add(f.userId);
    await tx.insert(hostedNotifications).values({
      userId: f.userId, leagueId: draft.leagueId, draftId: draft.id, type,
      payload: { key, leagueName: league.name, draftType: draft.type ?? null, format: draft.format ?? "snake", ...(opts.extra ?? {}), url: draftRoomPathFor(league, draft.id) },
      scheduledAt: new Date(opts.nowMs),
    });
    n++;
  }
  return n;
}

/**
 * Sealed-bid lot settled (runs inside the caller's transaction): every team that bid hears the result, since
 * nobody could watch the bidding. The winner pays its own bid.
 */
export async function notifySealedLotTx(tx: HostedDb, draft: { id: string; leagueId: string }, lot: { playerId: string; leader: string; price: number; maxBids: Record<string, number>; bidOrder: string[] }, playerName: string | null, nowMs: number) {
  const bidders = Array.from(new Set([lot.leader, ...(lot.bidOrder ?? []), ...Object.keys(lot.maxBids ?? {})]));
  if (!bidders.length) return;
  const rows: Franchise[] = await tx.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(inArray(hostedFranchises.id, bidders));
  const winner = rows.find((f) => f.id === lot.leader);
  const room = draftRoomPathFor((await leagueRow(tx, draft.leagueId)) ?? {}, draft.id); // NOTIF-5
  for (const f of rows) {
    const won = f.id === lot.leader;
    await notifyTeam(tx, draft.leagueId, f, won ? "auction_lot_won" : "auction_lot_lost", {
      playerId: lot.playerId, playerName, price: lot.price, myBid: Number(lot.maxBids?.[f.id] ?? 0) || null, winnerName: winner?.name ?? null, url: room,
    }, { nowMs });
  }
}

/**
 * A scheduled draft did not start (WP4 4.2): the commissioner and every co-commissioner hear why, once per draft
 * and start time (a reschedule that fails again is news again). Swallows its own failures; the worker's record
 * of the error in settings.draftStart never depends on it.
 */
export function notifyDraftStartFailed(db: HostedDb, league: { id: string; name: string; kind?: string | null; commissionerUserId: string; settings: unknown }, draft: { id: string; scheduledAt: Date | string | null }, error: { code: string; message: string }, nowMs = clockNow()) {
  return safely("draft start failed", async () => {
    const scheduledAt = draft.scheduledAt ? new Date(draft.scheduledAt).toISOString() : null;
    const coList = fieldAt(league.settings, "commissioners", "co");
    const co: string[] = Array.isArray(coList) ? coList : [];
    const targets = Array.from(new Set([league.commissionerUserId, ...co].filter(Boolean)));
    const sent: { userId: string }[] = await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.draftId, draft.id), eq(hostedNotifications.type, "draft_start_failed"), sql`coalesce(${hostedNotifications.payload}->>'scheduledAt', '') = ${scheduledAt ?? ""}`));
    const done = new Set<string>(sent.map((r) => r.userId));
    let n = 0;
    for (const userId of targets) {
      if (done.has(userId)) continue;
      await db.insert(hostedNotifications).values({
        userId, leagueId: league.id, draftId: draft.id, type: "draft_start_failed",
        payload: { leagueName: league.name, kind: league.kind ?? null, scheduledAt, code: error.code, message: error.message, url: leagueLink(league.id, "draft") }, scheduledAt: new Date(nowMs),
      });
      n++;
    }
    return n;
  });
}

// ── Playoffs, toilet bowl and placement games ────────────────────────────────

const PLACE = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/** "the playoffs", "the toilet bowl", "the game for 3rd place", "the consolation bracket". */
export function bracketPhrase(bracket: string | null | undefined): string {
  if (!bracket) return "the playoffs";
  if (bracket === "toilet") return "the toilet bowl";
  if (bracket === "consolation") return "the consolation bracket";
  const m = /^place(\d+)$/.exec(bracket);
  return m ? `the game for ${PLACE(Number(m[1]))} place` : "the playoffs";
}

/**
 * Every scheduled playoff, consolation, toilet-bowl or placement matchup whose teams have not heard about it:
 * each manager learns the opponent, the bracket and the dates. Deduped on the matchup id, so the nightly job can
 * call it after every start or advance.
 */
export function notifyPlayoffMatchups(db: HostedDb, leagueId: string, nowMs = clockNow()) {
  return safely("playoff matchups", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const ms = (await db.select(await matchupColumns(db)).from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, leagueId), isNotNull(hostedMatchups.playoffRound), eq(hostedMatchups.status, "scheduled")))) as MatchupRow[];
    if (!ms.length) return 0;
    const sent: SentRow[] = await db.select({ payload: hostedNotifications.payload, userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "playoff_matchup")));
    const done = new Set<string>(sent.map((r) => `${fieldAt(r.payload, "matchupId")}:${sentFor(r)}`));
    const fr: Franchise[] = await teamManagersOf(db, leagueId);
    const byId = new Map(fr.map((f) => [f.id, f]));
    let n = 0;
    for (const m of ms) {
      for (const [me, them] of [[m.franchiseA, m.franchiseB], [m.franchiseB, m.franchiseA]] as [string | null, string | null][]) {
        const f = me ? byId.get(me) : null;
        if (!f?.userId || done.has(`${m.id}:${f.id}`)) continue;
        await notifyTeam(db, leagueId, f, "playoff_matchup", {
          matchupId: m.id, round: m.playoffRound, bracket: m.bracket ?? null, bracketLabel: bracketPhrase(m.bracket), opponent: them ? byId.get(them)?.name ?? "a team" : null,
          startsOn: String(m.startsOn), endsOn: String(m.endsOn), leagueName: league.name, url: leagueLink(leagueId, "league"),
        }, { nowMs });
        n++;
      }
    }
    return n;
  });
}

/** Chat lines for what the side brackets decided or set this round. */
export function sideBracketLines(r: PlayoffStep, names: Map<string, string>): string[] {
  const out: string[] = [];
  if (r.toiletBowlLoser) out.push(`${names.get(r.toiletBowlLoser) ?? "A team"} lost the toilet bowl.`);
  if (!r.round && ((r.toiletMatchups ?? 0) > 0 || (r.placeMatchups ?? 0) > 0)) {
    const parts = [(r.placeMatchups ?? 0) > 0 ? "placement games" : null, (r.toiletMatchups ?? 0) > 0 ? "the next toilet bowl round" : null].filter(Boolean);
    out.push(`The ${parts.join(" and ")} ${parts.length > 1 || (r.placeMatchups ?? 0) > 0 ? "are" : "is"} set. Each team has its opponent.`);
  }
  return out;
}

/** What a playoff start or advance reports about the side brackets (the engine's result carries more). */
export type PlayoffStep = { round?: number | null; toiletBowlLoser?: string | null; toiletMatchups?: number; placeMatchups?: number };

/** After a nightly start or advance: side-bracket chat lines, then every new playoff game to its managers. */
export function afterPlayoffStep(db: HostedDb, leagueId: string, r: PlayoffStep | null | undefined, nowMs = clockNow()) {
  return safely("playoff step", async () => {
    if (r && (r.toiletBowlLoser || r.toiletMatchups || r.placeMatchups)) {
      const fr: Franchise[] = await teamManagersOf(db, leagueId);
      for (const line of sideBracketLines(r, new Map(fr.map((f) => [f.id, f.name ?? "Team"])))) await chat(db, leagueId, line);
    }
    return notifyPlayoffMatchups(db, leagueId, nowMs);
  });
}

// ── Salaries, rollover and contracts ─────────────────────────────────────────

/** Generate Salaries applied: one chat line, and each manager hears his team's new payroll. */
export function notifySalariesSet(db: HostedDb, leagueId: string, rows: { franchiseId: string; salary: number }[], unit: string, nowMs = clockNow(), line?: string) {
  return safely("salaries set", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league || !rows.length) return 0;
    const byTeam = new Map<string, { count: number; total: number }>();
    for (const r of rows) { const t = byTeam.get(r.franchiseId) ?? { count: 0, total: 0 }; t.count++; t.total += Number(r.salary) || 0; byTeam.set(r.franchiseId, t); }
    await chat(db, leagueId, line ?? `The commissioner set salaries for ${rows.length} rostered player${rows.length === 1 ? "" : "s"}. Every team's payroll is on the cap sheet.`);
    const fr: Franchise[] = await teamManagersOf(db, leagueId);
    let n = 0;
    for (const f of fr) {
      const t = byTeam.get(f.id);
      if (!t) continue;
      if (await notifyTeam(db, leagueId, f, "salaries_set", { count: t.count, total: Math.round(t.total * 100) / 100, unit: unit || "$", leagueName: league.name, url: leagueLink(leagueId, "team") }, { nowMs })) n++;
    }
    return n;
  });
}

/** The league rolled over: every seated manager hears the new season opened (once per season). */
export function notifySeasonRolledOver(db: HostedDb, leagueId: string, info: { season: number; nextSeason: number; released: number; championName?: string | null }, nowMs = clockNow()) {
  return safely("rollover", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const fr: Franchise[] = await teamManagersOf(db, leagueId);
    const sent: { userId: string }[] = await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "season_rolled_over"), sql`${hostedNotifications.payload}->>'nextSeason' = ${String(info.nextSeason)}`));
    const done = new Set<string>(sent.map((r) => r.userId));
    let n = 0;
    for (const f of fr) {
      if (!f.userId || done.has(f.userId)) continue;
      done.add(f.userId);
      await db.insert(hostedNotifications).values({ userId: f.userId, leagueId, draftId: null, type: "season_rolled_over", payload: { season: info.season, nextSeason: String(info.nextSeason), released: info.released, championName: info.championName ?? null, leagueName: league.name, url: leagueLink(leagueId, "league") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

/**
 * The season is decided: every seated manager hears who won and where they finished, once per
 * season; the champion's manager also gets the title notice. Fun leagues send it from closeSeason, dynasty
 * leagues when the bracket crowns a champion (the rollover notice follows later).
 */
export function notifySeasonClosed(db: HostedDb, leagueId: string, info: { season: number; championFranchiseId: string | null; championName: string | null; runnerUpName?: string | null; places?: { franchiseId: string; rank: number }[]; source: "closed" | "playoffs" }, nowMs = clockNow()) {
  return safely("season closed", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const fr: Franchise[] = await teamManagersOf(db, leagueId);
    const sent: { userId: string }[] = await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "season_closed"), sql`${hostedNotifications.payload}->>'season' = ${String(info.season)}`));
    const done = new Set<string>(sent.map((r) => r.userId));
    const rank = new Map((info.places ?? []).map((p) => [p.franchiseId, p.rank]));
    const teams = fr.length;
    const payoutNote = payoutEmailLine(league.settings);
    let n = 0;
    for (const f of fr) {
      if (!f.userId || done.has(f.userId)) continue;
      done.add(f.userId);
      const place = rank.get(f.id) ?? null;
      await db.insert(hostedNotifications).values({ userId: f.userId, leagueId, draftId: null, type: "season_closed", payload: { season: String(info.season), leagueName: league.name, championName: info.championName, runnerUpName: info.runnerUpName ?? null, place, teams, source: info.source, payoutNote, url: leagueLink(leagueId, "league") }, scheduledAt: new Date(nowMs) });
      n++;
      if (info.championFranchiseId && f.id === info.championFranchiseId) {
        await db.insert(hostedNotifications).values({ userId: f.userId, leagueId, draftId: null, type: "champion", payload: { season: String(info.season), leagueName: league.name, teamName: f.name, payoutNote, url: leagueLink(leagueId, "league") }, scheduledAt: new Date(nowMs) });
        n++;
      }
    }
    return n;
  });
}

/** A renewed league: the managers carried into the new season's league hear it exists. */
export function notifyLeagueRenewed(db: HostedDb, newLeagueId: string, info: { fromName: string; fromSeason: number; seasonYear: number }, nowMs = clockNow()) {
  return safely("league renewed", async () => {
    const league = await leagueRow(db, newLeagueId);
    if (!league) return 0;
    const fr: Franchise[] = await teamManagersOf(db, newLeagueId);
    const sent: { userId: string }[] = await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, newLeagueId), eq(hostedNotifications.type, "league_renewed")));
    const done = new Set<string>(sent.map((r) => r.userId));
    let n = 0;
    for (const f of fr) {
      if (!f.userId || done.has(f.userId)) continue;
      done.add(f.userId);
      await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: newLeagueId, draftId: null, type: "league_renewed", payload: { leagueName: league.name, seasonYear: String(info.seasonYear), fromName: info.fromName, fromSeason: String(info.fromSeason), teamName: f.name, url: leagueLink(newLeagueId, "draft") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

// ── WP7: rollover failures and the keeper deadline ───────────────────────────

/**
 * A scheduled rollover failed (WP7 7.3): the commissioner and every co-commissioner hear why, once per league
 * per day (the nightly job retries, so the same error is not repeated every night in a new notice).
 */
export function notifyRolloverFailed(db: HostedDb, leagueId: string, info: { season: number; message: string }, nowMs = clockNow()) {
  return safely("rollover failed", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const date = etDate(nowMs);
    const sent: { id: string }[] = await db.select({ id: hostedNotifications.id }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "rollover_failed"), sql`${hostedNotifications.payload}->>'date' = ${date}`)).limit(1);
    if (sent.length) return 0;
    let n = 0;
    for (const userId of commissionerUserIds(league)) {
      await db.insert(hostedNotifications).values({ userId, leagueId, draftId: null, type: "rollover_failed", payload: { date, season: String(info.season), message: info.message, leagueName: league.name, url: leagueLink(leagueId, "settings") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

/**
 * The nightly keeper cut failed at the deadline: the commissioner and every co-commissioner hear why, once per league per
 * day, as a failed rollover does (the nightly job retries the cut, so the same error is not repeated every night).
 */
export function notifyKeeperCutFailed(db: HostedDb, leagueId: string, info: { season: number; message: string }, nowMs = clockNow()) {
  return safely("keeper cut failed", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const date = etDate(nowMs);
    const sent: { id: string }[] = await db.select({ id: hostedNotifications.id }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "keeper_cut_failed"), sql`${hostedNotifications.payload}->>'date' = ${date}`)).limit(1);
    if (sent.length) return 0;
    let n = 0;
    for (const userId of commissionerUserIds(league)) {
      await db.insert(hostedNotifications).values({ userId, leagueId, draftId: null, type: "keeper_cut_failed", payload: { date, season: String(info.season), message: info.message.slice(0, 300), leagueName: league.name, url: leagueLink(leagueId, "settings") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

/**
 * Teams with no saved keepers (KE1, Dec 4 2026): the commissioner and every co-commissioner hear which teams a keeper
 * lock would empty, by email and push. `phase` "before": the deadline is days away (the caller picks the days).
 * "held": the deadline passed and the nightly lock waited rather than release those rosters, told once a day while it
 * waits, as a failed cut is. Once per league, phase and day either way. keeperCost.keepersUnsavedCopy words it.
 */
export function notifyKeepersUnsaved(db: HostedDb, leagueId: string, info: { season: number; phase: "before" | "held"; deadlineText: string; teams: { name: string; hasManager: boolean }[] }, nowMs = clockNow()) {
  return safely("keepers unsaved", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league || !info.teams.length) return 0;
    const date = etDate(nowMs);
    const sent: { id: string }[] = await db.select({ id: hostedNotifications.id }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "keepers_unsaved"), sql`${hostedNotifications.payload}->>'date' = ${date}`, sql`${hostedNotifications.payload}->>'phase' = ${info.phase}`)).limit(1);
    if (sent.length) return 0;
    let n = 0;
    for (const userId of commissionerUserIds(league)) {
      await db.insert(hostedNotifications).values({
        userId, leagueId, draftId: null, type: "keepers_unsaved",
        payload: { date, season: String(info.season), phase: info.phase, deadline: info.deadlineText, teams: info.teams.map((t) => ({ name: t.name, hasManager: t.hasManager })), leagueName: league.name, url: leagueLink(leagueId, "settings") },
        scheduledAt: new Date(daytimeMs(nowMs)),
      });
      n++;
    }
    return n;
  });
}

/**
 * A league import's background job failed, and so did its automatic retry (F28, Dec 3 2026): the commissioner and every
 * co-commissioner hear it once, by email and push, never in the league chat. The caller sends it once per failed retry.
 */
export function notifyImportFailed(db: HostedDb, leagueId: string, info: { provider: string; message: string }, nowMs = clockNow()) {
  return safely("import failed", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    let n = 0;
    for (const userId of commissionerUserIds(league)) {
      await db.insert(hostedNotifications).values({ userId, leagueId, draftId: null, type: "import_failed", payload: { provider: info.provider, message: info.message.slice(0, 300), leagueName: league.name, url: leagueLink(leagueId, "settings") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

/**
 * A Fantrax Helper run's data is in: the import it started finished. The commissioner and every
 * co-commissioner hear it once, by email and push, with what it brought, every setting Fantrax's rules changed and any
 * players moved (shared/hosted/fantraxHelper.ts helperFinishedNotice words it). The member who ran the Helper is told
 * only as a commissioner. The caller sends it once per Helper run.
 */
export function notifyHelperFinished(db: HostedDb, leagueId: string, info: { brought: string[]; changes: { label: string; from: string; to: string }[]; seated: string[] }, nowMs = clockNow()) {
  return safely("helper finished", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    let n = 0;
    for (const userId of commissionerUserIds(league)) {
      await db.insert(hostedNotifications).values({ userId, leagueId, draftId: null, type: "helper_finished", payload: { leagueName: league.name, brought: info.brought, changes: info.changes, seated: info.seated, url: leagueLink(leagueId, "league") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

/** Per-team outcome of a keeper cut, as applyKeeperCuts reports it. */
export type KeeperCutTeam = { franchiseId: string; released: number; keptNames: string[] };

/**
 * Keepers locked at the deadline (WP7 7.4): every seated manager hears how many of his players went back to
 * the pool and who stayed, once per season per team.
 */
export function notifyKeepersLocked(db: HostedDb, leagueId: string, info: { season: number; teams: KeeperCutTeam[] }, nowMs = clockNow()) {
  return safely("keepers locked", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league || !info.teams.length) return 0;
    const sent: SentRow[] = await db.select({ payload: hostedNotifications.payload, userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "keepers_locked"), sql`${hostedNotifications.payload}->>'season' = ${String(info.season)}`));
    const done = new Set<string>(sent.map((r) => String(sentFor(r))));
    const fr: Franchise[] = await teamManagersOf(db, leagueId);
    let n = 0;
    for (const t of info.teams) {
      const f = fr.find((x) => x.id === t.franchiseId);
      if (!f?.userId || done.has(f.id)) continue;
      const kept = t.keptNames.length ? `${t.keptNames.join(", ")}.` : "nobody.";
      if (await notifyTeam(db, leagueId, f, "keepers_locked", { season: String(info.season), released: t.released, kept: t.keptNames.length, keptNames: t.keptNames, text: kept, leagueName: league.name, url: leagueLink(leagueId, "team") }, { nowMs })) n++;
    }
    return n;
  });
}

// ── WP10: One and Done days, week previews and unscored weeks ────────────────

/** YYYY-MM-DD of a date column, whether the driver hands back a string or a Date. */
const dayOf = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").slice(0, 10));

/**
 * The alternate replaced the primary at lock (WP10 10.1): the team's manager hears which player is in and which
 * was not used. Called once per pick by the lock step, so the pick id is the natural key.
 */
export function notifyPickSwapped(db: HostedDb, leagueId: string, pick: { id: string; franchiseId: string; gameDate: unknown; slot: string; primaryPlayerId: string; altPlayerId: string }, nowMs = clockNow()) {
  return safely("pick swapped", async () => {
    const [league, f] = await Promise.all([leagueRow(db, leagueId), franchiseRow(db, leagueId, pick.franchiseId)]);
    if (!league || !f) return false;
    const names = await playerNamesFor(db, [pick.primaryPlayerId, pick.altPlayerId]);
    const date = dayOf(pick.gameDate);
    return notifyTeam(db, leagueId, f, "pick_locked_swapped", {
      pickId: pick.id, date, slot: pick.slot, primaryPlayerId: pick.primaryPlayerId, altPlayerId: pick.altPlayerId,
      primaryName: names[pick.primaryPlayerId] ?? pick.primaryPlayerId, altName: names[pick.altPlayerId] ?? pick.altPlayerId,
      leagueName: league.name, url: leagueLink(leagueId, "today"),
    }, { nowMs });
  });
}

/** What a team scored on one day, as resolveDay reports it. */
export type DayScoredTeam = { franchiseId: string; points: number; picks: number; text?: string | null };

/**
 * A day resolved for a team (WP10 10.1): the manager hears the day's points once per date, however many times the
 * worker re-resolves the day. Push by default, email only when the member turned recap emails on (notifyPrefs).
 */
export function notifyDayScored(db: HostedDb, leagueId: string, gameDate: string, teams: DayScoredTeam[], nowMs = clockNow()) {
  return safely("day scored", async () => {
    if (!teams.length) return 0;
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const sent: SentRow[] = await db.select({ payload: hostedNotifications.payload, userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "day_scored"), sql`${hostedNotifications.payload}->>'date' = ${gameDate}`));
    const done = new Set<string>(sent.map((r) => String(sentFor(r))));
    const fr: Franchise[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises)
      .where(and(eq(hostedFranchises.leagueId, leagueId), inArray(hostedFranchises.id, teams.map((t) => t.franchiseId))));
    let n = 0;
    for (const t of teams) {
      const f = fr.find((x) => x.id === t.franchiseId);
      if (!f?.userId || done.has(f.id) || done.has(f.userId)) continue;
      done.add(f.id);
      if (await notifyTeam(db, leagueId, f, "day_scored", { date: gameDate, points: Math.round(t.points * 100) / 100, picks: t.picks, text: t.text ?? null, leagueName: league.name, url: leagueLink(leagueId, "league") }, { nowMs })) n++;
    }
    return n;
  });
}

/** One side of a week's pairing: the team, who it plays (null on a bye) and both records as "W-L-T". */
export type WeekPreviewPair = { franchiseId: string; opponentFranchiseId: string | null; myRecord?: string | null; opponentRecord?: string | null };

/** "A, B, C and 4 more" for a week with several opponents; a short list reads "A, B and C". */
export function weekPreviewOpponents(names: string[], shown = 3): string {
  if (names.length <= shown) return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
  return `${names.slice(0, shown).join(", ")} and ${names.length - shown} more`;
}

/**
 * A notice keyed by week belongs to this season (KE4, Nov 21 2026): weeks are numbered from 1 again every season, so a
 * once-per-week check reads only this season's rows. Rows carry payload.season; an older row counts when it was written
 * in the season's year.
 */
export function seasonNoticeWhere(seasonYear: number) {
  return sql`(${hostedNotifications.payload}->>'season' = ${String(seasonYear)} or (${hostedNotifications.payload}->>'season' is null and ${hostedNotifications.scheduledAt} >= ${new Date(`${seasonYear}-01-01T00:00:00Z`)}))`;
}

/**
 * The week's pairings (WP10 10.2): on the day a week opens every seated manager hears the opponent, once per week per
 * team. Written beside the Discord matchup card, with or without a connected server.
 */
export function notifyWeekPreview(db: HostedDb, leagueId: string, week: number, pairs: WeekPreviewPair[], nowMs = clockNow()) {
  return safely("week preview", async () => {
    if (!pairs.length) return 0;
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const sent: SentRow[] = await db.select({ payload: hostedNotifications.payload, userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "week_preview"), sql`${hostedNotifications.payload}->>'week' = ${String(week)}`, seasonNoticeWhere(league.seasonYear)));
    const done = new Set<string>(sent.map((r) => String(sentFor(r))));
    const fr: Franchise[] = await teamManagersOf(db, leagueId);
    const byId = new Map(fr.map((f) => [f.id, f]));
    let n = 0;
    // Several opponents a week: gather each team's entries so the manager hears one notice that names them all.
    const byTeam = new Map<string, WeekPreviewPair[]>();
    for (const p of pairs) { const list = byTeam.get(p.franchiseId); if (list) list.push(p); else byTeam.set(p.franchiseId, [p]); }
    for (const [franchiseId, group] of byTeam) {
      const f = byId.get(franchiseId);
      if (!f?.userId || done.has(f.id) || done.has(f.userId)) continue;
      done.add(f.id);
      const p = group[0];
      const opps = group.filter((g) => g.opponentFranchiseId);
      const many = opps.length > 1;
      const nameOf = (id: string) => byId.get(id)?.name ?? "a team";
      const opponent = many ? weekPreviewOpponents(opps.map((g) => nameOf(g.opponentFranchiseId!))) : (p.opponentFranchiseId ? byId.get(p.opponentFranchiseId)?.name ?? "a team" : null);
      if (await notifyTeam(db, leagueId, f, "week_preview", {
        week: String(week), season: String(league.seasonYear), opponent, opponentFranchiseId: p.opponentFranchiseId,
        myRecord: p.myRecord ?? null, opponentRecord: many ? null : p.opponentRecord ?? null, leagueName: league.name, url: leagueLink(leagueId, "matchups"),
        ...(many ? { games: opps.length, opponents: opps.map((g) => nameOf(g.opponentFranchiseId!)) } : {}),
      }, { nowMs })) n++;
    }
    return n;
  });
}

/** Days after a week's last day before the commissioner hears it is still unscored. */
export const WEEK_UNSCORED_AFTER_DAYS = 3;

/**
 * A week still unfinalized days after it ended (WP10 10.2): the commissioner and co-commissioners hear what is
 * blocking it, once per week (the nightly job keeps trying; the same reason is not repeated every night).
 */
export function notifyWeekUnscored(db: HostedDb, leagueId: string, info: { week: number; endsOn: string; reason: string }, nowMs = clockNow()) {
  return safely("week unscored", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const sent: { id: string }[] = await db.select({ id: hostedNotifications.id }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "week_unscored"), sql`${hostedNotifications.payload}->>'week' = ${String(info.week)}`)).limit(1);
    if (sent.length) return 0;
    let n = 0;
    for (const userId of commissionerUserIds(league)) {
      await db.insert(hostedNotifications).values({ userId, leagueId, draftId: null, type: "week_unscored", payload: { week: String(info.week), endsOn: info.endsOn, reason: info.reason, leagueName: league.name, url: leagueLink(leagueId, "settings") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

// ── Illegal rosters ──────────────────────────────────────────────────────────

/** What the league does about these issues until they are fixed, in one sentence; "" when it only notifies. */
export function legalityConsequence(settings: unknown, issues: { code: string }[]): string {
  const modes = new Set(issues.map((i) => enforcementFor(settings, i.code)));
  const parts: string[] = [];
  if (modes.has("block_moves")) parts.push("adds, claims and trades are blocked");
  if (modes.has("zero_lineup")) parts.push("your lineup scores zero for each day it stays illegal");
  if (modes.has("points_penalty")) { const p = resolveLegalityEnforcement(settings).penaltyPoints; parts.push(`${p} point${p === 1 ? "" : "s"} come off your week for each day it stays illegal`); }
  if (modes.has("lock_team")) parts.push("the team is locked except for drops and bench moves");
  if (!parts.length) return "";
  const joined = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `Until it is fixed, ${joined}.`;
}

/** The nightly sweep (or the commissioner, `byCommissioner`) lifted a lock: the manager hears the team is open again. */
export function notifyTeamUnlocked(db: HostedDb, leagueId: string, f: Franchise, leagueName: string | null, nowMs = clockNow(), opts: { byCommissioner?: boolean } = {}) {
  return safely("team unlocked", () => notifyTeam(db, leagueId, f, "team_unlocked", { leagueName, ...(opts.byCommissioner ? { byCommissioner: true } : {}), url: leagueLink(leagueId, "team") }, { nowMs }));
}

// ── Commissioner actions on a member ────────────────────────────

/** COMM-9: the commissioner locked a team; its manager hears it and the note, before meeting a 423 on the next move. */
export function notifyTeamLocked(db: HostedDb, leagueId: string, f: Franchise, note: string | null, nowMs = clockNow()) {
  return safely("team locked", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return false;
    return notifyTeam(db, leagueId, f, "team_locked", { leagueName: league.name, note, url: leagueLink(leagueId, "team") }, { nowMs });
  });
}

/**
 * Team Permissions: the commissioner turned trades, adds and claims, or drops off or back on for a team;
 * its managers hear which, and who changed it, at once and on the switches a team lock rides (notifyPrefs.ts). The
 * team's co-managers get their copy from the sender, as with a lock.
 */
export function notifyTeamPermissions(db: HostedDb, leagueId: string, franchiseId: string, change: { before: string[]; off: string[]; actorUserId: string }, nowMs = clockNow()) {
  return safely("team permissions", async () => {
    const [league, f] = await Promise.all([leagueRow(db, leagueId), franchiseRow(db, leagueId, franchiseId)]);
    if (!league || !f) return false;
    const [mine]: { name: string | null }[] = await db.select({ name: hostedFranchises.name }).from(hostedFranchises)
      .where(and(eq(hostedFranchises.leagueId, leagueId), eq(hostedFranchises.userId, change.actorUserId))).limit(1);
    const byName = changedByWords(league, [change.actorUserId], () => mine?.name ?? null);
    return notifyTeam(db, leagueId, f, "team_permissions_changed", { leagueName: league.name, off: change.off, before: change.before, byName, url: leagueLink(leagueId, "team") }, { nowMs });
  });
}

/**
 * WAIV-16: players the commissioner just put on the can't-drop list. Each manager who rosters one hears which; the route
 * passes only players that were not on the list before, so a save that keeps the list says nothing again.
 */
export function notifyCantDropAdded(db: HostedDb, leagueId: string, added: { playerId: string; until?: string | null }[], nowMs = clockNow()) {
  return safely("cant drop added", async () => {
    if (!added.length) return 0;
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const held: { franchiseId: string; playerId: string }[] = await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, leagueId), inArray(hostedRosters.playerId, added.map((a) => a.playerId))));
    if (!held.length) return 0;
    const names = await playerNamesFor(db, held.map((h) => h.playerId)).catch(() => ({} as Record<string, string>));
    const fr: Franchise[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises)
      .where(and(eq(hostedFranchises.leagueId, leagueId), inArray(hostedFranchises.id, Array.from(new Set(held.map((h) => h.franchiseId))))));
    let n = 0;
    for (const h of held) {
      const f = fr.find((x) => x.id === h.franchiseId);
      if (!f) continue;
      const until = added.find((a) => a.playerId === h.playerId)?.until ?? null;
      if (await notifyTeam(db, leagueId, f, "cant_drop_added", { playerId: h.playerId, playerName: names[h.playerId] ?? null, until, leagueName: league.name, url: leagueLink(leagueId, "team") }, { nowMs })) n++;
    }
    return n;
  });
}

/**
 * COMM-8: the commissioner opened, unassigned or removed a seat; the person who held it hears it, with the commissioner's
 * note when there is one. They are no longer a member, so the link is their leagues page.
 */
export function notifySeatOpened(db: HostedDb, leagueId: string, userId: string | null | undefined, info: { teamName: string | null; note?: string | null; removed?: boolean }, nowMs = clockNow()) {
  return safely("seat opened", async () => {
    if (!userId) return false;
    const league = await leagueRow(db, leagueId);
    if (!league) return false;
    await db.insert(hostedNotifications).values({
      userId, leagueId, draftId: null, type: "seat_opened",
      payload: { leagueName: league.name, teamName: info.teamName, note: info.note || null, removed: !!info.removed, url: "/leagues" }, scheduledAt: new Date(nowMs),
    });
    return true;
  });
}

/** COMM-10: the commissioner named a co-commissioner; that person hears it, with the commissioner's team name. */
export function notifyCoCommissionerNamed(db: HostedDb, leagueId: string, userId: string, actorUserId: string, nowMs = clockNow()) {
  return safely("co-commissioner named", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return false;
    const [mine]: { name: string | null }[] = await db.select({ name: hostedFranchises.name }).from(hostedFranchises)
      .where(and(eq(hostedFranchises.leagueId, leagueId), eq(hostedFranchises.userId, actorUserId))).limit(1);
    const byName = mine?.name ? `The commissioner (${mine.name})` : null;
    await db.insert(hostedNotifications).values({
      userId, leagueId, draftId: null, type: "co_commissioner_named",
      payload: { leagueName: league.name, byName, url: leagueLink(leagueId, "settings") }, scheduledAt: new Date(nowMs),
    });
    return true;
  });
}

/**
 * WAIV-8: a league's waiver run threw; the commissioner and co-commissioners hear why, once per league per day (the run
 * retries on every tick, so the same failure is not repeated every few minutes).
 */
export function notifyWaiverRunFailed(db: HostedDb, leagueId: string, message: string, nowMs = clockNow()) {
  return safely("waiver run failed", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const date = etDate(nowMs);
    const sent: { id: string }[] = await db.select({ id: hostedNotifications.id }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "waiver_run_failed"), sql`${hostedNotifications.payload}->>'date' = ${date}`)).limit(1);
    if (sent.length) return 0;
    let n = 0;
    for (const userId of commissionerUserIds(league)) {
      await db.insert(hostedNotifications).values({ userId, leagueId, draftId: null, type: "waiver_run_failed", payload: { date, message: message.slice(0, 300), leagueName: league.name, url: leagueLink(leagueId, "league") }, scheduledAt: new Date(nowMs) });
      n++;
    }
    return n;
  });
}

// ── Guillotine ───────────────────────────────────────────────────────────────

/**
 * WAIV-1 (runs inside the cut's transaction, so a raced second run that writes no cut sends nothing): every seated
 * manager hears who was cut (guillotine_cut) and the cut team's manager hears that their team is out (guillotine_out).
 * `league.settings` is the league with this cut already appended, so the survivors and a champion read from it.
 */
export async function notifyGuillotineCutTx(tx: HostedDb, league: { id: string; name: string; settings: unknown }, cut: { franchiseId: string; period: number; points: number; released: number }, nowMs: number): Promise<number> {
  const fr: Franchise[] = await teamManagersOf(tx, league.id);
  const ids = fr.map((f) => f.id);
  const championId = championOf(league.settings, ids);
  const nameOf = (id: string | null) => (id ? fr.find((f) => f.id === id)?.name ?? null : null);
  const base = {
    period: String(cut.period), points: Math.round(cut.points * 10) / 10, released: cut.released,
    unit: String(fieldAt(league.settings, "scoring", "format") ?? "roto_5x5") === "points" ? "points" : "roto points",
    remaining: survivorsOf(league.settings, ids).length, championName: nameOf(championId), cutTeam: nameOf(cut.franchiseId), cutFranchiseId: cut.franchiseId, leagueName: league.name,
  };
  let n = 0;
  for (const f of fr) {
    const out = f.id === cut.franchiseId;
    if (await notifyTeam(tx, league.id, f, out ? "guillotine_out" : "guillotine_cut", { ...base, url: leagueLink(league.id, out ? "team" : "league") }, { nowMs })) n++;
  }
  return n;
}

// ── Keeper deadline ──────────────────────────────────────────────────────────

/** Days before the keeper deadline the reminder goes out (NOTIF-14). */
export const KEEPER_REMINDER_DAYS = 3;

/** The Eastern hour a keeper notice written by the night job reaches people (NO2, Dec 4 2026: the job runs after 1 AM). */
export const KEEPER_NOTICE_TIME = "10:00";
/** When a keeper notice written at `nowMs` goes out: 10 AM Eastern that day when the job ran before it, else at once. */
export function daytimeMs(nowMs: number): number {
  const at = etWallMs(etDate(nowMs), KEEPER_NOTICE_TIME);
  return Number.isFinite(at) && at > nowMs ? at : nowMs;
}

/**
 * NOTIF-14: the keeper deadline is close and the cut has not run; every seated manager hears how many keepers they
 * declared of the league's count, once per league, season and team. A dynasty league's release deadline (`mode`
 * "releases", Keeper and Dynasty Values Phase 4) gets the same reminder in release words. `values` (Phase 4, surface 12)
 * reads each team's best keeps and the player under water (keeperOutlook.keeperReminderValuesFor); it runs only when a
 * team still has a reminder to get, and a failure there sends the reminder without them.
 *
 * `stage` (NO2, Dec 4 2026): the main reminder goes to every team once a season. An "early" (a week out) or "last" (the
 * final two days) reminder goes once each, only to a team still short of the league's count that has not saved a
 * finished list, and never on a day the team already got one. Every reminder goes out in the day (daytimeMs).
 */
export function notifyKeeperReminder(
  db: HostedDb, leagueId: string,
  info: { season: number; deadline: string; deadlineText: string; count: number; mode?: "keepers" | "releases"; stage?: "early" | "last"; values?: () => Promise<ReadonlyMap<string, KeeperReminderValues>> },
  nowMs = clockNow(),
) {
  return safely("keeper reminder", async () => {
    const league = await leagueRow(db, leagueId);
    if (!league) return 0;
    const sent: SentRow[] = await db.select({ payload: hostedNotifications.payload, userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, "keeper_reminder"), sql`${hostedNotifications.payload}->>'season' = ${String(info.season)}`));
    const stage = info.stage ?? "main";
    const date = etDate(nowMs);
    // One reminder per stage (a row with no stage is the main one), and never two on one day.
    const done = new Set<string>(sent.filter((r) => (fieldAt(r.payload, "stage") ?? "main") === stage || (stage !== "main" && fieldAt(r.payload, "date") === date)).map((r) => String(sentFor(r))));
    const fr: Franchise[] = await teamManagersOf(db, leagueId);
    const flagged: { franchiseId: string }[] = await db.select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.keeper, true)));
    const declaredOf = (f: Franchise) => flagged.filter((r) => r.franchiseId === f.id).length;
    // An extra reminder is for a team still short: under the count, and no list saved on purpose (keeperCost.keepersSaved).
    const short = (f: Franchise) => declaredOf(f) < info.count && !keepersSaved(league.settings, f.id, info.season);
    const due = fr.filter((f) => f.userId && !done.has(f.id) && !done.has(f.userId) && (stage === "main" || short(f)));
    if (!due.length) return 0;
    const values = info.values ? await info.values().catch((e: unknown) => { console.warn("[notify-events] keeper reminder values:", messageOf(e)); return null; }) : null;
    const mode = info.mode ?? "keepers";
    let n = 0;
    for (const f of due) {
      if (done.has(f.id) || done.has(f.userId!)) continue;
      done.add(f.id);
      const declared = declaredOf(f);
      if (await notifyTeam(db, leagueId, f, "keeper_reminder", { season: String(info.season), mode, stage, date, deadlineOn: info.deadline, deadline: info.deadlineText, declared, count: info.count, values: values?.get(f.id) ?? null, leagueName: league.name, url: leagueLink(leagueId, "team") }, { nowMs, sendAtMs: daytimeMs(nowMs) })) n++;
    }
    return n;
  });
}

