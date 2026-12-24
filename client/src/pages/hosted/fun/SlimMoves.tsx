/**
 * The League tab's Recent Moves as slim cards: one box a move, its team and day over what was
 * added and dropped, or what each side of a trade gets. The same ledger rows and buttons as TransactionLedger
 * (useLedgerMoves), which every other page keeps.
 */
import type { ReactNode } from "react";
import { ArrowLeftRight, ChevronRight } from "lucide-react";
import { TeamBadge } from "@/components/ui/team-badge";
import { Avatar, Loading } from "./AppShell";
import { useFramePad, useLeagueFrame } from "./leagueFrame";
import { matchesFilter, moveDay, moveDayShort, type LookFn, type MoveAsset, type MoveFilter, type MoveModel } from "./MoveCard";
import { PlayerName } from "./PlayerCard";
import { teamInitials } from "./teamInitials";
import { useLedgerMoves } from "./TransactionLedger";

function AssetLine({ a }: { a: MoveAsset }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 leading-snug">
      <span className={`font-semibold ${a.kind === "player" ? "whitespace-nowrap text-primary" : ""}`}>{a.playerId ? <PlayerName id={a.playerId} name={a.name} noTouchTarget /> : a.name}</span>
      {a.pos && <span className="text-[12px] text-muted-foreground">{a.pos}</span>}
      {a.mlb && <TeamBadge team={a.mlb} />}
    </div>
  );
}

/** One side of a card: its label over the players in it. */
function Side({ label, assets }: { label: ReactNode; assets: MoveAsset[] }) {
  return (
    <div className="min-w-0 px-3.5 py-[9px]">
      <div className="text-[12px] text-muted-foreground">{label}</div>
      {assets.length ? assets.map((a) => <AssetLine key={a.key} a={a} />) : <div className="text-muted-foreground">Nothing</div>}
    </div>
  );
}

const moved = (word: string, cls: string, assets: MoveAsset[]) => <Side key={word} label={<><b className={cls}>{word}</b>{assets[0]?.how ? `, ${assets[0].how}` : ""}</>} assets={assets} />;

/** Two sides with their mark between them; three or more in columns; stacked in the side rail. */
function Sides({ sides, stacked, trade }: { sides: ReactNode[]; stacked: boolean; trade: boolean }) {
  if (sides.length === 1) return <>{sides[0]}</>;
  if (stacked) return <div className="divide-y divide-border/70">{sides}</div>;
  if (sides.length > 2) return <div className="grid divide-x divide-border" style={{ gridTemplateColumns: `repeat(${Math.min(sides.length, 3)}, minmax(0, 1fr))` }}>{sides}</div>;
  const Mark = trade ? ArrowLeftRight : ChevronRight;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_34px_minmax(0,1fr)]">
      {sides[0]}
      <div className="flex items-center justify-center border-x border-border text-secondary dark:text-foreground"><Mark className="h-4 w-4" aria-hidden /></div>
      {sides[1]}
    </div>
  );
}

/** The phone's lines: the word on the left, its players beside it, what a claim cost on the right. */
function PhoneLines({ word, cls, assets }: { word: string; cls: string; assets: MoveAsset[] }) {
  const cost = assets.map((a) => a.bid).filter(Boolean).join(", ");
  return (
    <div className="grid grid-cols-[62px_minmax(0,1fr)_auto] gap-x-2">
      <span className={`text-[12px] font-bold leading-[20px] ${cls}`}>{word}</span>
      <div className="grid gap-1">{assets.length ? assets.map((a) => <AssetLine key={a.key} a={a} />) : <span className="text-muted-foreground">Nothing</span>}</div>
      {cost && <b className="font-bold tabular-nums">{cost}</b>}
    </div>
  );
}

function SlimCard({ m, look, stacked, phone, filter, onTeam }: { m: MoveModel; look: LookFn; stacked: boolean; phone: boolean; filter: MoveFilter; onTeam?: (id: string) => void }) {
  const trade = m.kind === "trade" && !!m.sides?.length;
  const team = (id: string | null | undefined, name: string) => (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar text={teamInitials(name)} src={look(id, name).logo} size={24} textSize={9} teamId={id ?? undefined} />
      {id && onTeam ? <button type="button" data-no-touch-target="" onClick={() => onTeam(id)} className="text-left font-semibold leading-tight hover:underline">{name}</button> : <span className="font-semibold leading-tight">{name}</span>}
    </span>
  );
  // Under Adds a card shows who came in, under Drops who left.
  const lines = !phone ? null : trade
    ? m.sides!.map((s) => <PhoneLines key={s.teamId} word={`${look(s.teamId, s.teamName).abbr} gets`} cls="" assets={s.assets} />)
    : [
        ...(m.added.length && filter !== "drop" ? [<PhoneLines key="in" word="Added" cls="text-primary" assets={m.added} />] : []),
        ...(m.dropped.length && filter !== "add" ? [<PhoneLines key="out" word="Dropped" cls="text-destructive" assets={m.dropped} />] : []),
      ];
  const sides = trade
    ? m.sides!.map((s) => <Side key={s.teamId} label={`${s.teamName} gets`} assets={s.assets} />)
    : [
        ...(m.added.length && filter !== "drop" ? [moved("Added", "font-bold text-primary", m.added)] : []),
        ...(m.dropped.length && filter !== "add" ? [moved("Dropped", "font-bold text-destructive", m.dropped)] : []),
      ];
  // Buttons sit by the day; a line under the card (a vote count, a reason) takes them down beside it, as the rail does.
  const foot = !!m.footnote || (stacked && !!m.actions);
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-muted/60 px-3.5 py-[7px]">
        {trade ? m.sides!.map((s, i) => <span key={s.teamId} className="inline-flex min-w-0 items-center gap-2">{i > 0 && <span className="text-muted-foreground">and</span>}{team(s.teamId, s.teamName)}</span>) : m.teamName && team(m.teamId, m.teamName)}
        {m.status && <span className={`text-[12px] ${m.status.dead ? "text-muted-foreground" : "font-semibold text-amber-700 dark:text-amber-400"}`}>{m.status.text}</span>}
        <span className="ml-auto text-[12px] text-muted-foreground">{phone ? moveDayShort(m.at) : moveDay(m.at)}</span>
        {m.actions && !foot && <span className="flex items-center gap-1.5">{m.actions}</span>}
      </div>
      {lines?.length ? <div className="grid gap-2 px-3.5 py-2.5">{lines}</div> : sides.length ? <Sides sides={sides} stacked={stacked} trade={trade} /> : <div className="px-3.5 py-[9px] text-muted-foreground">Roster edit</div>}
      {foot && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-3.5 py-[7px]">
          {m.footnote && <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">{m.footnote}</span>}
          {m.actions && <span className="ml-auto flex items-center gap-1.5">{m.actions}</span>}
        </div>
      )}
    </div>
  );
}

/** The newest `limit` moves of the kind picked. `empty` keeps the ledger's own lines. */
export function SlimMoves({ ledger, phone = false, limit, filter, onTeam }: { ledger: ReturnType<typeof useLedgerMoves>; limit: number; filter: MoveFilter; /** The phone League tab's lines. */ phone?: boolean; onTeam?: (id: string) => void }) {
  const { isLoading, moves, look, vetoSheet, ledgerOff } = ledger;
  const pad = useFramePad();
  const stacked = useLeagueFrame() === "open";
  if (isLoading) return <Loading pad={pad} />;
  const line = (words: string) => <div className={`${pad} py-4 text-[13px] text-muted-foreground`}>{words}</div>;
  if (ledgerOff) return line("The transaction log starts once the league database is updated. Adds, drops and trades still work.");
  const all = moves.filter((m) => matchesFilter(m, filter));
  if (!all.length) return line(moves.length ? "No moves of that kind yet." : "No transactions yet. Adds, drops, waiver claims and trades show here.");
  return (
    <div className={`grid gap-3 py-3.5 text-[13px] ${pad}`}>
      {vetoSheet}
      {all.slice(0, limit).map((m) => <SlimCard key={m.key} m={m} look={look} stacked={stacked} phone={phone} filter={filter} onTeam={onTeam} />)}
    </div>
  );
}
