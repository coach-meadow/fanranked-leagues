/**
 * Playoff Draft setup tiers: "How Teams Are Built".
 *
 *  - simple:   draft N players; every drafted player scores; standard points; no lineups, no bench;
 *              no adds, drops or trades.
 *  - medium:   everything Simple has, plus a number of hitters and a number of pitchers (they sum to
 *              the rounds; the draft enforces the counts, the legacy positionLimits caps) and custom
 *              points per stat. No adds, drops or trades.
 *  - advanced: everything Medium has (custom points; the slots set how many hitters and pitchers),
 *              plus real roster slots (C, 1B, ... SP, RP, P) and Bench Spots, plus on/off toggles for
 *              Adds and Drops (game.moves) and Trades (game.trades), both off by default. With a bench
 *              only starters score and managers set lineups daily; with no bench every drafted player
 *              fills a slot and scores. The draft enforces slot fit.
 *  Tiers are cumulative: whatever a lower tier has, a higher tier has too.
 *
 * The tier lives at settings.game.setupTier (jsonb, no DDL). A league that never stored one derives
 * it from what it has (rosterSlots -> advanced, hitter/pitcher caps -> medium, else simple) and keeps
 * behaving exactly as before: the new enforcement (slot fit) and the tier normalization only run
 * for a league whose commissioner picked a tier. Pure TypeScript, shared by client and server.
 */
import { hasSlots, slotCount, draftableCount, assignSlots, normalizeRosterSlots, type RosterSlots } from "./rosterSlots";
import { PLAYOFF_DRAFT_WEIGHTS } from "./funWeights";
import type { PickRule } from "./draftLegality";

export const SETUP_TIERS = ["simple", "medium", "advanced"] as const;
export type SetupTier = (typeof SETUP_TIERS)[number];
export const isSetupTier = (v: unknown): v is SetupTier => (SETUP_TIERS as readonly string[]).includes(String(v));

export const SETUP_TIER_LABEL: Record<SetupTier, string> = { simple: "Simple", medium: "Medium", advanced: "Advanced" };
export const SETUP_TIER_BLURB: Record<SetupTier, string> = {
  simple: "Draft a set number of players. Every player you draft scores with standard points. No lineups, no moves.",
  medium: "Everything in Simple, plus set how many hitters and pitchers and the points each stat earns. No moves.",
  advanced: "Everything in Medium, plus real positions, bench spots and your choice of adds, drops and trades.",
};

/** Standard Playoff Draft points (PLAYOFF_DRAFT_WEIGHTS, P8). Simple scores with these. */
export const STANDARD_POINTS: Record<string, number> = { ...PLAYOFF_DRAFT_WEIGHTS };

/** Custom points per stat: Medium and Advanced, and every league that predates tiers (unchanged). */
export const tierAllowsCustomPoints = (game: any): boolean => !tierChosen(game) || game.setupTier !== "simple";

const onOff = (v: unknown): "open" | "none" => (v === "open" ? "open" : "none");

/**
 * Why a manager's add/drop/claim ("moves") or trade is refused by the league's tier, or null.
 * Keys ONLY off an explicitly stored setupTier: a league that never picked one (every league made
 * before Sep 27 2026, CSCC included) keeps its current moves and trades exactly.
 */
export function tierTransactionBlock(kind: string | null | undefined, game: any, what: "moves" | "trades"): string | null {
  if (kind !== "playoff_draft" || !tierChosen(game)) return null;
  const tier: SetupTier = game.setupTier;
  if (tier !== "advanced") return what === "moves"
    ? `${SETUP_TIER_LABEL[tier]} leagues have no adds or drops. The team you draft is your team.`
    : `${SETUP_TIER_LABEL[tier]} leagues have no trades. The team you draft is your team.`;
  if (what === "moves" && onOff(game.moves) !== "open") return "The commissioner has adds and drops turned off";
  if (what === "trades" && onOff(game.trades) !== "open") return "The commissioner has trades turned off";
  return null;
}

type Limits = { maxPitchers?: number | null; maxHitters?: number | null } | null | undefined;
const hasLimits = (l: Limits) => !!l && (l.maxPitchers != null || l.maxHitters != null);

/** What the tier would be from the settings alone (existing leagues). */
export function derivedSetupTier(game: any): SetupTier {
  if (hasSlots(game?.rosterSlots)) return "advanced";
  if (hasLimits(game?.positionLimits)) return "medium";
  return "simple";
}

/** True when the commissioner picked a tier (new enforcement applies); false for a league that predates tiers. */
export const tierChosen = (game: any): boolean => isSetupTier(game?.setupTier);

/** The league's tier: the one the commissioner picked, else the one its settings imply. */
export function setupTierOf(game: any): SetupTier {
  return isSetupTier(game?.setupTier) ? game.setupTier : derivedSetupTier(game);
}

/** Bench spots in an Advanced shape (0 = no bench). */
export const benchSpots = (game: any): number => slotCount(game?.rosterSlots, "BN");

/** Hitters and pitchers a Medium league drafts; a one-sided legacy cap fills the other side from the rounds. */
export function mediumCounts(game: any): { hitters: number; pitchers: number } {
  const rounds = Math.max(1, Number(game?.rounds) || 10);
  const l = game?.positionLimits ?? {};
  const p = l.maxPitchers != null ? Number(l.maxPitchers) : l.maxHitters != null ? Math.max(0, rounds - Number(l.maxHitters)) : Math.round(rounds / 3);
  const h = l.maxHitters != null ? Number(l.maxHitters) : Math.max(0, rounds - p);
  return { hitters: h, pitchers: p };
}

/** Only seated starters score (the daily lineup matters). Same rule the engine has used since Sep 27: starters need seats. */
export function startersOnly(game: any): boolean {
  return game?.lineups === "starters" && hasSlots(game?.rosterSlots);
}

/**
 * The game fields a tier implies, applied over a patch (the server runs this when the commissioner
 * sends a tier). Simple and Medium clear the roster shape and score everyone; Advanced keeps the
 * shape, sets rounds to its draftable spots, and scores starters only when it has a bench.
 * Returns an error message when the tier's inputs are missing.
 */
export function applySetupTier(game: any): { game: any; error: string | null } {
  const tier = game?.setupTier;
  if (!isSetupTier(tier)) return { game, error: null };
  const out: any = { ...game };
  // Simple and Medium have no transactions; Advanced keeps its toggles, off unless set to "open".
  out.moves = tier === "advanced" ? onOff(game.moves) : "none";
  out.trades = tier === "advanced" ? onOff(game.trades) : "none";
  if (tier === "simple") {
    out.rosterSlots = null; out.positionLimits = null; out.lineups = "all";
    out.weights = { ...STANDARD_POINTS };
    return { game: out, error: null };
  }
  if (tier === "medium") {
    const l = game.positionLimits ?? {};
    const h = Number(l.maxHitters), p = Number(l.maxPitchers);
    if (!Number.isInteger(h) || !Number.isInteger(p) || h < 0 || p < 0) return { game: out, error: "Medium needs a number of hitters and a number of pitchers" };
    if (h + p < 1 || h + p > 40) return { game: out, error: "Hitters plus pitchers must be 1 to 40" };
    out.positionLimits = { maxHitters: h, maxPitchers: p };
    out.rounds = h + p;
    out.rosterSlots = null; out.lineups = "all";
    return { game: out, error: null };
  }
  const slots = normalizeRosterSlots(game.rosterSlots);
  if (!hasSlots(slots) || draftableCount(slots) - slotCount(slots, "BN") < 1) return { game: out, error: "Advanced needs at least one position to fill" };
  out.rosterSlots = slots;
  out.positionLimits = null;
  out.rounds = draftableCount(slots);
  out.lineups = slotCount(slots, "BN") > 0 ? "starters" : "all";
  return { game: out, error: null };
}

/** Pitcher only (no hitter position). A two-way player counts as a hitter, as the legacy caps always have. */
const pitcherOnly = (pos: readonly string[]) => {
  const up = pos.map((p) => String(p).toUpperCase());
  const P = up.some((p) => p === "SP" || p === "RP" || p === "P");
  const H = up.some((p) => p !== "SP" && p !== "RP" && p !== "P") || up.length === 0;
  return P && !H;
};

/** Legacy hitter/pitcher caps: why this pick breaks them, or null. */
export function limitViolation(rosterPositions: readonly (readonly string[])[], nextPositions: readonly string[], limits: Limits): string | null {
  if (!limits) return null;
  const next = pitcherOnly(nextPositions);
  const pitchers = rosterPositions.filter(pitcherOnly).length + (next ? 1 : 0);
  const hitters = rosterPositions.filter((p) => !pitcherOnly(p)).length + (next ? 0 : 1);
  if (limits.maxPitchers != null && next && pitchers > limits.maxPitchers) return `Pitcher limit is ${limits.maxPitchers} per roster`;
  if (limits.maxHitters != null && !next && hitters > limits.maxHitters) return `Hitter limit is ${limits.maxHitters} per roster`;
  return null;
}

/**
 * Advanced slot fit: the roster plus this player must seat into the starting slots with at most
 * Bench Spots left over. Seating is a maximum matching, so a pick that only fits by moving an
 * earlier pick (a C/1B to 1B to open C) still fits.
 */
export function slotFitViolation(rosterPositions: readonly (readonly string[])[], nextPositions: readonly string[], slots: RosterSlots | null | undefined): string | null {
  if (!hasSlots(slots)) return null;
  const players = [...rosterPositions, nextPositions].map((positions, i) => ({ id: `p${i}`, positions }));
  const seated = assignSlots(players, slots as RosterSlots);
  const benched = Object.values(seated.slotOf).filter((s) => s === "BN").length;
  const bench = slotCount(slots, "BN");
  if (benched <= bench) return null;
  return bench > 0 ? "No open slot or bench spot fits this player" : "No open slot fits this player";
}

/**
 * The pick rule a Playoff Draft league plays under, or null when the draft has no limits:
 *  - hitter/pitcher caps whenever they are set (Medium, and every league that had them before tiers);
 *  - slot fit only for a league whose commissioner picked Advanced (older shaped leagues keep the
 *    elastic bench they drafted under).
 * Pick paths read it through pickRuleFor in shared/hosted/draftLegality.ts, the one dispatch.
 */
export function playoffDraftPickRule(kind: string | null | undefined, settings: any): PickRule | null {
  if (kind !== "playoff_draft") return null;
  const game = settings?.game ?? {};
  const tier = setupTierOf(game);
  if (tier === "simple" && tierChosen(game)) return null;
  if (tier === "advanced" && tierChosen(game)) {
    const slots = game.rosterSlots as RosterSlots;
    return hasSlots(slots) ? (roster, next) => slotFitViolation(roster.map((f) => f.positions), next.positions, slots) : null;
  }
  const limits = game.positionLimits;
  return hasLimits(limits) ? (roster, next) => limitViolation(roster.map((f) => f.positions), next.positions, limits) : null;
}

/** One plain line for the rules text. */
export function setupTierLine(game: any): string {
  const tier = setupTierOf(game);
  const rounds = Math.max(1, Number(game?.rounds) || 10);
  if (tier === "medium") {
    const { hitters, pitchers } = mediumCounts(game);
    const l = game?.positionLimits ?? {};
    const both = l.maxHitters != null && l.maxPitchers != null;
    if (!both) return l.maxPitchers != null ? `Draft ${rounds} players, at most ${l.maxPitchers} of them pitchers. Every player you draft scores. No lineups to set.` : `Draft ${rounds} players, at most ${hitters} of them hitters. Every player you draft scores. No lineups to set.`;
    return `Draft ${hitters} hitter${hitters === 1 ? "" : "s"} and ${pitchers} pitcher${pitchers === 1 ? "" : "s"}. Every player you draft scores. No lineups to set.`;
  }
  if (tier === "advanced") {
    const bench = benchSpots(game);
    const starters = draftableCount(game?.rosterSlots) - bench;
    if (startersOnly(game)) return `Draft ${starters} starters and ${bench} bench player${bench === 1 ? "" : "s"} to fill real positions. Only starters score, so set your lineup each day.`;
    return bench > 0
      ? `Draft ${starters + bench} players to fill real positions. Every player you draft scores.`
      : `Draft ${starters} players to fill real positions, no bench. Every player you draft scores. No lineups to set.`;
  }
  return `Draft ${rounds} players. Every player you draft scores. No lineups to set.`;
}

const TIER_KEYS = ["setupTier", "rosterSlots", "positionLimits", "lineups", "rounds"] as const;
/**
 * A value as a canonical string: object keys sorted and null-valued keys dropped, so a settings value echoed back
 * in another key order, or with an unset key spelled null, compares as unchanged. One home for the settings locks
 * (the tier lock below and the closed-season scoring lock in server/hosted/fun/kinds.ts).
 */
export const stable = (v: unknown): string => {
  if (v == null) return "null";
  if (typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] != null).sort().map((k) => `${k}:${stable(o[k])}`).join(",")}}`;
};

export const TIER_LOCKED = "How Teams Are Built is locked once the draft starts";
const TX_KEYS = ["moves", "trades"] as const;

/**
 * The settings write path for a Playoff Draft game patch (fun settings PUT). A league that never
 * picked a tier and is not picking one now passes through untouched (older leagues keep their
 * behavior). Otherwise, before the draft starts the tier's fields are rebuilt from the tier
 * (applySetupTier); once the draft has started any change to them is refused.
 */
export function resolveTierPatch(cur: any, patch: any, started: boolean): { game: any; error: string | null; status: number } {
  if (patch?.setupTier === undefined && !tierChosen(cur)) return { game: patch, error: null, status: 200 };
  if (patch.setupTier === null) { const g = { ...patch }; delete g.setupTier; return { game: g, error: null, status: 200 }; }
  if (started) {
    for (const k of TIER_KEYS) if (k in patch && stable(patch[k]) !== stable(cur?.[k])) return { game: patch, error: TIER_LOCKED, status: 409 };
    const tier: SetupTier | undefined = isSetupTier(cur?.setupTier) ? cur.setupTier : undefined;
    const game = { ...patch };
    if (tier === "advanced") {
      // The Advanced toggles can change any time; they store as open or none.
      for (const k of TX_KEYS) if (k in game) game[k] = onOff(game[k]);
    } else if (tier) {
      for (const k of TX_KEYS) if (k in game && onOff(game[k]) === "open") return { game: patch, error: `${SETUP_TIER_LABEL[tier]} leagues have no adds, drops or trades`, status: 409 };
      for (const k of TX_KEYS) if (k in game) game[k] = "none";
      if (tier === "simple" && "weights" in game && stable(game.weights) !== stable(cur?.weights)) return { game: patch, error: "Simple leagues score with standard points. Pick Medium or Advanced before the draft to set your own.", status: 409 };
    }
    return { game, error: null, status: 200 };
  }
  const merged = { ...(cur ?? {}), ...patch, setupTier: patch.setupTier ?? cur?.setupTier };
  const r = applySetupTier(merged);
  if (r.error) return { game: patch, error: r.error, status: 400 };
  const game = { ...patch };
  for (const k of TIER_KEYS) game[k] = r.game[k];
  for (const k of TX_KEYS) game[k] = r.game[k];
  if (r.game.setupTier === "simple") game.weights = r.game.weights;
  return { game, error: null, status: 200 };
}
