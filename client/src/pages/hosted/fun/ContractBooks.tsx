/**
 * A contract league's books on the website: the Cap Sheet's
 * Five Seasons view with the league's totals, the what-if, the cut penalty in the drop sheet, and the player card's
 * Contract tab (each season's salary beside Frank's value, and the contract history). Every number comes from the server
 * (server/hosted/capSheetPage.ts capBooksPage and capWhatIfPage, dropRules.cutPenaltiesFor, contractCard.ts); this file
 * lays them out. Frank's values show when the league shows them, and each manager can hide them here (kept per browser).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, BigButton, SheetActions, fmtMoney, Loading } from "./AppShell";
import { Sheet, Field, Select, inputCls, errMsg } from "./Sheet";
import { MY_ROW, useFramePad, useLeagueFrame } from "./leagueFrame";
import { TeamTag } from "./teamRows";
import type { PanelCtx } from "./TradesPanel";
import { CONTRACT_VALUE_TOGGLE } from "@shared/hosted/keeperOutlook";
import { bookSeasonNote } from "@shared/hosted/capWhatIf";
import { typeLabelShown } from "@shared/hosted/contractMode";

const VALUES_KEY = "fr-contract-values";

/** Each manager's own switch for Frank's values beside contracts (on unless they hid them). */
export function useFrankValuesToggle(): [boolean, (on: boolean) => void] {
  const [show, setShow] = useState<boolean>(() => { try { return window.localStorage.getItem(VALUES_KEY) !== "off"; } catch { return true; } });
  const set = (on: boolean) => { setShow(on); try { window.localStorage.setItem(VALUES_KEY, on ? "on" : "off"); } catch { /* a private window keeps it for the page */ } };
  return [show, set];
}

export function ValuesSwitch({ show, onChange }: { show: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
      <input type="checkbox" checked={show} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
      {CONTRACT_VALUE_TOGGLE}
    </label>
  );
}

const cell = (unit: string, n: number | null | undefined) => (n == null ? "-" : fmtMoney(n, unit));

// ── The Cap Sheet's Five Seasons view ─────────────────────────────────────────

export function CapBooks({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const { data, isLoading, error } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/cap-books`] });
  // On the League tab the card's "i" carries the notes (CapSheetCard) and every team starts closed.
  const framed = useLeagueFrame() != null;
  const [open, setOpen] = useState<string | null>(framed ? null : ctx.myFranchiseId);
  const [whatIf, setWhatIf] = useState(false);
  const [showValues, setShowValues] = useFrankValuesToggle();
  const pad = useFramePad(compact ? "px-4" : "px-6");
  if (isLoading) return <Loading pad={pad} />;
  if (error || !data) return <div className={`${pad} py-3 text-sm text-muted-foreground`}>{errMsg(error) || "The books did not load."}</div>;
  const unit: string = data.capUnit ?? "$";
  const seasons: number[] = data.seasons ?? [];
  const values = !!data.values?.on && showValues;
  const cols = `minmax(0,1.6fr) repeat(${seasons.length},minmax(0,1fr))`;
  return (
    <div>
      <div className={`flex flex-wrap items-center gap-3 ${pad} py-2`}>
        {(ctx.myFranchiseId || ctx.isCommissioner) && <SmallButton variant="outline" onClick={() => setWhatIf(true)}>What If</SmallButton>}
        {data.values?.on && <ValuesSwitch show={showValues} onChange={setShowValues} />}
      </div>
      {!framed && <div className={`${pad} pb-2 text-[12px] text-muted-foreground`}>{data.note}</div>}

      <div className={`grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: cols }}>
        <span>League</span>{seasons.map((s) => <span key={s} className="text-right">{s}</span>)}
      </div>
      {([["Cap", (l: any) => cell(unit, l.cap)], ["Used", (l: any) => cell(unit, l.used)], ["Average Room", (l: any) => cell(unit, l.avgRoom)], ["Teams Over", (l: any) => String(l.over)]] as const).map(([label, f]) => (
        <div key={label} className={`grid border-b border-border/50 ${pad} py-1 text-[13px]`} style={{ gridTemplateColumns: cols }}>
          <span className="text-muted-foreground">{label}</span>{(data.league ?? []).map((l: any) => <span key={l.season} className="text-right tabular-nums">{f(l)}</span>)}
        </div>
      ))}

      <div className={`mt-3 grid border-b border-border/70 bg-card ${pad} py-1.5 text-[11px] font-bold text-muted-foreground`} style={{ gridTemplateColumns: cols }}>
        <span>Team Room</span>{seasons.map((s) => <span key={s} className="text-right">{s}</span>)}
      </div>
      {(data.teams ?? []).map((t: any, i: number) => (
        <div key={t.franchiseId}>
          <button type="button" onClick={() => setOpen(open === t.franchiseId ? null : t.franchiseId)} className={`grid min-h-[44px] w-full items-center border-b border-border/70 ${pad} py-2 text-left text-sm ${framed && t.franchiseId === ctx.myFranchiseId ? MY_ROW : i % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: cols }}>
            {framed ? <TeamTag id={t.franchiseId} name={t.name} logoOf={(id) => ctx.franchises.find((f) => f.id === id)?.logoUrl ?? null} className="text-[13px]" /> : <span className={`min-w-0 break-words ${t.franchiseId === ctx.myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{t.name}</span>}
            {t.seasons.map((s: any) => (
              <span key={s.season} className={`text-right tabular-nums ${s.over ? "font-bold text-destructive" : ""}`}>{fmtMoney(s.room, unit)}<span className="block text-[10px] font-normal text-muted-foreground">{bookSeasonNote(s, unit)}</span></span>
            ))}
          </button>
          {open === t.franchiseId && (
            <div className="border-b border-border bg-muted/30">
              {t.players.length === 0 && <div className={`${pad} py-2 text-[12px] text-muted-foreground`}>No contracts on the books.</div>}
              {t.players.map((p: any) => (
                <div key={p.playerId} className={`grid min-h-[40px] items-center ${pad} py-1.5 text-[13px]`} style={{ gridTemplateColumns: cols }}>
                  <span className="min-w-0 break-words font-semibold">{p.name}<span className="block text-[11px] font-normal text-muted-foreground">{p.term} · {p.yearsText}{typeLabelShown(p.typeLabel) ? ` · ${p.typeLabel}` : ""}</span></span>
                  {p.seasons.map((c: any) => (
                    <span key={c.season} className="text-right tabular-nums">{cell(unit, c.hit)}{values && c.value != null && <span className="block text-[10px] text-muted-foreground">{data.values.head} {fmtMoney(c.value, unit)}</span>}</span>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      {!framed && values && data.values.note && <div className={`${pad} py-2 text-[11px] text-muted-foreground`}>{data.values.note}</div>}
      {whatIf && <WhatIfSheet ctx={ctx} books={data} onClose={() => setWhatIf(false)} />}
    </div>
  );
}

// ── What-if ──────────────────────────────────────────────────────────────────

/** Try cuts, signings and a trade on one team's books (nothing is saved): its room by season before and after. */
export function WhatIfSheet({ ctx, books, onClose }: { ctx: PanelCtx; books: any; onClose: () => void }) {
  const { toast } = useToast();
  const [team, setTeam] = useState<string>(ctx.myFranchiseId ?? ctx.franchises[0]?.id ?? "");
  const [cuts, setCuts] = useState<string[]>([]);
  const [signings, setSignings] = useState<{ label: string; salary: number; years: number }[]>([]);
  const [trade, setTrade] = useState<{ playerId: string; to: string }[]>([]);
  const [salary, setSalary] = useState("");
  const [years, setYears] = useState("1");
  const [label, setLabel] = useState("");
  const [movePlayer, setMovePlayer] = useState("");
  const [moveTo, setMoveTo] = useState("");
  const [result, setResult] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const unit: string = books.capUnit ?? "$";
  const maxYears = Math.max(1, books.maxYears ?? 5);
  const mine: any[] = (books.teams ?? []).find((t: any) => t.franchiseId === team)?.players ?? [];
  const everyone: { playerId: string; name: string; team: string; franchiseId: string }[] = (books.teams ?? []).flatMap((t: any) => t.players.map((p: any) => ({ playerId: p.playerId, name: p.name, team: t.name, franchiseId: t.franchiseId })));
  const nameOf = (id: string) => everyone.find((p) => p.playerId === id)?.name ?? id;
  const teamName = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "Team";
  const run = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/cap-books/what-if`, { team, scenario: { cuts, signings, trade } });
      setResult(await r.json());
    } catch (e) { toast({ title: "What if did not run", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const reset = () => setResult(null);
  return (
    <Sheet title="What If" onClose={onClose} wide>
      <div className="text-[12px] text-muted-foreground">Try cuts, signings and a trade on a team's books. Nothing is saved.</div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {ctx.isCommissioner && <Field label="Team"><Select value={team} onChange={(v) => { setTeam(v); setCuts([]); reset(); }}>{ctx.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>}
        <Field as="div" label="Cut" className="sm:col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {mine.length === 0 && <span className="text-[12px] text-muted-foreground">No contracts to cut.</span>}
            {mine.map((p) => { const on = cuts.includes(p.playerId); return (
              <button key={p.playerId} type="button" aria-pressed={on} onClick={() => { setCuts(on ? cuts.filter((x) => x !== p.playerId) : [...cuts, p.playerId]); reset(); }} className={`rounded-md border px-2 py-1 text-[12px] ${on ? "border-destructive bg-destructive/10 font-semibold" : "border-border"}`}>{p.name}</button>
            ); })}
          </div>
        </Field>
        <Field as="div" label="Sign" className="sm:col-span-2">
          <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_auto] gap-2">
            <input aria-label="Who" placeholder="Who (optional)" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} className={inputCls} />
            <input aria-label="Salary" type="number" min={0} placeholder="Salary" value={salary} onChange={(e) => setSalary(e.target.value)} className={inputCls} />
            <Select aria-label="Contract Years" value={years} onChange={setYears}>{Array.from({ length: maxYears }, (_, i) => i + 1).map((y) => <option key={y} value={y}>{y === 1 ? "1 Year" : `${y} Years`}</option>)}</Select>
            <SmallButton variant="outline" disabled={salary.trim() === "" || !(Number(salary) >= 0)} onClick={() => { setSignings([...signings, { label: label.trim(), salary: Number(salary), years: Number(years) }]); setSalary(""); setLabel(""); reset(); }}>Add</SmallButton>
          </div>
          {signings.map((s, i) => <div key={i} className="mt-1 flex items-center justify-between text-[12px]"><span>{s.label || "A player"}: {s.years === 1 ? `${fmtMoney(s.salary, unit)}, 1 year` : `starting at ${fmtMoney(s.salary, unit)}, ${s.years} years`}</span><button type="button" className="text-primary" onClick={() => { setSignings(signings.filter((_, j) => j !== i)); reset(); }}>Remove</button></div>)}
        </Field>
        <Field as="div" label="Trade" className="sm:col-span-2">
          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto] gap-2">
            <Select aria-label="Player to Trade" value={movePlayer} onChange={setMovePlayer}><option value="">Player</option>{everyone.map((p) => <option key={p.playerId} value={p.playerId}>{p.name} ({p.team})</option>)}</Select>
            <Select aria-label="Goes To" value={moveTo} onChange={setMoveTo}><option value="">Goes To</option>{ctx.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>
            <SmallButton variant="outline" disabled={!movePlayer || !moveTo} onClick={() => { setTrade([...trade.filter((a) => a.playerId !== movePlayer), { playerId: movePlayer, to: moveTo }]); setMovePlayer(""); setMoveTo(""); reset(); }}>Add</SmallButton>
          </div>
          {trade.map((a) => <div key={a.playerId} className="mt-1 flex items-center justify-between text-[12px]"><span>{nameOf(a.playerId)} to {teamName(a.to)}</span><button type="button" className="text-primary" onClick={() => { setTrade(trade.filter((x) => x.playerId !== a.playerId)); reset(); }}>Remove</button></div>)}
        </Field>
      </div>
      {result && (
        <div className="mt-3 rounded-md border border-border">
          {[{ franchiseId: result.franchiseId, name: result.name, before: result.before, after: result.after }, ...(result.others ?? [])].map((t: any) => (
            <div key={t.franchiseId} className="border-b border-border/60 px-3 py-2 last:border-b-0">
              <div className="text-[13px] font-semibold">{t.name}</div>
              <div className="mt-1 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 text-[11px] font-bold text-muted-foreground"><span>Season</span><span className="text-right">Room Now</span><span className="text-right">Room After</span></div>
              {t.before.map((b: any, i: number) => (
                <div key={b.season} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 text-[12px] tabular-nums">
                  <span>{b.season}</span><span className={`text-right ${b.over ? "text-destructive" : ""}`}>{fmtMoney(b.room, unit)}</span><span className={`text-right font-semibold ${t.after[i]?.over ? "text-destructive" : ""}`}>{fmtMoney(t.after[i]?.room ?? 0, unit)}</span>
                </div>
              ))}
            </div>
          ))}
          {(result.notes ?? []).length > 0 && <ul className="px-3 py-2 text-[12px] text-muted-foreground">{result.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul>}
        </div>
      )}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Close</BigButton>
        <BigButton onClick={run} disabled={busy || (!cuts.length && !signings.length && !trade.length)}>{busy ? "Working" : "See the Books"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

// ── The drop sheet's cut penalty ─────────────────────────────────────────────

/** Above the drop button in a contract league: what dropping him costs, season by season. Nothing elsewhere. */
export function CutPenaltyNote({ leagueId, playerId, teamId }: { leagueId: string; playerId: string; teamId?: string | null }) {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/contracts/cut-preview?player=${encodeURIComponent(playerId)}${teamId ? `&team=${encodeURIComponent(teamId)}` : ""}`], staleTime: 30_000, retry: false });
  const p = data?.penalty;
  if (!p) return null;
  return (
    <div className={`rounded-md px-3 py-2 text-[13px] ${p.free ? "bg-muted" : "bg-destructive/10 font-semibold text-destructive"}`}>
      {p.line}
      {p.note && <span className="mt-1 block text-[12px] font-normal text-muted-foreground">{p.note}</span>}
    </div>
  );
}

// ── The player card's Contract tab ───────────────────────────────────────────

export function ContractCardPanel({ leagueId, playerId }: { leagueId: string; playerId: string }) {
  const { data, isLoading } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/contracts/${playerId}/card`] });
  const [showValues, setShowValues] = useFrankValuesToggle();
  if (isLoading) return <Loading pad="px-0" />;
  if (!data?.on) return null;
  const unit: string = data.capUnit ?? "$";
  const c = data.contract;
  const values = !!data.values?.on && showValues;
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-[10px] border border-border bg-card px-3.5 py-3">
        {c ? <>
          <div className="text-[15px] font-bold">Salary {fmtMoney(c.salary, unit)} · {c.yearsText}</div>
          <div className="text-[12.5px] text-muted-foreground">{c.teamName} · {c.term}{typeLabelShown(c.typeLabel) ? ` · ${c.typeLabel}` : ""}</div>
        </> : <div className="text-[13px] text-muted-foreground">Not under contract.</div>}
        {data.values?.on && <div className="mt-2"><ValuesSwitch show={showValues} onChange={setShowValues} /></div>}
        <div className="mt-2 grid gap-x-3 text-[12.5px]" style={{ gridTemplateColumns: `auto repeat(${data.seasons.length},minmax(0,1fr))` }}>
          <span className="font-bold text-muted-foreground">Season</span>{data.seasons.map((s: any) => <span key={s.season} className="text-right font-bold text-muted-foreground">{s.season}</span>)}
          <span className="text-muted-foreground">Salary</span>{data.seasons.map((s: any) => <span key={s.season} className="text-right tabular-nums">{cell(unit, s.salary)}</span>)}
          {values && <><span className="text-muted-foreground">{data.values.head}</span>{data.seasons.map((s: any) => <span key={s.season} className="text-right tabular-nums">{cell(unit, s.value)}</span>)}</>}
        </div>
        {values && data.values.note && <div className="mt-2 text-[11px] text-muted-foreground">{data.values.note}</div>}
        {data.cutPenalty && <div className="mt-2 text-[12.5px]">{data.cutPenalty.line}{data.cutPenalty.note ? ` ${data.cutPenalty.note}` : ""}</div>}
      </div>
      <div>
        <div className="mb-1.5 text-[13px] font-bold">Contract History</div>
        <div className="rounded-[10px] border border-border bg-card px-3.5 py-2">
          {data.history.note && <div className="py-1 text-[13px] text-muted-foreground">{data.history.note}</div>}
          {data.history.items.map((h: any, i: number) => (
            <div key={i} className="border-b border-border/60 py-2 text-[13px] last:border-b-0">
              <div className="text-[11px] text-muted-foreground">{h.date} · {h.label}</div>
              <div>{h.line}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
