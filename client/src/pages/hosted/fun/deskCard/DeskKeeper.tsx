/**
 * The desktop hosted card's Keeper Outlook: the four figures, the next four
 * seasons as a line over its likely range (his keeper cost beside it where the league prices keepers), and the seasons
 * in a table. Every number and word comes from GET /keeper-outlook (shared/hosted/keeperOutlook.ts).
 */
import { useQuery } from "@tanstack/react-query";
import type { KeeperOutlookPayload } from "@shared/hosted/keeperOutlook";
import { Loading, LoadError } from "../AppShell";
import { CostValueChart, keeperOutlookKey, LegendKey } from "../KeeperOutlook";
import { toneText } from "../keeperTone";
import { CardTable, Figures, MUTED_LINE, Sec, type TableCol } from "./parts";

export function DeskKeeper({ leagueId, playerId }: { leagueId: string; playerId: string }) {
  const q = useQuery<KeeperOutlookPayload>({ queryKey: [keeperOutlookKey(leagueId, playerId)], staleTime: 5 * 60_000 });
  if (q.isLoading) return <Loading pad="px-0" />;
  if (q.error) return <LoadError pad="px-0" error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  if (!d || !d.available || !("player" in d)) return <Sec title="Keeper Outlook"><div className={MUTED_LINE}>No keeper outlook for him here. It shows for a player on a roster in a league that keeps players.</div></Sec>;
  const p = d.player, priced = d.kind !== "values";
  const w = priced ? "20%" : "33.33%";
  const cols: TableCol[] = [{ key: "season", label: "Season", w, right: false }, ...(priced ? [{ key: "cost", label: "Keeper Cost", w, right: true }] : []), { key: "value", label: "Proj $", w, right: true }, { key: "range", label: "Likely Range", w, right: true }, ...(priced ? [{ key: "surplus", label: "Keeper Surplus", w, right: true }] : [])];
  return (
    <>
      <Figures items={p.tiles.map((t) => ({ ...t, tone: t.key === "value" ? "pos" as const : t.tone }))} />
      <Sec title={priced ? "Cost vs Value, Next Four Seasons" : "Value, Next Four Seasons"} info={<>
        <span className="inline-flex items-center gap-1.5"><LegendKey kind="value" />Proj $</span>
        <span className="inline-flex items-center gap-1.5"><LegendKey kind="range" />Likely Range, Frank's 25th to 75th percentile</span>
        {priced && <span className="inline-flex items-center gap-1.5"><LegendKey kind="cost" />Keeper Cost</span>}
        {p.hint && <span>{p.hint}</span>}
      </>}>
        <div className="pt-2.5"><CostValueChart p={p} priced={priced} every /></div>
      </Sec>
      <Sec title="Season by Season">
        <CardTable label="Keeper outlook by season" cols={cols} rows={p.seasons.map((s) => ({ key: String(s.season), cells: {
          season: <b className="font-semibold">{s.season}</b>,
          cost: <>{s.cost.label}{s.cost.amountLabel && <span className="block text-[12px] text-muted-foreground">{s.cost.amountLabel}</span>}</>,
          value: { v: s.valueLabel, cls: "font-semibold text-primary" }, range: s.rangeLabel, surplus: { v: s.surplusLabel, cls: `font-semibold ${toneText(s.tone)}` },
        } }))} />
      </Sec>
    </>
  );
}
