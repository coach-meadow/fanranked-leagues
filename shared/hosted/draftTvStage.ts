/**
 * The TV board's stage: every value the
 * board, the rail, the pinned views and the full-screen pick show, from the feed (shared/hosted/draftTvBoard.ts wire)
 * and the clock. Pure, so the page (client/src/pages/hosted/DraftTvBoard.tsx) only draws what this returns.
 *
 * One board for every snake draft, offline, live online or slow: each round reads left to right in pick order; every
 * coming pick wears the soft color of the team that holds it (franchiseSoftColors over franchiseColors, by draft
 * position); a made pick is white with the team's stripe and the player's last name; the pick on the clock is ringed in
 * navy. Passed, out and full picks each have their own look.
 */
import { isOfflineDraft, overallToRoundSlot } from "./draftMath";
import { pickLabel } from "./pickLabel";
import { franchiseSoftColors, FRANCHISE_PALETTE } from "./franchiseColors";
import { boardPosition, draftTitle, fmtCountdown, recentPicks, type DraftTvBoardData, type TvSelection, type TvTeam } from "./draftTvBoard";
import { roomSettingsOf, type DraftRoomSettings, type RevealMode, type TvShows } from "./draftRoomSettings";

// ── Geometry ─────────────────────────────────

export const STAGE2_W = 1600;
export const STAGE2_H = 900;
export const STAGE2_HEADER_H = 84;
export const STAGE2_RAIL_W = 360;
/** Rounds on the board at once, and each row's height. */
export const BOARD_ROWS = 7;
export const BOARD_ROW_H = 100;
/** The width of a pick cell with ten teams: the board's 1240 less padding, the round column and gaps. */
const REF_COL_W = 110;
const BOARD_INNER_W = 1240 - 28 - 58 - 5;

export const MILB_ORANGE = "#D9822B";
export const NAVY = "#1C3354";
export const GREEN = "#498A28";
export const ORANGE = "#DB7706";
export const RED = "#C62828";

// ── Teams ────────────────────────────────────────────────────────────────────

export interface Soft { bg: string; fg: string; line: string }

/** A team's color: the feed's, else the palette by its place in the order. */
export function teamColor(team: TvTeam | undefined, index: number): string {
  return team?.color ?? FRANCHISE_PALETTE[Math.max(0, index) % FRANCHISE_PALETTE.length];
}

export interface StageTeam { id: string; name: string; manager: string | null; soft: Soft }

export function stageTeams(teams: readonly TvTeam[]): Map<string, StageTeam> {
  return new Map(teams.map((t, i) => [t.id, { id: t.id, name: t.name, manager: t.manager ?? null, soft: franchiseSoftColors(teamColor(t, i)) }]));
}

const NO_TEAM: StageTeam = { id: "", name: "Open Team", manager: null, soft: franchiseSoftColors("#64748B") };

// ── Names and sizes ──────────────────────────────────────────────────────────

const SUFFIXES = new Set(["jr", "jr.", "sr", "sr.", "ii", "iii", "iv", "v"]);

/** "Eric Booth Jr." -> first "Eric", last "Booth Jr.": a suffix stays with the last name. */
export function splitPlayerName(name: string): { first: string; last: string } {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { first: "", last: parts[0] ?? "" };
  const lastIdx = parts.length > 2 && SUFFIXES.has(parts[parts.length - 1].toLowerCase()) ? parts.length - 2 : parts.length - 1;
  return { first: parts.slice(0, lastIdx).join(" "), last: parts.slice(lastIdx).join(" ") };
}

/** A pick cell's width for this many teams. */
export function columnWidth(teams: number): number {
  const n = Math.max(1, teams);
  return (BOARD_INNER_W - 5 * (n - 1)) / n;
}

/** The made pick's last name, as big as fits its cell. */
export function lastNameSize(last: string, colW = REF_COL_W): number {
  const k = Math.min(1.4, colW / REF_COL_W);
  const len = Math.max(1, last.length);
  return Math.max(12, Math.min(34, Math.floor((88 * k) / (len * 0.42))));
}

/** A coming pick's team name: 22px, smaller for a long name, so it sits in two lines of its cell. */
export function teamNameSize(name: string, colW = REF_COL_W): number {
  const len = Math.max(1, name.length);
  for (let s = 22; s > 13; s--) {
    const perLine = Math.max(1, Math.floor((colW - 17) / (s * 0.42)));
    if (Math.ceil(len / perLine) <= 2) return s;
  }
  return 13;
}

/** A cell's small line (the team name under a made pick): 13px, down to 10px so a long name fits on one line. */
export function smallLineSize(text: string, colW = REF_COL_W): number {
  const len = Math.max(1, text.length);
  return Math.max(10, Math.min(13, Math.floor((colW - 17) / (len * 0.6))));
}

/** The small line fits on one line at its size; when not, it wraps. */
export const smallLineFits = (text: string, size: number, colW = REF_COL_W) => text.length * size * 0.6 <= colW - 17;

// ── Settings, words ──────────────────────────────────────────────────────────

export const settingsOf = (data: Pick<DraftTvBoardData, "draft">): DraftRoomSettings => data.draft.room ?? roomSettingsOf(null);

const MODE_NAMES: Record<string, string> = { offline: "Offline", live: "Live Online", slow: "Slow Online" };
export const modeName = (mode: string): string => MODE_NAMES[mode] ?? "Online";

export function lengthName(data: Pick<DraftTvBoardData, "draft">): string {
  return data.draft.baseRounds != null ? "Until Rosters Are Full" : `${data.draft.rounds} Rounds`;
}

/** The header's line beside the league: "2027 Keeper Draft · Offline · Until Rosters Are Full". */
export function stageSubtitle(data: DraftTvBoardData): string {
  return [draftTitle(data.draft.type, data.league.seasonYear, data.league.kind), modeName(data.draft.mode), lengthName(data)].join(" · ");
}

function zoneOf(tz: string | undefined): string {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(0); return tz || "America/New_York"; } catch { return "America/New_York"; }
}

/** The start time in the draft's zone: { time: "7:00 PM", day: "Sun, Mar 7", zone: "ET", zoneName: "Eastern" }. */
export function startParts(iso: string, tz?: string): { time: string; day: string; zone: string; zoneName: string } {
  const zone = zoneOf(tz);
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  const day = d.toLocaleDateString("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric" });
  const short = d.toLocaleTimeString("en-US", { timeZone: zone, timeZoneName: "short" }).split(" ").pop() ?? "";
  const zoneName = /^America\/(New_York|Detroit|Toronto)/.test(zone) ? "Eastern" : /^America\/Chicago/.test(zone) ? "Central" : /^America\/(Denver|Phoenix)/.test(zone) ? "Mountain" : /^America\/Los_Angeles/.test(zone) ? "Pacific" : short;
  const zoneShort = zoneName === "Eastern" ? "ET" : zoneName === "Central" ? "CT" : zoneName === "Mountain" ? "MT" : zoneName === "Pacific" ? "PT" : short;
  return { time, day, zone: zoneShort, zoneName };
}

/** A clock on the TV: 0:43 under an hour; a slow draft's hours as 7h 59m. */
export function fmtStageClock(ms: number, slow: boolean): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (slow && s >= 3600) { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h}h ${String(m).padStart(2, "0")}m`; }
  return fmtCountdown(ms);
}

// ── The board ────────────────────────────────────────────────────────────────

export type StageCellKind = "pick" | "keeper" | "hidden" | "pass" | "out" | "full" | "clock" | "next" | "open";

export interface StageCell {
  pickNo: number;
  label: string;
  round: number;
  kind: StageCellKind;
  /** The team that holds (or made) the pick, and the team whose slot it is. */
  ownerId: string;
  originalId: string;
  traded: boolean;
  /** A made pick's player. */
  selection: TvSelection | null;
  /** The cell's big line (a last name, a team name, Passed) and its small one (a team or manager name, Out, Full). */
  big: string;
  small: string;
  /** The tag top right: a roster spot, MiLB, On Clock, Paused, Next, Keeper. */
  chip: string | null;
  chipKind: "slot" | "milb" | "clock" | "next" | null;
  /** Big line size, px. */
  size: number;
  /** Small line size, px: 13, smaller for a long team name so it shows whole on one line (it wraps past 10px). */
  smallSize: number;
  smallFits: boolean;
  /** The pick the TV is announcing right now: ringed in gold. */
  announcing: boolean;
}
export interface StageRow { round: number; ifNeeded: boolean; cells: StageCell[] }

export interface StageBoard {
  rows: StageRow[];
  /** The rounds on screen, and of the draft. */
  start: number;
  end: number;
  rounds: number;
  /** The pick on the clock (null once nothing is left), and its cell. */
  clock: StageCell | null;
  /** Every cell by pick number. */
  byPick: Map<number, StageCell>;
  /** Picks made (keepers and passes left out), and made plus the picks still to come. */
  made: number;
  total: number;
  /** The draft has started: a pick is in, or it is running. */
  started: boolean;
  complete: boolean;
  colW: number;
}

const isMinorsSlot = (slot: string | null | undefined) => !!slot && /^(milb|minors?)$/i.test(slot);

/**
 * The board. `hidden`: a pick the TV is keeping back while it says The Pick Is In (it shows as the team's colors with
 * "Pick Is In" until the player is shown). `announcing`: the pick shown full screen, ringed on the board.
 */
export function stageBoard(data: DraftTvBoardData, opts: { hidden?: number | null; announcing?: number | null } = {}): StageBoard {
  const teams = stageTeams(data.teams);
  const team = (id: string) => teams.get(id) ?? NO_TEAM;
  const n = data.teams.length;
  const colW = columnWidth(n);
  const rounds = Math.max(0, data.draft.rounds);
  const selByPick = new Map(data.selections.map((s) => [s.pickNo, s]));
  const skipByPick = new Map((data.draft.skipped ?? []).filter((s) => !selByPick.has(s.pickNo)).map((s) => [s.pickNo, s]));
  const out = new Set(data.draft.passedOut ?? []);
  const slots = [...data.slots].filter((s) => s.pickNo >= 1 && n > 0 && overallToRoundSlot(s.pickNo, n).round <= rounds).sort((a, b) => a.pickNo - b.pickNo);
  const complete = data.draft.status === "complete";
  // An Until Rosters Are Full draft skips a team once its roster is full: walking the picks still to come against each
  // team's open spots (minors spots aside) marks the ones it will skip and leaves the rest to count.
  const need = data.draft.baseRounds != null && data.needs ? new Map(data.needs.map((x) => [x.franchiseId, x.open.reduce((a, o) => a + o.n, 0)])) : null;
  const willSkip = new Set<number>();
  if (need) {
    for (const s of slots) {
      if (selByPick.has(s.pickNo) || skipByPick.has(s.pickNo) || out.has(s.ownerId) || !need.has(s.ownerId)) continue;
      const left = need.get(s.ownerId)!;
      if (left <= 0) willSkip.add(s.pickNo); else need.set(s.ownerId, left - 1);
    }
  }
  const openSlot = (pn: number, owner: string) => !selByPick.has(pn) && !skipByPick.has(pn) && !out.has(owner) && !willSkip.has(pn);

  // The pick on the clock: an online draft's own while it is open, else the first open pick. An offline draft has no
  // clock; its next pick is the first open one (picks may be entered in any order).
  let clockNo: number | null = null;
  if (!complete) {
    const cur = data.draft.currentPickNo;
    const curSlot = cur != null ? slots.find((s) => s.pickNo === cur) : undefined;
    if (!isOfflineDraft(data.draft) && curSlot && openSlot(curSlot.pickNo, curSlot.ownerId)) clockNo = curSlot.pickNo;
    else clockNo = slots.find((s) => openSlot(s.pickNo, s.ownerId))?.pickNo ?? null;
  }
  const nextNo = clockNo == null ? null : slots.find((s) => s.pickNo > clockNo! && openSlot(s.pickNo, s.ownerId))?.pickNo ?? null;
  const paused = data.draft.status === "paused";

  const byPick = new Map<number, StageCell>();
  for (const s of slots) {
    const { round, slotInRound } = overallToRoundSlot(s.pickNo, n);
    const sel = selByPick.get(s.pickNo) ?? null;
    const ownerId = sel?.franchiseId ?? s.ownerId;
    const owner = team(ownerId);
    const skip = skipByPick.get(s.pickNo);
    const cell: StageCell = {
      pickNo: s.pickNo, label: pickLabel(round, slotInRound), round, kind: "open", ownerId, originalId: s.originalId, traded: ownerId !== s.originalId,
      selection: sel, big: owner.name, small: owner.manager ?? "", chip: null, chipKind: null, size: teamNameSize(owner.name, colW), smallSize: 13, smallFits: true, announcing: false,
    };
    if (sel && opts.hidden === s.pickNo) {
      Object.assign(cell, { kind: "hidden", big: "Pick Is In", small: owner.name, size: 22 });
    } else if (sel) {
      const last = splitPlayerName(sel.name).last;
      const chip = sel.keeper ? "Keeper" : sel.slot ? (isMinorsSlot(sel.slot) ? "MiLB" : sel.slot) : boardPosition(sel.positions) || null;
      Object.assign(cell, { kind: sel.keeper ? "keeper" : "pick", big: last, small: owner.name, chip, chipKind: chip ? (isMinorsSlot(sel.slot) ? "milb" : "slot") : null, size: lastNameSize(last, colW), announcing: opts.announcing === s.pickNo });
    } else if (skip) {
      const reason = skip.reason;
      if (reason === "pass") Object.assign(cell, { kind: "pass", big: "Passed", small: owner.name, size: 26 });
      else Object.assign(cell, { kind: reason === "full" ? "full" : "out", small: reason === "full" ? "Full, skipped" : "Out, passed", size: Math.min(20, cell.size) });
    } else if (out.has(ownerId)) {
      Object.assign(cell, { kind: "out", small: "Out, passed", size: Math.min(20, cell.size) });
    } else if (willSkip.has(s.pickNo)) {
      Object.assign(cell, { kind: "full", small: "Full, skipped", size: Math.min(20, cell.size) });
    } else if (s.pickNo === clockNo) {
      Object.assign(cell, { kind: "clock", chip: paused ? "Paused" : "On Clock", chipKind: "clock" });
    } else if (s.pickNo === nextNo) {
      Object.assign(cell, { kind: "next", chip: "Next", chipKind: "next" });
    }
    const room = colW - (cell.kind === "pick" || cell.kind === "keeper" || cell.kind === "pass" ? 8 : 0);
    cell.smallSize = smallLineSize(cell.small, room);
    cell.smallFits = smallLineFits(cell.small, cell.smallSize, room);
    byPick.set(s.pickNo, cell);
  }

  // Seven rounds at a time, the clock's round fourth from the top once the draft is past round three.
  const focus = clockNo != null ? byPick.get(clockNo)!.round : rounds;
  const start = Math.max(1, Math.min(focus - 3, rounds - (BOARD_ROWS - 1)));
  const end = Math.min(rounds, start + BOARD_ROWS - 1);
  const base = data.draft.baseRounds ?? null;
  const rows: StageRow[] = [];
  for (let r = start; r <= end; r++) {
    const cells: StageCell[] = [];
    for (let k = 1; k <= n; k++) { const c = byPick.get((r - 1) * n + k); if (c) cells.push(c); }
    rows.push({ round: r, ifNeeded: base != null && r > base, cells });
  }
  const made = data.selections.filter((s) => !s.keeper && byPick.has(s.pickNo)).length;
  // Picks still to come, plus the spots no round on the board reaches yet (rounds are added as the draft needs them).
  const beyond = need ? Array.from(need.entries()).filter(([id]) => !out.has(id)).reduce((a, [, v]) => a + Math.max(0, v), 0) : 0;
  const left = Array.from(byPick.values()).filter((c) => c.kind === "clock" || c.kind === "next" || c.kind === "open").length + beyond;
  return {
    rows, start, end, rounds, clock: clockNo != null ? byPick.get(clockNo)! : null, byPick, made, total: made + left,
    started: data.draft.status !== "scheduled" || data.selections.some((s) => !s.keeper), complete: complete || clockNo == null, colW,
  };
}

/** The coming picks after the clock's, each with its holder and a note: via the team it came from, next, 2 away. */
export function upNext(board: StageBoard, k = 4): { cell: StageCell; note: string }[] {
  if (!board.clock) return [];
  const later = Array.from(board.byPick.values()).filter((c) => c.pickNo > board.clock!.pickNo && (c.kind === "next" || c.kind === "open")).sort((a, b) => a.pickNo - b.pickNo).slice(0, k);
  return later.map((cell, i) => ({ cell, note: i === 0 ? "next" : `${i + 1} away` }));
}

/** The rail's Just Picked rows, newest first: picks (keepers and a hidden pick left out) and passes. */
export function justPicked(data: DraftTvBoardData, board: StageBoard, hidden: number | null, k = 2): ({ kind: "pick"; cell: StageCell; sel: TvSelection } | { kind: "pass"; cell: StageCell; at: number })[] {
  const picks = recentPicks(data.selections).filter((s) => s.pickNo !== hidden && board.byPick.has(s.pickNo)).map((sel) => ({ kind: "pick" as const, cell: board.byPick.get(sel.pickNo)!, sel, at: sel.at }));
  const passes = (data.draft.skipped ?? []).filter((s) => s.reason === "pass" && board.byPick.get(s.pickNo)?.kind === "pass").map((s) => ({ kind: "pass" as const, cell: board.byPick.get(s.pickNo)!, at: s.at }));
  return [...picks, ...passes].sort((a, b) => b.at - a.at || b.cell.pickNo - a.cell.pickNo).slice(0, k);
}

// ── The clock card ───────────────────────────────────────────────────────────

export interface ClockCardView {
  label: string;
  team: string;
  via: string;
  big: string;
  small: string;
  /** The strip on top: green running, orange paused, red at 15 seconds or less, navy before the start. */
  band: string;
  /** The card's wash: the team on the clock's soft colors, or solid green once the draft is complete. */
  soft: Soft | null;
}

/** `lastAt`: when the last pick went in (ms, server clock), for an offline draft's time since the last pick. */
export function clockCard(data: DraftTvBoardData, board: StageBoard, now: number): ClockCardView {
  const teams = stageTeams(data.teams);
  const cur = board.clock;
  if (!cur) {
    return { label: "Final Board", team: "Draft Complete", via: "", big: `${board.made} Picks`, small: data.draft.baseRounds != null ? "Rosters are full or out" : "Every round is in", band: GREEN, soft: null };
  }
  const t = teams.get(cur.ownerId) ?? NO_TEAM;
  const from = cur.traded ? teams.get(cur.originalId)?.name ?? "another team" : null;
  const scheduled = data.draft.status === "scheduled" && !board.started;
  const base = {
    label: `${scheduled ? "First Pick" : "On the Clock"} · Pick ${cur.label} · Round ${cur.round}`,
    team: t.name,
    via: from ? `Pick came from ${from}` : t.manager ? `Manager: ${t.manager}` : "",
    soft: t.soft,
  };
  if (data.draft.status === "paused") return { ...base, big: "Paused", small: "The clock is stopped", band: ORANGE };
  if (scheduled) {
    if (data.draft.scheduledAt) { const p = startParts(data.draft.scheduledAt, data.draft.timezone); return { ...base, big: p.time, small: `${p.day} · ${p.zoneName}`, band: NAVY }; }
    return { ...base, big: "Soon", small: isOfflineDraft(data.draft) ? "Starts when the first pick is in" : "Starts when the commissioner starts it", band: NAVY };
  }
  if (isOfflineDraft(data.draft) || !data.draft.deadline) {
    const last = Math.max(0, ...data.selections.filter((s) => !s.keeper).map((s) => s.at), ...(data.draft.skipped ?? []).filter((s) => s.reason === "pass").map((s) => s.at), data.draft.startedAt ? Date.parse(data.draft.startedAt) : 0);
    return { ...base, big: last > 0 ? fmtStageClock(now - last, false) : "0:00", small: "Since the last pick. No clock.", band: GREEN };
  }
  const left = Date.parse(data.draft.deadline) - now;
  const slow = data.draft.mode === "slow";
  return { ...base, big: fmtStageClock(left, slow), small: left > 0 ? "Left on this pick" : "Time is up", band: !slow && left <= 15_000 ? RED : GREEN };
}

// ── The header ───────────────────────────────────────────────────────────────

/** The header before the draft starts: "Starts Sat, Mar 13 · 7:00 PM ET", or that no start is set. */
export function startStatus(draft: { scheduledAt?: string | null; timezone?: string }): string {
  if (!draft.scheduledAt) return "Not Started Yet";
  const p = startParts(draft.scheduledAt, draft.timezone);
  return `Starts ${p.day} · ${p.time} ${p.zone}`;
}

export function headerStatus(data: DraftTvBoardData, board: StageBoard): { status: string; line: string; paused: boolean } {
  const about = data.draft.baseRounds != null && !board.complete ? "about " : "";
  const line = `${board.made} of ${about}${board.total} picks in · ${lengthName(data)}`;
  const paused = data.draft.status === "paused";
  if (board.complete) return { status: "Draft Complete", line, paused };
  if (data.draft.status === "scheduled" && !board.started) return { status: startStatus(data.draft), line, paused };
  if (paused) return { status: "Paused", line, paused };
  return { status: `Pick ${board.clock?.label ?? ""}`, line, paused };
}

/** The line along the board's foot: keepers, an Until Rosters Are Full draft's rounds, the teams out, the rounds shown. */
export function boardTicker(data: DraftTvBoardData, board: StageBoard): string {
  const teams = stageTeams(data.teams);
  const keepersOutside = (data.keepers ?? []).some((k) => k.names.length) && !data.selections.some((s) => s.keeper);
  const base = data.draft.baseRounds;
  const out = (data.draft.passedOut ?? []).map((id) => teams.get(id)?.name).filter(Boolean);
  return [
    keepersOutside ? "Keepers sit outside the draft" : null,
    base != null ? `Rounds 1-${base}: picks teams hold. Round ${base + 1} on: until rosters are full` : null,
    out.length ? `Out: ${out.join(", ")}` : null,
    `Rounds ${board.start}-${board.end} of ${board.rounds}`,
  ].filter(Boolean).join(" · ");
}

// ── The rotating panel ───────────────────────────────────────────────────────

export interface RailPanel { key: string; title: string; rows: { a: string; b: string }[] }

const countLine = (open: { key: string; n: number }[]) => open.map((o) => `${o.key}${o.n > 1 ? ` ×${o.n}` : ""}`).join(" · ");

/** The panels that take turns at the foot of the rail: the team on the clock's needs, best available, its keepers, notes. */
export function railPanels(data: DraftTvBoardData, board: StageBoard): RailPanel[] {
  const teams = stageTeams(data.teams);
  const ownerId = board.clock?.ownerId ?? data.teams[0]?.id ?? "";
  const t = teams.get(ownerId) ?? NO_TEAM;
  const panels: RailPanel[] = [];
  const need = (data.needs ?? []).find((x) => x.franchiseId === ownerId);
  if (need) {
    const rows = need.open.map((o) => ({ a: o.key, b: `${o.n} open` }));
    if (need.minors > 0) rows.push({ a: "MiLB", b: `${need.minors} open (optional)` });
    panels.push({ key: "needs", title: `Needs: ${t.name}`, rows: (rows.length ? rows : [{ a: "Roster full", b: "" }]).slice(0, 7) });
  }
  if ((data.best ?? []).length) panels.push({ key: "best", title: "Best Available", rows: data.best!.slice(0, 6).map((p) => ({ a: p.name, b: [p.positions.join("/"), p.mlb].filter(Boolean).join(" · ") })) });
  if ((data.keepers ?? []).some((k) => k.names.length)) {
    const mine = data.keepers!.find((k) => k.franchiseId === ownerId)?.names ?? [];
    const rows = mine.length > 7 ? [...mine.slice(0, 6).map((a) => ({ a, b: "" })), { a: mine[6], b: `+${mine.length - 7} more` }] : mine.map((a) => ({ a, b: "" }));
    panels.push({ key: "keepers", title: `Keepers: ${t.name}`, rows: rows.length ? rows : [{ a: "No keepers", b: "" }] });
  }
  const out = (data.draft.passedOut ?? []).map((id) => teams.get(id)?.name).filter(Boolean) as string[];
  const cells = Array.from(board.byPick.values());
  panels.push({ key: "notes", title: "Draft Notes", rows: [
    { a: "Picks made", b: `${board.made} of ${data.draft.baseRounds != null ? "about " : ""}${board.total}` },
    { a: "Rounds", b: lengthName(data) },
    { a: "Teams out", b: out.length ? out.join(", ") : "None" },
    { a: "Skipped (full)", b: String(cells.filter((c) => c.kind === "full").length) },
    { a: "Traded picks", b: String(cells.filter((c) => c.traded && !c.selection).length) },
  ] });
  return panels;
}

// ── The pinned views ─────────────────────────────────────────────────────────

export type StageView = "board" | "needs" | "best" | "keepers";

/** What the TV shows: the commissioner's choice, Auto being the board; a view with nothing to show falls back to it. */
export function stageView(data: DraftTvBoardData): StageView {
  const tv: TvShows = settingsOf(data).tv;
  if (tv === "needs" && (data.needs ?? []).length) return "needs";
  if (tv === "best" && (data.best ?? []).length) return "best";
  if (tv === "keepers" && (data.keepers ?? []).some((k) => k.names.length)) return "keepers";
  return "board";
}

export interface NeedCard { id: string; name: string; soft: Soft; line: string; open: string; drafted: string; onClock: boolean }

export function needCards(data: DraftTvBoardData, board: StageBoard): NeedCard[] {
  const teams = stageTeams(data.teams);
  const out = new Set(data.draft.passedOut ?? []);
  return data.teams.map((tt) => {
    const t = teams.get(tt.id)!;
    const need = (data.needs ?? []).find((x) => x.franchiseId === tt.id);
    const openN = need ? need.open.reduce((s, o) => s + o.n, 0) : 0;
    const mine = data.selections.filter((s) => s.franchiseId === tt.id && !s.keeper).sort((a, b) => a.pickNo - b.pickNo).map((s) => `${splitPlayerName(s.name).last}${s.slot ? ` (${isMinorsSlot(s.slot) ? "MiLB" : s.slot})` : ""}`);
    return {
      id: tt.id, name: t.name, soft: t.soft, onClock: board.clock?.ownerId === tt.id,
      line: out.has(tt.id) ? "Out of the draft" : openN === 0 ? "Roster full" : `${openN} open${need && need.minors > 0 ? ` + ${need.minors} MiLB` : ""}`,
      open: openN === 0 ? "Full" : countLine(need!.open),
      drafted: mine.length ? `Drafted: ${mine.join(", ")}` : "No picks yet",
    };
  });
}

export function keepersTitle(data: DraftTvBoardData): string {
  const counts = (data.keepers ?? []).map((k) => k.names.length).filter((c) => c > 0);
  const same = counts.length > 0 && counts.every((c) => c === counts[0]) ? ` (${counts[0]} per Team${data.selections.some((s) => s.keeper) ? "" : ", Outside the Draft"})` : "";
  return `Keepers${same}`;
}

// ── The Pick Is In ───────────────────────────────────────────────────────────

/** Suspense: the team's name for three seconds; then the player for four and a half. */
export const SUSPENSE_MS = 3_000;
export const SHOW_MS = 4_500;
/** A pick older than this when the TV first sees it (a TV that opened late, a long poll gap) lands on the board quietly. */
export const ANNOUNCE_FRESH_MS = 20_000;

/** `sold`: an auction held in the room (draftTvAuction.ts); its pickNo is the lot number. */
export interface Announce { key: string; kind: "pick" | "pass" | "sold"; pickNo: number; startedAt: number; suspense: boolean }

/** Where an announcement is: the team's name (wait), the player (show), or done (null). */
export function announcePhase(a: Announce | null, now: number): "wait" | "show" | null {
  if (!a) return null;
  const t = now - a.startedAt;
  if (t < 0) return null;
  if (a.suspense && t < SUSPENSE_MS) return "wait";
  return t < (a.suspense ? SUSPENSE_MS : 0) + SHOW_MS ? "show" : null;
}

/** Every pick and pass on the board, keyed so a pick undone and made again reads as new. Keepers are never announced. */
export function announceEvents(data: DraftTvBoardData): { key: string; kind: "pick" | "pass"; pickNo: number; at: number }[] {
  const picks = data.selections.filter((s) => !s.keeper).map((s) => ({ key: `pick:${s.pickNo}:${s.at}`, kind: "pick" as const, pickNo: s.pickNo, at: s.at }));
  const passes = (data.draft.skipped ?? []).filter((s) => s.reason === "pass").map((s) => ({ key: `pass:${s.pickNo}:${s.at}`, kind: "pass" as const, pickNo: s.pickNo, at: s.at }));
  return [...picks, ...passes].sort((a, b) => a.at - b.at || a.pickNo - b.pickNo);
}

/**
 * The announcements a new feed brings: the picks and passes the TV has not seen that are fresh, in the order they went
 * in, unless The Pick Is In is off. A pass never waits in suspense. Show Last Pick Again (`replay`, newer than the last
 * one the TV saw) shows that pick once more.
 */
export function newAnnouncements(data: DraftTvBoardData, seen: ReadonlySet<string>, localNow: number, lastReplayAt: number): Announce[] {
  const mode: RevealMode = settingsOf(data).reveal;
  if (mode === "off") return [];
  const fresh = announceEvents(data).filter((e) => !seen.has(e.key) && data.serverNow - e.at < ANNOUNCE_FRESH_MS);
  const out: Announce[] = fresh.map((e) => ({ key: e.key, kind: e.kind, pickNo: e.pickNo, startedAt: localNow, suspense: mode === "suspense" && e.kind === "pick" }));
  const replay = settingsOf(data).replay;
  if (replay && replay.at > lastReplayAt && data.serverNow - replay.at < ANNOUNCE_FRESH_MS) {
    const sel = data.selections.find((s) => s.pickNo === replay.pickNo && !s.keeper);
    const pass = (data.draft.skipped ?? []).find((s) => s.pickNo === replay.pickNo && s.reason === "pass");
    if (sel || pass) out.push({ key: `replay:${replay.at}`, kind: sel ? "pick" : "pass", pickNo: replay.pickNo, startedAt: localNow, suspense: mode === "suspense" && !!sel });
  }
  return out;
}

/** Queue the next announcement to start when the one before it ends. */
export function scheduleQueue(queue: Announce[]): Announce[] {
  let at = -Infinity;
  return queue.map((a) => {
    const start = Math.max(a.startedAt, at);
    at = start + (a.suspense ? SUSPENSE_MS : 0) + SHOW_MS;
    return { ...a, startedAt: start };
  });
}

export interface AnnounceView {
  kind: "pick" | "pass" | "sold";
  /** "Pick 6.06", or a sale price. */
  no: string;
  team: string;
  /** Suspense's line under the band: "Sent from Niko's phone" or "Entered by the commissioner". */
  source: string;
  first: string;
  last: string;
  tags: { text: string; tone: "navy" | "plain" | "slot" | "milb" }[];
  soft: Soft;
}

export function announceView(data: DraftTvBoardData, board: StageBoard, a: Announce): AnnounceView | null {
  const cell = board.byPick.get(a.pickNo);
  if (!cell) return null;
  const teams = stageTeams(data.teams);
  const t = teams.get(cell.ownerId) ?? NO_TEAM;
  if (a.kind === "pass") {
    return { kind: "pass", no: `Pick ${cell.label}`, team: t.name, source: "", first: "Passes, and is out for the rest of the draft", last: "Passed", tags: [{ text: "The commissioner can put them back in", tone: "plain" }], soft: t.soft };
  }
  const sel = cell.selection;
  if (!sel) return null;
  const { first, last } = splitPlayerName(sel.name);
  const tags: AnnounceView["tags"] = [];
  if (sel.phone) tags.push({ text: `Sent from ${t.manager ?? t.name}’s Phone`, tone: "navy" });
  const pos = [sel.positions.join("/"), sel.mlb].filter(Boolean).join(" · ");
  if (pos) tags.push({ text: pos, tone: "plain" });
  if (sel.slot) tags.push({ text: `To ${isMinorsSlot(sel.slot) ? "MiLB" : sel.slot}`, tone: isMinorsSlot(sel.slot) ? "milb" : "slot" });
  if (cell.traded) tags.push({ text: `Pick came from ${teams.get(cell.originalId)?.name ?? "another team"}`, tone: "plain" });
  return {
    kind: "pick", no: `Pick ${cell.label}`, team: t.name,
    source: sel.phone ? `Sent from ${t.manager ?? t.name}’s phone` : sel.by === "user" ? `Picked by ${t.manager ?? t.name}` : sel.by === "autopick" ? "Autopick" : "Entered by the commissioner",
    first, last, tags, soft: t.soft,
  };
}
