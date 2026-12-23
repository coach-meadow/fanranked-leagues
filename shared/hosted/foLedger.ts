/**
 * The Front Office for Keeper, Salary Cap and Dynasty leagues on phones, direction B "My Ledger". One team's books first (the team switcher, its money by season), then its players
 * grouped with the stage's action on the rows, and a League view with every team on one line. These kinds carry no
 * contract years, so no year boxes. Pure: the stage the league is in, the strip, the groups, the League board's columns
 * and cells, the Seasons table, the tabs, the Keep button and the pools. The hosted phone screen
 * (client/src/pages/hosted/phone/screens/dynasty/FoLedgerScreen.tsx) only lays these out; every figure comes from today's
 * reads (GET L/front-office/keepers, L/front-office/dynasty, L/fun/available).
 *
 * A Salary Cap league is a keeper league whose keepers cost a salary (the keeper read's shape.cost "salary"); a Keeper
 * league keeps for free or for a draft round. The board, cells and sort types are part 1's (dynastyLedger.ts), so the
 * League view is the same LedgerKit LeagueBoard.
 */
import { draftLive, type Board, type BoardCell, type BoardCol, type BoardRow, type LedgerDraft } from "./dynastyLedger";
import { plural } from "../words";
import type { KfoBook, KfoCost, KfoTeam } from "./foKeeperTypes";
import type { DfoTeam } from "./foDynastyTypes";
import { fmtMoney, fmtValue } from "./money";
import { ordinal } from "./ordinal";

// ── The stage ────────────────────────────────────────────────────────────────

/**Before its first draft, the draft live (it lives in
 *  the Draft Room), the season, the offseason while keepers are open (the Keeper Deadline), and after they lock until the
 *  draft (Keepers Locked).
 */
export type KeeperStage = "pre" | "draft" | "in" | "kd" | "next";
/** A Dynasty league's stages: before the startup draft, a draft live, the season, the offseason. */
export type AssetsStage = "pre" | "draft" | "in" | "off";

/**
 * Which stage a keeper league is in. A draft live wins (the Draft Room holds it); a league whose rosters are still empty
 * is before its first draft (an imported league has rosters, so it never reads as Pre-Draft); then the season; in the
 * offseason, keepers open (the read's deadline.open, not yet cut) is the Keeper Deadline, else Keepers Locked.
 */
export function keeperStageOf(o: { drafts: readonly LedgerDraft[]; rostered: boolean; offseason: boolean; open: boolean; locked: boolean }): KeeperStage {
  if (o.drafts.some(draftLive)) return "draft";
  if (!o.rostered) return "pre";
  if (!o.offseason) return "in";
  return o.open && !o.locked ? "kd" : "next";
}

/** Which stage a dynasty league is in: a draft live, then empty rosters (before the startup draft), then the season. */
export function assetsStageOf(o: { drafts: readonly LedgerDraft[]; rostered: boolean; offseason: boolean }): AssetsStage {
  if (o.drafts.some(draftLive)) return "draft";
  if (!o.rostered) return "pre";
  return o.offseason ? "off" : "in";
}

/** My Team | League shows in season and in every offseason stage, never before the draft or while it is live. */
export const foHasLeague = (s: KeeperStage | AssetsStage): boolean => s !== "pre" && s !== "draft";

// ── The strip: money by season under the team ───────────────────────────────

/** One cell of the strip: the head over it (a season, or a word), the figure, the line under it. */
export interface FoStripCell { head: string; value: string; label: string; on: boolean }

/** How a keeper league prices its keepers on the page. `salary`: a Salary Cap league (keepers cost a salary). */
export interface KeeperMoney { cost: KfoCost; values: boolean; unit: string }
export const isSalary = (m: Pick<KeeperMoney, "cost">): boolean => m.cost === "salary";

/**
 * A keeper team's strip, four seasons: auction (or cap) room with the count kept (Salary Cap), the Frank $ of its
 * keepers (Keeper), or only the count where Frank has no dollars. While the auction is live a Salary Cap team shows what
 * its keepers cost. Before the first draft: the budget or the first pick, then how many it may keep from next year.
 */
export function keeperStrip(books: readonly KfoBook[], m: KeeperMoney, o: { stage: KeeperStage; season: number; slot: number | null; count: number }): FoStripCell[] {
  if (o.stage === "pre") {
    const b0 = books[0];
    const first = isSalary(m)
      ? { head: String(o.season), value: fmtMoney(b0?.room ?? null, m.unit), label: "Budget", on: true }
      : { head: String(o.season), value: o.slot != null ? ordinal(o.slot) : "Not Set", label: o.slot != null ? "First Pick" : "Draft Order", on: true };
    return [first, { head: "Keepers", value: `Up to ${o.count}`, label: `From ${o.season + 1}`, on: false }];
  }
  return books.slice(0, 4).map((b, i) => {
    const on = i === 0;
    if (isSalary(m)) {
      return o.stage === "draft"
        ? { head: String(b.season), value: fmtMoney(b.cost, m.unit), label: `${b.n} Kept · Salary`, on }
        : { head: String(b.season), value: fmtMoney(b.room, m.unit), label: `${b.n} Kept · Room`, on };
    }
    return m.values
      ? { head: String(b.season), value: fmtValue(b.value, m.unit), label: "Frank $ Kept", on }
      : { head: String(b.season), value: String(b.n), label: "Kept", on };
  });
}

/** A dynasty team's strip: Frank $ on the roster each season with its place. Before or during the startup draft (no
 *  rosters yet): how many teams joined, then the draft order or the seasons valued. */
export function assetsStrip(t: Pick<DfoTeam, "seasons"> | null, o: { stage: AssetsStage; teams: number; seasons: number; unit: string; rostered: boolean }): FoStripCell[] {
  if (!o.rostered || !t) {
    return [
      { head: "Teams", value: String(o.teams), label: "Joined", on: true },
      o.stage === "draft" ? { head: "Seasons", value: String(o.seasons), label: "Valued", on: false } : { head: "Order", value: "Not Set", label: "Yet", on: false },
    ];
  }
  return t.seasons.slice(0, 4).map((s, i) => ({ head: String(s.season), value: fmtValue(s.value, o.unit), label: s.rank.value != null ? `${ordinal(s.rank.value)} in League` : "Frank $", on: i === 0 }));
}

// ── Players grouped ─────────────────────────────────────────────────────────

export interface FoGroup<R> { key: string; title: string; sub: string; rows: R[] }

/**
 * A keeper team's players, in the read's own order (the most surplus first, the most Frank $ where keeping is free):
 * the keepers, then the players thrown back. The keepers' head follows the stage and the read's set: Suggested Keepers
 * where the team has not declared, Keeping once it has or while it picks, Kept once they lock or the draft is live.
 * `keptNow` is the count kept as the rows stand (the Keep buttons move it at the deadline).
 */
export function keeperGroups<R extends { on: boolean }>(rows: readonly R[], o: { stage: KeeperStage; set: "declared" | "suggested" | "locked"; count: number; keptNow?: number }): FoGroup<R>[] {
  const on = rows.filter((r) => r.on);
  const off = rows.filter((r) => !r.on);
  if (o.stage === "pre") return [];
  if (o.stage === "next" || o.stage === "draft") {
    return on.length ? [{ key: "kept", title: "Kept", sub: o.stage === "draft" ? plural(on.length, "Player") : `${on.length} of ${o.count}`, rows: on }] : [];
  }
  const title = o.stage === "kd" ? "Keeping" : o.set === "suggested" ? "Suggested Keepers" : o.set === "locked" ? "Kept" : "Keeping";
  return [
    { key: "on", title, sub: `${o.keptNow ?? on.length} of ${o.count}`, rows: on },
    { key: "off", title: "Thrown Back", sub: plural(off.length, "Player"), rows: off },
  ].filter((g) => g.rows.length > 0);
}

/** The age groups a dynasty roster reads in (the read's own: 25 and under, 26 to 29, 30 and over). */
const AGE_GROUPS: readonly [key: string, title: string][] = [["u25", "25 and Under"], ["mid", "26 to 29"], ["old", "30 and Over"], ["none", "Age Not Known"]];

/** A dynasty team's players by age group, the most seven-year Frank $ first; each head "15 Players · $469.4". */
export function assetGroups<P extends { group: string | null; total: number | null }>(players: readonly P[], unit = "$"): FoGroup<P>[] {
  return AGE_GROUPS.map(([key, title]) => {
    const rows = players.filter((p) => (p.group ?? "none") === key).slice().sort((a, b) => (b.total ?? -1e9) - (a.total ?? -1e9));
    const sum = rows.reduce((s, p) => s + (p.total ?? 0), 0);
    return { key, title, sub: `${plural(rows.length, "Player")} · ${fmtValue(sum, unit)}`, rows };
  }).filter((g) => g.rows.length > 0);
}

/** A dynasty team's top players: the most seven-year Frank $ first (another team's ledger, its League row, the sheet). */
export function topAssets<P extends { franchiseId: string; total: number | null }>(players: readonly P[], franchiseId: string, n: number): P[] {
  return players.filter((p) => p.franchiseId === franchiseId).sort((a, b) => (b.total ?? -1e9) - (a.total ?? -1e9)).slice(0, n);
}

/** A keeper row's line under the name: what he earned in the season just played. */
export const earnedLine = (earned: number | null | undefined, season: number, unit = "$"): string =>
  (earned != null ? `Earned ${fmtValue(earned, unit)} in ${season}` : `No ${season} line yet`);

// ── The Keep button ─────────────────────────────────────────────────────────

/** The Keep button on a row at the deadline: Kept (filled, a tap throws him back), Keep, Full once `keeping` (the players
 *  ticked) reaches the league's count, Can't Keep where the rules bar him. */
export function keepAction(o: { kept: boolean; cannot: string | null; keeping: number; count: number }): { label: string; kind: "done" | "out" | "off" } {
  if (o.cannot) return { label: "Can't Keep", kind: "off" };
  if (o.kept) return { label: "Kept", kind: "done" };
  return o.keeping >= o.count ? { label: "Full", kind: "off" } : { label: "Keep", kind: "out" };
}

// ── Seasons ──────────────────────────────────────────────────────────────────

/** A keeper team's Seasons tab: Kept with Salary and Room (Salary Cap), or Kept with Frank $ kept and thrown back. */
export function keeperSeasons(books: readonly KfoBook[], m: KeeperMoney): { head: string[]; rows: string[][] } {
  if (isSalary(m)) return { head: ["Season", "Kept", "Salary", "Room"], rows: books.map((b) => [String(b.season), String(b.n), fmtMoney(b.cost, m.unit), fmtMoney(b.room, m.unit)]) };
  if (m.values) return { head: ["Season", "Kept", "Frank $", "Thrown Back"], rows: books.map((b) => [String(b.season), String(b.n), fmtValue(b.value, m.unit), fmtValue(b.thrownBack, m.unit)]) };
  return { head: ["Season", "Kept"], rows: books.map((b) => [String(b.season), String(b.n)]) };
}

/** A dynasty team's Seasons tab: Frank $ on the roster for each of the seasons valued. */
export function assetSeasons(t: Pick<DfoTeam, "seasons">, unit = "$"): { head: string[]; rows: string[][] } {
  return { head: ["Season", "Frank $"], rows: t.seasons.map((s) => [String(s.season), fmtValue(s.value, unit)]) };
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

/** The tabs under the stage line: Keepers (Assets) and Seasons, then Pool when the stage has one. Another team's ledger
 *  has Players and Seasons. */
export function foViews(o: { kind: "keeper" | "dynasty"; other: boolean; pool: boolean }): { id: string; label: string }[] {
  if (o.other) return [{ id: "players", label: "Players" }, { id: "seasons", label: "Seasons" }];
  return [{ id: "players", label: o.kind === "dynasty" ? "Assets" : "Keepers" }, { id: "seasons", label: "Seasons" }, ...(o.pool ? [{ id: "pool", label: "Pool" }] : [])];
}

/** The stages that list a pool to watch: after keepers lock (the players thrown back) and before the first draft (the
 *  best players); a dynasty league's offseason (the best prospects on no roster). */
export const keeperHasPool = (s: KeeperStage): boolean => s === "next" || s === "pre";
export const assetsHasPool = (s: AssetsStage): boolean => s === "off" || s === "pre";

// ── The League view ──────────────────────────────────────────────────────────

const W = 58;

/**
 * A keeper league's board: the Declared column first at the deadline, then four seasons of auction (or cap) room for a
 * Salary Cap league or of Frank $ kept for a Keeper league, then Kept. Without Frank's dollars a Keeper league shows only
 * the counts.
 */
export function keeperBoard(o: { teams: readonly KfoTeam[]; m: KeeperMoney; declared: boolean; auction: boolean }): Board {
  const { m } = o;
  const seasons = (o.teams[0]?.books ?? []).slice(0, 4).map((b) => b.season);
  const money = isSalary(m) || m.values;
  const cols: BoardCol[] = [
    ...(o.declared ? [{ key: "dec", label: "Declared", width: 68 }] : []),
    ...(money ? seasons.map((s, i) => ({ key: `s${i}`, label: String(s), width: W })) : []),
    { key: "kept", label: "Kept", width: 50 },
  ];
  const rows: BoardRow[] = o.teams.map((t) => {
    const cells: Record<string, BoardCell> = {};
    if (o.declared) cells.dec = t.status === "declared" ? { text: "Yes", sort: 1, word: true } : { text: "Not Yet", sort: 0, word: true, tone: "dn" };
    if (money) seasons.forEach((_, i) => {
      const b = t.books[i];
      const v = !b ? null : isSalary(m) ? b.room : b.value;
      cells[`s${i}`] = { text: v == null ? "-" : isSalary(m) ? fmtMoney(v, m.unit) : fmtValue(v, m.unit), sort: v };
    });
    const n = t.books[0]?.n ?? 0;
    cells.kept = { text: String(n), sort: n };
    return { id: t.franchiseId, name: t.name, me: t.mine, cells };
  });
  const roomWord = o.auction ? "Auction Room" : "Cap Room";
  const what = isSalary(m) ? `${roomWord} by Season` : m.values ? "Frank $ Kept by Season" : "Keepers";
  const info = isSalary(m)
    ? `Each team's ${roomWord.toLowerCase()} for each season: ${o.auction ? "the budget" : "the cap"} less what its keepers cost that season. Kept is how many it keeps.`
    : m.values ? "The Frank $ of each team's keepers for each season. Kept is how many it keeps." : "How many each team keeps.";
  return { what, info: o.declared ? `${info} Declared is whether it has saved its keepers.` : info, cols, rows };
}

/** A dynasty league's board: Frank $ on each roster for four seasons, the seven-year total, and the Minors count. */
export function assetsBoard(o: { teams: readonly DfoTeam[]; seasons: readonly number[]; minors: boolean; unit: string }): Board {
  const n = o.seasons.length;
  const cols: BoardCol[] = [
    ...o.seasons.slice(0, 4).map((s, i) => ({ key: `s${i}`, label: String(s), width: 64 })),
    { key: "tot", label: plural(n, "Year"), width: 70 },
    ...(o.minors ? [{ key: "min", label: "Minors", width: 58 }] : []),
  ];
  const rows: BoardRow[] = o.teams.map((t) => {
    const cells: Record<string, BoardCell> = {};
    o.seasons.slice(0, 4).forEach((_, i) => { const v = t.seasons[i]?.value ?? null; cells[`s${i}`] = { text: fmtValue(v, o.unit), sort: v }; });
    cells.tot = { text: fmtValue(t.total.value, o.unit), sort: t.total.value };
    if (o.minors) cells.min = { text: String(t.minors), sort: t.minors };
    return { id: t.franchiseId, name: t.name, me: t.mine, cells };
  });
  const last = o.seasons[n - 1];
  return {
    what: "Frank $ by Season",
    info: `The Frank $ of every player on each team's roster${o.minors ? ", Minors included," : ""} for each season. ${plural(n, "Year")} adds ${o.seasons[0]} to ${last}${o.minors ? "; Minors is how many prospects it holds" : ""}.`,
    cols, rows,
  };
}

/** The keepers a team's row opens to: its declared keepers, or the read's Suggested Keepers where it has not declared or
 *  its declarations are hidden until the deadline. */
export const keepersWhat = (set: "declared" | "suggested" | "locked", n: number): string => (n === 0 ? "No Keepers Yet" : set === "suggested" ? "Suggested Keepers" : "Keepers");

// ── Pools ────────────────────────────────────────────────────────────────────

/** A player as GET /fun/available lists him (the fields a pool row reads). */
export interface PoolPlayer { id: string; name: string; consensusRank?: number | null; dollars?: number | null }

/** Several lists as one, each player where he is first seen. */
const onePerPlayer = <P extends PoolPlayer>(lists: readonly (readonly P[] | null | undefined)[]): P[] => {
  const seen = new Set<string>();
  return lists.flatMap((l) => l ?? []).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
};

/** The best prospects on no roster: hitters and pitchers together, the best consensus rank first (a player with none
 *  last), one row each. */
export function prospectPool<P extends PoolPlayer>(lists: readonly (readonly P[] | null | undefined)[], n: number): P[] {
  return onePerPlayer(lists).sort((a, b) => (a.consensusRank ?? 1e9) - (b.consensusRank ?? 1e9) || a.name.localeCompare(b.name)).slice(0, n);
}

/** The best players before a first draft: hitters and pitchers together, the most Frank $ first. */
export function valuePool<P extends PoolPlayer>(lists: readonly (readonly P[] | null | undefined)[], n: number): P[] {
  return onePerPlayer(lists).sort((a, b) => (b.dollars ?? -1e9) - (a.dollars ?? -1e9) || a.name.localeCompare(b.name)).slice(0, n);
}

/** The pool reads (GET /fun/available, today's Players board params): free agents on one side, sorted, one page. */
export function poolUrl(leagueId: string, o: { slot: "H" | "P"; minors: boolean; size: number }): string {
  const sp = new URLSearchParams();
  sp.set("slot", o.slot); sp.set("show", "avail"); sp.set("scope", "fa"); sp.set("pool", o.minors ? "minors" : "mlb");
  sp.set("sort", o.minors ? "consensus" : "dollars"); sp.set("dir", o.minors ? "asc" : "desc");
  sp.set("page", "1"); sp.set("pageSize", String(o.size));
  return `/api/hosted/leagues/${leagueId}/fun/available?${sp.toString()}`;
}
