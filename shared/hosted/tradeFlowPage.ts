import { siteName } from "../../league-site/identity";
/**
 * The trade page's facts and checks, from the
 * trade page's payload (server/hosted/tradePage.ts) and the deal check (POST .../trades/preview): the viewer's side,
 * the facts row (Salary In, Salary Out, Cap Room, Active Roster), the checks under Your Move and whether they hold
 * Accept and Counter, and a player's line on the deal card (last season's stats, his roster spot).
 *
 * Facts, not verdicts: salary, cap room, roster counts and the rule blockers; never a value. The website's trade page
 * (client/src/pages/hosted/fun/TradePage.tsx) and the app's (server/mobile/appTradeFlowViews.ts) both read it, so the
 * two print the same facts. Pure: no React, no fetches. The state's words are ./tradeFlowView.ts.
 */
import { capTotalFor, hostedCapConfig } from "./contracts";
import { fmtMoney } from "./money";
import { fmtStat } from "./numberFormats";
import { capRoomText, salaryNote, salaryOf } from "./tradePageBlocks";
import { dropsToFit, tradeActions, tradeEntryBlock, type TradeDealAsset, type TradeDealSide, type TradeDollars, type TradeMessage, type TradeWindowView } from "./trades";
import { checksBlock, checksOf, clockAdjective, dealTeams, factsFromList, type TradeCheck, type TradeView } from "./tradeFlowView";
import { andList } from "../words";

/** The deal's sides, the viewer's first (the rule: you on the left, always). */
export function sidesOf(deal: TradeDollars, me: string | null): TradeDealSide[] {
  return [...deal.teams].sort((a, b) => Number(b.franchiseId === me) - Number(a.franchiseId === me));
}

/** Last season's line in the league's own categories: "2026: 102 R · 17 HR · 72 RBI · 9 SB · .261". */
export function statLine(a: TradeDealAsset, deal: Pick<TradeDollars, "hitCats" | "pitCats" | "seasons">): string | null {
  if (a.kind !== "player" || !a.stats) return null;
  const cats = a.pitcher ? deal.pitCats : deal.hitCats;
  const parts = cats.map((c) => { const v = a.stats?.[c]; if (v == null) return null; const t = fmtStat(c, v); return c === "AVG" ? t : `${t} ${c.replace(/_/g, "+")}`; }).filter(Boolean);
  return parts.length ? `${deal.seasons.earned}: ${parts.join(" · ")}` : null;
}

/** Where the player sits on his team's roster today. */
export const rosterSpot = (a: Pick<TradeDealAsset, "onIl" | "inMinors">): string => (a.onIl ? "IL" : a.inMinors ? "Minors" : "Active");

/** One tile of the facts row: its key, the big value, the line under it. */
export interface FactTileData { key: "roster" | "cap" | "in" | "out"; k: string; v: string; s: string | null; tone?: "warn" | "neg" }

/** A roster count from the deal check: the active count now and after, the limit, and the drops the deal needs. */
interface RosterRow { franchiseId: string; active: number; after: number; max: number; dropsNeeded?: number }

export interface TradePageFactsInput {
  /** The trade page's payload (GET .../trades/:tradeId/page). */
  page: any;
  /** The deal check's answer (POST .../trades/preview), while the trade is open; null before it reads or once closed. */
  preview: { rosters?: RosterRow[]; problems?: string[] } | null | undefined;
  /** The trade's state words for this viewer (tradeFlowView.ts tradeView). */
  view: TradeView | null;
  me: string | null;
  settings: unknown;
  seasonYear: number | null | undefined;
  /** The trade window as the trades list sends it. */
  window: TradeWindowView | null | undefined;
  /** Whether the commissioner's collusion signals print among the checks. The website shows them; the app does not. */
  signals?: boolean;
}

export interface TradePageFacts {
  /** The side the facts row and the checks read: the viewer's, else the deal's first. */
  mySide: TradeDealSide | null;
  /** That side is the viewer's own. */
  youWord: boolean;
  open: boolean;
  dropsNeeded: number;
  /** The checks under Your Move, for a team waiting on an answer. */
  checks: TradeCheck[];
  /** Why an accepted trade has not gone through, the flags raised and (the website's) signals. */
  extraChecks: TradeCheck[];
  /** The engine's blockers hold Accept and Counter. */
  engineBlocked: boolean;
  /** Accept is held: an engine blocker or a check that blocks. */
  blocked: boolean;
  /** The facts row: the phone's order and words, or the desktop's. */
  tiles: (phone: boolean) => FactTileData[];
  /** The Salary and Cap tab's cap row for a side, and the deal check's roster row for one. */
  capRowOf: (franchiseId: string) => { before: number[]; after: number[] } | null;
  rosterRowOf: (franchiseId: string) => RosterRow | null;
  capSeason: number | null;
  capUnit: string;
}

export function tradePageFacts(o: TradePageFactsInput): TradePageFacts {
  const data = o.page;
  const { view, me } = o;
  const t = data?.trade;
  const open = t?.status === "offered" || t?.status === "accepted";
  const deal: TradeDollars | null = data?.blocks?.deal?.teams?.length ? data.blocks.deal : null;
  const mySide: TradeDealSide | null = deal ? (deal.teams.find((s) => s.franchiseId === me) ?? sidesOf(deal, me)[0] ?? null) : null;
  const factTeam = mySide?.franchiseId ?? null;
  const youWord = factTeam === me;
  const capRowOf = (fid: string) => (data?.blocks?.cap?.on ? ((data.blocks.cap.teams ?? []) as any[]).find((r) => r.franchiseId === fid) ?? null : null);
  const capAny = (fid: string) => ((data?.blocks?.cap?.teams ?? []) as any[]).find((r) => r.franchiseId === fid) ?? null;
  const rosterRowOf = (fid: string) => ((o.preview?.rosters ?? []) as RosterRow[]).find((r) => r.franchiseId === fid) ?? null;
  const capRow = factTeam ? capRowOf(factTeam) : null;
  const capSeason: number | null = data?.blocks?.cap?.seasons?.[0] ?? null;
  const capUnit: string = data?.blocks?.cap?.unit ?? "$";
  const capCfg = capSeason != null ? hostedCapConfig(o.settings, o.seasonYear) : null;
  const capTotal = capCfg && capSeason != null && factTeam ? capTotalFor(capCfg, capSeason, factTeam) : null;
  const rosterRow = factTeam ? rosterRowOf(factTeam) : null;
  const dropsNeeded: number = typeof data?.dropsNeeded === "number" ? data.dropsNeeded : rosterRow ? (rosterRow.dropsNeeded ?? dropsToFit(rosterRow)) : 0;
  const window_ = o.window ?? null;
  const checks: TradeCheck[] = view && view.party && (view.state === "waitingOnYou" || view.state === "waitingOnThem")
    ? checksOf({
      cap: capRow && youWord ? { unit: capUnit, before: capRow.before[0], after: capRow.after[0] } : null,
      roster: rosterRow && youWord ? { after: rosterRow.after, max: rosterRow.max } : null,
      dropsNeeded: view.state === "waitingOnYou" ? dropsNeeded : 0,
      window: window_,
      entryBlock: view.state === "waitingOnYou" ? tradeEntryBlock({ settings: o.settings, franchiseId: me, window: window_ }) : null,
      problems: o.preview?.problems ?? [],
      blockers: data?.blockers ?? null,
    })
    : [];
  const extraChecks: TradeCheck[] = [
    ...(data?.blocked ? [{ tone: "block" as const, text: `Could not go through: ${data.blocked.reason}` }] : []),
    ...((data?.disputes ?? []) as any[]).map((d) => ({ tone: "warn" as const, text: `Flagged by ${d.by}: ${d.reason}` })),
    ...(o.signals ? ((data?.signals ?? []) as any[]).map((s) => ({ tone: "warn" as const, text: s.text })) : []),
  ];
  const engineBlocked = ((data?.blockers ?? []) as unknown[]).length > 0;
  const blocked = engineBlocked || checksBlock(checks);

  const tiles = (phone: boolean): FactTileData[] => {
    // Someone outside the deal reads both teams' facts on Salary and Cap; the row is the viewer's own (board D-States).
    if (!mySide || !youWord) return [];
    const salIn = salaryOf(mySide.gets), salOut = salaryOf(mySide.sends);
    const rosterTile: FactTileData | null = rosterRow && open ? (phone
      ? { key: "roster", k: "Active Roster", v: `${rosterRow.after} of ${rosterRow.max}`, s: dropsNeeded > 0 ? `You drop ${dropsNeeded} on Accept` : "No drop needed", tone: dropsNeeded > 0 ? "warn" : undefined }
      : { key: "roster", k: "Active Roster", v: `${rosterRow.active} → ${rosterRow.after}`, s: dropsNeeded > 0 ? `Drop ${dropsNeeded} on Accept` : "No drop needed", tone: dropsNeeded > 0 ? "warn" : undefined }) : null;
    const capTile: FactTileData | null = capRow && capSeason != null ? { key: "cap", k: `${capSeason} Cap Room`, v: `${capRoomText(capRow.before[0], capUnit)} → ${capRoomText(capRow.after[0], capUnit)}`, s: !phone && capTotal != null ? `Cap is ${capUnit}${capTotal}` : null, tone: capRow.after[0] < 0 && capRow.after[0] < capRow.before[0] ? "neg" : undefined } : null;
    const money = salIn != null || salOut != null;
    const inTile: FactTileData | null = money ? { key: "in", k: phone ? "Salary In" : "Salary You Take On", v: fmtMoney(salIn ?? 0), s: salaryNote(mySide.gets) } : null;
    const outTile: FactTileData | null = money ? { key: "out", k: phone ? "Salary Out" : "Salary You Send", v: fmtMoney(salOut ?? 0), s: salaryNote(mySide.sends) } : null;
    return (phone ? [rosterTile, capTile, inTile, outTile] : [inTile, outTile, capTile, rosterTile]).filter((x): x is FactTileData => !!x);
  };

  return { mySide, youWord, open, dropsNeeded, checks, extraChecks, engineBlocked, blocked, tiles, capRowOf: capAny, rosterRowOf, capSeason, capUnit };
}

// ── The Counter sheet's words (board D-Sheets) ─────────────────────────────

/** A drop the offer carried: the team that drops and the player. */
export interface OfferDrop { franchiseId: string; teamName: string; playerName: string }

/** The warning's words: "Their offer had Harbor Hawks dropping Geraldo Perdomo to fit." */
export function dropWarning(drops: readonly OfferDrop[]): string | null {
  if (!drops.length) return null;
  const byTeam = new Map<string, string[]>();
  for (const d of drops) byTeam.set(d.teamName, [...(byTeam.get(d.teamName) ?? []), d.playerName]);
  const parts = Array.from(byTeam.entries()).map(([team, names]) => `${team} dropping ${andList(names)}`);
  return `Their offer had ${parts.join(" and ")} to fit.`;
}

/** The sheet's lead: the builder opens on their offer, and theirs closes when the counter goes. */
export const counterSheetLead = (offerHours: number | null): string =>
  `The builder opens with their offer filled in. Change anything. When you send it, their offer closes and they get yours${offerHours ? ` with a fresh ${clockAdjective(offerHours)} clock` : ""}.`;

/** The sheet's other words: the question under the drop warning, its two answers and the line about where the page goes. */
export const COUNTER_SHEET = {
  keepAsk: "Keep it in your counter?",
  keep: "Keep the Drop",
  takeOut: "Take It Out",
  after: "After you send, this page moves to your counter, so you never land on the closed offer.",
} as const;

// ── The thread and the page's other moves ──────────────────────────────────

/** Who a thread line is from: "The commissioner", "FanRanked" or the team's name. */
export function threadAuthor(m: TradeMessage, name: (franchiseId: string) => string): string {
  // The engine marks a commissioner's message (TradeMessage.byCommissioner), whichever team id it carries.
  return m.by === "commissioner" || (m as { byCommissioner?: boolean }).byCommissioner ? "The commissioner" : m.by === "system" ? `${siteName()}` : name(m.by);
}

/** The event a thread line marks ("You sent the offer"), or null for a plain message. */
export function threadEvent(m: TradeMessage, me: string | null, name: (franchiseId: string) => string): string | null {
  const who = m.by === me ? "You" : threadAuthor(m, name);
  return m.kind === "offer" ? `${who} sent the offer` : m.kind === "counter" ? `${who} sent a counter` : m.kind === "decline" ? `${who} declined` : m.kind === "withdraw" ? `${who} withdrew the offer` : m.kind === "edit" ? `${who} edited the offer` : m.by === "system" ? m.text : null;
}

/** States after which a team in the deal may start over with the same pieces. */
const ENDED_STATES = new Set(["declined", "vetoed", "closed", "expired", "withdrawn", "taken"]);

/** The page's moves beside the answer: See the Counter, the Trade Report, Share, Make a New Offer. */
export function pageMoves(view: Pick<TradeView, "state" | "party">, counter: { id: string | null; mine: boolean }): { seeCounter: string | null; report: boolean; share: boolean; newOffer: boolean } {
  return {
    seeCounter: view.state === "countered" && counter.id ? (counter.mine ? "See Your Counter ›" : "See Their Counter ›") : null,
    report: view.state === "done",
    share: view.state === "done",
    newOffer: ENDED_STATES.has(view.state) && view.party,
  };
}

/** A move a trade's row offers. `accept`, `counter`, `decline` and `withdraw` start on the trade page; `vote` and `review` open it. */
export type RowMoveKey = "decline" | "counter" | "withdraw" | "accept" | "vote" | "review";
export interface RowMove { key: RowMoveKey; label: string; primary: boolean }

/**
 * What the viewer can do from a row of the trades list (GET .../trades), the answer last: the engine's own rules
 * (tradeActions) and the list's flags. Every one of them runs on the trade page, with its checks and its confirmation.
 */
export function rowMoves(t: any, me: string | null): RowMove[] {
  const f = factsFromList(t);
  const can = tradeActions(
    { status: f.status, proposerFranchiseId: f.proposerFranchiseId, acceptances: f.acceptances, payload: t?.payload },
    { mine: me, teams: dealTeams(f), expired: f.expired, underReview: false, reviewMode: null },
  );
  const all: [boolean, RowMove][] = [
    [can.decline, { key: "decline", label: "Decline", primary: false }],
    [can.counter, { key: "counter", label: "Counter", primary: false }],
    [!!t?.canWithdraw, { key: "withdraw", label: "Withdraw", primary: false }],
    [!!t?.canVote, { key: "vote", label: "Vote", primary: false }],
    [!!t?.canResolve || !!t?.canVeto, { key: "review", label: "Review", primary: false }],
    [can.accept, { key: "accept", label: "Accept", primary: true }],
  ];
  return all.filter(([on]) => on).map(([, m]) => m);
}

/** A deal's sides with the team the offer is from first, as the League tab's Trade Offers reads left to right. */
export function sidesFrom<T extends { franchiseId: string }>(sides: readonly T[], from: string | null): T[] {
  return [...sides].sort((a, b) => Number(b.franchiseId === from) - Number(a.franchiseId === from));
}

// ── the deal card's and the market card's words, for the website and the app alike ──

/** The quiet link under the deal: where values live. */
export const CALCULATOR_LABEL = "Open This Deal in the Trade Calculator ›";

/** A side's title: "You Get" on yours (the phone and the sheets), "<Team> Get" otherwise. */
export const sideTitle = (franchiseId: string, me: string | null, teamName: string, youOnMine = true): string =>
  youOnMine && franchiseId === me ? "You Get" : `${teamName} Get`;

/** A side's salary total, as the phone band prints it. */
export const sideSalaryLine = (total: number): string => `${fmtMoney(total)} Salary`;

/** "You drop Joe Smith to fit." or "Mud Hens drops ...", under a side that names drops. */
export const dropLine = (franchiseId: string, me: string | null, teamName: string, labels: string[]): string | null =>
  labels.length ? `${franchiseId === me ? "You drop" : `${teamName} drops`} ${labels.join(", ")} to fit.` : null;

/** The phone page's title bar. */
export const barTitle = (view: Pick<TradeView, "state" | "mine"> | null | undefined): string =>
  view?.state === "waitingOnYou" ? "Trade Offer" : view?.mine && view.state === "waitingOnThem" ? "Your Offer" : "Trade";

/** The market card's two column heads: yours when you are in the deal, else the named side's. */
export const marketColumnTitles = (party: boolean, sideName: string): { gets: string; sends: string } =>
  party ? { gets: "You Get", sends: "You Send" } : { gets: `${sideName} Gets`, sends: `${sideName} Sends` };
