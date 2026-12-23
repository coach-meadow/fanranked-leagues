/**
 * Trade history, stage 2: who held each player, and when.
 *
 * An imported season keeps its draft, its moves and each team's closing
 * roster, but not who held whom day by day. This rebuilds it:
 *
 * 1. Backward: start from the closing roster and undo the season's moves (and
 *    the draft) newest first. What is left is what each team carried in from
 *    last season.
 * 2. Carry-over: compare that with last season's end. A player carried by the
 *    same franchise continues his hold; anything else is flagged as a gap (an
 *    offseason move the log does not show). Teams that never linked to a
 *    franchise are chained season to season by the players they carried.
 * 3. Forward: replay the draft and the moves in order into holding stints.
 *
 * A season without a closing roster replays forward from last season's end.
 * FanRanked's own stints (hosted_roster_history) join on after the imported
 * seasons. Everything is keyed by a player ref (historyPlayerRef: the
 * provider id) and an owner (a franchise id, or "yh:<team key>" for a team
 * that never linked).
 */
import type { HistoryDraft, HistoryMove, HistoryRosters, HistoryTransactions } from "./historyShapes";
import { historyPlayerRef } from "./tradeHistoryPricing";

export const TRADE_STINTS_KIND = "trade_stints";
export const TRADE_STINTS_VERSION = 1;

export type StintVia = "draft" | "carry" | "add" | "trade" | "commish" | "start" | "native";
export type StintOut = "drop" | "trade" | "commish" | "offseason" | null;
export interface Stint {
  ref: string;
  owner: string;
  /** ISO timestamp he joined. */
  from: string;
  /** ISO timestamp he left, or null while he is still there. */
  to: string | null;
  via: StintVia;
  out: StintOut;
  /** The move that ended it (a trade key), for the trade tree. */
  outKey?: string | null;
  inKey?: string | null;
  /** Set when the hold's start or end was inferred rather than recorded. */
  gap?: string;
}
export interface StintGap { season: number; ref: string; name: string; kind: "unrecorded_join" | "not_kept" | "moved_from_non_holder" | "held_elsewhere" | "no_closing_roster"; team: string | null }

export interface SeasonTeam { teamKey: string; name: string; franchiseId: string | null }
export interface SeasonInput {
  season: number;
  teams: SeasonTeam[];
  draft: HistoryDraft | null;
  transactions: HistoryTransactions | null;
  rosters: HistoryRosters | null;
  /** Opening Day (YYYY-MM-DD), for an undated draft. */
  openingDay: string;
}
export interface OwnerInfo { id: string; franchiseId: string | null; names: { season: number; name: string; teamKey: string }[] }
export interface ReplayResult {
  stints: Stint[];
  owners: Record<string, OwnerInfo>;
  /** Season team key to owner. */
  teamOwner: Record<string, string>;
  gaps: StintGap[];
  /** Ref to the player's last known name. */
  names: Record<string, string>;
  /** Ref to the FanRanked id the import matched, when it did. */
  playerIds: Record<string, string>;
  /** When each season's draft happened (recorded or inferred), for picks. */
  draftAt: Record<number, string>;
}

const ok = (m: HistoryMove) => !m.status || /success/i.test(m.status);
const order = (a: HistoryMove, b: HistoryMove) => String(a.at ?? "").localeCompare(String(b.at ?? "")) || String(a.key).localeCompare(String(b.key));

/** A season's moves that happened, oldest first. */
export function seasonMoves(t: HistoryTransactions | null): HistoryMove[] {
  return (t?.items ?? []).filter((m) => m && m.at && ok(m)).slice().sort(order);
}

const viaOf = (m: HistoryMove): StintVia => (m.type === "trade" ? "trade" : m.type === "commish" ? "commish" : "add");
const outOf = (m: HistoryMove): StintOut => (m.type === "trade" ? "trade" : m.type === "commish" ? "commish" : "drop");

/**
 * When the draft happened: the recorded time, else just before the first move that sends a drafted player
 * away from his team, and never after Opening Day.
 */
export function draftTime(input: SeasonInput, moves: HistoryMove[]): string {
  if (input.draft?.draftAt) return input.draft.draftAt;
  const drafted = new Set((input.draft?.picks ?? []).map((p) => historyPlayerRef(p)));
  let t = `${input.openingDay}T00:00:00.000Z`;
  for (const m of moves) {
    if (m.at! >= t) break;
    if (m.players.some((p) => p.from?.type === "team" && drafted.has(historyPlayerRef(p)))) { t = new Date(Date.parse(m.at!) - 60_000).toISOString(); break; }
  }
  return t;
}

type State = Map<string, Set<string>>;
const holderOf = (s: State, ref: string): string | null => { for (const [k, v] of s) if (v.has(ref)) return k; return null; };

/** Replay every imported season into stints. Seasons in any order; they are sorted. */
export function replaySeasons(inputs: SeasonInput[]): ReplayResult {
  const seasons = inputs.slice().sort((a, b) => a.season - b.season);
  const out: ReplayResult = { stints: [], owners: {}, teamOwner: {}, gaps: [], names: {}, playerIds: {}, draftAt: {} };
  const alias = new Map<string, string>();
  const resolve = (o: string): string => { let x = o; for (let i = 0; i < 20 && alias.has(x); i++) x = alias.get(x)!; return x; };
  // Open stints by ref.
  const open = new Map<string, Stint>();
  // Last season's end state by OWNER.
  let prevEnd: Map<string, Set<string>> | null = null;
  let prevSeason: number | null = null;

  const note = (p: { name?: string | null; playerId?: string | null }, ref: string) => {
    if (p.name) out.names[ref] = String(p.name);
    if (p.playerId) out.playerIds[ref] = String(p.playerId);
  };
  const start = (ref: string, owner: string, at: string, via: StintVia, extra: Partial<Stint> = {}) => {
    const s: Stint = { ref, owner, from: at, to: null, via, out: null, ...extra };
    out.stints.push(s);
    open.set(ref, s);
  };
  const end = (ref: string, at: string, why: StintOut, extra: Partial<Stint> = {}) => {
    const s = open.get(ref);
    if (!s) return;
    s.to = at; s.out = why; Object.assign(s, extra);
    open.delete(ref);
  };

  for (const input of seasons) {
    const N = input.season;
    const moves = seasonMoves(input.transactions);
    const tDraft = draftTime(input, moves);
    out.draftAt[N] = tDraft;
    // Team keys this season: standings, rosters, draft and moves all name them.
    const teams = new Map<string, SeasonTeam>();
    for (const t of input.teams) teams.set(t.teamKey, t);
    for (const t of input.rosters?.teams ?? []) if (!teams.has(t.teamKey)) teams.set(t.teamKey, { teamKey: t.teamKey, name: t.name, franchiseId: t.franchiseId ?? null });
    for (const p of input.draft?.picks ?? []) if (p.teamKey && !teams.has(p.teamKey)) teams.set(p.teamKey, { teamKey: p.teamKey, name: p.teamName, franchiseId: p.franchiseId ?? null });
    for (const m of moves) for (const p of m.players) for (const side of [p.from, p.to]) if (side?.type === "team" && side.teamKey && !teams.has(side.teamKey)) teams.set(side.teamKey, { teamKey: side.teamKey, name: side.name ?? side.teamKey, franchiseId: null });

    // 1. Backward from the closing roster to what each team carried in.
    const drafted = new Map<string, string>(); // ref -> team key
    for (const p of input.draft?.picks ?? []) { const ref = historyPlayerRef(p); note(p, ref); if (p.teamKey && (p.yahooPlayerId || p.providerPlayerId || p.name)) drafted.set(ref, p.teamKey); }
    let carried: State | null = null;
    if (input.rosters?.teams?.length) {
      const s: State = new Map();
      for (const t of input.rosters.teams) { const set = new Set<string>(); for (const p of t.players) { const ref = historyPlayerRef(p); note(p, ref); set.add(ref); } s.set(t.teamKey, set); }
      const events: ({ at: string; m: HistoryMove } | { at: string; m: null })[] = [...moves.map((m) => ({ at: m.at!, m })), { at: tDraft, m: null }];
      events.sort((a, b) => a.at.localeCompare(b.at) || (a.m ? 1 : -1));
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i];
        if (!e.m) { for (const [ref, team] of drafted) s.get(team)?.delete(ref); continue; }
        for (const p of e.m.players) {
          const ref = historyPlayerRef(p);
          if (p.to?.type === "team" && p.to.teamKey) s.get(p.to.teamKey)?.delete(ref);
          if (p.from?.type === "team" && p.from.teamKey) {
            const h = holderOf(s, ref);
            if (h && h !== p.from.teamKey) s.get(h)!.delete(ref);
            if (!s.has(p.from.teamKey)) s.set(p.from.teamKey, new Set());
            s.get(p.from.teamKey)!.add(ref);
          }
        }
      }
      carried = s;
    }

    // 2. Owners: a linked franchise, else the unlinked team last season that held the most of the same players
    // going into the draft (carried, plus keepers the draft names again).
    const intoDraft = new Map<string, Set<string>>();
    for (const [team, set] of carried ?? []) intoDraft.set(team, new Set(set));
    for (const [ref, team] of drafted) { if (!intoDraft.has(team)) intoDraft.set(team, new Set()); intoDraft.get(team)!.add(ref); }
    const overlap = (a: Set<string> | undefined, b: Set<string>) => { let n = 0; for (const r of a ?? []) if (b.has(r)) n++; return n; };
    const seasonsOf = (o: string) => new Set((out.owners[o]?.names ?? []).map((x) => x.season));
    const claimed = new Set<string>();
    const assign = (t: SeasonTeam, owner: string) => {
      out.teamOwner[t.teamKey] = owner;
      claimed.add(owner);
      const info = (out.owners[owner] ??= { id: owner, franchiseId: t.franchiseId ?? null, names: [] });
      if (t.franchiseId && !info.franchiseId) info.franchiseId = t.franchiseId;
      info.names.push({ season: N, name: t.name, teamKey: t.teamKey });
    };
    // Linked teams first. One that linked this season but not last absorbs its unlinked past self, when the
    // two never ran a team in the same season.
    for (const t of teams.values()) {
      if (!t.franchiseId) continue;
      const owner = resolve(t.franchiseId);
      const mine = intoDraft.get(t.teamKey);
      if (prevEnd && mine?.size) {
        for (const [o0, set] of prevEnd) {
          const o = resolve(o0);
          if (o === owner || out.owners[o]?.franchiseId || claimed.has(o)) continue;
          const n = overlap(mine, set);
          if (n < Math.max(3, Math.ceil(mine.size * 0.4))) continue;
          const mineSeasons = seasonsOf(owner);
          if (Array.from(seasonsOf(o)).some((y) => mineSeasons.has(y))) continue;
          alias.set(o, owner);
          const a = out.owners[o], b = (out.owners[owner] ??= { id: owner, franchiseId: t.franchiseId, names: [] });
          if (a) { b.names.push(...a.names); b.names.sort((x, y) => x.season - y.season); delete out.owners[o]; }
        }
      }
      assign(t, owner);
    }
    // Unlinked teams take the unlinked owner from last season they share the most players with, best pairs first.
    const pairs: { t: SeasonTeam; o: string; n: number }[] = [];
    for (const t of teams.values()) {
      if (t.franchiseId) continue;
      const mine = intoDraft.get(t.teamKey);
      if (!prevEnd || !mine?.size) continue;
      for (const [o0, set] of prevEnd) {
        const o = resolve(o0);
        if (out.owners[o]?.franchiseId) continue;
        const n = overlap(mine, set);
        if (n >= Math.max(3, Math.ceil(mine.size * 0.25))) pairs.push({ t, o, n });
      }
    }
    pairs.sort((a, b) => b.n - a.n);
    for (const { t, o } of pairs) if (!out.teamOwner[t.teamKey] && !claimed.has(o)) assign(t, o);
    for (const t of teams.values()) if (!out.teamOwner[t.teamKey]) assign(t, resolve(`yh:${t.teamKey}`));
    const ownerOf = (teamKey: string | null | undefined) => (teamKey ? resolve(out.teamOwner[teamKey] ?? `yh:${teamKey}`) : null);

    // 3. Carry-over against last season's end.
    const firstAt = moves[0]?.at && moves[0].at < tDraft ? moves[0].at : tDraft;
    const boundary = prevSeason != null ? new Date(Math.min(Date.parse(`${N}-01-01T00:00:00Z`), Date.parse(firstAt) - 60_000)).toISOString() : firstAt;
    const carriedByOwner = new Map<string, string>(); // ref -> owner
    if (carried) {
      for (const [team, set] of carried) for (const ref of set) carriedByOwner.set(ref, ownerOf(team)!);
    } else if (prevEnd) {
      out.gaps.push({ season: N, ref: "", name: "", kind: "no_closing_roster", team: null });
      for (const [o, set] of prevEnd) for (const ref of set) carriedByOwner.set(ref, resolve(o));
    }
    // A keeper named in the draft: the backward pass took him off with the draft, but his team never let him go.
    for (const [ref, team] of drafted) {
      const s = open.get(ref);
      if (!carriedByOwner.has(ref) && s && resolve(s.owner) === ownerOf(team)) carriedByOwner.set(ref, resolve(s.owner));
    }
    // Last season's holds that do not carry into this one end at the boundary.
    for (const [ref, s] of Array.from(open)) {
      const now = carriedByOwner.get(ref);
      if (now && resolve(s.owner) === now) continue;
      end(ref, boundary, "offseason");
      out.gaps.push({ season: N, ref, name: out.names[ref] ?? ref, kind: "not_kept", team: resolve(s.owner) });
    }
    for (const [ref, owner] of carriedByOwner) {
      if (open.has(ref)) continue;
      start(ref, owner, boundary, prevSeason == null ? "start" : "carry", prevSeason == null ? {} : { gap: "joined in the offseason without a recorded move" });
      if (prevSeason != null) out.gaps.push({ season: N, ref, name: out.names[ref] ?? ref, kind: "unrecorded_join", team: owner });
    }

    // 4. Forward: the draft, then the moves.
    const events: { at: string; m: HistoryMove | null }[] = [...moves.map((m) => ({ at: m.at!, m })), { at: tDraft, m: null }];
    events.sort((a, b) => a.at.localeCompare(b.at) || (a.m ? 1 : -1));
    for (const e of events) {
      if (!e.m) {
        for (const [ref, team] of drafted) {
          const owner = ownerOf(team)!;
          const s = open.get(ref);
          if (s && resolve(s.owner) === owner) continue; // a keeper named in the draft
          if (s) { end(ref, e.at, "offseason", { gap: "drafted while another team held him" }); out.gaps.push({ season: N, ref, name: out.names[ref] ?? ref, kind: "held_elsewhere", team: owner }); }
          start(ref, owner, e.at, "draft");
        }
        continue;
      }
      const m = e.m;
      for (const p of m.players) {
        const ref = historyPlayerRef(p);
        note(p, ref);
        const fromOwner = p.from?.type === "team" ? ownerOf(p.from.teamKey) : null;
        const toOwner = p.to?.type === "team" ? ownerOf(p.to.teamKey) : null;
        const s = open.get(ref);
        if (fromOwner) {
          if (!s || resolve(s.owner) !== fromOwner) out.gaps.push({ season: N, ref, name: out.names[ref] ?? ref, kind: "moved_from_non_holder", team: fromOwner });
          if (s) end(ref, m.at!, outOf(m), { outKey: m.type === "trade" ? m.key : null });
        } else if (s && toOwner) {
          // Added while the log still has him on a team: that hold ends here.
          end(ref, m.at!, "drop", { gap: "added while another team held him" });
          out.gaps.push({ season: N, ref, name: out.names[ref] ?? ref, kind: "held_elsewhere", team: toOwner });
        }
        if (toOwner) start(ref, toOwner, m.at!, viaOf(m), { inKey: m.type === "trade" ? m.key : null });
      }
    }

    // 5. This season's end, by owner.
    const endState = new Map<string, Set<string>>();
    for (const [ref, s] of open) { const o = resolve(s.owner); if (!endState.has(o)) endState.set(o, new Set()); endState.get(o)!.add(ref); }
    prevEnd = endState;
    prevSeason = N;
  }
  // Aliases found later rename earlier stints and owners.
  for (const s of out.stints) s.owner = resolve(s.owner);
  for (const k of Object.keys(out.teamOwner)) out.teamOwner[k] = resolve(out.teamOwner[k]);
  for (const [from, to] of alias) {
    const a = out.owners[from], b = out.owners[resolve(to)];
    if (a && b && a !== b) { b.names.push(...a.names); b.names.sort((x, y) => x.season - y.season); delete out.owners[from]; }
  }
  return out;
}

// ── FanRanked's own stints ──────────────────────────────────────────────────

export interface NativeStint { franchiseId: string; playerId: string; acquiredOn: string; releasedOn: string | null; via: string }

/**
 * Join hosted_roster_history onto the replay. A native hold that starts where an imported one is still open
 * on the same franchise continues it (the import seeds the rosters it read); a native hold on another
 * franchise closes the imported one. Native player ids map back to refs through the ids the import matched.
 */
export function mergeNativeStints(replay: ReplayResult, native: NativeStint[]): Stint[] {
  const refOf = new Map<string, string>();
  for (const [ref, id] of Object.entries(replay.playerIds)) if (!refOf.has(id)) refOf.set(id, ref);
  const stints = replay.stints.map((s) => ({ ...s }));
  const open = new Map<string, Stint>();
  for (const s of stints) if (s.to == null) open.set(s.ref, s);
  const sorted = native.slice().sort((a, b) => a.acquiredOn.localeCompare(b.acquiredOn));
  for (const n of sorted) {
    const ref = refOf.get(n.playerId) ?? `p:${n.playerId}`;
    const at = `${n.acquiredOn}T12:00:00.000Z`;
    const cur = open.get(ref);
    const leaves = n.releasedOn ? `${n.releasedOn}T12:00:00.000Z` : null;
    if (cur && cur.owner === n.franchiseId && cur.from <= at) {
      if (leaves) { cur.to = leaves; cur.out = "drop"; open.delete(ref); }
      continue;
    }
    if (cur) { cur.to = at; cur.out = n.via === "trade" ? "trade" : "drop"; open.delete(ref); }
    const s: Stint = { ref, owner: n.franchiseId, from: at, to: leaves, via: n.via === "trade" ? "trade" : n.via === "draft" ? "draft" : "native", out: leaves ? "drop" : null };
    stints.push(s);
    if (!leaves) open.set(ref, s);
  }
  return stints;
}

/** Stints of one player, oldest first. */
export function stintsByRef(stints: Stint[]): Map<string, Stint[]> {
  const by = new Map<string, Stint[]>();
  for (const s of stints) { const l = by.get(s.ref) ?? []; l.push(s); by.set(s.ref, l); }
  for (const l of by.values()) l.sort((a, b) => a.from.localeCompare(b.from));
  return by;
}

// ── Stored form (hosted_season_history kind "trade_stints") ─────────────────

const VIA: StintVia[] = ["draft", "carry", "add", "trade", "commish", "start", "native"];
const OUT: StintOut[] = [null, "drop", "trade", "commish", "offseason"];
const toMin = (iso: string | null) => (iso == null ? null : Math.round(Date.parse(iso) / 60_000));
const fromMin = (m: number | null) => (m == null ? null : new Date(m * 60_000).toISOString());

/** A replay as stored: stints as index rows (about a tenth of the plain JSON), with the fingerprint of its sources. */
export interface PackedStints {
  v: number;
  fp: string;
  computedAt: string;
  refs: string[];
  owners: OwnerInfo[];
  teamOwner: Record<string, string>;
  names: Record<string, string>;
  playerIds: Record<string, string>;
  draftAt: Record<number, string>;
  /** Anomalies only; players not kept over an offseason are counted, not listed. */
  gaps: StintGap[];
  notKept: Record<number, number>;
  /** [ref index, owner index, from minute, to minute | null, via, out, in trade key, out trade key, gap]. */
  s: [number, number, number, number | null, number, number, string | null, string | null, string | null][];
}

/** Pack a replay, keeping only the stints of `keep` refs (every player a trade moved or a draft took). */
export function packStints(r: ReplayResult, fp: string, keep: Set<string> | null, nowIso: string): PackedStints {
  const refs: string[] = [], refIx = new Map<string, number>();
  const owners = Object.values(r.owners), ownerIx = new Map(owners.map((o, i) => [o.id, i]));
  const s: PackedStints["s"] = [];
  for (const x of r.stints) {
    if (keep && !keep.has(x.ref)) continue;
    let ri = refIx.get(x.ref);
    if (ri == null) { ri = refs.length; refs.push(x.ref); refIx.set(x.ref, ri); }
    let oi = ownerIx.get(x.owner);
    if (oi == null) { oi = owners.length; owners.push({ id: x.owner, franchiseId: null, names: [] }); ownerIx.set(x.owner, oi); }
    s.push([ri, oi, toMin(x.from)!, toMin(x.to), VIA.indexOf(x.via), OUT.indexOf(x.out), x.inKey ?? null, x.outKey ?? null, x.gap ?? null]);
  }
  const names: Record<string, string> = {}, playerIds: Record<string, string> = {};
  for (const ref of refs) { if (r.names[ref]) names[ref] = r.names[ref]; if (r.playerIds[ref]) playerIds[ref] = r.playerIds[ref]; }
  const notKept: Record<number, number> = {};
  for (const g of r.gaps) if (g.kind === "not_kept") notKept[g.season] = (notKept[g.season] ?? 0) + 1;
  return { v: TRADE_STINTS_VERSION, fp, computedAt: nowIso, refs, owners, teamOwner: r.teamOwner, names, playerIds, draftAt: r.draftAt, gaps: r.gaps.filter((g) => g.kind !== "not_kept"), notKept, s };
}

export function unpackStints(p: PackedStints): ReplayResult & { notKept: Record<number, number> } {
  const stints: Stint[] = p.s.map(([ri, oi, f, t, via, out, inKey, outKey, gap]) => {
    const x: Stint = { ref: p.refs[ri], owner: p.owners[oi].id, from: fromMin(f)!, to: fromMin(t), via: VIA[via] ?? "add", out: OUT[out] ?? null };
    if (inKey) x.inKey = inKey;
    if (outKey) x.outKey = outKey;
    if (gap) x.gap = gap;
    return x;
  });
  return { stints, owners: Object.fromEntries(p.owners.map((o) => [o.id, o])), teamOwner: p.teamOwner, gaps: p.gaps, names: p.names, playerIds: p.playerIds, draftAt: p.draftAt, notKept: p.notKept ?? {} };
}

/**
 * One hold per continuous stay: a stint that ends and a stint of the same owner that starts within a day and a
 * half of it (a drop and same-day re-add, or a native trade written as a same-day row and a next-day row) merge.
 */
export function coalesceStints(stints: Stint[]): Stint[] {
  const out: Stint[] = [];
  for (const list of stintsByRef(stints).values()) {
    let cur: Stint | null = null;
    for (const s of list) {
      if (cur && cur.to && cur.owner === s.owner && Date.parse(s.from) - Date.parse(cur.to) <= 1.5 * 86_400_000) {
        cur.to = s.to; cur.out = s.out; cur.outKey = s.outKey ?? null;
        if (s.gap && !cur.gap) cur.gap = s.gap;
        continue;
      }
      cur = { ...s };
      out.push(cur);
    }
  }
  return out;
}
