/**
 * Orphan teams and the league marketplace (dynasty build plan 7.5). Pure:
 * the marketplace settings a commissioner opts into, the orphan map kept in
 * league settings (no migration), the plain-sentence league summary a
 * public page shows, and the roster pitch for an open team.
 */
import { WAIVER_MODE_LABELS, resolveWaiverSettings } from "./waivers";
import { REVIEW_MODE_LABELS, resolveReviewPolicy } from "./transactions";
import { salaryCapLine } from "./keeperSalaryCap";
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

/** Plain sentences a manager shopping for a league wants first. */
export function leagueSummary(settings: unknown, kind: string, teamCount: number): string[] {
  const s = settings ?? {};
  const out: string[] = [];
  const format = fieldAt(s, "scoring", "format") ?? fieldAt(s, "game", "format") ?? null;
  const categories = fieldAt(s, "scoring", "categories", "length");
  if (format) out.push(`${SCORING_LABELS[format as string] ?? format}${categories ? ` with ${categories} categories` : ""}.`);
  out.push(`${teamCount} teams.`);
  // Read as saved: `minors` is not a RosterSlots key.
  const slots: Record<string, unknown> | null = leagueRosterSlotsOf(s);
  if (slots) { const n = Object.values(slots).reduce((a: number, b) => a + (Number(b) || 0), 0); if (n) out.push(`${n} roster spots${slots.MiLB || slots.minors ? ` including ${slots.MiLB ?? slots.minors} minors spots` : ""}.`); }
  const cap = salaryCapLine(s);
  if (cap) out.push(`${cap.charAt(0).toUpperCase()}${cap.slice(1)}.`);
  const keepers = fieldAt(s, "keepers", "count");
  if (keepers) out.push(`${keepers} keepers.`);
  // A best ball league has no waivers or trades to describe (E1).
  if (bestBallLeagueOn(s)) out.push(BEST_BALL_SUMMARY);
  else {
    if (kind === "dynasty" || fieldAt(s, "waivers")) { try { out.push(`Waivers: ${WAIVER_MODE_LABELS[resolveWaiverSettings(s, kind).mode]}.`); } catch { /* no waiver settings */ } }
    if (kind === "dynasty" || fieldAt(s, "trades")) { try { out.push(`Trades: ${REVIEW_MODE_LABELS[resolveReviewPolicy(s).mode]}.`); } catch { /* no trade settings */ } }
  }
  const dues = fieldAt(s, "dues", "amount");
  if (dues) out.push(`Dues ${fmtMoney(dues as number | string)}.`);
  return out;
}

export interface PitchPlayer { name: string; rank: number | null; positions?: string[] | null }
/** The open team's best players, staff rank first, then whoever has a rank at all, then the rest. */
export function rosterPitch(players: PitchPlayer[], n = 5): string[] {
  const sorted = [...players].sort((a, b) => (a.rank ?? 9e9) - (b.rank ?? 9e9) || a.name.localeCompare(b.name));
  return sorted.slice(0, n).map((p) => `${p.name}${p.positions?.length ? ` (${p.positions.join("/")})` : ""}${p.rank != null ? `, ranked ${p.rank}` : ""}`);
}
