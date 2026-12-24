/** League History's Drafts view, the pieces its phone and desktop layouts share: a pick's player and price, the board's
 *  state, the CSV, the filters. The layouts are DraftsView.tsx (the phone) and draftsDesk.tsx (the desktop). */
import { useMemo, useState } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { downloadCsv } from "@/lib/exportCsv";
import { normalizeNameLoose } from "@shared/normalizeName";
import { draftPickLabel, draftPositions, draftTitle, type DraftHistoryDetail, type DraftHistoryPick } from "@shared/hosted/draftHistory";
import { fmtMoney } from "@shared/hosted/money";
import type { DraftState } from "@shared/mockDraft/types";
import type { DraftView } from "./historyRoute";
import { inputCls } from "./Sheet";

export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", ...(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? { timeZone: "UTC" } : {}) });
export const priceOf = (p: DraftHistoryPick) => (p.cost != null ? fmtMoney(p.cost) : "-");
/** The Teams list's number: a pick's place in the draft, or an auction price. */
export const numberOf = (d: DraftHistoryDetail, p: DraftHistoryPick) => (d.draft.auction ? priceOf(p) : draftPickLabel(p));
export const field = `${inputCls.replace("w-full ", "")} h-9 text-[13px]`;


export function Player({ p, wrap = false }: { p: DraftHistoryPick; wrap?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${wrap ? "flex-wrap" : "whitespace-nowrap"}`}>
      <b className="font-semibold">{p.name}</b>
      {p.positions.length > 0 && <span className="text-[11.5px] text-muted-foreground">{p.positions.join(", ")}</span>}
      {(p.club || p.plays) && <TeamBadge team={p.club ?? "FA"} club={p.plays} />}
      {p.keeper && <span className="text-[11.5px] text-muted-foreground">Keeper</span>}
    </span>
  );
}

export const Choose = ({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: [string, string][] }) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${field} w-auto max-w-full`}>{items.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
);

/** The finished draft as the draft room's board reads one. */
export function boardStateOf(d: DraftHistoryDetail, order: readonly number[], myTeam: number): DraftState {
  const n = order.length;
  const column = new Map(order.map((team, i) => [team, i]));
  const made = d.picks.filter((p) => column.has(p.team));
  return {
    config: {
      mode: d.draft.name === "Rookie Draft" ? "rookie" : "startup", sport: "baseball", teams: n, rounds: Math.max(d.draft.rounds, ...d.picks.map((p) => p.round)), order: d.orderType,
      userTeams: column.has(myTeam) ? [column.get(myTeam)!] : [], slots: {}, seed: 1, teamNames: order.map((t) => d.teams[t].name),
    },
    pool: made.map((p) => ({ id: String(p.overall), name: p.name, position: p.positions[0] ?? "", positions: p.positions, team: p.club, club: p.plays ?? null, bye: null, adp: null, adpStdev: null, consensusRank: null, marketRank: null })),
    available: [], profiles: [], rngState: 1, complete: true,
    pickOwners: Object.fromEntries(made.filter((p) => p.from != null).map((p) => [p.overall, column.get(p.team)!])),
    picks: made.map((p) => ({ overall: p.overall, round: p.round, slotInRound: p.slot, teamIndex: column.get(p.team)!, playerId: String(p.overall), auto: false })),
  } as unknown as DraftState;
}

export function exportDraft(d: DraftHistoryDetail) {
  const auction = d.draft.auction;
  downloadCsv(`${draftTitle(d.draft).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`,
    [auction ? "Order" : "Pick", ...(auction ? [] : ["Overall"]), "Player", "Position", "Club", "Team", ...(auction ? ["Cost"] : ["Traded From"]), "Keeper"],
    d.picks.map((p) => [draftPickLabel(p), ...(auction ? [] : [p.overall]), p.name, p.positions.join("/"), p.club ?? p.plays ?? "", d.teams[p.team].name, auction ? p.cost ?? "" : p.from != null ? d.teams[p.from].name : "", p.keeper ? "Yes" : ""]));
}

/** The Picks view's filters and the picks they leave. */
export function usePickFilter(d: DraftHistoryDetail) {
  const [team, setTeam] = useState("all");
  const [pos, setPos] = useState("all");
  const [find, setFind] = useState("");
  const positions = useMemo(() => draftPositions(d.picks), [d]);
  const want = normalizeNameLoose(find);
  const rows = d.picks.filter((p) => (team === "all" || p.team === Number(team)) && (pos === "all" || p.positions.includes(pos)) && (!want || normalizeNameLoose(p.name).includes(want)));
  return { team, setTeam, pos, setPos, find, setFind, positions, rows };
}

export const VIEW_LABEL: Record<DraftView, string> = { board: "Board", picks: "Picks", teams: "Teams" };
/** The tabs a draft has. An auction has no board, and opens on its teams. */
export const draftViewsOf = (d: DraftHistoryDetail | undefined, auction: boolean): DraftView[] => (d?.order ? ["board", "picks", "teams"] : auction ? ["teams", "picks"] : ["picks", "teams"]);
