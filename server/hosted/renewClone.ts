/**
 * Renew and clone leagues (dynasty build plan 8.4). Clone: a new league with
 * this one's settings, optionally its teams and their managers, and empty
 * rosters, ready to draft. Renew: the next season of the same league. For
 * dynasty leagues that is the rollover (plan 4.4), which keeps rosters and
 * contracts in place. For the fun kinds (playoff draft, long ball, one and
 * done, box pool) it is a clone into next season carrying teams and
 * managers, with this season's standings written into the new league's
 * history, and the two leagues linked through settings. No migration.
 */
import { randomBytes } from "crypto";
import { clockNow } from "../lib/clock";
import { eq } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedSeasonArchive, SEASON_ARCHIVE_TABLE } from "../../shared/models/hostedSeasonArchive";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { postSystemMessage } from "./fun/onboarding";
import { ensureLeagueNumbers } from "./fun/leagueNumber";
import { isDraftKind } from "./fun/kinds";
import { isDynasty } from "./fun/dynastyShell";
import { standingsSnapshot } from "./rollover";
import { shiftCalendar, playoffsForNewSeason } from "./rollover";
import { guillotineForNewSeason } from "../../shared/hosted/guillotine";
import { notifyLeagueRenewed } from "./notifyEvents";
import { NAME_MIN, nameTooShort } from "../../shared/hosted/names";
import { actsAsCommissioner } from "./viewAs";
import { withoutEngineCapKeys } from "./leagueSettings";
import { resetPrizesForNextSeason } from "../../shared/hosted/prizes";
import { newLeagueRules, resolveRules } from "../../shared/hosted/rules";
import { NEW_LEAGUE_REVIEW } from "../../shared/hosted/transactions";
import { newLeagueDues } from "../../shared/hosted/payouts";
import { applySeasonPlan, planForSeason } from "../../shared/hosted/seasonPlan";
import { etDate } from "../../shared/hosted/etTime";
import { leagueById, teamRowsInOrder } from "./rows";

/** Per-league state that never carries to a copy. */
export const SETTINGS_NOT_CLONED = ["commishOverrides", "playerNotes", "api", "discord", "orphans", "marketplace", "adFree", "leagueNumber", "sandbox", "logoUrl", "logos", "featured", "sideGames", "constitution", "note", "draftPoll", "renewedFrom", "renewedTo", "ilAlerts", "promotionAlerts", "memberPrefs",
  // WP10 10.8: the site pool and FanRanked-hosted flags name one league; a copy is never the pool. Nor is it a public
  // room (Best Ball 40 D3): FanRanked opens rooms only from a template.
  "sitePool", "siteHosted", "room",
  // The old league's own history: an import source would offer the
  // copy a host roster refresh, history.lastRollover opens adds and drops before the startup draft, and keeper
  // ledgers, contract notices and team locks belong to the old seasons and teams.
  "importedFrom", "history", "keeperLedger", "contractNotices", "teamLocks", "teamPermissions",
  // A guillotine season's cuts: a copy starts with every team alive.
  "guillotineCuts"];
/**
 * What a copy takes from the league's settings: its rules and setup, never its running state.
 * A key not listed stays with the old league: the can't-drop list, co-commissioners, waiver order, trade blocks,
 * watchlists, claim groups, injury tags, the legality sweep's books, demo and test marks, draft nudges and every other
 * list keyed by the old teams or players. SETTINGS_NOT_CLONED still applies on top.
 */
export const SETTINGS_CLONED = ["scoring", "roster", "rules", "waivers", "faab", "trades", "keepers", "playoffs", "divisions", "tiebreakers", "calendar", "draft", "dues", "cap", "pool", "schedule", "membership", "guillotine", "bestBallLeague", "rollover", "prizes", "game", "customSlots", "injuryTypes", "notes", "template"];
/** Sections a copy takes in part: the commissioner's choices in them, not what the engine wrote beside them. */
const SETTINGS_CLONED_PARTS: Record<string, readonly string[]> = {
  legality: ["enforcement", "allowIllegal", "penaltyPoints"],
  season: ["offseasonAdds", "offseasonTrades"],
  autoStart: ["default"],
  setup: ["via", "rosters"],
};
/** Keeper keys the keeper cut and the rollover write for one season. */
const KEEPER_SEASON_KEYS = ["cutSeason", "cutAt", "cutBackupId", "releaseSeason", "releaseOpenedAt", "savedTeams"];

/** The settings a copy starts from: the allowed sections whole, the partial ones trimmed to their choices. */
export function clonedSettings(source: any): any {
  const src = source && typeof source === "object" ? source : {};
  const out: any = {};
  for (const k of SETTINGS_CLONED) if (src[k] !== undefined) out[k] = src[k];
  for (const [k, keys] of Object.entries(SETTINGS_CLONED_PARTS)) {
    const v = src[k];
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const part = Object.fromEntries(keys.filter((x) => v[x] !== undefined).map((x) => [x, v[x]]));
    if (Object.keys(part).length) out[k] = part;
  }
  if (out.keepers && typeof out.keepers === "object") { const keepers = { ...out.keepers }; for (const k of KEEPER_SEASON_KEYS) delete keepers[k]; out.keepers = keepers; }
  if (out.cap) out.cap = withoutEngineCapKeys(out.cap);
  if (out.prizes) out.prizes = resetPrizesForNextSeason(src);
  return out;
}

/** A season-long copy runs today's new-league rules, as a league made in the wizard today does: the NA and taxi modes
 *  (newLeagueRules), the trade review where the league stored none, and the dues split and payout order. Two-Way Players
 *  carries the rule the league reads as, a missing value's one player included, since its rosters carry too. */
export function withNewLeagueStamps(settings: any): any {
  const held = resolveRules(settings.rules).roster.twoWay;
  const rules = newLeagueRules({ ...(settings.rules ?? {}), roster: { ...(settings.rules?.roster ?? {}), twoWay: held } });
  return { ...settings, rules, trades: settings.trades?.review ? settings.trades : { ...NEW_LEAGUE_REVIEW, ...(settings.trades ?? {}) }, dues: newLeagueDues(settings.dues) };
}
const NAME_MAX = 60;
const inviteCode = () => `fr-${randomBytes(5).toString("hex")}`;

export interface CloneOptions { name?: string | null; withTeams?: boolean; withManagers?: boolean; seasonYear?: number | null; renewOf?: string | null }

export async function cloneLeague(db: HostedDb, league: any, actorUserId: string, opts: CloneOptions = {}) {
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "only the commissioner can clone a league");
  const name = String(opts.name ?? `${league.name} (copy)`).trim().slice(0, NAME_MAX);
  if (name.length < NAME_MIN) throw err("bad_request", nameTooShort("League"));
  const seasonYear = Number(opts.seasonYear ?? league.seasonYear);
  if (!Number.isInteger(seasonYear) || seasonYear < 2020 || seasonYear > 2100) throw err("bad_request", "season must be a year");
  const settings: any = clonedSettings(league.settings);
  for (const k of SETTINGS_NOT_CLONED) delete settings[k];
  // Co-commissioners carry only with the managers they are.
  if (opts.withManagers && (league.settings as any)?.commissioners) settings.commissioners = (league.settings as any).commissioners;
  if (settings.calendar && seasonYear !== Number(league.seasonYear)) settings.calendar = shiftCalendar(settings.calendar, seasonYear - Number(league.seasonYear)) ?? settings.calendar;
  if (settings.guillotine && seasonYear !== Number(league.seasonYear)) settings.guillotine = guillotineForNewSeason(settings.guillotine);
  // A copy into another year moves the plan's chosen dates to it and applies the plan for that year (KE10), as the rollover does.
  if (settings.schedule?.plan && seasonYear !== Number(league.seasonYear)) {
    settings.schedule = { ...settings.schedule, plan: planForSeason(settings.schedule.plan, seasonYear) };
    const planned = applySeasonPlan(settings, seasonYear, { from: etDate(clockNow()) });
    if (planned && !("problem" in planned)) Object.assign(settings, planned.sections);
  }
  // The bracket's setup carries (teams, rounds, side brackets, tie-breakers); last season's seeds, champion and places do not.
  if (settings.playoffs) settings.playoffs = playoffsForNewSeason(settings.playoffs);
  if (settings.waivers) settings.waivers = { ...settings.waivers, lastRunAt: null };
  // Per-team dues are keyed by the old league's team ids; the copy's teams start on the flat amount.
  // The Stripe payout account never carries over.
  if (settings.dues) { const { perTeam: _p, partial: _q, stripeAccountId: _s, ...dues } = settings.dues; settings.dues = dues; }
  if (isDynasty(league)) Object.assign(settings, withNewLeagueStamps(settings));
  // Division assignments are keyed by team id too: they move to the copied teams by draft position below.
  const oldDivisions = settings.divisions?.assignments && typeof settings.divisions.assignments === "object" ? settings.divisions.assignments : null;
  if (oldDivisions) settings.divisions = { ...settings.divisions, assignments: {} };
  settings.clonedFrom = { id: league.id, name: league.name, seasonYear: league.seasonYear, at: new Date(clockNow()).toISOString() };
  if (opts.renewOf) settings.renewedFrom = { id: league.id, name: league.name, seasonYear: league.seasonYear };
  // One transaction (LC-05): a failure partway, at a team say, leaves no half-made copy behind.
  const made = await db.transaction(async (tx) => {
    const [copy] = await tx.insert(hostedLeagues).values({
      name, leagueType: league.leagueType ?? (league.kind === "dynasty" ? "dynasty" : "redraft"), kind: league.kind, mode: league.mode, seasonYear, teamCount: league.teamCount, commissionerUserId: league.commissionerUserId,
      inviteCode: inviteCode(), state: league.kind === "dynasty" || league.kind === "long_ball" ? "setup" : "predraft", visibility: "private", settings,
    }).returning();
    let teams = 0;
    if (opts.withTeams !== false) {
      const franchises = await teamRowsInOrder(tx, league.id);
      const divisions: Record<string, number> = {};
      for (const f of franchises) {
        const [nf] = await tx.insert(hostedFranchises).values({ leagueId: copy.id, name: f.name, abbrev: f.abbrev ?? null, userId: opts.withManagers ? f.userId ?? null : f.userId === league.commissionerUserId ? league.commissionerUserId : null, claimToken: `cl-${randomBytes(8).toString("hex")}`, draftPosition: f.draftPosition }).returning({ id: hostedFranchises.id });
        if (oldDivisions && nf && Number.isInteger(oldDivisions[f.id])) divisions[nf.id] = oldDivisions[f.id];
        teams += 1;
      }
      if (Object.keys(divisions).length) {
        await tx.update(hostedLeagues).set({ settings: { ...settings, divisions: { ...settings.divisions, assignments: divisions } } }).where(eq(hostedLeagues.id, copy.id));
      }
    } else {
      // A draft kind keeps its team count (L-S6, Oct 12 2026): the commissioner's seat plus open "Team N" seats that
      // the invite link fills, as a new league has. A pick kind starts with the commissioner and grows on join.
      // A legacy league with no kind is a dynasty league, so it keeps its seats too.
      const seats = isDynasty(league) || isDraftKind(league.kind) ? Math.max(1, Number(league.teamCount) || 1) : 1;
      await tx.insert(hostedFranchises).values(Array.from({ length: seats }, (_, i) => ({
        leagueId: copy.id, name: i === 0 ? "Commissioner" : `Team ${i + 1}`, userId: i === 0 ? league.commissionerUserId : null, claimToken: `cl-${randomBytes(8).toString("hex")}`, draftPosition: i + 1,
      })));
      teams = seats;
    }
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: opts.renewOf ? "league_renewed" : "league_cloned", payload: { newLeagueId: copy.id, name, seasonYear, teams, withManagers: !!opts.withManagers } });
    await tx.insert(hostedLeagueAudit).values({ leagueId: copy.id, actorUserId, action: "league_created_from", payload: { from: league.id, renew: !!opts.renewOf } });
    return { id: copy.id, name, seasonYear, teams, state: copy.state };
  });
  // Outside it: numbering takes its own lock, and its failure must not undo the copy.
  try { await ensureLeagueNumbers(db); } catch { /* numbers are best-effort */ }
  return made;
}

export function renewalOf(settings: any): { from: { id: string; name: string; seasonYear: number } | null; to: { id: string; name: string; seasonYear: number } | null } {
  const f = settings?.renewedFrom, t = settings?.renewedTo;
  return { from: f && f.id ? { id: String(f.id), name: String(f.name ?? ""), seasonYear: Number(f.seasonYear) } : null, to: t && t.id ? { id: String(t.id), name: String(t.name ?? ""), seasonYear: Number(t.seasonYear) } : null };
}

/**
 * A deleted league leaves its renewal partner unlinked (WP10 10.10, Oct 3 2026): the partner's renewedTo or
 * renewedFrom that points at this league is removed, so its Settings tab stops offering a link to a league
 * that is gone. Returns the partners it unlinked.
 */
export async function unlinkRenewal(db: HostedDb, league: { id: string; settings: any }): Promise<{ id: string; name: string }[]> {
  const r = renewalOf(league.settings);
  const out: { id: string; name: string }[] = [];
  for (const [partnerId, key] of [[r.from?.id, "renewedTo"], [r.to?.id, "renewedFrom"]] as [string | undefined, "renewedTo" | "renewedFrom"][]) {
    if (!partnerId) continue;
    const partner = await leagueById(db, partnerId);
    if (!partner || (partner.settings as any)?.[key]?.id !== league.id) continue;
    const { [key]: _gone, ...settings } = (partner.settings as any) ?? {};
    await db.update(hostedLeagues).set({ settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, partnerId));
    out.push({ id: partner.id, name: partner.name });
  }
  return out;
}

/** Next season for a fun-kind league: a linked clone with teams and managers, this season archived into it. */
export async function renewLeague(db: HostedDb, league: any, actorUserId: string) {
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "only the commissioner can renew a league");
  if (league.kind === "dynasty") throw err("bad_state", "dynasty leagues renew through the rollover on the Settings tab");
  if (renewalOf(league.settings).to) throw err("bad_state", "this league was already renewed");
  // Oct 2 2026: close the season first, so the standings and the champion are the record before the copy is made.
  if (league.state === "in_season") throw err("bad_state", "close the season before renewing the league");
  const seasonYear = Number(league.seasonYear) + 1;
  const copy = await cloneLeague(db, league, actorUserId, { name: league.name, withTeams: true, withManagers: true, seasonYear, renewOf: league.id });
  const fresh = (await leagueById(db, league.id))!;
  await db.update(hostedLeagues).set({ settings: { ...(fresh.settings ?? {}), renewedTo: { id: copy.id, name: copy.name, seasonYear } }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  let archived = false;
  if (await tableExists(db, SEASON_ARCHIVE_TABLE)) {
    try {
      // SC9: the closed season's final standings, the season-long minimums counted.
      const snap = await standingsSnapshot(db, league, { final: true });
      if (snap.standings.length) {
        await db.insert(hostedSeasonArchive).values({ leagueId: copy.id, season: Number(league.seasonYear), standings: snap.standings.map((s) => ({ ...s, franchiseId: null })), awards: { ...snap.awards, champion: null, runnerUp: null, bestRecord: null, mostPoints: null, toiletBowlLoser: null, places: (snap.awards.places ?? []).map((p) => ({ ...p, franchiseId: null })), renewedFrom: league.id } }).onConflictDoNothing();
        archived = true;
      }
    } catch (e: any) { console.warn("[renew] archive skipped:", e?.message ?? e); }
  }
  await postSystemMessage(db, league.id, `${league.name} is renewed for ${seasonYear}. The new season's league is ready; this one stays as the ${league.seasonYear} record.`);
  await postSystemMessage(db, copy.id, `Welcome to ${seasonYear}. Teams and managers carried over from ${league.seasonYear}; rosters start empty until the draft.`);
  await notifyLeagueRenewed(db, copy.id, { fromName: league.name, fromSeason: Number(league.seasonYear), seasonYear });
  return { ...copy, archived, from: league.id };
}
