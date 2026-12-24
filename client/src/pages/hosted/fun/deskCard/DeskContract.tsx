/**
 * The desktop hosted card's Contract tab in the card's frame: the same read and words as
 * ContractBooks.tsx ContractCardPanel, each season's salary beside Frank's value, then the contract history.
 */
import { useQuery } from "@tanstack/react-query";
import { typeLabelShown } from "@shared/hosted/contractMode";
import { fmtMoney, Loading } from "../AppShell";
import { useFrankValuesToggle, ValuesSwitch } from "../ContractBooks";
import { CardTable, Line, MUTED_LINE, Sec } from "./parts";

export function DeskContract({ leagueId, playerId }: { leagueId: string; playerId: string }) {
  const { data, isLoading } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/contracts/${playerId}/card`] });
  const [show, setShow] = useFrankValuesToggle();
  if (isLoading) return <Loading pad="px-0" />;
  if (!data?.on) return null;
  const unit: string = data.capUnit ?? "$", c = data.contract, on = !!data.values?.on && show;
  const cash = (n: number | null | undefined) => (n == null ? "-" : fmtMoney(n, unit));
  const row = (key: string, label: string, pick: (s: any) => number | null) => ({ key, cells: { label: <b className="font-semibold">{label}</b>, ...Object.fromEntries(data.seasons.map((s: any) => [String(s.season), cash(pick(s))])) } });
  return (
    <>
      <Sec title="Contract" info={on && data.values.note ? <span>{data.values.note}</span> : undefined} right={data.values?.on ? <ValuesSwitch show={show} onChange={setShow} /> : undefined}>
        <div className="px-1 py-3">
          {c ? <><div className="text-[15px] font-semibold">Salary {fmtMoney(c.salary, unit)}, {c.yearsText}</div><div className="mt-0.5 text-[13px] text-muted-foreground">{c.teamName} · {c.term}{typeLabelShown(c.typeLabel) ? ` · ${c.typeLabel}` : ""}</div></>
            : <div className="text-[13px] text-muted-foreground">Not under contract.</div>}
          {data.cutPenalty && <div className="mt-2 text-[13px]">{data.cutPenalty.line}{data.cutPenalty.note ? ` ${data.cutPenalty.note}` : ""}</div>}
        </div>
        <CardTable label="Salary by season" cols={[{ key: "label", label: "Season", w: 130 }, ...data.seasons.map((s: any) => ({ key: String(s.season), label: String(s.season) }))]}
          rows={[row("salary", "Salary", (s) => s.salary), ...(on ? [{ ...row("value", data.values.head, (s) => s.value), tone: "frank" as const }] : [])]} />
      </Sec>
      <Sec title="Contract History">
        {data.history.note && <div className={MUTED_LINE}>{data.history.note}</div>}
        {data.history.items.map((h: any, i: number) => <Line key={i}><span className="w-[110px] flex-none text-[12px] text-muted-foreground">{h.date}</span><b className="w-[130px] flex-none font-semibold">{h.label}</b><span className="min-w-0 flex-1">{h.line}</span></Line>)}
      </Sec>
    </>
  );
}
