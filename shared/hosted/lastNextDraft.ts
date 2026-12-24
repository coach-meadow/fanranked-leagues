/**
 * Last and Next, the desktop League tab's Draft card: the draft behind the league beside the one
 * ahead, each as a name, a status and a line of facts. Pure. The words come from the Draft hub's owner (draftHub.ts);
 * this only decides which drafts are behind, which are ahead, and what to say where no draft was made here.
 */
import { DRAFT_ORDER_BASIS_LABELS, draftOrderBasisOf } from "./draftOrderBasis";
import { draftHubDetail, draftHubLabel, draftName, fmtWhen, seasonClosed, type DraftHubRow, type WhenText } from "./draftHub";
import { daysBetween, etDate, fmtIsoDate } from "./etTime";
import { fieldAt } from "./jsonRead";
import { contractModeOn } from "./keeperSalaryCap";
import { yearlyDraftIsFullDraft } from "./trades";

export interface DraftCell { name: string; status: string; detail: string | null }
export interface LastAndNextDraft {
  /** The newest finished draft, or the league's own draft day where the draft was held elsewhere. No row, no results to open. */
  last: (DraftCell & { row: DraftHubRow | null }) | null;
  /** Every earlier finished draft, newest first. */
  older: DraftHubRow[];
  /** Every draft that is scheduled or running. */
  open: (DraftCell & { row: DraftHubRow })[];
  /** The draft to come while none is made. Null while one is, and in an archived league. */
  next: DraftCell | null;
}

type DraftLeague = { kind?: string | null; leagueType?: string | null; state: string; seasonYear: number | string; settings?: unknown };

/** "In 12 Days", "Today", and "Scheduled" once its time has passed and nobody has started it. */
function openStatus(d: DraftHubRow, nowMs: number): string {
  if (d.status === "active") return "In Progress";
  if (d.status === "paused") return "Paused";
  if (!d.scheduledAt) return "Not Started";
  const days = daysBetween(etDate(nowMs), etDate(new Date(d.scheduledAt).getTime()));
  return days > 1 ? `In ${days} Days` : days === 1 ? "Tomorrow" : days === 0 ? "Today" : "Scheduled";
}

/** The draft a league holds next when none is made: its rounds only where the league set them. */
function nextDraft(league: DraftLeague): DraftCell | null {
  if (league.state === "complete") return null;
  const year = Number(league.seasonYear) + (league.state === "in_season" || seasonClosed(league.state) ? 1 : 0);
  const firstDraft = league.state === "setup" || league.state === "predraft";
  const full = yearlyDraftIsFullDraft(league);
  const rookie = !firstDraft && !full && !contractModeOn(league.settings);
  const rounds = Number(fieldAt(league.settings, "draft", rookie ? "rookieRounds" : "rounds"));
  const basis = draftOrderBasisOf(league.settings);
  const facts = [
    Number.isInteger(rounds) && rounds > 0 ? `${rounds} rounds` : null,
    rookie ? (basis === "reverse_standings" ? "worst record first" : DRAFT_ORDER_BASIS_LABELS[basis].toLowerCase()) : null,
  ].filter(Boolean).join(", ");
  return { name: `${year} ${rookie ? "Rookie Draft" : "Draft"}`, status: "Not Scheduled", detail: facts ? facts[0].toUpperCase() + facts.slice(1) : null };
}

/** `drafts` newest first, as the league read sends them. `draftDate`: the league's Draft key date (an ISO day). */
export function lastAndNextDraft(i: { league: DraftLeague; drafts: readonly DraftHubRow[]; draftDate?: string | null; nowMs: number; when?: WhenText }): LastAndNextDraft {
  const when = i.when ?? ((iso: string) => fmtWhen(iso));
  const [newest, ...older] = i.drafts.filter((d) => d.status === "complete");
  const open = i.drafts.filter((d) => d.status !== "complete").map((row) => ({ row, name: draftHubLabel(row), status: openStatus(row, i.nowMs), detail: draftHubDetail(row, when) }));
  const heldElsewhere = i.drafts.length === 0 && i.league.state === "in_season" && !!i.draftDate && i.draftDate <= etDate(i.nowMs);
  const last = newest
    ? { row: newest, name: draftName(newest), status: "Complete", detail: [newest.scheduledAt ? fmtIsoDate(etDate(new Date(newest.scheduledAt).getTime())) : null, `${newest.rounds} ${newest.format === "auction" ? "roster spots" : "rounds"}`].filter(Boolean).join(", ") }
    : heldElsewhere ? { row: null, name: `${i.league.seasonYear} Draft`, status: "Complete", detail: fmtIsoDate(i.draftDate!) } : null;
  return { last, older, open, next: open.length ? null : nextDraft(i.league) };
}
