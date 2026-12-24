/**
 * The desktop Team tab's offseason notice: the keeper line with Declare, the
 * commissioner's note and the offseason line in one card over the roster, on the manager's own team. The page then leaves
 * the note out of the strip above and the two lines out of the roster card. A row with nothing to say is left out.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { OFFSEASON_PAUSED, offseasonOpenLine } from "@shared/hosted/seasonMode";
import { Card } from "./DesktopShell";
import { SmallButton, FOCUS } from "./AppShell";
import { KeepersPanel } from "./KeepersPanel";
import { useNoteDismissal, type NoteMeta } from "./LeagueStrip";
import type { PanelCtx } from "./TradesPanel";

function NoticeRow({ label, children, action }: { label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-[46px] items-center gap-2.5 border-b border-border/70 px-5 py-[9px] text-[13px] last:border-b-0">
      <b className="w-[120px] shrink-0 font-semibold">{label}</b>
      <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</span>
      {action}
    </div>
  );
}

export function OffseasonNotice({ ctx, note }: { ctx: PanelCtx; note: NoteMeta | undefined }) {
  const [dismissed, dismiss] = useNoteDismissal(ctx.leagueId, note);
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/legality`], enabled: !!ctx.myFranchiseId, staleTime: 60_000 });
  const offseason = data?.season?.mode === "offseason";
  return (
    <Card className="empty:hidden">
      <KeepersPanel ctx={ctx} hosted={(k) => (
        <NoticeRow label={k.label} action={k.action && <SmallButton onClick={k.onAction}>{k.action}</SmallButton>}>{k.sentence}</NoticeRow>
      )} />
      {note?.body && !dismissed && <NoticeRow label="Commissioner" action={<button type="button" onClick={dismiss} aria-label="Dismiss commissioner's note" className={`shrink-0 text-[13px] font-semibold text-primary hover:underline ${FOCUS}`}>Dismiss</button>}>{note.body}</NoticeRow>}
      {offseason && <NoticeRow label="Offseason">{OFFSEASON_PAUSED} {offseasonOpenLine(data.season)}</NoticeRow>}
    </Card>
  );
}
