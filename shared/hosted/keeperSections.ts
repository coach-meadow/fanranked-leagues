/**
 * The Keepers editor's sections: which parts a league shows, in
 * order. One read for the editor itself (League Settings > Keepers and the setup wizard's Keepers step), the wizard's
 * row list, which gives each section a row, and the phone's jump links.
 */
import { resolveKeeperSettings, keeperCutKind } from "./keeperCost";
import { contractModeOn } from "./keeperSalaryCap";
import type { KeepingLeagueType } from "./keeperTemplates";

/** The page anchors of the editor's sections. */
export type KeeperSectionId = "keepers-cost" | "keepers-contracts" | "keepers-who" | "keepers-long" | "keepers-pick" | "keepers-salary" | "keepers-cap" | "keepers-deadline";
/** The Keeper Preview's anchor. */
export const KEEPER_PREVIEW_ID = "keepers-preview";
export interface KeeperSection { id: KeeperSectionId | typeof KEEPER_PREVIEW_ID; label: string }

/**
 * Which parts of the editor a league shows: the cost; the keeper fields (a keeper league, or a dynasty league with a
 * keeper count, like the SCV College league that keeps 25); and the deadline (a keeper league, or a dynasty league
 * with a cut: a count, or a salary's release deadline, keeperCost.keeperCutKind).
 */
export function keepersView(leagueType: KeepingLeagueType, keepers: any) {
  const rules = resolveKeeperSettings({ keepers });
  const cut = keeperCutKind({ kind: "dynasty", leagueType, settings: { keepers } });
  // Contract mode: the contracts decide who stays and salaries stay flat, so no count, years limit, raise or deadline.
  const contracts = contractModeOn({ keepers });
  return { rules, cost: rules.costType, contracts, declares: !contracts && (leagueType === "keeper" || rules.count > 0), release: cut === "releases", deadline: !contracts && (leagueType === "keeper" || cut != null) };
}

/** The sections the editor shows, in order. */
export function keeperSections(leagueType: KeepingLeagueType, keepers: any): { id: KeeperSectionId; label: string }[] {
  const v = keepersView(leagueType, keepers);
  return [
    { id: "keepers-cost", label: "Cost to Keep" },
    ...(v.cost === "salary" ? [{ id: "keepers-contracts" as const, label: "Contracts" }] : []),
    ...(v.contracts ? [] : [{ id: "keepers-who" as const, label: "Who Stays" }]),
    ...(v.declares ? [{ id: "keepers-long" as const, label: "How Long" }] : []),
    ...(v.cost === "pick" ? [{ id: "keepers-pick" as const, label: "Draft Pick Cost" }] : []),
    ...(v.cost === "salary" ? [{ id: "keepers-salary" as const, label: "Salary" }, { id: "keepers-cap" as const, label: "Team Salary Cap" }] : []),
    ...(v.deadline ? [{ id: "keepers-deadline" as const, label: "Deadline" }] : []),
  ];
}
