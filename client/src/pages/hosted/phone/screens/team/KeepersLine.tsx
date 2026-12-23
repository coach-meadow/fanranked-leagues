/**
 * The Team tab's Keepers line in the hosted phone look, offseason only:
 * "Keepers 3 of 10" in one font, the deadline and days left, Declare. Today's KeepersPanel reads it and runs Declare
 * (the Front Office's Pick My Keepers, or today's sheet); this draws it as one line. The caller decides the offseason.
 */
import { KeepersPanel } from "../../../fun/KeepersPanel";
import type { PanelCtx } from "../../../fun/TradesPanel";
import { HostedRoot } from "../../primitives/HostedKit";

export function HostedKeepersLine({ ctx }: { ctx: PanelCtx }) {
  return (
    <KeepersPanel ctx={ctx} compact hosted={(k) => (
      <HostedRoot>
        <div className="kline">
          <span className="kl-t"><b>{k.label}</b><span className="fig">{k.figure}</span></span>
          <span className="kl-m">{k.meta}</span>
          {k.action && <button type="button" className="btn sm" onClick={k.onAction}>{k.action}</button>}
        </div>
      </HostedRoot>
    )} />
  );
}
