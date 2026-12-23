/**
 * Contract history. Pure: what a contract league remembers about each
 * player's contracts, and the line a history row prints. Every signing, Set Years pick (or the 1-year default), rollover
 * countdown, raise or release, cut, claim, trade and commissioner edit writes one row to hosted_contract_history (migration
 * 0135; server/hosted/contractHistory.ts writes and reads it, and does nothing until the table exists).
 */
import { fmtMoney } from "./money";
import { contractTermLine, raiseReason, type SalaryTerms } from "./contractMode";

/** The kinds of row, in the order a contract meets them. */
export const CONTRACT_EVENTS = ["signed", "claimed", "years_set", "years_defaulted", "traded", "edited", "counted_down", "renewed", "raised", "expired", "cut", "held", "extended", "tagged", "let_go", "locked", "resigned", "tendered", "matched", "compensated", "arbitrated"] as const;
export type ContractEvent = (typeof CONTRACT_EVENTS)[number];

export const CONTRACT_EVENT_LABELS: Record<ContractEvent, string> = {
  signed: "Signed", claimed: "Claimed", years_set: "Years Set", years_defaulted: "1-Year Deal", traded: "Traded",
  edited: "Changed by the Commissioner", counted_down: "Rollover", expired: "Contract Ran Out", cut: "Cut",
  // Rules v2: the rollover's escalator.
  raised: "Salary Raise",
  // The every-player-kept model: a floating player carried into the next season on the same row.
  renewed: "Kept",
  // Step 2: the Decision Window. `extended` prints rows written before rules v2 took extensions out.
  held: "Contract Ran Out", extended: "Extended", tagged: "Franchise Tag", let_go: "Let Go",
  // The every-player-kept model: a floating player locked into a contract, and a contract that ran out re-signed.
  locked: "Locked", resigned: "Re-Signed",
  // Step 2b: restricted free agency (rows written before rules v2 took it out) and arbitration.
  tendered: "Tendered", matched: "Offer Matched", compensated: "Pick Taken", arbitrated: "Arbitration Raise",
};

/** One row as the writer hands it over. `detail` carries what the line needs beyond the contract. */
export interface ContractEventInput {
  playerId: string;
  franchiseId: string | null;
  event: ContractEvent;
  season: number;
  salary: number | null;
  years: number | null;
  startSeason: number | null;
  actorUserId?: string | null;
  detail?: ContractEventDetail;
  at?: number | Date;
}

export interface ContractEventDetail {
  /** signed: auction | pickup | claim | draft | import; claimed: the bid. */
  via?: string;
  bid?: number | null;
  /** claimed: the bid the team offered, when Winning Bid Pays priced the claim under it (the price is `bid`). */
  offered?: number;
  /** traded: the teams. */
  fromFranchiseId?: string;
  toFranchiseId?: string;
  /** cut: the dead money by season, and its total. */
  deadMoney?: Record<string, number>;
  /** claimed: dead money this claim cleared from the cutting team. */
  cleared?: number;
  /** edited: what changed and why. */
  change?: string;
  reason?: string | null;
  /** years_set by the commissioner for a team. */
  byCommissioner?: boolean;
  /** counted_down: years left after the rollover. */
  yearsLeft?: number;
  /** counted_down: a rookie deal in a Minors spot whose years wait (step 2, D7). */
  rookieClock?: boolean;
  /** extended: the salary before, the raise and where he finished; tagged: the salary before; raised: the salary before and the raise. */
  from?: number;
  raise?: number;
  tier?: string;
  /** raised: his dollars earned in `earnedSeason` (Player Values; null under a static raise), and whether a rookie deal took the whole difference. */
  earned?: number | null;
  /** years_set, years_defaulted and raised: the salary terms locked into the deal at signing (contractMode.SalaryTerms, Dec 1 2026). */
  terms?: SalaryTerms;
  /** years_set: the team picked the contract type itself (Team's Choice), so the line names it. */
  typePicked?: boolean;
  earnedSeason?: number;
  rookie?: boolean;
  /** counted_down: what he was paid in the season that ended, where the rollover then raised his salary (the row's own salary is the new one). */
  paid?: number;
  /** let_go: the Decision Window closed with no decision; compensated: the 24 hours to match passed. */
  auto?: boolean;
  /** traded (step 2b): the share of his salary the sending team keeps, and through which season. */
  retainPct?: number;
  retainThrough?: number;
  /** tendered: the compensation round; matched, compensated: the signing team, and the pick taken. */
  compRound?: number;
  signingFranchiseId?: string;
  pick?: string | null;
}

/** A stored row with its date, as the reads pass it to contractEventLine. */
export interface ContractHistoryRow extends Omit<ContractEventInput, "at" | "detail"> { at: string; detail: ContractEventDetail }

const term = (r: Pick<ContractEventInput, "years" | "startSeason">) => (r.years != null && r.startSeason != null ? contractTermLine({ years: r.years, startSeason: r.startSeason }) : null);

/** The history line for one row: "Rally Boys signed him at the auction, starting at $45 (3 Years, 2027 to 2029)." `team` names franchise ids. */
export function contractEventLine(r: Pick<ContractHistoryRow, "event" | "salary" | "years" | "startSeason" | "detail" | "franchiseId" | "actorUserId">, team: (id: string | null | undefined) => string, unit = "$"): string {
  const d = r.detail ?? {};
  // A salary can rise at each rollover (rules v2), so no line promises "a year": a deal of more than one season starts
  // at its salary, a 1-year deal is at it.
  const money = r.salary != null ? fmtMoney(r.salary, unit) : null;
  const multi = Number(r.years) > 1;
  /** After a signing verb: ", starting at $45" or " at $6". */
  const signedAt = money ? (multi ? `, starting at ${money}` : ` at ${money}`) : "";
  // Rows written before rules v2 (extended, matched) keep the words they were written under.
  const pay = money ? `${money} a year` : null;
  const t = term(r);
  const who = team(r.franchiseId);
  switch (r.event) {
    case "signed": {
      const how = d.via === "auction" ? "at the auction" : d.via === "pickup" ? "as an in-season pickup" : d.via === "draft" ? "at the draft" : d.via === "rookie" ? "to a rookie deal at the rookie draft" : "";
      return `${who} signed him${how ? ` ${how}` : ""}${signedAt}${t ? ` (${t})` : ""}.`;
    }
    case "claimed":
      return `${who} claimed him${d.bid != null ? ` for a ${fmtMoney(d.bid, unit)} bid` : ""}${money ? `, salary ${money}` : ""}${t ? ` (${t})` : ""}.${d.cleared ? ` That cleared ${fmtMoney(d.cleared, unit)} of dead money from the team that cut him.` : ""}`;
    case "years_set":
      return `${who} picked ${t ?? "his years"}${d.typePicked && d.terms ? `, a ${d.terms.kind} contract` : ""}${signedAt}${d.byCommissioner ? " (set by the commissioner)" : ""}.`;
    case "years_defaulted":
      return `The time to pick his years passed, so he signed for ${Number(r.years) > 1 ? `${r.years} years` : "1 year"}${money ? ` at ${money}` : ""}.`;
    case "traded":
      return `Traded from ${team(d.fromFranchiseId)} to ${team(d.toFranchiseId)}, contract unchanged${money ? `, salary ${money}` : ""}${t ? ` (${t})` : ""}.${d.retainPct ? ` ${team(d.fromFranchiseId)} keeps paying ${d.retainPct}% of his salary${d.retainThrough ? ` through ${d.retainThrough}` : ""}.` : ""}`;
    case "edited":
      return `The commissioner changed his contract: ${d.change || "no change"}${d.reason ? ` (${d.reason})` : ""}.`;
    case "counted_down":
      if (d.rookieClock) return `He spent the season in the Minors, so his rookie deal's years wait${t ? `: ${t}` : ""}.`;
      return `The rollover counted his contract down: ${d.yearsLeft === 1 ? "final year" : `${d.yearsLeft ?? "some"} years left`}${money ? `, salary ${money}` : ""}.`;
    case "renewed":
      return `Kept for ${r.startSeason ?? "another season"}: he floats${money ? `, salary ${money}` : ""}.`;
    case "raised":
    {
      const dropped = d.from != null && r.salary != null && Number(r.salary) < Number(d.from);
      return `The rollover ${dropped ? "lowered" : "raised"} his salary${d.from != null ? ` from ${fmtMoney(d.from, unit)}` : ""}${r.salary != null ? ` to ${fmtMoney(r.salary, unit)}` : ""}: ${raiseReason({ earned: d.earned, season: d.earnedSeason, rookie: d.rookie, terms: d.terms ?? null, dropped }, unit)}.`;
    }
    case "expired":
      return `His contract ran out at the rollover${t ? ` (${t})` : ""}, so he became a free agent.`;
    case "held":
      return `His contract ran out at the rollover${t ? ` (${t})` : ""}. ${who} decides in the Decision Window.`;
    case "extended":
      return `${who} extended him${t ? ` (${t})` : ""}${pay ? ` at ${pay}` : ""}${d.from != null && d.raise != null ? `: ${fmtMoney(d.from, unit)} plus ${fmtMoney(d.raise, unit)}${d.tier ? ` (${d.tier.toLowerCase()} at his position)` : ""}` : ""}${d.byCommissioner ? " (set by the commissioner)" : ""}.`;
    case "tagged":
      return `${who} used the Franchise Tag on him${t ? ` (${t})` : ""}${money ? ` at ${money}` : ""}${d.byCommissioner ? " (set by the commissioner)" : ""}.`;
    case "locked":
    case "resigned":
      return `${who} ${r.event === "locked" ? "locked him into a contract" : "re-signed him"}${t ? ` (${t})` : ""}${money ? ` at ${money}` : ""}${d.from != null && r.salary != null && Number(d.from) !== Number(r.salary) ? `, up from ${fmtMoney(d.from, unit)}` : ""}${d.byCommissioner ? " (set by the commissioner)" : ""}.`;
    case "let_go":
      return d.auto ? "The Decision Window closed with no decision, so he went into the Free-Agent Auction." : `${who} let him go into the Free-Agent Auction${d.byCommissioner ? " (set by the commissioner)" : ""}.`;
    case "tendered":
      return `${who} tendered him into the Free-Agent Auction${d.byCommissioner ? " (set by the commissioner)" : ""}. ${who} can match any team that signs him${d.compRound ? ` or take a round ${d.compRound} pick` : ""}.`;
    case "matched":
      return `${who} matched ${team(d.signingFranchiseId)}${pay ? ` at ${pay}` : ""} and kept him${d.byCommissioner ? " (set by the commissioner)" : ""}.`;
    case "compensated":
      return `${team(d.signingFranchiseId)} kept him${d.auto ? " when the 24 hours to match passed" : ""}, and ${who} ${d.pick ? `took their ${d.pick} pick` : "got no pick (none was left)"}.`;
    case "arbitrated":
      return `Arbitration raised his salary${d.from != null && d.raise != null ? ` from ${fmtMoney(d.from, unit)} by ${fmtMoney(d.raise, unit)}` : ""}${r.salary != null ? ` to ${fmtMoney(r.salary, unit)}` : ""}.`;
    case "cut": {
      const total = Object.values(d.deadMoney ?? {}).reduce((n, x) => n + Number(x || 0), 0);
      const seasons = Object.entries(d.deadMoney ?? {}).filter(([, v]) => Number(v) > 0).sort(([a], [b]) => Number(a) - Number(b)).map(([s, v]) => `${fmtMoney(Number(v), unit)} in ${s}`);
      return `${who} cut him${total > 0 ? `: ${seasons.join(", ")} of dead money` : ", free of dead money"}.`;
    }
  }
}

/** Above a player's history when there is none yet. */
export const CONTRACT_HISTORY_EMPTY = "No contract history yet. Signings, cuts, trades and changes show here from now on.";
/** Where the table is not set up yet (migration 0135 not applied). */
export const CONTRACT_HISTORY_SOON = "Contract history starts once the league's history table is switched on.";
