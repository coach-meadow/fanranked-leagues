/**
 * Import Rosters: one sheet with every team's roster,
 * salaries and contracts, so a league moving from Fantrax loads in one
 * step. Paste or pick a CSV/TSV file, check the column mapping, preview the
 * matches (pick a player where two share a name), choose whether to replace
 * the current rosters, apply, read the summary. A Sheet, so it works on the
 * phone and on desktop; reached from Settings > Tools and from the cap sheet.
 */
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton, BigButton, SheetActions, Segmented } from "./AppShell";
import { Sheet, Field, Select, Toggle, errMsg } from "./Sheet";
import { parseRosterImport, IMPORT_COLUMNS, IMPORT_COLUMN_LABELS, IMPORT_SLOT_LABELS, ROSTER_IMPORT_SAMPLE, type ColumnMap, type ImportColumn } from "@shared/hosted/rosterImport";
import type { PanelCtx } from "./TradesPanel";

type Source = "paste" | "file";
type Step = "sheet" | "preview" | "done";

interface Candidate { id: string; name: string; team: string | null; positions: string[] }
interface PreviewRow { line: number; team: string; franchiseName: string | null; player: string; playerName: string | null; candidates: Candidate[]; slot: "bench" | "il" | "minors" | null; slotText: string | null; salary: number | null; years: number | null; update: boolean; status: "matched" | "ambiguous" | "unmatched" | "problem"; problem: string | null }
interface PreviewTeam { franchiseId: string; name: string; rows: number; active: number; il: number; minors: number; salaries: number; faab: number | null; warnings: string[] }
interface Preview { rows: PreviewRow[]; teams: PreviewTeam[]; counts: { matched: number; ambiguous: number; unmatched: number; problems: number }; limits: { active: number | null; il: number | null; minors: number | null; cap: number | null; capOn: boolean }; inSeason: boolean; canReplace: boolean; currentRostered: number; sheetProblems: string[]; salaryNote?: string }
interface Result { added: number; updated: number; contracts: number; keeperFacts?: number; faab: number; replaced: boolean; cleared: number; skipped: { line: number; team: string; player: string; reason: string }[]; teams: PreviewTeam[] }

const textareaCls = "w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs";
const STATUS_WORD: Record<PreviewRow["status"], string> = { matched: "", ambiguous: "Pick one", unmatched: "No match", problem: "" };

export function RosterImportSheet({ ctx, onClose }: { ctx: PanelCtx; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [source, setSource] = useState<Source>("paste");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<ColumnMap>({});
  const [step, setStep] = useState<Step>("sheet");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [replace, setReplace] = useState(false);
  const [override, setOverride] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => (text.trim() ? parseRosterImport(text, overrides) : null), [text, overrides]);
  const base = `/api/hosted/leagues/${ctx.leagueId}/roster-import`;
  const unit: string = ctx.settings?.cap?.capUnit ?? "$";

  const readFile = (f: File | null | undefined) => {
    if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) { toast({ title: "Save the workbook as CSV first", description: "Excel files are not read here. In Excel or Sheets, File > Download or Save As > CSV, then pick that file.", variant: "destructive" }); return; }
    const reader = new FileReader();
    reader.onload = () => { setText(String(reader.result ?? "")); setFileName(f.name); setOverrides({}); };
    reader.onerror = () => toast({ title: "Could not read the file", variant: "destructive" });
    reader.readAsText(f);
  };
  const body = () => ({ text, columns: overrides, choices, replace, inSeasonOverride: override });
  const runPreview = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `${base}/preview`, body());
      const j: Preview = await r.json();
      setPreview(j);
      if (!j.canReplace) setReplace(false);
      setStep("preview");
    } catch (e) { toast({ title: "Could not read the sheet", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `${base}/apply`, body());
      const j: Result = await r.json();
      setResult(j);
      setStep("done");
      invalidateLeague(qc, ctx.leagueId);
      toast({ title: "Rosters imported", description: `${j.added} added, ${j.updated} updated${j.contracts ? `, ${j.contracts} salaries` : ""}${j.skipped.length ? `, ${j.skipped.length} skipped` : ""}.` });
    } catch (e) { toast({ title: "Not imported", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const choose = (line: number, id: string) => setChoices((c) => { const n = { ...c }; if (id) n[String(line)] = id; else delete n[String(line)]; return n; });
  const pending = preview ? preview.rows.filter((r) => r.status === "ambiguous" && !choices[String(r.line)]).length : 0;
  const ready = preview ? preview.counts.matched + (preview.counts.ambiguous - pending) : 0;

  return (
    <Sheet title="Import Rosters" onClose={onClose} wide="xl">
      {step === "sheet" && (
        <div className="grid gap-3">
          <div className="text-[12px] text-muted-foreground">One sheet with a header row and one player per line. Columns can sit in any order and carry the names Fantrax, Yahoo or your own spreadsheet use: Team, Player, Pos, MLB Team, Slot, Salary, Years, Start Season, Type, Raise, FAAB, Round, Seasons Kept. Player and Team are required; the rest are optional. Salaries, contract years and start seasons, draft rounds and seasons kept all come over. CSV or TSV only. Save an Excel workbook as CSV first.</div>
          <Segmented items={[{ key: "paste", label: "Paste" }, { key: "file", label: "File" }]} value={source} onChange={setSource} />
          {source === "paste" ? (
            <Field label="Sheet" hint="Copy the cells from a spreadsheet and paste them here. Tabs and commas both work.">
              <textarea value={text} onChange={(e) => { setText(e.target.value); setOverrides({}); }} rows={9} className={textareaCls} placeholder={ROSTER_IMPORT_SAMPLE} />
            </Field>
          ) : (
            <Field label="File" hint={fileName ? `Loaded ${fileName}.` : "A .csv or .tsv file with a header row."}>
              <input type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" onChange={(e) => readFile(e.target.files?.[0])} className="block w-full text-sm" />
            </Field>
          )}
          {parsed && parsed.header.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-bold text-muted-foreground">Columns</div>
              <div className="mb-2 text-[11px] text-muted-foreground">Each column of your sheet and what it will be read as. Change one if the guess is wrong; pick Ignore to skip a column.</div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {parsed.header.map((h, i) => {
                  const key = (Object.keys(parsed.columns) as ImportColumn[]).find((k) => parsed.columns[k] === i) ?? "";
                  return (
                    <label key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-[12px]">
                      <span className="min-w-0 break-words font-semibold">{h || `Column ${i + 1}`}</span>
                      <Select value={key} onChange={(v) => setOverrides((o) => { const n: ColumnMap = { ...o }; for (const k of IMPORT_COLUMNS) if (n[k] === i) n[k] = null; if (v) n[v as ImportColumn] = i; return n; })}>
                        <option value="">Ignore</option>
                        {IMPORT_COLUMNS.map((k) => <option key={k} value={k}>{IMPORT_COLUMN_LABELS[k]}</option>)}
                      </Select>
                    </label>
                  );
                })}
              </div>
              {parsed.problems.length > 0 && <div className="mt-2 text-[12px] text-destructive">{parsed.problems.join(" ")}</div>}
              {parsed.problems.length === 0 && <div className="mt-2 text-[12px] text-muted-foreground">{parsed.rows.length} {parsed.rows.length === 1 ? "row" : "rows"}{parsed.rows.filter((r) => r.problems.length).length ? `, ${parsed.rows.filter((r) => r.problems.length).length} with a problem the preview will show` : ""}.</div>}
            </div>
          )}
          <SheetActions>
            <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
            <BigButton onClick={runPreview} disabled={busy || !parsed || parsed.problems.length > 0 || parsed.rows.length === 0}>{busy ? "Reading" : "Preview"}</BigButton>
          </SheetActions>
        </div>
      )}

      {step === "preview" && preview && (
        <div className="grid gap-3">
          <div className="text-[13px]"><b>{preview.counts.matched}</b> matched{preview.counts.ambiguous ? <>, <b>{preview.counts.ambiguous}</b> need a pick</> : null}{preview.counts.unmatched ? <>, <b>{preview.counts.unmatched}</b> not found</> : null}{preview.counts.problems ? <>, <b>{preview.counts.problems}</b> with a problem</> : null}. Rows that are not matched are skipped; fix them in the sheet and preview again, or apply what matched now.</div>
          {preview.sheetProblems?.length > 0 && <div className="text-[12px] text-destructive">{preview.sheetProblems.join(" ")}</div>}
          {preview.salaryNote && preview.rows.some((r) => r.salary != null) && <div className="text-[12px] text-muted-foreground">{preview.salaryNote}</div>}
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {preview.teams.map((t) => (
              <div key={t.franchiseId} className={`rounded-md border px-2.5 py-1.5 text-[12px] ${t.warnings.length ? "border-amber-600/60 bg-amber-50/40 dark:bg-amber-950/20" : "border-border"}`}>
                <div className="flex items-center justify-between gap-2"><span className="min-w-0 break-words font-semibold">{t.name}</span><span className="shrink-0 tabular-nums text-muted-foreground">{t.rows} {t.rows === 1 ? "player" : "players"}</span></div>
                <div className="text-[11px] text-muted-foreground">{t.active} active{t.il ? `, ${t.il} IL` : ""}{t.minors ? `, ${t.minors} minors` : ""}{preview.limits.capOn ? `, salaries ${unit}${t.salaries}` : ""}{t.faab != null ? `, FAAB ${t.faab}` : ""}</div>
                {t.warnings.map((w) => <div key={w} className="text-[11px] text-amber-700">{w}</div>)}
              </div>
            ))}
          </div>
          <div className="overflow-x-auto rounded-md border border-border">
            <div className="grid min-w-[640px] border-b border-border bg-card px-2 py-1.5 text-[11px] font-bold text-muted-foreground" style={{ gridTemplateColumns: "minmax(0,1.1fr) minmax(0,1.3fr) minmax(0,1.5fr) 64px 64px 48px minmax(0,1.4fr)" }}>
              <span>Team</span><span>Player</span><span>Matched</span><span>Slot</span><span className="text-right">Salary</span><span className="text-right">Years</span><span>Problem</span>
            </div>
            {preview.rows.map((r, i) => (
              <div key={r.line} className={`grid min-w-[640px] items-center gap-x-2 px-2 py-1.5 text-[12px] ${i % 2 === 1 ? "bg-card" : ""} ${r.status === "problem" || r.status === "unmatched" ? "text-muted-foreground" : ""}`} style={{ gridTemplateColumns: "minmax(0,1.1fr) minmax(0,1.3fr) minmax(0,1.5fr) 64px 64px 48px minmax(0,1.4fr)" }}>
                <span className="min-w-0 break-words">{r.franchiseName ?? <span className="text-destructive">{r.team || "no team"}</span>}</span>
                <span className="min-w-0 break-words font-semibold">{r.player}</span>
                <span className="min-w-0">
                  {r.status === "ambiguous" ? (
                    <Select value={choices[String(r.line)] ?? ""} onChange={(v) => choose(r.line, v)}>
                      <option value="">Pick one</option>
                      {r.candidates.map((c) => <option key={c.id} value={c.id}>{c.name}{c.team ? `, ${c.team}` : ""}{c.positions?.length ? ` ${c.positions.join("/")}` : ""}</option>)}
                    </Select>
                  ) : r.playerName ? <span className="break-words">{r.playerName}{r.update && <span className="ml-1 text-[11px] text-muted-foreground">(update)</span>}</span> : <span className="text-destructive">{STATUS_WORD[r.status] || "No match"}</span>}
                </span>
                <span>{r.slot ? IMPORT_SLOT_LABELS[r.slot] : r.slotText ?? ""}</span>
                <span className="text-right tabular-nums">{r.salary != null ? `${unit}${r.salary}` : ""}</span>
                <span className="text-right tabular-nums">{r.years ?? ""}</span>
                <span className="min-w-0 break-words text-[11px] text-destructive">{r.problem ?? ""}</span>
              </div>
            ))}
          </div>
          <Toggle label="Replace Current Rosters" hint={preview.canReplace ? `Clears every roster and salary first (${preview.currentRostered} rostered now). Off: the sheet adds to what is there and updates players already on the same team.` : "Only in setup, predraft or the offseason."} checked={replace && preview.canReplace} onChange={(v) => preview.canReplace && setReplace(v)} />
          {preview.inSeason && <Toggle label="In-Season Override" hint="The league is in season. Roster moves from a sheet skip locks, lineups and the transaction log. Confirm to import anyway." checked={override} onChange={setOverride} />}
          <SheetActions>
            <BigButton variant="outline" onClick={() => setStep("sheet")}>Back</BigButton>
            <BigButton onClick={apply} disabled={busy || ready === 0 || (preview.inSeason && !override)}>{busy ? "Importing" : `Apply ${ready} ${ready === 1 ? "row" : "rows"}`}</BigButton>
          </SheetActions>
          {pending > 0 && <div className="text-[11px] text-muted-foreground">{pending} {pending === 1 ? "row needs" : "rows need"} a pick above, or {pending === 1 ? "it is" : "they are"} skipped.</div>}
        </div>
      )}

      {step === "done" && result && (
        <div className="grid gap-3">
          <div className="text-[13px]"><b>{result.added}</b> added, <b>{result.updated}</b> updated{result.contracts ? <>, <b>{result.contracts}</b> salaries written</> : null}{result.keeperFacts ? <>, keeper records for <b>{result.keeperFacts}</b> {result.keeperFacts === 1 ? "player" : "players"}</> : null}{result.faab ? <>, FAAB set for <b>{result.faab}</b> {result.faab === 1 ? "team" : "teams"}</> : null}{result.replaced ? <>, <b>{result.cleared}</b> old roster {result.cleared === 1 ? "row" : "rows"} cleared</> : null}.</div>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {result.teams.map((t) => (
              <div key={t.franchiseId} className="rounded-md border border-border px-2.5 py-1.5 text-[12px]">
                <div className="flex items-center justify-between gap-2"><span className="min-w-0 break-words font-semibold">{t.name}</span><span className="shrink-0 tabular-nums text-muted-foreground">{t.rows} {t.rows === 1 ? "player" : "players"}</span></div>
                <div className="text-[11px] text-muted-foreground">{t.active} active{t.il ? `, ${t.il} IL` : ""}{t.minors ? `, ${t.minors} minors` : ""}{t.salaries ? `, salaries ${unit}${t.salaries}` : ""}</div>
              </div>
            ))}
          </div>
          {result.skipped.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-bold text-muted-foreground">Skipped</div>
              {result.skipped.map((s) => <div key={s.line} className="text-[12px]">Line {s.line}: {s.player}{s.team ? ` (${s.team})` : ""}, {s.reason}</div>)}
            </div>
          )}
          <SheetActions>
            <BigButton variant="outline" onClick={() => { setStep("sheet"); setPreview(null); setResult(null); setChoices({}); }}>Import Another Sheet</BigButton>
            <BigButton onClick={onClose}>Done</BigButton>
          </SheetActions>
        </div>
      )}
    </Sheet>
  );
}

/** Settings > Tools body: one line and the button that opens the sheet. */
export function RosterImportPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  const Btn = compact ? BigButton : SmallButton;
  if (!ctx.isCommissioner) return null;
  return (
    <div className={`${pad} pb-4 pt-2`}>
      <div className="mb-2 text-[12px] text-muted-foreground">Bring every team's roster over from a spreadsheet: players, slots, salaries, contract years, draft rounds, seasons kept and FAAB in one sheet. Preview first; nothing changes until you apply.</div>
      <Btn variant="outline" onClick={() => setOpen(true)}>Import Rosters</Btn>
      {open && <RosterImportSheet ctx={ctx} onClose={() => setOpen(false)} />}
    </div>
  );
}
