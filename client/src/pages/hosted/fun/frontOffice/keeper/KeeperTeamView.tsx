/**
 * Keeper Front Office, Team View. One team in fine detail: the
 * Keeper Statement lays its keepers out for the seasons ahead with the team's rank under each number, the dot strips
 * place it among the league's teams, and the roster ticks keepers on and off. Every tick asks the server for the team
 * as it would stand (POST front-office/keepers/what-if, which saves nothing) and the statement, the ranks and the dots
 * redraw from the answer. Save Keepers is the declaration write the league always had (PUT /keepers), with its own
 * rules and refusals; where the reader may not save (another team, after the deadline, after the cut) the page says
 * why and the ticks stay a what-if. The commissioner picks any team in the team picker and saves for it.
 */
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { Notice, Panel, PanelFoot, PanelNote, Seg, Tag } from "@/components/leagues/look/kit";
import type { KeeperWhatIf, KfoBlock, KfoLine, KfoPlayer, KfoRosterRow, KfoTeam, KfoTeamView } from "@shared/hosted/foKeeperTypes";
import { KEEPER_DEADLINE_TIME } from "@shared/hosted/keeperCost";
import { keepLook, saveKeepersLabel, type KeepLook } from "@shared/hosted/foKeeper";
import { errMsg } from "../../Sheet";
import { AMBER, Cell, GHead, GRow, GridButton, HC, Head, HeadNote, NAME_GREEN, PhoneHead, Scroll, Sub, SubHead, Tools, TryButton, nextSort, type RowTone, type SortState } from "../foParts";
import { GridTable, KPill, KPn, Pager, PhoneButtons, PhoneNote, Strip, TeamPicker, V, toneCls, yy, type Col, type KPillLook } from "../kdParts";
import { RankBy } from "../RankBy";
import { useFoEndpoints } from "../foEndpoints";
import { groupsOf, kfoMarks, playerLineFor, type GCol, type KfoProps } from "./kfoProps";
import { mineFirst } from "../sortRows";

/** The picker's order: the reader's team first, then the rest as the server sent them. */

// ── The what-if and the save ─────────────────────────────────────────────────

export interface Desk {
  /** The team's row and Team View as they stand: the server's answer to the last tick, else the page's own. */
  team: KfoTeam; view: KfoTeamView;
  keep: ReadonlySet<string>;
  busy: boolean; saving: boolean; saved: boolean;
  /** The view is a what-if's answer, not the page's own. */
  answered: boolean;
  toggle: (id: string) => void; fill: (ids: readonly string[]) => void; undo: () => void; save: () => void;
}

/**
 * One team's keepers being picked. The buttons follow `keep` at once; the statement follows the server's last answer,
 * which stays up while the next one loads. A refusal shows as a toast and the ticks go back to the last set answered.
 */
/** `fo`: only the league and the page's query key (read again after a save), so the phone ledger can use it too. */
export function useDesk(fo: Pick<KfoProps, "leagueId" | "pageKey">, base: KfoTeam, baseView: KfoTeamView): Desk {
  const { toast } = useToast();
  const qc = useQueryClient();
  const ep = useFoEndpoints();
  const [keep, setKeep] = useState<string[] | null>(null);
  const [answer, setAnswer] = useState<KeeperWhatIf | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const turn = useRef(0);
  const answered = useRef<string[] | null>(null);
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));
  const apply = (next: string[]) => {
    const mine = ++turn.current;
    setSaved(false);
    if (same(next, baseView.keepIds)) { answered.current = null; setKeep(null); setAnswer(null); setBusy(false); return; }
    setKeep(next);
    setBusy(true);
    ep.whatIf(fo.leagueId, "keeper", { team: base.franchiseId, playerIds: next })
      .then((r) => r.json())
      .then((data: KeeperWhatIf) => { if (turn.current !== mine) return; answered.current = next; setAnswer(data); setBusy(false); })
      .catch((e: unknown) => {
        if (turn.current !== mine) return;
        setKeep(answered.current);
        setBusy(false);
        toast({ title: "That what-if did not run", description: errMsg(e), variant: "destructive" });
      });
  };
  const ids = keep ?? baseView.keepIds;
  const view = answer?.view ?? baseView;
  const save = () => {
    if (saving || !view.canSave || view.problem) return;
    setSaving(true);
    ep.save(fo.leagueId, base, ids)
      .then(async () => {
        await ep.refresh(qc, fo.leagueId, fo.pageKey);
        turn.current++; answered.current = null; setKeep(null); setAnswer(null); setSaved(true);
        toast({ title: "Keepers saved", description: `${base.name}: ${ids.length === 1 ? "1 keeper" : `${ids.length} keepers`} declared.` });
      })
      .catch((e: unknown) => { toast({ title: "Keepers were not saved", description: errMsg(e), variant: "destructive" }); })
      .finally(() => setSaving(false));
  };
  return {
    team: answer?.team ?? base, view, keep: new Set(ids), busy, saving, saved, answered: answer != null,
    toggle: (id) => apply(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]),
    fill: (list) => apply([...list]), undo: () => apply([...baseView.keepIds]), save,
  };
}

/** The line beside the buttons: what the ticks are (unsaved, over the limit, the keepers on file). */
export function ChangeLine({ d, className }: { d: Desk; className?: string }) {
  const tone = d.saved ? "good" : d.view.changeTone;
  return <span className={cn(tone === "bad" ? "font-semibold text-destructive" : tone === "good" ? cn("font-semibold", NAME_GREEN) : tone === "warn" ? cn("font-semibold", AMBER) : "text-muted-foreground", className)} aria-live="polite" data-testid="fo-keep-change">{d.saved ? "Saved" : d.view.changeLine}</span>;
}

/** The ticked set cannot be saved now (another team's desk, over the limit, a save on the way). */
export const saveOff = (d: Desk) => !d.view.canSave || !!d.view.problem || d.saving;

/** Suggested Keepers, Clear, Undo and Save Keepers: Save is the green one, off when the set cannot be saved. While the
 *  team has nothing saved, the notice over the roster carries the one Save button.
 */
export function Actions({ fo, d, phone }: { fo: KfoProps; d: Desk; phone?: boolean }) {
  if (fo.page.shape.locked) return null;
  return (<>
    <TryButton phone={phone} onClick={() => d.fill(d.view.suggestedIds)} title={d.view.suggestLine} data-testid="fo-keep-suggest">Suggested Keepers</TryButton>
    <TryButton phone={phone} onClick={() => d.fill([])} data-testid="fo-keep-clear">Clear</TryButton>
    <TryButton phone={phone} onClick={d.undo} data-testid="fo-keep-undo">Undo</TryButton>
    {d.view.canSave && !d.view.notice && <TryButton phone={phone} state="go" disabled={saveOff(d)} onClick={d.save} data-testid="fo-keep-save">{d.saving ? "Saving" : d.saved ? "Saved" : "Save Keepers"}</TryButton>}
  </>);
}

/**
 * Nothing Saved Yet: over the roster while the team has nothing saved and the reader may save it. Its
 * button saves the players ticked, on whichever page of the roster they sit; the words, the deadline and what the league
 * does with a team that saves nothing are the server's.
 */
export function SaveNotice({ d, phone }: { d: Desk; phone?: boolean }) {
  const n = d.view.notice;
  if (!n) return null;
  const button = <TryButton phone={phone} state="go" disabled={saveOff(d)} onClick={d.save} className={phone ? "mt-2.5 text-[13px]" : "h-9 px-4 text-[13px]"} data-testid="fo-keep-save">{d.saving ? "Saving" : saveKeepersLabel(d.keep.size)}</TryButton>;
  return (
    <div className={phone ? "mx-3 mb-1" : "mt-3.5"} data-testid="fo-keep-notice">
      <Notice title={n.title} action={button} className={phone ? "block" : undefined}>{phone ? n.short : n.body}</Notice>
    </div>
  );
}

/** The count saved beside the buttons: amber "0 of 3 Saved" while nothing is, green once the team saves. */
function SavedChip({ d }: { d: Desk }) {
  const c = d.view.savedChip;
  if (!c) return null;
  return <Tag tone={c.tone} size="md" className={c.tone === "amber" ? AMBER : undefined} data-testid="fo-keep-saved">{c.text}</Tag>;
}

/** What each look of a tick says on its button. */
const KEEP_WORD: Record<KeepLook, string> = { kept: "Kept", suggested: "Suggested", picked: "Picked", open: "Keep" };
/** A season's pill for a row's look; a season he cannot be kept is Out whatever the tick. */
const pillLook = (b: KfoBlock, look: KeepLook): KPillLook => (b.kind === "out" ? "out" : look === "kept" ? "kept" : look === "open" ? "plain" : "hint");

function StatementRows({ lines, cols, phone }: { lines: KfoLine[]; cols: string; phone?: boolean }) {
  const n = phone ? 3 : undefined;
  return (<>
    {lines.map((line) => (
      <GRow key={line.key} cols={cols} phone={phone} minH={phone ? 42 : undefined} tone={line.tot ? "tot" : null} data-testid={`fo-stmt-${line.key}`}>
        <Cell l className={cn(phone && "px-[3px] text-[12px]", line.tot && "font-semibold")}>{line.label}</Cell>
        {line.cells.slice(0, n).map((c, i) => (
          <Cell key={i} sep={i === 0} className={phone ? "px-[3px] text-[12px]" : undefined}>
            <span className={cn(line.b && "font-semibold", c.mainTone === "up" ? "font-semibold text-success" : c.mainTone === "down" ? "font-semibold text-destructive" : undefined)}>{c.main}</span>
            {c.sub && <Sub tone={c.tone}>{c.sub}</Sub>}
          </Cell>
        ))}
      </GRow>
    ))}
  </>);
}

/** The Keep button of a roster row, one width on the desktop: navy Kept only once saved on file, a green dashed
 *  Suggested (or Picked) while ticked and not saved; a player who cannot be kept says so. */
export function KeepButton({ row, d, phone, readOnly }: { row: KfoRosterRow; d: Desk; phone?: boolean; readOnly: boolean }) {
  const w = phone ? undefined : "w-[96px]";
  if (row.cannotKeep) return <TryButton phone={phone} disabled title={row.cannotKeep} className={cn("opacity-45", w)}>Cannot Keep</TryButton>;
  if (readOnly) return <span className={row.on ? cn("font-semibold", NAME_GREEN) : "text-muted-foreground"}>{row.on ? "Kept" : "Back"}</span>;
  const look = keepLook(d.view, row.playerId, d.keep.has(row.playerId));
  return <TryButton phone={phone} state={look === "kept" ? "sel" : look === "open" ? null : "hint"} className={w} onClick={() => d.toggle(row.playerId)} data-testid={`fo-keep-${row.playerId}`} data-look={look}>{KEEP_WORD[look]}</TryButton>;
}

/** The other teams' places on a strip, where the view is the page's own (a what-if's answer carries its dots itself). */
export function othersOf(fo: KfoProps, d: Desk, franchiseId: string, key: string): number[] | undefined {
  if (d.answered) return undefined;
  const row = fo.page.stripValues[key]?.[fo.si] ?? [];
  return fo.page.teams.flatMap((t, i) => (t.franchiseId === franchiseId || row[i] == null ? [] : [row[i]!]));
}

/**
 * The roster to pick from sorts by any column. It opens in the server's order (the keepers, then the
 * most surplus), which no column names, so the first press of a header sorts by it, highest first, and the next turns
 * it round. A season sorts by what he costs that season, or by Frank's dollars where keeping is free.
 */
export const SERVER_ORDER: SortState<string> = { key: "", dir: -1 };
export const seasonSort = (p: KfoPlayer, k: number, free: boolean): number | null => (free ? p.seasons[k]?.value : p.seasons[k]?.cost) ?? null;

export const sectionTitle = (view: KfoTeamView, locked: boolean) => (locked ? "Kept Roster" : view.canSave ? "Pick Your Keepers" : "Keepers and What If");

// ── Desktop ──────────────────────────────────────────────────────────────────

export function KeeperTeamView({ fo }: { fo: KfoProps }) {
  const { page } = fo;
  const team = page.teams.find((t) => t.franchiseId === fo.teamId) ?? page.teams[0];
  if (!team) return null;
  return (
    <div data-testid="fo-team">
      <TeamPicker teams={mineFirst(page.teams).map((t) => ({ franchiseId: t.franchiseId, abbr: t.abbr, name: t.name, sub: t.pickerLine }))} active={team.franchiseId} onPick={(id) => fo.setPlace({ team: id })} />
      <TeamDesk key={team.franchiseId} fo={fo} base={team} />
    </div>
  );
}

/** Pick Your Keepers shows ten players a page; the sort runs over every player first. */
const PAGE = 10;

/** The row's tint: the reader's green once saved on file, a fainter green while suggested or picked, else striped. */
const lookTone = (look: KeepLook, i: number): RowTone => (look === "kept" ? "mine" : look !== "open" ? "sug" : i % 2 === 1 ? "alt" : null);

function TeamDesk({ fo, base, pickFirst = false }: { fo: KfoProps; base: KfoTeam; /** Pick My Keepers: the roster to pick from sits over the statement. */ pickFirst?: boolean }) {
  const { page, f, si, rk } = fo;
  const { shape } = page;
  const { bare } = useFoEndpoints();
  const d = useDesk(fo, base, page.views[base.franchiseId]);
  const { view } = d;
  const [sort, setSort] = useState<SortState<string>>(SERVER_ORDER);
  const [pg, setPg] = useState(0);
  const free = shape.cost === "none";
  const n = page.seasons.length;
  const byId = new Map(page.players.filter((p) => p.franchiseId === base.franchiseId).map((p) => [p.playerId, p] as const));
  const colsStatement = `minmax(190px,1.5fr) repeat(${n},minmax(96px,1fr))`;
  const readOnly = shape.locked;
  const rows = view.roster.flatMap((r) => { const p = byId.get(r.playerId); return p ? [{ r, p }] : []; });
  type Row = { r: KfoRosterRow; p: KfoPlayer };
  const look = (id: string) => keepLook(view, id, d.keep.has(id));
  const num = "whitespace-nowrap";
  // Two groups over the table: Value (what he earned, his rank, Frank's dollars) and Cost to Keep, one
  // pill a season. Frank $ is its own column, never a line under the cost cells.
  const VALUE = "Value", COST = "Cost to Keep";
  const raw: GCol<Row>[] = [
    { k: "name", label: "Player", w: free ? "minmax(260px,2.6fr)" : "minmax(240px,2.6fr)", l: true, sv: ({ p }) => p.name, cell: ({ r, p }) => <><KPn id={p.playerId} name={p.name} off={!d.keep.has(r.playerId)} marks={kfoMarks(p)} /><Sub team={p.mlbTeam} wrap>{playerLineFor(fo, p, r.line, r.spot)}</Sub></> },
    ...(!free ? [{ k: "sal", label: shape.cost === "salary" ? `${shape.locked ? page.season : page.baseSeason} Salary` : "Drafted", w: "minmax(72px,.7fr)", cls: num, ...(shape.cost === "salary" ? { sv: ({ p }: Row) => p.nowAmount } : {}), cell: ({ p }: Row) => (shape.cost === "salary" ? f.usd(p.nowAmount) : p.now ?? "-") }] : []),
    ...(shape.earned ? [{ k: "earned", label: `${page.baseSeason} Earned`, w: free ? "minmax(84px,.8fr)" : "minmax(80px,.8fr)", g: VALUE, cls: num, sv: ({ p }: Row) => p.earned, cell: ({ p }: Row) => f.fv(p.earned) }] : []),
    ...(rk.opt ? [{ k: "rank", label: rk.head, w: free ? "minmax(84px,.8fr)" : "minmax(80px,.8fr)", g: VALUE, cls: num, sv: ({ p }: Row) => rk.sv(p.playerId), cell: ({ p }: Row) => rk.show(p.playerId) }] : []),
    ...(shape.values ? [{ k: "v0", label: `${page.season} Proj $`, w: "minmax(92px,.9fr)", g: VALUE, cls: num, sv: ({ r }: Row) => r.value, cell: ({ r }: Row) => f.fv(r.value) }] : []),
    ...(!free && shape.values ? [{ k: "s0", label: `${page.season} Surplus`, w: "minmax(80px,.8fr)", g: VALUE, cls: num, sv: ({ r }: Row) => r.surplus, cell: ({ r }: Row) => <span className={cn("font-semibold", toneCls(r.surplus))}>{f.sur(r.surplus)}</span> }] : []),
    ...page.seasons.map((season, k): GCol<Row> => ({
      k: `b${k}`, label: String(season), w: free ? "minmax(96px,1fr)" : "minmax(92px,1fr)", c: true, g: COST, sv: ({ p }) => seasonSort(p, k, free),
      cell: ({ r }) => { const b = r.blocks[k]; return b ? <KPill look={pillLook(b, look(r.playerId))}>{b.label}</KPill> : null; },
    })),
    { k: "act", label: readOnly ? "Kept" : "Keep", w: "116px", c: true, sv: ({ r }) => (d.keep.has(r.playerId) ? 1 : 0), cell: ({ r }) => <KeepButton row={r} d={d} readOnly={readOnly} /> },
  ];
  // A rule opens each named group; the columns either side of them (the player, the salary, Keep) carry none.
  const cols: Col<Row>[] = raw.map((c, i) => ({ ...c, sep: !!c.g && c.g !== raw[i - 1]?.g }));
  const groups = groupsOf(raw).map((x) => ({ ...x, sep: !!x.label }));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(pg, pages - 1);
  const statement = (
      <div className="mt-3.5 flex flex-wrap items-start gap-3.5">
        <Panel className="flex-[999_1_640px]" data-testid="fo-statement" aria-busy={d.busy || undefined}>
          <Head title={<>{base.name}: Keeper Statement</>}><ChangeLine d={d} className="text-[12px]" /></Head>
          <PanelNote>{view.statusLine} · {view.countLine}{view.problem && <span className="font-semibold text-destructive"> · {view.problem}</span>}</PanelNote>
          <Scroll minWidth={640}>
            <GHead cols={colsStatement}><HC l>{view.statementHead ?? "If Today's Keepers Stay"}</HC>{page.seasons.map((s, i) => <HC key={s} sep={i === 0}>{s}</HC>)}</GHead>
            <StatementRows lines={view.statement} cols={colsStatement} />
          </Scroll>
          {!bare && <PanelFoot>Under a number: where the team ranks in the league that season. After a what-if, the change from the keepers shown first takes its place. Later seasons count the same keepers again, each at that season's cost.</PanelFoot>}
        </Panel>

        <Panel className="flex-[1_1_400px]" data-testid="fo-stands">
          <Head title={<>Where {base.abbr} Stands</>}>
            <Seg items={page.seasons.map((s) => ({ key: String(s), label: String(s) }))} active={String(page.seasons[si])} onChange={(k) => fo.setPlace({ season: Number(k) })} itemClassName="min-h-[28px]" label="Season" />
          </Head>
          {(view.strips[si] ?? []).map((s) => <Strip key={s.key} s={s} others={othersOf(fo, d, base.franchiseId, s.key)} />)}
          <SubHead>Keeper Rules</SubHead>
          {page.rules.map((r) => (
            <GRow key={r.k} cols="minmax(120px,1fr) minmax(120px,1.1fr)" minH={30} data-testid="fo-rule">
              <Cell l mut>{r.k}</Cell><Cell l b>{r.v}</Cell>
            </GRow>
          ))}
          {!bare && <PanelFoot>Each dot is a team, placed at its real total. The green dot is {base.abbr}; a dashed ring marks where it stood before the what-if.</PanelFoot>}
        </Panel>
      </div>
  );
  const pick = (
      <Panel className="mt-3.5" data-testid="fo-pick-keepers">
        <Head title={sectionTitle(view, shape.locked)}>
          <div className="flex flex-wrap items-center gap-2 py-2">
            {page.deadline.day && !shape.locked && <span className="mr-1 text-[12px] text-muted-foreground" data-testid="fo-keep-deadline"><b className="font-semibold text-foreground">Keeper Deadline</b> {page.deadline.day}, {KEEPER_DEADLINE_TIME}{page.deadline.away && page.deadline.open && <> · <span className={cn("font-semibold", NAME_GREEN)}>{page.deadline.away}</span></>}</span>}
            {!shape.locked && <SavedChip d={d} />}
            <Actions fo={fo} d={d} />
          </div>
        </Head>
        <Tools>
          {!bare && <HeadNote>{readOnly ? view.saveNote : `Keep a player or throw him back. The statement and the dots ${pickFirst ? "below" : "above"} move with every change.`}{!readOnly && view.saveNote ? ` ${view.saveNote}` : ""}</HeadNote>}
          <RankBy metrics={page.metrics} rk={rk} />
        </Tools>
        {/* The columns' least widths and the row's padding: inside the look's 1174px card at 1280 (LookKeepersTab.test). */}
        <Scroll minWidth={free ? 1060 : rk.opt ? 1168 : 1088}>
          <GridTable cols={cols} rows={rows} rowKey={({ r }) => r.playerId} sort={sort} onSort={(k) => { setSort(nextSort(sort, k)); setPg(0); }} groups={groups} minH={50}
            limit={PAGE} offset={at * PAGE} tone={({ r }, i) => lookTone(look(r.playerId), i)} rowTestId={({ r }) => `fo-roster-${r.playerId}`} />
        </Scroll>
        {rows.length > PAGE && <Pager page={at} size={PAGE} total={rows.length} noun={["player", "players"]} onPage={setPg} />}
        {!bare && <PanelFoot>{view.foot}</PanelFoot>}
      </Panel>
  );
  return (<>
    <SaveNotice d={d} />
    {pickFirst ? <>{pick}{statement}</> : <>{statement}{pick}</>}
  </>);
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function KeeperTeamViewPhone({ fo }: { fo: KfoProps }) {
  const { page } = fo;
  const team = page.teams.find((t) => t.franchiseId === fo.teamId) ?? page.teams[0];
  if (!team) return null;
  return (
    <div data-testid="fo-team">
      <TeamPicker phone teams={mineFirst(page.teams).map((t) => ({ franchiseId: t.franchiseId, abbr: t.abbr, name: t.name }))} active={team.franchiseId} onPick={(id) => fo.setPlace({ team: id })} />
      <TeamDeskPhone key={team.franchiseId} fo={fo} base={team} />
    </div>
  );
}

function TeamDeskPhone({ fo, base, pickFirst = false }: { fo: KfoProps; base: KfoTeam; pickFirst?: boolean }) {
  const { page, f, si, rk } = fo;
  const { shape } = page;
  const { bare } = useFoEndpoints();
  const d = useDesk(fo, base, page.views[base.franchiseId]);
  const { view } = d;
  const [all, setAll] = useState(false);
  const [sort, setSort] = useState<SortState<string>>(SERVER_ORDER);
  const shownSeasons = page.seasons.slice(0, 3);
  const colsStatement = `minmax(0,1.5fr) repeat(${shownSeasons.length},minmax(0,1fr))`;
  const byId = new Map(page.players.filter((p) => p.franchiseId === base.franchiseId).map((p) => [p.playerId, p] as const));
  type Row = { r: KfoRosterRow; p: KfoPlayer };
  const rows: Row[] = view.roster.flatMap((r) => { const p = byId.get(r.playerId); return p ? [{ r, p }] : []; });
  const readOnly = shape.locked;
  const cols: Col<Row>[] = [
    { k: "name", label: "Player", w: "minmax(0,1fr)", l: true, sv: ({ p }) => p.name, cell: ({ r, p }) => <><KPn id={p.playerId} name={p.name} off={!d.keep.has(r.playerId)} phone marks={kfoMarks(p)} /><Sub team={p.mlbTeam} wrap>{playerLineFor(fo, p, shape.cost === "pick" ? p.now : null, r.spot, rk.opt ? `${rk.head} ${rk.show(p.playerId)}` : null)}</Sub></> },
    ...(shape.cost !== "none" ? [{ k: "c0", label: shape.cost === "salary" ? "Salary" : "Round", w: "58px", ...(shape.cost === "salary" ? { sv: ({ p }: Row) => seasonSort(p, 0, false) } : {}), cell: ({ r }: Row) => <V b sub={shape.values && r.value != null ? `Projected ${f.fv(r.value)}` : undefined}>{r.cost ?? "-"}</V> }] : []),
    ...(shape.values ? [shape.cost === "none"
      ? { k: "v0", label: "Proj $", w: "56px", sv: ({ r }: Row) => r.value, cell: ({ r }: Row) => <V b>{f.fv(r.value)}</V> }
      : { k: "s0", label: "Surplus", w: "62px", sv: ({ r }: Row) => r.surplus, cell: ({ r }: Row) => <span className={cn("font-semibold", toneCls(r.surplus))}>{f.sur(r.surplus)}</span> }] : []),
    { k: "act", label: readOnly ? "Kept" : "Keep", w: "90px", sv: ({ r }) => (d.keep.has(r.playerId) ? 1 : 0), cell: ({ r }) => <KeepButton row={r} d={d} phone readOnly={readOnly} /> },
  ];
  const top = 10;
  // While nothing is saved the notice carries the deadline, the rule and the one Save button.
  const notice = !shape.locked && !!view.notice;
  const head = (
    <>
      <PhoneHead>{base.name}</PhoneHead>
      <PhoneNote top>{view.statusLine} · {view.countLine}{!(notice && !view.changes) && <> · <ChangeLine d={d} /></>}{view.problem && <span className="block font-semibold text-destructive">{view.problem}</span>}{view.saveNote && !bare && <span className="block">{view.saveNote}</span>}</PhoneNote>
      <SaveNotice d={d} phone />
      {!shape.locked && <PhoneButtons cols={notice ? "1.4fr 1fr 1fr" : 2}><Actions fo={fo} d={d} phone /></PhoneButtons>}
      {page.deadline.day && !shape.locked && !notice && <PhoneNote top><b className="font-semibold text-foreground">Keeper Deadline</b> {page.deadline.day}, {KEEPER_DEADLINE_TIME}{page.deadline.away && page.deadline.open ? ` · ${page.deadline.away}` : ""}</PhoneNote>}
    </>
  );
  const statement = (
    <>
      <GHead phone cols={colsStatement}><HC l className="whitespace-normal px-[3px]">{view.statementHead ?? "If Today's Keepers Stay"}</HC>{shownSeasons.map((s, i) => <HC key={s} sep={i === 0} className="px-[3px]">{s}</HC>)}</GHead>
      <StatementRows lines={view.statement} cols={colsStatement} phone />

      <PhoneHead>Where {base.abbr} Stands</PhoneHead>
      <div className="grid gap-1.5 px-3 pb-2.5 pt-1" style={{ gridTemplateColumns: `repeat(${page.seasons.length},minmax(0,1fr))` }}>
        {page.seasons.map((s, i) => <GridButton key={s} on={i === si} onClick={() => fo.setPlace({ season: s })}>{yy(s)}</GridButton>)}
      </div>
      {(view.strips[si] ?? []).slice(0, 3).map((s) => <Strip key={s.key} s={s} phone others={othersOf(fo, d, base.franchiseId, s.key)} />)}
    </>
  );
  const pick = (
    <>
      <PhoneHead>{sectionTitle(view, shape.locked)}</PhoneHead>
      {page.metrics && <div className="px-3 pb-2"><RankBy metrics={page.metrics} rk={rk} phone /></div>}
      <GridTable cols={cols} rows={rows} rowKey={({ r }) => r.playerId} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} limit={all ? undefined : top} phone minH={54} tone={({ r }, i) => (keepLook(view, r.playerId, d.keep.has(r.playerId)) === "kept" ? "mine" : i % 2 === 1 ? "alt" : null)} rowTestId={({ r }) => `fo-roster-${r.playerId}`} />
      {rows.length > top && <PhoneButtons><TryButton phone onClick={() => setAll(!all)}>{all ? `Show the top ${top}` : `Show all ${rows.length}`}</TryButton></PhoneButtons>}
      {!bare && <PhoneNote>{shape.cost === "none" ? "Most Proj $ first." : "Most surplus first."} {readOnly ? "The statement and the dots move with every change." : "A green outline is a suggestion or an unsaved pick. A navy button is a keeper saved on file."}</PhoneNote>}
    </>
  );
  const rules = (
    <>
      <PhoneHead>Keeper Rules</PhoneHead>
      {page.rules.map((r) => (
        <GRow key={r.k} cols="minmax(0,1fr) minmax(0,1.1fr)" phone minH={36} data-testid="fo-rule">
          <Cell l mut>{r.k}</Cell><Cell l b>{r.v}</Cell>
        </GRow>
      ))}
    </>
  );
  return pickFirst ? <>{head}{pick}{statement}{rules}</> : <>{head}{statement}{pick}{rules}</>;
}

// ── Pick My Keepers ────────────────────────────────────────

/** What Pick My Keepers says to a reader with no team in the league. */
export const NO_TEAM_NOTE = "You have no team in this league. Team View shows any team's keepers.";

/**
 * Pick My Keepers: the reader's own team and nothing else, with the roster to pick from first and the statement under
 * it. The same desk as the Team View (one what-if, one Save Keepers), without the team picker. Every Declare button of
 * a keeper league opens here (../foRoute PICK_MY_KEEPERS_HREF).
 */
export function PickMyKeepers({ fo }: { fo: KfoProps }) {
  const team = fo.page.teams.find((t) => t.franchiseId === fo.page.myFranchiseId);
  if (!team) return <Panel className="mt-3.5" data-testid="fo-mine"><PanelNote>{NO_TEAM_NOTE}</PanelNote></Panel>;
  return <div data-testid="fo-mine"><TeamDesk key={team.franchiseId} fo={fo} base={team} pickFirst /></div>;
}

export function PickMyKeepersPhone({ fo }: { fo: KfoProps }) {
  const team = fo.page.teams.find((t) => t.franchiseId === fo.page.myFranchiseId);
  if (!team) return <div data-testid="fo-mine"><PhoneNote top>{NO_TEAM_NOTE}</PhoneNote></div>;
  return <div data-testid="fo-mine"><TeamDeskPhone key={team.franchiseId} fo={fo} base={team} pickFirst /></div>;
}
