/**
 * Admin test drafts: an isolated hosted league that runs a real live draft through the real engine,
 * clock worker and stream, so an admin can check the draft room works at any time. The rules here are pure: the
 * marker a test league carries, the launch settings, and the health checklist evaluated from plain rows. The runner is
 * server/hosted/testDraft.ts; the filters that keep test leagues out of every user-facing list read isTestLeague here
 * (and notTestLeagueSql in server/hosted/testLeague.ts for SQL).
 */
import { DRAFT_ROUNDS_MAX, franchiseForPick, overallToRoundSlot, type DraftOrderKind } from "./draftMath";
import { FUN_CLOCK_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS } from "./funDraftClock";
import type { PickFacts, PickRule } from "./draftLegality";

/** The league settings key that marks a test league. No migration: settings is jsonb (like settings.sandbox). */
export const TEST_DRAFT_KEY = "testDraft";

export interface TestDraftMark {
  /** The admin who launched it. */
  by: string;
  /** ISO time it was launched. */
  at: string;
  /** "human": the admin holds one seat; "bots": every seat is a bot. */
  mode: TestDraftMode;
}

export type TestDraftMode = "human" | "bots";

/** Is this league an admin test league? Reads settings.testDraft; any object there counts. */
export function isTestLeague(settings: unknown): boolean {
  const s = settings as Record<string, unknown> | null | undefined;
  const mark = s && typeof s === "object" ? s[TEST_DRAFT_KEY] : null;
  return !!mark && typeof mark === "object";
}

/** The note a notification row gets when the sender drops it because its league is a test league. */
export const TEST_LEAGUE_NOTICE_NOTE = "test league: not delivered";

// ── Launch settings ──────────────────────────────────────────────────────────

export const TEST_TEAMS_MIN = 4; // a dynasty league's minimum (shared/hosted/setup.ts DYNASTY_TEAM_COUNT_MIN)
export const TEST_TEAMS_MAX = 16;
export const TEST_ROUNDS_MIN = 2;
export const TEST_ROUNDS_MAX = Math.min(10, DRAFT_ROUNDS_MAX);
/** The real live-draft floor: the engine refuses a shorter clock, and a test never special-cases the engine. */
export const TEST_CLOCK_MIN = FUN_CLOCK_MIN_SECONDS;
export const TEST_CLOCK_MAX = Math.min(120, LIVE_CLOCK_MAX_SECONDS);

/** The scoring presets a test league can start from (leagueCreate.ts templates). */
export const TEST_PRESETS = {
  dynasty_roto: "Dynasty Rotisserie",
  dynasty_h2h_cats: "Dynasty Head-to-Head Categories",
  dynasty_points: "Dynasty Head-to-Head Points",
} as const;
export type TestPreset = keyof typeof TEST_PRESETS;

export interface TestDraftSettings {
  mode: TestDraftMode;
  teams: number;
  rounds: number;
  clockSeconds: number;
  order: DraftOrderKind;
  preset: TestPreset;
}

export const TEST_DEFAULTS: Record<TestDraftMode, TestDraftSettings> = {
  human: { mode: "human", teams: 6, rounds: 4, clockSeconds: 30, order: "snake", preset: "dynasty_roto" },
  bots: { mode: "bots", teams: 6, rounds: 4, clockSeconds: TEST_CLOCK_MIN, order: "snake", preset: "dynasty_roto" },
};

const wholeIn = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** The settings a launch body asks for, or the reason it is refused. Missing fields take the mode's defaults. Pure. */
export function parseTestDraftSettings(body: any): { settings: TestDraftSettings } | { error: string } {
  const mode: TestDraftMode = body?.mode === "human" ? "human" : body?.mode === "bots" || body?.mode == null ? "bots" : (null as any);
  if (!mode) return { error: "Mode must be human or bots" };
  const d = TEST_DEFAULTS[mode];
  const teams = body?.teams == null ? d.teams : wholeIn(body.teams, TEST_TEAMS_MIN, TEST_TEAMS_MAX);
  if (teams == null) return { error: `Teams must be ${TEST_TEAMS_MIN} to ${TEST_TEAMS_MAX}` };
  // Two rounds at least: the probes, pause and undo need picks left after the first few.
  const rounds = body?.rounds == null ? d.rounds : wholeIn(body.rounds, TEST_ROUNDS_MIN, TEST_ROUNDS_MAX);
  if (rounds == null) return { error: `Rounds must be ${TEST_ROUNDS_MIN} to ${TEST_ROUNDS_MAX}` };
  const clockSeconds = body?.clockSeconds == null ? d.clockSeconds : wholeIn(body.clockSeconds, TEST_CLOCK_MIN, TEST_CLOCK_MAX);
  if (clockSeconds == null) return { error: `Pick Clock must be ${TEST_CLOCK_MIN} to ${TEST_CLOCK_MAX} seconds (a live draft's clock starts at ${TEST_CLOCK_MIN})` };
  const order: DraftOrderKind | null = body?.order == null ? d.order : body.order === "snake" || body.order === "linear" ? body.order : null;
  if (!order) return { error: "Order must be snake or linear" };
  const preset = body?.preset == null ? d.preset : Object.hasOwn(TEST_PRESETS, String(body.preset)) ? (body.preset as TestPreset) : null;
  if (!preset) return { error: "That scoring preset does not exist" };
  // The scenario needs a clock bot, a queue bot and one more bot, plus the admin's seat in a human test.
  const bots = mode === "human" ? teams - 1 : teams;
  if (bots < 3) return { error: "A test needs at least three bot teams" };
  return { settings: { mode, teams, rounds, clockSeconds, order, preset } };
}

// ── The checklist ────────────────────────────────────────────────────────────

export type CheckStatus = "pending" | "running" | "pass" | "fail" | "skip";

export interface CheckResult {
  key: CheckKey;
  label: string;
  status: CheckStatus;
  detail: string | null;
  /** How long the check took, start to verdict. */
  ms: number | null;
  /** When the verdict landed (ISO). */
  at: string | null;
}

/** Every check, in the order the runner reaches them. Labels are Title Case: they name a category. */
export const CHECKS = [
  { key: "started", label: "Draft Started" },
  { key: "outOfTurn", label: "Out-of-Turn Pick Rejected" },
  { key: "stalePick", label: "Stale Pick Rejected" },
  { key: "notInPool", label: "Player Outside the Pool Rejected" },
  { key: "clockExpiry", label: "Clock Expiry Triggered Autopick" },
  { key: "queuePick", label: "Queue Autopick Honored" },
  { key: "pauseResume", label: "Pause and Resume" },
  { key: "forcePick", label: "Commissioner Force Pick" },
  { key: "duplicateRejected", label: "Drafted Player Rejected" },
  { key: "undo", label: "Undo Last Pick" },
  { key: "pickOrder", label: "Every Pick Recorded in Order" },
  { key: "noDuplicates", label: "No Duplicate Players" },
  { key: "rosterLimits", label: "Roster Limits Respected" },
  { key: "completion", label: "Completion Filled Every Roster" },
  { key: "realtime", label: "Realtime Reached a Second Subscriber" },
  { key: "notices", label: "No Notices Delivered" },
] as const;
export type CheckKey = (typeof CHECKS)[number]["key"];

export const blankChecklist = (): CheckResult[] => CHECKS.map((c) => ({ key: c.key, label: c.label, status: "pending", detail: null, ms: null, at: null }));

export type Verdict = { status: "pass" | "fail" | "skip"; detail: string };
const pass = (detail: string): Verdict => ({ status: "pass", detail });
const fail = (detail: string): Verdict => ({ status: "fail", detail });

/** The plain rows the checks read. */
export interface SelRow { pickNo: number; franchiseId: string; playerId: string; madeBy: string }
export interface EventRow { seq: number; type: string; payload: any; createdAt?: string | Date | null }
export interface DraftShape { draftOrder: string[]; rounds: number; thirdRoundReversal?: boolean; reversalRound?: number | null; order: DraftOrderKind }

/** A refused engine call: it must have thrown with this code and written nothing. */
export function evalRejection(outcome: { ok: boolean; code?: string | null; message?: string | null }, expected: string): Verdict {
  if (outcome.ok) return fail(`The engine accepted it; expected a ${expected} refusal`);
  if (outcome.code !== expected) return fail(`Refused with ${outcome.code ?? "an unknown error"} (${outcome.message ?? ""}); expected ${expected}`);
  return pass(`Refused: ${outcome.message ?? expected}`);
}

/** The pick the clock made when it ran out: an autopick, after the deadline, of the best player available. */
export function evalClockExpiry(sel: SelRow | undefined, expected: string | null, deadlineMs: number | null, madeAtMs: number | null): Verdict {
  if (!sel) return fail("No pick was made after the clock ran out. Is the clock worker running?");
  if (sel.madeBy !== "autopick") return fail(`The pick was made by ${sel.madeBy}, not the clock`);
  if (expected && sel.playerId !== expected) return fail(`The clock took ${sel.playerId}; best available was ${expected}`);
  const late = deadlineMs != null && madeAtMs != null ? Math.round((madeAtMs - deadlineMs) / 100) / 10 : null;
  if (late != null && late < -0.5) return fail(`The pick landed ${-late}s before the deadline`);
  return pass(`Best available (${sel.playerId}) taken${late != null ? ` ${late}s after the deadline` : ""}`);
}

/** A team on auto-draft with a queue gets its top queued player. */
export function evalQueuePick(sel: SelRow | undefined, queueTop: string): Verdict {
  if (!sel) return fail("The queue team never picked");
  if (sel.playerId !== queueTop) return fail(`Took ${sel.playerId}; the queue's top player was ${queueTop}`);
  if (sel.madeBy !== "autopick") return fail(`Made by ${sel.madeBy}, not the autopick`);
  return pass(`Took the queue's top player (${queueTop})`);
}

/**
 * The event log replays to the board: each pick_made is the next open pick and on the team the order puts there, each
 * undo takes back the latest pick, and the picks left at the end are the selections on the board, in order. Pure.
 */
export function evalPickOrder(events: EventRow[], selections: SelRow[], draft: DraftShape): Verdict {
  const seqs = events.map((e) => e.seq);
  for (let i = 1; i < seqs.length; i++) if (!(seqs[i] > seqs[i - 1])) return fail(`Event ${seqs[i]} came after ${seqs[i - 1]}`);
  const stack: { pickNo: number; playerId: string }[] = [];
  let next = 1;
  for (const e of events) {
    if (e.type === "pick_made") {
      const pn = Number(e.payload?.pickNo);
      if (pn !== next) return fail(`Pick ${pn} was made when pick ${next} was on the clock (event ${e.seq})`);
      const owner = franchiseForPick(pn, draft.draftOrder, draft.reversalRound ?? draft.thirdRoundReversal, draft.order);
      if (e.payload?.franchiseId !== owner) return fail(`Pick ${pn} went to the wrong team (event ${e.seq})`);
      stack.push({ pickNo: pn, playerId: String(e.payload?.playerId) });
      next = pn + 1;
    } else if (e.type === "undo") {
      const top = stack.pop();
      const pn = Number(e.payload?.pickNo);
      if (!top || top.pickNo !== pn) return fail(`Undo of pick ${pn} did not take back the latest pick (event ${e.seq})`);
      next = pn;
    }
  }
  const board = [...selections].sort((a, b) => a.pickNo - b.pickNo);
  if (board.length !== stack.length) return fail(`The log leaves ${stack.length} picks; the board has ${board.length}`);
  for (let i = 0; i < board.length; i++) {
    if (board[i].pickNo !== i + 1) return fail(`The board skips pick ${i + 1}`);
    if (board[i].playerId !== stack[i].playerId) return fail(`Pick ${i + 1} on the board is not the one the log made`);
    if (board[i].franchiseId !== franchiseForPick(i + 1, draft.draftOrder, draft.reversalRound ?? draft.thirdRoundReversal, draft.order)) return fail(`Pick ${i + 1} is on the wrong team`);
  }
  return pass(`${board.length} picks, each on its team in ${draft.order} order, matching ${events.length} events`);
}

export function evalNoDuplicates(selections: SelRow[]): Verdict {
  const seen = new Map<string, number>();
  for (const s of selections) {
    const prior = seen.get(s.playerId);
    if (prior != null) return fail(`${s.playerId} was drafted at picks ${prior} and ${s.pickNo}`);
    seen.set(s.playerId, s.pickNo);
  }
  return pass(`${selections.length} picks, ${seen.size} different players`);
}

/**
 * The roster fit a test league's drafts play under: the league's autopick rule (autopickRuleFor, the one every autopick chooses by),
 * each drafted player's positions as the pick paths read them, and the roster in words ("C, 1B, ..., 10 MiLB").
 */
export interface RosterFitCheck { rule: PickRule; factsOf: (playerId: string) => PickFacts; shape: string }

/**
 * Each team drafts one player per round, never more; at completion, exactly the rounds. With a roster fit (a test
 * league stores its type's standard roster, Nov 1 2026), the picks also replay in order through the league's pick
 * rule, so each one must have fit its team's roster when it was made. A test draft is at most TEST_ROUNDS_MAX rounds
 * on the dynasty standard roster, whose bench and minors spots alone hold 15, so no pick ever needs the engine's bench
 * overflow (autopickMayOverflow) and a refusal here is a real one.
 */
export function evalRosterLimits(selections: SelRow[], franchiseIds: string[], rounds: number, complete: boolean, fit: RosterFitCheck | null = null): Verdict {
  const count = new Map(franchiseIds.map((f) => [f, 0]));
  for (const s of selections) {
    if (!count.has(s.franchiseId)) return fail(`Pick ${s.pickNo} went to a team outside the league`);
    count.set(s.franchiseId, (count.get(s.franchiseId) ?? 0) + 1);
  }
  for (const [f, n] of Array.from(count)) {
    if (n > rounds) return fail(`A team drafted ${n} players in a ${rounds}-round draft (${f})`);
    if (complete && n !== rounds) return fail(`A team ended with ${n} of ${rounds} picks (${f})`);
  }
  if (fit) {
    const held = new Map<string, PickFacts[]>();
    for (const s of [...selections].sort((a, b) => a.pickNo - b.pickNo)) {
      const roster = held.get(s.franchiseId) ?? [];
      const next = fit.factsOf(s.playerId);
      const why = fit.rule(roster, next);
      if (why) return fail(`Pick ${s.pickNo} (${s.playerId}) broke the roster fit: ${why}`);
      held.set(s.franchiseId, [...roster, next]);
    }
  }
  return pass(`Every team has ${complete ? "" : "at most "}${rounds} picks${fit ? `, each fitting the roster (${fit.shape})` : ""}`);
}

/** A complete draft whose rosters hold exactly what each team drafted. */
export function evalCompletion(status: string, selections: SelRow[], rosters: { franchiseId: string; playerId: string }[], franchiseIds: string[], rounds: number): Verdict {
  if (status !== "complete") return fail(`The draft is ${status}, not complete`);
  if (selections.length !== rounds * franchiseIds.length) return fail(`${selections.length} of ${rounds * franchiseIds.length} picks made`);
  const key = (f: string, p: string) => `${f}|${p}`;
  const onRoster = new Set(rosters.map((r) => key(r.franchiseId, r.playerId)));
  const drafted = new Set(selections.map((s) => key(s.franchiseId, s.playerId)));
  const missing = selections.filter((s) => !onRoster.has(key(s.franchiseId, s.playerId)));
  if (missing.length) return fail(`${missing.length} drafted players are not on their team's roster (first: pick ${missing[0].pickNo})`);
  const extra = rosters.filter((r) => !drafted.has(key(r.franchiseId, r.playerId)));
  if (extra.length) return fail(`${extra.length} rostered players were not drafted by that team`);
  return pass(`${franchiseIds.length} rosters of ${rounds}, each matching its picks`);
}

/** Every subscriber saw every event the log holds, in order (each from its own starting cursor). */
export function evalRealtime(subscribers: { name: string; seqs: number[]; error?: string | null }[], logSeqs: number[]): Verdict {
  if (subscribers.length < 2) return { status: "skip", detail: "Two stream subscribers could not be opened on this server" };
  const want = logSeqs.join(",");
  for (const s of subscribers) {
    if (s.error && !s.seqs.length) return fail(`${s.name}: ${s.error}`);
    const got = s.seqs.filter((q) => q <= (logSeqs[logSeqs.length - 1] ?? 0));
    if (got.join(",") !== want) {
      const missed = logSeqs.filter((q) => !got.includes(q));
      return fail(`${s.name} got ${got.length} of ${logSeqs.length} events${missed.length ? ` (first missed: ${missed[0]})` : " out of order"}`);
    }
  }
  return pass(`${subscribers.length} subscribers each got all ${logSeqs.length} events in order`);
}

/** No notice for the test league went out on any channel: each row is pending, superseded or dropped by the sender. */
export function evalNotices(rows: { status: string; error: string | null }[]): Verdict {
  const delivered = rows.filter((r) => (r.status === "sent" && r.error !== TEST_LEAGUE_NOTICE_NOTE) || r.status === "sending");
  if (delivered.length) return fail(`${delivered.length} notice${delivered.length === 1 ? " was" : "s were"} delivered`);
  const dropped = rows.filter((r) => r.error === TEST_LEAGUE_NOTICE_NOTE).length;
  return pass(`${rows.length} notices queued, ${dropped} dropped by the sender, none delivered`);
}

/** Seconds from each pick coming on the clock to its pick, for the timings strip. Pure. */
export function pickTimings(events: EventRow[]): { pickNo: number; seconds: number; madeBy: string }[] {
  const startedAt = new Map<number, number>();
  const out: { pickNo: number; seconds: number; madeBy: string }[] = [];
  for (const e of events) {
    const t = e.createdAt ? new Date(e.createdAt).getTime() : NaN;
    if (!Number.isFinite(t)) continue;
    const pn = Number(e.payload?.pickNo);
    if (e.type === "clock_started" || e.type === "resumed") { if (Number.isFinite(pn)) startedAt.set(pn, t); else continue; }
    if (e.type === "pick_made" && startedAt.has(pn)) out.push({ pickNo: pn, seconds: Math.round((t - startedAt.get(pn)!) / 100) / 10, madeBy: String(e.payload?.madeBy ?? "") });
  }
  return out;
}

/** Round and slot of an overall pick, for the room's labels ("1.03"). */
export const pickLabel = (pickNo: number, teams: number): string => {
  const { round, slotInRound } = overallToRoundSlot(pickNo, teams);
  return `${round}.${String(slotInRound).padStart(2, "0")}`;
};
