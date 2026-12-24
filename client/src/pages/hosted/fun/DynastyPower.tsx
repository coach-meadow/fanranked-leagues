/**
 * Dynasty Power on the League tab: each team's
 * Frank value over its roster for the next three seasons, so a rebuilding team sees where it lands. The desktop card is
 * the Three-Year Total: one bar a team, its three seasons end to end, ranked by their sum.
 * `compact` is the phone's section: one season at a time, picked by a switch, with the table as its fourth choice.
 * Every number and word comes from GET /keeper-outlook?view=power (shared/hosted/keeperBoards.ts dynastyPower); this
 * file lays it out.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DynastyPower, DynastyPowerPayload, PowerPanel, PowerTotal } from "@shared/hosted/keeperBoards";
import { CardRowsSkeleton } from "./Skeletons";
import { FOCUS, Segmented } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { KeyMark, useFramePad } from "./leagueFrame";
import { RankNum, TeamPic, TeamRow, TeamTag, type TeamLinks } from "./teamRows";
import { KEEPER_COST, KEEPER_MUTED, BarKey } from "./keeperChartParts";
import { KeeperTeamBars } from "./KeeperTeamBars";

export const dynastyPowerKey = (leagueId: string) => `/api/hosted/leagues/${leagueId}/keeper-outlook?view=power`;

/** One season: every team high to low on the shared axis, its rank before its name. */
function PowerChart({ panel, max }: { panel: PowerPanel; max: number }) {
  return (
    <KeeperTeamBars bars={panel.bars} summary={panel.summary} rowH={34} labelW={120} right={58} domain={[0, max]} ticks={[0, Math.round(max / 2), max]} nameOf={(b) => `${b.rank}. ${b.name}`} testId={`dynasty-power-${panel.season}`}
      tip={(b) => (<>
        <div><b className="tabular-nums text-foreground">{b.label}</b> <span className="text-muted-foreground">{b.season} value</span></div>
        <div><b className="tabular-nums text-foreground">{b.rankLabel}</b> <span className="text-muted-foreground">of {panel.bars.length}</span></div>
      </>)} />
  );
}

/** The same numbers as a table: each team in next season's order, each season's value with its rank under it. */
function PowerTable({ p }: { p: DynastyPower }) {
  return (
    <div className="overflow-x-auto rounded-[10px] border border-border bg-card" data-testid="dynasty-power-table">
      <table className="w-full min-w-[320px] border-collapse text-[13px] tabular-nums">
        <thead>
          <tr className="bg-secondary text-[11.5px] text-secondary-foreground">
            <th scope="col" className="px-2.5 py-2 text-left font-semibold">{p.heads.team}</th>
            {p.heads.seasons.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-2.5 py-2 text-right font-semibold">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r, i) => (
            <tr key={r.franchiseId} className={`border-t border-border/60 ${i % 2 ? "bg-muted/30" : ""}`}>
              <th scope="row" className={`px-2.5 py-1.5 text-left [overflow-wrap:anywhere] ${r.mine ? "font-bold" : "font-normal"}`}>{r.name}</th>
              {r.cells.map((c) => (
                <td key={c.season} className="whitespace-nowrap px-2.5 py-1.5 text-right">
                  <span className={r.mine ? "font-bold" : ""}>{c.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{c.rankLabel}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The legend: your team against the rest (a viewer without a team sees one series and needs none). */
function Legend({ p }: { p: DynastyPower }) {
  if (!p.rows.some((r) => r.mine)) return null;
  return (
    <span className="flex flex-wrap gap-x-3.5 gap-y-1 text-[12px] text-muted-foreground">
      <span className="inline-flex items-center gap-1.5"><BarKey color={KEEPER_COST} />Your Team</span>
      <span className="inline-flex items-center gap-1.5"><BarKey color={KEEPER_MUTED} />Other Teams</span>
    </span>
  );
}

/** The lines over the charts: where your team lands, and who leads. */
function Lines({ p }: { p: DynastyPower }) {
  if (!p.mine && !p.lead) return null;
  return (
    <div className="text-[13px] leading-snug" data-testid="dynasty-power-lines">
      {p.mine && <div className="font-semibold text-foreground">{p.mine}</div>}
      {p.lead && <div className="text-muted-foreground">{p.lead}</div>}
    </div>
  );
}

/** The phone's section: the switch picks a season's chart or the table. */
function CompactPower({ p }: { p: DynastyPower }) {
  const [view, setView] = useState<string>(String(p.seasons[0]));
  const panel = p.panels.find((x) => String(x.season) === view) ?? null;
  return (
    <>
      <div className="px-4 py-2"><Lines p={p} /></div>
      <Segmented className="mx-4" aria-label="Season" items={[...p.panels.map((x) => ({ key: String(x.season), label: x.title })), { key: "table", label: "Table" }]} value={view} onChange={setView} />
      <div className="px-4 pb-1 pt-2.5">
        {panel ? <><Legend p={p} /><div className="mt-1.5"><PowerChart panel={panel} max={p.max} /></div></> : <PowerTable p={p} />}
      </div>
    </>
  );
}

/** Each season's part of a bar, next season first. */
const SEASON_TONE = ["bg-secondary text-secondary-foreground", "bg-[#5F7AA3] text-white", "bg-[#A9B8D0] text-[#1C3155]"];
/** A part this small a share of the longest bar has no room for its figure (the hover names it). */
const MIN_LABEL_SHARE = 0.06;

/** A team's three seasons end to end, as long as their sum. */
function TotalBar({ t, max }: { t: PowerTotal; max: number }) {
  return (
    <div role="img" aria-label={`${t.cells.map((c) => `${c.season} ${c.label}, ${c.rankLabel}`).join("; ")}.`} className="flex h-5 gap-0.5" style={{ width: `${max > 0 ? (t.amount / max) * 100 : 0}%` }}>
      {t.cells.map((c, i) => c.amount > 0 && (
        <span key={c.season} title={`${c.season}: ${c.label}, ${c.rankLabel}`} className={`min-w-0 basis-0 rounded-[3px] text-center text-[11px] font-normal leading-5 tabular-nums ${SEASON_TONE[i % SEASON_TONE.length]}`} style={{ flexGrow: c.amount }}>{c.amount / max >= MIN_LABEL_SHARE ? c.short : ""}</span>
      ))}
    </div>
  );
}

export function DynastyPowerCard({ leagueId, compact = false, phone = false, logoOf, onTeam }: TeamLinks & { leagueId: string; compact?: boolean; /** The phone League tab's rows: the bar beside the team's picture, the seasons' colors behind the "i". */ phone?: boolean }) {
  const q = useQuery<DynastyPowerPayload>({ queryKey: [dynastyPowerKey(leagueId)], staleTime: 5 * 60_000 });
  const pad = useFramePad();
  if (q.isLoading) return compact ? <CardRowsSkeleton pad="px-4" rows={4} rowH={34} label="Loading Dynasty Power." /> : <Card><CardHead title="Dynasty Power" /><CardRowsSkeleton pad={pad} rows={6} rowH={45} label="Loading Dynasty Power." /></Card>;
  if (!q.data || !q.data.available) return null;
  const p = q.data.power;
  if (compact) {
    return (
      <section aria-label="Dynasty Power" data-testid="dynasty-power">
        <div className="border-t border-border bg-card px-4 pb-1 pt-3"><span className="font-display text-[20px] leading-none">Dynasty Power</span></div>
        <div className="px-4 text-[12px] text-muted-foreground">{p.head}</div>
        {!p.empty && <CompactPower p={p} />}
        <div className="px-4 pb-3 pt-1 text-[12px] leading-snug text-muted-foreground" data-testid="dynasty-power-note">{p.note}</div>
      </section>
    );
  }
  if (!p.empty && !p.totals) return null; // an answer cached before the totals were sent
  const seasonKey = p.seasons.map((s, i) => <KeyMark key={s} className={`h-[11px] w-[11px] rounded-[2px] ${SEASON_TONE[i % SEASON_TONE.length]}`}>{s}</KeyMark>);
  return (
    <Card>
      <CardHead title="Dynasty Power" info={p.empty ? undefined : <>{phone && seasonKey}{p.mine && <b>{p.mine}</b>}{p.lead && <span>{p.lead}</span>}<span>{p.note}</span></>} />
      <section aria-label="Dynasty Power" className="@container" data-testid="dynasty-power">
        {p.empty || !p.totals ? <div className={`${pad} py-4 text-[13px] text-muted-foreground`} data-testid="dynasty-power-note">{p.note}</div> : (<>
          {phone ? p.totals.rows.map((t) => (
            <TeamRow key={t.franchiseId} mine={t.mine}>
              <RankNum n={t.rank} />
              <TeamPic id={t.franchiseId} name={t.name} size={30} logoOf={logoOf} onTeam={onTeam} />
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  {onTeam ? <button type="button" data-no-touch-target onClick={() => onTeam(t.franchiseId)} className={`text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere] ${FOCUS}`}>{t.name}</button> : <span className="font-semibold leading-tight text-primary">{t.name}</span>}
                  <b className="shrink-0 font-bold tabular-nums">{t.label}</b>
                </div>
                <TotalBar t={t} max={p.totals!.max} />
              </div>
            </TeamRow>
          )) : p.totals.rows.map((t) => (
            <TeamRow key={t.franchiseId} mine={t.mine} className="flex-wrap @xl:flex-nowrap">
              <RankNum n={t.rank} />
              <TeamTag id={t.franchiseId} name={t.name} logoOf={logoOf} onTeam={onTeam} className="flex-1 @xl:w-[166px] @xl:flex-none" />
              <div className="order-last basis-full @xl:order-none @xl:min-w-0 @xl:flex-1 @xl:basis-0"><TotalBar t={t} max={p.totals!.max} /></div>
              <b className="font-bold w-[54px] shrink-0 text-right tabular-nums">{t.label}</b>
            </TeamRow>
          ))}
          {!phone && <div className={`flex flex-wrap gap-x-4 gap-y-1 border-t border-border/70 py-[9px] text-[12px] text-muted-foreground ${pad}`}>
            {p.seasons.map((s, i) => <span key={s} className="inline-flex items-center gap-1.5"><i aria-hidden className={`inline-block h-[11px] w-[11px] rounded-[2px] ${SEASON_TONE[i % SEASON_TONE.length]}`} />{s}</span>)}
          </div>}
        </>)}
      </section>
    </Card>
  );
}
