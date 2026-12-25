/** The contract offseason's dates drawn to the calendar: what is open now in
 *  green, what is ahead in navy, what is over in grey, and today marked. Each date's rule is behind the card's "i".
 */
import { useMemo } from "react";
import { usePlotSize } from "@/hooks/usePlotSize";
import { clientNow } from "@/lib/sampleMode";
import { textMeasurer } from "@/lib/textWidth";
import type { ContractCalendar } from "@shared/hosted/contractOffseason";
import { etDate, fmtIsoMonthDay } from "@shared/hosted/etTime";
import { Card, CardHead } from "../DesktopShell";
import { offseasonLine } from "./offseasonLine";

const ROW = 40, TOP = 22;

export function OffseasonCalendar({ calendar, line }: { calendar: ContractCalendar; /** The server's sentence, where no card below says it. */ line?: string | null }) {
  const [box, w] = usePlotSize(120);
  const measure = useMemo(() => textMeasurer(), []);
  const today = etDate(clientNow());
  const plot = useMemo(() => offseasonLine(calendar.phases, today, w, (t) => measure(t, "600", 13)), [calendar.phases, today, w, measure]);
  const h = TOP + plot.rows * ROW + 14;
  const y = (row: number) => TOP + row * ROW;
  const fill = (state: string) => (state === "now" ? "fill-primary" : state === "past" ? "fill-[#C3CBD6] dark:fill-[#5C6B85]" : "fill-secondary dark:fill-[#8FA6C9]");
  return (
    <Card>
      <CardHead title="Contract Offseason" right={line ? <span className="text-[12.5px] text-muted-foreground">{line}</span> : undefined}
        info={calendar.phases.map((p) => <span key={p.key}><b>{p.label}</b> {p.help}</span>)} />
      <div className="px-5 pb-1 pt-1">
        <div ref={box} className="relative" style={{ height: h }}>
          <svg width={w} height={h} className="absolute inset-0 text-[13px]" role="img" aria-label={`Offseason dates: ${calendar.phases.map((p) => `${p.label}, ${p.when}`).join("; ")}`}>
            {plot.months.map((m) => <g key={m.x}><line x1={m.x} x2={m.x} y1={8} y2={h - 26} className="stroke-border" /><text x={m.x + 5} y={h - 8} className="fill-muted-foreground text-[12px]">{m.label}</text></g>)}
            {plot.items.map((it) => {
              const cy = y(it.row);
              const words = `${it.phase.label}, ${it.phase.when}`;
              return (
                <g key={it.phase.key}>
                  {it.x2 == null ? <circle cx={it.x} cy={cy} r={8} className={fill(it.phase.state)} /> : <rect x={it.x} y={cy - 8} width={Math.max(8, it.x2 - it.x)} height={16} rx={3} className={fill(it.phase.state)} />}
                  <text x={it.labelX} y={cy + 4.5} textAnchor={it.before ? "end" : "start"} className={it.inside ? "fill-white font-semibold" : it.phase.state === "now" ? "fill-foreground font-semibold" : "fill-muted-foreground"}>{words}</text>
                </g>
              );
            })}
            {plot.today && <g><line x1={plot.today.x} x2={plot.today.x} y1={2} y2={h - 26} strokeWidth={2} className="stroke-foreground" /><text x={plot.today.x + 6} y={y(plot.today.row) + 4.5} className="fill-foreground font-semibold">Today, {fmtIsoMonthDay(today)}</text></g>}
          </svg>
        </div>
      </div>
    </Card>
  );
}
