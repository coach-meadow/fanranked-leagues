/**
 * League Keepers in a salary league, on the desktop league page: the seven
 * views in the navy bar over the league's six figures, every team's keepers in one table under four group heads, each
 * team's auction money as a bar, and the Cap Sheet beside it. The columns are ../LeagueKeepers.tsx's own and every figure
 * is one the page or the Cap Sheet's read sent.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CapSheet } from "@shared/hosted/contracts";
import { capSheetNote, capTradedNet, leagueCapOf } from "@shared/hosted/contracts";
import { fmtMoney, fmtValue } from "@shared/hosted/money";
import type { KfoPlayer, KfoTeam } from "@shared/hosted/foKeeperTypes";
import { settingsHref } from "@shared/hosted/whatsNew";
import { Avatar, FOCUS } from "../../../AppShell";
import { FILL_ROOM, FILL_SALARY, pctOf, SplitBar, TextButton, useSorted } from "../../../contractLook";
import { Card, CardHead, DeskTable, type Col, type DeskRow } from "../../../DesktopShell";
import { KeyMark, LeagueFrameProvider, MY_ROW } from "../../../leagueFrame";
import { evenStatWidth } from "../../../leagueStats";
import { goWithin } from "../../../SetupChecklist";
import { teamInitials } from "../../../teamInitials";
import { FO_FRAME, Sub, TryButton, nextSort, sortRows, type SortState } from "../../foParts";
import { Dates, KPn } from "../../kdParts";
import type { KeeperView } from "../../foRoute";
import { groupsOf, type KfoProps } from "../kfoProps";
import { KeepingCell, rosterOf, teamColumns } from "../LeagueKeepers";
import { SalaryHead } from "./SalaryHead";

/** This table's own look for three columns: plain figures, and a long line under one behind its hover, so every row is the same height. */
const PLAIN: Record<string, string> = { per: "[&>span]:!font-normal", cost: "[&>span]:!font-normal", y1: "[&>span]:!text-foreground", y2: "[&>span]:!text-foreground", y3: "[&>span]:!text-foreground" };
const plain = (key: string, cell: ReactNode): ReactNode => (PLAIN[key] ? <span className={PLAIN[key]}>{cell}</span> : cell);
/** "8 of 10", "Not Saved" over how many Frank suggests, or "Saved" while the list is hidden (the hover says until when). */
function Keeping({ t, count }: { t: KfoTeam; count: number }) {
  const k = t.keeping;
  if (!k?.sub) return <KeepingCell t={t} count={count} />;
  return k.warn ? <>{k.main}<Sub>{k.sub}</Sub></> : <span title={k.sub}>{k.main}</span>;
}

type LogoOf = (franchiseId: string) => string | null;

export function SalaryKeepersDesk({ fo, items, view, pick, logoOf }: { fo: KfoProps; items: readonly { key: KeeperView; label: string }[]; view: KeeperView; pick: (v: KeeperView) => void; logoOf: LogoOf }) {
  const { page } = fo;
  const { copy, shape } = page;
  const cap = useQuery<{ sheets: CapSheet[]; capUnit?: string }>({ queryKey: [`/api/hosted/leagues/${fo.leagueId}/cap-sheet?season=${page.baseSeason}`], enabled: shape.cap });
  const money = (shape.cap || shape.draft === "auction") && page.teams.some((t) => t.books[0].room != null);
  const sheets = cap.data?.sheets ?? [];
  return (
    <div className={`mx-auto max-w-[1296px] ${FO_FRAME}`} data-testid="front-office" data-fo-kind="keeper" data-fo-frame="navy">
      <Dates dates={page.dates} />
      <SalaryHead tiles={page.tiles} items={items} view={view} pick={pick} info={<><span>{copy.leagueNote}</span><span>{copy.leagueFoot}</span>{shape.values && <span>{copy.values}</span>}</>} />
      <KeepersTable fo={fo} logoOf={logoOf} />
      {(money || sheets.length > 0) && (
        <div className={money && sheets.length > 0 ? "grid grid-cols-[minmax(0,1fr)_420px] items-start gap-4" : ""}>
          {money && <MoneyCard fo={fo} />}
          {sheets.length > 0 && <LeagueFrameProvider value="open"><CapRail fo={fo} sheets={sheets} unit={cap.data?.capUnit ?? page.unit} /></LeagueFrameProvider>}
        </div>
      )}
    </div>
  );
}

function KeepersTable({ fo, logoOf }: { fo: KfoProps; logoOf: LogoOf }) {
  const { page } = fo;
  // Every team starts closed, the reader's own too; a team opens to its roster when pressed.
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState<string>>({ key: page.shape.values ? "net" : "n", dir: -1 });
  const cols = teamColumns(fo, open, setOpen, false);
  const by = cols.find((c) => c.k === sort.key);
  const teams = by?.sv ? sortRows(page.teams, by.sv, sort.dir) : page.teams;
  const width = `${evenStatWidth(cols.slice(1).map((c) => `${String(c.label)} ▼`), [], { headPx: 12, pad: 12, min: 86 })}px`;
  const desk: Col[] = cols.map((c, i) => ({ key: c.k, label: String(c.label), align: i ? "r" : "l", sep: c.sep, noSort: !c.sv, ...(i ? { width } : {}) }));
  const rows: DeskRow[] = teams.flatMap((t: KfoTeam): DeskRow[] => {
    const on = open === t.franchiseId;
    const cells = Object.fromEntries(cols.map((c, i) => [c.k, c.k === "n" ? <Keeping t={t} count={page.shape.count} /> : plain(c.k, c.cell(t, i))]));
    cells.name = (
      <span className="flex w-[196px] items-center gap-2.5 whitespace-normal font-normal" data-testid={`fo-keepers-team-${t.franchiseId}`}>
        <Avatar text={teamInitials(t.name)} src={logoOf(t.franchiseId)} size={24} textSize={9} teamId={t.franchiseId} />
        <button type="button" data-no-touch-target aria-expanded={on} data-testid={`fo-open-${t.franchiseId}`} onClick={() => setOpen(on ? null : t.franchiseId)} className={`text-left leading-tight ${FOCUS}`}>
          <span className="block font-semibold text-primary [overflow-wrap:anywhere]">{t.name}</span>
          <span className="block text-[11.5px] text-muted-foreground">{on ? "Hide Roster" : "Show Roster"}</span>
        </button>
      </span>
    );
    const row: DeskRow = { key: t.franchiseId, cells, className: t.mine ? MY_ROW : "" };
    if (!on) return [row];
    return [row, ...rosterOf(page.players, t).map((p: KfoPlayer): DeskRow => ({ key: `${t.franchiseId}:${p.playerId}`, className: "!bg-muted/30 [&>td]:align-top", cells: Object.fromEntries(cols.map((c) => [c.k, c.k === "cost" ? <span title={p.raiseLine ?? undefined}>{p.seasons[0]?.label}</span> : c.sub ? c.sub(p) : ""])) }))];
  });
  rows.push({ key: "total", className: "!bg-secondary/[0.07] font-semibold text-secondary dark:text-foreground", cells: Object.fromEntries(cols.map((c) => [c.k, c.total ?? ""])) });
  const groups = groupsOf(cols).map((g) => ({ label: String(g.label ?? ""), span: g.span }));
  return (
    <Card className="[&_.text-\[10\.5px\]]:text-[11px]">
      <CardHead title="League Keepers" />
      <div data-testid="fo-keepers" className="[&_td]:py-[7px] [&_td:not(:first-child):not(:last-child)]:px-2 [&_th:not(:first-child):not(:last-child)]:px-2 [&_thead_tr:first-child_th]:border-b-0 [&_thead_tr:first-child_th]:bg-muted/60 [&_thead_tr:first-child_th]:pb-0 [&_thead_tr:first-child_th]:pt-2.5 [&_thead_tr:first-child_th]:font-display [&_thead_tr:first-child_th]:text-[16px] [&_thead_tr:first-child_th]:font-normal [&_thead_tr:first-child_th]:text-secondary dark:[&_thead_tr:first-child_th]:text-foreground">
        <DeskTable groups={groups} cols={desk} rows={rows} sort={{ key: sort.key, dir: sort.dir === -1 ? "desc" : "asc" }} onSort={(k) => setSort(nextSort(sort, k))} />
      </div>
      {page.isCommissioner && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/70 px-5 py-2.5 text-[12px] text-muted-foreground" data-testid="fo-keepers-commish">
          <span className="font-semibold text-foreground">Commissioner</span>
          <span>A player's keeper round, seasons kept or price came over wrong? Correct it under Settings.</span>
          <TryButton onClick={() => goWithin(settingsHref("offseason", "keeperFix"))}>Fix Keeper Records</TryButton>
        </div>
      )}
    </Card>
  );
}

/** Each team's money for the coming draft: what its keepers take, and what is left for the spots to fill. */
function MoneyCard({ fo }: { fo: KfoProps }) {
  const { page, f } = fo;
  const teams = sortRows(page.teams, (t) => t.books[0].room, -1);
  return (
    <Card>
      <CardHead title={`${page.season} ${page.draftWord} Money`} right={<span className="text-[12.5px] tabular-nums text-muted-foreground">{f.usd0(page.league[0].room)} across {page.teams.length} teams</span>}
        info={<><span>Each bar is a team's budget: its kept salaries, then what is left. Beside it, the roster spots to fill and the money for each.</span>{page.teams.some((t) => t.unsaved) && <span>A team that has not saved keepers shows Frank's Suggested Keepers.</span>}</>} />
      <div className="flex gap-4 border-b border-border px-5 py-2.5 text-[12.5px]"><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${FILL_SALARY}`}>{page.copy.keptHead}</KeyMark><KeyMark className={`h-[11px] w-[11px] rounded-[2px] ${FILL_ROOM}`}>{page.copy.roomHead}</KeyMark></div>
      {teams.map((t) => {
        const b = t.books[0], cost = b.cost ?? 0, room = b.room ?? 0, whole = cost + Math.max(0, room);
        return (
          <div key={t.franchiseId} data-testid={`fo-money-${t.franchiseId}`} className={`grid grid-cols-[168px_minmax(0,1fr)_54px_64px_92px] items-center border-b border-border/70 px-5 py-[5px] text-[13px] tabular-nums last:border-b-0 ${t.mine ? MY_ROW : ""}`}>
            <span className="pr-3 font-semibold text-primary [overflow-wrap:anywhere]">{t.name}</span>
            <SplitBar h={14} parts={[{ pct: pctOf(cost, whole), fill: FILL_SALARY }, { pct: pctOf(room, whole), fill: FILL_ROOM }]} />
            <b className={`text-right font-semibold ${room < 0 ? "text-destructive" : ""}`}>{f.usd0(b.room)}</b>
            <span className="text-right font-normal text-muted-foreground">{b.spots === 1 ? "1 spot" : `${b.spots} spots`}</span>
            <span className="text-right font-normal">{b.perSpot == null ? "-" : `${f.usd(b.perSpot)} each`}</span>
          </div>
        );
      })}
    </Card>
  );
}

/** The season just played's Cap Sheet in the rail: a team opens to its players, what each was paid and what he earned. */
function CapRail({ fo, sheets, unit }: { fo: KfoProps; sheets: CapSheet[]; unit: string }) {
  const { page } = fo;
  const [open, setOpen] = useState<string | null>(null);
  const nameOf = (id: string) => page.teams.find((t) => t.franchiseId === id)?.name ?? "A team";
  const table = useSorted<CapSheet>(sheets, { name: (s) => nameOf(s.franchiseId), used: (s) => s.used, dead: (s) => s.deadCap, traded: (s) => capTradedNet(s), room: (s) => s.room }, { key: "room", dir: "desc" });
  const usd = (n: number) => fmtMoney(n, unit);
  const width = `${evenStatWidth(["Traded"], sheets.map((s) => [usd(s.used), usd(s.room)]), { headPx: 12, pad: 12 })}px`;
  const cols: Col[] = [{ key: "name", label: "Team" }, ...(["Used", "Dead", "Traded", "Room"].map((label) => ({ key: label.toLowerCase(), label, align: "r" as const, width })))];
  const players = (id: string) => sortRows(page.players.filter((p) => p.franchiseId === id), (p) => p.nowAmount, -1);
  const rows: DeskRow[] = table.rows.map((s) => {
    const id = s.franchiseId, on = open === id, net = capTradedNet(s), list = on ? players(id) : [];
    return {
      key: id, className: page.teams.find((t) => t.franchiseId === id)?.mine ? MY_ROW : "",
      cells: { name: <TextButton expanded={on} className="!whitespace-normal !text-[13px] text-left" onClick={() => setOpen(on ? null : id)}>{nameOf(id)}</TextButton>, used: usd(s.used), dead: usd(s.deadCap), traded: net === 0 ? "-" : `${net > 0 ? "+" : ""}${usd(net)}`, room: <b className={`font-semibold ${s.room < 0 ? "text-destructive" : ""}`}>{usd(s.room)}</b> },
      after: on ? (
        <div className="border-b border-border bg-muted/30 px-2 py-2 text-[12.5px]" data-testid={`fo-cap-${id}`}>
          <div className="grid grid-cols-[minmax(0,1fr)_64px_64px] pb-1 text-[12px] font-semibold text-muted-foreground"><span>Player</span><span className="text-right">Salary</span><span className="text-right">{page.shape.earned && "Earned"}</span></div>
          {list.map((p) => <div key={p.playerId} className="grid grid-cols-[minmax(0,1fr)_64px_64px] border-t border-border/70 py-1 tabular-nums"><KPn id={p.playerId} name={p.name} /><span className="text-right">{p.nowAmount == null ? "-" : usd(p.nowAmount)}</span><span className="text-right text-muted-foreground">{page.shape.earned && fmtValue(p.earned, unit)}</span></div>)}
        </div>
      ) : undefined,
    };
  });
  return (
    <Card>
      <CardHead title="Cap Sheet" info={<><span>{capSheetNote(unit, leagueCapOf(sheets), sheets[0]?.floor)}</span><span>Open a team for its players, their salaries and what they earned.</span></>} right={<span className="text-[12.5px] text-muted-foreground">{page.baseSeason}</span>} />
      <div className="[&_td:not([colspan])]:py-[5px] [&_td:not(:first-child):not(:last-child)]:px-1.5 [&_th:not(:first-child):not(:last-child)]:px-1.5"><DeskTable cols={cols} rows={rows} sort={table.sort} onSort={table.onSort} /></div>
    </Card>
  );
}
