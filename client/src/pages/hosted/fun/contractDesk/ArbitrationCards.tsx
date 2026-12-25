/**
 * Arbitration on the desktop's My Team tab: every other team at once with a minus and a plus on
 * each player, my budget as boxes a team beside it, and after the close each raise drawn onto the salary it joined. The
 * read and the write are ../ArbitrationPanel.tsx's useArbitration, the same the phone runs.
 */
import { useState } from "react";
import { allocationSteps, owedTotal, spentOnTeam, type Allocation, type ArbitrationSettings } from "@shared/hosted/arbitration";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { fmtMoney } from "../AppShell";
import { arbitrationActLabel, type useArbitration } from "../ArbitrationPanel";
import { FILL_SALARY, pctOf, PlayerLine, RowButton, SplitBar, TextButton } from "../contractLook";
import { Card, CardHead } from "../DesktopShell";
import { MY_ROW } from "../leagueFrame";
import { PlayerName } from "../PlayerCard";
import { smallInputCls } from "../Sheet";

export type ArbitrationDesk = ReturnType<typeof useArbitration>;
const SHORT = 3;
/** "3 Years, 2025 to 2027" as "'25 to '27". */
const shortTerm = (term: string) => String(term ?? "").replace(/^\d+ Years?, /, "").replace(/\b20(\d\d)\b/g, "'$1");

const ArbInfo = ({ data }: { data: any }) => <>{data.budgetLine && <span>{data.budgetLine}</span>}{data.owedLine && <span>{data.owedLine}</span>}<span>{data.help}</span>{(data.rules ?? []).map((r: string) => <span key={r}>{r}</span>)}</>;

export function ArbitrationBoard({ arb, settings }: { arb: ArbitrationDesk; settings: ArbitrationSettings }) {
  const { data, teams, unit, draft, setDraft, busy, put } = arb;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // The steps up and down are the shared rule's, so a plus that would break a limit is off before it is tried.
  const me: string = data.teamId ?? "";
  const mine: Allocation[] = teams.flatMap((t) => t.players.filter((p: any) => p.mine > 0).map((p: any) => ({ fromFranchiseId: me, playerId: p.playerId, amount: p.mine })));
  const owner = new Map<string, string>(teams.flatMap((t) => t.players.map((p: any) => [p.playerId, t.teamId] as [string, string])));
  const stepper = data.mode === "allocation" && !!me;
  const budget = data.mode !== "commissioner" && me;
  const control = (p: any) => {
    if (!data.canAllocate) return <b className={`text-[14px] tabular-nums ${p.mine ? "text-primary" : "text-muted-foreground"}`}>{fmtMoney(p.mine, unit)}</b>;
    if (!stepper) {
      return (
        <span className="inline-flex items-center gap-1.5">
          <input type="number" min={0} aria-label={`Dollars on ${p.name}`} className={`${smallInputCls} w-16 text-right`} value={draft[p.playerId] ?? (p.mine ? String(p.mine) : "")} placeholder="0" onChange={(e) => setDraft((d) => ({ ...d, [p.playerId]: e.target.value }))} />
          <RowButton disabled={busy} onClick={() => { void put(p.playerId, p.mine); }}>{arbitrationActLabel(data.mode)}</RowButton>
        </span>
      );
    }
    const step = allocationSteps(settings, mine, { fromFranchiseId: me, playerId: p.playerId }, (id) => owner.get(id) ?? null);
    return (
      <span className="inline-flex items-center gap-[3px]">
        <RowButton label={`One dollar less on ${p.name}`} className="w-6 px-0" disabled={busy || !step.less} onClick={() => { void put(p.playerId, p.mine, step.down); }}>-</RowButton>
        <b className={`min-w-[32px] text-center text-[15px] tabular-nums ${p.mine ? "text-primary" : "text-muted-foreground"}`}>{fmtMoney(p.mine, unit)}</b>
        <RowButton label={`One dollar more on ${p.name}`} className="w-6 px-0" disabled={busy || !step.more} onClick={() => { void put(p.playerId, p.mine, step.up); }}>+</RowButton>
      </span>
    );
  };
  return (
    <Card>
      <CardHead title="Arbitration" info={<ArbInfo data={data} />}
        right={<span className="text-[12.5px] text-muted-foreground">{budget ? <><b className="text-white">{fmtMoney(data.budget.left, unit)} of {fmtMoney(data.budget.total, unit)}</b> left{data.window?.open ? `, closes ${fmtIsoMonthDay(data.window.closesOn)}` : ""}</> : data.line}</span>} />
      <div className="grid items-start gap-2.5 px-3.5 py-3 md:grid-cols-2 2xl:grid-cols-3 xl:grid-cols-3">
        {teams.map((t) => {
          const all = !!open[t.teamId];
          const lead = [...t.players].sort((a: any, b: any) => b.mine - a.mine || b.salary - a.salary);
          const spent = spentOnTeam(t.players);
          return (
            <section key={t.teamId} aria-label={t.teamName} className="min-w-0 rounded-[9px] border border-border">
              <div className="flex items-baseline justify-between gap-2 border-b border-border px-3 py-2 text-[13px]">
                <span className="font-semibold text-primary">{t.teamName}</span>
                {t.owed > 0 ? <b className="whitespace-nowrap text-destructive">{fmtMoney(t.owed, unit)} owed</b>
                  : stepper ? <span className="whitespace-nowrap tabular-nums"><b>{fmtMoney(spent, unit)}</b>{settings.maxPerTeam > 0 && <span className="text-muted-foreground"> of {fmtMoney(settings.maxPerTeam, unit)}</span>}</span> : null}
              </div>
              {(all ? lead : lead.slice(0, SHORT)).map((p: any) => (
                <div key={p.playerId} className="flex items-center justify-between gap-2 border-b border-border/60 px-[9px] py-1.5 text-[13px] last:border-b-0">
                  <span className="min-w-0">
                    <PlayerName id={p.playerId} name={p.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />
                    <span className="block text-[12px] tabular-nums text-muted-foreground">{p.positions.join(", ")} · {fmtMoney(p.salary, unit)}{p.withMine != null && <> › <b className="text-primary">{fmtMoney(p.withMine, unit)}</b></>} · {shortTerm(p.term)}{p.total != null && data.mode !== "commissioner" ? ` · ${fmtMoney(p.total, unit)} in all` : ""}</span>
                  </span>
                  {control(p)}
                </div>
              ))}
              {t.players.length === 0 && <div className="px-3 py-2 text-[12.5px] text-muted-foreground">No contracts on that roster.</div>}
              {t.players.length > SHORT && <div className="px-[9px] py-2"><TextButton expanded={all} onClick={() => setOpen({ ...open, [t.teamId]: !all })}>{all ? `Show the Top ${SHORT}` : `Show All ${t.players.length}`}</TextButton></div>}
            </section>
          );
        })}
      </div>
    </Card>
  );
}

/** My budget: spent, left and still owed, then each team's dollars as boxes, an owed dollar outlined in red. */
export function BudgetCard({ arb, settings }: { arb: ArbitrationDesk; settings: ArbitrationSettings }) {
  const { data, teams, unit } = arb;
  const owed = owedTotal(teams.map((t) => ({ owed: t.owed })));
  const figs: [string, string, string][] = [
    [fmtMoney(data.budget.spent, unit), `Spent of ${fmtMoney(data.budget.total, unit)}`, ""],
    [fmtMoney(data.budget.left, unit), "Left", "text-primary"],
    ...(settings.mode === "allocation" && settings.minPerTeam > 0 ? [[fmtMoney(owed, unit), "Still Owed", owed > 0 ? "text-destructive" : ""] as [string, string, string]] : []),
  ];
  const boxes = settings.mode === "allocation" && settings.maxPerTeam > 0 && settings.maxPerTeam <= 6 ? settings.maxPerTeam : 0;
  return (
    <Card>
      <CardHead title={`My ${fmtMoney(data.budget.total, unit)}`} info={<ArbInfo data={data} />} />
      <div className="grid grid-cols-3 gap-2.5 border-b border-border py-2.5 text-[12px] text-muted-foreground">
        {figs.map(([v, l, c]) => <span key={l}><b className={`mb-0.5 block font-display text-[28px] font-normal leading-none ${c || "text-secondary dark:text-foreground"}`}>{v}</b>{l}</span>)}
      </div>
      {teams.map((t) => {
        const spent = spentOnTeam(t.players);
        return (
          <div key={t.teamId} className="flex min-h-[35px] items-center gap-2.5 border-b border-border/70 text-[13px]">
            <span className="min-w-0 flex-1 font-semibold text-primary [overflow-wrap:anywhere]">{t.teamName}</span>
            {t.owed > 0 && <b className="whitespace-nowrap text-[12px] text-destructive">Owes {fmtMoney(t.owed, unit)}</b>}
            {boxes > 0 ? (
              <span role="img" aria-label={`${fmtMoney(spent, unit)} of ${fmtMoney(boxes, unit)}`} className="inline-flex gap-1">
                {Array.from({ length: boxes }, (_, i) => <i key={i} className={`h-[18px] w-[22px] rounded-[3px] border-[1.5px] ${i < spent ? "border-secondary bg-secondary dark:border-[#5B7BAA] dark:bg-[#5B7BAA]" : i < spent + t.owed ? "border-dashed border-destructive bg-background" : "border-[#B4BECB] bg-background dark:border-border"}`} />)}
              </span>
            ) : <b className="tabular-nums">{fmtMoney(spent, unit)}</b>}
          </div>
        );
      })}
    </Card>
  );
}

const FIRST = 14;

/** After the close: every raise on top of the salary it joined, the biggest new salary first. */
export function RaisesCard({ arb, myFranchiseId }: { arb: ArbitrationDesk; myFranchiseId: string | null }) {
  const { data, unit } = arb;
  const [all, setAll] = useState(false);
  const rows: any[] = [...data.results].sort((a: any, b: any) => b.salary - a.salary || b.raise - a.raise);
  const most = Math.max(1, ...rows.map((r) => r.salary)) * 1.03;
  return (
    <Card>
      <CardHead title="Arbitration Raises" right={<span className="text-[12.5px] text-muted-foreground">{rows.length} {rows.length === 1 ? "player" : "players"}, landed {fmtIsoMonthDay(data.window.closesOn)}</span>} info={<><span>{data.line}</span><span>{data.help}</span></>} />
      {rows.length === 0 && <div className="px-5 py-3 text-[13px] text-muted-foreground">No raises landed.</div>}
      {(all ? rows : rows.slice(0, FIRST)).map((r) => (
        <div key={r.playerId} className={`grid grid-cols-[minmax(210px,auto)_minmax(0,1fr)_150px] items-center gap-4 border-b border-border/70 px-5 py-[7px] text-[13px] last:border-b-0 ${r.teamId === myFranchiseId ? MY_ROW : ""}`}>
          <span className="w-[230px]"><PlayerLine id={r.playerId} name={r.name} club={r.mlbTeam} extra={(r.positions ?? []).join(", ")} /><span className="block text-[12px] font-normal text-muted-foreground">{r.teamName}</span></span>
          <SplitBar h={20} parts={[{ pct: pctOf(r.from, most), fill: FILL_SALARY }, { pct: pctOf(r.raise, most), fill: "bg-primary" }]} />
          <span className="whitespace-nowrap text-right tabular-nums"><span className="font-normal text-muted-foreground">{fmtMoney(r.from, unit)} + {fmtMoney(r.raise, unit)} =</span> <b>{fmtMoney(r.salary, unit)}</b></span>
        </div>
      ))}
      {rows.length > FIRST && <div className="px-5 py-2.5"><TextButton expanded={all} onClick={() => setAll(!all)}>{all ? `Show the Top ${FIRST}` : `Show All ${rows.length}`}</TextButton></div>}
    </Card>
  );
}
