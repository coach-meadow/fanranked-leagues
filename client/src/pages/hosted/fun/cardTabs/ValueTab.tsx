/**
 * The league player card's Value tab: what he is worth, now and later. It merges
 * the old Value Trend and Frank's seven-year window: four tiles (his season value in this league, Frank's next season,
 * Frank's seven-year total, the win-now share), his past seasons and Frank's next seven as bars, Season by Season, and
 * the in-season rolling value (the card's own chart, passed in as `inSeason`).
 *
 * Its reads: the profile the card already holds (his season value, rate, net and age), the Career read (each MLB
 * season he played, priced in this league's settings: the source's careerUrl) and Frank's seven seasons priced in this
 * league's settings (the source's frankUrl; Frank's standard dollars where the league's settings cannot be read, and
 * the note says so). Every figure and word comes from shared/hosted/cardValue.ts valueTabOf.
 */
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { valueTabOf, type CardFrankRead, type CareerSeasonValue, type ValueBar } from "@shared/hosted/cardValue";
import { etToday, Loading, LoadError } from "../AppShell";
import { CardHead, CardNote, CardTile, CardTiles, TABLE, TD, TH } from "./parts";

/** The tallest bar, in pixels. */
const BAR_PX = 130;

/** The tab's two reads and what it draws from them with the card's profile. */
export function useCardValue(d: any, careerUrl: string, frankUrl: string) {
  const careerQ = useQuery<{ seasons: CareerSeasonValue[] }>({ queryKey: [careerUrl], staleTime: 10 * 60_000 });
  const frankQ = useQuery<CardFrankRead>({ queryKey: [frankUrl], staleTime: 10 * 60_000 });
  const v = d?.values ?? null;
  const model = valueTabOf({
    season: v ? { year: d?.statsSeason ?? d?.trend?.year ?? null, dollars: v.dollars, rank: v.rank ?? null, rate: v.rate ?? null, net: v.net ?? null } : null,
    career: careerQ.data?.seasons ?? [],
    frank: frankQ.data ?? null,
    ageNow: d?.player?.age ?? null,
    today: etToday(),
  });
  const loading = careerQ.isLoading || frankQ.isLoading;
  return { careerQ, frankQ, model, loading };
}

export function ValueTab({ d, careerUrl, frankUrl, inSeason }: { d: any; careerUrl: string; frankUrl: string; inSeason: ReactNode }) {
  const { careerQ, frankQ, model, loading } = useCardValue(d, careerUrl, frankUrl);
  return (
    <div className="flex flex-col gap-[18px]" data-testid="card-tab-value">
      <CardTiles>{model.tiles.map((t) => <CardTile key={t.label} label={t.label} value={t.value} sub={t.sub} tone={t.tone} />)}</CardTiles>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-col gap-2.5 lg:flex-[1.2_1_0%]">
          <CardHead title="Past and Future Value" note="gray: actual · green: Projected" />
          {frankQ.error && <LoadError pad="px-0" error={frankQ.error} retry={() => frankQ.refetch()} />}
          {careerQ.error && <LoadError pad="px-0" error={careerQ.error} retry={() => careerQ.refetch()} />}
          {model.bars.length ? <Bars bars={model.bars} /> : loading ? <Loading pad="px-0" /> : <CardNote>No seasons to draw yet: he has no MLB season priced here and no projection.</CardNote>}
          {inSeason}
        </div>
        <div className="flex min-w-0 flex-col gap-2 lg:flex-[1_1_0%]">
          <CardHead title="Season by Season" />
          <div className="overflow-x-auto">
            <table className={TABLE}>
              <thead><tr><th scope="col" className={`${TH} w-[16%] !text-left`}>Season</th><th scope="col" className={`${TH} w-[18%] !text-left`}>Source</th><th scope="col" className={`${TH} w-[18%]`}>Value</th><th scope="col" className={`${TH} w-[18%]`}>Rank</th><th scope="col" className={`${TH} w-[30%]`}>Middle Half</th></tr></thead>
              <tbody>
                {model.rows.map((r) => (
                  <tr key={`${r.source}${r.season}`} className={r.source === "Projected" ? "text-primary" : undefined}>
                    <td className={`${TD} !text-left font-semibold`}>{r.season}</td>
                    <td className={`${TD} !text-left`}>{r.source}</td>
                    <td className={`${TD} font-bold`}>{r.value}</td>
                    <td className={TD}>{r.rank}</td>
                    <td className={`${TD} whitespace-nowrap`}>{r.middle}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {model.rows.length === 0 && (loading ? <Loading pad="px-0" /> : <CardNote>No seasons yet.</CardNote>)}
          <CardNote>{model.note}</CardNote>
        </div>
      </div>
    </div>
  );
}

/** Past seasons in gray (the newest darker), Frank's in green (the first darker), each with its dollars, season and age. */
function Bars({ bars }: { bars: ValueBar[] }) {
  const top = Math.max(1, ...bars.map((b) => b.dollars));
  return (
    <div className="flex items-end gap-1.5" role="img" aria-label={bars.map((b) => `${b.season} ${b.kind === "frank" ? "Projected" : "actual"} ${b.text}`).join(", ")}>
      {bars.map((b) => (
        <div key={`${b.kind}${b.season}`} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" style={{ height: BAR_PX + 52 }}>
          <span className="text-[11px] font-bold tabular-nums">{b.text}</span>
          <div className={`w-[70%] rounded-t ${b.kind === "frank" ? (b.latest ? "bg-[#2F6A1A]" : "bg-primary") : b.latest ? "bg-[#8A93A6]" : "bg-[#C3C9D6]"}`} style={{ height: Math.max(2, Math.round((Math.max(b.dollars, 0) / top) * BAR_PX)) }} />
          <span className="text-[11px] font-semibold tabular-nums">{b.season}</span>
          <span className="text-[10px] text-muted-foreground">{b.age != null ? `age ${b.age}` : ""}</span>
        </div>
      ))}
    </div>
  );
}
