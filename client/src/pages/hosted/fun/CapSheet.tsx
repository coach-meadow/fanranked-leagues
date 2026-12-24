/**
 * Cap sheet in the fun format (dynasty build plan 2.7b; keeper engine, Oct 8 2026): every team's salaries, dead
 * money, traded cap, used and room for the season as rows; tap a team for its players with their salary, seasons
 * kept and Player Values surplus. The commissioner sets a salary in a sheet, imports rosters and generates salaries.
 * Options, extensions and tags are gone. A contract league also has the Five Seasons view and its what-if
 * (ContractBooks.tsx) and the commissioner's contract edit.
 */
import { useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { invalidateLeague } from "./leagueKeys";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, Stepper, rowKeys, fmtMoney, BigButton, SheetActions } from "./AppShell";
import { DeskStepper } from "./DesktopShell";
import { Sheet, Field, Select, Toggle, inputCls, errMsg } from "./Sheet";
import type { PanelCtx } from "./TradesPanel";
import { RosterImportSheet } from "./RosterImportSheet";
import { byCapRoom, CAP_PROJECTED_LABEL, capPlayerLine, capSheetEmptyLine, capSheetNote, capSurplus, capSurplusLabel, capTradedNet, capUnderFloorLine, leagueCapOf, luxuryTaxLine, teamCapLine, CAP_DRAFTED_PAST, CAP_OVER_AFTER_DRAFT } from "@shared/hosted/contracts";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { CONTRACT_TYPE_LABELS, CONTRACT_YEARS_MAX, EDITABLE_CONTRACT_TYPES } from "@shared/hosted/contractMode";
import { CapBooks } from "./ContractBooks";
import { ToggleChip } from "./Sheet";

const money = (unit: string, n: number) => fmtMoney(n, unit);

/** A salary edit reaches every view that prints it: the roster reads, the team page (team-day, with its cap line) and
 *  the Dynasty tab's Team Rosters.
 */
function refreshSalaryViews(qc: QueryClient, leagueId: string) {
  qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? "").startsWith(`/api/hosted/leagues/${leagueId}/roster`) });
  void invalidateLeague(qc, leagueId, "/fun/team-day");
  void invalidateLeague(qc, leagueId, "/dynasty");
}

export function CapSheet({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  // A contract league also reads its books five seasons at a time (ContractBooks.CapBooks).
  const [five, setFive] = useState(false);
  const contracts = contractModeOn(ctx.settings);
  const pad = compact ? "px-4" : "px-6";
  const views = contracts ? (
    <div className={`flex gap-1.5 ${pad} pt-2`}>
      <ToggleChip on={!five} onClick={() => setFive(false)}>One Season</ToggleChip>
      <ToggleChip on={five} onClick={() => setFive(true)}>Five Seasons</ToggleChip>
    </div>
  ) : null;
  if (contracts && five) return <div>{views}<CapBooks ctx={ctx} compact={compact} /></div>;
  return <div>{views}<CapSeason ctx={ctx} compact={compact} /></div>;
}

/**
 * One season's cap sheet: the season in view, its read, the teams by cap room and the league cap, and the commissioner's
 * open sheet (a salary edit, Generate, Convert, Import Rosters). Today's sheet below and the hosted phone's Cap Sheet
 * (pages/hosted/phone/screens/frontOffice/CapScreen.tsx) both run it.
 */
export function useCapSeason(ctx: PanelCtx) {
  const [season, setSeason] = useState(ctx.seasonYear);
  const key = `/api/hosted/leagues/${ctx.leagueId}/cap-sheet?season=${season}`;
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [key] });
  const [editing, setEditing] = useState<any | null>(null);
  const [importingRosters, setImportingRosters] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [converting, setConverting] = useState(false);
  const unit: string = data?.capUnit ?? "$";
  const sheets: any[] = byCapRoom(data?.sheets ?? []);
  // The league cap is the one most teams carry; a team with its own cap change shows its number.
  const leagueCap: number = leagueCapOf(sheets);
  const values: Record<string, { dollars: number }> = data?.values ?? {};
  const kept: Record<string, number> = data?.kept ?? {};
  // A season ahead of the salaries on the books is projected (capSheetPage): the note says so and each priced row is marked.
  const projectedIds = new Set<string>(data?.projectedIds ?? []);
  return { season, setSeason, key, data, isLoading, error, refetch, editing, setEditing, importingRosters, setImportingRosters, generating, setGenerating, converting, setConverting, unit, sheets, leagueCap, values, kept, projectedIds };
}

/** The commissioner's open sheet over the cap sheet: the salary (or contract) edit, Generate, Convert, Import Rosters. */
export function CapSheetLayers({ ctx, cap }: { ctx: PanelCtx; cap: ReturnType<typeof useCapSeason> }) {
  const qc = useQueryClient();
  const { key, editing, setEditing, generating, setGenerating, converting, setConverting, importingRosters, setImportingRosters } = cap;
  return (
    <>
      {editing && (contractModeOn(ctx.settings)
        ? <ContractSheet ctx={ctx} player={editing} queryKey={key} onClose={() => setEditing(null)} />
        : <SalarySheet ctx={ctx} player={editing} queryKey={key} onClose={() => setEditing(null)} />)}
      {generating && <GenerateSheet ctx={ctx} queryKey={key} onClose={() => setGenerating(false)} />}
      {converting && <ConvertSheet ctx={ctx} queryKey={key} onClose={() => setConverting(false)} />}
      {importingRosters && <RosterImportSheet ctx={ctx} onClose={() => { setImportingRosters(false); qc.invalidateQueries({ queryKey: [key] }); }} />}
    </>
  );
}

/** One season's sheet, with the stepper (every cap league; a contract league's One Season view). */
function CapSeason({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const cap = useCapSeason(ctx);
  const { season, setSeason, data, isLoading, setEditing, setImportingRosters, setGenerating, setConverting, unit, sheets, leagueCap, values, kept, projectedIds } = cap;
  const [open, setOpen] = useState<string | null>(ctx.myFranchiseId);
  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "A team";
  const pad = compact ? "px-4" : "px-6";
  const cols = compact ? "minmax(0,1.4fr) repeat(3,minmax(0,1fr))" : "minmax(0,1.6fr) repeat(5,minmax(0,1fr))";
  return (
    <div>
      <div className={`flex items-center gap-2 ${pad} py-2`}>
        {compact ? <Stepper label={`${season} cap`} onPrev={() => setSeason(season - 1)} onNext={() => setSeason(season + 1)} /> : <DeskStepper label={`${season} cap`} onPrev={() => setSeason(season - 1)} onNext={() => setSeason(season + 1)} />}
        {ctx.isCommissioner && <SmallButton variant="outline" onClick={() => setImportingRosters(true)}>Import Rosters</SmallButton>}
        {ctx.isCommissioner && <SmallButton variant="outline" onClick={() => setGenerating(true)}>Generate Salaries</SmallButton>}
        {ctx.isCommissioner && <SmallButton variant="outline" onClick={() => setConverting(true)}>Convert Salaries</SmallButton>}
      </div>
      {isLoading ? <div className={`${pad} py-3 text-sm text-muted-foreground`}>Loading the cap sheet.</div> : (
        <>
          {data?.projectedNote && <div className={`${pad} pb-2 text-[12px] text-muted-foreground`}>{data.projectedNote}</div>}
          <div className={`grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: cols }}>
            <span>Team</span><span className="text-right">Salaries</span>{!compact && <><span className="text-right">Dead</span><span className="text-right">Traded</span></>}<span className="text-right">Used</span><span className="text-right">Room</span>
          </div>
          {sheets.map((s, i) => (
            <div key={s.franchiseId}>
              <div {...rowKeys(() => setOpen(open === s.franchiseId ? null : s.franchiseId))} className={`grid min-h-[46px] cursor-pointer items-center border-b border-border/70 ${pad} py-2 text-sm ${i % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
                <span className={`min-w-0 break-words ${s.franchiseId === ctx.myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{fname(s.franchiseId)}{s.floorShortfall > 0 && <span className="block text-[11px] font-normal text-amber-700">{capUnderFloorLine(s.floorShortfall, unit)}</span>}{data?.draftFlags?.[s.franchiseId] && <span className="block text-[11px] font-normal text-destructive">{CAP_OVER_AFTER_DRAFT}</span>}{s.capTotal !== leagueCap ? <span className="block text-[11px] font-normal text-muted-foreground">{teamCapLine(s.capTotal, unit)}</span> : null}</span>
                <span className="text-right tabular-nums">{money(unit, s.salaries)}</span>
                {!compact && <><span className="text-right tabular-nums">{money(unit, s.deadCap)}</span><span className="text-right tabular-nums">{capTradedNet(s) === 0 ? "-" : money(unit, capTradedNet(s))}</span></>}
                <span className="text-right tabular-nums">{money(unit, s.used)}</span>
                <span className={`text-right font-bold tabular-nums ${s.room < 0 ? "text-destructive" : ""}`}>{money(unit, s.room)}{s.luxuryTax > 0 && <span className="block text-[10px] font-normal text-muted-foreground">{luxuryTaxLine(s.luxuryTax, unit)}</span>}</span>
              </div>
              {open === s.franchiseId && (
                <div className="border-b border-border bg-muted/30">
                  {s.contracts.length === 0 && <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>{capSheetEmptyLine(season)}</div>}
                  {s.contracts.map((c: any) => { const v = values[c.playerId]?.dollars; const sur = capSurplus(v, c.salary); return (
                    <div key={c.playerId} className={`grid min-h-[40px] items-center gap-2 ${pad} py-1.5 text-[13px]`} style={{ gridTemplateColumns: "minmax(0,1.6fr) repeat(2,minmax(0,1fr)) auto" }}>
                      <span className="min-w-0 break-words font-semibold">{data?.playersById?.[c.playerId]?.name ?? c.playerId}<span className="ml-1 text-[11px] font-normal text-muted-foreground">{c.slot === "il" ? " IL" : c.slot === "minors" ? " MiLB" : ""}</span><span className="block text-[11px] font-normal text-muted-foreground">{capPlayerLine(c, kept[c.playerId] ?? 0, unit)}{projectedIds.has(c.playerId) ? ` · ${CAP_PROJECTED_LABEL}` : ""}</span>{data?.draftFlags?.[s.franchiseId]?.playerIds?.includes(c.playerId) && <span className="block text-[11px] font-normal text-destructive">{CAP_DRAFTED_PAST}</span>}</span>
                      <span className="text-right tabular-nums">{money(unit, c.hit)}</span>
                      <span className="text-right tabular-nums">{v != null ? <>{money(unit, v)} <span className={`text-[10px] ${sur! >= 0 ? "text-primary" : "text-destructive"}`}>{capSurplusLabel(sur!)}</span></> : "-"}</span>
                      <span className="flex justify-end">{ctx.isCommissioner && <SmallButton size="xs" variant="outline" onClick={() => setEditing({ ...c, franchiseId: s.franchiseId, name: data?.playersById?.[c.playerId]?.name ?? c.playerId })}>Edit</SmallButton>}</span>
                    </div>
                  ); })}
                </div>
              )}
            </div>
          ))}
          <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{capSheetNote(unit, leagueCap, sheets[0]?.floor)}</div>
        </>
      )}
      <CapSheetLayers ctx={ctx} cap={cap} />
    </div>
  );
}

/** The commissioner sets one player's salary for the season. */
function SalarySheet({ ctx, player, queryKey, onClose }: { ctx: PanelCtx; player: any; queryKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [salary, setSalary] = useState(String(player.salary));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/contracts/${player.playerId}`, { salary: Number(salary) });
      toast({ title: "Salary saved" });
      qc.invalidateQueries({ queryKey: [queryKey] });
      refreshSalaryViews(qc, ctx.leagueId);
      onClose();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={`Salary for ${player.name}`} onClose={onClose}>
      <Field label="Salary This Season" hint="What he counts against the cap this season. A keeper's raise comes at the Keeper Deadline."><input type="number" min={0} max={100000} value={salary} onChange={(e) => setSalary(e.target.value)} className={inputCls} /></Field>
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={save} disabled={busy || !(Number(salary) >= 0) || salary.trim() === ""}>{busy ? "Saving" : "Save Salary"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

/**
 * A contract league: the commissioner changes any contract, its salary, years, start season and type, with
 * a reason the league sees in its log (PUT /contracts/:playerId/terms, server/hosted/contracts.ts setContractTerms).
 */
function ContractSheet({ ctx, player, queryKey, onClose }: { ctx: PanelCtx; player: any; queryKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [salary, setSalary] = useState(String(player.salary));
  const [years, setYears] = useState(String(Math.max(1, Number(player.years) || 1)));
  const [start, setStart] = useState(String(player.startSeason));
  const [type, setType] = useState<string>(EDITABLE_CONTRACT_TYPES.includes(player.contractType) ? player.contractType : "standard");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("PUT", `/api/hosted/leagues/${ctx.leagueId}/contracts/${player.playerId}/terms`, { salary: Number(salary), years: Number(years), startSeason: Number(start), contractType: type, reason: reason.trim() || undefined, team: player.franchiseId });
      const j = await r.json();
      toast({ title: "Contract saved", description: j.change || undefined });
      qc.invalidateQueries({ queryKey: [queryKey] });
      refreshSalaryViews(qc, ctx.leagueId);
      onClose();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={`Contract for ${player.name}`} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Salary" hint="His salary from this season on. It can rise at each rollover."><input type="number" min={0} max={100000} value={salary} onChange={(e) => setSalary(e.target.value)} className={inputCls} /></Field>
        <Field label="Years"><Select value={years} onChange={setYears}>{Array.from({ length: CONTRACT_YEARS_MAX }, (_, i) => i + 1).map((y) => <option key={y} value={y}>{y === 1 ? "1 Year" : `${y} Years`}</option>)}</Select></Field>
        <Field label="Start Season"><input type="number" value={start} onChange={(e) => setStart(e.target.value)} className={inputCls} /></Field>
        <Field label="Contract Type"><Select value={type} onChange={setType}>{EDITABLE_CONTRACT_TYPES.map((t) => <option key={t} value={t}>{CONTRACT_TYPE_LABELS[t]}</option>)}</Select></Field>
        <Field label="Reason" hint="The league sees it beside the change." className="sm:col-span-2"><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} className={inputCls} /></Field>
      </div>
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={save} disabled={busy || salary.trim() === "" || !(Number(salary) >= 0)}>{busy ? "Saving" : "Save Contract"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

/** Generate Salaries: price every rostered player from Player Values or a rank curve, preview, then apply. */
function GenerateSheet({ ctx, queryKey, onClose }: { ctx: PanelCtx; queryKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [source, setSource] = useState<string>("values");
  const [scale, setScale] = useState("1");
  const [minSalary, setMinSalary] = useState("1");
  const [roundTo, setRoundTo] = useState<string>("1");
  const [includeContracted, setIncludeContracted] = useState(false);
  const [preview, setPreview] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const options = () => ({ source: source === "values" ? "values" : "rank", rankSource: source === "consensus" ? "consensus" : "staff", scale: Number(scale) || 1, minSalary: Math.max(0, Number(minSalary) || 0), roundTo: Number(roundTo), includeContracted });
  const run = async (apply: boolean) => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/contracts/generate`, { options: options(), apply });
      const j = await r.json();
      if (apply) {
        toast({ title: `${j.applied} salaries set` });
        qc.invalidateQueries({ queryKey: [queryKey] });
        refreshSalaryViews(qc, ctx.leagueId);
        onClose();
      } else setPreview(j);
    } catch (e) { toast({ title: apply ? "Salaries not set" : "Preview failed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const unit: string = preview?.unit ?? "$";
  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "A team";
  const total = (preview?.rows ?? []).reduce((n: number, r: any) => n + r.salary, 0);
  return (
    <Sheet title="Generate Salaries" onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={SETTINGS_HELP.generateSource.label} help="generateSource" hint="Player Values prices each player at his dollars in this league. A rank curve spreads the league's whole cap over the rostered players by rank." className="sm:col-span-2">
          <Select value={source} onChange={(v) => { setSource(v); setPreview(null); }}><option value="values">League Player Values</option><option value="staff">Staff rankings curve</option><option value="consensus">Consensus rankings curve</option></Select>
        </Field>
        <Field label="Scale" help="generateScale" hint="Multiplies every salary. 1 keeps the source dollars."><input type="number" min={0.1} max={10} step={0.05} value={scale} onChange={(e) => { setScale(e.target.value); setPreview(null); }} className={inputCls} /></Field>
        <Field label="Minimum Salary" help="generateMinSalary" hint="Players without a value or rank sign at this."><input type="number" min={0} value={minSalary} onChange={(e) => { setMinSalary(e.target.value); setPreview(null); }} className={inputCls} /></Field>
        <Field label="Round To" help="generateRoundTo"><Select value={roundTo} onChange={(v) => { setRoundTo(v); setPreview(null); }}><option value="1">Whole dollars</option><option value="0.5">Half dollars</option></Select></Field>
        <div className="flex items-end"><Toggle label="Include Players with a Salary" help="generateIncludeContracted" hint="Off: only players without a salary. On: every rostered player." checked={includeContracted} onChange={(v) => { setIncludeContracted(v); setPreview(null); }} /></div>
      </div>
      {preview && (
        <div className="mt-3 max-h-[45vh] overflow-y-auto rounded-md border border-border">
          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,0.7fr)_minmax(0,0.7fr)] gap-2 border-b border-border bg-card px-3 py-1.5 text-[11px] font-bold text-muted-foreground"><span>Player</span><span>Team</span><span className="text-right">Now</span><span className="text-right">New</span></div>
          {preview.rows.length === 0 && <div className="px-3 py-2 text-[12px] text-muted-foreground">Every rostered player already has a salary. Turn on the toggle to reprice them.</div>}
          {preview.rows.map((r: any) => (
            <div key={r.playerId} className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,0.7fr)_minmax(0,0.7fr)] gap-2 border-b border-border/60 px-3 py-1 text-[12px]">
              <span className="break-words">{r.name}{r.fallback && <span className="ml-1 text-[10px] text-muted-foreground">minimum</span>}</span>
              <span className="break-words text-muted-foreground">{fname(r.franchiseId)}</span>
              <span className="text-right tabular-nums text-muted-foreground">{r.current == null ? "none" : money(unit, r.current)}</span>
              <span className="text-right font-semibold tabular-nums">{money(unit, r.salary)}</span>
            </div>
          ))}
          {preview.rows.length > 0 && <div className="px-3 py-1.5 text-[11px] text-muted-foreground">{preview.rows.length} players, {money(unit, Math.round(total * 100) / 100)} in all.{preview.missing > 0 ? ` ${preview.missing} had no ${source === "values" ? "value" : "rank"} and sign at the minimum.` : ""}</div>}
        </div>
      )}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        {preview ? <BigButton onClick={() => run(true)} disabled={busy || preview.rows.length === 0}>{busy ? "Saving" : "Apply Salaries"}</BigButton> : <BigButton onClick={() => run(false)} disabled={busy}>{busy ? "Working" : "Preview"}</BigButton>}
      </SheetActions>
    </Sheet>
  );
}

/** Salary Converter: raise or cut the salaries on the books by dollars or a percent, for one team or all, preview, then apply. */
function ConvertSheet({ ctx, queryKey, onClose }: { ctx: PanelCtx; queryKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [mode, setMode] = useState<string>("percent");
  const [amount, setAmount] = useState("");
  const [team, setTeam] = useState("");
  const [minSalary, setMinSalary] = useState("1");
  const [roundTo, setRoundTo] = useState<string>("1");
  const [preview, setPreview] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPreview(null); };
  const run = async (apply: boolean) => {
    setBusy(true);
    try {
      const options = { mode, amount: Number(amount), franchiseId: team || null, minSalary: Math.max(0, Number(minSalary) || 0), roundTo: Number(roundTo) };
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/contracts/convert`, { options, apply, token: apply ? preview?.token : undefined });
      const j = await r.json();
      if (apply) {
        toast({ title: `${j.applied} ${j.applied === 1 ? "salary" : "salaries"} changed` });
        qc.invalidateQueries({ queryKey: [queryKey] });
        refreshSalaryViews(qc, ctx.leagueId);
        onClose();
      } else setPreview(j);
    } catch (e) { setPreview(null); toast({ title: apply ? "Salaries not changed" : "Preview failed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const unit: string = preview?.unit ?? "$";
  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "A team";
  const grid = "grid grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,0.7fr)_minmax(0,0.7fr)] gap-2";
  return (
    <Sheet title="Salary Converter" onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={SETTINGS_HELP.convertBy.label} help="convertBy"><Select value={mode} onChange={change(setMode)}><option value="percent">Percent</option><option value="dollars">Dollars</option></Select></Field>
        <Field label={SETTINGS_HELP.convertAmount.label} help="convertAmount" hint="Use a minus sign to cut."><input type="number" step="any" value={amount} onChange={(e) => change(setAmount)(e.target.value)} className={inputCls} aria-label="Amount" /></Field>
        <Field label={SETTINGS_HELP.convertTeam.label} help="convertTeam"><Select value={team} onChange={change(setTeam)}><option value="">All teams</option>{ctx.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>
        <Field label={SETTINGS_HELP.convertMinSalary.label} help="convertMinSalary"><input type="number" min={0} value={minSalary} onChange={(e) => change(setMinSalary)(e.target.value)} className={inputCls} aria-label="Minimum Salary" /></Field>
        <Field label={SETTINGS_HELP.convertRoundTo.label} help="convertRoundTo"><Select value={roundTo} onChange={change(setRoundTo)}><option value="1">Whole dollars</option><option value="0.5">Half dollars</option></Select></Field>
      </div>
      {preview && (
        <div className="mt-3 max-h-[45vh] overflow-y-auto rounded-md border border-border">
          <div className={`${grid} border-b border-border bg-card px-3 py-1.5 text-[11px] font-bold text-muted-foreground`}><span>Player</span><span>Team</span><span className="text-right">Now</span><span className="text-right">New</span></div>
          {preview.rows.length === 0 && <div className="px-3 py-2 text-[12px] text-muted-foreground">No salary would change.</div>}
          {preview.rows.map((r: any) => (
            <div key={r.playerId} className={`${grid} border-b border-border/60 px-3 py-1 text-[12px]`}>
              <span className="break-words">{r.name}{r.atMinimum && <span className="ml-1 text-[10px] text-muted-foreground">minimum</span>}</span>
              <span className="break-words text-muted-foreground">{fname(r.franchiseId)}</span>
              <span className="text-right tabular-nums text-muted-foreground">{money(unit, r.current)}</span>
              <span className="text-right font-semibold tabular-nums">{money(unit, r.salary)}</span>
            </div>
          ))}
          {preview.rows.length > 0 && <div className="px-3 py-1.5 text-[11px] text-muted-foreground">{preview.rows.length} {preview.rows.length === 1 ? "player" : "players"}, {money(unit, preview.totalBefore)} to {money(unit, preview.totalAfter)}.{preview.unchanged > 0 ? ` ${preview.unchanged} stay where they are.` : ""} Applying posts this to league chat.</div>}
        </div>
      )}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        {preview ? <BigButton onClick={() => run(true)} disabled={busy || preview.rows.length === 0}>{busy ? "Saving" : "Apply Change"}</BigButton> : <BigButton onClick={() => run(false)} disabled={busy || !Number(amount)}>{busy ? "Working" : "Preview"}</BigButton>}
      </SheetActions>
    </Sheet>
  );
}
