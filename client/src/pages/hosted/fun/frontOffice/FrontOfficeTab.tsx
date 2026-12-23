/**
 * The league's Front Office tab: one tab, three kinds of league. A contract league's books, a keeper
 * league's keepers and the draft after them, a dynasty league's rosters as assets; shared/hosted/frontOfficeKind.ts
 * says which a league has. Each kind is its own chunk, so a league loads only its own.
 */
import type { FrontOfficeKind } from "@shared/hosted/frontOfficeKind";
import type { PanelCtx } from "../TradesPanel";
import { DynastyFrontOffice, FrontOffice, KeeperFrontOffice } from "../lazyParts";
import { DYNASTY_VIEWS, KEEPER_VIEWS } from "./foRoute";
import { writeFoPlace } from "./useFoRoute";

export function FrontOfficeTab({ kind, ctx, compact = false }: { kind: FrontOfficeKind; ctx: PanelCtx; compact?: boolean }) {
  if (kind === "keeper") return <KeeperFrontOffice ctx={ctx} compact={compact} />;
  if (kind === "dynasty") return <DynastyFrontOffice ctx={ctx} compact={compact} />;
  return <FrontOffice ctx={ctx} compact={compact} />;
}

/** Start the kind's code loading (the phone's More sheet does, as it opens). */
export function preloadFrontOffice(kind: FrontOfficeKind): void {
  const part = kind === "keeper" ? KeeperFrontOffice : kind === "dynasty" ? DynastyFrontOffice : FrontOffice;
  part.preload().catch(() => { /* retried on render */ });
}

/** The Front Office's line in the phone's More sheet. */
export const FRONT_OFFICE_SUB: Record<FrontOfficeKind, string> = {
  contract: "Every team's books, contracts and cap for five seasons",
  keeper: "Every team's keepers, the draft pool and draft picks",
  dynasty: "Every roster as assets, seven seasons out, and draft picks",
};

/**
 * Put a keeper or dynasty Front Office view in the link (the Team tab's rail cards open the Team View and Draft Picks
 * this way, as they opened the Keeper or Dynasty tab before). The caller switches to the tab first.
 */
export function showFrontOfficeView(kind: FrontOfficeKind, view: "team" | "picks"): void {
  if (kind === "keeper") writeFoPlace(KEEPER_VIEWS, { view });
  else if (kind === "dynasty") writeFoPlace(DYNASTY_VIEWS, { view });
}
