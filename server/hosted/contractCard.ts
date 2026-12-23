/**
 * A player's contract card in a contract league: his contract,
 * each season's salary with Frank's value beside it (D10, when the league shows values), what dropping him would cost
 * (for his own team and the commissioner) and his contract history. The website's player card (Contract tab) and the
 * app read it the same way. Nothing outside a contract league (`on` false).
 */
import {
  contractModeOn, resolveContracts, contractActiveIn, contractYearsLeft, contractWords, contractFinalSeason, type CutPenalty,
} from "@shared/hosted/contractMode";
import { bookSeasons } from "@shared/hosted/capWhatIf";
import { activeIn, hostedCapConfig, type ContractType } from "@shared/hosted/contracts";
import { keptModel } from "@shared/hosted/keeperSalaryCap";
import { contractFactsFor } from "./contracts";
import { minorsPlayers } from "./contractMode";
import { contractValues } from "./keeperOutlook";
import { cutPenaltiesFor } from "./dropRules";
import { contractHistoryView, type ContractHistoryView } from "./contractHistory";
import { bookValuesOf, NO_CONTRACT_VALUES, type BookValues } from "./capSheetPage";
import { playerNamesFor } from "./transactions";
import type { HostedDb } from "./core/db";
import { teamNamesOf } from "./rows";

export interface ContractCard {
  on: boolean;
  playerId: string;
  name: string | null;
  capUnit: string;
  /** His contract now; null when no team holds him under contract. */
  contract: {
    teamId: string; teamName: string; salary: number; years: number; startSeason: number; finalSeason: number;
    yearsLeft: number; yearsText: string; term: string; contractType: string; typeLabel: string;
  } | null;
  /** This season and the four after it: his salary where his contract covers it, and Frank's value. */
  seasons: { season: number; salary: number | null; value: number | null }[];
  values: BookValues;
  /** What dropping him costs, for his own team's manager and the commissioner; null for everyone else. */
  cutPenalty: CutPenalty | null;
  history: ContractHistoryView;
}

/** The card for `playerId`. `viewer`: the reading team and whether the reader runs the league. */
export async function contractCard(db: HostedDb, league: any, playerId: string, viewer: { franchiseId: string | null; commissioner: boolean }): Promise<ContractCard> {
  const pid = String(playerId);
  const season = Number(league.seasonYear);
  const seasons = bookSeasons(season);
  const cap = hostedCapConfig(league.settings, season);
  const unit = cap?.config.capUnit ?? "$";
  const off: ContractCard = { on: false, playerId: pid, name: null, capUnit: unit, contract: null, seasons: [], values: bookValuesOf(false), cutPenalty: null, history: { available: false, items: [], note: null } };
  if (!contractModeOn(league.settings)) return off;
  const franchises: any[] = await teamNamesOf(db, league.id);
  const teams = new Map<string, string>(franchises.map((f) => [String(f.id), String(f.name)]));
  const [facts, names, values, history] = await Promise.all([
    contractFactsFor(db, league.id),
    playerNamesFor(db, [pid]),
    contractValues(db, league, [pid], seasons).catch(() => NO_CONTRACT_VALUES),
    contractHistoryView(db, league, pid, teams),
  ]);
  const c = facts.find((x) => x.playerId === pid && contractActiveIn(x, season)) ?? null;
  const v = values.byPlayer.get(pid);
  const showValues = resolveContracts(league.settings).showValues;
  const mayCut = !!c && (viewer.commissioner || viewer.franchiseId === c.franchiseId);
  const cut = mayCut ? (await cutPenaltiesFor(db, league, c!.franchiseId, [pid])).get(pid) ?? null : null;
  const type = c?.contractType ?? "standard";
  // The every-player-kept model: My Team's words, and a floating player's salary carried into later seasons
  // as the books carry it (contracts.activeIn under the league's cap); a classic league reads as it always has.
  const kept = keptModel(league.settings);
  const minors = kept && !!c && (await minorsPlayers(db, league.id, c.franchiseId)).has(pid);
  const words = c ? contractWords(c, season, { kept, minors }) : null;
  const covers = (s: number) => !!c && (kept && cap ? activeIn({ years: c.years, startSeason: c.startSeason, contractType: c.contractType as ContractType | null | undefined }, s, cap.config) : contractActiveIn(c, s));
  return {
    on: true, playerId: pid, name: names[pid] ?? null, capUnit: unit,
    contract: c ? {
      teamId: c.franchiseId, teamName: teams.get(c.franchiseId) ?? "Team", salary: c.salary, years: Math.max(1, c.years), startSeason: c.startSeason, finalSeason: contractFinalSeason(c),
      yearsLeft: contractYearsLeft(c, season), yearsText: words!.yearsText, term: words!.term, contractType: type, typeLabel: words!.typeLabel,
    } : null,
    seasons: seasons.map((s, i) => ({ season: s, salary: c && covers(s) ? c.salary : null, value: v?.[i] ?? null })),
    values: bookValuesOf(showValues, values.basis),
    cutPenalty: cut,
    history,
  };
}
