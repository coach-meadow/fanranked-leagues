import { siteName } from "../../../../../league-site/identity";
/**
 * Position Eligibility settings. Every league
 * starts from FanRanked Standard, the positions shown everywhere else on the
 * site. A Standard league shows one summary line until the commissioner opens
 * advanced settings; a league with its own numbers always shows the rows.
 * Who Changes lists the players whose positions differ in this league. The
 * server works it out with the position engine; this file only displays it.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import {
  LEAGUE_ELIGIBILITY_NUMBERS,
  STANDARD_LEAGUE_ELIGIBILITY,
  leagueEligibilityChanges,
  type EligibilityPreview,
  type LeagueEligibilityRules,
  type PositionDiffRow,
} from "@shared/baseball/positionEligibility";
import { ELIGIBILITY_MAX } from "@shared/hosted/rules";
import { SubHead, useAdvanced } from "./SettingsGroups";
import { FIELD_LABEL, RowTableScope, SettingBlock, SettingRow, useRowTable } from "./settingsRows";
import { Num, inputCls } from "./Sheet";

type NumKey = (typeof LEAGUE_ELIGIBILITY_NUMBERS)[number];
/** Where Who Changes reads from: a league's rostered players, or the draft pool of a season (the setup wizard). */
export type EligibilityPreviewTarget = { leagueId: string } | { seasonYear: number } | null;

const STD = STANDARD_LEAGUE_ELIGIBILITY;
const SHOWN = 15;
const numCls = `${inputCls} tabular-nums`;

/** Rows show for a league with its own numbers, or once the commissioner opens advanced settings. */
function useEligibilityOpen(custom: boolean): { open: boolean; show: () => void } {
  const adv = useAdvanced();
  const [local, setLocal] = useState(false);
  if (adv.scoped) return { open: custom || adv.on, show: () => adv.set(true) };
  return { open: custom || local, show: () => setLocal(true) };
}

/** How many of the rules are off the standard, in words: the status chip's, and the closed row's in League Settings. */
const eligibilityStatusWords = (n: number): string => (n ? `Custom, ${n} ${n === 1 ? "Change" : "Changes"}` : "Using Standard");

/** "Using FanRanked Standard" or "Custom, N Changes": the section header's status chip. Hidden while the section is collapsed. */
export function EligibilityStatusChip({ value }: { value: LeagueEligibilityRules }) {
  const n = leagueEligibilityChanges(value).length;
  const { open } = useEligibilityOpen(n > 0);
  if (!open) return null;
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold ${n ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
      {eligibilityStatusWords(n)}
    </span>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function Pair({ label, prior, current, onPrior, onCurrent, max }: { label: string; prior: number; current: number; onPrior: (n: number) => void; onCurrent: (n: number) => void; max: number }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="grid gap-0.5"><span className={FIELD_LABEL}>Last Season</span><Num max={max} aria-label={`${label}, last season`} value={prior} onChange={onPrior} className={numCls} /></label>
      <label className="grid gap-0.5"><span className={FIELD_LABEL}>This Season</span><Num max={max} aria-label={`${label}, this season`} value={current} onChange={onCurrent} className={numCls} /></label>
    </div>
  );
}

const pill = "rounded px-1.5 py-px text-[12px] font-semibold";
const PILL_SAME = `${pill} bg-muted text-foreground`;
const PILL_GAIN = `${pill} bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300`;
const PILL_LOSS = `${pill} bg-amber-50 text-amber-700 line-through dark:bg-amber-950 dark:text-amber-300`;

/** A gained position's pill: a plus mark, so the gain never rests on colour alone (W135). */
const GainPill = ({ p, className = "" }: { p: string; className?: string }) => <span className={className ? `${PILL_GAIN} ${className}` : PILL_GAIN}><span aria-hidden>+</span>{p}<span className="sr-only"> (gained)</span></span>;

/** A player's positions in this league: gains marked with a plus, losses struck through, and both said in words to a screen reader (W135). */
export function LeaguePills({ row }: { row: PositionDiffRow }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {row.inLeague.map((p) => row.gains.includes(p) ? <GainPill key={p} p={p} /> : <span key={p} className={PILL_SAME}>{p}</span>)}
      {row.losses.map((p) => <span key={`x${p}`} className={PILL_LOSS}>{p}<span className="sr-only"> (lost)</span></span>)}
    </span>
  );
}

type Filter = "all" | "hit" | "pit";

function WhoChanges({ target, value, custom }: { target: EligibilityPreviewTarget; value: LeagueEligibilityRules; custom: boolean }) {
  const rules = useDebounced(value, 300);
  const [filter, setFilter] = useState<Filter>("all");
  // Show All holds for these rules and this filter only: a change of either goes back to the first rows.
  const [allFor, setAllFor] = useState<string | null>(null);
  const url = target && "leagueId" in target ? `/api/hosted/leagues/${target.leagueId}/eligibility/preview` : "/api/hosted/eligibility/preview";
  const body = target && "seasonYear" in target ? { seasonYear: target.seasonYear, eligibility: rules } : { eligibility: rules };
  const q = useQuery<EligibilityPreview>({
    queryKey: [url, "eligibility-preview", JSON.stringify(body)],
    queryFn: async () => (await apiRequest("POST", url, body)).json(),
    enabled: !!target,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
  if (!target) return null;
  const viewKey = `${JSON.stringify(rules)}|${filter}`;
  const all = allFor === viewKey;
  const d = q.data;
  const last = d ? d.season - 1 : null;
  const shown = (d?.rows ?? []).filter((r) => filter === "all" || (filter === "pit" ? r.pitcher : !r.pitcher));
  const visible = shown.slice(0, all ? shown.length : SHOWN);
  const who = d?.universe === "pool" ? `everyone with MLB games in ${last}` : "every player rostered in this league";
  const chip = (f: Filter, label: string) => (
    <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
      className={`h-[30px] rounded-full border px-3 text-[12.5px] font-semibold ${filter === f ? "border-foreground bg-foreground text-background" : "border-border bg-background text-foreground"}`}>{label}</button>
  );
  return (
    <div className="mt-1 rounded-md border border-border bg-muted/20" aria-live="polite">
      <div className="px-4 pb-1 pt-4">
        <div className="font-display text-[18px] leading-none tracking-wide">Who Changes</div>
        <div className="mt-1 text-[12px] text-muted-foreground">{d ? `Compared with Standard. Based on ${last} games, for ${who}.` : q.isError ? "Could not work out who changes. Try again in a moment." : "Working out who changes."}</div>
      </div>
      {d && (
        <>
          <div className="grid grid-cols-1 gap-2.5 px-4 py-3 sm:grid-cols-3">
            <div className="rounded-md border border-border bg-background px-3 py-2.5"><div className="text-[22px] font-bold leading-tight tabular-nums">{d.changed.toLocaleString()}</div><div className="mt-0.5 text-[12px] text-muted-foreground">of {d.total.toLocaleString()} {d.universe === "pool" ? "players" : "rostered players"} change</div></div>
            <div className="rounded-md border border-border bg-background px-3 py-2.5"><div className="text-[22px] font-bold leading-tight tabular-nums text-emerald-700 dark:text-emerald-300">{d.gain.toLocaleString()}</div><div className="mt-0.5 text-[12px] text-muted-foreground">gain a position</div></div>
            <div className="rounded-md border border-border bg-background px-3 py-2.5"><div className="text-[22px] font-bold leading-tight tabular-nums text-amber-700 dark:text-amber-300">{d.loss.toLocaleString()}</div><div className="mt-0.5 text-[12px] text-muted-foreground">lose a position</div></div>
          </div>
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5 px-4 pb-2.5">{chip("all", "All")}{chip("hit", "Hitters")}{chip("pit", "Pitchers")}</div>
          {shown.length === 0 ? (
            <div className="px-4 pb-5 pt-3 text-[13px] text-muted-foreground">
              {custom ? `No ${filter === "pit" ? "pitchers" : filter === "hit" ? "hitters" : "players"} change under these rules.` : `Nobody changes. This league uses the same positions as the rest of ${siteName()}.`}
            </div>
          ) : (
            <div className="@container">
              {/* Narrow (a phone, or the wizard's fold): one card per player, name and team on one line, positions under
                  them, so nothing scrolls sideways (W105). From 512px of its own width it is the table. */}
              <ul className="grid gap-2 px-4 pb-2 @lg:hidden">
                {visible.map((r, i) => (
                  <li key={`${r.name}-${i}`} className="rounded-md border border-border bg-background px-3 py-2 text-[13px]">
                    <div className="flex flex-wrap items-baseline gap-x-2"><span className="whitespace-nowrap font-semibold">{r.name}</span>{r.team && <span className="text-[12px] text-muted-foreground">{r.team}</span>}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[12px] text-muted-foreground">Everywhere Else</span><span className="inline-flex flex-wrap gap-1">{r.everywhere.map((p) => <span key={p} className={PILL_SAME}>{p}</span>)}</span>
                      <span className="text-[12px] text-muted-foreground">In This League</span><LeaguePills row={r} />
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto px-4 pb-2 @lg:block">
                <table className="w-full border-collapse bg-background text-[13px]">
                  <thead>
                    <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                      <th className="whitespace-nowrap px-2.5 py-1.5 font-semibold">Player</th>
                      <th className="whitespace-nowrap px-2.5 py-1.5 font-semibold">Team</th>
                      <th className="whitespace-nowrap px-2.5 py-1.5 font-semibold">Everywhere Else</th>
                      <th className="whitespace-nowrap px-2.5 py-1.5 font-semibold">In This League</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r, i) => (
                      <tr key={`${r.name}-${i}`} className="border-b border-border/60">
                        <td className="whitespace-nowrap px-2.5 py-1.5 font-semibold">{r.name}</td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-[12px] text-muted-foreground">{r.team ?? ""}</td>
                        <td className="px-2.5 py-1.5"><span className="inline-flex flex-wrap gap-1">{r.everywhere.map((p) => <span key={p} className={PILL_SAME}>{p}</span>)}</span></td>
                        <td className="px-2.5 py-1.5"><LeaguePills row={r} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {shown.length > SHOWN && (
                <div className="px-4 pb-4 pt-1.5 text-[13px]">
                  <button type="button" onClick={() => setAllFor(all ? null : viewKey)} className="font-semibold text-primary underline underline-offset-2">{all ? "Show Fewer" : `Show all ${shown.length.toLocaleString()}`}</button>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-3.5 px-4 pb-3.5 text-[12px] text-muted-foreground">
            <span><GainPill p="2B" className="mr-1" />Gains in This League</span>
            <span><span className={`${PILL_LOSS} mr-1`}>SP</span>Loses in This League</span>
            <span><span className={`${PILL_SAME} mr-1`}>SS</span>Same As Everywhere Else</span>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The Position Eligibility rows, the reset link, Who Changes and the note.
 * `chipInHeader`: the settings page draws the title and chip in its section
 * header (EligibilityStatusChip); elsewhere this draws its own heading.
 */
export function PositionEligibilityEditor({ value, onChange, preview, chipInHeader = false, expanded = false }: { value: LeagueEligibilityRules; onChange: (v: LeagueEligibilityRules) => void; preview: EligibilityPreviewTarget; chipInHeader?: boolean; /** Draws the rules at once, with no Show link first (inside League Settings' open row). */ expanded?: boolean }) {
  const changes = leagueEligibilityChanges(value);
  const custom = changes.length > 0;
  const fold = useEligibilityOpen(custom);
  const open = expanded || fold.open;
  const show = fold.show;
  const table = useRowTable();
  // League Settings in the setup wizard's frame: the rules are one row of the table, which opens this editor in place.
  if (table) return (
    <SettingBlock label="Games to Qualify" says={eligibilityStatusWords(changes.length)} changed={custom}>
      <RowTableScope value={null}><PositionEligibilityEditor value={value} onChange={onChange} preview={preview} chipInHeader expanded /></RowTableScope>
    </SettingBlock>
  );
  const set = (patch: Partial<LeagueEligibilityRules>) => onChange({ ...value, ...patch });
  const pairChanged = (a: NumKey, b: NumKey) => value[a] !== STD[a] || value[b] !== STD[b];
  const head = chipInHeader ? null : <SubHead hint="What a player must have done to be eligible at a position." right={<EligibilityStatusChip value={value} />}>Position Eligibility</SubHead>;

  if (!open) return (
    <div>
      {head}
      <div className="flex items-center gap-3 border-t border-border/70 py-2.5 text-[12px] text-muted-foreground">
        <span className="min-w-0">Using Standard positions.</span>
        <button type="button" onClick={show} className="ml-auto shrink-0 font-semibold text-primary">Show</button>
      </div>
    </div>
  );

  return (
    <div>
      {head}
      <SettingRow as="div" label="Hitter Games" help="eligHitterGames" changed={pairChanged("hitterPrior", "hitterCurrent")} hint="Games at a position that earn it. This Season counts once the season's games start. 0 turns a season off.">
        <Pair label="Hitter Games" prior={value.hitterPrior} current={value.hitterCurrent} max={ELIGIBILITY_MAX.hitterPrior} onPrior={(n) => set({ hitterPrior: n })} onCurrent={(n) => set({ hitterCurrent: n })} />
      </SettingRow>
      <SettingRow as="div" label="Starts for SP" help="eligSpStarts" changed={pairChanged("spPrior", "spCurrent")} hint="Starts that earn SP.">
        <Pair label="Starts for SP" prior={value.spPrior} current={value.spCurrent} max={ELIGIBILITY_MAX.spPrior} onPrior={(n) => set({ spPrior: n })} onCurrent={(n) => set({ spCurrent: n })} />
      </SettingRow>
      <SettingRow as="div" label="Relief Appearances for RP" help="eligRpAppearances" changed={pairChanged("rpPrior", "rpCurrent")} hint="Relief outings that earn RP. A pitcher can hold SP and RP.">
        <Pair label="Relief Appearances for RP" prior={value.rpPrior} current={value.rpCurrent} max={ELIGIBILITY_MAX.rpPrior} onPrior={(n) => set({ rpPrior: n })} onCurrent={(n) => set({ rpCurrent: n })} />
      </SettingRow>
      <SettingRow narrow label="Count Minor-League Games" help="eligCountMinors" changed={value.countMinors !== STD.countMinors} hint="Last season's minor-league games count toward the numbers above, so prospects earn positions too.">
        <input type="checkbox" checked={value.countMinors} onChange={(e) => set({ countMinors: e.target.checked })} aria-label="Count minor-league games" className="h-5 w-5 accent-[hsl(var(--primary))]" />
      </SettingRow>
      <SettingRow narrow label="DH Needs Its Own Games" help="eligDhGames" changed={value.dhNeedsGames !== STD.dhNeedsGames} hint="On: games at DH earn DH like any position. Off: a player is DH only when no field position qualifies.">
        <input type="checkbox" checked={value.dhNeedsGames} onChange={(e) => set({ dhNeedsGames: e.target.checked })} aria-label="DH needs its own games" className="h-5 w-5 accent-[hsl(var(--primary))]" />
      </SettingRow>
      <SettingRow narrow label="One Position per Player" help="eligPrimaryOnly" changed={value.primaryOnly !== STD.primaryOnly} hint="Each player keeps one position all season: the one he played most last season.">
        <input type="checkbox" checked={value.primaryOnly} onChange={(e) => set({ primaryOnly: e.target.checked })} aria-label="One position per player" className="h-5 w-5 accent-[hsl(var(--primary))]" />
      </SettingRow>
      <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pb-3 pt-2.5 text-[12.5px] text-muted-foreground">
        <span>{custom ? `These rules differ from the positions shown everywhere else on ${siteName()}.` : `These are the positions shown everywhere else on ${siteName()}.`}</span>
        <button type="button" disabled={!custom} onClick={() => onChange({ ...STD })} className="font-semibold text-primary underline underline-offset-2 disabled:cursor-default disabled:text-muted-foreground disabled:no-underline">Reset to Standard</button>
      </div>
      <WhoChanges target={preview} value={value} custom={custom} />
      <div className="mb-3 mt-3 rounded-md bg-muted px-3 py-2.5 text-[12.5px] leading-snug text-muted-foreground">
        Players with no games at any level keep their <b className="font-semibold text-foreground">{siteName()}</b> positions, so nobody is ever left without a position.
      </div>
    </div>
  );
}
