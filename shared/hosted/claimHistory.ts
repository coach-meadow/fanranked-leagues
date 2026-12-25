/**
 * The League tab's Waivers card: every decided claim the viewer may read, by the day it was
 * decided. A manager's waivers read lists his own claims alone, while the league's move ledger already shows every
 * member how each run went (server/hosted/transactions.ts visibleTransactions: a claim is hidden only until its run), so
 * the two are joined here. The commissioner's read has every claim and needs no ledger. Pure.
 */
import { etDate } from "./etTime";
import { CLAIM_CANCELLED, CLAIM_HISTORY_LIMIT } from "./waivers";

/** A decided claim as the card draws it. */
export interface DecidedClaim { id: string; franchiseId: string; playerId: string; status: string; bid?: unknown; /** Who left the roster for him. */ dropPlayerId?: string | null; note?: string | null; resolvedAt?: string | null; createdAt?: string | null }

/** A row of the league's move ledger as GET /transactions sends it, as far as a claim reads it. */
export interface ClaimLedgerRow {
  id: string; kind: string; status: string; franchiseId?: string | null; createdAt?: string | null; executedAt?: string | null;
  payload?: { playerId?: string | null; dropPlayerId?: string | null; bid?: unknown; via?: string | null } | null;
  review?: { reason?: string | null } | null;
}

/** A row the waiver run decided: not an add queued for the next day, nor a drop queued alone. */
const isClaim = (r: ClaimLedgerRow): boolean =>
  r.kind === "waiver" && !!r.franchiseId && !!r.payload?.playerId && r.payload.via !== "free_agent" && r.payload.playerId !== r.payload.dropPlayerId;
const won = (r: ClaimLedgerRow): boolean => (r.status === "executed" || r.status === "reversed") && !!r.executedAt;
/** The run writes "outbid" on every claim that lost its player to another team, whatever system decided it. */
const lost = (r: ClaimLedgerRow): boolean => r.status === "rejected" && r.review?.reason === "outbid";

/**
 * When a losing claim was decided. The ledger keeps no time on it, so it is the first win of the same player once the
 * claim was in; null when no such win is in the rows (a player who joins his new team at the end of a locked week).
 */
function lostAt(r: ClaimLedgerRow, wins: readonly ClaimLedgerRow[]): string | null {
  const times = wins.filter((w) => w.payload!.playerId === r.payload!.playerId && w.executedAt! >= (r.createdAt ?? "")).map((w) => w.executedAt!);
  return times.sort()[0] ?? null;
}

/** The decided claims, newest first, up to CLAIM_HISTORY_LIMIT. `mine`: the viewer's team, whose claims come from its own read. */
export function leagueClaimHistory(i: { claims: readonly DecidedClaim[]; ledger: readonly ClaimLedgerRow[]; mine: string | null; isCommissioner: boolean }): DecidedClaim[] {
  const own = i.claims.filter((c) => c.status !== "pending");
  const others: DecidedClaim[] = [];
  if (!i.isCommissioner) {
    const rows = i.ledger.filter(isClaim);
    const wins = rows.filter(won);
    for (const r of rows) {
      if (r.franchiseId === i.mine) continue;
      const at = won(r) ? r.executedAt! : lost(r) ? lostAt(r, wins) : null;
      if (at) others.push({ id: r.id, franchiseId: r.franchiseId!, playerId: r.payload!.playerId!, status: won(r) ? "won" : "lost", bid: r.payload!.bid, dropPlayerId: r.payload!.dropPlayerId ?? null, note: r.status === "reversed" ? "reversed" : null, resolvedAt: at, createdAt: r.createdAt });
    }
  }
  const at = (c: DecidedClaim) => c.resolvedAt ?? c.createdAt ?? "";
  // One run's claims: the winner of a player over the teams that lost him, the best bid first.
  const rank = (c: DecidedClaim) => (c.status === "won" ? 0 : 1);
  return [...own, ...others]
    .sort((a, b) => at(b).localeCompare(at(a)) || a.playerId.localeCompare(b.playerId) || rank(a) - rank(b) || Number(b.bid ?? 0) - Number(a.bid ?? 0))
    .slice(0, CLAIM_HISTORY_LIMIT);
}

/**
 * The Waivers screen's rows: one a player given out, whose bidders open from it. A claim that lost sits
 * on its own row only where no winner's row in the list already names it.
 */
export function claimResults<T extends DecidedClaim>(claims: readonly T[], contests: readonly ClaimContest[]): T[] {
  const winners = new Set(claims.filter((c) => c.status === "won").map((c) => c.id));
  const named = new Set(contests.filter((c) => c.ids.some((id) => winners.has(id))).flatMap((c) => c.ids));
  return claims.filter((c) => c.status === "won" || !named.has(c.id));
}

/** The claims under their days, each day once, in the order they came. Days are Eastern, as every waiver run is. */
export function claimDays<T extends DecidedClaim>(claims: readonly T[]): { day: string; claims: T[] }[] {
  const out: { day: string; claims: T[] }[] = [];
  for (const c of claims) {
    const day = etDate(new Date(c.resolvedAt ?? c.createdAt ?? 0).getTime());
    const last = out[out.length - 1];
    if (last?.day === day) last.claims.push(c);
    else out.push({ day, claims: [c] });
  }
  return out;
}

/** One team's claim on a player the run gave out: what it bid (null where the claim was not decided by a bid) and how it ended. */
export interface ClaimBidder { franchiseId: string; bid: number | null; status: "won" | "lost" | "invalid" | "skipped" }
/** Every team that claimed one player in one run, the winner first. `ids`: the claims and ledger rows it is the answer for. */
export interface ClaimContest { ids: string[]; bidders: ClaimBidder[] }
/** A ledger row as the server holds it, with the claim it is for and the time it last moved. */
export type ContestLedgerRow = ClaimLedgerRow & { claimId?: string | null; updatedAt?: string | null };

/**
 * Who bid on each player. Only
 * a player a run has given out has an answer. `rows` are the ledger rows the viewer may read, so what this names is
 * what the ledger already shows him (server/hosted/waiverContests.ts); `hasBid` says whether a row was decided by a bid.
 *
 * A losing claim belongs to the first win of its player that was in when it lost: in a locked week the winner joins days
 * later, so the two need not carry one time. A claim the run could not use (a full roster, a group already filled) is a
 * bid too when it fell in that same run.
 */
export function claimContests(rows: readonly ContestLedgerRow[], hasBid: (r: { status: string; bid: unknown }) => boolean): ClaimContest[] {
  const claims = rows.filter(isClaim);
  const wins = claims.filter(won).sort((a, b) => a.executedAt!.localeCompare(b.executedAt!));
  // One contest per player and time: with several copies of a player, one run can have several winners.
  const contests = new Map<string, { runs: Set<string>; entries: { row: ContestLedgerRow; status: ClaimBidder["status"] }[] }>();
  const keyOf = (w: ContestLedgerRow) => `${w.payload!.playerId}|${w.executedAt}`;
  for (const w of wins) {
    const c = contests.get(keyOf(w)) ?? { runs: new Set([w.executedAt!]), entries: [] };
    c.entries.push({ row: w, status: "won" });
    contests.set(keyOf(w), c);
  }
  for (const l of claims.filter(lost)) {
    const win = wins.find((w) => w.payload!.playerId === l.payload!.playerId && w.executedAt! >= (l.createdAt ?? "") && (!l.updatedAt || (w.createdAt ?? "") <= l.updatedAt));
    const c = win && contests.get(keyOf(win));
    if (!c) continue;
    c.entries.push({ row: l, status: "lost" });
    if (l.updatedAt) c.runs.add(l.updatedAt);
  }
  for (const r of claims) {
    if (r.status !== "rejected" || lost(r) || !r.updatedAt || r.review?.reason === CLAIM_CANCELLED) continue;
    const c = [...contests].find(([key, x]) => key.startsWith(`${r.payload!.playerId}|`) && x.runs.has(r.updatedAt!))?.[1];
    if (c) c.entries.push({ row: r, status: /^group\b.* already won /.test(r.review?.reason ?? "") ? "skipped" : "invalid" });
  }
  return [...contests.values()].map(({ entries }) => {
    const bidders = entries
      .map(({ row, status }) => ({ franchiseId: row.franchiseId!, status, bid: hasBid({ status, bid: row.payload!.bid }) && row.payload!.bid != null ? Number(row.payload!.bid) : null }))
      .sort((a, b) => Number(b.status === "won") - Number(a.status === "won") || (b.bid ?? 0) - (a.bid ?? 0));
    // A team counts once, by the claim that won or else its best bid.
    const seen = new Set<string>();
    return {
      ids: entries.flatMap(({ row }) => [row.id, ...(row.claimId ? [row.claimId] : [])]),
      bidders: bidders.filter((b) => !seen.has(b.franchiseId) && !!seen.add(b.franchiseId)),
    };
  });
}

/** Why a claim that was turned down lost, in a few words. The run writes "outbid" for a claim lost on waiver order too,
 *  where nobody bid. */
export function lostClaimText(reason: string | null | undefined, bid: unknown): string {
  const r = String(reason ?? "").trim();
  if (!r) return "Turned down";
  if (r === "outbid" && !Number(bid)) return "Went to another team";
  return r.charAt(0).toUpperCase() + r.slice(1);
}
