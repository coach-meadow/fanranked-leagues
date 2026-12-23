/**
 * Restricted free agency in a contract league. Pure: no I/O. The one owner of:
 *
 *   - the tender: a fourth choice in the Decision Window for a deal that ran out. He goes into the Free-Agent Auction like
 *     a let-go player, but his old team keeps the right to match. Each team tenders up to `perTeam` deals a season;
 *   - the match: once another team signs him before the season starts (the auction, or any pickup), his old team has 24
 *     hours to match the winning salary (he comes back and his old team picks his years) or take the compensation pick;
 *     after 24 hours it takes the pick;
 *   - the compensation pick: the signing team's own pick in the commissioner's round of the next draft it still holds
 *     (that round or a later one of the nearest draft);
 *   - the words.
 *
 * The settings (keepers.contracts.rfa, off by default) are keeperSalaryCap.ts's; the server side is
 * server/hosted/contractRfa.ts.
 */
import { type RfaSettings } from "./keeperSalaryCap";
import { fmtMoney } from "./money";

export type { RfaSettings };

/** How long the old team has to match after another team signs a tendered player. */
export const RFA_MATCH_WINDOW_MS = 24 * 60 * 60 * 1000;

/** "2nd round". */
export const roundWord = (r: number): string => { const v = r % 100; return `${r}${v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][r % 10] ?? "th"} round`; };

/** A tender as the league log keeps it (contract_tendered). */
export interface Tender { playerId: string; franchiseId: string; season: number; atMs: number }

/** A signing by another team after the tender: the contract he signed now. */
export interface RfaSigning { franchiseId: string; salary: number; signedAtMs: number }

export type RfaStage = "unsigned" | "match_open" | "lapsed" | "resolved" | "expired";

/**
 * Where a tender stands now: `resolved` (logged), `unsigned` (nobody signed him yet, before Opening Day), `expired` (the
 * season started and nobody signed him), `match_open` (another team signed him and the 24 hours run), `lapsed` (the 24
 * hours passed: the old team takes the pick, the job does it). A signing back with his old team resolves it as returned.
 */
export function rfaStage(t: Tender, signing: RfaSigning | null, p: { resolved: boolean; nowMs: number; openingDayPassed: boolean }): RfaStage {
  if (p.resolved) return "resolved";
  if (!signing || signing.signedAtMs <= t.atMs) return p.openingDayPassed ? "expired" : "unsigned";
  if (signing.franchiseId === t.franchiseId) return "resolved";
  return p.nowMs < signing.signedAtMs + RFA_MATCH_WINDOW_MS ? "match_open" : "lapsed";
}

/** The pick a team gives up as compensation: among its own unused picks, the nearest draft's `round` or later. */
export function compensationPick<P extends { id: string; season: number; round: number; usedByDraftId?: string | null }>(held: readonly P[], round: number, fromSeason: number): P | null {
  return held.filter((p) => !p.usedByDraftId && Number(p.season) >= fromSeason && Number(p.round) >= round)
    .sort((a, b) => Number(a.season) - Number(b.season) || Number(a.round) - Number(b.round))[0] ?? null;
}

/** The line over an open match: "Rivals signed him at $14 a year. Match by Mar 22, 3 PM ET, or take their 2nd round pick." */
export function matchLine(p: { signingTeam: string; salary: number; hoursLeft: number; compRound: number; unit?: string; /** Another team's tender, as the rest of the league reads it. */ tenderingTeam?: string | null }): string {
  const left = p.hoursLeft <= 1 ? "under an hour" : `${p.hoursLeft} hours`;
  const signed = `${p.signingTeam} signed him at ${fmtMoney(p.salary, p.unit ?? "$")} a year.`;
  if (p.tenderingTeam) return `${signed} ${p.tenderingTeam} has ${left} to match or take the ${roundWord(p.compRound)} pick.`;
  return `${signed} You have ${left} to match, or take their ${roundWord(p.compRound)} pick. With no answer you take the pick.`;
}

/** The league chat lines. */
export function rfaChatLine(p: { action: "tender" | "matched" | "compensated"; team: string; player: string; signingTeam?: string; salary?: number; pick?: string | null; auto?: boolean }, unit = "$"): string {
  if (p.action === "tender") return `${p.team} tendered ${p.player}. He goes into the Free-Agent Auction, and ${p.team} can match any team that signs him.`;
  if (p.action === "matched") return `${p.team} matched the offer from ${p.signingTeam ?? "another team"} for ${p.player} at ${fmtMoney(p.salary ?? 0, unit)} a year and keeps him.`;
  const signer = p.signingTeam ?? "the signing team";
  const when = p.auto ? " after 24 hours with no match" : "";
  return p.pick ? `${p.team} lets ${signer} keep ${p.player} and takes ${signer}'s ${p.pick} pick${when}.`
    : `${p.team} lets ${signer} keep ${p.player}${when}. ${signer} has no pick left to give.`;
}

/** The league log's sentence (activity feed). */
export function rfaLogText(action: string, p: { team?: string | null; name?: string | null; signingTeam?: string | null; salary?: number | null; pick?: string | null; auto?: boolean; byCommissioner?: boolean }): string {
  const who = p.team ?? "A team", name = p.name ?? "a player", by = p.byCommissioner ? " (by the commissioner)" : "";
  if (action === "contract_tendered") return `${who} tendered ${name}${by}`;
  if (action === "contract_rfa_matched") return `${who} matched ${p.signingTeam ?? "another team"} for ${name} at ${fmtMoney(p.salary ?? 0)} a year${by}`;
  return `${who} took ${p.pick ? `${p.signingTeam ?? "another team"}'s ${p.pick} pick` : "no pick (none was left)"} for ${name}${p.auto ? " when the 24 hours passed" : by}`;
}

/** The rule sentences (contract mode with RFA on). */
export function rfaRuleSentences(s: RfaSettings): string[] {
  if (!s.enabled) return [];
  return [
    `Restricted free agency: in the Decision Window each team can tender ${s.perTeam === 1 ? "one deal" : `up to ${s.perTeam} deals`} a season that ran out. A tendered player goes into the Free-Agent Auction.`,
    `If another team signs him before the season starts, his old team has 24 hours to match the salary and keep him, or it takes the signing team's ${roundWord(s.compRound)} pick (or its next pick after that round).`,
  ];
}

export const RFA_HELP = "A player you tendered goes into the Free-Agent Auction. When another team signs him, you have 24 hours to match his salary and keep him, or take that team's pick.";
export const RFA_NOT_OPEN = "There is no offer to answer for him.";
