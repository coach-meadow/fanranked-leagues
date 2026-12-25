/**
 * The Decision Window on the desktop's My Team tab: the deals that ran out as a sortable table
 * with Tag and Let Go on each row, my cap and contract slots for the new season, and who in the league still owes a
 * decision. The read and the writes are ../ContractOffseasonPanel.tsx's, the same the phone runs.
 */
import { useQuery } from "@tanstack/react-query";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { fmtDollarTenths } from "../numbers";
import { fmtMoney } from "../AppShell";
import { useFrankValuesToggle } from "../ContractBooks";
import { contractFootnotes, contractTagNote, type useContractOffseason } from "../ContractOffseasonPanel";
import { FILL_SALARY, pctOf, PlayerTwo, RowButton, SplitBar, useSorted } from "../contractLook";
import { Card, CardHead, DeskTable, type Col } from "../DesktopShell";
import { MY_ROW } from "../leagueFrame";
import type { PanelCtx } from "../TradesPanel";

export type OffseasonDesk = NonNullable<ReturnType<typeof useContractOffseason>>;

/** What a player earned last season and Frank's dollars for the next, as the read sends them. */
const earnedOf = (p: any): number | null => p.worth?.earned ?? p.earned ?? null;
const valueOf = (p: any): number | null => p.worth?.value ?? null;

export function DealsCard({ read }: { read: OffseasonDesk }) {
  const { data, unit, players, kept, locked, decide, saving, resignYears } = read;
  const [showValues] = useFrankValuesToggle();
  const table = useSorted<any>(players, { name: (p) => p.name, term: (p) => p.term, salary: (p) => p.salary, earned: earnedOf, value: valueOf }, { key: "salary", dir: "desc" });
  // A sentence that reads the same on every row sits behind the "i"; one that differs is its button's hint.
  const notes = contractFootnotes(players);
  const hint = (label: string, line: string | null) => (line && !notes.some((n) => n.label === label) ? line : undefined);
  const tenths = (n: number | null) => (n == null ? "-" : unit === "$" ? fmtDollarTenths(n) : fmtMoney(n, unit));
  const cols: Col[] = [
    { key: "name", label: "Player" }, { key: "term", label: "Term" }, { key: "salary", label: "Salary", align: "r" },
    ...(players.some((p) => earnedOf(p) != null) ? [{ key: "earned", label: `Earned in ${data.season - 1}`, align: "r" as const }] : []),
    ...(showValues && players.some((p) => valueOf(p) != null) ? [{ key: "value", label: `Frank $ ${data.season}`, align: "r" as const }] : []),
    { key: "act", label: "Your Decision", align: "r", noSort: true },
  ];
  return (
    <Card>
      <CardHead title={kept ? "Contracts Ending" : "Deals That Ran Out"}
        right={<span className="text-[12.5px] text-muted-foreground"><b className="text-white">{players.length}</b> still to decide{data.window?.open ? `, closes ${fmtIsoMonthDay(data.window.closesOn)}` : ""}</span>}
        info={<>{notes.map((n) => <span key={n.label}><b>{n.label}</b> {n.line}</span>)}{data.line && <span>{data.line}</span>}{data.help && <span>{data.help}</span>}</>} />
      <DeskTable cols={cols} sort={table.sort} onSort={table.onSort} rows={table.rows.map((p) => ({ key: p.playerId, cells: {
        name: <PlayerTwo id={p.playerId} name={p.name} club={p.mlbTeam} extra={[p.positions.join(", "), p.age != null ? `Age ${Math.floor(p.age)}` : null].filter(Boolean).join(" · ")} />,
        term: <>{p.term}<span className="block text-[11.5px] text-muted-foreground">{p.typeLabel}</span></>,
        salary: <b>{fmtMoney(p.salary, unit)}</b>, earned: tenths(earnedOf(p)), value: tenths(valueOf(p)),
        act: (
          <span className="inline-flex gap-1.5">
            <RowButton onClick={() => decide(p, "tag")} disabled={locked || !p.choices.tag.allowed} title={hint("Tag", contractTagNote(p))}>{saving(p, "tag") ? "Saving" : p.choices.tag.allowed && p.choices.tag.salary != null ? `Tag ${fmtMoney(p.choices.tag.salary, unit)}` : "Tag"}</RowButton>
            {kept && resignYears(p).map((y) => <RowButton key={y} onClick={() => decide(p, "resign", y)} disabled={locked} title={p.choices.resign.line ?? undefined}>{saving(p, `resign${y}`) ? "Saving" : `Re-Sign ${y}`}</RowButton>)}
            {kept && p.choices.resign && !p.choices.resign.allowed && <RowButton onClick={() => {}} disabled title={p.choices.resign.why ?? undefined}>Re-Sign</RowButton>}
            <RowButton onClick={() => decide(p, "let_go")} disabled={locked} title={hint("Let Go", p.choices.letGo.line)}>{saving(p, "let_go") ? "Saving" : "Let Go"}</RowButton>
          </span>
        ),
      } }))} />
    </Card>
  );
}

/** My cap for the new season as a bar, and my contract slots under it. A tag counts as soon as it is made. */
export function CapSlotsCard({ ctx, read }: { ctx: PanelCtx; read: OffseasonDesk }) {
  const { data, unit } = read;
  const { data: cap } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/cap-sheet?season=${data.season}`] });
  const sheet = (cap?.sheets ?? []).find((s: any) => s.franchiseId === (data.teamId ?? ctx.myFranchiseId));
  return (
    <Card>
      <CardHead title={`${data.season} Cap and Slots`} />
      {sheet && (
        <div className="pb-2 pt-3">
          <div className="mb-1.5 flex items-baseline justify-between text-[12.5px] font-semibold">
            <span><b className="font-display text-[34px] font-normal leading-none text-secondary dark:text-foreground">{fmtMoney(sheet.used, unit)}</b> Used</span>
            <span><b className={`font-display text-[34px] font-normal leading-none ${sheet.room < 0 ? "text-destructive" : "text-primary"}`}>{fmtMoney(sheet.room, unit)}</b> Room</span>
          </div>
          <SplitBar parts={[{ pct: pctOf(sheet.used, sheet.capTotal), fill: FILL_SALARY }]} />
          <div className="mt-1.5 flex justify-between text-[12px] text-muted-foreground"><span>{data.season} books</span><span>{fmtMoney(sheet.capTotal, unit)} cap</span></div>
        </div>
      )}
      <DeskTable cols={[{ key: "len", label: "Contract Slots" }, { key: "used", label: "Used", align: "r" }, { key: "left", label: "Left", align: "r" }]}
        rows={(data.slots ?? []).map((s: any) => ({ key: String(s.years), cells: { len: `${s.years}-Year Deals`, used: s.count == null ? s.used : `${s.used} of ${s.count}`, left: s.count == null ? "No limit" : <b>{s.left}</b> } }))} />
    </Card>
  );
}

/** Every team and the decisions it still has to make; a finished team reads Done. */
export function OwedCard({ ctx, read }: { ctx: PanelCtx; read: OffseasonDesk }) {
  const owed: { teamId: string; teamName: string; count: number }[] = read.data.owed ?? [];
  const most = Math.max(1, ...owed.map((o) => o.count));
  const done = ctx.franchises.filter((f) => !owed.some((o) => o.teamId === f.id)).map((f) => ({ teamId: f.id, teamName: f.name, count: 0 }));
  return (
    <Card>
      <CardHead title="Who Still Owes a Decision" />
      <div className="py-2 text-[12.5px] text-muted-foreground">{owed.length > 0 ? `${owed.length} ${owed.length === 1 ? "team" : "teams"}, ${read.data.owedDecisions} ${read.data.owedDecisions === 1 ? "decision" : "decisions"}` : read.data.owedLine}</div>
      {[...owed, ...done].map((o) => {
        const mine = o.teamId === ctx.myFranchiseId;
        return (
          <div key={o.teamId} className={`grid min-h-[34px] grid-cols-[minmax(130px,auto)_minmax(0,1fr)_44px] items-center gap-3 border-b border-border/70 text-[13px] ${mine ? `${MY_ROW} px-2` : ""}`}>
            <span className="font-semibold text-primary [overflow-wrap:anywhere]">{o.teamName}</span>
            <SplitBar h={8} parts={[{ pct: pctOf(o.count, most), fill: mine ? "bg-primary" : FILL_SALARY }]} />
            <span className={`text-right font-bold tabular-nums ${o.count ? "" : "text-primary"}`}>{o.count || "Done"}</span>
          </div>
        );
      })}
    </Card>
  );
}
