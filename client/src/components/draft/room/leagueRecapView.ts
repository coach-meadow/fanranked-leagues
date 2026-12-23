/**
 * The league draft room's recap on Draft Complete (draft room overhaul, Nov 1 2026, board "Desktop: Draft Complete +
 * Recap"), as plain data: the hero's meta line, headline and tiles, the share card, the League Grades rows and the Your
 * Draft rows. Pure; LeagueRecap.tsx draws it.
 *
 * Every number comes from its owner: the grades, each team's best pick and each pick's value from the server's draft
 * grades (server/hosted/fun/draftGrades.ts, GET /api/hosted/drafts/:id/grades), the projected finish and category ranks
 * from Frank through useRecapProjection (the mock recap's standings), the managers from the room's presence query.
 * A part whose source is missing is left out (null), never filled in.
 *
 * Value is the grades' own measure: how many picks after the board the grades read (the server names it, "staff
 * dynasty board") a player went, among the players drafted. It is not ADP, and the copy says so.
 */
import { draftTitle } from "@shared/hosted/draftTvBoard";
import { gradeArticle, gradesBasisNote, pickValueNote } from "@shared/hosted/draftGradeLines";
import { needsMeter } from "@shared/mockDraft/needs";
import { formatMetric, impactLabels, ordinal } from "@shared/mockDraft/pickImpact";
import { categoryHighlights } from "@shared/mockDraft/recap";
import { pickLabel } from "@shared/mockDraft/tiers";
import { positionsOf, type DraftState } from "@shared/mockDraft/types";
import type { RecapProjection } from "@/lib/mockDraft/useRecapProjection";
import { tickerCells } from "./bandState";
import { isKeptPick } from "./pickFeedView";

/** What the recap reads from GET /api/hosted/drafts/:id/grades (server/hosted/fun/draftGrades.ts DraftGrades). */
export interface RecapGradePick { pickNo: number; franchiseId: string; playerId: string; name: string; surplus: number }
export interface RecapGradeTeam { franchiseId: string; name: string; grade: string; best: RecapGradePick | null }
export interface RecapGrades { basis?: string | null; picks: RecapGradePick[]; teams: RecapGradeTeam[] }

/** One team and its manager, from the room's presence query (InTheRoomCard usePresence). */
export interface RecapManager { franchiseId: string; manager: string | null; claimed: boolean }

export interface LeagueRecapInput {
  /** The room's finished board. */
  state: DraftState;
  draft: { rounds: number; type: string; mode?: string | null; startedAt?: string | null; completedAt?: string | null; draftOrder: readonly string[] };
  league: { name: string; kind?: string | null; seasonYear?: number | null };
  /** The viewer's team; null for a spectator (an admin or a commissioner with no team). */
  myFranchiseId: string | null;
  /** Null while the grades load or when they failed. */
  grades: RecapGrades | null;
  managers: readonly RecapManager[];
  /** Null when Frank cannot project this league (its scoring, no lines) or while the lines load. */
  projection: RecapProjection | null;
}

export interface RecapTile { label: string; value: string; note: string }
export interface RecapPlayer { playerId: string; name: string; team: string | null }
export interface RecapGradeRow { franchiseId: string; team: string; mine: boolean; manager: string | null; grade: string; finish: string | null; best: (RecapPlayer & { pick: string }) | null }
export interface RecapMineRow extends RecapPlayer { pickNo: number; pick: string; pos: string; keeper: boolean; value: string | null; tone: "pos" | "neg" | null }

export interface LeagueRecapView {
  /** "23 Rounds · 276 Picks · 2h 14m"; a keeper league's adds "36 Kept, 300 Drafted" before the time. */
  meta: string;
  headline: string;
  /** The viewer's team name; null for a spectator. */
  team: string | null;
  gradeTile: RecapTile | null;
  finishTile: RecapTile | null;
  bestValue: { label: string; title: string; line: string } | null;
  /** "SB 1st, HR 2nd" and "SV 9th"; either can be empty, and the whole line is null with neither. */
  categories: { strong: string; watch: string } | null;
  /** `text` is the line Share Recap sends with the room link. */
  share: { league: string; grade: string | null; team: string; finish: string | null; picks: { pick: string; name: string }[]; text: string } | null;
  /** Null while the grades load or when they failed. */
  grades: { basisNote: string; rows: RecapGradeRow[]; managerCol: boolean; finishCol: boolean } | null;
  /** The viewer's picks; null for a spectator. */
  /** `valueNote` says what vs Board measures (null without the grades). */
  mine: { rows: RecapMineRow[]; note: string; valueCol: boolean; valueNote: string | null } | null;
}

// The grade's article and the grades' notes live in the shared owner (the app's recap prints them too).
export { gradeArticle };

/** How long a draft ran: "3d 4h", "2h 14m", "45m" (under a minute reads "1m"). Null without both times. */
export function draftLengthText(startedAt: string | null | undefined, completedAt: string | null | undefined): string | null {
  const from = startedAt ? Date.parse(startedAt) : NaN;
  const to = completedAt ? Date.parse(completedAt) : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  const mins = Math.max(1, Math.round((to - from) / 60_000));
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** A pick's value as the grades measure it: "+12", "-1", "0". */
const valueText = (surplus: number) => (surplus > 0 ? `+${surplus}` : String(surplus));
const toneOf = (surplus: number): "pos" | "neg" | null => (surplus > 0 ? "pos" : surplus < 0 ? "neg" : null);
const FIRST_PICKS_ON_CARD = 4;

export function leagueRecapView(input: LeagueRecapInput): LeagueRecapView {
  const { state, draft, league, myFranchiseId, grades, projection } = input;
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  const player = (playerId: string, fallback: string): RecapPlayer => {
    const p = byId.get(playerId);
    return { playerId, name: p?.name ?? fallback, team: p?.team ?? null };
  };
  const order = draft.draftOrder;
  const mySeat = myFranchiseId ? order.indexOf(myFranchiseId) : -1;
  const basis = grades?.basis || "staff dynasty board";
  const gradeTeams = grades?.teams ?? [];
  const myGradeAt = myFranchiseId ? gradeTeams.findIndex((t) => t.franchiseId === myFranchiseId) : -1;
  const myGrade = myGradeAt >= 0 ? gradeTeams[myGradeAt] : null;
  const team = mySeat < 0 ? null : myGrade?.name ?? state.config.teamNames?.[mySeat] ?? null;

  // The hero: rounds, picks and how long it ran; the headline names the grade once there is one.
  const length = draft.mode === "offline" ? null : draftLengthText(draft.startedAt, draft.completedAt);
  const picksMade = state.picks.filter((pk) => !pk.playerId.startsWith("pass:")).length;
  // A keeper league's board (Draft-End, Dec 7 2026): "36 Kept, 300 Drafted", the keepers seated before the draft apart from the picks made.
  const kept = state.picks.filter((pk) => isKeptPick(state, pk)).length;
  const drafted = state.picks.filter((pk) => !/^(pass|forfeit):/.test(pk.playerId) && !isKeptPick(state, pk)).length;
  const keptText = kept > 0 ? `${kept} Kept, ${drafted} Drafted` : null;
  const meta = [plural(draft.rounds, "Round"), plural(picksMade, "Pick"), keptText, length].filter(Boolean).join(" · ");
  const letter = myGrade?.grade || null;
  const headline = team && letter ? `That's a Wrap. ${team} Drafted ${gradeArticle(letter)} ${letter}` : "That's a Wrap.";

  const gradeTile = letter ? { label: "Draft Grade", value: letter, note: `${ordinal(myGradeAt + 1)} best of ${gradeTeams.length}` } : null;
  const mine = projection?.mine ?? null;
  const labels = impactLabels(mine?.metric ?? "roto");
  const finishTile = mine && team ? { label: labels.finishLong, value: ordinal(mine.finishBefore), note: `of ${mine.teams} · ${formatMetric(mine.pointsBefore, mine.metric)} ${labels.gain}` } : null;

  // Best Value: the team's best pick by the grades' measure, only when it beat the board. A traded pick says whose it was.
  const best = myGrade?.best && myGrade.best.surplus > 0 ? myGrade.best : null;
  const bestValue = best ? (() => {
    const from = tickerCells(state, best.pickNo, best.pickNo)[0]?.from ?? null;
    return {
      label: "Best Value",
      title: `${player(best.playerId, best.name).name} at ${pickLabel(state, best.pickNo)}`,
      line: `${plural(best.surplus, "pick")} after the ${basis} had him${from ? `, with the pick you got from ${from}` : ""}.`,
    };
  })() : null;

  const hl = mine && team && mine.cats.length ? categoryHighlights(mine.cats, mine.teams) : null;
  const catText = (cats: readonly { label: string; rankBefore: number }[]) => cats.map((c) => `${c.label} ${ordinal(c.rankBefore)}`).join(", ");
  const categories = hl && (hl.strong.length || hl.watch.length) ? { strong: catText(hl.strong), watch: catText(hl.watch) } : null;

  // The viewer's picks in draft order (passed picks left out), each with the grades' value for it.
  const surplusAt = new Map((grades?.picks ?? []).map((g) => [g.pickNo, g.surplus]));
  const myPicks = mySeat < 0 ? [] : state.picks.filter((pk) => pk.teamIndex === mySeat && !pk.playerId.startsWith("pass:")).sort((a, b) => a.overall - b.overall);
  const mineRows: RecapMineRow[] = myPicks.map((pk) => {
    const p = byId.get(pk.playerId);
    const surplus = surplusAt.get(pk.overall);
    return {
      ...player(pk.playerId, "Drafted player"), pickNo: pk.overall, pick: pickLabel(state, pk.overall),
      pos: p ? positionsOf(p).filter(Boolean).join("/") : "", keeper: state.keepers?.[pk.overall] === pk.playerId,
      value: surplus == null ? null : valueText(surplus), tone: surplus == null ? null : toneOf(surplus),
    };
  });
  const meter = mySeat < 0 ? null : needsMeter(state);
  const mineNote = meter && meter.startersTotal > 0 ? `${meter.startersFilled} of ${meter.startersTotal} Filled` : plural(mineRows.length, "Pick");

  const share = team ? {
    league: `${league.name} · ${draftTitle(draft.type, league.seasonYear ?? null, league.kind)}`,
    grade: letter,
    team,
    finish: mine ? `Projected ${ordinal(mine.finishBefore)} of ${mine.teams}` : null,
    picks: mineRows.slice(0, FIRST_PICKS_ON_CARD).map((r) => ({ pick: r.pick, name: r.name })),
    text: letter ? `${team} drafted ${gradeArticle(letter)} ${letter} in ${league.name}.` : `${team} finished drafting in ${league.name}.`,
  } : null;

  // League Grades: the server's order (best grade first), with each team's manager and projected finish when known.
  const managerOf = new Map(input.managers.map((m) => [m.franchiseId, m.claimed ? m.manager ?? "Manager" : "Open"]));
  const finishOf = new Map((projection?.standings ?? []).map((s) => [order[s.teamIndex], ordinal(s.finish)]));
  const gradesView = grades ? {
    basisNote: gradesBasisNote(basis),
    managerCol: managerOf.size > 0,
    finishCol: finishOf.size > 0,
    rows: gradeTeams.map((t) => ({
      franchiseId: t.franchiseId,
      team: t.name,
      mine: t.franchiseId === myFranchiseId,
      manager: managerOf.get(t.franchiseId) ?? null,
      grade: t.grade,
      finish: finishOf.get(t.franchiseId) ?? null,
      best: t.best ? { ...player(t.best.playerId, t.best.name), pick: pickLabel(state, t.best.pickNo) } : null,
    })),
  } : null;

  return {
    meta, headline, team, gradeTile, finishTile, bestValue, categories, share,
    grades: gradesView,
    mine: mySeat < 0 ? null : {
      rows: mineRows, note: mineNote, valueCol: !!grades,
      valueNote: grades ? pickValueNote(basis) : null,
    },
  };
}
