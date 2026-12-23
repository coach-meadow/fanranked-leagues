/**
 * Dues payouts by standings (dynasty build plan 5.5, extra). Pure: the
 * payout table lives at settings.dues.payouts as [{ place, pct }]; the pot
 * is what the ledger collected; lines pair places with the final order.
 * Payouts are rows the commissioner adds: the setup wizard and League Settings edit them with one
 * editor, over the rows, labels, choices and total below. A new league's places pay the final finish and it can add a
 * Regular Season row (placesPay); every older league keeps paying its standings.
 */
import { ordinal } from "./ordinal";
import { finishOrder } from "./standings";
import { TEAM_COUNT_MAX } from "./draftMath";
import { fmtMoney } from "./money";
import { fieldAt } from "./jsonRead";

/** A row of the split: a finishing place, or the regular season, which pays 1st place of the
 *  regular-season standings (the league's own order and tie-breakers).
 */
export type PayoutKind = "regular_season";
export interface PayoutRule { place: number; pct: number; kind?: PayoutKind }

/** How a league ranks its payout places. "finish": the final finish, playoffs included (every league made from Oct
 *  2026 on, stored as settings.dues.placesPay). "standings": the standings, as every older league has paid. */
export type PlacesPay = "finish" | "standings";
export const placesPay = (settings: { dues?: { placesPay?: unknown } | null } | null | undefined): PlacesPay => (settings?.dues?.placesPay === "finish" ? "finish" : "standings");
/** What every league made from Oct 2026 on pays its places by (newLeagueDues stamps it; the wizard offers by it). */
export const NEW_LEAGUE_PLACES_PAY: PlacesPay = "finish";

/** The Regular Season row's name. */
export const REGULAR_SEASON_LABEL = "Regular Season";
export const isRegularSeasonPayout = (r: unknown): boolean => fieldAt(r, "kind") === "regular_season";

/** Places first, in place order, then the regular season. */
const payoutOrder = (a: PayoutRule, b: PayoutRule) => Number(isRegularSeasonPayout(a)) - Number(isRegularSeasonPayout(b)) || a.place - b.place;
/** What a league that never saved a split pays: leagues made before Oct 2026. A new league always saves its own split,
 *  an empty one too (newLeagueDues). */
export const DEFAULT_PAYOUTS: PayoutRule[] = [{ place: 1, pct: 60 }, { place: 2, pct: 30 }, { place: 3, pct: 10 }];

/** When every new league began saving its own split (newLeagueDues, #2969, merged Oct 14 2026 5:41 PM Pacific). */
const NEW_LEAGUE_DUES_SINCE = "2026-10-15T00:41:46Z";

/** A league imported from a host (settings.importedFrom) on or after NEW_LEAGUE_DUES_SINCE is a new league, though the
 *  host imports did not save its split until Dec 2026: with no saved split it has none, as a wizard league made then
 *  has. A league imported before then, or with no import time, keeps the 60/30/10 every older league pays. */
function importedNewLeague(settings: unknown): boolean {
  const from = fieldAt(settings, "importedFrom");
  const at = Date.parse(String(fieldAt(from, "importedAt") ?? ""));
  return !!fieldAt(from, "provider") && Number.isFinite(at) && at >= Date.parse(NEW_LEAGUE_DUES_SINCE);
}

/** A payout row as saved or sent: no field of it is checked yet. */
type GivenPayout = { place?: unknown; pct?: unknown; kind?: unknown } | null | undefined;

export function resolvePayouts(settings: unknown): PayoutRule[] {
  const raw: unknown = fieldAt(settings, "dues", "payouts");
  if (!Array.isArray(raw)) return importedNewLeague(settings) ? [] : DEFAULT_PAYOUTS;
  // A saved empty list is the commissioner's "no standings split" (no rows, or every row at 0%, so the whole pot
  // can go to prize pools), and every new league saves one (newLeagueDues). Only a league that never saved a split
  // gets the default.
  if (raw.length === 0) return [];
  // A row of an unknown kind pays nothing; a Regular Season row keeps its kind.
  const rules: PayoutRule[] = (raw as GivenPayout[]).filter((r): r is NonNullable<GivenPayout> => !!r && (r.kind == null || isRegularSeasonPayout(r)) && Number.isInteger(Number(r.place)) && Number(r.place) >= 1 && Number.isFinite(Number(r.pct)) && Number(r.pct) > 0)
    .map((r) => ({ place: Number(r.place), pct: Number(r.pct), ...(isRegularSeasonPayout(r) ? { kind: "regular_season" as const } : {}) }));
  return rules.sort(payoutOrder);
}

/** Leagues run up to TEAM_COUNT_MAX teams (64, Sep 26 2026), so a payout can reach that place. */
export const MAX_PAYOUT_PLACE = TEAM_COUNT_MAX;

/** The last place a league can pay: its team count, capped at the team cap. */
export const maxPayoutPlace = (teamCount?: number | null): number =>
  Number.isInteger(teamCount) && (teamCount as number) >= 1 ? Math.min(MAX_PAYOUT_PLACE, teamCount as number) : MAX_PAYOUT_PLACE;

/** The longest free-text payouts note (settings.dues.note) League Settings saves. New leagues have none; an older league keeps its note editable until it is cleared.
 */
export const DUES_NOTE_MAX = 200;

/** A league's free-text payouts note (settings.dues.note), trimmed; "" when it has none. */
export const duesNoteOf = (settings: { dues?: { note?: unknown } | null } | null | undefined): string => {
  const note = settings?.dues?.note;
  return typeof note === "string" ? note.trim() : "";
};

/** The most a payout row can take, in percent of the pot (the editor's box and the check below). */
export const PAYOUT_PCT_MAX = 100;

/** The share of the pot the payout rows assign, in percent: the one sum the wizard, League Settings, the
 *  validator and the prize board read. */
export const payoutTotal = (rules: readonly { pct: unknown }[]): number => rules.reduce((n, r) => n + (Number(r.pct) || 0), 0);

/** The plain total line under the payout rows (wizard and Settings). Rounded to cents because an older league may
 *  hold decimal shares (10.1 + 20.2 sums to 30.299999999999997). The over-100 message is validatePayouts' alone. */
export const payoutTotalLine = (rules: readonly { pct: unknown }[]) => `${Math.round(payoutTotal(rules) * 100) / 100}% of the pot assigned.`;

/** Without a team count (settings validated before the league row is read) the cap is the team cap's places. Without `pays` (the
 *  section check, which has no league) a Regular Season row is accepted; the create and settings routes pass it. */
export function validatePayouts(given: unknown, teamCount?: number | null, pays?: PlacesPay): string | null {
  if (given == null) return null;
  const max = maxPayoutPlace(teamCount);
  if (!Array.isArray(given) || given.filter((r) => !isRegularSeasonPayout(r)).length > max) return `dues.payouts must be a list of up to ${max} places`;
  const v: GivenPayout[] = given;
  const regular = (r: GivenPayout): r is { place?: unknown; pct?: unknown; kind: "regular_season" } => isRegularSeasonPayout(r);
  const pctOk = (r: { pct?: unknown }) => typeof r.pct === "number" && r.pct >= 0 && r.pct <= PAYOUT_PCT_MAX;
  const pctProblem = `each payout needs a percent from 0 to ${PAYOUT_PCT_MAX}`;
  const places = new Set<number>();
  let regularSeason = false;
  for (const r of v) {
    if (r && r.kind != null && !isRegularSeasonPayout(r)) return "each payout is a finishing place or the regular season";
    if (regular(r)) {
      if (r.place !== 1) return "the regular season payout is for 1st place";
      if (pays === "standings") return "this league's places pay the standings, so it has no regular season payout";
      if (!pctOk(r)) return pctProblem;
      if (regularSeason) return "the regular season is listed twice";
      regularSeason = true;
      continue;
    }
    if (!r || typeof r.place !== "number" || !Number.isInteger(r.place) || r.place < 1 || r.place > max) return `each payout needs a place from 1 to ${max}`;
    if (!pctOk(r)) return pctProblem;
    if (places.has(r.place)) return `place ${r.place} is listed twice`;
    places.add(r.place);
  }
  // Every row passed the checks above, so none is null here.
  if (payoutTotal(v as { pct: unknown }[]) > 100.0001) return "payouts add up to more than 100 percent";
  return null;
}

/** A payout row's key in a list: one row per place, and one for the regular season. */
export const payoutKey = (r: Pick<PayoutRule, "place" | "kind">) => (isRegularSeasonPayout(r) ? "regular_season" : `place_${r.place}`);

/** A payout row's name: "1st", "12th", "Regular Season". */
export const payoutLabel = (r: Pick<PayoutRule, "place" | "kind">) => (isRegularSeasonPayout(r) ? REGULAR_SEASON_LABEL : ordinal(r.place));

/** What a league saves: the rows above 0%, as { place, pct } (a Regular Season row keeps its kind), places in place
 *  order and then the regular season. A row at 0% pays nothing, so it is not saved. Each share is kept exactly as given
 *  (a stored 33.33 stays 33.33). */
export function payoutRows(rules: readonly PayoutRule[]): PayoutRule[] {
  return rules.filter((r) => Number(r.pct) > 0)
    .map((r): PayoutRule => (isRegularSeasonPayout(r) ? { place: r.place, pct: r.pct, kind: "regular_season" } : { place: r.place, pct: r.pct }))
    .sort(payoutOrder);
}

/** The saved rows in words, for summaries: "1st 60%, 3rd 30%, regular season 10%". Empty when no row pays. */
export function payoutsLine(rules: readonly PayoutRule[]): string {
  return payoutRows(rules).map((r) => (isRegularSeasonPayout(r) ? `regular season ${r.pct}%` : `${payoutLabel(r)} ${r.pct}%`)).join(", ");
}

/** A row the commissioner can add: its key, its name and the rule it starts as. */
export interface PayoutChoice { key: string; label: string; rule: Pick<PayoutRule, "place" | "kind"> }

/** The rows a league can add: every place from 1st to its last (maxPayoutPlace) and, where places pay the final
 *  finish, the regular season. Where places pay the standings, a Regular Season row would pay the same team as 1st,
 *  so it is not offered. */
export function payoutChoices(teamCount: number | null | undefined, pays: PlacesPay): PayoutChoice[] {
  const places = Array.from({ length: maxPayoutPlace(teamCount) }, (_, i) => {
    const rule = { place: i + 1 };
    return { key: payoutKey(rule), label: payoutLabel(rule), rule };
  });
  if (pays !== "finish") return places;
  const season: PayoutChoice["rule"] = { place: 1, kind: "regular_season" };
  return [...places, { key: payoutKey(season), label: payoutLabel(season), rule: season }];
}

/** The rows a league can still pay, in the order given: a smaller league (or a league whose places pay the standings)
 *  leaves the rest out. The wizard and League Settings show and save only these. Rows at 0% are kept (they are being
 *  typed). */
export function offeredPayouts(rules: readonly PayoutRule[], choices: readonly PayoutChoice[]): PayoutRule[] {
  const keys = new Set(choices.map((c) => c.key));
  return rules.filter((r) => keys.has(payoutKey(r)));
}

/** A new league's dues section: it always saves its own split, an empty one too, so it never pays the
 *  60/30/10 a league that never saved one pays, even when dues are first opened later; and its places pay the final
 *  finish.
 */
export function newLeagueDues(dues: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return { ...(dues ?? {}), payouts: Array.isArray(dues?.payouts) ? dues.payouts : [], placesPay: NEW_LEAGUE_PLACES_PAY };
}

/** The order payout places pay, best first: the final finish where the league pays it (finishOrder), else the
 *  standings as every older league has paid.
 */
export function placeOrder(settings: { dues?: { placesPay?: unknown } | null; playoffs?: Parameters<typeof finishOrder>[1] } | null | undefined, ranked: string[]): string[] {
  return placesPay(settings) === "finish" ? finishOrder(ranked, settings?.playoffs) : [...ranked];
}

/** The payouts' name on the wizard, League Settings, the Rules tab and the help: a Regular Season row is
 *  not a place, so the name says what every row is, a share of the pot.
 */
export const PAYOUTS_LABEL = "Payouts (% of the Pot)";
/** The Dues box heading over the payout lines, which are dollars; payoutPlacesNote says which order the places pay. */
export const PAYOUTS_HEADING = "Payouts";

/** The line under the payout rows saying which order the places pay. */
export const payoutPlacesNote = (pays: PlacesPay) => (pays === "finish"
  ? "Places pay the final finish, so in a league with playoffs 1st is the champion. Regular Season pays the team atop the regular-season standings."
  : "Places pay the standings.");

/** A line carries its kind only for a Regular Season row. */
export interface PayoutLine { place: number; pct: number; amount: number; franchiseId: string | null; kind?: PayoutKind }

/** Dollars per row from the pot: a place reads the order its places pay (best first), a Regular Season row the
 *  regular-season standings (the same order where places pay the standings). */
export function payoutLines(pot: number, rules: PayoutRule[], placeOrderBestFirst: string[], regularSeasonOrder: string[] = placeOrderBestFirst): PayoutLine[] {
  return rules.map((r) => {
    const season = isRegularSeasonPayout(r);
    const order = season ? regularSeasonOrder : placeOrderBestFirst;
    return { place: r.place, pct: r.pct, amount: Math.round(pot * r.pct) / 100, franchiseId: order[r.place - 1] ?? null, ...(season ? { kind: "regular_season" as const } : {}) };
  });
}

/**
 * The line over the payout split, as the Dues box prints it: the pot, who holds it ("Held by ..." from duesHeldTag),
 * what is still expected, and a note while places follow team slots because no standings are in.
 */
export function payoutPotLine(p: { pot: number; expected: number; source: string | null | undefined }, held: string | null): string {
  return `Pot ${fmtMoney(p.pot)}${held ? ` ${held.charAt(0).toLowerCase()}${held.slice(1)}` : ""}${p.expected > p.pot ? ` of ${fmtMoney(p.expected)} expected` : ""}${p.source === "draft_position" ? " · standings not in yet, places follow team slots" : ""}.`;
}
