/**
 * Notes and Alerts over the desktop Team tab: the viewer's roster alert, which opens its
 * words under the row, the moves used, your keepers' deadline, the commissioner's note and the day's MLB games, in one row. The alert and the
 * moves are LegalityPanel's lines (legalityNoticeLines), the games LeagueStrip's.
 */
import { useState } from "react";
import { X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { FOCUS } from "./AppShell";
import { LiveAgo, liveGamesLine, useNoteDismissal } from "./LeagueStrip";
import { KeepersPanel, useKeepersLineOn } from "./KeepersPanel";
import type { PanelCtx } from "./TradesPanel";
import { legalityNoticeLines } from "./LegalityPanel";

export function TeamNoticeBar({ meta, ctx, myFranchiseId }: { meta: any; ctx: PanelCtx; /** The viewer's team while it is the one on screen, else null: a rival's roster has no alert and no Keepers line of yours. */ myFranchiseId: string | null }) {
  const { league } = meta;
  const [dismissed, dismiss] = useNoteDismissal(league.id, meta.note);
  const [open, setOpen] = useState(false);
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/legality`], enabled: !!myFranchiseId, staleTime: 60_000 });
  const n = legalityNoticeLines(data, myFranchiseId);
  const note = meta.note?.body && !dismissed ? meta.note.body : null;
  // The close button stays with the note's last word.
  const lastWord = note ? note.search(/\S{1,24}\s*$/) : 0;
  const keepers = useKeepersLineOn(ctx) && !!myFranchiseId;
  const games = liveGamesLine(meta, league.state);
  const alerts = (n?.reserve?.lines.length ?? 0) + (n?.fix ? 1 : 0);
  const moves = n?.budgetLine?.replace(" moves used", " used").replace(/\.$/, "");
  if (!alerts && !moves && !n?.offseason && !note && !games && !keepers) return null;
  return (
    <div className="mb-4 rounded-[10px] border border-secondary bg-background text-[13px] leading-[19px]" data-testid="team-notices">
      <div className="flex flex-wrap items-start gap-x-[22px] gap-y-1 px-5 py-[9px]">
        {alerts > 0 && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`shrink-0 font-semibold text-destructive hover:underline ${FOCUS}`}>{alerts} Roster Alert{alerts === 1 ? "" : "s"} <span aria-hidden className="text-[11px]">{open ? "▴" : "▾"}</span></button>}
        {moves && <span className="shrink-0"><b className="font-semibold">Moves</b> {moves}</span>}
        {keepers && <KeepersPanel ctx={ctx} hosted={(k) => <span><b className="font-semibold">{k.label}</b> {k.sentence}{k.action && <button type="button" data-no-touch-target="" onClick={k.onAction} className={`ml-2 font-semibold text-primary hover:underline ${FOCUS}`}>{k.action}</button>}</span>} />}
        {n?.offseason && <span>{n.offseason}</span>}
        <span className="min-w-[240px] flex-1">
          {note && <><b className="font-semibold">Commissioner</b> <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note.slice(0, lastWord)}</span><span className="whitespace-nowrap">{note.slice(lastWord)}
            <button type="button" data-no-touch-target="" onClick={dismiss} aria-label="Dismiss commissioner's note" title="Dismiss" className={`ml-1.5 inline-flex h-[18px] w-[18px] items-center justify-center rounded align-[-4px] text-muted-foreground hover:bg-muted hover:text-foreground ${FOCUS}`}><X className="h-3.5 w-3.5" aria-hidden /></button></span></>}
        </span>
        {games && (games.kind === "live"
          ? <span className="flex shrink-0 items-center gap-1.5 font-semibold text-primary"><span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-primary" />Live, {games.detail} <LiveAgo at={games.at} /></span>
          : <span className="shrink-0 text-muted-foreground">{games.text} <LiveAgo at={games.at} /></span>)}
      </div>
      {open && alerts > 0 && (
        <div role="alert" className="rounded-b-[9px] border-t border-border bg-destructive/5 px-5 py-2.5">
          {n!.reserve?.lines.map((l) => <div key={l.key}><b className="font-semibold">{l.text}</b></div>)}
          {n!.reserve && <div className="text-muted-foreground">{n!.reserve.fix}</div>}
          {n!.fix && <div className={n!.reserve ? "mt-1.5" : ""}><b className="font-semibold">Your roster needs a fix.</b> {n!.fix.issues} {n!.fix.consequence}</div>}
        </div>
      )}
    </div>
  );
}
