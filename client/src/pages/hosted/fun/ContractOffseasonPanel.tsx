/**
 * The contract offseason on the Team tab: the phases from the rollover to
 * Opening Day, the Decision Window, and Tag or Let Go on each of the team's deals that ran out, with who still owes a decision. The read and the write are GET /api/hosted/leagues/:id/contracts/offseason and POST .../decision
 * (server/hosted/contractOffseason.ts, the same owner the apps call); every word, price and choice comes from there.
 * Shows nothing outside contract mode, and nothing during the season when no deal waits.
 *
 * Laid out in the league look: a Bebas head, the phases as one
 * strip of boxes with the open ones marked, and the deals as a table (player, salary, then the two choices in one row).
 * A sentence every row repeated (why no tag, what Let Go does) prints once under the table.
 *
 * The every-player-kept model: a contract that ran out can also be
 * re-signed for any length with a slot open (Re-Sign 2, Re-Sign 3...), beside his salary and what he earned, and a second
 * table lists the team's floating players with Lock 2, Lock 3... at the lock price. Each click is one write (POST
 * .../decision with action resign, POST .../lock), as Tag and Let Go are; the prices and the sentences come from the read.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { contractModeOn } from "@shared/hosted/keeperSalaryCap";
import { TeamBadge } from "@/components/ui/team-badge";
import { kTh } from "@/components/leagues/look/kit";
import { FOCUS, fmtMoney } from "./AppShell";
import { PlayerName } from "./PlayerCard";
import { errMsg } from "./Sheet";
import { invalidateLeague } from "./leagueKeys";
import type { PanelCtx } from "./TradesPanel";

/** A phase's box and its name, by where the calendar stands: open now, next up, over, or still ahead. */
const PHASE_BOX: Record<string, string> = { now: "bg-primary/[0.07] shadow-[inset_0_3px_0_hsl(var(--primary))]", next: "", past: "", later: "" };
const PHASE_NAME: Record<string, string> = { now: "font-bold text-primary", next: "font-semibold text-foreground", past: "text-muted-foreground line-through decoration-muted-foreground/40", later: "text-muted-foreground" };

/** The deals table's columns on desktop: player, salary, the choices. The kept model adds Earned (and Lock Price). */
const COLS = "grid-cols-[minmax(230px,1fr)_88px_minmax(190px,auto)]";
const KEPT_COLS = "grid-cols-[minmax(220px,1fr)_80px_80px_minmax(260px,auto)]";
const LOCK_COLS = "grid-cols-[minmax(220px,1fr)_80px_80px_88px_minmax(200px,auto)]";

/** One choice's button, outlined; 44px tall on a phone. */
function Choice({ children, onClick, disabled, tall, title }: { children: ReactNode; onClick: () => void; disabled?: boolean; tall?: boolean; title?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title}
      className={`inline-flex items-center justify-center whitespace-nowrap rounded-md border border-border bg-background px-2.5 text-[12px] font-bold hover:bg-card disabled:opacity-45 ${FOCUS} ${tall ? "h-11" : "h-8"}`}>
      {children}
    </button>
  );
}

/** A second head inside the Team tab's card: Bebas 18, with a note on the right. */
function Head({ children, right, pad }: { children: ReactNode; right?: ReactNode; pad: string }) {
  return (
    <div className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-2 pt-3.5 ${pad}`}>
      <h4 className="m-0 font-display text-[18px] font-normal leading-none">{children}</h4>
      {right && <div className="text-[12px] text-muted-foreground">{right}</div>}
    </div>
  );
}

export type ContractAction = "tag" | "let_go" | "resign";
const TITLES: Record<ContractAction, string> = { tag: "tagged", let_go: "let go", resign: "re-signed" };

/** The offseason's writes (POST L/contracts/decision and L/contracts/lock) with their toasts and refresh, and which
 *  button is saving. Both looks' panels call it; `key` is the offseason read to refresh. */
export function useContractDecisions(leagueId: string, key: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const post = async (busyKey: string, path: string, body: Record<string, unknown>, title: string) => {
    setBusy(busyKey);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/contracts/${path}`, body);
      const j = await r.json();
      toast({ title, description: j.line });
      qc.invalidateQueries({ queryKey: [key] }); invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(null); }
  };
  const decide = (p: any, action: ContractAction, years?: number) =>
    post(`${p.playerId}:${action}${years ?? ""}`, "decision", { playerId: p.playerId, action, ...(years ? { years } : {}) }, `${p.name} ${TITLES[action]}`);
  const lock = (p: any, years: number) => post(`${p.playerId}:lock${years}`, "lock", { playerId: p.playerId, years }, `${p.name} locked`);
  const saving = (p: any, a: string) => busy === `${p.playerId}:${a}`;
  return { busy, decide, lock, saving };
}

/** A deal's Tag sentence: the line when he can be tagged, else why not. */
export const contractTagNote = (p: any): string | null => (p.choices.tag.allowed ? p.choices.tag.line : p.choices.tag.why) ?? null;

/** My team's contract offseason (GET L/contracts/offseason) as both looks' panels draw it, with its writes; null while
 *  there is nothing to show: no team, no contracts, or the season with no deal waiting. */
export function useContractOffseason(ctx: PanelCtx) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/contracts/offseason`;
  const on = !!ctx.myFranchiseId && contractModeOn(ctx.settings);
  const { data } = useQuery<any>({ queryKey: [key], enabled: on });
  const { busy, decide, lock, saving } = useContractDecisions(ctx.leagueId, key);
  if (!on || !data?.on) return null;
  const offseason = data.calendar?.current != null && data.calendar.current !== "season";
  if (!offseason && !data.players?.length) return null;
  const unit: string = data.capUnit ?? "$";
  const players: any[] = data.players ?? [];
  const kept = data.kept === true;
  const lockable: any[] = kept ? data.lockable ?? [] : [];
  const locked = !data.canDecide || busy != null;
  const lockOff = !data.canLock || busy != null;
  /** The years he may be re-signed for; none when he may not. */
  const resignYears = (p: any): number[] => (p.choices.resign?.allowed ? p.choices.resign.years ?? [] : []);
  return { data, unit, players, kept, lockable, locked, lockOff, decide, lock, saving, resignYears };
}

/** The words a choice carries. A sentence that reads the same on every row prints once under the table. */
export function contractFootnotes(players: any[]): { label: string; line: string }[] {
  const once = (pick: (p: any) => string | null): string[] => Array.from(new Set(players.map(pick).filter((x): x is string => !!x)));
  const shared = (label: string, lines: string[]) => (lines.length === 1 ? [{ label, line: lines[0] }] : []);
  return [...shared("Tag", once(contractTagNote)), ...shared("Let Go", once((p) => p.choices.letGo.line))];
}

export function ContractOffseasonPanel({ ctx, compact = false }: { ctx: PanelCtx; compact?: boolean }) {
  const read = useContractOffseason(ctx);
  const pad = compact ? "px-4" : "px-6";
  if (!read) return null;
  const { data, unit, players, kept, lockable, locked, lockOff, decide, lock, saving, resignYears } = read;

  // The words a choice carries. A sentence that reads the same on every row prints once under the table.
  const tagNote = contractTagNote;
  const footnotes = contractFootnotes(players);
  /** A choice's own sentence, as the button's hint, when it is not one of the shared ones under the table. */
  const hint = (label: string, line: string | null) => (line && !footnotes.some((n) => n.label === label) ? line : undefined);

  const tagLabel = (p: any) => (saving(p, "tag") ? "Saving" : p.choices.tag.allowed && p.choices.tag.salary != null ? `Tag ${fmtMoney(p.choices.tag.salary, unit)}` : "Tag");
  const choices = (p: any, tall: boolean) => (<>
    <Choice tall={tall} onClick={() => decide(p, "tag")} disabled={locked || !p.choices.tag.allowed} title={hint("Tag", tagNote(p))}>{tagLabel(p)}</Choice>
    {kept && resignYears(p).map((y) => (
      <Choice key={y} tall={tall} onClick={() => decide(p, "resign", y)} disabled={locked} title={p.choices.resign.line ?? undefined}>{saving(p, `resign${y}`) ? "Saving" : `Re-Sign ${y}`}</Choice>
    ))}
    {kept && p.choices.resign && !p.choices.resign.allowed && <Choice tall={tall} onClick={() => {}} disabled title={p.choices.resign.why ?? undefined}>Re-Sign</Choice>}
    <Choice tall={tall} onClick={() => decide(p, "let_go")} disabled={locked} title={hint("Let Go", p.choices.letGo.line)}>{saving(p, "let_go") ? "Saving" : "Let Go"}</Choice>
  </>);
  const locks = (p: any, tall: boolean) => (p.years.length
    ? p.years.map((y: number) => (
      <Choice key={y} tall={tall} onClick={() => lock(p, y)} disabled={lockOff} title={p.lines.find((x: any) => x.years === y)?.line}>{saving(p, `lock${y}`) ? "Saving" : `Lock ${y}`}</Choice>
    ))
    : <Choice tall={tall} onClick={() => {}} disabled title="Your contract slots are all in use.">Lock</Choice>);
  const money = (n: number | null | undefined) => (n == null ? "-" : fmtMoney(n, unit));
  const who = (p: any) => (
    <div className="min-w-0">
      <PlayerName id={p.playerId} name={p.name} noTouchTarget className="whitespace-nowrap font-semibold text-primary" />
      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-muted-foreground">
        {p.mlbTeam && <TeamBadge team={p.mlbTeam} />}
        <span>{[p.positions.join(", "), p.term, p.typeLabel].filter(Boolean).join(" · ")}</span>
      </div>
    </div>
  );

  return (
    <div className="border-b border-border text-[13px]" data-testid="contract-offseason">
      <Head pad={pad} right={data.line ? undefined : data.window?.line}>Contract Offseason</Head>

      {data.calendar && (
        <ol aria-label="Offseason Phases" className={`grid border-y border-border/70 ${compact ? "grid-cols-2" : "grid-cols-[repeat(auto-fit,minmax(128px,1fr))]"}`}>
          {data.calendar.phases.map((ph: any) => (
            <li key={ph.key} title={ph.help} className={`border-b border-r border-border/70 px-3 py-2 ${PHASE_BOX[ph.state] ?? ""}`}>
              <div className={`text-[13px] leading-tight ${PHASE_NAME[ph.state] ?? ""}`}>{ph.label}</div>
              <div className="mt-0.5 text-[11.5px] tabular-nums text-muted-foreground">{ph.when}</div>
            </li>
          ))}
        </ol>
      )}

      {players.length > 0 && (<>
        <Head pad={pad} right={data.slotsLine}>{kept ? "Contracts Ending" : "Deals That Ran Out"}</Head>
        {data.line && <p className={`m-0 pb-2.5 text-[12px] leading-snug text-muted-foreground ${pad}`}>{data.line}</p>}
        {compact ? (
          <div className="border-t border-border/70">
            {players.map((p, i) => (
              <div key={p.playerId} className={`border-b border-border/70 py-3 ${pad} ${i % 2 === 1 ? "bg-card" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  {who(p)}
                  <div className="shrink-0 text-right text-[11px] text-muted-foreground">Salary<div className="text-[13px] tabular-nums text-foreground">{fmtMoney(p.salary, unit)}</div>
                    {kept && <>Earned<div className="text-[13px] tabular-nums text-foreground">{money(p.earned)}</div></>}</div>
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2">{choices(p, true)}</div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[560px]">
              <div className={`grid items-end border-y border-border bg-card ${kept ? KEPT_COLS : COLS} ${pad}`}>
                <div className={`${kTh} border-b-0 bg-transparent pl-0 text-left`}>Player</div>
                <div className={`${kTh} border-b-0 bg-transparent text-right`}>Salary</div>
                {kept && <div className={`${kTh} border-b-0 bg-transparent text-right`}>Earned</div>}
                <div className={`${kTh} border-b-0 bg-transparent pr-0 text-right`}>Your Decision</div>
              </div>
              {players.map((p, i) => (
                <div key={p.playerId} className={`grid items-center border-b border-border/70 py-2 ${kept ? KEPT_COLS : COLS} ${pad} ${i % 2 === 1 ? "bg-card" : ""}`}>
                  <div className="min-w-0 pr-2.5">{who(p)}</div>
                  <div className="px-2.5 text-right tabular-nums">{fmtMoney(p.salary, unit)}</div>
                  {kept && <div className="px-2.5 text-right tabular-nums">{money(p.earned)}</div>}
                  <div className="flex flex-wrap items-center justify-end gap-1.5 pl-2.5">{choices(p, false)}</div>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className={`grid gap-1 py-2.5 text-[12px] leading-snug text-muted-foreground ${pad}`}>
          {footnotes.map((n) => <div key={n.label}><span className="font-bold text-foreground">{n.label}</span> {n.line}</div>)}
          {data.help && <div>{data.help}</div>}
        </div>
      </>)}
      {players.length === 0 && data.line && <p className={`m-0 py-2.5 text-[12px] leading-snug text-muted-foreground ${pad}`}>{data.line}</p>}

      {lockable.length > 0 && (<>
        <Head pad={pad} right={players.length ? undefined : data.slotsLine}>Floating Players</Head>
        <p className={`m-0 pb-2.5 text-[12px] leading-snug text-muted-foreground ${pad}`}>Each one floats unless you lock him into a contract from an open slot. A lock starts at the greater of what he earned last season and his salary.</p>
        {compact ? (
          <div className="border-t border-border/70">
            {lockable.map((p, i) => (
              <div key={p.playerId} className={`border-b border-border/70 py-3 ${pad} ${i % 2 === 1 ? "bg-card" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  {who({ ...p, term: null, typeLabel: "Floating" })}
                  <div className="shrink-0 text-right text-[11px] text-muted-foreground">Lock Price<div className="text-[13px] tabular-nums text-foreground">{fmtMoney(p.price, unit)}</div></div>
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2">{locks(p, true)}</div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[640px]">
              <div className={`grid items-end border-y border-border bg-card ${LOCK_COLS} ${pad}`}>
                <div className={`${kTh} border-b-0 bg-transparent pl-0 text-left`}>Player</div>
                <div className={`${kTh} border-b-0 bg-transparent text-right`}>Salary</div>
                <div className={`${kTh} border-b-0 bg-transparent text-right`}>Earned</div>
                <div className={`${kTh} border-b-0 bg-transparent text-right`}>Lock Price</div>
                <div className={`${kTh} border-b-0 bg-transparent pr-0 text-right`}>Lock Into a Contract</div>
              </div>
              {lockable.map((p, i) => (
                <div key={p.playerId} className={`grid items-center border-b border-border/70 py-2 ${LOCK_COLS} ${pad} ${i % 2 === 1 ? "bg-card" : ""}`}>
                  <div className="min-w-0 pr-2.5">{who({ ...p, term: null, typeLabel: "Floating" })}</div>
                  <div className="px-2.5 text-right tabular-nums">{fmtMoney(p.salary, unit)}</div>
                  <div className="px-2.5 text-right tabular-nums">{money(p.earned)}</div>
                  <div className="px-2.5 text-right font-semibold tabular-nums">{fmtMoney(p.price, unit)}</div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 pl-2.5">{locks(p, false)}</div>
                </div>
              ))}
            </div>
          </div>
        )}
        {!data.canLock && data.window?.line && <p className={`m-0 py-2.5 text-[12px] leading-snug text-muted-foreground ${pad}`}>{data.window.line}</p>}
      </>)}

      {data.window?.rolled && (<>
        <Head pad={pad} right={data.owedLine}>Who Still Owes a Decision</Head>
        {data.owed.length > 0 && (
          <div className={`grid gap-x-6 border-t border-border/70 pb-3 pt-1 ${compact ? "grid-cols-1" : "grid-cols-2 lg:grid-cols-4"} ${pad}`}>
            {data.owed.map((o: any) => (
              <div key={o.teamId ?? o.teamName} className="flex items-baseline justify-between gap-3 border-b border-border/50 py-1.5">
                <span className="font-semibold [overflow-wrap:anywhere]">{o.teamName}</span>
                <span className="tabular-nums text-muted-foreground">{o.count}</span>
              </div>
            ))}
          </div>
        )}
      </>)}
    </div>
  );
}
