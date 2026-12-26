/**
 * Trade valuation for hosted leagues. Two readings, for two audiences:
 *  - tradeDollars: what every trade screen shows. One value, this league's dollars: each player's dollars earned this season (Player Values) and,
 *    where Frank has next season's projection, his projected dollars, with picks listed unpriced. No verdict.
 *  - valueTrade: the rank-based pricing (dynasty build plan 6.1): every asset on the site's FRV curve (staff
 *    dynasty board first, consensus dynasty fallback), picks through the pick curve, dollars as a token, and a
 *    fairness score per side. INTERNAL ONLY: the sweetener search (tradeBalance), governance signals
 *    (tradeGovernance) and the trade page's roster-fit inputs read it. Nothing it returns is shown to a user.
 * Read-only.
 */
import { and, eq, inArray } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { managerNames } from "./managerNames";
import { hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedTrades } from "../../shared/models/hostedTransactions";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { playerNamesFor } from "./transactions";
import { getStaffDynastyRankMap } from "./frankValues";
import { getPlayersWithRankings } from "../storage/players.storage";
import { frvOf, pickValue, dollarsValue, scoreTrade, playerBand, resolveConfidence, type AssetValue } from "@shared/hosted/tradeValue";
import { leagueProjectedValues, type PlayerValue } from "./playerValues";
import { tradePlayerRows } from "./tradeRoster";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { tradePickTitle, tradePickDetail } from "@shared/hosted/pickLabel";
import { amountAssetText, dealSizeProblem, type TradeDollars, type TradeDealAsset, type TradeDealSide } from "@shared/hosted/trades";
import { resolveEnforcement, retainedAssetLine } from "@shared/hosted/capEnforcement";
import { conditionChance, conditionalValue, conditionsLine, describeCondition, swapValue } from "@shared/hosted/pickConditions";
import { projectPickValues } from "@shared/hosted/pickProjection";
import { ordinal } from "@shared/hosted/ordinal";
import { seasonOrder, buildSeasonBoard, withOrderFrom } from "@shared/hosted/pickBoard";
import { projectedDraftRanking, rankedFranchiseIds } from "./draftOrder";
import { listPicks, loadPicks, pickLabel } from "./picks";
import { leagueSettingsOf, teamNamesOf } from "./rows";

/** Staff and consensus dynasty ranks; `seasonLong` is the season-long consensus rank, which a room's draft grades read. */
export interface RankLookup { staff: Map<string, number>; dynasty: Map<string, number>; seasonLong?: Map<string, number> }

/** Staff board plus consensus dynasty and season-long ranks; injectable for tests. */
export async function defaultRanks(): Promise<RankLookup> {
  const [staff, board] = await Promise.all([
    getStaffDynastyRankMap().catch(() => new Map<string, number>()),
    (getPlayersWithRankings("dynasty") as Promise<any[]>).catch(() => [] as any[]),
  ]);
  const dynasty = new Map<string, number>();
  const seasonLong = new Map<string, number>();
  for (const p of board) {
    if (p?.id && p.consensusRank != null) dynasty.set(String(p.id), Number(p.consensusRank));
    if (p?.id && p.seasonLongRank != null) seasonLong.set(String(p.id), Number(p.seasonLongRank));
  }
  return { staff, dynasty, seasonLong };
}

/** The picks in a deal with their projected slot (plan 6.2: a pick's slot follows where its original team sits in the standings today). */
async function projectedPicks(db: HostedDb, leagueId: string, pickIds: string[], teams: number, now: Date) {
  const picks = pickIds.length ? (await loadPicks(db, leagueId)).filter((p: any) => pickIds.includes(String(p.id))) : [];
  const ranked = picks.length ? await rankedFranchiseIds(db, leagueId).catch(() => ({ ranked: [] as string[], source: "draft_position" as const })) : { ranked: [] as string[], source: "draft_position" as const };
  const projected = new Map(projectPickValues(picks.map((p: any) => ({ id: String(p.id), season: p.season, round: p.round, originalFranchiseId: p.originalFranchiseId, currentFranchiseId: p.currentFranchiseId, slotNo: p.slotNo ?? null })), ranked.ranked, teams, now).map((p) => [p.id, p]));
  const pickById = new Map<string, any>(picks.map((p: any) => [String(p.id), p]));
  const placeById = new Map(ranked.ranked.map((id, i) => [id, i + 1]));
  return { picks, projected, pickById, placeById };
}

/** Price a set of trade assets for a league. Internal only (see the module note). */
export async function valueTrade(db: HostedDb, league: { id: string; teamCount?: number | null }, assets: any[], opts: { ranks?: RankLookup; now?: Date } = {}) {
  const ranks = opts.ranks ?? (await defaultRanks());
  const now = opts.now ?? new Date(clockNow());
  const teams = Math.max(4, Number(league.teamCount) || 12);
  const franchises = await teamNamesOf(db, league.id);
  const fname = new Map<string, string>(franchises.map((f: any) => [String(f.id), String(f.name)] as [string, string]));
  const playerIds = assets.filter((a) => a?.kind === "player" && a.playerId).map((a) => String(a.playerId));
  const pickIds = assets.filter((a) => (a?.kind === "pick" || a?.kind === "swap") && a.pickId).flatMap((a) => [String(a.pickId), ...(a.otherPickId ? [String(a.otherPickId)] : [])]);
  const names = playerIds.length ? await playerNamesFor(db, playerIds) : {};
  const { projected, pickById, placeById } = await projectedPicks(db, league.id, pickIds, teams, now);
  const [lgRow] = await (db as any).select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const currentSeason = Number(lgRow?.seasonYear ?? now.getUTCFullYear());
  const priced: AssetValue[] = [];
  for (const a of assets) {
    if (!a || typeof a.from !== "string" || typeof a.to !== "string") continue;
    if (a.kind === "player" && a.playerId) {
      const id = String(a.playerId);
      const staff = ranks.staff.get(id) ?? null, dyn = ranks.dynasty.get(id) ?? null;
      const frv = frvOf(staff, dyn);
      const rank = staff ?? dyn ?? null;
      const band = playerBand(rank, frv);
      priced.push({ kind: "player", id, label: (names as any)[id]?.name ?? id, from: a.from, to: a.to, value: frv, rank, frv, lo: band.lo, hi: band.hi, note: staff != null ? "staff board" : dyn != null ? "consensus dynasty" : "unranked" });
    } else if (a.kind === "pick" && a.pickId) {
      const p = pickById.get(String(a.pickId));
      if (!p) continue;
      const pv = projected.get(String(p.id));
      const place = placeById.get(String(p.originalFranchiseId)) ?? null; // in the standings, 1 is the best team
      let v = pv ? { rank: pv.rank, value: pv.value, lo: pv.lo, hi: pv.hi } : pickValue(Number(p.season), Number(p.round), teams, "mid", now);
      // Trade engine plan 6.1: a condition (on the asset, or already on the pick) prices as its expected outcome.
      const conds: any[] = [...(((p.conditions as any[]) ?? []).filter((c) => !c.resolved)), ...(a.condition ? [a.condition] : [])];
      let condNote = "";
      for (const c of conds) {
        const slot = pv?.slot ?? "mid";
        const upgraded = c.kind === "protect" ? pickValue(Number(p.season) + 1, Number(p.round), teams, "mid", now) : pickValue(Number(p.season), Number(c.toRound ?? p.round), teams, slot, now);
        const chance = conditionChance(c, { place, teams, projectedSlot: pv?.position ?? null });
        v = { rank: v.rank, ...conditionalValue(v, upgraded, chance) };
        condNote += `; ${Math.round(chance * 100)}% ${describeCondition(c, p, (id) => fname.get(id) ?? "a team")}`;
      }
      priced.push({ kind: "pick", id: String(p.id), label: `${pickLabel(p)}${p.originalFranchiseId !== p.currentFranchiseId ? ` (from ${fname.get(p.originalFranchiseId) ?? "a team"})` : ""}`, from: a.from, to: a.to, value: v.value, rank: v.rank, frv: v.value, lo: v.lo, hi: v.hi, note: `${p.slotNo != null ? `pick ${p.round}.${String(p.slotNo).padStart(2, "0")}, ${pv?.slot ?? "mid"} slot` : pv ? `projected ${pv.slot} pick${place ? ` (${fname.get(p.originalFranchiseId) ?? "team"} sits ${ordinal(place)})` : ""}` : "mid-round pick"}${condNote}` });
    } else if (a.kind === "swap" && a.pickId && a.otherPickId) {
      const mine = pickById.get(String(a.pickId)), theirs = pickById.get(String(a.otherPickId));
      if (!mine || !theirs) continue;
      const vm = projected.get(String(mine.id))?.value ?? pickValue(Number(mine.season), Number(mine.round), teams, "mid", now).value;
      const vt = projected.get(String(theirs.id))?.value ?? pickValue(Number(theirs.season), Number(theirs.round), teams, "mid", now).value;
      const sv = swapValue(vt, vm);
      priced.push({ kind: "swap", id: `swap:${mine.id}:${theirs.id}`, label: `swap rights: ${pickLabel(mine)} for ${pickLabel(theirs)}`, from: a.from, to: a.to, value: sv, rank: null, frv: sv, lo: 0, hi: Math.round(Math.max(0, vm - vt) * 10) / 10, note: "half the gap between the two picks" });
    } else if ((a.kind === "faab" || a.kind === "cap_space" || a.kind === "cash") && a.amount != null) {
      const amt = Number(a.amount);
      const season = a.season != null ? Number(a.season) : currentSeason;
      const out = Math.max(0, season - currentSeason);
      const v = dollarsValue(amt, out);
      priced.push({ kind: a.kind, id: `${a.kind}:${a.from}:${season}:${amt}`, label: `${amountAssetText({ kind: a.kind, amount: amt })}${out > 0 ? ` ${season}` : ""}`, from: a.from, to: a.to, value: v, rank: null, frv: v, note: out > 0 ? `${out} season${out === 1 ? "" : "s"} out` : undefined });
    } else if (a.kind === "adds" && a.amount != null) {
      // Adds carry no price: listed, never valued.
      const season = Number(a.season ?? currentSeason);
      priced.push({ kind: "adds", id: `adds:${a.from}:${season}:${a.amount}`, label: `${amountAssetText(a)}${season !== currentSeason ? ` ${season}` : ""}`, from: a.from, to: a.to, value: 0, rank: null, frv: 0 });
    } else if (a.kind === "drop" && a.playerId) {
      const id = String(a.playerId);
      priced.push({ kind: "drop", id: `drop:${id}`, label: `drops ${(names as any)[id]?.name ?? id}`, from: a.from, to: a.to, value: 0, rank: null, frv: 0, note: "to fit the roster" });
    }
  }
  // Trade engine plan 4.1: the league's confidence sets the bands.
  const confidence = resolveConfidence((league as any).settings);
  const r = scoreTrade(priced, (id) => fname.get(id) ?? "A team", { confidence });
  return { assets: priced, sides: r.sides.map((s) => ({ ...s, name: fname.get(s.franchiseId) ?? "A team" })), fairness: r.fairness, basis: "Staff dynasty board with consensus dynasty as the fallback; picks by round, season and the original team's projected finish; dollars as a token." };
}

/** Every pick in the league priced from today's standings (plan 6.2). `opts.ranked`: the teams' order, when the caller already has it (the standings behind it are then read once a request). */
export async function leaguePickValues(db: HostedDb, league: { id: string; teamCount?: number | null }, now: Date = new Date(clockNow()), opts: { ranked?: Awaited<ReturnType<typeof rankedFranchiseIds>> } = {}) {
  const teams = Math.max(4, Number(league.teamCount) || 12);
  const [picks, ranked, franchises] = await Promise.all([
    listPicks(db, league.id),
    opts.ranked ? Promise.resolve(opts.ranked) : rankedFranchiseIds(db, league.id, { shared: true }).catch(() => ({ ranked: [] as string[], source: "draft_position" as const })),
    (db as any).select({ id: hostedFranchises.id, name: hostedFranchises.name, abbrev: hostedFranchises.abbrev, draftPosition: hostedFranchises.draftPosition, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)) as Promise<{ id: string; name: string; abbrev: string | null; draftPosition: number | null; userId: string | null; manager?: string | null }[]>,
  ]);
  const lg: any = await leagueSettingsOf(db, league.id);
  // The order the picks are priced and laid out in: the standings, or the brackets where the league orders its drafts by them.
  const projected = await projectedDraftRanking(db, { id: league.id, settings: lg?.settings }, ranked);
  const basis = projected.basis;
  // The Board can show the manager's name in place of the team's. A claimed seat names its
  // user; an unclaimed seat keeps the Yahoo nickname that came over with the league.
  const managers = await managerNames(db, lg?.settings, franchises);
  for (const f of franchises) { f.manager = managers.get(f.id) ?? null; delete (f as any).userId; }
  // projectPickValues reads a best-first ranking and reverses it, so a best-first basis hands it the ranking upside down.
  const priced = projectPickValues(picks, basis === "best_first" && projected.source !== "draft_position" ? [...projected.ranked].reverse() : projected.ranked, teams, now);
  const byId = new Map(priced.map((p) => [p.id, p]));
  // The Draft Picks card's Board view: each season laid out round by round, picks 1 to N in row one.
  const ids = franchises.map((f) => f.id);
  const seasons = Array.from(new Set(picks.map((p) => p.season))).sort((a, b) => a - b);
  // PH7: a set order an import brought from the league's old host says so (withOrderFrom), not "set by the commissioner".
  const boards = seasons.map((season) => { const o = seasonOrder(picks, season, projected, ids, basis); return withOrderFrom(buildSeasonBoard(picks, season, o.order, o.source), lg?.settings, franchises); });
  return { source: ranked.source, basis, standings: ranked.ranked, picks: picks.map((p) => ({ ...p, ...(byId.get(p.id) ?? {}) })), franchises, boards };
}

const r0 = (n: number) => Math.round(n);

/**
 * The trade as every trade screen shows it: each team's side with what it gets and sends, every player with his
 * club, positions, this season's line in the league's categories, his dollars earned (and rank) and, when Frank
 * has next season, his projected dollars (and rank). Picks carry their projected slot and where they came from,
 * no price. Side totals add the players' dollars, whole dollars. No verdict, no rank-based value.
 */
export async function tradeDollars(db: HostedDb, league: any, assets: any[], now: Date = new Date(clockNow())): Promise<TradeDollars> {
  const size = dealSizeProblem(assets);
  if (size) throw new DraftEngineError("bad_request", size);
  const valid = assets.filter((a) => a && typeof a.from === "string" && typeof a.to === "string");
  const teamCount = Math.max(4, Number(league.teamCount) || 12);
  const franchises = await teamNamesOf(db, league.id);
  const fname = (id: string): string => franchises.find((f: any) => String(f.id) === id)?.name ?? "A team";
  const playerIds = Array.from(new Set(valid.filter((a) => (a.kind === "player" || a.kind === "drop") && a.playerId).map((a) => String(a.playerId))));
  const slots: any[] = playerIds.length ? await (db as any).select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), inArray(hostedRosters.playerId, playerIds))) : [];
  const slotOf = new Map<string, string | null>(slots.map((r: any) => [String(r.playerId), r.slot ?? null]));
  const [rows, proj] = await Promise.all([
    playerIds.length ? tradePlayerRows(db, league, playerIds.map((playerId) => ({ playerId, slot: slotOf.get(playerId) ?? null }))) : Promise.resolve(null),
    leagueProjectedValues(league).catch(() => ({ season: null, map: new Map<string, PlayerValue>() })),
  ]);
  const earnedSeason = rows?.season ?? Number(league.seasonYear);
  const rowById = new Map((rows?.players ?? []).map((p) => [p.playerId, p]));
  const pickIds = valid.filter((a) => (a.kind === "pick" || a.kind === "swap") && a.pickId).flatMap((a) => [String(a.pickId), ...(a.otherPickId ? [String(a.otherPickId)] : [])]);
  const { projected, pickById } = await projectedPicks(db, league.id, pickIds, teamCount, now);
  const loans = resolveEnforcement(league.settings).capLoans;
  const thisSeason = Number(league.seasonYear);
  const pickTitle = (id: string) => { const p = pickById.get(id); return p ? tradePickTitle({ season: Number(p.season), round: Number(p.round), slotNo: p.slotNo ?? null }) : "A pick"; };
  const describe = (a: any): TradeDealAsset => {
    const base = { kind: a.kind, from: a.from, to: a.to };
    if ((a.kind === "player" || a.kind === "drop") && a.playerId) {
      const id = String(a.playerId);
      const p = rowById.get(id);
      const pv = proj.map.get(id);
      return {
        // Retained salary (contract leagues, step 2b): the share the sending team keeps.
        ...base, playerId: id, label: p?.name ?? id, detail: a.kind === "drop" ? "Dropped to fit the roster" : Number(a.retainPct ?? 0) > 0 ? retainedAssetLine(Number(a.retainPct), a.retainSeasons ?? null) : null,
        team: p?.team ?? null, positions: p?.positions ?? [], pitcher: !!p?.pitcher, minors: !!p?.minors, age: p?.age ?? null, eta: p?.eta ?? null,
        stats: p?.stats ?? {}, line: p?.line ?? null, prospect: p?.prospect ? { rank: p.prospect.rank, sources: p.prospect.sources } : null,
        earned: p?.dollars != null && p.rank != null ? { dollars: p.dollars, rank: p.rank } : null,
        projected: pv ? { dollars: pv.dollars, rank: pv.rank } : null,
      };
    }
    if (a.kind === "pick" && a.pickId) {
      const p = pickById.get(String(a.pickId));
      if (!p) return { ...base, pickId: String(a.pickId), label: "A pick", detail: null };
      const conds: any[] = [...(((p.conditions as any[]) ?? []).filter((c) => !c.resolved)), ...(a.condition ? [a.condition] : [])];
      const from = p.originalFranchiseId !== a.from ? fname(p.originalFranchiseId) : null;
      const slot = tradePickDetail({ slotNo: p.slotNo ?? null, slot: projected.get(String(p.id))?.slot ?? null, fromName: from });
      const cond = conditionsLine(conds, p, fname, (pid) => rowById.get(pid)?.name ?? "the player");
      return { ...base, pickId: String(p.id), round: Number(p.round), label: pickTitle(String(p.id)), detail: [slot, cond].filter(Boolean).join(". ") || null };
    }
    if (a.kind === "swap" && a.pickId && a.otherPickId) return { ...base, pickId: String(a.pickId), label: "Swap Rights", detail: `${pickTitle(String(a.pickId))} for ${pickTitle(String(a.otherPickId))}` };
    const amount = Number(a.amount ?? 0);
    const season = a.season != null ? Number(a.season) : null;
    const loan = a.kind === "cap_space" && loans && (!season || season === thisSeason);
    return { ...base, label: loan ? `$${amount} cap loan` : amountAssetText({ kind: a.kind, amount }), detail: season && season !== thisSeason ? `For ${season}` : null };
  };
  const described = valid.map(describe);
  const teamIds = Array.from(new Set(valid.filter((a) => a.kind !== "drop").flatMap((a) => [String(a.from), String(a.to)])));
  const sum = (xs: TradeDealAsset[], key: "earned" | "projected") => r0(xs.filter((a) => a.kind === "player").reduce((n, a) => n + Number(a[key]?.dollars ?? 0), 0));
  const teams: TradeDealSide[] = teamIds.map((fid) => {
    const gets = described.filter((a) => a.to === fid && a.kind !== "drop");
    const sends = described.filter((a) => a.from === fid && a.kind !== "drop");
    return {
      franchiseId: fid, name: fname(fid), gets, sends, drops: described.filter((a) => a.kind === "drop" && a.from === fid),
      in: { earned: sum(gets, "earned"), projected: proj.season != null ? sum(gets, "projected") : null },
      out: { earned: sum(sends, "earned"), projected: proj.season != null ? sum(sends, "projected") : null },
    };
  });
  return { seasons: { earned: earnedSeason, projected: proj.season }, hitCats: rows?.hitCats ?? [], pitCats: rows?.pitCats ?? [], teams };
}

/** The same reading of a stored proposal, or null when it is not this league's. */
export async function storedTradeDollars(db: HostedDb, league: any, tradeId: string): Promise<TradeDollars | null> {
  const [t] = await (db as any).select().from(hostedTrades).where(eq(hostedTrades.id, tradeId));
  if (!t || t.leagueId !== league.id) return null;
  return tradeDollars(db, league, ((t.payload as any)?.assets as any[]) ?? []);
}
