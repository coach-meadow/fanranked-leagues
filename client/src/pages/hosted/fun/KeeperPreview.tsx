/**
 * The Keeper Preview panel: the kept-salary meter, the roster
 * with each player's cost now and for the next three seasons, the math for the picked row, and the warnings. The
 * model comes from shared/hosted/keeperPreview.ts (buildKeeperPreview); this component renders it and keeps only
 * which row is picked. Team colors come from the site palette (getTeamColors), the badge from TeamBadge.
 */
import { TeamBadge } from "@/components/ui/team-badge";
import { getTeamColors } from "@/lib/team-colors";
import { useMemo, useState } from "react";
import { FOCUS } from "./AppShell";
import { buildKeeperPreview, type KeeperPreviewModel, type PreviewPlayer, type DraftKind } from "@shared/hosted/keeperPreview";

/**
 * The later seasons' header and cells by column: the third is desktop only, and the last one showing (the second on a
 * phone, the third from 481px) ends 14px from the border like the head.
 */
const seasonCellCls = (i: number) => (i === 2 ? "hidden pr-3.5 min-[481px]:table-cell" : i === 1 ? "pr-3.5 min-[481px]:pr-1.5" : "");

export function KeeperPreview({ model, sub, selected, onSelect, onKeep, head }: {
  model: KeeperPreviewModel;
  /** "A sample 2027 team", or the team being previewed. */
  sub: string;
  selected: string | null;
  onSelect: (playerId: string) => void;
  onKeep: (playerId: string, keep: boolean) => void;
  /** League Settings: the team switch for the commissioner, under the head. */
  head?: React.ReactNode;
}) {
  const sel = model.rows.find((r) => r.playerId === selected) ?? model.rows[0];
  const m = model.meter;
  const color = (mlb: string | null) => getTeamColors(mlb ?? "", "baseball").bg;
  return (
    // Nothing clips the panel: the navy head rounds its own top corners to follow the border.
    <div className="rounded-[10px] border border-border bg-background" aria-label="Keeper Preview">
      <div className="flex flex-wrap items-baseline justify-between gap-2.5 rounded-t-[9px] bg-[hsl(215_50%_22%)] px-3.5 py-3 text-white">
        <span className="font-display text-[24px] leading-none">Keeper Preview</span><span className="text-[12px] opacity-80">{sub}</span>
      </div>
      <div className="grid gap-3 px-3.5 py-3">
        {head}
        <div className="grid gap-1.5">
          <div className="flex justify-between gap-2.5 text-[13px] tabular-nums"><span>{m.label}</span><span><b className="text-[20px] font-extrabold">{m.value}</b>{m.of && <> of {m.of}</>}</span></div>
          {m.kind === "salary" && (
            <div className="flex h-2.5 overflow-hidden rounded-[5px] bg-muted" role="img" aria-label={`Keepers use ${m.value} of ${m.of}`}>
              {m.bar.map((b) => <i key={b.playerId} className="block h-full" style={{ width: `${b.pct}%`, background: m.over ? "hsl(var(--destructive))" : color(b.mlb) }} />)}
            </div>
          )}
          {m.legend.length > 0 && (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {m.legend.map((l) => <span key={l.playerId} className="inline-flex items-center gap-1.5">{m.kind === "salary" && <i className="inline-block h-2 w-2 rounded-[2px]" style={{ background: color(l.mlb) }} />}{l.label}</span>)}
            </div>
          )}
          {m.room && <div className="flex justify-between gap-2.5 text-[13px] tabular-nums"><span>{m.room.label}</span><span><b className="text-[20px] font-extrabold">{m.room.value}</b></span></div>}
          {model.saveProblem && <div role="alert" className="rounded-md border border-destructive bg-destructive/10 px-2.5 py-[7px] text-[12px] font-semibold text-destructive">{model.saveProblem}</div>}
          {model.nextDraftNote && <div className="rounded-md bg-muted px-2.5 py-[7px] text-[12px] text-foreground">{model.nextDraftNote}</div>}
          {model.warnings.map((w) => <div key={w} className="rounded-md bg-destructive/10 px-2.5 py-[7px] text-[12px] font-semibold text-destructive">{w}</div>)}
        </div>
        <div className="-mx-3.5">
          <table className="w-full table-fixed border-collapse text-[13px] tabular-nums">
            {/* On a phone the third season is hidden, so the second (i === 1) is the last column: it takes the 14px end padding. */}
            <colgroup><col /><col className="w-[46px] min-[481px]:w-[52px]" /><col className="w-[46px] min-[481px]:w-[52px]" /><col className="w-[54px] min-[481px]:w-[52px]" /><col className="hidden w-[52px] min-[481px]:table-column" /></colgroup>
            <thead><tr className="border-b border-border text-[11px] font-bold text-muted-foreground">
              <th className="whitespace-nowrap py-1.5 pl-3.5 pr-1.5 text-left">{model.playerHead}</th>
              <th className="whitespace-nowrap px-1.5 py-1.5 text-right">{model.baseSeason}</th>
              {model.seasons.map((y, i) => <th key={y} className={`whitespace-nowrap px-1.5 py-1.5 text-right ${seasonCellCls(i)}`}>{y}</th>)}
            </tr></thead>
            <tbody>
              {model.rows.map((r) => {
                const on = r.playerId === sel?.playerId;
                return (
                  <tr key={r.playerId} onClick={() => onSelect(r.playerId)} className={`cursor-pointer border-b border-border ${on ? "bg-primary/5" : "hover:bg-muted/40"} ${r.keep ? "" : "[&>td:not(:first-child)]:text-muted-foreground"}`}>
                    <td className={`py-1.5 pl-3.5 pr-1.5 text-left ${on ? "shadow-[inset_3px_0_0_hsl(var(--primary))]" : ""}`}>
                      <span className="flex items-center gap-1.5 whitespace-nowrap">
                        {/* Every player stays in a dynasty league with no keeper count: each box is checked and locked. */}
                        <input type="checkbox" className="h-4 w-4 shrink-0 accent-[hsl(var(--primary))] disabled:opacity-60" aria-label={`Keep ${r.name}`} checked={r.keep} disabled={model.keepAll} onClick={(e) => e.stopPropagation()} onChange={(e) => { onKeep(r.playerId, e.target.checked); onSelect(r.playerId); }} />
                        {/* The name picks the row by keyboard: Enter or Space clicks it, and the click bubbles to the row's onClick. */}
                        <button type="button" aria-pressed={on} data-no-touch-target className={`rounded-sm text-left font-bold ${FOCUS}`}>{r.name}</button>{r.mlb && <TeamBadge team={r.mlb} />}
                      </span>
                      <span className="ml-[22px] block text-[11px] text-muted-foreground">{r.how}{r.chip && <> <span className="inline-block rounded-full bg-primary/10 px-1.5 py-px align-[1px] text-[11px] font-bold text-primary">{r.chip}</span></>}</span>
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-1.5 text-right">{r.start}</td>
                    {r.cells.map((c, i) => <td key={i} className={`whitespace-nowrap px-1.5 py-1.5 text-right ${seasonCellCls(i)}`}>{c.out ? <span className="inline-block rounded-full bg-destructive/10 px-1.5 py-px text-[11px] font-bold text-destructive">{c.label}</span> : c.label}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {sel && (
          <div className="grid gap-[3px] rounded-lg bg-muted/50 px-3 py-2.5 text-[12.5px] tabular-nums">
            <div className="mb-1 flex items-center gap-1.5 font-bold"><span>{sel.name}</span>{sel.mlb && <TeamBadge team={sel.mlb} />}</div>
            <div className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-baseline gap-2"><span>{model.baseSeason}</span><span className="text-muted-foreground">{sel.joined}</span><b className="font-extrabold">{sel.start}</b></div>
            {sel.lines.map((l) => <div key={l.season} className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-baseline gap-2"><span>{l.season}</span><span className="text-muted-foreground">{l.math}</span><b className="font-extrabold">{l.end}</b></div>)}
          </div>
        )}
        <div className="text-[11px] text-muted-foreground">{model.foot}</div>
      </div>
    </div>
  );
}

/**
 * The panel with its own state: which row is picked and which boxes the viewer checked (a what-if; it never declares
 * keepers). The model is rebuilt from the settings being edited on every change.
 */
export function KeeperPreviewPanel({ keepers, players, baseSeason, draft, budget, rounds, sample = false, keepAll = false, saveProblem = null, lastDraft = null, sub, head }: {
  /** settings.keepers being edited. */
  keepers: any;
  players: PreviewPlayer[];
  baseSeason: number;
  /** Null when no draft is made (the wizard's rosters by hand, or a draft decided later). */
  draft: DraftKind | null;
  budget: number;
  rounds?: number | null;
  sample?: boolean;
  /** Every player stays (keeperPreview.keepsEveryPlayer). */
  keepAll?: boolean;
  /** League Settings: why Save is off for the keeper rules as edited. */
  saveProblem?: string | null;
  /** League Settings: the last, finished startup draft's format when the next one is not decided (KeeperPreviewRoster.lastDraft). */
  lastDraft?: DraftKind | null;
  sub: string;
  head?: React.ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const roster = useMemo(() => players.map((p) => (p.playerId in keep ? { ...p, keep: keep[p.playerId] } : p)), [players, keep]);
  const model = useMemo(() => buildKeeperPreview({ keepers }, roster, { baseSeason, draft, budget, rounds, sample, keepAll, saveProblem, lastDraft }), [keepers, roster, baseSeason, draft, budget, rounds, sample, keepAll, saveProblem, lastDraft]);
  return <KeeperPreview model={model} sub={sub} head={head} selected={selected} onSelect={setSelected} onKeep={(id, v) => setKeep((k) => ({ ...k, [id]: v }))} />;
}
