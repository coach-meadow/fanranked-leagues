/**
 * TV draft board data: everything the read-only board needs for one draft, as plain data
 * (shared/hosted/draftTvBoard.ts lays it out). Only what a league member already sees in the room goes out:
 * team names, the order, pick owners, the picks with player name, positions and club. No user ids, emails,
 * claim tokens, queues or chat.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { hostedDraftEvents, hostedDraftSelections, hostedFranchises, hostedLeagues } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedDraftsV2 } from "../../shared/models/hostedDraftsV2";
import { players } from "../../shared/models/players";
import { draftOptionsOf, franchiseForDraftPick, isOfflineDraft, totalPicks } from "../../shared/hosted/draftMath";
import { tvClubOf, type DraftTvResponse, type TvBestRow, type TvBestValue, type TvKeepers, type TvNeeds, type TvSelection, type TvSkip, type TvSlot } from "../../shared/hosted/draftTvBoard";
import { loadDraftTvAuction } from "./draftTvAuction";
import { roomSettingsOf } from "../../shared/hosted/draftRoomSettings";
import { franchiseColors } from "../../shared/hosted/franchiseColors";
import { assignSlots, DRAFTABLE_SLOTS, hasSlots, isMinorsSlot, leagueRosterSlotsOf, normalizeCustomSlots, slotCount, type RosterSlots } from "../../shared/hosted/rosterSlots";
import { managerNames } from "./managerNames";
import { resolveDraftPool, type PoolFilter } from "./pool";
import { draftPoolBoard } from "./draftPoolBoard";
import { orderWaitingLine } from "../../shared/hosted/draftOrderView";
import { isFootballKind } from "../../shared/hosted/funRules";
import { outsideRules } from "../../shared/hosted/outsideRules";
import { pickOwnersFor } from "./draftEngine";
import type { HostedDb } from "./core/db";
import { auctionOn } from "./auctionEngine";
import { draftGrades } from "./fun/draftGrades";
import { requireEmailHmacKey } from "../config";
import { draftTvPath, verifyDraftTv } from "./draftTvToken";
import { keeperPicksHidden } from "./dynastyBoard";
import { draftById } from "./rows";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isDraftId = (id: unknown): id is string => typeof id === "string" && UUID_RE.test(id);

/** The TV board's page path with its key, signed with the server's token key (draftTvToken.ts). */
export const draftTvLink = (draftId: string): string => draftTvPath(draftId, requireEmailHmacKey());
/** Whether a request's ?k= opens this draft's board. */
export const draftTvKeyOk = (draftId: string, key: unknown): boolean => isDraftId(draftId) && verifyDraftTv(draftId, key, requireEmailHmacKey());

// Best value comes from draftGrades (staff board + consensus ranks). A TV polls every few seconds, so the
// answer is kept per draft until a pick changes or ten minutes pass.
const BEST_TTL_MS = 10 * 60_000;
const bestCache = new Map<string, { sig: string; at: number; value: TvBestValue | null }>();

async function bestValueFor(db: HostedDb, league: any, draft: any, sig: string, now: number): Promise<TvBestValue | null> {
  const hit = bestCache.get(draft.id);
  if (hit && hit.sig === sig && now - hit.at < BEST_TTL_MS) return hit.value;
  let value: TvBestValue | null = null;
  try {
    const grades = await draftGrades(db, league, draft);
    const best = grades.picks.filter((p) => p.rank != null).reduce<(typeof grades.picks)[number] | null>((m, p) => (m == null || p.surplus > m.surplus ? p : m), null);
    value = best && best.surplus > 0 ? { pickNo: best.pickNo, name: best.name, surplus: best.surplus } : null;
  } catch (e) {
    console.warn("[draft-tv] best value skipped:", (e as any)?.message ?? e);
  }
  if (bestCache.size > 500) bestCache.clear();
  bestCache.set(draft.id, { sig, at: now, value });
  return value;
}

/**
 * Who reads the board: a manager's phone names his team (and the commissioner sees every team); the TV link names nobody.
 * Where the league hides keepers until the deadline (dynastyBoard.keeperPicksHidden), only the reader's own team's
 * keepers, and the open spots built from them, come out; the TV shows none.
 */
export interface DraftTvViewer { franchiseId: string | null; isCommissioner: boolean }
const TV_SCREEN: DraftTvViewer = { franchiseId: null, isCommissioner: false };

/** The board for one draft, or null when there is no such draft. */
export async function loadDraftTvBoard(db: HostedDb, draftId: string, now = Date.now(), viewer: DraftTvViewer = TV_SCREEN): Promise<DraftTvResponse | null> {
  if (!isDraftId(draftId)) return null;
  const d = db as any;
  const draft = await draftById(d, draftId);
  if (!draft) return null;
  const [league] = await d.select({ id: hostedLeagues.id, name: hostedLeagues.name, seasonYear: hostedLeagues.seasonYear, kind: hostedLeagues.kind, mode: hostedLeagues.mode, settings: hostedLeagues.settings })
    .from(hostedLeagues).where(eq(hostedLeagues.id, draft.leagueId));
  if (!league) return null;

  const order: string[] = Array.isArray(draft.draftOrder) ? draft.draftOrder.map(String) : [];
  const franchises: { id: string; name: string; userId: string | null; draftPosition: number | null }[] = await d.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId, draftPosition: hostedFranchises.draftPosition })
    .from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const nameOf = new Map(franchises.map((f) => [String(f.id), f.name]));
  // Each team's color by draft position (franchiseColors, the one rule every board uses) and its manager by name.
  const colorOf = franchiseColors(franchises.map((f) => ({ id: String(f.id), name: f.name, draftPosition: f.draftPosition })));
  const managers = await managerNames(db, league.settings, franchises.map((f) => ({ id: String(f.id), userId: f.userId }))).catch(() => new Map<string, string | null>());
  const teams = order.map((id) => ({ id, name: nameOf.get(id) ?? "Open Team", manager: managers.get(id) ?? null, ...(colorOf.get(id) ? { color: colorOf.get(id)! } : {}) }));

  if (await auctionOn(db)) {
    const [row] = await d.select({ format: hostedDraftsV2.format }).from(hostedDraftsV2).where(eq(hostedDraftsV2.id, draft.id));
    // An auction held in the room has its own stage; one run online on a clock stays in the draft room.
    if (row?.format === "auction") {
      return isOfflineDraft(draft) ? (await loadDraftTvAuction(db, { draft, league, teams }, now)) ?? null : { kind: "unsupported", reason: "auction", league: { name: league.name } };
    }
  }

  const options = draftOptionsOf(draft) as ReturnType<typeof draftOptionsOf> & { pickSlots?: Record<string, string>; passedOut?: string[]; untilFull?: boolean };
  const offline = isOfflineDraft(draft);

  // Every slot: the team whose pick it is in the order, and who holds it now (traded picks, hardening plan 3.2).
  const owners = order.length ? await pickOwnersFor(db, draft) : {};
  const slots: TvSlot[] = [];
  const total = order.length ? totalPicks(Number(draft.rounds) || 0, order.length) : 0;
  for (let pn = 1; pn <= total; pn++) {
    const originalId = franchiseForDraftPick(pn, draft);
    slots.push({ pickNo: pn, originalId, ownerId: owners[pn]?.franchiseId ?? originalId });
  }

  const sel: any[] = await d.select({
    pickNo: hostedDraftSelections.pickNo,
    franchiseId: hostedDraftSelections.franchiseId,
    playerId: hostedDraftSelections.playerId,
    madeBy: hostedDraftSelections.madeBy,
    createdAt: hostedDraftSelections.createdAt,
  }).from(hostedDraftSelections).where(eq(hostedDraftSelections.draftId, draft.id)).orderBy(asc(hostedDraftSelections.pickNo));
  const ids = Array.from(new Set(sel.map((s) => String(s.playerId))));
  const facts: any[] = ids.length
    ? await d.select({ id: players.id, name: players.name, team: players.team, org: players.org, positions: players.positions }).from(players).where(inArray(players.id, ids))
    : [];
  const factOf = new Map(facts.map((p) => [String(p.id), p]));
  const selections: TvSelection[] = sel.map((s) => {
    const p = factOf.get(String(s.playerId));
    const mlb = tvClubOf(p);
    return {
      pickNo: Number(s.pickNo),
      franchiseId: String(s.franchiseId),
      name: p?.name ?? "Unknown Player",
      positions: Array.isArray(p?.positions) ? p.positions.map(String) : [],
      mlb,
      keeper: s.madeBy === "keeper",
      at: s.createdAt ? new Date(s.createdAt).getTime() : 0,
      // Into a Roster Spot (Draft Setup): the spot the pick named. A pick made by the manager in an offline draft came from his phone.
      slot: options.pickSlots?.[String(s.pickNo)] ?? null,
      phone: offline && s.madeBy === "user",
      by: String(s.madeBy ?? "user"),
    };
  });
  const { skipped, baseRounds } = await skipsFor(db, draft, options, selections);

  const made = selections.filter((s) => !s.keeper);
  const sig = `${made.length}:${made.reduce((m, s) => Math.max(m, s.pickNo), 0)}:${made.reduce((m, s) => Math.max(m, s.at), 0)}`;
  // Best value reads the baseball dynasty board; a football draft's grades come with D13.
  const bestValue = made.length && !isFootballKind(league.kind) ? await bestValueFor(db, league, draft, sig, now) : null;

  // Football Draft Party and Reveal Order (D15): the order's draw time, never the order before it is drawn.
  const game = isFootballKind(league.kind) ? (league.settings as any)?.game : null;
  const fb = game ? { party: !!game.draft?.party, orderHidden: outsideRules().orderHidden(league.settings), revealedAt: typeof game.draft?.revealedAt === "string" ? game.draft.revealedAt : null } : {};

  return {
    kind: "board",
    league: { name: league.name, seasonYear: league.seasonYear ?? null, kind: league.kind ?? null },
    draft: {
      id: draft.id,
      type: String(draft.type ?? "startup"),
      mode: String(draft.mode ?? "slow"),
      status: String(draft.status ?? "scheduled"),
      rounds: Number(draft.rounds) || 0,
      currentPickNo: draft.currentPickNo != null ? Number(draft.currentPickNo) : null,
      // An offline draft never runs a clock, whatever the column holds.
      deadline: !isOfflineDraft(draft) && draft.status === "active" && draft.currentPickDeadline ? new Date(draft.currentPickDeadline).toISOString() : null,
      scheduledAt: draft.scheduledAt ? new Date(draft.scheduledAt).toISOString() : null,
      ...fb,
      // A random order waiting for a full league: the board says so in place of a grid in seat order.
      orderWaiting: orderWaitingLine(draft, franchises.filter((f) => !!f.userId).length),
      startedAt: draft.startedAt ? new Date(draft.startedAt).toISOString() : null,
      timezone: String(draft.timezone ?? "America/New_York"),
      room: roomSettingsOf(options.room),
      passedOut: Array.isArray(options.passedOut) ? options.passedOut.map(String) : [],
      skipped,
      baseRounds,
    },
    teams,
    slots,
    selections,
    bestValue,
    ...(isFootballKind(league.kind) ? {} : await extrasFor(db, league, draft, order, selections, sel, sig, now, keeperPicksHidden(league, now, viewer.isCommissioner) ? viewer.franchiseId : undefined)),
    serverNow: now,
  };
}

/**
 * The picks the draft moved past with nobody taken (Draft Setup's rules: a pass ends a team's draft, a full or passed
 * team's picks are skipped), from the draft's own events. A pick that has a player, or that the clock has come back to
 * (an undo), is not one. And for Until Rosters Are Full, the rounds the draft had before it added any.
 */
async function skipsFor(db: HostedDb, draft: any, options: { untilFull?: boolean }, selections: TvSelection[]): Promise<{ skipped: TvSkip[]; baseRounds: number | null }> {
  const rows: { type: string; payload: any; createdAt: Date | string | null }[] = await (db as any).select({ type: hostedDraftEvents.type, payload: hostedDraftEvents.payload, createdAt: hostedDraftEvents.createdAt })
    .from(hostedDraftEvents).where(and(eq(hostedDraftEvents.draftId, draft.id), inArray(hostedDraftEvents.type, ["pick_passed", "picks_skipped", "rounds_added"]))).orderBy(asc(hostedDraftEvents.seq));
  const made = new Set(selections.map((s) => s.pickNo));
  const behind = (pn: number) => draft.status === "complete" || (draft.currentPickNo != null && pn < Number(draft.currentPickNo));
  const byPick = new Map<number, TvSkip>();
  let firstAdded: number | null = null;
  for (const r of rows) {
    const at = r.createdAt ? new Date(r.createdAt).getTime() : 0;
    if (r.type === "pick_passed" && Number.isInteger(Number(r.payload?.pickNo))) {
      byPick.set(Number(r.payload.pickNo), { pickNo: Number(r.payload.pickNo), franchiseId: String(r.payload.franchiseId ?? ""), reason: "pass", at });
    } else if (r.type === "picks_skipped" && Array.isArray(r.payload?.picks)) {
      for (const p of r.payload.picks) {
        if (!Number.isInteger(Number(p?.pickNo))) continue;
        byPick.set(Number(p.pickNo), { pickNo: Number(p.pickNo), franchiseId: String(p.franchiseId ?? ""), reason: p.reason === "full" ? "full" : "out", at });
      }
    } else if (r.type === "rounds_added" && Number.isInteger(Number(r.payload?.rounds))) {
      firstAdded = firstAdded == null ? Number(r.payload.rounds) : Math.min(firstAdded, Number(r.payload.rounds));
    }
  }
  const skipped = Array.from(byPick.values()).filter((s) => !made.has(s.pickNo) && behind(s.pickNo)).sort((a, b) => a.pickNo - b.pickNo);
  const baseRounds = options.untilFull ? (firstAdded != null ? firstAdded - 1 : Number(draft.rounds) || 0) : null;
  return { skipped, baseRounds };
}

// The TV's views (Open Roster Spots, Best Available, Keepers) read the pool and every team's players. A TV polls every
// three seconds, so they are kept per draft until a pick changes or thirty seconds pass.
const EXTRAS_TTL_MS = 30_000;
const extrasCache = new Map<string, { sig: string; at: number; value: { needs: TvNeeds[]; best: TvBestRow[]; keepers: TvKeepers[] } }>();

/** `keptOf`: undefined shows every team's keepers; otherwise the one team whose keepers may show (null: none, the TV). */
async function extrasFor(db: HostedDb, league: any, draft: any, order: string[], selections: TvSelection[], raw: any[], sig: string, now: number, keptOf?: string | null) {
  const cacheKey = keptOf === undefined ? draft.id : `${draft.id}:${keptOf ?? "-"}`;
  const hit = extrasCache.get(cacheKey);
  if (hit && hit.sig === sig && now - hit.at < EXTRAS_TTL_MS) return hit.value;
  const d = db as any;
  const value = { needs: [] as TvNeeds[], best: [] as TvBestRow[], keepers: [] as TvKeepers[] };
  try {
    // Keepers: the players kept on each roster (outside the draft), and any placed in the draft's own slots.
    // Hidden keepers (keeperPicksHidden) never leave the server: only the reader's own team's are read.
    const keptTeams = keptOf === undefined ? order : order.filter((fid) => fid === keptOf);
    const kept: { franchiseId: string; playerId: string; slot: string }[] = keptTeams.length
      ? await d.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
        .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.keeper, true), inArray(hostedRosters.franchiseId, keptTeams)))
      : [];
    const keptIds = Array.from(new Set(kept.map((k) => String(k.playerId))));
    const facts: any[] = keptIds.length ? await d.select({ id: players.id, name: players.name, positions: players.positions }).from(players).where(inArray(players.id, keptIds)) : [];
    const factOf = new Map(facts.map((p) => [String(p.id), p]));
    const keeperSel = raw.filter((s) => s.madeBy === "keeper");
    const selById = new Map(selections.map((s) => [s.pickNo, s]));
    value.keepers = order.map((fid) => {
      const names = [
        ...kept.filter((k) => String(k.franchiseId) === fid).map((k) => factOf.get(String(k.playerId))?.name).filter(Boolean),
        ...keeperSel.filter((s) => String(s.franchiseId) === fid).map((s) => selById.get(Number(s.pickNo))?.name).filter(Boolean),
      ] as string[];
      return { franchiseId: fid, names: Array.from(new Set(names)) };
    });

    // Open roster spots: each team's players (its keepers and its picks) seated in the league's spots (assignSlots); a
    // pick that named its spot holds it. Minors spots are counted apart: they are optional and never make a roster full.
    const slots: RosterSlots | null = leagueRosterSlotsOf(league.settings);
    if (hasSlots(slots)) {
      const custom = normalizeCustomSlots(league.settings?.roster?.customSlots ?? league.settings?.customSlots);
      const pickedFacts = new Map<string, string[]>(selections.map((s) => [String(raw.find((r) => Number(r.pickNo) === s.pickNo)?.playerId ?? ""), s.positions]));
      value.needs = order.map((fid) => {
        const mine = [
          ...kept.filter((k) => String(k.franchiseId) === fid).map((k) => ({ id: String(k.playerId), positions: (factOf.get(String(k.playerId))?.positions ?? []) as string[], parked: isMinorsSlot(k.slot) ? "MiLB" : null })),
          ...raw.filter((s) => String(s.franchiseId) === fid && !keptIds.includes(String(s.playerId))).map((s) => {
            const slot = selById.get(Number(s.pickNo))?.slot ?? null;
            return { id: String(s.playerId), positions: pickedFacts.get(String(s.playerId)) ?? [], parked: slot && /^(milb|minors?)$/i.test(slot) ? "MiLB" : slot };
          }),
        ];
        const a = assignSlots(mine, slots!, custom);
        const open = [...DRAFTABLE_SLOTS, ...custom.map((c) => c.key)].filter((k) => (a.open[k] ?? 0) > 0).map((k) => ({ key: String(k), n: a.open[k]! }));
        const minorsUsed = mine.filter((p) => p.parked === "MiLB").length;
        return { franchiseId: fid, open, minors: Math.max(0, slotCount(slots, "MiLB") - minorsUsed) };
      });
    }

  } catch (e) {
    console.warn("[draft-tv] needs and keepers skipped:", (e as any)?.message ?? e);
  }
  try {
    // Best available: the draft's own pool on its board, the order the room lists it in.
    const pool = await resolveDraftPool(draft.poolFilter as PoolFilter, { leagueId: draft.leagueId });
    const board = await draftPoolBoard(db, { league, draft, mineId: null, pool, taken: raw.map((s) => ({ playerId: String(s.playerId), franchiseId: String(s.franchiseId) })) }, async () => new Map());
    value.best = board.rows.slice(0, 16).map((r) => ({ id: String(r.id), name: r.name, positions: r.positions ?? [], mlb: r.team ?? null, prospect: !!board.tags.get(String(r.id))?.prospect }));
  } catch (e) {
    console.warn("[draft-tv] best available skipped:", (e as any)?.message ?? e);
  }
  if (extrasCache.size > 500) extrasCache.clear();
  extrasCache.set(cacheKey, { sig, at: now, value });
  return value;
}
