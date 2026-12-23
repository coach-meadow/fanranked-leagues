/**
 * A hosted draft as the Mock Draft Machine room's DraftState (LiveMockDraft), pure. Moved here from
 * client/src/lib/mockDraft/liveDraftState.ts unchanged, so the app's draft help (server/mobile/appDraftHelp.ts)
 * reads the board, Pick Impact and the odds off the same state the website's room builds. The room's engine reads the pick on
 * the clock as `picks.length + 1` and the owner of a pick from `pickOwners`, so the hosted board is laid out to match:
 *
 *   - `picks` holds every overall before the server's current pick, in order. A keeper seeded at a later round
 *     (draftEngine seedKeeperSlots) is not a made pick yet: it sits in `keepers` until the draft reaches it, and is
 *     off the board from the start, as in a mock keeper draft. A slot before the current pick with no selection (a
 *     passed pick) is a placeholder player named "Pick Passed", so the count still lines up; a pick still owed
 *     (Skip the Pick When the Clock Expires) reads "Pick Skipped". When the board is done and an owed pick comes up on
 *     its last clock, the server's current pick sits behind picks already made: `picks` runs to the last pick made and
 *     `clockOverall` says which one is up.
 *   - `pickOwners` carries every traded pick's current owner (the detail's pickOwners), so the ticker, the board and
 *     "is picking" name the team that owns the pick, not the slot's original team.
 *   - Each player's adp and consensus rank is his place on the draft's whole board (the pool's `rank`, which holds
 *     still as players are drafted; drafted players' from `pickedRanks`), so tiers and the overall rank hold still.
 *     The market's ADP, where the pool sends it (a full-season league's main draft, draftShowsMarketAdp), rides
 *     apart as `marketAdp` for the ADP column and, in redraft mode, Best Value; it never moves a rank.
 */
import type { DraftConfig, DraftPick, DraftState, PoolPlayer } from "./types";
import { livePoolPlayer, type LivePoolRow } from "./roomTiers";
import { teamOnClock } from "./order";
import { isCategoryFormat, isStandardScoring, normalizeScoring, type MockScoring, type MockScoringFormat } from "./scoring";
import { DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, isLowerBetter, scoringContext } from "../hosted/scoringFormats";
import { roomOrderOf } from "../hosted/draftMath";
import { kindInfo } from "../hosted/funRules";

export interface LiveSelection { pickNo: number; round: number; slotInRound: number; franchiseId: string; playerId: string; madeBy: string }
export type { LivePoolRow } from "./roomTiers";

export interface LiveBoardInput {
  config: DraftState["config"];
  /** Franchise ids in round-one order. */
  order: readonly string[];
  selections: readonly LiveSelection[];
  /** The server's pick on the clock; null before the start or once complete. */
  currentPickNo: number | null;
  complete: boolean;
  /** Overall -> the franchise that owns it now (traded picks), from the draft detail. */
  pickOwners?: Readonly<Record<number, { franchiseId: string }>>;
  /** The skipped picks still owed (the draft's options). */
  owedPicks?: readonly number[];
  /** Players still on the board, best first. */
  pool: readonly LivePoolRow[];
  /** Drafted players the pool no longer lists: name, team and positions (the detail's playersById), and `club` where the detail sends it. */
  known: (playerId: string) => { name?: string | null; team?: string | null; positions?: string[] | null; club?: string | null } | undefined;
  pickedTags?: Readonly<Record<string, { onIl?: boolean; prospect?: boolean }>>;
  pickedRanks?: Readonly<Record<string, number>>;
  /** Drafted players' ages (season leagues). A pick the room has not revealed yet still lists as available, with his age. */
  pickedAges?: Readonly<Record<string, number>>;
  /** Drafted players' market ADP, where the pool sends ADP (draftPoolRows): Show Drafted's rows keep their ADP. */
  pickedAdp?: Readonly<Record<string, number>>;
  fallbackPosition: string;
}

const PASSED = "Pick Passed";
const SKIPPED = "Pick Skipped";
const FORFEITED = "Forfeited Pick";

/** The league's sport, from the kind registry (football playoff spec R4); a kind it does not know is baseball. */
export const sportOfLeague = (league: { kind?: string | null } | null | undefined) => kindInfo(league?.kind)?.sport ?? "baseball";

/**
 * The room's draft config for a hosted draft (R4): the league's sport, the draft's own order (snake, linear or
 * third-round reversal), one bench slot per round. Exported for the baseball snapshot test. A full-season league
 * passes its own roster shape and draft mode instead (liveRoomSlots, liveRoomMode). Moved here from
 * LiveMockDraft.tsx (its liveDraftConfig) unchanged, so the app's draft help builds the same board.
 */
export function hostedRoomConfig(d: { rounds: number; thirdRoundReversal?: boolean | null; poolFilter?: unknown }, league: { kind?: string | null } | null | undefined, teamNames: string[], mySeat: number, leagueName: string, season?: { slots: Record<string, number> | null; mode: DraftConfig["mode"] } | null): DraftConfig {
  return {
    mode: season?.mode ?? "startup",
    sport: sportOfLeague(league),
    teams: teamNames.length,
    rounds: d.rounds,
    order: roomOrderOf(d),
    userTeams: mySeat >= 0 ? [mySeat] : [],
    slots: season?.slots ?? { BN: d.rounds },
    seed: 1,
    teamNames,
    leagueName,
  };
}

export function liveBoardState(input: LiveBoardInput): DraftState {
  const { config, order, fallbackPosition } = input;
  const teams = order.length;
  const total = teams * config.rounds;
  const bySlot = new Map(input.selections.map((s) => [s.pickNo, s]));
  const indexOf = (fid: string) => Math.max(0, order.indexOf(fid));

  const toPool = (p: LivePoolRow): PoolPlayer => livePoolPlayer(p, fallbackPosition);
  const pool: PoolPlayer[] = input.pool.map(toPool);
  const inPool = new Set(pool.map((p) => p.id));
  const addDrafted = (playerId: string) => {
    if (inPool.has(playerId)) return;
    inPool.add(playerId);
    const k = input.known(playerId);
    const forfeit = playerId.startsWith("forfeit:");
    const tags = input.pickedTags?.[playerId];
    const rank = input.pickedRanks?.[playerId] ?? null;
    pool.push(toPool({ id: playerId, name: forfeit ? FORFEITED : k?.name ?? "Drafted player", team: k?.team ?? null, positions: forfeit ? [] : k?.positions ?? [], rank, onIl: tags?.onIl, prospect: tags?.prospect, age: input.pickedAges?.[playerId] ?? null, adp: input.pickedAdp?.[playerId] ?? null, club: forfeit ? null : k?.club }));
  };

  // The engine's pick on the clock is picks.length + 1, so the picks run up to the server's.
  let firstOpen = total + 1;
  for (let o = 1; o <= total; o++) if (!bySlot.has(o)) { firstOpen = o; break; }
  const cur = input.complete ? total + 1 : Math.min(total + 1, input.currentPickNo ?? firstOpen);

  const keepers: Record<number, string> = {};
  const taken = new Set<string>();
  for (const s of input.selections) {
    addDrafted(s.playerId);
    taken.add(s.playerId);
    if (s.madeBy === "keeper") keepers[s.pickNo] = s.playerId;
  }

  const pickOwners: Record<number, number> = {};
  for (const [o, owner] of Object.entries(input.pickOwners ?? {})) {
    const overall = Number(o);
    if (!owner || !Number.isInteger(overall) || overall < 1 || overall > total) continue;
    const idx = order.indexOf(owner.franchiseId);
    if (idx >= 0 && idx !== teamOnClock(overall, teams, config.order)) pickOwners[overall] = idx;
  }
  const ownerAt = (o: number) => pickOwners[o] ?? teamOnClock(o, teams, config.order);

  const picks: DraftPick[] = [];
  const owed = new Set(input.owedPicks ?? []);
  const lastMade = input.selections.reduce((max, s) => (s.madeBy !== "keeper" && s.pickNo > max ? s.pickNo : max), 0);
  const end = Math.max(cur, lastMade + 1);
  for (let o = 1; o < end; o++) {
    const s = bySlot.get(o);
    const round = Math.ceil(o / teams);
    const slotInRound = ((o - 1) % teams) + 1;
    if (s) { picks.push({ overall: o, round, slotInRound, teamIndex: indexOf(s.franchiseId), playerId: s.playerId, auto: s.madeBy === "autopick" }); continue; }
    const id = `pass:${o}`;
    if (!inPool.has(id)) { inPool.add(id); pool.push(toPool({ id, name: owed.has(o) ? SKIPPED : PASSED, positions: [], rank: null })); }
    picks.push({ overall: o, round, slotInRound, teamIndex: ownerAt(o), playerId: id, auto: true });
    taken.add(id);
  }

  return {
    config,
    ...(end > cur ? { clockOverall: cur } : {}),
    pool,
    available: pool.map((p) => p.id).filter((id) => !taken.has(id)),
    picks,
    profiles: (config.teamNames ?? []).map((name) => ({ wAdp: 1, wConsensus: 0, wMarket: 0, temperament: 0, name })),
    rngState: 1,
    ...(Object.keys(keepers).length ? { keepers } : {}),
    ...(Object.keys(pickOwners).length ? { pickOwners } : {}),
    complete: input.complete,
  };
}

/** A season league's format (settings.scoring.format) as the room's. */
const ROOM_FORMATS: Readonly<Record<string, MockScoringFormat>> = { roto_5x5: "roto", roto: "roto", h2h_categories: "h2h_cats", h2h_points: "h2h_points", points: "points" };

/**
 * A season league's scoring (settings.scoring) as the room's, so Frank's projected standings score the
 * league's draft the league's own way (the recap's Projected Finish). `{ scoring: null }` is standard 5x5 roto, which
 * the mock stores as none. A league with no categories or weights saved scores the engines' defaults
 * (DEFAULT_ROTO_CATS, DEFAULT_POINTS_WEIGHTS).
 *
 * Null when the room cannot score the league its way: no format saved (the engines disagree on that default), a format
 * it does not know, a category or points stat Frank does not project (normalizeScoring would drop it), a custom
 * category, or a category whose better direction the league flipped. No category or weight is dropped (weights keep
 * two decimals, as normalizeScoring stores them): a league the room could only half score gets no projection at all.
 */
/**
 * A mock's scoring as a season league's settings.scoring: the
 * other way from liveRoomScoring, so the room's stats table and Pick Impact read a mock exactly as they read a league
 * scored the same way. None (standard 5x5 roto) is roto over the default categories.
 */
export function leagueScoringOf(scoring: MockScoring | null | undefined): { format: string; categories?: string[]; weights?: Record<string, number> } {
  if (!scoring) return { format: "roto", categories: [...DEFAULT_ROTO_CATS] };
  const format = Object.keys(ROOM_FORMATS).find((k) => k !== "roto_5x5" && ROOM_FORMATS[k] === scoring.format) ?? "roto";
  return isCategoryFormat(scoring.format)
    ? { format, categories: [...(scoring.cats?.length ? scoring.cats : DEFAULT_ROTO_CATS)] }
    : { format, weights: { ...(scoring.weights ?? DEFAULT_POINTS_WEIGHTS) } };
}

export function liveRoomScoring(leagueScoring: unknown): { scoring: MockScoring | null } | null {
  const s = (leagueScoring && typeof leagueScoring === "object" ? leagueScoring : {}) as { format?: unknown; categories?: unknown; weights?: unknown };
  const format = typeof s.format === "string" ? ROOM_FORMATS[s.format] : undefined;
  if (!format) return null;
  const ctx = scoringContext(s);
  if (isCategoryFormat(format)) {
    const cats = Array.isArray(s.categories) && s.categories.length ? Array.from(new Set(s.categories.map(String))) : [...DEFAULT_ROTO_CATS];
    if (cats.some((c) => ctx.custom.has(c) || isLowerBetter(c, ctx) !== isLowerBetter(c))) return null;
    const out: MockScoring = { format, cats };
    if (isStandardScoring(out)) return { scoring: null };
    const norm = normalizeScoring(out);
    return norm && norm.cats?.length === cats.length ? { scoring: norm } : null;
  }
  const weights = s.weights && typeof s.weights === "object" ? (s.weights as Record<string, unknown>) : DEFAULT_POINTS_WEIGHTS;
  const scored = Object.entries(weights).filter(([, v]) => Number(v) !== 0);
  if (scored.length === 0 || scored.some(([k]) => ctx.custom.has(k))) return null;
  const norm = normalizeScoring({ format, weights: Object.fromEntries(scored) });
  return norm && Object.keys(norm.weights ?? {}).length === scored.length ? { scoring: norm } : null;
}
