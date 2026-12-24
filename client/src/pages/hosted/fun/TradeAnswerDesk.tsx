/**
 * Accept This Trade on desktop: the deal and what happens next on the left; when
 * the roster is over its limit, the players who could go on the right, hitters and pitchers in their own tables with
 * every category in a column. With room to spare it is the deal's two sides across. AcceptSheet holds the state.
 */
import type { TradeDollars } from "@shared/hosted/trades";
import { isPitcherOnlyPos } from "@shared/hosted/rosterSlots";
import type { DropCandidate } from "./AcceptSheet";
import { Loading, SmallButton } from "./AppShell";
import { FrameBand } from "./leagueFrame";
import { deskCats, DealSides, NavyDialog, slotCol, StatTable, useNameWidth, useStatWidth, type DeskPlayer } from "./tradeDesk";
import { CheckRow } from "./TradeDealCard";

/** Each player who could be dropped, with his season line; without one he still shows, as a hitter or pitcher by position. */
export function dropRows(candidates: readonly DropCandidate[], lines: { players?: any[] } | null | undefined): DeskPlayer[] {
  const byId = new Map<string, any>((lines?.players ?? []).map((p) => [p.playerId, p]));
  return candidates.map((c) => {
    const l = byId.get(c.playerId);
    return { ...c, pitcher: l?.pitcher ?? isPitcherOnlyPos(c.positions), stats: l?.stats ?? null, line: l?.line ?? null };
  });
}

export function AcceptDesk({ deal, teams, me, checking, problems, need, after, max, candidates, loading, lines, picked, onPick, steps, ready, confirm, onSubmit, onClose }: {
  deal: TradeDollars | null; teams: readonly { id: string; name: string; logoUrl?: string | null }[]; me: string | null;
  /** The roster check has not answered yet. */ checking: boolean; problems: string[];
  need: number; after?: number; max?: number; candidates: readonly DropCandidate[]; loading: boolean; lines: any;
  picked: readonly string[]; onPick: (id: string) => void; steps: readonly string[]; ready: boolean; confirm: string; onSubmit: () => void; onClose: () => void;
}) {
  const rows = dropRows(candidates, lines);
  const cats = deskCats(lines?.hitCats, lines?.pitCats);
  const statW = useStatWidth(rows, cats, { pad: 12, min: 44 });
  const nameW = useNameWidth(rows, true);
  const dropping = need > 0;
  const pick = { on: (id: string) => picked.includes(id), toggle: onPick, round: need === 1, off: (id: string) => need > 1 && picked.length >= need && !picked.includes(id), label: (p: DeskPlayer) => `Drop ${p.name}` };
  const left = (
    <div className={`grid content-start gap-3 ${dropping ? "p-4" : "px-5 py-4"}`}>
      {deal && <DealSides deal={deal} teams={teams} me={me} stacked={dropping} />}
      {checking && <div className="text-muted-foreground">Checking your roster.</div>}
      {problems.length > 0 && <div className="txf">{problems.map((t, i) => <CheckRow key={i} tone="block" text={t.charAt(0).toUpperCase() + t.slice(1)} />)}</div>}
      <div className="rounded-[9px] bg-muted/60 px-3.5 py-3">
        <b className="font-semibold">What Happens Next</b>
        <ol className="mt-1.5 grid list-inside list-decimal gap-0.5">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        <div className="mt-1.5 text-muted-foreground">Accepting can&apos;t be undone.</div>
      </div>
    </div>
  );
  return (
    <NavyDialog title="Accept This Trade" info={dropping ? <p>Players in the minors and on the IL don&apos;t count against the active limit.</p> : undefined} onClose={onClose} width={dropping ? 1240 : 860} bodyClass={dropping ? "min-[1100px]:!overflow-hidden" : ""}
      foot={<><SmallButton className="ml-auto" variant="outline" onClick={onClose}>Cancel</SmallButton><SmallButton disabled={!ready} onClick={onSubmit}><span data-testid="accept-confirm">{confirm}</span></SmallButton></>}>
      {!dropping ? left : (
        <div className="grid min-h-0 min-[1100px]:h-[min(760px,calc(100dvh_-_170px_-_var(--fr-ad-footer-h,0px)))] min-[1100px]:grid-cols-[clamp(300px,27vw,372px)_minmax(0,1fr)]">
          <div className="min-h-0 border-border min-[1100px]:overflow-y-auto min-[1100px]:border-r">{left}</div>
          <div className="min-h-0 min-w-0 min-[1100px]:overflow-y-auto" role={need === 1 ? "radiogroup" : "group"} aria-label={`Drop ${need} to fit`}>
            <FrameBand className="!text-[13px]"><span className="mr-auto">Drop {need} Player{need === 1 ? "" : "s"} to Fit</span>{after != null && max != null && <span>{after} of {max} active</span>}</FrameBand>
            {loading && <Loading pad="px-5" />}
            {rows.some((p) => !p.pitcher) && <StatTable head="Hitter" rows={rows.filter((p) => !p.pitcher)} leads={[slotCol(50)]} cats={cats.hit} statW={statW} span={cats.span} nameW={nameW} pick={pick} plainHead />}
            {rows.some((p) => p.pitcher) && <div className="border-t border-border"><StatTable head="Pitcher" rows={rows.filter((p) => p.pitcher)} leads={[slotCol(50)]} cats={cats.pit} statW={statW} span={cats.span} nameW={nameW} pick={pick} plainHead /></div>}
          </div>
        </div>
      )}
    </NavyDialog>
  );
}
