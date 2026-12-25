/** The Front Office head of a league that keeps by salary, on the desktop league page: the views in the navy bar over the league's figures, the same on every view. */
import type { ReactNode } from "react";
import type { FoTile } from "@shared/hosted/foShared";
import { Card, CardHead } from "../../../DesktopShell";
import { FigureRow } from "../../contract/parts";
import { TextTabs } from "../../foParts";
import type { KeeperView } from "../../foRoute";

export function SalaryHead({ tiles, items, view, pick, info }: { tiles: readonly FoTile[]; items: readonly { key: KeeperView; label: string }[]; view: KeeperView; pick: (v: KeeperView) => void; info?: ReactNode }) {
  return (
    <Card>
      <CardHead title="Front Office" info={info} right={<TextTabs items={items} active={view} onChange={pick} label="Front Office views" />} />
      <FigureRow items={tiles.map((t) => ({ key: t.key, value: t.value, label: t.label, sub: t.sub }))} testId="fo-tiles" />
    </Card>
  );
}
