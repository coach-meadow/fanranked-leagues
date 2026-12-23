/**
 * Restricted free agency in a contract league, the I/O, over the pure rules in
 * shared/hosted/contractRfa.ts:
 *
 *   - tenders are a Decision Window choice (contractOffseason.decideContract writes the contract_tendered log row and
 *     lets him go into the Free-Agent Auction); this module reads them back;
 *   - rfaRead: the team's tenders and where each stands (nobody signed him yet, another team signed him and the 24 hours
 *     to match run, done), plus every tender in the league. The website's Team tab panel and the app read it;
 *   - answerRfa: the one write (the website and the app both call it): Match (he comes back to his old team at the
 *     salary he signed for, and the old team picks his years in 24 hours, as after the auction) or Take the Pick (the
 *     signing team's pick in the league's round moves to the old team);
 *   - runRfa: the hourly job's step. It tells the old team when another team signs a player it tendered, and takes the
 *     pick for every match left unanswered after 24 hours.
 *
 * State lives in the league log (contract_tendered, contract_rfa_matched, contract_rfa_compensated) and the contract rows
 * (who holds him and when he signed); no new table.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { hostedLeagues, hostedLeagueAudit, hostedDraftPicks, hostedNotifications } from "../../shared/models/hostedLeagues";
import { contractModeOn, rfaOn, resolveContracts } from "@shared/hosted/keeperSalaryCap";
import { CONTRACT_YEARS_UNSET } from "@shared/hosted/contractMode";
import { CONTRACT_OFFSEASON_NOTICE } from "@shared/hosted/contractOffseason";
import { rfaStage, compensationPick, matchLine, rfaChatLine, rfaRuleSentences, RFA_MATCH_WINDOW_MS, RFA_HELP, RFA_NOT_OPEN, type RfaStage, type Tender } from "@shared/hosted/contractRfa";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { resolveEnforcement } from "@shared/hosted/capEnforcement";
import { hoursLeft } from "@shared/hosted/contractMode";
import { tradePickTitle } from "@shared/hosted/pickLabel";
import { leagueNoticePath } from "@shared/hosted/funRules";
import { etDate } from "@shared/hosted/etTime";
import { fmtMoney } from "@shared/hosted/money";
import { clockNow } from "../lib/clock";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { contractFactsFor, contractsV2On, capSheets } from "./contracts";
import { recordContractEvents } from "./contractHistory";
import { calendarsOf, playerFacts, teamsOf, tendersOf } from "./contractOffseason";
import { recordTransfer } from "./rosterHistory";
import { postSystemMessage } from "./fun/onboarding";
import { notifyTeam } from "./notifyEvents";
import { notDemo } from "./demoLeagues";
import { lockLeague, requireLockedLeague } from "./rows";

const iso = (ms: number) => new Date(ms).toISOString();

/** This season's tenders already answered (matched or the pick taken), by player. */
async function answeredOf(db: HostedDb, leagueId: string, season: number): Promise<Set<string>> {
  const rows: any[] = await (db as any).select({ payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, leagueId), inArray(hostedLeagueAudit.action, ["contract_rfa_matched", "contract_rfa_compensated"])));
  return new Set(rows.filter((r) => Number(r.payload?.forSeason) === season).map((r) => String(r.payload?.playerId ?? "")));
}

/** A tender with where it stands now and the contract he signed since (if any). */
interface TenderState { tender: Tender & { name: string | null }; stage: RfaStage; signing: { franchiseId: string; salary: number; signedAtMs: number } | null }

async function tenderStates(db: HostedDb, league: any, nowMs: number): Promise<TenderState[]> {
  const season = Number(league.seasonYear);
  const tenders = await tendersOf(db, league.id, season);
  if (!tenders.length) return [];
  const [answered, contracts] = await Promise.all([answeredOf(db, league.id, season), contractFactsFor(db, league.id)]);
  const passed = etDate(nowMs) >= calendarsOf(league).cal.openingDay;
  return tenders.map((t) => {
    // The latest contract he signed (a Copies league runs one copy in contract mode).
    const c = contracts.filter((x) => x.playerId === t.playerId).sort((a, b) => new Date(b.signedAt as any).getTime() - new Date(a.signedAt as any).getTime())[0];
    const signing = c ? { franchiseId: c.franchiseId, salary: c.salary, signedAtMs: new Date(c.signedAt as any).getTime() } : null;
    return { tender: t, signing, stage: rfaStage(t, signing, { resolved: answered.has(t.playerId), nowMs, openingDayPassed: passed }) };
  });
}

// ── The read ─────────────────────────────────────────────────────────────────

export interface RfaRow {
  playerId: string; name: string; teamId: string; teamName: string;
  stage: RfaStage;
  /** The team that signed him since the tender, his salary there, and when the 24 hours to match end. */
  signingTeamId: string | null; signingTeamName: string | null; salary: number | null; deadline: string | null; hoursLeft: number | null;
  /** The viewer can answer now (Match or Take the Pick). */
  canAnswer: boolean;
  /** The pick his old team takes if it does not match ("2028 Round 2"), or null. */
  pick: string | null;
  line: string;
}
export interface RfaRead { on: boolean; season: number; capUnit: string; compRound: number; perTeam: number; teamId: string | null; teamName: string | null; mine: RfaRow[]; league: RfaRow[]; rules: string[]; line: string; help: string }

const STAGE_LINES: Record<RfaStage, string> = {
  unsigned: "In the Free-Agent Auction. If another team signs him before the season, his old team can match or take a pick.",
  match_open: "",
  lapsed: "The 24 hours to match have passed; the pick moves to his old team within the hour.",
  resolved: "Done.",
  expired: "Nobody signed him before the season started, so the tender ended.",
};

/** The pick a signing team would give up now. */
async function pickFor(db: HostedDb, leagueId: string, signingTeamId: string, round: number, season: number): Promise<any | null> {
  const held: any[] = await (db as any).select().from(hostedDraftPicks).where(and(eq(hostedDraftPicks.leagueId, leagueId), eq(hostedDraftPicks.currentFranchiseId, signingTeamId)));
  return compensationPick(held.map((p) => ({ ...p, id: String(p.id), season: Number(p.season), round: Number(p.round) })), round, season);
}

/** Restricted free agency for one team (the website's Team tab and the app): its tenders and the league's. `commissioner` answers for any team. */
export async function rfaRead(db: HostedDb, league: any, franchiseId: string | null, opts: { nowMs?: number; commissioner?: boolean } = {}): Promise<RfaRead> {
  const season = Number(league.seasonYear);
  const s = resolveContracts(league.settings).rfa;
  const unit = hostedCapConfig(league.settings, season)?.config.capUnit ?? "$";
  const base: RfaRead = { on: false, season, capUnit: unit, compRound: s.compRound, perTeam: s.perTeam, teamId: null, teamName: null, mine: [], league: [], rules: [], line: "", help: RFA_HELP };
  if (!rfaOn(league.settings)) return base;
  const nowMs = opts.nowMs ?? clockNow();
  const [teams, states] = await Promise.all([teamsOf(db, league.id), tenderStates(db, league, nowMs)]);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const team = franchiseId ? teams.find((t) => t.id === franchiseId) ?? null : null;
  const facts = await playerFacts(db, states.map((x) => x.tender.playerId));
  const rows: RfaRow[] = [];
  for (const x of states) {
    const t = x.tender;
    const open = x.stage === "match_open" || x.stage === "lapsed";
    const signer = open && x.signing ? x.signing.franchiseId : null;
    const deadlineMs = open && x.signing ? x.signing.signedAtMs + RFA_MATCH_WINDOW_MS : null;
    const pick = open && signer ? await pickFor(db, league.id, signer, s.compRound, season) : null;
    const pickText = pick ? tradePickTitle({ season: Number(pick.season), round: Number(pick.round) }) : null;
    const mine = !!team && team.id === t.franchiseId;
    rows.push({
      playerId: t.playerId, name: facts.get(t.playerId)?.name ?? t.name ?? t.playerId, teamId: t.franchiseId, teamName: names.get(t.franchiseId) ?? "A team", stage: x.stage,
      signingTeamId: signer, signingTeamName: signer ? names.get(signer) ?? null : null, salary: open && x.signing ? x.signing.salary : null,
      deadline: deadlineMs != null ? iso(deadlineMs) : null, hoursLeft: deadlineMs != null ? hoursLeft(deadlineMs, nowMs) : null,
      canAnswer: x.stage === "match_open" && (mine || !!opts.commissioner), pick: pickText,
      line: x.stage === "match_open" && x.signing ? matchLine({ signingTeam: names.get(x.signing.franchiseId) ?? "Another team", salary: x.signing.salary, hoursLeft: hoursLeft(deadlineMs!, nowMs), compRound: s.compRound, unit, tenderingTeam: mine ? null : names.get(t.franchiseId) ?? "His old team" }) : STAGE_LINES[x.stage],
    });
  }
  const mineRows = team ? rows.filter((r) => r.teamId === team.id) : [];
  const waiting = mineRows.filter((r) => r.stage === "match_open").length;
  return {
    ...base, on: true, teamId: team?.id ?? null, teamName: team?.name ?? null, mine: mineRows, league: rows.sort((a, b) => a.teamName.localeCompare(b.teamName) || a.name.localeCompare(b.name)),
    rules: rfaRuleSentences(s), line: waiting ? `${waiting === 1 ? "1 player" : `${waiting} players`} you tendered signed elsewhere. Match or take the pick within 24 hours.` : mineRows.length ? `You tendered ${mineRows.length === 1 ? "1 player" : `${mineRows.length} players`} this offseason.` : "",
  };
}

// ── The write ────────────────────────────────────────────────────────────────

export type RfaAnswer = "match" | "take_pick";
export interface RfaResult { playerId: string; name: string; action: RfaAnswer; salary: number | null; pick: string | null; line: string }

/** Move the compensation pick to the old team, with the log row and the history row. Inside the caller's transaction. */
async function takePick(tx: any, league: any, x: TenderState, names: Map<string, string>, name: string, actorUserId: string, nowMs: number, opts: { auto?: boolean; byCommissioner?: boolean }): Promise<{ pick: string | null; line: string }> {
  const season = Number(league.seasonYear);
  const s = resolveContracts(league.settings).rfa;
  const signer = x.signing!.franchiseId;
  const pick = await pickFor(tx, league.id, signer, s.compRound, season);
  const pickText = pick ? tradePickTitle({ season: Number(pick.season), round: Number(pick.round) }) : null;
  if (pick) {
    const provenance = [...((pick.provenance as any[]) ?? []), { fromFranchiseId: signer, toFranchiseId: x.tender.franchiseId, rfa: true, playerId: x.tender.playerId, at: iso(nowMs) }];
    await tx.update(hostedDraftPicks).set({ currentFranchiseId: x.tender.franchiseId, provenance }).where(eq(hostedDraftPicks.id, pick.id));
  }
  const team = names.get(x.tender.franchiseId) ?? "A team", signingTeam = names.get(signer) ?? "the signing team";
  await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: league.id, actorUserId, action: "contract_rfa_compensated", payload: { playerId: x.tender.playerId, name, franchiseId: x.tender.franchiseId, franchiseName: team, signingFranchiseId: signer, signingFranchiseName: signingTeam, forSeason: season, pickId: pick?.id ?? null, pick: pickText, auto: !!opts.auto, byCommissioner: !!opts.byCommissioner } });
  await recordContractEvents(tx, league, [{ playerId: x.tender.playerId, franchiseId: x.tender.franchiseId, event: "compensated", season, salary: x.signing!.salary, years: null, startSeason: null, actorUserId, detail: { signingFranchiseId: signer, pick: pickText, ...(opts.auto ? { auto: true } : {}), ...(opts.byCommissioner ? { byCommissioner: true } : {}) } }], nowMs);
  return { pick: pickText, line: rfaChatLine({ action: "compensated", team, player: name, signingTeam, pick: pickText, auto: opts.auto }) };
}

/**
 * Answer an offer for a tendered player (the website's and the app's one write): his old team (or the commissioner,
 * `byCommissioner`) while the 24 hours run. Match: he comes back at the salary he signed for, as a deal whose years his
 * old team picks within 24 hours; the cap is hard from the Free-Agent Auction on (D8), so a match that would put the team
 * over it is refused then. Take the Pick: the signing team's pick moves over. One write at a time per league.
 */
export async function answerRfa(db: HostedDb, league: { id: string }, franchiseId: string, playerId: string, action: RfaAnswer, actorUserId: string, nowMs = clockNow(), opts: { byCommissioner?: boolean } = {}): Promise<RfaResult> {
  if (action !== "match" && action !== "take_pick") throw err("bad_request", "Pick Match or Take the Pick.");
  const out = await (db as any).transaction(async (tx: any) => {
    const fresh = await requireLockedLeague(tx, league.id);
    if (!rfaOn(fresh.settings)) throw err("no_rfa", "This league does not use restricted free agency.");
    const season = Number(fresh.seasonYear);
    const x = (await tenderStates(tx, fresh, nowMs)).find((s) => s.tender.playerId === String(playerId));
    if (!x || x.tender.franchiseId !== String(franchiseId)) throw err("not_found", "That team did not tender him this offseason.");
    const open = x.stage === "match_open" || (opts.byCommissioner && x.stage === "lapsed");
    if (!open || !x.signing) throw err("not_open", RFA_NOT_OPEN);
    const names = new Map((await teamsOf(tx, fresh.id)).map((t) => [t.id, t.name]));
    const name = (await playerFacts(tx, [String(playerId)])).get(String(playerId))?.name ?? x.tender.name ?? String(playerId);
    const unit = hostedCapConfig(fresh.settings, season)?.config.capUnit ?? "$";
    if (action === "take_pick") {
      const r = await takePick(tx, fresh, x, names, name, actorUserId, nowMs, { byCommissioner: opts.byCommissioner });
      return { playerId: String(playerId), name, action, salary: null, pick: r.pick, line: r.line };
    }
    const signer = x.signing.franchiseId, salary = x.signing.salary, mine = String(franchiseId);
    // D8: the cap is soft until the Free-Agent Auction, hard from it on.
    const cap = hostedCapConfig(fresh.settings, season);
    if (cap && resolveEnforcement(fresh.settings).mode === "hard" && etDate(nowMs) >= calendarsOf(fresh).cal.faAuction) {
      const room = (await capSheets(tx, fresh.id, season, mine)).sheets[0]?.room ?? 0;
      if (room < salary) throw err("cap_over", `Matching would put ${names.get(mine) ?? "your team"} over the cap: ${fmtMoney(room, unit)} of room for a ${fmtMoney(salary, unit)} salary.`);
    }
    await tx.update(hostedRosters).set({ franchiseId: mine, slot: "bench", acquiredVia: "rfa_match", acquiredAt: new Date(nowMs) })
      .where(and(eq(hostedRosters.leagueId, fresh.id), eq(hostedRosters.franchiseId, signer), eq(hostedRosters.playerId, String(playerId))));
    await recordTransfer(tx, { leagueId: fresh.id, playerId: String(playerId), toFranchiseId: mine, nowMs });
    // The deal comes over at the salary he signed for; his old team picks its years within 24 hours, as after the auction.
    if (await contractsV2On(tx)) {
      await tx.update(hostedContractsV2).set({ franchiseId: mine, years: 1, startSeason: season, contractType: CONTRACT_YEARS_UNSET, createdAt: new Date(nowMs), updatedAt: new Date(nowMs) })
        .where(and(eq(hostedContractsV2.leagueId, fresh.id), eq(hostedContractsV2.franchiseId, signer), eq(hostedContractsV2.playerId, String(playerId))));
    } else {
      await tx.update(hostedContracts).set({ franchiseId: mine }).where(and(eq(hostedContracts.leagueId, fresh.id), eq(hostedContracts.franchiseId, signer), eq(hostedContracts.playerId, String(playerId))));
    }
    const team = names.get(mine) ?? "A team", signingTeam = names.get(signer) ?? "another team";
    await tx.insert(hostedLeagueAudit).values({ createdAt: new Date(nowMs), leagueId: fresh.id, actorUserId, action: "contract_rfa_matched", payload: { playerId: String(playerId), name, franchiseId: mine, franchiseName: team, signingFranchiseId: signer, signingFranchiseName: signingTeam, forSeason: season, salary, byCommissioner: !!opts.byCommissioner } });
    await recordContractEvents(tx, fresh, [{ playerId: String(playerId), franchiseId: mine, event: "matched", season, salary, years: 1, startSeason: season, actorUserId, detail: { signingFranchiseId: signer, ...(opts.byCommissioner ? { byCommissioner: true } : {}) } }], nowMs);
    return { playerId: String(playerId), name, action, salary, pick: null, line: rfaChatLine({ action: "matched", team, player: name, signingTeam, salary }, unit) };
  });
  await postSystemMessage(db, league.id, out.line).catch(() => {});
  return out;
}

// ── The job ──────────────────────────────────────────────────────────────────

/** Take the pick for every match left unanswered after 24 hours (one league). Returns how many. */
export async function closeRfaMatches(db: HostedDb, leagueId: string, nowMs = clockNow()): Promise<number> {
  const lines: string[] = await (db as any).transaction(async (tx: any) => {
    const fresh = await lockLeague(tx, leagueId);
    if (!fresh || !rfaOn(fresh.settings)) return [];
    const lapsed = (await tenderStates(tx, fresh, nowMs)).filter((x) => x.stage === "lapsed" && x.signing);
    if (!lapsed.length) return [];
    const names = new Map((await teamsOf(tx, fresh.id)).map((t) => [t.id, t.name]));
    const facts = await playerFacts(tx, lapsed.map((x) => x.tender.playerId));
    const out: string[] = [];
    for (const x of lapsed) out.push((await takePick(tx, fresh, x, names, facts.get(x.tender.playerId)?.name ?? x.tender.name ?? x.tender.playerId, "system", nowMs, { auto: true })).line);
    return out;
  });
  for (const line of lines) await postSystemMessage(db, leagueId, line).catch(() => {});
  return lines.length;
}

/** Tell the old team once when another team signs a player it tendered (the 24 hours to match start then). */
async function offerNotices(db: HostedDb, league: any, nowMs: number): Promise<number> {
  const open = (await tenderStates(db, league, nowMs)).filter((x) => x.stage === "match_open" && x.signing);
  if (!open.length) return 0;
  const season = Number(league.seasonYear);
  const sent: any[] = await (db as any).select({ payload: hostedNotifications.payload }).from(hostedNotifications)
    .where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, CONTRACT_OFFSEASON_NOTICE), sql`${hostedNotifications.payload}->>'stage' = 'rfa_offer'`, sql`${hostedNotifications.payload}->>'season' = ${String(season)}`));
  const done = new Set(sent.map((r) => `${r.payload?.playerId}:${r.payload?.signedAt}`));
  const teams = await teamsOf(db, league.id);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const facts = await playerFacts(db, open.map((x) => x.tender.playerId));
  const unit = hostedCapConfig(league.settings, season)?.config.capUnit ?? "$";
  let n = 0;
  for (const x of open) {
    const key = `${x.tender.playerId}:${iso(x.signing!.signedAtMs)}`;
    const t = teams.find((f) => f.id === x.tender.franchiseId);
    if (!t || done.has(key)) continue;
    if (await notifyTeam(db, league.id, t, CONTRACT_OFFSEASON_NOTICE, { stage: "rfa_offer", season: String(season), forFranchiseId: t.id, playerId: x.tender.playerId, signedAt: iso(x.signing!.signedAtMs), playerName: facts.get(x.tender.playerId)?.name ?? x.tender.name, signingTeam: names.get(x.signing!.franchiseId) ?? null, salary: x.signing!.salary, unit, leagueName: league.name, url: leagueNoticePath(league.id, "team") }, { nowMs })) n++;
  }
  return n;
}

const LIVE_STATES = ["setup", "predraft", "drafting", "in_season", "offseason"];

/** The hourly step for every live contract league running RFA (never a demo or sample league). Safe to rerun. */
export async function runRfa(db: HostedDb, nowMs = clockNow()): Promise<{ leagues: number; picks: number; notices: number }> {
  const leagues: any[] = await (db as any).select().from(hostedLeagues).where(and(
    inArray(hostedLeagues.state, LIVE_STATES), sql`${hostedLeagues.visibility} <> 'sample'`, notDemo(),
    sql`${hostedLeagues.settings}->'keepers'->'contracts'->>'enabled' = 'true'`,
  ));
  let seen = 0, picks = 0, notices = 0;
  for (const league of leagues) {
    if (!contractModeOn(league.settings) || !rfaOn(league.settings)) continue;
    seen++;
    try {
      picks += await closeRfaMatches(db, league.id, nowMs);
      notices += await offerNotices(db, league, nowMs);
    } catch (e: any) { console.warn(`[contract-rfa] ${league.id}:`, e?.message ?? e); }
  }
  return { leagues: seen, picks, notices };
}

