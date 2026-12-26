/**
 * What a trade's state reads as on every trade flow screen: the trade page, the
 * Trade Market list (desktop table and phone cards) and the sheets. One state per trade, one chip color and word per
 * state, the four-step tracker (Offered, the answer, the league's review, Goes Through), the header and meta lines,
 * the Your Move note and the checks. Words only: what a viewer may do stays the server's (`can`), and every number
 * comes from the payloads (the trade page, the trades list, the deal check at POST .../trades/preview).
 *
 * `stateOf` is the one place a payload becomes a page state, from the engine's `flowStatus`; `checksOf` takes the
 * payload's `blockers` and `commentOpen` reads `can.comment` (the engine's mayCommentOnTrade).
 * Pure: no React, no fetches. The website's trade screens and the app's (server/mobile) both read it, so each
 * phrase has one home.
 */
import { resolveReviewPolicy, TRADE_GOES_THROUGH_AT, tradeUnderReview, type ReviewMode } from "./transactions";
export { acceptBarNote, acceptNextSteps, acceptNote } from "./transactions";
import { ET_ZONE, etDate, spanText } from "./etTime";
export { spanText };
import { amountAssetText, dropsToFit, tradeFlowStatus, tradeWindowMessage, type TradeFlowStatus, type TradeMessage, type TradeWindowView } from "./trades";
import { capRoomText } from "./tradePageBlocks";
import { andList, capFirst } from "../words";

export type TradeState =
  | "waitingOnYou" | "waitingOnThem" | "offeredOthers" | "countered"
  | "vote" | "review" | "tonight" | "held" | "done"
  | "declined" | "withdrawn" | "expired" | "closed" | "taken" | "vetoed" | "reversed";
export type ChipTone = "you" | "open" | "counter" | "review" | "done" | "closed" | "veto";
export type StepMark = "done" | "now" | "todo";
export interface TradeStep { label: string; sub: string; mark: StepMark }
/** A run of the meta line: plain or bold. */
export interface MetaRun { t: string; b?: boolean }

/** A trade as the trade page and the trades list both send it, flattened to what the words read. */
export interface TradeFacts {
  id: string;
  status: string;
  proposerFranchiseId: string;
  /** The commissioner made the offer (the engine's `madeByCommissioner`; the payload's older `byCommissioner`). */
  byCommissioner: boolean;
  /** The team the offer is from, when the engine names it (`proposedBy`); a commissioner's offer for two teams names one. */
  proposedBy?: string | null;
  acceptances: string[];
  expiresAt: string | null;
  executedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  expired: boolean;
  effectiveOn: string | null;
  heldFor: string | null;
  assets: { kind: string; from: string; to: string; playerId?: string; pickId?: string; amount?: number }[];
  review: { mode: string; windowEndsAt?: string | null; votes?: Record<string, string>; vetoesNeeded?: number | null; myVote?: string | null; reason?: string | null } | null;
  thread: TradeMessage[];
  /** The trade page's timeline (who accepted when, the veto's reason); the list has none. */
  timeline?: { at: string; text: string }[];
  /** The counter that closed this offer, when known. */
  counteredBy?: string | null;
  /** The engine's own read of the state (trade-respec/engine's `flowStatus`), when the payload carries it. */
  flowStatus?: string | null;
}

/** The trade page's payload (GET .../trades/:id/page) as TradeFacts. */
export function factsFromPage(p: any): TradeFacts {
  const t = p?.trade ?? {};
  return {
    id: String(t.id ?? ""), status: String(t.status ?? ""),
    proposerFranchiseId: String(t.proposerFranchiseId ?? ""), byCommissioner: !!(t.madeByCommissioner ?? t.byCommissioner), proposedBy: t.proposedBy?.franchiseId ?? null, acceptances: t.acceptances ?? [],
    expiresAt: t.expiresAt ?? null, executedAt: t.executedAt ?? null, createdAt: t.createdAt ?? null, updatedAt: t.updatedAt ?? null,
    expired: !!t.expired, effectiveOn: t.effectiveOn ?? null, heldFor: t.heldFor ?? null, assets: t.assets ?? [],
    review: p?.review ?? null, thread: p?.thread ?? [], timeline: p?.timeline ?? [], counteredBy: t.counteredBy ?? null, flowStatus: t.flowStatus ?? null,
  };
}

/** A row of the trades list (GET .../trades) as TradeFacts. */
export function factsFromList(t: any): TradeFacts {
  return {
    id: String(t?.id ?? ""), status: String(t?.status ?? ""), proposerFranchiseId: String(t?.proposerFranchiseId ?? ""),
    byCommissioner: !!(t?.madeByCommissioner ?? t?.payload?.byCommissioner), proposedBy: typeof t?.proposedBy === "string" ? t.proposedBy : t?.proposedBy?.franchiseId ?? null, acceptances: t?.acceptances ?? [],
    expiresAt: t?.expiresAt ?? null, executedAt: t?.executedAt ?? null, createdAt: t?.createdAt ?? null, updatedAt: t?.updatedAt ?? null,
    expired: !!t?.expired, effectiveOn: t?.effectiveOn ?? null, heldFor: t?.heldFor ?? null, assets: t?.payload?.assets ?? [],
    review: t?.review ?? null, thread: t?.payload?.thread ?? [], counteredBy: t?.payload?.counteredBy ?? null, flowStatus: t?.flowStatus ?? null,
  };
}

/** The teams in a deal (a drop names its own team on both sides and adds none). */
export const dealTeams = (f: Pick<TradeFacts, "assets">): string[] => Array.from(new Set(f.assets.filter((a) => a.kind !== "drop").flatMap((a) => [a.from, a.to])));

/** The engine's flow status (`tradeFlowStatus`) as this page's state. */
const FLOW: Record<TradeFlowStatus, TradeState> = {
  waitingOnThem: "waitingOnThem",
  waitingOnYou: "waitingOnYou", leagueVote: "vote", commissionerReview: "review", goesThroughTonight: "tonight", heldForWeek: "held",
  done: "done", countered: "countered", declined: "declined", withdrawn: "withdrawn", vetoed: "vetoed", reversed: "reversed", closedPlayerMoved: "closed", expired: "expired",
};

/**
 * A trade's state for the viewer `me`: the engine's `flowStatus` (tradeFlowStatus in shared/hosted/trades.ts, sent on
 * the trade page and on every list row). A payload without one goes through the same owner here, never a copy of it.
 * The page adds only who is looking (an outsider's open offer) and its own words for "another team accepted first".
 */
export function stateOf(f: TradeFacts, me: string | null): TradeState {
  const teams = dealTeams(f);
  const party = !!me && teams.includes(me);
  const flow = (f.flowStatus as TradeFlowStatus | null | undefined) ?? tradeFlowStatus(
    { status: f.status, acceptances: f.acceptances, payload: { effectiveOn: f.effectiveOn, heldFor: f.heldFor } },
    { mine: me, teams, expired: f.expired, underReview: tradeUnderReview(f.status, f.review as never, { effectiveOn: f.effectiveOn }), reviewMode: f.review?.mode },
  );
  if (flow === "waitingOnThem") return party ? "waitingOnThem" : "offeredOthers";
  if (flow === "closedPlayerMoved" && f.status === "taken") return "taken";
  return FLOW[flow] ?? "closed";
}

/** A trade the viewer is in, still open, that waits on their answer. */
export const waitsOnViewer = (s: TradeState) => s === "waitingOnYou";

// ── Clock words (the league's clock: Eastern) ──────────────────────────────

const fmt = (iso: string | null | undefined, o: Intl.DateTimeFormatOptions) => (iso ? new Date(iso).toLocaleString("en-US", { ...o, timeZone: ET_ZONE }) : "");
/** "Sun, Dec 13 at 8:02 PM" */
export const etLong = (iso: string | null | undefined) => (iso ? `${fmt(iso, { weekday: "short", month: "short", day: "numeric" })} at ${fmt(iso, { hour: "numeric", minute: "2-digit" })}` : "");
/** "Dec 13, 8:02 PM" */
export const etShort = (iso: string | null | undefined) => fmt(iso, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** "Dec 13" */
export const etMonthDay = (iso: string | null | undefined) => fmt(iso, { month: "short", day: "numeric" });
/** "Dec 13 at 9:40 PM" */
export const etMonthDayAt = (iso: string | null | undefined) => (iso ? `${etMonthDay(iso)} at ${fmt(iso, { hour: "numeric", minute: "2-digit" })}` : "");
/** "Tue, 8:02 PM" */
export const etWeekdayTime = (iso: string | null | undefined) => (iso ? `${fmt(iso, { weekday: "short" })}, ${fmt(iso, { hour: "numeric", minute: "2-digit" })}` : "");
/** "Wed 3:00 PM" */
export const etWeekdayTimeTight = (iso: string | null | undefined) => (iso ? `${fmt(iso, { weekday: "short" })} ${fmt(iso, { hour: "numeric", minute: "2-digit" })}` : "");
/** A YYYY-MM-DD date: "Tue, Dec 15". */
export const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
/** A YYYY-MM-DD date's weekday: "Monday". */
export const weekdayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });

/** "in 2 days", "in 5 hours", "in 20 min"; "now" once past. */
export function relIn(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "";
  const ms = Date.parse(iso) - nowMs;
  if (ms <= 0) return "now";
  const h = Math.floor(ms / 3_600_000);
  // Days to the nearest day: 47 hours left reads "in 2 days", as the expiry date beside it says.
  if (h >= 24) { const d = Math.max(1, Math.round(ms / 86_400_000)); return `in ${d} day${d === 1 ? "" : "s"}`; }
  if (h >= 1) return `in ${h} hour${h === 1 ? "" : "s"}`;
  return `in ${Math.max(1, Math.floor(ms / 60_000))} min`;
}

/** An offer clock as an adjective: "2-day", "36-hour" (the Counter sheet's "a fresh 2-day clock"). */
export const clockAdjective = (h: number) => (h % 24 === 0 ? `${h / 24}-day` : `${h}-hour`);

/** A clock turns red only in its last 12 hours (Should Fix 6). */
export const CLOCK_RED_MS = 12 * 3_600_000;
export const clockRed = (iso: string | null | undefined, nowMs: number) => !!iso && Date.parse(iso) - nowMs > 0 && Date.parse(iso) - nowMs <= CLOCK_RED_MS;

// ── The view ───────────────────────────────────────────────────────────────

export interface ViewCtx { me: string | null; name: (franchiseId: string) => string; settings: any; nowMs: number }

export interface TradeView {
  state: TradeState;
  party: boolean;
  /** The viewer proposed it (never for an offer the commissioner sent). */
  mine: boolean;
  chip: { word: string; tone: ChipTone };
  /** The list's shorter chip word ("Waiting on Them"). */
  listChip: { word: string; tone: ChipTone };
  title: string;
  /** The phone header's title: "From Harbor Hawks". */
  phoneTitle: string;
  meta: MetaRun[][];
  phoneMeta: MetaRun[][];
  steps: TradeStep[];
  phoneSteps: TradeStep[];
  /** The review this league runs. */
  mode: ReviewMode;
  /** The team(s) on the other side from the viewer, or the deal's teams for someone outside it. */
  others: string[];
  proposerName: string;
}

/** "1 for 1", "2 for 1": what the viewer (or the deal's first team) gets for what it sends. */
export function countLine(f: Pick<TradeFacts, "assets">, side: string | null): string {
  const s = side ?? dealTeams(f)[0];
  const moving = f.assets.filter((a) => a.kind !== "drop");
  return `${moving.filter((a) => a.to === s).length} for ${moving.filter((a) => a.from === s).length}`;
}

/** The last time the timeline says a team accepted. */
const acceptedAt = (f: TradeFacts): string | null => (f.timeline ?? []).filter((e) => / accepted$/.test(e.text)).map((e) => e.at).sort().pop() ?? null;
/** The commissioner's veto reason, as the timeline carries it. */
const vetoReason = (f: TradeFacts): string | null => (f.timeline ?? []).find((e) => e.text.startsWith("Vetoed: "))?.text.slice(8) ?? f.review?.reason ?? null;
/** The commissioner vetoed it (commissionerResolveTrade writes "Vetoed: <reason>" on the thread as the commissioner); a league vote's veto writes none. */
const commissionerVetoed = (f: TradeFacts): boolean => f.thread.some((m) => m.by === "commissioner" && m.text.startsWith("Vetoed: "));
/** Why the engine closed an offer, from its own note on the thread ("Closed: Bryan Reynolds is no longer on ..."). */
const closedReason = (f: TradeFacts): string | null => { const m = [...f.thread].reverse().find((x) => x.by === "system" && x.text.startsWith("Closed: ")); return m ? m.text.slice(8).replace(/\.$/, "") : null; };
const lastOf = (f: TradeFacts, kind: TradeMessage["kind"]) => [...f.thread].reverse().find((m) => m.kind === kind) ?? null;

const REVIEW_LABEL: Record<ReviewMode, string> = { commissioner: "Commissioner Review", vote: "League Vote", window: "Review Window", none: "No Review" };
const GOES_AFTER: Record<ReviewMode, string> = { commissioner: `${TRADE_GOES_THROUGH_AT} after approval`, vote: `${TRADE_GOES_THROUGH_AT} after the vote`, window: `${TRADE_GOES_THROUGH_AT} after the review`, none: `${TRADE_GOES_THROUGH_AT} after accepting` };
const reviewHoursOf = (mode: ReviewMode, p: { reviewHours: number; windowHours: number }) => (mode === "commissioner" ? p.reviewHours : p.windowHours);

export function tradeView(f: TradeFacts, c: ViewCtx): TradeView {
  const state = stateOf(f, c.me);
  const teams = dealTeams(f);
  const party = !!c.me && teams.includes(c.me);
  // The team the offer is from: the engine's proposedBy, else the proposer unless the commissioner made it.
  const fromTeam = f.proposedBy ?? (f.byCommissioner ? null : f.proposerFranchiseId);
  const mine = party && !!fromTeam && fromTeam === c.me;
  // Someone outside the deal reads the proposer first: "Riverside Rockets and Harbor Hawks".
  const others = party ? teams.filter((x) => x !== c.me) : [...teams].sort((x, y) => Number(y === fromTeam) - Number(x === fromTeam));
  const othersName = andList(others.map(c.name));
  const bothName = andList((party ? teams : others).map(c.name));
  const proposerName = fromTeam ? c.name(fromTeam) : "the Commissioner";
  const policy = resolveReviewPolicy(c.settings);
  const mode: ReviewMode = (f.review?.mode as ReviewMode) ?? policy.mode;
  const span = `Up to ${spanText(reviewHoursOf(policy.mode, policy))}`;
  const waitingNames = andList(teams.filter((x) => !f.acceptances.includes(x) && x !== c.me).map(c.name));

  // ── chip ──
  const effDay = f.effectiveOn;
  const tomorrow = etDate(c.nowMs, 1);
  const goesWord = effDay && effDay > tomorrow ? `Goes Through ${weekdayName(effDay)}` : "Goes Through Tonight";
  const closedWord = (() => { const r = closedReason(f); return r && /pick/i.test(r) ? "Closed: A Pick Moved" : "Closed: A Player Moved"; })();
  const CHIP: Record<TradeState, { word: string; tone: ChipTone }> = {
    waitingOnYou: { word: "Waiting on You", tone: "you" },
    waitingOnThem: { word: `Waiting on ${waitingNames || othersName}`, tone: "open" },
    offeredOthers: { word: `Waiting on ${waitingNames || bothName}`, tone: "open" },
    countered: { word: "Countered", tone: "counter" },
    vote: { word: "League Vote", tone: "review" },
    // A timed window is not the commissioner's review: its chip names the league's review, as the tracker does.
    review: { word: REVIEW_LABEL[mode === "window" ? "window" : "commissioner"], tone: "review" },
    tonight: { word: goesWord, tone: "review" },
    held: { word: effDay ? `Goes Through ${weekdayName(effDay)}` : "Goes Through Next Week", tone: "review" },
    done: { word: "Done", tone: "done" },
    declined: { word: "Declined", tone: "closed" },
    withdrawn: { word: "Withdrawn", tone: "closed" },
    expired: { word: "Expired", tone: "closed" },
    closed: { word: closedWord, tone: "closed" },
    taken: { word: "Closed: Another Team Accepted", tone: "closed" },
    vetoed: { word: "Vetoed", tone: "veto" },
    reversed: { word: "Reversed", tone: "veto" },
  };
  const chip = CHIP[state];
  const listChip = state === "waitingOnThem" || state === "offeredOthers" ? { word: "Waiting on Them", tone: "open" as ChipTone } : chip;

  // ── who countered ──
  const counterer = (() => { const m = lastOf(f, "counter"); if (m && m.by !== fromTeam) return m.by; return teams.find((x) => x !== fromTeam) ?? null; })();

  // ── titles ──
  const offerTitle = mine ? `Your Offer to ${othersName}` : party ? `Trade Offer From ${proposerName}` : `Offer Between ${bothName}`;
  const offerPhone = mine ? `To ${othersName}` : party ? `From ${proposerName}` : `${bothName}`;
  const dealTitle = party ? `Your Trade With ${othersName}` : state === "vote" ? "Trade Up for a League Vote" : state === "review" ? "Trade Up for Review" : `${bothName} Trade`;
  const dealPhone = party ? `With ${othersName}` : bothName;
  let title = offerTitle, phoneTitle = offerPhone;
  if (state === "waitingOnYou") { title = `Trade Offer From ${proposerName}`; phoneTitle = `From ${proposerName}`; }
  else if (state === "countered") {
    const who = counterer ? c.name(counterer) : "The other team";
    title = counterer && counterer === c.me ? `You Countered ${othersName}` : mine ? `${who} Countered Your Offer` : `${who} Countered`;
    phoneTitle = counterer && counterer === c.me ? `You Countered` : `Countered by ${who}`;
  } else if (["vote", "review", "tonight", "held", "done", "vetoed", "reversed"].includes(state)) { title = dealTitle; phoneTitle = dealPhone; }

  // ── meta ──
  const acc = acceptedAt(f);
  const expires: MetaRun[] = [{ t: "Expires " }, { t: `${etLong(f.expiresAt)} ET`, b: true }, { t: ` (${relIn(f.expiresAt, c.nowMs)})` }];
  const count = [{ t: countLine(f, party ? c.me : null) }];
  const outside: MetaRun[][] = [[{ t: bothName }], [{ t: "you are not in this trade" }]];
  let meta: MetaRun[][] = [];
  let phoneMeta: MetaRun[][] | null = null;
  switch (state) {
    case "waitingOnYou": meta = [[{ t: "Offered " }, { t: etLong(f.createdAt), b: true }], ...(f.expiresAt ? [expires] : []), count]; phoneMeta = [...(f.expiresAt ? [expires] : []), count]; break;
    case "waitingOnThem": meta = [[{ t: mine ? "Sent " : "Offered " }, { t: etLong(f.createdAt), b: true }], ...(f.expiresAt ? [expires] : [])]; phoneMeta = [...(f.expiresAt ? [expires] : []), count]; break;
    case "offeredOthers": meta = [[{ t: "Offered " }, { t: etLong(f.createdAt), b: true }], ...(f.expiresAt ? [expires] : []), [{ t: "you are not in this trade" }]]; break;
    case "countered":
      meta = [[{ t: counterer === c.me ? `Their offer from ${etMonthDay(f.createdAt)} is closed. Your counter is waiting on them.` : party ? `Your offer from ${etMonthDay(f.createdAt)} is closed. Their counter is waiting on you.` : `This offer closed when ${counterer ? c.name(counterer) : "the other team"} countered.` }]];
      break;
    case "vote": case "review": {
      const ends = f.review?.windowEndsAt ?? null;
      const close = ends ? (state === "vote" ? ` Closes ${etLong(ends)} ET.` : mode === "window" ? ` The review window ends ${etLong(ends)} ET.` : ` The commissioner decides by ${etLong(ends)} ET.`) : "";
      meta = party ? [[{ t: `Both teams accepted${acc ? ` ${etMonthDayAt(acc)}` : ""}.${close}` }]] : outside;
      break;
    }
    case "tonight": {
      const by = policy.mode === "commissioner" ? "Approved by the commissioner." : policy.mode === "vote" ? "The league vote passed." : policy.mode === "window" ? "The review window closed." : `Accepted${acc ? ` ${etMonthDayAt(acc)}` : ""}.`;
      meta = [[{ t: `${by} Goes through at ${TRADE_GOES_THROUGH_AT}${effDay ? `, ${dayText(effDay)}` : ""}.` }]];
      break;
    }
    case "held": meta = [[{ t: `Accepted${acc ? ` ${fmt(acc, { weekday: "short", month: "short", day: "numeric" })}` : ""}. This league locks lineups by week, so it goes through when next week's lineups open${effDay ? `, ${dayText(effDay)}` : ""}.` }]]; break;
    case "done": meta = [[{ t: `Went through ${etLong(f.executedAt ?? f.updatedAt)} ET. Rosters are updated.` }]]; break;
    case "declined": { const d = lastOf(f, "decline"); meta = [[{ t: `${d?.by === c.me ? "You" : d ? c.name(d.by) : othersName} declined ${etLong(d?.at ?? f.updatedAt)}. Nothing moved.` }]]; break; }
    case "withdrawn": { const w = lastOf(f, "withdraw"); meta = [[{ t: `${w?.by === c.me ? "You" : w?.by === "commissioner" ? "The commissioner" : w ? c.name(w.by) : proposerName} withdrew it ${etLong(w?.at ?? f.updatedAt)}. Nothing moved.` }]]; break; }
    case "expired": meta = [[{ t: `It ran out of time ${etLong(f.expiresAt ?? f.updatedAt)} with no answer. Nothing moved.` }]]; break;
    case "closed": { const r = closedReason(f); meta = [[{ t: `${r ? `${r}, so this offer closed ${etMonthDay(f.updatedAt)}` : `This offer closed ${etMonthDay(f.updatedAt)} because a player in it moved`}. Nothing moved.` }]]; break; }
    case "taken": meta = [[{ t: "Another team accepted this package first, so this offer closed. Nothing moved." }]]; break;
    case "vetoed": { const r = vetoReason(f); meta = [[{ t: `Vetoed${policy.mode === "vote" && !commissionerVetoed(f) ? " by a league vote" : " by the commissioner"} ${etMonthDayAt(f.updatedAt)}${r ? `: “${r}”` : "."} Nothing moved.` }]]; break; }
    case "reversed": meta = [[{ t: `Reversed by the commissioner ${etMonthDayAt(f.updatedAt)}. Every player and pick went back.` }]]; break;
  }

  // ── tracker ──
  const reviewLabel = REVIEW_LABEL[policy.mode];
  const reviewStep = (mark: StepMark, sub: string): TradeStep => ({ label: reviewLabel, sub, mark });
  const offered: TradeStep = { label: "Offered", sub: etShort(f.createdAt), mark: "done" };
  const accepted: TradeStep = { label: "Accepted", sub: acc ? etShort(acc) : "Done", mark: "done" };
  const third: TradeStep = policy.mode === "none" ? { label: "No Review", sub: "This league", mark: "done" } : { label: state === "vetoed" ? "Vetoed" : "Approved", sub: "Done", mark: "done" };
  const goesTodo: TradeStep = { label: "Goes Through", sub: GOES_AFTER[policy.mode], mark: "todo" };
  const ended = (label: string, at: string | null | undefined): TradeStep[] => [offered, { label, sub: etShort(at ?? f.updatedAt), mark: "done" }, reviewStep("todo", "Not needed"), { label: "Goes Through", sub: "Not needed", mark: "todo" }];
  let steps: TradeStep[];
  switch (state) {
    case "waitingOnYou": steps = [offered, { label: "Your Answer", sub: f.expiresAt ? `By ${etShort(f.expiresAt)}` : "Open", mark: "now" }, reviewStep("todo", policy.mode === "none" ? "This league" : span), goesTodo]; break;
    case "waitingOnThem": case "offeredOthers": steps = [offered, { label: party ? "Their Answer" : "Answer", sub: f.expiresAt ? `By ${etShort(f.expiresAt)}` : "Open", mark: "now" }, reviewStep("todo", policy.mode === "none" ? "This league" : span), goesTodo]; break;
    case "countered": steps = [offered, { label: "Countered", sub: etShort(f.updatedAt), mark: "done" }, reviewStep("todo", "Not started"), { label: "Goes Through", sub: "Not started", mark: "todo" }]; break;
    case "vote": {
      const vetoes = Object.values(f.review?.votes ?? {}).filter((v) => v === "veto").length;
      const of = f.review?.vetoesNeeded ?? policy.votesToVeto;
      const ends = f.review?.windowEndsAt;
      steps = [offered, accepted, { label: "League Vote", sub: `${vetoes} of ${of} vetoes${ends && party ? ` · closes ${etWeekdayTimeTight(ends)}` : ""}`, mark: "now" }, { label: "Goes Through", sub: party ? GOES_AFTER.vote : `${TRADE_GOES_THROUGH_AT} after`, mark: "todo" }];
      break;
    }
    case "review": { const ends = f.review?.windowEndsAt; steps = [offered, accepted, { label: REVIEW_LABEL[mode], sub: ends ? `${mode === "window" ? "Ends" : "Decides by"} ${etWeekdayTimeTight(ends)}` : "Now", mark: "now" }, { label: "Goes Through", sub: GOES_AFTER[mode], mark: "todo" }]; break; }
    case "tonight": steps = [offered, accepted, third, { label: "Goes Through", sub: effDay && effDay > tomorrow ? `${dayText(effDay)}, ${TRADE_GOES_THROUGH_AT}` : `Tonight, ${TRADE_GOES_THROUGH_AT}`, mark: "now" }]; break;
    case "held": steps = [offered, accepted, third, { label: "Goes Through", sub: effDay ? dayText(effDay) : "Next week", mark: "now" }]; break;
    case "done": steps = [offered, accepted, third, { label: "Went Through", sub: etShort(f.executedAt ?? f.updatedAt), mark: "done" }]; break;
    case "reversed": steps = [offered, accepted, { label: "Went Through", sub: f.executedAt ? etShort(f.executedAt) : "Done", mark: "done" }, { label: "Reversed", sub: etShort(f.updatedAt), mark: "done" }]; break;
    case "vetoed": steps = [offered, accepted, { label: "Vetoed", sub: etShort(f.updatedAt), mark: "done" }, { label: "Goes Through", sub: "Stopped", mark: "todo" }]; break;
    case "declined": steps = ended("Declined", lastOf(f, "decline")?.at); break;
    case "withdrawn": steps = ended("Withdrawn", lastOf(f, "withdraw")?.at); break;
    case "expired": steps = ended("Expired", f.expiresAt); break;
    case "taken": case "closed": default: steps = ended("Closed", f.updatedAt); break;
  }
  // The phone's tracker: short labels, dates without times.
  const phoneSteps = steps.map((s, i) => ({
    label: s.label === "Your Answer" ? "You Answer" : i === 2 && s.label === reviewLabel && policy.mode !== "none" ? "Review" : s.label,
    sub: s.sub.replace(/^By (\w+ \d+), .*$/, "By $1").replace(/^(\w{3} \d+), \d+:\d+ [AP]M$/, "$1").replace(` after approval`, "").replace(` after the vote`, "").replace(` after the review`, "").replace(` after accepting`, ""),
    mark: s.mark,
  }));

  // A commissioner's offer names the team it is from in the title and says who made it here, on its own.
  if (f.byCommissioner) { meta = [...meta, [{ t: "Made by the commissioner" }]]; if (phoneMeta) phoneMeta = [...phoneMeta, [{ t: "Made by the commissioner" }]]; }
  return { state, party, mine, chip, listChip, title, phoneTitle, meta, phoneMeta: phoneMeta ?? meta, steps, phoneSteps, mode, others, proposerName };
}

// ── Your Move: the note under the buttons ──────────────────────────────────




/** The note beside the moves in every other state (D-States). */
export function stateNote(v: TradeView, f: TradeFacts, c: ViewCtx): string | null {
  const policy = resolveReviewPolicy(c.settings);
  switch (v.state) {
    case "waitingOnThem": return v.mine ? "You hear the moment they answer. Counter and Decline are theirs, not yours." : `Waiting on ${v.chip.word.replace(/^Waiting on /, "")} to accept.`;
    case "vote": {
      const n = f.review?.vetoesNeeded ?? policy.votesToVeto;
      const ends = f.review?.windowEndsAt;
      return `Teams outside the trade vote. ${n} veto${n === 1 ? "" : "es"} stop${n === 1 ? "s" : ""} it. If fewer than ${n} come in${ends ? ` by ${fmt(ends, { weekday: "short" })} at ${fmt(ends, { hour: "numeric", minute: "2-digit" })} ET` : ""} it goes through that night.`;
    }
    case "review": {
      const ends = f.review?.windowEndsAt;
      return v.mode === "window" ? `The commissioner can stop it${ends ? ` until ${etLong(ends)} ET` : ""}. Then it goes through that night.` : `The commissioner has${ends ? ` until ${etLong(ends)} ET` : " the review window"} to approve or veto it. With no decision it goes through that night.`;
    }
    case "tonight": return "Today's stats stay with the team that has the player now. Both teams were told.";
    case "held": return "Rosters update when next week's lineups open. Nothing is waiting on a review.";
    case "declined": return lastOf(f, "decline")?.text ? "Their message shows in the thread below." : null;
    default: return null;
  }
}

// ── The checks under Your Move ─────────────────────────────────────────────

export type CheckTone = "ok" | "warn" | "block";
export interface TradeCheck { tone: CheckTone; text: string; bold?: string }

/**
 * The facts the answer needs, as checks with their fix: cap room after, the roster count after, the trade window,
 * the team lock and every cap rule the deal breaks. A `block` check holds Accept. The engine slice's `blockers`
 * (when the payload carries them) are added as they come.
 */
export function checksOf(o: {
  cap?: { unit: string; before: number; after: number } | null;
  roster?: { after: number; max: number } | null;
  dropsNeeded?: number;
  window?: TradeWindowView | null;
  entryBlock?: string | null;
  problems?: string[];
  blockers?: (string | { text?: string; message?: string; fix?: string })[] | null;
}): TradeCheck[] {
  const out: TradeCheck[] = [];
  for (const b of o.blockers ?? []) { const text = typeof b === "string" ? b : [b.text ?? b.message, b.fix].filter(Boolean).join(" "); if (text) out.push({ tone: "block", text }); }
  for (const p of o.problems ?? []) if (!out.some((x) => x.text === p)) out.push({ tone: "block", text: capFirst(p) });
  if (o.cap) {
    const { unit, before, after } = o.cap;
    const m = (n: number) => capRoomText(n, unit);
    out.push(before === after ? { tone: "ok", text: "Your cap room doesn't change" } : { tone: after < 0 ? "warn" : "ok", text: `Your cap room goes from ${m(before)} to ${m(after)}` });
  }
  if (o.roster) {
    const n = o.dropsNeeded ?? dropsToFit(o.roster);
    out.push(n > 0 ? { tone: "warn", text: `Drop ${n} to fit: ${o.roster.after} of ${o.roster.max} active after`, bold: `Drop ${n} to fit` } : { tone: "ok", text: `No drop needed: ${o.roster.after} of ${o.roster.max} active after` });
  }
  if (o.entryBlock && !(o.window && !o.window.open && o.entryBlock === tradeWindowMessage(o.window))) out.push({ tone: "block", text: o.entryBlock });
  if (o.window) out.push(o.window.open ? { tone: "ok", text: o.window.deadline ? `Trades are open until ${dayText(o.window.deadline)}` : "Trades are open" } : { tone: "block", text: tradeWindowMessage(o.window) });
  return out;
}
export const checksBlock = (checks: TradeCheck[]) => checks.some((c) => c.tone === "block");

/** Whether the viewer gets the comment box: the payload's `canComment` (engine slice) when sent, else `can.comment`. */
export const commentOpen = (p: any): boolean => (typeof p?.canComment === "boolean" ? p.canComment : !!p?.can?.comment);

// ── The Trade Market's clock ───────────────────────────────────────────────

/** The list's When cell: plain text, red only in its last 12 hours. `short` drops the verb for the phone's vote. */
export function marketClock(f: TradeFacts, state: TradeState, nowMs: number, short = false): { text: string; red: boolean } {
  const at = (iso: string | null | undefined) => etWeekdayTime(iso);
  switch (state) {
    case "waitingOnYou": case "waitingOnThem": case "offeredOthers": return f.expiresAt ? { text: `Expires ${at(f.expiresAt)}`, red: clockRed(f.expiresAt, nowMs) } : { text: "Open", red: false };
    case "vote": return { text: f.review?.windowEndsAt ? `${short ? "Closes" : "Vote closes"} ${at(f.review.windowEndsAt)}` : "League vote", red: clockRed(f.review?.windowEndsAt, nowMs) };
    case "review": return { text: f.review?.windowEndsAt ? `Review ends ${at(f.review.windowEndsAt)}` : "In review", red: clockRed(f.review?.windowEndsAt, nowMs) };
    case "tonight": return { text: f.effectiveOn && f.effectiveOn > etDate(nowMs, 1) ? `Goes through ${dayText(f.effectiveOn)}` : "Goes through tonight", red: false };
    case "held": return { text: f.effectiveOn ? `Goes through ${dayText(f.effectiveOn)}` : "Next week", red: false };
    case "done": return { text: `Went through ${etMonthDay(f.executedAt ?? f.updatedAt)}`, red: false };
    case "countered": return { text: `Countered ${etMonthDay(f.updatedAt)}`, red: false };
    case "expired": return { text: `Expired ${etMonthDay(f.expiresAt ?? f.updatedAt)}`, red: false };
    default: return { text: `${state.charAt(0).toUpperCase()}${state.slice(1)} ${etMonthDay(f.updatedAt)}`, red: false };
  }
}

/** The phone card's heading: "From Harbor Hawks" (an offer to you), "To Harbor Hawks" (yours), "With Harbor Hawks"; the
 *  teams themselves for someone outside the deal. */
export function cardHeading(v: Pick<TradeView, "state" | "party" | "mine" | "others">, name: (id: string) => string): string {
  const who = andList(v.others.map(name));
  if (!v.party) return who;
  if (v.state === "waitingOnYou") return `From ${who}`;
  if (v.mine && (v.state === "waitingOnThem" || v.state === "offeredOthers")) return `To ${who}`;
  return `With ${who}`;
}

/** The counter that closed this offer: the payload's when sent, else the list's trade whose counterOf names it. */
export function counterIdOf(f: TradeFacts, list: readonly { id: string; payload?: any }[] | null | undefined): string | null {
  return f.counteredBy ?? (list ?? []).find((t) => t.payload?.counterOf === f.id)?.id ?? null;
}

/** What a counter changed, from the viewer's side: "The counter adds Jo Adell and asks for Steven Kwan." */
export function counterChangeLine(before: TradeFacts["assets"], after: TradeFacts["assets"], me: string | null, playerName: (id: string) => string): string | null {
  const key = (a: TradeFacts["assets"][number]) => `${a.kind}:${a.playerId ?? a.pickId ?? ""}:${a.from}:${a.to}`;
  const had = new Set(before.filter((a) => a.kind !== "drop").map(key));
  const now = new Set(after.filter((a) => a.kind !== "drop").map(key));
  const label = (a: TradeFacts["assets"][number]) => (a.playerId ? playerName(a.playerId) : a.kind === "pick" ? "a pick" : a.kind === "adds" ? amountAssetText(a) : a.kind.replace("_", " "));
  const side = me ?? dealTeams({ assets: before })[0];
  const adds = after.filter((a) => a.kind !== "drop" && !had.has(key(a)) && a.to === side).map(label);
  const asks = after.filter((a) => a.kind !== "drop" && !had.has(key(a)) && a.from === side).map(label);
  const out = before.filter((a) => a.kind !== "drop" && !now.has(key(a))).map(label);
  const parts = [adds.length ? `adds ${andList(adds)}` : null, asks.length ? `asks for ${andList(asks)}` : null, out.length ? `takes out ${andList(out)}` : null].filter(Boolean);
  return parts.length ? `The counter ${andList(parts as string[])}.` : null;
}

/** The Trade Calculator, opened on this deal's players: side A is what the viewer sends, side B what they get. */
export function calculatorHref(assets: TradeFacts["assets"], me: string | null): string {
  const side = me && dealTeams({ assets }).includes(me) ? me : dealTeams({ assets })[0];
  const ids = (pick: (a: TradeFacts["assets"][number]) => boolean) => assets.filter((a) => a.kind === "player" && a.playerId && pick(a)).map((a) => encodeURIComponent(a.playerId!)).join(",");
  const a = ids((x) => x.from === side), b = ids((x) => x.to === side);
  const q = [a ? `a=${a}` : null, b ? `b=${b}` : null].filter(Boolean).join("&");
  return q ? `/trade?${q}` : "/trade";
}
