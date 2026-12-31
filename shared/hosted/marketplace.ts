/**
 * Orphan teams and the league marketplace (dynasty build plan 7.5). Pure:
 * the marketplace settings a commissioner opts into, the orphan map kept in
 * league settings (no migration), the plain-sentence league summary a
 * public page shows, and the roster pitch for an open team.
 */
import { WAIVER_MODE_LABELS, resolveWaiverSettings } from "./waivers";
import { REVIEW_MODE_LABELS, resolveReviewPolicy } from "./transactions";
import { resolveSalaryCap, salaryCapLine } from "./keeperSalaryCap";
import { fmtMoney } from "./money";
import { bestBallLeagueOn, BEST_BALL_SUMMARY } from "./bestBallLeague";
import { leagueRosterSlotsOf } from "./rosterSlots";
import { fieldAt } from "./jsonRead";

/**
 * One opt-in: `listed` is the commissioner's "Looking for Managers" switch. It puts the league on
 * the marketplace (/leagues/market), on the Host page's Leagues Looking for Managers tab while a seat is open,
 * and opens its public page. `blurb` is the one-line pitch those listings show.
 */
export interface MarketplaceSettings { listed: boolean; blurb: string; contact: string }
/** The one-line pitch. It was a 600-character blurb before any league used it; no stored blurb is longer. */
export const BLURB_MAX = 140;
export const CONTACT_MAX = 200;

export function resolveMarketplace(settings: unknown): MarketplaceSettings {
  const m = fieldAt(settings, "marketplace") ?? {};
  const blurb = fieldAt(m, "blurb"), contact = fieldAt(m, "contact");
  return { listed: !!fieldAt(m, "listed"), blurb: typeof blurb === "string" ? blurb.slice(0, BLURB_MAX) : "", contact: typeof contact === "string" ? contact.slice(0, CONTACT_MAX) : "" };
}

export function validateMarketplace(v: unknown): string | null {
  if (!v || typeof v !== "object") return "marketplace settings must be an object";
  const { listed, blurb, contact } = v as Record<string, unknown>;
  if (listed != null && typeof listed !== "boolean") return "listed must be boolean";
  if (blurb != null && (typeof blurb !== "string" || blurb.length > BLURB_MAX)) return `the blurb runs up to ${BLURB_MAX} characters`;
  if (contact != null && (typeof contact !== "string" || contact.length > CONTACT_MAX)) return `contact runs up to ${CONTACT_MAX} characters`;
  return null;
}

export interface OrphanEntry { openedAt: string; note: string }
export function orphanMap(settings: unknown): Record<string, OrphanEntry> {
  const o = fieldAt(settings, "orphans");
  if (!o || typeof o !== "object") return {};
  const out: Record<string, OrphanEntry> = {};
  for (const [id, e] of Object.entries(o)) if (e && typeof e === "object") out[id] = { openedAt: String(fieldAt(e, "openedAt") ?? ""), note: String(fieldAt(e, "note") ?? "").slice(0, 300) };
  return out;
}

/**
 * One team's row on the Open Teams panel (Settings, Members): what it says beside the team's name and the one button
 * it carries. Dec 4 2026: a team nobody had managed yet read "unclaimed" with an Open Team button in every league, and
 * pressing it in a private league listed the team nowhere. Such a team already takes a manager by the invite link or
 * its claim link, so it gets Open Team only where the league has a public page to list it on (`showable`: public, or
 * listed as Looking for Managers). The commissioner's own team never opens. `openedOn` is the listed
 * team's opening day as the page formats it.
 */
export function openTeamRow(team: { userId?: string | null }, o: { listed: boolean; openedOn?: string | null; commissionerUserId?: string | null; showable: boolean }): { says: string; action: "open" | "close" | null } {
  if (o.listed) return { says: o.openedOn ? `open since ${o.openedOn}` : "open", action: "close" };
  if (team.userId) return team.userId === o.commissionerUserId ? { says: "the commissioner's team", action: null } : { says: "has a manager", action: "open" };
  return o.showable
    ? { says: "no manager yet. Open it to list it on the public page", action: "open" }
    : { says: "no manager yet. Send its claim link from Invite", action: null };
}

export const SCORING_LABELS: Record<string, string> = { roto_5x5: "Rotisserie", roto: "Roto", h2h_categories: "Head-to-head categories", h2h_points: "Head-to-head points", points: "Points", season_points: "Season points" };

/** The same scorings as a table column names them. Every roto league reads "Roto", whichever key it was saved under. */
const SCORING_SHORT: Record<string, string> = { roto_5x5: "Roto", roto: "Roto", h2h_categories: "H2H Categories", h2h_points: "H2H Points", points: "Points", season_points: "Season Points" };

/** A league's setup, one fact per field, for the open leagues table. Null where the league has none or never set it. */
export interface LeagueFacts {
  /** The saved scoring key and its table name. */
  scoringFormat: string | null; scoring: string | null; categories: number | null;
  rosterSpots: number | null; minorsSpots: number | null; keepers: number | null;
  /** The team salary cap as printed, "$1,000"; null when the league has none. */
  salaryCap: string | null;
  /** Null in a best ball league, which has neither (E1). */
  waivers: string | null; tradeReview: string | null;
  /** Dues as a number to sort by, and as printed. The words come from here so the listing page does not load the rules. */
  dues: number | null; duesText: string | null;
}

const countOf = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
/** A setting's label, or null when the saved settings cannot be read. */
const labelOf = (read: () => string): string | null => { try { return read(); } catch { return null; } };

export function leagueFacts(settings: unknown, kind: string): LeagueFacts {
  const s = settings ?? {};
  const format = (fieldAt(s, "scoring", "format") ?? fieldAt(s, "game", "format") ?? null) as string | null;
  // Read as saved: `minors` is not a RosterSlots key.
  const slots: Record<string, unknown> | null = leagueRosterSlotsOf(s);
  const cap = resolveSalaryCap(s);
  const bestBall = bestBallLeagueOn(s);
  const dues = countOf(fieldAt(s, "dues", "amount"));
  return {
    scoringFormat: format || null, scoring: format ? SCORING_SHORT[format] ?? format : null,
    categories: countOf(fieldAt(s, "scoring", "categories", "length")),
    rosterSpots: slots ? countOf(Object.values(slots).reduce((a: number, b) => a + (Number(b) || 0), 0)) : null,
    minorsSpots: countOf(slots?.MiLB || slots?.minors),
    keepers: countOf(fieldAt(s, "keepers", "count")),
    salaryCap: cap.enabled && countOf(cap.amount) ? fmtMoney(cap.amount) : null,
    waivers: !bestBall && (kind === "dynasty" || fieldAt(s, "waivers")) ? labelOf(() => WAIVER_MODE_LABELS[resolveWaiverSettings(s, kind).mode]) : null,
    tradeReview: !bestBall && (kind === "dynasty" || fieldAt(s, "trades")) ? labelOf(() => REVIEW_MODE_LABELS[resolveReviewPolicy(s).mode]) : null,
    dues, duesText: dues ? fmtMoney(dues) : null,
  };
}

/** Plain sentences a manager shopping for a league wants first. */
export function leagueSummary(settings: unknown, kind: string, teamCount: number): string[] {
  const s = settings ?? {};
  const f = leagueFacts(s, kind);
  const out: string[] = [];
  if (f.scoringFormat) out.push(`${SCORING_LABELS[f.scoringFormat] ?? f.scoringFormat}${f.categories ? ` with ${f.categories} categories` : ""}.`);
  out.push(`${teamCount} teams.`);
  if (f.rosterSpots) out.push(`${f.rosterSpots} roster spots${f.minorsSpots ? ` including ${f.minorsSpots} minors spots` : ""}.`);
  const cap = salaryCapLine(s);
  if (cap) out.push(`${cap.charAt(0).toUpperCase()}${cap.slice(1)}.`);
  if (f.keepers) out.push(`${f.keepers} keepers.`);
  // A best ball league has no waivers or trades to describe (E1).
  if (bestBallLeagueOn(s)) out.push(BEST_BALL_SUMMARY);
  if (f.waivers) out.push(`Waivers: ${f.waivers}.`);
  if (f.tradeReview) out.push(`Trades: ${f.tradeReview}.`);
  if (f.duesText) out.push(`Dues ${f.duesText}.`);
  return out;
}

export interface PitchPlayer { name: string; rank: number | null; positions?: string[] | null }
/** The open team's best players, staff rank first, then whoever has a rank at all, then the rest. */
export function rosterPitch(players: PitchPlayer[], n = 5): string[] {
  const sorted = [...players].sort((a, b) => (a.rank ?? 9e9) - (b.rank ?? 9e9) || a.name.localeCompare(b.name));
  return sorted.slice(0, n).map((p) => `${p.name}${p.positions?.length ? ` (${p.positions.join("/")})` : ""}${p.rank != null ? `, ranked ${p.rank}` : ""}`);
}
