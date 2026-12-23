/**
 * Trade history, stage 3: every trade a league made, imported
 * or made here, in one shape (WalkTrade) with a stable id, and the player each
 * traded pick became.
 *
 * Ids: an imported trade is "y<season>-<provider key>" (the key made URL
 * safe), a FanRanked trade is "n-<hosted_trades id>".
 *
 * An imported pick names only its round and original team. Its draft year is
 * the trade's season when the trade came before that season's draft, else the
 * next (Fantrax names the year). The player it became is read from that year's
 * imported draft: the holder's pick in that round, placed by the original
 * team's slot in the draft order when the holder had two; always marked
 * inferred.
 *
 * Picks, accuracy pass: the slot order comes from every
 * clean round, not only round 1 (draftOrder); a pick the holder has no trace
 * of in its year is read as the next year's when the original team's slot
 * there went to the holder; a pick whose draft is still to come is pending;
 * and a commissioner's answer (kind "trade_pickfix") beats all of it.
 */
import type { HistoryDraft, HistoryMove } from "./historyShapes";
import { historyPlayerRef } from "./tradeHistoryPricing";
import type { PickResult, PickStatus, WalkTrade } from "./tradeHistoryWalk";

export const TRADE_LEDGER_KIND = "trade_ledger";
export const TRADE_LEDGER_VERSION = 1;

export const importedTradeId = (season: number, key: string) => `y${season}-${String(key).replace(/[^A-Za-z0-9._-]/g, "_")}`;
export const nativeTradeId = (id: string) => `n-${id}`;
export const isTradeId = (s: string) => /^(y\d{4}-[A-Za-z0-9._-]{1,80}|n-[0-9a-f-]{36})$/.test(s);

/** One imported draft pick, compactly: round, overall pick, owner, player ref, name. */
export type DraftRow = [number, number, string, string, string];

export interface OwnerLookup {
  /** Season team key to owner. */
  teamOwner: Record<string, string>;
  /** Owner names by season, for picks that name only the original team. */
  owners: Record<string, { names: { season: number; name: string }[] }>;
}

const lc = (s: string | null | undefined) => String(s ?? "").trim().toLowerCase();

export function ownerByName(o: OwnerLookup, season: number, name: string | null | undefined): string | null {
  const n = lc(name);
  if (!n) return null;
  for (const s of [season, season - 1, season + 1]) {
    const hits = Object.entries(o.owners).filter(([, v]) => v.names.some((x) => x.season === s && lc(x.name) === n)).map(([id]) => id);
    if (hits.length === 1) return hits[0];
  }
  return null;
}

/** A season's imported trades as WalkTrades. `draftAt` is when that season's draft happened (recorded or inferred). */
export function importedTrades(season: number, moves: HistoryMove[], o: OwnerLookup, draftAt: string | null): WalkTrade[] {
  const out: WalkTrade[] = [];
  const own = (k: string | null | undefined) => (k ? o.teamOwner[k] ?? `yh:${k}` : null);
  for (const m of moves) {
    if (m.type !== "trade" || !m.at || (m.status && !/success/i.test(m.status))) continue;
    const names: Record<string, string> = {};
    const tr = m.trade;
    if (tr?.traderTeamKey && tr.traderName) names[own(tr.traderTeamKey)!] = tr.traderName;
    if (tr?.tradeeTeamKey && tr.tradeeName) names[own(tr.tradeeTeamKey)!] = tr.tradeeName;
    const players = m.players
      .filter((p) => p.from?.type === "team" && p.to?.type === "team" && p.from.teamKey && p.to.teamKey)
      .map((p) => {
        const from = own(p.from.teamKey)!, to = own(p.to.teamKey)!;
        if (p.from.name && !names[from]) names[from] = p.from.name;
        if (p.to.name && !names[to]) names[to] = p.to.name;
        return { ref: historyPlayerRef(p), from, to };
      });
    const picks = (tr?.picks ?? []).filter((p) => p.round > 0 && p.fromTeamKey && p.toTeamKey).map((p) => {
      const year = p.year ?? (draftAt && m.at! < draftAt ? season : season + 1);
      const original = (p.originalTeamKey && o.teamOwner[p.originalTeamKey]) || ownerByName(o, season, p.originalTeamName) || `n:${lc(p.originalTeamName)}`;
      return { pick: `${year}|${p.round}|${original}`, round: p.round, year, originalName: p.originalTeamName ?? null, from: own(p.fromTeamKey)!, to: own(p.toTeamKey)! };
    });
    const other = (tr?.money ?? []).filter((x) => x.fromTeamKey && x.toTeamKey).map((x) => ({ kind: x.kind, amount: x.amount, year: x.year, from: own(x.fromTeamKey)!, to: own(x.toTeamKey)! }));
    if (!players.length && !picks.length && !other.length) continue;
    out.push({ id: importedTradeId(season, m.key), source: "import", season, at: m.at, players, picks, other, names });
  }
  return out;
}

export function draftRows(draft: HistoryDraft | null, o: OwnerLookup): DraftRow[] {
  return (draft?.picks ?? []).filter((p) => p.teamKey && p.round > 0).map((p) => [p.round, p.pick, o.teamOwner[p.teamKey] ?? `yh:${p.teamKey}`, historyPlayerRef(p), p.name]);
}

/** A draft's slot order: slot index to the owner who picks there in round 1's direction, and whether it snakes. */
export interface DraftOrder { teams: number; order: string[]; snake: boolean; /** Pick numbers run (round - 1) * teams + slot, so a pick's slot is read from its number. */ numbered: boolean }

const byRoundOf = (rows: DraftRow[]) => {
  const m = new Map<number, DraftRow[]>();
  for (const r of rows) { const l = m.get(r[0]) ?? []; l.push(r); m.set(r[0], l); }
  for (const l of m.values()) l.sort((a, b) => a[1] - b[1]);
  return m;
};

/**
 * The draft order, read from its clean rounds: a round that is full and whose owners are all
 * different has no traded picks in it (or only swaps), so its order is the slot order. Round 1 often is not
 * clean (it holds the most traded picks) or is missing (keeper rounds), so every clean round votes. Snake or
 * straight comes from comparing clean rounds of opposite parity (reversed or not); with none, from any full
 * round of the other parity against a clean one. Null when no round is clean.
 */
export function draftOrder(rows: DraftRow[] | undefined): DraftOrder | null {
  if (!rows?.length) return null;
  const rounds = byRoundOf(rows);
  const sizes = new Map<number, number>();
  for (const l of rounds.values()) sizes.set(l.length, (sizes.get(l.length) ?? 0) + 1);
  const teams = Array.from(sizes.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  const own = (r: number) => (rounds.get(r) ?? []).map((x) => x[2]);
  const clean = Array.from(rounds.keys()).filter((r) => { const o = own(r); return o.length === teams && new Set(o).size === teams; }).sort((a, b) => a - b);
  if (!clean.length) return null;
  const score = (a: string[], b: string[]) => {
    let rev = 0, str = 0;
    for (let i = 0; i < teams; i++) { if (b[i] === a[teams - 1 - i]) rev++; if (b[i] === a[i]) str++; }
    return { rev, str };
  };
  let rev = 0, str = 0;
  for (const a of clean) for (const b of clean) if (a < b && (a + b) % 2 === 1) { const s = score(own(a), own(b)); rev += s.rev; str += s.str; }
  if (!rev && !str) {
    const ref = own(clean[0]);
    for (const [r, l] of rounds) if (l.length === teams && (r + clean[0]) % 2 === 1) { const s = score(ref, own(r)); rev += s.rev; str += s.str; }
  }
  const snake = rev > str;
  const orient = (r: number) => (snake && r % 2 === 0 ? own(r).slice().reverse() : own(r));
  const order: string[] = [];
  for (let i = 0; i < teams; i++) {
    const votes = new Map<string, number>();
    for (const r of clean) { const o = orient(r)[i]; votes.set(o, (votes.get(o) ?? 0) + 1); }
    order.push(Array.from(votes.entries()).sort((a, b) => b[1] - a[1])[0][0]);
  }
  const base = new Set(order).size === teams ? order : orient(clean[0]);
  const numbered = rows.every((x) => x[1] > (x[0] - 1) * teams && x[1] <= x[0] * teams);
  return { teams, order: base, snake, numbered };
}

/** The row at the original team's slot in a round, or null when the order cannot place it. */
export function slotPick(rows: DraftRow[], o: DraftOrder, round: number, original: string): DraftRow | null {
  const pos = o.order.indexOf(original);
  if (pos < 0) return null;
  const slot = o.snake && round % 2 === 0 ? o.teams - 1 - pos : pos;
  const inRound = rows.filter((r) => r[0] === round).sort((a, b) => a[1] - b[1]);
  if (o.numbered) return inRound.find((r) => r[1] === (round - 1) * o.teams + slot + 1) ?? null;
  return inRound.length === o.teams ? inRound[slot] : null;
}

/**
 * The player an imported pick became. `holder` is who held the pick at the draft (the last trade to move it
 * before then). With one pick in the round, it is that; with several, the original team's slot in the round
 * (draftOrder) picks between them. `note` is null when the answer is certain, else says why it is a guess.
 */
export function resolveImportedPick(rows: DraftRow[] | undefined, round: number, original: string, holder: string, draftAt: string | null, order?: DraftOrder | null): PickResult {
  if (!rows?.length) return { ref: null, name: null, owner: null, at: null, inferred: true, note: "That draft is not in the imported history" };
  const inRound = rows.filter((r) => r[0] === round).sort((a, b) => a[1] - b[1]);
  const mine = inRound.filter((r) => r[2] === holder);
  const done = (r: DraftRow): PickResult => ({ ref: r[3], name: r[4], owner: r[2], at: draftAt, inferred: true, note: null });
  if (mine.length === 1) return done(mine[0]);
  if (!mine.length) return { ref: null, name: null, owner: null, at: null, inferred: true, note: `No round ${round} pick by the holder in that draft` };
  const o = order === undefined ? draftOrder(rows) : order;
  const at = o ? slotPick(rows, o, round, original) : null;
  if (at && at[2] === holder) return done(at);
  return { ...done(mine[0]), note: `One of ${mine.length} round ${round} picks by the holder; the order could not place it` };
}

/** Who held each pick identity at its draft: the last trade before the draft that moved it. */
export function pickHolders(trades: WalkTrade[], draftAt: Record<number, string>): Map<string, { holder: string; year: number; round: number; original: string }> {
  const out = new Map<string, { holder: string; year: number; round: number; original: string }>();
  for (const t of trades.slice().sort((a, b) => a.at.localeCompare(b.at))) {
    for (const p of t.picks) {
      if (t.source !== "import" || p.year == null) continue;
      const cut = draftAt[p.year];
      if (cut && t.at >= cut) continue;
      out.set(p.pick, { holder: p.to, year: p.year, round: p.round, original: p.pick.split("|").slice(2).join("|") });
    }
  }
  return out;
}

// ── Every traded pick, resolved ───────────────────────────

/** hosted_season_history kind for the commissioner's pick answers: one row per league, on season 0 (not a real season). */
export const PICK_FIX_KIND = "trade_pickfix";
export const PICK_FIX_SEASON = 0;
/** A commissioner's answer for one pick: the player it became (a draft ref, or a FanRanked player id), or unused. */
export interface PickOverride { ref?: string | null; playerId?: string | null; unused?: boolean; name: string | null; by: string; at: string }
export const isPickKey = (s: string) => /^(\d{4}\|\d{1,2}\|[^|\n]{1,100}|[0-9a-f-]{36})$/.test(s);

export interface PickMeta { holder: string; year: number; round: number; original: string; /** The year the answer was read from, when not the pick's own. */ readYear?: number }

/**
 * Every traded imported pick's player. `last` is the newest imported season: a later draft is still to come.
 * A pick the holder has no round pick for in its year is tried in the next year, and taken from there only when
 * the original team's slot in that round went to the holder (and no other traded pick claims that year's).
 */
export function resolveLeaguePicks(holders: Map<string, PickMeta>, drafts: Record<number, DraftRow[]>, last: number | null, draftAt: Record<number, string>): Map<string, PickResult & { meta: PickMeta }> {
  const out = new Map<string, PickResult & { meta: PickMeta }>();
  const orders = new Map<number, DraftOrder | null>();
  const orderOf = (y: number) => { if (!orders.has(y)) orders.set(y, draftOrder(drafts[y])); return orders.get(y)!; };
  for (const [pick, h] of holders) {
    const meta: PickMeta = { ...h };
    if (last == null || h.year > last) {
      out.set(pick, { ref: null, name: null, owner: null, at: null, inferred: true, note: `The ${h.year} draft is still to come`, status: "pending", meta });
      continue;
    }
    const rows = drafts[h.year];
    let r = resolveImportedPick(rows, h.round, h.original, h.holder, draftAt[h.year] ?? null, rows ? orderOf(h.year) : null);
    let status: PickStatus = r.ref ? (r.note ? "guess" : "certain") : "missing";
    if (!r.ref && rows?.length) {
      const next = h.year + 1;
      const nrows = drafts[next];
      const o = nrows ? orderOf(next) : null;
      const at = nrows && o && !holders.has(`${next}|${h.round}|${h.original}`) ? slotPick(nrows, o, h.round, h.original) : null;
      if (at && at[2] === h.holder && h.holder !== h.original) {
        r = { ref: at[3], name: at[4], owner: at[2], at: draftAt[next] ?? null, inferred: true, note: `Read as the ${next} pick: the ${h.year} draft shows no round ${h.round} pick by the holder` };
        status = "guess";
        meta.readYear = next;
      } else if (!rows.some((x) => x[0] === h.round)) {
        r = { ...r, note: `Round ${h.round} of the ${h.year} draft was not drafted (keeper rounds)` };
      }
    }
    out.set(pick, { ...r, status, meta });
  }
  return out;
}

/** A commissioner's answer over the inferred one. `refOf` turns a FanRanked player id into the ref the league uses. */
export function applyPickOverride(base: PickResult, o: PickOverride, holder: string | null, draftAt: string | null, refOf: (playerId: string) => string): PickResult {
  const at = base.at ?? draftAt;
  if (o.unused) return { ref: null, name: null, owner: holder, at, inferred: false, note: "The pick was not used", status: "confirmed" };
  const ref = o.ref ?? (o.playerId ? refOf(o.playerId) : null);
  if (!ref) return base;
  return { ref, name: o.name ?? base.name, owner: holder ?? base.owner, at, inferred: false, note: null, status: "confirmed" };
}
