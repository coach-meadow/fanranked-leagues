/**
 * Roster status under the league's IL and minors rules (dynasty build plan
 * 2.1). For each rostered player: is he on MLB's injured list and does that
 * IL qualify here, is he minors-eligible by prospect flag or career AB / IP,
 * and, for a player parked on the IL who is healthy again, has the grace
 * period run out so the engine forces him back onto the active roster.
 * Every hosted kind reads this: the Playoff Draft slot engine (IR / MiLB),
 * the dynasty roster (il / minors), and the free-agent gates.
 */
import { isMinorsLevel, isAmateurLevel, isOverseasLevel } from "@shared/baseball/playerLevels";
import { and, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { players } from "../../shared/models/players";
import { hostedRosters, hostedRosterHistory } from "../../shared/models/hostedRosters";
import { hostedRostersIl, IL_CLEARED_COLUMN } from "../../shared/models/hostedRostersIl";
import { resolveRules, ilQualifies, ilQualifiesForSlot, ilStintDays, minorsQualifies, minorsPastLimits, minorsCapsOk, ilActivationClock, ilClearedLine, rookieRuleOn, taxiQualifies, naQualifies, type LeagueRules, type IlStatus } from "@shared/hosted/rules";
import { getRawAvailability, getRosterStatuses, peekRosterStatuses } from "./availability";
import { getCareerTotalsReport, peekCareerTotals } from "../lib/positionGames";
import { columnExists, tableExists } from "./schemaProbe";
import { etDate } from "./scoring/statSync";
import { postSystemMessage } from "./fun/onboarding";
import { seasonModeFor } from "./seasonMode";
import type { HostedDb } from "./core/db";
import { milbPlayersThisSeason } from "./milbScoring";
import { intlLinkedIds } from "./intl";
import { rookieStatus } from "@shared/hosted/milbScoring";
import { activeInjuryTag, injuryTypesOf, type ActiveInjuryTag } from "@shared/hosted/injuryTags";
import { slotOverrideFor, slotOverridesOf, type SlotOverride } from "@shared/hosted/slotOverrides";
import { isIlSlot, isIl60Slot, isNaSlot, isTaxiSlot, leagueRosterSlotsOf, openMinorsSpots, reserveRosterOf } from "@shared/hosted/rosterSlots";
import { fieldAt } from "@shared/hosted/jsonRead";
import { contractAuctionLeavesOutProspects } from "@shared/hosted/draftMath";
import { isMinorsStatusCode } from "@shared/hosted/mlbRosterStatus";
import { savedRulesOf } from "./rows";

export interface RosterStatus {
  onIl: boolean;
  /** On the MLB injured list itself; onIl also counts a league injury type marked IL-eligible. */
  onMlbIl: boolean;
  ilCode: string | null;
  ilDesc: string | null;
  prospect: boolean;
  /** Under the MLB rookie limits with minor-league play this season (plan 5.1). */
  rookie: boolean;
  /** Has a minor-league line this season. */
  milbThisSeason: boolean;
  /** On an MLB 40-man roster right now (hardening plan 5.3). */
  on40: boolean;
  /** In the minors right now: optioned or reassigned per the live 40-man feed, or off every 40-man with a minor-league line this season. */
  inMinors: boolean;
  /**
   * A minor leaguer for Block Claims on Minor Leaguers. The live 40-man feed decides for anyone on it, so a
   * called-up rookie is not one whatever a stale nightly level says. Off every 40-man, he is one on an affiliate, with a
   * minor-league line, or as a prospect. A released veteran is not, and with the feed down a prospect flag decides nothing.
   */
  minorLeaguer: boolean;
  careerAb: number | null;
  careerIp: number | null;
  /** Career MLB games played, when the career line is known. */
  careerGames: number | null;
  /** Age today from the birth date, else the feed's age. */
  age: number | null;
  /** Days on the current team's roster, from the roster history (or the roster row's acquired date). */
  daysOnRoster: number | null;
  /** Qualifies for this league's IL slot right now (grace included). */
  ilOk: boolean;
  /** Fits a 60-day IL spot right now (grace included): on the MLB 60-day IL, whatever the league's Injured List setting says. */
  il60Ok: boolean;
  /** Qualifies for this league's minors slot right now. */
  minorsOk: boolean;
  /** Past the league's minors limits, whatever Graduate Players says (Lock Players in Minors Slots). */
  minorsPast: boolean;
  /** Fits NA under the league's rule (naQualifies): off an active MLB roster, or on a non-IL inactive list. */
  notActive: boolean;
  /** Meets the league's taxi rule (taxiQualifies: rookie status or a called-up rookie, age limit). Fits TAXI. */
  taxiOk: boolean;
  /** Date the IL status cleared while parked on IR, when tracked. */
  clearedOn: string | null;
  /** Parked on IR / IL (or the 60-day IL), no longer fitting that spot, and past the grace period. */
  activationDue: boolean;
  /** Days of grace left, when tracked. */
  graceLeft: number | null;
  /** A commissioner's custom injury status (Suspended, Paternity...), when one is in force today. */
  injuryTag: ActiveInjuryTag | null;
  /** The commissioner put him in the spot he sits in past the league's rules, and that still holds; he reads as fitting it. */
  slotOverride: SlotOverride | null;
  /** That override has ended and he does not fit the spot by the rules: he goes back to the bench, no grace. */
  overrideEnded: boolean;
  /**
   * A `storedOnly` read that lacked a fact the full read would have fetched for this player (he has an MLB id): the live
   * 40-man map was not in memory, or the career line the league's minors rule reads was not. Set only on those reads;
   * the caller judges him again later.
   */
  partial?: boolean;
}

export const MINORS_SLOTS = new Set(["MiLB", "minors"]);

/** The players columns a status is worked out from. */
type PlayerFacts = Pick<typeof players.$inferSelect, "id" | "name" | "injuryStatus" | "isProspect" | "mlbamId" | "team" | "level" | "age" | "birthDate">;

function ilFromText(text: string | null | undefined): IlStatus {
  const t = String(text ?? "");
  if (!t || !/IL|injur|out/i.test(t)) return { code: null, description: t || null, il: false };
  const days = ilStintDays({ code: null, description: t });
  return { code: days ? `D${days}` : "IL", description: t, il: true };
}

/**
 * Status for the given roster rows (playerId + slot). `opts.write` lets the
 * call record IL-cleared dates and post activation reminders; reads that
 * only display pass false.
 */
export async function rosterStatusFor(
  db: HostedDb,
  league: { id: string; settings?: unknown; name?: string },
  rows: { playerId: string; slot: string | null }[],
  opts: {
    today?: string; write?: boolean; /** Fetch career lines even when no minors rule needs them (the rookie count does). */ careers?: boolean;
    /** Memory only, never a statsapi fetch (a draft pick's own transaction, Dec 11 2026): the 40-man map and career lines already held; a status missing one is marked `partial`. */
    storedOnly?: boolean;
  } = {},
): Promise<Map<string, RosterStatus>> {
  const out = new Map<string, RosterStatus>();
  if (rows.length === 0) return out;
  const rules: LeagueRules = resolveRules(savedRulesOf(league.settings));
  const today = opts.today ?? etDate(clockNow());
  const ids = rows.map((r) => r.playerId);
  const facts: PlayerFacts[] = await db.select({ id: players.id, name: players.name, injuryStatus: players.injuryStatus, isProspect: players.isProspect, mlbamId: players.mlbamId, team: players.team, level: players.level, age: players.age, birthDate: players.birthDate }).from(players).where(inArray(players.id, ids));
  const byId = new Map<string, PlayerFacts>(facts.map((f) => [f.id, f]));

  let live: Map<number, { code: string; description: string; il: boolean }> | null = null;
  if (opts.storedOnly) live = peekRosterStatuses();
  else { try { live = (await getRawAvailability(today, today)).statusByMlbam; } catch { live = null; } }

  const mi = rules.roster.minors;
  const taxiOn = Number(fieldAt(league.settings, "roster", "slots", "TAXI") ?? fieldAt(league.settings, "game", "rosterSlots", "TAXI") ?? 0) > 0;
  // The taxi rule reads rookie status or the rookie limits, which need the career line too.
  const needCareers = !!opts.careers || mi.locked || mi.rule !== "prospect" || mi.autoGraduate || mi.gamesMax > 0 || mi.pitcherGamesMax > 0 || rookieRuleOn(rules) || (taxiOn && (rules.roster.taxi.rookiesOnly || rules.roster.taxi.fits === "called_up_rookie"));
  let careers = new Map<number, { ab: number; ip: number; games: number; hitGames?: number; pitchGames?: number }>();
  let careersFailed = false;
  // Players whose career lookup failed this call: their line is unknown, not empty.
  let careersMissing = new Set<number>();
  if (needCareers && opts.storedOnly) {
    const held = peekCareerTotals(facts.filter((f) => f.mlbamId != null).map((f) => Number(f.mlbamId)));
    careers = held.totals; careersMissing = held.missing;
  } else if (needCareers) {
    const mlbams = facts.filter((f) => f.mlbamId != null).map((f) => Number(f.mlbamId));
    try { const got = await getCareerTotalsReport(mlbams); careers = got.totals; careersMissing = got.failed; } catch (err) { careersFailed = true; console.warn("[rosterStatus] career totals unavailable:", err); }
  }
  // Days on the roster: the open stint in the roster history, else the roster row's acquired date.
  const acquiredOn = new Map<string, string>();
  if (mi.daysOnRosterMax > 0) {
    try {
      const rr: { playerId: string; acquiredAt: Date }[] = await db.select({ playerId: hostedRosters.playerId, acquiredAt: hostedRosters.acquiredAt }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.playerId, ids)));
      for (const r of rr) if (r.acquiredAt) acquiredOn.set(r.playerId, etDate(new Date(r.acquiredAt).getTime()));
      if (await tableExists(db, "hosted_roster_history")) {
        const hs: { playerId: string; acquiredOn: string }[] = await db.select({ playerId: hostedRosterHistory.playerId, acquiredOn: hostedRosterHistory.acquiredOn }).from(hostedRosterHistory)
          .where(and(eq(hostedRosterHistory.leagueId, league.id), inArray(hostedRosterHistory.playerId, ids), isNull(hostedRosterHistory.releasedOn)));
        for (const h of hs) if (h.acquiredOn) acquiredOn.set(h.playerId, String(h.acquiredOn).slice(0, 10));
      }
    } catch (err) { console.warn("[rosterStatus] roster dates unavailable:", err); }
  }

  const tracked = rules.roster.il.graceDays > 0 && await columnExists(db, "hosted_rosters", IL_CLEARED_COLUMN);
  let intlIds = new Set<string>();
  if (rules.roster.minors.international !== false) { try { intlIds = await intlLinkedIds(db, league.id, ids); } catch { intlIds = new Set(); } }
  let milbIds = new Set<string>();
  try { milbIds = await milbPlayersThisSeason(db, ids, Number(fieldAt(league, "seasonYear") ?? new Date(today).getFullYear())); } catch { milbIds = new Set(); }
  const cleared = new Map<string, string | null>();
  // Only a player parked in an IL slot reads his cleared date, and only a set date matters (a null reads the same
  // as no row). This read had returned the whole roster on every call,
  // ~12M rows in prod, when almost every call has no one parked there.
  const parkedIds = rows.filter((r) => isIlSlot(r.slot)).map((r) => r.playerId);
  if (tracked && parkedIds.length > 0) {
    const ilRows: { playerId: string; ilClearedOn: string | null }[] = await db.select({ playerId: hostedRostersIl.playerId, ilClearedOn: hostedRostersIl.ilClearedOn }).from(hostedRostersIl)
      .where(and(eq(hostedRostersIl.leagueId, league.id), inArray(hostedRostersIl.playerId, parkedIds), isNotNull(hostedRostersIl.ilClearedOn)));
    for (const r of ilRows) cleared.set(r.playerId, r.ilClearedOn ? String(r.ilClearedOn).slice(0, 10) : null);
  }

  // The league's Season Mode facts on `today`, read once and only when a healthy player sits in an IL spot under Force
  // Activation. A league the modes do not cover, or a failed read, answers null and the clock runs as it always did.
  let seasonRead: Promise<{ rosterRulesOn: boolean; seasonStartedOn: string | null } | null> | null = null;
  const seasonFacts = () => (seasonRead ??= seasonModeFor(db, league, opts.today ? Date.parse(`${opts.today}T17:00:00Z`) : clockNow())
    .catch((err) => { console.warn("[rosterStatus] season mode unavailable:", err); return null; }));

  const injuryTypes = injuryTypesOf(league.settings);
  const overrides = slotOverridesOf(league.settings);
  for (const r of rows) {
    const f = byId.get(r.playerId);
    const mlbam = f?.mlbamId != null ? Number(f.mlbamId) : null;
    const liveStatus = mlbam != null && live ? live.get(mlbam) : undefined;
    const status: IlStatus = liveStatus ? { code: liveStatus.code, description: liveStatus.description, il: liveStatus.il } : ilFromText(f?.injuryStatus);
    const career = mlbam != null ? careers.get(mlbam) ?? null : null;
    const careerUnknown = careersFailed || (mlbam != null && careersMissing.has(mlbam));
    const milbThisSeason = milbIds.has(r.playerId);
    const rookie = rookieStatus({ careerAb: career?.ab ?? null, careerIp: career?.ip ?? null, milbThisSeason, prospect: !!f?.isProspect });
    // A rookie with minor-league play this season counts as a prospect for the minors slot even without the flag.
    // A college or high school player is a prospect for the minors slot; so is a pro in Japan, Korea or Taiwan while the
    // league's international rule is on (the same rule the overseas watch board follows).
    const outside = isAmateurLevel(f?.level) || (isOverseasLevel(f?.level) && rules.roster.minors.international !== false);
    const prospect = !!f?.isProspect || (rookie && milbThisSeason) || intlIds.has(r.playerId) || outside;
    // A custom injury type the league marks IL-eligible fits the IL spot whatever the qualifying rule says.
    const tag = activeInjuryTag(league.settings, r.playerId, today, injuryTypes);
    const ilRaw = ilQualifies(status, rules) || !!tag?.ilEligible;
    // The 60-day IL spot takes a 60-day stint only; a custom injury type never fits it.
    const il60Raw = ilQualifiesForSlot(status, rules, "IR60");
    const parked60 = isIl60Slot(r.slot);
    const parkedIl = isIlSlot(r.slot);
    // A parked player's grace is judged against the spot he sits in.
    // A rehab assignment (RA) is still the IL stint he was parked for; the code alone does not say its length.
    // The commissioner override lets him in the spot he sits in while it lasts; once it ends he leaves without a grace period.
    const over = slotOverrideFor(overrides, r.playerId, r.slot, today);
    const parkedByRule = (parkedIl && liveStatus?.code === "RA") || (parked60 ? il60Raw : ilRaw);
    const parkedRaw = parkedByRule || (parkedIl && !!over?.live);
    let parkedOk = parkedRaw;
    let clearedOn: string | null = null;
    let due = false;
    let graceLeft: number | null = null;
    if (parkedIl && !parkedRaw) {
      if (over) {
        due = true; parkedOk = false;
      } else if (!rules.roster.il.forceActivation) {
        parkedOk = true; // the manager decides when he comes back
      } else if (tracked) {
        const stored = cleared.get(r.playerId) ?? null;
        // Offseason Mode pauses the clock, and a date from before the season restarts on its first day (ilActivationClock).
        const clock = ilActivationClock(stored, today, rules, await seasonFacts());
        if (!clock.running) {
          parkedOk = true; // roster rules are paused: he keeps the spot, nothing is stored and the league hears nothing
        } else {
          clearedOn = clock.since;
          if ((!stored || clock.restarted) && opts.write) {
            // Only the call that sets the date posts the line. Two sweeps at once (two servers during a deploy) both
            // read no date; the second update waits on the first one's row lock, then finds the date set and matches
            // nothing, so the league hears once.
            const stamped: { playerId: string }[] = await db.update(hostedRostersIl).set({ ilClearedOn: clock.since })
              .where(and(eq(hostedRostersIl.leagueId, league.id), eq(hostedRostersIl.playerId, r.playerId), stored ? eq(hostedRostersIl.ilClearedOn, stored) : isNull(hostedRostersIl.ilClearedOn)))
              .returning({ playerId: hostedRostersIl.playerId });
            // A restarted clock that is already spent says nothing: the roster-full or activation line follows.
            if (stamped.length > 0 && (clock.graceLeft ?? 0) > 0) {
              await postSystemMessage(db, league.id, ilClearedLine(f?.name, clock.graceLeft!, parked60 && status.il)).catch(() => {});
            }
          }
          due = clock.due;
          graceLeft = clock.graceLeft;
          parkedOk = !due;
        }
      } else {
        // No grace tracking yet: activation is immediate, unless Offseason Mode has roster rules paused.
        due = ilActivationClock(null, today, rules, await seasonFacts()).running;
        if (!due) parkedOk = true;
      }
    } else if (parkedIl && parkedRaw && tracked && cleared.get(r.playerId) && opts.write) {
      // Back on the IL: the clock resets.
      await db.update(hostedRostersIl).set({ ilClearedOn: null }).where(and(eq(hostedRostersIl.leagueId, league.id), eq(hostedRostersIl.playerId, r.playerId)));
    }
    const ilOk = parkedIl && !parked60 ? parkedOk : ilRaw;
    const il60Ok = parked60 ? parkedOk : il60Raw;
    // A player in the minors fits the minors spot whether or not he still has rookie status.
    const inMinors = (liveStatus ? isMinorsStatusCode(liveStatus.code) : (milbThisSeason && !status.il));
    // The nightly roster sync (0088) knows which affiliate a player is on; anyone on a minor league roster fits the minors spot
    // while the league's affiliateCounts rule is on (the default). Off, the thresholds below decide.
    const onMinorsRoster = isMinorsLevel(f?.level);
    const minorLeaguer = liveStatus ? inMinors : inMinors || onMinorsRoster || (live != null && prospect);
    const age = playerAge(f, today);
    const from = acquiredOn.get(r.playerId);
    const daysOnRoster = from ? daysBetween(from, today) : null;
    const caps = { careerGames: career?.games ?? null, careerHitGames: career?.hitGames ?? null, careerPitchGames: career?.pitchGames ?? null, age, daysOnRoster };
    const minorsLine = { prospect, careerAb: career?.ab ?? null, careerIp: career?.ip ?? null, ...caps, onAffiliate: inMinors || onMinorsRoster };
    const minorsByRule = minorsQualifies(minorsLine, rules)
      || (!!r.slot && MINORS_SLOTS.has(r.slot) && !rules.roster.minors.autoGraduate && prospect && minorsCapsOk(caps, rules))
      // A failed career lookup never graduates a player already in a minors spot: he stays as he is until the line loads.
      || (careerUnknown && !!r.slot && MINORS_SLOTS.has(r.slot) && minorsCapsOk(caps, rules));
    const inMinorsSpot = !!r.slot && MINORS_SLOTS.has(r.slot);
    const minorsOk = minorsByRule || (inMinorsSpot && !!over?.live);
    // NA and TAXI by the league's mode.
    const club = String(f?.team ?? "").trim().toUpperCase();
    const liveCode = liveStatus ? liveStatus.code : null;
    const notActive = naQualifies({ liveCode, il: status.il, offMlbByFacts: onMinorsRoster || milbThisSeason || !club || club === "FA", parked: isNaSlot(r.slot), feedDown: live == null }, rules);
    const taxiOk = taxiOn && taxiQualifies({ rookie, age, liveCode, careerAb: career?.ab ?? null, careerIp: career?.ip ?? null, parked: isTaxiSlot(r.slot), dataMissing: live == null || careerUnknown }, rules);
    out.set(r.playerId, {
      onIl: status.il || !!tag?.ilEligible, onMlbIl: status.il, ilCode: status.il || !tag?.ilEligible ? status.code : tag.key, ilDesc: status.il || !tag?.ilEligible ? status.description : tag.label, prospect, rookie, milbThisSeason, careerAb: career?.ab ?? null, careerIp: career?.ip ?? null,
      careerGames: caps.careerGames, age, daysOnRoster,
      ilOk, il60Ok, minorsOk, minorsPast: minorsPastLimits(minorsLine, rules), notActive, taxiOk, clearedOn, activationDue: due, graceLeft, on40: !!liveStatus, inMinors, minorLeaguer, injuryTag: tag,
      slotOverride: over?.live ? over.override : null, overrideEnded: !!over && !over.live && !(parkedIl ? parkedByRule : minorsByRule),
      ...(opts.storedOnly && mlbam != null && (live == null || (needCareers && careerUnknown)) ? { partial: true } : {}),
    });
  }
  return out;
}

/**
 * Load into memory what a storedOnly read of these players needs (the 40-man map and their career lines), waiting at
 * most `timeoutMs`; a slow fetch carries on in the background and fills the caches when it lands. Never throws.
 */
export async function warmStatusFacts(db: HostedDb, playerIds: string[], timeoutMs: number): Promise<void> {
  const ids = Array.from(new Set(playerIds.filter(Boolean)));
  if (!ids.length) return;
  const rows: { mlbamId: string | null }[] = await db.select({ mlbamId: players.mlbamId }).from(players).where(inArray(players.id, ids));
  const mlbams = rows.filter((r) => r.mlbamId != null).map((r) => Number(r.mlbamId));
  const work = Promise.all([getRosterStatuses().catch(() => null), mlbams.length ? getCareerTotalsReport(mlbams).catch(() => null) : null]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); timer.unref?.(); });
  try { await Promise.race([work, cap]); } finally { if (timer) clearTimeout(timer); }
}

/**
 * Rookies among a set of players for the rookie roster rule:
 * the same test rosterStatusFor runs, with the career line fetched. Players not
 * on any roster (an add candidate) are fine to pass; the slot does not matter.
 */
export async function rookieIds(db: HostedDb, league: { id: string; settings: unknown; name?: string }, playerIds: string[], today?: string): Promise<Set<string>> {
  const ids = Array.from(new Set(playerIds.filter(Boolean)));
  if (ids.length === 0) return new Set();
  const st = await rosterStatusFor(db, league, ids.map((playerId) => ({ playerId, slot: null })), { today, write: false, careers: true });
  return new Set(ids.filter((id) => st.get(id)?.rookie));
}

/** rosterStatusFor reads facts for this many players per call, so a whole-pool check stays within query limits. */
export const MINORS_CHECK_CHUNK = 2500;

/**
 * The players among `ids` a contract league's auctions do not offer (rules v2, rule 8): everyone who qualifies for its
 * Minors spot right now, the same rule its startup auction's pool is cut by (draftMath.contractAuctionLeavesOutProspects,
 * draftSetup's MLB-only list). Empty in any other league, and in a contract league with no Minors spots. The blind daily
 * Free-Agent Auction's nomination and the search its picker reads both ask here.
 */
export async function auctionProspectIds(db: HostedDb, league: { id: string; kind?: string | null; settings: unknown; name?: string }, ids: string[]): Promise<Set<string>> {
  if (!ids.length || !contractAuctionLeavesOutProspects({ kind: league.kind, settings: league.settings, type: "startup", format: "auction" })) return new Set();
  return new Set(await minorsEligibleIds(db, league, ids));
}

/** Before an add or a waiver run opens its transaction: load what fitsOpenMinorsSpot reads. Nothing in a league with no Minors spots; never throws. */
export async function warmMinorsFit(db: HostedDb, league: { settings?: unknown } | null | undefined, playerIds: string[], timeoutMs = 3_000): Promise<void> {
  if (!playerIds.length || openMinorsSpots(leagueRosterSlotsOf(league?.settings), [], reserveRosterOf(league?.settings)) <= 0) return;
  try { await warmStatusFacts(db, playerIds, timeoutMs); } catch (e) { console.warn("[rosterStatus] minors facts not warmed:", e); }
}

/**
 * Whether an add goes straight to a Minors spot: the team has one open and he fits the league's Minors rule. With Lock
 * Players in Minors Slots on he could not come back up, so there he goes only when the active roster cannot take him
 * (`activeOpen` false). His status is read only with a spot open, and from memory (warmMinorsFit), since the callers hold
 * a transaction and the team's roster lock; a status that cannot be read keeps him out of the spot, never out of the add.
 * `eligible`: who fits the rule, where the caller has read it already for several players at once (minorsEligibleIds).
 */
export async function fitsOpenMinorsSpot(db: HostedDb, league: { id: string; settings?: unknown; name?: string }, playerId: string, rows: readonly { slot: string | null }[], activeOpen: boolean, eligible?: ReadonlySet<string>): Promise<boolean> {
  if (openMinorsSpots(leagueRosterSlotsOf(league.settings), rows, reserveRosterOf(league.settings)) <= 0) return false;
  if (activeOpen && resolveRules(savedRulesOf(league.settings)).roster.minors.locked) return false;
  if (eligible) return eligible.has(playerId);
  try { return !!(await rosterStatusFor(db, league, [{ playerId, slot: null }], { write: false, storedOnly: true })).get(playerId)?.minorsOk; }
  catch (e) { console.warn("[rosterStatus] minors fit unavailable:", e); return false; }
}

/**
 * The ids that qualify for this league's minors spot right now, in the order given. The eligibility rule is
 * rosterStatusFor's minorsOk (the league's minors rules in shared/hosted/rules.ts); this only batches the call.
 */
export async function minorsEligibleIds(db: HostedDb, league: { id: string; settings: unknown; name?: string }, ids: string[]): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < ids.length; i += MINORS_CHECK_CHUNK) {
    const chunk = ids.slice(i, i + MINORS_CHECK_CHUNK);
    const status = await rosterStatusFor(db, league, chunk.map((playerId) => ({ playerId, slot: null })), { write: false });
    for (const id of chunk) if (status.get(id)?.minorsOk) out.push(id);
  }
  return out;
}

/** Age in whole years on a date, from an ISO birth date; null without one. */
export function ageOn(birthDate: unknown, today: string): number | null {
  const b = birthDate ? String(birthDate).slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  let years = Number(today.slice(0, 4)) - Number(b.slice(0, 4));
  if (today.slice(5) < b.slice(5)) years -= 1;
  return years >= 0 ? years : null;
}

/** A player's age on `today`: from his birth date when there is one, else the stored age column. */
export function playerAge(p: { birthDate?: unknown; age?: unknown } | null | undefined, today: string): number | null {
  return ageOn(p?.birthDate, today) ?? (p?.age != null ? Number(p.age) : null);
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}
